"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Wallet,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import { PageContainer } from "@/components/layout/PageContainer";
import { Badge, Button, EmptyState, GlassPanel, Input } from "@/components/ui";

interface AdminPayoutItem {
  id: string;
  referenceId: string;
  userId: string;
  recipientLabel: string;
  network: string;
  payoutAsset: string;
  payoutAmountRaw: string | null;
  destinationAddress: string;
  maskedDestinationAddress: string;
  amountUsd: string;
  netAmountUsd: string;
  rewardTypesSummary: string | null;
  status: string;
  txSignature: string | null;
  rejectionReason: string | null;
  failureReason: string | null;
  riskWarning: string | null;
  requestedAt: string;
  approvedAt: string | null;
  paidAt: string | null;
  rejectedAt: string | null;
}

interface AdminHeldRewardItem {
  id: string;
  feeLedgerId: string;
  rewardType: string;
  rewardTypeLabel: string;
  userId: string;
  recipientLabel: string;
  network: string;
  tokenAddress: string;
  feeAssetSymbol: string;
  rewardAssetAmountRaw: string;
  rewardUsdAmount: string | null;
  usdValuationStatus: string;
  holdReason: string | null;
  confirmedAt: string;
}

interface AdminPayoutsPayload {
  requests: AdminPayoutItem[];
  heldRewards: AdminHeldRewardItem[];
}

function statusVariant(status: string) {
  if (status === "paid") return "positive" as const;
  if (status === "approved" || status === "processing")
    return "emerald" as const;
  if (status === "rejected" || status === "failed") return "negative" as const;
  return "warning" as const;
}

