"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowUpRight,
  Award,
  CheckCircle2,
  Clock,
  DollarSign,
  FileCheck2,
  Flame,
  Gift,
  Layers,
  ShieldCheck,
  Sparkles,
  Trophy,
  Users,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { PageContainer } from "@/components/layout/PageContainer";
import {
  Badge,
  Button,
  EmptyState,
  GlassPanel,
  Input,
} from "@/components/ui";
import {
  MINIMUM_PAYOUT_USD,
  validatePayoutDestinationAddress,
  type PayoutDestinationType,
  type PayoutNetwork,
  type PayoutStatus,
  type RewardsOverviewResponse,
} from "@/lib/services/rewards/types";

interface RewardsClientProps {
  initialOverview: RewardsOverviewResponse;
  openPayoutInitially?: boolean;
}

type CategoryFilter =
  | "all"
  | "trader"
  | "referral"
  | "creator"
  | "competition"
  | "campaign";

function payoutStatusBadge(status: PayoutStatus) {
  if (status === "paid") return { variant: "positive" as const, label: "Paid" };
  if (status === "processing")
    return { variant: "emerald" as const, label: "Processing" };
  if (status === "failed")
    return { variant: "negative" as const, label: "Failed" };
  return { variant: "warning" as const, label: "Requested" };
}

function rewardStatusBadge(status: string) {
  if (status === "approved" || status === "paid") return "positive" as const;
  if (status === "rejected") return "negative" as const;
  if (status === "earned" || status === "pending_review")
    return "warning" as const;
  return "neutral" as const;
}

function shortenAddress(address: string): string {
  if (address.length <= 14) return address;
  return `${address.slice(0, 6)}…${address.slice(-6)}`;
}

