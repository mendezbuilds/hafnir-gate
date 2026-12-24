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
  Input,
  SegmentedControl,
  SkeletonTableRows,
} from "@/components/ui";
import { OhlcCandlestickChart } from "@/features/markets/components/OhlcCandlestickChart";
import { useGlobalNetwork } from "@/features/network/NetworkContext";
import { formatUsdCompact } from "@/lib/format-metrics";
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
  return formatUsdCompact(v);
}

function shortenAddress(address: string): string {
  if (address.length <= 14) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function networkLabel(network: string): string {
  if (network === "robinhood") return "Robinhood Chain (4663)";
  if (network === "solana-devnet") return "Solana Devnet";
  return "Solana";
}

function LaunchCard({ item }: { item: LaunchpadDiscoveryItem }) {
  const profileHref = `/launchpad/tokens/${item.network}/${encodeURIComponent(item.tokenMintAddress)}`;
  const isDevnet = item.network === "solana-devnet";
  const tradeHref = isDevnet
    ? `/trade?ecosystem=solana&network=solana-devnet&token=${encodeURIComponent(item.tokenMintAddress)}`
    : `/trade?ecosystem=${item.network === "robinhood" ? "robinhood" : "solana"}&token=${encodeURIComponent(item.tokenMintAddress)}`;

  return (
    <div className="hafnir-launchpad-card group relative flex flex-col justify-between overflow-hidden rounded-2xl p-5">
      {/* Subtle top-right emerald aura */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full bg-[#19e6a2]/8 blur-2xl transition-opacity duration-200 group-hover:opacity-100 opacity-50"
      />

      <div className="relative z-10">
        <div className="flex items-start justify-between gap-3">
          <Link href={profileHref} className="flex min-w-0 items-center gap-3.5">
            <div className="shrink-0 rounded-2xl border border-[#19e6a2]/25 bg-[#04080c] p-0.5 shadow-[0_6px_18px_-6px_rgba(25,230,162,0.35)]">
              <TokenImage
                src={item.imageUrl}
                alt={item.tokenName}
                size="md"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="hafnir-display truncate text-base font-bold text-[#f4f8fa] transition-colors group-hover:text-[#84fbe0]">
                  {item.tokenName}
                </p>
                <span className="shrink-0 rounded-md border border-[#19e6a2]/25 bg-[#19e6a2]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#84fbe0]">
                  ${item.tokenSymbol}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-2 font-mono text-[11px] text-[#7a8f9b]">
                <span>{shortenAddress(item.tokenMintAddress)}</span>
                <span className="text-white/20">·</span>
                <span className="text-[#9eb2be]">
                  {item.launchMechanism === "bonding_curve"
                    ? "Bonding Curve"
                    : "Instant Pool"}
                </span>
              </div>
            </div>
          </Link>

          <Badge
            variant={
              item.network === "robinhood"
                ? "emerald"
                : isDevnet
                  ? "warning"
                  : "silver"
            }
            className="shrink-0 font-mono text-[10px]"
          >
            {item.network === "robinhood"
              ? "RH 4663"
              : isDevnet
                ? "DEVNET"
                : "SOL"}
          </Badge>
        </div>

        {item.description ? (
          <p className="mt-3.5 line-clamp-2 text-xs leading-relaxed text-[#95aab7]">
            {item.description}
          </p>
        ) : (
          <p className="mt-3.5 text-xs italic text-[#5e727e]">
            Immutable HAFNIR-deployed token contract.
          </p>
        )}
      </div>

      <div className="relative z-10 mt-4 space-y-3">
        {/* Recessed 3-Column Metrics Strip */}
        <div className="hafnir-launchpad-well grid grid-cols-3 divide-x divide-white/[0.06] rounded-xl">
          <div className="px-3 py-2.5">
            <p className="font-mono text-[9px] uppercase tracking-wider text-[#6f8592]">
              Price
            </p>
            <p className="mt-0.5 font-mono text-xs font-semibold text-[#f4f8fa] tabular-nums">
              {item.priceUsd !== null ? formatUsd(item.priceUsd) : "Pending"}
            </p>
          </div>
          <div className="px-3 py-2.5">
            <p className="font-mono text-[9px] uppercase tracking-wider text-[#6f8592]">
              Liquidity
            </p>
            <p className="mt-0.5 font-mono text-xs font-semibold text-[#f4f8fa] tabular-nums">
              {item.liquidityUsd !== null
                ? formatUsd(item.liquidityUsd)
                : item.initialLiquidity
                  ? `${item.initialLiquidity} ${item.quoteSymbol ?? "ETH"}`
                  : "Pending"}
            </p>
          </div>
          <div className="px-3 py-2.5">
            <p className="font-mono text-[9px] uppercase tracking-wider text-[#6f8592]">
              MCap
            </p>
            <p className="mt-0.5 font-mono text-xs font-semibold text-[#f4f8fa] tabular-nums">
              {item.marketCapUsd !== null
                ? formatUsd(item.marketCapUsd)
                : "Pending"}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
          <span className="inline-flex items-center gap-1.5 font-mono text-[#19e6a2]">
            <ShieldCheck className="h-3.5 w-3.5" />
            {item.authoritiesRevoked ? "Fixed 1B · Revoked" : "Verified"}
          </span>
          <div className="flex items-center gap-2">
            <Link
              href={profileHref}
              className="rounded-lg border border-white/[0.1] bg-white/[0.03] px-2.5 py-1 font-medium text-[#cfdce3] transition-colors hover:border-white/[0.22] hover:text-[#f4f8fa]"
            >
              Profile
            </Link>
            <Link
              href={tradeHref}
              className="inline-flex items-center gap-1 rounded-lg border border-[#19e6a2]/35 bg-[#19e6a2]/14 px-2.5 py-1 font-semibold text-[#84fbe0] transition-colors hover:bg-[#19e6a2]/22"
            >
              Trade
              <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>
        </div>
      </div>
    </div>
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
    <PageContainer className="space-y-5 pb-24 lg:pb-8">
      {/* Launchpad Studio Command Header */}
      <div className="hafnir-launchpad-hero relative overflow-hidden rounded-2xl p-6 sm:p-7">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="emerald" dot>
                HAFNIR Native Launchpad
              </Badge>
              <Badge variant="silver">
                Solana DBC · Robinhood Chain (4663)
              </Badge>
            </div>
            <div className="flex items-start gap-3.5">
              <HafnirCrystalPrism className="mt-0.5 h-9 w-9 shrink-0" />
              <div>
                <h1 className="hafnir-display text-2xl font-bold tracking-tight text-[#f4f8fa] sm:text-3xl">
                  Launchpad{" "}
                  <span className="font-editorial-serif font-normal italic text-[#84fbe0]">
                    Studio
                  </span>
                </h1>
                <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#9eb2be] sm:text-sm">
                  Immutable fixed-supply 1B bonding curve launches on Solana
                  (Meteora DBC) and instant Uniswap v3 pools on Robinhood Chain
                  for a transparent $1.00 creation fee.
                </p>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-3">
            <LaunchpadNavBar
              activeOverride={
                activeView === "my_launches" ? "my_launches" : "discover"
              }
              onSelectTab={(tab) => setActiveView(tab)}
            />
          </div>
        </div>

        {/* Integrated Recessed Telemetry Strip (Replaces 4 repetitive boxes) */}
        <div className="hafnir-launchpad-well mt-6 grid grid-cols-2 divide-y divide-white/[0.06] rounded-xl sm:grid-cols-4 sm:divide-x sm:divide-y-0">
          <div className="px-4 py-3">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#7c919e]">
              HAFNIR Launches
            </p>
            <p className="mt-1 font-mono text-lg font-semibold text-[#f4f8fa] tabular-nums">
              {discovered ? String(discovered.stats.totalLaunches) : "—"}
            </p>
          </div>
          <div className="px-4 py-3">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#7c919e]">
              Robinhood (4663)
            </p>
            <p className="mt-1 font-mono text-lg font-semibold text-[#f4f8fa] tabular-nums">
              {discovered ? String(discovered.stats.robinhoodLaunches) : "—"}
            </p>
          </div>
          <div className="px-4 py-3">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#7c919e]">
              Pool Liquidity
            </p>
            <p className="mt-1 font-mono text-lg font-semibold text-[#f4f8fa] tabular-nums">
              {discovered?.stats.totalLiquidityUsd !== null &&
              discovered?.stats.totalLiquidityUsd !== undefined
                ? formatUsd(discovered.stats.totalLiquidityUsd)
                : "Unavailable"}
            </p>
          </div>
          <div className="px-4 py-3">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#7c919e]">
              Creation Fee
            </p>
            <p className="mt-1 font-mono text-lg font-semibold text-[#19e6a2] tabular-nums">
              $1.00
            </p>
          </div>
        </div>
      </div>

      {activeView === "my_launches" ? (
        <MyLaunchesPanel
          onSelectCreate={() => {
            router.push("/create-token");
          }}
        />
      ) : (
        <div className="space-y-5">
          {/* Clean Inline Search & Filter Toolbar */}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex-1">
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                leftAddon={<Search className="h-4 w-4" />}
                placeholder="Search HAFNIR tokens by name, symbol, or contract address..."
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl
                ariaLabel="Filter by network"
                value={networkFilter}
                onChange={setNetworkFilter}
                options={[
                  { value: "all", label: "All" },
                  { value: "robinhood", label: "Robinhood" },
                  { value: "solana", label: "Solana" },
                ]}
              />

              <select
                aria-label="Category filter"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="hafnir-select h-9 rounded-xl px-3 text-xs"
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
                className="hafnir-select h-9 rounded-xl px-3 text-xs"
              >
                <option value="newest">Recently Launched</option>
                <option value="trending">Trending</option>
                <option value="liquidity">Highest Liquidity</option>
                <option value="market_cap">Market Cap</option>
              </select>
            </div>
          </div>

          {/* Loading / Empty / Discovery Sections */}
          {isLoading ? (
            <div className="hafnir-launchpad-panel rounded-2xl p-5">
              <SkeletonTableRows rows={4} />
            </div>
          ) : items.length === 0 ? (
            <div className="hafnir-launchpad-panel rounded-2xl px-6 py-12 text-center">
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
            </div>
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
          <div className="hafnir-launchpad-panel space-y-4 rounded-2xl p-6">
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
              <div className="hafnir-launchpad-well space-y-3 rounded-xl p-4">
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
          </div>
        </div>
      )}
    </PageContainer>
  );
}
