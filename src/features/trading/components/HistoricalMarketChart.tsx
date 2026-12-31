"use client";

import { useQuery } from "@tanstack/react-query";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  AlertCircle,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
} from "lucide-react";
import { Badge, GlassPanel } from "@/components/ui";
import { TradingViewAdvancedChart } from "@/features/markets/components/TradingViewAdvancedChart";
import {
  createHafnirHistoryTradingViewDatafeed,
  historyTimeframeToTvResolution,
} from "@/features/markets/lib/tradingview-datafeed";
import { isTradingViewAdvancedConfigured } from "@/features/markets/lib/tradingview-loader";
import type {
  ChartTimeframe,
  MarketHistorySnapshot,
  OhlcCandle,
  SupportedChartAsset,
} from "@/lib/services/market-data";

const ASSETS: readonly { symbol: SupportedChartAsset; label: string }[] = [
  { symbol: "SOL", label: "SOL / USD" },
  { symbol: "ETH", label: "ETH / USD" },
  { symbol: "POL", label: "POL / USD" },
] as const;

const TIMEFRAMES: readonly ChartTimeframe[] = [
  "24H",
  "7D",
  "30D",
  "90D",
  "1Y",
] as const;

interface HistoricalMarketChartProps {
  initialData: MarketHistorySnapshot;
}

function formatUsd(value: number | null): string {
  if (value === null) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: value < 10 ? 4 : 2,
    maximumFractionDigits: value < 10 ? 4 : 2,
  }).format(value);
}

const subscribeNoop = () => () => {};
const getClientTvAvailable = () => isTradingViewAdvancedConfigured();
const getServerTvAvailable = () =>
  process.env.NEXT_PUBLIC_TRADINGVIEW_ADVANCED_ENABLED?.trim().toLowerCase() ===
  "true";

/**
 * Clean interactive candlestick chart powered by genuine CoinGecko OHLC candles.
 * Automatically uses self-hosted TradingView Advanced Charts when configured,
 * with a seamless `TV | Lite` toggle and fallback to Lightweight Charts.
 */