export function RewardsClient({
  initialOverview,
  openPayoutInitially = false,
}: RewardsClientProps) {
  const queryClient = useQueryClient();

  const { data: overview = initialOverview } =
    useQuery<RewardsOverviewResponse>({
      queryKey: ["rewards-overview"],
      queryFn: async () => {
        const res = await fetch("/api/rewards/overview");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as RewardsOverviewResponse;
      },
      initialData: initialOverview,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    });

  // Trader Rewards eligibility is calculated exclusively from confirmed, available Trader Rewards.
  // Pending Trader Rewards and other categories (Referral, Creator, Competition, Campaign) never count.
  const traderMetrics = useMemo(() => {
    const traderActivity = overview.rewardHistory.filter(
      (r) => (r.source as string) === "trader",
    );

    let approvedGross = 0;
    let pending = 0;
    let hasConfigured = false;

    for (const item of traderActivity) {
      if (item.economicsStatus !== "configured") continue;
      hasConfigured = true;
      const amt = Number(item.amountUsd ?? "0") || 0;
      if (amt <= 0) continue;
      if (item.status === "approved" || item.status === "paid") {
        approvedGross += amt;
      } else if (item.status === "earned" || item.status === "pending_review") {
        pending += amt;
      }
    }

    let reservedOrPaid = 0;
    let totalPaid = 0;
    for (const p of overview.payoutHistory) {
      const amt = Number(p.amountUsd) || 0;
      if (p.status === "requested" || p.status === "processing") {
        reservedOrPaid += amt;
      } else if (p.status === "paid") {
        reservedOrPaid += amt;
        totalPaid += amt;
      }
    }

    const availableNum = Math.max(0, approvedGross - reservedOrPaid);
    const totalEarnedNum = approvedGross + pending;
    const minNum = Number(overview.summary.minimumPayoutUsd || MINIMUM_PAYOUT_USD);
    const isEligible =
      availableNum >= minNum && overview.summary.isEligibleForPayout;
    const progressPct = Math.min(
      100,
      Math.max(0, Math.round((availableNum / minNum) * 100)),
    );
    const remainingUsd = Math.max(0, minNum - availableNum).toFixed(2);

    const status = !hasConfigured
      ? "Not Yet Configured"
      : isEligible
        ? "Eligible"
        : "In Progress";

    return {
      traderActivity,
      availableUsd: availableNum.toFixed(2),
      availableNum,
      totalEarnedUsd: totalEarnedNum.toFixed(2),
      pendingUsd: pending.toFixed(2),
      totalPaidUsd: totalPaid.toFixed(2),
      activityCount: traderActivity.length,
      status,
      isEligible,
      progressPct,
      remainingUsd,
    };
  }, [
    overview.rewardHistory,
    overview.payoutHistory,
    overview.summary.isEligibleForPayout,
  ]);

  // Real per-category summaries for additional HAFNIR reward programmes (never fabricated)
  const additionalCategories = useMemo(() => {
    const summarize = (source: "referral" | "creator" | "competition") => {
      const items = overview.rewardHistory.filter((r) => r.source === source);
      let balance = 0;
      let earned = 0;
      let hasConfigured = false;
      let hasAwaitingEconomics = false;

      for (const item of items) {
        if (item.economicsStatus === "configured") {
          hasConfigured = true;
          const amt = Number(item.amountUsd ?? "0") || 0;
          earned += amt;
          if (item.status === "approved") {
            balance += amt;
          }
        } else if (item.status === "awaiting_economics") {
          hasAwaitingEconomics = true;
        }
      }

      const status = hasConfigured
        ? "Active"
        : hasAwaitingEconomics || source === "referral"
          ? "Awaiting Economics"
          : "Not Yet Configured";

      return {
        balanceUsd: balance.toFixed(2),
        earnedUsd: earned.toFixed(2),
        status,
        hasActivity: items.length > 0,
      };
    };

    const referral = summarize("referral");
    const creator = summarize("creator");
    const competition = summarize("competition");

    return [
      {
        id: "referral",
        label: "Referral Rewards",
        balanceUsd: referral.balanceUsd,
        earnedUsd: referral.earnedUsd,
        status: referral.status,
        icon: Users,
        active: referral.hasActivity,
      },
      {
        id: "creator",
        label: "Creator Rewards",
        balanceUsd: creator.balanceUsd,
        earnedUsd: creator.earnedUsd,
        status: creator.status,
        icon: Layers,
        active: creator.hasActivity,
      },
      {
        id: "competition",
        label: "Competition Rewards",
        balanceUsd: competition.balanceUsd,
        earnedUsd: competition.earnedUsd,
        status: competition.status,
        icon: Trophy,
        active: competition.hasActivity,
      },
      {
        id: "campaign",
        label: "Special / Campaign Rewards",
        balanceUsd: "0.00",
        earnedUsd: "0.00",
        status: "Not Yet Configured",
        icon: Sparkles,
        active: false,
      },
    ];
  }, [overview.rewardHistory]);

  const [showPayoutForm, setShowPayoutForm] = useState(
    openPayoutInitially && traderMetrics.isEligible,
  );
  const [network, setNetwork] = useState<PayoutNetwork>("solana");
  const [destinationType, setDestinationType] =
    useState<PayoutDestinationType>("connected");
  const [externalAddress, setExternalAddress] = useState("");
  const [selectedWalletId, setSelectedWalletId] = useState<string>("");
  const [amountInput, setAmountInput] = useState(traderMetrics.availableUsd);
  const [reviewStep, setReviewStep] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [successNote, setSuccessNote] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");

  const filteredRewardHistory = useMemo(() => {
    if (categoryFilter === "all") return overview.rewardHistory;
    if (categoryFilter === "campaign") return [];
    return overview.rewardHistory.filter(
      (r) => (r.source as string) === categoryFilter,
    );
  }, [categoryFilter, overview.rewardHistory]);

  const matchingWallets = useMemo(() => {
    const family = network === "solana" ? "solana" : "evm";
    return overview.connectedWallets.filter((w) => w.chainFamily === family);
  }, [network, overview.connectedWallets]);

  const activeConnectedWallet =
    matchingWallets.find((w) => w.id === selectedWalletId) ??
    matchingWallets[0] ??
    null;

  const effectiveDestination =
    destinationType === "connected"
      ? (activeConnectedWallet?.address ?? "")
      : externalAddress.trim();

  const addressValidation = useMemo(() => {
    if (!effectiveDestination) return null;
    return validatePayoutDestinationAddress(network, effectiveDestination);
  }, [network, effectiveDestination]);

  const minNum = Number(overview.summary.minimumPayoutUsd || MINIMUM_PAYOUT_USD);
  const requestedNum = Number(amountInput);
  const amountValid =
    Number.isFinite(requestedNum) &&
    requestedNum >= minNum &&
    requestedNum <= traderMetrics.availableNum;

  const payoutMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/rewards/payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          network,
          payoutSource: "referral",
          destinationType,
          destinationAddress: effectiveDestination,
          amountUsd: amountInput.trim(),
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        payout?: { referenceId: string; amountUsd: string };
      };
      if (!res.ok) {
        throw new Error(json.error ?? "Failed to submit payout request.");
      }
      return json;
    },
    onSuccess: (data) => {
      setFormError(null);
      setReviewStep(false);
      setShowPayoutForm(false);
      setSuccessNote(
        `Trader Rewards payout request ${data.payout?.referenceId ?? ""} for $${data.payout?.amountUsd ?? amountInput} recorded with 0% HAFNIR fee.`,
      );
      void queryClient.invalidateQueries({ queryKey: ["rewards-overview"] });
    },
    onError: (err) => {
      setFormError(
        err instanceof Error ? err.message : "Unable to submit payout request.",
      );
    },
  });

  const handleOpenReview = () => {
    setFormError(null);
    if (!traderMetrics.isEligible) {
      setFormError(
        `Minimum payout eligibility is $${MINIMUM_PAYOUT_USD} in confirmed available Trader Rewards.`,
      );
      return;
    }
    if (!amountValid) {
      setFormError(
        `Enter an amount between $${MINIMUM_PAYOUT_USD} and $${traderMetrics.availableUsd}.`,
      );
      return;
    }
    if (!effectiveDestination) {
      setFormError(
        destinationType === "connected"
          ? `No connected ${network === "solana" ? "Solana" : "EVM"} wallet found. Link one in Settings or choose External Wallet.`
          : "Enter a destination wallet address.",
      );
      return;
    }
    if (addressValidation && !addressValidation.ok) {
      setFormError(addressValidation.error);
      return;
    }
    setReviewStep(true);
  };

  return (
    <PageContainer className="gap-5">
      {/* Page Intro Strip */}
      <div className="flex flex-col gap-2">
        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.24em] text-[#3ef58a]">
          HAFNIR REWARDS ARCHITECTURE
        </p>
        <h2 className="hafnir-display text-2xl font-bold tracking-tight text-[#f4f8fa] sm:text-3xl">
          REWARDS &amp;{" "}
          <span className="font-editorial-serif font-normal italic text-[#84fbe0]">
            Settlement.
          </span>
        </h2>
        <p className="max-w-2xl text-xs leading-relaxed text-[#96aab6] sm:text-sm">
          Unified view of HAFNIR reward programmes with dedicated Trader
          Rewards payout eligibility (${MINIMUM_PAYOUT_USD} minimum, 0% HAFNIR
          fee) across Solana and Robinhood Chain.
        </p>
      </div>

      {/* Primary Centerpiece: Trader Rewards + Trader Rewards Payout Eligibility */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Featured Trader Rewards Card */}
        <GlassPanel
          variant="emerald"
          padding="lg"
          className="relative flex flex-col justify-between gap-5 overflow-hidden border border-[#19e6a2]/30 bg-gradient-to-br from-[#0d1c1e]/95 via-[#071014]/95 to-[#04070a] lg:col-span-7"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="emerald" dot>
                  Trader Rewards
                </Badge>
                <Badge
                  variant={traderMetrics.isEligible ? "positive" : "neutral"}
                >
                  {traderMetrics.status}
                </Badge>
              </div>
              <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.2em] text-[#8fa3ae]">
                Available Trader Rewards
              </p>
              <p className="mt-1 font-mono text-4xl font-bold tracking-tight text-[#f4f8fa] tabular-nums sm:text-5xl">
                ${traderMetrics.availableUsd}
              </p>
            </div>
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#19e6a2]/35 bg-[#19e6a2]/14 text-[#84fbe0]">
              <Flame className="h-5 w-5" />
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 border-t border-white/[0.08] pt-4 sm:grid-cols-3">
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#6d828e]">
                Total Trader Earned
              </p>
              <p className="mt-1 font-mono text-lg font-semibold text-[#f4f8fa] tabular-nums">
                ${traderMetrics.totalEarnedUsd}
              </p>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#6d828e]">
                Pending Trader
              </p>
              <p className="mt-1 font-mono text-lg font-semibold text-[#cfdce3] tabular-nums">
                ${traderMetrics.pendingUsd}
              </p>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#6d828e]">
                Trader Activity
              </p>
              <p className="mt-1 font-mono text-lg font-semibold text-[#84fbe0] tabular-nums">
                {traderMetrics.activityCount}{" "}
                {traderMetrics.activityCount === 1 ? "event" : "events"}
              </p>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-[#8fa3ae]">
            Only confirmed, available Trader Rewards count toward the $
            {MINIMUM_PAYOUT_USD} payout minimum. Pending Trader Rewards and other
            reward categories do not contribute to Trader payout eligibility.
          </p>
        </GlassPanel>

        {/* Trader Rewards Payout Eligibility Card */}
        <GlassPanel
          padding="lg"
          className="flex flex-col justify-between gap-4 border border-white/[0.1] lg:col-span-5"
        >
          <div className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#84fbe0]">
                TRADER PAYOUT ELIGIBILITY
              </span>
              {traderMetrics.isEligible ? (
                <Badge variant="positive" dot>
                  Eligible
                </Badge>
              ) : (
                <Badge variant="warning" dot>
                  In Progress
                </Badge>
              )}
            </div>

            <div className="flex items-baseline justify-between gap-2">
              <div>
                <p className="text-xs text-[#8fa3ae]">
                  Confirmed Available Trader Rewards
                </p>
                <p className="mt-0.5 font-mono text-3xl font-bold text-[#f4f8fa] tabular-nums">
                  ${traderMetrics.availableUsd}
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs text-[#8fa3ae]">Minimum Payout</p>
                <p className="mt-0.5 font-mono text-sm font-semibold text-[#84fbe0] tabular-nums">
                  ${MINIMUM_PAYOUT_USD}
                </p>
              </div>
            </div>

            {/* Progress Bar */}
            <div className="space-y-1.5">
              <div className="h-2.5 w-full overflow-hidden rounded-full border border-white/[0.08] bg-[#04070a]">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    traderMetrics.isEligible
                      ? "bg-gradient-to-r from-[#19e6a2] to-[#84fbe0]"
                      : "bg-[#19e6a2]/75"
                  }`}
                  style={{ width: `${traderMetrics.progressPct}%` }}
                  role="progressbar"
                  aria-valuenow={traderMetrics.progressPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Trader Rewards payout eligibility progress"
                />
              </div>
              <div className="flex items-center justify-between font-mono text-[11px]">
                <span className="text-[#96aab6]">
                  {traderMetrics.progressPct}% of ${MINIMUM_PAYOUT_USD}
                </span>
                <span className="text-[#84fbe0]">
                  HAFNIR Payout Fee: {overview.summary.platformFeePct}%
                </span>
              </div>
            </div>

            {traderMetrics.isEligible ? (
              <div className="flex items-start gap-2 rounded-xl border border-[#19e6a2]/30 bg-[#19e6a2]/10 p-3 text-xs text-[#84fbe0]">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#19e6a2]" />
                <span>
                  Your Trader Rewards balance meets the ${MINIMUM_PAYOUT_USD}{" "}
                  minimum. Request full or partial payouts with 0% HAFNIR
                  platform fee.
                </span>
              </div>
            ) : (
              <div className="flex items-start gap-2 rounded-xl border border-white/[0.08] bg-white/[0.025] p-3 text-xs text-[#96aab6]">
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#f0b44c]" />
                <span>
                  <strong className="text-[#f4f8fa]">
                    ${traderMetrics.remainingUsd}
                  </strong>{" "}
                  more in confirmed Trader Rewards required to qualify. Pending
                  Trader Rewards (${traderMetrics.pendingUsd}) do not count.
                </span>
              </div>
            )}
          </div>

          <div className="space-y-3 border-t border-white/[0.07] pt-3">
            <Button
              type="button"
              variant="primary"
              size="lg"
              className="w-full"
              disabled={!traderMetrics.isEligible}
              leftIcon={<ArrowUpRight className="h-4 w-4" />}
              onClick={() => {
                setSuccessNote(null);
                setFormError(null);
                setReviewStep(false);
                setAmountInput(traderMetrics.availableUsd);
                setShowPayoutForm((v) => !v);
              }}
            >
              Request Payout
            </Button>

            <div className="flex items-center justify-between font-mono text-[11px] text-[#6d828e]">
              <span>Total Paid</span>
              <span className="font-semibold text-[#19e6a2] tabular-nums">
                ${traderMetrics.totalPaidUsd}
              </span>
            </div>
          </div>
        </GlassPanel>
      </section>

      {/* Additional Reward Categories Breakdown */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {additionalCategories.map((cat) => {
          const Icon = cat.icon;
          return (
            <GlassPanel
              key={cat.id}
              padding="md"
              className="flex flex-col justify-between gap-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#d2e2eb]">
                  {cat.label}
                </span>
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.03] text-[#84fbe0]">
                  <Icon className="h-4 w-4" />
                </span>
              </div>

              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <span className="font-mono text-xl font-bold text-[#f4f8fa] tabular-nums">
                    ${cat.balanceUsd}
                  </span>
                  <p className="mt-0.5 font-mono text-[10px] text-[#6d828e]">
                    Earned ${cat.earnedUsd}
                  </p>
                </div>
                <Badge variant={cat.active ? "emerald" : "neutral"}>
                  {cat.status}
                </Badge>
              </div>
            </GlassPanel>
          );
        })}
      </section>

      {/* Settlement Status Disclosure */}
      <GlassPanel
        variant="nested"
        padding="sm"
        className="flex items-start gap-2.5 border border-white/[0.08] px-4 py-3 text-xs text-[#96aab6]"
      >
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#84fbe0]" />
        <span>{overview.settlementStatus.reason}</span>
      </GlassPanel>

      {successNote ? (
        <GlassPanel
          variant="emerald"
          padding="sm"
          className="flex items-center gap-2.5 border border-[#19e6a2]/35 px-4 py-3 text-xs text-[#84fbe0]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#19e6a2]" />
          <span>{successNote}</span>
        </GlassPanel>
      ) : null}

      {/* Payout Request Flow */}
      {showPayoutForm ? (
        <GlassPanel
          padding="lg"
          className="flex flex-col gap-5 border border-[#19e6a2]/25"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-3">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#84fbe0]">
                TRADER REWARDS PAYOUT REQUEST
              </p>
              <h3 className="mt-1 text-base font-semibold text-[#f4f8fa]">
                {reviewStep
                  ? "Confirm Payout Details"
                  : "Select Network, Destination & Amount"}
              </h3>
            </div>
            <Badge variant="emerald">0% Platform Fee</Badge>
          </div>

          {formError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-[#f25f6b]/40 bg-[#f25f6b]/12 px-3 py-2.5 text-xs text-[#ff9fa7]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          ) : null}

          {!reviewStep ? (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <div className="flex flex-col gap-4">
                <div>
                  <p className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[#8fa3ae]">
                    1. Payout Network
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { id: "solana", label: "Solana" },
                        { id: "robinhood", label: "Robinhood Chain" },
                      ] as const
                    ).map((net) => (
                      <button
                        key={net.id}
                        type="button"
                        onClick={() => {
                          setNetwork(net.id);
                          setSelectedWalletId("");
                          setFormError(null);
                        }}
                        className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition-all cursor-pointer ${
                          network === net.id
                            ? "border-[#19e6a2]/45 bg-[#19e6a2]/16 text-[#84fbe0]"
                            : "border-white/[0.08] bg-white/[0.03] text-[#96aab6] hover:text-[#f4f8fa]"
                        }`}
                      >
                        {net.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[#8fa3ae]">
                    2. Destination Type
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDestinationType("connected");
                        setFormError(null);
                      }}
                      className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition-all cursor-pointer ${
                        destinationType === "connected"
                          ? "border-[#19e6a2]/45 bg-[#19e6a2]/16 text-[#84fbe0]"
                          : "border-white/[0.08] bg-white/[0.03] text-[#96aab6] hover:text-[#f4f8fa]"
                      }`}
                    >
                      Connected Wallet
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDestinationType("external");
                        setFormError(null);
                      }}
                      className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition-all cursor-pointer ${
                        destinationType === "external"
                          ? "border-[#19e6a2]/45 bg-[#19e6a2]/16 text-[#84fbe0]"
                          : "border-white/[0.08] bg-white/[0.03] text-[#96aab6] hover:text-[#f4f8fa]"
                      }`}
                    >
                      External Wallet
                    </button>
                  </div>
                </div>

                {destinationType === "connected" ? (
                  <div>
                    <p className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[#8fa3ae]">
                      Connected{" "}
                      {network === "solana" ? "Solana" : "Robinhood Chain"}{" "}
                      Wallet
                    </p>
                    {matchingWallets.length > 0 ? (
                      <select
                        aria-label="Select connected payout wallet"
                        value={activeConnectedWallet?.id ?? ""}
                        onChange={(e) => setSelectedWalletId(e.target.value)}
                        className="w-full rounded-xl border border-white/[0.12] bg-[#0a1318] px-3 py-2.5 font-mono text-xs text-[#f4f8fa] outline-none"
                      >
                        {matchingWallets.map((w) => (
                          <option key={w.id} value={w.id}>
                            {shortenAddress(w.address)} ({w.walletProvider})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 text-xs text-[#96aab6]">
                        No connected {network === "solana" ? "Solana" : "EVM"}{" "}
                        wallet on file. Switch to{" "}
                        <strong className="text-[#f4f8fa]">
                          External Wallet
                        </strong>{" "}
                        or link one in{" "}
                        <Link
                          href="/settings"
                          className="text-[#84fbe0] underline"
                        >
                          Settings
                        </Link>
                        .
                      </div>
                    )}
                  </div>
                ) : (
                  <Input
                    label={`External ${network === "solana" ? "Solana" : "Robinhood Chain (0x...)"} Address`}
                    value={externalAddress}
                    onChange={(e) => setExternalAddress(e.target.value)}
                    placeholder={
                      network === "solana"
                        ? "Enter Solana base58 address..."
                        : "0x..."
                    }
                    className="font-mono text-xs"
                    error={
                      addressValidation && !addressValidation.ok
                        ? addressValidation.error
                        : undefined
                    }
                  />
                )}
              </div>

              <div className="flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#8fa3ae]">
                      3. Payout Amount (USD)
                    </span>
                    <button
                      type="button"
                      onClick={() => setAmountInput(traderMetrics.availableUsd)}
                      className="font-mono text-[11px] text-[#84fbe0] hover:underline cursor-pointer"
                    >
                      Max: ${traderMetrics.availableUsd}
                    </button>
                  </div>
                  <Input
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    placeholder={MINIMUM_PAYOUT_USD}
                    className="mt-2 font-mono text-sm"
                    aria-label="Payout amount USD"
                  />
                  <p className="mt-1.5 text-[11px] text-[#8fa3ae]">
                    Partial payouts allowed. Minimum ${MINIMUM_PAYOUT_USD} in
                    confirmed available Trader Rewards.
                  </p>
                </div>

                <GlassPanel
                  variant="nested"
                  padding="sm"
                  className="space-y-1.5 text-xs"
                >
                  <div className="flex justify-between">
                    <span className="text-[#8fa3ae]">HAFNIR Platform Fee</span>
                    <span className="font-mono font-semibold text-[#19e6a2]">
                      0% ($0.00)
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#8fa3ae]">
                      Blockchain Network Fee
                    </span>
                    <span className="font-mono text-[#cfdce3]">
                      Separate (not deducted by HAFNIR)
                    </span>
                  </div>
                </GlassPanel>

                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    type="button"
                    variant="glass"
                    size="md"
                    onClick={() => setShowPayoutForm(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    onClick={handleOpenReview}
                  >
                    Review Payout
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4 sm:grid-cols-2">
                <div>
                  <p className="font-mono text-[10px] uppercase text-[#5e727e]">
                    Selected Network
                  </p>
                  <p className="mt-1 text-sm font-semibold text-[#84fbe0]">
                    {network === "solana" ? "Solana" : "Robinhood Chain (4663)"}
                  </p>
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase text-[#5e727e]">
                    Destination ({destinationType})
                  </p>
                  <p className="mt-1 break-all font-mono text-xs text-[#f4f8fa]">
                    {effectiveDestination}
                  </p>
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase text-[#5e727e]">
                    Payout Amount
                  </p>
                  <p className="mt-1 font-mono text-base font-bold text-[#f4f8fa]">
                    ${Number(amountInput).toFixed(2)}
                  </p>
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase text-[#5e727e]">
                    HAFNIR Platform Fee (0%)
                  </p>
                  <p className="mt-1 font-mono text-base font-bold text-[#19e6a2]">
                    $0.00 — You receive 100%
                  </p>
                </div>
              </div>

              <p className="text-xs text-[#96aab6]">
                Blockchain network gas fees are separate from HAFNIR platform
                fees and are not silently deducted from your Trader Rewards.
              </p>

              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="glass"
                  size="md"
                  onClick={() => setReviewStep(false)}
                >
                  Back
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  isLoading={payoutMutation.isPending}
                  onClick={() => payoutMutation.mutate()}
                >
                  Confirm Payout Request
                </Button>
              </div>
            </div>
          )}
        </GlassPanel>
      ) : null}

      {/* Payout History & Certificates */}
      <GlassPanel padding="lg" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-[#19e6a2]" />
            <h3 className="text-sm font-semibold text-[#f4f8fa]">
              Payout History &amp; Certificates
            </h3>
          </div>
          <span className="font-mono text-xs text-[#5e727e]">
            {overview.payoutHistory.length} request
            {overview.payoutHistory.length === 1 ? "" : "s"}
          </span>
        </div>

        {overview.payoutHistory.length === 0 ? (
          <EmptyState
            icon={<Gift className="h-5 w-5" />}
            title="No Payout Requests Yet"
            description={`Once your confirmed Trader Rewards reach $${MINIMUM_PAYOUT_USD}, you can request a full or partial payout here with 0% HAFNIR platform fee.`}
          />
        ) : (
          <div className="space-y-2.5">
            {overview.payoutHistory.map((p) => {
              const badge = payoutStatusBadge(p.status);
              return (
                <div
                  key={p.id}
                  className="flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-[#f4f8fa]">
                        {p.referenceId}
                      </span>
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                      <Badge variant="neutral">
                        {p.network === "solana" ? "Solana" : "Robinhood Chain"}
                      </Badge>
                      <Badge variant="emerald">Trader Rewards</Badge>
                    </div>
                    <p className="truncate font-mono text-[11px] text-[#8fa3ae]">
                      To {shortenAddress(p.destinationAddress)} ·{" "}
                      {new Date(p.requestedAt).toLocaleString()}
                    </p>
                    {p.txSignature ? (
                      <p className="truncate font-mono text-[11px] text-[#84fbe0]">
                        Tx: {shortenAddress(p.txSignature)}
                      </p>
                    ) : null}
                    {p.failureReason ? (
                      <p className="text-xs text-[#ff9fa7]">{p.failureReason}</p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 sm:justify-end">
                    <div className="text-left font-mono sm:text-right">
                      <p className="text-sm font-bold text-[#f4f8fa] tabular-nums">
                        ${p.netAmountUsd}
                      </p>
                      <p className="text-[10px] text-[#19e6a2]">
                        Fee ${p.platformFeeUsd} (0%)
                      </p>
                    </div>
                    {p.status === "paid" && p.certificateReferenceId ? (
                      <Link
                        href={`/rewards/certificates/${encodeURIComponent(p.certificateReferenceId)}`}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#19e6a2]/35 bg-[#19e6a2]/14 px-3 py-1.5 text-xs font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/22"
                      >
                        <FileCheck2 className="h-3.5 w-3.5" />
                        Certificate
                      </Link>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </GlassPanel>

      {/* Unified Reward Activity with Category Filters */}
      <GlassPanel padding="lg" className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Award className="h-4 w-4 text-[#84fbe0]" />
            <h3 className="text-sm font-semibold text-[#f4f8fa]">
              Reward Activity
            </h3>
          </div>

          <div
            className="flex flex-wrap items-center gap-1.5"
            role="tablist"
            aria-label="Filter reward activity by category"
          >
            {(
              [
                { id: "all", label: "All" },
                { id: "trader", label: "Trader" },
                { id: "referral", label: "Referral" },
                { id: "creator", label: "Creator" },
                { id: "competition", label: "Competition" },
                { id: "campaign", label: "Campaign" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={categoryFilter === tab.id}
                onClick={() => setCategoryFilter(tab.id)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  categoryFilter === tab.id
                    ? "border-[#19e6a2]/45 bg-[#19e6a2]/16 text-[#84fbe0]"
                    : "border-white/[0.08] bg-white/[0.025] text-[#96aab6] hover:text-[#f4f8fa]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {filteredRewardHistory.length === 0 ? (
          <EmptyState
            icon={<DollarSign className="h-5 w-5" />}
            title={
              categoryFilter === "all"
                ? "No Reward Records Yet"
                : `No ${categoryFilter.charAt(0).toUpperCase() + categoryFilter.slice(1)} Rewards Yet`
            }
            description="Confirmed reward credits will appear here with category labels, qualifying details, and timestamps."
          />
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {filteredRewardHistory.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#f4f8fa]">
                      {item.sourceLabel}
                    </span>
                    <Badge variant={rewardStatusBadge(item.status)}>
                      {item.status.replaceAll("_", " ")}
                    </Badge>
                  </div>
                  <p className="mt-0.5 font-mono text-[11px] text-[#8fa3ae]">
                    Qualifying Vol ${item.qualifyingVolumeUsd} ·{" "}
                    {new Date(item.earnedAt).toLocaleString()}
                  </p>
                </div>
                <div className="font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
                  {item.amountUsd ? `$${item.amountUsd}` : "Awaiting Economics"}
                </div>
              </div>
            ))}
          </div>
        )}
      </GlassPanel>
    </PageContainer>
  );
}
