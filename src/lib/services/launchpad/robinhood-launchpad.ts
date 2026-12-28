import { randomUUID } from "node:crypto";
import {
  createPublicClient,
  encodeAbiParameters,
  encodeDeployData,
  encodeFunctionData,
  formatEther,
  getAddress,
  getContractAddress,
  http,
  isAddress,
  parseAbi,
  parseEventLogs,
  parseUnits,
  zeroAddress,
  type Address,
  type PublicClient,
} from "viem";
import { and, desc, eq, gte, inArray, ne } from "drizzle-orm";
import { requireTokenCreationCapability } from "@/lib/auth/authorization";
import {
  PLATFORM_ACTIVITY_EVENTS,
  recordIdempotentPlatformActivity,
} from "@/lib/services/activity";
import { getDb } from "@/lib/db";
import { nativeTokenLaunch, platformFeeLedger } from "@/lib/db/schema";
import {
  computeAssetUsdFixedPoint,
  parseDecimalPriceToScaledBigInt,
} from "@/lib/services/fee-ledger";
import {
  upsertMarketAsset,
  upsertMarketPool,
} from "@/lib/services/market-catalog";
import { robinhoodRpcAdapter } from "@/lib/market-engine";
import { getMarketDataSnapshot } from "@/lib/services/market-data";
import { HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI } from "@/lib/services/trading-evm/abi";
import {
  resolveRobinhoodFeeRouterAddress,
  verifyFeeRouterOnChain,
} from "@/lib/services/trading-evm/config";
import { HAFNIR_EVM_FEE_BPS } from "@/lib/services/trading-evm/types";
import { verifyAndAssessAsset } from "@/lib/services/verification";
import { requireOwnedWallet } from "@/lib/wallet/service";
import {
  confirmRobinhoodBondingLaunch,
  prepareRobinhoodBondingLaunch,
} from "./robinhood-bonding";
import {
  FIXED_SUPPLY_ERC20_ABI,
  FIXED_SUPPLY_ERC20_BYTECODE,
  matchesFixedSupplyErc20RuntimeBytecode,
} from "./erc20-artifact";
import type {
  ConfirmLaunchInput,
  EvmLaunchTransactionStep,
  NativeLaunchRecord,
  PrepareLaunchInput,
  PreparedLaunchResponse,
} from "./types";

import {
  NETWORK_REGISTRY,
  ROBINHOOD_MAINNET_CHAIN_ID,
  ROBINHOOD_UNISWAP_V3_ADDRESSES,
} from "@/lib/networks/registry";

export const ROBINHOOD_CHAIN_ID = ROBINHOOD_MAINNET_CHAIN_ID;
export const ROBINHOOD_RPC_URL =
  process.env.ROBINHOOD_RPC_URL?.trim() ||
  NETWORK_REGISTRY.robinhood.defaultRpcUrl!;

export const ROBINHOOD_CREATION_FEE_USD = "1.00";
export const FEE_PRICE_TOLERANCE_BPS = 500; // 5% price tolerance
const MAX_ETH_PRICE_AGE_MS = 5 * 60 * 1000; // 5 minutes
const MAX_ETH_PRICE_FUTURE_SKEW_MS = 120_000; // 2 minutes
const USD_SCALE_FACTOR = BigInt(100_000_000); // 1e8
const WEI_PER_ETH = BigInt("1000000000000000000"); // 1e18
const DUPLICATE_PREPARE_WINDOW_MS = 2 * 60 * 1000;

// Verified Uniswap v3 deployments on Robinhood Chain Mainnet (Chain ID 4663)
export const ROBINHOOD_UNISWAP_V3 = {
  factory: ROBINHOOD_UNISWAP_V3_ADDRESSES.factory.toLowerCase() as Address,
  positionManager: ROBINHOOD_UNISWAP_V3_ADDRESSES.positionManager.toLowerCase() as Address,
  swapRouter02: ROBINHOOD_UNISWAP_V3_ADDRESSES.swapRouter02.toLowerCase() as Address,
  weth9: ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9,
  defaultFeeTier: 3000,
  tickLower: -887220,
  tickUpper: 887220,
} as const;

const POSITION_MANAGER_ABI = parseAbi([
  "function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96) payable returns (address pool)",
  "function mint((address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address recipient, uint256 deadline)) payable returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)",
  "function refundETH() payable",
  "function multicall(bytes[] data) payable returns (bytes[] results)",
]);

const UNISWAP_V3_FACTORY_ABI = parseAbi([
  "function getPool(address tokenA, address tokenB, uint24 fee) view returns (address pool)",
]);

const UNISWAP_V3_POOL_VERIFY_ABI = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
  "function liquidity() view returns (uint128)",
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
]);

export function integerSqrt(value: bigint): bigint {
  if (value < BigInt(0)) throw new Error("Square root of negative number");
  if (value < BigInt(2)) return value;
  let x = value;
  let y = (x + BigInt(1)) >> BigInt(1);
  while (y < x) {
    x = y;
    y = (x + value / x) >> BigInt(1);
  }
  return x;
}

export function computeSqrtPriceX96(
  amount0: bigint,
  amount1: bigint,
): bigint {
  if (amount0 <= BigInt(0) || amount1 <= BigInt(0)) {
    throw new Error("Initial pool amounts must be positive");
  }
  const ratioX192 = (amount1 << BigInt(192)) / amount0;
  return integerSqrt(ratioX192);
}

export function decimalToUnits(amountStr: string, decimals: number): bigint {
  const trimmed = amountStr.trim();
  const [wholeRaw, fracRaw = ""] = trimmed.split(".");
  const whole = wholeRaw || "0";
  const frac = fracRaw.padEnd(decimals, "0").slice(0, decimals);
  return BigInt(`${whole}${frac}`.replace(/^0+/, "") || "0");
}

function computeConstantProductBuyUnits(
  baseReserve: bigint,
  quoteReserve: bigint,
  netQuoteIn: bigint,
): bigint {
  if (netQuoteIn <= BigInt(0) || quoteReserve <= BigInt(0)) return BigInt(0);
  const feeAdjustedIn = (netQuoteIn * BigInt(997)) / BigInt(1000);
  return (baseReserve * feeAdjustedIn) / (quoteReserve + feeAdjustedIn);
}

