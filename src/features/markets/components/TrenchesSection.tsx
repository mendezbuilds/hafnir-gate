"use client";

import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  Bookmark,
  BookmarkCheck,
  Flame,
  Loader2,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  TrendingDown,
  X,
  Zap,
} from "lucide-react";
import { useMemo, useState } from "react";
import { TokenImage } from "@/components/brand/TokenImage";
import { Badge, GlassPanel, Input } from "@/components/ui";
import { JupiterSwapPanel } from "@/features/trading/components/JupiterSwapPanel";
import {
  isConfirmedGraduatedSpotAsset,
  type BondingCurveState,
  type DexPool,
  type MarketInstrument,
  type SpotAsset,
} from "@/lib/market-engine";

interface TrenchesDiscoverResponse {
  spotAssets: SpotAsset[];
  providerStatus: {
    solana: { status: "live" | "unavailable"; reason: string | null } | null;
  };
  fetchedAt: number;
}

interface SolanaMintDetailResponse {
  canonicalId: string;
  network: "solana";
  address: string;
  primaryPool: DexPool | null;
  pools: DexPool[];
  bondingCurve: BondingCurveState | null;
  bondingCurveStatus: { status: string; reason: string | null } | null;
  fetchedAt: number;
}

interface TrenchesSectionProps {
  isAuthenticated: boolean;
  watchlistByCanonical: Map<string, string>;
  onSelectInstrument: (instrument: MarketInstrument) => void;
  onToggleWatchlist: (instrument: MarketInstrument) => void;
}

type DiscoveryStage = "all" | "new" | "post_graduated" | "graduated";
type DiscoveryView = "live" | "explorer" | "watchlist";
type PriorityPreset = "standard" | "fast" | "turbo";

const PRIORITY_FEE_SOL: Record<PriorityPreset, string> = {
  standard: "0.0005 SOL",
  fast: "0.002 SOL",
  turbo: "0.005 SOL",
};

function formatUsd(v: number | null): string {
  if (v === null) return "—";
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  return `$${v.toLocaleString("en-US", {
    minimumFractionDigits: v < 1 ? 4 : 2,
    maximumFractionDigits: v < 0.01 ? 6 : 4,
  })}`;
}

const TRENCHES_POLL_INTERVAL_MS = 20_000;
const TRENCHES_STALE_TIME_MS = 15_000;

interface TrenchesLifecycleInfo {
  stage: "new" | "post_graduated" | "graduated";
  label: string;
  badgeVariant: "silver" | "emerald" | "positive";
  venueLabel: string;
  liquidityLabel: string;
  routeLabel: string;
  executionSupported: boolean;
}

function getTrenchesLifecycleInfo(asset: SpotAsset): TrenchesLifecycleInfo {
  const isGraduated = isConfirmedGraduatedSpotAsset(asset);
  const isPostGraduated =
    isGraduated &&
    (asset.dexId === "raydium" ||
      asset.dexId === "raydium_cpmm" ||
      asset.dexId === "orca" ||
      asset.dexId === "meteora" ||
      (asset.dexId === "pumpswap" && (asset.liquidityUsd ?? 0) >= 25_000));

  if (isPostGraduated) {
    const venue =
      asset.dexId === "pumpswap"
        ? "Graduated · PumpSwap"
        : (asset.dexId ?? "Solana AMM");
    return {
      stage: "post_graduated",
      label: "Post-Graduated",
      badgeVariant: "emerald",
      venueLabel: venue,
      liquidityLabel: "Post-Graduation Pool Liquidity",
      routeLabel: "Jupiter Aggregator · Migrated Pool",
      executionSupported: true,
    };
  }

  if (isGraduated) {
    const venue =
      asset.dexId === "pumpswap"
        ? "PumpSwap"
        : (asset.dexId ?? "Migrated DEX");
    return {
      stage: "graduated",
      label: asset.dexId === "pumpswap" ? "Graduated · PumpSwap" : "Graduated",
      badgeVariant: "positive",
      venueLabel: venue,
      liquidityLabel: "Migrated Pool Liquidity",
      routeLabel: "Jupiter Aggregator · Migrated Pool",
      executionSupported: true,
    };
  }

  return {
    stage: "new",
    label: "New · Bonding Curve",
    badgeVariant: "silver",
    venueLabel: asset.bondingCurve?.program
      ? `${asset.bondingCurve.program} Curve`
      : (asset.dexId ?? "Pump.fun Bonding Curve"),
    liquidityLabel: "Bonding-Curve Liquidity",
    routeLabel: "Bonding Curve (Execution Unsupported)",
    executionSupported: false,
  };
}

