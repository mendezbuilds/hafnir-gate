"use client";

import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import {
  type Blockhash,
  Connection,
  PublicKey,
  VersionedTransaction,
} from "@solana/web3.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Globe,
  ImagePlus,
  Loader2,
  Rocket,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wallet,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPublicClient, http } from "viem";
import { useAccount, useSendTransaction, useSwitchChain } from "wagmi";
import { Badge, Input } from "@/components/ui";
import { useGlobalNetwork } from "@/features/network/NetworkContext";
import { useWalletModal } from "@/features/wallet/components/WalletProviders";
import { getSolanaBrowserRpcUrl } from "@/features/wallet/lib/solana-rpc";
import { getExplorerTxUrl } from "@/lib/explorer";
import { requireBrowserRpcUrl } from "@/lib/networks/browser-rpc";
import {
  PLATFORM_GRADUATION_TARGETS,
  type LaunchMechanism,
  type NativeLaunchRecord,
  type PreparedLaunchResponse,
  type SolanaLaunchStepKind,
} from "@/lib/services/launchpad/types";
import {
  classifyLaunchOutcomeError,
  LaunchOutcomeNotification,
  type LaunchAlertDetails,
  type LaunchSuccessDetails,
} from "./LaunchOutcomeNotification";

interface CreateTokenPanelProps {
  onLaunchConfirmed: (launch: NativeLaunchRecord) => void;
}

type StepPhase = "configure" | "review" | "signing" | "confirming" | "done";

const ALLOWED_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);
const MAX_IMAGE_BYTES = 512 * 1024; // 512 KB

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const LAUNCH_INTENT_STORAGE_KEY = "hafnir_launchpad_intent_v1";

function newIntentKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `intent_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

interface StoredLaunchIntent {
  launchIntentKey: string;
  launchId?: string;
  network: string;
  walletAddress: string;
  completedSignatures?: Record<string, string>;
}

function readStoredLaunchIntent(): StoredLaunchIntent | null {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(LAUNCH_INTENT_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoredLaunchIntent;
  } catch {
    return null;
  }
}

function writeStoredLaunchIntent(intent: StoredLaunchIntent | null): void {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return;
    if (!intent) {
      window.sessionStorage.removeItem(LAUNCH_INTENT_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(
        LAUNCH_INTENT_STORAGE_KEY,
        JSON.stringify(intent),
      );
    }
  } catch {
    // Non-fatal
  }
}

function resolveSolanaStepKind(
  prepared: PreparedLaunchResponse,
  index: number,
  label: string,
): SolanaLaunchStepKind {
  const explicit = prepared.transactionStepKinds?.[index];
  if (explicit) return explicit;
  if (/Initial Buy|Creator Buy/i.test(label)) return "initial_buy";
  if (/Step 1|Create SPL Token/i.test(label)) return "setup";
  return "pool_init";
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

async function parseJsonResponse(
  res: Response,
  fallbackLabel: string,
): Promise<Record<string, unknown>> {
  const rawText = await res.text();
  if (!rawText.trim()) {
    throw new Error(
      `${fallbackLabel} failed (HTTP ${res.status}: empty response)`,
    );
  }
  try {
    return JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    throw new Error(
      `${fallbackLabel} failed (HTTP ${res.status}): ${rawText.slice(0, 140)}`,
    );
  }
}

export function CreateTokenPanel({
  onLaunchConfirmed,
}: CreateTokenPanelProps) {
  const queryClient = useQueryClient();
  const { activeNetwork } = useGlobalNetwork();
  const { connection: mainnetConnection } = useConnection();
  const {
    publicKey,
    connected: solConnected,
    connecting: solConnecting,
    wallet: solWallet,
    connect: connectSolana,
    signTransaction: signSolTx,
    sendTransaction: sendSolTx,
  } = useWallet();
  const {
    address: evmAddress,
    isConnected: evmConnected,
    chainId: evmChainId,
  } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const { sendTransactionAsync: sendEvmTxAsync } = useSendTransaction();
  const { openWalletModal } = useWalletModal();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [network, setNetwork] = useState<
    "solana-devnet" | "solana" | "robinhood"
  >(activeNetwork === "robinhood" ? "robinhood" : "solana-devnet");
  const [launchMechanism, setLaunchMechanism] =
    useState<LaunchMechanism>("instant_pool");
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [initialSupply, setInitialSupply] = useState("1000000000");
  const [description, setDescription] = useState("");
  const [imageDataUrl, setImageDataUrl] = useState("");
  const [imageFileName, setImageFileName] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [isDraggingImage, setIsDraggingImage] = useState(false);

  const [showSocials, setShowSocials] = useState(false);
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [xUrl, setXUrl] = useState("");
  const [telegramUrl, setTelegramUrl] = useState("");
  const [discordUrl, setDiscordUrl] = useState("");
  const [initialQuoteLiquidity, setInitialQuoteLiquidity] = useState(
    activeNetwork === "robinhood" ? "0.02" : "0.25",
  );
  const [initialBuyAmount, setInitialBuyAmount] = useState("");
  const [dbcCreatorBuyEnabled, setDbcCreatorBuyEnabled] = useState(false);
  const [slippageBps, setSlippageBps] = useState<number>(500);

  const [phase, setPhase] = useState<StepPhase>("configure");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [outcomeAlert, setOutcomeAlert] = useState<LaunchAlertDetails | null>(
    null,
  );
  const [launchSuccess, setLaunchSuccess] =
    useState<LaunchSuccessDetails | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const inFlightRef = useRef(false);
  const [launchIntentKey, setLaunchIntentKey] = useState<string>(() => {
    const stored = readStoredLaunchIntent();
    return stored?.launchIntentKey ?? newIntentKey();
  });
  const completedSignaturesRef = useRef<Record<string, string>>({});
  const [prepared, setPrepared] = useState<PreparedLaunchResponse | null>(null);
  const preparedAtRef = useRef<number>(0);
  const [confirmedLaunch, setConfirmedLaunch] =
    useState<NativeLaunchRecord | null>(null);

  const isEvm = network === "robinhood";
  const quoteSymbol: "SOL" | "ETH" = isEvm ? "ETH" : "SOL";
  const platformDecimals = isEvm ? 18 : 9;
  const platformPoolPct = 80;
  const resolvedSolPubkey = publicKey ?? solWallet?.adapter?.publicKey ?? null;
  const isSolConnected =
    Boolean(resolvedSolPubkey) &&
    (solConnected || Boolean(solWallet?.adapter?.connected));
  const walletConnected = isEvm ? evmConnected : isSolConnected;
  const walletAddress = isEvm
    ? (evmAddress ?? null)
    : (resolvedSolPubkey?.toBase58() ?? null);
  const evmChainMismatch = isEvm && evmConnected && evmChainId !== 4663;

  // Recover confirmed or in-progress launch intent after page refresh
  useEffect(() => {
    if (!walletAddress) return;
    const stored = readStoredLaunchIntent();
    if (
      !stored ||
      stored.walletAddress !== walletAddress ||
      stored.network !== network ||
      !stored.launchId
    ) {
      return;
    }
    if (stored.completedSignatures) {
      completedSignaturesRef.current = stored.completedSignatures;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/launchpad/my-launches");
        if (!res.ok || cancelled) return;
        const data = await parseJsonResponse(res, "Load launches");
        const launches = Array.isArray(data.launches)
          ? (data.launches as NativeLaunchRecord[])
          : [];
        const match = launches.find((l) => l.id === stored.launchId);
        if (!match || cancelled) return;
        if (match.launchStatus === "confirmed") {
          setConfirmedLaunch(match);
          setLaunchSuccess({
            variant: "recovered",
            launch: match,
            previouslyCompletedSteps: [
              "Step 1: Setup & $1 Fee",
              "Step 2: Pool Initialization",
            ],
            recoveredSteps: [],
          });
          setPhase("done");
          writeStoredLaunchIntent(null);
        } else if (
          match.feeStatus === "paid" ||
          match.feeStatus === "recovery_required"
        ) {
          setLaunchIntentKey(stored.launchIntentKey);
          setOutcomeAlert({
            id: `warn:${match.id}:recovered_fee_paid`,
            severity: "warning",
            title: "Recovered Existing Launch",
            message: `Recovered launch ${match.tokenSymbol} (${match.id}): $1 creation fee is already paid on-chain. Review and resume deployment without paying the fee again.`,
            affectedStep: "Step 2: Pool Initialization",
            safety: {
              token: "safe",
              fee: "safe",
              pool: match.poolAddress ? "unknown" : "not_started",
              liquidity: "not_started",
            },
          });
        }
      } catch {
        // Non-fatal recovery check
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [walletAddress, network]);

  const { data: feeQuote } = useQuery<{
    network: string;
    amountUsd: string;
    nativeSymbol: "ETH" | "SOL";
    treasuryConfigured: boolean;
    feeRouterConfigured: boolean;
    bondingFactoryConfigured?: boolean;
    quoteAvailable: boolean;
    amountEthFormatted: string | null;
    ethPriceUsd: string | null;
    unavailableReason: string | null;
  }>({
    queryKey: ["launchpad-fee-quote", network],
    queryFn: async () => {
      const res = await fetch(
        `/api/launchpad/fee-quote?network=${encodeURIComponent(network)}`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  function handleSelectNetwork(next: "solana-devnet" | "solana" | "robinhood") {
    setNetwork(next);
    setOutcomeAlert(null);
    setLaunchSuccess(null);
    if (next === "robinhood") {
      setInitialQuoteLiquidity("0.02");
    } else {
      setInitialQuoteLiquidity("0.25");
    }
  }

  function processImageFile(file: File | undefined | null) {
    if (!file) return;
    setImageError(null);

    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setImageError("Unsupported format. Upload a PNG, JPEG, WebP, or GIF.");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setImageError("Image exceeds 512 KB limit. Please choose a smaller file.");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setImageDataUrl(reader.result);
        setImageFileName(file.name);
      }
    };
    reader.onerror = () => {
      setImageError("Failed to read image file.");
    };
    reader.readAsDataURL(file);
  }

  function clearImage() {
    setImageDataUrl("");
    setImageFileName(null);
    setImageError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  async function requestPreparedLaunch(
    forceRefresh = false,
  ): Promise<PreparedLaunchResponse> {
    const res = await fetch("/api/launchpad/prepare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        network,
        creatorWallet: walletAddress,
        launchMechanism,
        name,
        symbol,
        decimals: platformDecimals,
        initialSupply:
          !isEvm && launchMechanism === "bonding_curve"
            ? "1000000000"
            : initialSupply,
        description,
        imageUrl: imageDataUrl,
        websiteUrl,
        xUrl,
        telegramUrl,
        discordUrl,
        quoteSymbol,
        initialQuoteLiquidity:
          launchMechanism === "instant_pool"
            ? initialQuoteLiquidity
            : undefined,
        initialBaseLiquidityPct: platformPoolPct,
        initialBuyAmount:
          !isEvm && launchMechanism === "bonding_curve" && !dbcCreatorBuyEnabled
            ? undefined
            : initialBuyAmount,
        slippageBps,
        idempotencyKey: launchIntentKey,
        forceRefresh,
      }),
    });

    const payload = await parseJsonResponse(res, "Prepare launch");
    if (!res.ok) {
      throw new Error(
        (typeof payload.error === "string" && payload.error) ||
          `Prepare failed (${res.status})`,
      );
    }
    const nextPrepared = payload as unknown as PreparedLaunchResponse;
    if (prepared?.launchId && prepared.launchId !== nextPrepared.launchId) {
      completedSignaturesRef.current = {};
    }
    preparedAtRef.current = Date.now();
    setPrepared(nextPrepared);
    if (walletAddress) {
      writeStoredLaunchIntent({
        launchIntentKey,
        launchId: nextPrepared.launchId,
        network,
        walletAddress,
        completedSignatures: completedSignaturesRef.current,
      });
    }
    return nextPrepared;
  }

  async function handlePrepare(e: React.FormEvent) {
    e.preventDefault();
    if (inFlightRef.current || isBusy) return;
    setOutcomeAlert(null);
    setLaunchSuccess(null);

    if (!walletConnected || !walletAddress) {
      openWalletModal({ mode: "link" });
      return;
    }

    inFlightRef.current = true;
    setIsBusy(true);
    setStatusMessage("Building non-custodial launch transaction...");

    try {
      await requestPreparedLaunch(false);
      setPhase("review");
      setStatusMessage(null);
    } catch (err) {
      console.error("[Launchpad][prepare]", err);
      setOutcomeAlert({
        id: `err:prepare:${Date.now()}`,
        severity: "error",
        title: "Launch Preparation Failed",
        message:
          err instanceof Error ? err.message : "Failed to prepare launch",
      });
      setStatusMessage(null);
    } finally {
      inFlightRef.current = false;
      setIsBusy(false);
    }
  }

  async function handleSignAndSubmit() {
    if (inFlightRef.current || isBusy) return;
    if (!prepared) {
      setOutcomeAlert({
        id: "warn:no_prepared",
        severity: "warning",
        title: "Launch Not Prepared",
        message: "Prepare a launch transaction before signing.",
      });
      return;
    }
    if (!walletConnected || !walletAddress) {
      setOutcomeAlert(
        classifyLaunchOutcomeError({
          launchId: prepared.launchId,
          error: new Error("Wallet is not connected"),
          affectedStep: "Wallet Connection",
          walletConnected: false,
        }),
      );
      openWalletModal({ mode: "link" });
      return;
    }
    inFlightRef.current = true;
    setOutcomeAlert(null);
    setLaunchSuccess(null);
    setIsBusy(true);
    setPhase("signing");

    let activePrepared = prepared;
    let signaturesSubmittedCount = Object.keys(
      completedSignaturesRef.current,
    ).length;
    let currentStepLabel = "Launch Execution";
    let currentTxSubmitted = false;

    try {
      if (
        activePrepared.chainFamily === "solana" &&
        signaturesSubmittedCount === 0 &&
        Date.now() - preparedAtRef.current > 20_000
      ) {
        setStatusMessage("Refreshing Solana blockhash before signing...");
        activePrepared = await requestPreparedLaunch(true);
      }

      let finalSignature = "";
      let setupSignature: string | undefined;
      let initialBuySignature: string | undefined;
      let creationFeeTxHash: string | undefined;

      if (activePrepared.chainFamily === "evm" && activePrepared.evmTransactions) {
        if (evmChainId !== 4663) {
          setStatusMessage(
            "Requesting explicit wallet switch to Robinhood Chain (4663)...",
          );
          await switchChainAsync({ chainId: 4663 });
        }

        const rhClient = createPublicClient({
          transport: http(requireBrowserRpcUrl("robinhood"), {
            timeout: 15_000,
          }),
        });

        for (let i = 0; i < activePrepared.evmTransactions.length; i += 1) {
          const step = activePrepared.evmTransactions[i];
          setStatusMessage(`Awaiting wallet signature: ${step.label}...`);
          const hash = await sendEvmTxAsync({
            chainId: step.chainId,
            to: step.to ?? undefined,
            data: step.data,
            value: BigInt(step.value),
          });
          setStatusMessage(
            `Confirming on Robinhood Chain (${hash.slice(0, 10)}...)...`,
          );
          await rhClient.waitForTransactionReceipt({ hash });

          if (step.stepKind === "creation_fee") {
            creationFeeTxHash = hash;
          } else if (step.stepKind === "deploy_erc20") {
            setupSignature = hash;
          } else if (step.stepKind === "init_pool") {
            finalSignature = hash;
          } else if (step.stepKind === "initial_buy") {
            initialBuySignature = hash;
          }
        }
      } else {
        if (solWallet?.adapter && !solWallet.adapter.connected) {
          setStatusMessage("Reconnecting Solana wallet for signature...");
          if (typeof connectSolana === "function") {
            await connectSolana();
          } else {
            await solWallet.adapter.connect();
          }
          if (!solWallet.adapter.connected) {
            throw new Error(
              "Solana wallet is not connected. Please reconnect your wallet and try again.",
            );
          }
        }

        if (
          typeof activePrepared.lastValidBlockHeight !== "number" ||
          !Number.isFinite(activePrepared.lastValidBlockHeight) ||
          activePrepared.lastValidBlockHeight <= 0
        ) {
          throw new Error(
            "Prepared launch is missing blockheight metadata. Please prepare the launch again.",
          );
        }

        const lastValidBlockHeight = BigInt(
          activePrepared.lastValidBlockHeight,
        );
        const connection =
          activePrepared.cluster === "devnet"
            ? new Connection(getSolanaBrowserRpcUrl("devnet"), "confirmed")
            : mainnetConnection;

        const signatures: string[] = [];
        for (
          let i = 0;
          i < activePrepared.serializedTransactions.length;
          i += 1
        ) {
          const label =
            activePrepared.transactionLabels[i] ??
            `Transaction ${i + 1}/${activePrepared.serializedTransactions.length}`;
          const stepKind = resolveSolanaStepKind(activePrepared, i, label);
          const existingStepSig = completedSignaturesRef.current[stepKind];
          if (existingStepSig) {
            if (
              stepKind === "pool_init" &&
              (activePrepared.launchProvider === "meteora_damm_v2" ||
                activePrepared.launchProvider === "meteora_dbc") &&
              activePrepared.poolAddress &&
              typeof connection.getAccountInfo === "function"
            ) {
              const expectedPoolOwner =
                activePrepared.launchProvider === "meteora_damm_v2"
                  ? "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG"
                  : "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
              const poolCheck = await connection
                .getAccountInfo(
                  new PublicKey(activePrepared.poolAddress),
                  "confirmed",
                )
                .catch(() => null);
              if (
                poolCheck &&
                String(poolCheck.owner) === expectedPoolOwner
              ) {
                signatures.push(existingStepSig);
                continue;
              }
              delete completedSignaturesRef.current[stepKind];
            } else {
              signatures.push(existingStepSig);
              continue;
            }
          }

          // Before submitting Creator Buy (initial_buy), wait for the newly initialized
          // pool/curve account to be visible & owned by the Meteora program on this RPC node
          // to prevent Anchor 3007 (AccountOwnedByWrongProgram) during preflight simulation.
          if (
            (activePrepared.launchProvider === "meteora_damm_v2" ||
              activePrepared.launchProvider === "meteora_dbc") &&
            activePrepared.poolAddress &&
            stepKind === "initial_buy" &&
            typeof connection.getAccountInfo === "function"
          ) {
            const expectedOwner =
              activePrepared.launchProvider === "meteora_damm_v2"
                ? "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG"
                : "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
            const providerTitle =
              activePrepared.launchProvider === "meteora_damm_v2"
                ? "Meteora DAMM v2 pool"
                : "Meteora DBC curve";
            setStatusMessage(
              `Verifying ${providerTitle} state before creator buy...`,
            );
            const poolPk = new PublicKey(activePrepared.poolAddress);
            let actualOwner = "uninitialized";
            let poolReady = false;
            for (let attempt = 0; attempt < 8; attempt += 1) {
              const info = await connection
                .getAccountInfo(poolPk, "confirmed")
                .catch(() => null);
              if (info) {
                actualOwner = String(info.owner);
                if (actualOwner === expectedOwner) {
                  poolReady = true;
                  break;
                }
              }
              await new Promise((r) => setTimeout(r, 1000));
            }
            if (!poolReady) {
              throw new Error(
                `${label} aborted before signing: pool ${activePrepared.poolAddress} is owned by ${actualOwner}, expected ${expectedOwner}. Your token and pool are safe—click Sign & Launch to retry Step 3 without re-paying the $1 fee.`,
              );
            }
          }

          setStatusMessage(`Awaiting wallet signature: ${label}...`);
          currentStepLabel = label;
          currentTxSubmitted = false;

          const rawBytes = base64ToUint8Array(
            activePrepared.serializedTransactions[i],
          );
          const tx = VersionedTransaction.deserialize(rawBytes);
          const txBlockhash =
            tx.message.recentBlockhash ??
            (activePrepared.blockhash as Blockhash | undefined);
          if (!txBlockhash) {
            throw new Error(
              "Prepared transaction is missing a recent blockhash. Please prepare the launch again.",
            );
          }

          let sig: string;
          try {
            const adapter = solWallet?.adapter;
            const adapterSignTx =
              adapter &&
              adapter.connected &&
              "signTransaction" in adapter &&
              typeof adapter.signTransaction === "function"
                ? adapter.signTransaction.bind(adapter)
                : null;

            if (solConnected && signSolTx) {
              const signed = await signSolTx(tx);
              setStatusMessage(`Submitting ${label} to Solana...`);
              sig = await connection.sendRawTransaction(signed.serialize(), {
                skipPreflight: false,
                maxRetries: BigInt(2),
              });
            } else if (adapterSignTx) {
              const signed = await adapterSignTx(tx);
              setStatusMessage(`Submitting ${label} to Solana...`);
              sig = await connection.sendRawTransaction(signed.serialize(), {
                skipPreflight: false,
                maxRetries: BigInt(2),
              });
            } else if (solConnected && sendSolTx) {
              sig = await sendSolTx(tx, connection, {
                skipPreflight: false,
              });
            } else if (adapter?.connected) {
              sig = await adapter.sendTransaction(tx, connection, {
                skipPreflight: false,
              });
            } else {
              throw new Error(
                "Solana wallet is not connected. Please reconnect your wallet and try again.",
              );
            }
          } catch (txErr) {
            console.error(`[Launchpad][signing][${label}]`, txErr);
            const nestedMsg =
              txErr &&
              typeof txErr === "object" &&
              "error" in txErr &&
              txErr.error instanceof Error
                ? txErr.error.message
                : null;
            const simLogs =
              txErr &&
              typeof txErr === "object" &&
              "logs" in txErr &&
              Array.isArray(txErr.logs) &&
              txErr.logs.length > 0
                ? ` (${txErr.logs.slice(-3).join(" | ")})`
                : "";
            const baseMsg =
              txErr instanceof Error ? txErr.message : "Transaction failed";
            const detail =
              nestedMsg && nestedMsg !== baseMsg
                ? `${baseMsg}: ${nestedMsg}`
                : baseMsg;
            const wrapped = new Error(`${label} failed: ${detail}${simLogs}`);
            if (txErr instanceof Error) {
              wrapped.name = txErr.name;
            }
            throw wrapped;
          }

          setStatusMessage(`Confirming on-chain (${sig.slice(0, 10)}...)...`);
          currentTxSubmitted = true;
          const confResult = await connection.confirmTransaction(
            {
              signature: sig,
              blockhash: txBlockhash,
              lastValidBlockHeight,
            },
            "confirmed",
          );
          if (confResult?.value?.err) {
            throw new Error(
              `${label} failed on-chain: ${JSON.stringify(confResult.value.err)}`,
            );
          }

          completedSignaturesRef.current[stepKind] = sig;
          signaturesSubmittedCount = Object.keys(
            completedSignaturesRef.current,
          ).length;
          if (walletAddress) {
            writeStoredLaunchIntent({
              launchIntentKey,
              launchId: activePrepared.launchId,
              network,
              walletAddress,
              completedSignatures: completedSignaturesRef.current,
            });
          }
          if (
            (stepKind === "setup" ||
              (activePrepared.launchProvider === "meteora_dbc" &&
                stepKind === "pool_init")) &&
            activePrepared.serializedTransactions.length >= 2 &&
            !activePrepared.resumedFromFeePaid
          ) {
            // Persist verified Step 1 fee immediately so any Step 2 failure never charges $1 again
            fetch("/api/launchpad/reconcile", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "record_setup_fee",
                launchId: activePrepared.launchId,
                setupTxSignature: sig,
              }),
            }).catch((err) => {
              console.warn("[Launchpad][reconcile_setup_fee_nonfatal]", err);
            });
          }
          signatures.push(sig);
        }

        setupSignature = completedSignaturesRef.current.setup;
        finalSignature =
          completedSignaturesRef.current.pool_init ??
          signatures[signatures.length - 1] ??
          "";
        initialBuySignature = completedSignaturesRef.current.initial_buy;
      }

      const trimmedFinalSig = finalSignature.trim();
      if (!trimmedFinalSig) {
        throw new Error(
          "Pool initialization transaction signature is missing. Please resume or reconcile this launch from My Launches.",
        );
      }

      setPhase("confirming");
      setStatusMessage("Verifying on-chain state & registering in catalog...");

      const confirmBody = JSON.stringify({
        launchId: activePrepared.launchId,
        txSignature: trimmedFinalSig,
        setupTxSignature: setupSignature?.trim() || undefined,
        initialBuyTxSignature: initialBuySignature?.trim() || undefined,
        creationFeeTxHash: creationFeeTxHash?.trim() || undefined,
      });

      currentStepLabel = "Launch Confirmation";
      const attemptConfirm = async (): Promise<NativeLaunchRecord> => {
        const confirmRes = await fetchWithTimeout(
          "/api/launchpad/confirm",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: confirmBody,
          },
          20_000,
        );
        const confirmPayload = await parseJsonResponse(
          confirmRes,
          "Launch confirmation",
        );
        if (!confirmRes.ok) {
          throw new Error(
            (typeof confirmPayload.error === "string" && confirmPayload.error) ||
              `Confirmation failed (${confirmRes.status})`,
          );
        }
        return confirmPayload.launch as NativeLaunchRecord;
      };

      let launch: NativeLaunchRecord;
      try {
        launch = await attemptConfirm();
      } catch (firstConfirmErr) {
        console.warn("[Launchpad][confirm:retry_after_error]", firstConfirmErr);
        try {
          launch = await attemptConfirm();
        } catch (secondConfirmErr) {
          // Check if the launch was already confirmed in DB despite HTTP timeout / parse failure
          const listRes = await fetchWithTimeout(
            "/api/launchpad/my-launches",
            undefined,
            12_000,
          ).catch(() => null);
          if (listRes && listRes.ok) {
            const listData = await parseJsonResponse(
              listRes,
              "Reconcile launches",
            ).catch(() => ({}) as Record<string, unknown>);
            const launches = Array.isArray(listData.launches)
              ? (listData.launches as NativeLaunchRecord[])
              : [];
            const persisted = launches.find(
              (l) => l.id === activePrepared.launchId,
            );
            if (persisted?.launchStatus === "confirmed") {
              launch = persisted;
            } else {
              throw secondConfirmErr;
            }
          } else {
            throw secondConfirmErr;
          }
        }
      }

      setConfirmedLaunch(launch);
      setPhase("done");
      setStatusMessage(null);
      setOutcomeAlert(null);
      writeStoredLaunchIntent(null);
      inFlightRef.current = false;
      setIsBusy(false);

      setLaunchSuccess({
        variant: activePrepared.resumedFromFeePaid ? "recovered" : "created",
        launch,
        previouslyCompletedSteps: activePrepared.resumedFromFeePaid
          ? ["Step 1: Token Setup & $1 Fee"]
          : undefined,
        recoveredSteps: activePrepared.resumedFromFeePaid
          ? (activePrepared.transactionLabels ?? ["Pool Initialization"])
          : undefined,
      });

      try {
        onLaunchConfirmed(launch);
      } catch (cbErr) {
        console.warn("[Launchpad][confirm:onLaunchConfirmed_nonfatal]", cbErr);
      }

      // Immediately sync My Launches cache and refresh discovery/token queries in the background
      queryClient.setQueryData<{ launches?: NativeLaunchRecord[] }>(
        ["my-launches"],
        (prev) => {
          if (!prev?.launches) return { launches: [launch] };
          const exists = prev.launches.some((item) => item.id === launch.id);
          return {
            launches: exists
              ? prev.launches.map((item) =>
                  item.id === launch.id ? { ...item, ...launch } : item,
                )
              : [launch, ...prev.launches],
          };
        },
      );
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ["my-launches"] }),
        queryClient.invalidateQueries({
          queryKey: ["launchpad-discovery"],
        }),
        queryClient.invalidateQueries({
          queryKey: [
            "launchpad-token",
            launch.network,
            launch.tokenMintAddress,
          ],
        }),
      ]).catch((refreshErr) => {
        console.error(
          "[Launchpad][confirm:post_success_refresh_nonfatal]",
          refreshErr,
        );
        setLaunchSuccess((prev) =>
          prev
            ? {
                ...prev,
                secondaryNotice:
                  "Launch confirmed on-chain, but refreshing launch history failed. Your token and pool are safe.",
              }
            : prev,
        );
      });
    } catch (err) {
      console.error("[Launchpad][handleSignAndSubmit]", err);
      const rawMsg =
        err instanceof Error ? err.message : "Transaction signing failed";
      const isExpired =
        (err instanceof Error &&
          err.name === "TransactionExpiredBlockheightExceededError") ||
        /block height exceeded|blockhash not found|expired|7050008/i.test(
          rawMsg,
        );
      if (isExpired && signaturesSubmittedCount === 0) {
        preparedAtRef.current = 0;
        fetch("/api/launchpad/reconcile", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "mark_failed",
            launchId: activePrepared.launchId,
            reason: rawMsg,
            expired: true,
          }),
        }).catch(() => {});
      }
      const classified = classifyLaunchOutcomeError({
        launchId: activePrepared.launchId,
        error: isExpired
          ? new Error(
              "Transaction expired before confirmation (blockhash not found / expired). Click Sign & Launch to prepare a fresh blockhash and retry.",
            )
          : err,
        affectedStep: currentStepLabel,
        txSubmitted: currentTxSubmitted,
        setupConfirmed:
          Boolean(completedSignaturesRef.current.setup) ||
          Boolean(activePrepared.resumedFromFeePaid),
        poolConfirmed: Boolean(completedSignaturesRef.current.pool_init),
        liquidityConfigured: Number(initialQuoteLiquidity || 0) > 0,
        walletConnected,
      });
      setOutcomeAlert({
        ...classified,
        actions: [
          ...(classified.id.includes("wallet_disconnected")
            ? [
                {
                  id: "reconnect" as const,
                  label: "Reconnect Wallet",
                  onClick: () => openWalletModal({ mode: "link" }),
                },
              ]
            : [
                {
                  id: "retry" as const,
                  label: "Retry Step",
                  onClick: () => void handleSignAndSubmit(),
                },
              ]),
          {
            id: "dismiss" as const,
            label: "Dismiss",
            onClick: () => setOutcomeAlert(null),
          },
        ],
      });
      setPhase("review");
      setStatusMessage(null);
    } finally {
      inFlightRef.current = false;
      setIsBusy(false);
    }
  }

  function resetForm() {
    setPhase("configure");
    setPrepared(null);
    setConfirmedLaunch(null);
    setOutcomeAlert(null);
    setLaunchSuccess(null);
    setStatusMessage(null);
    completedSignaturesRef.current = {};
    preparedAtRef.current = 0;
    const nextKey = newIntentKey();
    setLaunchIntentKey(nextKey);
    writeStoredLaunchIntent(null);
  }

  const previewSymbol = (symbol || "TOKEN").toUpperCase();
  const previewName = name || "Untitled Token";

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Left Column: Multi-Step Creation Form or Final Transaction Review */}
      <div className="hafnir-launchpad-panel flex flex-col gap-5 rounded-2xl p-6 lg:col-span-7">
        {/* Multi-step launch progress indicator */}
        <div className="hafnir-launchpad-well grid grid-cols-5 gap-1.5 rounded-xl p-2 text-[10px] font-medium">
          {[
            { id: "configure", label: "1. Details" },
            { id: "review", label: "2. Review" },
            { id: "signing", label: "3. Sign & Deploy" },
            { id: "confirming", label: "4. Pool Init" },
            { id: "done", label: "5. Launched" },
          ].map((step, idx) => {
            const order = ["configure", "review", "signing", "confirming", "done"];
            const currentIdx = order.indexOf(phase);
            const active = idx === currentIdx;
            const completed = idx < currentIdx;
            return (
              <div
                key={step.id}
                className={`rounded-lg px-2 py-1.5 text-center transition-colors ${
                  active
                    ? "border border-[#19e6a2]/40 bg-[#19e6a2]/15 text-[#19e6a2]"
                    : completed
                      ? "bg-white/[0.05] text-[#84fbe0]"
                      : "text-[#6c808c]"
                }`}
              >
                {step.label}
              </div>
            );
          })}
        </div>

        {/* Wallet Connection Banner */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3.5 py-2.5">
          <div className="flex items-center gap-2.5 text-xs">
            <Wallet className="h-4 w-4 text-[#19e6a2]" />
            {walletConnected && walletAddress ? (
              <span className="text-[#d7e2e8]">
                {isEvm ? "EVM" : "Solana"} Wallet:{" "}
                <span className="font-mono text-[#84fbe0]">
                  {walletAddress.slice(0, 6)}...{walletAddress.slice(-6)}
                </span>
                {evmChainMismatch ? (
                  <span className="ml-2 text-[#f6cb78]">
                    (Switch to chain 4663)
                  </span>
                ) : null}
              </span>
            ) : (
              <span className="text-[#96aab6]">
                {isEvm
                  ? "Connect an EVM wallet for Robinhood Chain"
                  : solConnecting
                    ? "Connecting Phantom or Solflare..."
                    : "Connect Phantom or Solflare for Solana"}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {evmChainMismatch ? (
              <button
                type="button"
                onClick={() => void switchChainAsync({ chainId: 4663 })}
                className="rounded-lg border border-[#f0b44c]/40 bg-[#f0b44c]/14 px-3 py-1.5 text-xs font-medium text-[#f6cb78] cursor-pointer"
              >
                Switch to 4663
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => openWalletModal({ mode: "link" })}
              className="rounded-lg border border-[#19e6a2]/35 bg-[#19e6a2]/14 px-3 py-1.5 text-xs font-medium text-[#84fbe0] hover:bg-[#19e6a2]/22 cursor-pointer"
            >
              {walletConnected ? "Switch Wallet" : "Connect Wallet"}
            </button>
          </div>
        </div>

        <LaunchOutcomeNotification
          success={launchSuccess}
          alert={outcomeAlert}
          onDismissSuccess={() => setLaunchSuccess(null)}
          onDismissAlert={() => setOutcomeAlert(null)}
        />

        {statusMessage ? (
          <div className="flex items-center gap-2 rounded-xl border border-[#19e6a2]/30 bg-[#19e6a2]/10 px-3.5 py-2.5 text-xs text-[#84fbe0]">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>{statusMessage}</span>
          </div>
        ) : null}

        {phase === "done" && confirmedLaunch ? (
          <div className="flex flex-col gap-4 rounded-xl border border-[#19e6a2]/30 bg-[#19e6a2]/10 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#84fbe0]">
              <CheckCircle2 className="h-5 w-5 text-[#19e6a2]" />
              <span>
                {confirmedLaunch.tokenName} ({confirmedLaunch.tokenSymbol})
                Confirmed On-Chain
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
              <div>
                <p className="text-[#8fa3ae]">Token Address / Mint</p>
                <p className="font-mono text-[#f4f8fa] break-all">
                  {confirmedLaunch.tokenMintAddress}
                </p>
              </div>
              <div>
                <p className="text-[#8fa3ae]">Pool / Curve Address</p>
                <p className="font-mono text-[#f4f8fa] break-all">
                  {confirmedLaunch.poolAddress ??
                    confirmedLaunch.curveAddress ??
                    "—"}
                </p>
              </div>
              {prepared?.positionNftMintAddress ? (
                <div className="sm:col-span-2 rounded-lg border border-white/[0.08] bg-white/[0.03] p-2.5">
                  <p className="text-[#8fa3ae]">
                    Position NFT Mint (Meteora DAMM v2 Liquidity Receipt)
                  </p>
                  <p className="font-mono text-[#84fbe0] break-all">
                    {prepared.positionNftMintAddress}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#96aab6]">
                    Noncustodial Position NFT representing your pool liquidity
                    share (distinct from the {confirmedLaunch.tokenSymbol}{" "}
                    project token).
                  </p>
                </div>
              ) : prepared?.lpMintAddress ? (
                <div className="sm:col-span-2 rounded-lg border border-white/[0.08] bg-white/[0.03] p-2.5">
                  <p className="text-[#8fa3ae]">
                    LP Token Mint (Raydium Liquidity Receipt)
                  </p>
                  <p className="font-mono text-[#84fbe0] break-all">
                    {prepared.lpMintAddress}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#96aab6]">
                    Represents your pool liquidity share (distinct from the{" "}
                    {confirmedLaunch.tokenSymbol} project token).
                  </p>
                </div>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {confirmedLaunch.txSignature ? (
                <a
                  href={getExplorerTxUrl(
                    confirmedLaunch.network,
                    confirmedLaunch.txSignature,
                  )}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.05] px-3 py-1.5 text-xs text-[#f4f8fa] hover:border-[#19e6a2]/40"
                >
                  View on Block Explorer
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              ) : null}
              {(confirmedLaunch.network === "robinhood" ||
                confirmedLaunch.network === "solana" ||
                confirmedLaunch.network === "solana-devnet") && (
                <Link
                  href={`/launchpad/tokens/${confirmedLaunch.network}/${encodeURIComponent(confirmedLaunch.tokenMintAddress)}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#19e6a2]/45 bg-[#19e6a2]/20 px-3 py-1.5 text-xs font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/28"
                >
                  View Token Profile
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              )}
              <button
                type="button"
                onClick={resetForm}
                className="rounded-lg border border-[#19e6a2]/35 bg-[#19e6a2]/16 px-3 py-1.5 text-xs font-medium text-[#84fbe0] cursor-pointer"
              >
                Create Another Token
              </button>
            </div>
          </div>
        ) : phase !== "configure" && prepared ? (
          <div className="flex flex-col gap-4">
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
              <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#8fa3ae]">
                  Final Transaction Review
                </span>
                <Badge variant="emerald">
                  {prepared.reviewSummary.providerLabel}
                </Badge>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                <div>
                  <p className="text-[#8fa3ae]">Token</p>
                  <p className="font-semibold text-[#f4f8fa]">
                    {prepared.reviewSummary.tokenName} (
                    {prepared.reviewSummary.tokenSymbol})
                  </p>
                </div>
                <div>
                  <p className="text-[#8fa3ae]">Fixed Supply</p>
                  <p className="font-mono text-[#f4f8fa]">
                    {prepared.reviewSummary.initialSupply}
                  </p>
                </div>
                <div>
                  <p className="text-[#8fa3ae]">Pool / Curve</p>
                  <p className="font-mono text-[#84fbe0]">
                    {prepared.reviewSummary.initialLiquidity}
                  </p>
                </div>
                <div>
                  <p className="text-[#8fa3ae]">Est. Network Gas / Rent</p>
                  <p className="font-mono text-[#f4f8fa]">
                    {prepared.reviewSummary.estimatedNetworkFee}
                  </p>
                </div>
                {prepared.costBreakdown ? (
                  <div className="sm:col-span-2 flex flex-col gap-2 rounded-lg border border-white/[0.08] bg-white/[0.02] p-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8fa3ae]">
                      Transaction Cost Breakdown
                    </p>
                    <div className="grid grid-cols-1 gap-1.5 text-[11px] sm:grid-cols-2">
                      {prepared.costBreakdown.hafnirCreationFee ? (
                        <div className="rounded-md border border-[#8fd3ff]/20 bg-[#8fd3ff]/5 p-2">
                          <p className="font-semibold text-[#8fd3ff]">
                            HAFNIR Fee: $
                            {prepared.costBreakdown.hafnirCreationFee.usd} (
                            {
                              prepared.costBreakdown.hafnirCreationFee
                                .nativeAmount
                            }{" "}
                            {
                              prepared.costBreakdown.hafnirCreationFee
                                .nativeSymbol
                            }
                            )
                          </p>
                          <p className="text-[#96aab6]">
                            {prepared.costBreakdown.hafnirCreationFee.note}
                          </p>
                        </div>
                      ) : null}
                      {prepared.costBreakdown.protocolPoolFee ? (
                        <div className="rounded-md border border-amber-400/20 bg-amber-400/5 p-2">
                          <p className="font-semibold text-amber-200">
                            Protocol Fee (
                            {prepared.costBreakdown.protocolPoolFee.provider}):{" "}
                            {
                              prepared.costBreakdown.protocolPoolFee
                                .nativeAmount
                            }{" "}
                            {
                              prepared.costBreakdown.protocolPoolFee
                                .nativeSymbol
                            }
                          </p>
                          <p className="text-[#96aab6]">
                            {prepared.costBreakdown.protocolPoolFee.note}
                          </p>
                        </div>
                      ) : prepared.launchProvider === "meteora_damm_v2" ? (
                        <div className="rounded-md border border-[#19e6a2]/20 bg-[#19e6a2]/5 p-2">
                          <p className="font-semibold text-[#84fbe0]">
                            Protocol Fee (Meteora DAMM v2): 0 SOL
                          </p>
                          <p className="text-[#96aab6]">
                            Permissionless pool initialization with zero
                            protocol pool-creation fee.
                          </p>
                        </div>
                      ) : null}
                      {prepared.costBreakdown.liquidityDeposit ? (
                        <div className="rounded-md border border-white/[0.07] bg-white/[0.02] p-2">
                          <p className="font-semibold text-[#84fbe0]">
                            Liquidity Deposit:{" "}
                            {prepared.costBreakdown.liquidityDeposit.amount}{" "}
                            {prepared.costBreakdown.liquidityDeposit.symbol}
                          </p>
                          <p className="text-[#96aab6]">
                            {prepared.costBreakdown.liquidityDeposit.note}
                          </p>
                        </div>
                      ) : null}
                      {prepared.costBreakdown.creatorInitialBuy ? (
                        <div className="rounded-md border border-[#19e6a2]/20 bg-[#19e6a2]/5 p-2">
                          <p className="font-semibold text-[#84fbe0]">
                            Optional Initial Buy:{" "}
                            {prepared.costBreakdown.creatorInitialBuy.amount}{" "}
                            {prepared.costBreakdown.creatorInitialBuy.symbol}
                          </p>
                          <p className="text-[#96aab6]">
                            {prepared.costBreakdown.creatorInitialBuy.note}
                          </p>
                        </div>
                      ) : null}
                      <div className="rounded-md border border-white/[0.07] bg-white/[0.02] p-2">
                        <p className="font-semibold text-[#f4f8fa]">
                          Account Rent (
                          {prepared.costBreakdown.estimatedAccountRent.recoverable
                            ? "Recoverable"
                            : "Non-recoverable"}
                          ):{" "}
                          {
                            prepared.costBreakdown.estimatedAccountRent
                              .nativeAmount
                          }{" "}
                          {
                            prepared.costBreakdown.estimatedAccountRent
                              .nativeSymbol
                          }
                        </p>
                        <p className="text-[#96aab6]">
                          {prepared.costBreakdown.estimatedAccountRent.note}
                        </p>
                      </div>
                      <div className="rounded-md border border-white/[0.07] bg-white/[0.02] p-2">
                        <p className="font-semibold text-[#f4f8fa]">
                          Network &amp; Priority Fees: ~
                          {
                            prepared.costBreakdown.estimatedNetworkFee
                              .nativeAmount
                          }{" "}
                          {
                            prepared.costBreakdown.estimatedNetworkFee
                              .nativeSymbol
                          }
                        </p>
                        <p className="text-[#96aab6]">
                          {prepared.costBreakdown.estimatedNetworkFee.note}
                        </p>
                      </div>
                    </div>
                  </div>
                ) : prepared.reviewSummary.creationFeeSummary ? (
                  <div className="sm:col-span-2 rounded-lg border border-[#8fd3ff]/25 bg-[#8fd3ff]/8 p-2.5">
                    <p className="font-semibold text-[#8fd3ff]">
                      HAFNIR Creation Fee: {prepared.reviewSummary.creationFeeSummary}
                    </p>
                  </div>
                ) : null}
                {prepared.positionNftMintAddress ? (
                  <div className="sm:col-span-2 rounded-lg border border-white/[0.08] bg-white/[0.02] p-2.5">
                    <p className="text-[#8fa3ae]">
                      Position NFT Mint (Liquidity Provider Receipt)
                    </p>
                    <p className="font-mono text-[#84fbe0] break-all">
                      {prepared.positionNftMintAddress}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#96aab6]">
                      Pool initialization mints a noncustodial Meteora DAMM v2
                      Position NFT to your wallet representing your pool
                      liquidity share (not an extra project token).
                    </p>
                  </div>
                ) : prepared.lpMintAddress ? (
                  <div className="sm:col-span-2 rounded-lg border border-white/[0.08] bg-white/[0.02] p-2.5">
                    <p className="text-[#8fa3ae]">
                      LP Token Mint (Liquidity Provider Receipt)
                    </p>
                    <p className="font-mono text-[#84fbe0] break-all">
                      {prepared.lpMintAddress}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#96aab6]">
                      Pool initialization mints Raydium CPMM LP tokens to your
                      wallet representing your pool liquidity share (not an
                      extra project token).
                    </p>
                  </div>
                ) : null}
                {prepared.reviewSummary.initialBuySummary ? (
                  <div className="sm:col-span-2 rounded-lg border border-[#19e6a2]/25 bg-[#19e6a2]/8 p-2.5">
                    <p className="font-semibold text-[#84fbe0]">
                      Creator Initial Buy (Separate Swap):{" "}
                      {prepared.reviewSummary.initialBuySummary}
                    </p>
                    {prepared.reviewSummary.estimatedInitialBuyTokens ? (
                      <p className="mt-0.5 font-mono text-[#96aab6]">
                        Est. Allocation: ~
                        {prepared.reviewSummary.estimatedInitialBuyTokens}{" "}
                        {prepared.reviewSummary.tokenSymbol}
                      </p>
                    ) : null}
                  </div>
                ) : null}
                <div className="sm:col-span-2 rounded-lg border border-white/[0.08] bg-white/[0.02] p-2.5">
                  <p className="font-medium text-[#6ff7cb]">
                    {prepared.reviewSummary.authorityGuarantee}
                  </p>
                </div>
                <div className="sm:col-span-2">
                  <p className="text-[#8fa3ae]">Target Token Address</p>
                  <p className="font-mono text-[#f4f8fa] break-all">
                    {prepared.tokenMintAddress}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isBusy}
                onClick={handleSignAndSubmit}
                className="inline-flex items-center gap-2 rounded-xl border border-[#19e6a2]/45 bg-[#19e6a2]/18 px-5 py-2.5 text-xs font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/25 disabled:opacity-50 cursor-pointer"
              >
                {isBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Rocket className="h-4 w-4" />
                )}
                Sign &amp; Launch ({prepared.transactionLabels.length} tx)
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => setPhase("configure")}
                className="rounded-xl border border-white/[0.1] bg-white/[0.03] px-4 py-2.5 text-xs text-[#96aab6] hover:text-[#f4f8fa] disabled:opacity-50 cursor-pointer"
              >
                Back to Edit
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handlePrepare} className="flex flex-col gap-4">
            {/* Network & Launch Type */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label className="text-[11px] font-medium text-[#96aab6]">
                  Network
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: "solana-devnet", label: "Sol Devnet" },
                      { id: "solana", label: "Sol Mainnet" },
                      { id: "robinhood", label: "Robinhood" },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectNetwork(item.id)}
                      className={`rounded-xl border px-2.5 py-2 text-xs font-medium transition cursor-pointer ${
                        network === item.id
                          ? "border-[#19e6a2]/45 bg-[#19e6a2]/15 text-[#84fbe0]"
                          : "border-white/[0.08] bg-white/[0.02] text-[#8fa3ae] hover:text-[#f4f8fa]"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-[11px] font-medium text-[#96aab6]">
                  Launch Type
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (launchMechanism !== "instant_pool") {
                        setLaunchMechanism("instant_pool");
                        setPrepared(null);
                        completedSignaturesRef.current = {};
                        setLaunchIntentKey(newIntentKey());
                      }
                    }}
                    className={`rounded-xl border px-3 py-2 text-xs font-medium transition cursor-pointer ${
                      launchMechanism === "instant_pool"
                        ? "border-[#19e6a2]/45 bg-[#19e6a2]/15 text-[#84fbe0]"
                        : "border-white/[0.08] bg-white/[0.02] text-[#8fa3ae] hover:text-[#f4f8fa]"
                    }`}
                  >
                    Instant Pool
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (launchMechanism !== "bonding_curve") {
                        setLaunchMechanism("bonding_curve");
                        setPrepared(null);
                        completedSignaturesRef.current = {};
                        setLaunchIntentKey(newIntentKey());
                        if (!isEvm) {
                          setInitialSupply("1000000000");
                          setDbcCreatorBuyEnabled(false);
                          setInitialBuyAmount("");
                        }
                      }
                    }}
                    className={`rounded-xl border px-3 py-2 text-xs font-medium transition cursor-pointer ${
                      launchMechanism === "bonding_curve"
                        ? "border-[#19e6a2]/45 bg-[#19e6a2]/15 text-[#84fbe0]"
                        : "border-white/[0.08] bg-white/[0.02] text-[#8fa3ae] hover:text-[#f4f8fa]"
                    }`}
                  >
                    Bonding Curve
                  </button>
                </div>
              </div>
            </div>

            {/* Image Upload */}
            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] font-medium text-[#96aab6]">
                Token Image (PNG, JPEG, WebP, or GIF · max 512 KB)
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                aria-label="Upload token image"
                onChange={(e) => processImageFile(e.target.files?.[0])}
                className="sr-only"
              />
              {imageDataUrl ? (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.1] bg-white/[0.02] p-2.5">
                  <div className="flex items-center gap-3 min-w-0">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={imageDataUrl}
                      alt="Uploaded token preview"
                      className="h-11 w-11 shrink-0 rounded-lg border border-white/[0.12] object-cover"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-[#f4f8fa]">
                        {imageFileName ?? "Token artwork"}
                      </p>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="text-[11px] text-[#84fbe0] hover:underline cursor-pointer"
                      >
                        Replace image
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={clearImage}
                    aria-label="Remove uploaded image"
                    className="rounded-lg border border-white/[0.08] bg-white/[0.03] p-2 text-[#96aab6] hover:text-rose-300 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingImage(true);
                  }}
                  onDragLeave={() => setIsDraggingImage(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingImage(false);
                    processImageFile(e.dataTransfer.files?.[0]);
                  }}
                  className={`flex items-center justify-center gap-2.5 rounded-xl border border-dashed px-4 py-5 text-xs transition cursor-pointer ${
                    isDraggingImage
                      ? "border-[#19e6a2] bg-[#19e6a2]/10 text-[#84fbe0]"
                      : "border-white/[0.14] bg-white/[0.015] text-[#96aab6] hover:border-white/[0.26] hover:text-[#f4f8fa]"
                  }`}
                >
                  <ImagePlus className="h-4 w-4 text-[#19e6a2]" />
                  <span>Click or drag &amp; drop token artwork</span>
                </button>
              )}
              {imageError ? (
                <p className="text-[11px] text-rose-300">{imageError}</p>
              ) : null}
            </div>

            {/* Name & Ticker */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <label className="text-[11px] font-medium text-[#96aab6]">
                  Token Name
                </label>
                <Input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Hafnir Pepe"
                  maxLength={32}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-[11px] font-medium text-[#96aab6]">
                  Ticker
                </label>
                <Input
                  required
                  value={symbol}
                  onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                  placeholder="HPEPE"
                  maxLength={10}
                />
              </div>
            </div>

            {/* Description */}
            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] font-medium text-[#96aab6]">
                Description
              </label>
              <Input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Short project or community description..."
                maxLength={500}
              />
            </div>

            {/* Supply & Instant Pool Initial Liquidity (only for Instant Pool) */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-medium text-[#96aab6]">
                    Total Supply
                  </label>
                  {!isEvm && launchMechanism === "bonding_curve" ? (
                    <span className="text-[10px] font-medium text-[#84fbe0]">
                      Fixed 1B · 9 decimals
                    </span>
                  ) : null}
                </div>
                {!isEvm && launchMechanism === "bonding_curve" ? (
                  <Input
                    readOnly
                    disabled
                    value="1,000,000,000"
                    aria-label="Total Supply (Fixed 1B)"
                    className="cursor-not-allowed opacity-80 font-mono"
                  />
                ) : (
                  <Input
                    required
                    value={initialSupply}
                    onChange={(e) => setInitialSupply(e.target.value)}
                    placeholder="1000000000"
                  />
                )}
              </div>

              {launchMechanism === "instant_pool" ? (
                <div className="flex flex-col gap-1.5">
                  <label className="text-[11px] font-medium text-[#96aab6]">
                    Initial Pool Liquidity ({quoteSymbol})
                  </label>
                  <Input
                    required
                    value={initialQuoteLiquidity}
                    onChange={(e) => setInitialQuoteLiquidity(e.target.value)}
                    placeholder={isEvm ? "0.02" : "0.25"}
                  />
                </div>
              ) : null}
            </div>

            {/* Clearly Separated Optional Creator Buy */}
            {isEvm || launchMechanism === "instant_pool" ? (
              <div className="flex flex-col gap-2 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-[#f4f8fa]">
                    Optional Creator Initial Buy ({quoteSymbol})
                  </label>
                  <span className="text-[10px] text-[#7f94a0]">
                    Separate from pool liquidity
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <Input
                    value={initialBuyAmount}
                    onChange={(e) => setInitialBuyAmount(e.target.value)}
                    placeholder={`0.0 ${quoteSymbol} (optional)`}
                    className="sm:col-span-2"
                  />
                  {isEvm && (
                    <select
                      aria-label="Slippage tolerance"
                      value={slippageBps}
                      onChange={(e) => setSlippageBps(Number(e.target.value))}
                      className="rounded-xl border border-white/[0.1] bg-[#0d141b] px-2.5 py-2 text-xs text-[#d6e2e9]"
                    >
                      <option value={100}>Slippage: 1%</option>
                      <option value={300}>Slippage: 3%</option>
                      <option value={500}>Slippage: 5%</option>
                      <option value={1000}>Slippage: 10%</option>
                    </select>
                  )}
                </div>
                <p className="text-[11px] text-[#7f94a0]">
                  {isEvm
                    ? "Routed through the HAFNIR Fee Router with non-zero slippage protection immediately after pool creation."
                    : "Purchases tokens for your wallet as a separate swap immediately after pool creation."}
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-2 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-[11px] font-semibold text-[#f4f8fa] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={dbcCreatorBuyEnabled}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setDbcCreatorBuyEnabled(checked);
                        if (!checked) {
                          setInitialBuyAmount("");
                        }
                      }}
                      className="h-3.5 w-3.5 accent-[#19e6a2] rounded cursor-pointer"
                    />
                    Optional Creator Buy ({quoteSymbol})
                  </label>
                  <span className="text-[10px] text-[#7f94a0]">
                    Separate swap · not initial liquidity
                  </span>
                </div>
                {dbcCreatorBuyEnabled && (
                  <Input
                    value={initialBuyAmount}
                    onChange={(e) => setInitialBuyAmount(e.target.value)}
                    placeholder={`0.0 ${quoteSymbol} (optional)`}
                  />
                )}
                <p className="text-[11px] text-[#7f94a0]">
                  Optional: buy tokens into your wallet in a separate swap transaction immediately after the Meteora DBC curve is initialized.
                </p>
              </div>
            )}

            {launchMechanism === "bonding_curve" && (
              <div className="rounded-xl border border-[#19e6a2]/20 bg-[#19e6a2]/5 p-3 text-xs">
                <p className="font-semibold text-[#84fbe0]">
                  {isEvm
                    ? "HAFNIR Bonding Curve (Robinhood Chain 4663)"
                    : "Meteora Dynamic Bonding Curve (Solana)"}
                </p>
                <p className="mt-1 text-[11px] text-[#96aab6]">
                  No initial DEX liquidity deposit required.{" "}
                  {isEvm
                    ? "80% of supply is sold on the curve and 20% is reserved for automatic Uniswap v3 graduation (LP burned)."
                    : "Graduates automatically upon reaching the 85 SOL curve target."}
                </p>
              </div>
            )}

            <div className="rounded-xl border border-[#8fd3ff]/20 bg-[#8fd3ff]/5 p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#8fd3ff]">
                  Transparent $1.00 Creation Fee
                </span>
                <span className="font-mono text-[#e4edf2]">
                  {feeQuote?.quoteAvailable && feeQuote.amountEthFormatted
                    ? `~${feeQuote.amountEthFormatted} ${feeQuote.nativeSymbol ?? quoteSymbol} ($${feeQuote.ethPriceUsd}/${feeQuote.nativeSymbol ?? quoteSymbol})`
                    : `$1.00 in ${quoteSymbol}`}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-[#8fa3ae]">
                {feeQuote?.unavailableReason
                  ? feeQuote.unavailableReason
                  : "Verified on-chain transfer to HAFNIR Treasury, separate from network gas and liquidity."}
              </p>
            </div>

            {/* Collapsible Optional Social Links */}
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.015] px-3.5 py-2.5">
              <button
                type="button"
                onClick={() => setShowSocials((prev) => !prev)}
                className="flex w-full items-center justify-between text-xs font-medium text-[#96aab6] hover:text-[#f4f8fa] cursor-pointer"
              >
                <span>Optional Social Links (Website, X, Telegram, Discord)</span>
                <ChevronDown
                  className={`h-4 w-4 transition-transform ${
                    showSocials ? "rotate-180" : ""
                  }`}
                />
              </button>
              {showSocials ? (
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Input
                    value={websiteUrl}
                    onChange={(e) => setWebsiteUrl(e.target.value)}
                    placeholder="Website (https://...)"
                  />
                  <Input
                    value={xUrl}
                    onChange={(e) => setXUrl(e.target.value)}
                    placeholder="X / Twitter (https://x.com/...)"
                  />
                  <Input
                    value={telegramUrl}
                    onChange={(e) => setTelegramUrl(e.target.value)}
                    placeholder="Telegram (https://t.me/...)"
                  />
                  <Input
                    value={discordUrl}
                    onChange={(e) => setDiscordUrl(e.target.value)}
                    placeholder="Discord (https://discord.gg/...)"
                  />
                </div>
              ) : null}
            </div>

            <div className="pt-1">
              <button
                type="submit"
                disabled={isBusy}
                className="inline-flex items-center gap-2 rounded-xl border border-[#19e6a2]/40 bg-[#19e6a2]/16 px-5 py-2.5 text-xs font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/24 disabled:opacity-50 cursor-pointer"
              >
                {isBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Rocket className="h-4 w-4" />
                )}
                {walletConnected
                  ? "Review Launch Transaction"
                  : "Connect Wallet & Review"}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Right Column: Live Token Preview & Platform Standards */}
      <div className="flex flex-col gap-4 lg:col-span-5">
        <div className="hafnir-launchpad-panel flex flex-col gap-4 rounded-2xl p-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#19e6a2]" />
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[#f4f8fa]">
                Live Token Preview
              </h4>
            </div>
            <Badge variant={network === "solana-devnet" ? "warning" : "emerald"}>
              {network === "robinhood"
                ? "Robinhood 4663"
                : network === "solana-devnet"
                  ? "Solana Devnet"
                  : "Solana Mainnet"}
            </Badge>
          </div>

          <div className="hafnir-launchpad-well flex flex-col gap-3 rounded-xl p-4">
            <div className="flex items-center gap-3">
              {imageDataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={imageDataUrl}
                  alt={previewName}
                  className="h-12 w-12 rounded-xl border border-white/[0.1] object-cover"
                />
              ) : (
                <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#19e6a2]/30 bg-[#19e6a2]/12 font-mono text-sm font-bold text-[#84fbe0]">
                  {previewSymbol.slice(0, 3)}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-[#f4f8fa]">
                  {previewName}
                </p>
                <span className="font-mono text-xs text-[#84fbe0]">
                  ${previewSymbol}
                </span>
              </div>
            </div>

            {description ? (
              <p className="text-xs leading-relaxed text-[#96aab6]">
                {description}
              </p>
            ) : (
              <p className="text-xs italic text-[#5e727e]">
                Token description will appear here...
              </p>
            )}

            <div className="grid grid-cols-2 gap-2 border-t border-white/[0.06] pt-3 text-[11px]">
              <div>
                <p className="text-[#5e727e]">Supply</p>
                <p className="font-mono text-[#f4f8fa]">
                  {!isEvm && launchMechanism === "bonding_curve"
                    ? "1,000,000,000"
                    : initialSupply || "0"}
                </p>
              </div>
              <div>
                <p className="text-[#5e727e]">Launch Type</p>
                <p className="font-mono text-[#f4f8fa]">
                  {launchMechanism === "instant_pool"
                    ? isEvm
                      ? "Uniswap v3 Pool"
                      : "Meteora DAMM v2"
                    : "Meteora DBC"}
                </p>
              </div>
              {launchMechanism === "instant_pool" && initialQuoteLiquidity ? (
                <div>
                  <p className="text-[#5e727e]">Initial Liquidity</p>
                  <p className="font-mono text-[#f4f8fa]">
                    {initialQuoteLiquidity} {quoteSymbol}
                  </p>
                </div>
              ) : null}
              {initialBuyAmount && Number(initialBuyAmount) > 0 ? (
                <div>
                  <p className="text-[#5e727e]">Creator Initial Buy</p>
                  <p className="font-mono text-[#84fbe0]">
                    {initialBuyAmount} {quoteSymbol}
                  </p>
                </div>
              ) : null}
            </div>

            {(websiteUrl || xUrl || telegramUrl || discordUrl) && (
              <div className="flex flex-wrap gap-1.5 border-t border-white/[0.06] pt-2.5">
                {websiteUrl ? (
                  <Badge variant="neutral">
                    <Globe className="mr-1 h-3 w-3" /> Web
                  </Badge>
                ) : null}
                {xUrl ? <Badge variant="neutral">X</Badge> : null}
                {telegramUrl ? <Badge variant="neutral">Telegram</Badge> : null}
                {discordUrl ? <Badge variant="neutral">Discord</Badge> : null}
              </div>
            )}
          </div>

          <div className="hafnir-launchpad-well flex flex-col gap-1.5 rounded-xl p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#6ff7cb]">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Platform-Managed Standards</span>
            </div>
            <p className="text-[11px] leading-relaxed text-[#8fa3ae]">
              {isEvm
                ? "Immutable fixed-supply ERC-20 by construction (no mint, owner, pause, or blacklist functions)."
                : `Mint & Freeze Authorities automatically revoked on-chain. ${
                    launchMechanism === "bonding_curve"
                      ? `Platform graduation threshold: ${PLATFORM_GRADUATION_TARGETS.SOL}.`
                      : "Standard fixed-supply SPL launch."
                  }`}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
