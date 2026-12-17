import { randomUUID } from "node:crypto";
import {
  createPublicClient,
  encodeAbiParameters,
  encodeDeployData,
  encodeFunctionData,
  getAddress,
  getContractAddress,
  http,
  isAddress,
  parseAbi,
  parseUnits,
  type Address,
} from "viem";
import { eq } from "drizzle-orm";
import { requireTokenCreationCapability } from "@/lib/auth/authorization";
import {
  PLATFORM_ACTIVITY_EVENTS,
  recordIdempotentPlatformActivity,
} from "@/lib/services/activity";
import { getDb } from "@/lib/db";
import { nativeTokenLaunch } from "@/lib/db/schema";
import {
  upsertMarketAsset,
  upsertMarketPool,
} from "@/lib/services/market-catalog";
import { verifyAndAssessAsset } from "@/lib/services/verification";
import { requireOwnedWallet } from "@/lib/wallet/service";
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

export const ROBINHOOD_CHAIN_ID = 4663;
export const ROBINHOOD_RPC_URL =
  process.env.ROBINHOOD_RPC_URL?.trim() ||
  "https://rpc.mainnet.chain.robinhood.com";

// Verified Uniswap v3 deployments on Robinhood Chain Mainnet (Chain ID 4663)
export const ROBINHOOD_UNISWAP_V3 = {
  factory: "0x1f7d7550b1b028f7571e69a784071f0205fd2efa" as Address,
  positionManager: "0x73991a25c818bf1f1128deaab1492d45638de0d3" as Address,
  swapRouter02: "0xcaf681a66d020601342297493863e78c959e5cb2" as Address,
  weth9: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73" as Address,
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

const SWAP_ROUTER_ABI = parseAbi([
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) payable returns (uint256 amountOut)",
]);

const UNISWAP_V3_FACTORY_ABI = parseAbi([
  "function getPool(address tokenA, address tokenB, uint24 fee) view returns (address pool)",
]);

const UNISWAP_V3_POOL_VERIFY_ABI = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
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

function estimateConstantProductBuyTokens(
  baseReserve: bigint,
  quoteReserve: bigint,
  quoteBuyIn: bigint,
  decimals: number,
): string {
  if (quoteBuyIn <= BigInt(0) || quoteReserve <= BigInt(0)) return "0";
  const feeAdjustedIn = (quoteBuyIn * BigInt(997)) / BigInt(1000);
  const tokensOut =
    (baseReserve * feeAdjustedIn) / (quoteReserve + feeAdjustedIn);
  const divisor = BigInt(10) ** BigInt(decimals);
  const whole = tokensOut / divisor;
  return whole.toLocaleString("en-US");
}

export async function prepareRobinhoodTokenLaunch(
  userId: string,
  input: PrepareLaunchInput,
  appOrigin: string,
  serializeRecord: (
    row: typeof nativeTokenLaunch.$inferSelect,
  ) => NativeLaunchRecord,
): Promise<
  { ok: true; data: PreparedLaunchResponse } | { ok: false; error: string }
