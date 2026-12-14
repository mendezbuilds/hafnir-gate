"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  Check,
  Copy,
  ShieldAlert,
  TrendingDown,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useState } from "react";
import { TokenImage } from "@/components/brand/TokenImage";
import { Badge, GlassPanel } from "@/components/ui";
import { JupiterSwapPanel } from "@/features/trading/components/JupiterSwapPanel";
import type {
  BondingCurveState,
  DexPool,
  SpotAsset,
  SpotTokenMetadata,
} from "@/lib/market-engine";
import type { PriorityPreset, TradeDirection } from "@/lib/services/trading/types";
import {
  getMobileTrenchesCategory,
  getTrenchesLifecycleInfo,
} from "../lib/trenches-lifecycle";
import { OhlcCandlestickChart } from "./OhlcCandlestickChart";

interface AssetDetailApiResponse {
  canonicalId: string;
  network: "solana";
  address: string;
  metadata: SpotTokenMetadata | null;
  rpcDetails: {
    name: string;
    symbol: string;
    decimals: number;
    totalSupplyFormatted: string;
  } | null;
  primaryPool: DexPool | null;
  pools: DexPool[];
  bondingCurve: BondingCurveState | null;
  bondingCurveStatus: { status: string; reason: string | null } | null;
  fetchedAt?: number;
}

interface MobileTokenDetailSheetProps {
  asset: SpotAsset | null;
  initialDirection?: TradeDirection;
  defaultPriority?: PriorityPreset;
  defaultSlippagePct?: string;
  defaultBuyAmountSol?: string;
  isAuthenticated: boolean;
  isWatchlisted: boolean;
  onToggleWatchlist: (asset: SpotAsset) => void;
  onClose: () => void;
}

