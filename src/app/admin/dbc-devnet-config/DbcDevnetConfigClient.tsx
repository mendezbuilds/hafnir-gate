"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import {
  type Blockhash,
  Connection,
  VersionedTransaction,
} from "@solana/web3.js";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { useState } from "react";
import { PageContainer } from "@/components/layout/PageContainer";
import { GlassPanel } from "@/components/ui";
import { useOptionalWalletModal } from "@/features/wallet/components/WalletModalContext";
import { getSolanaBrowserRpcUrl } from "@/features/wallet/lib/solana-rpc";
import { getSolscanTxUrl } from "@/lib/explorer";

interface DbcDevnetState {
  cluster: "devnet";
  configuredEnv: string | null;
  configuredVerification: { ok: boolean; error?: string } | null;
  existingMatchingConfig: {
    pubkey: string;
    decoded: Record<string, unknown>;
  } | null;
  conflictingConfigs: Array<{
    pubkey: string;
    reason: string;
  }>;
  rentLamports: number;
  targetParameters: {
    feeClaimer: string;
    leftoverReceiver: string;
    quoteMint: string;
    tokenType: number;
    tokenDecimal: number;
    migrationOption: number;
  };
}

interface VerifiedResult {
  configPubkey: string;
  txSignature: string;
  envLine: string;
  decoded: Record<string, unknown>;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function DbcDevnetConfigClient() {
  const { publicKey, connected, signTransaction } = useWallet();
  const walletModal = useOptionalWalletModal();
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [verified, setVerified] = useState<VerifiedResult | null>(null);

  const {
    data: state,
    isLoading: loading,
    error: loadError,
    refetch: loadState,
  } = useQuery<DbcDevnetState>({
    queryKey: ["admin-dbc-devnet-config"],
    queryFn: async () => {
      const res = await fetch("/api/admin/dbc-devnet-config");
      const data = (await res.json()) as DbcDevnetState & { error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? `Failed to load state (${res.status})`);
      }
      return data;
    },
  });

  async function handleInitialize() {
    if (busy) return;
    if (!connected || !publicKey || !signTransaction) {
      walletModal?.openWalletModal({ mode: "link" });
      setErrorMsg(
        "Connect a funded Solana Devnet wallet capable of signing transactions.",
      );
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    setStatusMsg("Preparing one-time Devnet PoolConfig transaction...");

    try {
      const prepRes = await fetch("/api/admin/dbc-devnet-config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "prepare",
          payerWallet: publicKey.toBase58(),
        }),
      });
      const prep = (await prepRes.json()) as {
        configPubkey?: string;
        serializedTransaction?: string;
        blockhash?: string;
        lastValidBlockHeight?: number;
        error?: string;
      };
      if (!prepRes.ok || !prep.serializedTransaction || !prep.configPubkey) {
        throw new Error(prep.error ?? "Failed to prepare config transaction");
      }

      const tx = VersionedTransaction.deserialize(
        base64ToUint8Array(prep.serializedTransaction),
      );
      setStatusMsg("Awaiting Devnet wallet signature...");
      const signed = await signTransaction(tx);

      const connection = new Connection(
        getSolanaBrowserRpcUrl("devnet"),
        "confirmed",
      );
      setStatusMsg("Submitting PoolConfig initialization to Solana Devnet...");
      const sig = await connection.sendRawTransaction(signed.serialize(), {
        skipPreflight: false,
        maxRetries: BigInt(2),
      });

      setStatusMsg(`Confirming transaction (${sig.slice(0, 12)}...)...`);
      const conf = await connection.confirmTransaction(
        {
          signature: sig,
          blockhash: (tx.message.recentBlockhash ?? prep.blockhash) as Blockhash,
          lastValidBlockHeight: BigInt(prep.lastValidBlockHeight ?? 0),
        },
        "confirmed",
      );
      if (conf?.value?.err) {
        throw new Error(
          `On-chain initialization failed: ${JSON.stringify(conf.value.err)}`,
        );
      }

