import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { enrichSpotAssetsWithActivityCache } from "@/lib/services/bonding-activity-engine";
import { syncExternalMarketsToCatalog } from "@/lib/services/external-discovery";
import {
  ASSET_ORIGINS,
  CATALOG_NETWORKS,
  enrichCatalogAssetsWithDbTradeCounts,
  listCatalogAssets,
  listGraduationTimestampsByMint,
  mapCatalogAssetToSpotAsset,
  VERIFICATION_STATUSES,
} from "@/lib/services/market-catalog";
import { cachedMarketQuery } from "@/lib/services/market-query-cache";
import {
  getMarketDataFreshness,
  resolveMarketStaleThresholdMs,
} from "@/lib/services/market-sync-state";

const querySchema = z.object({
  network: z.enum(CATALOG_NETWORKS).optional(),
  origin: z.enum(ASSET_ORIGINS).optional(),
  firstPartyOnly: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  launchPlatform: z.string().trim().max(64).optional(),
  verificationStatus: z.enum(VERIFICATION_STATUSES).optional(),
  graduated: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  search: z.string().trim().max(128).optional(),
  sort: z.enum(["newest", "volume", "liquidity", "change"]).default("newest"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(24),
  sync: z.enum(["true", "false"]).optional(),
  fallback: z.enum(["rpc"]).optional(),
  compact: z.enum(["true", "false"]).optional(),
});

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const parsed = querySchema.safeParse({
    network: sp.get("network") ?? undefined,
    origin: sp.get("origin") ?? undefined,
    firstPartyOnly: sp.get("firstPartyOnly") ?? undefined,
    launchPlatform: sp.get("launchPlatform") ?? undefined,
    verificationStatus: sp.get("verificationStatus") ?? undefined,
    graduated: sp.get("graduated") ?? undefined,
    search: sp.get("search") ?? undefined,
    sort: sp.get("sort") ?? undefined,
    page: sp.get("page") ?? undefined,
    limit: sp.get("limit") ?? undefined,
    sync: sp.get("sync") ?? undefined,
    fallback: sp.get("fallback") ?? undefined,
    compact: sp.get("compact") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid catalog query parameters" },
      { status: 400 },
    );
  }

  const q = parsed.data;
  if (q.sync === "true") {
    const targets = q.network ? [q.network] : (["solana", "robinhood"] as const);
    await Promise.all(
      targets.map((net) =>
        syncExternalMarketsToCatalog(net, {
          includeSolanaRpcFallback: q.fallback === "rpc",
        }).catch((err) => {
          console.error(
            JSON.stringify({
              event: "api_catalog_sync_error",
              network: net,
              error: err instanceof Error ? err.message : "unknown_error",
            }),
          );
          return null;
        }),
      ),
    );
  }

  const payload = await cachedMarketQuery(
    `api_catalog:${JSON.stringify({
      network: q.network,
      origin: q.origin,
      firstPartyOnly: q.firstPartyOnly,
      launchPlatform: q.launchPlatform,
      verificationStatus: q.verificationStatus,
      graduated: q.graduated,
      search: q.search?.trim().toLowerCase() ?? "",
      sort: q.sort,
      page: q.page,
      limit: q.limit,
      compact: q.compact === "true",
    })}`,
    q.sync === "true" ? 0 : q.search?.trim() ? 4_000 : 8_000,
    async () => {
      const res = await listCatalogAssets({
        network: q.network,
        origin: q.origin,
        firstPartyOnly: q.firstPartyOnly,
        launchPlatform: q.launchPlatform,
        verificationStatus: q.verificationStatus,
        graduated: q.graduated,
        search: q.search,
        sort: q.sort,
        page: q.page,
        limit: q.limit,
      });

      const isCompact = q.compact === "true";
      const [catalogSpots, gradTimestamps] = await Promise.all([
        isCompact
          ? Promise.resolve(null)
          : enrichCatalogAssetsWithDbTradeCounts(
              res.items.map(mapCatalogAssetToSpotAsset),
            ),
        q.graduated === true
          ? listGraduationTimestampsByMint(
              res.items.map((r) => r.addressNormalized),
              q.network,
            )
          : Promise.resolve(new Map<string, Date>()),
      ]);

      const records = isCompact
        ? res.items.map((r) => ({
            canonicalId: r.canonicalId,
            firstDiscoveredAt: r.firstDiscoveredAt,
            tokenCreatedAt: r.tokenCreatedAt,
            graduatedAt: gradTimestamps.get(r.addressNormalized) ?? null,
          }))
        : res.items.map((r) => ({
            id: r.id,
            canonicalId: r.canonicalId,
            network: r.network,
            address: r.address,
            name: r.name,
            symbol: r.symbol,
            decimals: r.decimals,
            origin: r.origin,
            launchPlatform: r.launchPlatform,
            mintAuthority: r.mintAuthority,
            freezeAuthority: r.freezeAuthority,
            verificationStatus: r.verificationStatus,
            riskStatus: r.riskStatus,
            tradabilityStatus: r.tradabilityStatus,
            graduated: r.graduated,
            bondingCurveProgressPct: r.bondingCurveProgressPct,
            primaryPoolAddress: r.primaryPoolAddress,
            firstDiscoveredAt: r.firstDiscoveredAt,
            tokenCreatedAt: r.tokenCreatedAt,
            graduatedAt: gradTimestamps.get(r.addressNormalized) ?? null,
            lastMarketDataUpdatedAt: r.lastMarketDataUpdatedAt,
          }));

      if (isCompact) {
        return {
          page: q.page,
          limit: q.limit,
          total: res.total,
          records,
        };
      }

      return {
        page: q.page,
        limit: q.limit,
        total: res.total,
        items: enrichSpotAssetsWithActivityCache(catalogSpots ?? []),
        records,
      };
    },
  );

  const freshness =
    q.network === "robinhood"
      ? null
      : await getMarketDataFreshness("solana");

  return NextResponse.json(
    {
      ...payload,
      lastUpdatedAt: freshness?.lastUpdatedAt ?? null,
      lastUpdatedAtMs: freshness?.lastUpdatedAtMs ?? null,
      isStale: freshness?.isStale ?? false,
      staleThresholdMs:
        freshness?.staleThresholdMs ?? resolveMarketStaleThresholdMs(),
      fetchedAt: Date.now(),
    },
    {
      headers: {
        "Cache-Control": "public, s-maxage=15, stale-while-revalidate=30",
      },
    },
  );
}
