"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowDownUp,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { erc20Abi, formatEther, isAddress, type Address } from "viem";
import {
  useAccount,
  useBalance,
  useChainId,
  usePublicClient,
  useReadContract,
  useSendTransaction,
  useSwitchChain,
} from "wagmi";
import { TokenImage } from "@/components/brand/TokenImage";
import { TradeRewardEarnedBadge } from "./TradeRewardEarnedBadge";
import { Badge, Button, GlassPanel, Input } from "@/components/ui";
import { useOptionalWalletModal } from "@/features/wallet/components/WalletModalContext";
import { requestEvmChainSwitch } from "@/features/wallet/lib/switch-evm-chain";
import type { SpotAsset } from "@/lib/market-engine";
import { ROBINHOOD_CHAIN_ID } from "@/lib/market-engine/providers/robinhood-rpc";
import type {
  ConfirmedEvmTradeResult,
  EvmPreparedTransaction,
  EvmTradeDirection,
  EvmTradeQuoteResult,
} from "@/lib/services/trading-evm/types";

interface RobinhoodSwapPanelProps {
  asset: SpotAsset;
  isAuthenticated: boolean;
  defaultSlippagePct?: string;
}

interface RobinhoodStatusResponse {
  enabled: boolean;
  network: "robinhood";
  chainId: number;
  feeBps: number;
  feeConfigured: boolean;
  feeRouterAddress: Address | null;
  reason: string | null;
}

interface PendingTradeState {
  tradeId: string;
  txHash: string;
  approvalTxHash?: string;
  message: string;
}

type SwapPhase =
  | "idle"
  | "quoting"
  | "review"
  | "preparing"
  | "approving"
  | "signing"
  | "confirming"
  | "pending_confirmation"
  | "confirmed"
  | "failed";

import { getExplorerTxUrl } from "@/lib/explorer";
const CONFIRM_MAX_RETRIES = 4;
const CONFIRM_RETRY_DELAY_MS = 1500;

function decimalToBaseUnitsStr(
  amountStr: string,
  decimals: number,
): string | null {
  const trimmed = amountStr.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const [wholeRaw, fracRaw = ""] = trimmed.split(".");
  const whole = wholeRaw || "0";
  const frac = fracRaw.padEnd(decimals, "0").slice(0, decimals);
  const combined = `${whole}${frac}`.replace(/^0+/, "") || "0";
  return combined === "0" ? null : combined;
}

function formatBaseUnits(
  amountStr: string,
  decimals: number,
  maxFrac = 6,
): string {
  try {
    const val = BigInt(amountStr);
    const divisor = BigInt(10) ** BigInt(decimals);
    const whole = val / divisor;
    const rem = val % divisor;
    if (rem === BigInt(0)) return whole.toString();
    const fracPadded = rem.toString().padStart(decimals, "0").slice(0, maxFrac);
    const trimmedFrac = fracPadded.replace(/0+$/, "");
    return trimmedFrac ? `${whole.toString()}.${trimmedFrac}` : whole.toString();
  } catch {
    return "0";
  }
}

function formatShortHash(val: string): string {
  if (val.length <= 14) return val;
  return `${val.slice(0, 8)}…${val.slice(-6)}`;
}

function sanitizeSimulationError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  if (/FEE_ON_TRANSFER_UNSUPPORTED/i.test(raw)) {
    return "Sell simulation failed: this token charges a transfer fee, which is unsupported by HAFNIR Fee Router.";
  }
  if (/SLIPPAGE_EXCEEDED/i.test(raw)) {
    return "Sell simulation failed: output would fall below minimum received (slippage exceeded).";
  }
  if (/EXPIRED_DEADLINE/i.test(raw)) {
    return "Sell simulation failed: transaction deadline expired. Request a fresh quote.";
  }
  if (/SAFE_TRANSFER_FROM_FAILED|insufficient allowance|transfer amount exceeds balance/i.test(raw)) {
    return "Sell simulation failed: insufficient token balance or allowance.";
  }
  if (/https?:\/\/|econnrefused|etimedout|fetch failed/i.test(raw)) {
    return "Sell simulation failed due to a temporary RPC error. Swap signature was not requested.";
  }
  return "Sell simulation failed on-chain after approval. Swap signature was not requested.";
}

