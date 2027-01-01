import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  isBondingCurveDexId,
  isConfirmedGraduatedSpotAsset,
  marketDataEngine,
  type MarketResult,
  type PerpMarket,
  type SpotAsset,
} from "@/lib/market-engine";
import { enrichSpotAssetsWithActivityCache } from "@/lib/services/bonding-activity-engine";
import {
  enrichCatalogAssetsWithDbTradeCounts,
  listCatalogAssets,
  mapCatalogAssetToSpotAsset,
} from "@/lib/services/market-catalog";
import {
  getMarketDataFreshness,
  resolveMarketStaleThresholdMs,
} from "@/lib/services/market-sync-state";

const querySchema = z.object({
  ecosystem: z
    .enum(["all", "robinhood", "solana", "hyperliquid"])
    .default("all"),
  q: z.string().trim().max(128).optional(),
  kind: z.enum(["all", "spot", "perp"]).default("all"),
  minLiquidity: z.coerce.number().min(0).optional(),
  minVolume: z.coerce.number().min(0).optional(),
  sort: z
    .enum(["volume", "liquidity", "change", "price", "oi", "funding"])
    .default("volume"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(60).default(24),
  graduatedOnly: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  sync: z.enum(["true", "false"]).optional(),
  fallback: z.enum(["rpc"]).optional(),
});

export interface EcosystemProviderStatus {
  status: "live" | "unavailable";
  providerName: string | null;
  reason: string | null;
}

function mergeSpotAsset(
  existing: SpotAsset | undefined,
  incoming: SpotAsset,
): SpotAsset {
  if (!existing) {
    const isCurve = isBondingCurveDexId(incoming.dexId);
    return {
      ...incoming,
      graduated: isCurve ? false : isConfirmedGraduatedSpotAsset(incoming),
    };
  }
  const incomingIsNewer = (incoming.updatedAt ?? 0) >= (existing.updatedAt ?? 0);
  const primary = incomingIsNewer ? incoming : existing;
  const secondary = incomingIsNewer ? existing : incoming;
  const resolvedDexId = primary.dexId ?? secondary.dexId;
  const isCurve = isBondingCurveDexId(resolvedDexId);

  const resolvedCreatedAt =
    existing.createdAt &&
    Number.isFinite(existing.createdAt) &&
    existing.createdAt > 0 &&
    incoming.createdAt &&
    Number.isFinite(incoming.createdAt) &&
    incoming.createdAt > 0
      ? Math.min(existing.createdAt, incoming.createdAt)
      : existing.createdAt &&
          Number.isFinite(existing.createdAt) &&
          existing.createdAt > 0
        ? existing.createdAt
        : incoming.createdAt &&
            Number.isFinite(incoming.createdAt) &&
            incoming.createdAt > 0
          ? incoming.createdAt
          : undefined;

  return {
    ...secondary,
    ...primary,
    createdAt: resolvedCreatedAt,
    name:
      primary.name && primary.name !== "Unknown Token"
        ? primary.name
        : secondary.name,
    symbol:
      primary.symbol && primary.symbol !== "UNKNOWN"
        ? primary.symbol
        : secondary.symbol,
    dexId: resolvedDexId,
    primaryPoolAddress:
      primary.primaryPoolAddress ?? secondary.primaryPoolAddress,
    priceUsd: primary.priceUsd ?? secondary.priceUsd,
    marketCapUsd: primary.marketCapUsd ?? secondary.marketCapUsd ?? null,
    liquidityUsd: primary.liquidityUsd ?? secondary.liquidityUsd,
    volume24hUsd: primary.volume24hUsd ?? secondary.volume24hUsd,
    change24hPct: primary.change24hPct ?? secondary.change24hPct,
    graduated: isCurve ? false : isConfirmedGraduatedSpotAsset(primary),
    metadata: {
      ...secondary.metadata,
      ...primary.metadata,
      logoUrl: primary.metadata.logoUrl ?? secondary.metadata.logoUrl,
    },
    bondingCurve:
      primary.bondingCurve ?? (isCurve ? secondary.bondingCurve : null),
    verificationSummary:
      primary.verificationSummary ?? secondary.verificationSummary,
  };
}

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const parsed = querySchema.safeParse({
    ecosystem: sp.get("ecosystem") ?? undefined,
    q: sp.get("q") ?? undefined,
    kind: sp.get("kind") ?? undefined,
    minLiquidity: sp.get("minLiquidity") ?? undefined,
    minVolume: sp.get("minVolume") ?? undefined,
    sort: sp.get("sort") ?? undefined,
    page: sp.get("page") ?? undefined,
    limit: sp.get("limit") ?? undefined,
    graduatedOnly: sp.get("graduatedOnly") ?? undefined,
    sync: sp.get("sync") ?? undefined,
    fallback: sp.get("fallback") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid market discovery query parameters" },
      { status: 400 },
    );
  }

  const {
    ecosystem,
    q,
    kind,
    minLiquidity,
    minVolume,
    sort,
    page,
    limit,
    graduatedOnly,
  } = parsed.data;

  const needRobinhood =
    (ecosystem === "all" || ecosystem === "robinhood") && kind !== "perp";
  const needSolana =
    (ecosystem === "all" || ecosystem === "solana") && kind !== "perp";
  const needHyperliquid =
    (ecosystem === "all" || ecosystem === "hyperliquid") && kind !== "spot";

  const [rhRes, solRes, hlRes] = await Promise.all([
    needRobinhood
      ? marketDataEngine.discoverTokens({
          network: "robinhood",
          query: q,
          limit: 40,
        })
      : Promise.resolve(null),
    needSolana
      ? marketDataEngine.discoverTokens({
          network: "solana",
          query: q,
          limit: 40,
        })
      : Promise.resolve(null),
    needHyperliquid
      ? marketDataEngine.discoverPerpMarkets({
          venue: "hyperliquid",
          search: q,
        })
      : Promise.resolve(null),
  ]);

  const toStatus = (
    res: MarketResult<unknown> | null,
  ): EcosystemProviderStatus | null => {
    if (!res) return null;
    return {
      status: res.status,
      providerName: res.providerName,
      reason: res.unavailableReason,
    };
  };

  // Deduplicate spot assets by canonicalId (merging live provider + persistent catalog)
  const spotMap = new Map<string, SpotAsset>();

  if (process.env.DATABASE_URL && (needRobinhood || needSolana)) {
    try {
      const catalogRes = await listCatalogAssets({
        network:
          needRobinhood && !needSolana
            ? "robinhood"
            : needSolana && !needRobinhood
              ? "solana"
              : undefined,
        search: q,
        limit: 40,
        includeTotal: false,
      });
      for (const row of catalogRes.items) {
        const spot = mapCatalogAssetToSpotAsset(row);
        spotMap.set(spot.canonicalId, mergeSpotAsset(spotMap.get(spot.canonicalId), spot));
      }
    } catch (err) {
      console.error(
        JSON.stringify({
          event: "api_discover_catalog_error",
          ecosystem,
          error: err instanceof Error ? err.message : "unknown_error",
        }),
      );
    }
  }

  for (const res of [rhRes, solRes]) {
    if (res?.status === "live" && res.data) {
      for (const item of res.data) {
        spotMap.set(item.canonicalId, mergeSpotAsset(spotMap.get(item.canonicalId), item));
      }
    }
  }

  const filteredSpots = Array.from(spotMap.values()).filter((item) => {
    if (minLiquidity !== undefined && (item.liquidityUsd ?? 0) < minLiquidity) {
      return false;
    }
    if (minVolume !== undefined && (item.volume24hUsd ?? 0) < minVolume) {
      return false;
    }
    return true;
  });

  const sortedSpots = filteredSpots.sort((a, b) => {
    switch (sort) {
      case "liquidity":
        return (b.liquidityUsd ?? -1) - (a.liquidityUsd ?? -1);
      case "change":
        return (b.change24hPct ?? -Infinity) - (a.change24hPct ?? -Infinity);
      case "price":
        return (b.priceUsd ?? -1) - (a.priceUsd ?? -1);
      case "volume":
      default:
        return (b.volume24hUsd ?? -1) - (a.volume24hUsd ?? -1);
    }
  });

  const spotList = graduatedOnly
    ? sortedSpots.filter(isConfirmedGraduatedSpotAsset)
    : sortedSpots;

  // Deduplicate perp markets by canonicalId
  const perpMap = new Map<string, PerpMarket>();
  if (hlRes?.status === "live" && hlRes.data) {
    for (const item of hlRes.data) {
      if (minVolume !== undefined && (item.volume24hUsd ?? 0) < minVolume) {
        continue;
      }
      perpMap.set(item.canonicalId, item);
    }
  }

  const perpList = Array.from(perpMap.values()).sort((a, b) => {
    switch (sort) {
      case "oi":
        return (b.openInterestUsd ?? -1) - (a.openInterestUsd ?? -1);
      case "funding":
        return Math.abs(b.fundingRate ?? 0) - Math.abs(a.fundingRate ?? 0);
      case "price":
        return (b.markPrice ?? -1) - (a.markPrice ?? -1);
      case "volume":
      default:
        return (b.volume24hUsd ?? -1) - (a.volume24hUsd ?? -1);
    }
  });

  const offset = (page - 1) * limit;
  const pagedSpot = enrichSpotAssetsWithActivityCache(
    await enrichCatalogAssetsWithDbTradeCounts(
      spotList.slice(offset, offset + limit),
    ),
  );
  const pagedPerps = perpList.slice(offset, offset + limit);

  const requestedStatuses = [
    needRobinhood ? rhRes?.status : null,
    needSolana ? solRes?.status : null,
    needHyperliquid ? hlRes?.status : null,
  ].filter((s): s is "live" | "unavailable" => s !== null);
  const allRequestedLive =
    requestedStatuses.length > 0 &&
    requestedStatuses.every((s) => s === "live");

  const freshness =
    needSolana && process.env.DATABASE_URL
      ? await getMarketDataFreshness("solana")
      : null;

  return NextResponse.json(
    {
      ecosystem,
      kind,
      page,
      limit,
      totalSpot: spotList.length,
      totalPerps: perpList.length,
      spotAssets: pagedSpot,
      perpMarkets: pagedPerps,
      providerStatus: {
        robinhood: toStatus(rhRes),
        solana: toStatus(solRes),
        hyperliquid: toStatus(hlRes),
      },
      lastUpdatedAt: freshness?.lastUpdatedAt ?? null,
      lastUpdatedAtMs: freshness?.lastUpdatedAtMs ?? null,
      isStale: freshness?.isStale ?? false,
      staleThresholdMs:
        freshness?.staleThresholdMs ?? resolveMarketStaleThresholdMs(),
      fetchedAt: Date.now(),
    },
    {
      headers: {
        "Cache-Control": allRequestedLive
          ? "public, s-maxage=60, stale-while-revalidate=60"
          : "no-store",
      },
    },
  );
}
