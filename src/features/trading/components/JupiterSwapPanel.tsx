"use client";

import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, VersionedTransaction } from "@solana/web3.js";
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
import { useMemo, useRef, useState } from "react";
import { TokenImage } from "@/components/brand/TokenImage";
import { Badge, Button, GlassPanel, Input } from "@/components/ui";
import { useOptionalWalletModal } from "@/features/wallet/components/WalletModalContext";
import {
  isExecutionEligibleSpotAsset,
  type SpotAsset,
} from "@/lib/market-engine";
import type {
  ConfirmedSolanaTradeResult,
  PriorityPreset,
  SolanaTradeQuoteResult,
  TradeDirection,
  TradingFeatureStatus,
} from "@/lib/services/trading/types";

interface JupiterSwapPanelProps {
  asset: SpotAsset;
  isAuthenticated: boolean;
  defaultPriority?: PriorityPreset;
  defaultSlippagePct?: string;
  initialDirection?: TradeDirection;
  initialAmount?: string;
  mode?: "default" | "terminal";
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

function formatBaseUnits(amountStr: string, decimals: number, maxFrac = 6): string {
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

export function JupiterSwapPanel({
  asset,
  isAuthenticated,
  defaultPriority = "fast",
  defaultSlippagePct = "1",
  initialDirection = "buy",
  initialAmount = "0.1",
  mode = "default",
}: JupiterSwapPanelProps) {
  const queryClient = useQueryClient();
  const { connection } = useConnection();
  const { publicKey, connected, signTransaction, sendTransaction } = useWallet();
  const walletModal = useOptionalWalletModal();
  const openWalletModal = walletModal?.openWalletModal ?? (() => {});

  const [direction, setDirection] = useState<TradeDirection>(initialDirection);
  const [amountInput, setAmountInput] = useState(initialAmount);
  const [slippagePct, setSlippagePct] = useState(defaultSlippagePct);
  const [priority, setPriority] = useState<PriorityPreset>(defaultPriority);
  const [phase, setPhase] = useState<SwapPhase>("idle");
  const [quote, setQuote] = useState<Omit<SolanaTradeQuoteResult, "rawQuote"> | null>(
    null,
  );
  const [confirmedTrade, setConfirmedTrade] =
    useState<ConfirmedSolanaTradeResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const clientFlagEnabled =
    process.env.NEXT_PUBLIC_SOLANA_TRADING_ENABLED?.trim().toLowerCase() ===
    "true";

  const { data: featureStatus } = useQuery<TradingFeatureStatus>({
    queryKey: ["solana-trade-status"],
    queryFn: async () => {
      const res = await fetch("/api/trade/status");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as TradingFeatureStatus;
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const { data: walletBalances } = useQuery<{
    sol: number | null;
    token: number | null;
  }>({
    queryKey: ["solana-wallet-balances", publicKey?.toBase58(), asset.address],
    queryFn: async () => {
      if (!publicKey || !connection) return { sol: null, token: null };
      let sol: number | null = null;
      let token: number | null = null;
      if (typeof connection.getBalance === "function") {
        try {
          const lamports = await connection.getBalance(publicKey);
          sol = Number(lamports) / 1_000_000_000;
        } catch {
          sol = null;
        }
      }
      if (typeof connection.getParsedTokenAccountsByOwner === "function") {
        try {
          const mintPk = new PublicKey(asset.address);
          const accounts = await connection.getParsedTokenAccountsByOwner(
            publicKey,
            { mint: mintPk },
          );
          let total = 0;
          for (const acc of accounts.value) {
            const parsed = acc.account.data as {
              parsed?: { info?: { tokenAmount?: { uiAmount?: number | null } } };
            };
            const uiAmount = parsed?.parsed?.info?.tokenAmount?.uiAmount;
            if (typeof uiAmount === "number" && Number.isFinite(uiAmount)) {
              total += uiAmount;
            }
          }
          token = total;
        } catch {
          token = null;
        }
      }
      return { sol, token };
    },
    enabled: Boolean(connected && publicKey),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });

  const availableBalance =
    direction === "buy" ? walletBalances?.sol ?? null : walletBalances?.token ?? null;

  const isEligible =
    asset.network === "solana" && isExecutionEligibleSpotAsset(asset);

  const executionEnabled =
    clientFlagEnabled && Boolean(featureStatus?.enabled) && isEligible;

  const inputDecimals = direction === "buy" ? 9 : asset.decimals;
  const outputDecimals = direction === "buy" ? asset.decimals : 9;
  const inputSymbol = direction === "buy" ? "SOL" : asset.symbol;
  const outputSymbol = direction === "buy" ? asset.symbol : "SOL";

  const slippageBps = useMemo(() => {
    const pct = Number(slippagePct);
    if (!Number.isFinite(pct) || pct <= 0) return 100;
    return Math.min(5000, Math.max(10, Math.round(pct * 100)));
  }, [slippagePct]);

  const parsedInputAmount = Number(amountInput);
  const estimatedNetworkFeeSol = quote
    ? Number(quote.estimatedNetworkFeeLamports) / 1_000_000_000
    : 0.001;
  const requiredAmountForBalanceCheck =
    direction === "buy"
      ? parsedInputAmount + (Number.isFinite(estimatedNetworkFeeSol) ? estimatedNetworkFeeSol : 0.001)
      : parsedInputAmount;
  const isInsufficientBalance =
    connected &&
    availableBalance !== null &&
    Number.isFinite(parsedInputAmount) &&
    parsedInputAmount > 0 &&
    availableBalance < requiredAmountForBalanceCheck;

  const handleGetQuote = async () => {
    setErrorMsg(null);
    setConfirmedTrade(null);

    if (!isAuthenticated) {
      setErrorMsg("Sign in to your HAFNIR account to request a trade quote.");
      return;
    }

    if (!isEligible) {
      setErrorMsg(
        "Execution is unavailable for this token's current lifecycle stage.",
      );
      return;
    }

    const amountBaseUnits = decimalToBaseUnitsStr(amountInput, inputDecimals);
    if (!amountBaseUnits) {
      setErrorMsg(`Enter a valid positive ${inputSymbol} amount.`);
      return;
    }

    if (isInsufficientBalance) {
      setErrorMsg(
        `Insufficient ${inputSymbol} balance (available: ${availableBalance?.toLocaleString("en-US", { maximumFractionDigits: 4 }) ?? "0"} ${inputSymbol}).`,
      );
      return;
    }

    setPhase("quoting");
    try {
      const res = await fetch("/api/trade/quote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          network: "solana",
          tokenMint: asset.address,
          direction,
          amountBaseUnits,
          slippageBps,
        }),
      });
      const json = (await res.json()) as {
        quote?: Omit<SolanaTradeQuoteResult, "rawQuote">;
        error?: string;
      };
      if (!res.ok || !json.quote) {
        setQuote(null);
        setPhase("failed");
        const rawErr = json.error ?? "";
        const isRouteUnavailable =
          res.status === 404 ||
          /no.*route|route.*unavailable|could not find any route|no graduated jupiter swap route/i.test(
            rawErr,
          );
        setErrorMsg(
          isRouteUnavailable
            ? "Swap route temporarily unavailable"
            : rawErr || "Failed to fetch Jupiter quote.",
        );
        return;
      }
      setQuote(json.quote);
      setPhase("review");
    } catch {
      setQuote(null);
      setPhase("failed");
      setErrorMsg("Network error while requesting Jupiter quote.");
    }
  };

  const reportFailure = async (tradeId: string, reason: string, txSignature?: string) => {
    try {
      await fetch("/api/trade/fail", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tradeId, reason, txSignature }),
      });
    } catch {
      // Non-fatal failure reporting
    }
  };

  const handleExecuteTrade = async () => {
    if (submittingRef.current) return;
    setErrorMsg(null);

    if (!executionEnabled) {
      setErrorMsg(
        featureStatus?.reason ??
          "Live Solana trading is disabled (SOLANA_TRADING_ENABLED is false).",
      );
      return;
    }

    if (!connected || !publicKey) {
      openWalletModal({ mode: "link" });
      return;
    }

    const amountBaseUnits = decimalToBaseUnitsStr(amountInput, inputDecimals);
    if (!amountBaseUnits) {
      setErrorMsg(`Enter a valid positive ${inputSymbol} amount.`);
      return;
    }

    if (isInsufficientBalance) {
      setErrorMsg(
        `Insufficient ${inputSymbol} balance (available: ${availableBalance?.toLocaleString("en-US", { maximumFractionDigits: 4 }) ?? "0"} ${inputSymbol}).`,
      );
      return;
    }

    submittingRef.current = true;
    setPhase("preparing");

    const idempotencyKey =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? `swap_${crypto.randomUUID()}`
        : `swap_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

    let activeTradeId: string | null = null;
    let submittedSignature: string | undefined;
    try {
      const prepRes = await fetch("/api/trade/prepare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          network: "solana",
          tokenMint: asset.address,
          direction,
          amountBaseUnits,
          slippageBps,
          userWallet: publicKey.toBase58(),
          priority,
          idempotencyKey,
        }),
      });
      const prepJson = (await prepRes.json()) as {
        tradeId?: string;
        serializedTransaction?: string;
        lastValidBlockHeight?: number;
        quote?: Omit<SolanaTradeQuoteResult, "rawQuote">;
        error?: string;
      };

      if (
        !prepRes.ok ||
        !prepJson.tradeId ||
        !prepJson.serializedTransaction ||
        typeof prepJson.lastValidBlockHeight !== "number" ||
        !Number.isFinite(prepJson.lastValidBlockHeight) ||
        prepJson.lastValidBlockHeight <= 0
      ) {
        setPhase("failed");
        setErrorMsg(
          prepJson.error ??
            "Failed to prepare Jupiter swap (missing transaction blockheight).",
        );
        return;
      }

      activeTradeId = prepJson.tradeId;
      if (prepJson.quote) setQuote(prepJson.quote);

      setPhase("signing");
      const rawBytes = Uint8Array.from(
        atob(prepJson.serializedTransaction),
        (c) => c.charCodeAt(0),
      );
      const tx = VersionedTransaction.deserialize(rawBytes);

      let signature: string;
      if (signTransaction) {
        const signed = await signTransaction(tx);
        signature = await connection.sendRawTransaction(signed.serialize(), {
          skipPreflight: false,
          maxRetries: BigInt(2),
        });
      } else if (sendTransaction) {
        signature = await sendTransaction(tx, connection);
      } else {
        await reportFailure(activeTradeId, "Connected wallet cannot sign transactions.");
        setPhase("failed");
        setErrorMsg("Connected Solana wallet does not support transaction signing.");
        return;
      }

      submittedSignature = signature;
      setPhase("confirming");
      const txBlockhash = tx.message.recentBlockhash;
      const lastValidHeight = BigInt(prepJson.lastValidBlockHeight);

      await connection.confirmTransaction(
        {
          signature,
          blockhash: txBlockhash,
          lastValidBlockHeight: lastValidHeight,
        },
        "confirmed",
      );

      const confirmRes = await fetch("/api/trade/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tradeId: activeTradeId,
          txSignature: signature,
        }),
      });
      const confirmJson = (await confirmRes.json()) as {
        trade?: ConfirmedSolanaTradeResult;
        error?: string;
      };

      if (!confirmRes.ok || !confirmJson.trade) {
        setPhase("failed");
        setErrorMsg(
          confirmJson.error ??
            "Swap submitted, but on-chain confirmation or fee reconciliation failed.",
        );
        return;
      }

      setConfirmedTrade(confirmJson.trade);
      setPhase("confirmed");

      // Refresh balances and market data
      void queryClient.invalidateQueries({ queryKey: ["trade-markets"] });
      void queryClient.invalidateQueries({ queryKey: ["assets-trenches-solana"] });
      void queryClient.invalidateQueries({ queryKey: ["portfolio"] });
    } catch (err) {
      const rawMsg =
        err instanceof Error
          ? err.message
          : "Wallet rejected or transaction failed.";
      const isExpired =
        (err instanceof Error &&
          err.name === "TransactionExpiredBlockheightExceededError") ||
        /block height exceeded|blockhash not found|expired/i.test(rawMsg);
      const msg = isExpired
        ? "Transaction expired before confirmation (block height exceeded). Please request a fresh quote and try again."
        : rawMsg;
      if (activeTradeId) {
        await reportFailure(activeTradeId, msg, submittedSignature);
      }
      setPhase("failed");
      setErrorMsg(msg);
    } finally {
      submittingRef.current = false;
    }
  };

  if (asset.network !== "solana") {
    return null;
  }

  return (
    <GlassPanel variant="nested" padding="md" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TokenImage src={asset.metadata?.logoUrl} alt={asset.symbol} size="xs" />
          <ArrowDownUp className="h-4 w-4 text-[#19e6a2]" />
          <span className="text-sm font-semibold text-[#f4f8fa]">
            Jupiter Swap ({asset.symbol})
          </span>
          <Badge variant={executionEnabled ? "emerald" : "silver"}>
            {executionEnabled ? "Execution Ready" : "Execution Disabled"}
          </Badge>
        </div>
        <span className="font-mono text-[11px] text-[#8fa3ae]">
          1.00% HAFNIR Fee
        </span>
      </div>

      {!executionEnabled ? (
        <div className="flex items-start gap-2 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2 text-xs text-[#96aab6]">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#96aab6]" />
          <span>
            {!isEligible
              ? "Pre-graduation bonding-curve token: Jupiter execution is restricted to graduated Solana tokens."
              : (featureStatus?.reason ??
                "Live Solana execution is disabled by feature flag (SOLANA_TRADING_ENABLED=false). Quotes remain available for inspection.")}
          </span>
        </div>
      ) : null}

      {/* Buy / Sell (SNIPE / DUMP) Toggle */}
      <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.025] p-1">
        {(["buy", "sell"] as const).map((dir) => (
          <button
            key={dir}
            type="button"
            onClick={() => {
              setDirection(dir);
              setQuote(null);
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
            {mode === "terminal"
              ? dir === "buy"
                ? "SNIPE"
                : "DUMP"
              : dir === "buy"
                ? `Buy ${asset.symbol}`
                : `Sell ${asset.symbol}`}
          </button>
        ))}
      </div>

      {/* Amount + Slippage */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <label className="block font-mono text-[10px] uppercase tracking-[0.14em] text-[#5e727e]">
              Amount ({inputSymbol})
            </label>
            <span className="font-mono text-[10px] text-[#8fa3ae]">
              Bal:{" "}
              {connected
                ? availableBalance !== null
                  ? `${availableBalance.toLocaleString("en-US", {
                      maximumFractionDigits: direction === "buy" ? 4 : 2,
                    })} ${inputSymbol}`
                  : "—"
                : "Not connected"}
            </span>
          </div>
          <Input
            type="text"
            inputMode="decimal"
            value={amountInput}
            onChange={(e) => {
              setAmountInput(e.target.value);
              setQuote(null);
              setPhase("idle");
            }}
            placeholder={direction === "buy" ? "0.1" : "1000"}
            className="text-base md:text-xs"
          />
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {direction === "buy"
              ? ["0.1", "0.5", "1", "5"].map((preset) => (
                  <button
                    key={`buy-preset-${preset}`}
                    type="button"
                    onClick={() => {
                      setAmountInput(preset);
                      setQuote(null);
                      setPhase("idle");
                    }}
                    className={`min-h-[28px] rounded-lg border px-2 py-1 font-mono text-[10px] transition-colors cursor-pointer ${
                      amountInput === preset
                        ? "border-[#19e6a2]/45 bg-[#19e6a2]/16 text-[#84fbe0]"
                        : "border-white/[0.08] bg-white/[0.02] text-[#8fa3ae] hover:text-[#f4f8fa]"
                    }`}
                  >
                    {preset} SOL
                  </button>
                ))
              : ([25, 50, 75, 100] as const).map((pct) => {
                  const canUsePct =
                    connected && availableBalance !== null && availableBalance > 0;
                  return (
                    <button
                      key={`sell-pct-${pct}`}
                      type="button"
                      disabled={!canUsePct}
                      onClick={() => {
                        if (!canUsePct || availableBalance === null) return;
                        const computed = (availableBalance * pct) / 100;
                        const formatted = Number(
                          computed.toFixed(Math.min(6, asset.decimals)),
                        ).toString();
                        setAmountInput(formatted);
                        setQuote(null);
                        setPhase("idle");
                      }}
                      className="min-h-[28px] rounded-lg border border-white/[0.08] bg-white/[0.02] px-2 py-1 font-mono text-[10px] text-[#8fa3ae] transition-colors hover:border-rose-500/35 hover:text-rose-200 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                    >
                      {pct}%
                    </button>
                  );
                })}
          </div>
        </div>

        <div>
          <label className="mb-1 block font-mono text-[10px] uppercase tracking-[0.14em] text-[#5e727e]">
            Slippage &amp; Priority
          </label>
          <div className="flex flex-wrap items-center gap-1">
            {["0.5", "1", "3", "5"].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSlippagePct(s)}
                className={`rounded-lg border px-2 py-1.5 font-mono text-[11px] cursor-pointer ${
                  slippagePct === s
                    ? "border-[#19e6a2]/40 bg-[#19e6a2]/15 text-[#84fbe0]"
                    : "border-white/[0.08] bg-white/[0.02] text-[#8fa3ae]"
                }`}
              >
                {s}%
              </button>
            ))}
            {mode === "terminal" ? (
              <div className="flex items-center rounded-lg border border-white/[0.08] bg-white/[0.02] px-1.5 py-1">
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Custom slippage percent"
                  value={slippagePct}
                  onChange={(e) => setSlippagePct(e.target.value)}
                  className="w-9 bg-transparent text-right font-mono text-[11px] text-[#f4f8fa] outline-none"
                />
                <span className="ml-0.5 font-mono text-[10px] text-[#5e727e]">%</span>
              </div>
            ) : null}
            {(["standard", "fast", "turbo"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPriority(p)}
                className={`rounded-lg border px-2 py-1.5 text-[11px] capitalize cursor-pointer ${
                  priority === p
                    ? "border-[#19e6a2]/40 bg-[#19e6a2]/15 text-[#84fbe0]"
                    : "border-white/[0.08] bg-white/[0.02] text-[#8fa3ae]"
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Quote & Fee Summary */}
      {quote ? (
        <div className="space-y-1.5 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 text-xs">
          <div className="mb-1 flex items-center justify-between border-b border-white/[0.06] pb-1.5">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#84fbe0]">
              {quote.venue === "pumpfun" ? "Pump.fun Quote Ready" : "Jupiter Quote Ready"}
            </span>
            <button
              type="button"
              onClick={handleGetQuote}
              disabled={phase === "quoting" || phase === "preparing" || phase === "signing" || phase === "confirming"}
              aria-label="Refresh quote"
              className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] text-[#96aab6] hover:text-[#f4f8fa] cursor-pointer"
            >
              <RefreshCw className={`h-2.5 w-2.5 ${phase === "quoting" ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#8fa3ae]">Estimated Output</span>
            <span className="font-mono font-semibold text-[#f4f8fa]">
              {formatBaseUnits(quote.outputAmount, outputDecimals)} {outputSymbol}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#8fa3ae]">Min. Received ({slippagePct}% slip)</span>
            <span className="font-mono text-[#d2e2eb]">
              {formatBaseUnits(quote.minOutputAmount, outputDecimals)} {outputSymbol}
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
            <span className="text-[#8fa3ae]">HAFNIR Platform Fee (1%)</span>
            <span className="font-mono text-[#84fbe0]">
              {formatBaseUnits(quote.hafnirFeeAmount, 9)} {quote.feeAsset}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#8fa3ae]">Est. Network + Priority Fee</span>
            <span className="font-mono text-[#d2e2eb]">
              ~{formatBaseUnits(String(quote.estimatedNetworkFeeLamports), 9)} SOL
            </span>
          </div>
          {quote.routeLabels.length > 0 ? (
            <div className="flex items-center justify-between">
              <span className="text-[#8fa3ae]">Route</span>
              <span className="font-mono text-[11px] text-[#8fa3ae]">
                {quote.routeLabels.join(" → ")}
              </span>
            </div>
          ) : null}
        </div>
      ) : mode === "terminal" ? (
        <div className="space-y-1 rounded-xl border border-white/[0.06] bg-white/[0.015] px-3 py-2 text-[11px]">
          <div className="flex items-center justify-between">
            <span className="text-[#8fa3ae]">Est. {outputSymbol} Output</span>
            <span className="font-mono text-[#96aab6]">Get quote to preview</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#8fa3ae]">HAFNIR Fee (1.00%)</span>
            <span className="font-mono text-[#84fbe0]">
              {direction === "buy" && Number.isFinite(parsedInputAmount) && parsedInputAmount > 0
                ? `${(parsedInputAmount * 0.01).toFixed(4)} SOL`
                : "1.00%"}
            </span>
          </div>
        </div>
      ) : null}

      {isInsufficientBalance ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <span>
            Insufficient {inputSymbol} balance (available:{" "}
            {availableBalance?.toLocaleString("en-US", {
              maximumFractionDigits: direction === "buy" ? 4 : 2,
            }) ?? "0"}{" "}
            {inputSymbol}).
          </span>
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
            href={`https://solscan.io/tx/${encodeURIComponent(confirmedTrade.txSignature)}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-mono text-[11px] underline"
          >
            View on Solscan ({confirmedTrade.txSignature.slice(0, 12)}…)
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      ) : null}

      {/* Actions */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Button
          type="button"
          variant="glass"
          size="md"
          className="w-full"
          onClick={handleGetQuote}
          disabled={phase === "quoting" || phase === "preparing" || phase === "signing" || phase === "confirming"}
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

        {!connected ? (
          <Button
            type="button"
            variant="primary"
            size="md"
            className="w-full"
            leftIcon={<Wallet className="h-3.5 w-3.5" />}
            onClick={() => openWalletModal({ mode: "link" })}
          >
            Connect Solana Wallet
          </Button>
        ) : (
          <Button
            type="button"
            variant={mode === "terminal" && direction === "sell" ? "danger" : "primary"}
            size="md"
            className="w-full font-semibold uppercase tracking-wide"
            onClick={handleExecuteTrade}
            disabled={
              !executionEnabled ||
              !quote ||
              isInsufficientBalance ||
              phase === "preparing" ||
              phase === "signing" ||
              phase === "confirming"
            }
          >
            {phase === "preparing" || phase === "signing" || phase === "confirming" ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>
                  {phase === "preparing"
                    ? "Preparing…"
                    : phase === "signing"
                      ? "Approve in Wallet…"
                      : "Confirming…"}
                </span>
              </>
            ) : mode === "terminal" ? (
              `${direction === "buy" ? "SNIPE" : "DUMP"} ${asset.symbol}`
            ) : (
              `Review & ${direction === "buy" ? "Buy" : "Sell"} ${asset.symbol}`
            )}
          </Button>
        )}
      </div>
    </GlassPanel>
  );
}
