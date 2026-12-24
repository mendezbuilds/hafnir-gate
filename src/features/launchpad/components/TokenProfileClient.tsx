"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Globe,
  Lock,
  MessageCircle,
  Send,
  ShieldCheck,
  Loader2,
} from "lucide-react";
import Link from "next/link";
import { TokenImage } from "@/components/brand/TokenImage";
import { PageContainer } from "@/components/layout/PageContainer";
import { Badge, KpiCard } from "@/components/ui";
import { OhlcCandlestickChart } from "@/features/markets/components/OhlcCandlestickChart";
import {
  getExplorerAddressUrl,
  getExplorerTokenUrl,
  getExplorerTxUrl,
} from "@/lib/explorer";
import { formatUsdCompact, formatUsdPrice } from "@/lib/format-metrics";
import type { PublicTokenProfileData } from "@/lib/services/launchpad/discovery";
import { LaunchpadNavBar } from "./LaunchpadNavBar";

function formatUsd(v: number | null): string {
  return formatUsdCompact(v);
}

function shortenAddress(address: string): string {
  if (address.length <= 16) return address;
  return `${address.slice(0, 8)}…${address.slice(-6)}`;
}

function explorerAddressUrl(network: string, address: string): string {
  return getExplorerAddressUrl(network, address);
}

function explorerTokenUrl(network: string, address: string): string {
  return getExplorerTokenUrl(network, address);
}

function explorerTxUrl(network: string, txHash: string): string {
  return getExplorerTxUrl(network, txHash);
}

