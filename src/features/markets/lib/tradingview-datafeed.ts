import type {
  ChainNetworkId,
  EngineTimeframe,
  OhlcCandle,
  PerpVenueId,
} from "@/lib/market-engine";

export type TradingViewResolution = string;

export interface TradingViewBar {
  /** Unix timestamp in milliseconds */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface TradingViewPeriodParams {
  from: number;
  to: number;
  countBack?: number;
  firstDataRequest?: boolean;
}

export interface TradingViewLibrarySymbolInfo {
  name: string;
  ticker: string;
  description: string;
  type: "crypto";
  session: "24x7";
  timezone: "Etc/UTC";
  exchange: string;
  listed_exchange: string;
  minmov: number;
  pricescale: number;
  has_intraday: boolean;
  has_daily: boolean;
  has_weekly_and_monthly: boolean;
  intraday_multipliers: string[];
  supported_resolutions: TradingViewResolution[];
  volume_precision: number;
  data_status: "streaming" | "pulsed" | "delayed_streaming";
  format: "price";
  currency_code: string;
}

export interface TradingViewDatafeedConfig {
  supported_resolutions: TradingViewResolution[];
  supports_marks: boolean;
  supports_timescale_marks: boolean;
  supports_time: boolean;
  supports_search: boolean;
  supports_group_request: boolean;
}

export interface TradingViewDatafeed {
  onReady: (callback: (config: TradingViewDatafeedConfig) => void) => void;
  searchSymbols: (
    userInput: string,
    exchange: string,
    symbolType: string,
    onResultReadyCallback: (items: unknown[]) => void,
  ) => void;
  resolveSymbol: (
    symbolName: string,
    onSymbolResolvedCallback: (symbolInfo: TradingViewLibrarySymbolInfo) => void,
    onResolveErrorCallback: (reason: string) => void,
  ) => void;
  getBars: (
    symbolInfo: TradingViewLibrarySymbolInfo,
    resolution: TradingViewResolution,
    periodParams: TradingViewPeriodParams,
    onHistoryCallback: (
      bars: TradingViewBar[],
      meta: { noData?: boolean },
    ) => void,
    onErrorCallback: (reason: string) => void,
  ) => void;
  subscribeBars: (
    symbolInfo: TradingViewLibrarySymbolInfo,
    resolution: TradingViewResolution,
    onRealtimeCallback: (bar: TradingViewBar) => void,
    subscriberUID: string,
    onResetCacheNeededCallback: () => void,
  ) => void;
  unsubscribeBars: (subscriberUID: string) => void;
}

export interface HafnirTvMarketTarget {
  kind: "spot" | "perp";
  networkOrVenue: ChainNetworkId | PerpVenueId;
  assetOrPool: string;
  fallbackPools?: string[];
  label: string;
}

interface OhlcApiPayload {
  status: "live" | "unavailable";
  providerName: string | null;
  unavailableReason: string | null;
  activePool?: string;
  candles: OhlcCandle[];
  cached: boolean;
  fetchedAt: number;
}

export const TRADINGVIEW_SUPPORTED_RESOLUTIONS: TradingViewResolution[] = [
  "1",
  "5",
  "15",
  "60",
  "240",
  "1D",
  "1W",
];

const RESOLUTION_TO_ENGINE_TIMEFRAME: Record<string, EngineTimeframe> = {
  "1": "1m",
  "5": "5m",
  "15": "15m",
  "60": "1h",
  "240": "4h",
  "1D": "1d",
  D: "1d",
  "1W": "1w",
  W: "1w",
};

const ENGINE_TO_TV_RESOLUTION: Partial<Record<EngineTimeframe, string>> = {
  "1m": "1",
  "5m": "5",
  "15m": "15",
  "1h": "60",
  "4h": "240",
  "1d": "1D",
  "1w": "1W",
};

const REALTIME_POLL_MS = 30_000;

export function engineTimeframeToTvResolution(
  timeframe: EngineTimeframe,
): TradingViewResolution {
  return ENGINE_TO_TV_RESOLUTION[timeframe] ?? "60";
}

export function tvResolutionToEngineTimeframe(
  resolution: TradingViewResolution,
): EngineTimeframe {
  return RESOLUTION_TO_ENGINE_TIMEFRAME[resolution] ?? "1h";
}

export function encodeHafnirTvSymbol(target: HafnirTvMarketTarget): string {
  const poolKey = encodeURIComponent(target.assetOrPool);
  const labelKey = encodeURIComponent(target.label);
  // Avoid colons in TradingView ticker strings unless following EXCHANGE:SYMBOL format.
  return `${target.kind}__${target.networkOrVenue}__${poolKey}__${labelKey}`;
}

export function computeTvPriceScale(referencePrice: number | null): number {
  if (
    referencePrice === null ||
    !Number.isFinite(referencePrice) ||
    referencePrice <= 0
  ) {
    return 10_000;
  }
  if (referencePrice < 0.00001) return 1_000_000_000;
  if (referencePrice < 0.0001) return 100_000_000;
  if (referencePrice < 0.001) return 10_000_000;
  if (referencePrice < 0.01) return 1_000_000;
  if (referencePrice < 0.1) return 100_000;
  if (referencePrice < 1) return 10_000;
  if (referencePrice < 10) return 10_000;
  return 100;
}

export function candlesToTvBars(candles: OhlcCandle[]): TradingViewBar[] {
  if (!candles.length) return [];

  const sorted = [...candles]
    .filter(
      (c) =>
        Number.isFinite(c.time) &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close),
    )
    .sort((a, b) => a.time - b.time);

