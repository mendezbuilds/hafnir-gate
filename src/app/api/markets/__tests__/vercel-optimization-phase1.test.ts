import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

describe("Phase 1 Vercel Optimization: Caching, Decoupling & Compact Payloads", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("GET /api/markets/health reports providerStatus without calling discovery or sync", async () => {
    const discoverSpy = vi.fn();
    vi.doMock("@/lib/market-engine", async () => {
      const actual = await vi.importActual<typeof import("@/lib/market-engine")>(
        "@/lib/market-engine",
      );
      return {
        ...actual,
        marketDataEngine: {
          ...actual.marketDataEngine,
          discoverTokens: discoverSpy,
          discoverPerpMarkets: discoverSpy,
          discoverPools: discoverSpy,
        },
      };
    });

    const route = await import("@/app/api/markets/health/route");
    const res = await route.GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe(
      "public, s-maxage=30, stale-while-revalidate=60",
    );

    const body = (await res.json()) as {
      providerStatus: {
        robinhood: { status: string };
        solana: { status: string };
        hyperliquid: { status: string };
      };
    };
    expect(body.providerStatus.robinhood.status).toBe("live");
    expect(body.providerStatus.solana.status).toBe("live");
    expect(body.providerStatus.hyperliquid.status).toBe("live");
    expect(discoverSpy).not.toHaveBeenCalled();
  });

  it("GET /api/markets/discover never calls syncExternalMarketsToCatalog even without sync=false, and skips CDN cache on unavailable providers", async () => {
    const syncSpy = vi.fn();
    vi.doMock("@/lib/services/external-discovery", () => ({
      syncExternalMarketsToCatalog: syncSpy,
    }));
    vi.doMock("@/lib/market-engine", async () => {
      const actual = await vi.importActual<typeof import("@/lib/market-engine")>(
        "@/lib/market-engine",
      );
      return {
        ...actual,
        marketDataEngine: {
          discoverTokens: vi.fn(async () => ({
            status: "unavailable",
            data: null,
            providerName: "CoinGecko Onchain",
            unavailableReason: "Rate limited",
            cached: false,
            fetchedAt: 1000,
          })),
          discoverPerpMarkets: vi.fn(async () => ({
            status: "live",
            data: [],
            providerName: "Hyperliquid",
            unavailableReason: null,
            cached: false,
            fetchedAt: 1000,
          })),
        },
      };
    });

    const route = await import("@/app/api/markets/discover/route");
    const res = await route.GET(
      new NextRequest("http://localhost:3006/api/markets/discover?ecosystem=solana"),
    );
    expect(res.status).toBe(200);
    expect(syncSpy).not.toHaveBeenCalled();
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("GET /api/markets/discover sets public s-maxage=15 when all requested providers are live", async () => {
    vi.doMock("@/lib/market-engine", async () => {
      const actual = await vi.importActual<typeof import("@/lib/market-engine")>(
        "@/lib/market-engine",
      );
      return {
        ...actual,
        marketDataEngine: {
          discoverTokens: vi.fn(async () => ({
            status: "live",
            data: [],
            providerName: "CoinGecko Onchain",
            unavailableReason: null,
            cached: false,
            fetchedAt: 1000,
          })),
          discoverPerpMarkets: vi.fn(async () => ({
            status: "live",
            data: [],
            providerName: "Hyperliquid",
            unavailableReason: null,
            cached: false,
            fetchedAt: 1000,
          })),
        },
      };
    });

    const route = await import("@/app/api/markets/discover/route");
    const res = await route.GET(
      new NextRequest("http://localhost:3006/api/markets/discover?ecosystem=all"),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe(
      "public, s-maxage=15, stale-while-revalidate=30",
    );
  });

  it("GET /api/markets/catalog?compact=true omits redundant SpotAsset items and sets CDN Cache-Control", async () => {
    const enrichTradeCountsSpy = vi.fn(async (items: unknown[]) => items);
    vi.doMock("@/lib/services/market-catalog", async () => {
      const actual = await vi.importActual<
        typeof import("@/lib/services/market-catalog")
      >("@/lib/services/market-catalog");
      return {
        ...actual,
        listCatalogAssets: vi.fn(async () => ({
          total: 1,
          items: [
            {
              id: "asset_1",
              canonicalId: "spot:solana:Mint1",
              network: "solana",
              address: "Mint1",
              addressNormalized: "Mint1",
              name: "Token One",
              symbol: "ONE",
              decimals: 6,
              origin: "pumpfun",
              launchPlatform: "pumpfun",
              mintAuthority: null,
              freezeAuthority: null,
              verificationStatus: "verified",
              riskStatus: "low",
              tradabilityStatus: "tradable",
              graduated: false,
              bondingCurveProgressPct: 50,
              primaryPoolAddress: null,
              firstDiscoveredAt: new Date(1000),
              tokenCreatedAt: new Date(900),
              lastMarketDataUpdatedAt: new Date(1000),
            },
          ],
        })),
        enrichCatalogAssetsWithDbTradeCounts: enrichTradeCountsSpy,
        listGraduationTimestampsByMint: vi.fn(async () => new Map()),
      };
    });

    const route = await import("@/app/api/markets/catalog/route");
    const res = await route.GET(
      new NextRequest(
        "http://localhost:3006/api/markets/catalog?network=solana&compact=true",
      ),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe(
      "public, s-maxage=15, stale-while-revalidate=30",
    );
    expect(enrichTradeCountsSpy).not.toHaveBeenCalled();

    const body = (await res.json()) as {
      items?: unknown;
      records: Array<{ canonicalId: string }>;
    };
    expect(body.items).toBeUndefined();
    expect(body.records).toHaveLength(1);
    expect(body.records[0]?.canonicalId).toBe("spot:solana:Mint1");
  });

  it("GET /api/markets/live performs a lightweight read without triggering background enrichment and sets short CDN caching", async () => {
    const resolveGradSpy = vi.fn();
    const refreshGradSpy = vi.fn();
    const refreshBondingSpy = vi.fn();

    vi.doMock("@/lib/services/external-discovery", () => ({
      resolveGraduatedPumpFunDexPoolsBatch: resolveGradSpy,
      refreshGraduatedMarketsBatch: refreshGradSpy,
      refreshBondingActivityBatch: refreshBondingSpy,
    }));
    vi.doMock("@/lib/services/market-catalog", async () => {
      const actual = await vi.importActual<
        typeof import("@/lib/services/market-catalog")
      >("@/lib/services/market-catalog");
      return {
        ...actual,
        listLiveMarketAssetUpdatesSince: vi.fn(async () => []),
      };
    });

    const route = await import("@/app/api/markets/live/route");
    const res = await route.GET(
      new NextRequest("http://localhost:3006/api/markets/live?network=solana&since=0"),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe(
      "public, s-maxage=4, stale-while-revalidate=6",
    );
    expect(resolveGradSpy).not.toHaveBeenCalled();
    expect(refreshGradSpy).not.toHaveBeenCalled();
    expect(refreshBondingSpy).not.toHaveBeenCalled();
  });

  it("GET /api/markets/terminal/solana/[address] keeps private Cache-Control and never publicly caches authenticated data", async () => {
    vi.doMock("@/lib/auth/session", () => ({
      getServerSession: vi.fn(async () => ({ user: { id: "user_1" } })),
    }));
    vi.doMock("@/lib/services/token-terminal", () => ({
      getSolanaTokenTerminalData: vi.fn(async () => ({
        mintAddress: "So11111111111111111111111111111111111111112",
        poolAddress: null,
        trades: [],
        tradesStatus: "unavailable",
        topTraders: [],
        holders: {
          status: "unavailable",
          top10Pct: null,
          totalSupplyFormatted: null,
          topHolders: [],
          reason: null,
        },
        developer: {
          address: null,
          source: null,
          authoritiesRevoked: null,
          mintAuthorityStatus: null,
          freezeAuthorityStatus: null,
          tokenProgram: null,
          isToken2022: false,
        },
        userPosition: {
          tradeCount: 1,
          totalBuySol: 0.5,
          totalSellSol: 0,
          lastTradeAtMs: 1000,
        },
        fetchedAt: 1000,
      })),
    }));

    const route = await import(
      "@/app/api/markets/terminal/solana/[address]/route"
    );
    const res = await route.GET(
      new NextRequest(
        "http://localhost:3006/api/markets/terminal/solana/So11111111111111111111111111111111111111112",
      ),
      {
        params: Promise.resolve({
          address: "So11111111111111111111111111111111111111112",
        }),
      },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=10");
  });
});
