"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  X,
} from "lucide-react";
import { useEffect } from "react";
import { TokenImage } from "@/components/brand/TokenImage";
import type {
  BondingCurveState,
  DexPool,
  SpotAsset,
  SpotTokenMetadata,
} from "@/lib/market-engine";
import type { PriorityPreset, TradeDirection } from "@/lib/services/trading/types";
import { getTrenchesLifecycleInfo } from "../lib/trenches-lifecycle";
import { TokenInspectorTerminal } from "./TokenInspectorTerminal";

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
      <div className="flex-1 overflow-y-auto px-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3">
        <TokenInspectorTerminal
          key={asset.canonicalId}
          asset={asset}
          lifecycle={lifecycle}
          mintDetail={spotDetail ?? null}
          isAuthenticated={isAuthenticated}
          isWatchlisted={isWatchlisted}
          tradeDirection={initialDirection}
          priority={defaultPriority}
          slippagePct={defaultSlippagePct}
          buyAmountSol={defaultBuyAmountSol}
          onToggleWatchlist={(inst) => {
            if (inst.kind === "spot") onToggleWatchlist(inst);
          }}
          compact
        />
      </div>
    </div>
  );
}
