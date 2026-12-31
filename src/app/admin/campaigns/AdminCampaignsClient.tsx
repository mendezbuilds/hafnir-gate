"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Lock, ShieldAlert, Trophy } from "lucide-react";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge, Button, GlassPanel, KpiCard } from "@/components/ui";

interface SuspiciousFlag {
  code: string;
  severity: string;
  detail: string;
}

interface FreezeBlocker {
  source: string;
  id: string;
  userId: string;
  network: string;
  confirmedAt: string;
  reason: string;
}

interface AdminAward {
  id: string;
  awardType: "trader_prize" | "creator_campaign";
  rank: number;
  userId: string;
  recipientLabel: string;
  tokenAddress: string | null;
  tokenName: string | null;
  seasonPoints: number | null;
  eligibleVolumeUsd: string;
  eligibleTradeCount: number;
  distinctTradersCount: number | null;
  flags: SuspiciousFlag[];
  amountUsd: string;
  payoutAmountRaw: string;
  verifiedSolanaWallet: string | null;
  maskedSolanaWallet: string | null;
  awaitingWallet: boolean;
  status: "pending_review" | "approved" | "disqualified" | "paid";
  disqualifyReason: string | null;
  txSignature: string | null;
  certificateReferenceId: string | null;
  frozenAt: string;
  paidAt: string | null;
}

interface AdminOverview {
  campaign: {
    id: string;
    title: string;
    status: string;
    startsAt: string | null;
    endsAt: string | null;
    frozenAt: string | null;
    canEditStartDate: boolean;
    startDateLockReason: string | null;
    canFreeze: boolean;
    hasEnded: boolean;
  };
  pool: {
    eligibleVolumeUsd: string;
    unlockedTier: number;
    unlockedPoolUsd: string;
    nextTierLabel: string | null;
    nextThresholdUsd: string | null;
    nextPoolUsd: string | null;
    progressPctToNext: number;
  };
  freezeBlockers: FreezeBlocker[];
  previewTraders: Array<{
    rank: number;
    userId: string;
    displayName: string;
    seasonPoints: number;
    eligibleVolumeUsd: string;
    eligibleTradeCount: number;
    flags: SuspiciousFlag[];
    maskedSolanaWallet: string | null;
    projectedPrizeUsd: string;
  }>;
  previewCreators: Array<{
    rank: number | null;
    qualifies: boolean;
    tokenAddress: string;
    tokenName: string;
    creatorDisplayName: string;
    distinctTradersCount: number;
    eligibleTradeCount: number;
    eligibleVolumeUsd: string;
    flags: SuspiciousFlag[];
    maskedSolanaWallet: string | null;
    projectedPrizeUsd: string;
  }>;
  awards: AdminAward[];
}

