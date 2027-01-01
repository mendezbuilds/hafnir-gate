"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  Info,
  Loader2,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { TokenImage } from "@/components/brand/TokenImage";
import { NetworkUnavailableNotice } from "@/components/layout/NetworkUnavailableNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import { Badge, GlassPanel, Input } from "@/components/ui";
import { useGlobalNetwork } from "@/features/network/NetworkContext";
import {
  isConfirmedGraduatedSpotAsset,
  type EcosystemId,
  type MarketInstrument,
  type SpotAsset,
} from "@/lib/market-engine";
import type { WatchlistEntryRecord } from "@/lib/services/market-persistence";
import { EcosystemSelector } from "./EcosystemSelector";
import { MarketDataFreshnessBar } from "./MarketDataFreshnessBar";
import { MarketDetailModal } from "./MarketDetailModal";

export type AssetsTab = "spots";

interface SpotDiscoverResponse {
  ecosystem: EcosystemId;
  page: number;
  limit: number;
  totalSpot: number;
  spotAssets: SpotAsset[];
  providerStatus: {
    robinhood: { status: "live" | "unavailable"; reason: string | null } | null;
    solana: { status: "live" | "unavailable"; reason: string | null } | null;
  };
  lastUpdatedAt?: string | null;
  lastUpdatedAtMs?: number | null;
  isStale?: boolean;
  staleThresholdMs?: number;
  fetchedAt: number;
}

interface MarketsDiscoveryClientProps {
  initialEcosystem: EcosystemId;
  initialQuery?: string;
  isAuthenticated: boolean;
  initialWatchlist: WatchlistEntryRecord[];
}

