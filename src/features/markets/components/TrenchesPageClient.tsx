"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { NetworkUnavailableNotice } from "@/components/layout/NetworkUnavailableNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import { GlassPanel } from "@/components/ui";
import { useGlobalNetwork } from "@/features/network/NetworkContext";
import type { EcosystemId, MarketInstrument } from "@/lib/market-engine";
import type { WatchlistEntryRecord } from "@/lib/services/market-persistence";
import { MarketDetailModal } from "./MarketDetailModal";
import { TrenchesSection } from "./TrenchesSection";

interface TrenchesPageClientProps {
  initialEcosystem: EcosystemId;
  isAuthenticated: boolean;
  initialWatchlist: WatchlistEntryRecord[];
}

export function TrenchesPageClient({
  initialEcosystem,
  isAuthenticated,
  initialWatchlist,
}: TrenchesPageClientProps) {
  const queryClient = useQueryClient();
  const { activeNetwork, supports, unavailableReason } =
    useGlobalNetwork(initialEcosystem);

  const trenchesSupported = supports("trenches");
  const [selectedInstrument, setSelectedInstrument] =
    useState<MarketInstrument | null>(null);
  const [watchlistError, setWatchlistError] = useState<string | null>(null);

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

  const watchlistByCanonical = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of watchlistData?.entries ?? []) {
      if (entry.instrumentKind === "spot") {
        map.set(entry.spotAsset.canonicalId, entry.id);
      } else {
        map.set(entry.perpMarket.canonicalId, entry.id);
      }
    }
    return map;
  }, [watchlistData?.entries]);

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

  return (
    <PageContainer className="gap-4">
      <GlassPanel
        variant="emerald"
        padding="md"
        className="flex flex-col gap-2 border border-[#19e6a2]/22"
      >
        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-[#3ef58a]">
          EARLY-STAGE • BONDING CURVE TRADING
        </p>
        <h2 className="hafnir-display text-xl font-bold tracking-tight text-[#f4f8fa] sm:text-2xl">
          TRENCHES{" "}
          <span className="font-editorial-serif font-normal italic text-[#84fbe0]">
            Discovery.
          </span>
        </h2>
        {watchlistError ? (
          <p className="text-xs text-[#ff8a93]">{watchlistError}</p>
        ) : null}
      </GlassPanel>

      {!trenchesSupported ? (
        <NetworkUnavailableNotice
          title={`Trenches Unavailable on ${
            activeNetwork === "robinhood" ? "Robinhood Chain" : "Hyperliquid"
          }`}
          reason={unavailableReason("trenches")}
          suggestedNetwork="solana"
          suggestedLabel="Switch to Solana"
        />
      ) : (
        <TrenchesSection
          isAuthenticated={isAuthenticated}
          watchlistByCanonical={watchlistByCanonical}
          onSelectInstrument={setSelectedInstrument}
          onToggleWatchlist={(inst) => toggleWatchlistMutation.mutate(inst)}
        />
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