export function TrenchesSection({
  isAuthenticated,
  watchlistByCanonical,
  onSelectInstrument,
  onToggleWatchlist,
}: TrenchesSectionProps) {
  // Top trading configuration state (Read-only preview — no live transaction signing)
  const [priority, setPriority] = useState<PriorityPreset>("fast");
  const [buyAmountSol, setBuyAmountSol] = useState("0.5");
  const [slippagePct, setSlippagePct] = useState("1");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [mevProtect, setMevProtect] = useState(true);

  // Mobile Trenches menu/settings drawer state (collapsed by default on mobile)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Discovery navigation state
  const [stage, setStage] = useState<DiscoveryStage>("all");
  const [view, setView] = useState<DiscoveryView>("live");
  const [search, setSearch] = useState("");
  const [mintInput, setMintInput] = useState("");
  const [inspectedMint, setInspectedMint] = useState<string | null>(null);
  const [inspectedAsset, setInspectedAsset] = useState<SpotAsset | null>(null);
  const [tradeDirection, setTradeDirection] = useState<"buy" | "sell">("buy");
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  const { data, isLoading } = useQuery<TrenchesDiscoverResponse>({
    queryKey: ["assets-trenches-solana", search],
    queryFn: async () => {
      const params = new URLSearchParams({
        ecosystem: "solana",
        kind: "spot",
        sort: "volume",
        limit: "30",
        sync: "false",
      });
      if (search.trim()) params.set("q", search.trim());
      const res = await fetch(`/api/markets/discover?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as TrenchesDiscoverResponse;
    },
    staleTime: TRENCHES_STALE_TIME_MS,
    refetchInterval: TRENCHES_POLL_INTERVAL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });

  const { data: mintDetail, isLoading: loadingMint } =
    useQuery<SolanaMintDetailResponse>({
      queryKey: ["trenches-mint-inspect", inspectedMint],
      queryFn: async () => {
        const res = await fetch(
          `/api/markets/assets/solana/${encodeURIComponent(inspectedMint!)}`,
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as SolanaMintDetailResponse;
      },
      enabled: Boolean(inspectedMint),
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    });

  const stageBuckets = useMemo(() => {
    let base = data?.spotAssets ?? [];
    if (view === "watchlist") {
      base = base.filter((a) => watchlistByCanonical.has(a.canonicalId));
    }
    const graduated = base.filter((a) => isConfirmedGraduatedSpotAsset(a));
    const postGraduated = base.filter(
      (a) =>
        isConfirmedGraduatedSpotAsset(a) &&
        (a.dexId === "raydium" ||
          a.dexId === "raydium_cpmm" ||
          a.dexId === "orca" ||
          a.dexId === "meteora" ||
          (a.dexId === "pumpswap" && (a.liquidityUsd ?? 0) >= 25_000)),
    );
    const newest = [...base].sort(
      (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
    );
    return {
      new: newest,
      post_graduated: postGraduated,
      graduated,
    };
  }, [data?.spotAssets, view, watchlistByCanonical]);

  const filteredTokens = useMemo(() => {
    if (stage === "graduated") return stageBuckets.graduated;
    if (stage === "post_graduated") return stageBuckets.post_graduated;
    return stageBuckets.new;
  }, [stage, stageBuckets]);

  const activeAsset = inspectedAsset ?? filteredTokens[0] ?? null;
  const boardMode = stage === "all" && view === "live";
  const showSideInspector = !boardMode || (inspectorOpen && Boolean(activeAsset));

  const openTokenInspector = (
    asset: SpotAsset,
    direction?: "buy" | "sell",
  ) => {
    setInspectedAsset(asset);
    setInspectedMint(asset.address);
    if (direction) {
      setTradeDirection(direction);
    }
    setInspectorOpen(true);
    setActionFeedback(null);
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Top Compact Trading Controls Bar */}
      <GlassPanel padding="md" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <Flame className="h-4 w-4 text-[#19e6a2]" />
            <span className="text-sm font-semibold text-[#f4f8fa]">
              Solana Trenches
            </span>
            <Badge variant="silver" className="hidden sm:inline-flex">
              Read-Only Config
            </Badge>
            <span className="font-mono text-[10px] text-[#8fa3ae] md:hidden">
              {stage === "post_graduated" ? "Post-Graduated" : stage === "all" ? "Board" : stage} · {buyAmountSol} SOL
            </span>
          </div>

          {/* Dedicated Mobile Trenches Menu / Settings Toggle */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-expanded={mobileMenuOpen}
            aria-controls="trenches-controls-menu"
            aria-label="Toggle Trenches menu and settings"
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-[#d2e2eb] hover:text-[#f4f8fa] md:hidden cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#19e6a2]" />
            <span>{mobileMenuOpen ? "Close Menu" : "Trenches Menu"}</span>
          </button>

          <div className="hidden flex-wrap items-center gap-2 md:flex">
            {/* Priority Fee Presets */}
            <div className="flex items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.025] p-1">
              {(["standard", "fast", "turbo"] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setPriority(preset)}
                  className={`rounded-lg px-2 py-1 text-[11px] font-medium capitalize transition-colors cursor-pointer ${
                    priority === preset
                      ? "bg-[#19e6a2]/16 text-[#84fbe0]"
                      : "text-[#96aab6] hover:text-[#f4f8fa]"
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>

            {/* Buy Amount Presets */}
            <div className="flex items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.025] p-1">
              {["0.1", "0.5", "1", "5"].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setBuyAmountSol(amt)}
                  className={`rounded-lg px-2 py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                    buyAmountSol === amt
                      ? "bg-[#19e6a2]/16 text-[#84fbe0]"
                      : "text-[#96aab6] hover:text-[#f4f8fa]"
                  }`}
                >
                  {amt} SOL
                </button>
              ))}
            </div>

            {/* Slippage Presets */}
            <div className="flex items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.025] p-1">
              {["0.5", "1", "3", "5"].map((slip) => (
                <button
                  key={slip}
                  type="button"
                  onClick={() => setSlippagePct(slip)}
                  className={`rounded-lg px-2 py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                    slippagePct === slip
                      ? "bg-[#19e6a2]/16 text-[#84fbe0]"
                      : "text-[#96aab6] hover:text-[#f4f8fa]"
                  }`}
                >
                  {slip}%
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.03] px-2.5 py-1.5 text-[11px] text-[#c8d6de] hover:text-[#f4f8fa] cursor-pointer"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Settings</span>
            </button>
          </div>
        </div>

        {showAdvanced ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3 text-xs text-[#96aab6]">
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2">
                <span className="font-mono text-[11px]">Custom SOL:</span>
                <input
                  type="number"
                  min="0.01"
                  step="0.1"
                  value={buyAmountSol}
                  onChange={(e) => setBuyAmountSol(e.target.value)}
                  className="w-20 rounded-lg border border-white/[0.1] bg-[#0a1317] px-2 py-1 font-mono text-base md:text-xs text-[#f4f8fa]"
                />
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={mevProtect}
                  onChange={(e) => setMevProtect(e.target.checked)}
                  className="accent-[#19e6a2]"
                />
                <span>MEV / Jito Protection (Preview)</span>
              </label>
            </div>
            <span className="font-mono text-[11px] text-[#5e727e]">
              Priority: {PRIORITY_FEE_SOL[priority]} · Slippage: {slippagePct}%
            </span>
          </div>
        ) : null}

        {/* Collapsible on Mobile (< md), Always Visible on Desktop (md+) */}
        <div
          id="trenches-controls-menu"
          className={
            mobileMenuOpen
              ? "flex flex-col gap-3"
              : "hidden md:flex md:flex-col md:gap-3"
          }
        >
          {/* Mobile-only Trading Config Presets inside expanded menu */}
          <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3 md:hidden">
            {(["standard", "fast", "turbo"] as const).map((preset) => (
              <button
                key={`m-${preset}`}
                type="button"
                onClick={() => setPriority(preset)}
                className={`rounded-lg px-2 py-1 text-[11px] font-medium capitalize cursor-pointer ${
                  priority === preset
                    ? "bg-[#19e6a2]/16 text-[#84fbe0]"
                    : "border border-white/[0.08] text-[#96aab6]"
                }`}
              >
                {preset}
              </button>
            ))}
            {["0.1", "0.5", "1", "5"].map((amt) => (
              <button
                key={`m-${amt}`}
                type="button"
                onClick={() => setBuyAmountSol(amt)}
                className={`rounded-lg px-2 py-1 font-mono text-[11px] cursor-pointer ${
                  buyAmountSol === amt
                    ? "bg-[#19e6a2]/16 text-[#84fbe0]"
                    : "border border-white/[0.08] text-[#96aab6]"
                }`}
              >
                {amt} SOL
              </button>
            ))}
            {["0.5", "1", "3", "5"].map((slip) => (
              <button
                key={`m-s-${slip}`}
                type="button"
                onClick={() => setSlippagePct(slip)}
                className={`rounded-lg px-2 py-1 font-mono text-[11px] cursor-pointer ${
                  slippagePct === slip
                    ? "bg-[#19e6a2]/16 text-[#84fbe0]"
                    : "border border-white/[0.08] text-[#96aab6]"
                }`}
              >
                {slip}%
              </button>
            ))}
          </div>

          {/* Discovery Navigation: New | Post-Graduated | Graduated + 3-Col Board */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Trenches stage">
            {(
              [
                { id: "all", label: "Board", count: null },
                { id: "new", label: "New", count: stageBuckets.new.length },
                { id: "post_graduated", label: "Post-Graduated", count: stageBuckets.post_graduated.length },
                { id: "graduated", label: "Graduated", count: stageBuckets.graduated.length },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={stage === s.id}
                onClick={() => {
                  setStage(s.id);
                  setView("live");
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  s.id === "all" ? "hidden lg:inline-flex" : ""
                } ${
                  s.id === "new" && stage === "all"
                    ? "max-lg:border max-lg:border-[#19e6a2]/40 max-lg:bg-[#19e6a2]/14 max-lg:text-[#84fbe0]"
                    : ""
                } ${
                  stage === s.id && view === "live"
                    ? "border border-[#19e6a2]/40 bg-[#19e6a2]/14 text-[#84fbe0]"
                    : "border border-white/[0.08] bg-white/[0.03] text-[#96aab6] hover:text-[#f4f8fa]"
                }`}
              >
                <span>{s.label}</span>
                {s.count !== null ? (
                  <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-[#8fa3ae]">
                    {s.count}
                  </span>
                ) : null}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "live", label: "Live Tokens" },
                { id: "explorer", label: "Explorer" },
                { id: "watchlist", label: "Watchlist" },
              ] as const
            ).map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => setView(v.id)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  view === v.id
                    ? "border border-white/[0.2] bg-white/[0.08] text-[#f4f8fa]"
                    : "border border-transparent text-[#8fa3ae] hover:text-[#f4f8fa]"
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>
          </div>
        </div>

        {/* Search + On-Demand Mint Lookup */}
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5e727e]" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter Solana tokens..."
              className="pl-8 text-base md:text-xs"
              aria-label="Filter Trenches tokens"
            />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (mintInput.trim()) {
                setInspectedMint(mintInput.trim());
                setView("explorer");
              }
            }}
            className="flex items-center gap-2"
          >
            <Input
              value={mintInput}
              onChange={(e) => setMintInput(e.target.value)}
              placeholder="Paste SPL mint address for bonding-curve PDA..."
              className="font-mono text-base md:text-xs"
              aria-label="Inspect Solana SPL mint"
            />
            <button
              type="submit"
              className="shrink-0 rounded-xl border border-[#19e6a2]/40 bg-[#19e6a2]/16 px-3.5 py-2 text-xs font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/22 cursor-pointer"
            >
              Inspect
            </button>
          </form>
        </div>

        <div className="flex items-start gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-[11px] text-[#96aab6]">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#f6cb78]" />
          <span>
            Real-time pre-graduation streaming is not enabled.{" "}
            <strong className="text-[#d2e2eb]">Graduated</strong> surfaces live
            PumpSwap pools via CoinGecko Onchain;{" "}
            <strong className="text-[#d2e2eb]">Explorer</strong> decodes any SPL
            mint&apos;s Pump.fun bonding-curve account on demand.
          </span>
        </div>

        {actionFeedback ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[#19e6a2]/30 bg-[#19e6a2]/8 px-3 py-2 text-xs text-[#84fbe0]">
            <span>{actionFeedback}</span>
            <button
              type="button"
              onClick={() => setActionFeedback(null)}
              className="text-[11px] underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        ) : null}
      </GlassPanel>

      {/* Main Responsive Workspace: Token Discovery (left) + Contextual Inspector (right on xl+) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div
          className={`flex flex-col gap-3 ${showSideInspector ? "xl:col-span-8" : "xl:col-span-12"}`}
        >
          {view === "explorer" && inspectedMint ? (
            <GlassPanel padding="md" className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-mono text-xs text-[#d2e2eb] truncate">
                  Explorer Mint: {inspectedMint}
                </p>
                {mintDetail?.bondingCurve ? (
                  <Badge
                    variant={
                      mintDetail.bondingCurve.graduated ? "emerald" : "warning"
                    }
                  >
                    {mintDetail.bondingCurve.graduated
                      ? "Graduated · PumpSwap"
                      : `Bonding · ${mintDetail.bondingCurve.progressPct}%`}
                  </Badge>
                ) : null}
              </div>

              {loadingMint ? (
                <div className="flex items-center gap-2 py-4 text-xs text-[#96aab6]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
                  <span>Decoding Pump.fun bonding-curve PDA...</span>
                </div>
              ) : mintDetail?.bondingCurve ? (
                <div className="space-y-2.5">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                    <div
                      className="h-full rounded-full bg-[#19e6a2]"
                      style={{
                        width: `${Math.min(100, Math.max(0, mintDetail.bondingCurve.progressPct))}%`,
                      }}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3 font-mono text-[11px] sm:grid-cols-4">
                    <div>
                      <span className="text-[#5e727e]">Progress: </span>
                      <span className="text-[#84fbe0]">
                        {mintDetail.bondingCurve.progressPct}%
                      </span>
                    </div>
                    <div>
                      <span className="text-[#5e727e]">Virtual SOL: </span>
                      <span className="text-[#f4f8fa]">
                        {mintDetail.bondingCurve.virtualSolReserves}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#5e727e]">Real Tokens: </span>
                      <span className="text-[#f4f8fa]">
                        {mintDetail.bondingCurve.realTokenReserves ?? "—"}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#5e727e]">PumpSwap: </span>
                      <span className="text-[#6ff7cb]">
                        {mintDetail.bondingCurve.pumpSwapPoolAddress
                          ? `${mintDetail.bondingCurve.pumpSwapPoolAddress.slice(0, 10)}...`
                          : "Pending"}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[#96aab6]">
                  {mintDetail?.bondingCurveStatus?.reason ??
                    "No Pump.fun bonding curve found for this mint."}
                </p>
              )}
            </GlassPanel>
          ) : null}

          {isLoading ? (
            <GlassPanel padding="lg" className="flex items-center justify-center py-10">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#19e6a2]" />
              <span className="text-xs text-[#96aab6]">
                Loading Solana Trenches...
              </span>
            </GlassPanel>
          ) : filteredTokens.length === 0 ? (
            <GlassPanel padding="lg">
              <p className="text-center text-xs text-[#96aab6]">
                {view === "watchlist"
                  ? "No Solana tokens in your watchlist yet."
                  : stage === "post_graduated"
                    ? "No post-graduated AMM pools match the current filter."
                    : "No Solana tokens match the selected filter — paste any SPL mint in Explorer above to inspect its bonding curve."}
              </p>
            </GlassPanel>
          ) : (
            <>
            {stage === "all" && view === "live" ? (
            <div className="hidden gap-3 lg:grid lg:grid-cols-3">
              {(
                [
                  { id: "new", title: "New", items: stageBuckets.new },
                  {
                    id: "post_graduated",
                    title: "Post-Graduated",
                    items: stageBuckets.post_graduated,
                  },
                  {
                    id: "graduated",
                    title: "Graduated",
                    items: stageBuckets.graduated,
                  },
                ] as const
              ).map((col) => (
                <GlassPanel
                  key={col.id}
                  padding="sm"
                  className="flex flex-col gap-2.5 border border-white/[0.08]"
                >
                  <div className="flex items-center justify-between border-b border-white/[0.06] pb-2">
                    <span className="text-xs font-semibold text-[#f4f8fa]">
                      {col.title}
                    </span>
                    <Badge variant="silver">{col.items.length}</Badge>
                  </div>
                  <div className="flex max-h-[540px] flex-col gap-2 overflow-y-auto pr-1">
                    {col.items.length === 0 ? (
                      <p className="py-6 text-center text-[11px] text-[#5e727e]">
                        No tokens in {col.title}
                      </p>
                    ) : (
                      col.items.slice(0, 12).map((asset) => {
                        const selected =
                          activeAsset?.canonicalId === asset.canonicalId;
                        const positive = (asset.change24hPct ?? 0) >= 0;
                        const lifecycle = getTrenchesLifecycleInfo(asset);
                        return (
                          <div
                            key={`${col.id}-${asset.canonicalId}`}
                            onClick={() => openTokenInspector(asset)}
                            className={`rounded-xl border p-2.5 text-xs transition-colors cursor-pointer ${
                              selected
                                ? "border-[#19e6a2]/45 bg-[#19e6a2]/[0.07]"
                                : "border-white/[0.06] bg-white/[0.02] hover:border-white/[0.15]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <TokenImage
                                  src={asset.metadata?.logoUrl}
                                  alt={asset.symbol}
                                  size="xs"
                                />
                                <span className="truncate font-semibold text-[#f4f8fa]">
                                  {asset.symbol}
                                </span>
                              </div>
                              <span className="font-mono text-[11px] text-[#f4f8fa] tabular-nums">
                                {formatUsd(asset.priceUsd)}
                              </span>
                            </div>
                            <div className="mt-1 flex items-center justify-between font-mono text-[10px]">
                              <span className="text-[#5e727e]">
                                Liq {formatUsd(asset.liquidityUsd)}
                              </span>
                              <span
                                className={
                                  asset.change24hPct === null
                                    ? "text-[#5e727e]"
                                    : positive
                                      ? "text-[#19e6a2]"
                                      : "text-[#f25f6b]"
                                }
                              >
                                {asset.change24hPct !== null
                                  ? `${positive ? "+" : ""}${asset.change24hPct.toFixed(1)}%`
                                  : "—"}
                              </span>
                            </div>
                            <div
                              className="mt-2 flex items-center justify-between gap-1.5"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {lifecycle.executionSupported ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => openTokenInspector(asset, "buy")}
                                    className="inline-flex items-center gap-1 rounded-lg border border-[#19e6a2]/35 bg-[#19e6a2]/12 px-2 py-1 text-[10px] font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/20 cursor-pointer"
                                  >
                                    <Zap className="h-2.5 w-2.5" />
                                    <span>Snipe</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openTokenInspector(asset, "sell")}
                                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/12 px-2 py-1 text-[10px] font-semibold text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                                  >
                                    <TrendingDown className="h-2.5 w-2.5" />
                                    <span>Dump</span>
                                  </button>
                                </div>
                              ) : (
                                <span className="text-[10px] text-[#8fa3ae]">
                                  Curve · View Only
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => openTokenInspector(asset)}
                                className="rounded-lg border border-white/[0.08] px-2 py-1 text-[10px] text-[#96aab6] hover:text-[#f4f8fa] cursor-pointer"
                              >
                                Details
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </GlassPanel>
              ))}
            </div>
          ) : null}
            <div
              className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${boardMode ? "lg:hidden" : ""}`}
            >
              {filteredTokens.map((asset) => {
                const lifecycle = getTrenchesLifecycleInfo(asset);
                const saved = watchlistByCanonical.has(asset.canonicalId);
                const selected = activeAsset?.canonicalId === asset.canonicalId;

                return (
                  <GlassPanel
                    key={asset.canonicalId}
                    data-testid={`trenches-card-${asset.symbol}`}
                    variant="nested"
                    padding="sm"
                    className={`flex flex-col justify-between gap-2.5 transition-colors cursor-pointer ${
                      selected
                        ? "border-[#19e6a2]/40 bg-[#19e6a2]/[0.05]"
                        : "hover:border-white/[0.16]"
                    }`}
                    onClick={() => openTokenInspector(asset)}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <TokenImage
                            src={asset.metadata?.logoUrl}
                            alt={asset.symbol}
                            size="xs"
                          />
                          <span className="text-sm font-semibold text-[#f4f8fa]">
                            {asset.symbol}
                          </span>
                          <Badge variant={lifecycle.badgeVariant}>
                            {lifecycle.label}
                          </Badge>
                          <Badge variant="neutral">{lifecycle.venueLabel}</Badge>
                          {asset.verificationSummary ? (
                            <Badge
                              variant={
                                asset.verificationSummary.tradabilityStatus ===
                                "tradable"
                                  ? "positive"
                                  : asset.verificationSummary.riskStatus ===
                                      "high"
                                    ? "negative"
                                    : "silver"
                              }
                            >
                              {asset.verificationSummary.verificationStatus}
                            </Badge>
                          ) : null}
                        </div>
                        <p className="truncate text-[11px] text-[#8fa3ae]">
                          {asset.name}
                        </p>
                        <p className="font-mono text-[10px] text-[#5e727e]">
                          {asset.address.slice(0, 6)}...{asset.address.slice(-4)}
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
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.03] text-[#96aab6] hover:text-[#19e6a2] cursor-pointer"
                        >
                          {saved ? (
                            <BookmarkCheck className="h-3.5 w-3.5 text-[#19e6a2]" />
                          ) : (
                            <Bookmark className="h-3.5 w-3.5" />
                          )}
                        </button>
                      ) : null}
                    </div>

                    <div className="grid grid-cols-3 gap-2 border-y border-white/[0.06] py-2 font-mono text-[11px] tabular-nums">
                      <div>
                        <p className="text-[9px] uppercase text-[#5e727e]">Price</p>
                        <p className="text-[#f4f8fa]">{formatUsd(asset.priceUsd)}</p>
                      </div>
                      <div>
                        <p className="text-[9px] uppercase text-[#5e727e]">24h</p>
                        <p
                          className={
                            asset.change24hPct === null
                              ? "text-[#5e727e]"
                              : asset.change24hPct >= 0
                                ? "text-[#19e6a2]"
                                : "text-[#f25f6b]"
                          }
                        >
                          {asset.change24hPct !== null
                            ? `${asset.change24hPct >= 0 ? "+" : ""}${asset.change24hPct.toFixed(2)}%`
                            : "—"}
                        </p>
                      </div>
                      <div>
                        <p className="text-[9px] uppercase text-[#5e727e]">Liq / Vol</p>
                        <p className="text-[#d2e2eb]">
                          {formatUsd(asset.liquidityUsd)}
                        </p>
                      </div>
                    </div>

                    <div
                      className="flex items-center justify-between gap-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {lifecycle.executionSupported ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openTokenInspector(asset, "buy")}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#19e6a2]/35 bg-[#19e6a2]/12 px-2.5 py-1 text-[11px] font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/20 cursor-pointer"
                          >
                            <Zap className="h-3 w-3" />
                            <span>Snipe</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openTokenInspector(asset, "sell")}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/12 px-2.5 py-1 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                          >
                            <TrendingDown className="h-3 w-3" />
                            <span>Dump</span>
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-[#8fa3ae]">
                          Bonding Curve · View Only
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => openTokenInspector(asset)}
                        className="rounded-lg border border-white/[0.1] bg-white/[0.03] px-2.5 py-1 text-[11px] text-[#c8d6de] hover:text-[#f4f8fa] cursor-pointer"
                      >
                        Details
                      </button>
                    </div>
                  </GlassPanel>
                );
              })}
            </div>
            </>
          )}
        </div>

        {/* In-Place Token Inspector & Lifecycle-Aware Trading Panel */}
        {(() => {
          const activeLifecycle = activeAsset
            ? getTrenchesLifecycleInfo(activeAsset)
            : null;
          const activeCurve = mintDetail?.bondingCurve ?? activeAsset?.bondingCurve ?? null;
          const panelVisibilityClass = inspectorOpen && activeAsset
            ? "block xl:col-span-4"
            : showSideInspector
              ? "hidden xl:block xl:col-span-4"
              : "hidden";

          return (
            <div className={panelVisibilityClass} data-testid="trenches-trading-panel">
              <GlassPanel padding="md" className="sticky top-20 flex flex-col gap-3">
                <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
                  <div className="flex items-center gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#96aab6]">
                      Token Inspector &amp; Trade
                    </h3>
                    {activeLifecycle ? (
                      <Badge variant={activeLifecycle.badgeVariant}>
                        {activeLifecycle.label}
                      </Badge>
                    ) : null}
                  </div>
                  {inspectorOpen ? (
                    <button
                      type="button"
                      onClick={() => setInspectorOpen(false)}
                      aria-label="Close token inspector"
                      className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-white/[0.08] text-[#96aab6] hover:text-[#f4f8fa] cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>

                {activeAsset && activeLifecycle ? (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <TokenImage
                          src={activeAsset.metadata?.logoUrl}
                          alt={activeAsset.symbol}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-base font-semibold text-[#f4f8fa]">
                              {activeAsset.symbol}
                            </span>
                            <Badge variant="neutral">
                              {activeLifecycle.venueLabel}
                            </Badge>
                          </div>
                          <p className="truncate text-xs text-[#8fa3ae]">
                            {activeAsset.name}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
                        {formatUsd(activeAsset.priceUsd)}
                      </span>
                    </div>

                    <p className="font-mono text-[10px] break-all text-[#5e727e]">
                      {activeAsset.address}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5 text-[11px]">
                      <span className="text-[#8fa3ae]">Execution Route</span>
                      <span
                        className={
                          activeLifecycle.executionSupported
                            ? "font-medium text-[#84fbe0]"
                            : "font-medium text-[#f6cb78]"
                        }
                      >
                        {activeLifecycle.routeLabel}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 font-mono text-xs">
                      <GlassPanel variant="nested" padding="sm">
                        <p className="text-[10px] uppercase text-[#5e727e]">
                          {activeLifecycle.liquidityLabel}
                        </p>
                        <p className="mt-0.5 text-[#f4f8fa]">
                          {formatUsd(activeAsset.liquidityUsd)}
                        </p>
                      </GlassPanel>
                      <GlassPanel variant="nested" padding="sm">
                        <p className="text-[10px] uppercase text-[#5e727e]">
                          24h Volume
                        </p>
                        <p className="mt-0.5 text-[#f4f8fa]">
                          {formatUsd(activeAsset.volume24hUsd)}
                        </p>
                      </GlassPanel>
                    </div>

                    {activeCurve && !activeLifecycle.executionSupported ? (
                      <div className="space-y-1.5 rounded-xl border border-white/[0.06] bg-white/[0.02] p-2.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-[#8fa3ae]">Bonding Curve Progress</span>
                          <span className="font-mono text-[#84fbe0]">
                            {activeCurve.progressPct}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                          <div
                            className="h-full rounded-full bg-[#19e6a2]"
                            style={{
                              width: `${Math.min(100, Math.max(0, activeCurve.progressPct))}%`,
                            }}
                          />
                        </div>
                      </div>
                    ) : activeAsset.primaryPoolAddress ? (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5 font-mono text-[10px]">
                        <span className="text-[#5e727e]">Migrated Pool</span>
                        <span className="truncate text-[#d2e2eb]">
                          {activeAsset.primaryPoolAddress}
                        </span>
                      </div>
                    ) : null}

                    {activeLifecycle.executionSupported ? (
                      <JupiterSwapPanel
                        key={`${activeAsset.canonicalId}-${tradeDirection}`}
                        asset={activeAsset}
                        isAuthenticated={isAuthenticated}
                        defaultPriority={priority}
                        defaultSlippagePct={slippagePct}
                        initialDirection={tradeDirection}
                        initialAmount={tradeDirection === "buy" ? buyAmountSol : "0.1"}
                      />
                    ) : (
                      <GlassPanel
                        variant="nested"
                        padding="md"
                        className="flex flex-col gap-2 border border-amber-400/20 bg-amber-500/[0.05]"
                      >
                        <div className="flex items-start gap-2">
                          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#f6cb78]" />
                          <div className="space-y-1 text-xs">
                            <p className="font-semibold text-[#f4f8fa]">
                              Bonding-Curve Execution Unavailable
                            </p>
                            <p className="text-[#96aab6]">
                              This token is still in the pre-graduation{" "}
                              <strong className="text-[#d2e2eb]">New</strong>{" "}
                              bonding-curve stage ({activeLifecycle.venueLabel}).
                              Direct bonding-curve swaps are not yet supported;
                              live Jupiter execution unlocks once the token
                              migrates to a Post-Graduated or Graduated pool.
                            </p>
                          </div>
                        </div>
                      </GlassPanel>
                    )}

                    <button
                      type="button"
                      onClick={() => onSelectInstrument(activeAsset)}
                      className="w-full rounded-xl border border-white/[0.1] bg-white/[0.03] px-3 py-2 text-xs text-[#d2e2eb] hover:text-[#f4f8fa] cursor-pointer"
                    >
                      Open Full OHLCV Chart &amp; Pools
                    </button>
                  </>
                ) : (
                  <p className="py-6 text-xs text-[#5e727e]">
                    Select a token from the list to inspect metrics and trade
                    eligible pools in-place.
                  </p>
                )}
              </GlassPanel>
            </div>
          );
        })()}
      </div>
    </div>
  );
}
