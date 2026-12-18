"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Coins,
  Compass,
  Flame,
  Loader2,
  PlusCircle,
  Rocket,
  Search,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { HafnirCrystalPrism } from "@/components/brand/HafnirCrystalPrism";
import { TokenImage } from "@/components/brand/TokenImage";
import { PageContainer } from "@/components/layout/PageContainer";
import {
  Badge,
  Button,
  GlassPanel,
  Input,
  KpiCard,
} from "@/components/ui";
import { OhlcCandlestickChart } from "@/features/markets/components/OhlcCandlestickChart";
import { useGlobalNetwork } from "@/features/network/NetworkContext";
import type { DexPool } from "@/lib/market-engine";
import type { LaunchpadDiscoveryItem } from "@/lib/services/launchpad/discovery";
import { TOKEN_CATEGORIES } from "@/lib/services/launchpad/types";
import { LaunchpadNavBar } from "./LaunchpadNavBar";
import { MyLaunchesPanel } from "./MyLaunchesPanel";

interface LaunchpadDiscoverResponse {
  page: number;
  limit: number;
  total: number;
  stats: {
    totalLaunches: number;
    robinhoodLaunches: number;
    totalLiquidityUsd: number | null;
  };
  items: LaunchpadDiscoveryItem[];
}

interface AssetInspectResponse {
  network: "robinhood" | "solana";
  address: string;
  pools: DexPool[];
  primaryPool: DexPool | null;
  rpcDetails?: {
    name: string;
    symbol: string;
    decimals: number;
    totalSupplyFormatted: string;
  } | null;
}

