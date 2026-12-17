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
  formatDiscoveryAge,
  formatMarketDataFreshness,
  formatSignedPct,
} from "../lib/trenches-card-format";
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
  const ageText = formatDiscoveryAge(discoveredAtMs ?? asset.updatedAt);
  const freshness = formatMarketDataFreshness(asset.updatedAt);
  const change24h = asset.change24hPct;
  const curvePct =
    category !== "graduated" && asset.bondingCurve?.progressPct != null
      ? Math.max(0, Math.min(100, asset.bondingCurve.progressPct))
      : null;

  return (
    <GlassPanel
      data-testid={`trenches-card-${asset.symbol}`}
      variant="nested"
      padding="sm"
      className={`flex flex-col gap-2.5 px-3 py-3 transition-colors cursor-pointer ${
        selected
          ? "border-[#19e6a2]/45 bg-[#19e6a2]/[0.06]"
          : "hover:border-white/[0.16]"
      }`}
      onClick={() => onInspect(asset)}
    >
      {/* Row 1: Prominent Logo, Name + Ticker Hierarchy, Discreet Address & Watchlist */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <TokenImage
            src={asset.metadata?.logoUrl}
            alt={asset.symbol}
            size="md"
            className="shrink-0 rounded-xl ring-1 ring-white/[0.1]"
          />
          <div className="min-w-0">
            <div className="flex items-baseline gap-1.5">
              <span className="truncate text-[14px] font-semibold leading-tight text-[#f4f8fa]">
                {asset.name}
              </span>
              <span className="shrink-0 font-mono text-[11px] font-bold uppercase tracking-wider text-[#19e6a2]">
                {asset.symbol}
              </span>
            </div>
            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] leading-tight text-[#5e727e]">
              <span>{abbreviateContractAddress(asset.address)} · SOL</span>
              <span
                className={
                  freshness.isStale ? "text-[#f6cb78]" : "text-[#8fa3ae]"
                }
              >
                {freshness.label}
              </span>
            </p>
          </div>
        </div>

        {isAuthenticated ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleWatchlist(asset);
            }}
            aria-label={`Toggle watchlist for ${asset.symbol}`}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.02] text-[#8fa3ae] hover:text-[#19e6a2] cursor-pointer"
          >
            {isWatchlisted ? (
              <BookmarkCheck className="h-3.5 w-3.5 text-[#19e6a2]" />
            ) : (
              <Bookmark className="h-3.5 w-3.5" />
            )}
          </button>
        ) : null}
      </div>

      {/* Row 2: Primary 4-Metric Strip */}
      <div className="grid grid-cols-4 gap-1.5 border-t border-white/[0.06] pt-2 font-mono tabular-nums">
        <div className="min-w-0">
          <p className="text-[9px] uppercase tracking-wider text-[#5e727e]">
            PRICE
          </p>
          <p className="truncate text-[11px] font-semibold text-[#f4f8fa]">
            {formatCompactUsd(asset.priceUsd)}
          </p>
        </div>
        <div className="min-w-0">
          <p className="text-[9px] uppercase tracking-wider text-[#5e727e]">
            MCAP
          </p>
          <p className="truncate text-[11px] font-medium text-[#d2e2eb]">
            {formatCompactUsd(resolvedMarketCapUsd)}
          </p>
        </div>
        <div className="min-w-0">
          <p className="text-[9px] uppercase tracking-wider text-[#5e727e]">
            24H VOL
          </p>
          <p className="truncate text-[11px] font-medium text-[#d2e2eb]">
            {formatCompactUsd(asset.volume24hUsd)}
          </p>
        </div>
        <div className="min-w-0">
          <p className="text-[9px] uppercase tracking-wider text-[#5e727e]">
            LIQUIDITY
          </p>
          <p className="truncate text-[11px] font-medium text-[#d2e2eb]">
            {formatCompactUsd(asset.liquidityUsd)}
          </p>
        </div>
      </div>

      {/* Row 3: Secondary 4-Metric Strip (24H Change, Buys, Sells, Age) */}
      <div className="grid grid-cols-4 gap-1.5 border-b border-white/[0.06] pb-2 font-mono tabular-nums">
        <div className="min-w-0">
          <p className="text-[9px] uppercase tracking-wider text-[#5e727e]">
            24H
          </p>
          <p
            className={`truncate text-[11px] font-medium ${
              change24h === null || change24h === undefined
                ? "text-[#5e727e]"
                : change24h >= 0
                  ? "text-[#19e6a2]"
                  : "text-[#f25f6b]"
            }`}
          >
            {formatSignedPct(change24h)}
          </p>
        </div>
        <div className="min-w-0">
          <p className="text-[9px] uppercase tracking-wider text-[#5e727e]">
            BUYS
          </p>
          <p className="truncate text-[11px] text-[#8fa3ae]">—</p>
        </div>
        <div className="min-w-0">
          <p className="text-[9px] uppercase tracking-wider text-[#5e727e]">
            SELLS
          </p>
          <p className="truncate text-[11px] text-[#8fa3ae]">—</p>
        </div>
        <div className="min-w-0">
          <p className="text-[9px] uppercase tracking-wider text-[#5e727e]">
            AGE
          </p>
          <p className="truncate text-[11px] text-[#d2e2eb]">{ageText}</p>
        </div>
      </div>

      {curvePct !== null ? (
        <div className="flex items-center gap-2">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/[0.07]">
            <div
              className="h-full rounded-full bg-[#19e6a2]"
              style={{ width: `${curvePct}%` }}
            />
          </div>
          <span className="font-mono text-[10px] text-[#84fbe0] tabular-nums">
            {curvePct.toFixed(0)}%
          </span>
        </div>
      ) : null}

      {/* Row 4: Graduated Venue + Prominent Contextual SNIPE/DUMP Action */}
      <div
        className={`flex items-center gap-2 ${
          graduatedVenueText ? "justify-between" : "justify-end"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {graduatedVenueText ? (
          <span className="truncate font-mono text-[10px] text-[#8fa3ae]">
            {graduatedVenueText}
          </span>
        ) : null}

        <button
          type="button"
          disabled={!actionState.enabled}
          title={actionState.disabledReason ?? undefined}
          aria-label={`${actionState.label} ${asset.symbol}`}
          onClick={() => onAction(asset, actionState.direction)}
          className={`inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-xl border px-3.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider transition-colors ${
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
    </GlassPanel>
  );
}
