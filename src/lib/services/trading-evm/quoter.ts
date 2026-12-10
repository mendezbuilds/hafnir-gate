import { and, eq } from "drizzle-orm";
import {
  getAddress,
  isAddress,
  zeroAddress,
  type Address,
  type PublicClient,
} from "viem";
import { getDb } from "@/lib/db";
import { marketAsset, marketPool } from "@/lib/db/schema";
import {
  UNISWAP_V3_FACTORY_ABI,
  UNISWAP_V3_POOL_ABI,
  UNISWAP_V3_QUOTER_V2_ABI,
} from "./abi";
import { createRobinhoodPublicClient } from "./config";
import {
  BPS_DENOMINATOR,
  HAFNIR_EVM_FEE_BPS,
  ROBINHOOD_CHAIN_ID,
  ROBINHOOD_UNISWAP_V3_ADDRESSES,
  UNISWAP_V3_FEE_TIERS,
  type EvmTradeQuoteRequest,
  type EvmTradeQuoteResult,
  type UniswapV3FeeTier,
} from "./types";

const Q192 = BigInt(1) << BigInt(192);
const IMPACT_SCALE = BigInt("1000000000000000000"); // 1e18
const ROUTER_GAS_OVERHEAD = BigInt(65_000);

function isValidFeeTier(val: number): val is UniswapV3FeeTier {
  return (UNISWAP_V3_FEE_TIERS as readonly number[]).includes(val);
}

/**
 * Computes exact price impact percentage comparing QuoterV2 net execution output
 * against the pool's pre-trade spot price from `slot0.sqrtPriceX96`.
 */
export function computeUniswapV3PriceImpactPct(params: {
  sqrtPriceX96Before: bigint;
  tokenIn: Address;
  token0: Address;
  netAmountIn: bigint;
  amountOut: bigint;
}): number | null {
  const { sqrtPriceX96Before, tokenIn, token0, netAmountIn, amountOut } = params;
  if (
    sqrtPriceX96Before <= BigInt(0) ||
    netAmountIn <= BigInt(0) ||
    amountOut <= BigInt(0)
  ) {
    return null;
  }

  const sqrtSquared = sqrtPriceX96Before * sqrtPriceX96Before;
  const spot1Per0Scaled = (sqrtSquared * IMPACT_SCALE) / Q192;
  if (spot1Per0Scaled <= BigInt(0)) return null;

  const isToken0In = tokenIn.toLowerCase() === token0.toLowerCase();
  const expectedAtSpot = isToken0In
    ? (netAmountIn * spot1Per0Scaled) / IMPACT_SCALE
    : (netAmountIn * IMPACT_SCALE) / spot1Per0Scaled;

  if (expectedAtSpot <= BigInt(0)) return null;
  if (amountOut >= expectedAtSpot) return 0;

  const diffBps = ((expectedAtSpot - amountOut) * BigInt(10_000)) / expectedAtSpot;
  const pct = Number(diffBps) / 100;
  return Math.min(100, Math.max(0, Number(pct.toFixed(4))));
}

/**
 * Looks up known Robinhood Chain Uniswap v3 fee tiers from `marketPool` first
 * so the most likely active pool is prioritized during discovery.
 */
async function getCatalogPreferredFeeTiers(
  tokenAddress: Address,
): Promise<UniswapV3FeeTier[]> {
  try {
    const db = getDb();
    const asset = await db.query.marketAsset.findFirst({
      where: and(
        eq(marketAsset.network, "robinhood"),
        eq(marketAsset.addressNormalized, tokenAddress.toLowerCase()),
      ),
    });
    if (!asset) return [];

    const pools = await db.query.marketPool.findMany({
      where: and(
        eq(marketPool.network, "robinhood"),
        eq(marketPool.baseAssetId, asset.id),
      ),
    });

    const tiers: UniswapV3FeeTier[] = [];
    for (const p of pools) {
      if (
        p.quoteAddress.toLowerCase() ===
          ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9.toLowerCase() &&
        typeof p.feeTierBps === "number"
      ) {
        const feeTier = p.feeTierBps * 100;
        if (isValidFeeTier(feeTier) && !tiers.includes(feeTier)) {
          tiers.push(feeTier);
        }
      }
    }
    return tiers;
  } catch {
    return [];
  }
}

