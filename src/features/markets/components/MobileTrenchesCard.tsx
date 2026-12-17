"use client";

import { Bookmark, BookmarkCheck } from "lucide-react";
import { TokenImage } from "@/components/brand/TokenImage";
import { Badge, GlassPanel } from "@/components/ui";
import type { SpotAsset } from "@/lib/market-engine";
import type { TradeDirection } from "@/lib/services/trading/types";
import type { ContextualTradeActionState } from "../lib/trenches-card-action";
import {
  formatMarketDataFreshness,
  type MobileTrenchesCategory,
  type TrenchesLifecycleInfo,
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
  onInspect: (asset: SpotAsset) => void;
  onAction: (asset: SpotAsset, direction: TradeDirection) => void;
  onToggleWatchlist: (asset: SpotAsset) => void;
}

function formatCompactUsd(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  if (v >= 1_000_000_000) return `$${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `$${(v / 1_000).toFixed(1)}K`;
  if (v >= 1) return `$${v.toFixed(2)}`;
  if (v >= 0.01) return `$${v.toFixed(4)}`;
  return `$${v.toFixed(6)}`;
}

const CATEGORY_BADGE: Record<
  MobileTrenchesCategory,
  { label: string; variant: "silver" | "emerald" | "positive" }
> = {
  new: { label: "NEW", variant: "silver" },
  bonding: { label: "BONDING", variant: "emerald" },
  graduated: { label: "GRADUATED", variant: "positive" },
};

export function MobileTrenchesCard({
  asset,
  category,
  lifecycle,
  actionState,
  selected,
  isAuthenticated,
  isWatchlisted,
  marketCapUsd,
  onInspect,
  onAction,
  onToggleWatchlist,
}: MobileTrenchesCardProps) {
  const badgeMeta = CATEGORY_BADGE[category];
  const graduatedVenueText =
    category === "graduated" ? lifecycle.venueLabel : null;
  const resolvedMarketCapUsd = marketCapUsd ?? asset.marketCapUsd ?? null;
  const freshness = formatMarketDataFreshness(asset.updatedAt);

  return (
    <GlassPanel
      data-testid={`trenches-card-${asset.symbol}`}
      variant="nested"
      padding="sm"
      className={`flex flex-col gap-2 px-3 py-2.5 transition-colors cursor-pointer ${
        selected
          ? "border-[#19e6a2]/45 bg-[#19e6a2]/[0.06]"
          : "hover:border-white/[0.16]"
      }`}
      onClick={() => onInspect(asset)}
    >
      {/* Row 1: Logo, Name, Ticker/Network, Lifecycle Badge */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <TokenImage
            src={asset.metadata?.logoUrl}
            alt={asset.symbol}
            size="sm"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[13px] font-semibold leading-tight text-[#f4f8fa]">
                {asset.name}
              </span>
              <Badge
                variant={badgeMeta.variant}
                className="px-1.5 py-0 text-[9px] font-semibold tracking-wider"
              >
                {badgeMeta.label}
              </Badge>
            </div>
            <p className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] leading-tight text-[#8fa3ae]">
              <span>{asset.symbol} · SOL</span>
              <span
                data-testid={`mobile-trenches-updated-${asset.symbol}`}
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

      {/* Row 2: Compact 4-Metric Strip */}
      <div className="grid grid-cols-4 gap-1.5 border-y border-white/[0.06] py-1.5 font-mono tabular-nums">
        <div className="min-w-0">
          <p className="text-[9px] uppercase tracking-wider text-[#5e727e]">
            PRICE
          </p>
          <p className="truncate text-[11px] font-medium text-[#f4f8fa]">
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

      {/* Row 3: Graduated Venue Label (omitted for New/Bonding) + Single Contextual Action Button */}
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
          className={`shrink-0 rounded-full border px-3 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider transition-colors ${
            actionState.label === "DUMP"
              ? actionState.enabled
                ? "border-rose-500/45 bg-rose-500/18 text-rose-200 hover:bg-rose-500/28 cursor-pointer"
                : "border-white/[0.08] bg-white/[0.03] text-[#5e727e] opacity-60 cursor-not-allowed"
              : actionState.enabled
                ? "border-[#19e6a2]/45 bg-[#19e6a2]/16 text-[#84fbe0] hover:bg-[#19e6a2]/25 cursor-pointer"
                : "border-white/[0.08] bg-white/[0.03] text-[#5e727e] opacity-60 cursor-not-allowed"
          }`}
        >
          {actionState.label}
        </button>
      </div>
    </GlassPanel>
  );
}
