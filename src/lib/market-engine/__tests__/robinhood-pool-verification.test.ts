import { describe, expect, it } from "vitest";
import { getAddress } from "viem";
import {
  computeUniswapV3PriceEthFromSqrtPriceX96,
  ROBINHOOD_UNISWAP_V3_CORE,
} from "../providers/robinhood-rpc";
import { verifyPoolsForAsset } from "@/lib/services/verification/pool-verifier";
import type { DexPool } from "../types";

const TOKEN = getAddress("0x1234567890123456789012345678901234567890");
const POOL = getAddress("0xabcdefabcdefabcdefabcdefabcdefabcdefabcd");

describe("Robinhood Chain on-chain pool pricing & verification", () => {
  it("computes exact ETH price from Uniswap v3 sqrtPriceX96 when token0 == token", () => {
    // sqrtPriceX96 = 2^96 -> rawPrice1Per0 = 1 -> 1 token = 1 WETH
    const q96 = BigInt(2) ** BigInt(96);
    const priceEth = computeUniswapV3PriceEthFromSqrtPriceX96({
      sqrtPriceX96: q96,
      tokenAddress: TOKEN,
      wethAddress: ROBINHOOD_UNISWAP_V3_CORE.weth9,
      token0: TOKEN,
      tokenDecimals: 18,
    });
    expect(priceEth).toBeCloseTo(1, 6);
  });

  it("marks newly initialized Robinhood RPC pools with verified liquidity as valid even when 24h volume is null", () => {
    const rpcPool: DexPool = {
      network: "robinhood",
      poolAddress: POOL,
      dexId: "uniswap_v3",
      baseAsset: {
        address: TOKEN,
        name: "Hafnir Test",
        symbol: "HTST",
        decimals: 18,
      },
      quoteAsset: {
        address: ROBINHOOD_UNISWAP_V3_CORE.weth9,
        name: "Wrapped Ether",
        symbol: "WETH",
        decimals: 18,
      },
      priceUsd: 0.002,
      liquidityUsd: 2500,
      volume24hUsd: null,
      priceChangePct: null,
      reserveBase: 100000,
      reserveQuote: 1,
      createdAt: null,
      provider: "Robinhood Chain RPC (Uniswap v3)",
    };

    const verified = verifyPoolsForAsset("robinhood", TOKEN, [rpcPool]);
    expect(verified).toHaveLength(1);
    expect(verified[0].qualityStatus).toBe("valid");
    expect(verified[0].reason).toContain("Pool initialized and liquidity verified");
  });

  it("distinguishes insufficient liquidity and unavailable ETH/USD valuation", () => {
    const lowLiqPool: DexPool = {
      network: "robinhood",
      poolAddress: POOL,
      dexId: "uniswap_v3",
      baseAsset: { address: TOKEN, name: "Low", symbol: "LOW", decimals: 18 },
      quoteAsset: {
        address: ROBINHOOD_UNISWAP_V3_CORE.weth9,
        name: "WETH",
        symbol: "WETH",
        decimals: 18,
      },
      priceUsd: 0.001,
      liquidityUsd: 120,
      volume24hUsd: null,
      priceChangePct: null,
      reserveBase: 100000,
      reserveQuote: 1,
      createdAt: null,
      provider: "Robinhood Chain RPC (Uniswap v3)",
    };

    const unvaluedPool: DexPool = {
      ...lowLiqPool,
      priceUsd: null,
      liquidityUsd: null,
    };

    expect(verifyPoolsForAsset("robinhood", TOKEN, [lowLiqPool])[0].qualityStatus).toBe(
      "insufficient_liquidity",
    );
    const unverifiedRes = verifyPoolsForAsset("robinhood", TOKEN, [unvaluedPool])[0];
    expect(unverifiedRes.qualityStatus).toBe("unverified");
    expect(unverifiedRes.reason).toContain("market data temporarily unavailable");
  });
});