  const deduped: TradingViewBar[] = [];
  for (const candle of sorted) {
    const timeMs = Math.floor(candle.time) * 1000;
    const bar: TradingViewBar = {
      time: timeMs,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
    };
    if (candle.volume !== null && Number.isFinite(candle.volume)) {
      bar.volume = candle.volume;
    }

    const prev = deduped[deduped.length - 1];
    if (prev && prev.time === bar.time) {
      deduped[deduped.length - 1] = bar;
    } else {
      deduped.push(bar);
    }
  }
  return deduped;
}

async function fetchOhlcBars(
  target: HafnirTvMarketTarget,
  resolution: TradingViewResolution,
  signal?: AbortSignal,
): Promise<{ bars: TradingViewBar[]; reason: string | null }> {
  const timeframe = tvResolutionToEngineTimeframe(resolution);
  const params = new URLSearchParams({
    kind: target.kind,
    networkOrVenue: target.networkOrVenue,
    assetOrPool: target.assetOrPool,
    timeframe,
  });
  if (target.fallbackPools && target.fallbackPools.length > 0) {
    params.set(
      "fallbackPools",
      target.fallbackPools
        .filter((addr) => addr !== target.assetOrPool)
        .slice(0, 3)
        .join(","),
    );
  }

  const res = await fetch(`/api/markets/ohlcv?${params.toString()}`, {
    signal,
  });
  if (!res.ok) {
    throw new Error(`OHLCV request failed (HTTP ${res.status})`);
  }
  const payload = (await res.json()) as OhlcApiPayload;
  if (payload.status !== "live" || !payload.candles.length) {
    return {
      bars: [],
      reason: payload.unavailableReason ?? "No candle history available.",
    };
  }
  return {
    bars: candlesToTvBars(payload.candles),
    reason: null,
  };
}

function formatExchangeLabel(networkOrVenue: ChainNetworkId | PerpVenueId): string {
  switch (networkOrVenue) {
    case "solana":
      return "SOLANA";
    case "robinhood":
      return "ROBINHOOD";
    case "hyperliquid":
      return "HYPERLIQUID";
    default:
      return networkOrVenue.toUpperCase();
  }
}

/**
 * Custom TradingView Advanced Charts (charting_library) JS Datafeed
 * backed directly by HAFNIR's `/api/markets/ohlcv` endpoint.
 */
