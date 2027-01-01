import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { estimateMonthlyCoinGeckoCalls } from "@/lib/market-engine/providers/coingecko-config";
import { syncExternalMarketsToCatalog } from "@/lib/services/external-discovery";
import { getMarketDataFreshness } from "@/lib/services/market-sync-state";
import { constantTimeEqualStrings } from "@/lib/services/treasury-ata/auth";

export const maxDuration = 60;

const MIN_CRON_SECRET_LENGTH = 16;

type CronAuthResult =
  | { ok: true }
  | { ok: false; status: 401 | 503; error: string };

function verifyCronRequest(request: NextRequest): CronAuthResult {
  const configured = process.env.CRON_SECRET?.trim();
  if (!configured || configured.length < MIN_CRON_SECRET_LENGTH) {
    return {
      ok: false,
      status: 503,
      error: "Scheduled market sync authentication is not configured.",
    };
  }

  // Never accept credentials in query parameters (they leak into access logs).
  if (
    request.nextUrl.searchParams.has("secret") ||
    request.nextUrl.searchParams.has("token") ||
    request.nextUrl.searchParams.has("cron_secret")
  ) {
    return {
      ok: false,
      status: 401,
      error: "Invalid authentication method. Provide credentials via header.",
    };
  }

  const authHeader = request.headers.get("authorization");
  const bearerToken = authHeader?.startsWith("Bearer ")
    ? authHeader.slice("Bearer ".length).trim()
    : "";
  const headerToken = request.headers.get("x-cron-secret")?.trim() ?? "";
  const candidate = bearerToken || headerToken;

  if (!candidate || !constantTimeEqualStrings(candidate, configured)) {
    return { ok: false, status: 401, error: "Unauthorized." };
  }

  return { ok: true };
}

async function runMarketsSync(trigger: "GET" | "POST") {
  const startedAt = Date.now();
  const executedAt = new Date(startedAt).toISOString();

  try {
    const sync = await syncExternalMarketsToCatalog("solana", {
      includeSolanaRpcFallback: false,
    });
    const freshness = await getMarketDataFreshness("solana");
    const budget = estimateMonthlyCoinGeckoCalls();

    const ok = sync.ok !== false && !sync.partial;
    const status = sync.partial ? 207 : ok ? 200 : 502;

    console.info(
      JSON.stringify({
        event: "cron_markets_sync_run",
        trigger,
        executedAt,
        durationMs: Date.now() - startedAt,
        ok,
        partial: Boolean(sync.partial),
        skippedCooldown: sync.skippedCooldown,
        skippedOverlap: Boolean(sync.skippedOverlap),
        syncedAssets: sync.syncedAssets,
        syncedPools: sync.syncedPools,
        callStats: sync.callStats ?? null,
        estimatedMonthlyCalls: budget.totalEstimatedMonthlyCalls,
        lastUpdatedAt: freshness.lastUpdatedAt,
        isStale: freshness.isStale,
      }),
    );

    return NextResponse.json(
      {
        ok,
        network: "solana",
        executedAt,
        durationMs: Date.now() - startedAt,
        syncedAssets: sync.syncedAssets,
        syncedPools: sync.syncedPools,
        skippedCooldown: sync.skippedCooldown,
        skippedOverlap: Boolean(sync.skippedOverlap),
        partial: Boolean(sync.partial),
        errors: sync.errors ?? [],
        callStats: sync.callStats ?? null,
        estimatedMonthlyCalls: budget,
        freshness,
      },
      {
        status,
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (err) {
    const reason = err instanceof Error ? err.message : "unknown_error";
    console.error(
      JSON.stringify({
        event: "cron_markets_sync_fatal",
        trigger,
        executedAt,
        durationMs: Date.now() - startedAt,
        error: reason,
      }),
    );
    return NextResponse.json(
      {
        ok: false,
        network: "solana",
        executedAt,
        durationMs: Date.now() - startedAt,
        error: "Market sync failed.",
      },
      {
        status: 500,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
}

/**
 * Scheduled Solana market catalog sync entrypoint invoked hourly via GitHub Actions.
 * Protected by `CRON_SECRET` (`Authorization: Bearer <CRON_SECRET>` or `x-cron-secret`).
 */
export async function GET(request: NextRequest) {
  const auth = verifyCronRequest(request);
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.status, headers: { "Cache-Control": "no-store" } },
    );
  }
  return runMarketsSync("GET");
}

/**
 * Manual internal Solana market sync trigger protected by `CRON_SECRET`.
 */
export async function POST(request: NextRequest) {
  const auth = verifyCronRequest(request);
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.status, headers: { "Cache-Control": "no-store" } },
    );
  }
  return runMarketsSync("POST");
}
