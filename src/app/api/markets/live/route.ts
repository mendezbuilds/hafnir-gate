import type { NextRequest } from "next/server";
import { after, NextResponse } from "next/server";
import { z } from "zod";
import { getLiveActivityUpdatesSince } from "@/lib/services/bonding-activity-engine";
import {
  refreshBondingActivityBatch,
  refreshGraduatedMarketsBatch,
  resolveGraduatedPumpFunDexPoolsBatch,
} from "@/lib/services/external-discovery";
import {
  listLiveMarketAssetUpdatesSince,
  type LiveMarketAssetDelta,
} from "@/lib/services/market-catalog";

const querySchema = z.object({
  network: z.literal("solana").default("solana"),
  since: z.coerce.number().int().nonnegative().default(0),
});

/**
 * Dynamic incremental live-delta endpoint for Trenches.
 * Queries PostgreSQL (`market_asset` + 24h `ingestion_event` trade counts) and
 * merges any warm-instance activity snapshots updated since `since`.
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const parsed = querySchema.safeParse({
    network: sp.get("network") ?? undefined,
    since: sp.get("since") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid live query parameters" },
      { status: 400 },
    );
  }

  const nowMs = Date.now();
  const sinceMs = parsed.data.since;

  const [dbUpdates, memoryUpdates] = await Promise.all([
    listLiveMarketAssetUpdatesSince({ sinceMs, limit: 60 }).catch(
      () => [] as LiveMarketAssetDelta[],
    ),
    Promise.resolve(getLiveActivityUpdatesSince(sinceMs, nowMs)),
  ]);

  const mergedByAddress = new Map<string, LiveMarketAssetDelta>();
  for (const row of dbUpdates) {
    mergedByAddress.set(row.address, row);
  }
  for (const mem of memoryUpdates) {
    const existing = mergedByAddress.get(mem.address);
    if (!existing) {
      mergedByAddress.set(mem.address, {
        address: mem.address,
        canonicalId: `spot:solana:${mem.address}`,
        name: "",
        symbol: "",
        logoUrl: mem.logoUrl ?? null,
        priceUsd: mem.priceUsd,
        marketCapUsd: mem.marketCapUsd,
        liquidityUsd: mem.liquidityUsd,
        volume24hUsd: mem.volume24hUsd,
        change24hPct: mem.change24hPct,
        bondingCurveProgressPct: null,
        graduated: false,
        primaryPoolAddress: mem.primaryPoolAddress,
        buys24h: mem.buys24h,
        sells24h: mem.sells24h,
        observedAtMs: mem.observedAtMs,
      });
    } else {
      mergedByAddress.set(mem.address, {
        ...existing,
        logoUrl:
          mem.observedAtMs >= existing.observedAtMs && mem.logoUrl
            ? mem.logoUrl
            : (existing.logoUrl ?? mem.logoUrl ?? null),
        priceUsd:
          mem.observedAtMs >= existing.observedAtMs && mem.priceUsd !== null
            ? mem.priceUsd
            : existing.priceUsd,
        marketCapUsd:
          mem.observedAtMs >= existing.observedAtMs &&
          mem.marketCapUsd !== null
            ? mem.marketCapUsd
            : existing.marketCapUsd,
        liquidityUsd:
          mem.observedAtMs >= existing.observedAtMs &&
          mem.liquidityUsd !== null
            ? mem.liquidityUsd
            : existing.liquidityUsd,
        volume24hUsd:
          mem.observedAtMs >= existing.observedAtMs &&
          mem.volume24hUsd !== null
            ? mem.volume24hUsd
            : existing.volume24hUsd,
        change24hPct:
          mem.observedAtMs >= existing.observedAtMs &&
          mem.change24hPct !== null
            ? mem.change24hPct
            : existing.change24hPct,
        buys24h:
          mem.buys24h !== null
            ? Math.max(mem.buys24h, existing.buys24h ?? 0)
            : existing.buys24h,
        sells24h:
          mem.sells24h !== null
            ? Math.max(mem.sells24h, existing.sells24h ?? 0)
            : existing.sells24h,
        observedAtMs: Math.max(existing.observedAtMs, mem.observedAtMs),
      });
    }
  }

  const updates = Array.from(mergedByAddress.values()).sort(
    (a, b) => b.observedAtMs - a.observedAtMs,
  );

  if (!process.env.VITEST && process.env.NODE_ENV !== "test") {
    after(async () => {
      await Promise.all([
        resolveGraduatedPumpFunDexPoolsBatch().catch(() => 0),
        refreshGraduatedMarketsBatch({ network: "solana" }).catch(() => 0),
        refreshBondingActivityBatch().catch(() => 0),
      ]);
    });
  }

  return NextResponse.json(
    {
      network: parsed.data.network,
      updates,
      serverTimeMs: nowMs,
    },
    {
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    },
  );
}
