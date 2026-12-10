"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Loader2, Search, ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { useAccount, useSwitchChain } from "wagmi";
import { TokenIcon } from "@/components/brand/TokenIcon";
import { Badge, Button, GlassPanel } from "@/components/ui";
import { EcosystemSelector } from "@/features/markets/components/EcosystemSelector";
import { OhlcCandlestickChart } from "@/features/markets/components/OhlcCandlestickChart";
import { OrderBookPanel } from "@/features/markets/components/OrderBookPanel";
import { useGlobalNetwork } from "@/features/network/NetworkContext";
import { requestEvmChainSwitch } from "@/features/wallet/lib/switch-evm-chain";
import type {
  EcosystemId,
  MarketInstrument,
  PerpMarket,
  SpotAsset,
} from "@/lib/market-engine";
import { ROBINHOOD_CHAIN_ID } from "@/lib/market-engine/providers/robinhood-rpc";
import { JupiterSwapPanel } from "./JupiterSwapPanel";
import { RobinhoodSwapPanel } from "./RobinhoodSwapPanel";

interface DiscoverResponse {
  spotAssets: SpotAsset[];
  perpMarkets: PerpMarket[];
}

interface MultiChainTradeTerminalProps {
  initialEcosystem: EcosystemId;
  isAuthenticated: boolean;
}

type MobilePane = "trade" | "chart" | "markets" | "info";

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

