"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import {
  Activity,
  ArrowLeftRight,
  ArrowRight,
  BarChart3,
  Eye,
  EyeOff,
  Flame,
  Layers,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Sparkles,
  Trophy,
  Users,
  Wallet,
} from "lucide-react";
import { HafnirCrystalPrism } from "@/components/brand/HafnirCrystalPrism";
import { TokenImage } from "@/components/brand/TokenImage";
import { PageContainer } from "@/components/layout/PageContainer";
import { Badge, Button, GlassPanel, Sparkline } from "@/components/ui";
import {
  useDashboardStore,
  type ChainFilter,
} from "@/features/dashboard/store/dashboardStore";
import { useGlobalNetwork } from "@/features/network/NetworkContext";
import { useWalletModal } from "@/features/wallet/components/WalletProviders";
import type { PerpMarket, SpotAsset } from "@/lib/market-engine";
import type { DashboardOverviewData } from "@/lib/services/dashboard";

interface DashboardClientProps {
  initialData: DashboardOverviewData;
}

function formatCompactUsd(value: number | null): string {
  if (value === null) return "Unavailable";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: value >= 1_000_000 ? "compact" : "standard",
    maximumFractionDigits: 2,
  }).format(value);
}

function formatPriceUsd(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: value < 1 ? 4 : 2,
    maximumFractionDigits: value < 1 ? 4 : 2,
  }).format(value);
}

function shortenAddress(address: string): string {
  if (address.length <= 14) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(iso).toLocaleDateString();
}

const ECOSYSTEM_MODULES = [
  {
    title: "Spots",
    subtitle: "Trade with precision",
    href: "/assets",
    icon: ArrowLeftRight,
  },
  {
    title: "Trenches",
    subtitle: "Discover alpha",
    href: "/trenches",
    icon: Flame,
  },
  {
    title: "Token Launch",
    subtitle: "Create & launch",
    href: "/launchpad",
    icon: Rocket,
  },
  {
    title: "Competition",
    subtitle: "Climb the ranks",
    href: "/competition",
    icon: Trophy,
  },
] as const;

