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
  ArrowDownUp,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { TokenImage } from "@/components/brand/TokenImage";
import {
  Badge,
  Button,
  GlassPanel,
  Input,
  SegmentedControl,
} from "@/components/ui";
import { useOptionalUnifiedWallet } from "@/features/wallet/components/UnifiedWalletContext";
import { useOptionalWalletModal } from "@/features/wallet/components/WalletModalContext";
import { getSolscanTxUrl } from "@/lib/explorer";
import { requireBrowserRpcUrl } from "@/lib/networks/browser-rpc";
import type { DevnetDbcSwapQuote } from "@/lib/services/launchpad/devnet-dbc-terminal";

const DEVNET_RPC_ENDPOINT = requireBrowserRpcUrl("solana-devnet");

export interface DevnetTokenOption {
  launchId: string;
  network: "solana-devnet";
  tokenMintAddress: string;
  tokenName: string;
  tokenSymbol: string;
  decimals: number;
  imageUrl: string | null;
  poolAddress: string | null;
  initialSupply: string;
  creatorWallet: string;
  launchProvider: string;
  txSignature: string | null;
  confirmedAt: string | null;
}

interface DevnetDbcSwapPanelProps {
  token: DevnetTokenOption;
  poolAddress: string | null;
  isMigrated?: boolean;
  onTradeConfirmed?: () => void;
}

type SwapPhase =
  | "idle"
  | "quoting"
  | "review"
  | "preparing"
  | "signing"
  | "confirming"
  | "confirmed"
  | "failed";

function decimalToBaseUnitsStr(amountStr: string, decimals: number): string | null {
  const trimmed = amountStr.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const [wholeRaw, fracRaw = ""] = trimmed.split(".");
  const whole = wholeRaw || "0";
  const frac = fracRaw.padEnd(decimals, "0").slice(0, decimals);
  const combined = `${whole}${frac}`.replace(/^0+/, "") || "0";
  return combined === "0" ? null : combined;
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const trimmed = base64.trim();
  if (!trimmed) {
    throw new Error(
      "Prepared transaction payload is empty. Please request a fresh quote.",
    );
  }
  if (typeof globalThis.atob === "function") {
    const bin = globalThis.atob(trimmed);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }
  return new Uint8Array(Buffer.from(trimmed, "base64"));
}

export function decodePreparedSwapTransaction(
  transactionBase64: string,
): VersionedTransaction {
  try {
    const rawBytes = base64ToUint8Array(transactionBase64);
    if (rawBytes.length < 32) {
      throw new Error(
        "Prepared transaction payload is incomplete. Please request a fresh quote.",
      );
    }
    const tx = VersionedTransaction.deserialize(rawBytes);
    if (!tx.message.recentBlockhash || tx.message.compiledInstructions.length === 0) {
      throw new Error(
        "Prepared transaction is missing required instructions or blockhash.",
      );
    }
    return tx;
  } catch (err) {
    if (
      err instanceof Error &&
      err.message.startsWith("Prepared transaction")
    ) {
      throw err;
    }
    throw new Error(
      "Prepared transaction payload is invalid or truncated. Please request a fresh quote.",
    );
  }
}

export const DEVNET_TX_FEE_BUFFER_LAMPORTS = BigInt(50_000); // 0.00005 SOL
export const DEVNET_ATA_RENT_BUFFER_LAMPORTS = BigInt(2_050_000); // ~0.00205 SOL for new SPL ATA

export interface DevnetWalletBalanceSnapshot {
  solLamports: string;
  solFormatted: string;
  tokenRaw: string;
  tokenFormatted: string;
  hasBaseAta: boolean;
}