function formatUsd(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "—";
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) {
    return `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  }
  return `$${v.toLocaleString("en-US", {
    minimumFractionDigits: v < 1 ? 4 : 2,
    maximumFractionDigits: v < 0.01 ? 6 : 4,
  })}`;
}

export function MobileTokenDetailSheet({
  asset,
  initialDirection = "buy",
  defaultPriority = "fast",
  defaultSlippagePct = "1",
  defaultBuyAmountSol = "0.5",
  isAuthenticated,
  isWatchlisted,
  onToggleWatchlist,
  onClose,
}: MobileTokenDetailSheetProps) {
  const [copied, setCopied] = useState(false);
  const [selectedPoolOverride, setSelectedPoolOverride] = useState<string | null>(
    null,
  );
  const [tradeDirection, setTradeDirection] =
    useState<TradeDirection>(initialDirection);

  useEffect(() => {
    if (!asset) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [asset, onClose]);

  const { data: spotDetail } = useQuery<AssetDetailApiResponse>({
    queryKey: ["asset-detail", "solana", asset?.address],
    queryFn: async () => {
      const res = await fetch(
        `/api/markets/assets/solana/${encodeURIComponent(asset!.address)}`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as AssetDetailApiResponse;
    },
    enabled: Boolean(asset),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  if (!asset) return null;

  const lifecycle = getTrenchesLifecycleInfo(asset);
  const mobileCategory = getMobileTrenchesCategory(asset);
  const activePool =
    spotDetail?.pools?.find((p) => p.poolAddress === selectedPoolOverride) ??
    spotDetail?.primaryPool ??
    spotDetail?.pools?.[0] ??
    null;
  const activePoolAddress =
    activePool?.poolAddress ?? asset.primaryPoolAddress ?? null;
  const activeCurve = spotDetail?.bondingCurve ?? asset.bondingCurve ?? null;

  const displayPriceUsd = activePool?.priceUsd ?? asset.priceUsd ?? null;
  const displayLiquidityUsd =
    activePool?.liquidityUsd ?? asset.liquidityUsd ?? null;
  const displayVolume24hUsd =
    activePool?.volume24hUsd ?? asset.volume24hUsd ?? null;

  const totalSupplyNum = spotDetail?.rpcDetails?.totalSupplyFormatted
    ? Number(spotDetail.rpcDetails.totalSupplyFormatted.replace(/,/g, ""))
    : null;
  const marketCapUsd =
    displayPriceUsd !== null &&
    totalSupplyNum !== null &&
    Number.isFinite(totalSupplyNum) &&
    totalSupplyNum > 0
      ? displayPriceUsd * totalSupplyNum
      : null;

  const positive = (asset.change24hPct ?? 0) >= 0;

  const categoryBadgeLabel =
    mobileCategory === "graduated"
      ? lifecycle.label
      : mobileCategory === "bonding"
        ? `Bonding${activeCurve ? ` · ${activeCurve.progressPct}%` : ""}`
        : "New Launch";

  const handleCopyMint = async () => {
    try {
      await navigator.clipboard.writeText(asset.address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${asset.symbol} token details and trade`}
      data-testid="mobile-token-detail-sheet"
      className="fixed inset-0 z-50 flex flex-col bg-[#04080b] text-[#f4f8fa] animate-[hafnir-sheet-up_220ms_cubic-bezier(0.16,1,0.3,1)]"
    >
      {/* Sticky Top Header */}
      <header className="hafnir-glass-shell sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-white/[0.08] px-3 py-3">
        <button
          type="button"
          onClick={onClose}
          aria-label="Back to Trenches"
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-[#d2e2eb] hover:text-[#f4f8fa] cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4 text-[#19e6a2]" />
          <span>Back</span>
        </button>

        <div className="flex min-w-0 flex-1 items-center justify-center gap-2">
          <TokenImage
            src={asset.metadata?.logoUrl ?? spotDetail?.metadata?.logoUrl}
            alt={asset.symbol}
            size="xs"
          />
          <div className="min-w-0 text-center">
            <p className="truncate text-sm font-semibold text-[#f4f8fa]">
              {asset.symbol}
            </p>
            <p className="truncate font-mono text-[10px] text-[#8fa3ae]">
              {lifecycle.venueLabel}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {isAuthenticated ? (
            <button
              type="button"
              onClick={() => onToggleWatchlist(asset)}
              aria-label={`Toggle watchlist for ${asset.symbol}`}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.12] bg-white/[0.04] text-[#96aab6] hover:text-[#19e6a2] cursor-pointer"
            >
              {isWatchlisted ? (
                <BookmarkCheck className="h-4 w-4 text-[#19e6a2]" />
              ) : (
                <Bookmark className="h-4 w-4" />
              )}
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close token details"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.12] bg-white/[0.04] text-[#96aab6] hover:text-[#f4f8fa] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Scrollable Terminal Body */}
      <div className="flex-1 space-y-3 overflow-y-auto px-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3">
        {/* Identity & Price Hero */}
        <GlassPanel variant="emerald" padding="md" className="space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="text-lg font-bold tracking-tight text-[#f4f8fa]">
                  {asset.name}
                </h2>
                <Badge variant={lifecycle.badgeVariant}>
                  {categoryBadgeLabel}
                </Badge>
              </div>
              <button
                type="button"
                onClick={handleCopyMint}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2 py-1 font-mono text-[10px] text-[#96aab6] hover:text-[#f4f8fa] cursor-pointer"
              >
                <span>
                  {asset.address.slice(0, 8)}...{asset.address.slice(-6)}
                </span>
                {copied ? (
                  <Check className="h-3 w-3 text-[#19e6a2]" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
            </div>

            <div className="text-right shrink-0">
              <p className="font-mono text-lg font-bold text-[#f4f8fa] tabular-nums">
                {formatUsd(displayPriceUsd)}
              </p>
              <p
                className={`font-mono text-xs font-medium tabular-nums ${
                  asset.change24hPct === null
                    ? "text-[#8fa3ae]"
                    : positive
                      ? "text-[#19e6a2]"
                      : "text-[#f25f6b]"
                }`}
              >
                {asset.change24hPct !== null
                  ? `${positive ? "+" : ""}${asset.change24hPct.toFixed(2)}% (24h)`
                  : "24h —"}
              </p>
            </div>
          </div>

          {/* Key Market Stats Grid */}
          <div className="grid grid-cols-3 gap-2 border-t border-white/[0.08] pt-3 font-mono text-xs">
            <div className="rounded-xl border border-white/[0.06] bg-black/25 p-2">
              <p className="text-[9px] uppercase text-[#5e727e]">Mkt Cap</p>
              <p className="mt-0.5 font-semibold text-[#f4f8fa] tabular-nums">
                {formatUsd(marketCapUsd)}
              </p>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-black/25 p-2">
              <p className="text-[9px] uppercase text-[#5e727e]">Liquidity</p>
              <p className="mt-0.5 font-semibold text-[#f4f8fa] tabular-nums">
                {formatUsd(displayLiquidityUsd)}
              </p>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-black/25 p-2">
              <p className="text-[9px] uppercase text-[#5e727e]">24h Vol</p>
              <p className="mt-0.5 font-semibold text-[#f4f8fa] tabular-nums">
                {formatUsd(displayVolume24hUsd)}
              </p>
            </div>
          </div>

          {/* Lifecycle & Bonding Curve / DEX Info */}
          <div className="space-y-2 rounded-xl border border-white/[0.08] bg-black/25 p-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#8fa3ae]">Trading Venue</span>
              <span className="font-mono font-medium text-[#d2e2eb]">
                {lifecycle.venueLabel}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#8fa3ae]">Execution Route</span>
              <span
                className={
                  lifecycle.executionSupported
                    ? "font-medium text-[#84fbe0]"
                    : "font-medium text-[#f6cb78]"
                }
              >
                {lifecycle.routeLabel}
              </span>
            </div>
            {activeCurve && !lifecycle.executionSupported ? (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#8fa3ae]">Bonding Curve Progress</span>
                  <span className="font-mono font-semibold text-[#84fbe0]">
                    {activeCurve.progressPct}%
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#19e6a2] to-[#3ef58a]"
                    style={{
                      width: `${Math.min(100, Math.max(0, activeCurve.progressPct))}%`,
                    }}
                  />
                </div>
              </div>
            ) : null}
          </div>
        </GlassPanel>

        {/* Quick Snipe / Dump Action Bar */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!lifecycle.executionSupported}
            onClick={() => setTradeDirection("buy")}
            className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold uppercase tracking-wide transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
              tradeDirection === "buy" && lifecycle.executionSupported
                ? "border-[#19e6a2]/50 bg-[#19e6a2]/18 text-[#84fbe0]"
                : "border-white/[0.1] bg-white/[0.03] text-[#96aab6]"
            }`}
          >
            <Zap className="h-3.5 w-3.5" />
            <span>Snipe / Buy</span>
          </button>
          <button
            type="button"
            disabled={!lifecycle.executionSupported}
            onClick={() => setTradeDirection("sell")}
            className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold uppercase tracking-wide transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
              tradeDirection === "sell" && lifecycle.executionSupported
                ? "border-rose-500/50 bg-rose-500/18 text-rose-200"
                : "border-white/[0.1] bg-white/[0.03] text-[#96aab6]"
            }`}
          >
            <TrendingDown className="h-3.5 w-3.5" />
            <span>Dump / Sell</span>
          </button>
        </div>

        {/* Launchpad Trading Interface or Safeguard Notice */}
        {lifecycle.executionSupported ? (
          <JupiterSwapPanel
            key={`mobile-swap-${asset.canonicalId}-${tradeDirection}`}
            asset={asset}
            isAuthenticated={isAuthenticated}
            defaultPriority={defaultPriority}
            defaultSlippagePct={defaultSlippagePct}
            initialDirection={tradeDirection}
            initialAmount={tradeDirection === "buy" ? defaultBuyAmountSol : "0.1"}
          />
        ) : (
          <GlassPanel
            variant="nested"
            padding="md"
            className="flex flex-col gap-2 border border-amber-400/25 bg-amber-500/[0.06]"
          >
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#f6cb78]" />
              <div className="space-y-1 text-xs">
                <p className="font-semibold text-[#f4f8fa]">
                  Bonding-Curve Execution Unavailable
                </p>
                <p className="text-[#96aab6]">
                  This token is in the pre-graduation{" "}
                  <strong className="text-[#d2e2eb]">
                    {mobileCategory === "bonding" ? "Bonding" : "New"}
                  </strong>{" "}
                  stage ({lifecycle.venueLabel}). Direct bonding-curve swaps are
                  not enabled; Jupiter execution unlocks automatically once the
                  token graduates to a live DEX pool.
                </p>
              </div>
            </div>
          </GlassPanel>
        )}

        {/* Token Chart */}
        <GlassPanel variant="nested" padding="sm">
          <OhlcCandlestickChart
            kind="spot"
            networkOrVenue="solana"
            assetOrPool={activePoolAddress ?? asset.address}
            pools={spotDetail?.pools}
            onSelectPool={setSelectedPoolOverride}
            label={`${asset.symbol} / USD`}
            height={220}
          />
        </GlassPanel>

        {/* Pool & Market Activity Statistics */}
        <GlassPanel variant="nested" padding="md" className="space-y-2.5">
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-2">
            <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[#96aab6]">
              Market &amp; Pool Statistics
            </h3>
            <span className="font-mono text-[10px] text-[#5e727e]">
              {spotDetail?.pools?.length ?? 0} pool(s)
            </span>
          </div>
          {activePool ? (
            <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
              <div>
                <p className="text-[10px] text-[#5e727e]">Base Reserve</p>
                <p className="text-[#d2e2eb]">
                  {activePool.reserveBase !== null
                    ? activePool.reserveBase.toLocaleString("en-US", {
                        maximumFractionDigits: 2,
                      })
                    : "—"}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-[#5e727e]">Quote Reserve</p>
                <p className="text-[#d2e2eb]">
                  {activePool.reserveQuote !== null
                    ? activePool.reserveQuote.toLocaleString("en-US", {
                        maximumFractionDigits: 2,
                      })
                    : "—"}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-[#5e727e]">Primary DEX</p>
                <p className="text-[#84fbe0]">{activePool.dexId}</p>
              </div>
              <div>
                <p className="text-[10px] text-[#5e727e]">Data Provider</p>
                <p className="text-[#d2e2eb]">{activePool.provider}</p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-[#8fa3ae]">
              {activeCurve
                ? `Virtual SOL Reserves: ${activeCurve.virtualSolReserves} · Virtual Tokens: ${activeCurve.virtualTokenReserves}`
                : "No live migrated DEX pool telemetry yet."}
            </p>
          )}
        </GlassPanel>
      </div>
    </div>
  );
}
