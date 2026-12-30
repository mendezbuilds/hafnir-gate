"use client";

import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  Copy,
  Link2,
  Loader2,
  RefreshCw,
  UserPlus,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageContainer } from "@/components/layout/PageContainer";
import { Badge, Button, EmptyState, GlassPanel } from "@/components/ui";
import type {
  QualificationStatus,
  ReferralListResponse,
  ReferralOverviewResponse,
} from "@/lib/services/referrals";

type FilterStatus = "all" | QualificationStatus;

function formatUsd(val: string | number): string {
  const num = typeof val === "string" ? Number.parseFloat(val) : val;
  if (!Number.isFinite(num)) return "$0.00";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

const STATUS_BADGE: Record<
  QualificationStatus,
  { label: string; variant: "emerald" | "warning" | "silver" | "negative" }
> = {
  qualified: { label: "Earning", variant: "emerald" },
  in_progress: { label: "Awaiting First Trade", variant: "silver" },
  under_review: { label: "Held for Review", variant: "warning" },
  ineligible: { label: "Inactive", variant: "negative" },
};

export function ReferralsClient() {
  const [statusFilter, setStatusFilter] = useState<FilterStatus>("all");
  const [page, setPage] = useState(1);
  const [copiedTarget, setCopiedTarget] = useState<"code" | "link" | null>(
    null,
  );

  const {
    data: overview,
    isLoading: loadingOverview,
    error: overviewError,
    refetch: refetchOverview,
  } = useQuery<ReferralOverviewResponse>({
    queryKey: ["referrals-overview"],
    queryFn: async () => {
      const res = await fetch("/api/referrals/overview", { cache: "no-store" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(body?.error ?? `HTTP ${res.status}`);
      }
      return (await res.json()) as ReferralOverviewResponse;
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  const {
    data: listData,
    isLoading: loadingList,
    isFetching: fetchingList,
    refetch: refetchList,
  } = useQuery<ReferralListResponse>({
    queryKey: ["referrals-list", statusFilter, page],
    queryFn: async () => {
      const res = await fetch(
        `/api/referrals/list?status=${statusFilter}&page=${page}&limit=20`,
        { cache: "no-store" },
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(body?.error ?? `HTTP ${res.status}`);
      }
      return (await res.json()) as ReferralListResponse;
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  async function handleCopy(text: string, target: "code" | "link") {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTarget(target);
      setTimeout(() => setCopiedTarget(null), 2000);
    } catch {
      // ignore clipboard denial
    }
  }

  return (
    <PageContainer className="gap-4">
      {loadingOverview ? (
        <GlassPanel
          padding="lg"
          className="flex items-center justify-center gap-2 py-14 text-xs text-[#96aab6]"
        >
          <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
          <span>Loading Referral Rewards hub...</span>
        </GlassPanel>
      ) : overviewError ? (
        <EmptyState
          icon={<AlertTriangle className="h-5 w-5 text-[#f0b44c]" />}
          title="Unable to Load Referrals"
          description={
            overviewError instanceof Error
              ? overviewError.message
              : "Failed to load Referral Rewards overview."
          }
          action={
            <Button
              size="sm"
              variant="glass"
              onClick={() => void refetchOverview()}
            >
              Retry
            </Button>
          }
        />
      ) : overview ? (
        <>
          <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <GlassPanel
              variant="emerald"
              padding="lg"
              className="flex flex-col justify-between border border-[#19e6a2]/30 xl:col-span-7"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-[#3ef58a]">
                    REFERRAL REWARDS
                  </p>
                  <h2 className="hafnir-display mt-2 text-3xl font-bold tracking-tight text-[#f4f8fa]">
                    HAFNIR{" "}
                    <span className="font-editorial-serif font-normal italic text-[#84fbe0]">
                      Referrals.
                    </span>
                  </h2>
                  <p className="mt-2 max-w-lg text-xs leading-relaxed text-[#a8bdc9] sm:text-sm">
                    Earn{" "}
                    <span className="font-mono font-semibold text-[#3ef58a]">
                      5% of HAFNIR&apos;s trade fee
                    </span>{" "}
                    starting from your invited trader&apos;s very first
                    reconciled production trade. No minimum volume and no cap.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="glass"
                  isLoading={fetchingList}
                  onClick={() => {
                    void refetchOverview();
                    void refetchList();
                  }}
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                >
                  Refresh
                </Button>
              </div>

              <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <GlassPanel variant="nested" padding="sm">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
                    Invited
                  </p>
                  <p className="mt-1 font-mono text-xl font-bold text-[#f4f8fa] tabular-nums">
                    {overview.summary.totalReferrals}
                  </p>
                </GlassPanel>
                <GlassPanel variant="nested" padding="sm">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
                    Active Earners
                  </p>
                  <p className="mt-1 font-mono text-xl font-bold text-[#3ef58a] tabular-nums">
                    {overview.summary.qualifiedReferrals}
                  </p>
                </GlassPanel>
                <GlassPanel variant="nested" padding="sm">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
                    Pending
                  </p>
                  <p className="mt-1 font-mono text-lg font-bold text-[#f4f8fa] tabular-nums">
                    {formatUsd(overview.summary.pendingRewardUsd ?? "0")}
                  </p>
                </GlassPanel>
                <GlassPanel variant="nested" padding="sm">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
                    Referral Rewards
                  </p>
                  <p className="mt-1 font-mono text-lg font-bold text-[#3ef58a] tabular-nums">
                    {formatUsd(overview.summary.claimableRewardUsd ?? "0")}
                  </p>
                </GlassPanel>
              </div>
            </GlassPanel>

            {/* Referral Pass Card */}
            <GlassPanel
              padding="lg"
              className="flex flex-col justify-between gap-4 border border-[#19e6a2]/25 bg-gradient-to-br from-[#0a1a16] via-[#050b0e] to-[#020406] xl:col-span-5"
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#84fbe0]">
                    YOUR REFERRAL PASS
                  </span>
                  <Badge variant="emerald" dot>
                    5% Fee Share
                  </Badge>
                </div>

                <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-[#19e6a2]/30 bg-[#04080a]/90 px-4 py-3">
                  <span className="font-mono text-xl font-bold tracking-widest text-[#f4f8fa]">
                    {overview.referralCode}
                  </span>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() =>
                      void handleCopy(overview.referralCode, "code")
                    }
                    leftIcon={
                      copiedTarget === "code" ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )
                    }
                  >
                    {copiedTarget === "code" ? "Copied" : "Copy Code"}
                  </Button>
                </div>
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => void handleCopy(overview.referralLink, "link")}
                  className="flex w-full items-center justify-between gap-2 rounded-xl border border-white/[0.1] bg-white/[0.03] px-3.5 py-2.5 text-left font-mono text-xs text-[#96aab6] transition-colors hover:border-[#19e6a2]/40 hover:text-[#f4f8fa] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2 truncate">
                    <Link2 className="h-3.5 w-3.5 shrink-0 text-[#19e6a2]" />
                    <span className="truncate">{overview.referralLink}</span>
                  </span>
                  <span className="shrink-0 text-[11px] font-semibold text-[#84fbe0]">
                    {copiedTarget === "link" ? "Copied!" : "Copy Link"}
                  </span>
                </button>

                <Link
                  href="/rewards"
                  className="block text-center font-mono text-[11px] text-[#84fbe0] hover:underline"
                >
                  View balances &amp; Request Payout →
                </Link>
              </div>
            </GlassPanel>
          </section>

          {/* Attributed Traders Table */}
          <GlassPanel padding="none" className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-5 py-4">
              <div>
                <h3 className="text-sm font-semibold text-[#f4f8fa]">
                  Invited Traders
                </h3>
                <p className="text-xs text-[#96aab6]">
                  Live Referral Rewards earned from your invited traders&apos;
                  reconciled production trades
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    "all",
                    "qualified",
                    "in_progress",
                    "under_review",
                    "ineligible",
                  ] as const
                ).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      setStatusFilter(s);
                      setPage(1);
                    }}
                    className={`rounded-lg px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider transition-colors cursor-pointer ${
                      statusFilter === s
                        ? "border border-[#19e6a2]/35 bg-[#19e6a2]/14 text-[#84fbe0]"
                        : "border border-white/[0.08] bg-white/[0.03] text-[#96aab6] hover:text-[#f4f8fa]"
                    }`}
                  >
                    {s.replace("_", " ")}
                  </button>
                ))}
              </div>
            </div>

            {loadingList ? (
              <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#96aab6]">
                <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
                <span>Loading invited traders...</span>
              </div>
            ) : !listData || listData.items.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<UserPlus className="h-5 w-5" />}
                  title="No Referrals in This View"
                  description="Share your referral code or link above. You earn 5% of HAFNIR's trade fee from each invited trader's first reconciled trade."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.07] font-mono text-[10px] uppercase tracking-[0.14em] text-[#5e727e]">
                      <th className="px-5 py-3">Trader</th>
                      <th className="px-5 py-3">Attributed</th>
                      <th className="px-5 py-3 text-right">Referral Rewards</th>
                      <th className="px-5 py-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {listData.items.map((item) => {
                      const badge = STATUS_BADGE[item.qualificationStatus];
                      return (
                        <tr
                          key={item.referralId}
                          className="transition-colors hover:bg-white/[0.025]"
                        >
                          <td className="px-5 py-3.5 font-medium text-[#f4f8fa]">
                            {item.referredLabel}
                          </td>
                          <td className="px-5 py-3.5 font-mono text-[#96aab6]">
                            {new Date(item.attributedAt).toLocaleDateString()}
                          </td>
                          <td className="px-5 py-3.5 text-right font-mono font-semibold text-[#19e6a2] tabular-nums">
                            {item.rewardAmount
                              ? formatUsd(item.rewardAmount)
                              : "$0.00"}
                          </td>
                          <td className="px-5 py-3.5 text-right">
                            <Badge variant={badge.variant}>{badge.label}</Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </GlassPanel>
        </>
      ) : null}
    </PageContainer>
  );
}