export function checkDevnetSwapBalance(params: {
  direction: "buy" | "sell";
  amountInRaw: string | null;
  balances: DevnetWalletBalanceSnapshot | null | undefined;
}): { insufficient: boolean; reason: string | null } {
  const { direction, amountInRaw, balances } = params;
  if (!balances || !amountInRaw) {
    return { insufficient: false, reason: null };
  }

  const req = BigInt(amountInRaw);
  const solAvail = BigInt(balances.solLamports);

  if (direction === "buy") {
    const reserve = balances.hasBaseAta
      ? DEVNET_TX_FEE_BUFFER_LAMPORTS
      : DEVNET_TX_FEE_BUFFER_LAMPORTS + DEVNET_ATA_RENT_BUFFER_LAMPORTS;
    if (req + reserve > solAvail) {
      return {
        insufficient: true,
        reason: "Insufficient Devnet SOL balance for swap amount and network fees.",
      };
    }
    return { insufficient: false, reason: null };
  }

  const tokenAvail = BigInt(balances.tokenRaw);
  if (req > tokenAvail) {
    return {
      insufficient: true,
      reason: "Insufficient token balance on Devnet.",
    };
  }
  if (solAvail < DEVNET_TX_FEE_BUFFER_LAMPORTS) {
    return {
      insufficient: true,
      reason: "Insufficient Devnet SOL to cover network transaction fee.",
    };
  }
  return { insufficient: false, reason: null };
}

export function formatBaseUnits(amountStr: string, decimals: number, maxFrac = 6): string {
  try {
    const val = BigInt(amountStr);
    const divisor = BigInt(10) ** BigInt(decimals);
    const whole = val / divisor;
    const rem = val % divisor;
    if (rem === BigInt(0)) return whole.toLocaleString("en-US");
    const fracPadded = rem.toString().padStart(decimals, "0").slice(0, maxFrac);
    const trimmedFrac = fracPadded.replace(/0+$/, "");
    return trimmedFrac
      ? `${whole.toLocaleString("en-US")}.${trimmedFrac}`
      : whole.toLocaleString("en-US");
  } catch {
    return "0";
  }
}

