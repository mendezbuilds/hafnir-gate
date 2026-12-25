"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import {
  type Blockhash,
  Connection,
  PublicKey,
  VersionedTransaction,
} from "@solana/web3.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Loader2,
  RefreshCw,
  Rocket,
} from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { TokenImage } from "@/components/brand/TokenImage";
import { Badge, GlassPanel } from "@/components/ui";
import { useOptionalWalletModal } from "@/features/wallet/components/WalletModalContext";
import { getExplorerTxUrl } from "@/lib/explorer";
import { getSolanaBrowserRpcUrl } from "@/features/wallet/lib/solana-rpc";
import type {
  LaunchRecoveryState,
  NativeLaunchRecord,
  SolanaLaunchStepKind,
} from "@/lib/services/launchpad/types";
import {
  classifyLaunchOutcomeError,
  LaunchOutcomeNotification,
  type LaunchAlertDetails,
  type LaunchSuccessDetails,
} from "./LaunchOutcomeNotification";

interface MyLaunchesResponse {
  launches: NativeLaunchRecord[];
}

function statusBadgeVariant(status: string) {
  if (status === "confirmed" || status === "graduated") return "emerald";
  if (status === "failed") return "negative";
  if (
    status === "awaiting_signature" ||
    status === "submitted" ||
    status === "Verification Pending" ||
    status === "Recovery Required"
  ) {
    return "warning";
  }
  return "neutral";
}

