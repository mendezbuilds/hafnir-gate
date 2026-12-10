import { LAMPORTS_PER_SOL, PublicKey, clusterApiUrl } from "@solana/web3.js";
import { eq } from "drizzle-orm";
import { createPublicClient, formatEther, http } from "viem";
import { arbitrum, base, mainnet, optimism, polygon } from "viem/chains";
import { getDb } from "@/lib/db";
import { walletIdentity } from "@/lib/db/schema";
import { robinhoodChain } from "@/lib/market-engine/providers/robinhood-rpc";
import type { MarketDataSnapshot } from "./market-data";

export interface WalletAssetBalance {
  walletId: string;
  chainFamily: "evm" | "solana";
  chainId: string;
  chainName: string;
  walletProvider: string;
  address: string;
  nativeSymbol: string;
  balanceFormatted: string | null;
  balanceNumeric: number | null;
  usdValue: number | null;
  priceStatus: "live" | "unavailable";
  rpcStatus: "ok" | "unavailable";
  rpcError: string | null;
}

export interface PortfolioSnapshot {
  walletCount: number;
  totalUsdValue: number | null;
  priceStatus: "live" | "unavailable";
  wallets: WalletAssetBalance[];
}

const EVM_CHAINS = {
  "1": { chain: mainnet, name: "Ethereum", symbol: "ETH", alchemySlug: "eth-mainnet" },
  "42161": { chain: arbitrum, name: "Arbitrum One", symbol: "ETH", alchemySlug: "arb-mainnet" },
  "8453": { chain: base, name: "Base", symbol: "ETH", alchemySlug: "base-mainnet" },
  "10": { chain: optimism, name: "Optimism", symbol: "ETH", alchemySlug: "opt-mainnet" },
  "137": { chain: polygon, name: "Polygon", symbol: "POL", alchemySlug: "polygon-mainnet" },
  "4663": { chain: robinhoodChain, name: "Robinhood Chain", symbol: "ETH", alchemySlug: null },
} as const;

type EvmChainKey = keyof typeof EVM_CHAINS;

function resolveEvmRpcUrl(chainId: EvmChainKey): string | undefined {
  if (chainId === "4663") {
    return process.env.ROBINHOOD_RPC_URL?.trim() || undefined;
  }
  const alchemyKey = process.env.ALCHEMY_API_KEY?.trim();
  const slug = EVM_CHAINS[chainId].alchemySlug;
  if (alchemyKey && slug) {
    return `https://${slug}.g.alchemy.com/v2/${alchemyKey}`;
  }
  return undefined;
}

export async function fetchEvmNativeBalance(
  address: string,
  chainId: string,
): Promise<
  | { ok: true; formatted: string; numeric: number }
  | { ok: false; error: string }
> {
  const key = (chainId in EVM_CHAINS ? chainId : "1") as EvmChainKey;
  const cfg = EVM_CHAINS[key];
  const client = createPublicClient({
    chain: cfg.chain,
    transport: http(resolveEvmRpcUrl(key), { timeout: 6000 }),
  });

  try {
    const raw = await client.getBalance({
      address: address as `0x${string}`,
    });
    const formatted = formatEther(raw);
    const numeric = Number(formatted);
    return {
      ok: true,
      formatted: Number.isFinite(numeric) ? numeric.toFixed(4) : formatted,
      numeric: Number.isFinite(numeric) ? numeric : 0,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error ? err.message : `${cfg.name} RPC request failed`,
    };
  }
}

export async function fetchSolanaNativeBalance(
  address: string,
): Promise<
  | { ok: true; formatted: string; numeric: number }
  | { ok: false; error: string }
