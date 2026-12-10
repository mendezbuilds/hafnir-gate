import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";

export type DistributedRateLimitResult =
  | { allowed: true }
  | { allowed: false; retryAfterSec: number; unavailable?: boolean };

export interface RateLimitExecutor {
  execute: (query: ReturnType<typeof sql>) => Promise<unknown>;
}

const DEFAULT_FAIL_CLOSED_RETRY_SEC = 5;
const CLEANUP_PROBABILITY = 0.02;
const MIN_CLEANUP_RETENTION_MS = 10 * 60_000;

const testFallbackBuckets = new Map<
  string,
  { count: number; lastRequest: number }
>();

export function resetDistributedRateLimitsForTests(): void {
  testFallbackBuckets.clear();
}

function hashIdentifier(identifier: string): string {
  return createHash("sha256").update(identifier).digest("hex").slice(0, 32);
}

export function buildRateLimitBucketId(
  scope: string,
  identifier: string,
): string {
  return `rl:${scope}:${hashIdentifier(identifier)}`;
}

function extractFirstRow(
  result: unknown,
): { count?: unknown; last_request?: unknown } | null {
  if (!result) return null;
  if (Array.isArray(result)) {
    return (result[0] as { count?: unknown; last_request?: unknown }) ?? null;
  }
  const obj = result as { rows?: Array<{ count?: unknown; last_request?: unknown }> };
  if (Array.isArray(obj.rows)) {
    return obj.rows[0] ?? null;
  }
  return null;
}

function checkTestMemoryFallback(params: {
  bucketId: string;
  maxRequests: number;
  windowMs: number;
  nowMs: number;
}): DistributedRateLimitResult {
  const existing = testFallbackBuckets.get(params.bucketId);
  if (
    existing &&
    params.nowMs - existing.lastRequest < params.windowMs
  ) {
    if (existing.count >= params.maxRequests) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil(
          (params.windowMs - (params.nowMs - existing.lastRequest)) / 1000,
        ),
      );
      return { allowed: false, retryAfterSec };
    }
    existing.count += 1;
    return { allowed: true };
  }

  testFallbackBuckets.set(params.bucketId, {
    count: 1,
    lastRequest: params.nowMs,
  });
  return { allowed: true };
}

/**
 * Atomic, PostgreSQL-backed distributed rate limiter using the shared `rate_limit` table.
 * Uses a single `INSERT ... ON CONFLICT DO UPDATE ... RETURNING` statement so concurrent
 * requests across multiple server/serverless instances cannot bypass the threshold.
 * Fails closed if the shared database store is unavailable.
 */
export async function checkDistributedRateLimit(params: {
  scope: string;
  identifier: string;
  maxRequests: number;
  windowMs: number;
  nowMs?: number;
  dbOverride?: RateLimitExecutor;
  allowTestFallback?: boolean;
}): Promise<DistributedRateLimitResult> {
  const nowMs = params.nowMs ?? Date.now();
  const bucketId = buildRateLimitBucketId(params.scope, params.identifier);

  if (!params.dbOverride && !process.env.DATABASE_URL) {
    const canUseTestFallback =
      params.allowTestFallback !== false && Boolean(process.env.VITEST);
    if (canUseTestFallback) {
      return checkTestMemoryFallback({
        bucketId,
        maxRequests: params.maxRequests,
        windowMs: params.windowMs,
        nowMs,
      });
    }
    return {
      allowed: false,
      retryAfterSec: DEFAULT_FAIL_CLOSED_RETRY_SEC,
      unavailable: true,
    };
  }

  try {
    const db = params.dbOverride ?? getDb();
    const useServerTimeOverride = params.nowMs !== undefined;
    const nowExpr = useServerTimeOverride
      ? sql`${params.nowMs!}`
      : sql`FLOOR(EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint`;

    const res = await db.execute(sql`
      INSERT INTO "rate_limit" ("id", "key", "count", "last_request")
      VALUES (${bucketId}, ${params.scope}, 1, ${nowExpr})
      ON CONFLICT ("id") DO UPDATE SET
        "count" = CASE
          WHEN ("rate_limit"."last_request" IS NULL OR (${nowExpr}) - "rate_limit"."last_request" >= ${params.windowMs}) THEN 1
          ELSE LEAST("rate_limit"."count" + 1, ${params.maxRequests + 1})
        END,
        "last_request" = CASE
          WHEN ("rate_limit"."last_request" IS NULL OR (${nowExpr}) - "rate_limit"."last_request" >= ${params.windowMs}) THEN (${nowExpr})
          ELSE "rate_limit"."last_request"
        END
      RETURNING "count", "last_request", (${nowExpr}) AS "now_ms"
    `);

    const row = extractFirstRow(res) as {
      count?: unknown;
      last_request?: unknown;
      now_ms?: unknown;
    } | null;
    if (!row) {
      return {
        allowed: false,
        retryAfterSec: DEFAULT_FAIL_CLOSED_RETRY_SEC,
        unavailable: true,
      };
    }

    const count = Number(row.count);
    const effectiveNowMs =
      row.now_ms !== undefined && Number.isFinite(Number(row.now_ms))
        ? Number(row.now_ms)
        : nowMs;
    const lastRequest = Number(row.last_request ?? effectiveNowMs);
    if (!Number.isFinite(count)) {
      return {
        allowed: false,
        retryAfterSec: DEFAULT_FAIL_CLOSED_RETRY_SEC,
        unavailable: true,
      };
    }

    if (Math.random() < CLEANUP_PROBABILITY) {
      const cutoffMs =
        effectiveNowMs - Math.max(params.windowMs * 10, MIN_CLEANUP_RETENTION_MS);
      void db
        .execute(
          sql`DELETE FROM "rate_limit" WHERE "id" LIKE 'rl:%' AND "last_request" < ${cutoffMs}`,
        )
        .catch(() => undefined);
    }

    if (count > params.maxRequests) {
      const elapsed = Math.max(0, effectiveNowMs - lastRequest);
      const retryAfterSec = Math.max(
        1,
        Math.ceil((params.windowMs - elapsed) / 1000),
      );
      return { allowed: false, retryAfterSec };
    }

    return { allowed: true };
  } catch (err) {
    console.warn(
      `[HAFNIR RateLimit] Distributed store check failed for scope "${params.scope}"; failing closed.`,
      err instanceof Error ? err.message : "unknown_error",
    );
    return {
      allowed: false,
      retryAfterSec: DEFAULT_FAIL_CLOSED_RETRY_SEC,
      unavailable: true,
    };
  }
}
