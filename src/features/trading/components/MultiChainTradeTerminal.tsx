"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Loader2, Search, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useAccount, useSwitchChain } from "wagmi";
import { TokenImage } from "@/components/brand/TokenImage";
import { NetworkUnavailableNotice } from "@/components/layout/NetworkUnavailableNotice";
import { Badge, Button, GlassPanel } from "@/components/ui";
import { EcosystemSelector } from "@/features/markets/components/EcosystemSelector";
import { OhlcCandlestickChart } from "@/features/markets/components/OhlcCandlestickChart";
import { useGlobalNetwork } from "@/features/network/NetworkContext";
import { requestEvmChainSwitch } from "@/features/wallet/lib/switch-evm-chain";
import {
  getCapabilityUnavailableReason,
  supportsCapability,
  type DexPool,
  type EcosystemId,
  type MarketInstrument,
  type SpotAsset,
} from "@/lib/market-engine";
import { ROBINHOOD_CHAIN_ID } from "@/lib/market-engine/providers/robinhood-rpc";
import type { SolanaTokenTerminalData } from "@/lib/services/token-terminal";
import { DevnetSolanaTerminal } from "./DevnetSolanaTerminal";
import { JupiterSwapPanel } from "./JupiterSwapPanel";
import { RobinhoodSwapPanel } from "./RobinhoodSwapPanel";
import { SpotRecentTrades } from "./SpotRecentTrades";

const WSOL_MINT = "So11111111111111111111111111111111111111112";

function isSolQuotePool(pool: DexPool): boolean {
  const sym = pool.quoteAsset.symbol.toUpperCase();
  return (
    sym === "SOL" ||
    sym === "WSOL" ||
    pool.quoteAsset.address === WSOL_MINT
  );
}

interface AssetDetailResponse {
  primaryPool: DexPool | null;
  pools: DexPool[];
  rpcDetails?: {
    totalSupplyFormatted?: string;
  } | null;
  fetchedAt?: number;
}

interface DiscoverResponse {
  spotAssets: SpotAsset[];
}

interface MultiChainTradeTerminalProps {
  initialEcosystem: EcosystemId;
  initialSolanaCluster?: "mainnet-beta" | "devnet";
  initialTokenAddress?: string | null;
  hasExplicitUrlEcosystem?: boolean;
  isAuthenticated: boolean;
}


function formatUsd(v: number | null): string {
  if (v === null) return "—";
  return `$${v.toLocaleString("en-US", {
    minimumFractionDigits: v < 1 ? 4 : 2,
    maximumFractionDigits: v < 0.01 ? 6 : 4,
  })}`;
}