export function AdminPayoutsClient() {
  const qc = useQueryClient();
  const [txInputs, setTxInputs] = useState<Record<string, string>>({});
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(
    null,
  );

  const { data, isLoading, isFetching, refetch } = useQuery<AdminPayoutsPayload>(
    {
      queryKey: ["admin-payouts"],
      queryFn: async () => {
        const res = await fetch("/api/admin/payouts", { cache: "no-store" });
        const json = (await res.json()) as AdminPayoutsPayload & {
          error?: string;
        };
        if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
        return json;
      },
      staleTime: 15_000,
    },
  );

  const payoutMutation = useMutation({
    mutationFn: async (params: {
      id: string;
      action: "approve" | "reject" | "mark_paid";
      txSignature?: string;
      reason?: string;
    }) => {
      const res = await fetch(`/api/admin/payouts/${encodeURIComponent(params.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: params.action,
          ...(params.txSignature ? { txSignature: params.txSignature } : {}),
          ...(params.reason ? { reason: params.reason } : {}),
        }),
      });
      const json = (await res.json()) as { error?: string; status?: string };
      if (!res.ok) throw new Error(json.error ?? "Action failed.");
      return json;
    },
    onSuccess: (_res, vars) => {
      setNotice({
        kind: "ok",
        text: `Payout updated (${vars.action.replace("_", " ")}).`,
      });
      void qc.invalidateQueries({ queryKey: ["admin-payouts"] });
    },
    onError: (err) => {
      setNotice({
        kind: "err",
        text: err instanceof Error ? err.message : "Action failed.",
      });
    },
  });

  const heldRewardMutation = useMutation({
    mutationFn: async (params: {
      id: string;
      decision: "release" | "reject";
    }) => {
      const res = await fetch(`/api/admin/rewards/${encodeURIComponent(params.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: params.decision }),
      });
      const json = (await res.json()) as { error?: string; status?: string };
      if (!res.ok) throw new Error(json.error ?? "Review failed.");
      return json;
    },
    onSuccess: (_res, vars) => {
      setNotice({
        kind: "ok",
        text: `Held reward ${vars.decision === "release" ? "released" : "rejected"}.`,
      });
      void qc.invalidateQueries({ queryKey: ["admin-payouts"] });
    },
    onError: (err) => {
      setNotice({
        kind: "err",
        text: err instanceof Error ? err.message : "Review failed.",
      });
    },
  });

  return (
    <PageContainer className="gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-[#3ef58a]">
            ADMINISTRATION · MANUAL TREASURY SETTLEMENT
          </p>
          <h1 className="hafnir-display mt-1 text-2xl font-bold text-[#f4f8fa]">
            Payout Requests &amp; Held Rewards
          </h1>
          <p className="mt-1 text-xs text-[#96aab6]">
            Send USDC on Solana from your own wallet, then submit the transaction
            signature. The server verifies mint, recipient, and exact amount
            on-chain before marking paid. No private keys are stored on the
            server.
          </p>
        </div>
        <Button
          size="sm"
          variant="glass"
          isLoading={isFetching}
          onClick={() => void refetch()}
          leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
        >
          Refresh
        </Button>
      </div>

      {notice ? (
        <GlassPanel
          padding="sm"
          className={`flex items-center gap-2 border px-4 py-3 text-xs ${
            notice.kind === "ok"
              ? "border-[#19e6a2]/35 bg-[#19e6a2]/10 text-[#84fbe0]"
              : "border-[#f25f6b]/40 bg-[#f25f6b]/12 text-[#ff9fa7]"
          }`}
        >
          {notice.kind === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <XCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{notice.text}</span>
        </GlassPanel>
      ) : null}

      {isLoading ? (
        <GlassPanel padding="lg" className="flex items-center justify-center py-12 text-xs text-[#96aab6]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#19e6a2]" />
          Loading payout queue...
        </GlassPanel>
      ) : (
        <>
          {/* Payout Requests Queue */}
          <GlassPanel padding="lg" className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Wallet className="h-4 w-4 text-[#19e6a2]" />
                <h2 className="text-sm font-semibold text-[#f4f8fa]">
                  Payout Requests ({data?.requests.length ?? 0})
                </h2>
              </div>
            </div>

            {!data?.requests.length ? (
              <EmptyState
                title="No Payout Requests"
                description="Submitted user payout requests appear here for approval and on-chain USDC verification."
              />
            ) : (
              <div className="space-y-3">
                {data.requests.map((req) => (
                  <div
                    key={req.id}
                    className="space-y-3 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-[#f4f8fa]">
                            {req.referenceId}
                          </span>
                          <Badge variant={statusVariant(req.status)}>
                            {req.status}
                          </Badge>
                          <Badge variant="neutral">
                            {req.recipientLabel}
                          </Badge>
                          {req.rewardTypesSummary ? (
                            <Badge variant="silver">
                              {req.rewardTypesSummary}
                            </Badge>
                          ) : null}
                        </div>
                        <p className="font-mono text-[11px] text-[#8fa3ae]">
                          Destination: {req.destinationAddress} · {req.network}{" "}
                          ({req.payoutAsset})
                        </p>
                        <p className="font-mono text-[11px] text-[#6d828e]">
                          Requested: {new Date(req.requestedAt).toUTCString()}
                        </p>
                        {req.riskWarning ? (
                          <div className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-[#f0b44c]/40 bg-[#f0b44c]/12 px-2.5 py-1 text-[11px] font-medium text-[#f6cb78]">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            <span>
                              Warning: User is flagged ({req.riskWarning.replaceAll("_", " ")})
                            </span>
                          </div>
                        ) : null}
                        {req.txSignature ? (
                          <p className="break-all font-mono text-[11px] text-[#84fbe0]">
                            Tx: {req.txSignature}
                          </p>
                        ) : null}
                        {req.rejectionReason ? (
                          <p className="text-xs text-[#ff9fa7]">
                            Rejection reason: {req.rejectionReason}
                          </p>
                        ) : null}
                      </div>

                      <div className="text-right font-mono">
                        <p className="text-lg font-bold text-[#19e6a2] tabular-nums">
                          ${req.netAmountUsd}
                        </p>
                        <p className="text-[10px] text-[#6d828e]">
                          USDC on Solana (0% fee)
                        </p>
                      </div>
                    </div>

                    {req.status === "requested" ? (
                      <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
                        <Button
                          size="sm"
                          variant="primary"
                          isLoading={payoutMutation.isPending}
                          onClick={() =>
                            payoutMutation.mutate({
                              id: req.id,
                              action: "approve",
                            })
                          }
                        >
                          Approve
                        </Button>
                        <div className="flex flex-1 flex-wrap items-center gap-2">
                          <Input
                            placeholder="Rejection reason (optional)"
                            value={rejectReasons[req.id] ?? ""}
                            onChange={(e) =>
                              setRejectReasons((prev) => ({
                                ...prev,
                                [req.id]: e.target.value,
                              }))
                            }
                            className="h-8 max-w-xs text-xs"
                          />
                          <Button
                            size="sm"
                            variant="glass"
                            isLoading={payoutMutation.isPending}
                            onClick={() =>
                              payoutMutation.mutate({
                                id: req.id,
                                action: "reject",
                                reason: rejectReasons[req.id],
                              })
                            }
                          >
                            Reject
                          </Button>
                        </div>
                      </div>
                    ) : null}

                    {(req.status === "approved" || req.status === "processing") ? (
                      <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
                        <Input
                          placeholder="Paste Solana USDC transaction signature..."
                          value={txInputs[req.id] ?? ""}
                          onChange={(e) =>
                            setTxInputs((prev) => ({
                              ...prev,
                              [req.id]: e.target.value,
                            }))
                          }
                          className="h-9 flex-1 font-mono text-xs"
                        />
                        <Button
                          size="sm"
                          variant="primary"
                          isLoading={payoutMutation.isPending}
                          onClick={() =>
                            payoutMutation.mutate({
                              id: req.id,
                              action: "mark_paid",
                              txSignature: (txInputs[req.id] ?? "").trim(),
                            })
                          }
                        >
                          Verify &amp; Mark Paid
                        </Button>
                        {!req.txSignature ? (
                          <Button
                            size="sm"
                            variant="glass"
                            isLoading={payoutMutation.isPending}
                            onClick={() =>
                              payoutMutation.mutate({
                                id: req.id,
                                action: "reject",
                                reason:
                                  rejectReasons[req.id] ??
                                  "Rejected before payment.",
                              })
                            }
                          >
                            Reject
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </GlassPanel>

          {/* Held Rewards Review Queue */}
          <GlassPanel padding="lg" className="space-y-4">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-[#f0b44c]" />
              <h2 className="text-sm font-semibold text-[#f4f8fa]">
                Held Rewards for Review ({data?.heldRewards.length ?? 0})
              </h2>
            </div>

            {!data?.heldRewards.length ? (
              <EmptyState
                title="No Held Rewards"
                description="Rewards held for wash-trade flags or suspended/restricted accounts appear here."
              />
            ) : (
              <div className="space-y-2.5">
                {data.heldRewards.map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f0b44c]/25 bg-[#f0b44c]/5 p-3.5 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#f4f8fa]">
                          {r.rewardTypeLabel}
                        </span>
                        <Badge variant="warning">
                          {(r.holdReason ?? "held_review").replaceAll("_", " ")}
                        </Badge>
                        <Badge variant="neutral">{r.recipientLabel}</Badge>
                      </div>
                      <p className="font-mono text-[11px] text-[#8fa3ae]">
                        {r.network} · {r.feeAssetSymbol} ·{" "}
                        {new Date(r.confirmedAt).toUTCString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-sm font-bold text-[#f4f8fa] tabular-nums">
                        {r.rewardUsdAmount ? `$${Number(r.rewardUsdAmount).toFixed(2)}` : "Pending USD"}
                      </span>
                      <Button
                        size="sm"
                        variant="primary"
                        isLoading={heldRewardMutation.isPending}
                        onClick={() =>
                          heldRewardMutation.mutate({
                            id: r.id,
                            decision: "release",
                          })
                        }
                      >
                        Release
                      </Button>
                      <Button
                        size="sm"
                        variant="glass"
                        isLoading={heldRewardMutation.isPending}
                        onClick={() =>
                          heldRewardMutation.mutate({
                            id: r.id,
                            decision: "reject",
                          })
                        }
                      >
                        Reject
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </GlassPanel>
        </>
      )}
    </PageContainer>
  );
}
