import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

describe("Multi-chain /api/markets/* routes", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("aggregates All Markets in /api/markets/discover without mixing spot/perp or failing on partial provider outage", async () => {
    vi.doMock("@/lib/market-engine", async () => {
      const actual = await vi.importActual<typeof import("@/lib/market-engine")>(
        "@/lib/market-engine",
      );
      return {
        ...actual,
        marketDataEngine: {
          discoverTokens: vi.fn(async (q: { network?: string }) => {
            if (q.network === "robinhood") {
              return {
                status: "unavailable",
                data: null,
                providerName: "CoinGecko Onchain",
                unavailableReason: "Robinhood rate limited",
                cached: false,
                fetchedAt: 1000,
              };
            }
            return {
              status: "live",
              data: [
                {
                  kind: "spot",
                  canonicalId: "spot:solana:JupMint",
                  network: "solana",
                  address: "JupMint",
                  addressNormalized: "JupMint",
                  name: "Jupiter",
                  symbol: "JUP",
                  decimals: 6,
                  metadata: { logoUrl: null },
                  primaryPoolAddress: "Pool1",
                  dexId: "pumpswap",
                  priceUsd: 0.85,
                  liquidityUsd: 500_000,
                  volume24hUsd: 200_000,
                  change24hPct: 3.1,
                  provider: "CoinGecko Onchain",
                  updatedAt: 1000,
                },
              ],
              providerName: "CoinGecko Onchain",
              unavailableReason: null,
              cached: false,
              fetchedAt: 1000,
            };
          }),
          discoverPerpMarkets: vi.fn(async () => ({
            status: "live",
            data: [
              {
                kind: "perp",
                canonicalId: "perp:hyperliquid:BTC",
                venue: "hyperliquid",
                symbol: "BTC",
                markPrice: 60000,
                oraclePrice: 60005,
                midPrice: 60002,
                fundingRate: 0.0000125,
                openInterestUsd: 100_000_000,
                volume24hUsd: 2_000_000_000,
                maxLeverage: 40,
                szDecimals: 5,
                isActive: true,
                provider: "Hyperliquid",
                updatedAt: 1000,
              },
            ],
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
    const body = (await res.json()) as {
      spotAssets: Array<{ kind: string }>;
      perpMarkets: Array<{ kind: string }>;
      providerStatus: {
        robinhood: { status: string };
        solana: { status: string };
        hyperliquid: { status: string };
      };
    };

    expect(body.spotAssets).toHaveLength(1);
    expect(body.spotAssets[0]?.kind).toBe("spot");
    expect(body.perpMarkets).toHaveLength(1);
    expect(body.perpMarkets[0]?.kind).toBe("perp");
    expect(body.providerStatus.robinhood.status).toBe("unavailable");
    expect(body.providerStatus.solana.status).toBe("live");
    expect(body.providerStatus.hyperliquid.status).toBe("live");

    const badRes = await route.GET(
      new NextRequest(
        "http://localhost:3006/api/markets/discover?ecosystem=unknown",
      ),
    );
    expect(badRes.status).toBe(400);
  });

  it("enforces guest default vs authenticated persistence on /api/markets/preferences and /api/markets/watchlist", async () => {
    vi.doMock("@/lib/auth/session", () => ({
      getServerSession: async () => null,
    }));

    const prefRoute = await import("@/app/api/markets/preferences/route");
    const guestGet = await prefRoute.GET();
    expect(guestGet.status).toBe(200);
    expect(await guestGet.json()).toEqual({
      preferredMarketChain: "all",
      isAuthenticated: false,
    });

    const guestPatch = await prefRoute.PATCH(
      new NextRequest("http://localhost:3006/api/markets/preferences", {
        method: "PATCH",
        body: JSON.stringify({ preferredMarketChain: "solana" }),
      }),
    );
    expect(guestPatch.status).toBe(401);

    const wlRoute = await import("@/app/api/markets/watchlist/route");
    const guestWlGet = await wlRoute.GET();
    expect(guestWlGet.status).toBe(401);

    const guestWlPost = await wlRoute.POST(
      new NextRequest("http://localhost:3006/api/markets/watchlist", {
        method: "POST",
        body: JSON.stringify({ kind: "perp", venue: "hyperliquid", symbol: "BTC" }),
      }),
    );
    expect(guestWlPost.status).toBe(401);
  });

  it("validates /api/markets/ohlcv and /api/markets/orderbook parameters", async () => {
    const ohlcvRoute = await import("@/app/api/markets/ohlcv/route");
    const badOhlcv = await ohlcvRoute.GET(
      new NextRequest("http://localhost:3006/api/markets/ohlcv?kind=invalid"),
    );
    expect(badOhlcv.status).toBe(400);

    const bookRoute = await import("@/app/api/markets/orderbook/route");
    const badBook = await bookRoute.GET(
      new NextRequest("http://localhost:3006/api/markets/orderbook"),
    );
    expect(badBook.status).toBe(400);
  });

  it("falls back to secondary pool in /api/markets/ohlcv when primary pool returns unavailable", async () => {
    vi.doMock("@/lib/market-engine", async () => {
      const actual = await vi.importActual<typeof import("@/lib/market-engine")>(
        "@/lib/market-engine",
      );
      return {
        ...actual,
        marketDataEngine: {
          getHistoricalOhlc: vi.fn(async (q: { assetOrPool: string }) => {
            if (q.assetOrPool === "PrimaryEmpty") {
              return {
                status: "unavailable",
                data: null,
                providerName: "CoinGecko Onchain",
                unavailableReason: "Empty pool",
                cached: false,
                fetchedAt: 1000,
              };
            }
            return {
              status: "live",
              data: [{ time: 1796212800, open: 0.047, high: 0.048, low: 0.046, close: 0.0475, volume: 1000 }],
              providerName: "GeckoTerminal (Fallback)",
              unavailableReason: null,
              cached: false,
              fetchedAt: 1000,
            };
          }),
        },
      };
    });

    const ohlcvRoute = await import("@/app/api/markets/ohlcv/route");
    const res = await ohlcvRoute.GET(
      new NextRequest(
        "http://localhost:3006/api/markets/ohlcv?kind=spot&networkOrVenue=solana&assetOrPool=PrimaryEmpty&fallbackPools=SecondaryPool&timeframe=1h",
      ),
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      status: string;
      activePool: string;
      providerName: string;
      candles: unknown[];
    };
    expect(json.status).toBe("live");
    expect(json.activePool).toBe("SecondaryPool");
    expect(json.providerName).toBe("GeckoTerminal (Fallback)");
    expect(json.candles).toHaveLength(1);
  });

  it("filters ungraduated, bonding-curve, and unknown-status assets before computing totalSpot and pagination when graduatedOnly=true", async () => {
    vi.doMock("@/lib/market-engine", async () => {
      const actual = await vi.importActual<typeof import("@/lib/market-engine")>(
        "@/lib/market-engine",
      );
      return {
        ...actual,
        marketDataEngine: {
          discoverTokens: vi.fn(async () => ({
            status: "live",
            data: [
              {
                kind: "spot",
                canonicalId: "spot:solana:PumpFun1",
                network: "solana",
                address: "PumpFun1",
                addressNormalized: "PumpFun1",
                name: "Pump Token",
                symbol: "PUMP1",
                decimals: 6,
                metadata: { logoUrl: null },
                primaryPoolAddress: "PoolPF1",
                dexId: "pump-fun",
                priceUsd: 0.001,
                liquidityUsd: 10_000,
                volume24hUsd: 900_000,
                change24hPct: 5,
                provider: "CoinGecko Onchain",
                updatedAt: 1000,
              },
              {
                kind: "spot",
                canonicalId: "spot:solana:MeteoraDbc1",
                network: "solana",
                address: "MeteoraDbc1",
                addressNormalized: "MeteoraDbc1",
                name: "DBC Token",
                symbol: "DBC1",
                decimals: 6,
                metadata: { logoUrl: null },
                primaryPoolAddress: "PoolDBC1",
                dexId: "meteora_dbc",
                priceUsd: 0.002,
                liquidityUsd: 15_000,
                volume24hUsd: 800_000,
                change24hPct: 4,
                provider: "HAFNIR Catalog",
                updatedAt: 1000,
              },
              {
                kind: "spot",
                canonicalId: "spot:solana:UnknownGrad",
                network: "solana",
                address: "UnknownGrad",
                addressNormalized: "UnknownGrad",
                name: "Unknown Status",
                symbol: "UNK",
                decimals: 6,
                metadata: { logoUrl: null },
                primaryPoolAddress: "PoolUnk",
                dexId: "unknown",
                priceUsd: 0.01,
                liquidityUsd: 20_000,
                volume24hUsd: 700_000,
                change24hPct: 2,
                provider: "CoinGecko Onchain",
                updatedAt: 1000,
              },
              {
                kind: "spot",
                canonicalId: "spot:solana:GradRaydium",
                network: "solana",
                address: "GradRaydium",
                addressNormalized: "GradRaydium",
                name: "Raydium Token",
                symbol: "RAY1",
                decimals: 6,
                metadata: { logoUrl: null },
                primaryPoolAddress: "PoolRay1",
                dexId: "raydium",
                priceUsd: 1.5,
                liquidityUsd: 500_000,
                volume24hUsd: 600_000,
                change24hPct: 1,
                provider: "CoinGecko Onchain",
                updatedAt: 1000,
              },
              {
                kind: "spot",
                canonicalId: "spot:solana:GradPumpSwap",
                network: "solana",
                address: "GradPumpSwap",
                addressNormalized: "GradPumpSwap",
                name: "Graduated PumpSwap",
                symbol: "PSWP",
                decimals: 6,
                metadata: { logoUrl: null },
                primaryPoolAddress: "PoolPS1",
                dexId: "pumpswap",
                priceUsd: 0.25,
                liquidityUsd: 120_000,
                volume24hUsd: 500_000,
                change24hPct: 8,
                provider: "CoinGecko Onchain",
                updatedAt: 1000,
              },
              {
                kind: "spot",
                canonicalId: "spot:solana:GradOrca",
                network: "solana",
                address: "GradOrca",
                addressNormalized: "GradOrca",
                name: "Orca Token",
                symbol: "ORCA1",
                decimals: 6,
                metadata: { logoUrl: null },
                primaryPoolAddress: "PoolOrca1",
                dexId: "orca",
                priceUsd: 2.1,
                liquidityUsd: 400_000,
                volume24hUsd: 400_000,
                change24hPct: 3,
                provider: "CoinGecko Onchain",
                updatedAt: 1000,
              },
            ],
            providerName: "CoinGecko Onchain",
            unavailableReason: null,
            cached: false,
            fetchedAt: 1000,
          })),
          discoverPerpMarkets: vi.fn(),
        },
      };
    });

    const route = await import("@/app/api/markets/discover/route");
    const res = await route.GET(
      new NextRequest(
        "http://localhost:3006/api/markets/discover?ecosystem=solana&kind=spot&graduatedOnly=true&page=1&limit=2",
      ),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      totalSpot: number;
      spotAssets: Array<{ symbol: string }>;
    };

    // Only the 3 confirmed graduated tokens (RAY1, PSWP, ORCA1) count toward totalSpot
    expect(body.totalSpot).toBe(3);
    expect(body.spotAssets.map((s) => s.symbol)).toEqual(["RAY1", "PSWP"]);
  });
});
