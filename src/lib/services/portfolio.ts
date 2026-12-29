import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { and, eq, inArray } from "drizzle-orm";
import { createPublicClient, fallback, formatEther, http } from "viem";
import { arbitrum, base, mainnet, optimism, polygon } from "viem/chains";
import { getDb } from "@/lib/db";
import { marketAsset, walletIdentity } from "@/lib/db/schema";
import { robinhoodChain } from "@/lib/market-engine/providers/robinhood-rpc";
import {
  NETWORK_REGISTRY,
  ROBINHOOD_MAINNET_CHAIN_ID,
  resolveNetworkByWalletChainId,
  type NetworkId,
} from "@/lib/networks/registry";
import {
  resolveServerFallbackRpcUrl,
  resolveServerRpcEndpoints,
  resolveServerRpcUrl,
} from "@/lib/networks/rpc";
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

export interface SolanaTokenHolding {
  walletAddress: string;
  mint: string;
  symbol: string;
  name: string;
  logoUrl: string | null;
  decimals: number;
  balanceFormatted: string;
  balanceNumeric: number;
  priceUsd: number | null;
  usdValue: number | null;
}

export interface PortfolioSnapshot {
  walletCount: number;
  totalUsdValue: number | null;
  priceStatus: "live" | "unavailable";
  wallets: WalletAssetBalance[];
  tokenHoldings?: SolanaTokenHolding[];
}

const EVM_CHAINS = {
  "1": { chain: mainnet, name: "Ethereum", symbol: "ETH", alchemySlug: "eth-mainnet" },
  "42161": { chain: arbitrum, name: "Arbitrum One", symbol: "ETH", alchemySlug: "arb-mainnet" },
  "8453": { chain: base, name: "Base", symbol: "ETH", alchemySlug: "base-mainnet" },
  "10": { chain: optimism, name: "Optimism", symbol: "ETH", alchemySlug: "opt-mainnet" },
  "137": { chain: polygon, name: "Polygon", symbol: "POL", alchemySlug: "polygon-mainnet" },
  [String(ROBINHOOD_MAINNET_CHAIN_ID)]: {
    chain: robinhoodChain,
    name: NETWORK_REGISTRY.robinhood.displayName,
    symbol: NETWORK_REGISTRY.robinhood.nativeSymbol,
    alchemySlug: null,
  },
} as const;

type EvmChainKey = keyof typeof EVM_CHAINS;

function isSupportedPortfolioEvmChainId(
  chainId: string | null | undefined,
): chainId is Extract<EvmChainKey, string> {
  return (
    typeof chainId === "string" &&
    Object.prototype.hasOwnProperty.call(EVM_CHAINS, chainId.trim())
  );
}

