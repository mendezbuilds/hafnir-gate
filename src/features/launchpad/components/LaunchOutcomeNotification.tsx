"use client";

import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Info,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Wallet,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import type {
  NativeLaunchRecord,
  SolanaLaunchStepKind,
} from "@/lib/services/launchpad/types";

export type LaunchNotificationSeverity =
  | "success"
  | "warning"
  | "error"
  | "info";

export type LaunchSafetyStatus = "safe" | "unknown" | "affected" | "not_started";

export interface LaunchAssetSafetySummary {
  token: LaunchSafetyStatus;
  fee: LaunchSafetyStatus;
  pool: LaunchSafetyStatus;
  liquidity: LaunchSafetyStatus;
}

export interface LaunchNotificationAction {
  id: "retry" | "resume" | "reconcile" | "reconnect" | "my_launches" | "dismiss";
  label: string;
  onClick: () => void;
}

export interface LaunchSuccessDetails {
  variant: "created" | "recovered";
  launch: NativeLaunchRecord;
  previouslyCompletedSteps?: string[];
  recoveredSteps?: string[];
  txSignatures?: Array<{ label: string; signature: string }>;
  secondaryNotice?: string | null;
}

export interface LaunchAlertDetails {
  id: string;
  severity: "warning" | "error" | "info";
  title: string;
  message: string;
  affectedStep?: string;
  safety?: LaunchAssetSafetySummary;
  actions?: LaunchNotificationAction[];
}

export interface LaunchOutcomeNotificationProps {
  success?: LaunchSuccessDetails | null;
  alert?: LaunchAlertDetails | null;
  onDismissSuccess?: () => void;
  onDismissAlert?: () => void;
  onOpenMyLaunches?: () => void;
}

export function getExplorerTxUrl(network: string, signature: string): string {
  if (network === "robinhood") {
    return `https://robinhoodchain.blockscout.com/tx/${signature}`;
  }
  const cluster = network === "solana-devnet" ? "?cluster=devnet" : "";
  return `https://explorer.solana.com/tx/${signature}${cluster}`;
}

export function getTokenProfilePath(launch: NativeLaunchRecord): string | null {
  if (launch.network === "robinhood" || launch.network === "solana") {
    return `/launchpad/tokens/${launch.network}/${encodeURIComponent(launch.tokenMintAddress)}`;
  }
  return null;
}

function safetyBadgeLabel(status: LaunchSafetyStatus): string {
  switch (status) {
    case "safe":
      return "Confirmed Safe";
    case "unknown":
      return "Pending / Unknown";
    case "affected":
      return "Needs Attention";
    case "not_started":
      return "Not Yet Executed";
  }
}

function safetyBadgeClass(status: LaunchSafetyStatus): string {
  switch (status) {
    case "safe":
      return "border-[#19e6a2]/30 bg-[#19e6a2]/12 text-[#84fbe0]";
    case "unknown":
      return "border-amber-400/30 bg-amber-500/12 text-amber-200";
    case "affected":
      return "border-rose-500/30 bg-rose-500/12 text-rose-200";
    case "not_started":
      return "border-white/[0.1] bg-white/[0.04] text-[#96aab6]";
  }
}

export function stepKindDisplayName(kind?: SolanaLaunchStepKind | string): string {
  switch (kind) {
    case "setup":
      return "Step 1: SPL Token Setup & $1 Creation Fee";
    case "pool_init":
      return "Step 2: Pool Initialization & Initial Liquidity";
    case "initial_buy":
      return "Step 3: Creator Initial Buy";
    default:
      return kind ? String(kind) : "Launch Execution";
  }
}