function formatBaseUnitsWhole(units: bigint, decimals: number): string {
  const divisor = BigInt(10) ** BigInt(decimals);
  return (units / divisor).toLocaleString("en-US");
}

export function resolveRobinhoodTreasuryAddress():
  | { ok: true; address: Address }
  | { ok: false; error: string } {
  const raw = process.env.HAFNIR_ROBINHOOD_TREASURY?.trim();
  if (!raw) {
    return {
      ok: false,
      error:
        "HAFNIR_ROBINHOOD_TREASURY is not configured. Token creation fee collection cannot proceed.",
    };
  }
  if (!isAddress(raw)) {
    return {
      ok: false,
      error: "HAFNIR_ROBINHOOD_TREASURY is not a valid EVM address.",
    };
  }
  const checksummed = getAddress(raw);
  if (checksummed === zeroAddress) {
    return {
      ok: false,
      error: "HAFNIR_ROBINHOOD_TREASURY cannot be the zero address.",
    };
  }
  return { ok: true, address: checksummed };
}

export interface CreationFeeQuote {
  feeWei: bigint;
  feeEthFormatted: string;
  ethPriceUsd: string;
  ethPriceNumber: number;
  valuationSource: string;
  valuedAt: Date;
}

export async function computeOneUsdInEthWei(
  nowMs = Date.now(),
): Promise<
  { ok: true; data: CreationFeeQuote } | { ok: false; error: string }
> {
  const snapshot = await getMarketDataSnapshot();
  if (snapshot.status !== "live") {
    return {
      ok: false,
      error:
        snapshot.unavailableReason ??
        "Live ETH/USD price feed is unavailable to calculate the $1 creation fee.",
    };
  }

  if (
    typeof snapshot.fetchedAt !== "number" ||
    !Number.isFinite(snapshot.fetchedAt)
  ) {
    return {
      ok: false,
      error: "ETH/USD price timestamp is missing; cannot validate freshness.",
    };
  }

  const ageMs = nowMs - snapshot.fetchedAt;
  if (ageMs > MAX_ETH_PRICE_AGE_MS || ageMs < -MAX_ETH_PRICE_FUTURE_SKEW_MS) {
    return {
      ok: false,
      error:
        "ETH/USD price snapshot is stale; cannot safely compute the $1 creation fee.",
    };
  }

  const ethPriceUsd = snapshot.nativePricesUsd?.ETH;
  if (
    typeof ethPriceUsd !== "number" ||
    !Number.isFinite(ethPriceUsd) ||
    ethPriceUsd <= 0
  ) {
    return {
      ok: false,
      error: "ETH/USD spot price is unavailable from live market feed.",
    };
  }

  const ethPriceScaled = parseDecimalPriceToScaledBigInt(ethPriceUsd);
  if (!ethPriceScaled || ethPriceScaled <= BigInt(0)) {
    return {
      ok: false,
      error: "Invalid ETH/USD spot price precision.",
    };
  }

  // $1.00 = 1e8 in USD_SCALE_FACTOR. Ceiling division ensures >= $1.00 at quote time.
  const numerator = WEI_PER_ETH * USD_SCALE_FACTOR;
  const feeWei = (numerator + ethPriceScaled - BigInt(1)) / ethPriceScaled;

  return {
    ok: true,
    data: {
      feeWei,
      feeEthFormatted: Number(formatEther(feeWei)).toFixed(6),
      ethPriceUsd: ethPriceUsd.toFixed(2),
      ethPriceNumber: ethPriceUsd,
      valuationSource: `${snapshot.providerName ?? "CoinGecko"}:launchpad_fee`,
      valuedAt: new Date(snapshot.fetchedAt),
    },
  };
}

export function applySlippageMinOut(
  desiredAmount: bigint,
  slippageBps: number,
): bigint {
  if (desiredAmount <= BigInt(0)) return BigInt(0);
  const clampedBps = Math.max(10, Math.min(5000, Math.round(slippageBps)));
  const minOut =
    (desiredAmount * BigInt(10_000 - clampedBps)) / BigInt(10_000);
  return minOut > BigInt(0) ? minOut : BigInt(1);
}

export async function prepareRobinhoodTokenLaunch(
  userId: string,
  input: PrepareLaunchInput,
  appOrigin: string,
  serializeRecord: (
    row: typeof nativeTokenLaunch.$inferSelect,
  ) => NativeLaunchRecord,
  clientOverride?: PublicClient,
): Promise<
  { ok: true; data: PreparedLaunchResponse } | { ok: false; error: string }
