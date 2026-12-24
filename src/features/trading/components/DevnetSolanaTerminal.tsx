"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { TokenImage } from "@/components/brand/TokenImage";
import {
  Badge,
  GlassPanel,
  SkeletonKpiRow,
  SkeletonTableRows,
} from "@/components/ui";
import {
  getSolscanAccountUrl,
  getSolscanTokenUrl,
  getSolscanTxUrl,
} from "@/lib/explorer";
import { formatUsdCompact, formatUsdPrice } from "@/lib/format-metrics";
import type { DevnetDbcPoolSnapshot } from "@/lib/services/launchpad/devnet-dbc-terminal";
import {
  DevnetDbcSwapPanel,
  type DevnetTokenOption,
} from "./DevnetDbcSwapPanel";

interface DevnetSolanaTerminalProps {
  initialTokenAddress?: string | null;
  onSelectToken?: (mintAddress: string) => void;
}

interface DevnetTerminalApiResponse {
  network: "solana-devnet";
  launch: {
    id: string;
    network: string;
    creatorWallet: string;
    launchMechanism: string;
    launchProvider: string;
    launchStatus: string;
    tokenMintAddress: string;
    tokenName: string;
    tokenSymbol: string;
    decimals: number;
    description: string | null;
    imageUrl: string | null;
    initialSupply: string;
    poolAddress: string | null;
    txSignature: string | null;
  };
  snapshot: DevnetDbcPoolSnapshot | null;
}