function formatUsd(v: number | null): string {
  if (v === null) return "—";
  if (v >= 1_000_000_000) return `$${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  return `$${v.toLocaleString("en-US", {
    minimumFractionDigits: v < 1 ? 4 : 2,
    maximumFractionDigits: v < 0.01 ? 6 : 4,
  })}`;
}

export function MarketsDiscoveryClient({
  initialEcosystem,
  initialQuery = "",
  isAuthenticated,
  initialWatchlist,
}: MarketsDiscoveryClientProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const {
    activeNetwork,
    setActiveNetwork,
    supports,
    unavailableReason,
    isSaving,
  } = useGlobalNetwork(initialEcosystem);

  const spotEcosystem: EcosystemId =
    activeNetwork === "robinhood" || activeNetwork === "solana"
      ? activeNetwork
      : "all";
  const spotSupported = supports("token_discovery");

  const [spotSearch, setSpotSearch] = useState(initialQuery);
  const [spotSort, setSpotSort] = useState<"volume" | "liquidity" | "change">(
    "volume",
  );
  const [spotPage, setSpotPage] = useState(1);

  const [showWatchlistOnly, setShowWatchlistOnly] = useState(false);
  const [selectedInstrument, setSelectedInstrument] =
    useState<MarketInstrument | null>(null);
  const [watchlistError, setWatchlistError] = useState<string | null>(null);

  const {
    data: spotData,
    isLoading: loadingSpots,
    isFetching: fetchingSpots,
  } = useQuery<SpotDiscoverResponse>({
    queryKey: [
      "assets-spots",
      spotEcosystem,
      spotSearch,
      spotSort,
      spotPage,
    ],
    queryFn: async () => {
      const params = new URLSearchParams({
        ecosystem: spotEcosystem,
        kind: "spot",
        graduatedOnly: "true",
        sort: spotSort,
        page: String(spotPage),
        limit: "20",
      });
      if (spotSearch.trim()) params.set("q", spotSearch.trim());
      const res = await fetch(`/api/markets/discover?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as SpotDiscoverResponse;
    },
    enabled: spotSupported,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const { data: watchlistData } = useQuery<{ entries: WatchlistEntryRecord[] }>({
    queryKey: ["market-watchlist"],
    queryFn: async () => {
      const res = await fetch("/api/markets/watchlist");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as { entries: WatchlistEntryRecord[] };
    },
    initialData: { entries: initialWatchlist },
    enabled: isAuthenticated,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  const watchlistEntries = useMemo(
    () => watchlistData?.entries ?? [],
    [watchlistData],
  );
  const watchlistByCanonical = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of watchlistEntries) {
      if (entry.instrumentKind === "spot") {
        map.set(entry.spotAsset.canonicalId, entry.id);
      } else {
        map.set(entry.perpMarket.canonicalId, entry.id);
      }
    }
    return map;
  }, [watchlistEntries]);

  const toggleWatchlistMutation = useMutation({
    mutationFn: async (instrument: MarketInstrument) => {
      setWatchlistError(null);
      const existingId = watchlistByCanonical.get(instrument.canonicalId);
      if (existingId) {
        const res = await fetch(
          `/api/markets/watchlist?id=${encodeURIComponent(existingId)}`,
          { method: "DELETE" },
        );
        if (!res.ok) throw new Error("Failed to remove from watchlist.");
        return;
      }

      const payload =
        instrument.kind === "spot"
          ? {
              kind: "spot",
              network: instrument.network === "robinhood" ? "robinhood" : "solana",
              address: instrument.address,
              symbol: instrument.symbol,
              name: instrument.name,
              decimals: instrument.decimals,
              metadata: instrument.metadata,
            }
          : {
              kind: "perp",
              venue: "hyperliquid",
              symbol: instrument.symbol,
            };

      const res = await fetch("/api/markets/watchlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error("Failed to save to watchlist.");
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["market-watchlist"] });
    },
    onError: (err) => {
      setWatchlistError(
        err instanceof Error ? err.message : "Watchlist update failed.",
      );
    },
  });

  // Spots only surfaces confirmed-graduated / listed spot assets
  const spotAssets = useMemo(() => {
    const list = (spotData?.spotAssets ?? []).filter(
      isConfirmedGraduatedSpotAsset,
    );
    if (!showWatchlistOnly) return list;
    return list.filter((s) => watchlistByCanonical.has(s.canonicalId));
  }, [spotData?.spotAssets, showWatchlistOnly, watchlistByCanonical]);

  const unavailableSpotProviders = [
    spotData?.providerStatus.robinhood?.status === "unavailable"
      ? `Robinhood Chain: ${spotData.providerStatus.robinhood.reason}`
      : null,
    spotData?.providerStatus.solana?.status === "unavailable"
      ? `Solana: ${spotData.providerStatus.solana.reason}`
      : null,
  ].filter(Boolean) as string[];

  const handleSpotEcosystemChange = (next: EcosystemId) => {
    setActiveNetwork(next);
    setSpotPage(1);
  };

  const openSpotTerminal = (asset: SpotAsset) => {
    router.push(
      `/trade?ecosystem=${encodeURIComponent(asset.network)}&token=${encodeURIComponent(asset.address)}`,
    );
  };

  const formatSpotPair = (asset: SpotAsset) =>
    asset.network === "solana" ? `${asset.symbol}/SOL` : asset.symbol;

  return (
    <PageContainer className="gap-4">
      <GlassPanel
        variant="emerald"
        padding="md"
        className="flex flex-col gap-4 border border-[#19e6a2]/22"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-[#3ef58a]">
              MULTI-CHAIN • SPOT MARKETS
            </p>
            <h2 className="hafnir-display mt-1 text-xl font-bold tracking-tight text-[#f4f8fa] sm:text-2xl">
              SPOTS{" "}
              <span className="font-editorial-serif font-normal italic text-[#84fbe0]">
                Discovery.
              </span>
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={
                spotEcosystem === "robinhood"
                  ? "/trade?ecosystem=robinhood"
                  : "/trade?ecosystem=solana"
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#19e6a2]/45 bg-[#19e6a2]/16 px-3 py-2 text-xs font-semibold text-[#84fbe0] transition-colors hover:bg-[#19e6a2]/25"
            >
              <span>Trading Terminal</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
            {isAuthenticated ? (
              <button
                type="button"
                onClick={() => setShowWatchlistOnly((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
                  showWatchlistOnly
                    ? "border-[#19e6a2]/45 bg-[#19e6a2]/16 text-[#84fbe0]"
                    : "border-white/[0.1] bg-[#04070a]/75 text-[#c8d6de] hover:text-[#f4f8fa]"
                }`}
              >
                <BookmarkCheck className="h-3.5 w-3.5" />
                <span>Watchlist ({watchlistEntries.length})</span>
              </button>
            ) : null}
          </div>
        </div>

        {watchlistError ? (
          <p className="text-xs text-[#ff8a93]">{watchlistError}</p>
        ) : null}
      </GlassPanel>

      {!spotSupported ? (
        <NetworkUnavailableNotice
          title="Spot Discovery Unavailable on Hyperliquid"
          reason={unavailableReason("token_discovery")}
          suggestedNetwork="solana"
          suggestedLabel="Switch to Solana"
        />
      ) : (
        <div className="flex flex-col gap-4">
          <GlassPanel padding="lg" className="flex flex-col gap-4">
            <EcosystemSelector
              value={spotEcosystem}
              preferredChain={activeNetwork}
              isAuthenticated={isAuthenticated}
              isSavingPreference={isSaving}
              spotOnly
              onChange={handleSpotEcosystemChange}
            />

            <div className="flex flex-col gap-3 border-t border-white/[0.06] pt-4 sm:flex-row sm:flex-wrap sm:items-center">
              <div className="relative min-w-0 w-full sm:min-w-[220px] sm:flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5e727e]" />
                <Input
                  value={spotSearch}
                  onChange={(e) => {
                    setSpotSearch(e.target.value);
                    setSpotPage(1);
                  }}
                  placeholder="Search spot token, symbol, or contract address..."
                  className="pl-9"
                  aria-label="Search spot assets"
                />
              </div>

              <select
                value={spotSort}
                onChange={(e) =>
                  setSpotSort(
                    e.target.value as "volume" | "liquidity" | "change",
                  )
                }
                aria-label="Sort spot assets"
                className="rounded-xl border border-white/[0.1] bg-[#0a1317] px-3 py-2 text-base md:text-xs text-[#d2e2eb] outline-none"
              >
                <option value="volume">Sort: 24h Volume</option>
                <option value="liquidity">Sort: Liquidity</option>
                <option value="change">Sort: 24h Change</option>
              </select>
            </div>

            {unavailableSpotProviders.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#f0b44c]/25 bg-[#f0b44c]/8 px-3 py-2 text-xs text-[#f6cb78]">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{unavailableSpotProviders.join(" · ")}</span>
              </div>
            ) : null}
          </GlassPanel>

          <GlassPanel padding="lg">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-col gap-1">
                <h3 className="text-sm font-semibold text-[#f4f8fa]">
                  Spot Markets (Robinhood Chain &amp; Solana)
                </h3>
                <MarketDataFreshnessBar
                  lastUpdatedAtMs={spotData?.lastUpdatedAtMs ?? null}
                  isStaleOverride={spotData?.isStale}
                  staleThresholdMs={spotData?.staleThresholdMs}
                />
              </div>
              <span className="font-mono text-xs text-[#5e727e]">
                {fetchingSpots
                  ? "Refreshing..."
                  : `${spotAssets.length} of ${spotData?.totalSpot ?? 0}`}
              </span>
            </div>

            {loadingSpots ? (
              <div className="flex items-center justify-center py-10 text-xs text-[#96aab6]">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#19e6a2]" />
                <span>Loading spot assets...</span>
              </div>
            ) : spotAssets.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#96aab6]">
                No spot assets match your current filter.
              </p>
            ) : (
              <>
                {/* Mobile Compact Spot Cards (< md) */}
                <div className="flex flex-col gap-2.5 md:hidden">
                  {spotAssets.map((asset) => {
                    const saved = watchlistByCanonical.has(asset.canonicalId);
                    return (
                      <div
                        key={`m-${asset.canonicalId}`}
                        onClick={() => openSpotTerminal(asset)}
                        className="flex flex-col gap-2 rounded-xl border border-white/[0.08] bg-white/[0.025] p-3 cursor-pointer transition-colors hover:border-[#19e6a2]/35"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <TokenImage
                              src={asset.metadata?.logoUrl}
                              alt={asset.symbol}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-sm font-semibold text-[#f4f8fa]">
                                  {formatSpotPair(asset)}
                                </span>
                                <Badge variant="emerald">
                                  {asset.network === "robinhood"
                                    ? "Robinhood"
                                    : "Solana"}
                                </Badge>
                              </div>
                              <p className="truncate text-[11px] text-[#8fa3ae]">
                                {asset.name}
                              </p>
                            </div>
                          </div>
                          <div className="shrink-0 text-right font-mono tabular-nums">
                            <p className="text-sm font-semibold text-[#f4f8fa]">
                              {formatUsd(asset.priceUsd)}
                            </p>
                            <p
                              className={`text-[11px] ${
                                asset.change24hPct === null
                                  ? "text-[#5e727e]"
                                  : asset.change24hPct >= 0
                                    ? "text-[#19e6a2]"
                                    : "text-[#f25f6b]"
                              }`}
                            >
                              {asset.change24hPct !== null
                                ? `${asset.change24hPct >= 0 ? "+" : ""}${asset.change24hPct.toFixed(2)}%`
                                : "—"}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center justify-between border-t border-white/[0.06] pt-2 font-mono text-[11px] text-[#96aab6]">
                          <span>Liq {formatUsd(asset.liquidityUsd)}</span>
                          <span>Vol {formatUsd(asset.volume24hUsd)}</span>
                          <div className="flex items-center gap-1.5">
                            <Link
                              href={`/trade?ecosystem=${encodeURIComponent(asset.network)}&token=${encodeURIComponent(asset.address)}`}
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex h-6 items-center gap-1 rounded border border-[#19e6a2]/35 bg-[#19e6a2]/12 px-2 text-[10px] font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/22"
                            >
                              Trade
                            </Link>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedInstrument(asset);
                              }}
                              aria-label={`Inspect ${asset.symbol} details`}
                              className="inline-flex h-6 w-6 items-center justify-center rounded border border-white/[0.1] text-[#96aab6] hover:text-[#84fbe0]"
                            >
                              <Info className="h-3 w-3" />
                            </button>
                            {isAuthenticated ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleWatchlistMutation.mutate(asset);
                                }}
                                aria-label={`Toggle watchlist for ${asset.symbol}`}
                                className="inline-flex h-6 w-6 items-center justify-center rounded border border-white/[0.1]"
                              >
                                {saved ? (
                                  <BookmarkCheck className="h-3 w-3 text-[#19e6a2]" />
                                ) : (
                                  <Bookmark className="h-3 w-3" />
                                )}
                              </button>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Tablet & Desktop Spot Table (md+) */}
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-white/[0.08] font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
                        <th className="pb-2.5 pr-4">Pair / Asset</th>
                        <th className="pb-2.5 pr-4">Network / DEX</th>
                        <th className="pb-2.5 pr-4 text-right">Price</th>
                        <th className="pb-2.5 pr-4 text-right">24h %</th>
                        <th className="pb-2.5 pr-4 text-right">Liquidity</th>
                        <th className="pb-2.5 pr-4 text-right">24h Volume</th>
                        <th className="pb-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {spotAssets.map((asset) => {
                        const saved = watchlistByCanonical.has(asset.canonicalId);
                        return (
                          <tr
                            key={asset.canonicalId}
                            onClick={() => openSpotTerminal(asset)}
                            className="cursor-pointer transition-colors hover:bg-white/[0.03]"
                          >
                            <td className="py-3 pr-4">
                              <div className="flex items-center gap-2.5">
                                <TokenImage
                                  src={asset.metadata?.logoUrl}
                                  alt={asset.symbol}
                                  size="sm"
                                />
                                <div>
                                  <div className="font-semibold text-[#f4f8fa]">
                                    {formatSpotPair(asset)}
                                  </div>
                                  <div className="text-[11px] text-[#8fa3ae]">
                                    {asset.name}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="py-3 pr-4">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge variant="emerald">
                                  {asset.network === "robinhood"
                                    ? "Robinhood"
                                    : "Solana"}
                                </Badge>
                                {asset.dexId ? (
                                  <Badge variant="neutral">{asset.dexId}</Badge>
                                ) : null}
                              </div>
                            </td>
                            <td className="py-3 pr-4 text-right font-mono text-[#f4f8fa] tabular-nums">
                              {formatUsd(asset.priceUsd)}
                            </td>
                            <td
                              className={`py-3 pr-4 text-right font-mono tabular-nums ${
                                asset.change24hPct === null
                                  ? "text-[#5e727e]"
                                  : asset.change24hPct >= 0
                                    ? "text-[#19e6a2]"
                                    : "text-[#f25f6b]"
                              }`}
                            >
                              {asset.change24hPct !== null
                                ? `${asset.change24hPct >= 0 ? "+" : ""}${asset.change24hPct.toFixed(2)}%`
                                : "—"}
                            </td>
                            <td className="py-3 pr-4 text-right font-mono text-[#d2e2eb] tabular-nums">
                              {formatUsd(asset.liquidityUsd)}
                            </td>
                            <td className="py-3 pr-4 text-right font-mono text-[#d2e2eb] tabular-nums">
                              {formatUsd(asset.volume24hUsd)}
                            </td>
                            <td
                              className="py-3 text-right"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <Link
                                  href={`/trade?ecosystem=${encodeURIComponent(asset.network)}&token=${encodeURIComponent(asset.address)}`}
                                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#19e6a2]/35 bg-[#19e6a2]/12 px-2.5 text-[11px] font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/22"
                                >
                                  <span>Trade</span>
                                </Link>
                                <button
                                  type="button"
                                  onClick={() => setSelectedInstrument(asset)}
                                  aria-label={`Inspect ${asset.symbol} details`}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.03] text-[#96aab6] hover:text-[#84fbe0] cursor-pointer"
                                >
                                  <Info className="h-3.5 w-3.5" />
                                </button>
                                {isAuthenticated ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      toggleWatchlistMutation.mutate(asset)
                                    }
                                    aria-label={`Toggle watchlist for ${asset.symbol}`}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.03] text-[#96aab6] hover:text-[#19e6a2] cursor-pointer"
                                  >
                                    {saved ? (
                                      <BookmarkCheck className="h-3.5 w-3.5 text-[#19e6a2]" />
                                    ) : (
                                      <Bookmark className="h-3.5 w-3.5" />
                                    )}
                                  </button>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            <div className="mt-4 flex items-center justify-between border-t border-white/[0.06] pt-3 text-xs text-[#96aab6]">
              <span>Page {spotPage}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={spotPage <= 1}
                  onClick={() => setSpotPage((p) => Math.max(1, p - 1))}
                  className="rounded-lg border border-white/[0.1] bg-white/[0.03] px-3 py-1 disabled:opacity-40 cursor-pointer"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={spotAssets.length < 20}
                  onClick={() => setSpotPage((p) => p + 1)}
                  className="rounded-lg border border-white/[0.1] bg-white/[0.03] px-3 py-1 disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          </GlassPanel>
        </div>
      )}

      <MarketDetailModal
        instrument={selectedInstrument}
        isAuthenticated={isAuthenticated}
        isWatchlisted={
          selectedInstrument
            ? watchlistByCanonical.has(selectedInstrument.canonicalId)
            : false
        }
        onToggleWatchlist={(inst) => toggleWatchlistMutation.mutate(inst)}
        onClose={() => setSelectedInstrument(null)}
      />
    </PageContainer>
  );
}
