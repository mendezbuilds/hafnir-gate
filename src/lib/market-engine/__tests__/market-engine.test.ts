import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildMarketCacheKey,
  buildPerpCanonicalId,
  buildSpotCanonicalId,
  CoinGeckoLegacyAdapter,
  getEcosystemDefinition,
  isEcosystemSupported,
  isPerpMarket,
  isSpotAsset,
  listEcosystems,
  MARKET_ECOSYSTEMS,
  MarketDataEngine,
  MarketEngineCache,
  supportsCapability,
  type MarketInstrument,
  type MarketResult,
  type PerpMarket,
  type SpotAsset,
} from "@/lib/market-engine";

describe("MARKET_ECOSYSTEMS registry", () => {
  it("contains valid, unique ecosystems for all, robinhood, solana, and hyperliquid", () => {
    const ecosystems = listEcosystems();
    const ids = ecosystems.map((e) => e.id);

    expect(ids).toEqual(["all", "robinhood", "solana", "hyperliquid"]);
    expect(new Set(ids).size).toBe(ids.length);

    expect(MARKET_ECOSYSTEMS.robinhood.supportedInstruments).toEqual(["spot"]);
    expect(MARKET_ECOSYSTEMS.solana.supportedInstruments).toEqual(["spot"]);
    expect(MARKET_ECOSYSTEMS.hyperliquid.supportedInstruments).toEqual(["perp"]);
    expect(MARKET_ECOSYSTEMS.all.supportedInstruments).toEqual(["spot", "perp"]);

    expect(isEcosystemSupported("solana")).toBe(true);
    expect(isEcosystemSupported("unknown-chain")).toBe(false);
    expect(getEcosystemDefinition("hyperliquid")?.displayName).toBe("Hyperliquid");
    expect(supportsCapability("solana", "bonding_curve")).toBe(true);
    expect(supportsCapability("robinhood", "bonding_curve")).toBe(false);
    expect(supportsCapability("hyperliquid", "order_book")).toBe(true);
  });
});

describe("Spot and Perpetual canonical type separation", () => {
  it("strictly distinguishes SpotAsset and PerpMarket and deduplicates ecosystem instruments", async () => {
    const spot: SpotAsset = {
      kind: "spot",
      canonicalId: buildSpotCanonicalId("robinhood", "0xAbCdEf"),
      network: "robinhood",
      address: "0xAbCdEf",
      addressNormalized: "0xabcdef",
      name: "Wrapped Ether",
      symbol: "ETH",
      decimals: 18,
      metadata: { logoUrl: null },
      primaryPoolAddress: "0x1111",
      dexId: "uniswap-v3-robinhood",
      priceUsd: 2000,
      liquidityUsd: 500_000,
      volume24hUsd: 120_000,
      change24hPct: 1.5,
      provider: "TestSpot",
      updatedAt: 1000,
    };

    const perp: PerpMarket = {
      kind: "perp",
      canonicalId: buildPerpCanonicalId("hyperliquid", "eth"),
      venue: "hyperliquid",
      symbol: "ETH",
      markPrice: 2001,
      oraclePrice: 2000.5,
      midPrice: 2000.8,
      fundingRate: 0.0000125,
      openInterestUsd: 1_500_000,
      volume24hUsd: 45_000_000,
      maxLeverage: 40,
      szDecimals: 4,
      isActive: true,
      provider: "TestPerp",
      updatedAt: 1000,
    };

    const list: MarketInstrument[] = [spot, perp];
    expect(list.filter(isSpotAsset)).toHaveLength(1);
    expect(list.filter(isPerpMarket)).toHaveLength(1);
    expect(spot.canonicalId).toBe("spot:robinhood:0xabcdef");
    expect(perp.canonicalId).toBe("perp:hyperliquid:ETH");

    const engine = new MarketDataEngine({
      cache: new MarketEngineCache(),
      tokenDiscoveryProviders: [
        {
          providerId: "test-spot",
          displayName: "TestSpot",
          discoverTokens: async (q) => ({
            status: "live",
            data: q.network === "robinhood" ? [spot, spot] : [],
            providerName: "TestSpot",
            unavailableReason: null,
            cached: false,
            fetchedAt: 1000,
          }),
        },
      ],
      perpDiscoveryProviders: [
        {
          providerId: "test-perp",
          displayName: "TestPerp",
          discoverPerpMarkets: async () => ({
            status: "live",
            data: [perp],
            providerName: "TestPerp",
            unavailableReason: null,
            cached: false,
            fetchedAt: 1000,
          }),
        },
      ],
    });

    const combined = await engine.discoverEcosystemInstruments("all");
    expect(combined.status).toBe("live");
    // Spot duplicate collapsed; spot + perp kept distinct
    expect(combined.data).toHaveLength(2);
    expect(combined.data?.map((i) => i.canonicalId)).toEqual([
      "spot:robinhood:0xabcdef",
      "perp:hyperliquid:ETH",
    ]);
  });
});

