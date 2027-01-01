import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { syncExternalMarketsToCatalog } from "@/lib/services/external-discovery";
import {
  checkTrenchesSyncIpRateLimit,
  getTrustedClientIp,
} from "@/lib/services/rate-limit/sync-ip-throttle";

const querySchema = z.object({
  network: z.literal("solana").default("solana"),
});

/**
 * Cooldown-gated background catalog sync trigger for the Trenches UI (`solana` only).
 * Enforces a lightweight per-IP throttle before any PostgreSQL writes, then relies on
 * the global 60-second `discovery_sync` PostgreSQL distributed cooldown.
 * Never enables RPC fallback (`discoverRecentPumpFunMints`).
 */
export async function POST(request: NextRequest) {
  const parsed = querySchema.safeParse({
    network: request.nextUrl.searchParams.get("network") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid sync network parameter. Only network=solana is supported." },
      { status: 400 },
    );
  }

  const clientIp = getTrustedClientIp(request);
  const ipGate = checkTrenchesSyncIpRateLimit(clientIp);
  if (!ipGate.allowed) {
    return NextResponse.json(
      { error: "Too many sync requests. Please try again shortly." },
      {
        status: 429,
        headers: { "Retry-After": String(ipGate.retryAfterSec) },
      },
    );
  }

  if (!process.env.DATABASE_URL) {
    return NextResponse.json({
      ok: false,
      syncedAssets: 0,
      syncedPools: 0,
      skippedCooldown: false,
    });
  }

  try {
    const result = await syncExternalMarketsToCatalog(parsed.data.network, {
      includeSolanaRpcFallback: false,
    });
    const ok = result.ok !== false && !result.partial;
    const status = result.partial ? 207 : ok ? 200 : 502;
    return NextResponse.json(
      {
        ok,
        ...result,
      },
      { status },
    );
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "api_markets_sync_error",
        network: parsed.data.network,
        error: err instanceof Error ? err.message : "unknown_error",
      }),
    );
    return NextResponse.json(
      {
        ok: false,
        syncedAssets: 0,
        syncedPools: 0,
        skippedCooldown: false,
        skippedOverlap: false,
      },
      { status: 502 },
    );
  }
}
