"use client";

import { Bookmark, BookmarkCheck, TrendingDown, Zap } from "lucide-react";
import { TokenImage } from "@/components/brand/TokenImage";
import { GlassPanel } from "@/components/ui";
import type { SpotAsset } from "@/lib/market-engine";
import type { TradeDirection } from "@/lib/services/trading/types";
import type { ContextualTradeActionState } from "../lib/trenches-card-action";
import {
  abbreviateContractAddress,
  formatCompactUsd,
  formatCount,
  formatMarketDataFreshness,
  formatSignedPct,
  formatTrenchesTokenIdentity,
} from "../lib/trenches-card-format";
import { LiveAgeLabel } from "./LiveAgeLabel";
import type {
  MobileTrenchesCategory,
  TrenchesLifecycleInfo,
} from "../lib/trenches-lifecycle";

interface MobileTrenchesCardProps {
  asset: SpotAsset;
  category: MobileTrenchesCategory;
  lifecycle: TrenchesLifecycleInfo;
  actionState: ContextualTradeActionState;
  selected: boolean;
  isAuthenticated: boolean;
  isWatchlisted: boolean;
  marketCapUsd?: number | null;
  discoveredAtMs?: number | null;
  onInspect: (asset: SpotAsset) => void;
  onAction: (asset: SpotAsset, direction: TradeDirection) => void;
  onToggleWatchlist: (asset: SpotAsset) => void;
}

