"use client";

import { AlertCircle, Loader2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  ChainNetworkId,
  EngineTimeframe,
  PerpVenueId,
} from "@/lib/market-engine";
import {
  createHafnirTradingViewDatafeed,
  encodeHafnirTvSymbol,
  engineTimeframeToTvResolution,
  type TradingViewDatafeed,
} from "../lib/tradingview-datafeed";
import {
  getTradingViewLibraryPath,
  loadTradingViewLibrary,
  type TradingViewWidgetInstance,
} from "../lib/tradingview-loader";

interface TradingViewAdvancedChartProps {
  kind: "spot" | "perp";
  networkOrVenue: ChainNetworkId | PerpVenueId;
  assetOrPool: string;
  fallbackPools?: string[];
  label: string;
  timeframe?: EngineTimeframe;
  height?: number;
  compact?: boolean;
  /** Optional override for non-`/api/markets/ohlcv` feeds such as CoinGecko major-asset history. */
  customDatafeed?: TradingViewDatafeed;
  customSymbol?: string;
  customInterval?: string;
  onUnavailable?: (reason: string) => void;
}

/**
 * Self-hosted TradingView Advanced Charts (charting_library) widget wrapper.
 * Automatically mounts when the licensed library bundle is provided under `public/charting_library/`
 * and feeds live + historical OHLCV candles from `/api/markets/ohlcv`.
 */
export function TradingViewAdvancedChart({
  kind,
  networkOrVenue,
  assetOrPool,
  fallbackPools,
  label,
  timeframe = "1h",
  height = 420,
  compact = false,
  customDatafeed,
  customSymbol,
  customInterval,
  onUnavailable,
}: TradingViewAdvancedChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<TradingViewWidgetInstance | null>(null);
  const onUnavailableRef = useRef(onUnavailable);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [dataNotice, setDataNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    onUnavailableRef.current = onUnavailable;
  }, [onUnavailable]);

  const fallbackKey = (fallbackPools ?? []).join(",");
  const symbol = useMemo(
    () =>
      customSymbol ??
      encodeHafnirTvSymbol({ kind, networkOrVenue, assetOrPool, label }),
    [customSymbol, kind, networkOrVenue, assetOrPool, label],
  );
  const interval = customInterval ?? engineTimeframeToTvResolution(timeframe);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || (!assetOrPool && !customDatafeed)) return;

    let cancelled = false;

    const mount = async () => {
      try {
        const tv = await loadTradingViewLibrary();
        if (cancelled || !containerRef.current) return;

        if (widgetRef.current) {
          widgetRef.current.remove();
          widgetRef.current = null;
        }

        const datafeed =
          customDatafeed ??
          createHafnirTradingViewDatafeed(
            {
              kind,
              networkOrVenue,
              assetOrPool,
              fallbackPools: fallbackKey ? fallbackKey.split(",") : undefined,
              label,
            },
            {
              onDataStatus(next) {
                if (cancelled) return;
                if (next.status === "unavailable" && next.candleCount === 0) {
                  setDataNotice(
                    next.reason ??
                      "No historical candles available for this market.",
                  );
                } else {
                  setDataNotice(null);
                }
              },
            },
          );

        const disabledFeatures = [
          "header_symbol_search",
          "symbol_search_hot_key",
          "header_compare",
          "display_market_status",
          "show_symbol_logo_in_legend",
          "use_localstorage_for_settings",
          "volume_force_overlay",
          "create_volume_indicator_by_default",
          ...(compact ? ["left_toolbar", "control_bar"] : []),
        ];

        const enabledFeatures = [
          "side_toolbar_in_fullscreen_mode",
          "header_in_fullscreen_mode",
          "study_templates",
          "hide_resolution_in_legend",
        ];

        const widget = new tv.widget({
          symbol,
          interval,
          container: containerRef.current,
          datafeed,
          library_path: getTradingViewLibraryPath(),
          locale: "en",
          theme: "dark",
          autosize: true,
          toolbar_bg: "#060b0f",
          loading_screen: {
            backgroundColor: "#060b0f",
            foregroundColor: "#19e6a2",
          },
          disabled_features: disabledFeatures,
          enabled_features: enabledFeatures,
          overrides: {
            "paneProperties.backgroundType": "solid",
            "paneProperties.background": "#060b0f",
            "paneProperties.vertGridProperties.color":
              "rgba(210, 226, 235, 0.05)",
            "paneProperties.horzGridProperties.color":
              "rgba(210, 226, 235, 0.05)",
            "scalesProperties.textColor": "#8fa3ae",
            "scalesProperties.lineColor": "rgba(210, 226, 235, 0.1)",
            "mainSeriesProperties.candleStyle.upColor": "#19e6a2",
            "mainSeriesProperties.candleStyle.downColor": "#f25f6b",
            "mainSeriesProperties.candleStyle.borderUpColor": "#19e6a2",
            "mainSeriesProperties.candleStyle.borderDownColor": "#f25f6b",
            "mainSeriesProperties.candleStyle.wickUpColor": "#19e6a2",
            "mainSeriesProperties.candleStyle.wickDownColor": "#f25f6b",
            "mainSeriesProperties.statusViewStyle.showExchange": false,
          },
          studies_overrides: {
            "volume.volume.color.0": "rgba(242, 95, 107, 0.35)",
            "volume.volume.color.1": "rgba(25, 230, 162, 0.35)",
          },
        });

        widgetRef.current = widget;
        if (typeof widget.onChartReady === "function") {
          widget.onChartReady(() => {
            if (!cancelled) setStatus("ready");
          });
        } else {
          setStatus("ready");
        }
      } catch (err) {
        if (cancelled) return;
        const msg =
          err instanceof Error
            ? err.message
            : "TradingView Advanced Charts library could not be loaded.";
        setErrorMessage(msg);
        setStatus("error");
        onUnavailableRef.current?.(msg);
      }
    };

    void mount();

    return () => {
      cancelled = true;
      if (widgetRef.current) {
        widgetRef.current.remove();
        widgetRef.current = null;
      }
    };
  }, [
    assetOrPool,
    compact,
    customDatafeed,
    fallbackKey,
    interval,
    kind,
    label,
    networkOrVenue,
    symbol,
  ]);

  return (
    <div
      className="relative w-full overflow-hidden rounded-xl border border-white/[0.08] bg-[#060b0f]"
      style={{ height }}
      data-testid="tradingview-advanced-chart"
    >
      <div ref={containerRef} className="h-full w-full" />

      {status === "loading" ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#060b0f]/90">
          <div className="flex items-center gap-2 text-xs text-[#96aab6]">
            <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
            <span>Loading TradingView chart...</span>
          </div>
        </div>
      ) : null}

      {status === "ready" && dataNotice ? (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#070d11]/92 px-3 py-1.5 text-[11px] text-[#96aab6] backdrop-blur-sm">
          <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[#f6cb78]" />
          <span className="truncate">{dataNotice}</span>
        </div>
      ) : null}

      {status === "error" ? (
        <div className="absolute inset-0 flex items-center justify-center bg-[#060b0f]/95 p-4 text-center">
          <div className="max-w-xs">
            <AlertCircle className="mx-auto mb-1.5 h-4 w-4 text-[#f6cb78]" />
            <p className="text-xs font-medium text-[#f4f8fa]">
              TradingView Library Unavailable
            </p>
            <p className="mt-1 text-[11px] text-[#96aab6]">{errorMessage}</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