export function HistoricalMarketChart({
  initialData,
}: HistoricalMarketChartProps) {
  const [asset, setAsset] = useState<SupportedChartAsset>(initialData.asset);
  const [timeframe, setTimeframe] = useState<ChartTimeframe>(
    initialData.timeframe,
  );
  const [hoverCandle, setHoverCandle] = useState<OhlcCandle | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const tvAvailable = useSyncExternalStore(
    subscribeNoop,
    getClientTvAvailable,
    getServerTvAvailable,
  );
  const [tvFailed, setTvFailed] = useState(false);
  const [enginePreference, setEnginePreference] = useState<
    "tradingview" | "lite"
  >("tradingview");

  const canUseTradingView = tvAvailable && !tvFailed;
  const activeEngine: "tradingview" | "lite" =
    canUseTradingView && enginePreference === "tradingview"
      ? "tradingview"
      : "lite";

  const historyDatafeed = useMemo(
    () =>
      activeEngine === "tradingview"
        ? createHafnirHistoryTradingViewDatafeed(
            asset,
            asset === initialData.asset && initialData.status === "live"
              ? initialData.candles
              : undefined,
          )
        : undefined,
    [activeEngine, asset, initialData.asset, initialData.candles, initialData.status],
  );

  const wrapperRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);

  const { data, isLoading, isFetching, refetch } =
    useQuery<MarketHistorySnapshot>({
      queryKey: ["market-history", asset, timeframe],
      queryFn: async () => {
        const res = await fetch(
          `/api/market/history?asset=${encodeURIComponent(asset)}&timeframe=${encodeURIComponent(timeframe)}`,
        );
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        return (await res.json()) as MarketHistorySnapshot;
      },
      initialData:
        asset === initialData.asset && timeframe === initialData.timeframe
          ? initialData
          : undefined,
      staleTime: 60_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: false,
    });

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(document.fullscreenElement === wrapperRef.current);
    };
    document.addEventListener("fullscreenchange", handleFsChange);
    return () => document.removeEventListener("fullscreenchange", handleFsChange);
  }, []);

  const chartHeight = isFullscreen
    ? Math.max(420, typeof window !== "undefined" ? window.innerHeight - 160 : 640)
    : 420;

  useEffect(() => {
    if (activeEngine !== "lite") return;
    const container = containerRef.current;
    if (!container) return;
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    try {
      const probe = document.createElement("canvas");
      if (!probe.getContext || !probe.getContext("2d")) {
        return;
      }
    } catch {
      return;
    }

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: "#060b0f" },
        textColor: "#8fa3ae",
        fontFamily: "var(--hf-font-mono), monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: "rgba(210, 226, 235, 0.04)" },
        horzLines: { color: "rgba(210, 226, 235, 0.04)" },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: "rgba(132, 251, 224, 0.35)",
          width: 1,
          labelBackgroundColor: "#0c181d",
        },
        horzLine: {
          color: "rgba(132, 251, 224, 0.35)",
          width: 1,
          labelBackgroundColor: "#0c181d",
        },
      },
      rightPriceScale: {
        borderColor: "rgba(210, 226, 235, 0.08)",
      },
      timeScale: {
        borderColor: "rgba(210, 226, 235, 0.08)",
        timeVisible: true,
        secondsVisible: false,
      },
      handleScroll: true,
      handleScale: true,
      width: container.clientWidth,
      height: chartHeight,
    });

    const candlestickSeries = chart.addSeries(CandlestickSeries, {
      upColor: "#19e6a2",
      downColor: "#f25f6b",
      borderUpColor: "#19e6a2",
      borderDownColor: "#f25f6b",
      wickUpColor: "#19e6a2",
      wickDownColor: "#f25f6b",
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || typeof param.time !== "number") {
        setHoverCandle(null);
        return;
      }
      const candle = param.seriesData.get(candlestickSeries) as
        | { open?: number; high?: number; low?: number; close?: number }
        | undefined;
      if (
        candle &&
        typeof candle.open === "number" &&
        typeof candle.high === "number" &&
        typeof candle.low === "number" &&
        typeof candle.close === "number"
      ) {
        setHoverCandle({
          time: param.time,
          open: candle.open,
          high: candle.high,
          low: candle.low,
          close: candle.close,
        });
      } else {
        setHoverCandle(null);
      }
    });

    chartRef.current = chart;
    seriesRef.current = candlestickSeries;

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || !chartRef.current) return;
      chartRef.current.applyOptions({
        width: Math.floor(entry.contentRect.width),
      });
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, [activeEngine, chartHeight]);

  useEffect(() => {
    if (activeEngine !== "lite") return;
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;

    if (data?.status === "live" && data.candles.length > 0) {
      series.setData(
        data.candles.map((c) => ({
          time: c.time as UTCTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        })),
      );
      chart.timeScale().fitContent();
    } else {
      series.setData([]);
    }
  }, [activeEngine, data]);

  const toggleFullscreen = async () => {
    const el = wrapperRef.current;
    if (!el || typeof document === "undefined") return;
    try {
      if (document.fullscreenElement === el) {
        await document.exitFullscreen();
      } else if (typeof el.requestFullscreen === "function") {
        await el.requestFullscreen();
      }
    } catch {
      // Fullscreen API unavailable in this browser context.
    }
  };

  const latestCandle =
    data?.status === "live" && data.candles.length > 0
      ? data.candles[data.candles.length - 1]
      : null;
  const activeCandle = hoverCandle ?? latestCandle;
  const activePrice = hoverCandle?.close ?? data?.currentPriceUsd ?? null;
  const changePct = data?.changePct ?? null;
  const positive = changePct !== null ? changePct >= 0 : true;

  return (
    <div
      ref={wrapperRef}
      className={isFullscreen ? "h-full bg-[#040709] p-4" : ""}
    >
      <GlassPanel padding="md" className="flex flex-col gap-3.5">
        {/* Clean Header: Asset Tabs + Price + High/Low */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-white/[0.07] bg-white/[0.02] p-0.5">
              {ASSETS.map((item) => {
                const selected = asset === item.symbol;
                return (
                  <button
                    key={item.symbol}
                    type="button"
                    onClick={() => setAsset(item.symbol)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      selected
                        ? "bg-[#19e6a2]/16 text-[#84fbe0]"
                        : "text-[#8fa3ae] hover:text-[#f4f8fa]"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-baseline gap-2">
              <span className="font-mono text-xl font-semibold text-[#f4f8fa] tabular-nums">
                {formatUsd(activePrice)}
              </span>
              {changePct !== null ? (
                <Badge
                  variant={positive ? "positive" : "negative"}
                  className="font-mono tabular-nums"
                >
                  {positive ? "+" : ""}
                  {changePct.toFixed(2)}%
                </Badge>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-4 font-mono text-[11px] tabular-nums">
            <span className="text-[#5e727e]">
              H <span className="text-[#d2e2eb]">{formatUsd(data?.highUsd ?? null)}</span>
            </span>
            <span className="text-[#5e727e]">
              L <span className="text-[#d2e2eb]">{formatUsd(data?.lowUsd ?? null)}</span>
            </span>
          </div>
        </div>

        {/* Clean Controls Row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {activeEngine === "lite" ? (
            <div
              className="inline-flex items-center gap-0.5 rounded-lg border border-white/[0.07] bg-white/[0.02] p-0.5"
              role="group"
              aria-label="Chart timeframes"
            >
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTimeframe(tf)}
                  className={`rounded-md px-2 py-1 font-mono text-[11px] font-medium transition-colors cursor-pointer ${
                    timeframe === tf
                      ? "bg-[#19e6a2]/16 text-[#84fbe0]"
                      : "text-[#8fa3ae] hover:text-[#f4f8fa]"
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          ) : (
            <span className="font-mono text-[11px] font-medium text-[#d2e2eb]">
              {asset}/USD · Advanced Chart
            </span>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            {activeEngine === "lite" && activeCandle ? (
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
                <span className="text-[#5e727e]">
                  O <span className="text-[#d2e2eb]">{formatUsd(activeCandle.open)}</span>
                </span>
                <span className="text-[#5e727e]">
                  H <span className="text-[#19e6a2]">{formatUsd(activeCandle.high)}</span>
                </span>
                <span className="text-[#5e727e]">
                  L <span className="text-[#f25f6b]">{formatUsd(activeCandle.low)}</span>
                </span>
                <span className="text-[#5e727e]">
                  C <span className="text-[#f4f8fa]">{formatUsd(activeCandle.close)}</span>
                </span>
              </div>
            ) : null}

            <div className="flex items-center gap-1">
              {canUseTradingView ? (
                <div className="inline-flex items-center rounded-lg border border-white/[0.08] bg-white/[0.02] p-0.5 font-mono text-[10px]">
                  <button
                    type="button"
                    onClick={() => setEnginePreference("tradingview")}
                    className={`rounded-md px-2 py-0.5 transition-colors cursor-pointer ${
                      activeEngine === "tradingview"
                        ? "bg-[#19e6a2]/16 text-[#84fbe0]"
                        : "text-[#8fa3ae] hover:text-[#f4f8fa]"
                    }`}
                  >
                    TV
                  </button>
                  <button
                    type="button"
                    onClick={() => setEnginePreference("lite")}
                    className={`rounded-md px-2 py-0.5 transition-colors cursor-pointer ${
                      activeEngine === "lite"
                        ? "bg-[#19e6a2]/16 text-[#84fbe0]"
                        : "text-[#8fa3ae] hover:text-[#f4f8fa]"
                    }`}
                  >
                    Lite
                  </button>
                </div>
              ) : null}

              {activeEngine === "lite" ? (
                <button
                  type="button"
                  onClick={() => void refetch()}
                  disabled={isFetching}
                  aria-label="Refresh chart"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.02] text-[#8fa3ae] transition-colors hover:text-[#f4f8fa] cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`}
                  />
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                aria-label={isFullscreen ? "Exit fullscreen chart" : "Fullscreen chart"}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.02] text-[#8fa3ae] transition-colors hover:text-[#f4f8fa] cursor-pointer"
              >
                {isFullscreen ? (
                  <Minimize2 className="h-3.5 w-3.5" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Chart Canvas */}
        {activeEngine === "tradingview" && historyDatafeed ? (
          <TradingViewAdvancedChart
            kind="spot"
            networkOrVenue="solana"
            assetOrPool={asset}
            label={asset}
            height={chartHeight}
            customDatafeed={historyDatafeed}
            customSymbol={`history__${asset}`}
            customInterval={historyTimeframeToTvResolution(timeframe)}
            onUnavailable={() => setTvFailed(true)}
          />
        ) : (
          <div
            className="relative w-full overflow-hidden rounded-xl border border-white/[0.08] bg-[#060b0f]"
            style={{ minHeight: chartHeight }}
          >
            <div ref={containerRef} className="w-full" />

            {isLoading ? (
              <div className="absolute inset-0 flex items-center justify-center bg-[#060b0f]/80">
                <div className="flex items-center gap-2 text-xs text-[#96aab6]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
                  <span>Loading {asset} {timeframe} market history...</span>
                </div>
              </div>
            ) : data?.status !== "live" || data.candles.length === 0 ? (
              <div className="absolute inset-0 flex items-center justify-center bg-[#060b0f]/90 p-6 text-center">
                <div className="max-w-sm">
                  <AlertCircle className="mx-auto mb-2 h-5 w-5 text-[#f6cb78]" />
                  <p className="text-sm font-medium text-[#f4f8fa]">
                    Historical Chart Unavailable
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-[#96aab6]">
                    {data?.unavailableReason ??
                      "Unable to load genuine market history from CoinGecko."}
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </GlassPanel>
    </div>
  );
}
