import { PublicKey } from "@solana/web3.js";
import { isAddress } from "viem";
import { rankPoolsForToken, type DexPool } from "@/lib/market-engine";
import type { CatalogNetwork } from "@/lib/services/market-catalog";
import type { PoolQualityStatus, PoolVerificationResult } from "./types";

export function getMinPoolLiquidityThresholdUsd(): number {
  const configured = Number(process.env.MIN_POOL_LIQUIDITY_USD ?? "1000");
  return Number.isFinite(configured) && configured >= 0 ? configured : 1000;
}

function isValidAddressForNetwork(
  network: CatalogNetwork,
  address: string,
): boolean {
  if (!address.trim()) return false;
  if (network === "solana") {
    try {
      new PublicKey(address.trim());
      return true;
    } catch {
      return false;
    }
  }
  return isAddress(address.trim());
}

function addressesEqual(
  network: CatalogNetwork,
  a: string,
  b: string,
): boolean {
  if (network === "solana") return a.trim() === b.trim();
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Evaluates and ranks discovered DEX pools for a token, validating pool addresses,
 * base/quote identity, liquidity thresholds, and activity.
 */
export function verifyPoolsForAsset(
  network: CatalogNetwork,
  tokenAddress: string,
  pools: DexPool[],
): PoolVerificationResult[] {
  const now = Date.now();
  const minLiquidity = getMinPoolLiquidityThresholdUsd();
  const ranked = rankPoolsForToken(pools, tokenAddress);

  return ranked.map((pool): PoolVerificationResult => {
    const validPoolAddr = isValidAddressForNetwork(network, pool.poolAddress);
    const matchesBaseOrQuote =
      addressesEqual(network, pool.baseAsset.address, tokenAddress) ||
      addressesEqual(network, pool.quoteAsset.address, tokenAddress);

    let qualityStatus: PoolQualityStatus = "valid";
    let reason: string | null = null;

    const isDirectOnChainPool = pool.provider.includes("RPC");

    if (!validPoolAddr) {
      qualityStatus = "invalid";
      reason = "Malformed liquidity pool address.";
    } else if (!matchesBaseOrQuote) {
      qualityStatus = "invalid";
      reason = "Pool does not match target token mint/contract.";
    } else if (pool.liquidityUsd === null) {
      qualityStatus = "unverified";
      reason = isDirectOnChainPool
        ? "Pool initialized on-chain; market data temporarily unavailable to value ETH/USD liquidity."
        : "Pool liquidity figures unavailable from provider.";
    } else if (pool.liquidityUsd < minLiquidity) {
      qualityStatus = "insufficient_liquidity";
      reason = `Pool liquidity ($${pool.liquidityUsd.toFixed(0)}) is below $${minLiquidity} threshold.`;
    } else if (!isDirectOnChainPool && (pool.volume24hUsd ?? 0) <= 0) {
      qualityStatus = "inactive";
      reason = "No 24h swap volume observed in this pool.";
    } else if (isDirectOnChainPool && pool.volume24hUsd === null) {
      qualityStatus = "valid";
      reason =
        "Pool initialized and liquidity verified on-chain; external 24h volume indexing pending.";
    }

    return {
      poolAddress: pool.poolAddress,
      dexId: pool.dexId,
      baseSymbol: pool.baseAsset.symbol,
      quoteSymbol: pool.quoteAsset.symbol,
      baseQuoteValid: matchesBaseOrQuote,
      qualityStatus,
      liquidityUsd: pool.liquidityUsd,
      volume24hUsd: pool.volume24hUsd,
      providerSource: pool.provider,
      reason,
      verifiedAt: now,
    };
  });
}