function formatUsd(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "Unavailable";
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) {
    return `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  }
  return `$${v.toLocaleString("en-US", {
    minimumFractionDigits: v < 1 ? 4 : 2,
    maximumFractionDigits: v < 0.01 ? 6 : 4,
  })}`;
}

function shortenAddress(address: string): string {
  if (address.length <= 14) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function networkLabel(network: string): string {
  return network === "robinhood" ? "Robinhood Chain (4663)" : "Solana";
}

function LaunchCard({ item }: { item: LaunchpadDiscoveryItem }) {
  const profileHref = `/launchpad/tokens/${item.network}/${encodeURIComponent(item.tokenMintAddress)}`;

  return (
    <Link
      href={profileHref}
      className="group flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#0c1218]/80 p-4 transition-all hover:border-[#19e6a2]/35 hover:bg-[#101820]/90"
    >
      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <TokenImage
              src={item.imageUrl}
              alt={item.tokenName}
              size="md"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <p className="truncate text-sm font-semibold text-[#f4f8fa] group-hover:text-[#19e6a2]">
                  {item.tokenName}
                </p>
                <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-[#b4c6d0]">
                  ${item.tokenSymbol}
                </span>
              </div>
              <p className="mt-0.5 font-mono text-[11px] text-[#7a8f9b]">
                {shortenAddress(item.tokenMintAddress)}
              </p>
            </div>
          </div>

          <Badge
            variant={item.network === "robinhood" ? "emerald" : "silver"}
            className="shrink-0 text-[10px]"
          >
            {item.network === "robinhood" ? "RH 4663" : "SOL"}
          </Badge>
        </div>

        {item.description && (
          <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-[#92a6b3]">
            {item.description}
          </p>
        )}
      </div>

      <div className="mt-4 space-y-2.5 border-t border-white/[0.06] pt-3">
        <div className="grid grid-cols-3 gap-2 text-[11px]">
          <div>
            <p className="text-[#728794]">Price</p>
            <p className="font-mono font-medium text-[#e4edf2]">
              {item.priceUsd !== null ? formatUsd(item.priceUsd) : "Pending"}
            </p>
          </div>
          <div>
            <p className="text-[#728794]">Liquidity</p>
            <p className="font-mono font-medium text-[#e4edf2]">
              {item.liquidityUsd !== null
                ? formatUsd(item.liquidityUsd)
                : item.initialLiquidity
                  ? `${item.initialLiquidity} ${item.quoteSymbol ?? "ETH"}`
                  : "Pending"}
            </p>
          </div>
          <div>
            <p className="text-[#728794]">MCap</p>
            <p className="font-mono font-medium text-[#e4edf2]">
              {item.marketCapUsd !== null
                ? formatUsd(item.marketCapUsd)
                : "Pending"}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between text-[11px]">
          <span className="inline-flex items-center gap-1 text-[#19e6a2]">
            <ShieldCheck className="h-3 w-3" />
            {item.authoritiesRevoked ? "Fixed Supply" : "Verified"}
          </span>
          <span className="inline-flex items-center gap-1 font-medium text-[#8fd3ff] group-hover:translate-x-0.5 transition-transform">
            View Profile
            <ArrowUpRight className="h-3 w-3" />
          </span>
        </div>
      </div>
    </Link>
  );
}

export function SolanaLaunchpadClient() {
  const router = useRouter();
  const { activeNetwork } = useGlobalNetwork("all");
  const [activeView, setActiveView] = useState<"discover" | "my_launches">(
    "discover",
  );
  const [networkFilter, setNetworkFilter] = useState<
    "all" | "robinhood" | "solana"
  >(
    activeNetwork === "robinhood" || activeNetwork === "solana"
      ? activeNetwork
      : "all",
  );
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<
    "newest" | "trending" | "liquidity" | "market_cap"
  >("newest");
  const [searchQuery, setSearchQuery] = useState("");
  const [inspectInput, setInspectInput] = useState("");
  const [inspectTarget, setInspectTarget] = useState<{
    network: "robinhood" | "solana";
    address: string;
  } | null>(null);

  const { data: discovered, isLoading } =
    useQuery<LaunchpadDiscoverResponse>({
      queryKey: [
        "launchpad-first-party-discover",
        networkFilter,
        categoryFilter,
        sortBy,
        searchQuery,
      ],
      queryFn: async () => {
        const params = new URLSearchParams({
          network: networkFilter,
          sort: sortBy,
          limit: "24",
        });
        if (categoryFilter !== "all") params.set("category", categoryFilter);
        if (searchQuery.trim()) params.set("search", searchQuery.trim());
        const res = await fetch(`/api/launchpad/discover?${params.toString()}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as LaunchpadDiscoverResponse;
      },
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    });

  const { data: inspectData, isLoading: loadingInspect } =
    useQuery<AssetInspectResponse>({
      queryKey: [
        "launchpad-inspector",
        inspectTarget?.network,
        inspectTarget?.address,
      ],
      queryFn: async () => {
        const res = await fetch(
          `/api/markets/assets/${inspectTarget!.network}/${encodeURIComponent(inspectTarget!.address)}`,
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as AssetInspectResponse;
      },
      enabled: Boolean(inspectTarget),
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    });

  const items = useMemo(() => discovered?.items ?? [], [discovered]);
  const featuredItems = useMemo(() => items.slice(0, 3), [items]);
  const trendingItems = useMemo(
    () =>
      [...items]
        .sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0))
        .slice(0, 3),
    [items],
  );

  function handleInspectSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = inspectInput.trim();
    if (!trimmed) return;
    const detectedNetwork: "robinhood" | "solana" = trimmed.startsWith("0x")
      ? "robinhood"
      : "solana";
    setInspectTarget({ network: detectedNetwork, address: trimmed });
  }

  return (
    <PageContainer className="space-y-6">
      {/* Hero Banner */}
      <GlassPanel
        padding="lg"
        className="relative overflow-hidden border-[#19e6a2]/20"
      >
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="emerald" dot>
                HAFNIR Native Launchpad
              </Badge>
              <Badge variant="silver">Robinhood Chain (4663) · Instant Pool</Badge>
            </div>
            <div className="flex items-center gap-3">
              <HafnirCrystalPrism className="h-9 w-9" />
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-[#f4f8fa] sm:text-3xl">
                  Create &amp; Launch Meme Tokens on HAFNIR
                </h1>
                <p className="mt-1 text-sm text-[#95aab7]">
                  First-party immutable fixed-supply ERC-20 deployment, $1.00
                  transparent creation fee, and instant Uniswap v3 liquidity on
                  Robinhood Chain.
                </p>
              </div>
            </div>

            <div className="pt-1">
              <LaunchpadNavBar
                activeOverride={
                  activeView === "my_launches" ? "my_launches" : "discover"
                }
                onSelectTab={(tab) => setActiveView(tab)}
              />
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-3">
            <Link href="/create-token">
              <Button variant="primary" size="lg" className="gap-2">
                <PlusCircle className="h-4 w-4" />
                Create Token
              </Button>
            </Link>
            <Link href="/launchpad/my-launches">
              <Button variant="glass" size="lg" className="gap-2">
                <Rocket className="h-4 w-4" />
                My Launches
              </Button>
            </Link>
          </div>
        </div>
      </GlassPanel>

      {/* KPI Statistics */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label="HAFNIR Launches"
          value={
            discovered ? String(discovered.stats.totalLaunches) : "—"
          }
          sublabel="Verified first-party tokens"
        />
        <KpiCard
          label="Robinhood Chain (4663)"
          value={
            discovered ? String(discovered.stats.robinhoodLaunches) : "—"
          }
          sublabel="Instant Pool (Uniswap v3)"
        />
        <KpiCard
          label="Verified Pool Liquidity"
          value={
            discovered?.stats.totalLiquidityUsd !== null &&
            discovered?.stats.totalLiquidityUsd !== undefined
              ? formatUsd(discovered.stats.totalLiquidityUsd)
              : "Unavailable"
          }
          sublabel="On-chain + indexed TVL"
        />
        <KpiCard
          label="Creation Fee"
          value="$1.00"
          sublabel="Paid in ETH on launch"
        />
      </div>

      {activeView === "my_launches" ? (
        <MyLaunchesPanel
          onSelectCreate={() => {
            router.push("/create-token");
          }}
        />
      ) : (
        <div className="space-y-6">
          {/* Search & Filter Bar */}
          <GlassPanel padding="md">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#728794]" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search HAFNIR tokens by name, symbol, or contract address..."
                  className="pl-9"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(["all", "robinhood", "solana"] as const).map((net) => (
                  <button
                    key={net}
                    type="button"
                    onClick={() => setNetworkFilter(net)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                      networkFilter === net
                        ? "border border-[#19e6a2]/40 bg-[#19e6a2]/15 text-[#19e6a2]"
                        : "border border-white/[0.08] bg-white/[0.02] text-[#9eb1bd] hover:text-[#f4f8fa]"
                    }`}
                  >
                    {net === "all"
                      ? "All Networks"
                      : net === "robinhood"
                        ? "Robinhood (4663)"
                        : "Solana"}
                  </button>
                ))}

                <select
                  aria-label="Category filter"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="rounded-lg border border-white/[0.1] bg-[#0d141b] px-2.5 py-1.5 text-xs text-[#d6e2e9]"
                >
                  <option value="all">All Categories</option>
                  {TOKEN_CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Sort launches"
                  value={sortBy}
                  onChange={(e) =>
                    setSortBy(
                      e.target.value as
                        | "newest"
                        | "trending"
                        | "liquidity"
                        | "market_cap",
                    )
                  }
                  className="rounded-lg border border-white/[0.1] bg-[#0d141b] px-2.5 py-1.5 text-xs text-[#d6e2e9]"
                >
                  <option value="newest">Recently Launched</option>
                  <option value="trending">Trending</option>
                  <option value="liquidity">Highest Liquidity</option>
                  <option value="market_cap">Market Cap</option>
                </select>
              </div>
            </div>
          </GlassPanel>

          {/* Loading / Empty / Discovery Sections */}
          {isLoading ? (
            <GlassPanel
              padding="lg"
              className="flex items-center justify-center gap-2 py-12 text-sm text-[#96aab6]"
            >
              <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
              <span>Loading HAFNIR first-party launches...</span>
            </GlassPanel>
          ) : items.length === 0 ? (
            <GlassPanel padding="lg" className="py-12 text-center">
              <div className="mx-auto flex max-w-md flex-col items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#19e6a2]/30 bg-[#19e6a2]/10 text-[#19e6a2]">
                  <Rocket className="h-5 w-5" />
                </div>
                <h2 className="text-base font-semibold text-[#f4f8fa]">
                  No HAFNIR launches match your filter
                </h2>
                <p className="text-xs leading-relaxed text-[#8fa3ae]">
                  HAFNIR Launchpad displays only tokens created through
                  HAFNIR&apos;s own launch infrastructure. Launch the first
                  token on Robinhood Chain (4663) in minutes.
                </p>
                <Link href="/create-token" className="mt-1">
                  <Button variant="primary" size="md" className="gap-2">
                    <PlusCircle className="h-4 w-4" />
                    Create Token
                  </Button>
                </Link>
              </div>
            </GlassPanel>
          ) : (
            <div className="space-y-6">
              {/* Featured Launches */}
              {featuredItems.length > 0 && !searchQuery.trim() && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-[#19e6a2]" />
                      <h2 className="text-sm font-semibold uppercase tracking-wider text-[#cfdce3]">
                        Featured HAFNIR Launches
                      </h2>
                    </div>
                  </div>
                  <div className="grid gap-4 md:grid-cols-3">
                    {featuredItems.map((item) => (
                      <LaunchCard key={`feat-${item.launchId}`} item={item} />
                    ))}
                  </div>
                </section>
              )}

              {/* Trending Launches */}
              {trendingItems.length > 0 && !searchQuery.trim() && (
                <section className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Flame className="h-4 w-4 text-[#8fd3ff]" />
                    <h2 className="text-sm font-semibold uppercase tracking-wider text-[#cfdce3]">
                      Trending on HAFNIR
                    </h2>
                  </div>
                  <div className="grid gap-4 md:grid-cols-3">
                    {trendingItems.map((item) => (
                      <LaunchCard key={`trend-${item.launchId}`} item={item} />
                    ))}
                  </div>
                </section>
              )}

              {/* Recently Launched / All Matching */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Compass className="h-4 w-4 text-[#19e6a2]" />
                    <h2 className="text-sm font-semibold uppercase tracking-wider text-[#cfdce3]">
                      {searchQuery.trim()
                        ? `Search Results (${items.length})`
                        : "Recently Launched Tokens"}
                    </h2>
                  </div>
                  <span className="text-xs text-[#7a8f9b]">
                    {discovered?.total ?? items.length} total
                  </span>
                </div>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {items.map((item) => (
                    <LaunchCard key={item.launchId} item={item} />
                  ))}
                </div>
              </section>
            </div>
          )}

          {/* Fixed Multi-Chain Token Inspector (Robinhood 4663 & Solana) */}
          <GlassPanel padding="lg" className="space-y-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[#f4f8fa]">
                  On-Chain Token &amp; Pool Inspector
                </h2>
                <p className="text-xs text-[#8fa3ae]">
                  Inspect any Robinhood Chain (0x...) or Solana token contract
                  and pool state.
                </p>
              </div>
              {inspectTarget && (
                <Link
                  href={`/launchpad/tokens/${inspectTarget.network}/${encodeURIComponent(inspectTarget.address)}`}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#19e6a2] hover:underline"
                >
                  Open Token Profile
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              )}
            </div>

            <form
              onSubmit={handleInspectSubmit}
              className="flex flex-col gap-2 sm:flex-row"
            >
              <Input
                value={inspectInput}
                onChange={(e) => setInspectInput(e.target.value)}
                placeholder="Paste Robinhood Chain 0x contract or Solana mint address..."
                className="flex-1 font-mono text-xs"
              />
              <Button type="submit" variant="glass" className="gap-1.5">
                <Coins className="h-3.5 w-3.5" />
                Inspect Token
              </Button>
            </form>

            {loadingInspect && (
              <div className="flex items-center gap-2 text-xs text-[#96aab6]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#19e6a2]" />
                <span>
                  Inspecting {networkLabel(inspectTarget?.network ?? "robinhood")}...
                </span>
              </div>
            )}

            {inspectData && !loadingInspect && (
              <div className="space-y-3 rounded-xl border border-white/[0.08] bg-black/25 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-[#f4f8fa]">
                      {inspectData.rpcDetails
                        ? `${inspectData.rpcDetails.name} (${inspectData.rpcDetails.symbol})`
                        : shortenAddress(inspectData.address)}
                    </p>
                    <p className="font-mono text-[11px] text-[#7a8f9b]">
                      {networkLabel(inspectData.network)} · {inspectData.address}
                    </p>
                  </div>
                  <Badge variant="silver">
                    {inspectData.pools.length} Pool(s) Found
                  </Badge>
                </div>

                {inspectData.primaryPool && (
                  <OhlcCandlestickChart
                    kind="spot"
                    networkOrVenue={inspectData.network}
                    assetOrPool={inspectData.primaryPool.poolAddress}
                    label={inspectData.primaryPool.baseAsset.symbol}
                  />
                )}
              </div>
            )}
          </GlassPanel>
        </div>
      )}
    </PageContainer>
  );
}
