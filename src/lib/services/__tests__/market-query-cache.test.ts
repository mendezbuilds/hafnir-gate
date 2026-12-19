import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cachedMarketQuery,
  getMarketQueryCacheStats,
  invalidateMarketQueryCache,
} from "../market-query-cache";

describe("market-query-cache (singleflight + TTL cache)", () => {
  beforeEach(() => {
    invalidateMarketQueryCache();
  });

  it("coalesces concurrent identical requests into a single loader call", async () => {
    let resolveLoader!: (value: { ok: boolean; count: number }) => void;
    const loader = vi.fn(
      () =>
        new Promise<{ ok: boolean; count: number }>((resolve) => {
          resolveLoader = resolve;
        }),
    );

    const promises = Array.from({ length: 10 }, () =>
      cachedMarketQuery("catalog_list:solana", 10_000, loader, {
        bypassInTest: false,
      }),
    );

    expect(loader).toHaveBeenCalledTimes(1);
    expect(getMarketQueryCacheStats().inFlight).toBe(1);

    resolveLoader({ ok: true, count: 42 });
    const results = await Promise.all(promises);

    expect(results).toHaveLength(10);
    for (const r of results) {
      expect(r).toEqual({ ok: true, count: 42 });
    }
    expect(getMarketQueryCacheStats().inFlight).toBe(0);
    expect(getMarketQueryCacheStats().entries).toBe(1);
  });

  it("serves cached entries within TTL and reloads after TTL expiry", async () => {
    vi.useFakeTimers();
    try {
      let seq = 0;
      const loader = vi.fn(async () => ({ seq: ++seq }));

      const first = await cachedMarketQuery("live_updates:solana", 5_000, loader, {
        bypassInTest: false,
      });
      const second = await cachedMarketQuery(
        "live_updates:solana",
        5_000,
        loader,
        { bypassInTest: false },
      );

      expect(first).toEqual({ seq: 1 });
      expect(second).toEqual({ seq: 1 });
      expect(loader).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(5_100);

      const third = await cachedMarketQuery("live_updates:solana", 5_000, loader, {
        bypassInTest: false,
      });
      expect(third).toEqual({ seq: 2 });
      expect(loader).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("invalidates only matching cache key prefixes", async () => {
    const loaderA = vi.fn(async () => "A");
    const loaderB = vi.fn(async () => "B");

    await cachedMarketQuery("catalog_list:a", 10_000, loaderA, {
      bypassInTest: false,
    });
    await cachedMarketQuery("market_intelligence:10", 10_000, loaderB, {
      bypassInTest: false,
    });

    invalidateMarketQueryCache("catalog_list:");

    await cachedMarketQuery("catalog_list:a", 10_000, loaderA, {
      bypassInTest: false,
    });
    await cachedMarketQuery("market_intelligence:10", 10_000, loaderB, {
      bypassInTest: false,
    });

    expect(loaderA).toHaveBeenCalledTimes(2);
    expect(loaderB).toHaveBeenCalledTimes(1);
  });
});