> {
  const authz = await requireTokenCreationCapability(userId);
  if (!authz.ok) {
    return { ok: false, error: authz.error };
  }

  if (input.launchMechanism === "bonding_curve") {
    return {
      ok: false,
      error:
        "Bonding Curve launches are unavailable on Robinhood Chain: no verified open-ABI bonding curve protocol is deployed (Pons V2 lacks a verified public ABI, and deploying a custom HAFNIR factory requires explicit approval). Use Instant Pool (Uniswap v3) instead.",
    };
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

  const publicClient = createPublicClient({
    transport: http(ROBINHOOD_RPC_URL, { timeout: 10_000 }),
  });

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

  const predictedTokenAddress = getContractAddress({
    from: creatorAddress,
    nonce: BigInt(nonce),
  });

  const weth = ROBINHOOD_UNISWAP_V3.weth9;
  const tokenIs0 =
    predictedTokenAddress.toLowerCase() < weth.toLowerCase();
  const token0 = tokenIs0 ? predictedTokenAddress : weth;
  const token1 = tokenIs0 ? weth : predictedTokenAddress;
  const amount0Desired = tokenIs0 ? basePoolUnits : ethLiquidityUnits;
  const amount1Desired = tokenIs0 ? ethLiquidityUnits : basePoolUnits;
  const sqrtPriceX96 = computeSqrtPriceX96(amount0Desired, amount1Desired);

  const launchId = `launch_${randomUUID()}`;
  const cleanOrigin = appOrigin.replace(/\/$/, "");
  const metadataUri = `${cleanOrigin}/api/launchpad/metadata/${launchId}`;

  // Step 1: Deploy immutable fixed-supply ERC-20 (no mint/pause/owner)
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

  // Step 2: Approve NonfungiblePositionManager
  const approveData = encodeFunctionData({
    abi: FIXED_SUPPLY_ERC20_ABI,
    functionName: "approve",
    args: [ROBINHOOD_UNISWAP_V3.positionManager, basePoolUnits],
  });

  // Step 3: Uniswap v3 createAndInitializePoolIfNecessary + mint + refundETH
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
        amount0Min: BigInt(0),
        amount1Min: BigInt(0),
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
      to: null,
      data: deployData,
      value: "0",
      label: "Step 1: Deploy Immutable Fixed-Supply ERC-20",
    },
    {
      chainId: ROBINHOOD_CHAIN_ID,
      to: predictedTokenAddress,
      data: approveData,
      value: "0",
      label: "Step 2: Approve Uniswap v3 Position Manager",
    },
    {
      chainId: ROBINHOOD_CHAIN_ID,
      to: ROBINHOOD_UNISWAP_V3.positionManager,
      data: multicallData,
      value: ethLiquidityUnits.toString(),
      label: "Step 3: Initialize & Fund Uniswap v3 Pool",
    },
  ];

  let estimatedInitialBuyTokens: string | null = null;
  if (initialBuyUnits > BigInt(0)) {
    const swapData = encodeFunctionData({
      abi: SWAP_ROUTER_ABI,
      functionName: "exactInputSingle",
      args: [
        {
          tokenIn: weth,
          tokenOut: predictedTokenAddress,
          fee: ROBINHOOD_UNISWAP_V3.defaultFeeTier,
          recipient: creatorAddress,
          amountIn: initialBuyUnits,
          amountOutMinimum: BigInt(0),
          sqrtPriceLimitX96: BigInt(0),
        },
      ],
    });
    evmTransactions.push({
      chainId: ROBINHOOD_CHAIN_ID,
      to: ROBINHOOD_UNISWAP_V3.swapRouter02,
      data: swapData,
      value: initialBuyUnits.toString(),
      label: `Step 4: Creator Initial Buy (${initialBuyAmount} ETH via SwapRouter02)`,
    });
    estimatedInitialBuyTokens = estimateConstantProductBuyTokens(
      basePoolUnits,
      ethLiquidityUnits,
      initialBuyUnits,
      input.decimals,
    );
  }

  const db = getDb();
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
      reviewSummary: {
        tokenName: input.name,
        tokenSymbol: input.symbol,
        category: input.category,
        decimals: input.decimals,
        initialSupply: input.initialSupply,
        initialLiquidity: `${input.initialQuoteLiquidity} ETH + ${input.initialBaseLiquidityPct}% ${input.symbol}`,
        initialBuySummary:
          initialBuyUnits > BigInt(0)
            ? `${initialBuyAmount} ETH (separate wallet tx via SwapRouter02)`
            : null,
        estimatedInitialBuyTokens,
        graduationTarget: null,
        estimatedNetworkFee: "~0.002 ETH (L2 gas)",
        authorityGuarantee:
          "Immutable fixed-supply ERC-20 by construction (no mint(), owner(), pause(), or blacklist() functions)",
        providerLabel: "Uniswap v3 (Robinhood Chain 4663)",
      },
    },
  };
}

export async function confirmRobinhoodTokenLaunch(
  launch: typeof nativeTokenLaunch.$inferSelect,
  input: ConfirmLaunchInput,
  serializeRecord: (
    row: typeof nativeTokenLaunch.$inferSelect,
  ) => NativeLaunchRecord,
): Promise<
  { ok: true; data: NativeLaunchRecord } | { ok: false; error: string }
