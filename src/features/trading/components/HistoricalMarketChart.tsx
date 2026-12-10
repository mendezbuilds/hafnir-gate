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
import { useEffect, useRef, useState } from "react";
import { AlertCircle, Loader2, RefreshCw } from "lucide-react";
import { TokenIcon } from "@/components/brand/TokenIcon";
import { Badge, GlassPanel } from "@/components/ui";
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

/**
 * Interactive TradingView Lightweight Charts candlestick view powered by genuine CoinGecko OHLC candles.
 */
export function HistoricalMarketChart({
  initialData,
}: HistoricalMarketChartProps) {
  const [asset, setAsset] = useState<SupportedChartAsset>(initialData.asset);
  const [timeframe, setTimeframe] = useState<ChartTimeframe>(
    initialData.timeframe,
  );
  const [hoverCandle, setHoverCandle] = useState<OhlcCandle | null>(null);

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

  // Initialize Lightweight Charts instance once on mount
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#8fa3ae",
        fontFamily: "var(--hf-font-mono), monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: "rgba(210, 226, 235, 0.05)" },
        horzLines: { color: "rgba(210, 226, 235, 0.05)" },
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
        borderColor: "rgba(210, 226, 235, 0.1)",
      },
      timeScale: {
        borderColor: "rgba(210, 226, 235, 0.1)",
        timeVisible: true,
        secondsVisible: false,
      },
      handleScroll: true,
      handleScale: true,
      width: container.clientWidth,
      height: 380,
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
  }, []);

  // Sync fetched OHLC candles into the Lightweight Charts candlestick series
  useEffect(() => {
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
  }, [data]);

  const latestCandle =
    data?.status === "live" && data.candles.length > 0
      ? data.candles[data.candles.length - 1]
      : null;
  const activeCandle = hoverCandle ?? latestCandle;
  const activePrice = hoverCandle?.close ?? data?.currentPriceUsd ?? null;
  const activeTimeLabel = hoverCandle
    ? new Date(hoverCandle.time * 1000).toLocaleString()
    : null;
  const changePct = data?.changePct ?? null;
  const positive = changePct !== null ? changePct >= 0 : true;

  return (
    <GlassPanel padding="lg" className="flex flex-col gap-5">
      {/* Top Asset Selector + Price Readout + High/Low */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            {ASSETS.map((item) => {
              const selected = asset === item.symbol;
              return (
                <button
                  key={item.symbol}
                  type="button"
                  onClick={() => setAsset(item.symbol)}
                  className={`inline-flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                    selected
                      ? "border border-[#19e6a2]/35 bg-[#19e6a2]/14 text-[#84fbe0] shadow-[inset_0_1px_0_rgba(124,248,208,0.2)]"
                      : "border border-white/[0.08] bg-white/[0.03] text-[#96aab6] hover:border-white/[0.16] hover:text-[#f4f8fa]"
                  }`}
                >
                  <TokenIcon symbol={item.symbol} size="sm" className="h-5 w-5 rounded-md" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-baseline gap-2.5 pl-1">
            <span className="font-mono text-2xl font-semibold text-[#f4f8fa] tabular-nums">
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

        <div className="flex flex-wrap items-center gap-5 text-xs">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#5e727e]">
              Period High
            </p>
            <p className="mt-0.5 font-mono font-medium text-[#f4f8fa] tabular-nums">
              {formatUsd(data?.highUsd ?? null)}
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#5e727e]">
              Period Low
            </p>
            <p className="mt-0.5 font-mono font-medium text-[#f4f8fa] tabular-nums">
              {formatUsd(data?.lowUsd ?? null)}
            </p>
          </div>
          <Badge
            variant={data?.status === "live" ? "emerald" : "silver"}
            dot
          >
            {data?.status === "live"
              ? `CoinGecko OHLC · ${data.intervalLabel} · ${data.candles.length}`
              : "Unavailable"}
          </Badge>
        </div>
      </div>

      {/* Timeframe Bar, OHLC Readout & Hover Timestamp */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Chart timeframes">
          {TIMEFRAMES.map((tf) => {
            const active = timeframe === tf;
            return (
              <button
                key={tf}
                type="button"
                onClick={() => setTimeframe(tf)}
                className={`rounded-lg px-2.5 py-1 font-mono text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? "border border-[#19e6a2]/40 bg-[#19e6a2]/16 text-[#84fbe0]"
                    : "border border-white/[0.08] bg-white/[0.03] text-[#96aab6] hover:text-[#f4f8fa]"
                }`}
              >
                {tf}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {activeCandle ? (
            <div className="flex flex-wrap items-center gap-2.5 font-mono text-[11px] tabular-nums">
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
          {activeTimeLabel ? (
            <span className="font-mono text-[11px] text-[#96aab6]">
              {activeTimeLabel}
            </span>
          ) : (
            <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#5e727e]">
              OHLC Candlesticks · Scroll to zoom · Drag to pan
            </span>
          )}
          <button
            type="button"
            onClick={() => void refetch()}
            disabled={isFetching}
            aria-label="Refresh chart"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/[0.12] bg-white/[0.04] text-[#96aab6] transition-colors hover:text-[#f4f8fa] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`}
            />
          </button>
        </div>
      </div>

      {/* Lightweight Charts Canvas Container */}
      <GlassPanel variant="nested" padding="sm" className="relative min-h-[396px]">
        <div ref={containerRef} className="w-full" />

        {isLoading ? (
          <div className="absolute inset-0 flex items-center justify-center rounded-2xl bg-[#040709]/70 backdrop-blur-xs">
            <div className="flex items-center gap-2.5 text-xs text-[#96aab6]">
              <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
              <span>Loading {asset} {timeframe} market history...</span>
            </div>
          </div>
        ) : data?.status !== "live" || data.candles.length === 0 ? (
          <div className="absolute inset-0 flex items-center justify-center rounded-2xl bg-[#040709]/80 p-6 text-center">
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
      </GlassPanel>
    </GlassPanel>
  );
}
