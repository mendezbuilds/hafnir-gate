import crypto from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import type { CatalogNetwork } from "./market-catalog";
import type { RateLimitExecutor } from "./rate-limit/distributed";

export const DEFAULT_MARKET_STALE_THRESHOLD_MINUTES = 90;
export const MARKET_DATA_STALE_THRESHOLD_MS =
  DEFAULT_MARKET_STALE_THRESHOLD_MINUTES * 60 * 1000; // 90 minutes default
export const DEFAULT_MARKET_SYNC_LEASE_MS = 90_000;

/**
 * Resolves the market-data stale warning threshold in ms from
 * `MARKET_STALE_THRESHOLD_MINUTES` (default 90 minutes).
 */
export function resolveMarketStaleThresholdMs(
  rawEnv: NodeJS.ProcessEnv = process.env,
): number {
  const raw = rawEnv.MARKET_STALE_THRESHOLD_MINUTES?.trim();
  if (!raw) return MARKET_DATA_STALE_THRESHOLD_MS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 10_080) {
    return MARKET_DATA_STALE_THRESHOLD_MS;
  }
  return Math.floor(parsed) * 60 * 1000;
}

function extractFirstRow<T extends Record<string, unknown>>(
  result: unknown,
): T | null {
  if (!result) return null;
  if (Array.isArray(result)) {
    return (result[0] as T | undefined) ?? null;
  }
  const obj = result as { rows?: T[] };
  if (Array.isArray(obj.rows)) {
    return obj.rows[0] ?? null;
  }
  return null;
}

function leaseRowId(network: CatalogNetwork): string {
  return `sync_lease:${network}`;
}

function lastOkRowId(network: CatalogNetwork): string {
  return `sync_ok:${network}`;
}

/**
 * Atomically acquires a cross-instance PostgreSQL lease using the existing
 * `rate_limit` table (no schema migration required) so overlapping sync runs
 * (cron + manual/visitor) cannot execute concurrently.
 */
export async function acquireMarketSyncLease(
  network: CatalogNetwork,
  options?: {
    leaseDurationMs?: number;
    nowMs?: number;
    dbOverride?: RateLimitExecutor;
  },
): Promise<{ acquired: boolean; ownerKey: string | null }> {
  const nowMs = options?.nowMs ?? Date.now();
  const leaseDurationMs =
    options?.leaseDurationMs ?? DEFAULT_MARKET_SYNC_LEASE_MS;
  const expiresAtMs = nowMs + leaseDurationMs;
  const ownerKey = `markets_sync_lease:${crypto.randomUUID()}`;
  const id = leaseRowId(network);

  if (!options?.dbOverride && !process.env.DATABASE_URL) {
    return { acquired: true, ownerKey };
  }

  try {
    const db = options?.dbOverride ?? getDb();
    const res = await db.execute(sql`
      INSERT INTO "rate_limit" ("id", "key", "count", "last_request")
      VALUES (${id}, ${ownerKey}, 1, ${expiresAtMs})
      ON CONFLICT ("id") DO UPDATE SET
        "key" = ${ownerKey},
        "count" = 1,
        "last_request" = ${expiresAtMs}
      WHERE "rate_limit"."last_request" IS NULL
        OR "rate_limit"."last_request" <= ${nowMs}
      RETURNING "key"
    `);

    const row = extractFirstRow<{ key?: unknown }>(res);
    if (row && String(row.key ?? "") === ownerKey) {
      return { acquired: true, ownerKey };
    }
    return { acquired: false, ownerKey: null };
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "markets_sync_lease_error",
        network,
        error: err instanceof Error ? err.message : "unknown_error",
      }),
    );
    // Fail closed so overlapping syncs cannot proceed when lock state is unknown.
    return { acquired: false, ownerKey: null };
  }
}

/**
 * Releases the market sync lease only if still owned by `ownerKey`.
 */
export async function releaseMarketSyncLease(
  network: CatalogNetwork,
  ownerKey: string | null,
  options?: { dbOverride?: RateLimitExecutor },
): Promise<void> {
  if (!ownerKey) return;
  if (!options?.dbOverride && !process.env.DATABASE_URL) return;

  try {
    const db = options?.dbOverride ?? getDb();
    await db.execute(sql`
      UPDATE "rate_limit"
      SET "last_request" = 0, "count" = 0
      WHERE "id" = ${leaseRowId(network)}
        AND "key" = ${ownerKey}
    `);
  } catch (err) {
    console.warn(
      JSON.stringify({
        event: "markets_sync_lease_release_error",
        network,
        error: err instanceof Error ? err.message : "unknown_error",
      }),
    );
  }
}