export function classifyLaunchOutcomeError(params: {
  launchId?: string | null;
  error: unknown;
  affectedStep?: string;
  txSubmitted?: boolean;
  setupConfirmed?: boolean;
  poolConfirmed?: boolean;
  liquidityConfigured?: boolean;
  walletConnected?: boolean;
}): Omit<LaunchAlertDetails, "actions"> {
  const rawMessage =
    params.error instanceof Error
      ? params.error.message
      : typeof params.error === "string"
        ? params.error
        : "An unexpected issue occurred while processing the launch.";

  const lower = rawMessage.toLowerCase();
  const isWalletDisconnected =
    params.walletConnected === false ||
    /wallet.*not connected|connect.*wallet|cannot sign|walletdisconnected/i.test(
      lower,
    );
  const isUserRejected = /user rejected|rejected the request|declined/i.test(
    lower,
  );
  const isRpcOrTimeout =
    /rpc|503|429|timeout|timed out|failed to fetch|network|unavailable|econnrefused|unreachable|not yet owned|indexing/i.test(
      lower,
    );
  const isExpiredBlockhash =
    (params.error instanceof Error &&
      params.error.name === "TransactionExpiredBlockheightExceededError") ||
    /block height exceeded|blockhash not found|expired|7050008/i.test(lower);
  const isPendingConfirmation =
    Boolean(params.txSubmitted) ||
    /pending|still confirming|unconfirmed|conclusively reconciled/i.test(lower);

  const isDefinitiveOnChainFailure =
    !isWalletDisconnected &&
    !isUserRejected &&
    !isRpcOrTimeout &&
    !isExpiredBlockhash &&
    /failed on-chain|instructionerror|accountownedbywrongprogram|3007|simulation failed|insufficient funds|custom program error/i.test(
      lower,
    );

  const safety: LaunchAssetSafetySummary = {
    token: params.setupConfirmed
      ? "safe"
      : params.txSubmitted
        ? "unknown"
        : "not_started",
    fee: params.setupConfirmed
      ? "safe"
      : params.txSubmitted
        ? "unknown"
        : "not_started",
    pool: params.poolConfirmed
      ? "safe"
      : params.txSubmitted && params.affectedStep?.includes("Pool")
        ? "unknown"
        : "not_started",
    liquidity: params.poolConfirmed
      ? "safe"
      : !params.liquidityConfigured
        ? "not_started"
        : params.txSubmitted && params.affectedStep?.includes("Pool")
          ? "unknown"
          : "not_started",
  };

  if (isWalletDisconnected) {
    return {
      id: `warn:${params.launchId ?? "new"}:wallet_disconnected`,
      severity: "warning",
      title: "Wallet Disconnected",
      message:
        "Your wallet disconnected before signing could complete. Reconnect your wallet to continue this exact launch without paying the $1 fee again.",
      affectedStep: params.affectedStep,
      safety,
    };
  }

  if (isUserRejected) {
    return {
      id: `warn:${params.launchId ?? "new"}:signature_rejected`,
      severity: "warning",
      title: "Signature Required to Continue",
      message:
        "The wallet signature request was cancelled. Your existing launch state is preserved — approve the next signature to resume.",
      affectedStep: params.affectedStep,
      safety,
    };
  }

  if (isExpiredBlockhash) {
    return {
      id: `warn:${params.launchId ?? "new"}:blockhash_expired`,
      severity: "warning",
      title: "Transaction Blockhash Expired",
      message: /transaction expired before confirmation/i.test(rawMessage)
        ? rawMessage
        : "The prepared transaction blockhash expired before confirmation. Request a fresh blockhash and retry the remaining step.",
      affectedStep: params.affectedStep,
      safety,
    };
  }

  if (isRpcOrTimeout || (isPendingConfirmation && !isDefinitiveOnChainFailure)) {
    return {
      id: `warn:${params.launchId ?? "new"}:pending_or_rpc`,
      severity: "warning",
      title: isRpcOrTimeout
        ? "RPC Temporarily Unavailable — Outcome Unconfirmed"
        : "Transaction Submitted — Confirmation Still Pending",
      message: `${rawMessage} Because the on-chain outcome is not yet conclusive, HAFNIR has not marked this launch as failed. Reconcile on-chain state before retrying.`,
      affectedStep: params.affectedStep,
      safety: {
        ...safety,
        token: safety.token === "not_started" && params.txSubmitted ? "unknown" : safety.token,
        fee: safety.fee === "not_started" && params.txSubmitted ? "unknown" : safety.fee,
      },
    };
  }

  return {
    id: `err:${params.launchId ?? "new"}:${params.affectedStep ?? "exec"}:${rawMessage.slice(0, 32)}`,
    severity: "error",
    title: isDefinitiveOnChainFailure
      ? "On-Chain Execution Error"
      : "Launch Step Could Not Complete",
    message: rawMessage,
    affectedStep: params.affectedStep,
    safety,
  };
}