/**
 * Fetches an authoritative server-side swap quote for Robinhood Chain (Chain ID 4663)
 * using Uniswap v3 Factory + Pool + QuoterV2 and exact 1% HAFNIR fee arithmetic.
 */
export async function fetchRobinhoodTradeQuote(
  input: EvmTradeQuoteRequest,
  clientOverride?: PublicClient,
): Promise<
  { ok: true; data: EvmTradeQuoteResult } | { ok: false; error: string }
> {
  if (input.network !== "robinhood") {
    return {
      ok: false,
      error: "Only Robinhood Chain (4663) is supported by EVM quoter.",
    };
  }

  if (!isAddress(input.tokenAddress)) {
    return { ok: false, error: "Invalid EVM token address." };
  }

  const tokenAddress = getAddress(input.tokenAddress);
  if (
    tokenAddress === zeroAddress ||
    tokenAddress === ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9
  ) {
    return {
      ok: false,
      error: "Token address cannot be the zero address or WETH9.",
    };
  }

  let amountInBase: bigint;
  try {
    amountInBase = BigInt(input.amountBaseUnits);
    if (amountInBase <= BigInt(0)) {
      return { ok: false, error: "Trade amount must be positive." };
    }
  } catch {
    return { ok: false, error: "Invalid integer trade amount." };
  }

  const client = clientOverride ?? createRobinhoodPublicClient();

  let chainId: number;
  try {
    chainId = await client.getChainId();
  } catch (err) {
    return {
      ok: false,
      error: `Unable to reach Robinhood Chain RPC: ${
        err instanceof Error ? err.message : "RPC error"
      }`,
    };
  }

  if (chainId !== ROBINHOOD_CHAIN_ID) {
    return {
      ok: false,
      error: `Unexpected EVM chain ID ${chainId}; expected Robinhood Chain (${ROBINHOOD_CHAIN_ID}).`,
    };
  }

  const bytecode = await client.getBytecode({ address: tokenAddress });
  if (!bytecode || bytecode === "0x") {
    return {
      ok: false,
      error: `Token ${tokenAddress} has no deployed contract bytecode on Robinhood Chain.`,
    };
  }

  // Buy deducts 1% fee from gross ETH before swapping net ETH -> Token
  let buyFeeEth = BigInt(0);
  let netSwapInput = amountInBase;
  if (input.direction === "buy") {
    buyFeeEth =
      (amountInBase * BigInt(HAFNIR_EVM_FEE_BPS)) / BigInt(BPS_DENOMINATOR);
    if (buyFeeEth <= BigInt(0)) {
      return {
        ok: false,
        error: "Input ETH amount is too small; 1% HAFNIR fee rounds to zero.",
      };
    }
    netSwapInput = amountInBase - buyFeeEth;
  }

  // Order candidate fee tiers: explicit > marketPool catalog > default tiers
  let candidateTiers: UniswapV3FeeTier[];
  if (input.feeTier !== undefined) {
    candidateTiers = [input.feeTier];
  } else {
    const preferred = await getCatalogPreferredFeeTiers(tokenAddress);
    candidateTiers = [
      ...preferred,
      ...UNISWAP_V3_FEE_TIERS.filter((t) => !preferred.includes(t)),
    ];
  }

  const tokenIn =
    input.direction === "buy"
      ? ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9
      : tokenAddress;
  const tokenOut =
    input.direction === "buy"
      ? tokenAddress
      : ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9;

  interface CandidateQuote {
    feeTier: UniswapV3FeeTier;
    poolAddress: Address;
    expectedOutputAmount: bigint;
    minOutputAmount: bigint;
    feeAmountEth: bigint;
    priceImpactPct: number | null;
    gasEstimate: bigint;
  }

  const validCandidates: CandidateQuote[] = [];

  for (const feeTier of candidateTiers) {
    let poolAddress: Address;
    try {
      const rawPool = await client.readContract({
        address: ROBINHOOD_UNISWAP_V3_ADDRESSES.factory,
        abi: UNISWAP_V3_FACTORY_ABI,
        functionName: "getPool",
        args: [tokenAddress, ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9, feeTier],
      });
      poolAddress = getAddress(rawPool);
    } catch {
      continue;
    }

    if (poolAddress === zeroAddress) {
      continue;
    }

    try {
      const [slot0, liquidity, token0, quoteSim] = await Promise.all([
        client.readContract({
          address: poolAddress,
          abi: UNISWAP_V3_POOL_ABI,
          functionName: "slot0",
        }),
        client.readContract({
          address: poolAddress,
          abi: UNISWAP_V3_POOL_ABI,
          functionName: "liquidity",
        }),
        client.readContract({
          address: poolAddress,
          abi: UNISWAP_V3_POOL_ABI,
          functionName: "token0",
        }),
        client.simulateContract({
          address: ROBINHOOD_UNISWAP_V3_ADDRESSES.quoterV2,
          abi: UNISWAP_V3_QUOTER_V2_ABI,
          functionName: "quoteExactInputSingle",
          args: [
            {
              tokenIn,
              tokenOut,
              amountIn: netSwapInput,
              fee: feeTier,
              sqrtPriceLimitX96: BigInt(0),
            },
          ],
        }),
      ]);

      if (liquidity <= BigInt(0)) {
        continue;
      }

      const [quotedOut, , , gasEstimate] = quoteSim.result;
      if (quotedOut <= BigInt(0)) {
        continue;
      }

      let expectedOutputAmount: bigint;
      let feeAmountEth: bigint;
      if (input.direction === "buy") {
        expectedOutputAmount = quotedOut;
        feeAmountEth = buyFeeEth;
      } else {
        feeAmountEth =
          (quotedOut * BigInt(HAFNIR_EVM_FEE_BPS)) / BigInt(BPS_DENOMINATOR);
        if (feeAmountEth <= BigInt(0)) {
          continue;
        }
        expectedOutputAmount = quotedOut - feeAmountEth;
      }

      const minOutputAmount =
        (expectedOutputAmount * BigInt(BPS_DENOMINATOR - input.slippageBps)) /
        BigInt(BPS_DENOMINATOR);

      if (expectedOutputAmount <= BigInt(0) || minOutputAmount <= BigInt(0)) {
        continue;
      }

      const priceImpactPct = computeUniswapV3PriceImpactPct({
        sqrtPriceX96Before: slot0[0],
        tokenIn,
        token0: getAddress(token0),
        netAmountIn: netSwapInput,
        amountOut: quotedOut,
      });

      validCandidates.push({
        feeTier,
        poolAddress,
        expectedOutputAmount,
        minOutputAmount,
        feeAmountEth,
        priceImpactPct,
        gasEstimate,
      });
    } catch {
      // Pool uninitialized, illiquid for requested size, or QuoterV2 reverted
      continue;
    }
  }

  if (validCandidates.length === 0) {
    return {
      ok: false,
      error:
        "No liquid Uniswap v3 pool found for this token/WETH9 pair on Robinhood Chain.",
    };
  }

  // Select best executable quote (highest expected net output)
  validCandidates.sort((a, b) =>
    b.expectedOutputAmount > a.expectedOutputAmount
      ? 1
      : b.expectedOutputAmount < a.expectedOutputAmount
        ? -1
        : 0,
  );
  const best = validCandidates[0]!;

  const estimatedGasUnits = best.gasEstimate + ROUTER_GAS_OVERHEAD;
  let gasPrice = BigInt(0);
  try {
    gasPrice = await client.getGasPrice();
  } catch {
    gasPrice = BigInt(0);
  }
  const estimatedNetworkFeeWei = estimatedGasUnits * gasPrice;

  return {
    ok: true,
    data: {
      network: "robinhood",
      chainId: ROBINHOOD_CHAIN_ID,
      venue: "uniswap_v3",
      direction: input.direction,
      tokenAddress,
      poolAddress: best.poolAddress,
      feeTier: best.feeTier,
      inputToken: input.direction === "buy" ? "ETH" : tokenAddress,
      outputToken: input.direction === "buy" ? tokenAddress : "ETH",
      grossInputAmount: amountInBase.toString(),
      netSwapInputAmount: netSwapInput.toString(),
      expectedOutputAmount: best.expectedOutputAmount.toString(),
      minOutputAmount: best.minOutputAmount.toString(),
      hafnirFeeBps: HAFNIR_EVM_FEE_BPS,
      hafnirFeeAmountEth: best.feeAmountEth.toString(),
      feeAsset: "ETH",
      slippageBps: input.slippageBps,
      priceImpactPct: best.priceImpactPct,
      estimatedGasUnits: estimatedGasUnits.toString(),
      estimatedNetworkFeeWei: estimatedNetworkFeeWei.toString(),
      quotedAt: Date.now(),
    },
  };
}
