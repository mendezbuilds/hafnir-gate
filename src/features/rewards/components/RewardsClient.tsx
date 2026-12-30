"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowUpRight,
  Award,
  CheckCircle2,
  Clock,
  FileCheck2,
  Flame,
  Gift,
  Layers,
  ShieldCheck,
  Users,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { PageContainer } from "@/components/layout/PageContainer";
import { Badge, Button, EmptyState, GlassPanel, Input } from "@/components/ui";
import {
  MINIMUM_PAYOUT_USD,
  PAYOUT_TARGET_HOURS,
  validatePayoutDestinationAddress,
  type PayoutDestinationType,
  type PayoutStatus,
  type RewardsOverviewResponse,
} from "@/lib/services/rewards/types";

interface RewardsClientProps {
  initialOverview: RewardsOverviewResponse;
  openPayoutInitially?: boolean;
}

type CategoryFilter = "all" | "cashback" | "creator" | "referrer";

function payoutStatusBadge(status: PayoutStatus) {
  if (status === "paid") return { variant: "positive" as const, label: "Paid" };
  if (status === "approved" || status === "processing")
    return {
      variant: "emerald" as const,
      label: status === "approved" ? "Approved" : "Processing",
    };
  if (status === "rejected" || status === "failed")
    return {
      variant: "negative" as const,
      label: status === "rejected" ? "Rejected" : "Failed",
    };
  return { variant: "warning" as const, label: "Requested" };
}

function rewardStatusBadge(status: string) {
  if (status === "available" || status === "approved" || status === "paid")
    return "positive" as const;
  if (status === "rejected") return "negative" as const;
  if (status === "held_review" || status === "pending") return "warning" as const;
  return "neutral" as const;
}