> {
  const publicClient = createPublicClient({
    transport: http(ROBINHOOD_RPC_URL, { timeout: 10_000 }),
  });

  let receipt;
  try {
    receipt = await publicClient.getTransactionReceipt({
      hash: input.txSignature as `0x${string}`,
    });
  } catch (err) {
    return {
      ok: false,
      error: `Unable to verify transaction on Robinhood Chain: ${
        err instanceof Error ? err.message : "RPC error"
      }`,
    };
  }

  if (!receipt || receipt.status !== "success") {
    const db = getDb();
    await db
      .update(nativeTokenLaunch)
      .set({
        txSignature: input.txSignature,
        launchStatus: "failed",
        errorMessage: "Robinhood Chain transaction reverted or not confirmed",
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
          tokenAddress: launch.tokenMintAddress,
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

  const tokenAddress = launch.tokenMintAddress as Address;
  const expectedTotalSupplyUnits = parseUnits(
    launch.initialSupply,
    launch.decimals,
  );

  if (input.setupTxSignature) {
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
    if (
      deployReceipt.from.toLowerCase() !== launch.creatorWallet.toLowerCase()
    ) {
      return {
        ok: false,
        error: "ERC-20 deployment sender does not match launch creator wallet",
      };
    }
    if (
      deployReceipt.contractAddress?.toLowerCase() !==
      tokenAddress.toLowerCase()
    ) {
      return {
        ok: false,
        error:
          "ERC-20 deployment transaction did not deploy the expected token contract address",
      };
    }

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
  }

  const code = await publicClient.getBytecode({ address: tokenAddress });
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
          address: tokenAddress,
          abi: FIXED_SUPPLY_ERC20_ABI,
          functionName: "name",
        }),
        publicClient.readContract({
          address: tokenAddress,
          abi: FIXED_SUPPLY_ERC20_ABI,
          functionName: "symbol",
        }),
        publicClient.readContract({
          address: tokenAddress,
          abi: FIXED_SUPPLY_ERC20_ABI,
          functionName: "decimals",
        }),
        publicClient.readContract({
          address: tokenAddress,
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

  const poolAddress = await publicClient.readContract({
    address: ROBINHOOD_UNISWAP_V3.factory,
    abi: UNISWAP_V3_FACTORY_ABI,
    functionName: "getPool",
    args: [
      tokenAddress,
      ROBINHOOD_UNISWAP_V3.weth9,
      ROBINHOOD_UNISWAP_V3.defaultFeeTier,
    ],
  });

  if (
    !poolAddress ||
    poolAddress === "0x0000000000000000000000000000000000000000"
  ) {
    return {
      ok: false,
      error:
        "Uniswap v3 pool not found on-chain for this token and WETH9 pair",
    };
  }

  try {
    const [poolToken0, poolToken1, poolFee, slot0] = await Promise.all([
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
    ]);

    const expectedPair = [
      tokenAddress.toLowerCase(),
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
      slot0[0] <= BigInt(0)
    ) {
      return {
        ok: false,
        error:
          "Uniswap v3 pool pair, fee tier, or sqrtPriceX96 initialization check failed",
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

  const confirmedAt = new Date();
  const catalogAsset = await upsertMarketAsset({
    network: "robinhood",
    address: tokenAddress,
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
    poolCreatedAt: confirmedAt,
    providerSource: "uniswap_v3",
  });

  const db = getDb();
  const [updated] = await db
    .update(nativeTokenLaunch)
    .set({
      assetId: catalogAsset.id,
      poolAddress,
      txSignature: input.txSignature,
      launchStatus: "confirmed",
      authoritiesRevoked: true,
      errorMessage: null,
      confirmedAt,
    })
    .where(eq(nativeTokenLaunch.id, launch.id))
    .returning();

  try {
    await verifyAndAssessAsset("robinhood", tokenAddress);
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
        tokenAddress: updated.tokenMintAddress,
        txReference: input.txSignature,
        status: "confirmed",
        isFeeGenerating: false,
      },
    });
  }

  return { ok: true, data: serializeRecord(updated) };
}