export function DevnetDbcSwapPanel({
  token,
  poolAddress,
  isMigrated = false,
  onTradeConfirmed,
}: DevnetDbcSwapPanelProps) {
  const wallet = useWallet();
  const unifiedWallet = useOptionalUnifiedWallet();
  const walletModal = useOptionalWalletModal();
  const queryClient = useQueryClient();

  const devnetConn = useMemo(
    () => new Connection(DEVNET_RPC_ENDPOINT, "confirmed"),
    [],
  );

  const activeSolAddress =
    wallet.publicKey?.toBase58() ?? unifiedWallet?.solanaAddress ?? null;
  const isSolanaConnected = Boolean(activeSolAddress);

  const [direction, setDirection] = useState<"buy" | "sell">("buy");
  const [amountInput, setAmountInput] = useState("");
  const [slippageBps, setSlippageBps] = useState(100);
  const [phase, setPhase] = useState<SwapPhase>("idle");
  const [quote, setQuote] = useState<DevnetDbcSwapQuote | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [txSignature, setTxSignature] = useState<string | null>(null);
  const [activeTradeId, setActiveTradeId] = useState<string | null>(null);
  const [pendingRetryConfirm, setPendingRetryConfirm] = useState(false);
  const [simulationNote, setSimulationNote] = useState<string | null>(null);

  const inputDecimals = direction === "buy" ? 9 : token.decimals;
  const outputDecimals = direction === "buy" ? token.decimals : 9;
  const inputSymbol = direction === "buy" ? "SOL" : token.tokenSymbol;
  const outputSymbol = direction === "buy" ? token.tokenSymbol : "SOL";

  // Fetch Devnet SOL + SPL Token balances directly from Devnet RPC
  const {
    data: balances,
    isLoading: loadingBalances,
    refetch: refetchBalances,
  } = useQuery({
    queryKey: [
      "devnet-wallet-balances",
      activeSolAddress,
      token.tokenMintAddress,
    ],
    queryFn: async () => {
      if (!activeSolAddress) return null;
      const ownerPk = new PublicKey(activeSolAddress);
      const mintPk = new PublicKey(token.tokenMintAddress);
      const [lamports, tokenAccs] = await Promise.all([
        devnetConn.getBalance(ownerPk, "confirmed"),
        devnetConn.getParsedTokenAccountsByOwner(ownerPk, { mint: mintPk }),
      ]);
      let tokenRaw = BigInt(0);
      for (const acc of tokenAccs.value) {
        const amt = (
          acc.account.data as {
            parsed?: { info?: { tokenAmount?: { amount?: string } } };
          }
        )?.parsed?.info?.tokenAmount?.amount;
        if (amt && /^\d+$/.test(amt)) {
          tokenRaw += BigInt(amt);
        }
      }
      return {
        solLamports: lamports.toString(),
        solFormatted: formatBaseUnits(lamports.toString(), 9, 4),
        tokenRaw: tokenRaw.toString(),
        tokenFormatted: formatBaseUnits(tokenRaw.toString(), token.decimals, 4),
        hasBaseAta: tokenAccs.value.length > 0,
      };
    },
    enabled: Boolean(activeSolAddress),
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  });

  const amountInRaw = useMemo(
    () => decimalToBaseUnitsStr(amountInput, inputDecimals),
    [amountInput, inputDecimals],
  );

  const balanceCheck = useMemo(
    () =>
      checkDevnetSwapBalance({
        direction,
        amountInRaw,
        balances,
      }),
    [amountInRaw, balances, direction],
  );
  const insufficientBalance =
    phase !== "confirmed" && balanceCheck.insufficient;

  const quoteParamsKey = `${direction}:${amountInput}:${slippageBps}:${token.tokenMintAddress}`;
  const [prevQuoteParamsKey, setPrevQuoteParamsKey] = useState(quoteParamsKey);
  if (prevQuoteParamsKey !== quoteParamsKey) {
    setPrevQuoteParamsKey(quoteParamsKey);
    setQuote(null);
    setErrorMessage(null);
    if (phase === "review" || phase === "failed") {
      setPhase("idle");
    }
  }

  const handleFetchQuote = async () => {
    if (!amountInRaw) {
      setErrorMessage("Enter a valid positive amount.");
      return;
    }
    if (isMigrated) {
      setSimulationNote(
        "Graduated to Meteora DAMM v2 pool. Swaps route via DAMM v2.",
      );
    }
    setPhase("quoting");
    setErrorMessage(null);
    setTxSignature(null);
    setSimulationNote(null);

    try {
      const res = await fetch("/api/trade/devnet-dbc/quote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mintAddress: token.tokenMintAddress,
          poolAddress,
          direction,
          amountInRaw,
          slippageBps,
        }),
      });
      const json = (await res.json()) as {
        quote?: DevnetDbcSwapQuote;
        error?: string;
      };
      if (!res.ok || !json.quote) {
        throw new Error(json.error ?? "Failed to fetch Devnet quote.");
      }
      setQuote(json.quote);
      setPhase("review");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to fetch Devnet quote.",
      );
      setPhase("failed");
    }
  };

  const handleExecuteSwap = async () => {
    if (!activeSolAddress) {
      walletModal?.openWalletModal();
      return;
    }
    if (!amountInRaw) {
      setErrorMessage("Enter a valid positive amount.");
      return;
    }
    if (insufficientBalance) {
      setErrorMessage(
        direction === "buy"
          ? "Insufficient Devnet SOL balance (including fee buffer)."
          : `Insufficient ${token.tokenSymbol} balance on Devnet.`,
      );
      return;
    }

    setPhase("preparing");
    setErrorMessage(null);
    setTxSignature(null);
    setActiveTradeId(null);
    setPendingRetryConfirm(false);
    setSimulationNote(null);

    const idempotencyKey =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? `devnet_${crypto.randomUUID()}`
        : `devnet_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

    let preparedTradeId: string | null = null;
    let submittedSig: string | null = null;

    const reportFailure = async (
      tradeId: string | null,
      sig: string | null,
      reason: string,
    ) => {
      if (!tradeId) return;
      try {
        await fetch("/api/trade/fail", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            network: "solana-devnet",
            tradeId,
            ...(sig ? { txSignature: sig } : {}),
            reason: reason.slice(0, 500),
          }),
        });
      } catch {
        // Best-effort failure reporting
      }
    };

    try {
      const prepRes = await fetch("/api/trade/devnet-dbc/prepare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          payerAddress: activeSolAddress,
          mintAddress: token.tokenMintAddress,
          poolAddress,
          direction,
          amountInRaw,
          slippageBps,
          idempotencyKey,
        }),
      });
      const prepJson = (await prepRes.json()) as {
        tradeId?: string;
        transactionBase64?: string;
        blockhash?: string;
        lastValidBlockHeight?: number;
        quote?: DevnetDbcSwapQuote;
        simulation?: { ok: boolean; error: string | null };
        error?: string;
      };

      if (!prepRes.ok || !prepJson.transactionBase64 || !prepJson.tradeId) {
        throw new Error(
          prepJson.error ?? "Failed to prepare Devnet swap transaction.",
        );
      }

      preparedTradeId = prepJson.tradeId;
      setActiveTradeId(preparedTradeId);

      if (prepJson.quote) {
        setQuote(prepJson.quote);
      }
      if (prepJson.simulation && !prepJson.simulation.ok) {
        setSimulationNote(
          `Simulation warning: ${prepJson.simulation.error ?? "Simulation failed"}`,
        );
      } else if (prepJson.simulation?.ok) {
        setSimulationNote("Devnet simulation passed.");
      }

      if (!wallet.connected && wallet.wallet && wallet.connect) {
        await wallet.connect().catch(() => {});
      }
      const signFn =
        wallet.signTransaction ??
        (
          wallet.wallet?.adapter as
            | {
                signTransaction?: (
                  tx: VersionedTransaction,
                ) => Promise<VersionedTransaction>;
              }
            | undefined
        )?.signTransaction?.bind(wallet.wallet?.adapter);

      if (!signFn) {
        const msg =
          "Connected Solana wallet does not support transaction signing. Reconnect Phantom/Solflare and try again.";
        await reportFailure(preparedTradeId, null, msg);
        throw new Error(msg);
      }

      setPhase("signing");
      const unsignedTx = decodePreparedSwapTransaction(
        prepJson.transactionBase64,
      );
      let signedTx: VersionedTransaction;
      try {
        signedTx = await signFn(unsignedTx);
      } catch (signErr) {
        const signMsg =
          signErr instanceof Error
            ? signErr.message
            : "Wallet signing rejected or cancelled.";
        await reportFailure(preparedTradeId, null, signMsg);
        throw new Error(signMsg);
      }

      setPhase("confirming");
      const rawSigned = signedTx.serialize();
      const sig = await devnetConn.sendRawTransaction(rawSigned, {
        skipPreflight: false,
        preflightCommitment: "confirmed",
      });
      submittedSig = sig;
      setTxSignature(sig);

      if (prepJson.blockhash && prepJson.lastValidBlockHeight) {
        const conf = await devnetConn.confirmTransaction(
          {
            signature: sig,
            blockhash: prepJson.blockhash as Blockhash,
            lastValidBlockHeight: BigInt(prepJson.lastValidBlockHeight),
          },
          "confirmed",
        );
        if (conf?.value?.err) {
          throw new Error(
            `On-chain Devnet swap failed: ${JSON.stringify(conf.value.err)}`,
          );
        }
      } else {
        const conf = await devnetConn.confirmTransaction(sig, "confirmed");
        if (conf?.value?.err) {
          throw new Error(
            `On-chain Devnet swap failed: ${JSON.stringify(conf.value.err)}`,
          );
        }
      }

      const confRes = await fetch("/api/trade/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          network: "solana-devnet",
          tradeId: preparedTradeId,
          txSignature: sig,
        }),
      });
      const confJson = (await confRes.json()) as {
        retryable?: boolean;
        error?: string;
      };

      if (!confRes.ok) {
        if (confRes.status === 409 && confJson.retryable) {
          setPendingRetryConfirm(true);
          setErrorMessage(
            confJson.error ??
              "Transaction is still confirming on Devnet. Click Retry Confirmation.",
          );
          setPhase("review");
          return;
        }
        throw new Error(
          confJson.error ?? "Server confirmation failed for Devnet swap.",
        );
      }

      setPendingRetryConfirm(false);
      setPhase("confirmed");

      // Post-confirmation refreshes are non-fatal and must never override a confirmed swap
      try {
        await refetchBalances();
      } catch {
        // Non-fatal: balance will refresh on next poll or manual click
      }
      try {
        await queryClient.invalidateQueries({
          queryKey: ["devnet-terminal", token.tokenMintAddress],
        });
      } catch {
        // Non-fatal
      }
      onTradeConfirmed?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Devnet swap failed.";
      if (submittedSig) {
        await reportFailure(preparedTradeId, submittedSig, msg);
      }
      setErrorMessage(msg);
      setPhase("failed");
    }
  };

  const handleRetryConfirmation = async () => {
    if (!activeTradeId || !txSignature) return;
    setPhase("confirming");
    setErrorMessage(null);
    try {
      const confRes = await fetch("/api/trade/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          network: "solana-devnet",
          tradeId: activeTradeId,
          txSignature,
        }),
      });
      const confJson = (await confRes.json()) as {
        retryable?: boolean;
        error?: string;
      };
      if (!confRes.ok) {
        if (confRes.status === 409 && confJson.retryable) {
          setPendingRetryConfirm(true);
          setErrorMessage(
            confJson.error ??
              "Transaction is still confirming on Devnet. Try again shortly.",
          );
          setPhase("review");
          return;
        }
        throw new Error(
          confJson.error ?? "Server confirmation failed for Devnet swap.",
        );
      }
      setPendingRetryConfirm(false);
      setPhase("confirmed");
      try {
        await refetchBalances();
      } catch {
        // Non-fatal
      }
      try {
        await queryClient.invalidateQueries({
          queryKey: ["devnet-terminal", token.tokenMintAddress],
        });
      } catch {
        // Non-fatal
      }
      onTradeConfirmed?.();
    } catch (err) {
      setPendingRetryConfirm(false);
      setErrorMessage(
        err instanceof Error ? err.message : "Devnet confirmation failed.",
      );
      setPhase("failed");
    }
  };

  const handleQuickPct = (pct: number) => {
    if (!balances) return;
    if (direction === "buy") {
      const total = BigInt(balances.solLamports);
      const reserve = balances.hasBaseAta
        ? DEVNET_TX_FEE_BUFFER_LAMPORTS
        : DEVNET_TX_FEE_BUFFER_LAMPORTS + DEVNET_ATA_RENT_BUFFER_LAMPORTS;
      const spendable = total > reserve ? total - reserve : BigInt(0);
      const portion = (spendable * BigInt(pct)) / BigInt(100);
      setAmountInput(formatBaseUnits(portion.toString(), 9, 4).replace(/,/g, ""));
    } else {
      const total = BigInt(balances.tokenRaw);
      const portion = (total * BigInt(pct)) / BigInt(100);
      setAmountInput(
        formatBaseUnits(portion.toString(), token.decimals, 4).replace(/,/g, ""),
      );
    }
  };

  return (
    <GlassPanel padding="md" className="space-y-4 border border-amber-400/20">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TokenImage
            src={token.imageUrl}
            alt={token.tokenName}
            size="sm"
          />
          <div>
            <p className="text-xs font-semibold text-[#f4f8fa]">
              {token.tokenSymbol} / SOL
            </p>
            <p className="text-[10px] text-amber-300">
              Meteora DBC · Solana Devnet
            </p>
          </div>
        </div>
        <Badge variant="warning" dot>
          Devnet Swap
        </Badge>
      </div>

      {/* Buy / Sell Tabs */}
      <SegmentedControl
        tone="trade"
        size="md"
        ariaLabel="Swap direction"
        className="grid w-full grid-cols-2"
        value={direction}
        onChange={setDirection}
        options={[
          { value: "buy", label: `Buy ${token.tokenSymbol}` },
          { value: "sell", label: `Sell ${token.tokenSymbol}` },
        ]}
      />

      {/* Balance Header */}
      <div className="flex items-center justify-between text-[11px] text-[#8fa3ae]">
        <span>
          Pay ({inputSymbol})
        </span>
        <div className="flex items-center gap-2">
          {isSolanaConnected ? (
            <>
              <span className="font-mono">
                Bal:{" "}
                {loadingBalances
                  ? "…"
                  : direction === "buy"
                    ? `${balances?.solFormatted ?? "0"} SOL`
                    : `${balances?.tokenFormatted ?? "0"} ${token.tokenSymbol}`}
              </span>
              <button
                type="button"
                onClick={() => refetchBalances()}
                className="text-[#8fa3ae] hover:text-[#19e6a2] cursor-pointer"
                title="Refresh Devnet balances"
              >
                <RefreshCw className="h-3 w-3" />
              </button>
            </>
          ) : (
            <span>Wallet not connected</span>
          )}
        </div>
      </div>

      {/* Amount Input */}
      <div className="space-y-2">
        <Input
          type="text"
          inputMode="decimal"
          value={amountInput}
          onChange={(e) => setAmountInput(e.target.value)}
          placeholder={direction === "buy" ? "0.1" : "1000"}
          aria-label={`Amount in ${inputSymbol}`}
        />
        {isSolanaConnected && (
          <div className="grid grid-cols-4 gap-1.5">
            {[25, 50, 75, 100].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => handleQuickPct(pct)}
                className="rounded-lg border border-white/[0.08] bg-white/[0.03] py-1 font-mono text-[10px] text-[#9eb1bc] hover:border-[#19e6a2]/40 hover:text-[#f4f8fa] cursor-pointer"
              >
                {pct}%
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Slippage */}
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[#8fa3ae]">Max Slippage</span>
        <div className="flex items-center gap-1">
          {[50, 100, 300, 500].map((bps) => (
            <button
              key={bps}
              type="button"
              onClick={() => setSlippageBps(bps)}
              className={`rounded-md px-2 py-0.5 font-mono text-[10px] cursor-pointer ${
                slippageBps === bps
                  ? "bg-[#19e6a2]/20 text-[#19e6a2] border border-[#19e6a2]/40"
                  : "bg-white/[0.04] text-[#8fa3ae] border border-white/[0.08]"
              }`}
            >
              {(bps / 100).toFixed(1)}%
            </button>
          ))}
        </div>
      </div>

      {/* Quote Summary */}
      {quote && (
        <div className="space-y-2 rounded-xl border border-white/[0.08] bg-black/30 p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#8fa3ae]">Estimated Receive</span>
            <span className="font-mono font-semibold text-[#19e6a2] tabular-nums">
              {formatBaseUnits(
                quote.outputAmountRaw,
                outputDecimals,
                direction === "buy" ? 4 : 6,
              )}{" "}
              {outputSymbol}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#8fa3ae]">Minimum Received</span>
            <span className="font-mono text-[#d7e2e8] tabular-nums">
              {formatBaseUnits(
                quote.minimumAmountOutRaw,
                outputDecimals,
                direction === "buy" ? 4 : 6,
              )}{" "}
              {outputSymbol}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="text-[#8fa3ae]">Slippage Tolerance</span>
            <span className="font-mono text-[#d7e2e8] tabular-nums">
              {(quote.slippageBps / 100).toFixed(1)}%
            </span>
          </div>
          {quote.priceImpactPct !== null && (
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-[#8fa3ae]">Price Impact</span>
              <span className="font-mono text-[#d7e2e8] tabular-nums">
                {quote.priceImpactPct.toFixed(2)}%
              </span>
            </div>
          )}
        </div>
      )}

      {insufficientBalance && (
        <div className="flex items-center gap-2 rounded-xl border border-[#f25f6b]/30 bg-[#f25f6b]/10 p-2.5 text-[11px] text-[#f25f6b]">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>
            {balanceCheck.reason ?? `Insufficient Devnet ${inputSymbol} balance.`}
          </span>
        </div>
      )}

      {simulationNote && (
        <p className="text-[11px] text-[#8fa3ae]">{simulationNote}</p>
      )}

      {errorMessage && (
        <div className="flex items-start gap-2 rounded-xl border border-[#f25f6b]/30 bg-[#f25f6b]/10 p-2.5 text-[11px] text-[#f25f6b]">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {phase === "confirmed" && txSignature && (
        <div className="space-y-1.5 rounded-xl border border-[#19e6a2]/35 bg-[#19e6a2]/10 p-3 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-[#19e6a2]">
            <CheckCircle2 className="h-4 w-4" />
            Devnet Swap Confirmed
          </div>
          <a
            href={getSolscanTxUrl(txSignature, "solana-devnet")}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-mono text-[11px] text-[#84fbe0] underline"
          >
            View on Solscan (Devnet)
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      )}

      {/* Action Buttons */}
      {!isSolanaConnected ? (
        <Button
          type="button"
          className="w-full"
          onClick={() => walletModal?.openWalletModal()}
        >
          <Wallet className="mr-2 h-4 w-4" />
          Connect Solana Wallet (Devnet)
        </Button>
      ) : (
        <div className="flex flex-col gap-2">
          <Button
            type="button"
            variant="glass"
            className="w-full"
            disabled={
              !amountInRaw ||
              phase === "quoting" ||
              phase === "preparing" ||
              phase === "signing" ||
              phase === "confirming"
            }
            onClick={handleFetchQuote}
          >
            {phase === "quoting" ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Fetching DBC Quote…
              </>
            ) : (
              <>
                <ArrowDownUp className="mr-2 h-4 w-4" />
                Get Devnet Quote
              </>
            )}
          </Button>
          {pendingRetryConfirm && activeTradeId && txSignature ? (
            <Button
              type="button"
              variant="primary"
              className="w-full"
              disabled={phase === "confirming"}
              onClick={handleRetryConfirmation}
            >
              <ShieldCheck className="mr-2 h-4 w-4" />
              Retry Confirmation
            </Button>
          ) : null}
          <Button
            type="button"
            variant={direction === "buy" ? "primary" : "danger"}
            className="w-full"
            disabled={
              !amountInRaw ||
              insufficientBalance ||
              phase === "preparing" ||
              phase === "signing" ||
              phase === "confirming"
            }
            onClick={handleExecuteSwap}
          >
            {phase === "preparing" ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Preparing & Simulating…
              </>
            ) : phase === "signing" ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Approve in Wallet…
              </>
            ) : phase === "confirming" ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Confirming on Devnet…
              </>
            ) : (
              <>
                <ShieldCheck className="mr-2 h-4 w-4" />
                {direction === "buy"
                  ? `Buy ${token.tokenSymbol} on Devnet`
                  : `Sell ${token.tokenSymbol} on Devnet`}
              </>
            )}
          </Button>
        </div>
      )}

      <p className="text-[10px] leading-relaxed text-[#7a8f9b]">
        Non-custodial Solana Devnet execution via Meteora DBC. Make sure your
        wallet extension is switched to <strong>Solana Devnet</strong> before
        approving. Devnet trades are isolated from Mainnet metrics and fee ledgers.
      </p>
    </GlassPanel>
  );
}
