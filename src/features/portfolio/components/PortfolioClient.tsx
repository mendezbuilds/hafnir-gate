"use client";

import {
  ArrowRight,
  Eye,
  EyeOff,
  Layers,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { TokenImage } from "@/components/brand/TokenImage";
import { NetworkUnavailableNotice } from "@/components/layout/NetworkUnavailableNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import { Badge, Button, GlassPanel, Sparkline } from "@/components/ui";
import { useGlobalNetwork } from "@/features/network/NetworkContext";
import {
  NETWORK_REGISTRY,
  resolveNetworkByWalletChainId,
} from "@/lib/networks/registry";
import type { DashboardOverviewData } from "@/lib/services/dashboard";

function shortenAddress(address: string): string {
  if (address.length <= 14) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function PortfolioClient({
  portfolio,
  marketData,
}: {
  portfolio: DashboardOverviewData["portfolio"];
  marketData: DashboardOverviewData["marketData"];
}) {
  const [hideBalances, setHideBalances] = useState(false);
  const { activeNetwork, definition, supports, unavailableReason } =
    useGlobalNetwork();

  const portfolioSupported = supports("portfolio_balances");
  const filteredWallets = portfolio.wallets.filter((w) => {
    if (activeNetwork === "solana") {
      return (
        w.chainFamily === "solana" &&
        resolveNetworkByWalletChainId("solana", w.chainId)?.id === "solana"
      );
    }
    if (activeNetwork === "robinhood") {
      return (
        w.chainFamily === "evm" &&
        w.chainId === NETWORK_REGISTRY.robinhood.walletChainId
      );
    }
    return true;
  });

  const filteredTokenHoldings =
    activeNetwork === "robinhood" ? [] : (portfolio.tokenHoldings ?? []);

  const scopedHasLiveUsd =
    filteredWallets.some((w) => w.usdValue !== null) ||
    filteredTokenHoldings.some((t) => t.usdValue !== null);
  const scopedUsd =
    activeNetwork === "all"
      ? portfolio.totalUsdValue
      : scopedHasLiveUsd
        ? filteredWallets.reduce((sum, w) => sum + (w.usdValue ?? 0), 0) +
          filteredTokenHoldings.reduce((sum, t) => sum + (t.usdValue ?? 0), 0)
        : null;

  const totalUsdLabel = hideBalances
    ? "••••••"
    : filteredWallets.length === 0
      ? "$0.00"
      : scopedUsd !== null
        ? `$${scopedUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
        : "Pricing Unavailable";

  const evmCount = filteredWallets.filter((w) => w.chainFamily === "evm").length;
  const solCount = filteredWallets.filter(
    (w) => w.chainFamily === "solana",
  ).length;

  return (
    <PageContainer className="gap-4">
      {!portfolioSupported ? (
        <NetworkUnavailableNotice
          title={`Spot Wallet Portfolio Unavailable on ${definition.displayName}`}
          reason={unavailableReason("portfolio_balances")}
          suggestedNetwork="all"
          suggestedLabel="Switch to All Markets"
        />
      ) : (
        <>
          {/* Command Center Split: Vault Net Worth (7 cols) + Telemetry & Quick Actions (5 cols) */}
          <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <GlassPanel
              variant="emerald"
              padding="none"
              className="relative flex min-h-[230px] flex-col justify-between overflow-hidden border border-[#19e6a2]/30 p-6 sm:p-7 xl:col-span-7"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 hidden w-full md:block md:w-[58%]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/images/hafnir/portfolio-vault.jpg"
                  alt=""
                  className="h-full w-full object-cover object-center opacity-80"
                />
                <div className="absolute inset-0 bg-gradient-to-r from-[#030709] via-[#030709]/75 to-transparent" />
              </div>

              <div className="relative z-10 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Badge variant="emerald" dot>
                    Non-Custodial Vault
                  </Badge>
                  <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#84fbe0]">
                    {definition.displayName}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setHideBalances((v) => !v)}
                  aria-label={hideBalances ? "Show balances" : "Hide balances"}
                  className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/[0.14] bg-[#04070a]/80 px-2.5 text-xs font-medium text-[#cfdce3] transition-colors hover:border-[#19e6a2]/40 hover:text-[#f4f8fa] cursor-pointer"
                >
                  {hideBalances ? (
                    <EyeOff className="h-3.5 w-3.5 text-[#84fbe0]" />
                  ) : (
                    <Eye className="h-3.5 w-3.5 text-[#84fbe0]" />
                  )}
                  <span>{hideBalances ? "Show" : "Hide"}</span>
                </button>
              </div>

              <div className="relative z-10 mt-5">
                <p className="text-xs font-medium text-[#96aab6]">
                  Net Portfolio Value
                </p>
                <p className="mt-1 font-mono text-4xl font-bold tracking-tight text-[#f4f8fa] tabular-nums">
                  {totalUsdLabel}
                </p>
                <p className="mt-1 text-xs text-[#96aab6]">
                  {marketData.status === "live"
                    ? `Valued live via ${marketData.providerName}`
                    : "Add COINGECKO_API_KEY for live USD valuation"}
                </p>
              </div>

              <div className="relative z-10 mt-4">
                <Sparkline
                  tone={filteredWallets.length > 0 ? "positive" : "neutral"}
                  height={44}
                />
              </div>
            </GlassPanel>

            <GlassPanel
              padding="lg"
              className="flex flex-col justify-between gap-4 xl:col-span-5"
            >
              <div className="grid grid-cols-2 gap-3">
                <GlassPanel variant="nested" padding="sm">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#96aab6]">
                    <Layers className="h-3.5 w-3.5 text-[#19e6a2]" />
                    <span>Verified Wallets</span>
                  </div>
                  <p className="mt-1.5 font-mono text-2xl font-bold text-[#f4f8fa] tabular-nums">
                    {filteredWallets.length}
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] text-[#5e727e]">
                    {evmCount} EVM · {solCount} SOL
                  </p>
                </GlassPanel>

                <GlassPanel variant="nested" padding="sm">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#96aab6]">
                    <ShieldCheck className="h-3.5 w-3.5 text-[#84fbe0]" />
                    <span>Price Feed</span>
                  </div>
                  <p className="mt-1.5 font-mono text-2xl font-bold text-[#f4f8fa]">
                    {marketData.status === "live" ? "Live" : "Offline"}
                  </p>
                  <p className="mt-0.5 truncate text-[10px] text-[#5e727e]">
                    {marketData.providerName ?? "Unconfigured"}
                  </p>
                </GlassPanel>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 border-t border-white/[0.07] pt-3">
                <Link href="/trade" className="flex-1">
                  <Button
                    variant="primary"
                    size="sm"
                    className="w-full"
                    rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
                  >
                    Open Terminal
                  </Button>
                </Link>
                <Link href="/trader" className="flex-1">
                  <Button variant="glass" size="sm" className="w-full">
                    Trader History
                  </Button>
                </Link>
              </div>
            </GlassPanel>
          </section>

          {/* Holdings Matrix */}
          <GlassPanel
            padding="none"
            className="overflow-hidden"
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/[0.07] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <Wallet className="h-4 w-4 text-[#19e6a2]" />
                <h3 className="text-sm font-semibold text-[#f4f8fa]">
                  Wallet Holdings ({definition.displayName})
                </h3>
              </div>
              <span className="font-mono text-xs text-[#5e727e]">
                {filteredWallets.length} linked
              </span>
            </div>

            {filteredWallets.length === 0 ? (
              <div className="p-6 text-sm text-[#96aab6]">
                No linked wallets match {definition.displayName}. Connect a
                wallet from the topbar or Settings to view balances.
              </div>
            ) : (
              <>
                {/* Mobile Wallet Holdings Cards (< md) */}
                <div className="flex flex-col divide-y divide-white/[0.06] md:hidden">
                  {filteredWallets.map((w) => (
                    <div
                      key={`m-${w.walletId}`}
                      className="flex flex-col gap-2.5 p-4"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <TokenImage src={null} alt={w.nativeSymbol} size="sm" />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-[#f4f8fa]">
                              {w.chainName} ({w.nativeSymbol})
                            </p>
                            <p className="text-[11px] capitalize text-[#5e727e]">
                              {w.chainFamily} · {w.walletProvider}
                            </p>
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono tabular-nums">
                          <p className="text-sm font-semibold text-[#f4f8fa]">
                            {hideBalances
                              ? "••••"
                              : w.balanceFormatted !== null
                                ? `${w.balanceFormatted} ${w.nativeSymbol}`
                                : "Unavailable"}
                          </p>
                          <p className="text-[11px] text-[#96aab6]">
                            {hideBalances
                              ? "••••"
                              : w.usdValue !== null
                                ? `$${w.usdValue.toLocaleString("en-US", {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  })}`
                                : "—"}
                          </p>
                        </div>
                      </div>
                      <p className="truncate font-mono text-[11px] text-[#8fa3ae]">
                        {shortenAddress(w.address)}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Tablet & Desktop Holdings Table (md+) */}
                <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.07] font-mono text-[10px] uppercase tracking-[0.14em] text-[#5e727e]">
                      <th className="px-5 py-3">Asset / Chain</th>
                      <th className="px-5 py-3">Wallet</th>
                      <th className="px-5 py-3 text-right">Balance</th>
                      <th className="px-5 py-3 text-right">USD Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {filteredWallets.map((w) => (
                      <tr
                        key={w.walletId}
                        className="transition-colors hover:bg-white/[0.025]"
                      >
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-3">
                            <TokenImage src={null} alt={w.nativeSymbol} size="sm" />
                            <div>
                              <p className="text-sm font-semibold text-[#f4f8fa]">
                                {w.chainName} ({w.nativeSymbol})
                              </p>
                              <p className="text-[11px] capitalize text-[#5e727e]">
                                {w.chainFamily}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 font-mono text-[#96aab6]">
                          {shortenAddress(w.address)} · {w.walletProvider}
                        </td>
                        <td className="px-5 py-3.5 text-right font-mono font-semibold text-[#f4f8fa] tabular-nums">
                          {hideBalances
                            ? "••••"
                            : w.balanceFormatted !== null
                              ? `${w.balanceFormatted} ${w.nativeSymbol}`
                              : "Unavailable"}
                        </td>
                        <td className="px-5 py-3.5 text-right font-mono text-[#96aab6] tabular-nums">
                          {hideBalances
                            ? "••••"
                            : w.usdValue !== null
                              ? `$${w.usdValue.toLocaleString("en-US", {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}`
                              : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </GlassPanel>

          {/* Solana Spot Token Holdings */}
          {filteredTokenHoldings.length > 0 ? (
            <GlassPanel padding="none" className="overflow-hidden">
              <div className="flex items-center justify-between gap-3 border-b border-white/[0.07] px-5 py-4">
                <div className="flex items-center gap-2.5">
                  <Layers className="h-4 w-4 text-[#19e6a2]" />
                  <h3 className="text-sm font-semibold text-[#f4f8fa]">
                    Solana Spot Token Holdings
                  </h3>
                </div>
                <span className="font-mono text-xs text-[#5e727e]">
                  {filteredTokenHoldings.length} tokens
                </span>
              </div>

              {/* Mobile Token Cards (< md) */}
              <div className="flex flex-col divide-y divide-white/[0.06] md:hidden">
                {filteredTokenHoldings.map((t) => (
                  <div
                    key={`m-tok-${t.walletAddress}-${t.mint}`}
                    className="flex flex-col gap-2 p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <TokenImage src={t.logoUrl} alt={t.symbol} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-[#f4f8fa]">
                            {t.symbol}
                          </p>
                          <p className="truncate text-[11px] text-[#5e727e]">
                            {t.name}
                          </p>
                        </div>
                      </div>
                      <div className="shrink-0 text-right font-mono tabular-nums">
                        <p className="text-sm font-semibold text-[#f4f8fa]">
                          {hideBalances ? "••••" : `${t.balanceFormatted} ${t.symbol}`}
                        </p>
                        <p className="text-[11px] text-[#96aab6]">
                          {hideBalances
                            ? "••••"
                            : t.usdValue !== null
                              ? `$${t.usdValue.toLocaleString("en-US", {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}`
                              : "—"}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-mono text-[#5e727e]">
                        {shortenAddress(t.walletAddress)}
                      </span>
                      <Link
                        href={`/trade?ecosystem=solana&token=${encodeURIComponent(t.mint)}`}
                        className="font-semibold text-[#84fbe0] hover:underline"
                      >
                        Trade →
                      </Link>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Token Table (md+) */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.07] font-mono text-[10px] uppercase tracking-[0.14em] text-[#5e727e]">
                      <th className="px-5 py-3">Token</th>
                      <th className="px-5 py-3">Wallet</th>
                      <th className="px-5 py-3 text-right">Balance</th>
                      <th className="px-5 py-3 text-right">USD Value</th>
                      <th className="px-5 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {filteredTokenHoldings.map((t) => (
                      <tr
                        key={`d-tok-${t.walletAddress}-${t.mint}`}
                        className="transition-colors hover:bg-white/[0.025]"
                      >
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-3">
                            <TokenImage src={t.logoUrl} alt={t.symbol} size="sm" />
                            <div>
                              <p className="text-sm font-semibold text-[#f4f8fa]">
                                {t.symbol}
                              </p>
                              <p className="text-[11px] text-[#5e727e]">
                                {t.name}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 font-mono text-[#96aab6]">
                          {shortenAddress(t.walletAddress)}
                        </td>
                        <td className="px-5 py-3.5 text-right font-mono font-semibold text-[#f4f8fa] tabular-nums">
                          {hideBalances ? "••••" : `${t.balanceFormatted} ${t.symbol}`}
                        </td>
                        <td className="px-5 py-3.5 text-right font-mono text-[#96aab6] tabular-nums">
                          {hideBalances
                            ? "••••"
                            : t.usdValue !== null
                              ? `$${t.usdValue.toLocaleString("en-US", {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}`
                              : "—"}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <Link
                            href={`/trade?ecosystem=solana&token=${encodeURIComponent(t.mint)}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#19e6a2]/35 bg-[#19e6a2]/12 px-2.5 py-1 font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/22"
                          >
                            Trade
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </GlassPanel>
          ) : null}
        </>
      )}
    </PageContainer>
  );
}