> {
  const authz = await requireTokenCreationCapability(userId);
  if (!authz.ok) {
    return { ok: false, error: authz.error };
  }

  if (input.launchMechanism === "bonding_curve") {
    return prepareRobinhoodBondingLaunch(
      userId,
      input,
      appOrigin,
      clientOverride,
    );
  }

  if (!isAddress(input.creatorWallet)) {
    return { ok: false, error: "Invalid EVM creator wallet address" };
  }
  const creatorAddress = getAddress(input.creatorWallet);

  const ownedWallet = await requireOwnedWallet({
    userId,
    chainFamily: "evm",
    address: creatorAddress,
  });
  if (!ownedWallet.ok) {
    return { ok: false, error: ownedWallet.error };
  }

  const treasuryCfg = resolveRobinhoodTreasuryAddress();
  if (!treasuryCfg.ok) {
    return { ok: false, error: treasuryCfg.error };
  }

  const feeQuoteRes = await computeOneUsdInEthWei();
  if (!feeQuoteRes.ok) {
    return { ok: false, error: feeQuoteRes.error };
  }
  const feeQuote = feeQuoteRes.data;

  const ethLiq = Number(input.initialQuoteLiquidity ?? "0");
  if (!Number.isFinite(ethLiq) || ethLiq <= 0) {
    return {
      ok: false,
      error:
        "Initial ETH liquidity must be greater than 0 for Robinhood Chain Instant Pool launches",
    };
  }

  const totalSupplyUnits = decimalToUnits(input.initialSupply, input.decimals);
  if (totalSupplyUnits <= BigInt(0)) {
    return { ok: false, error: "Initial supply must be greater than 0" };
  }

  const basePoolUnits =
    (totalSupplyUnits * BigInt(Math.round(input.initialBaseLiquidityPct))) /
    BigInt(100);
  const ethLiquidityUnits = decimalToUnits(
    input.initialQuoteLiquidity ?? "0.01",
    18,
  );
  const initialBuyAmount = input.initialBuyAmount?.trim() || "";
  const initialBuyUnits =
    initialBuyAmount && Number(initialBuyAmount) > 0
      ? decimalToUnits(initialBuyAmount, 18)
      : BigInt(0);

  const slippageBps = input.slippageBps ?? 500;
  const publicClient =
    clientOverride ??
    createPublicClient({
      transport: http(ROBINHOOD_RPC_URL, { timeout: 10_000 }),
    });

  // Verify Fee Router if creator requested an initial buy
  let verifiedFeeRouterAddress: Address | null = null;
  if (initialBuyUnits > BigInt(0)) {
    const routerCfg = resolveRobinhoodFeeRouterAddress();
    if (!routerCfg.ok) {
      return {
        ok: false,
        error:
          "Creator initial buy requires a verified HAFNIR Fee Router (HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS). Leave Initial Buy blank or configure the deployed Fee Router.",
      };
    }
    const routerVerify = await verifyFeeRouterOnChain(
      publicClient,
      routerCfg.address,
    );
    if (!routerVerify.ok) {
      return {
        ok: false,
        error: `Creator initial buy fee router verification failed: ${routerVerify.error}`,
      };
    }
    verifiedFeeRouterAddress = routerVerify.data.routerAddress;
  }

  // Prevent duplicate rapid submissions for the same creator + symbol while awaiting signature
  const db = getDb();
  const duplicateCutoff = new Date(Date.now() - DUPLICATE_PREPARE_WINDOW_MS);
  const existingPending = await db
    .select({ id: nativeTokenLaunch.id, tokenSymbol: nativeTokenLaunch.tokenSymbol })
    .from(nativeTokenLaunch)
    .where(
      and(
        eq(nativeTokenLaunch.creatorUserId, userId),
        eq(nativeTokenLaunch.network, "robinhood"),
        eq(nativeTokenLaunch.tokenSymbol, input.symbol),
        inArray(nativeTokenLaunch.launchStatus, ["awaiting_signature", "submitted"]),
        gte(nativeTokenLaunch.createdAt, duplicateCutoff),
      ),
    )
    .orderBy(desc(nativeTokenLaunch.createdAt))
    .limit(1);

  if (existingPending.length > 0) {
    return {
      ok: false,
      error: `A ${input.symbol} launch is already pending signature (${existingPending[0].id}). Complete or wait 2 minutes before preparing another launch with the same symbol.`,
    };
  }

  let nonce: number;
  try {
    nonce = await publicClient.getTransactionCount({
      address: creatorAddress,
      blockTag: "pending",
    });
  } catch (err) {
    return {
      ok: false,
      error: `Failed to connect to Robinhood Chain RPC: ${
        err instanceof Error ? err.message : "RPC error"
      }`,
    };
  }

  // Step 1 is the $1 creation fee transfer (nonce), so ERC-20 deploy is at nonce + 1
  const predictedTokenAddress = getContractAddress({
    from: creatorAddress,
    nonce: BigInt(nonce + 1),
  });

  const weth = ROBINHOOD_UNISWAP_V3.weth9;
  const tokenIs0 =
    predictedTokenAddress.toLowerCase() < weth.toLowerCase();
  const token0 = tokenIs0 ? predictedTokenAddress : weth;
  const token1 = tokenIs0 ? weth : predictedTokenAddress;
  const amount0Desired = tokenIs0 ? basePoolUnits : ethLiquidityUnits;
  const amount1Desired = tokenIs0 ? ethLiquidityUnits : basePoolUnits;
  const amount0Min = applySlippageMinOut(amount0Desired, slippageBps);
  const amount1Min = applySlippageMinOut(amount1Desired, slippageBps);
  const sqrtPriceX96 = computeSqrtPriceX96(amount0Desired, amount1Desired);

  const launchId = `launch_${randomUUID()}`;
  const cleanOrigin = appOrigin.replace(/\/$/, "");
  const metadataUri = `${cleanOrigin}/api/launchpad/metadata/${launchId}`;

  // Step 2: Deploy immutable fixed-supply ERC-20 (no mint/pause/owner)
  const constructorArgs = encodeAbiParameters(
    [
      { type: "string" },
      { type: "string" },
      { type: "uint8" },
      { type: "uint256" },
    ],
    [input.name, input.symbol, input.decimals, totalSupplyUnits],
  );
  const deployData = `${FIXED_SUPPLY_ERC20_BYTECODE}${constructorArgs.slice(2)}` as `0x${string}`;

  // Step 3: Approve NonfungiblePositionManager
  const approveData = encodeFunctionData({
    abi: FIXED_SUPPLY_ERC20_ABI,
    functionName: "approve",
    args: [ROBINHOOD_UNISWAP_V3.positionManager, basePoolUnits],
  });

  // Step 4: Uniswap v3 createAndInitializePoolIfNecessary + mint (with non-zero slippage mins) + refundETH
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 1800);
  const createPoolCall = encodeFunctionData({
    abi: POSITION_MANAGER_ABI,
    functionName: "createAndInitializePoolIfNecessary",
    args: [
      token0,
      token1,
      ROBINHOOD_UNISWAP_V3.defaultFeeTier,
      sqrtPriceX96,
    ],
  });
  const mintPoolCall = encodeFunctionData({
    abi: POSITION_MANAGER_ABI,
    functionName: "mint",
    args: [
      {
        token0,
        token1,
        fee: ROBINHOOD_UNISWAP_V3.defaultFeeTier,
        tickLower: ROBINHOOD_UNISWAP_V3.tickLower,
        tickUpper: ROBINHOOD_UNISWAP_V3.tickUpper,
        amount0Desired,
        amount1Desired,
        amount0Min,
        amount1Min,
        recipient: creatorAddress,
        deadline,
      },
    ],
  });
  const refundCall = encodeFunctionData({
    abi: POSITION_MANAGER_ABI,
    functionName: "refundETH",
  });
  const multicallData = encodeFunctionData({
    abi: POSITION_MANAGER_ABI,
    functionName: "multicall",
    args: [[createPoolCall, mintPoolCall, refundCall]],
  });

  const evmTransactions: EvmLaunchTransactionStep[] = [
    {
      chainId: ROBINHOOD_CHAIN_ID,
      to: treasuryCfg.address,
      data: "0x",
      value: feeQuote.feeWei.toString(),
      label: `Step 1: Pay $${ROBINHOOD_CREATION_FEE_USD} Creation Fee (${feeQuote.feeEthFormatted} ETH)`,
      stepKind: "creation_fee",
    },
    {
      chainId: ROBINHOOD_CHAIN_ID,
      to: null,
      data: deployData,
      value: "0",
      label: "Step 2: Deploy Immutable Fixed-Supply ERC-20",
      stepKind: "deploy_erc20",
    },
    {
      chainId: ROBINHOOD_CHAIN_ID,
      to: predictedTokenAddress,
      data: approveData,
      value: "0",
      label: "Step 3: Approve Uniswap v3 Position Manager",
      stepKind: "approve_erc20",
    },
    {
      chainId: ROBINHOOD_CHAIN_ID,
      to: ROBINHOOD_UNISWAP_V3.positionManager,
      data: multicallData,
      value: ethLiquidityUnits.toString(),
      label: "Step 4: Initialize & Fund Instant Pool",
      stepKind: "init_pool",
    },
  ];

  let estimatedInitialBuyTokens: string | null = null;
  if (initialBuyUnits > BigInt(0) && verifiedFeeRouterAddress) {
    const feeEth =
      (initialBuyUnits * BigInt(HAFNIR_EVM_FEE_BPS)) / BigInt(10_000);
    const netEthIn = initialBuyUnits - feeEth;
    const expectedTokensOut = computeConstantProductBuyUnits(
      basePoolUnits,
      ethLiquidityUnits,
      netEthIn,
    );
    const minTokenOut = applySlippageMinOut(expectedTokensOut, slippageBps);

    const swapData = encodeFunctionData({
      abi: HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI,
      functionName: "buyExactEthForTokens",
      args: [
        predictedTokenAddress,
        ROBINHOOD_UNISWAP_V3.defaultFeeTier,
        minTokenOut,
        deadline,
        creatorAddress,
      ],
    });
    evmTransactions.push({
      chainId: ROBINHOOD_CHAIN_ID,
      to: verifiedFeeRouterAddress,
      data: swapData,
      value: initialBuyUnits.toString(),
      label: `Step 5: Creator Initial Buy (${initialBuyAmount} ETH via HAFNIR Fee Router)`,
      stepKind: "initial_buy",
    });
    estimatedInitialBuyTokens = formatBaseUnitsWhole(
      expectedTokensOut,
      input.decimals,
    );
  }

  await db.insert(nativeTokenLaunch).values({
    id: launchId,
    creatorUserId: userId,
    creatorWallet: creatorAddress,
    network: "robinhood",
    launchMechanism: "instant_pool",
    launchPlatform: "hafnir",
    launchProvider: "uniswap_v3",
    category: input.category,
    tokenMintAddress: predictedTokenAddress,
    tokenName: input.name,
    tokenSymbol: input.symbol,
    decimals: input.decimals,
    description: input.description || null,
    imageUrl: input.imageUrl || null,
    websiteUrl: input.websiteUrl || null,
    xUrl: input.xUrl || null,
    telegramUrl: input.telegramUrl || null,
    discordUrl: input.discordUrl || null,
    metadataUri,
    initialSupply: input.initialSupply,
    initialLiquidity: input.initialQuoteLiquidity ?? null,
    initialBuyAmount: initialBuyAmount || null,
    graduationThreshold: "Instant Pool (No Curve)",
    authoritiesRevoked: true,
    quoteMintAddress: weth,
    quoteSymbol: "ETH",
    poolAddress: null,
    curveAddress: null,
    creationFeeAmountWei: feeQuote.feeWei.toString(),
    creationFeeEthPriceUsd: feeQuote.ethPriceUsd,
    creationFeeUsdAmount: ROBINHOOD_CREATION_FEE_USD,
    creationFeeRecipient: treasuryCfg.address,
    launchStatus: "awaiting_signature",
  });

  void serializeRecord;

  await recordIdempotentPlatformActivity({
    id: `activity_launch_${launchId}_prepared`,
    userId,
    category: "launchpad",
    eventType: PLATFORM_ACTIVITY_EVENTS.TOKEN_LAUNCH_PREPARED,
    title: `Prepared ${input.symbol} Launch`,
    detail: `Prepared Instant Pool launch for ${input.name} (${input.symbol}) on Robinhood Chain`,
    metadata: {
      launchId,
      network: "robinhood",
      productCategory: "launchpad",
      launchMechanism: "instant_pool",
      tokenAddress: predictedTokenAddress,
      symbol: input.symbol,
      status: "pending",
      isFeeGenerating: false,
    },
  });

  return {
    ok: true,
    data: {
      launchId,
      chainFamily: "evm",
      network: "robinhood",
      cluster: "robinhood-mainnet",
      launchMechanism: "instant_pool",
      launchProvider: "uniswap_v3",
      tokenMintAddress: predictedTokenAddress,
      poolAddress: null,
      curveAddress: null,
      metadataUri,
      quoteMintAddress: weth,
      quoteSymbol: "ETH",
      serializedTransactions: [],
      evmTransactions,
      transactionLabels: evmTransactions.map((t) => t.label),
      creationFee: {
        amountUsd: ROBINHOOD_CREATION_FEE_USD,
        amountWei: feeQuote.feeWei.toString(),
        amountEthFormatted: feeQuote.feeEthFormatted,
        ethPriceUsd: feeQuote.ethPriceUsd,
        treasuryAddress: treasuryCfg.address,
      },
      reviewSummary: {
        tokenName: input.name,
        tokenSymbol: input.symbol,
        category: input.category,
        decimals: input.decimals,
        initialSupply: input.initialSupply,
        initialLiquidity: `${input.initialQuoteLiquidity} ETH + ${input.initialBaseLiquidityPct}% ${input.symbol}`,
        initialBuySummary:
          initialBuyUnits > BigInt(0)
            ? `${initialBuyAmount} ETH (via HAFNIR Fee Router)`
            : null,
        estimatedInitialBuyTokens,
        graduationTarget: null,
        estimatedNetworkFee: "~0.002 ETH (L2 gas)",
        creationFeeSummary: `$${ROBINHOOD_CREATION_FEE_USD} (~${feeQuote.feeEthFormatted} ETH @ $${feeQuote.ethPriceUsd}/ETH)`,
        authorityGuarantee:
          "Immutable fixed-supply ERC-20 by construction (no mint(), owner(), pause(), or blacklist() functions)",
        providerLabel: "Uniswap v3 (Robinhood Chain 4663)",
      },
    },
  };
}