function isNoPoolError(message: string): boolean {
  return /no liquid uniswap v3 pool/i.test(message);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function RobinhoodSwapPanel({
  asset,
  isAuthenticated,
  defaultSlippagePct = "1",
}: RobinhoodSwapPanelProps) {
  const queryClient = useQueryClient();
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { switchChainAsync } = useSwitchChain();
  const { sendTransactionAsync } = useSendTransaction();
  const publicClient = usePublicClient({ chainId: ROBINHOOD_CHAIN_ID });
  const walletModal = useOptionalWalletModal();
  const openWalletModal = walletModal?.openWalletModal ?? (() => {});

  const [direction, setDirection] = useState<EvmTradeDirection>("buy");
  const [amountInput, setAmountInput] = useState("0.01");
  const [slippagePct, setSlippagePct] = useState(defaultSlippagePct);
  const [trackedAssetAddress, setTrackedAssetAddress] = useState(asset.address);
  const [autoQuoteEnabled, setAutoQuoteEnabled] = useState(false);
  const [phase, setPhase] = useState<SwapPhase>("idle");
  const [quote, setQuote] = useState<EvmTradeQuoteResult | null>(null);
  const [confirmedTrade, setConfirmedTrade] =
    useState<ConfirmedEvmTradeResult | null>(null);
  const [pendingTrade, setPendingTrade] = useState<PendingTradeState | null>(
    null,
  );
  const [noPoolNotice, setNoPoolNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSwitchingChain, setIsSwitchingChain] = useState(false);

  if (trackedAssetAddress !== asset.address) {
    setTrackedAssetAddress(asset.address);
    setAutoQuoteEnabled(false);
    setQuote(null);
    setNoPoolNotice(null);
    setErrorMsg(null);
    setConfirmedTrade(null);
    setPendingTrade(null);
    setPhase("idle");
  }

  const submittingRef = useRef(false);
  const quoteSeqRef = useRef(0);
  const autoQuoteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clientFlagEnabled =
    process.env.NEXT_PUBLIC_ROBINHOOD_TRADING_ENABLED?.trim().toLowerCase() ===
    "true";

  const { data: featureStatus, isLoading: isStatusLoading } =
    useQuery<RobinhoodStatusResponse>({
      queryKey: ["robinhood-trade-status"],
      queryFn: async () => {
        const res = await fetch("/api/trade/status?network=robinhood");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as RobinhoodStatusResponse;
      },
      staleTime: 60_000,
      refetchOnWindowFocus: false,
    });

  const { data: ethBalance } = useBalance({
    address,
    chainId: ROBINHOOD_CHAIN_ID,
    query: {
      enabled: isConnected && Boolean(address),
    },
  });

  const validTokenAddress = isAddress(asset.address)
    ? (asset.address as Address)
    : undefined;

  const { data: tokenBalanceRaw } = useReadContract({
    address: validTokenAddress,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId: ROBINHOOD_CHAIN_ID,
    query: {
      enabled: isConnected && Boolean(address) && Boolean(validTokenAddress),
    },
  });

  const executionEnabled =
    clientFlagEnabled &&
    Boolean(featureStatus?.enabled) &&
    Boolean(featureStatus?.feeConfigured) &&
    Boolean(featureStatus?.feeRouterAddress);

  const isWrongChain = isConnected && chainId !== ROBINHOOD_CHAIN_ID;

  const inputDecimals = direction === "buy" ? 18 : asset.decimals;
  const outputDecimals = direction === "buy" ? asset.decimals : 18;
  const inputSymbol = direction === "buy" ? "ETH" : asset.symbol;
  const outputSymbol = direction === "buy" ? asset.symbol : "ETH";

  const slippageBps = useMemo(() => {
    const pct = Number(slippagePct);
    if (!Number.isFinite(pct) || pct <= 0) return 100;
    return Math.min(5000, Math.max(10, Math.round(pct * 100)));
  }, [slippagePct]);

  const parsedInputBaseUnits = useMemo(
    () => decimalToBaseUnitsStr(amountInput, inputDecimals),
    [amountInput, inputDecimals],
  );

  const ethBalanceWei = ethBalance?.value;

  const insufficientBalance = useMemo(() => {
    if (!isConnected || !parsedInputBaseUnits) return false;
    const needed = BigInt(parsedInputBaseUnits);
    if (direction === "buy") {
      if (ethBalanceWei === undefined) return false;
      return ethBalanceWei < needed;
    }
    if (tokenBalanceRaw === undefined) return false;
    return tokenBalanceRaw < needed;
  }, [
    isConnected,
    parsedInputBaseUnits,
    direction,
    ethBalanceWei,
    tokenBalanceRaw,
  ]);

  const fetchQuote = async (
    amtBaseUnits: string,
    dir: EvmTradeDirection,
    slipBps: number,
  ) => {
    if (pendingTrade || submittingRef.current) return;
    const seq = ++quoteSeqRef.current;
    setErrorMsg(null);
    setNoPoolNotice(null);
    setConfirmedTrade(null);
    setPhase("quoting");

    try {
      const res = await fetch("/api/trade/quote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          network: "robinhood",
          tokenAddress: asset.address,
          direction: dir,
          amountBaseUnits: amtBaseUnits,
          slippageBps: slipBps,
        }),
      });
      if (seq !== quoteSeqRef.current) return;

      const json = (await res.json()) as {
        quote?: EvmTradeQuoteResult;
        error?: string;
      };
      if (!res.ok || !json.quote) {
        const msg = json.error ?? "Failed to fetch Robinhood Chain quote.";
        setQuote(null);
        if (isNoPoolError(msg)) {
          setNoPoolNotice(
            `No active Uniswap v3 WETH9 pool found for ${asset.symbol} on Robinhood Chain.`,
          );
          setPhase("idle");
        } else {
          setPhase("failed");
          setErrorMsg(msg);
        }
        return;
      }

      setQuote(json.quote);
      setPhase("review");
    } catch {
      if (seq !== quoteSeqRef.current) return;
      setQuote(null);
      setPhase("failed");
      setErrorMsg("Network error while requesting Robinhood Chain quote.");
    }
  };

  // Auto-refresh quote ONLY after meaningful user interaction or manual quote
  useEffect(() => {
    if (
      asset.network !== "robinhood" ||
      !autoQuoteEnabled ||
      !isAuthenticated ||
      !parsedInputBaseUnits ||
      pendingTrade
    ) {
      return;
    }
    if (
      phase === "preparing" ||
      phase === "approving" ||
      phase === "signing" ||
      phase === "confirming" ||
      phase === "pending_confirmation"
    ) {
      return;
    }

    const timer = setTimeout(() => {
      if (submittingRef.current) return;
      void fetchQuote(parsedInputBaseUnits, direction, slippageBps);
    }, 350);
    autoQuoteTimerRef.current = timer;

    return () => {
      clearTimeout(timer);
      if (autoQuoteTimerRef.current === timer) {
        autoQuoteTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    asset.address,
    asset.network,
    autoQuoteEnabled,
    isAuthenticated,
    parsedInputBaseUnits,
    direction,
    slippageBps,
    pendingTrade,
  ]);

  const handleGetQuote = async () => {
    if (autoQuoteTimerRef.current) {
      clearTimeout(autoQuoteTimerRef.current);
      autoQuoteTimerRef.current = null;
    }
    setErrorMsg(null);
    setNoPoolNotice(null);
    setConfirmedTrade(null);

    if (pendingTrade) {
      return;
    }

    if (!isAuthenticated) {
      setErrorMsg("Sign in to your HAFNIR account to request a trade quote.");
      return;
    }
    if (!parsedInputBaseUnits) {
      setErrorMsg(`Enter a valid positive ${inputSymbol} amount.`);
      return;
    }

    setAutoQuoteEnabled(true);
    await fetchQuote(parsedInputBaseUnits, direction, slippageBps);
  };

  const handleSwitchChain = async () => {
    setErrorMsg(null);
    setIsSwitchingChain(true);
    try {
      const res = await requestEvmChainSwitch(
        switchChainAsync,
        ROBINHOOD_CHAIN_ID,
        "Robinhood Chain",
      );
      if (!res.ok && res.error) {
        setErrorMsg(res.error);
      }
    } finally {
      setIsSwitchingChain(false);
    }
  };

  const reportFailure = async (
    tradeId: string,
    reason: string,
    txHash?: string,
  ) => {
    try {
      await fetch("/api/trade/fail", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          network: "robinhood",
          tradeId,
          reason,
          ...(txHash ? { txHash } : {}),
        }),
      });
    } catch {
      // Non-fatal failure reporting
    }
  };

  const confirmWithRetry = async (
    tradeId: string,
    txHash: string,
    approvalTxHash?: string,
  ): Promise<
    | { ok: true; trade: ConfirmedEvmTradeResult }
    | { ok: false; pending: boolean; error: string }
  > => {
    for (let attempt = 0; attempt < CONFIRM_MAX_RETRIES; attempt++) {
      try {
        const res = await fetch("/api/trade/confirm", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            network: "robinhood",
            tradeId,
            txHash,
            ...(approvalTxHash ? { approvalTxHash } : {}),
          }),
        });

        const json = (await res.json()) as {
          trade?: ConfirmedEvmTradeResult;
          retryable?: boolean;
          error?: string;
        };

        if (res.ok && json.trade) {
          return { ok: true, trade: json.trade };
        }

        if (res.status === 409 && json.retryable) {
          if (attempt < CONFIRM_MAX_RETRIES - 1) {
            await sleep(CONFIRM_RETRY_DELAY_MS);
            continue;
          }
          return {
            ok: false,
            pending: true,
            error:
              json.error ??
              "Transaction is still pending confirmation on Robinhood Chain.",
          };
        }

        if (res.status >= 500) {
          if (attempt < CONFIRM_MAX_RETRIES - 1) {
            await sleep(CONFIRM_RETRY_DELAY_MS);
            continue;
          }
          return {
            ok: false,
            pending: true,
            error:
              "Temporary server error while checking confirmation. Your transaction is broadcast; retry confirmation safely.",
          };
        }

        return {
          ok: false,
          pending: false,
          error:
            json.error ??
            "Swap submitted, but on-chain confirmation or fee reconciliation failed.",
        };
      } catch {
        if (attempt < CONFIRM_MAX_RETRIES - 1) {
          await sleep(CONFIRM_RETRY_DELAY_MS);
          continue;
        }
        return {
          ok: false,
          pending: true,
          error:
            "Network timeout while confirming broadcast transaction. Retry confirmation safely.",
        };
      }
    }

    return {
      ok: false,
      pending: true,
      error: "Transaction is still pending confirmation on Robinhood Chain.",
    };
  };

  const handleRetryConfirmation = async () => {
    if (!pendingTrade || submittingRef.current) return;
    submittingRef.current = true;
    setErrorMsg(null);
    setPhase("confirming");

    try {
      const confirmed = await confirmWithRetry(
        pendingTrade.tradeId,
        pendingTrade.txHash,
        pendingTrade.approvalTxHash,
      );

      if (!confirmed.ok) {
        if (confirmed.pending) {
          setPendingTrade({
            ...pendingTrade,
            message: confirmed.error,
          });
          setPhase("pending_confirmation");
        } else {
          setPendingTrade(null);
          setPhase("failed");
          setErrorMsg(confirmed.error);
        }
        return;
      }

      setConfirmedTrade(confirmed.trade);
      setPendingTrade(null);
      setPhase("confirmed");

      void queryClient.invalidateQueries({ queryKey: ["trade-markets"] });
      void queryClient.invalidateQueries({ queryKey: ["portfolio"] });
    } finally {
      submittingRef.current = false;
    }
  };

  const handleExecuteTrade = async () => {
    if (submittingRef.current || pendingTrade) return;
    if (autoQuoteTimerRef.current) {
      clearTimeout(autoQuoteTimerRef.current);
      autoQuoteTimerRef.current = null;
    }
    setErrorMsg(null);
    setNoPoolNotice(null);

    if (!isAuthenticated) {
      setErrorMsg("Sign in to your HAFNIR account to execute a trade.");
      return;
    }

    if (!executionEnabled) {
      setErrorMsg(
        featureStatus?.reason ??
          "Live Robinhood Chain trading is disabled until router and treasury configuration is active.",
      );
      return;
    }

    if (!isConnected || !address) {
      openWalletModal({ mode: "link" });
      return;
    }

    if (chainId !== ROBINHOOD_CHAIN_ID) {
      setErrorMsg(
        `Wrong network (Chain ID ${chainId}). Switch your wallet to Robinhood Chain (${ROBINHOOD_CHAIN_ID}) before signing.`,
      );
      return;
    }

    if (!parsedInputBaseUnits) {
      setErrorMsg(`Enter a valid positive ${inputSymbol} amount.`);
      return;
    }

    if (insufficientBalance) {
      setErrorMsg(`Insufficient ${inputSymbol} balance in connected wallet.`);
      return;
    }

    submittingRef.current = true;
    setPhase("preparing");

    const idempotencyKey =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? `evm_swap_${crypto.randomUUID()}`
        : `evm_swap_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

    let activeTradeId: string | null = null;
    let broadcastSwapHash: string | undefined;

    try {
      const prepRes = await fetch("/api/trade/prepare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          network: "robinhood",
          tokenAddress: asset.address,
          direction,
          amountBaseUnits: parsedInputBaseUnits,
          slippageBps,
          userWallet: address,
          idempotencyKey,
        }),
      });

      const prepJson = (await prepRes.json()) as {
        tradeId?: string;
        chainId?: number;
        userWallet?: string;
        approvalTx?: EvmPreparedTransaction | null;
        swapTx?: EvmPreparedTransaction;
        quote?: EvmTradeQuoteResult;
        error?: string;
      };

      if (!prepRes.ok || !prepJson.tradeId || !prepJson.swapTx) {
        setPhase("failed");
        setErrorMsg(prepJson.error ?? "Failed to prepare Robinhood Chain swap.");
        return;
      }

      if (
        prepJson.chainId !== ROBINHOOD_CHAIN_ID ||
        prepJson.swapTx.chainId !== ROBINHOOD_CHAIN_ID
      ) {
        setPhase("failed");
        setErrorMsg("Prepared transaction chain ID mismatch (expected 4663).");
        return;
      }

      if (
        !prepJson.userWallet ||
        prepJson.userWallet.toLowerCase() !== address.toLowerCase()
      ) {
        setPhase("failed");
        setErrorMsg("Connected wallet changed during trade preparation.");
        return;
      }

      activeTradeId = prepJson.tradeId;
      if (prepJson.quote) {
        setQuote(prepJson.quote);
      }

      // Optional exact-amount ERC-20 approval step for sells
      let approvalHash: `0x${string}` | undefined;
      if (prepJson.approvalTx) {
        setPhase("approving");
        approvalHash = await sendTransactionAsync({
          to: prepJson.approvalTx.to,
          data: prepJson.approvalTx.data,
          value: BigInt(prepJson.approvalTx.value),
          chainId: ROBINHOOD_CHAIN_ID,
        });

        if (publicClient) {
          const approvalReceipt = await publicClient.waitForTransactionReceipt({
            hash: approvalHash,
          });
          if (approvalReceipt.status !== "success") {
            await reportFailure(
              activeTradeId,
              "ERC-20 approval transaction reverted on-chain.",
            );
            setPhase("failed");
            setErrorMsg("Token approval reverted on Robinhood Chain.");
            return;
          }

          // M-2: Post-approval sell simulation using exact backend-prepared swapTx calldata
          if (typeof publicClient.call === "function") {
            try {
              await publicClient.call({
                account: address,
                to: prepJson.swapTx.to,
                data: prepJson.swapTx.data,
                value: BigInt(prepJson.swapTx.value),
              });
            } catch (simErr) {
              const sanitized = sanitizeSimulationError(simErr);
              await reportFailure(activeTradeId, sanitized);
              setPhase("failed");
              setErrorMsg(sanitized);
              return;
            }
          }
        }
      }

      // Submit backend-prepared swap calldata directly
      setPhase("signing");
      const swapHash = await sendTransactionAsync({
        to: prepJson.swapTx.to,
        data: prepJson.swapTx.data,
        value: BigInt(prepJson.swapTx.value),
        chainId: ROBINHOOD_CHAIN_ID,
      });
      broadcastSwapHash = swapHash;

      setPhase("confirming");
      if (publicClient) {
        try {
          const swapReceipt = await publicClient.waitForTransactionReceipt({
            hash: swapHash,
          });
          if (swapReceipt.status !== "success") {
            await reportFailure(
              activeTradeId,
              "Swap transaction reverted on Robinhood Chain.",
              swapHash,
            );
            setPhase("failed");
            setErrorMsg("Swap transaction reverted on Robinhood Chain.");
            return;
          }
        } catch {
          // Receipt wait may time out; proceed to backend /confirm which handles pending safely
        }
      }

      const confirmed = await confirmWithRetry(
        activeTradeId,
        swapHash,
        approvalHash,
      );

      if (!confirmed.ok) {
        if (confirmed.pending) {
          setPendingTrade({
            tradeId: activeTradeId,
            txHash: swapHash,
            approvalTxHash: approvalHash,
            message: confirmed.error,
          });
          setPhase("pending_confirmation");
        } else {
          setPhase("failed");
          setErrorMsg(confirmed.error);
        }
        return;
      }

      setConfirmedTrade(confirmed.trade);
      setPendingTrade(null);
      setPhase("confirmed");

      void queryClient.invalidateQueries({ queryKey: ["trade-markets"] });
      void queryClient.invalidateQueries({ queryKey: ["portfolio"] });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Wallet rejected or transaction failed.";
      if (activeTradeId && !broadcastSwapHash) {
        await reportFailure(activeTradeId, msg);
        setPhase("failed");
        setErrorMsg(msg);
      } else if (activeTradeId && broadcastSwapHash) {
        setPendingTrade({
          tradeId: activeTradeId,
          txHash: broadcastSwapHash,
          message:
            "Transaction was broadcast, but confirmation did not complete. Retry confirmation safely.",
        });
        setPhase("pending_confirmation");
      } else {
        setPhase("failed");
        setErrorMsg(msg);
      }
    } finally {
      submittingRef.current = false;
    }
  };

  if (asset.network !== "robinhood") {
    return null;
  }

  const isBusy =
    phase === "quoting" ||
    phase === "preparing" ||
    phase === "approving" ||
    phase === "signing" ||
    phase === "confirming";

  const hasPendingConfirmation =
    phase === "pending_confirmation" && pendingTrade !== null;

  return (
    <GlassPanel variant="nested" padding="md" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TokenImage src={asset.metadata?.logoUrl} alt={asset.symbol} size="xs" />
          <ArrowDownUp className="h-4 w-4 text-[#19e6a2]" />
          <span className="text-sm font-semibold text-[#f4f8fa]">
            Robinhood Chain Swap ({asset.symbol})
          </span>
          <Badge variant={executionEnabled ? "emerald" : "silver"}>
            {executionEnabled ? "Router Verified · 4663" : "Execution Disabled"}
          </Badge>
        </div>
        <span className="font-mono text-[11px] text-[#8fa3ae]">
          1.00% HAFNIR Fee
        </span>
      </div>

      {!executionEnabled && !isStatusLoading ? (
        <div className="flex items-start gap-2 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2 text-xs text-[#96aab6]">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#96aab6]" />
          <span>
            {featureStatus?.reason ??
              "Robinhood Chain execution is disabled by feature flag until the fee router is deployed and verified."}
          </span>
        </div>
      ) : null}

      {isWrongChain ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f0b44c]/30 bg-[#f0b44c]/10 px-3 py-2 text-xs text-[#f6cb78]">
          <span>
            Wallet connected to Chain ID {chainId}. Switch to Robinhood Chain (
            {ROBINHOOD_CHAIN_ID}) to sign swaps.
          </span>
          <Button
            type="button"
            variant="glass"
            size="sm"
            isLoading={isSwitchingChain}
            onClick={() => void handleSwitchChain()}
          >
            Switch to Robinhood Chain
          </Button>
        </div>
      ) : null}

      {/* Buy / Sell Toggle */}
      <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.025] p-1">
        {(["buy", "sell"] as const).map((dir) => (
          <button
            key={dir}
            type="button"
            disabled={isBusy || hasPendingConfirmation}
            onClick={() => {
              setDirection(dir);
              setAutoQuoteEnabled(true);
              setQuote(null);
              setNoPoolNotice(null);
              setConfirmedTrade(null);
              setErrorMsg(null);
              setPhase("idle");
            }}
            className={`rounded-lg py-1.5 text-xs font-semibold uppercase tracking-wide transition-colors cursor-pointer ${
              direction === dir
                ? dir === "buy"
                  ? "bg-[#19e6a2]/18 text-[#84fbe0]"
                  : "bg-rose-500/20 text-rose-300"
                : "text-[#8fa3ae] hover:text-[#f4f8fa]"
            }`}
          >
            {dir === "buy" ? `Buy ${asset.symbol}` : `Sell ${asset.symbol}`}
          </button>
        ))}
      </div>

      {/* Wallet Balances */}
      {isConnected && address ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.015] px-3 py-1.5 font-mono text-[11px] text-[#8fa3ae]">
          <span>
            ETH Balance:{" "}
            <span className="text-[#d2e2eb]">
              {ethBalance?.value !== undefined
                ? Number(formatEther(ethBalance.value)).toFixed(4)
                : "—"}
            </span>
          </span>
          <span>
            {asset.symbol} Balance:{" "}
            <span className="text-[#d2e2eb]">
              {tokenBalanceRaw !== undefined
                ? formatBaseUnits(tokenBalanceRaw.toString(), asset.decimals)
                : "—"}
            </span>
          </span>
        </div>
      ) : null}

      {/* Amount + Slippage */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div>
          <label className="mb-1 block font-mono text-[10px] uppercase tracking-[0.14em] text-[#5e727e]">
            Amount ({inputSymbol})
          </label>
          <Input
            type="text"
            inputMode="decimal"
            disabled={isBusy || hasPendingConfirmation}
            value={amountInput}
            onChange={(e) => {
              setAmountInput(e.target.value);
              setAutoQuoteEnabled(true);
              setQuote(null);
              setNoPoolNotice(null);
              setConfirmedTrade(null);
              setPhase("idle");
            }}
            placeholder={direction === "buy" ? "0.01" : "100"}
          />
          {insufficientBalance ? (
            <p className="mt-1 text-[11px] text-rose-300">
              Insufficient {inputSymbol} balance.
            </p>
          ) : null}
        </div>

        <div>
          <label className="mb-1 block font-mono text-[10px] uppercase tracking-[0.14em] text-[#5e727e]">
            Slippage Tolerance
          </label>
          <div className="flex flex-wrap items-center gap-1">
            {["0.5", "1", "3", "5"].map((s) => (
              <button
                key={s}
                type="button"
                disabled={isBusy || hasPendingConfirmation}
                onClick={() => {
                  setSlippagePct(s);
                  setAutoQuoteEnabled(true);
                  setQuote(null);
                  setNoPoolNotice(null);
                  setPhase("idle");
                }}
                className={`rounded-lg border px-2.5 py-1.5 font-mono text-[11px] cursor-pointer ${
                  slippagePct === s
                    ? "border-[#19e6a2]/40 bg-[#19e6a2]/15 text-[#84fbe0]"
                    : "border-white/[0.08] bg-white/[0.02] text-[#8fa3ae]"
                }`}
              >
                {s}%
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Pre-sign Quote & Fee Disclosure */}
      {quote ? (
        <div className="space-y-1.5 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-[#8fa3ae]">Expected Output</span>
            <span className="font-mono font-semibold text-[#f4f8fa]">
              {formatBaseUnits(quote.expectedOutputAmount, outputDecimals)}{" "}
              {outputSymbol}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#8fa3ae]">
              Min. Received ({slippagePct}% slip)
            </span>
            <span className="font-mono text-[#d2e2eb]">
              {formatBaseUnits(quote.minOutputAmount, outputDecimals)}{" "}
              {outputSymbol}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#8fa3ae]">HAFNIR Fee (1.00%)</span>
            <span className="font-mono text-[#84fbe0]">
              {formatBaseUnits(quote.hafnirFeeAmountEth, 18)} ETH
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#8fa3ae]">Price Impact</span>
            <span className="font-mono text-[#d2e2eb]">
              {quote.priceImpactPct !== null
                ? `${quote.priceImpactPct.toFixed(2)}%`
                : "—"}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#8fa3ae]">Estimated L2 Gas</span>
            <span className="font-mono text-[#d2e2eb]">
              ~{formatBaseUnits(quote.estimatedNetworkFeeWei, 18)} ETH
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#8fa3ae]">Uniswap v3 Fee Tier</span>
            <span className="font-mono text-[11px] text-[#8fa3ae]">
              {(quote.feeTier / 10_000).toFixed(2)}% ({quote.feeTier})
            </span>
          </div>
          {featureStatus?.feeRouterAddress ? (
            <div className="flex items-center justify-between">
              <span className="text-[#8fa3ae]">Fee Router Contract</span>
              <span className="font-mono text-[11px] text-[#8fa3ae]">
                {formatShortHash(featureStatus.feeRouterAddress)}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}

      {noPoolNotice ? (
        <div className="flex items-start gap-2 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2 text-xs text-[#96aab6]">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#8fa3ae]" />
          <span>{noPoolNotice}</span>
        </div>
      ) : null}

      {hasPendingConfirmation && pendingTrade ? (
        <div className="flex flex-col gap-2 rounded-xl border border-[#f0b44c]/35 bg-[#f0b44c]/10 px-3 py-2.5 text-xs text-[#f6cb78]">
          <div className="flex items-center gap-2 font-semibold">
            <Clock className="h-4 w-4 shrink-0" />
            <span>Pending On-Chain Confirmation</span>
          </div>
          <span>{pendingTrade.message}</span>
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
            <span>Trade: {pendingTrade.tradeId}</span>
            <a
              href={getExplorerTxUrl("robinhood", pendingTrade.txHash)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[#84fbe0] underline"
            >
              Track on Blockscout ({formatShortHash(pendingTrade.txHash)})
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <div>
            <Button
              type="button"
              variant="glass"
              size="sm"
              onClick={() => void handleRetryConfirmation()}
              disabled={isBusy}
            >
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              Retry Confirmation
            </Button>
          </div>
        </div>
      ) : null}

      {errorMsg ? (
        <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      ) : null}

      {confirmedTrade ? (
        <div className="flex flex-col gap-1.5 rounded-xl border border-[#19e6a2]/30 bg-[#19e6a2]/10 px-3 py-2.5 text-xs text-[#84fbe0]">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-4 w-4" />
            <span>
              Swap Confirmed ({confirmedTrade.reconciliationStatus})
            </span>
          </div>
          <a
            href={getExplorerTxUrl("robinhood", confirmedTrade.txHash)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-mono text-[11px] underline"
          >
            View on Blockscout ({formatShortHash(confirmedTrade.txHash)})
            <ExternalLink className="h-3 w-3" />
          </a>
          <TradeRewardEarnedBadge
            chainFamily="evm"
            executionId={confirmedTrade.tradeId}
          />
        </div>
      ) : null}

      {/* Actions */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Button
          type="button"
          variant="glass"
          size="md"
          className="w-full"
          onClick={() => void handleGetQuote()}
          disabled={isBusy || hasPendingConfirmation}
        >
          {phase === "quoting" ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Quoting…</span>
            </>
          ) : (
            "Get Live Quote"
          )}
        </Button>

        {!isConnected ? (
          <Button
            type="button"
            variant="primary"
            size="md"
            className="w-full"
            leftIcon={<Wallet className="h-3.5 w-3.5" />}
            onClick={() => openWalletModal({ mode: "link" })}
          >
            Connect EVM Wallet
          </Button>
        ) : (
          <Button
            type="button"
            variant="primary"
            size="md"
            className="w-full"
            onClick={() => void handleExecuteTrade()}
            disabled={
              !executionEnabled ||
              !quote ||
              isWrongChain ||
              insufficientBalance ||
              isBusy ||
              hasPendingConfirmation
            }
          >
            {phase === "preparing" ||
            phase === "approving" ||
            phase === "signing" ||
            phase === "confirming" ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>
                  {phase === "preparing"
                    ? "Preparing…"
                    : phase === "approving"
                      ? "Approve Token…"
                      : phase === "signing"
                        ? "Sign Swap in Wallet…"
                        : "Confirming…"}
                </span>
              </>
            ) : (
              `Review & ${direction === "buy" ? "Buy" : "Sell"} ${asset.symbol}`
            )}
          </Button>
        )}
      </div>
    </GlassPanel>
  );
}
