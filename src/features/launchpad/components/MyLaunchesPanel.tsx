"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ExternalLink, Loader2, Rocket } from "lucide-react";
import Link from "next/link";
import { TokenImage } from "@/components/brand/TokenImage";
import { Badge, GlassPanel } from "@/components/ui";
import type { NativeLaunchRecord } from "@/lib/services/launchpad/types";

interface MyLaunchesResponse {
  launches: NativeLaunchRecord[];
}

function statusBadgeVariant(status: string) {
  if (status === "confirmed" || status === "graduated") return "emerald";
  if (status === "failed") return "negative";
  if (status === "awaiting_signature" || status === "submitted")
    return "warning";
  return "neutral";
}

function formatLaunchTime(iso: string | null): string {
  if (!iso) return "Pending";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Pending";
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function explorerTxUrl(network: string, txHash: string): string {
  if (network === "robinhood") {
    return `https://robinhoodchain.blockscout.com/tx/${txHash}`;
  }
  return `https://explorer.solana.com/tx/${txHash}${
    network === "solana-devnet" ? "?cluster=devnet" : ""
  }`;
}

export function resolveLaunchMarketDestination(
  launch: Pick<
    NativeLaunchRecord,
    | "network"
    | "tokenMintAddress"
    | "launchProvider"
    | "launchMechanism"
    | "launchStatus"
  >,
): { href: string; label: "View in Spots" | "View in Trenches" } | null {
  if (
    launch.launchStatus === "draft" ||
    launch.launchStatus === "awaiting_signature" ||
    launch.launchStatus === "failed"
  ) {
    return null;
  }

  const isMainnet =
    launch.network === "solana" || launch.network === "robinhood";
  const isGraduatedOrInstant =
    launch.launchStatus === "graduated" ||
    (launch.launchStatus === "confirmed" &&
      (launch.launchProvider === "meteora_damm_v2" ||
        launch.launchProvider === "raydium_cpmm" ||
        launch.launchProvider === "uniswap_v3"));

  if (isMainnet && isGraduatedOrInstant) {
    return {
      href: `/assets?q=${encodeURIComponent(launch.tokenMintAddress)}`,
      label: "View in Spots",
    };
  }

  const isBondingCurve =
    launch.launchProvider === "meteora_dbc" ||
    launch.launchMechanism === "bonding_curve";
  if (
    isBondingCurve &&
    launch.launchStatus !== "graduated" &&
    (launch.network === "solana" || launch.network === "solana-devnet")
  ) {
    return {
      href: "/trenches",
      label: "View in Trenches",
    };
  }

  return null;
}

export function MyLaunchesPanel({
  onSelectCreate,
}: {
  onSelectCreate?: () => void;
}) {
  const { data, isLoading, error } = useQuery<MyLaunchesResponse>({
    queryKey: ["my-launches"],
    queryFn: async () => {
      const res = await fetch("/api/launchpad/my-launches");
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      return (await res.json()) as MyLaunchesResponse;
    },
    staleTime: 15_000,
  });

  if (isLoading) {
    return (
      <GlassPanel
        padding="lg"
        className="flex items-center gap-2 text-xs text-[#96aab6]"
      >
        <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
        <span>Loading your HAFNIR launches...</span>
      </GlassPanel>
    );
  }

  if (error) {
    return (
      <GlassPanel padding="lg" className="flex flex-col gap-3">
        <p className="text-xs text-[#96aab6]">
          {error instanceof Error
            ? error.message
            : "Sign in to view your token launches."}
        </p>
      </GlassPanel>
    );
  }

  const launches = data?.launches ?? [];
  if (launches.length === 0) {
    return (
      <GlassPanel padding="lg" className="flex flex-col items-start gap-3">
        <p className="text-sm font-semibold text-[#f4f8fa]">
          No HAFNIR launches yet
        </p>
        <p className="text-xs text-[#8fa3ae]">
          Your connected wallet has not created any tokens on HAFNIR yet. Launch
          an immutable fixed-supply meme token on Robinhood Chain (4663) or
          Solana to track deployment and pool verification here.
        </p>
        <Link
          href="/create-token"
          onClick={onSelectCreate}
          className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#19e6a2]/40 bg-[#19e6a2]/16 px-4 py-2 text-xs font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/22"
        >
          <Rocket className="h-3.5 w-3.5" />
          Create Token
        </Link>
      </GlassPanel>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {launches.map((launch) => {
        const destination = resolveLaunchMarketDestination(launch);
        const isConfirmed =
          launch.launchStatus === "confirmed" ||
          launch.launchStatus === "graduated";
        const profileHref = `/launchpad/tokens/${launch.network}/${encodeURIComponent(launch.tokenMintAddress)}`;

        return (
          <GlassPanel
            key={launch.id}
            padding="md"
            className="flex flex-col justify-between gap-4"
          >
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-3">
                  <TokenImage
                    src={
                      launch.imageUrl?.startsWith("data:image/")
                        ? launch.metadataUri.replace("/metadata/", "/image/")
                        : launch.imageUrl
                    }
                    alt={launch.tokenName}
                    size="md"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[#f4f8fa]">
                      {launch.tokenName}{" "}
                      <span className="font-mono text-xs text-[#84fbe0]">
                        ${launch.tokenSymbol}
                      </span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#8fa3ae]">
                      {launch.launchProvider === "uniswap_v3"
                        ? "Uniswap v3 · Instant Pool"
                        : launch.launchProvider === "meteora_damm_v2"
                          ? "Meteora DAMM v2 · Instant Pool"
                          : launch.launchProvider === "raydium_cpmm"
                            ? "Raydium CPMM · Instant Pool"
                            : "Meteora DBC · Bonding Curve"}{" "}
                      · {launch.network === "robinhood" ? "Robinhood (4663)" : launch.network}
                    </p>
                  </div>
                </div>
                <Badge variant={statusBadgeVariant(launch.launchStatus)}>
                  {launch.launchStatus}
                </Badge>
              </div>

              <div className="grid grid-cols-2 gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3 text-[11px]">
                <div>
                  <p className="text-[#5e727e]">Contract / Mint</p>
                  <p className="font-mono text-[#d7e2e8]">
                    {launch.tokenMintAddress.slice(0, 6)}...
                    {launch.tokenMintAddress.slice(-6)}
                  </p>
                </div>
                <div>
                  <p className="text-[#5e727e]">Initial Liquidity</p>
                  <p className="font-mono text-[#d7e2e8]">
                    {launch.initialLiquidity
                      ? `${launch.initialLiquidity} ${launch.quoteSymbol ?? "ETH"}`
                      : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[#5e727e]">Launch Time</p>
                  <p className="text-[#d7e2e8]">
                    {formatLaunchTime(launch.confirmedAt ?? launch.createdAt)}
                  </p>
                </div>
                <div>
                  <p className="text-[#5e727e]">Creation Fee</p>
                  <p className="font-mono text-[#d7e2e8]">
                    {launch.feeStatus === "paid" || Boolean(launch.creationFeeTxHash)
                      ? `$${launch.creationFeeUsdAmount ?? "1.00"} Paid`
                      : launch.feeStatus === "recovery_required"
                        ? `$${launch.creationFeeUsdAmount ?? "1.00"} Paid (Recovery)`
                        : launch.feeStatus === "refunded"
                          ? "Refunded"
                          : `Unpaid (${launch.feeStatus ?? launch.launchStatus})`}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3 text-xs">
              {isConfirmed && (
                <Link
                  href={profileHref}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#19e6a2]/40 bg-[#19e6a2]/14 px-2.5 py-1 text-[11px] font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/20"
                >
                  Token Profile
                  <ArrowUpRight className="h-3 w-3" />
                </Link>
              )}

              {launch.txSignature && (
                <a
                  href={explorerTxUrl(launch.network, launch.txSignature)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-[#d7e2e8] hover:border-[#19e6a2]/30"
                >
                  Pool Tx
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}

              {launch.setupTxSignature && (
                <a
                  href={explorerTxUrl(launch.network, launch.setupTxSignature)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-[#d7e2e8] hover:border-[#19e6a2]/30"
                >
                  Deploy Tx
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}

              {launch.creationFeeTxHash && (
                <a
                  href={explorerTxUrl(launch.network, launch.creationFeeTxHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-[#d7e2e8] hover:border-[#19e6a2]/30"
                >
                  $1 Fee Tx
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}

              {destination && (
                <Link
                  href={destination.href}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#8fd3ff]/30 bg-[#8fd3ff]/10 px-2.5 py-1 text-[11px] font-medium text-[#8fd3ff]"
                >
                  {destination.label}
                </Link>
              )}
            </div>
          </GlassPanel>
        );
      })}
    </div>
  );
}
