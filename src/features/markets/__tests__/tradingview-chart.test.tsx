// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HistoricalMarketChart } from "@/features/trading/components/HistoricalMarketChart";
import { OhlcCandlestickChart } from "../components/OhlcCandlestickChart";
import {
  candlesToTvBars,
  computeTvPriceScale,
  createHafnirHistoryTradingViewDatafeed,
  createHafnirTradingViewDatafeed,
  encodeHafnirTvSymbol,
  engineTimeframeToTvResolution,
  historyTimeframeToTvResolution,
  tvResolutionToEngineTimeframe,
} from "../lib/tradingview-datafeed";

function renderWithQuery(ui: React.ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("TradingView Advanced Charts datafeed & integration", () => {
  const originalEnabled = process.env.NEXT_PUBLIC_TRADINGVIEW_ADVANCED_ENABLED;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.NEXT_PUBLIC_TRADINGVIEW_ADVANCED_ENABLED;
    delete window.TradingView;
  });

  afterEach(() => {
    if (originalEnabled === undefined) {
      delete process.env.NEXT_PUBLIC_TRADINGVIEW_ADVANCED_ENABLED;
    } else {
      process.env.NEXT_PUBLIC_TRADINGVIEW_ADVANCED_ENABLED = originalEnabled;
    }
    delete window.TradingView;
    vi.restoreAllMocks();
  });

  it("maps resolutions and timeframes cleanly both ways", () => {
    expect(tvResolutionToEngineTimeframe("1")).toBe("1m");
    expect(tvResolutionToEngineTimeframe("5")).toBe("5m");
    expect(tvResolutionToEngineTimeframe("15")).toBe("15m");
    expect(tvResolutionToEngineTimeframe("60")).toBe("1h");
    expect(tvResolutionToEngineTimeframe("240")).toBe("4h");
    expect(tvResolutionToEngineTimeframe("1D")).toBe("1d");
    expect(tvResolutionToEngineTimeframe("1W")).toBe("1w");

    expect(engineTimeframeToTvResolution("1m")).toBe("1");
    expect(engineTimeframeToTvResolution("1h")).toBe("60");
    expect(engineTimeframeToTvResolution("1d")).toBe("1D");
    expect(engineTimeframeToTvResolution("1w")).toBe("1W");
  });

  it("computes high-precision pricescale for low-priced tokens", () => {
    expect(computeTvPriceScale(0.0000042)).toBe(1_000_000_000);
    expect(computeTvPriceScale(0.00005)).toBe(100_000_000);
    expect(computeTvPriceScale(0.005)).toBe(1_000_000);
    expect(computeTvPriceScale(1.25)).toBe(10_000);
    expect(computeTvPriceScale(145.5)).toBe(100);
    expect(computeTvPriceScale(null)).toBe(10_000);
  });

  it("sorts, deduplicates, and converts OHLC candles to ms TradingView bars", () => {
    const bars = candlesToTvBars([
      { time: 1700000060, open: 2, high: 3, low: 1.5, close: 2.5, volume: 200 },
      { time: 1700000000, open: 1, high: 2, low: 0.9, close: 1.8, volume: 100 },
      { time: 1700000000, open: 1, high: 2.1, low: 0.9, close: 1.9, volume: 120 },
    ]);

    expect(bars).toHaveLength(2);
    expect(bars[0]).toEqual({
      time: 1700000000_000,
      open: 1,
      high: 2.1,
      low: 0.9,
      close: 1.9,
      volume: 120,
    });
    expect(bars[1]!.time).toBe(1700000060_000);
  });

  it("resolves symbol and returns bars from /api/markets/ohlcv", async () => {
    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      requestedUrls.push(String(url));
      return new Response(
        JSON.stringify({
          status: "live",
          providerName: "CoinGecko Onchain",
          unavailableReason: null,
          candles: [
            {
              time: 1700000000,
              open: 0.0004,
              high: 0.0005,
              low: 0.00039,
              close: 0.00048,
              volume: 95_000,
            },
          ],
          cached: false,
          fetchedAt: Date.now(),
        }),
        { status: 200 },
      );
    });

    const target = {
      kind: "spot" as const,
      networkOrVenue: "solana" as const,
      assetOrPool: "PoolAddr111",
      label: "MEME",
    };
    const datafeed = createHafnirTradingViewDatafeed(target);

    const symbolInfo = await new Promise<{
      name: string;
      pricescale: number;
      exchange: string;
    }>((resolve, reject) => {
      datafeed.resolveSymbol(
        encodeHafnirTvSymbol(target),
        resolve,
        reject,
      );
    });

    expect(symbolInfo.name).toBe("MEME/USD");
    expect(symbolInfo.exchange).toBe("SOLANA");
    expect(symbolInfo.pricescale).toBe(10_000_000);

    const barsResult = await new Promise<{
      bars: Array<{ time: number; close: number }>;
      noData?: boolean;
    }>((resolve, reject) => {
      datafeed.getBars(
        symbolInfo as never,
        "60",
        { from: 1699990000, to: 1700100000, firstDataRequest: true },
        (bars, meta) => resolve({ bars, noData: meta.noData }),
        reject,
      );
    });

    expect(barsResult.noData).toBe(false);
    expect(barsResult.bars).toHaveLength(1);
    expect(barsResult.bars[0]!.time).toBe(1700000000_000);
    expect(requestedUrls[0]).toContain("/api/markets/ohlcv");
    expect(requestedUrls[0]).toContain("timeframe=1h");
  });

  it("mounts TradingView widget when window.TradingView is present and lets user toggle back to Lite", async () => {
    const removeSpy = vi.fn();
    let mountedOptions: Record<string, unknown> | null = null;

    class MockTvWidget {
      constructor(options: Record<string, unknown>) {
        mountedOptions = options;
      }
      remove = removeSpy;
      onChartReady(cb: () => void) {
        cb();
      }
    }

    window.TradingView = {
      widget: MockTvWidget as never,
    };

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "live",
          providerName: "CoinGecko Onchain",
          unavailableReason: null,
          candles: [
            {
              time: 1700000000,
              open: 1.2,
              high: 1.3,
              low: 1.15,
              close: 1.25,
              volume: 50_000,
            },
          ],
          cached: false,
          fetchedAt: Date.now(),
        }),
        { status: 200 },
      ),
    );

    renderWithQuery(
      <OhlcCandlestickChart
        kind="spot"
        networkOrVenue="solana"
        assetOrPool="PoolAddr111"
        label="JUP"
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("tradingview-advanced-chart")).toBeTruthy();
      expect(mountedOptions).not.toBeNull();
    });

    expect(mountedOptions!["theme"]).toBe("dark");
    expect(mountedOptions!["library_path"]).toBe("/charting_library/");

    // User can toggle seamlessly to the clean Lite chart
    fireEvent.click(screen.getByRole("button", { name: "Lite" }));

    await waitFor(() => {
      expect(removeSpy).toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "1H" })).toBeTruthy();
    });
  });

  it("encodes TradingView symbols without colons per CL v34 spec", () => {
    const encoded = encodeHafnirTvSymbol({
      kind: "spot",
      networkOrVenue: "solana",
      assetOrPool: "PoolAddr111",
      label: "MEME",
    });
    expect(encoded).not.toContain(":");
    expect(encoded).toBe("spot__solana__PoolAddr111__MEME");
  });

  it("feeds HistoricalMarketChart from /api/market/history and mounts TradingView widget with Lite toggle", async () => {
    const removeSpy = vi.fn();
    let mountedOptions: Record<string, unknown> | null = null;

    class MockTvWidget {
      constructor(options: Record<string, unknown>) {
        mountedOptions = options;
      }
      remove = removeSpy;
      onChartReady(cb: () => void) {
        cb();
      }
    }

    window.TradingView = {
      widget: MockTvWidget as never,
    };

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "live",
          unavailableReason: null,
          candles: [
            {
              time: 1700000000,
              open: 140,
              high: 145,
              low: 138,
              close: 144,
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const histFeed = createHafnirHistoryTradingViewDatafeed("SOL");
    expect(historyTimeframeToTvResolution("24H")).toBe("30");
    expect(historyTimeframeToTvResolution("7D")).toBe("240");
    expect(historyTimeframeToTvResolution("1Y")).toBe("1W");

    const info = await new Promise<{ name: string; exchange: string }>(
      (resolve, reject) => {
        histFeed.resolveSymbol("history__SOL", resolve, reject);
      },
    );
    expect(info.name).toBe("SOL/USD");
    expect(info.exchange).toBe("HAFNIR");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/market/history?asset=SOL&timeframe=24H"),
    );

    renderWithQuery(
      <HistoricalMarketChart
        initialData={{
          status: "live",
          providerName: "CoinGecko",
          unavailableReason: null,
          asset: "SOL",
          assetName: "Solana",
          timeframe: "24H",
          intervalLabel: "30m",
          seriesType: "candlestick",
          candles: [
            {
              time: 1700000000,
              open: 140,
              high: 145,
              low: 138,
              close: 144,
            },
          ],
          currentPriceUsd: 144,
          changePct: 2.5,
          highUsd: 145,
          lowUsd: 138,
          cached: false,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("tradingview-advanced-chart")).toBeTruthy();
      expect(mountedOptions).not.toBeNull();
    });

    expect(mountedOptions!["symbol"]).toBe("history__SOL");
    expect(mountedOptions!["interval"]).toBe("30");

    fireEvent.click(screen.getByRole("button", { name: "Lite" }));
    await waitFor(() => {
      expect(removeSpy).toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "24H" })).toBeTruthy();
    });
  });
});