export function TokenProfileClient({
  network,
  address,
}: {
  network: "robinhood" | "solana" | "solana-devnet";
  address: string;
}) {
  const { data, isLoading, error } = useQuery<PublicTokenProfileData>({
    queryKey: ["launchpad-token-profile", network, address],
    queryFn: async () => {
      const res = await fetch(
        `/api/launchpad/tokens/${network}/${encodeURIComponent(address)}`,
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      return (await res.json()) as PublicTokenProfileData;
    },
    staleTime: 20_000,
  });

  if (isLoading) {
    return (
      <PageContainer>
        <div className="hafnir-launchpad-panel flex items-center justify-center gap-2 rounded-2xl px-6 py-16 text-sm text-[#96aab6]">
          <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
          <span>Loading token profile...</span>
        </div>
      </PageContainer>
    );
  }

  if (error || !data) {
    return (
      <PageContainer className="space-y-4">
        <LaunchpadNavBar />
        <div className="hafnir-launchpad-panel space-y-3 rounded-2xl px-6 py-12 text-center">
          <p className="text-base font-semibold text-[#f4f8fa]">
            HAFNIR Token Profile Not Found
          </p>
          <p className="text-xs text-[#8fa3ae]">
            {error instanceof Error
              ? error.message
              : "This token was not launched through HAFNIR's first-party infrastructure."}
          </p>
          <Link
            href="/launchpad"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#19e6a2] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Launchpad Discover
          </Link>
        </div>
      </PageContainer>
    );
  }

  const { launch, market, pool, verification } = data;
  const launchDate = new Date(launch.confirmedAt ?? launch.createdAt).toLocaleString(
    "en-US",
    {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    },
  );

  const txEvents = [
    launch.creationFeeTxHash
      ? {
          label: "Creation Fee ($1.00)",
          hash: launch.creationFeeTxHash,
          detail: "Verified on-chain transfer to HAFNIR Treasury",
        }
      : null,
    launch.setupTxSignature
      ? {
          label: "ERC-20 Deployment",
          hash: launch.setupTxSignature,
          detail: "Immutable fixed-supply contract deployed",
        }
      : null,
    launch.txSignature
      ? {
          label: "Instant Pool Initialization",
          hash: launch.txSignature,
          detail: `Initial liquidity: ${launch.initialLiquidity ?? "—"} ${launch.quoteSymbol ?? "ETH"}`,
        }
      : null,
    launch.initialBuyTxSignature
      ? {
          label: "Creator Initial Buy",
          hash: launch.initialBuyTxSignature,
          detail: `${launch.initialBuyAmount ?? "—"} ${launch.quoteSymbol ?? "ETH"} via HAFNIR Fee Router`,
        }
      : null,
  ].filter(Boolean) as Array<{ label: string; hash: string; detail: string }>;

  return (
    <PageContainer className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/launchpad"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9eb1bd] hover:text-[#f4f8fa]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Launchpad
        </Link>
        <LaunchpadNavBar />
      </div>

      {/* Token Header */}
      <div className="hafnir-launchpad-hero rounded-2xl p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex items-start gap-4">
            <TokenImage
              src={launch.imageUrl}
              alt={launch.tokenName}
              size="lg"
            />
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="hafnir-display text-2xl font-bold text-[#f4f8fa]">
                  {launch.tokenName}
                </h1>
                <span className="rounded-lg bg-white/[0.08] px-2 py-0.5 font-mono text-xs font-semibold text-[#19e6a2]">
                  ${launch.tokenSymbol}
                </span>
                <Badge variant={network === "robinhood" ? "emerald" : network === "solana-devnet" ? "warning" : "silver"}>
                  {network === "robinhood"
                    ? "Robinhood Chain (4663)"
                    : network === "solana-devnet"
                      ? "Solana Devnet"
                      : "Solana"}
                </Badge>
                <Badge variant="neutral">{launch.category}</Badge>
              </div>

              {launch.description && (
                <p className="max-w-2xl text-sm leading-relaxed text-[#a8bac5]">
                  {launch.description}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-[#8fa3ae]">
                <a
                  href={explorerTokenUrl(network, launch.tokenMintAddress)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[#d7e2e8] hover:text-[#19e6a2]"
                >
                  Contract: {shortenAddress(launch.tokenMintAddress)}
                  <ExternalLink className="h-3 w-3" />
                </a>
                <span>·</span>
                <a
                  href={explorerAddressUrl(network, launch.creatorWallet)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono hover:text-[#19e6a2]"
                >
                  Creator: {shortenAddress(launch.creatorWallet)}
                  <ExternalLink className="h-3 w-3" />
                </a>
                <span>·</span>
                <span>Launched {launchDate}</span>
              </div>
            </div>
          </div>

          {/* Social Links */}
          <div className="flex flex-wrap items-center gap-2">
            {launch.websiteUrl && (
              <a
                href={launch.websiteUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.03] px-3 py-1.5 text-xs text-[#d7e2e8] hover:border-[#19e6a2]/40"
              >
                <Globe className="h-3.5 w-3.5" />
                Website
              </a>
            )}
            {launch.xUrl && (
              <a
                href={launch.xUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.03] px-3 py-1.5 text-xs text-[#d7e2e8] hover:border-[#19e6a2]/40"
              >
                X / Twitter
              </a>
            )}
            {launch.telegramUrl && (
              <a
                href={launch.telegramUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.03] px-3 py-1.5 text-xs text-[#d7e2e8] hover:border-[#19e6a2]/40"
              >
                <Send className="h-3.5 w-3.5" />
                Telegram
              </a>
            )}
            {launch.discordUrl && (
              <a
                href={launch.discordUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.03] px-3 py-1.5 text-xs text-[#d7e2e8] hover:border-[#19e6a2]/40"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                Discord
              </a>
            )}
          </div>
        </div>
      </div>

      {/* Market KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label="Price"
          value={
            market.priceUsd !== null
              ? formatUsdPrice(market.priceUsd)
              : market.priceEth !== null
                ? `${market.priceEth.toExponential(3)} ETH`
                : "Unavailable"
          }
          sublabel={
            market.priceEth !== null
              ? `${market.priceEth.toExponential(4)} ETH`
              : "Awaiting market feed"
          }
        />
        <KpiCard
          label="Market Cap"
          value={formatUsd(market.marketCapUsd)}
          sublabel={`Supply: ${Number(launch.initialSupply).toLocaleString("en-US")}`}
        />
        <KpiCard
          label="Pool Liquidity"
          value={
            market.liquidityUsd !== null
              ? formatUsd(market.liquidityUsd)
              : launch.initialLiquidity
                ? `${launch.initialLiquidity} ${launch.quoteSymbol ?? "ETH"}`
                : "Unavailable"
          }
          sublabel={
            pool.wethBalanceFormatted
              ? `${Number(pool.wethBalanceFormatted).toFixed(4)} WETH in pool`
              : `Initial: ${launch.initialLiquidity ?? "—"} ${launch.quoteSymbol ?? "ETH"}`
          }
        />
        <KpiCard
          label="24h Volume"
          value={formatUsd(market.volume24hUsd)}
          sublabel="External indexer volume"
        />
      </div>

      {/* Main Content Grid: Chart + Trading/Verification */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {/* Price Chart */}
          <div className="hafnir-launchpad-panel space-y-3 rounded-2xl p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#f4f8fa]">
                Price Chart
              </h2>
              {pool.poolAddress && (
                <span className="font-mono text-[11px] text-[#7a8f9b]">
                  Pool: {shortenAddress(pool.poolAddress)}
                </span>
              )}
            </div>
            {network === "solana-devnet" ? (
              <div className="hafnir-launchpad-well rounded-xl p-6 text-center text-xs text-[#8fa3ae]">
                OHLCV candlestick indexing is unavailable on Solana Devnet. Use the{" "}
                <Link
                  href={`/trade?ecosystem=solana&network=solana-devnet&token=${encodeURIComponent(launch.tokenMintAddress)}`}
                  className="text-[#19e6a2] underline"
                >
                  Devnet Trading Terminal
                </Link>{" "}
                to view live bonding curve reserves and execute Devnet swaps.
              </div>
            ) : pool.poolAddress ? (
              <OhlcCandlestickChart
                kind="spot"
                networkOrVenue={network}
                assetOrPool={pool.poolAddress}
                label={launch.tokenSymbol}
              />
            ) : (
              <div className="hafnir-launchpad-well rounded-xl p-8 text-center text-xs text-[#8fa3ae]">
                Pool address unavailable for chart rendering.
              </div>
            )}
          </div>

          {/* Recent Launch Transactions */}
          <div className="hafnir-launchpad-panel space-y-4 rounded-2xl p-6">
            <h2 className="text-sm font-semibold text-[#f4f8fa]">
              Verified Launch Transactions
            </h2>
            {txEvents.length === 0 ? (
              <p className="text-xs text-[#8fa3ae]">
                No verified launch transactions recorded yet.
              </p>
            ) : (
              <div className="space-y-2.5">
                {txEvents.map((ev) => (
                  <div
                    key={ev.hash}
                    className="hafnir-launchpad-well flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-medium text-[#f4f8fa]">{ev.label}</p>
                      <p className="text-[11px] text-[#8fa3ae]">{ev.detail}</p>
                    </div>
                    <a
                      href={explorerTxUrl(network, ev.hash)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-[11px] text-[#19e6a2] hover:underline"
                    >
                      {shortenAddress(ev.hash)}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Trading Status + Immutable Supply Verification */}
        <div className="space-y-6">
          {/* Buy / Sell Interface (Disabled until public trading activation) */}
          <div className="hafnir-launchpad-panel space-y-3 rounded-2xl p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#f4f8fa]">
                Trade {launch.tokenSymbol}
              </h2>
              <Badge variant={market.publicTradingEnabled ? "emerald" : "warning"}>
                {market.publicTradingEnabled ? "Live" : "Pending Activation"}
              </Badge>
            </div>
            {market.publicTradingEnabled ? (
              <Link
                href={`/trade?ecosystem=${network === "robinhood" ? "robinhood" : "solana"}&network=${network}&token=${encodeURIComponent(launch.tokenMintAddress)}`}
                className="block rounded-xl border border-[#19e6a2]/40 bg-[#19e6a2]/15 px-4 py-2.5 text-center text-xs font-semibold text-[#19e6a2]"
              >
                Open in Trading Terminal
              </Link>
            ) : (
              <div className="rounded-xl border border-amber-400/20 bg-amber-500/5 p-3.5 text-xs leading-relaxed text-[#c9d4dc]">
                <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-amber-300">
                  <Lock className="h-3.5 w-3.5" />
                  Public Trading Pending Activation
                </div>
                <p className="text-[11px] text-[#96aab6]">
                  Pool initialization and liquidity are verified on-chain.
                  Public Buy/Sell execution on HAFNIR will be enabled when
                  Solana and Robinhood Chain trading are activated together.
                </p>
              </div>
            )}
          </div>

          {/* Immutable Supply Verification */}
          <div className="hafnir-launchpad-panel space-y-3 rounded-2xl p-6">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#19e6a2]" />
              <h2 className="text-sm font-semibold text-[#f4f8fa]">
                Immutable Supply &amp; Pool Verification
              </h2>
            </div>

            <div className="space-y-2 text-xs">
              <div className="hafnir-launchpad-well flex items-center justify-between rounded-lg px-3 py-2">
                <span className="text-[#8fa3ae]">Supply Guarantee</span>
                <span className="inline-flex items-center gap-1 font-medium text-[#19e6a2]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {launch.authoritiesRevoked ? "Immutable Fixed Supply" : "Standard"}
                </span>
              </div>
              <div className="hafnir-launchpad-well flex items-center justify-between rounded-lg px-3 py-2">
                <span className="text-[#8fa3ae]">Total Supply</span>
                <span className="font-mono text-[#e4edf2]">
                  {Number(launch.initialSupply).toLocaleString("en-US")} (
                  {launch.decimals} dec)
                </span>
              </div>
              <div className="hafnir-launchpad-well flex items-center justify-between rounded-lg px-3 py-2">
                <span className="text-[#8fa3ae]">Initial Liquidity</span>
                <span className="font-mono text-[#e4edf2]">
                  {launch.initialLiquidity
                    ? `${launch.initialLiquidity} ${launch.quoteSymbol ?? "ETH"}`
                    : "—"}
                </span>
              </div>
              {launch.initialBuyAmount && Number(launch.initialBuyAmount) > 0 && (
                <div className="hafnir-launchpad-well flex items-center justify-between rounded-lg px-3 py-2">
                  <span className="text-[#8fa3ae]">Creator Initial Buy</span>
                  <span className="font-mono text-[#e4edf2]">
                    {launch.initialBuyAmount} {launch.quoteSymbol ?? "ETH"}
                  </span>
                </div>
              )}
              {verification && (
                <div className="hafnir-launchpad-well flex items-center justify-between rounded-lg px-3 py-2">
                  <span className="text-[#8fa3ae]">Pool Verification</span>
                  <Badge
                    variant={
                      verification.poolQualityStatus === "valid"
                        ? "emerald"
                        : "neutral"
                    }
                  >
                    {verification.poolQualityStatus ?? verification.verificationStatus}
                  </Badge>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </PageContainer>
  );
}