function rewardStatusLabel(status: string) {
  if (status === "held_review") return "Held for Review";
  return status.replaceAll("_", " ");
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

  const payoutsEnabled = overview.settlementStatus.payoutsEnabled;
  const minUsd = overview.summary.minimumPayoutUsd || MINIMUM_PAYOUT_USD;
  const minNum = Number(minUsd) || Number(MINIMUM_PAYOUT_USD);
  const availableNum = Number(overview.summary.availableRewardsUsd) || 0;
  const canRequestPayout =
    payoutsEnabled &&
    overview.summary.isEligibleForPayout &&
    availableNum >= minNum;
  const progressPct = Math.min(
    100,
    Math.max(0, Math.round((availableNum / minNum) * 100)),
  );
  const remainingUsd = Math.max(0, minNum - availableNum).toFixed(2);

  const [showPayoutForm, setShowPayoutForm] = useState(
    Boolean(openPayoutInitially && canRequestPayout),
  );
  const [destinationType, setDestinationType] =
    useState<PayoutDestinationType>("connected");
  const [externalAddress, setExternalAddress] = useState("");
  const [selectedWalletId, setSelectedWalletId] = useState<string>("");
  const [amountInput, setAmountInput] = useState(
    overview.summary.availableRewardsUsd,
  );
  const [reviewStep, setReviewStep] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [successNote, setSuccessNote] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");

  const filteredRewardHistory = useMemo(() => {
    if (categoryFilter === "all") return overview.rewardHistory;
    if (categoryFilter === "referrer") {
      return overview.rewardHistory.filter(
        (r) => r.source === "referrer" || r.source === "referral",
      );
    }
    return overview.rewardHistory.filter((r) => r.source === categoryFilter);
  }, [categoryFilter, overview.rewardHistory]);

  const solanaWallets = useMemo(
    () => overview.connectedWallets.filter((w) => w.chainFamily === "solana"),
    [overview.connectedWallets],
  );

  const activeConnectedWallet =
    solanaWallets.find((w) => w.id === selectedWalletId) ??
    solanaWallets[0] ??
    null;

  const effectiveDestination =
    destinationType === "connected"
      ? (activeConnectedWallet?.address ?? "")
      : externalAddress.trim();

  const addressValidation = useMemo(() => {
    if (!effectiveDestination) return null;
    return validatePayoutDestinationAddress("solana", effectiveDestination);
  }, [effectiveDestination]);

  const requestedNum = Number(amountInput);
  const amountValid =
    Number.isFinite(requestedNum) &&
    requestedNum >= minNum &&
    requestedNum <= availableNum;

  const payoutMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/rewards/payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          network: "solana",
          payoutSource: "combined",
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
        `Payout request ${data.payout?.referenceId ?? ""} for $${data.payout?.amountUsd ?? amountInput} USDC on Solana submitted. Target settlement: within ${PAYOUT_TARGET_HOURS} hours.`,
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
    if (!payoutsEnabled) {
      setFormError("Payout requests are currently paused.");
      return;
    }
    if (!overview.summary.isEligibleForPayout) {
      setFormError(
        `Minimum payout is $${minUsd} across your combined available balance.`,
      );
      return;
    }
    if (!amountValid) {
      setFormError(
        `Enter an amount between $${minUsd} and $${overview.summary.availableRewardsUsd}.`,
      );
      return;
    }
    if (!effectiveDestination) {
      setFormError(
        destinationType === "connected"
          ? "No connected Solana wallet found. Link one in Settings or choose External Wallet."
          : "Enter a Solana destination wallet address.",
      );
      return;
    }
    if (addressValidation && !addressValidation.ok) {
      setFormError(addressValidation.error);
      return;
    }
    setReviewStep(true);
  };

  const categoryCards = [
    {
      id: "trader",
      label: "Trader Rewards",
      share: "20% of HAFNIR trade fee",
      availableUsd: overview.summary.byCategory.trader.availableUsd,
      pendingUsd: overview.summary.byCategory.trader.pendingUsd,
      heldUsd: overview.summary.byCategory.trader.heldUsd,
      icon: Flame,
    },
    {
      id: "creator",
      label: "Creator Rewards",
      share: "25% on HAFNIR-launched tokens",
      availableUsd: overview.summary.byCategory.creator.availableUsd,
      pendingUsd: overview.summary.byCategory.creator.pendingUsd,
      heldUsd: overview.summary.byCategory.creator.heldUsd,
      icon: Layers,
    },
    {
      id: "referral",
      label: "Referral Rewards",
      share: "5% from first trade · no cap",
      availableUsd: overview.summary.byCategory.referral.availableUsd,
      pendingUsd: overview.summary.byCategory.referral.pendingUsd,
      heldUsd: overview.summary.byCategory.referral.heldUsd,
      icon: Users,
    },
  ];

  return (
    <PageContainer className="gap-5">
      {/* Header */}
      <div className="flex flex-col gap-2">
        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.24em] text-[#3ef58a]">
          HAFNIR REWARD PAYOUTS
        </p>
        <h2 className="hafnir-display text-2xl font-bold tracking-tight text-[#f4f8fa] sm:text-3xl">
          REWARDS &amp;{" "}
          <span className="font-editorial-serif font-normal italic text-[#84fbe0]">
            Payouts.
          </span>
        </h2>
        <p className="max-w-2xl text-xs leading-relaxed text-[#96aab6] sm:text-sm">
          Earn Trader Rewards, Creator Rewards, and Referral Rewards from
          reconciled production trade fees. Payouts are sent in USDC on Solana
          with 0% HAFNIR fee (target: within {PAYOUT_TARGET_HOURS} hours).
        </p>
      </div>

      {/* Main Balance & Request Payout Split */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <GlassPanel
          variant="emerald"
          padding="lg"
          className="relative flex flex-col justify-between gap-5 overflow-hidden border border-[#19e6a2]/30 bg-gradient-to-br from-[#0d1c1e]/95 via-[#071014]/95 to-[#04070a] lg:col-span-7"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="emerald" dot>
                  Available Balance
                </Badge>
                <Badge variant="silver">Paid in USDC · Solana</Badge>
              </div>
              <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.2em] text-[#8fa3ae]">
                Combined Available Rewards
              </p>
              <p className="mt-1 font-mono text-4xl font-bold tracking-tight text-[#f4f8fa] tabular-nums sm:text-5xl">
                ${overview.summary.availableRewardsUsd}
              </p>
            </div>
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#19e6a2]/35 bg-[#19e6a2]/14 text-[#84fbe0]">
              <Gift className="h-5 w-5" />
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 border-t border-white/[0.08] pt-4 sm:grid-cols-4">
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#6d828e]">
                Pending
              </p>
              <p className="mt-1 font-mono text-base font-semibold text-[#cfdce3] tabular-nums">
                ${overview.summary.pendingRewardsUsd}
              </p>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#6d828e]">
                Held Review
              </p>
              <p className="mt-1 font-mono text-base font-semibold text-[#f6cb78] tabular-nums">
                ${overview.summary.heldRewardsUsd}
              </p>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#6d828e]">
                Requested
              </p>
              <p className="mt-1 font-mono text-base font-semibold text-[#84fbe0] tabular-nums">
                ${overview.summary.reservedRewardsUsd}
              </p>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#6d828e]">
                Total Paid
              </p>
              <p className="mt-1 font-mono text-base font-semibold text-[#19e6a2] tabular-nums">
                ${overview.summary.totalPaidUsd}
              </p>
            </div>
          </div>
        </GlassPanel>

        <GlassPanel
          padding="lg"
          className="flex flex-col justify-between gap-4 border border-white/[0.1] lg:col-span-5"
        >
          <div className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#84fbe0]">
                PAYOUT ELIGIBILITY
              </span>
              {!payoutsEnabled ? (
                <Badge variant="neutral" dot>
                  Paused
                </Badge>
              ) : overview.summary.isEligibleForPayout ? (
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
                <p className="text-xs text-[#8fa3ae]">Minimum Payout</p>
                <p className="mt-0.5 font-mono text-2xl font-bold text-[#f4f8fa] tabular-nums">
                  ${minUsd}
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs text-[#8fa3ae]">Target Time</p>
                <p className="mt-0.5 font-mono text-sm font-semibold text-[#84fbe0]">
                  Within {PAYOUT_TARGET_HOURS} hours
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="h-2.5 w-full overflow-hidden rounded-full border border-white/[0.08] bg-[#04070a]">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    overview.summary.isEligibleForPayout
                      ? "bg-gradient-to-r from-[#19e6a2] to-[#84fbe0]"
                      : "bg-[#19e6a2]/75"
                  }`}
                  style={{ width: `${progressPct}%` }}
                  role="progressbar"
                  aria-valuenow={progressPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Combined payout eligibility progress"
                />
              </div>
              <div className="flex items-center justify-between font-mono text-[11px]">
                <span className="text-[#96aab6]">
                  {progressPct}% of ${minUsd}
                </span>
                <span className="text-[#84fbe0]">
                  HAFNIR Fee: {overview.summary.platformFeePct}%
                </span>
              </div>
            </div>

            {!payoutsEnabled ? (
              <div className="flex items-start gap-2 rounded-xl border border-white/[0.08] bg-white/[0.025] p-3 text-xs text-[#96aab6]">
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#f0b44c]" />
                <span>
                  Payout requests are currently paused. Once enabled, payouts
                  are paid in USDC on Solana within {PAYOUT_TARGET_HOURS} hours.
                </span>
              </div>
            ) : overview.summary.isEligibleForPayout ? (
              <div className="flex items-start gap-2 rounded-xl border border-[#19e6a2]/30 bg-[#19e6a2]/10 p-3 text-xs text-[#84fbe0]">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#19e6a2]" />
                <span>
                  Your combined balance meets the ${minUsd} minimum. Request a
                  USDC payout on Solana (target: within {PAYOUT_TARGET_HOURS}{" "}
                  hours).
                </span>
              </div>
            ) : (
              <div className="flex items-start gap-2 rounded-xl border border-white/[0.08] bg-white/[0.025] p-3 text-xs text-[#96aab6]">
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#f0b44c]" />
                <span>
                  <strong className="text-[#f4f8fa]">${remainingUsd}</strong>{" "}
                  more in available rewards required to unlock Request Payout.
                </span>
              </div>
            )}
          </div>

          <Button
            type="button"
            variant="primary"
            size="lg"
            className="w-full"
            disabled={!canRequestPayout}
            leftIcon={<ArrowUpRight className="h-4 w-4" />}
            onClick={() => {
              setSuccessNote(null);
              setFormError(null);
              setReviewStep(false);
              setAmountInput(overview.summary.availableRewardsUsd);
              setShowPayoutForm((v) => !v);
            }}
          >
            Request Payout
          </Button>
        </GlassPanel>
      </section>

      {/* Reward Category Cards */}
      <section className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {categoryCards.map((cat) => {
          const Icon = cat.icon;
          return (
            <GlassPanel
              key={cat.id}
              padding="md"
              className="flex flex-col justify-between gap-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-xs font-semibold text-[#f4f8fa]">
                    {cat.label}
                  </span>
                  <p className="mt-0.5 font-mono text-[10px] text-[#84fbe0]">
                    {cat.share}
                  </p>
                </div>
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.03] text-[#84fbe0]">
                  <Icon className="h-4 w-4" />
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-mono text-2xl font-bold text-[#f4f8fa] tabular-nums">
                  ${cat.availableUsd}
                </span>
                <span className="font-mono text-[10px] text-[#6d828e]">
                  Pending ${cat.pendingUsd}
                  {Number(cat.heldUsd) > 0 ? ` · Held $${cat.heldUsd}` : ""}
                </span>
              </div>
            </GlassPanel>
          );
        })}
      </section>

      {/* Status Banner */}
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

      {/* Request Payout Form (Solana USDC only) */}
      {showPayoutForm && canRequestPayout ? (
        <GlassPanel
          padding="lg"
          className="flex flex-col gap-5 border border-[#19e6a2]/25"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-3">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#84fbe0]">
                REQUEST PAYOUT · SOLANA USDC
              </p>
              <h3 className="mt-1 text-base font-semibold text-[#f4f8fa]">
                {reviewStep
                  ? "Confirm Payout Request"
                  : "Destination Wallet & Amount"}
              </h3>
            </div>
            <Badge variant="emerald">Target: within {PAYOUT_TARGET_HOURS}h</Badge>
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
                    Destination Type (Solana USDC)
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
                  solanaWallets.length > 0 ? (
                    <select
                      aria-label="Select connected Solana wallet"
                      value={activeConnectedWallet?.id ?? ""}
                      onChange={(e) => setSelectedWalletId(e.target.value)}
                      className="w-full rounded-xl border border-white/[0.12] bg-[#0a1318] px-3 py-2.5 font-mono text-xs text-[#f4f8fa] outline-none"
                    >
                      {solanaWallets.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.address.slice(0, 6)}…{w.address.slice(-4)} (
                          {w.walletProvider})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 text-xs text-[#96aab6]">
                      No connected Solana wallet found. Switch to{" "}
                      <strong className="text-[#f4f8fa]">External Wallet</strong>{" "}
                      or link one in{" "}
                      <Link href="/settings" className="text-[#84fbe0] underline">
                        Settings
                      </Link>
                      .
                    </div>
                  )
                ) : (
                  <Input
                    label="External Solana Wallet Address"
                    value={externalAddress}
                    onChange={(e) => setExternalAddress(e.target.value)}
                    placeholder="Enter Solana base58 address..."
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
                      Payout Amount (USD → USDC)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setAmountInput(overview.summary.availableRewardsUsd)
                      }
                      className="font-mono text-[11px] text-[#84fbe0] hover:underline cursor-pointer"
                    >
                      Max: ${overview.summary.availableRewardsUsd}
                    </button>
                  </div>
                  <Input
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    placeholder={minUsd}
                    className="mt-2 font-mono text-sm"
                    aria-label="Payout amount USD"
                  />
                  <p className="mt-1.5 text-[11px] text-[#8fa3ae]">
                    Minimum ${minUsd} across combined available rewards. 0%
                    HAFNIR fee.
                  </p>
                </div>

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
                    Payout Method
                  </p>
                  <p className="mt-1 text-sm font-semibold text-[#84fbe0]">
                    USDC on Solana
                  </p>
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase text-[#5e727e]">
                    Target Time
                  </p>
                  <p className="mt-1 text-sm font-semibold text-[#f4f8fa]">
                    Within {PAYOUT_TARGET_HOURS} hours
                  </p>
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase text-[#5e727e]">
                    Amount
                  </p>
                  <p className="mt-1 font-mono text-base font-bold text-[#f4f8fa]">
                    ${Number(amountInput).toFixed(2)} USDC
                  </p>
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase text-[#5e727e]">
                    HAFNIR Fee
                  </p>
                  <p className="mt-1 font-mono text-base font-bold text-[#19e6a2]">
                    $0.00 (0%)
                  </p>
                </div>
              </div>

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

      {/* Payout History & Shareable Certificates */}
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
            description={`Once your combined available rewards reach $${minUsd}, you can request a USDC payout on Solana here (target: within ${PAYOUT_TARGET_HOURS} hours).`}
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
                      <Badge variant="neutral">Solana USDC</Badge>
                      {p.rewardTypesSummary ? (
                        <Badge variant="silver">{p.rewardTypesSummary}</Badge>
                      ) : null}
                    </div>
                    <p className="font-mono text-[11px] text-[#8fa3ae]">
                      To {p.maskedDestinationAddress} ·{" "}
                      {new Date(p.requestedAt).toLocaleString()}
                    </p>
                    {p.rejectionReason ? (
                      <p className="text-xs text-[#ff9fa7]">
                        {p.rejectionReason}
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
                      <p className="text-[10px] text-[#19e6a2]">0% fee</p>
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

      {/* Reward History */}
      <GlassPanel padding="lg" className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Award className="h-4 w-4 text-[#84fbe0]" />
            <h3 className="text-sm font-semibold text-[#f4f8fa]">
              Reward History
            </h3>
          </div>

          <div
            className="flex flex-wrap items-center gap-1.5"
            role="tablist"
            aria-label="Filter reward history by type"
          >
            {(
              [
                { id: "all", label: "All" },
                { id: "cashback", label: "Trader Rewards" },
                { id: "creator", label: "Creator Rewards" },
                { id: "referrer", label: "Referral Rewards" },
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
            icon={<Award className="h-5 w-5" />}
            title="No Reward Entries Yet"
            description="Trader Rewards, Creator Rewards, and Referral Rewards from reconciled production trades appear here."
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
                      {rewardStatusLabel(item.status)}
                    </Badge>
                    {item.network ? (
                      <Badge variant="neutral">{item.network}</Badge>
                    ) : null}
                  </div>
                  <p className="mt-0.5 font-mono text-[11px] text-[#8fa3ae]">
                    {item.assetSymbol ? `${item.assetSymbol} · ` : ""}
                    {new Date(item.earnedAt).toLocaleString()}
                  </p>
                </div>
                <div className="font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
                  {item.amountUsd ? `$${item.amountUsd}` : "Pending Valuation"}
                </div>
              </div>
            ))}
          </div>
        )}
      </GlassPanel>
    </PageContainer>
  );
}