      setStatusMsg("Independently verifying PoolConfig account on Devnet...");
      const verifyRes = await fetch("/api/admin/dbc-devnet-config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify",
          configPubkey: prep.configPubkey,
          txSignature: sig,
        }),
      });
      const verifyData = (await verifyRes.json()) as VerifiedResult & {
        error?: string;
      };
      if (!verifyRes.ok) {
        throw new Error(verifyData.error ?? "Verification failed");
      }

      setVerified(verifyData);
      setStatusMsg(null);
      await loadState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Initialization failed");
      setStatusMsg(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageContainer className="py-8 max-w-3xl">
      <GlassPanel padding="lg" className="space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-[#f4f8fa]">
              Meteora DBC Devnet PoolConfig Setup
            </h1>
            <p className="mt-1 text-xs text-[#96aab6]">
              One-time noncustodial initialization of HAFNIR&apos;s Devnet
              Dynamic Bonding Curve partner config. Mainnet configuration is
              untouched and no $1 launch fee or token is created.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadState()}
            disabled={loading || busy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.04] px-3 py-1.5 text-xs text-[#d7e2e8] hover:border-[#19e6a2]/40 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>

        {loading ? (
          <div className="flex items-center gap-2 text-xs text-[#8fa3ae]">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Inspecting Solana Devnet DBC configs...</span>
          </div>
        ) : state ? (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 gap-2 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3.5 sm:grid-cols-2">
              <div>
                <p className="text-[#8fa3ae]">feeClaimer / leftoverReceiver</p>
                <p className="font-mono text-[11px] text-[#f4f8fa] break-all">
                  {state.targetParameters.feeClaimer}
                </p>
              </div>
              <div>
                <p className="text-[#8fa3ae]">quoteMint (WSOL)</p>
                <p className="font-mono text-[11px] text-[#f4f8fa] break-all">
                  {state.targetParameters.quoteMint}
                </p>
              </div>
              <div>
                <p className="text-[#8fa3ae]">Token / Migration Settings</p>
                <p className="text-[#f4f8fa]">
                  SPL (0) · {state.targetParameters.tokenDecimal} decimals ·
                  DAMM v2 (1)
                </p>
              </div>
              <div>
                <p className="text-[#8fa3ae]">Estimated Account Rent</p>
                <p className="font-mono text-[#84fbe0]">
                  {(state.rentLamports / 1e9).toFixed(6)} SOL (
                  {state.rentLamports} lamports)
                </p>
              </div>
            </div>

            {state.existingMatchingConfig ? (
              <div className="rounded-xl border border-[#19e6a2]/35 bg-[#19e6a2]/10 p-3.5 space-y-1.5">
                <div className="flex items-center gap-2 font-semibold text-[#84fbe0]">
                  <ShieldCheck className="h-4 w-4 text-[#19e6a2]" />
                  <span>Matching Devnet PoolConfig Already Exists</span>
                </div>
                <p className="font-mono text-[11px] text-[#f4f8fa] break-all">
                  METEORA_DBC_CONFIG_DEVNET=
                  {state.existingMatchingConfig.pubkey}
                </p>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                {!connected || !publicKey ? (
                  <button
                    type="button"
                    onClick={() => walletModal?.openWalletModal({ mode: "link" })}
                    className="inline-flex items-center gap-2 rounded-xl border border-[#19e6a2]/40 bg-[#19e6a2]/16 px-4 py-2 text-xs font-semibold text-[#84fbe0] cursor-pointer"
                  >
                    <Wallet className="h-4 w-4" />
                    Connect Devnet Wallet
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleInitialize()}
                    className="inline-flex items-center gap-2 rounded-xl border border-[#19e6a2]/45 bg-[#19e6a2]/20 px-4 py-2 text-xs font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/28 disabled:opacity-50 cursor-pointer"
                  >
                    {busy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Rocket className="h-4 w-4" />
                    )}
                    Sign &amp; Initialize Devnet PoolConfig
                  </button>
                )}
              </div>
            )}

            {state.conflictingConfigs.length > 0 ? (
              <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-3 space-y-1 text-amber-100">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-4 w-4 text-amber-300" />
                  <span>Conflicting Existing Configs Found</span>
                </div>
                {state.conflictingConfigs.map((c) => (
                  <p key={c.pubkey} className="font-mono text-[11px]">
                    {c.pubkey}: {c.reason}
                  </p>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {statusMsg ? (
          <div className="flex items-center gap-2 rounded-xl border border-[#19e6a2]/30 bg-[#19e6a2]/10 px-3.5 py-2.5 text-xs text-[#84fbe0]">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>{statusMsg}</span>
          </div>
        ) : null}

        {errorMsg || loadError ? (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
            {errorMsg ??
              (loadError instanceof Error
                ? loadError.message
                : "Failed to load state")}
          </div>
        ) : null}

        {verified ? (
          <div className="rounded-xl border border-[#19e6a2]/40 bg-[#19e6a2]/12 p-4 space-y-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-[#84fbe0]">
              <CheckCircle2 className="h-4 w-4 text-[#19e6a2]" />
              <span>PoolConfig Verified On-Chain (Devnet)</span>
            </div>
            <p className="font-mono text-[11px] text-[#f4f8fa] break-all">
              {verified.envLine}
            </p>
            <a
              href={getSolscanTxUrl(verified.txSignature, "solana-devnet")}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[#84fbe0] underline"
            >
              View Transaction on Solscan
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        ) : null}
      </GlassPanel>
    </PageContainer>
  );
}
