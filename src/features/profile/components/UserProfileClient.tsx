"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Calendar,
  ExternalLink,
  Globe,
  Loader2,
  Rocket,
  Settings,
  ShieldCheck,
  TrendingUp,
  User,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageContainer } from "@/components/layout/PageContainer";
import {
  Badge,
  Button,
  EmptyState,
  GlassPanel,
  KpiCard,
} from "@/components/ui";
import type { PublicProfileView } from "@/lib/services/profile-read";

interface TraderSummaryPayload {
  summary: {
    totalVolumeUsd: string;
    totalTradesCount: number;
    totalFeesPaidUsd: string;
  };
  history: {
    items: Array<{
      id: string;
      network: string;
      productCategory: string;
      direction: string;
      tokenSymbol: string | null;
      tradeUsdAmount: string | null;
      confirmedAt: string | null;
    }>;
  };
}

interface CreatorSummaryPayload {
  summary: {
    totalLaunchesCount: number;
  };
  launches: {
    items: Array<{
      id: string;
      name: string;
      symbol: string;
      network: string;
      mintAddress: string | null;
      createdAt: string;
    }>;
  };
}

function formatUsd(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return "$0.00";
  const num = typeof val === "string" ? Number.parseFloat(val) : val;
  if (!Number.isFinite(num)) return "$0.00";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function UserProfileClient({
  profile,
}: {
  profile: PublicProfileView;
}) {
  const [activeTab, setActiveTab] = useState<"trader" | "creator">("trader");

  const { data: traderData, isLoading: loadingTrader } =
    useQuery<TraderSummaryPayload>({
      queryKey: ["profile-trader", profile.username],
      queryFn: async () => {
        const res = await fetch(
          `/api/profile/${encodeURIComponent(profile.username)}/trader?limit=10`,
          { cache: "no-store" },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as TraderSummaryPayload;
      },
      staleTime: 30_000,
    });

  const { data: creatorData, isLoading: loadingCreator } =
    useQuery<CreatorSummaryPayload>({
      queryKey: ["profile-creator", profile.username],
      queryFn: async () => {
        const res = await fetch(
          `/api/profile/${encodeURIComponent(profile.username)}/creator?limit=10`,
          { cache: "no-store" },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as CreatorSummaryPayload;
      },
      staleTime: 30_000,
    });

  return (
    <PageContainer className="gap-4">
      {/* Profile Identity Card */}
      <GlassPanel
        variant="emerald"
        padding="lg"
        className="relative overflow-hidden border border-[#19e6a2]/25"
      >
        <div className="flex flex-col justify-between gap-6 sm:flex-row sm:items-center">
          <div className="flex items-center gap-4">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-[#19e6a2]/40 bg-gradient-to-br from-[#19e6a2]/20 to-[#06100e] text-xl font-bold text-[#84fbe0]">
              {profile.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={profile.image}
                  alt={profile.username}
                  className="h-full w-full object-cover"
                />
              ) : (
                <User className="h-7 w-7" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="hafnir-display text-xl font-bold text-[#f4f8fa] sm:text-2xl">
                  {profile.name}
                </h2>
                <Badge variant="emerald" dot>
                  @{profile.username}
                </Badge>
                {profile.isPublicProfile ? (
                  <Badge variant="silver">Public</Badge>
                ) : (
                  <Badge variant="neutral">Private</Badge>
                )}
              </div>
              {profile.bio ? (
                <p className="mt-1.5 max-w-xl text-sm text-[#a8bdc9]">
                  {profile.bio}
                </p>
              ) : (
                <p className="mt-1.5 text-xs text-[#5e727e]">
                  No bio added yet.
                </p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-[#96aab6]">
                <span className="inline-flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5 text-[#19e6a2]" />
                  Joined {new Date(profile.memberSince).toLocaleDateString()}
                </span>
                {profile.websiteUrl ? (
                  <a
                    href={profile.websiteUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[#84fbe0] hover:underline"
                  >
                    <Globe className="h-3.5 w-3.5" />
                    <span>Website</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                ) : null}
                {profile.xHandle ? (
                  <span className="font-mono text-[#cfdce3]">
                    @{profile.xHandle.replace(/^@/, "")}
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          {profile.capabilities ? (
            <GlassPanel
              variant="nested"
              padding="sm"
              className="flex flex-col gap-2 min-w-[210px]"
            >
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#f4f8fa]">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#19e6a2]" />
                  <span>Capabilities</span>
                </span>
                {profile.isOwner ? (
                  <Link href="/settings" className="text-[11px] text-[#84fbe0] hover:underline inline-flex items-center gap-1">
                    <Settings className="h-3 w-3" />
                    Edit
                  </Link>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Badge variant="emerald">
                  {profile.capabilities.accountStatus}
                </Badge>
                {profile.capabilities.canTrade ? (
                  <Badge variant="silver">Trading</Badge>
                ) : null}
                {profile.capabilities.canCreateTokens ? (
                  <Badge variant="silver">Creator</Badge>
                ) : null}
              </div>
            </GlassPanel>
          ) : null}
        </div>
      </GlassPanel>

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <KpiCard
          label="Verified Trading Volume"
          icon={<TrendingUp className="h-3.5 w-3.5" />}
          value={
            loadingTrader
              ? "Loading..."
              : formatUsd(traderData?.summary?.totalVolumeUsd)
          }
          sublabel={
            traderData?.summary
              ? `${traderData.summary.totalTradesCount} reconciled trades`
              : "Cross-chain Spot & Trench volume"
          }
        />
        <KpiCard
          label="Creator Launches"
          icon={<Rocket className="h-3.5 w-3.5" />}
          value={
            loadingCreator
              ? "Loading..."
              : String(creatorData?.summary?.totalLaunchesCount ?? 0)
          }
          sublabel="Fixed-supply tokens deployed on HAFNIR"
        />
        <KpiCard
          label="Platform Fees Paid"
          icon={<ShieldCheck className="h-3.5 w-3.5" />}
          value={
            loadingTrader
              ? "Loading..."
              : formatUsd(traderData?.summary?.totalFeesPaidUsd)
          }
          sublabel="On-chain verified fee ledger"
        />
      </div>

      {/* Trader vs Creator Activity Tabs */}
      <div className="flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.025] p-1 w-fit">
        <button
          type="button"
          onClick={() => setActiveTab("trader")}
          className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all cursor-pointer ${
            activeTab === "trader"
              ? "border border-[#19e6a2]/35 bg-[#19e6a2]/14 text-[#84fbe0]"
              : "border border-transparent text-[#96aab6] hover:text-[#f4f8fa]"
          }`}
        >
          Recent Trades
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("creator")}
          className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all cursor-pointer ${
            activeTab === "creator"
              ? "border border-[#19e6a2]/35 bg-[#19e6a2]/14 text-[#84fbe0]"
              : "border border-transparent text-[#96aab6] hover:text-[#f4f8fa]"
          }`}
        >
          Token Launches
        </button>
      </div>

      {activeTab === "trader" ? (
        <GlassPanel padding="none" className="overflow-hidden">
          {loadingTrader ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-[#96aab6]">
              <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
              <span>Loading verified trades...</span>
            </div>
          ) : !traderData?.history?.items?.length ? (
            <div className="p-6">
              <EmptyState
                icon={<TrendingUp className="h-5 w-5" />}
                title="No Verified Trades Yet"
                description="Reconciled Spot and Trench executions for this profile will appear here."
                action={
                  profile.isOwner ? (
                    <Link href="/trade">
                      <Button size="sm" variant="primary">
                        Open Terminal
                      </Button>
                    </Link>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {traderData.history.items.map((trade) => (
                <div
                  key={trade.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs"
                >
                  <div className="flex items-center gap-2.5">
                    <Badge
                      variant={
                        trade.direction === "buy" ? "positive" : "negative"
                      }
                      className="uppercase"
                    >
                      {trade.direction}
                    </Badge>
                    <span className="font-semibold text-[#f4f8fa]">
                      {trade.tokenSymbol ?? "Asset"}
                    </span>
                    <span className="font-mono text-[10px] uppercase text-[#5e727e]">
                      {trade.network} · {trade.productCategory}
                    </span>
                  </div>
                  <div className="text-right font-mono">
                    <p className="font-semibold text-[#f4f8fa] tabular-nums">
                      {formatUsd(trade.tradeUsdAmount)}
                    </p>
                    {trade.confirmedAt ? (
                      <p className="text-[10px] text-[#5e727e]">
                        {new Date(trade.confirmedAt).toLocaleString()}
                      </p>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassPanel>
      ) : (
        <GlassPanel padding="none" className="overflow-hidden">
          {loadingCreator ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-[#96aab6]">
              <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
              <span>Loading token launches...</span>
            </div>
          ) : !creatorData?.launches?.items?.length ? (
            <div className="p-6">
              <EmptyState
                icon={<Rocket className="h-5 w-5" />}
                title="No Token Launches Yet"
                description="Tokens deployed through HAFNIR Launch Studio will appear here."
                action={
                  profile.isOwner ? (
                    <Link href="/create-token">
                      <Button
                        size="sm"
                        variant="primary"
                        rightIcon={<ArrowUpRight className="h-3.5 w-3.5" />}
                      >
                        Launch Token
                      </Button>
                    </Link>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {creatorData.launches.items.map((launch) => (
                <div
                  key={launch.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-[#f4f8fa]">
                      {launch.name}{" "}
                      <span className="font-mono text-[#84fbe0]">
                        ({launch.symbol})
                      </span>
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-[#5e727e]">
                      {launch.network}
                      {launch.mintAddress ? ` · ${launch.mintAddress}` : ""}
                    </p>
                  </div>
                  <span className="font-mono text-[11px] text-[#96aab6]">
                    {new Date(launch.createdAt).toLocaleDateString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassPanel>
      )}
    </PageContainer>
  );
}