function resolveEvmRpcUrl(chainId: EvmChainKey): string | undefined {
  if (chainId === String(ROBINHOOD_MAINNET_CHAIN_ID)) {
    return resolveServerRpcUrl("robinhood") ?? undefined;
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
  chainId: string | null | undefined,
): Promise<
  | { ok: true; formatted: string; numeric: number }
  | { ok: false; error: string }
> {
  const normalizedChainId = typeof chainId === "string" ? chainId.trim() : "";
  if (!isSupportedPortfolioEvmChainId(normalizedChainId)) {
    return {
      ok: false,
      error: `Unsupported or missing EVM chain ID: "${normalizedChainId}".`,
    };
  }
  const cfg = EVM_CHAINS[normalizedChainId];
  const primaryUrl = resolveEvmRpcUrl(normalizedChainId);
  const fallbackUrl =
    normalizedChainId === String(ROBINHOOD_MAINNET_CHAIN_ID)
      ? resolveServerFallbackRpcUrl("robinhood")
      : null;
  const transport = fallbackUrl
    ? fallback([
        http(primaryUrl, { timeout: 6000 }),
        http(fallbackUrl, { timeout: 6000 }),
      ])
    : http(primaryUrl, { timeout: 6000 });

  const client = createPublicClient({
    chain: cfg.chain,
    transport,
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
  networkId: NetworkId = "solana",
): Promise<
  | { ok: true; formatted: string; numeric: number }
  | { ok: false; error: string }
> {
  if (networkId !== "solana" && networkId !== "solana-devnet") {
    return {
      ok: false,
      error: `Unsupported Solana network: "${String(networkId)}".`,
    };
  }
  let pubkey: PublicKey;
  try {
    pubkey = new PublicKey(address);
  } catch {
    return { ok: false, error: "Invalid Solana address" };
  }

  const endpoints = resolveServerRpcEndpoints(networkId);
  if (endpoints.length === 0) {
    return { ok: false, error: `No RPC endpoint configured for ${networkId}.` };
  }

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

const SPL_TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

interface RawTokenAccountItem {
  account?: {
    data?: {
      parsed?: {
        info?: {
          mint?: string;
          tokenAmount?: {
            uiAmount?: number | null;
            uiAmountString?: string;
            decimals?: number;
          };
        };
      };
    };
  };
}

export async function fetchSolanaTokenHoldings(
  address: string,
): Promise<
  | {
      ok: true;
      holdings: Array<{
        walletAddress: string;
        mint: string;
        decimals: number;
        balanceNumeric: number;
        balanceFormatted: string;
      }>;
    }
  | { ok: false; error: string }
> {
  let pubkey: PublicKey;
  try {
    pubkey = new PublicKey(address);
  } catch {
    return { ok: false, error: "Invalid Solana address" };
  }

  const endpoints = resolveServerRpcEndpoints("solana");
  if (endpoints.length === 0) {
    return { ok: false, error: "No RPC endpoint configured for solana." };
  }

  let lastError = "Solana token RPC request failed";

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
          method: "getTokenAccountsByOwner",
          params: [
            pubkey.toBase58(),
            { programId: SPL_TOKEN_PROGRAM_ID },
            { encoding: "jsonParsed", commitment: "confirmed" },
          ],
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
        result?: { value?: RawTokenAccountItem[] };
        error?: { message?: string };
      };

      if (json.error || !Array.isArray(json.result?.value)) {
        lastError = json.error?.message ?? "Invalid Solana token RPC response";
        continue;
      }

      const byMint = new Map<
        string,
        { decimals: number; balanceNumeric: number }
      >();
      for (const item of json.result.value) {
        const info = item.account?.data?.parsed?.info;
        const mint = info?.mint;
        const uiAmount = info?.tokenAmount?.uiAmount;
        const decimals = info?.tokenAmount?.decimals ?? 0;
        if (
          typeof mint === "string" &&
          typeof uiAmount === "number" &&
          Number.isFinite(uiAmount) &&
          uiAmount > 0
        ) {
          const prev = byMint.get(mint);
          byMint.set(mint, {
            decimals,
            balanceNumeric: (prev?.balanceNumeric ?? 0) + uiAmount,
          });
        }
      }

      const holdings = Array.from(byMint.entries()).map(([mint, v]) => ({
        walletAddress: pubkey.toBase58(),
        mint,
        decimals: v.decimals,
        balanceNumeric: v.balanceNumeric,
        balanceFormatted: v.balanceNumeric.toLocaleString("en-US", {
          maximumFractionDigits: Math.min(6, Math.max(2, v.decimals)),
        }),
      }));

      return { ok: true, holdings };
    } catch (err) {
      clearTimeout(timeout);
      lastError =
        err instanceof Error && err.name === "AbortError"
          ? "Solana token RPC timed out"
          : err instanceof Error
            ? err.message
            : "Solana token RPC unreachable";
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
      tokenHoldings: [],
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
      tokenHoldings: [],
    };
  }

  const results = await Promise.all(
    linkedWallets.map(async (wallet): Promise<WalletAssetBalance> => {
      const family = wallet.chainFamily === "solana" ? "solana" : "evm";
      const normalizedChainId = wallet.chainId?.trim() ?? "";

      if (family === "solana") {
        const solNetwork = resolveNetworkByWalletChainId(
          "solana",
          normalizedChainId,
        );
        if (!solNetwork) {
          return {
            walletId: wallet.id,
            chainFamily: "solana",
            chainId: normalizedChainId,
            chainName: normalizedChainId
              ? `Unsupported Solana (${normalizedChainId})`
              : "Unsupported Solana",
            walletProvider: wallet.walletProvider,
            address: wallet.address,
            nativeSymbol: "SOL",
            balanceFormatted: null,
            balanceNumeric: null,
            usdValue: null,
            priceStatus: "unavailable",
            rpcStatus: "unavailable",
            rpcError: `Unsupported or missing Solana chain ID: "${normalizedChainId}".`,
          };
        }

        const balance = await fetchSolanaNativeBalance(
          wallet.address,
          solNetwork.id,
        );
        // Never apply Mainnet USD valuation to Devnet balances.
        const isProdSol = solNetwork.environment === "production";
        const unitPrice = isProdSol ? marketData.nativePricesUsd.SOL : undefined;
        const hasPrice =
          isProdSol && typeof unitPrice === "number" && unitPrice > 0;
        const usdValue =
          balance.ok && hasPrice ? balance.numeric * unitPrice : null;

        return {
          walletId: wallet.id,
          chainFamily: "solana",
          chainId: normalizedChainId,
          chainName: solNetwork.displayName,
          walletProvider: wallet.walletProvider,
          address: wallet.address,
          nativeSymbol: solNetwork.nativeSymbol,
          balanceFormatted: balance.ok ? balance.formatted : null,
          balanceNumeric: balance.ok ? balance.numeric : null,
          usdValue,
          priceStatus: hasPrice ? "live" : "unavailable",
          rpcStatus: balance.ok ? "ok" : "unavailable",
          rpcError: balance.ok ? null : balance.error,
        };
      }

      if (!isSupportedPortfolioEvmChainId(normalizedChainId)) {
        return {
          walletId: wallet.id,
          chainFamily: "evm",
          chainId: normalizedChainId,
          chainName: normalizedChainId
            ? `Unsupported EVM (${normalizedChainId})`
            : "Unsupported EVM",
          walletProvider: wallet.walletProvider,
          address: wallet.address,
          nativeSymbol: "ETH",
          balanceFormatted: null,
          balanceNumeric: null,
          usdValue: null,
          priceStatus: "unavailable",
          rpcStatus: "unavailable",
          rpcError: `Unsupported or missing EVM chain ID: "${normalizedChainId}".`,
        };
      }

      const evmCfg = EVM_CHAINS[normalizedChainId];
      const balance = await fetchEvmNativeBalance(
        wallet.address,
        normalizedChainId,
      );
      const unitPrice = marketData.nativePricesUsd[evmCfg.symbol];
      const hasPrice = typeof unitPrice === "number" && unitPrice > 0;
      const usdValue =
        balance.ok && hasPrice ? balance.numeric * unitPrice : null;

      return {
        walletId: wallet.id,
        chainFamily: "evm",
        chainId: normalizedChainId,
        chainName: evmCfg.name,
        walletProvider: wallet.walletProvider,
        address: wallet.address,
        nativeSymbol: evmCfg.symbol,
        balanceFormatted: balance.ok ? balance.formatted : null,
        balanceNumeric: balance.ok ? balance.numeric : null,
        usdValue,
        priceStatus: hasPrice ? "live" : "unavailable",
        rpcStatus: balance.ok ? "ok" : "unavailable",
        rpcError: balance.ok ? null : balance.error,
      };
    }),
  );

  // Fetch non-zero Solana SPL token holdings ONLY for Mainnet Solana wallets
  const solanaWallets = linkedWallets.filter(
    (w) =>
      w.chainFamily === "solana" &&
      resolveNetworkByWalletChainId("solana", w.chainId)?.id === "solana",
  );
  const rawTokenResults = await Promise.all(
    solanaWallets.map((w) => fetchSolanaTokenHoldings(w.address)),
  );
  const rawHoldings = rawTokenResults.flatMap((r) =>
    r.ok ? r.holdings : [],
  );

  let tokenHoldings: SolanaTokenHolding[] = [];
  if (rawHoldings.length > 0) {
    const mints = Array.from(new Set(rawHoldings.map((h) => h.mint)));
    let catalogRows: Array<{
      addressNormalized: string;
      symbol: string;
      name: string;
      logoUrl: string | null;
      priceUsd: number | null;
    }> = [];
    try {
      if (typeof db.select === "function") {
        catalogRows = await db
          .select({
            addressNormalized: marketAsset.addressNormalized,
            symbol: marketAsset.symbol,
            name: marketAsset.name,
            logoUrl: marketAsset.logoUrl,
            priceUsd: marketAsset.priceUsd,
          })
          .from(marketAsset)
          .where(
            and(
              eq(marketAsset.network, "solana"),
              inArray(marketAsset.addressNormalized, mints),
            ),
          );
      }
    } catch {
      catalogRows = [];
    }

    const catalogByMint = new Map(
      catalogRows.map((row) => [row.addressNormalized, row]),
    );

    tokenHoldings = rawHoldings
      .map((h): SolanaTokenHolding => {
        const meta = catalogByMint.get(h.mint);
        const priceUsd =
          typeof meta?.priceUsd === "number" &&
          Number.isFinite(meta.priceUsd) &&
          meta.priceUsd > 0
            ? meta.priceUsd
            : null;
        return {
          walletAddress: h.walletAddress,
          mint: h.mint,
          symbol: meta?.symbol ?? `${h.mint.slice(0, 4)}…${h.mint.slice(-4)}`,
          name: meta?.name ?? "Solana SPL Token",
          logoUrl: meta?.logoUrl ?? null,
          decimals: h.decimals,
          balanceFormatted: h.balanceFormatted,
          balanceNumeric: h.balanceNumeric,
          priceUsd,
          usdValue: priceUsd !== null ? h.balanceNumeric * priceUsd : null,
        };
      })
      .sort((a, b) => (b.usdValue ?? 0) - (a.usdValue ?? 0));
  }

  const anyLiveUsd =
    results.some((w) => w.usdValue !== null) ||
    tokenHoldings.some((t) => t.usdValue !== null);
  const totalUsdValue = anyLiveUsd
    ? results.reduce((sum, w) => sum + (w.usdValue ?? 0), 0) +
      tokenHoldings.reduce((sum, t) => sum + (t.usdValue ?? 0), 0)
    : null;

  return {
    walletCount: results.length,
    totalUsdValue,
    priceStatus: marketData.status,
    wallets: results,
    tokenHoldings,
  };
}