function formatLaunchTime(iso: string | null): string {
  if (!iso) return "Pending";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Pending";
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function explorerTxUrl(network: string, txHash: string): string {
  return getExplorerTxUrl(network, txHash);
}

export function resolveLaunchMarketDestination(
  launch: Pick<
    NativeLaunchRecord,
    | "network"
    | "tokenMintAddress"
    | "launchProvider"
    | "launchMechanism"
    | "launchStatus"
  >,
): { href: string; label: "View in Spots" | "View in Trenches" } | null {
  if (
    launch.launchStatus === "draft" ||
    launch.launchStatus === "awaiting_signature" ||
    launch.launchStatus === "failed"
  ) {
    return null;
  }

  const isMainnet =
    launch.network === "solana" || launch.network === "robinhood";
  const isGraduatedOrInstant =
    launch.launchStatus === "graduated" ||
    (launch.launchStatus === "confirmed" &&
      (launch.launchProvider === "meteora_damm_v2" ||
        launch.launchProvider === "raydium_cpmm" ||
        launch.launchProvider === "uniswap_v3"));

  if (isMainnet && isGraduatedOrInstant) {
    return {
      href: `/assets?q=${encodeURIComponent(launch.tokenMintAddress)}`,
      label: "View in Spots",
    };
  }

  const isBondingCurve =
    launch.launchProvider === "meteora_dbc" ||
    launch.launchMechanism === "bonding_curve";
  if (
    isBondingCurve &&
    launch.launchStatus !== "graduated" &&
    (launch.network === "solana" || launch.network === "solana-devnet")
  ) {
    return {
      href: "/trenches",
      label: "View in Trenches",
    };
  }

  return null;
}

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init?: RequestInit,
  timeoutMs = 20_000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(
        `Request timed out after ${Math.round(timeoutMs / 1000)}s. On-chain transactions may still be confirming — reconcile before retrying.`,
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function MyLaunchesPanel({
  onSelectCreate,
}: {
  onSelectCreate?: () => void;
}) {
  const queryClient = useQueryClient();
  const {
    publicKey,
    connected: solConnected,
    signTransaction: signSolTx,
    sendTransaction: sendSolTx,
  } = useWallet();
  const walletModal = useOptionalWalletModal();

  const [recoveryById, setRecoveryById] = useState<
    Record<string, LaunchRecoveryState>
  >({});
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [activeLaunchId, setActiveLaunchId] = useState<string | null>(null);
  const inFlightLaunchRef = useRef<string | null>(null);
  const [statusById, setStatusById] = useState<Record<string, string>>({});
  const [alertById, setAlertById] = useState<
    Record<string, LaunchAlertDetails>
  >({});
  const [recoverySuccess, setRecoverySuccess] =
    useState<LaunchSuccessDetails | null>(null);

  const { data, isLoading, error } = useQuery<MyLaunchesResponse>({
    queryKey: ["my-launches"],
    queryFn: async () => {
      const res = await fetch("/api/launchpad/my-launches");
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      return (await res.json()) as MyLaunchesResponse;
    },
    staleTime: 15_000,
  });

  if (isLoading) {
    return (
      <div className="hafnir-launchpad-panel flex items-center gap-2 rounded-2xl p-6 text-xs text-[#96aab6] sm:p-7">
        <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
        <span>Loading your HAFNIR launches...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="hafnir-launchpad-panel flex flex-col gap-3 rounded-2xl p-6 sm:p-7">
        <p className="text-xs text-[#96aab6]">
          {error instanceof Error
            ? error.message
            : "Sign in to view your token launches."}
        </p>
      </div>
    );
  }

  const launches = data?.launches ?? [];

  function syncLaunchInCache(updated: NativeLaunchRecord) {
    queryClient.setQueryData<MyLaunchesResponse>(["my-launches"], (prev) => {
      if (!prev?.launches) return prev;
      return {
        launches: prev.launches.map((item) =>
          item.id === updated.id ? { ...item, ...updated } : item,
        ),
      };
    });
  }

  function triggerBackgroundRefresh(
    onFailNotice?: () => void,
    launch?: NativeLaunchRecord,
  ) {
    const tasks = [
      queryClient.invalidateQueries({ queryKey: ["my-launches"] }),
      queryClient.invalidateQueries({
        queryKey: ["launchpad-discovery"],
      }),
    ];
    if (launch) {
      tasks.push(
        queryClient.invalidateQueries({
          queryKey: [
            "launchpad-token",
            launch.network,
            launch.tokenMintAddress,
          ],
        }),
      );
    }
    void Promise.all(tasks).catch((refreshErr) => {
      console.error("[Launchpad][my-launches:refresh_nonfatal]", refreshErr);
      onFailNotice?.();
    });
  }

  async function handleReconcile(
    launch: NativeLaunchRecord,
    prepareTransactions = false,
  ): Promise<LaunchRecoveryState | null> {
    if (inFlightLaunchRef.current && inFlightLaunchRef.current !== launch.id) {
      return null;
    }
    inFlightLaunchRef.current = launch.id;
    setActiveLaunchId(launch.id);
    setAlertById((prev) => {
      const next = { ...prev };
      delete next[launch.id];
      return next;
    });
    setStatusById((prev) => ({
      ...prev,
      [launch.id]: prepareTransactions
        ? "Reconciling on-chain state & preparing missing steps..."
        : "Reconciling on-chain state...",
    }));

    try {
      const res = await fetchWithTimeout(
        "/api/launchpad/recover",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            launchId: launch.id,
            prepareTransactions,
          }),
        },
        20_000,
      );
      const raw = await res.text();
      const payload = raw
        ? (JSON.parse(raw) as {
            recovery?: LaunchRecoveryState;
            error?: string;
          })
        : {};
      if (!res.ok || !payload.recovery) {
        throw new Error(payload.error ?? `Recovery failed (HTTP ${res.status})`);
      }

      const recovery = payload.recovery;
      syncLaunchInCache(recovery.launch);
      setRecoveryById((prev) => ({ ...prev, [launch.id]: recovery }));
      setExpandedIds((prev) => ({ ...prev, [launch.id]: true }));

      if (recovery.nextAction === "reconcile_complete") {
        setStatusById((prev) => {
          const next = { ...prev };
          delete next[launch.id];
          return next;
        });
        setRecoverySuccess({
          variant: "recovered",
          launch: recovery.launch,
          previouslyCompletedSteps: recovery.steps
            .filter((s) => s.status === "confirmed")
            .map((s) => s.label),
          recoveredSteps: [],
        });
        triggerBackgroundRefresh(() => {
          setRecoverySuccess((prev) =>
            prev
              ? {
                  ...prev,
                  secondaryNotice:
                    "Launch reconciled and confirmed on-chain, but refreshing launch history failed. Your token and pool are safe.",
                }
              : prev,
          );
        }, recovery.launch);
      } else if (recovery.nextAction === "none_confirmed") {
        setStatusById((prev) => {
          const next = { ...prev };
          delete next[launch.id];
          return next;
        });
        triggerBackgroundRefresh(undefined, recovery.launch);
      } else {
        setStatusById((prev) => {
          const next = { ...prev };
          delete next[launch.id];
          return next;
        });
      }
      return recovery;
    } catch (err) {
      const classified = classifyLaunchOutcomeError({
        launchId: launch.id,
        error: err,
        affectedStep: "On-Chain Reconciliation",
        setupConfirmed:
          launch.feeStatus === "paid" ||
          launch.feeStatus === "recovery_required",
        poolConfirmed: Boolean(launch.txSignature),
        liquidityConfigured: Number(launch.initialLiquidity ?? 0) > 0,
        walletConnected: solConnected,
      });
      setAlertById((prev) => ({
        ...prev,
        [launch.id]: {
          ...classified,
          actions: [
            {
              id: "reconcile",
              label: "Reconcile Launch",
              onClick: () => void handleReconcile(launch, false),
            },
            {
              id: "dismiss",
              label: "Dismiss",
              onClick: () =>
                setAlertById((prevA) => {
                  const next = { ...prevA };
                  delete next[launch.id];
                  return next;
                }),
            },
          ],
        },
      }));
      setStatusById((prev) => {
        const next = { ...prev };
        delete next[launch.id];
        return next;
      });
      return null;
    } finally {
      if (!prepareTransactions) {
        inFlightLaunchRef.current = null;
        setActiveLaunchId(null);
      }
    }
  }

  async function handleResumeLaunch(launch: NativeLaunchRecord) {
    if (inFlightLaunchRef.current || activeLaunchId) return;
    const recovery = await handleReconcile(launch, true);
    if (!recovery) {
      inFlightLaunchRef.current = null;
      setActiveLaunchId(null);
      return;
    }

    if (
      recovery.nextAction === "reconcile_complete" ||
      recovery.nextAction === "none_confirmed"
    ) {
      inFlightLaunchRef.current = null;
      setActiveLaunchId(null);
      return;
    }

    if (
      recovery.nextAction === "recovery_blocked" ||
      !recovery.preparedResume
    ) {
      const classified = classifyLaunchOutcomeError({
        launchId: launch.id,
        error: new Error(recovery.summary),
        affectedStep: "Recovery Pre-Check",
        setupConfirmed: recovery.steps.some(
          (s) => s.kind === "setup" && s.status === "confirmed",
        ),
        poolConfirmed: recovery.steps.some(
          (s) => s.kind === "pool_init" && s.status === "confirmed",
        ),
        liquidityConfigured: Number(launch.initialLiquidity ?? 0) > 0,
        walletConnected: solConnected,
      });
      setAlertById((prev) => ({
        ...prev,
        [launch.id]: {
          ...classified,
          actions: [
            {
              id: "reconcile",
              label: "Reconcile Launch",
              onClick: () => void handleReconcile(launch, false),
            },
            {
              id: "dismiss",
              label: "Dismiss",
              onClick: () =>
                setAlertById((prevA) => {
                  const next = { ...prevA };
                  delete next[launch.id];
                  return next;
                }),
            },
          ],
        },
      }));
      inFlightLaunchRef.current = null;
      setActiveLaunchId(null);
      return;
    }

    if (
      !solConnected ||
      !publicKey ||
      publicKey.toBase58() !== launch.creatorWallet
    ) {
      const classified = classifyLaunchOutcomeError({
        launchId: launch.id,
        error: new Error(
          `Connect creator wallet ${launch.creatorWallet.slice(0, 6)}...${launch.creatorWallet.slice(-4)} to resume.`,
        ),
        affectedStep: "Wallet Connection",
        setupConfirmed: recovery.steps.some(
          (s) => s.kind === "setup" && s.status === "confirmed",
        ),
        poolConfirmed: recovery.steps.some(
          (s) => s.kind === "pool_init" && s.status === "confirmed",
        ),
        liquidityConfigured: Number(launch.initialLiquidity ?? 0) > 0,
        walletConnected: false,
      });
      setAlertById((prev) => ({
        ...prev,
        [launch.id]: {
          ...classified,
          actions: [
            {
              id: "reconnect",
              label: "Reconnect Wallet",
              onClick: () => walletModal?.openWalletModal({ mode: "link" }),
            },
            {
              id: "dismiss",
              label: "Dismiss",
              onClick: () =>
                setAlertById((prevA) => {
                  const next = { ...prevA };
                  delete next[launch.id];
                  return next;
                }),
            },
          ],
        },
      }));
      walletModal?.openWalletModal({ mode: "link" });
      inFlightLaunchRef.current = null;
      setActiveLaunchId(null);
      return;
    }

    const prepared = recovery.preparedResume;
    if (
      typeof prepared.lastValidBlockHeight !== "number" ||
      !Number.isFinite(prepared.lastValidBlockHeight) ||
      prepared.lastValidBlockHeight <= 0
    ) {
      setAlertById((prev) => ({
        ...prev,
        [launch.id]: {
          id: `err:${launch.id}:missing_blockheight`,
          severity: "error",
          title: "Prepared Recovery Payload Incomplete",
          message: "Prepared recovery payload is missing blockheight metadata.",
          affectedStep: "Recovery Preparation",
          actions: [
            {
              id: "retry",
              label: "Retry Resume",
              onClick: () => void handleResumeLaunch(launch),
            },
          ],
        },
      }));
      inFlightLaunchRef.current = null;
      setActiveLaunchId(null);
      return;
    }

    const previouslyCompletedSteps = recovery.steps
      .filter((s) => s.status === "confirmed")
      .map((s) => s.label);
    const recoveredStepLabels: string[] = [];
    let currentStepLabel = "Recovery Execution";
    let currentTxSubmitted = false;
    const stepSigs: Partial<Record<SolanaLaunchStepKind, string>> = {};
    for (const s of recovery.steps) {
      if (s.status === "confirmed" && s.signature) {
        stepSigs[s.kind] = s.signature;
      }
    }

    try {
      const connection = new Connection(
        getSolanaBrowserRpcUrl(
          prepared.cluster === "devnet" ? "devnet" : "mainnet-beta",
        ),
        "confirmed",
      );
      const lastValidBlockHeight = BigInt(prepared.lastValidBlockHeight);

      for (let i = 0; i < prepared.serializedTransactions.length; i += 1) {
        const label =
          prepared.transactionLabels[i] ??
          `Step ${i + 1}/${prepared.serializedTransactions.length}`;
        const kind: SolanaLaunchStepKind =
          prepared.transactionStepKinds?.[i] ??
          (/Initial Buy/i.test(label)
            ? "initial_buy"
            : /Step 1|Create SPL Token/i.test(label)
              ? "setup"
              : "pool_init");
        currentStepLabel = label;
        currentTxSubmitted = false;

        if (
          prepared.launchProvider === "meteora_damm_v2" &&
          prepared.poolAddress &&
          kind === "initial_buy" &&
          typeof connection.getAccountInfo === "function"
        ) {
          setStatusById((prev) => ({
            ...prev,
            [launch.id]: "Verifying Meteora DAMM v2 pool state before initial buy...",
          }));
          const expectedOwner = "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG";
          const poolPk = new PublicKey(prepared.poolAddress);
          let poolReady = false;
          for (let attempt = 0; attempt < 8; attempt += 1) {
            const info = await connection
              .getAccountInfo(poolPk, "confirmed")
              .catch(() => null);
            if (info && String(info.owner) === expectedOwner) {
              poolReady = true;
              break;
            }
            await new Promise((r) => setTimeout(r, 1000));
          }
          if (!poolReady) {
            throw new Error(
              `Pool ${prepared.poolAddress} is not yet owned by cp_amm on Devnet RPC. Click Retry Step to resume Step 3.`,
            );
          }
        }

        setStatusById((prev) => ({
          ...prev,
          [launch.id]: `Awaiting wallet signature: ${label}...`,
        }));
        const tx = VersionedTransaction.deserialize(
          base64ToUint8Array(prepared.serializedTransactions[i]),
        );
        const txBlockhash =
          tx.message.recentBlockhash ??
          (prepared.blockhash as Blockhash | undefined);
        if (!txBlockhash) {
          throw new Error("Prepared recovery transaction is missing blockhash.");
        }

        let sig: string;
        if (signSolTx) {
          const signed = await signSolTx(tx);
          setStatusById((prev) => ({
            ...prev,
            [launch.id]: `Submitting ${label} to Solana...`,
          }));
          sig = await connection.sendRawTransaction(signed.serialize(), {
            skipPreflight: false,
            maxRetries: BigInt(2),
          });
        } else if (sendSolTx) {
          sig = await sendSolTx(tx, connection, { skipPreflight: false });
        } else {
          throw new Error("Connected Solana wallet cannot sign transactions.");
        }

        setStatusById((prev) => ({
          ...prev,
          [launch.id]: `Confirming ${label} (${sig.slice(0, 10)}...)...`,
        }));
        currentTxSubmitted = true;
        const conf = await connection.confirmTransaction(
          { signature: sig, blockhash: txBlockhash, lastValidBlockHeight },
          "confirmed",
        );
        if (conf?.value?.err) {
          throw new Error(
            `${label} failed on-chain: ${JSON.stringify(conf.value.err)}`,
          );
        }

        stepSigs[kind] = sig;
        recoveredStepLabels.push(label);
        if (kind === "setup" && prepared.serializedTransactions.length >= 2) {
          fetch("/api/launchpad/reconcile", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "record_setup_fee",
              launchId: launch.id,
              setupTxSignature: sig,
            }),
          }).catch(() => {});
        }
      }

      const resolvedPoolSig = (
        stepSigs.pool_init ??
        launch.txSignature ??
        ""
      ).trim();
      if (!resolvedPoolSig) {
        throw new Error(
          "Pool initialization transaction signature is missing. Please click Reconcile Launch or Resume Launch again.",
        );
      }

      currentStepLabel = "Launch Confirmation";
      setStatusById((prev) => ({
        ...prev,
        [launch.id]: "Confirming launch record...",
      }));
      const confirmBody = JSON.stringify({
        launchId: launch.id,
        txSignature: resolvedPoolSig,
        setupTxSignature: stepSigs.setup?.trim() || undefined,
        initialBuyTxSignature: stepSigs.initial_buy?.trim() || undefined,
      });

      let confirmedLaunch: NativeLaunchRecord = {
        ...launch,
        launchStatus: "confirmed",
        setupTxSignature: stepSigs.setup ?? launch.setupTxSignature,
        txSignature: stepSigs.pool_init ?? launch.txSignature,
        initialBuyTxSignature:
          stepSigs.initial_buy ?? launch.initialBuyTxSignature,
      };
      try {
        const confirmRes = await fetchWithTimeout(
          "/api/launchpad/confirm",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: confirmBody,
          },
          20_000,
        );
        const rawConfirm = await confirmRes.text();
        const confirmPayload = rawConfirm
          ? (JSON.parse(rawConfirm) as {
              launch?: NativeLaunchRecord;
              error?: string;
            })
          : {};
        if (!confirmRes.ok) {
          throw new Error(
            confirmPayload.error ??
              `Confirmation failed (HTTP ${confirmRes.status})`,
          );
        }
        if (confirmPayload.launch) {
          confirmedLaunch = confirmPayload.launch;
        }
      } catch (confirmErr) {
        // Reconcile from backend before declaring failure in case DB already confirmed
        const checkRes = await fetchWithTimeout(
          "/api/launchpad/my-launches",
          undefined,
          12_000,
        ).catch(() => null);
        let recoveredConfirmed: NativeLaunchRecord | undefined;
        if (checkRes && checkRes.ok) {
          const listPayload = (await checkRes.json().catch(() => ({}))) as {
            launches?: NativeLaunchRecord[];
          };
          recoveredConfirmed = listPayload.launches?.find(
            (l) => l.id === launch.id && l.launchStatus === "confirmed",
          );
        }
        if (!recoveredConfirmed) {
          throw confirmErr;
        }
        confirmedLaunch = recoveredConfirmed;
      }

      syncLaunchInCache(confirmedLaunch);
      setRecoveryById((prev) => ({
        ...prev,
        [launch.id]: {
          launch: confirmedLaunch,
          steps: [
            {
              kind: "setup",
              label: "Step 1: Token Mint & $1 Fee",
              status: "confirmed",
              signature:
                confirmedLaunch.setupTxSignature ??
                confirmedLaunch.creationFeeTxHash ??
                null,
              detail: "Confirmed on-chain.",
            },
            {
              kind: "pool_init",
              label: "Step 2: Pool Initialization & Liquidity",
              status: "confirmed",
              signature: confirmedLaunch.txSignature ?? null,
              detail: "Confirmed on-chain.",
            },
            ...(confirmedLaunch.initialBuyAmount &&
            Number(confirmedLaunch.initialBuyAmount) > 0
              ? [
                  {
                    kind: "initial_buy" as const,
                    label: "Step 3: Creator Initial Buy",
                    status: "confirmed" as const,
                    signature: confirmedLaunch.initialBuyTxSignature ?? null,
                    detail: "Confirmed on-chain.",
                  },
                ]
              : []),
          ],
          nextAction: "none_confirmed",
          summary: "All launch steps verified and confirmed on-chain.",
          preparedResume: null,
        },
      }));
      setStatusById((prev) => {
        const next = { ...prev };
        delete next[launch.id];
        return next;
      });
      setAlertById((prev) => {
        const next = { ...prev };
        delete next[launch.id];
        return next;
      });
      inFlightLaunchRef.current = null;
      setActiveLaunchId(null);

      setRecoverySuccess({
        variant: "recovered",
        launch: confirmedLaunch,
        previouslyCompletedSteps,
        recoveredSteps: recoveredStepLabels,
      });

      triggerBackgroundRefresh(() => {
        setRecoverySuccess((prev) =>
          prev
            ? {
                ...prev,
                secondaryNotice:
                  "Launch confirmed on-chain, but refreshing launch history failed. Your token and pool are safe.",
              }
            : prev,
        );
      }, confirmedLaunch);
    } catch (err) {
      const classified = classifyLaunchOutcomeError({
        launchId: launch.id,
        error: err,
        affectedStep: currentStepLabel,
        txSubmitted: currentTxSubmitted,
        setupConfirmed:
          Boolean(stepSigs.setup) ||
          launch.feeStatus === "paid" ||
          launch.feeStatus === "recovery_required",
        poolConfirmed: Boolean(stepSigs.pool_init),
        liquidityConfigured: Number(launch.initialLiquidity ?? 0) > 0,
        walletConnected: solConnected,
      });
      setAlertById((prev) => ({
        ...prev,
        [launch.id]: {
          ...classified,
          actions: [
            ...(classified.id.includes("wallet_disconnected")
              ? [
                  {
                    id: "reconnect" as const,
                    label: "Reconnect Wallet",
                    onClick: () =>
                      walletModal?.openWalletModal({ mode: "link" }),
                  },
                ]
              : [
                  {
                    id: "retry" as const,
                    label: "Retry Step",
                    onClick: () => void handleResumeLaunch(launch),
                  },
                  {
                    id: "reconcile" as const,
                    label: "Reconcile Launch",
                    onClick: () => void handleReconcile(launch, false),
                  },
                ]),
            {
              id: "dismiss" as const,
              label: "Dismiss",
              onClick: () =>
                setAlertById((prevA) => {
                  const next = { ...prevA };
                  delete next[launch.id];
                  return next;
                }),
            },
          ],
        },
      }));
      setStatusById((prev) => {
        const next = { ...prev };
        delete next[launch.id];
        return next;
      });
    } finally {
      inFlightLaunchRef.current = null;
      setActiveLaunchId(null);
    }
  }
  if (launches.length === 0) {
    return (
      <div className="hafnir-launchpad-panel flex flex-col items-start gap-3 rounded-2xl p-6 sm:p-7">
        <p className="text-sm font-semibold text-[#f4f8fa]">
          No HAFNIR launches yet
        </p>
        <p className="text-xs text-[#8fa3ae]">
          Your connected wallet has not created any tokens on HAFNIR yet. Launch
          an immutable fixed-supply meme token on Robinhood Chain (4663) or
          Solana to track deployment and pool verification here.
        </p>
        <Link
          href="/create-token"
          onClick={onSelectCreate}
          className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#19e6a2]/40 bg-[#19e6a2]/16 px-4 py-2 text-xs font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/22"
        >
          <Rocket className="h-3.5 w-3.5" />
          Create Token
        </Link>
      </div>
    );
  }

  return (
    <>
      <LaunchOutcomeNotification
        success={recoverySuccess}
        onDismissSuccess={() => setRecoverySuccess(null)}
      />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {launches.map((baseLaunch) => {
          const rawRecovery = recoveryById[baseLaunch.id];
          // Discard stale local recovery diagnostics if the authoritative launch record changed
          const recovery =
            rawRecovery &&
            rawRecovery.launch.launchStatus === baseLaunch.launchStatus &&
            (rawRecovery.launch.txSignature ?? null) ===
              (baseLaunch.txSignature ?? null) &&
            (rawRecovery.launch.setupTxSignature ?? null) ===
              (baseLaunch.setupTxSignature ?? null) &&
            (rawRecovery.launch.initialBuyTxSignature ?? null) ===
              (baseLaunch.initialBuyTxSignature ?? null)
              ? rawRecovery
              : undefined;
          const launch = recovery?.launch ?? baseLaunch;
          const destination = resolveLaunchMarketDestination(launch);
          const hasUnverifiedSteps = Boolean(
            recovery &&
              recovery.steps.some(
                (s) => s.status !== "confirmed",
              ),
          );
          const isConfirmed =
            (launch.launchStatus === "confirmed" ||
              launch.launchStatus === "graduated") &&
            !hasUnverifiedSteps;
          const isRecoverable = !isConfirmed && launch.network !== "robinhood";
          const displayStatus = hasUnverifiedSteps
            ? recovery?.steps.some((s) => s.status === "pending")
              ? "Verification Pending"
              : "Recovery Required"
            : launch.launchStatus;
          const isExpanded = Boolean(expandedIds[launch.id]);
          const isWorking = activeLaunchId === launch.id;
          const launchStatusMsg = statusById[launch.id];
          const launchAlert = alertById[launch.id];
          const profileHref = `/launchpad/tokens/${launch.network}/${encodeURIComponent(launch.tokenMintAddress)}`;

        return (
          <div
            key={launch.id}
            className="hafnir-launchpad-card flex flex-col justify-between gap-4 rounded-2xl p-5"
          >
            <div className="space-y-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-3.5">
                  <div className="shrink-0 rounded-2xl border border-[#19e6a2]/25 bg-[#04080c] p-0.5">
                    <TokenImage
                      src={
                        launch.imageUrl?.startsWith("data:image/")
                          ? launch.metadataUri.replace("/metadata/", "/image/")
                          : launch.imageUrl
                      }
                      alt={launch.tokenName}
                      size="md"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="hafnir-display truncate text-base font-bold text-[#f4f8fa]">
                        {launch.tokenName}
                      </p>
                      <span className="shrink-0 rounded-md border border-[#19e6a2]/25 bg-[#19e6a2]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#84fbe0]">
                        ${launch.tokenSymbol}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-[#8fa3ae]">
                      {launch.launchProvider === "uniswap_v3"
                        ? "Uniswap v3 · Instant Pool"
                        : launch.launchProvider === "meteora_damm_v2"
                          ? "Meteora DAMM v2 · Instant Pool"
                          : launch.launchProvider === "raydium_cpmm"
                            ? "Raydium CPMM · Instant Pool"
                            : "Meteora DBC · Bonding Curve"}{" "}
                      · {launch.network === "robinhood" ? "Robinhood (4663)" : launch.network}
                    </p>
                  </div>
                </div>
                <Badge variant={statusBadgeVariant(displayStatus)}>
                  {displayStatus}
                </Badge>
              </div>

              <div className="hafnir-launchpad-well grid grid-cols-2 gap-3 rounded-xl p-3.5 text-[11px]">
                <div>
                  <p className="text-[#5e727e]">Contract / Mint</p>
                  <p className="font-mono text-[#d7e2e8]">
                    {launch.tokenMintAddress.slice(0, 6)}...
                    {launch.tokenMintAddress.slice(-6)}
                  </p>
                </div>
                <div>
                  <p className="text-[#5e727e]">Initial Liquidity</p>
                  <p className="font-mono text-[#d7e2e8]">
                    {launch.initialLiquidity
                      ? `${launch.initialLiquidity} ${launch.quoteSymbol ?? "ETH"}`
                      : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[#5e727e]">Launch Time</p>
                  <p className="text-[#d7e2e8]">
                    {formatLaunchTime(launch.confirmedAt ?? launch.createdAt)}
                  </p>
                </div>
                <div>
                  <p className="text-[#5e727e]">Creation Fee</p>
                  <p className="font-mono text-[#d7e2e8]">
                    {launch.feeStatus === "paid" || Boolean(launch.creationFeeTxHash)
                      ? `$${launch.creationFeeUsdAmount ?? "1.00"} Paid`
                      : launch.feeStatus === "recovery_required"
                        ? `$${launch.creationFeeUsdAmount ?? "1.00"} Paid (Recovery)`
                        : launch.feeStatus === "refunded"
                          ? "Refunded"
                          : `Unpaid (${launch.feeStatus ?? launch.launchStatus})`}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3 text-xs">
              {isConfirmed && (
                <Link
                  href={profileHref}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#19e6a2]/40 bg-[#19e6a2]/14 px-2.5 py-1 text-[11px] font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/20"
                >
                  Token Profile
                  <ArrowUpRight className="h-3 w-3" />
                </Link>
              )}

              {launch.txSignature && (
                <a
                  href={explorerTxUrl(launch.network, launch.txSignature)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-[#d7e2e8] hover:border-[#19e6a2]/30"
                >
                  Pool Tx
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}

              {launch.setupTxSignature && (
                <a
                  href={explorerTxUrl(launch.network, launch.setupTxSignature)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-[#d7e2e8] hover:border-[#19e6a2]/30"
                >
                  Deploy Tx
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}

              {launch.creationFeeTxHash && (
                <a
                  href={explorerTxUrl(launch.network, launch.creationFeeTxHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-[#d7e2e8] hover:border-[#19e6a2]/30"
                >
                  $1 Fee Tx
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}

              {launch.initialBuyTxSignature && (
                <a
                  href={explorerTxUrl(
                    launch.network,
                    launch.initialBuyTxSignature,
                  )}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-[#d7e2e8] hover:border-[#19e6a2]/30"
                >
                  Initial Buy Tx
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}

              {destination && (
                <Link
                  href={destination.href}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#8fd3ff]/30 bg-[#8fd3ff]/10 px-2.5 py-1 text-[11px] font-medium text-[#8fd3ff]"
                >
                  {destination.label}
                </Link>
              )}

              {isRecoverable && (
                <button
                  type="button"
                  disabled={Boolean(activeLaunchId)}
                  onClick={() => handleResumeLaunch(launch)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#19e6a2]/45 bg-[#19e6a2]/16 px-2.5 py-1 text-[11px] font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/24 disabled:opacity-50"
                >
                  {isWorking ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Rocket className="h-3 w-3" />
                  )}
                  {launch.launchStatus === "failed" ||
                  launch.feeStatus === "recovery_required"
                    ? "Retry Step"
                    : "Resume Launch"}
                </button>
              )}
              {launch.network !== "robinhood" && (
                <button
                  type="button"
                  disabled={Boolean(activeLaunchId)}
                  onClick={() => handleReconcile(launch, false)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-white/[0.12] bg-white/[0.04] px-2.5 py-1 text-[11px] text-[#d7e2e8] hover:border-[#8fd3ff]/40 disabled:opacity-50"
                >
                  <RefreshCw className="h-3 w-3" />
                  Reconcile Launch
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  setExpandedIds((prev) => ({
                    ...prev,
                    [launch.id]: !prev[launch.id],
                  }))
                }
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.02] px-2.5 py-1 text-[11px] text-[#96aab6] hover:text-[#f4f8fa]"
              >
                View Details
                <ChevronDown
                  className={`h-3 w-3 transition-transform ${
                    isExpanded ? "rotate-180" : ""
                  }`}
                />
              </button>
            </div>

            {launchStatusMsg && (
              <div className="flex items-center gap-2 rounded-lg border border-[#19e6a2]/25 bg-[#19e6a2]/10 px-3 py-2 text-[11px] text-[#84fbe0]">
                <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                <span>{launchStatusMsg}</span>
              </div>
            )}

            {launchAlert && (
              <LaunchOutcomeNotification
                alert={launchAlert}
                onDismissAlert={() =>
                  setAlertById((prev) => {
                    const next = { ...prev };
                    delete next[launch.id];
                    return next;
                  })
                }
              />
            )}

            {isExpanded && (
              <div className="flex flex-col gap-2 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 text-[11px]">
                <div className="flex items-center justify-between text-[#8fa3ae]">
                  <span>Launch ID: {launch.id}</span>
                  <span>Fee State: {launch.feeStatus ?? "unpaid"}</span>
                </div>
                {launch.errorMessage && (
                  <p className="text-rose-300">
                    Last Error: {launch.errorMessage}
                  </p>
                )}
                {recovery ? (
                  <div className="flex flex-col gap-1.5 border-t border-white/[0.06] pt-2">
                    <p className="font-medium text-[#d7e2e8]">
                      {recovery.summary}
                    </p>
                    {recovery.steps.map((step) => (
                      <div
                        key={step.kind}
                        className="flex items-center justify-between gap-2 rounded-md border border-white/[0.05] bg-black/20 px-2.5 py-1.5"
                      >
                        <div className="flex items-center gap-1.5">
                          {step.status === "confirmed" ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-[#19e6a2]" />
                          ) : (
                            <AlertCircle className="h-3.5 w-3.5 text-amber-400" />
                          )}
                          <span className="font-medium text-[#f4f8fa]">
                            {step.label}
                          </span>
                        </div>
                        <span className="font-mono text-[10px] uppercase text-[#96aab6]">
                          {step.status}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : isConfirmed ? (
                  <div className="flex flex-col gap-1.5 border-t border-white/[0.06] pt-2">
                    <p className="font-medium text-[#d7e2e8]">
                      Launch confirmed; click Reconcile Launch to re-verify on-chain signatures.
                    </p>
                    <div className="flex items-center justify-between gap-2 rounded-md border border-white/[0.05] bg-black/20 px-2.5 py-1.5">
                      <span className="font-medium text-[#f4f8fa]">
                        Step 1: Token Mint & $1 Fee
                      </span>
                      <span className="font-mono text-[10px] uppercase text-[#19e6a2]">
                        {launch.setupTxSignature || launch.creationFeeTxHash
                          ? "confirmed"
                          : "pending"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 rounded-md border border-white/[0.05] bg-black/20 px-2.5 py-1.5">
                      <span className="font-medium text-[#f4f8fa]">
                        Step 2: Pool Initialization & Liquidity
                      </span>
                      <span className="font-mono text-[10px] uppercase text-[#19e6a2]">
                        {launch.txSignature ? "confirmed" : "pending"}
                      </span>
                    </div>
                    {launch.initialBuyAmount &&
                    Number(launch.initialBuyAmount) > 0 ? (
                      <div className="flex items-center justify-between gap-2 rounded-md border border-white/[0.05] bg-black/20 px-2.5 py-1.5">
                        <span className="font-medium text-[#f4f8fa]">
                          Step 3: Creator Initial Buy
                        </span>
                        <span className="font-mono text-[10px] uppercase text-[#19e6a2]">
                          {launch.initialBuyTxSignature
                            ? "confirmed"
                            : "pending"}
                        </span>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-[#8fa3ae]">
                    Click Reconcile Launch to verify on-chain step status for{" "}
                    {launch.tokenMintAddress}.
                  </p>
                )}
              </div>
            )}
          </div>
        );
      })}
      </div>
    </>
  );
}
