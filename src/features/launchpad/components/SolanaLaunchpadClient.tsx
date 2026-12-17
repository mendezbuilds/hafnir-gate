"use client";

import { useQuery } from "@tanstack/react-query";
import { Loader2, Rocket, Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { HafnirCrystalPrism } from "@/components/brand/HafnirCrystalPrism";
import { TokenImage } from "@/components/brand/TokenImage";
import { PageContainer } from "@/components/layout/PageContainer";
import { Badge, Button, GlassPanel, Input } from "@/components/ui";
import { OhlcCandlestickChart } from "@/features/markets/components/OhlcCandlestickChart";
import { useGlobalNetwork } from "@/features/network/NetworkContext";
import {
  isExecutionEligibleSpotAsset,
  resolveLaunchpadAssetDestination,
  type BondingCurveState,
  type DexPool,
  type SpotAsset,
} from "@/lib/market-engine";
import { MyLaunchesPanel } from "./MyLaunchesPanel";

type LaunchpadTab =
  | "new_launches"
  | "bonding_curve"
  | "graduated"
  | "instant_pools"
  | "trending"
  | "my_launches";

interface SolanaMintDetailResponse {
  network: "solana";
  address: string;
  pools: DexPool[];
  primaryPool: DexPool | null;
  bondingCurve: BondingCurveState | null;
  bondingCurveStatus: { status: string; reason: string | null } | null;
}

interface CatalogLaunchpadResponse {
  items: SpotAsset[];
  total: number;
}

function formatUsd(v: number | null): string {
  if (v === null) return "—";
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) {
    return `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  }
  return `$${v.toLocaleString("en-US", {
    minimumFractionDigits: v < 1 ? 4 : 2,
    maximumFractionDigits: v < 0.01 ? 6 : 4,
  })}`;
}

const TABS: Array<{ id: LaunchpadTab; label: string }> = [
  { id: "new_launches", label: "New Launches" },
  { id: "bonding_curve", label: "Bonding Curve" },
  { id: "graduated", label: "Graduated" },
  { id: "instant_pools", label: "Instant Pools" },
  { id: "trending", label: "Trending" },
  { id: "my_launches", label: "My Launches" },
];

export function SolanaLaunchpadClient() {
  const { activeNetwork } = useGlobalNetwork("all");
  const [activeTab, setActiveTab] = useState<LaunchpadTab>("new_launches");
  const [mintInput, setMintInput] = useState("");
  const [activeMint, setActiveMint] = useState<string | null>(null);

  const { data: discovered, isLoading: loadingPools } =
    useQuery<CatalogLaunchpadResponse>({
      queryKey: ["launchpad-discovery", activeNetwork],
      queryFn: async () => {
        const params = new URLSearchParams({
          firstPartyOnly: "true",
          sort: "newest",
          limit: "24",
          sync: "false",
        });
        if (activeNetwork === "solana" || activeNetwork === "robinhood") {
          params.set("network", activeNetwork);
        }
        const res = await fetch(`/api/markets/catalog?${params.toString()}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as CatalogLaunchpadResponse;
      },
      staleTime: 60_000,
      refetchOnWindowFocus: false,
    });

  const { data: mintDetail, isLoading: loadingMint } =
    useQuery<SolanaMintDetailResponse>({
      queryKey: ["launchpad-mint-detail", activeMint],
      queryFn: async () => {
        const res = await fetch(
          `/api/markets/assets/solana/${encodeURIComponent(activeMint!)}`,
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as SolanaMintDetailResponse;
      },
      enabled: Boolean(activeMint),
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    });

  const filteredAssets = useMemo(() => {
    const assets = discovered?.items ?? [];
    if (activeTab === "bonding_curve") {
      return assets.filter((a) => a.origin === "hafnir_bonding");
    }
    if (activeTab === "graduated") {
      return assets.filter((a) => a.graduated === true);
    }
    if (activeTab === "instant_pools") {
      return assets.filter((a) => a.origin === "hafnir_instant_pool");
    }
    if (activeTab === "trending") {
      return [...assets].sort(
        (a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0),
      );
    }
    return assets;
  }, [activeTab, discovered?.items]);

  return (
    <PageContainer className="gap-4">
      {/* 2-Column Token Launch Studio Header */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <GlassPanel
          variant="emerald"
          padding="lg"
          className="relative flex min-h-[200px] flex-col justify-between overflow-hidden border border-[#19e6a2]/30 lg:col-span-7"
        >
          <HafnirCrystalPrism className="pointer-events-none absolute -bottom-4 -right-6 hidden h-48 w-64 opacity-90 sm:block" />
          <div className="relative z-10 max-w-md">
            <div className="flex items-center gap-2">
              <Badge variant="emerald" dot>
                {activeNetwork === "robinhood"
                  ? "Robinhood Chain"
                  : "Solana Discovery"}
              </Badge>
              <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#84fbe0]">
                LAUNCH STUDIO
              </span>
            </div>
            <h2 className="hafnir-display mt-3 text-2xl font-bold tracking-tight text-[#f4f8fa] sm:text-3xl">
              TOKEN LAUNCH{" "}
              <span className="font-editorial-serif font-normal italic text-[#84fbe0]">
                Studio.
              </span>
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#a8bdc9] sm:text-sm">
              Bring your vision to life on HAFNIR. Deploy fixed-supply assets
              and track bonding-curve graduations with on-chain transparency.
            </p>
          </div>
          <div className="relative z-10 mt-5 flex flex-wrap items-center gap-2.5">
            <Link href="/create-token">
              <Button
                variant="primary"
                size="md"
                leftIcon={<Rocket className="h-4 w-4" />}
              >
                Launch Token
              </Button>
            </Link>
            <Button
              variant="glass"
              size="md"
              onClick={() => setActiveTab("my_launches")}
            >
              My Launches
            </Button>
          </div>
        </GlassPanel>

        <GlassPanel
          padding="lg"
          className="flex flex-col justify-between gap-4 lg:col-span-5"
        >
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#84fbe0]">
              SPL MINT &amp; CURVE INSPECTOR
            </p>
            <h3 className="mt-1 text-sm font-semibold text-[#f4f8fa]">
              Inspect Any Solana Mint
            </h3>
            <p className="mt-1 text-xs text-[#96aab6]">
              Read live bonding-curve progress, graduation status, and DEX pool
              liquidity directly from chain.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (mintInput.trim()) setActiveMint(mintInput.trim());
            }}
            className="flex flex-col gap-2.5 sm:flex-row"
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5e727e]" />
              <Input
                value={mintInput}
                onChange={(e) => setMintInput(e.target.value)}
                placeholder="Paste SPL token mint address..."
                className="pl-9 font-mono text-base md:text-xs"
                aria-label="Solana SPL mint address"
              />
            </div>
            <Button type="submit" variant="glass" size="md">
              Inspect
            </Button>
          </form>

          <div className="grid grid-cols-2 gap-3 border-t border-white/[0.07] pt-3 font-mono">
            <div>
              <p className="text-[10px] uppercase tracking-wider text-[#5e727e]">
                Discovered Pools
              </p>
              <p className="mt-0.5 text-base font-bold text-[#f4f8fa] tabular-nums">
                {discovered?.items?.length ?? 0}
              </p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-[#5e727e]">
                Active Mode
              </p>
              <p className="mt-0.5 text-base font-bold capitalize text-[#19e6a2]">
                {activeTab.replace("_", " ")}
              </p>
            </div>
          </div>
        </GlassPanel>
      </section>

      {/* Discovery & Tracking Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-1.5 backdrop-blur-md">
        {TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition cursor-pointer ${
                isActive
                  ? "border border-[#19e6a2]/40 bg-[#19e6a2]/16 text-[#84fbe0]"
                  : "border border-transparent text-[#8fa3ae] hover:bg-white/[0.04] hover:text-[#f4f8fa]"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === "my_launches" ? (
        <MyLaunchesPanel onSelectCreate={() => undefined} />
      ) : (
        <>

          {activeMint ? (
            <GlassPanel padding="lg" className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-[#f4f8fa]">
                    SPL Mint Inspection
                  </h3>
                  <p className="break-all font-mono text-xs text-[#8fa3ae]">
                    {activeMint}
                  </p>
                </div>
                {mintDetail?.bondingCurve ? (
                  <Badge
                    variant={
                      mintDetail.bondingCurve.graduated ? "emerald" : "warning"
                    }
                  >
                    {mintDetail.bondingCurve.graduated
                      ? "Graduated to PumpSwap"
                      : `Pre-Graduation · ${mintDetail.bondingCurve.progressPct}%`}
                  </Badge>
                ) : null}
              </div>

              {loadingMint ? (
                <div className="flex items-center gap-2 py-6 text-xs text-[#96aab6]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
                  <span>
                    Reading bonding curve PDA &amp; Solana DEX pools...
                  </span>
                </div>
              ) : (
                <>
                  {mintDetail?.bondingCurve ? (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <GlassPanel variant="nested" padding="sm">
                        <p className="font-mono text-[10px] uppercase text-[#5e727e]">
                          Curve Progress
                        </p>
                        <p className="mt-1 font-mono text-sm font-semibold text-[#84fbe0]">
                          {mintDetail.bondingCurve.progressPct}%
                        </p>
                      </GlassPanel>
                      <GlassPanel variant="nested" padding="sm">
                        <p className="font-mono text-[10px] uppercase text-[#5e727e]">
                          Virtual SOL Reserves
                        </p>
                        <p className="mt-1 font-mono text-xs text-[#f4f8fa]">
                          {mintDetail.bondingCurve.virtualSolReserves}
                        </p>
                      </GlassPanel>
                      <GlassPanel variant="nested" padding="sm">
                        <p className="font-mono text-[10px] uppercase text-[#5e727e]">
                          Real Token Reserves
                        </p>
                        <p className="mt-1 font-mono text-xs text-[#f4f8fa]">
                          {mintDetail.bondingCurve.realTokenReserves ?? "—"}
                        </p>
                      </GlassPanel>
                      <GlassPanel variant="nested" padding="sm">
                        <p className="font-mono text-[10px] uppercase text-[#5e727e]">
                          PumpSwap Pool
                        </p>
                        <p className="mt-1 font-mono text-xs text-[#6ff7cb]">
                          {mintDetail.bondingCurve.pumpSwapPoolAddress
                            ? `${mintDetail.bondingCurve.pumpSwapPoolAddress.slice(0, 12)}...`
                            : "Not graduated"}
                        </p>
                      </GlassPanel>
                    </div>
                  ) : (
                    <p className="text-xs text-[#96aab6]">
                      {mintDetail?.bondingCurveStatus?.reason ??
                        "No Pump.fun bonding curve account found for this mint."}
                    </p>
                  )}

                  {mintDetail?.primaryPool ? (
                    <OhlcCandlestickChart
                      kind="spot"
                      networkOrVenue="solana"
                      assetOrPool={mintDetail.primaryPool.poolAddress}
                      label={mintDetail.primaryPool.baseAsset.symbol}
                    />
                  ) : null}
                </>
              )}
            </GlassPanel>
          ) : null}

          {/* Discovered Markets Grid */}
          <GlassPanel padding="lg" className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#f4f8fa]">
                {TABS.find((t) => t.id === activeTab)?.label ?? "Markets"}
              </h3>
              <Badge variant="emerald" dot>
                {`${filteredAssets.length} Markets`}
              </Badge>
            </div>

            {loadingPools ? (
              <div className="flex items-center gap-2 py-6 text-xs text-[#96aab6]">
                <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
                <span>Loading launchpad markets...</span>
              </div>
            ) : filteredAssets.length === 0 ? (
              <p className="text-xs text-[#96aab6]">
                No matching pools in this view.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {filteredAssets.slice(0, 12).map((asset) => (
                  <GlassPanel
                    key={asset.canonicalId}
                    variant="nested"
                    padding="sm"
                    className="flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <TokenImage
                          src={asset.metadata?.logoUrl}
                          alt={asset.symbol}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-[#f4f8fa]">
                            {asset.symbol}
                          </p>
                          <p className="truncate text-[11px] text-[#8fa3ae]">
                            {asset.name}
                          </p>
                        </div>
                      </div>
                      <Badge
                        variant={
                          isExecutionEligibleSpotAsset(asset)
                            ? "emerald"
                            : "neutral"
                        }
                      >
                        {isExecutionEligibleSpotAsset(asset)
                          ? (asset.dexId ?? "Tradable")
                          : asset.origin === "hafnir_bonding"
                            ? "Bonding"
                            : "Unverified"}
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between font-mono text-xs tabular-nums">
                      <span className="text-[#f4f8fa]">
                        {formatUsd(asset.priceUsd)}
                      </span>
                      <span className="text-[#8fa3ae]">
                        Liq {formatUsd(asset.liquidityUsd)}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setMintInput(asset.address);
                          setActiveMint(asset.address);
                        }}
                        className="flex-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-[#84fbe0] hover:border-[#19e6a2]/30 cursor-pointer"
                      >
                        Inspect
                      </button>
                      {(() => {
                        const dest = isExecutionEligibleSpotAsset(asset)
                          ? {
                              href: `/assets?q=${encodeURIComponent(asset.address)}`,
                              label: "Spots",
                            }
                          : resolveLaunchpadAssetDestination(asset);
                        return (
                          <Link
                            href={dest.href}
                            className="rounded-lg border border-[#19e6a2]/30 bg-[#19e6a2]/10 px-2.5 py-1 text-[11px] text-[#84fbe0] hover:bg-[#19e6a2]/18"
                          >
                            {dest.label}
                          </Link>
                        );
                      })()}
                    </div>
                  </GlassPanel>
                ))}
              </div>
            )}
          </GlassPanel>
        </>
      )}
    </PageContainer>
  );
}