async function recordCreationFeeLedgerEntry(params: {
  launch: typeof nativeTokenLaunch.$inferSelect;
  tokenAddress: Address;
  feeTxHash: string;
  feeAmountWei: bigint;
  treasuryAddress: Address;
  confirmedAt: Date;
}): Promise<void> {
  if (!params.launch.creatorUserId) return;

  const db = getDb();
  let feeAssetPriceUsd: string | null =
    params.launch.creationFeeEthPriceUsd ?? null;
  let feeUsdAmount: string | null = params.launch.creationFeeUsdAmount ?? null;
  let valuationSource: string | null = feeAssetPriceUsd
    ? "CoinGecko:launchpad_prepare"
    : null;
  let valuedAt: Date | null = feeAssetPriceUsd ? params.confirmedAt : null;
  let usdValuationStatus: "available" | "unavailable" = feeAssetPriceUsd
    ? "available"
    : "unavailable";

  // Refresh live valuation if available
  const liveQuote = await computeOneUsdInEthWei(params.confirmedAt.getTime());
  if (liveQuote.ok) {
    const computed = computeAssetUsdFixedPoint({
      amountRaw: params.feeAmountWei.toString(),
      assetDecimals: 18,
      priceUsd: liveQuote.data.ethPriceNumber,
    });
    if (computed) {
      feeAssetPriceUsd = computed.assetPriceUsd;
      feeUsdAmount = computed.usdAmount;
      valuationSource = liveQuote.data.valuationSource;
      valuedAt = liveQuote.data.valuedAt;
      usdValuationStatus = "available";
    }
  } else if (feeAssetPriceUsd && !feeUsdAmount) {
    const computed = computeAssetUsdFixedPoint({
      amountRaw: params.feeAmountWei.toString(),
      assetDecimals: 18,
      priceUsd: feeAssetPriceUsd,
    });
    if (computed) {
      feeUsdAmount = computed.usdAmount;
    }
  }

  await db
    .insert(platformFeeLedger)
    .values({
      id: `fee_launch_${params.launch.id}`,
      idempotencyKey: `launch_fee:${params.launch.id}`,
      network: "robinhood",
      chainId: ROBINHOOD_CHAIN_ID,
      productCategory: "launchpad",
      venue: "hafnir_launchpad",
      solanaExecutionId: null,
      evmExecutionId: null,
      launchId: params.launch.id,
      txReference: params.feeTxHash,
      eventName: "CreationFeeTransfer",
      eventLogIndex: null,
      tokenAddress: params.tokenAddress,
      direction: "creation_fee",
      feeAssetAddress: zeroAddress,
      feeAssetSymbol: "ETH",
      feeAssetDecimals: 18,
      feeBps: 0,
      feeAmountRaw: params.feeAmountWei.toString(),
      feeRecipient: params.treasuryAddress,
      feeAccount: params.treasuryAddress,
      usdValuationStatus,
      feeAssetPriceUsd,
      feeUsdAmount,
      valuationSource,
      valuedAt,
      traderUserId: params.launch.creatorUserId,
      traderWallet: params.launch.creatorWallet,
      creatorUserId: params.launch.creatorUserId,
      creatorWallet: params.launch.creatorWallet,
      referrerUserId: null,
      attributionStatus: "trader_only",
      reconciliationStatus: "reconciled",
      confirmedAt: params.confirmedAt,
      reconciledAt: new Date(),
      auditMetadata: JSON.stringify({
        launchId: params.launch.id,
        expectedUsd: ROBINHOOD_CREATION_FEE_USD,
      }),
    })
    .onConflictDoNothing();
}