export function createHafnirTradingViewDatafeed(
  target: HafnirTvMarketTarget,
  options?: {
    onDataStatus?: (status: {
      status: "live" | "unavailable";
      reason: string | null;
      candleCount: number;
    }) => void;
    pollIntervalMs?: number;
  },
): TradingViewDatafeed {
  const subscriptions = new Map<
    string,
    { timerId: ReturnType<typeof setInterval>; lastBarTime: number }
  >();
  const barsCache = new Map<string, TradingViewBar[]>();
  const pollMs = options?.pollIntervalMs ?? REALTIME_POLL_MS;

  const displayName =
    target.kind === "perp"
      ? `${target.label}`
      : `${target.label}/USD`;
  const exchange = formatExchangeLabel(target.networkOrVenue);

  return {
    onReady(callback) {
      setTimeout(() => {
        callback({
          supported_resolutions: TRADINGVIEW_SUPPORTED_RESOLUTIONS,
          supports_marks: false,
          supports_timescale_marks: false,
          supports_time: true,
          supports_search: false,
          supports_group_request: false,
        });
      }, 0);
    },

    searchSymbols(_userInput, _exchange, _symbolType, onResultReadyCallback) {
      onResultReadyCallback([]);
    },

    async resolveSymbol(
      symbolName,
      onSymbolResolvedCallback,
      onResolveErrorCallback,
    ) {
      try {
        let referencePrice: number | null = null;
        try {
          const initial = await fetchOhlcBars(target, "60");
          if (initial.bars.length > 0) {
            barsCache.set("60", initial.bars);
            referencePrice = initial.bars[initial.bars.length - 1]?.close ?? null;
          }
        } catch {
          // Allow symbol resolution to proceed; getBars will report live availability.
        }

        const symbolInfo: TradingViewLibrarySymbolInfo = {
          name: displayName,
          ticker: symbolName || encodeHafnirTvSymbol(target),
          description: `${displayName} · ${exchange}`,
          type: "crypto",
          session: "24x7",
          timezone: "Etc/UTC",
          exchange,
          listed_exchange: exchange,
          minmov: 1,
          pricescale: computeTvPriceScale(referencePrice),
          has_intraday: true,
          has_daily: true,
          has_weekly_and_monthly: true,
          intraday_multipliers: ["1", "5", "15", "60", "240"],
          supported_resolutions: TRADINGVIEW_SUPPORTED_RESOLUTIONS,
          volume_precision: 2,
          data_status: "delayed_streaming",
          format: "price",
          currency_code: "USD",
        };
        onSymbolResolvedCallback(symbolInfo);
      } catch (err) {
        onResolveErrorCallback(
          err instanceof Error ? err.message : "Failed to resolve symbol",
        );
      }
    },

    async getBars(
      _symbolInfo,
      resolution,
      periodParams,
      onHistoryCallback,
      onErrorCallback,
    ) {
      try {
        let allBars: TradingViewBar[];
        const cached = barsCache.get(resolution);
        if (periodParams.firstDataRequest && cached && cached.length > 0) {
          allBars = cached;
        } else {
          const res = await fetchOhlcBars(target, resolution);
          allBars = res.bars;
          if (allBars.length > 0) {
            barsCache.set(resolution, allBars);
          }
          options?.onDataStatus?.({
            status: allBars.length > 0 ? "live" : "unavailable",
            reason: res.reason,
            candleCount: allBars.length,
          });
        }

        if (allBars.length === 0) {
          onHistoryCallback([], { noData: true });
          return;
        }

        if (periodParams.firstDataRequest) {
          options?.onDataStatus?.({
            status: "live",
            reason: null,
            candleCount: allBars.length,
          });
          onHistoryCallback(allBars, { noData: false });
          return;
        }

        const fromMs = periodParams.from * 1000;
        const toMs = periodParams.to * 1000;
        const windowed = allBars.filter(
          (bar) => bar.time >= fromMs && bar.time < toMs,
        );
        if (windowed.length === 0) {
          onHistoryCallback([], { noData: true });
          return;
        }
        onHistoryCallback(windowed, { noData: false });
      } catch (err) {
        onErrorCallback(
          err instanceof Error ? err.message : "Failed to load candles",
        );
      }
    },

    subscribeBars(
      _symbolInfo,
      resolution,
      onRealtimeCallback,
      subscriberUID,
    ) {
      const existing = subscriptions.get(subscriberUID);
      if (existing) {
        clearInterval(existing.timerId);
      }

      const initialBars = barsCache.get(resolution) ?? [];
      const state = {
        timerId: setInterval(async () => {
          if (
            typeof document !== "undefined" &&
            document.visibilityState === "hidden"
          ) {
            return;
          }
          try {
            const { bars } = await fetchOhlcBars(target, resolution);
            if (!bars.length) return;
            barsCache.set(resolution, bars);
            const newest = bars[bars.length - 1];
            if (newest && newest.time >= state.lastBarTime) {
              state.lastBarTime = newest.time;
              onRealtimeCallback(newest);
            }
          } catch {
            // Keep existing chart state intact on transient polling failures.
          }
        }, pollMs),
        lastBarTime:
          initialBars.length > 0
            ? initialBars[initialBars.length - 1]!.time
            : 0,
      };

      subscriptions.set(subscriberUID, state);
    },

    unsubscribeBars(subscriberUID) {
      const sub = subscriptions.get(subscriberUID);
      if (!sub) return;
      clearInterval(sub.timerId);
      subscriptions.delete(subscriberUID);
    },
  };
}