function formatCompactUsd(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  if (v >= 1_000_000_000) return `$${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `$${(v / 1_000).toFixed(1)}K`;
  return `$${v.toFixed(2)}`;
}

function syncTradeUrl(params: {
  ecosystem: EcosystemId;
  cluster: "mainnet-beta" | "devnet";
  token?: string | null;
}) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  url.searchParams.set("ecosystem", params.ecosystem);
  if (params.ecosystem === "solana" && params.cluster === "devnet") {
    url.searchParams.set("network", "solana-devnet");
  } else {
    url.searchParams.delete("network");
  }
  if (params.token) {
    url.searchParams.set("token", params.token);
  } else {
    url.searchParams.delete("token");
  }
  window.history.replaceState({}, "", `${url.pathname}${url.search}`);
}

export function MultiChainTradeTerminal({
  initialEcosystem,
  initialSolanaCluster = "mainnet-beta",
  initialTokenAddress = null,
  hasExplicitUrlEcosystem = false,
  isAuthenticated,
}: MultiChainTradeTerminalProps) {
  const [solanaCluster, setSolanaCluster] = useState<"mainnet-beta" | "devnet">(
    initialSolanaCluster,
  );
  const [ecosystemOverride, setEcosystemOverride] =
    useState<EcosystemId | null>(
      hasExplicitUrlEcosystem || initialSolanaCluster === "devnet"
        ? initialEcosystem
        : null,
    );
  const {
    activeNetwork: globalEcosystem,
    setActiveNetwork,
    isSaving,
  } = useGlobalNetwork(initialEcosystem);

  const ecosystem = ecosystemOverride ?? globalEcosystem;
  const isSolanaDevnet =
    ecosystem === "solana" && solanaCluster === "devnet";

  const propsSyncKey = `${hasExplicitUrlEcosystem}:${initialEcosystem}:${initialSolanaCluster}`;
  const [prevPropsSyncKey, setPrevPropsSyncKey] = useState(propsSyncKey);
  if (prevPropsSyncKey !== propsSyncKey) {
    setPrevPropsSyncKey(propsSyncKey);
    if (hasExplicitUrlEcosystem || initialSolanaCluster === "devnet") {
      setEcosystemOverride(initialEcosystem);
    } else {
      setEcosystemOverride(null);
    }
    setSolanaCluster(initialSolanaCluster);
  }
  const [selected, setSelected] = useState<{
    ecosystem: EcosystemId;
    instrument: MarketInstrument;
  } | null>(null);
  const [pairSearch, setPairSearch] = useState("");
  const [rightTab, setRightTab] = useState<"trade" | "info">("trade");
  const [selectedPoolOverride, setSelectedPoolOverride] = useState<string | null>(
    null,
  );
  const [mobilePairPickerOpen, setMobilePairPickerOpen] = useState(false);
  const [chainSwitchError, setChainSwitchError] = useState<string | null>(null);
  const [isSwitchingChain, setIsSwitchingChain] = useState(false);

  const { isConnected: evmConnected, chainId: evmChainId } = useAccount();
  const { switchChainAsync } = useSwitchChain();

  const swapSupported = supportsCapability(ecosystem, "token_discovery");
  const { data, isLoading } = useQuery<DiscoverResponse>({
    queryKey: ["trade-markets", ecosystem],
    queryFn: async () => {
      const res = await fetch(
        `/api/markets/discover?ecosystem=${encodeURIComponent(ecosystem)}&kind=spot&limit=20`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as DiscoverResponse;
    },
    enabled: swapSupported && !isSolanaDevnet,
    staleTime: 25_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });

  const spotList = useMemo(() => {
    const raw = data?.spotAssets ?? [];
    if (!pairSearch.trim()) return raw;
    const q = pairSearch.trim().toLowerCase();
    return raw.filter(
      (a) =>
        a.symbol.toLowerCase().includes(q) || a.name.toLowerCase().includes(q),
    );
  }, [data?.spotAssets, pairSearch]);

  const normalizedInitialToken = initialTokenAddress?.trim().toLowerCase() ?? null;
  const matchedInCatalog = useMemo(() => {
    if (!normalizedInitialToken) return null;
    return (
      (data?.spotAssets ?? []).find(
        (a) =>
          a.address.toLowerCase() === normalizedInitialToken ||
          a.addressNormalized.toLowerCase() === normalizedInitialToken,
      ) ?? null
    );
  }, [data?.spotAssets, normalizedInitialToken]);

  const deepLinkNetwork =
    ecosystem === "solana" || ecosystem === "robinhood" ? ecosystem : "solana";

  const { data: deepLinkedData } = useQuery<DiscoverResponse>({
    queryKey: ["trade-market-deeplink", ecosystem, initialTokenAddress],
    queryFn: async () => {
      // 1. Try direct catalog lookup by (network, address) first so any graduated/cataloged token loads reliably
      if (initialTokenAddress) {
        try {
          const catRes = await fetch(
            `/api/markets/catalog/${encodeURIComponent(deepLinkNetwork)}/${encodeURIComponent(initialTokenAddress)}`,
          );
          if (catRes.ok) {
            const catJson = (await catRes.json()) as { asset?: SpotAsset };
            if (catJson.asset) {
              return { spotAssets: [catJson.asset] };
            }
          }
        } catch {
          // fall through to discover search
        }
      }
      const res = await fetch(
        `/api/markets/discover?ecosystem=${encodeURIComponent(ecosystem)}&kind=spot&q=${encodeURIComponent(initialTokenAddress!)}&limit=10`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as DiscoverResponse;
    },
    enabled:
      !isSolanaDevnet &&
      swapSupported &&
      Boolean(normalizedInitialToken) &&
      !isLoading &&
      !matchedInCatalog &&
      !selected,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const deepLinkedAsset = useMemo(() => {
    if (!normalizedInitialToken) return null;
    return (
      (deepLinkedData?.spotAssets ?? []).find(
        (a) =>
          a.address.toLowerCase() === normalizedInitialToken ||
          a.addressNormalized.toLowerCase() === normalizedInitialToken,
      ) ?? null
    );
  }, [deepLinkedData?.spotAssets, normalizedInitialToken]);

  const activeInstrument =
    (selected?.ecosystem === ecosystem ? selected.instrument : null) ??
    matchedInCatalog ??
    deepLinkedAsset ??
    spotList[0] ??
    null;

  const activeSpot = activeInstrument?.kind === "spot" ? activeInstrument : null;

  const { data: assetDetail } = useQuery<AssetDetailResponse>({
    queryKey: ["trade-asset-detail", activeSpot?.network, activeSpot?.address],
    queryFn: async () => {
      const res = await fetch(
        `/api/markets/assets/${encodeURIComponent(activeSpot!.network)}/${encodeURIComponent(activeSpot!.address)}`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as AssetDetailResponse;
    },
    enabled: Boolean(activeSpot) && !isSolanaDevnet,
    staleTime: 15_000,
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });

  const availablePools = useMemo(
    () => assetDetail?.pools ?? [],
    [assetDetail?.pools],
  );
  const preferredSolPool = useMemo(
    () =>
      activeSpot?.network === "solana"
        ? availablePools.find(isSolQuotePool) ?? null
        : null,
    [activeSpot?.network, availablePools],
  );
  const activePool =
    availablePools.find((p) => p.poolAddress === selectedPoolOverride) ??
    preferredSolPool ??
    assetDetail?.primaryPool ??
    availablePools[0] ??
    null;
  const activePoolAddress =
    activePool?.poolAddress ?? activeSpot?.primaryPoolAddress ?? null;

  const activeQuoteSymbol =
    activeSpot?.network === "solana"
      ? "SOL"
      : (activePool?.quoteAsset.symbol ?? "ETH");
  const activePairLabel = activeInstrument
    ? activeInstrument.kind === "spot"
      ? activeInstrument.network === "solana"
        ? `${activeInstrument.symbol}/SOL`
        : activePool
          ? `${activePool.baseAsset.symbol}/${activePool.quoteAsset.symbol}`
          : `${activeInstrument.symbol}/${activeQuoteSymbol}`
      : `${activeInstrument.symbol}-PERP`
    : null;

  const { data: terminalData, isLoading: loadingTerminal } =
    useQuery<SolanaTokenTerminalData>({
      queryKey: [
        "trade-solana-terminal",
        activeSpot?.address,
        activePoolAddress,
      ],
      queryFn: async () => {
        const params = new URLSearchParams();
        if (activePoolAddress) params.set("poolAddress", activePoolAddress);
        const qs = params.toString();
        const res = await fetch(
          `/api/markets/terminal/solana/${encodeURIComponent(activeSpot!.address)}${qs ? `?${qs}` : ""}`,
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as SolanaTokenTerminalData;
      },
      enabled: Boolean(activeSpot && activeSpot.network === "solana") && !isSolanaDevnet,
      staleTime: 15_000,
      refetchInterval: 20_000,
    refetchIntervalInBackground: false,
      refetchOnWindowFocus: false,
    });

  const displayPriceUsd =
    activePool?.priceUsd ?? activeSpot?.priceUsd ?? null;
  const displayChange24hPct = activeSpot?.change24hPct ?? null;
  const displayMarketCapUsd = activeSpot?.marketCapUsd ?? null;
  const displayVolume24hUsd =
    activePool?.volume24hUsd ?? activeSpot?.volume24hUsd ?? null;
  const displayLiquidityUsd =
    activePool?.liquidityUsd ?? activeSpot?.liquidityUsd ?? null;
  const displayTotalSupply =
    terminalData?.holders?.totalSupplyFormatted ??
    assetDetail?.rpcDetails?.totalSupplyFormatted ??
    null;

  const supportedQuoteAssets = useMemo<Array<"SOL" | "USDC">>(
    () => ["SOL"],
    [],
  );

  const handleEcosystemChange = (next: EcosystemId) => {
    setEcosystemOverride(null);
    setActiveNetwork(next);
    const nextCluster = next === "solana" ? solanaCluster : "mainnet-beta";
    if (next !== "solana") {
      setSolanaCluster("mainnet-beta");
    }
    setSelected(null);
    setSelectedPoolOverride(null);
    setChainSwitchError(null);
    syncTradeUrl({ ecosystem: next, cluster: nextCluster, token: null });
  };

  const handleSolanaClusterChange = (nextCluster: "mainnet-beta" | "devnet") => {
    setEcosystemOverride("solana");
    setSolanaCluster(nextCluster);
    setSelected(null);
    setSelectedPoolOverride(null);
    setChainSwitchError(null);
    syncTradeUrl({
      ecosystem: "solana",
      cluster: nextCluster,
      token: nextCluster === "devnet" ? initialTokenAddress : null,
    });
  };

  const handleSwitchToRobinhood = async () => {
    setChainSwitchError(null);
    setIsSwitchingChain(true);
    try {
      const res = await requestEvmChainSwitch(
        switchChainAsync,
        ROBINHOOD_CHAIN_ID,
        "Robinhood Chain",
      );
      if (!res.ok && res.error) {
        setChainSwitchError(res.error);
      }
    } finally {
      setIsSwitchingChain(false);
    }
  };

  const showRobinhoodSwitchPrompt =
    !isSolanaDevnet &&
    ecosystem === "robinhood" &&
    evmConnected &&
    evmChainId !== ROBINHOOD_CHAIN_ID;

  const renderPairPickerList = (maxHeightClass: string) => (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 rounded-xl border border-white/[0.1] bg-[#04070a]/80 px-3 py-2 text-xs focus-within:border-[#19e6a2]/50">
        <Search className="h-3.5 w-3.5 shrink-0 text-[#5e727e]" />
        <input
          type="search"
          value={pairSearch}
          onChange={(e) => setPairSearch(e.target.value)}
          placeholder="Search token..."
          aria-label="Search terminal markets"
          className="w-full bg-transparent text-base md:text-xs text-[#f4f8fa] placeholder:text-[#5e727e] focus:outline-none"
        />
      </div>

      <div className={`${maxHeightClass} space-y-1 overflow-y-auto pr-1`}>
        {spotList.map((item) => {
            const active = activeInstrument?.canonicalId === item.canonicalId;
            const positive = (item.change24hPct ?? 0) >= 0;
            return (
              <button
                key={item.canonicalId}
                type="button"
                onClick={() => {
                  setSelected({ ecosystem, instrument: item });
                  setSelectedPoolOverride(null);
                  setMobilePairPickerOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs transition-all cursor-pointer ${
                  active
                    ? "border border-[#19e6a2]/40 bg-[#19e6a2]/14 text-[#f4f8fa]"
                    : "border border-transparent text-[#d2e2eb] hover:bg-white/[0.04]"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <TokenImage src={item.metadata?.logoUrl} alt={item.symbol} size="sm" />
                  <div className="min-w-0">
                    <p className="truncate font-semibold">
                      {item.network === "solana" ? `${item.symbol}/SOL` : item.symbol}
                    </p>
                    <p className="text-[10px] capitalize text-[#5e727e]">
                      {item.network}
                    </p>
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <p className="font-medium">{formatUsd(item.priceUsd)}</p>
                  {item.change24hPct !== null ? (
                    <p
                      className={`text-[10px] ${
                        positive ? "text-[#3ef58a]" : "text-[#f25f6b]"
                      }`}
                    >
                      {positive ? "+" : ""}
                      {item.change24hPct.toFixed(2)}%
                    </p>
                  ) : null}
                </div>
              </button>
            );
          })}
      </div>
    </div>
  );

  const renderExecutionPanel = () => {
    if (!activeInstrument) return null;
    if (activeInstrument.kind === "spot") {
      if (activeInstrument.network === "solana") {
        return (
          <JupiterSwapPanel
            asset={activeInstrument}
            isAuthenticated={isAuthenticated}
            supportedQuoteAssets={supportedQuoteAssets}
            activePairLabel={activePairLabel ?? undefined}
            activeQuoteSymbol={activeQuoteSymbol}
          />
        );
      }
      if (activeInstrument.network === "robinhood") {
        return (
          <RobinhoodSwapPanel
            asset={activeInstrument}
            isAuthenticated={isAuthenticated}
          />
        );
      }
      return null;
    }
    return null;
  };

  const renderChart = (chartHeight = 400) => {
    if (!activeInstrument) return null;
    if (activeInstrument.kind === "spot") {
      return activePoolAddress ? (
        <OhlcCandlestickChart
          kind="spot"
          networkOrVenue={activeInstrument.network}
          assetOrPool={activePoolAddress}
          pools={availablePools}
          onSelectPool={(poolAddr) => setSelectedPoolOverride(poolAddr)}
          label={activeInstrument.symbol}
          height={chartHeight}
        />
      ) : (
        <GlassPanel variant="nested" padding="md">
          <p className="text-xs text-[#96aab6]">
            No primary pool available for OHLCV charting.
          </p>
        </GlassPanel>
      );
    }
    return (
      <OhlcCandlestickChart
        kind="perp"
        networkOrVenue="hyperliquid"
        assetOrPool={activeInstrument.symbol}
        label={`${activeInstrument.symbol}-PERP`}
        height={chartHeight}
      />
    );
  };

  const renderRecentTrades = () => {
    if (!activeSpot) return null;
    return (
      <SpotRecentTrades
        symbol={
          activeSpot.network === "solana"
            ? `${activeSpot.symbol}/SOL`
            : activeSpot.symbol
        }
        network={activeSpot.network}
        trades={terminalData?.trades ?? []}
        tradesStatus={
          activeSpot.network === "solana"
            ? (terminalData?.tradesStatus ?? "unavailable")
            : "unavailable"
        }
        isLoading={activeSpot.network === "solana" && loadingTerminal}
      />
    );
  };

  const renderMarketStats = () => {
    if (!activeInstrument) return null;
    if (activeSpot) {
      return (
        <GlassPanel
          padding="sm"
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"
        >
          <div>
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              Price
            </p>
            <p className="mt-1 font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
              {formatUsd(displayPriceUsd)}
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              24h Change
            </p>
            <p
              className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                displayChange24hPct === null
                  ? "text-[#8fa3ae]"
                  : displayChange24hPct >= 0
                    ? "text-[#3ef58a]"
                    : "text-[#f25f6b]"
              }`}
            >
              {displayChange24hPct !== null
                ? `${displayChange24hPct >= 0 ? "+" : ""}${displayChange24hPct.toFixed(2)}%`
                : "—"}
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              Market Cap
            </p>
            <p className="mt-1 font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
              {formatCompactUsd(displayMarketCapUsd)}
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              24h Volume
            </p>
            <p className="mt-1 font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
              {formatCompactUsd(displayVolume24hUsd)}
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              Liquidity
            </p>
            <p className="mt-1 font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
              {formatCompactUsd(displayLiquidityUsd)}
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              Total Supply
            </p>
            <p className="mt-1 truncate font-mono text-sm font-semibold text-[#d2e2eb] tabular-nums">
              {displayTotalSupply ?? "—"}
            </p>
          </div>
        </GlassPanel>
      );
    }
    const activePerp =
      activeInstrument.kind === "perp" ? activeInstrument : null;
    if (!activePerp) return null;
    return (
      <GlassPanel
        padding="sm"
        className="grid grid-cols-2 gap-3 sm:grid-cols-4"
      >
        <div>
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
            24h Volume
          </p>
          <p className="mt-1 font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
            {formatCompactUsd(activePerp.volume24hUsd)}
          </p>
        </div>
        <div>
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
            Open Interest
          </p>
          <p className="mt-1 font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
            {formatCompactUsd(activePerp.openInterestUsd)}
          </p>
        </div>
        <div>
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
            Funding
          </p>
          <p className="mt-1 font-mono text-sm font-semibold capitalize text-[#f4f8fa] tabular-nums">
            {activePerp.fundingRate !== null
              ? `${(activePerp.fundingRate * 100).toFixed(4)}%`
              : "—"}
          </p>
        </div>
        <div>
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
            Execution
          </p>
          <p className="mt-1 font-mono text-sm font-semibold text-[#19e6a2]">
            Read-Only
          </p>
        </div>
      </GlassPanel>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Top Terminal Control Strip */}
      <GlassPanel
        padding="sm"
        className="flex flex-wrap items-center justify-between gap-3 border border-[#19e6a2]/20 px-4 py-3"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <EcosystemSelector
            value={ecosystem}
            preferredChain={ecosystem}
            isAuthenticated={isAuthenticated}
            isSavingPreference={isSaving}
            spotOnly
            onChange={handleEcosystemChange}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {ecosystem === "solana" && (
            <div className="inline-flex items-center rounded-xl border border-white/[0.08] bg-black/30 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => handleSolanaClusterChange("mainnet-beta")}
                className={`rounded-lg px-2.5 py-1 font-medium transition cursor-pointer ${
                  solanaCluster === "mainnet-beta"
                    ? "bg-[#19e6a2]/20 text-[#19e6a2]"
                    : "text-[#8fa3ae] hover:text-[#f4f8fa]"
                }`}
              >
                Mainnet
              </button>
              <button
                type="button"
                onClick={() => handleSolanaClusterChange("devnet")}
                className={`rounded-lg px-2.5 py-1 font-medium transition cursor-pointer ${
                  solanaCluster === "devnet"
                    ? "bg-amber-400/20 text-amber-300"
                    : "text-[#8fa3ae] hover:text-[#f4f8fa]"
                }`}
              >
                Devnet
              </button>
            </div>
          )}
          <Badge
            variant={
              ecosystem === "solana" && solanaCluster === "devnet"
                ? "warning"
                : ecosystem === "hyperliquid"
                  ? "silver"
                  : "emerald"
            }
            dot
          >
            {ecosystem === "robinhood"
              ? "Robinhood Chain · 4663"
              : ecosystem === "solana"
                ? solanaCluster === "devnet"
                  ? "Solana Devnet · Meteora DBC"
                  : "Solana Spot · Jupiter"
                : ecosystem === "hyperliquid"
                  ? "Hyperliquid · Perps"
                  : "All Ecosystems"}
          </Badge>
        </div>
      </GlassPanel>

      {isSolanaDevnet ? (
        <DevnetSolanaTerminal
          initialTokenAddress={initialTokenAddress}
          onSelectToken={(mint) =>
            syncTradeUrl({
              ecosystem: "solana",
              cluster: "devnet",
              token: mint,
            })
          }
        />
      ) : (
        <>

      {showRobinhoodSwitchPrompt ? (
        <GlassPanel
          variant="nested"
          padding="sm"
          className="flex flex-wrap items-center justify-between gap-2 border-[#f0b44c]/30 bg-[#f0b44c]/8"
        >
          <div className="text-xs text-[#f6cb78]">
            <span>
              Connected EVM wallet is on Chain ID {evmChainId ?? "unknown"}.
              Switch to Robinhood Chain ({ROBINHOOD_CHAIN_ID}) when ready.
            </span>
            {chainSwitchError ? (
              <p className="mt-1 text-rose-300">{chainSwitchError}</p>
            ) : null}
          </div>
          <Button
            type="button"
            variant="glass"
            size="sm"
            isLoading={isSwitchingChain}
            onClick={() => void handleSwitchToRobinhood()}
          >
            Switch to Robinhood Chain
          </Button>
        </GlassPanel>
      ) : null}

      {!swapSupported ? (
        <NetworkUnavailableNotice
          title="Token Swap Unavailable on Hyperliquid"
          reason={getCapabilityUnavailableReason(ecosystem, "token_discovery")}
          suggestedNetwork="solana"
          suggestedLabel="Switch to Solana"
        />
      ) : isLoading ? (
        <GlassPanel
          padding="lg"
          className="flex items-center justify-center py-16 text-xs text-[#96aab6]"
        >
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#19e6a2]" />
          Loading terminal markets...
        </GlassPanel>
      ) : (
        <>
          {/* MOBILE / TABLET (< xl) DELIBERATE TRADING WORKFLOW */}
          <div className="flex flex-col gap-3 xl:hidden">
            {activeInstrument ? (
              <GlassPanel
                variant="emerald"
                padding="sm"
                className="flex items-center justify-between gap-3 border border-[#19e6a2]/30"
              >
                <button
                  type="button"
                  onClick={() => setMobilePairPickerOpen((v) => !v)}
                  className="flex min-w-0 items-center gap-2.5 text-left cursor-pointer"
                >
                  <TokenImage
                    src={
                      activeInstrument.kind === "spot"
                        ? activeInstrument.metadata?.logoUrl
                        : null
                    }
                    alt={activeInstrument.symbol}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-bold text-[#f4f8fa]">
                        {activePairLabel}
                      </span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 text-[#84fbe0] transition-transform ${
                          mobilePairPickerOpen ? "rotate-180" : ""
                        }`}
                      />
                    </div>
                    <p className="truncate font-mono text-[10px] text-[#96aab6]">
                      {activeInstrument.kind === "spot"
                        ? activeInstrument.network
                        : `Hyperliquid · ${activeInstrument.maxLeverage}x`}
                    </p>
                  </div>
                </button>

                <div className="text-right font-mono">
                  <p className="text-base font-bold text-[#f4f8fa] tabular-nums">
                    {activeInstrument.kind === "spot"
                      ? formatUsd(displayPriceUsd)
                      : formatUsd(activeInstrument.markPrice)}
                  </p>
                  {activeInstrument.kind === "spot" &&
                  displayChange24hPct !== null ? (
                    <p
                      className={`text-[10px] tabular-nums ${
                        displayChange24hPct >= 0
                          ? "text-[#3ef58a]"
                          : "text-[#f25f6b]"
                      }`}
                    >
                      {displayChange24hPct >= 0 ? "+" : ""}
                      {displayChange24hPct.toFixed(2)}%
                    </p>
                  ) : null}
                </div>
              </GlassPanel>
            ) : null}

            {mobilePairPickerOpen ? (
              <GlassPanel padding="sm" className="border border-[#19e6a2]/25">
                {renderPairPickerList("max-h-64")}
              </GlassPanel>
            ) : null}

            {renderMarketStats()}
            {renderChart(280)}
            {renderExecutionPanel()}
            {renderRecentTrades()}
          </div>

          {/* DESKTOP (xl+) 3-PANE PRO TERMINAL */}
          <div className="hidden xl:flex xl:flex-col xl:gap-4">
            {activeInstrument ? (
              <GlassPanel
                padding="md"
                className="flex flex-col gap-3 border border-[#19e6a2]/20"
              >
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <TokenImage
                      src={
                        activeInstrument.kind === "spot"
                          ? activeInstrument.metadata?.logoUrl
                          : null
                      }
                      alt={activeInstrument.symbol}
                      size="md"
                    />
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-lg font-bold tracking-tight text-[#f4f8fa]">
                          {activePairLabel}
                        </h2>
                        <Badge
                          variant={
                            activeInstrument.kind === "spot"
                              ? "emerald"
                              : "silver"
                          }
                        >
                          {activeInstrument.kind === "spot"
                            ? `${activeInstrument.network} · ${activePool?.dexId ?? activeInstrument.dexId ?? "DEX"}`
                            : "Hyperliquid"}
                        </Badge>
                      </div>
                      <p className="text-xs text-[#96aab6]">
                        {activeInstrument.kind === "spot"
                          ? activeInstrument.name
                          : `Up to ${activeInstrument.maxLeverage}x leverage`}
                      </p>
                    </div>
                  </div>

                  <div className="text-right font-mono">
                    <p className="text-2xl font-bold text-[#f4f8fa] tabular-nums">
                      {activeInstrument.kind === "spot"
                        ? formatUsd(displayPriceUsd)
                        : formatUsd(activeInstrument.markPrice)}
                    </p>
                    {activeInstrument.kind === "spot" &&
                    displayChange24hPct !== null ? (
                      <p
                        className={`text-xs font-medium tabular-nums ${
                          displayChange24hPct >= 0
                            ? "text-[#3ef58a]"
                            : "text-[#f25f6b]"
                        }`}
                      >
                        {displayChange24hPct >= 0 ? "+" : ""}
                        {displayChange24hPct.toFixed(2)}% (24h)
                      </p>
                    ) : null}
                  </div>
                </div>
                {renderMarketStats()}
                {availablePools.length > 1 ? (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
                      Pairs:
                    </span>
                    {availablePools.slice(0, 6).map((p) => {
                      const isSelected = p.poolAddress === activePoolAddress;
                      return (
                        <button
                          key={p.poolAddress}
                          type="button"
                          onClick={() => setSelectedPoolOverride(p.poolAddress)}
                          className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                            isSelected
                              ? "border-[#19e6a2]/45 bg-[#19e6a2]/16 text-[#84fbe0]"
                              : "border-white/[0.08] bg-white/[0.02] text-[#96aab6] hover:text-[#f4f8fa]"
                          }`}
                        >
                          {activeSpot?.network === "solana"
                            ? `${activeSpot.symbol}/SOL · ${p.dexId}`
                            : `${p.baseAsset.symbol}/${p.quoteAsset.symbol} · ${p.dexId}`}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </GlassPanel>
            ) : null}

            <div className="grid grid-cols-[260px_1fr_360px] gap-4">
              {/* Pane 1: Pair Watchlist & Picker */}
              <GlassPanel
                padding="sm"
                className="flex flex-col gap-3"
              >
                <div className="flex items-center justify-between px-1">
                  <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#84fbe0]">
                    HAFNIR MARKETS
                  </span>
                  <span className="font-mono text-[10px] text-[#5e727e]">
                    {spotList.length}
                  </span>
                </div>
                {renderPairPickerList("max-h-[560px]")}
              </GlassPanel>

              {/* Pane 2: Candlestick Chart & Recent Trades */}
              <div className="flex min-w-0 flex-col gap-4">
                {activeInstrument ? (
                  <>
                    {renderChart(400)}
                    {renderRecentTrades()}
                  </>
                ) : (
                  <GlassPanel variant="nested" padding="lg">
                    <p className="text-xs text-[#96aab6]">
                      Select a spot asset or perpetual contract to inspect live
                      OHLCV candles.
                    </p>
                  </GlassPanel>
                )}
              </div>

            {/* Pane 3: Execution & Order Book Dock */}
            <div className="flex flex-col gap-4">
              <GlassPanel
                padding="sm"
                className="flex items-center justify-between"
              >
                <div className="grid w-full grid-cols-2 gap-1 rounded-xl bg-white/[0.03] p-1">
                  <button
                    type="button"
                    onClick={() => setRightTab("trade")}
                    className={`rounded-lg py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      rightTab === "trade"
                        ? "bg-[#19e6a2]/20 text-[#84fbe0]"
                        : "text-[#96aab6] hover:text-[#f4f8fa]"
                    }`}
                  >
                    {activeInstrument?.kind === "perp" ? "Order Book" : "Trade"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightTab("info")}
                    className={`rounded-lg py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      rightTab === "info"
                        ? "bg-[#19e6a2]/20 text-[#84fbe0]"
                        : "text-[#96aab6] hover:text-[#f4f8fa]"
                    }`}
                  >
                    Market Info
                  </button>
                </div>
              </GlassPanel>

              {rightTab === "trade" ? (
                renderExecutionPanel()
              ) : (
                <GlassPanel padding="md" className="flex flex-col gap-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#f4f8fa]">
                    <ShieldCheck className="h-4 w-4 text-[#19e6a2]" />
                    <span>Execution Architecture</span>
                  </div>
                  <p className="text-xs leading-relaxed text-[#96aab6]">
                    All spot trades on Solana (Jupiter) and Robinhood Chain are
                    prepared server-side and signed directly in your connected
                    non-custodial wallet. Hyperliquid perpetuals are currently
                    in read-only inspection mode.
                  </p>
                </GlassPanel>
              )}
            </div>
            </div>
          </div>
        </>
      )}
      </>
      )}
    </div>
  );
}