function shorten(addr: string): string {
  if (addr.length <= 14) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-6)}`;
}

export function DevnetSolanaTerminal({
  initialTokenAddress = null,
  onSelectToken,
}: DevnetSolanaTerminalProps) {
  const queryClient = useQueryClient();
  const [selectedMint, setSelectedMint] = useState<string | null>(
    initialTokenAddress,
  );
  const [prevInitialTokenAddress, setPrevInitialTokenAddress] =
    useState(initialTokenAddress);

  if (prevInitialTokenAddress !== initialTokenAddress) {
    setPrevInitialTokenAddress(initialTokenAddress);
    if (initialTokenAddress) {
      setSelectedMint(initialTokenAddress);
    }
  }

  const { data: listData, isLoading: loadingList } = useQuery<{
    tokens: DevnetTokenOption[];
  }>({
    queryKey: ["devnet-dbc-tokens"],
    queryFn: async () => {
      const res = await fetch("/api/trade/devnet-dbc/tokens");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as { tokens: DevnetTokenOption[] };
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  const tokens = useMemo(() => listData?.tokens ?? [], [listData?.tokens]);
  const requestedMintNotFound = useMemo(() => {
    if (!selectedMint || tokens.length === 0) return false;
    return !tokens.some((t) => t.tokenMintAddress === selectedMint);
  }, [selectedMint, tokens]);

  const activeToken = useMemo(() => {
    if (tokens.length === 0) return null;
    if (selectedMint) {
      return tokens.find((t) => t.tokenMintAddress === selectedMint) ?? null;
    }
    return tokens[0];
  }, [selectedMint, tokens]);

  const handleSelectToken = (mintAddress: string) => {
    setSelectedMint(mintAddress);
    onSelectToken?.(mintAddress);
  };

  const {
    data: terminalData,
    isLoading: loadingTerminal,
    isFetching: refreshingTerminal,
    refetch: refetchTerminal,
  } = useQuery<DevnetTerminalApiResponse>({
    queryKey: ["devnet-terminal", activeToken?.tokenMintAddress],
    queryFn: async () => {
      const res = await fetch(
        `/api/trade/devnet-dbc/terminal/${encodeURIComponent(activeToken!.tokenMintAddress)}`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as DevnetTerminalApiResponse;
    },
    enabled: Boolean(activeToken?.tokenMintAddress),
    staleTime: 10_000,
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });

  if (loadingList) {
    return (
      <div className="space-y-4">
        <SkeletonKpiRow count={3} />
        <GlassPanel padding="md">
          <SkeletonTableRows rows={4} />
        </GlassPanel>
      </div>
    );
  }

  if (tokens.length === 0) {
    return (
      <GlassPanel padding="lg" className="space-y-2 text-center">
        <p className="text-sm font-semibold text-[#f4f8fa]">
          No confirmed Solana Devnet launches found
        </p>
        <p className="text-xs text-[#8fa3ae]">
          Launch a token on Solana Devnet in Launchpad to trade it here.
        </p>
      </GlassPanel>
    );
  }

  if (requestedMintNotFound || !activeToken) {
    return (
      <GlassPanel padding="lg" className="space-y-4">
        <div className="space-y-1">
          <Badge variant="warning">Solana Devnet</Badge>
          <h2 className="text-base font-semibold text-[#f4f8fa]">
            Solana Devnet token not found
          </h2>
          <p className="font-mono text-xs text-[#8fa3ae]">
            No confirmed HAFNIR Devnet launch matches mint {selectedMint}.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {tokens.map((t) => (
            <button
              key={t.launchId}
              type="button"
              onClick={() => handleSelectToken(t.tokenMintAddress)}
              className="rounded-xl border border-[#19e6a2]/35 bg-[#19e6a2]/12 px-3 py-1.5 text-xs font-semibold text-[#19e6a2] hover:bg-[#19e6a2]/20 cursor-pointer"
            >
              Open {t.tokenSymbol} (Devnet)
            </button>
          ))}
        </div>
      </GlassPanel>
    );
  }

  const snap = terminalData?.snapshot ?? null;
  const poolAddr = snap?.poolAddress ?? activeToken.poolAddress;

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      {/* Left: Token Selector */}
      <div className="space-y-3 lg:col-span-3">
        <GlassPanel padding="sm" className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <span className="font-mono text-[10px] uppercase tracking-wider text-amber-300">
              Devnet Launches ({tokens.length})
            </span>
            <Badge variant="warning">Isolated</Badge>
          </div>
          <div className="space-y-1.5">
            {tokens.map((t) => {
              const isSelected =
                t.tokenMintAddress === activeToken.tokenMintAddress;
              return (
                <button
                  key={t.launchId}
                  type="button"
                  onClick={() => handleSelectToken(t.tokenMintAddress)}
                  className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${
                    isSelected
                      ? "border-[#19e6a2]/45 bg-[#19e6a2]/12"
                      : "border-white/[0.06] bg-white/[0.02] hover:border-white/[0.15]"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <TokenImage
                      src={t.imageUrl}
                      alt={t.tokenName}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[#f4f8fa]">
                        {t.tokenSymbol}
                      </p>
                      <p className="truncate text-[10px] text-[#8fa3ae]">
                        {t.tokenName}
                      </p>
                    </div>
                  </div>
                  <span className="font-mono text-[10px] text-[#8fa3ae]">
                    DBC
                  </span>
                </button>
              );
            })}
          </div>
        </GlassPanel>
      </div>

      {/* Center: Live On-Chain Pool & Token Info */}
      <div className="space-y-4 lg:col-span-5">
        <GlassPanel padding="md" className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <TokenImage
                src={activeToken.imageUrl}
                alt={activeToken.tokenName}
                size="md"
              />
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-bold text-[#f4f8fa]">
                    {activeToken.tokenName}
                  </h2>
                  <Badge variant="emerald">${activeToken.tokenSymbol}</Badge>
                  <Badge variant="warning">Solana Devnet</Badge>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#8fa3ae]">
                  <a
                    href={getSolscanTokenUrl(
                      activeToken.tokenMintAddress,
                      "solana-devnet",
                    )}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono hover:text-[#19e6a2]"
                  >
                    Mint: {shorten(activeToken.tokenMintAddress)}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  <span>·</span>
                  <Link
                    href={`/launchpad/tokens/solana-devnet/${encodeURIComponent(activeToken.tokenMintAddress)}`}
                    className="text-[#19e6a2] hover:underline"
                  >
                    Token Profile
                  </Link>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => refetchTerminal()}
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-[11px] text-[#9eb1bc] hover:text-[#f4f8fa] cursor-pointer"
            >
              <RefreshCw
                className={`h-3 w-3 ${refreshingTerminal ? "animate-spin" : ""}`}
              />
              Refresh
            </button>
          </div>

          {loadingTerminal && !snap ? (
            <div className="flex items-center gap-2 py-6 text-xs text-[#8fa3ae]">
              <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
              Reading live Devnet Meteora DBC state…
            </div>
          ) : (
            <>
              {/* Metrics Grid */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-white/[0.06] bg-black/25 p-3">
                  <p className="font-mono text-[10px] uppercase text-[#5e727e]">
                    Price
                  </p>
                  <p className="mt-1 font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
                    {formatUsdPrice(snap?.priceUsd ?? null)}
                  </p>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-black/25 p-3">
                  <p className="font-mono text-[10px] uppercase text-[#5e727e]">
                    Market Cap
                  </p>
                  <p className="mt-1 font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
                    {formatUsdCompact(snap?.marketCapUsd ?? null)}
                  </p>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-black/25 p-3">
                  <p className="font-mono text-[10px] uppercase text-[#5e727e]">
                    Pool Liquidity
                  </p>
                  <p className="mt-1 font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
                    {formatUsdCompact(snap?.liquidityUsd ?? null)}
                  </p>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-black/25 p-3">
                  <p className="font-mono text-[10px] uppercase text-[#5e727e]">
                    Total Supply
                  </p>
                  <p className="mt-1 font-mono text-sm font-semibold text-[#f4f8fa]">
                    {snap?.totalSupplyFormatted ??
                      Number(activeToken.initialSupply).toLocaleString("en-US")}
                  </p>
                  <p className="font-mono text-[10px] text-[#8fa3ae]">
                    {snap?.decimals ?? activeToken.decimals} decimals
                  </p>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-black/25 p-3">
                  <p className="font-mono text-[10px] uppercase text-[#5e727e]">
                    24h Volume
                  </p>
                  <p className="mt-1 font-mono text-sm font-semibold text-[#96aab6]">
                    Unavailable
                  </p>
                  <p className="font-mono text-[10px] text-[#5e727e]">
                    No Devnet indexer
                  </p>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-black/25 p-3">
                  <p className="font-mono text-[10px] uppercase text-[#5e727e]">
                    Authorities
                  </p>
                  <p className="mt-1 inline-flex items-center gap-1 font-mono text-xs font-semibold text-[#19e6a2]">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {snap
                      ? `${snap.mintAuthorityStatus} / ${snap.freezeAuthorityStatus}`
                      : "Verified"}
                  </p>
                  <p className="font-mono text-[10px] text-[#8fa3ae]">
                    Mint / Freeze
                  </p>
                </div>
              </div>

              {/* Bonding Curve Progress */}
              {snap && (
                <div className="space-y-2 rounded-xl border border-white/[0.08] bg-black/30 p-3.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#f4f8fa]">
                      Bonding Curve Progress
                    </span>
                    <span className="font-mono text-[#19e6a2]">
                      {snap.bondingCurveProgressPct.toFixed(2)}% (
                      {snap.quoteReserveSol.toFixed(4)} /{" "}
                      {snap.migrationQuoteThresholdSol} SOL)
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
                    <div
                      className="h-full rounded-full bg-[#19e6a2] transition-all"
                      style={{
                        width: `${Math.min(100, Math.max(2, snap.bondingCurveProgressPct))}%`,
                      }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8fa3ae]">
                    <span>
                      Base Reserve: {snap.baseReserveFormatted}{" "}
                      {activeToken.tokenSymbol}
                    </span>
                    {poolAddr && (
                      <a
                        href={getSolscanAccountUrl(poolAddr, "solana-devnet")}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[#19e6a2] hover:underline"
                      >
                        Pool: {shorten(poolAddr)}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              )}

              {/* Recent On-Chain Pool Activity */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#8fa3ae]">
                  Recent Devnet Pool Transactions
                </h3>
                {!snap || snap.recentSignatures.length === 0 ? (
                  <p className="text-xs text-[#7a8f9b]">
                    No pool transactions recorded yet.
                  </p>
                ) : (
                  <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                    {snap.recentSignatures.map((sig) => (
                      <div
                        key={sig.signature}
                        className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-[11px]"
                      >
                        <div className="flex items-center gap-2">
                          <Badge
                            variant={
                              sig.status === "confirmed" ? "emerald" : "warning"
                            }
                          >
                            {sig.status}
                          </Badge>
                          <span className="font-mono text-[#d7e2e8]">
                            {shorten(sig.signature)}
                          </span>
                        </div>
                        <a
                          href={getSolscanTxUrl(sig.signature, "solana-devnet")}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-[#19e6a2] hover:underline"
                        >
                          Solscan
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </GlassPanel>
      </div>

      {/* Right: Non-Custodial Devnet Buy/Sell */}
      <div className="lg:col-span-4">
        <DevnetDbcSwapPanel
          token={activeToken}
          poolAddress={poolAddr}
          isMigrated={snap?.isMigrated ?? false}
          onTradeConfirmed={() => {
            void queryClient.invalidateQueries({
              queryKey: ["devnet-terminal", activeToken.tokenMintAddress],
            });
          }}
        />
      </div>
    </div>
  );
}