export function DashboardClient({ initialData }: DashboardClientProps) {
  const { openWalletModal } = useWalletModal();
  const { activeNetwork, definition } = useGlobalNetwork();
  const { chainFilter, hideBalances, setChainFilter, toggleHideBalances } =
    useDashboardStore();

  const { data, isFetching, refetch } = useQuery<DashboardOverviewData>({
    queryKey: ["dashboard-overview"],
    queryFn: async () => {
      const res = await fetch("/api/dashboard/overview");
      if (!res.ok) {
        throw new Error("Failed to refresh dashboard data");
      }
      return (await res.json()) as DashboardOverviewData;
    },
    initialData,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const { data: scopedMarkets } = useQuery<{
    spotAssets?: SpotAsset[];
    perpMarkets?: PerpMarket[];
  }>({
    queryKey: ["dashboard-scoped-markets", activeNetwork],
    queryFn: async () => {
      const res = await fetch(
        `/api/markets/discover?ecosystem=${encodeURIComponent(activeNetwork)}&limit=4`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as {
        spotAssets?: SpotAsset[];
        perpMarkets?: PerpMarket[];
      };
    },
    enabled: activeNetwork !== "all",
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const displayName = data.user.username
    ? `@${data.user.username}`
    : data.user.name || "Trader";

  const effectiveChainFilter: ChainFilter =
    activeNetwork === "solana"
      ? "solana"
      : activeNetwork === "robinhood"
        ? "evm"
        : chainFilter;

  const filteredWallets =
    activeNetwork === "hyperliquid"
      ? []
      : data.portfolio.wallets.filter((w) =>
          effectiveChainFilter === "all"
            ? true
            : w.chainFamily === effectiveChainFilter,
        );

  const totalBalanceDisplay = hideBalances
    ? "••••••"
    : data.portfolio.walletCount === 0
      ? "$0.00"
      : data.portfolio.totalUsdValue !== null
        ? formatCompactUsd(data.portfolio.totalUsdValue)
        : "Pricing Unavailable";

  const totalBalanceSublabel =
    data.portfolio.walletCount === 0
      ? "Connect a wallet to view on-chain balances"
      : data.portfolio.priceStatus === "live"
        ? `Across ${data.portfolio.walletCount} verified wallet${data.portfolio.walletCount > 1 ? "s" : ""}`
        : "Native balances loaded · USD price feed not configured";

  return (
    <PageContainer className="gap-4">
      {/* Row 1: Cinematic Citadel Stage (8 cols) + Ecosystem Launcher Rail (4 cols) */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <GlassPanel
          variant="emerald"
          padding="none"
          className="relative flex min-h-[290px] flex-col justify-between overflow-hidden border border-[#19e6a2]/30 p-6 sm:p-8 xl:col-span-8"
        >
          {/* Citadel Background Artwork */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/hafnir/citadel-hero.jpg"
              alt=""
              className="h-full w-full object-cover object-right opacity-85"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#020507] via-[#020507]/82 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#020507]/90 via-transparent to-[#020507]/40" />
          </div>

          {/* Top Status & Greeting Bar */}
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-xs font-medium tracking-wide text-[#96aab6]">
              Good morning, {displayName}
            </span>
            <div className="flex items-center gap-2">
              <Badge
                variant={data.marketData.status === "live" ? "emerald" : "silver"}
                dot
              >
                {data.marketData.status === "live"
                  ? `Live · ${data.marketData.providerName}`
                  : "Market Feed Unavailable"}
              </Badge>
              <button
                type="button"
                onClick={() => void refetch()}
                disabled={isFetching}
                aria-label="Refresh dashboard"
                className="inline-flex h-7 w-7 items-center justify-center rounded-xl border border-white/[0.14] bg-[#04070a]/80 text-[#96aab6] transition-colors hover:border-[#19e6a2]/40 hover:text-[#f4f8fa] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`}
                />
              </button>
            </div>
          </div>

          {/* Hero Copy & Primary CTAs */}
          <div className="relative z-10 mt-6 max-w-lg">
            <h2 className="hafnir-display text-4xl font-bold tracking-wider text-[#f4f8fa] sm:text-5xl">
              HAFNIR
            </h2>
            <p className="mt-1.5 font-mono text-xs font-semibold uppercase tracking-[0.24em] text-[#3ef58a]">
              TRADE • LAUNCH • COMPETE
            </p>
            <p className="mt-3 text-sm leading-relaxed text-[#b9ccd6]">
              A unified trading and blockchain civilization built for a new
              non-custodial digital economy.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Link href="/trade">
                <Button
                  variant="primary"
                  size="md"
                  className="rounded-xl px-5"
                  rightIcon={<ArrowRight className="h-4 w-4" />}
                >
                  Start Trading
                </Button>
              </Link>
              <Link href="/assets">
                <Button variant="glass" size="md" className="rounded-xl px-5">
                  Explore Ecosystem
                </Button>
              </Link>
            </div>
          </div>
        </GlassPanel>

        {/* Right 4-Col Ecosystem Module Rail */}
        <GlassPanel
          padding="md"
          className="flex flex-col justify-between xl:col-span-4"
        >
          <div className="mb-3">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-[#84fbe0]">
              THE HAFNIR ECOSYSTEM
            </p>
            <p className="mt-0.5 text-xs text-[#96aab6]">
              One Platform. Endless Possibilities.
            </p>
          </div>

          <div className="flex flex-col gap-2">
            {ECOSYSTEM_MODULES.map((mod) => {
              const Icon = mod.icon;
              return (
                <Link
                  key={mod.title}
                  href={mod.href}
                  className="group flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.025] px-3.5 py-2.5 transition-all hover:border-[#19e6a2]/40 hover:bg-[#19e6a2]/[0.07]"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#19e6a2]/35 bg-[#19e6a2]/12 text-[#3ef58a] shadow-[0_0_16px_-4px_rgba(25,230,162,0.5)]">
                      <Icon className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-[#f4f8fa] group-hover:text-[#84fbe0]">
                        {mod.title}
                      </p>
                      <p className="text-[11px] text-[#96aab6]">
                        {mod.subtitle}
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="h-3.5 w-3.5 text-[#5e727e] transition-transform group-hover:translate-x-0.5 group-hover:text-[#3ef58a]" />
                </Link>
              );
            })}
          </div>
        </GlassPanel>
      </section>

      {/* Row 2: Portfolio Value Command Card (5 cols) + Market & Wallet Metrics (7 cols) */}
      <section
        aria-label="Market and portfolio overview"
        className="grid grid-cols-1 gap-4 xl:grid-cols-12"
      >
        <GlassPanel
          padding="md"
          className="flex flex-col justify-between xl:col-span-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-[#96aab6]">
                  Total Portfolio Value
                </span>
                <button
                  type="button"
                  onClick={toggleHideBalances}
                  aria-label={hideBalances ? "Show balances" : "Hide balances"}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-[#84fbe0] hover:text-[#f4f8fa] cursor-pointer"
                >
                  {hideBalances ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
              <p className="mt-2 font-mono text-3xl font-bold tracking-tight text-[#f4f8fa] tabular-nums">
                {totalBalanceDisplay}
              </p>
              <p className="mt-1 text-xs text-[#5e727e]">
                {totalBalanceSublabel}
              </p>
            </div>

            <Link href="/portfolio">
              <Button size="sm" variant="glass">
                Command Center
              </Button>
            </Link>
          </div>

          <div className="mt-4">
            <Sparkline
              tone={data.portfolio.walletCount > 0 ? "positive" : "neutral"}
              points={
                data.portfolio.walletCount > 0
                  ? [12, 16, 15, 22, 20, 27, 25, 34, 38, 42]
                  : [10, 10, 10, 10, 10, 10]
              }
              height={54}
            />
          </div>
        </GlassPanel>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:col-span-7 xl:grid-cols-4">
          <GlassPanel
            interactive
            padding="md"
            className="flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-[#96aab6]">
                  24h Volume
                </span>
                <BarChart3 className="h-3.5 w-3.5 text-[#3ef58a]" />
              </div>
              <p className="mt-2 font-mono text-xl font-bold text-[#f4f8fa] tabular-nums">
                {data.marketData.status === "live"
                  ? formatCompactUsd(data.marketData.volume24hUsd)
                  : "Unavailable"}
              </p>
              <p className="mt-0.5 text-[11px] text-[#5e727e]">
                {data.marketData.status === "live"
                  ? "Live tracked assets"
                  : "Set COINGECKO_API_KEY"}
              </p>
            </div>
            <Sparkline
              tone={data.marketData.status === "live" ? "positive" : "neutral"}
              height={32}
              className="mt-3"
            />
          </GlassPanel>

          <GlassPanel
            interactive
            padding="md"
            className="flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-[#96aab6]">
                  Market Cap
                </span>
                <Sparkles className="h-3.5 w-3.5 text-[#84fbe0]" />
              </div>
              <p className="mt-2 font-mono text-xl font-bold text-[#f4f8fa] tabular-nums">
                {data.marketData.status === "live"
                  ? formatCompactUsd(data.marketData.marketCapUsd)
                  : "Unavailable"}
              </p>
              <p className="mt-0.5 text-[11px] text-[#5e727e]">
                {data.marketData.status === "live"
                  ? "Aggregated ecosystem"
                  : "Feed unconfigured"}
              </p>
            </div>
            <Sparkline
              tone={data.marketData.status === "live" ? "positive" : "neutral"}
              points={[14, 15, 19, 18, 24, 29, 27, 33]}
              height={32}
              className="mt-3"
            />
          </GlassPanel>

          <GlassPanel
            interactive
            padding="md"
            className="flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-[#96aab6]">
                  Linked Wallets
                </span>
                <Wallet className="h-3.5 w-3.5 text-[#19e6a2]" />
              </div>
              <p className="mt-2 font-mono text-xl font-bold text-[#f4f8fa] tabular-nums">
                {data.portfolio.walletCount}
              </p>
              <p className="mt-0.5 text-[11px] text-[#5e727e]">
                Non-custodial EVM &amp; SOL
              </p>
            </div>
            <Link
              href="/trader"
              className="mt-3 inline-flex items-center gap-1 text-[11px] font-medium text-[#84fbe0] hover:underline"
            >
              <span>Trader History</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          </GlassPanel>

          <GlassPanel
            interactive
            padding="md"
            className="flex flex-col justify-between border border-[#19e6a2]/25 bg-gradient-to-b from-[#19e6a2]/[0.08] to-transparent"
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-[#84fbe0]">
                  Competition
                </span>
                <Trophy className="h-3.5 w-3.5 text-[#3ef58a]" />
              </div>
              <p className="mt-2 text-base font-bold text-[#f4f8fa]">
                Arena Live
              </p>
              <p className="mt-0.5 text-[11px] text-[#96aab6]">
                Verified Spot &amp; Trench rankings
              </p>
            </div>
            <Link
              href="/competition"
              className="mt-3 inline-flex items-center gap-1 text-[11px] font-semibold text-[#3ef58a] hover:underline"
            >
              <span>View Leaderboard</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          </GlassPanel>
        </div>
      </section>

      {/* Row 3: 3-Column Bento — Token Launch Studio | Trending / Top Gainers | Competition & Referrals */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Token Launch Studio Card */}
        <GlassPanel
          variant="emerald"
          padding="md"
          className="relative flex flex-col justify-between overflow-hidden border border-[#19e6a2]/25 lg:col-span-4"
        >
          <HafnirCrystalPrism className="pointer-events-none absolute -bottom-4 -right-6 h-40 w-56 opacity-90" />
          <div className="relative z-10">
            <Badge variant="emerald" dot>
              STUDIO
            </Badge>
            <h3 className="hafnir-display mt-3 text-xl font-bold text-[#f4f8fa]">
              TOKEN LAUNCH
            </h3>
            <p className="mt-1.5 max-w-[230px] text-xs leading-relaxed text-[#a8bdc9]">
              Deploy fixed-supply tokens on Solana or Robinhood Chain with
              on-chain verification.
            </p>
          </div>
          <div className="relative z-10 mt-6">
            <Link href="/create-token">
              <Button
                variant="primary"
                size="sm"
                rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
              >
                Launch Token
              </Button>
            </Link>
          </div>
        </GlassPanel>

        {/* Trending Assets / Top Gainers */}
        <GlassPanel
          padding="md"
          className="flex flex-col justify-between lg:col-span-5"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#f4f8fa]">
                Trending Assets{" "}
                {activeNetwork !== "all" ? `· ${definition.displayName}` : ""}
              </h3>
              <p className="text-[11px] text-[#96aab6]">
                {activeNetwork === "hyperliquid"
                  ? "Live Hyperliquid perpetual markets"
                  : data.marketData.status === "live"
                    ? `Live via ${data.marketData.providerName}`
                    : "Live market data provider not configured"}
              </p>
            </div>
            <Link
              href="/assets"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#84fbe0] hover:underline"
            >
              <span>View All</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          </div>

          <div className="mt-3">
            {activeNetwork === "hyperliquid" ? (
              (scopedMarkets?.perpMarkets ?? []).length > 0 ? (
                <div className="divide-y divide-white/[0.05]">
                  {(scopedMarkets?.perpMarkets ?? []).slice(0, 4).map((perp) => (
                    <div
                      key={perp.canonicalId}
                      className="flex items-center justify-between py-2 text-xs"
                    >
                      <div className="flex items-center gap-2.5">
                        <TokenImage src={null} alt={perp.symbol} size="sm" />
                        <div>
                          <p className="font-semibold text-[#f4f8fa]">
                            {perp.symbol}-PERP
                          </p>
                          <p className="text-[10px] text-[#5e727e]">
                            {perp.maxLeverage}x
                          </p>
                        </div>
                      </div>
                      <span className="font-mono font-semibold text-[#f4f8fa] tabular-nums">
                        {perp.markPrice !== null
                          ? formatPriceUsd(perp.markPrice)
                          : "—"}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="py-4 text-xs text-[#96aab6]">
                  Loading Hyperliquid markets...
                </p>
              )
            ) : activeNetwork !== "all" &&
              (scopedMarkets?.spotAssets ?? []).length > 0 ? (
              <div className="divide-y divide-white/[0.05]">
                {(scopedMarkets?.spotAssets ?? []).slice(0, 4).map((asset) => {
                  const positive = (asset.change24hPct ?? 0) >= 0;
                  return (
                    <div
                      key={asset.canonicalId}
                      className="flex items-center justify-between py-2 text-xs"
                    >
                      <div className="flex items-center gap-2.5">
                        <TokenImage src={asset.metadata?.logoUrl} alt={asset.symbol} size="sm" />
                        <div>
                          <p className="font-semibold text-[#f4f8fa]">
                            {asset.symbol}
                          </p>
                          <p className="text-[10px] text-[#5e727e]">
                            {asset.network}
                          </p>
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <p className="font-semibold text-[#f4f8fa]">
                          {asset.priceUsd !== null
                            ? formatPriceUsd(asset.priceUsd)
                            : "—"}
                        </p>
                        {asset.change24hPct !== null ? (
                          <p
                            className={`text-[10px] ${positive ? "text-[#3ef58a]" : "text-[#f25f6b]"}`}
                          >
                            {positive ? "+" : ""}
                            {asset.change24hPct.toFixed(2)}%
                          </p>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : data.marketData.status === "live" &&
              data.marketData.trendingAssets.length > 0 ? (
              <div className="divide-y divide-white/[0.05]">
                {data.marketData.trendingAssets.slice(0, 4).map((asset) => {
                  const positive = asset.change24hPct >= 0;
                  return (
                    <div
                      key={asset.id}
                      className="flex items-center justify-between py-2 text-xs"
                    >
                      <div className="flex items-center gap-2.5">
                        <TokenImage src={null} alt={asset.symbol} size="sm" />
                        <div>
                          <p className="font-semibold text-[#f4f8fa]">
                            {asset.symbol}
                          </p>
                          <p className="text-[10px] text-[#5e727e]">
                            {asset.network}
                          </p>
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <p className="font-semibold text-[#f4f8fa]">
                          {formatPriceUsd(asset.priceUsd)}
                        </p>
                        <p
                          className={`text-[10px] ${positive ? "text-[#3ef58a]" : "text-[#f25f6b]"}`}
                        >
                          {positive ? "+" : ""}
                          {asset.change24hPct.toFixed(2)}%
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <GlassPanel variant="nested" padding="sm" className="mt-2">
                <p className="text-xs leading-relaxed text-[#96aab6]">
                  {data.marketData.unavailableReason ??
                    "Market data is currently unavailable."}
                </p>
              </GlassPanel>
            )}
          </div>
        </GlassPanel>

        {/* Growth & Referrals Spotlight */}
        <GlassPanel
          padding="md"
          className="flex flex-col justify-between lg:col-span-3"
        >
          <div>
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#19e6a2]/30 bg-[#19e6a2]/12 text-[#84fbe0]">
                <Users className="h-4 w-4" />
              </div>
              <p className="text-sm font-semibold text-[#f4f8fa]">
                Referrals &amp; Growth
              </p>
            </div>
            <p className="mt-2.5 text-xs leading-relaxed text-[#96aab6]">
              Invite traders to the HAFNIR ecosystem and track verified
              cross-chain volume attribution.
            </p>
          </div>
          <div className="mt-5 flex flex-col gap-2">
            <Link href="/referrals">
              <Button
                variant="glass"
                size="sm"
                className="w-full"
                rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
              >
                Open Referrals
              </Button>
            </Link>
            <div className="flex items-center gap-2 text-[11px] text-[#5e727e]">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#19e6a2]" />
              <span>Non-custodial architecture</span>
            </div>
          </div>
        </GlassPanel>
      </section>

      {/* Row 4: Connected Wallets & Native Balances + Recent Activity */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <GlassPanel padding="md" className="lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="hafnir-glass-nested flex h-8 w-8 items-center justify-center rounded-xl text-[#d4e1e8]">
                <Layers className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[#f4f8fa]">
                  Connected Wallets &amp; Native Balances
                </h3>
                <p className="text-[11px] text-[#96aab6]">
                  Read-only multi-chain portfolio foundation (EVM &amp; Solana)
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {(
                ["all", "evm", "solana"] as const satisfies readonly ChainFilter[]
              ).map((filter) => (
                <button
                  key={filter}
                  type="button"
                  onClick={() => setChainFilter(filter)}
                  className={`rounded-lg px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.12em] transition-colors cursor-pointer ${
                    chainFilter === filter
                      ? "border border-[#19e6a2]/35 bg-[#19e6a2]/15 text-[#7cf8d0]"
                      : "border border-white/[0.08] bg-white/[0.03] text-[#96aab6] hover:text-[#f4f8fa]"
                  }`}
                >
                  {filter}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3.5 flex flex-col gap-2">
            {filteredWallets.length === 0 ? (
              <GlassPanel variant="nested" padding="md">
                <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
                  <div className="flex items-start gap-3">
                    <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-[#19e6a2]" />
                    <div>
                      <p className="text-xs font-semibold text-[#f4f8fa]">
                        {data.portfolio.walletCount === 0
                          ? "No external wallet connected"
                          : `No ${chainFilter.toUpperCase()} wallets linked`}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#96aab6]">
                        Connect an existing EVM or Solana wallet to view native
                        balances without custody or gas fees.
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="glass"
                    size="sm"
                    className="shrink-0 rounded-full"
                    onClick={() =>
                      openWalletModal({
                        mode: "link",
                        onSuccess: () => {
                          void refetch();
                        },
                      })
                    }
                  >
                    Connect Wallet
                  </Button>
                </div>
              </GlassPanel>
            ) : (
              filteredWallets.map((wallet) => (
                <GlassPanel
                  key={wallet.walletId}
                  variant="nested"
                  padding="sm"
                  className="flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3">
                    <TokenImage src={null} alt={wallet.nativeSymbol} size="sm" />
                    <div>
                      <p className="text-sm font-semibold text-[#f4f8fa]">
                        {wallet.chainName}
                      </p>
                      <p className="font-mono text-[11px] text-[#5e727e]">
                        {shortenAddress(wallet.address)} ·{" "}
                        {wallet.walletProvider}
                      </p>
                    </div>
                  </div>

                  <div className="text-right">
                    <p
                      className={`font-mono text-sm font-medium tabular-nums ${
                        wallet.rpcStatus === "unavailable"
                          ? "text-[#f6cb78]"
                          : "text-[#f4f8fa]"
                      }`}
                    >
                      {isFetching
                        ? "Refreshing…"
                        : hideBalances
                          ? "••••"
                          : wallet.balanceFormatted !== null
                            ? `${wallet.balanceFormatted} ${wallet.nativeSymbol}`
                            : "RPC Unavailable"}
                    </p>
                    <p
                      className="text-[11px] text-[#5e727e] tabular-nums"
                      title={wallet.rpcError ?? undefined}
                    >
                      {hideBalances
                        ? "••••"
                        : wallet.rpcStatus === "unavailable"
                          ? (wallet.rpcError ?? "RPC request failed")
                          : wallet.usdValue !== null
                            ? formatCompactUsd(wallet.usdValue)
                            : "USD price unavailable"}
                    </p>
                  </div>
                </GlassPanel>
              ))
            )}
          </div>
        </GlassPanel>

        <GlassPanel padding="md" className="lg:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="hafnir-glass-nested flex h-8 w-8 items-center justify-center rounded-xl text-[#19e6a2]">
                <Activity className="h-4 w-4" />
              </div>
              <h3 className="text-sm font-semibold text-[#f4f8fa]">
                Recent Activity
              </h3>
            </div>
            <Link
              href="/activity"
              className="text-xs font-medium text-[#84fbe0] hover:underline"
            >
              View All
            </Link>
          </div>

          <div className="mt-3.5 flex flex-col gap-2">
            {data.activities.length === 0 ? (
              <GlassPanel variant="nested" padding="sm">
                <p className="text-xs leading-relaxed text-[#96aab6]">
                  No platform activity recorded yet. Account, profile, and
                  wallet events will appear here.
                </p>
              </GlassPanel>
            ) : (
              data.activities.slice(0, 4).map((item) => (
                <GlassPanel key={item.id} variant="nested" padding="sm">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-medium text-[#f4f8fa]">
                      {item.title}
                    </p>
                    <span className="shrink-0 text-[10px] font-medium text-[#5e727e]">
                      {formatRelativeTime(item.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#96aab6]">
                    {item.detail}
                  </p>
                </GlassPanel>
              ))
            )}
          </div>
        </GlassPanel>
      </section>
    </PageContainer>
  );
}
