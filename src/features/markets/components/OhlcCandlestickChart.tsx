"use client";

import { useQuery } from "@tanstack/react-query";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import {
  AlertCircle,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
} from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type {
  ChainNetworkId,
  DexPool,
  EngineTimeframe,
  OhlcCandle,
  PerpVenueId,
} from "@/lib/market-engine";
import { isTradingViewAdvancedConfigured } from "../lib/tradingview-loader";
import { TradingViewAdvancedChart } from "./TradingViewAdvancedChart";

const INTRADAY_TIMEFRAMES: readonly EngineTimeframe[] = [
  "1m",
  "5m",
  "15m",
  "1h",
  "4h",
  "1d",
  "1w",
] as const;

const TIMEFRAME_LABELS: Partial<Record<EngineTimeframe, string>> = {
  "1m": "1m",
  "5m": "5m",
  "15m": "15m",
  "1h": "1H",
  "4h": "4H",
  "1d": "1D",
  "1w": "1W",
};

interface OhlcApiResponse {
  status: "live" | "unavailable";
  providerName: string | null;
  unavailableReason: string | null;
  activePool?: string;
  candles: OhlcCandle[];
  cached: boolean;
  fetchedAt: number;
}

interface OhlcCandlestickChartProps {
  kind: "spot" | "perp";
  networkOrVenue: ChainNetworkId | PerpVenueId;
  assetOrPool: string;
  pools?: DexPool[];
  onSelectPool?: (poolAddress: string) => void;
  label: string;
  height?: number;
  compact?: boolean;
  /** Default chart mode; automatically falls back to Lite when the TradingView library is unavailable. */
  defaultMode?: "auto" | "tradingview" | "lite";
}

function formatPrice(v: number | null): string {
  if (v === null) return "—";
  if (v > 0 && v < 0.0001) return `$${v.toFixed(8)}`;
  if (v > 0 && v < 0.01) return `$${v.toFixed(6)}`;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: v < 1 ? 6 : v < 10 ? 4 : 2,
    maximumFractionDigits: v < 1 ? 6 : v < 10 ? 4 : 2,
  }).format(v);
}