export function AdminCampaignsClient() {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [startInput, setStartInput] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [txSignatures, setTxSignatures] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/campaigns/season1", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load Season 1 overview");
      setData(json);
      if (json.campaign?.startsAt) {
        setStartInput(json.campaign.startsAt.slice(0, 16));
      } else {
        setStartInput("");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/admin/campaigns/season1", { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Failed to load Season 1 overview");
        if (!active) return;
        setData(json);
        if (json.campaign?.startsAt) {
          setStartInput(json.campaign.startsAt.slice(0, 16));
        } else {
          setStartInput("");
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleSaveStartDate() {
    if (!startInput) return;
    setBusyId("start");
    setMessage(null);
    setError(null);
    try {
      const iso = startInput.endsWith("Z") ? startInput : `${startInput}:00.000Z`;
      const res = await fetch("/api/admin/campaigns/season1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ startsAt: iso }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Unable to update start date");
      setMessage(`Season 1 updated: ${json.campaign.startsAt} → ${json.campaign.endsAt}`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save start date");
    } finally {
      setBusyId(null);
    }
  }

  async function handleFreeze() {
    setBusyId("freeze");
    setMessage(null);
    setError(null);
    try {
      const res = await fetch("/api/admin/campaigns/season1/freeze", {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Unable to freeze Season 1");
      }
      setMessage(
        `Season 1 frozen at ${json.frozenAt}. Created ${json.traderAwardsCount} trader prize(s) and ${json.creatorAwardsCount} creator campaign award(s).`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Freeze failed");
    } finally {
      setBusyId(null);
    }
  }

  async function handleAwardAction(
    awardId: string,
    payload:
      | { action: "approve" }
      | { action: "disqualify"; reason?: string }
      | { action: "mark_paid"; txSignature: string },
  ) {
    setBusyId(awardId);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch(`/api/admin/campaigns/awards/${awardId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Action failed");
      setMessage(
        json.certificateReferenceId
          ? `Verified paid! Certificate issued: ${json.certificateReferenceId}`
          : `Award updated to ${json.status}.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <PageContainer className="space-y-6 pb-20">
      <PageHeader
        title="Admin · Season 1 Campaigns"
        description="Configure start date (UTC, locked once started), freeze winners after endsAt with zero pending trades, review flags, and verify manual USDC prizes."
        actions={
          <Link href="/admin/payouts">
            <Button variant="glass" size="sm">
              ← Rewards Payouts Queue
            </Button>
          </Link>
        }
      />

      {error ? (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
          {error}
        </div>
      ) : null}
      {message ? (
        <div className="rounded-xl border border-[#19e6a2]/40 bg-[#19e6a2]/10 p-3 text-xs text-[#84fbe0]">
          {message}
        </div>
      ) : null}

      {loading || !data ? (
        <GlassPanel className="p-8 text-center text-sm text-[#96aab6]">
          Loading Season 1 campaign controls...
        </GlassPanel>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              label="Season Status"
              value={
                data.campaign.status === "not_scheduled"
                  ? "NOT SCHEDULED"
                  : data.campaign.status.toUpperCase()
              }
              sublabel={
                data.campaign.startsAt && data.campaign.endsAt
                  ? `${data.campaign.startsAt.slice(0, 10)} → ${data.campaign.endsAt.slice(0, 10)} UTC`
                  : "Start date to be announced"
              }
            />
            <KpiCard
              label="Eligible Volume"
              value={`$${Number(data.pool.eligibleVolumeUsd).toLocaleString("en-US")}`}
              sublabel={`Tier ${data.pool.unlockedTier} unlocked`}
            />
            <KpiCard
              label="Unlocked Trader Pool"
              value={`$${data.pool.unlockedPoolUsd}`}
              sublabel={
                data.pool.nextTierLabel
                  ? `${data.pool.progressPctToNext}% to ${data.pool.nextTierLabel} ($${data.pool.nextPoolUsd})`
                  : "Maximum tier unlocked"
              }
            />
            <KpiCard
              label="Freeze Blockers"
              value={String(data.freezeBlockers.length)}
              sublabel={
                data.freezeBlockers.length === 0
                  ? "No pending/unvalued trades"
                  : "Must clear before freeze"
              }
            />
          </div>

          {/* Schedule & Freeze Controls */}
          <GlassPanel className="space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#f4f8fa]">
                  Season 1 Schedule &amp; Freeze (2 Months UTC)
                </h2>
                <p className="text-xs text-[#96aab6]">
                  {data.campaign.canEditStartDate
                    ? "Pick a future UTC start date (endsAt auto-sets to +2 calendar months). Locks once the season starts."
                    : data.campaign.startDateLockReason}
                </p>
              </div>
              <Badge variant={data.campaign.status === "frozen" ? "emerald" : "neutral"}>
                {data.campaign.status === "frozen"
                  ? "Frozen"
                  : data.campaign.status === "not_scheduled"
                    ? "Not Scheduled"
                    : data.campaign.hasEnded
                      ? "Ready / Ended"
                      : "Upcoming / Active"}
              </Badge>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block font-mono text-[10px] uppercase text-[#96aab6]">
                  Start Date (UTC)
                </label>
                <input
                  type="datetime-local"
                  value={startInput}
                  disabled={!data.campaign.canEditStartDate || busyId === "start"}
                  onChange={(e) => setStartInput(e.target.value)}
                  className="mt-1 rounded-lg border border-white/[0.12] bg-[#060c10] px-3 py-2 font-mono text-xs text-[#f4f8fa] disabled:opacity-50"
                />
              </div>
              <Button
                variant="glass"
                size="sm"
                disabled={!data.campaign.canEditStartDate || busyId === "start"}
                onClick={() => void handleSaveStartDate()}
              >
                {data.campaign.canEditStartDate ? "Save Start Date" : <><Lock className="mr-1 h-3.5 w-3.5" /> Start Date Locked</>}
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={!data.campaign.canFreeze || busyId === "freeze"}
                onClick={() => void handleFreeze()}
              >
                <Trophy className="mr-1.5 h-3.5 w-3.5" />
                {data.campaign.status === "frozen" ? "Already Frozen" : "Freeze Season 1 Winners"}
              </Button>
            </div>

            {data.freezeBlockers.length > 0 ? (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
                  <AlertTriangle className="h-4 w-4" />
                  <span>
                    {data.freezeBlockers.length} blocking trade(s) inside Season 1 window must be reconciled/valued before freezing:
                  </span>
                </div>
                <div className="max-h-48 overflow-y-auto font-mono text-[11px] text-amber-100/90 space-y-1">
                  {data.freezeBlockers.map((b) => (
                    <div key={`${b.source}:${b.id}`}>
                      {b.source} · {b.id} · {b.network} · {b.confirmedAt} · {b.reason}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </GlassPanel>

          {/* Frozen Awards Queue */}
          {data.awards.length > 0 ? (
            <GlassPanel className="space-y-4 p-5">
              <div>
                <h2 className="text-sm font-semibold text-[#f4f8fa]">
                  Frozen Prize Awards (Manual USDC Settlement)
                </h2>
                <p className="text-xs text-[#96aab6]">
                  Prizes can only be paid to each winner&apos;s verified linked Solana wallet. Addresses cannot be manually overridden. Disqualified places stay empty.
                </p>
              </div>
              <div className="space-y-3">
                {data.awards.map((award) => (
                  <div
                    key={award.id}
                    className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={award.awardType === "creator_campaign" ? "silver" : "emerald"}>
                            {award.awardType === "creator_campaign"
                              ? `Creator #${award.rank}`
                              : `Trader #${award.rank}`}
                          </Badge>
                          <span className="text-sm font-semibold text-[#f4f8fa]">
                            {award.recipientLabel}
                          </span>
                          {award.tokenName ? (
                            <span className="font-mono text-xs text-[#84fbe0]">
                              {award.tokenName}
                            </span>
                          ) : null}
                          <Badge variant={award.status === "paid" ? "positive" : award.status === "disqualified" ? "negative" : "neutral"}>
                            {award.status}
                          </Badge>
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-[#96aab6]">
                          <span>Volume: ${award.eligibleVolumeUsd}</span>
                          <span>Trades: {award.eligibleTradeCount}</span>
                          {award.seasonPoints !== null ? <span>Points: {award.seasonPoints}</span> : null}
                          {award.distinctTradersCount !== null ? (
                            <span>Distinct Traders: {award.distinctTradersCount}</span>
                          ) : null}
                          <span>
                            Wallet:{" "}
                            {award.verifiedSolanaWallet
                              ? award.maskedSolanaWallet
                              : "No verified Solana wallet — waiting"}
                          </span>
                        </div>
                        {award.flags.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-amber-300">
                            <ShieldAlert className="h-3.5 w-3.5" />
                            {award.flags.map((f, i) => (
                              <span key={i}>{f.code}</span>
                            ))}
                          </div>
                        ) : null}
                      </div>

                      <div className="text-right">
                        <div className="font-mono text-lg font-bold text-[#19e6a2]">
                          ${award.amountUsd} USDC
                        </div>
                        {award.certificateReferenceId ? (
                          <Link
                            href={`/rewards/certificates/${award.certificateReferenceId}`}
                            className="font-mono text-[11px] text-[#84fbe0] hover:underline"
                          >
                            View Certificate →
                          </Link>
                        ) : null}
                      </div>
                    </div>

                    {award.status === "pending_review" ? (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={busyId === award.id}
                          onClick={() => void handleAwardAction(award.id, { action: "approve" })}
                        >
                          Approve Winner
                        </Button>
                        <Button
                          variant="glass"
                          size="sm"
                          disabled={busyId === award.id}
                          onClick={() =>
                            void handleAwardAction(award.id, {
                              action: "disqualify",
                              reason: "Disqualified during Season 1 review.",
                            })
                          }
                        >
                          Disqualify (Leave Empty)
                        </Button>
                      </div>
                    ) : award.status === "approved" ? (
                      award.awaitingWallet ? (
                        <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                          Waiting for winner to link a verified Solana wallet to their account. Payment cannot be verified yet.
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            placeholder="Solana USDC tx signature (sent after freeze)"
                            value={txSignatures[award.id] ?? ""}
                            onChange={(e) =>
                              setTxSignatures((prev) => ({
                                ...prev,
                                [award.id]: e.target.value,
                              }))
                            }
                            className="min-w-0 w-full rounded-lg border border-white/[0.12] bg-[#060c10] px-3 py-2 font-mono text-xs text-[#f4f8fa] sm:min-w-[280px] sm:flex-1"
                          />
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={busyId === award.id || !(txSignatures[award.id]?.trim())}
                            onClick={() =>
                              void handleAwardAction(award.id, {
                                action: "mark_paid",
                                txSignature: (txSignatures[award.id] ?? "").trim(),
                              })
                            }
                          >
                            <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                            Verify &amp; Mark Paid
                          </Button>
                          <Button
                            variant="glass"
                            size="sm"
                            disabled={busyId === award.id}
                            onClick={() =>
                              void handleAwardAction(award.id, {
                                action: "disqualify",
                                reason: "Disqualified before payment.",
                              })
                            }
                          >
                            Disqualify
                          </Button>
                        </div>
                      )
                    ) : null}
                  </div>
                ))}
              </div>
            </GlassPanel>
          ) : (
            <GlassPanel className="space-y-3 p-5">
              <h2 className="text-sm font-semibold text-[#f4f8fa]">
                Live Standings Preview (Nothing Is Owed Until Frozen)
              </h2>
              <p className="text-xs text-[#96aab6]">
                {data.previewTraders.length} ranked trader(s) · {data.previewCreators.filter((c) => c.qualifies).length} qualifying creator token(s) (≥25 distinct real traders).
              </p>
            </GlassPanel>
          )}
        </>
      )}
    </PageContainer>
  );
}
