"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Maximize2,
  ShieldAlert,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useState } from "react";
import { TokenImage } from "@/components/brand/TokenImage";
import { Badge, GlassPanel } from "@/components/ui";
import { JupiterSwapPanel } from "@/features/trading/components/JupiterSwapPanel";
import { getSolscanTxUrl } from "@/lib/explorer";
import type {
  BondingCurveState,
  DexPool,
  MarketInstrument,
  SpotAsset,
  SpotTokenMetadata,
} from "@/lib/market-engine";
import type { PriorityPreset, TradeDirection } from "@/lib/services/trading/types";
import type { SolanaTokenTerminalData } from "@/lib/services/token-terminal";
import {
  abbreviateContractAddress,
  formatCompactUsd,
  formatDetailUsd as formatUsd,
  formatSignedPct,
} from "../lib/trenches-card-format";
import type { TrenchesLifecycleInfo } from "../lib/trenches-lifecycle";
import { OhlcCandlestickChart } from "./OhlcCandlestickChart";

export interface InspectorMintDetail {
  canonicalId: string;
  network: "solana";
  address: string;
  metadata?: SpotTokenMetadata | null;
  rpcDetails?: {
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

interface TokenInspectorTerminalProps {
  asset: SpotAsset;
  lifecycle: TrenchesLifecycleInfo;
  mintDetail: InspectorMintDetail | null | undefined;
  isAuthenticated: boolean;
  isWatchlisted: boolean;
  tradeDirection: TradeDirection;
  priority: PriorityPreset;
  slippagePct: string;
  buyAmountSol: string;
  onToggleWatchlist: (instrument: MarketInstrument) => void;
  onOpenFullModal?: (instrument: MarketInstrument) => void;
  onClose?: () => void;
  compact?: boolean;
}

type ActivityTab = "trades" | "traders" | "position";

function ExpandableSection({
  title,
  badge,
  defaultOpen = false,
  children,
}: {
  title: string;
  badge?: string | null;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-xl border border-white/[0.07] bg-white/[0.02]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium text-[#d2e2eb] hover:text-[#f4f8fa] cursor-pointer"
      >
        <div className="flex items-center gap-2">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 text-[#84fbe0]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-[#5e727e]" />
          )}
          <span>{title}</span>
        </div>
        {badge ? (
          <span className="font-mono text-[10px] text-[#8fa3ae]">{badge}</span>
        ) : null}
      </button>
      {open ? (
        <div className="border-t border-white/[0.06] px-3 py-2.5 text-xs">
          {children}
        </div>
      ) : null}
    </div>
  );
}

function CopyableAddressRow({
  label,
  value,
}: {
  label: string;
  value: string | null | undefined;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div className="flex items-center justify-between gap-2 py-1">
      <span className="text-[11px] text-[#8fa3ae]">{label}</span>
      {value ? (
        <button
          type="button"
          onClick={() => void handleCopy()}
          title={`Copy ${label}: ${value}`}
          className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-mono text-[11px] text-[#d2e2eb] hover:border-[#19e6a2]/35 hover:text-[#84fbe0] cursor-pointer"
        >
          <span>{abbreviateContractAddress(value)}</span>
          {copied ? (
            <Check className="h-3 w-3 text-[#19e6a2]" />
          ) : (
            <Copy className="h-3 w-3 text-[#5e727e]" />
          )}
        </button>
      ) : (
        <span className="font-mono text-[11px] text-[#5e727e]">—</span>
      )}
    </div>
  );
}

export function TokenInspectorTerminal({
  asset,
  lifecycle,
  mintDetail,
  isAuthenticated,
  isWatchlisted,
  tradeDirection,
  priority,
  slippagePct,
  buyAmountSol,
  onToggleWatchlist,
  onOpenFullModal,
  onClose,
  compact = false,
}: TokenInspectorTerminalProps) {
  const queryClient = useQueryClient();
  const { publicKey: rawPublicKey, connected: rawConnected, wallet: solWallet } = useWallet();
  const publicKey = rawPublicKey ?? solWallet?.adapter?.publicKey ?? null;
  const connected = Boolean(publicKey) && (rawConnected || Boolean(solWallet?.adapter?.connected));
  const [selectedPoolOverride, setSelectedPoolOverride] = useState<string | null>(
    null,
  );
  const [activityTab, setActivityTab] = useState<ActivityTab>("trades");

  const availablePools = mintDetail?.pools ?? [];
  const activePool =
    availablePools.find((p) => p.poolAddress === selectedPoolOverride) ??
    mintDetail?.primaryPool ??
    availablePools[0] ??
    null;
  const activePoolAddress =
    activePool?.poolAddress ?? asset.primaryPoolAddress ?? null;
  const activeCurve = mintDetail?.bondingCurve ?? asset.bondingCurve ?? null;

  const { data: terminalData, isLoading: isLoadingTerminal } =
    useQuery<SolanaTokenTerminalData>({
      queryKey: [
        "solana-token-terminal",
        asset.address,
        activePoolAddress ?? "none",
      ],
      queryFn: async () => {
        const params = new URLSearchParams();
        if (activePoolAddress) params.set("poolAddress", activePoolAddress);
        const qs = params.toString();
        const url = `/api/markets/terminal/solana/${encodeURIComponent(asset.address)}${qs ? `?${qs}` : ""}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as SolanaTokenTerminalData;
      },
      enabled: Boolean(asset.address),
      staleTime: 15_000,
      refetchInterval: 30_000,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: false,
      retry: false,
    });

  // Read cached wallet balance query populated by JupiterSwapPanel
  const walletBalances = queryClient.getQueryData<{
    sol: number | null;
    token: number | null;
  }>(["solana-wallet-balances", publicKey?.toBase58(), asset.address]);

  const displayPriceUsd = activePool?.priceUsd ?? asset.priceUsd ?? null;
  const displayLiquidityUsd =
    activePool?.liquidityUsd ?? asset.liquidityUsd ?? null;
  const displayVolume24hUsd =
    activePool?.volume24hUsd ?? asset.volume24hUsd ?? null;
  const displayChange24h =
    activePool?.priceChangePct?.h24 ?? asset.change24hPct ?? null;
  const totalSupplyFormatted =
    terminalData?.holders?.totalSupplyFormatted ??
    mintDetail?.rpcDetails?.totalSupplyFormatted ??
    null;

  const priceChanges = [
    { label: "5M", value: activePool?.priceChangePct?.m5 ?? null },
    { label: "1H", value: activePool?.priceChangePct?.h1 ?? null },
    { label: "6H", value: activePool?.priceChangePct?.h6 ?? null },
    { label: "24H", value: displayChange24h },
  ];

  const chartAssetOrPool = activePoolAddress ?? asset.address;
  const chartHeight = compact ? 200 : 220;

  const tokenBalance = walletBalances?.token ?? null;
  const positionUsd =
    tokenBalance !== null && displayPriceUsd !== null
      ? tokenBalance * displayPriceUsd
      : null;

  return (
    <div
      className="flex flex-col gap-3"
      data-testid="token-inspector-terminal"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b border-white/[0.06] pb-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <TokenImage
            src={
              asset.metadata?.logoUrl ??
              mintDetail?.metadata?.logoUrl ??
              null
            }
            alt={asset.symbol}
            size="sm"
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-base font-semibold text-[#f4f8fa]">
                {asset.symbol}
              </h3>
              <Badge variant={lifecycle.badgeVariant}>{lifecycle.label}</Badge>
              <Badge variant="neutral">{lifecycle.venueLabel}</Badge>
            </div>
            <p className="truncate text-xs text-[#8fa3ae]">{asset.name}</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => onToggleWatchlist(asset)}
            aria-label={
              isWatchlisted ? "Remove from watchlist" : "Add to watchlist"
            }
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] text-[#96aab6] hover:text-[#84fbe0] cursor-pointer"
          >
            {isWatchlisted ? (
              <BookmarkCheck className="h-3.5 w-3.5 text-[#19e6a2]" />
            ) : (
              <Bookmark className="h-3.5 w-3.5" />
            )}
          </button>
          {onOpenFullModal ? (
            <button
              type="button"
              onClick={() => onOpenFullModal(asset)}
              aria-label="Expand full market view"
              title="Open full market view"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] text-[#96aab6] hover:text-[#f4f8fa] cursor-pointer"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          ) : null}
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close token inspector"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] text-[#96aab6] hover:text-[#f4f8fa] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Price + 5M/1H/6H/24H Changes */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-mono text-lg font-bold text-[#f4f8fa] tabular-nums">
            {formatUsd(displayPriceUsd)}
          </span>
          <span
            className={`ml-2 font-mono text-xs font-semibold tabular-nums ${
              displayChange24h === null
                ? "text-[#5e727e]"
                : displayChange24h >= 0
                  ? "text-[#19e6a2]"
                  : "text-rose-400"
            }`}
          >
            {formatSignedPct(displayChange24h)} (24H)
          </span>
        </div>

        <div className="flex items-center gap-1">
          {priceChanges.map((item) => {
            const val = item.value;
            const colorClass =
              val === null
                ? "text-[#5e727e]"
                : val >= 0
                  ? "text-[#19e6a2]"
                  : "text-rose-400";
            return (
              <div
                key={item.label}
                className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-1.5 py-0.5 text-center font-mono"
              >
                <div className="text-[9px] text-[#5e727e]">{item.label}</div>
                <div className={`text-[10px] font-semibold tabular-nums ${colorClass}`}>
                  {formatSignedPct(val)}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Market Metrics Grid */}
      <div className="grid grid-cols-2 gap-2 font-mono text-xs sm:grid-cols-4">
        <GlassPanel variant="nested" padding="sm">
          <p className="text-[9px] uppercase text-[#5e727e]">Market Cap</p>
          <p className="mt-0.5 truncate text-[#f4f8fa] tabular-nums">
            {formatCompactUsd(asset.marketCapUsd)}
          </p>
        </GlassPanel>
        <GlassPanel variant="nested" padding="sm">
          <p className="text-[9px] uppercase text-[#5e727e]">
            {lifecycle.liquidityLabel}
          </p>
          <p className="mt-0.5 truncate text-[#f4f8fa] tabular-nums">
            {formatCompactUsd(displayLiquidityUsd)}
          </p>
        </GlassPanel>
        <GlassPanel variant="nested" padding="sm">
          <p className="text-[9px] uppercase text-[#5e727e]">24H Volume</p>
          <p className="mt-0.5 truncate text-[#f4f8fa] tabular-nums">
            {formatCompactUsd(displayVolume24hUsd)}
          </p>
        </GlassPanel>
        <GlassPanel variant="nested" padding="sm">
          <p className="text-[9px] uppercase text-[#5e727e]">Total Supply</p>
          <p className="mt-0.5 truncate text-[#f4f8fa] tabular-nums">
            {totalSupplyFormatted ?? "—"}
          </p>
        </GlassPanel>
      </div>

      {/* Bonding Curve Progress (when applicable) */}
      {activeCurve ? (
        <div className="space-y-1.5 rounded-xl border border-white/[0.06] bg-white/[0.02] p-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#8fa3ae]">Bonding Curve Progress</span>
            <span className="font-mono font-semibold text-[#84fbe0]">
              {activeCurve.graduated ? "100% (Graduated)" : `${activeCurve.progressPct}%`}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
            <div
              className="h-full rounded-full bg-[#19e6a2] transition-all"
              style={{
                width: `${Math.min(100, Math.max(0, activeCurve.progressPct))}%`,
              }}
            />
          </div>
        </div>
      ) : null}

      {/* Execution Route + SNIPE / DUMP Trading Terminal (Immediately Visible) */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5 text-[11px]">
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

      {lifecycle.executionSupported ? (
        <JupiterSwapPanel
          key={`${asset.canonicalId}-${tradeDirection}`}
          asset={asset}
          isAuthenticated={isAuthenticated}
          defaultPriority={priority}
          defaultSlippagePct={slippagePct}
          initialDirection={tradeDirection}
          initialAmount={tradeDirection === "buy" ? buyAmountSol : "0.1"}
          mode="terminal"
        />
      ) : lifecycle.stage === "graduated" ||
        asset.origin === "hafnir_instant_pool" ? (
        <GlassPanel
          variant="nested"
          padding="md"
          className="flex flex-col gap-2 border border-amber-400/20 bg-amber-500/[0.05]"
        >
          <div className="flex items-start gap-2">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#f6cb78]" />
            <div className="space-y-1 text-xs">
              <p className="font-semibold text-[#f4f8fa]">
                Pool Verification Pending
              </p>
              <p className="text-[#96aab6]">
                This pool is awaiting independent verification before live
                Jupiter execution is enabled.
              </p>
            </div>
          </div>
        </GlassPanel>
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
                <strong className="text-[#d2e2eb]">{lifecycle.label}</strong>{" "}
                stage ({lifecycle.venueLabel}). Direct bonding-curve swaps are
                not supported; live Jupiter execution unlocks once the token
                migrates to a graduated pool.
              </p>
            </div>
          </div>
        </GlassPanel>
      )}

      {/* Interactive Candlestick Chart + Volume */}
      <OhlcCandlestickChart
        kind="spot"
        networkOrVenue="solana"
        assetOrPool={chartAssetOrPool}
        pools={availablePools}
        onSelectPool={(poolAddr) => setSelectedPoolOverride(poolAddr)}
        label={asset.symbol}
        height={chartHeight}
        compact
      />

      {/* Activity & Position Tabs */}
      <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-2.5">
        <div className="mb-2.5 grid grid-cols-3 gap-1 rounded-lg border border-white/[0.06] bg-white/[0.02] p-0.5">
          {(
            [
              { id: "trades", label: "Trades", icon: Activity },
              { id: "traders", label: "Top Traders", icon: Users },
              { id: "position", label: "Position", icon: Wallet },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activityTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActivityTab(tab.id)}
                className={`inline-flex items-center justify-center gap-1 rounded-md py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-[#19e6a2]/16 text-[#84fbe0]"
                    : "text-[#8fa3ae] hover:text-[#f4f8fa]"
                }`}
              >
                <Icon className="h-3 w-3" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {activityTab === "trades" ? (
          isLoadingTerminal ? (
            <p className="py-4 text-center text-[11px] text-[#5e727e]">
              Loading live pool trades...
            </p>
          ) : terminalData?.trades && terminalData.trades.length > 0 ? (
            <div className="max-h-48 space-y-1 overflow-y-auto pr-1 font-mono text-[11px]">
              {terminalData.trades.slice(0, 15).map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.04] bg-white/[0.015] px-2 py-1"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-8 text-[10px] font-semibold uppercase ${
                        t.side === "buy" ? "text-[#19e6a2]" : "text-rose-400"
                      }`}
                    >
                      {t.side}
                    </span>
                    <span className="text-[#f4f8fa] tabular-nums">
                      {t.volumeUsd !== null ? formatCompactUsd(t.volumeUsd) : "—"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-[10px] text-[#8fa3ae]">
                    <span>
                      {t.maker ? abbreviateContractAddress(t.maker) : "—"}
                    </span>
                    {t.txHash ? (
                      <a
                        href={getSolscanTxUrl(t.txHash, "solana")}
                        target="_blank"
                        rel="noreferrer"
                        aria-label="View trade on Solscan"
                        className="text-[#5e727e] hover:text-[#84fbe0]"
                      >
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="py-4 text-center text-[11px] text-[#5e727e]">
              No live pool trades available for this token yet.
            </p>
          )
        ) : null}

        {activityTab === "traders" ? (
          isLoadingTerminal ? (
            <p className="py-4 text-center text-[11px] text-[#5e727e]">
              Loading top traders...
            </p>
          ) : terminalData?.topTraders && terminalData.topTraders.length > 0 ? (
            <div className="max-h-48 space-y-1 overflow-y-auto pr-1 font-mono text-[11px]">
              {terminalData.topTraders.map((tr, idx) => (
                <div
                  key={tr.address}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.04] bg-white/[0.015] px-2 py-1"
                >
                  <div className="flex items-center gap-2">
                    <span className="w-4 text-[10px] text-[#5e727e]">
                      #{idx + 1}
                    </span>
                    <span className="text-[#d2e2eb]">
                      {abbreviateContractAddress(tr.address)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-[10px]">
                    <span className="text-[#19e6a2]">{tr.buys}B</span>
                    <span className="text-rose-400">{tr.sells}S</span>
                    <span className="font-semibold text-[#f4f8fa] tabular-nums">
                      {formatCompactUsd(tr.volumeUsd)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="py-4 text-center text-[11px] text-[#5e727e]">
              Top traders unavailable for this market.
            </p>
          )
        ) : null}

        {activityTab === "position" ? (
          <div className="space-y-1.5 font-mono text-[11px]">
            <div className="flex items-center justify-between">
              <span className="text-[#8fa3ae]">Wallet Balance</span>
              <span className="text-[#f4f8fa] tabular-nums">
                {!connected
                  ? "Wallet not connected"
                  : tokenBalance !== null
                    ? `${tokenBalance.toLocaleString("en-US", {
                        maximumFractionDigits: 4,
                      })} ${asset.symbol}`
                    : "—"}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8fa3ae]">Est. Position Value</span>
              <span className="text-[#84fbe0] tabular-nums">
                {positionUsd !== null ? formatUsd(positionUsd) : "—"}
              </span>
            </div>
            {terminalData?.userPosition ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[#8fa3ae]">HAFNIR Trades</span>
                  <span className="text-[#d2e2eb]">
                    {terminalData.userPosition.tradeCount}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#8fa3ae]">Bought / Sold (SOL)</span>
                  <span className="text-[#d2e2eb] tabular-nums">
                    {terminalData.userPosition.totalBuySol.toFixed(3)} /{" "}
                    {terminalData.userPosition.totalSellSol.toFixed(3)} SOL
                  </span>
                </div>
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Expandable Token Intelligence Sections */}
      <div className="space-y-2">
        <ExpandableSection title="Token Information" defaultOpen>
          <CopyableAddressRow label="Contract Address" value={asset.address} />
          <CopyableAddressRow label="Pool Address" value={activePoolAddress} />
          <div className="flex items-center justify-between py-1">
            <span className="text-[11px] text-[#8fa3ae]">Decimals</span>
            <span className="font-mono text-[11px] text-[#d2e2eb]">
              {mintDetail?.rpcDetails?.decimals ?? asset.decimals}
            </span>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-[11px] text-[#8fa3ae]">Token Standard</span>
            <span className="font-mono text-[11px] text-[#d2e2eb]">
              {terminalData?.developer?.isToken2022 ? "Token-2022" : "SPL Token"}
            </span>
          </div>
        </ExpandableSection>

        <ExpandableSection
          title="Holders & Concentration"
          badge={
            terminalData?.holders?.top10Pct !== null &&
            terminalData?.holders?.top10Pct !== undefined
              ? `Top 10: ${terminalData.holders.top10Pct.toFixed(1)}%`
              : "Unavailable"
          }
        >
          {terminalData?.holders?.status === "live" &&
          terminalData.holders.topHolders.length > 0 ? (
            <div className="space-y-2">
              {terminalData.holders.top10Pct !== null ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#8fa3ae]">
                      Top 10 Holder Concentration
                    </span>
                    <span className="font-mono font-semibold text-[#84fbe0]">
                      {terminalData.holders.top10Pct.toFixed(2)}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                    <div
                      className="h-full rounded-full bg-[#19e6a2]"
                      style={{
                        width: `${Math.min(100, Math.max(0, terminalData.holders.top10Pct))}%`,
                      }}
                    />
                  </div>
                </div>
              ) : null}
              <div className="max-h-36 space-y-1 overflow-y-auto pr-1 font-mono text-[11px]">
                {terminalData.holders.topHolders.map((h, i) => (
                  <div
                    key={h.address}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="text-[#8fa3ae]">
                      #{i + 1} {abbreviateContractAddress(h.address)}
                    </span>
                    <span className="text-[#d2e2eb] tabular-nums">
                      {h.pct !== null ? `${h.pct.toFixed(2)}%` : h.amount}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-[11px] text-[#5e727e]">
              {terminalData?.holders?.reason ??
                "Holder distribution unavailable."}
            </p>
          )}
        </ExpandableSection>

        <ExpandableSection title="Developer & Authority">
          <CopyableAddressRow
            label="Developer / Creator"
            value={terminalData?.developer?.address}
          />
          <div className="flex items-center justify-between py-1">
            <span className="text-[11px] text-[#8fa3ae]">Mint Authority</span>
            <span className="font-mono text-[11px] text-[#d2e2eb] capitalize">
              {terminalData?.developer?.mintAuthorityStatus ?? "Unavailable"}
            </span>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-[11px] text-[#8fa3ae]">Freeze Authority</span>
            <span className="font-mono text-[11px] text-[#d2e2eb] capitalize">
              {terminalData?.developer?.freezeAuthorityStatus ?? "Unavailable"}
            </span>
          </div>
        </ExpandableSection>

        <ExpandableSection
          title="Pool Information"
          badge={activePool ? activePool.dexId : lifecycle.venueLabel}
        >
          <CopyableAddressRow label="Primary Pool" value={activePoolAddress} />
          <div className="flex items-center justify-between py-1">
            <span className="text-[11px] text-[#8fa3ae]">DEX Venue</span>
            <span className="font-mono text-[11px] text-[#d2e2eb]">
              {activePool?.dexId ?? asset.dexId ?? lifecycle.venueLabel}
            </span>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-[11px] text-[#8fa3ae]">Pair</span>
            <span className="font-mono text-[11px] text-[#d2e2eb]">
              {activePool
                ? `${activePool.baseAsset.symbol}/${activePool.quoteAsset.symbol}`
                : `${asset.symbol}/${asset.quoteAsset?.symbol ?? "SOL"}`}
            </span>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-[11px] text-[#8fa3ae]">Pool Liquidity</span>
            <span className="font-mono text-[11px] text-[#d2e2eb]">
              {formatUsd(displayLiquidityUsd)}
            </span>
          </div>
        </ExpandableSection>

        {activeCurve ? (
          <ExpandableSection
            title="Bonding Curve Information"
            badge={`${activeCurve.progressPct}%`}
          >
            <div className="flex items-center justify-between py-1">
              <span className="text-[11px] text-[#8fa3ae]">Progress</span>
              <span className="font-mono text-[11px] text-[#84fbe0]">
                {activeCurve.progressPct}%
              </span>
            </div>
            <div className="flex items-center justify-between py-1">
              <span className="text-[11px] text-[#8fa3ae]">
                Virtual SOL Reserves
              </span>
              <span className="font-mono text-[11px] text-[#d2e2eb]">
                {activeCurve.virtualSolReserves}
              </span>
            </div>
            <div className="flex items-center justify-between py-1">
              <span className="text-[11px] text-[#8fa3ae]">
                Real Token Reserves
              </span>
              <span className="font-mono text-[11px] text-[#d2e2eb]">
                {activeCurve.realTokenReserves ?? "—"}
              </span>
            </div>
            <CopyableAddressRow
              label="Migrated PumpSwap Pool"
              value={activeCurve.pumpSwapPoolAddress}
            />
          </ExpandableSection>
        ) : null}
      </div>
    </div>
  );
}