export type HistoryChartAsset = "ETH" | "SOL" | "POL";
export type HistoryChartTimeframe = "24H" | "7D" | "30D" | "90D" | "1Y";

const HISTORY_SUPPORTED_RESOLUTIONS: TradingViewResolution[] = [
  "30",
  "240",
  "1D",
  "1W",
];

const HISTORY_TV_TO_TIMEFRAME: Record<string, HistoryChartTimeframe> = {
  "30": "24H",
  "240": "7D",
  "1D": "30D",
  D: "30D",
  "1W": "1Y",
  W: "1Y",
};

const HISTORY_TIMEFRAME_TO_TV: Record<HistoryChartTimeframe, TradingViewResolution> = {
  "24H": "30",
  "7D": "240",
  "30D": "1D",
  "90D": "1D",
  "1Y": "1W",
};

export function historyTimeframeToTvResolution(
  timeframe: HistoryChartTimeframe,
): TradingViewResolution {
  return HISTORY_TIMEFRAME_TO_TV[timeframe] ?? "30";
}

interface HistoryApiPayload {
  status: "live" | "unavailable";
  unavailableReason: string | null;
  candles: Array<{
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
  }>;
}

/**
 * TradingView JS Datafeed backed by `/api/market/history` for major assets (SOL, ETH, POL).
 */