export function MobileTrenchesCard({
  asset,
  category,
  lifecycle,
  actionState,
  selected,
  isAuthenticated,
  isWatchlisted,
  marketCapUsd,
  discoveredAtMs,
  onInspect,
  onAction,
  onToggleWatchlist,
}: MobileTrenchesCardProps) {
  const graduatedVenueText =
    category === "graduated" ? lifecycle.venueLabel : null;
  const resolvedMarketCapUsd = marketCapUsd ?? asset.marketCapUsd ?? null;
  const ageTimestampMs = discoveredAtMs ?? asset.updatedAt;
  const freshness = formatMarketDataFreshness(asset.updatedAt);
  const change24h = asset.change24hPct;
  const curvePct =
    category !== "graduated" && asset.bondingCurve?.progressPct != null
      ? Math.max(0, Math.min(100, asset.bondingCurve.progressPct))
      : null;
  const buysText = formatCount(asset.buys24h);
  const sellsText = formatCount(asset.sells24h);
  const identity = formatTrenchesTokenIdentity(asset);

  return (
    <GlassPanel
      data-testid={`trenches-card-${asset.symbol}`}
      variant="nested"
      padding="sm"
      className={`flex flex-col gap-1.5 px-2.5 py-2 transition-colors cursor-pointer ${
        selected
          ? "border-[#19e6a2]/45 bg-[#19e6a2]/[0.06]"
          : "hover:border-white/[0.16]"
      }`}
      onClick={() => onInspect(asset)}
    >
      {/* 1. Main row: Token logo, name + ticker, current price & market cap */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <TokenImage
            src={asset.metadata?.logoUrl}
            alt={asset.symbol}
            size="md"
            className="shrink-0 rounded-lg ring-1 ring-white/[0.1]"
          />
          <div className="min-w-0">
            <div className="flex items-baseline gap-1.5">
              <span className="truncate text-[13px] font-semibold leading-tight text-[#f4f8fa]">
                {identity.displayName}
              </span>
              {identity.displaySymbol ? (
                <span
                  className={`shrink-0 font-mono text-[10px] font-bold uppercase tracking-wider ${
                    identity.isPendingMetadata
                      ? "text-[#8fa3ae]"
                      : "text-[#19e6a2]"
                  }`}
                >
                  {identity.displaySymbol}
                </span>
              ) : null}
            </div>
            {/* 3. Token details: shortened CA, live age, freshness */}
            <p className="mt-0.5 flex flex-wrap items-center gap-1 font-mono text-[10px] leading-tight text-[#5e727e]">
              <span>{abbreviateContractAddress(asset.address)} · SOL</span>
              <LiveAgeLabel timestampMs={ageTimestampMs} prefix="· " />
              <span
                className={
                  freshness.isStale ? "text-[#f6cb78]" : "text-[#8fa3ae]"
                }
              >
                · {freshness.label}
              </span>
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <div className="text-right font-mono tabular-nums">
            <p
              data-testid={`mobile-card-price-${asset.symbol}`}
              className="text-[12px] font-semibold leading-tight text-[#f4f8fa]"
            >
              {formatCompactUsd(asset.priceUsd)}
            </p>
            <p
              data-testid={`mobile-card-mcap-${asset.symbol}`}
              className="mt-0.5 text-[10px] leading-tight text-[#8fa3ae]"
            >
              MC {formatCompactUsd(resolvedMarketCapUsd)}
            </p>
          </div>

          {isAuthenticated ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleWatchlist(asset);
              }}
              aria-label={`Toggle watchlist for ${asset.symbol}`}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-white/[0.02] text-[#8fa3ae] hover:text-[#19e6a2] cursor-pointer"
            >
              {isWatchlisted ? (
                <BookmarkCheck className="h-3 w-3 text-[#19e6a2]" />
              ) : (
                <Bookmark className="h-3 w-3" />
              )}
            </button>
          ) : null}
        </div>
      </div>

      {/* 2. Activity row: 24h buys & sells + compact supporting indicators */}
      <div className="flex items-center justify-between gap-2 border-t border-white/[0.05] pt-1.5 font-mono text-[10px] tabular-nums">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[#8fa3ae]">
            Buys{" "}
            <span className="font-semibold text-[#19e6a2]">{buysText}</span>
          </span>
          <span className="text-[#8fa3ae]">
            Sells{" "}
            <span className="font-semibold text-[#f25f6b]">{sellsText}</span>
          </span>
        </div>
        {graduatedVenueText ? (
          <span className="truncate text-[#8fa3ae]">{graduatedVenueText}</span>
        ) : null}
      </div>

      {/* 4. Metrics row (4 compact emerald-accented stat chips) + 5. Compact Action */}
      <div className="flex items-center justify-between gap-1.5 border-t border-white/[0.05] pt-1.5">
        <div
          data-testid={`mobile-card-metrics-${asset.symbol}`}
          className="grid min-w-0 flex-1 grid-cols-4 gap-1 font-mono text-[10px] tabular-nums"
        >
          <div className="flex min-w-0 flex-col rounded-md border border-[#19e6a2]/15 bg-[#19e6a2]/[0.05] px-1.5 py-0.5">
            <span className="text-[8px] uppercase text-[#5e727e]">24H</span>
            <span
              className={`truncate font-semibold ${
                change24h === null ||
                change24h === undefined ||
                !Number.isFinite(change24h)
                  ? "text-[#5e727e]"
                  : change24h >= 0
                    ? "text-[#19e6a2]"
                    : "text-[#f25f6b]"
              }`}
            >
              {formatSignedPct(change24h)}
            </span>
          </div>
          <div className="flex min-w-0 flex-col rounded-md border border-[#19e6a2]/15 bg-[#19e6a2]/[0.05] px-1.5 py-0.5">
            <span className="text-[8px] uppercase text-[#5e727e]">VOL</span>
            <span className="truncate font-medium text-[#d2e2eb]">
              {formatCompactUsd(asset.volume24hUsd)}
            </span>
          </div>
          <div className="flex min-w-0 flex-col rounded-md border border-[#19e6a2]/15 bg-[#19e6a2]/[0.05] px-1.5 py-0.5">
            <span className="text-[8px] uppercase text-[#5e727e]">LIQ</span>
            <span className="truncate font-medium text-[#d2e2eb]">
              {formatCompactUsd(asset.liquidityUsd)}
            </span>
          </div>
          <div className="flex min-w-0 flex-col rounded-md border border-[#19e6a2]/15 bg-[#19e6a2]/[0.05] px-1.5 py-0.5">
            <span className="text-[8px] uppercase text-[#5e727e]">CURVE</span>
            <span className="truncate font-medium text-[#84fbe0]">
              {curvePct !== null ? `${curvePct.toFixed(0)}%` : "—"}
            </span>
          </div>
        </div>

        <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            disabled={!actionState.enabled}
            title={actionState.disabledReason ?? undefined}
            aria-label={`${actionState.label} ${asset.symbol}`}
            onClick={() => onAction(asset, actionState.direction)}
            className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2.5 font-mono text-[10px] font-semibold uppercase tracking-wider transition-colors ${
              actionState.label === "DUMP"
                ? actionState.enabled
                  ? "border-rose-500/45 bg-rose-500/18 text-rose-200 hover:bg-rose-500/28 cursor-pointer"
                  : "border-white/[0.08] bg-white/[0.03] text-[#5e727e] cursor-not-allowed opacity-65"
                : actionState.enabled
                  ? "border-[#19e6a2]/50 bg-[#19e6a2]/18 text-[#84fbe0] hover:bg-[#19e6a2]/28 cursor-pointer"
                  : "border-white/[0.08] bg-white/[0.03] text-[#5e727e] cursor-not-allowed opacity-65"
            }`}
          >
            {actionState.label === "DUMP" ? (
              <TrendingDown className="h-3 w-3" />
            ) : (
              <Zap className="h-3 w-3" />
            )}
            <span>{actionState.label}</span>
          </button>
        </div>
      </div>
    </GlassPanel>
  );
}