function formatCompactVolume(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "—";
  if (v >= 1_000_000_000) return `$${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `$${(v / 1_000).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

/**
 * Clean HAFNIR chart shell.
 * Automatically mounts the self-hosted TradingView Advanced Charts widget when configured
 * (via `public/charting_library/` + `NEXT_PUBLIC_TRADINGVIEW_ADVANCED_ENABLED=true` or `window.TradingView`),
 * and cleanly falls back to TradingView Lightweight Charts connected to `/api/markets/ohlcv`.
 */
const subscribeNoop = () => () => {};
const getClientTvAvailable = () => isTradingViewAdvancedConfigured();
const getServerTvAvailable = () =>
  process.env.NEXT_PUBLIC_TRADINGVIEW_ADVANCED_ENABLED?.trim().toLowerCase() ===
  "true";

export function OhlcCandlestickChart({
  kind,
  networkOrVenue,
  assetOrPool,
  pools,
  onSelectPool,
  label,
  height = 360,
  compact = false,
  defaultMode = "auto",
}: OhlcCandlestickChartProps) {
  const [timeframe, setTimeframe] = useState<EngineTimeframe>("1h");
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
  >(() => {
    if (defaultMode === "lite") return "lite";
    if (defaultMode === "tradingview") return "tradingview";
    return compact ? "lite" : "tradingview";
  });

  const wrapperRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(document.fullscreenElement === wrapperRef.current);
    };
    document.addEventListener("fullscreenchange", handleFsChange);
    return () => document.removeEventListener("fullscreenchange", handleFsChange);
  }, []);

  const canUseTradingView = tvAvailable && !tvFailed;
  const activeEngine: "tradingview" | "lite" =
    canUseTradingView && enginePreference === "tradingview"
      ? "tradingview"
      : "lite";

  const effectiveHeight = isFullscreen
    ? Math.max(height, typeof window !== "undefined" ? window.innerHeight - 96 : 640)
    : height;

  const fallbackPools = (pools ?? [])
    .map((p) => p.poolAddress)
    .filter((addr) => addr !== assetOrPool)
    .slice(0, 3);
  const fallbackPoolList = fallbackPools.join(",");

  const { data, isLoading, isFetching, refetch } = useQuery<OhlcApiResponse>({
    queryKey: [
      "market-ohlcv",
      kind,
      networkOrVenue,
      assetOrPool,
      fallbackPoolList,
      timeframe,
    ],
    queryFn: async () => {
      const params = new URLSearchParams({
        kind,
        networkOrVenue,
        assetOrPool,
        timeframe,
      });
      if (fallbackPoolList) params.set("fallbackPools", fallbackPoolList);
      const res = await fetch(`/api/markets/ohlcv?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as OhlcApiResponse;
    },
    enabled: Boolean(assetOrPool) && activeEngine === "lite",
    staleTime: 25_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });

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
        scaleMargins: { top: 0.08, bottom: 0.24 },
      },
      timeScale: {
        borderColor: "rgba(210, 226, 235, 0.08)",
        timeVisible: true,
        secondsVisible: false,
      },
      handleScroll: true,
      handleScale: true,
      width: container.clientWidth,
      height: effectiveHeight,
    });

    const series = chart.addSeries(CandlestickSeries, {
      upColor: "#19e6a2",
      downColor: "#f25f6b",
      borderUpColor: "#19e6a2",
      borderDownColor: "#f25f6b",
      wickUpColor: "#19e6a2",
      wickDownColor: "#f25f6b",
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "volume",
    });

    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.78, bottom: 0 },
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || typeof param.time !== "number") {
        setHoverCandle(null);
        return;
      }
      const bar = param.seriesData.get(series) as
        | { open?: number; high?: number; low?: number; close?: number }
        | undefined;
      const volBar = param.seriesData.get(volumeSeries) as
        | { value?: number }
        | undefined;
      if (
        bar &&
        typeof bar.open === "number" &&
        typeof bar.high === "number" &&
        typeof bar.low === "number" &&
        typeof bar.close === "number"
      ) {
        setHoverCandle({
          time: param.time,
          open: bar.open,
          high: bar.high,
          low: bar.low,
          close: bar.close,
          volume: typeof volBar?.value === "number" ? volBar.value : null,
        });
      } else {
        setHoverCandle(null);
      }
    });

    chartRef.current = chart;
    seriesRef.current = series;
    volumeSeriesRef.current = volumeSeries;

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || !chartRef.current) return;
      chartRef.current.applyOptions({
        width: Math.floor(entry.contentRect.width),
      });
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      volumeSeriesRef.current = null;
    };
  }, [activeEngine, effectiveHeight]);

  useEffect(() => {
    if (activeEngine !== "lite") return;
    const series = seriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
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
      if (volumeSeries) {
        volumeSeries.setData(
          data.candles
            .filter((c) => c.volume !== null && Number.isFinite(c.volume))
            .map((c) => ({
              time: c.time as UTCTimestamp,
              value: c.volume as number,
              color:
                c.close >= c.open
                  ? "rgba(25, 230, 162, 0.28)"
                  : "rgba(242, 95, 107, 0.28)",
            })),
        );
      }
      chart.timeScale().fitContent();
    } else {
      series.setData([]);
      if (volumeSeries) volumeSeries.setData([]);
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

  const activeCandle =
    hoverCandle ??
    (data?.status === "live" && data.candles.length > 0
      ? data.candles[data.candles.length - 1]
      : null);

  return (
    <div
      ref={wrapperRef}
      className={`flex flex-col gap-2.5 ${
        isFullscreen ? "h-full bg-[#040709] p-4" : ""
      }`}
    >
      {/* Clean single-row chart controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {activeEngine === "lite" ? (
            <div
              className="inline-flex items-center gap-0.5 rounded-lg border border-white/[0.07] bg-white/[0.02] p-0.5"
              role="group"
              aria-label="Chart timeframes"
            >
              {INTRADAY_TIMEFRAMES.map((tf) => (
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
                  {TIMEFRAME_LABELS[tf] ?? tf}
                </button>
              ))}
            </div>
          ) : (
            <span className="font-mono text-[11px] font-medium text-[#d2e2eb]">
              {label} · Advanced Chart
            </span>
          )}

          {pools && pools.length > 1 && onSelectPool ? (
            <select
              value={assetOrPool}
              onChange={(e) => onSelectPool(e.target.value)}
              aria-label="Select liquidity pool"
              className="max-w-[200px] truncate rounded-lg border border-white/[0.08] bg-[#070d11] px-2 py-1 font-mono text-base md:text-[11px] text-[#d2e2eb] outline-none focus:border-[#19e6a2]/40"
            >
              {pools.map((p) => (
                <option key={p.poolAddress} value={p.poolAddress}>
                  {p.baseAsset.symbol}/{p.quoteAsset.symbol} · {p.dexId}
                </option>
              ))}
            </select>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {activeEngine === "lite" && activeCandle && !compact ? (
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
              <span className="text-[#5e727e]">
                O <span className="text-[#d2e2eb]">{formatPrice(activeCandle.open)}</span>
              </span>
              <span className="text-[#5e727e]">
                H <span className="text-[#19e6a2]">{formatPrice(activeCandle.high)}</span>
              </span>
              <span className="text-[#5e727e]">
                L <span className="text-[#f25f6b]">{formatPrice(activeCandle.low)}</span>
              </span>
              <span className="text-[#5e727e]">
                C <span className="text-[#f4f8fa]">{formatPrice(activeCandle.close)}</span>
              </span>
              {activeCandle.volume !== null ? (
                <span className="text-[#5e727e]">
                  Vol{" "}
                  <span className="text-[#84fbe0]">
                    {formatCompactVolume(activeCandle.volume)}
                  </span>
                </span>
              ) : null}
            </div>
          ) : null}

          {activeEngine === "lite" && activeCandle && compact ? (
            <div className="flex items-center gap-2 font-mono text-[10px] tabular-nums">
              <span className="text-[#f4f8fa]">{formatPrice(activeCandle.close)}</span>
              {activeCandle.volume !== null ? (
                <span className="text-[#84fbe0]">
                  {formatCompactVolume(activeCandle.volume)}
                </span>
              ) : null}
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
      {activeEngine === "tradingview" ? (
        <TradingViewAdvancedChart
          kind={kind}
          networkOrVenue={networkOrVenue}
          assetOrPool={assetOrPool}
          fallbackPools={fallbackPools}
          label={label}
          timeframe={timeframe}
          height={effectiveHeight}
          compact={compact}
          onUnavailable={() => setTvFailed(true)}
        />
      ) : (
        <div
          className="relative w-full overflow-hidden rounded-xl border border-white/[0.08] bg-[#060b0f]"
          style={{ minHeight: effectiveHeight }}
        >
          <div ref={containerRef} className="w-full" />

          {isLoading ? (
            <div className="absolute inset-0 flex items-center justify-center bg-[#060b0f]/80">
              <div className="flex items-center gap-2 text-xs text-[#96aab6]">
                <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
                <span>Loading {label} {timeframe} candles...</span>
              </div>
            </div>
          ) : data?.status !== "live" || data.candles.length === 0 ? (
            <div className="absolute inset-0 flex items-center justify-center bg-[#060b0f]/90 p-4 text-center">
              <div className="max-w-xs">
                <AlertCircle className="mx-auto mb-1.5 h-4 w-4 text-[#f6cb78]" />
                <p className="text-xs font-medium text-[#f4f8fa]">
                  OHLCV Chart Unavailable
                </p>
                <p className="mt-1 text-[11px] text-[#96aab6]">
                  {data?.unavailableReason ??
                    "No historical candles available for this market."}
                </p>
                <button
                  type="button"
                  onClick={() => void refetch()}
                  disabled={isFetching}
                  className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-white/[0.14] bg-white/[0.06] px-3 py-1 text-[11px] font-medium text-[#f4f8fa] hover:bg-white/[0.1] cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${isFetching ? "animate-spin" : ""}`} />
                  <span>Retry</span>
                </button>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