describe("MarketEngineCache", () => {
  it("expires entries after TTL, deduplicates concurrent in-flight requests, and enforces error cooldown", async () => {
    let clock = 1_000_000;
    const cache = new MarketEngineCache({
      ttlMs: 60_000,
      errorCooldownMs: 15_000,
      now: () => clock,
    });

    const key = buildMarketCacheKey({
      network: "solana",
      asset: "SOL",
      provider: "coingecko",
      timeframe: "24H",
    });
    expect(key).toBe("coingecko:solana:SOL:24H:-");

    let calls = 0;
    let resolveLoader!: (val: MarketResult<number>) => void;
    const loader = () => {
      calls += 1;
      return new Promise<MarketResult<number>>((resolve) => {
        resolveLoader = resolve;
      });
    };

    const p1 = cache.getOrLoad(key, loader);
    const p2 = cache.getOrLoad(key, loader);
    expect(calls).toBe(1);
    expect(cache.getInFlightCount()).toBe(1);

    resolveLoader({
      status: "live",
      data: 42,
      providerName: "Test",
      unavailableReason: null,
      cached: false,
      fetchedAt: clock,
    });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.data).toBe(42);
    expect(r1.cached).toBe(false);
    expect(r2.data).toBe(42);
    expect(r2.cached).toBe(true);
    expect(cache.getInFlightCount()).toBe(0);

    // Within TTL -> cached
    clock += 30_000;
    const r3 = await cache.getOrLoad(key, async () => {
      calls += 1;
      return {
        status: "live",
        data: 99,
        providerName: "Test",
        unavailableReason: null,
        cached: false,
        fetchedAt: clock,
      };
    });
    expect(calls).toBe(1);
    expect(r3.data).toBe(42);
    expect(r3.cached).toBe(true);

    // Past TTL -> reloads and hits error cooldown on failure
    clock += 31_000;
    const errRes = await cache.getOrLoad(key, async () => {
      calls += 1;
      throw new Error("Upstream 429");
    });
    expect(calls).toBe(2);
    expect(errRes.status).toBe("unavailable");
    expect(errRes.unavailableReason).toBe("Upstream 429");

    // Within 15s error cooldown -> does not re-hit upstream
    clock += 5_000;
    const cooledRes = await cache.getOrLoad(key, async () => {
      calls += 1;
      return {
        status: "live",
        data: 100,
        providerName: "Test",
        unavailableReason: null,
        cached: false,
        fetchedAt: clock,
      };
    });
    expect(calls).toBe(2);
    expect(cooledRes.status).toBe("unavailable");
    expect(cooledRes.cached).toBe(true);

    // Past 15s cooldown -> reloads successfully
    clock += 11_000;
    const recovered = await cache.getOrLoad(key, async () => {
      calls += 1;
      return {
        status: "live",
        data: 100,
        providerName: "Test",
        unavailableReason: null,
        cached: false,
        fetchedAt: clock,
      };
    });
    expect(calls).toBe(3);
    expect(recovered.status).toBe("live");
    expect(recovered.data).toBe(100);
  });
});

describe("MarketDataEngine unavailable states & legacy CoinGecko compatibility", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("returns explicit unavailable results when no provider is registered", async () => {
    const engine = new MarketDataEngine({ cache: new MarketEngineCache() });

    const tokens = await engine.discoverTokens({ network: "robinhood" });
    const perps = await engine.discoverPerpMarkets({ venue: "hyperliquid" });
    const book = await engine.getOrderBook({ venue: "hyperliquid", symbol: "BTC" });
    const curve = await engine.getBondingCurveState("SomeMint");

    expect(tokens.status).toBe("unavailable");
    expect(tokens.data).toBeNull();
    expect(perps.status).toBe("unavailable");
    expect(book.status).toBe("unavailable");
    expect(curve.status).toBe("unavailable");
  });

  it("wraps existing market-data.ts CoinGecko services without breaking contracts", async () => {
    process.env.COINGECKO_API_KEY = "CG-test-key";
    const { resetMarketDataCacheForTests } = await import(
      "@/lib/services/market-data"
    );
    resetMarketDataCacheForTests();

    const nowMs = Date.now();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              id: "solana",
              symbol: "sol",
              name: "Solana",
              current_price: 72.5,
              market_cap: 35_000_000_000,
              total_volume: 1_200_000_000,
              price_change_percentage_24h: 2.1,
            },
          ]),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([[nowMs - 1800_000, 71.0, 73.0, 70.5, 72.5]]),
          { status: 200 },
        ),
      );

    const adapter = new CoinGeckoLegacyAdapter();
    const engine = new MarketDataEngine({
      cache: new MarketEngineCache(),
      marketSnapshotProvider: adapter,
      historicalOhlcProviders: [adapter],
    });

    const snap = await engine.getMarketSnapshot();
    expect(snap.status).toBe("live");
    expect(snap.data?.nativePricesUsd.SOL).toBe(72.5);
    expect(snap.data?.spotAssets[0]?.kind).toBe("spot");

    const ohlc = await engine.getHistoricalOhlc({
      instrumentKind: "spot",
      networkOrVenue: "solana",
      assetOrPool: "SOL",
      timeframe: "24H",
    });
    expect(ohlc.status).toBe("live");
    expect(ohlc.data).toHaveLength(1);
    expect(ohlc.data?.[0]?.close).toBe(72.5);

    fetchSpy.mockRestore();
  });
});
