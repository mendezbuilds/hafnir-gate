import { beforeEach, describe, expect, it, vi } from "vitest";

describe("Milestone 3 data services and protected APIs", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    delete process.env.COINGECKO_API_KEY;
    delete process.env.DATABASE_URL;
  });

  it("returns explicit unavailable market state without fabricating prices when COINGECKO_API_KEY is missing", async () => {
    const { getMarketDataSnapshot } = await import(
      "@/lib/services/market-data"
    );
    const snapshot = await getMarketDataSnapshot();

    expect(snapshot.status).toBe("unavailable");
    expect(snapshot.volume24hUsd).toBeNull();
    expect(snapshot.marketCapUsd).toBeNull();
    expect(snapshot.trendingAssets).toEqual([]);
    expect(snapshot.unavailableReason).toContain("COINGECKO_API_KEY");
  });

  it("returns 401 on protected /api/dashboard/overview and /api/activity when unauthenticated", async () => {
    vi.doMock("@/lib/auth/session", () => ({
      getServerSession: async () => null,
    }));

    const overviewRoute = await import("@/app/api/dashboard/overview/route");
    const activityRoute = await import("@/app/api/activity/route");

    const res1 = await overviewRoute.GET();
    expect(res1.status).toBe(401);

    const res2 = await activityRoute.GET();
    expect(res2.status).toBe(401);
  });

  it("distinguishes genuine 0.0000 SOL balance from Solana RPC failure", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { value: 0 } }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(new Response("rate limited", { status: 429 }))
      .mockResolvedValueOnce(new Response("rate limited", { status: 429 }));

    const { fetchSolanaNativeBalance } = await import("@/lib/services/portfolio");

    const zeroRes = await fetchSolanaNativeBalance(
      "GGvDJmAbnksTzfHieZBPq2BevurMgeS9PXUbRGQDMJbf",
    );
    expect(zeroRes).toEqual({ ok: true, formatted: "0.0000", numeric: 0 });

    const failRes = await fetchSolanaNativeBalance(
      "GGvDJmAbnksTzfHieZBPq2BevurMgeS9PXUbRGQDMJbf",
    );
    expect(failRes.ok).toBe(false);
    if (!failRes.ok) {
      expect(failRes.error).toContain("429");
    }

    fetchSpy.mockRestore();
  });

  it("authenticates CoinGecko with x-cg-demo-api-key, caches responses, and preserves unavailable state on errors", async () => {
    process.env.COINGECKO_API_KEY = "CG-test-key";
    const { getMarketDataSnapshot, resetMarketDataCacheForTests } = await import(
      "@/lib/services/market-data"
    );
    resetMarketDataCacheForTests();

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          {
            id: "ethereum",
            symbol: "eth",
            name: "Ethereum",
            current_price: 1680.55,
            market_cap: 205483415448,
            total_volume: 9381620349,
            price_change_percentage_24h: -1.65,
          },
          {
            id: "solana",
            symbol: "sol",
            name: "Solana",
            current_price: 72.54,
            market_cap: 42988102387,
            total_volume: 2208561975,
            price_change_percentage_24h: -1.46,
          },
        ]),
        { status: 200 },
      ),
    );

    const first = await getMarketDataSnapshot();
    const second = await getMarketDataSnapshot();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [, init] = fetchSpy.mock.calls[0];
    expect((init?.headers as Record<string, string>)["x-cg-demo-api-key"]).toBe(
      "CG-test-key",
    );
    expect(first.status).toBe("live");
    expect(first.nativePricesUsd.ETH).toBe(1680.55);
    expect(first.nativePricesUsd.SOL).toBe(72.54);
    expect(second).toEqual(first);

    resetMarketDataCacheForTests();
    fetchSpy.mockResolvedValueOnce(new Response("rate limited", { status: 429 }));
    const failed = await getMarketDataSnapshot();
    expect(failed.status).toBe("unavailable");
    expect(failed.nativePricesUsd).toEqual({});

    fetchSpy.mockRestore();
  });

  it("caches CoinGecko OHLC candlestick series and handles 429 rate limits", async () => {
    process.env.COINGECKO_API_KEY = "CG-test-key";
    const { getAssetMarketHistory, resetMarketDataCacheForTests } =
      await import("@/lib/services/market-data");
    resetMarketDataCacheForTests();

    const nowMs = Date.now();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          [nowMs - 3600_000, 70.0, 71.2, 69.5, 70.8],
          [nowMs - 1800_000, 70.8, 72.1, 70.4, 71.9],
          [nowMs - 600_000, 71.9, 73.0, 71.5, 72.54],
        ]),
        { status: 200 },
      ),
    );

    const firstRes = await getAssetMarketHistory("SOL", "24H");
    const cachedRes = await getAssetMarketHistory("SOL", "24H");

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(firstRes.status).toBe("live");
    expect(firstRes.seriesType).toBe("candlestick");
    expect(firstRes.intervalLabel).toBe("30m");
    expect(firstRes.candles).toHaveLength(3);
    expect(firstRes.highUsd).toBe(73.0);
    expect(firstRes.lowUsd).toBe(69.5);
    expect(cachedRes.cached).toBe(true);
    expect(cachedRes.candles).toHaveLength(3);

    // Rate-limit handling returns unavailable without fabricating candles
    resetMarketDataCacheForTests();
    fetchSpy.mockResolvedValueOnce(new Response("rate limited", { status: 429 }));
    const rateLimited = await getAssetMarketHistory("POL", "7D");
    expect(rateLimited.status).toBe("unavailable");
    expect(rateLimited.candles).toEqual([]);
    expect(rateLimited.unavailableReason).toContain("429");

    fetchSpy.mockRestore();
  });

  it("protects /api/market/history with 401 and validates asset/timeframe with 400", async () => {
    vi.doMock("@/lib/auth/session", () => ({
      getServerSession: async () => null,
    }));

    const { NextRequest } = await import("next/server");
    const historyRoute = await import("@/app/api/market/history/route");

    const unauthRes = await historyRoute.GET(
      new NextRequest("http://localhost:3006/api/market/history?asset=SOL&timeframe=24H"),
    );
    expect(unauthRes.status).toBe(401);

    vi.resetModules();
    vi.doMock("@/lib/auth/session", () => ({
      getServerSession: async () => ({
        user: { id: "u1", name: "Alex", emailVerified: true },
      }),
    }));

    const authedRoute = await import("@/app/api/market/history/route");
    const badAssetRes = await authedRoute.GET(
      new NextRequest("http://localhost:3006/api/market/history?asset=DOGE&timeframe=24H"),
    );
    expect(badAssetRes.status).toBe(400);

    const badTfRes = await authedRoute.GET(
      new NextRequest("http://localhost:3006/api/market/history?asset=SOL&timeframe=1H"),
    );
    expect(badTfRes.status).toBe(400);
  });
});