export async function confirmRobinhoodTokenLaunch(
  launch: typeof nativeTokenLaunch.$inferSelect,
  input: ConfirmLaunchInput,
  serializeRecord: (
    row: typeof nativeTokenLaunch.$inferSelect,
  ) => NativeLaunchRecord,
  clientOverride?: PublicClient,
): Promise<
  { ok: true; data: NativeLaunchRecord } | { ok: false; error: string }
> {
  if (launch.launchMechanism === "bonding_curve") {
    return confirmRobinhoodBondingLaunch(
      launch,
      input,
      serializeRecord,
      clientOverride,
    );
  }

  // Duplicate confirmation / idempotent replay protection
  if (launch.launchStatus === "confirmed") {
    if (launch.txSignature?.toLowerCase() === input.txSignature.toLowerCase()) {
      if (launch.creationFeeTxHash && launch.creationFeeAmountWei && launch.creationFeeRecipient) {
        await recordCreationFeeLedgerEntry({
          launch,
          tokenAddress: getAddress(launch.tokenMintAddress),
          feeTxHash: launch.creationFeeTxHash,
          feeAmountWei: BigInt(launch.creationFeeAmountWei),
          treasuryAddress: getAddress(launch.creationFeeRecipient),
          confirmedAt: launch.confirmedAt ?? new Date(),
        }).catch(() => null);
      }
      return { ok: true, data: serializeRecord(launch) };
    }
    return {
      ok: false,
      error: "Duplicate submission rejected: this launch is already confirmed with a different transaction.",
    };
  }

  const treasuryCfg = resolveRobinhoodTreasuryAddress();
  if (!treasuryCfg.ok) {
    return { ok: false, error: treasuryCfg.error };
  }

  if (!input.creationFeeTxHash) {
    return {
      ok: false,
      error: "Creation fee transaction hash (creationFeeTxHash) is required to verify the $1 HAFNIR launch fee.",
    };
  }

  if (!input.setupTxSignature) {
    return {
      ok: false,
      error: "ERC-20 deployment transaction hash (setupTxSignature) is required to verify the deployed contract address.",
    };
  }

  const publicClient =
    clientOverride ??
    createPublicClient({
      transport: http(ROBINHOOD_RPC_URL, { timeout: 10_000 }),
    });

  // 1. Verify $1 Creation Fee Transfer on-chain
  let feeReceipt;
  let feeTx;
  try {
    [feeReceipt, feeTx] = await Promise.all([
      publicClient.getTransactionReceipt({
        hash: input.creationFeeTxHash as `0x${string}`,
      }),
      publicClient.getTransaction({
        hash: input.creationFeeTxHash as `0x${string}`,
      }),
    ]);
  } catch (err) {
    return {
      ok: false,
      error: `Unable to verify $1 creation fee transaction on Robinhood Chain: ${
        err instanceof Error ? err.message : "RPC error"
      }`,
    };
  }

  if (!feeReceipt || feeReceipt.status !== "success") {
    return {
      ok: false,
      error: "$1 creation fee transaction reverted or was not confirmed on-chain.",
    };
  }
  if (feeReceipt.from.toLowerCase() !== launch.creatorWallet.toLowerCase()) {
    return {
      ok: false,
      error: "Creation fee sender does not match launch creator wallet.",
    };
  }
  if (feeReceipt.to?.toLowerCase() !== treasuryCfg.address.toLowerCase()) {
    return {
      ok: false,
      error: "Creation fee recipient does not match HAFNIR_ROBINHOOD_TREASURY.",
    };
  }
  if (!feeTx || feeTx.value <= BigInt(0)) {
    return {
      ok: false,
      error: "Creation fee transaction transferred zero ETH.",
    };
  }

  // Enforce 5% price tolerance against prepared fee amount (and live ETH/USD if available)
  if (launch.creationFeeAmountWei) {
    const preparedFeeWei = BigInt(launch.creationFeeAmountWei);
    const minAcceptableWei =
      (preparedFeeWei * BigInt(10_000 - FEE_PRICE_TOLERANCE_BPS)) /
      BigInt(10_000);
    if (feeTx.value < minAcceptableWei) {
      return {
        ok: false,
        error: `Creation fee ETH amount (${feeTx.value.toString()} wei) is below the 5% tolerance floor (${minAcceptableWei.toString()} wei).`,
      };
    }
  }

  // 2. Verify ERC-20 Deployment Receipt & Derive Actual Contract Address
  let deployReceipt;
  let deployTx;
  try {
    [deployReceipt, deployTx] = await Promise.all([
      publicClient.getTransactionReceipt({
        hash: input.setupTxSignature as `0x${string}`,
      }),
      publicClient.getTransaction({
        hash: input.setupTxSignature as `0x${string}`,
      }),
    ]);
  } catch (err) {
    return {
      ok: false,
      error: `Unable to verify ERC-20 deployment transaction: ${
        err instanceof Error ? err.message : "RPC error"
      }`,
    };
  }

  if (!deployReceipt || deployReceipt.status !== "success") {
    return {
      ok: false,
      error: "ERC-20 deployment transaction reverted or not confirmed",
    };
  }
  if (deployReceipt.from.toLowerCase() !== launch.creatorWallet.toLowerCase()) {
    return {
      ok: false,
      error: "ERC-20 deployment sender does not match launch creator wallet",
    };
  }
  if (!deployReceipt.contractAddress || !isAddress(deployReceipt.contractAddress)) {
    return {
      ok: false,
      error: "ERC-20 deployment receipt did not include a deployed contractAddress",
    };
  }

  const verifiedTokenAddress = getAddress(deployReceipt.contractAddress);
  const expectedTotalSupplyUnits = parseUnits(
    launch.initialSupply,
    launch.decimals,
  );
  const expectedDeployInput = encodeDeployData({
    abi: FIXED_SUPPLY_ERC20_ABI,
    bytecode: FIXED_SUPPLY_ERC20_BYTECODE,
    args: [
      launch.tokenName,
      launch.tokenSymbol,
      launch.decimals,
      expectedTotalSupplyUnits,
    ],
  });
  if (deployTx.input.toLowerCase() !== expectedDeployInput.toLowerCase()) {
    return {
      ok: false,
      error:
        "ERC-20 deployment calldata does not match HafnirFixedSupplyERC20 constructor payload",
    };
  }

  // Ensure no other launch already claimed this token address or tx hashes
  const db = getDb();
  const conflictingLaunch = await db
    .select({ id: nativeTokenLaunch.id })
    .from(nativeTokenLaunch)
    .where(
      and(
        eq(nativeTokenLaunch.network, "robinhood"),
        eq(nativeTokenLaunch.tokenMintAddress, verifiedTokenAddress),
        ne(nativeTokenLaunch.id, launch.id),
      ),
    )
    .limit(1);
  if (conflictingLaunch.length > 0) {
    return {
      ok: false,
      error: "Deployed token address is already registered to another launch.",
    };
  }

  // 3. Verify Runtime Bytecode & On-Chain ERC-20 Metadata
  const code = await publicClient.getBytecode({ address: verifiedTokenAddress });
  if (!matchesFixedSupplyErc20RuntimeBytecode(code)) {
    return {
      ok: false,
      error:
        "Deployed ERC-20 runtime bytecode does not match HafnirFixedSupplyERC20 template",
    };
  }

  try {
    const [onChainName, onChainSymbol, onChainDecimals, onChainTotalSupply] =
      await Promise.all([
        publicClient.readContract({
          address: verifiedTokenAddress,
          abi: FIXED_SUPPLY_ERC20_ABI,
          functionName: "name",
        }),
        publicClient.readContract({
          address: verifiedTokenAddress,
          abi: FIXED_SUPPLY_ERC20_ABI,
          functionName: "symbol",
        }),
        publicClient.readContract({
          address: verifiedTokenAddress,
          abi: FIXED_SUPPLY_ERC20_ABI,
          functionName: "decimals",
        }),
        publicClient.readContract({
          address: verifiedTokenAddress,
          abi: FIXED_SUPPLY_ERC20_ABI,
          functionName: "totalSupply",
        }),
      ]);

    if (
      onChainName !== launch.tokenName ||
      onChainSymbol !== launch.tokenSymbol ||
      Number(onChainDecimals) !== launch.decimals ||
      BigInt(onChainTotalSupply) !== expectedTotalSupplyUnits
    ) {
      return {
        ok: false,
        error:
          "On-chain ERC-20 metadata or totalSupply does not match prepared launch parameters",
      };
    }
  } catch (err) {
    return {
      ok: false,
      error: `Unable to verify on-chain ERC-20 metadata: ${
        err instanceof Error ? err.message : "RPC error"
      }`,
    };
  }

  // 4. Verify Instant Pool Initialization & Liquidity Provisioning Receipt
  let receipt;
  try {
    receipt = await publicClient.getTransactionReceipt({
      hash: input.txSignature as `0x${string}`,
    });
  } catch (err) {
    return {
      ok: false,
      error: `Unable to verify pool initialization transaction on Robinhood Chain: ${
        err instanceof Error ? err.message : "RPC error"
      }`,
    };
  }

  if (!receipt || receipt.status !== "success") {
    await db
      .update(nativeTokenLaunch)
      .set({
        txSignature: input.txSignature,
        launchStatus: "failed",
        errorMessage: "Robinhood Chain pool initialization transaction reverted or not confirmed",
      })
      .where(eq(nativeTokenLaunch.id, launch.id));
    if (launch.creatorUserId) {
      await recordIdempotentPlatformActivity({
        id: `activity_launch_${launch.id}_failed_${input.txSignature.slice(0, 18)}`,
        userId: launch.creatorUserId,
        category: "launchpad",
        eventType: PLATFORM_ACTIVITY_EVENTS.TOKEN_LAUNCH_FAILED,
        title: `${launch.tokenSymbol} Launch Failed`,
        detail: `Robinhood Chain launch transaction reverted (${input.txSignature.slice(0, 12)}…)`,
        metadata: {
          launchId: launch.id,
          network: "robinhood",
          productCategory: "launchpad",
          tokenAddress: verifiedTokenAddress,
          txReference: input.txSignature,
          status: "failed",
          isFeeGenerating: false,
        },
      });
    }
    return { ok: false, error: "Transaction reverted or not confirmed" };
  }

  if (receipt.from.toLowerCase() !== launch.creatorWallet.toLowerCase()) {
    return {
      ok: false,
      error: "Transaction sender does not match launch creator wallet",
    };
  }

  if (
    receipt.to?.toLowerCase() !==
    ROBINHOOD_UNISWAP_V3.positionManager.toLowerCase()
  ) {
    return {
      ok: false,
      error:
        "Launch confirmation transaction did not target Uniswap v3 NonfungiblePositionManager",
    };
  }

  const poolAddress = await publicClient.readContract({
    address: ROBINHOOD_UNISWAP_V3.factory,
    abi: UNISWAP_V3_FACTORY_ABI,
    functionName: "getPool",
    args: [
      verifiedTokenAddress,
      ROBINHOOD_UNISWAP_V3.weth9,
      ROBINHOOD_UNISWAP_V3.defaultFeeTier,
    ],
  });

  if (
    !poolAddress ||
    poolAddress === zeroAddress
  ) {
    return {
      ok: false,
      error:
        "Uniswap v3 pool not found on-chain for this token and WETH9 pair",
    };
  }

  try {
    const [poolToken0, poolToken1, poolFee, slot0, poolLiquidity] =
      await Promise.all([
        publicClient.readContract({
          address: poolAddress,
          abi: UNISWAP_V3_POOL_VERIFY_ABI,
          functionName: "token0",
        }),
        publicClient.readContract({
          address: poolAddress,
          abi: UNISWAP_V3_POOL_VERIFY_ABI,
          functionName: "token1",
        }),
        publicClient.readContract({
          address: poolAddress,
          abi: UNISWAP_V3_POOL_VERIFY_ABI,
          functionName: "fee",
        }),
        publicClient.readContract({
          address: poolAddress,
          abi: UNISWAP_V3_POOL_VERIFY_ABI,
          functionName: "slot0",
        }),
        publicClient.readContract({
          address: poolAddress,
          abi: UNISWAP_V3_POOL_VERIFY_ABI,
          functionName: "liquidity",
        }),
      ]);

    const expectedPair = [
      verifiedTokenAddress.toLowerCase(),
      ROBINHOOD_UNISWAP_V3.weth9.toLowerCase(),
    ].sort();
    const actualPair = [
      poolToken0.toLowerCase(),
      poolToken1.toLowerCase(),
    ].sort();

    if (
      actualPair[0] !== expectedPair[0] ||
      actualPair[1] !== expectedPair[1] ||
      Number(poolFee) !== ROBINHOOD_UNISWAP_V3.defaultFeeTier ||
      slot0[0] <= BigInt(0) ||
      poolLiquidity <= BigInt(0)
    ) {
      return {
        ok: false,
        error:
          "Uniswap v3 pool pair, fee tier, sqrtPriceX96, or active liquidity check failed",
      };
    }
  } catch (err) {
    return {
      ok: false,
      error: `Unable to verify Uniswap v3 pool state: ${
        err instanceof Error ? err.message : "RPC error"
      }`,
    };
  }

  // 5. Verify Optional Creator Initial Buy via HAFNIR Fee Router
  const hasExpectedInitialBuy =
    Boolean(launch.initialBuyAmount) && Number(launch.initialBuyAmount) > 0;
  if (hasExpectedInitialBuy) {
    if (!input.initialBuyTxSignature) {
      return {
        ok: false,
        error:
          "Creator initial buy transaction signature (initialBuyTxSignature) is required when initial buy is configured.",
      };
    }

    const routerCfg = resolveRobinhoodFeeRouterAddress();
    if (!routerCfg.ok) {
      return { ok: false, error: routerCfg.error };
    }

    let buyReceipt;
    try {
      buyReceipt = await publicClient.getTransactionReceipt({
        hash: input.initialBuyTxSignature as `0x${string}`,
      });
    } catch (err) {
      return {
        ok: false,
        error: `Unable to verify creator initial buy transaction: ${
          err instanceof Error ? err.message : "RPC error"
        }`,
      };
    }

    if (!buyReceipt || buyReceipt.status !== "success") {
      return {
        ok: false,
        error: "Creator initial buy transaction reverted or not confirmed.",
      };
    }
    if (buyReceipt.from.toLowerCase() !== launch.creatorWallet.toLowerCase()) {
      return {
        ok: false,
        error: "Creator initial buy sender does not match launch creator wallet.",
      };
    }
    if (buyReceipt.to?.toLowerCase() !== routerCfg.address.toLowerCase()) {
      return {
        ok: false,
        error:
          "Creator initial buy did not target the verified HAFNIR Fee Router.",
      };
    }

    const swapLogs = parseEventLogs({
      abi: HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI,
      logs: buyReceipt.logs,
      eventName: "HafnirSwapExecuted",
    });
    const matchedSwap = swapLogs.find(
      (log) =>
        log.args.trader.toLowerCase() === launch.creatorWallet.toLowerCase() &&
        log.args.token.toLowerCase() === verifiedTokenAddress.toLowerCase() &&
        log.args.isBuy === true &&
        log.args.netAmountOut > BigInt(0) &&
        log.args.feeAmountEth > BigInt(0),
    );
    if (!matchedSwap) {
      return {
        ok: false,
        error:
          "Creator initial buy receipt is missing a verified HafnirSwapExecuted event for this token.",
      };
    }
  }

  const confirmedAt = new Date();

  let initialPriceUsd: number | null = null;
  let initialLiquidityUsd: number | null = null;
  let initialMarketCapUsd: number | null = null;
  try {
    const snapshot = await getMarketDataSnapshot();
    const ethPriceUsd =
      snapshot.status === "live" &&
      typeof snapshot.nativePricesUsd?.ETH === "number" &&
      Number.isFinite(snapshot.nativePricesUsd.ETH) &&
      snapshot.nativePricesUsd.ETH > 0
        ? snapshot.nativePricesUsd.ETH
        : null;
    const poolStateRes = await robinhoodRpcAdapter.getUniswapV3PoolState(
      verifiedTokenAddress,
      { poolAddress, ethPriceUsd },
    );
    if (poolStateRes.status === "live" && poolStateRes.data) {
      initialPriceUsd = poolStateRes.data.priceUsd;
      initialLiquidityUsd = poolStateRes.data.liquidityUsd;
      initialMarketCapUsd = poolStateRes.data.marketCapUsd;
    }
  } catch {
    // Non-fatal: catalog still registers the verified pool address
  }

  const catalogAsset = await upsertMarketAsset({
    network: "robinhood",
    address: verifiedTokenAddress,
    name: launch.tokenName,
    symbol: launch.tokenSymbol,
    decimals: launch.decimals,
    logoUrl: launch.imageUrl?.startsWith("data:image/")
      ? launch.metadataUri.replace("/metadata/", "/image/")
      : (launch.imageUrl ?? null),
    metadataUri: launch.metadataUri,
    origin: "hafnir_instant_pool",
    launchPlatform: "hafnir",
    graduated: false,
    priceUsd: initialPriceUsd,
    liquidityUsd: initialLiquidityUsd,
    marketCapUsd: initialMarketCapUsd,
    primaryPoolAddress: poolAddress,
    providerSource: "uniswap_v3",
    tokenCreatedAt: confirmedAt,
  });

  await upsertMarketPool({
    network: "robinhood",
    poolAddress,
    baseAssetId: catalogAsset.id,
    quoteSymbol: "ETH",
    quoteAddress: ROBINHOOD_UNISWAP_V3.weth9,
    dexId: "uniswap_v3",
    feeTierBps: 30,
    priceUsd: initialPriceUsd,
    liquidityUsd: initialLiquidityUsd,
    poolCreatedAt: confirmedAt,
    providerSource: "uniswap_v3",
  });

  const [updated] = await db
    .update(nativeTokenLaunch)
    .set({
      assetId: catalogAsset.id,
      tokenMintAddress: verifiedTokenAddress,
      poolAddress,
      txSignature: input.txSignature,
      setupTxSignature: input.setupTxSignature,
      initialBuyTxSignature: input.initialBuyTxSignature ?? null,
      creationFeeTxHash: input.creationFeeTxHash,
      creationFeeAmountWei: feeTx.value.toString(),
      creationFeeRecipient: treasuryCfg.address,
      launchStatus: "confirmed",
      authoritiesRevoked: true,
      errorMessage: null,
      confirmedAt,
    })
    .where(eq(nativeTokenLaunch.id, launch.id))
    .returning();

  await recordCreationFeeLedgerEntry({
    launch: updated,
    tokenAddress: verifiedTokenAddress,
    feeTxHash: input.creationFeeTxHash,
    feeAmountWei: feeTx.value,
    treasuryAddress: treasuryCfg.address,
    confirmedAt,
  });

  try {
    await verifyAndAssessAsset("robinhood", verifiedTokenAddress, {
      forceRefresh: true,
    });
  } catch {
    // Non-fatal
  }

  if (updated.creatorUserId) {
    await recordIdempotentPlatformActivity({
      id: `activity_launch_${updated.id}_confirmed`,
      userId: updated.creatorUserId,
      category: "launchpad",
      eventType: PLATFORM_ACTIVITY_EVENTS.TOKEN_LAUNCH_CONFIRMED,
      title: `Launched ${updated.tokenSymbol}`,
      detail: `Confirmed ${updated.tokenName} (${updated.tokenSymbol}) on Robinhood Chain`,
      metadata: {
        launchId: updated.id,
        network: "robinhood",
        productCategory: "launchpad",
        launchMechanism: updated.launchMechanism,
        tokenAddress: verifiedTokenAddress,
        txReference: input.txSignature,
        creationFeeTxHash: input.creationFeeTxHash,
        status: "confirmed",
        isFeeGenerating: true,
      },
    });
  }

  return { ok: true, data: serializeRecord(updated) };
}