export function MultiChainTradeTerminal({
  initialEcosystem,
  isAuthenticated,
}: MultiChainTradeTerminalProps) {
  const {
    activeNetwork: ecosystem,
    setActiveNetwork,
    isSaving,
  } = useGlobalNetwork(initialEcosystem);
  const [selected, setSelected] = useState<{
    ecosystem: EcosystemId;
    instrument: MarketInstrument;
  } | null>(null);
  const [pairSearch, setPairSearch] = useState("");
  const [pickerTab, setPickerTab] = useState<"all" | "spot" | "perp">("all");
  const [rightTab, setRightTab] = useState<"trade" | "info">("trade");
  const [mobilePane, setMobilePane] = useState<MobilePane>("trade");
  const [mobilePairPickerOpen, setMobilePairPickerOpen] = useState(false);
  const [chainSwitchError, setChainSwitchError] = useState<string | null>(null);
  const [isSwitchingChain, setIsSwitchingChain] = useState(false);

  const { isConnected: evmConnected, chainId: evmChainId } = useAccount();
  const { switchChainAsync } = useSwitchChain();

  const { data, isLoading } = useQuery<DiscoverResponse>({
    queryKey: ["trade-markets", ecosystem],
    queryFn: async () => {
      const res = await fetch(
        `/api/markets/discover?ecosystem=${encodeURIComponent(ecosystem)}&limit=20`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as DiscoverResponse;
    },
    staleTime: 60_000,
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

  const perpList = useMemo(() => {
    const raw = data?.perpMarkets ?? [];
    if (!pairSearch.trim()) return raw;
    const q = pairSearch.trim().toLowerCase();
    return raw.filter((p) => p.symbol.toLowerCase().includes(q));
  }, [data?.perpMarkets, pairSearch]);

  const activeInstrument =
    (selected?.ecosystem === ecosystem ? selected.instrument : null) ??
    (ecosystem === "hyperliquid"
      ? (perpList[0] ?? null)
      : (spotList[0] ?? perpList[0] ?? null));

  const handleEcosystemChange = (next: EcosystemId) => {
    setActiveNetwork(next);
    setSelected(null);
    setChainSwitchError(null);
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

      <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/[0.06] bg-white/[0.02] p-1">
        {(["all", "spot", "perp"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setPickerTab(t)}
            className={`rounded-lg py-1 font-mono text-[10px] uppercase tracking-wider transition-colors cursor-pointer ${
              pickerTab === t
                ? "bg-[#19e6a2]/18 text-[#84fbe0]"
                : "text-[#96aab6] hover:text-[#f4f8fa]"
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      <div className={`${maxHeightClass} space-y-1 overflow-y-auto pr-1`}>
        {(pickerTab === "all" || pickerTab === "spot") &&
          spotList.map((item) => {
            const active = activeInstrument?.canonicalId === item.canonicalId;
            const positive = (item.change24hPct ?? 0) >= 0;
            return (
              <button
                key={item.canonicalId}
                type="button"
                onClick={() => {
                  setSelected({ ecosystem, instrument: item });
                  setMobilePairPickerOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs transition-all cursor-pointer ${
                  active
                    ? "border border-[#19e6a2]/40 bg-[#19e6a2]/14 text-[#f4f8fa]"
                    : "border border-transparent text-[#d2e2eb] hover:bg-white/[0.04]"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <TokenIcon symbol={item.symbol} size="sm" />
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{item.symbol}</p>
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

        {(pickerTab === "all" || pickerTab === "perp") &&
          perpList.map((item) => {
            const active = activeInstrument?.canonicalId === item.canonicalId;
            return (
              <button
                key={item.canonicalId}
                type="button"
                onClick={() => {
                  setSelected({ ecosystem, instrument: item });
                  setMobilePairPickerOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs transition-all cursor-pointer ${
                  active
                    ? "border border-[#19e6a2]/40 bg-[#19e6a2]/14 text-[#f4f8fa]"
                    : "border border-transparent text-[#d2e2eb] hover:bg-white/[0.04]"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <TokenIcon symbol={item.symbol} size="sm" />
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{item.symbol}-PERP</p>
                    <p className="font-mono text-[10px] text-[#5e727e]">
                      {item.maxLeverage}x
                    </p>
                  </div>
                </div>
                <span className="font-mono font-medium tabular-nums">
                  {formatUsd(item.markPrice)}
                </span>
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
    return <OrderBookPanel symbol={activeInstrument.symbol} depth={12} />;
  };

  const renderChart = () => {
    if (!activeInstrument) return null;
    if (activeInstrument.kind === "spot") {
      return activeInstrument.primaryPoolAddress ? (
        <OhlcCandlestickChart
          kind="spot"
          networkOrVenue={activeInstrument.network}
          assetOrPool={activeInstrument.primaryPoolAddress}
          label={activeInstrument.symbol}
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
      />
    );
  };

  const renderMarketStats = () => {
    if (!activeInstrument) return null;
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
            {formatCompactUsd(activeInstrument.volume24hUsd)}
          </p>
        </div>
        <div>
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
            {activeInstrument.kind === "spot" ? "Liquidity" : "Open Interest"}
          </p>
          <p className="mt-1 font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
            {activeInstrument.kind === "spot"
              ? formatCompactUsd(activeInstrument.liquidityUsd)
              : formatCompactUsd(activeInstrument.openInterestUsd)}
          </p>
        </div>
        <div>
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
            {activeInstrument.kind === "spot" ? "Network" : "Funding"}
          </p>
          <p className="mt-1 font-mono text-sm font-semibold capitalize text-[#f4f8fa] tabular-nums">
            {activeInstrument.kind === "spot"
              ? activeInstrument.network
              : activeInstrument.fundingRate !== null
                ? `${(activeInstrument.fundingRate * 100).toFixed(4)}%`
                : "—"}
          </p>
        </div>
        <div>
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
            Execution
          </p>
          <p className="mt-1 font-mono text-sm font-semibold text-[#19e6a2]">
            {activeInstrument.kind === "spot" ? "Non-Custodial" : "Read-Only"}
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
            onChange={handleEcosystemChange}
          />
        </div>

        <div className="flex items-center gap-2">
          <Badge variant={ecosystem === "hyperliquid" ? "silver" : "emerald"} dot>
            {ecosystem === "robinhood"
              ? "Robinhood Chain · 4663"
              : ecosystem === "solana"
                ? "Solana Spot · Jupiter"
                : ecosystem === "hyperliquid"
                  ? "Hyperliquid · Perps"
                  : "All Ecosystems"}
          </Badge>
        </div>
      </GlassPanel>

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

      {isLoading ? (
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
                  <TokenIcon symbol={activeInstrument.symbol} size="sm" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-bold text-[#f4f8fa]">
                        {activeInstrument.kind === "spot"
                          ? `${activeInstrument.symbol} / USD`
                          : `${activeInstrument.symbol}-PERP`}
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
                      ? formatUsd(activeInstrument.priceUsd)
                      : formatUsd(activeInstrument.markPrice)}
                  </p>
                  {activeInstrument.kind === "spot" &&
                  activeInstrument.change24hPct !== null ? (
                    <p
                      className={`text-[10px] tabular-nums ${
                        activeInstrument.change24hPct >= 0
                          ? "text-[#3ef58a]"
                          : "text-[#f25f6b]"
                      }`}
                    >
                      {activeInstrument.change24hPct >= 0 ? "+" : ""}
                      {activeInstrument.change24hPct.toFixed(2)}%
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

            {/* Mobile Mode Segmented Bar */}
            <div className="grid grid-cols-4 gap-1 rounded-xl border border-white/[0.08] bg-[#04070a]/85 p-1">
              {(
                [
                  {
                    id: "trade",
                    label:
                      activeInstrument?.kind === "perp" ? "Order Book" : "Trade",
                  },
                  { id: "chart", label: "Chart" },
                  { id: "markets", label: "Markets" },
                  { id: "info", label: "Stats" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMobilePane(tab.id)}
                  className={`rounded-lg py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    mobilePane === tab.id
                      ? "bg-[#19e6a2]/20 text-[#84fbe0] border border-[#19e6a2]/35"
                      : "text-[#96aab6] border border-transparent hover:text-[#f4f8fa]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {mobilePane === "trade" ? renderExecutionPanel() : null}
            {mobilePane === "chart" ? renderChart() : null}
            {mobilePane === "markets" ? (
              <GlassPanel padding="sm">
                {renderPairPickerList("max-h-80")}
              </GlassPanel>
            ) : null}
            {mobilePane === "info" ? (
              <div className="flex flex-col gap-3">
                {renderMarketStats()}
                <GlassPanel padding="md" className="flex flex-col gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#f4f8fa]">
                    <ShieldCheck className="h-4 w-4 text-[#19e6a2]" />
                    <span>Execution Architecture</span>
                  </div>
                  <p className="text-xs leading-relaxed text-[#96aab6]">
                    Spot trades on Solana (Jupiter) and Robinhood Chain are
                    signed directly in your connected non-custodial wallet.
                  </p>
                </GlassPanel>
              </div>
            ) : null}
          </div>

          {/* DESKTOP (xl+) 3-PANE PRO TERMINAL */}
          <div className="hidden xl:grid xl:grid-cols-[270px_1fr_360px] xl:gap-4">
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
                  {spotList.length + perpList.length}
                </span>
              </div>
              {renderPairPickerList("max-h-[480px]")}
            </GlassPanel>

            {/* Pane 2: Active Pair Header, Candlestick Chart & Market Stats */}
            <div className="flex min-w-0 flex-col gap-4">
              {activeInstrument ? (
                <>
                  <GlassPanel
                    padding="md"
                    className="flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-3">
                      <TokenIcon symbol={activeInstrument.symbol} size="md" />
                      <div>
                        <div className="flex items-center gap-2">
                          <h2 className="text-lg font-bold tracking-tight text-[#f4f8fa]">
                            {activeInstrument.kind === "spot"
                              ? `${activeInstrument.symbol} / USD`
                              : `${activeInstrument.symbol}-PERP`}
                          </h2>
                          <Badge
                            variant={
                              activeInstrument.kind === "spot"
                                ? "emerald"
                                : "silver"
                            }
                          >
                            {activeInstrument.kind === "spot"
                              ? `${activeInstrument.network} · ${activeInstrument.dexId ?? "DEX"}`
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
                          ? formatUsd(activeInstrument.priceUsd)
                          : formatUsd(activeInstrument.markPrice)}
                      </p>
                      {activeInstrument.kind === "spot" &&
                      activeInstrument.change24hPct !== null ? (
                        <p
                          className={`text-xs font-medium tabular-nums ${
                            activeInstrument.change24hPct >= 0
                              ? "text-[#3ef58a]"
                              : "text-[#f25f6b]"
                          }`}
                        >
                          {activeInstrument.change24hPct >= 0 ? "+" : ""}
                          {activeInstrument.change24hPct.toFixed(2)}% (24h)
                        </p>
                      ) : null}
                    </div>
                  </GlassPanel>

                  {renderChart()}
                  {renderMarketStats()}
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
        </>
      )}
    </div>
  );
}