> {
  let pubkey: PublicKey;
  try {
    pubkey = new PublicKey(address);
  } catch {
    return { ok: false, error: "Invalid Solana address" };
  }

  const configured = process.env.SOLANA_RPC_URL?.trim();
  const endpoints = configured
    ? [configured]
    : [
        "https://solana-rpc.publicnode.com",
        clusterApiUrl("mainnet-beta"),
      ];

  let lastError = "Solana RPC request failed";

  for (const endpoint of endpoints) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getBalance",
          params: [pubkey.toBase58(), { commitment: "confirmed" }],
        }),
        signal: controller.signal,
        cache: "no-store",
      });
      clearTimeout(timeout);

      if (!res.ok) {
        lastError = `Solana RPC HTTP ${res.status}`;
        continue;
      }

      const json = (await res.json()) as {
        result?: { value?: number };
        error?: { message?: string };
      };

      if (json.error || typeof json.result?.value !== "number") {
        lastError = json.error?.message ?? "Invalid Solana RPC response";
        continue;
      }

      const numeric = json.result.value / LAMPORTS_PER_SOL;
      return {
        ok: true,
        formatted: numeric.toFixed(4),
        numeric,
      };
    } catch (err) {
      clearTimeout(timeout);
      lastError =
        err instanceof Error && err.name === "AbortError"
          ? "Solana RPC timed out"
          : err instanceof Error
            ? err.message
            : "Solana RPC unreachable";
    }
  }

  return { ok: false, error: lastError };
}

/**
 * Read-only portfolio aggregation across the user's verified EVM and Solana wallets.
 * Never initiates transactions or requests wallet signatures.
 * Distinguishes genuine 0.0000 balances from RPC failures.
 */
export async function getUserPortfolioSnapshot(
  userId: string,
  marketData: MarketDataSnapshot,
): Promise<PortfolioSnapshot> {
  if (!process.env.DATABASE_URL) {
    return {
      walletCount: 0,
      totalUsdValue: null,
      priceStatus: marketData.status,
      wallets: [],
    };
  }

  const db = getDb();
  const linkedWallets = await db.query.walletIdentity.findMany({
    where: eq(walletIdentity.userId, userId),
  });

  if (linkedWallets.length === 0) {
    return {
      walletCount: 0,
      totalUsdValue: 0,
      priceStatus: marketData.status,
      wallets: [],
    };
  }

  const results = await Promise.all(
    linkedWallets.map(async (wallet): Promise<WalletAssetBalance> => {
      const family = wallet.chainFamily === "solana" ? "solana" : "evm";
      const evmKey = (wallet.chainId in EVM_CHAINS ? wallet.chainId : "1") as EvmChainKey;
      const chainName =
        family === "solana" ? "Solana" : EVM_CHAINS[evmKey].name;
      const nativeSymbol =
        family === "solana" ? "SOL" : EVM_CHAINS[evmKey].symbol;

      const balance =
        family === "solana"
          ? await fetchSolanaNativeBalance(wallet.address)
          : await fetchEvmNativeBalance(wallet.address, wallet.chainId);

      const unitPrice = marketData.nativePricesUsd[nativeSymbol];
      const hasPrice = typeof unitPrice === "number" && unitPrice > 0;
      const usdValue =
        balance.ok && hasPrice ? balance.numeric * unitPrice : null;

      return {
        walletId: wallet.id,
        chainFamily: family,
        chainId: wallet.chainId,
        chainName,
        walletProvider: wallet.walletProvider,
        address: wallet.address,
        nativeSymbol,
        balanceFormatted: balance.ok ? balance.formatted : null,
        balanceNumeric: balance.ok ? balance.numeric : null,
        usdValue,
        priceStatus: hasPrice ? "live" : "unavailable",
        rpcStatus: balance.ok ? "ok" : "unavailable",
        rpcError: balance.ok ? null : balance.error,
      };
    }),
  );

  const anyLiveUsd = results.some((w) => w.usdValue !== null);
  const totalUsdValue = anyLiveUsd
    ? results.reduce((sum, w) => sum + (w.usdValue ?? 0), 0)
    : null;

  return {
    walletCount: results.length,
    totalUsdValue,
    priceStatus: marketData.status,
    wallets: results,
  };
}