/**
 * Persists the timestamp of the latest FULL, non-partial successful market sync.
 * Uses the existing `rate_limit` table so no production migration is needed.
 * Never call this on failed or partial syncs.
 */
export async function recordLastSuccessfulMarketSync(
  network: CatalogNetwork,
  completedAtMs: number = Date.now(),
  options?: { dbOverride?: RateLimitExecutor },
): Promise<void> {
  if (!options?.dbOverride && !process.env.DATABASE_URL) return;

  try {
    const db = options?.dbOverride ?? getDb();
    await db.execute(sql`
      INSERT INTO "rate_limit" ("id", "key", "count", "last_request")
      VALUES (${lastOkRowId(network)}, 'markets_sync_last_ok', 1, ${completedAtMs})
      ON CONFLICT ("id") DO UPDATE SET
        "last_request" = GREATEST(COALESCE("rate_limit"."last_request", 0), ${completedAtMs})
    `);
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "markets_sync_last_ok_write_error",
        network,
        error: err instanceof Error ? err.message : "unknown_error",
      }),
    );
  }
}

export interface MarketDataFreshness {
  network: CatalogNetwork;
  lastUpdatedAtMs: number | null;
  lastUpdatedAt: string | null;
  ageMs: number | null;
  isStale: boolean;
  staleThresholdMs: number;
  source: "sync_ok" | "market_asset" | "none";
}

/**
 * Returns the canonical "last updated" timestamp for a network:
 * 1. Latest recorded FULL successful sync (`sync_ok:<network>`), if present.
 * 2. Fallback to `MAX(market_asset.last_market_data_updated_at)` until the first
 *    full sync marker is recorded (never advances on failed or partial syncs once set).
 */
export async function getMarketDataFreshness(
  network: CatalogNetwork = "solana",
  options?: { nowMs?: number; dbOverride?: RateLimitExecutor },
): Promise<MarketDataFreshness> {
  const nowMs = options?.nowMs ?? Date.now();
  const staleThresholdMs = resolveMarketStaleThresholdMs();
  const empty: MarketDataFreshness = {
    network,
    lastUpdatedAtMs: null,
    lastUpdatedAt: null,
    ageMs: null,
    isStale: true,
    staleThresholdMs,
    source: "none",
  };

  if (!options?.dbOverride && !process.env.DATABASE_URL) {
    return empty;
  }

  try {
    const db = options?.dbOverride ?? getDb();
    const syncRowRes = await db.execute(sql`
      SELECT "last_request"
      FROM "rate_limit"
      WHERE "id" = ${lastOkRowId(network)}
      LIMIT 1
    `);
    const syncRow = extractFirstRow<{ last_request?: unknown }>(syncRowRes);
    const syncMs =
      syncRow && syncRow.last_request !== null && syncRow.last_request !== undefined
        ? Number(syncRow.last_request)
        : NaN;

    if (Number.isFinite(syncMs) && syncMs > 0) {
      const ageMs = Math.max(0, nowMs - syncMs);
      return {
        network,
        lastUpdatedAtMs: syncMs,
        lastUpdatedAt: new Date(syncMs).toISOString(),
        ageMs,
        isStale: ageMs > staleThresholdMs,
        staleThresholdMs,
        source: "sync_ok",
      };
    }

    const fallbackRes = await db.execute(sql`
      SELECT EXTRACT(EPOCH FROM MAX("last_market_data_updated_at")) * 1000 AS max_ms
      FROM "market_asset"
      WHERE "network" = ${network}
    `);
    const fallbackRow = extractFirstRow<{ max_ms?: unknown }>(fallbackRes);
    const fallbackMs =
      fallbackRow &&
      fallbackRow.max_ms !== null &&
      fallbackRow.max_ms !== undefined
        ? Math.floor(Number(fallbackRow.max_ms))
        : NaN;

    if (Number.isFinite(fallbackMs) && fallbackMs > 0) {
      const ageMs = Math.max(0, nowMs - fallbackMs);
      return {
        network,
        lastUpdatedAtMs: fallbackMs,
        lastUpdatedAt: new Date(fallbackMs).toISOString(),
        ageMs,
        isStale: ageMs > staleThresholdMs,
        staleThresholdMs,
        source: "market_asset",
      };
    }

    return empty;
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "markets_freshness_read_error",
        network,
        error: err instanceof Error ? err.message : "unknown_error",
      }),
    );
    return empty;
  }
}