export function createHafnirHistoryTradingViewDatafeed(
  asset: HistoryChartAsset,
  initialCandles?: HistoryApiPayload["candles"],
  options?: {
    onDataStatus?: (status: {
      status: "live" | "unavailable";
      reason: string | null;
      candleCount: number;
    }) => void;
    pollIntervalMs?: number;
  },
): TradingViewDatafeed {
  const subscriptions = new Map<
    string,
    { timerId: ReturnType<typeof setInterval>; lastBarTime: number }
  >();
  const barsCache = new Map<string, TradingViewBar[]>();
  if (initialCandles && initialCandles.length > 0) {
    barsCache.set(
      "30",
      candlesToTvBars(
        initialCandles.map((c) => ({ ...c, volume: null })),
      ),
    );
  }
  const pollMs = options?.pollIntervalMs ?? 60_000;

  const fetchHistoryBars = async (
    resolution: TradingViewResolution,
  ): Promise<{ bars: TradingViewBar[]; reason: string | null }> => {
    const tf = HISTORY_TV_TO_TIMEFRAME[resolution] ?? "24H";
    const res = await fetch(
      `/api/market/history?asset=${encodeURIComponent(asset)}&timeframe=${encodeURIComponent(tf)}`,
    );
    if (!res.ok) {
      throw new Error(`Market history request failed (HTTP ${res.status})`);
    }
    const payload = (await res.json()) as HistoryApiPayload;
    if (payload.status !== "live" || !payload.candles.length) {
      return {
        bars: [],
        reason: payload.unavailableReason ?? "No market history available.",
      };
    }
    return {
      bars: candlesToTvBars(
        payload.candles.map((c) => ({ ...c, volume: null })),
      ),
      reason: null,
    };
  };

  return {
    onReady(callback) {
      setTimeout(() => {
        callback({
          supported_resolutions: HISTORY_SUPPORTED_RESOLUTIONS,
          supports_marks: false,
          supports_timescale_marks: false,
          supports_time: true,
          supports_search: false,
          supports_group_request: false,
        });
      }, 0);
    },

    searchSymbols(_userInput, _exchange, _symbolType, onResultReadyCallback) {
      onResultReadyCallback([]);
    },

    async resolveSymbol(
      symbolName,
      onSymbolResolvedCallback,
      onResolveErrorCallback,
    ) {
      try {
        let referencePrice: number | null = null;
        const cached = barsCache.get("30");
        if (cached && cached.length > 0) {
          referencePrice = cached[cached.length - 1]?.close ?? null;
        } else {
          try {
            const initial = await fetchHistoryBars("30");
            if (initial.bars.length > 0) {
              barsCache.set("30", initial.bars);
              referencePrice =
                initial.bars[initial.bars.length - 1]?.close ?? null;
            }
          } catch {
            // Allow resolution to complete; getBars will report live status.
          }
        }

        onSymbolResolvedCallback({
          name: `${asset}/USD`,
          ticker: symbolName || `history__${asset}`,
          description: `${asset}/USD · CoinGecko History`,
          type: "crypto",
          session: "24x7",
          timezone: "Etc/UTC",
          exchange: "HAFNIR",
          listed_exchange: "HAFNIR",
          minmov: 1,
          pricescale: computeTvPriceScale(referencePrice),
          has_intraday: true,
          has_daily: true,
          has_weekly_and_monthly: true,
          intraday_multipliers: ["30", "240"],
          supported_resolutions: HISTORY_SUPPORTED_RESOLUTIONS,
          volume_precision: 2,
          data_status: "delayed_streaming",
          format: "price",
          currency_code: "USD",
        });
      } catch (err) {
        onResolveErrorCallback(
          err instanceof Error ? err.message : "Failed to resolve symbol",
        );
      }
    },

    async getBars(
      _symbolInfo,
      resolution,
      periodParams,
      onHistoryCallback,
      onErrorCallback,
    ) {
      try {
        let allBars: TradingViewBar[];
        const cached = barsCache.get(resolution);
        if (periodParams.firstDataRequest && cached && cached.length > 0) {
          allBars = cached;
        } else {
          const res = await fetchHistoryBars(resolution);
          allBars = res.bars;
          if (allBars.length > 0) {
            barsCache.set(resolution, allBars);
          }
          options?.onDataStatus?.({
            status: allBars.length > 0 ? "live" : "unavailable",
            reason: res.reason,
            candleCount: allBars.length,
          });
        }

        if (allBars.length === 0) {
          onHistoryCallback([], { noData: true });
          return;
        }
        if (periodParams.firstDataRequest) {
          options?.onDataStatus?.({
            status: "live",
            reason: null,
            candleCount: allBars.length,
          });
          onHistoryCallback(allBars, { noData: false });
          return;
        }

        const fromMs = periodParams.from * 1000;
        const toMs = periodParams.to * 1000;
        const windowed = allBars.filter(
          (bar) => bar.time >= fromMs && bar.time < toMs,
        );
        if (windowed.length === 0) {
          onHistoryCallback([], { noData: true });
          return;
        }
        onHistoryCallback(windowed, { noData: false });
      } catch (err) {
        onErrorCallback(
          err instanceof Error ? err.message : "Failed to load history",
        );
      }
    },

    subscribeBars(
      _symbolInfo,
      resolution,
      onRealtimeCallback,
      subscriberUID,
    ) {
      const existing = subscriptions.get(subscriberUID);
      if (existing) clearInterval(existing.timerId);

      const initialBars = barsCache.get(resolution) ?? [];
      const state = {
        timerId: setInterval(async () => {
          if (
            typeof document !== "undefined" &&
            document.visibilityState === "hidden"
          ) {
            return;
          }
          try {
            const { bars } = await fetchHistoryBars(resolution);
            if (!bars.length) return;
            barsCache.set(resolution, bars);
            const newest = bars[bars.length - 1];
            if (newest && newest.time >= state.lastBarTime) {
              state.lastBarTime = newest.time;
              onRealtimeCallback(newest);
            }
          } catch {
            // Preserve existing chart state on transient poll error.
          }
        }, pollMs),
        lastBarTime:
          initialBars.length > 0
            ? initialBars[initialBars.length - 1]!.time
            : 0,
      };
      subscriptions.set(subscriberUID, state);
    },

    unsubscribeBars(subscriberUID) {
      const sub = subscriptions.get(subscriberUID);
      if (!sub) return;
      clearInterval(sub.timerId);
      subscriptions.delete(subscriberUID);
    },
  };
}