function collectExplorerSignatures(
  success: LaunchSuccessDetails,
): Array<{ label: string; signature: string }> {
  const seen = new Set<string>();
  const out: Array<{ label: string; signature: string }> = [];
  const push = (label: string, sig?: string | null) => {
    if (!sig || seen.has(sig)) return;
    seen.add(sig);
    out.push({ label, signature: sig });
  };

  for (const item of success.txSignatures ?? []) {
    push(item.label, item.signature);
  }
  push("Step 1 (Setup & $1 Fee)", success.launch.setupTxSignature);
  push("Step 2 (Pool Initialization)", success.launch.txSignature);
  push("Step 3 (Creator Initial Buy)", success.launch.initialBuyTxSignature);
  return out;
}

const PARTICLE_OFFSETS = [
  { left: "12%", delay: "0ms", color: "#19e6a2" },
  { left: "24%", delay: "90ms", color: "#84fbe0" },
  { left: "38%", delay: "40ms", color: "#34d399" },
  { left: "52%", delay: "120ms", color: "#19e6a2" },
  { left: "66%", delay: "60ms", color: "#6ee7b7" },
  { left: "78%", delay: "140ms", color: "#84fbe0" },
  { left: "88%", delay: "30ms", color: "#19e6a2" },
];

export function LaunchOutcomeNotification({
  success,
  alert,
  onDismissSuccess,
  onDismissAlert,
  onOpenMyLaunches,
}: LaunchOutcomeNotificationProps) {
  useEffect(() => {
    if (!success || !onDismissSuccess) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onDismissSuccess();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [success, onDismissSuccess]);

  const signatures = success ? collectExplorerSignatures(success) : [];
  const profilePath = success ? getTokenProfilePath(success.launch) : null;

  return (
    <>
      <style>{`
        @keyframes hafnirModalEnter {
          0% {
            opacity: 0;
            transform: translateY(10px) scale(0.97);
          }
          100% {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }
        @keyframes hafnirCheckDraw {
          0% {
            stroke-dashoffset: 36;
          }
          100% {
            stroke-dashoffset: 0;
          }
        }
        @keyframes hafnirParticleFloat {
          0% {
            opacity: 0;
            transform: translateY(14px) scale(0.6);
          }
          35% {
            opacity: 0.9;
          }
          100% {
            opacity: 0;
            transform: translateY(-28px) scale(1.1);
          }
        }
        .hafnir-modal-enter {
          animation: hafnirModalEnter 240ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        .hafnir-check-path {
          stroke-dasharray: 36;
          stroke-dashoffset: 36;
          animation: hafnirCheckDraw 420ms 120ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .hafnir-particle {
          animation: hafnirParticleFloat 1250ms ease-out forwards;
        }
      `}</style>

      {alert ? (
        <div
          role={alert.severity === "error" ? "alert" : "status"}
          data-testid={`launch-alert-${alert.severity}`}
          className={`rounded-2xl border p-4 transition-all ${
            alert.severity === "error"
              ? "border-rose-500/35 bg-rose-500/10 text-rose-100"
              : alert.severity === "warning"
                ? "border-amber-400/35 bg-amber-500/10 text-amber-100"
                : "border-[#19e6a2]/30 bg-[#19e6a2]/10 text-[#d7fff4]"
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              {alert.severity === "error" ? (
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
              ) : alert.severity === "warning" ? (
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
              ) : (
                <Info className="mt-0.5 h-5 w-5 shrink-0 text-[#19e6a2]" />
              )}
              <div className="space-y-1">
                <p className="text-sm font-semibold">{alert.title}</p>
                {alert.affectedStep ? (
                  <p className="text-[11px] font-medium uppercase tracking-wider opacity-85">
                    Affected Step: {alert.affectedStep}
                  </p>
                ) : null}
                <p className="text-xs leading-relaxed opacity-90">
                  {alert.message}
                </p>
              </div>
            </div>
            {onDismissAlert ? (
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={onDismissAlert}
                className="rounded-lg p-1 opacity-70 transition hover:bg-white/10 hover:opacity-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </div>

          {alert.safety ? (
            <div className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {(
                [
                  ["Token", alert.safety.token],
                  ["$1 Fee", alert.safety.fee],
                  ["Pool", alert.safety.pool],
                  ["Liquidity", alert.safety.liquidity],
                ] as const
              ).map(([label, status]) => (
                <div
                  key={label}
                  className={`rounded-lg border px-2 py-1 text-[10px] ${safetyBadgeClass(status)}`}
                >
                  <span className="opacity-75">{label}: </span>
                  <span className="font-semibold">
                    {safetyBadgeLabel(status)}
                  </span>
                </div>
              ))}
            </div>
          ) : null}

          {alert.actions && alert.actions.length > 0 ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {alert.actions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  onClick={action.onClick}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-[#f4f8fa] transition hover:bg-white/15 cursor-pointer"
                >
                  {action.id === "reconnect" ? (
                    <Wallet className="h-3.5 w-3.5" />
                  ) : action.id === "reconcile" ? (
                    <RefreshCw className="h-3.5 w-3.5" />
                  ) : action.id === "retry" || action.id === "resume" ? (
                    <RotateCcw className="h-3.5 w-3.5" />
                  ) : null}
                  {action.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {success ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="hafnir-launch-success-title"
          data-testid={`launch-success-modal-${success.variant}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#04070a]/80 p-4 backdrop-blur-sm"
        >
          <div className="hafnir-modal-enter relative w-full max-w-lg overflow-hidden rounded-2xl border border-[#19e6a2]/40 bg-[#0a1016] p-6 shadow-[0_0_60px_-15px_rgba(25,230,162,0.4)]">
            <div className="pointer-events-none absolute inset-x-0 top-0 h-24 overflow-hidden">
              {PARTICLE_OFFSETS.map((p, idx) => (
                <span
                  key={idx}
                  className="hafnir-particle absolute top-8 h-1.5 w-1.5 rounded-full"
                  style={{
                    left: p.left,
                    animationDelay: p.delay,
                    backgroundColor: p.color,
                  }}
                />
              ))}
            </div>

            <div className="relative flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-[#19e6a2]/45 bg-[#19e6a2]/15 shadow-[0_0_24px_rgba(25,230,162,0.35)]">
                  <svg
                    viewBox="0 0 24 24"
                    className="h-6 w-6 text-[#19e6a2]"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path className="hafnir-check-path" d="M5 13l4 4L19 7" />
                  </svg>
                </div>
                <div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#19e6a2]/30 bg-[#19e6a2]/12 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#84fbe0]">
                    <Sparkles className="h-3 w-3" />
                    {success.variant === "recovered"
                      ? "Existing Launch Recovered"
                      : "Launch Confirmed"}
                  </span>
                  <h3
                    id="hafnir-launch-success-title"
                    className="mt-1 text-lg font-bold text-[#f4f8fa]"
                  >
                    {success.variant === "recovered"
                      ? "Launch Successfully Recovered!"
                      : "Token Launch Successful!"}
                  </h3>
                </div>
              </div>

              {onDismissSuccess ? (
                <button
                  type="button"
                  aria-label="Close success modal"
                  onClick={onDismissSuccess}
                  className="rounded-lg p-1.5 text-[#8fa3ae] transition hover:bg-white/[0.06] hover:text-[#f4f8fa] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              ) : null}
            </div>

            <div className="mt-4 space-y-3">
              <div className="rounded-xl border border-[#19e6a2]/25 bg-[#19e6a2]/8 p-3.5">
                <p className="text-sm font-semibold text-[#84fbe0]">
                  {success.variant === "recovered"
                    ? `${success.launch.tokenName} (${success.launch.tokenSymbol}) is now successful!`
                    : `${success.launch.tokenName} (${success.launch.tokenSymbol})`}
                </p>
                <p className="mt-1 text-xs text-[#b8cbd5]">
                  {success.variant === "recovered"
                    ? "Your previously interrupted launch has been verified on-chain and completed without duplicating your $1 fee or already-confirmed steps."
                    : "Your token was created and its liquidity pool was initialized on-chain."}
                </p>
              </div>

              {success.secondaryNotice ? (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                  <span>{success.secondaryNotice}</span>
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-2 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 text-xs sm:grid-cols-2">
                <div>
                  <p className="text-[#8fa3ae]">Final Launch Status</p>
                  <p className="mt-0.5 inline-flex items-center gap-1 font-semibold text-[#19e6a2]">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {success.launch.launchStatus}
                  </p>
                </div>
                {success.variant === "recovered" ? (
                  <div>
                    <p className="text-[#8fa3ae]">Original Launch ID</p>
                    <p className="mt-0.5 font-mono text-[11px] text-[#f4f8fa] break-all">
                      {success.launch.id}
                    </p>
                  </div>
                ) : (
                  <div>
                    <p className="text-[#8fa3ae]">Network</p>
                    <p className="mt-0.5 font-medium text-[#f4f8fa]">
                      {success.launch.network}
                    </p>
                  </div>
                )}
                <div className="sm:col-span-2">
                  <p className="text-[#8fa3ae]">Token Mint</p>
                  <p className="mt-0.5 font-mono text-[11px] text-[#f4f8fa] break-all">
                    {success.launch.tokenMintAddress}
                  </p>
                </div>
                {(success.launch.poolAddress || success.launch.curveAddress) ? (
                  <div className="sm:col-span-2">
                    <p className="text-[#8fa3ae]">Pool / Curve Address</p>
                    <p className="mt-0.5 font-mono text-[11px] text-[#f4f8fa] break-all">
                      {success.launch.poolAddress ?? success.launch.curveAddress}
                    </p>
                  </div>
                ) : null}
              </div>

              {success.variant === "recovered" &&
              ((success.previouslyCompletedSteps?.length ?? 0) > 0 ||
                (success.recoveredSteps?.length ?? 0) > 0) ? (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-2.5 text-xs">
                    <p className="text-[11px] font-semibold text-[#8fa3ae]">
                      Previously Completed Steps
                    </p>
                    <ul className="mt-1 space-y-1 text-[#d7e4ec]">
                      {(success.previouslyCompletedSteps ?? []).length > 0 ? (
                        success.previouslyCompletedSteps!.map((step) => (
                          <li key={step} className="flex items-center gap-1.5">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#19e6a2]" />
                            <span>{step}</span>
                          </li>
                        ))
                      ) : (
                        <li className="text-[#8fa3ae]">None</li>
                      )}
                    </ul>
                  </div>
                  <div className="rounded-xl border border-[#19e6a2]/25 bg-[#19e6a2]/8 p-2.5 text-xs">
                    <p className="text-[11px] font-semibold text-[#84fbe0]">
                      Completed During Recovery
                    </p>
                    <ul className="mt-1 space-y-1 text-[#f4f8fa]">
                      {(success.recoveredSteps ?? []).length > 0 ? (
                        success.recoveredSteps!.map((step) => (
                          <li key={step} className="flex items-center gap-1.5">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#19e6a2]" />
                            <span>{step}</span>
                          </li>
                        ))
                      ) : (
                        <li className="text-[#8fa3ae]">
                          Reconciled from on-chain state
                        </li>
                      )}
                    </ul>
                  </div>
                </div>
              ) : null}

              {signatures.length > 0 ? (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-[#8fa3ae]">
                    Transaction Explorer Links
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {signatures.map((item) => (
                      <a
                        key={item.signature}
                        href={getExplorerTxUrl(
                          success.launch.network,
                          item.signature,
                        )}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-white/[0.04] px-2.5 py-1 text-[11px] text-[#f4f8fa] transition hover:border-[#19e6a2]/40"
                      >
                        {item.label}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                {profilePath ? (
                  <Link
                    href={profilePath}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#19e6a2]/45 bg-[#19e6a2]/20 px-3.5 py-2 text-xs font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/28"
                  >
                    View Token
                    <ExternalLink className="h-3.5 w-3.5" />
                  </Link>
                ) : signatures[0] ? (
                  <a
                    href={getExplorerTxUrl(
                      success.launch.network,
                      signatures[0].signature,
                    )}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#19e6a2]/45 bg-[#19e6a2]/20 px-3.5 py-2 text-xs font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/28"
                  >
                    View Token on Explorer
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                ) : null}

                {onOpenMyLaunches ? (
                  <button
                    type="button"
                    onClick={() => {
                      onDismissSuccess?.();
                      onOpenMyLaunches();
                    }}
                    className="rounded-lg border border-white/[0.12] bg-white/[0.06] px-3.5 py-2 text-xs font-medium text-[#f4f8fa] hover:bg-white/[0.12] cursor-pointer"
                  >
                    {success.variant === "recovered"
                      ? "Return to My Launches"
                      : "Open My Launches"}
                  </button>
                ) : onDismissSuccess ? (
                  <button
                    type="button"
                    onClick={onDismissSuccess}
                    className="rounded-lg border border-white/[0.12] bg-white/[0.06] px-3.5 py-2 text-xs font-medium text-[#f4f8fa] hover:bg-white/[0.12] cursor-pointer"
                  >
                    Done
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

export function LaunchPendingBanner({ message }: { message: string }) {
  return (
    <div
      role="status"
      className="flex items-center gap-2 rounded-xl border border-[#19e6a2]/30 bg-[#19e6a2]/10 px-3.5 py-2.5 text-xs text-[#84fbe0]"
    >
      <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
      <span>{message}</span>
    </div>
  );
}
