import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import {
  createPublicClient,
  encodeFunctionData,
  formatEther,
  getAddress,
  http,
  isAddress,
  parseEventLogs,
  zeroAddress,
  type Address,
  type PublicClient,
} from "viem";
import { requireTokenCreationCapability } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import { marketAsset, nativeTokenLaunch, platformFeeLedger } from "@/lib/db/schema";
import {
  PLATFORM_ACTIVITY_EVENTS,
  recordIdempotentPlatformActivity,
} from "@/lib/services/activity";
import { computeAssetUsdFixedPoint } from "@/lib/services/fee-ledger";
import {
  upsertMarketAsset,
  upsertMarketPool,
} from "@/lib/services/market-catalog";
import { verifyAndAssessAsset } from "@/lib/services/verification";
import { requireOwnedWallet } from "@/lib/wallet/service";
import {
  HAFNIR_BONDING_FACTORY_ABI,
  HAFNIR_BONDING_POOL_ABI,
} from "./bonding-curve-artifact";
import {
  applySlippageMinOut,
  computeOneUsdInEthWei,
  decimalToUnits,
  FEE_PRICE_TOLERANCE_BPS,
  resolveRobinhoodTreasuryAddress,
  ROBINHOOD_CHAIN_ID,
  ROBINHOOD_CREATION_FEE_USD,
  ROBINHOOD_RPC_URL,
  ROBINHOOD_UNISWAP_V3,
} from "./robinhood-launchpad";
import type {
  ConfirmLaunchInput,
  EvmLaunchTransactionStep,
  NativeLaunchRecord,
  PrepareLaunchInput,
  PreparedLaunchResponse,
} from "./types";

const CURVE_ALLOCATION_BPS = BigInt(8_000); // 80% curve, 20% LP
const BPS_DENOMINATOR = BigInt(10_000);
const FEE_BPS = BigInt(100); // 1.00%
const DUPLICATE_PREPARE_WINDOW_MS = 2 * 60 * 1000;

export function resolveRobinhoodBondingFactoryAddress():
  | { ok: true; address: Address }
  | { ok: false; error: string } {
  const raw = process.env.HAFNIR_ROBINHOOD_BONDING_FACTORY_ADDRESS?.trim();
  if (!raw) {
    return {
      ok: false,
      error:
        "HAFNIR_ROBINHOOD_BONDING_FACTORY_ADDRESS is not configured. Deploy HafnirBondingCurveFactory on Robinhood Chain (4663) or use Instant Pool.",
    };
  }
  if (!isAddress(raw)) {
    return {
      ok: false,
      error:
        "HAFNIR_ROBINHOOD_BONDING_FACTORY_ADDRESS is not a valid EVM address.",
    };
  }
  const checksummed = getAddress(raw);
  if (checksummed === zeroAddress) {
    return {
      ok: false,
      error:
        "HAFNIR_ROBINHOOD_BONDING_FACTORY_ADDRESS cannot be the zero address.",
    };
  }
  return { ok: true, address: checksummed };
}

export interface VerifiedBondingFactoryOnChain {
  factoryAddress: Address;
  positionManager: Address;
  weth9: Address;
  feeRecipient: Address;
  defaultVirtualEthReserve: bigint;
  defaultGraduationEthTarget: bigint;
}

export async function verifyBondingFactoryOnChain(
  client: PublicClient,
  factoryAddress: Address,
): Promise<
  | { ok: true; data: VerifiedBondingFactoryOnChain }
  | { ok: false; error: string }
> {
  try {
    const chainId = await client.getChainId();
    if (chainId !== ROBINHOOD_CHAIN_ID) {
      return {
        ok: false,
        error: `Unexpected EVM chain ID ${chainId}; expected Robinhood Chain (${ROBINHOOD_CHAIN_ID}).`,
      };
    }

    const code = await client.getBytecode({ address: factoryAddress });
    if (!code || code === "0x") {
      return {
        ok: false,
        error: `HafnirBondingCurveFactory (${factoryAddress}) has no deployed bytecode on Robinhood Chain.`,
      };
    }

    const [
      positionManager,
      weth9,
      feeRecipient,
      defaultVirtualEthReserve,
      defaultGraduationEthTarget,
    ] = await Promise.all([
      client.readContract({
        address: factoryAddress,
        abi: HAFNIR_BONDING_FACTORY_ABI,
        functionName: "POSITION_MANAGER",
      }),
      client.readContract({
        address: factoryAddress,
        abi: HAFNIR_BONDING_FACTORY_ABI,
        functionName: "WETH9",
      }),
      client.readContract({
        address: factoryAddress,
        abi: HAFNIR_BONDING_FACTORY_ABI,
        functionName: "FEE_RECIPIENT",
      }),
      client.readContract({
        address: factoryAddress,
        abi: HAFNIR_BONDING_FACTORY_ABI,
        functionName: "DEFAULT_VIRTUAL_ETH_RESERVE",
      }),
      client.readContract({
        address: factoryAddress,
        abi: HAFNIR_BONDING_FACTORY_ABI,
        functionName: "DEFAULT_GRADUATION_ETH_TARGET",
      }),
    ]);

    if (
      getAddress(positionManager) !==
        getAddress(ROBINHOOD_UNISWAP_V3.positionManager) ||
      getAddress(weth9) !== getAddress(ROBINHOOD_UNISWAP_V3.weth9)
    ) {
      return {
        ok: false,
        error:
          "Bonding factory Uniswap v3 PositionManager or WETH9 does not match Robinhood Chain 4663 deployments.",
      };
    }

    return {
      ok: true,
      data: {
        factoryAddress,
        positionManager: getAddress(positionManager),
        weth9: getAddress(weth9),
        feeRecipient: getAddress(feeRecipient),
        defaultVirtualEthReserve,
        defaultGraduationEthTarget,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: `Failed to verify HafnirBondingCurveFactory on-chain: ${
        err instanceof Error ? err.message : "RPC error"
      }`,
    };
  }
}

export function computeBondingCurveBuyQuote(params: {
  virtualEthReserve: bigint;
  virtualTokenReserve: bigint;
  curveTokenReserve: bigint;
  grossEthIn: bigint;
}): { tokensOut: bigint; feeEth: bigint; netEthIn: bigint } {
  if (params.grossEthIn <= BigInt(0) || params.virtualEthReserve <= BigInt(0)) {
    return { tokensOut: BigInt(0), feeEth: BigInt(0), netEthIn: BigInt(0) };
  }
  const feeEth = (params.grossEthIn * FEE_BPS) / BPS_DENOMINATOR;
  const netEthIn = params.grossEthIn - feeEth;
  let tokensOut =
    (params.virtualTokenReserve * netEthIn) /
    (params.virtualEthReserve + netEthIn);
  if (tokensOut > params.curveTokenReserve) {
    tokensOut = params.curveTokenReserve;
  }
  return { tokensOut, feeEth, netEthIn };
}

export function computeBondingCurveSellQuote(params: {
  virtualEthReserve: bigint;
  virtualTokenReserve: bigint;
  realEthReserve: bigint;
  tokenAmountIn: bigint;
}): { netEthOut: bigint; feeEth: bigint; grossEthOut: bigint } {
  if (
    params.tokenAmountIn <= BigInt(0) ||
    params.virtualTokenReserve <= BigInt(0)
  ) {
    return { netEthOut: BigInt(0), feeEth: BigInt(0), grossEthOut: BigInt(0) };
  }
  let grossEthOut =
    (params.virtualEthReserve * params.tokenAmountIn) /
    (params.virtualTokenReserve + params.tokenAmountIn);
  if (grossEthOut > params.realEthReserve) {
    grossEthOut = params.realEthReserve;
  }
  const feeEth = (grossEthOut * FEE_BPS) / BPS_DENOMINATOR;
  return { netEthOut: grossEthOut - feeEth, feeEth, grossEthOut };
}

export async function prepareRobinhoodBondingLaunch(
  userId: string,
  input: PrepareLaunchInput,
  appOrigin: string,
  clientOverride?: PublicClient,
): Promise<
  { ok: true; data: PreparedLaunchResponse } | { ok: false; error: string }
> {
  const authz = await requireTokenCreationCapability(userId);
  if (!authz.ok) return { ok: false, error: authz.error };

  if (!isAddress(input.creatorWallet)) {
    return { ok: false, error: "Invalid EVM creator wallet address" };
  }
  const creatorAddress = getAddress(input.creatorWallet);

  const ownedWallet = await requireOwnedWallet({
    userId,
    chainFamily: "evm",
    address: creatorAddress,
  });
  if (!ownedWallet.ok) return { ok: false, error: ownedWallet.error };

  const treasuryCfg = resolveRobinhoodTreasuryAddress();
  if (!treasuryCfg.ok) return treasuryCfg;

  const factoryCfg = resolveRobinhoodBondingFactoryAddress();
  if (!factoryCfg.ok) return factoryCfg;

  const feeQuoteRes = await computeOneUsdInEthWei();
  if (!feeQuoteRes.ok) return feeQuoteRes;
  const feeQuote = feeQuoteRes.data;

  const totalSupplyUnits = decimalToUnits(input.initialSupply, 18);
  if (totalSupplyUnits <= BigInt(0)) {
    return { ok: false, error: "Initial supply must be greater than 0" };
  }

  const publicClient =
    clientOverride ??
    createPublicClient({
      transport: http(ROBINHOOD_RPC_URL, { timeout: 10_000 }),
    });

  const factoryVerify = await verifyBondingFactoryOnChain(
    publicClient,
    factoryCfg.address,
  );
  if (!factoryVerify.ok) return factoryVerify;

  const db = getDb();
  const duplicateCutoff = new Date(Date.now() - DUPLICATE_PREPARE_WINDOW_MS);
  const existingPending = await db
    .select({ id: nativeTokenLaunch.id })
    .from(nativeTokenLaunch)
    .where(
      and(
        eq(nativeTokenLaunch.creatorUserId, userId),
        eq(nativeTokenLaunch.network, "robinhood"),
        eq(nativeTokenLaunch.tokenSymbol, input.symbol),
        inArray(nativeTokenLaunch.launchStatus, [
          "awaiting_signature",
          "submitted",
        ]),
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

  const initialBuyAmount = input.initialBuyAmount?.trim() || "";
  const initialBuyUnits =
    initialBuyAmount && Number(initialBuyAmount) > 0
      ? decimalToUnits(initialBuyAmount, 18)
      : BigInt(0);

  const curveTokens =
    (totalSupplyUnits * CURVE_ALLOCATION_BPS) / BPS_DENOMINATOR;
  const slippageBps = input.slippageBps ?? 500;

  let minInitialTokensOut = BigInt(0);
  let estimatedInitialBuyTokens: string | null = null;
  if (initialBuyUnits > BigInt(0)) {
    const buyQuote = computeBondingCurveBuyQuote({
      virtualEthReserve: factoryVerify.data.defaultVirtualEthReserve,
      virtualTokenReserve: curveTokens,
      curveTokenReserve: curveTokens,
      grossEthIn: initialBuyUnits,
    });
    minInitialTokensOut = applySlippageMinOut(buyQuote.tokensOut, slippageBps);
    const whole = buyQuote.tokensOut / BigInt(10) ** BigInt(18);
    estimatedInitialBuyTokens = whole.toLocaleString("en-US");
  }

  const launchId = `launch_${randomUUID()}`;
  const cleanOrigin = appOrigin.replace(/\/$/, "");
  const metadataUri = `${cleanOrigin}/api/launchpad/metadata/${launchId}`;
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 1800);

  const createCurveData = encodeFunctionData({
    abi: HAFNIR_BONDING_FACTORY_ABI,
    functionName: "createTokenAndCurve",
    args: [
      input.name,
      input.symbol,
      totalSupplyUnits,
      minInitialTokensOut,
      deadline,
    ],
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
      to: factoryVerify.data.factoryAddress,
      data: createCurveData,
      value: initialBuyUnits.toString(),
      label:
        initialBuyUnits > BigInt(0)
          ? `Step 2: Deploy Token & Bonding Curve + Initial Buy (${initialBuyAmount} ETH)`
          : "Step 2: Deploy Immutable Token & Bonding Curve",
      stepKind: "init_pool",
    },
  ];

  const gradTargetEth = formatEther(
    factoryVerify.data.defaultGraduationEthTarget,
  );
  // Placeholder address until confirmed from HafnirCurveCreated event
  const pendingTokenPlaceholder = `pending_${launchId}`;

  await db.insert(nativeTokenLaunch).values({
    id: launchId,
    creatorUserId: userId,
    creatorWallet: creatorAddress,
    network: "robinhood",
    launchMechanism: "bonding_curve",
    launchPlatform: "hafnir",
    launchProvider: "hafnir_bonding_v1",
    category: input.category,
    tokenMintAddress: pendingTokenPlaceholder,
    tokenName: input.name,
    tokenSymbol: input.symbol,
    decimals: 18,
    description: input.description || null,
    imageUrl: input.imageUrl || null,
    websiteUrl: input.websiteUrl || null,
    xUrl: input.xUrl || null,
    telegramUrl: input.telegramUrl || null,
    discordUrl: input.discordUrl || null,
    metadataUri,
    initialSupply: input.initialSupply,
    initialLiquidity: null,
    initialBuyAmount: initialBuyAmount || null,
    graduationThreshold: `${gradTargetEth} ETH`,
    authoritiesRevoked: true,
    quoteMintAddress: ROBINHOOD_UNISWAP_V3.weth9,
    quoteSymbol: "ETH",
    poolAddress: null,
    curveAddress: null,
    creationFeeAmountWei: feeQuote.feeWei.toString(),
    creationFeeEthPriceUsd: feeQuote.ethPriceUsd,
    creationFeeUsdAmount: ROBINHOOD_CREATION_FEE_USD,
    creationFeeRecipient: treasuryCfg.address,
    launchStatus: "awaiting_signature",
  });

  await recordIdempotentPlatformActivity({
    id: `activity_launch_${launchId}_prepared`,
    userId,
    category: "launchpad",
    eventType: PLATFORM_ACTIVITY_EVENTS.TOKEN_LAUNCH_PREPARED,
    title: `Prepared ${input.symbol} Bonding Curve`,
    detail: `Prepared HAFNIR Bonding Curve launch for ${input.name} (${input.symbol}) on Robinhood Chain`,
    metadata: {
      launchId,
      network: "robinhood",
      productCategory: "launchpad",
      launchMechanism: "bonding_curve",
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
      launchMechanism: "bonding_curve",
      launchProvider: "hafnir_bonding_v1",
      tokenMintAddress: pendingTokenPlaceholder,
      poolAddress: null,
      curveAddress: null,
      metadataUri,
      quoteMintAddress: ROBINHOOD_UNISWAP_V3.weth9,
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
        decimals: 18,
        initialSupply: input.initialSupply,
        initialLiquidity: `Bonding Curve (80% curve / 20% Uniswap v3 LP -> ${gradTargetEth} ETH graduation)`,
        initialBuySummary:
          initialBuyUnits > BigInt(0)
            ? `${initialBuyAmount} ETH (atomic with curve creation)`
            : null,
        estimatedInitialBuyTokens,
        graduationTarget: `${gradTargetEth} ETH`,
        estimatedNetworkFee: "~0.002 ETH (L2 gas)",
        creationFeeSummary: `$${ROBINHOOD_CREATION_FEE_USD} (~${feeQuote.feeEthFormatted} ETH @ $${feeQuote.ethPriceUsd}/ETH)`,
        authorityGuarantee:
          "Immutable fixed-supply ERC-20; 100% of supply locked in bonding curve & burned Uniswap v3 LP",
        providerLabel: "HAFNIR Bonding Curve (Robinhood Chain 4663)",
      },
    },
  };
}

export async function confirmRobinhoodBondingLaunch(
  launch: typeof nativeTokenLaunch.$inferSelect,
  input: ConfirmLaunchInput,
  serializeRecord: (
    row: typeof nativeTokenLaunch.$inferSelect,
  ) => NativeLaunchRecord,
  clientOverride?: PublicClient,
): Promise<
  { ok: true; data: NativeLaunchRecord } | { ok: false; error: string }
> {
  if (launch.launchStatus === "confirmed") {
    if (launch.txSignature?.toLowerCase() === input.txSignature.toLowerCase()) {
      return { ok: true, data: serializeRecord(launch) };
    }
    return {
      ok: false,
      error:
        "Duplicate submission rejected: this launch is already confirmed with a different transaction.",
    };
  }

  const treasuryCfg = resolveRobinhoodTreasuryAddress();
  if (!treasuryCfg.ok) return treasuryCfg;

  const factoryCfg = resolveRobinhoodBondingFactoryAddress();
  if (!factoryCfg.ok) return factoryCfg;

  if (!input.creationFeeTxHash) {
    return {
      ok: false,
      error:
        "Creation fee transaction hash (creationFeeTxHash) is required to verify the $1 HAFNIR launch fee.",
    };
  }

  const publicClient =
    clientOverride ??
    createPublicClient({
      transport: http(ROBINHOOD_RPC_URL, { timeout: 10_000 }),
    });

  // 1. Verify $1 Creation Fee tx
  const [feeReceipt, feeTx] = await Promise.all([
    publicClient.getTransactionReceipt({
      hash: input.creationFeeTxHash as `0x${string}`,
    }),
    publicClient.getTransaction({
      hash: input.creationFeeTxHash as `0x${string}`,
    }),
  ]);

  if (!feeReceipt || feeReceipt.status !== "success") {
    return { ok: false, error: "$1 creation fee transaction failed." };
  }
  if (feeReceipt.from.toLowerCase() !== launch.creatorWallet.toLowerCase()) {
    return { ok: false, error: "Creation fee sender mismatch." };
  }
  if (feeReceipt.to?.toLowerCase() !== treasuryCfg.address.toLowerCase()) {
    return { ok: false, error: "Creation fee recipient mismatch." };
  }
  if (launch.creationFeeAmountWei) {
    const minAcceptable =
      (BigInt(launch.creationFeeAmountWei) *
        BigInt(10_000 - FEE_PRICE_TOLERANCE_BPS)) /
      BigInt(10_000);
    if (feeTx.value < minAcceptable || feeTx.value <= BigInt(0)) {
      return { ok: false, error: "Creation fee amount below tolerance floor." };
    }
  }

  // 2. Verify Bonding Curve Creation tx & decode HafnirCurveCreated
  const curveReceipt = await publicClient.getTransactionReceipt({
    hash: input.txSignature as `0x${string}`,
  });
  if (!curveReceipt || curveReceipt.status !== "success") {
    return { ok: false, error: "Bonding curve creation transaction failed." };
  }
  if (curveReceipt.from.toLowerCase() !== launch.creatorWallet.toLowerCase()) {
    return { ok: false, error: "Bonding curve creator sender mismatch." };
  }
  if (curveReceipt.to?.toLowerCase() !== factoryCfg.address.toLowerCase()) {
    return {
      ok: false,
      error: "Transaction did not target HafnirBondingCurveFactory.",
    };
  }

  const curveLogs = parseEventLogs({
    abi: HAFNIR_BONDING_FACTORY_ABI,
    logs: curveReceipt.logs,
    eventName: "HafnirCurveCreated",
  });
  const created = curveLogs.find(
    (l) => l.args.creator.toLowerCase() === launch.creatorWallet.toLowerCase(),
  );
  if (!created) {
    return {
      ok: false,
      error: "Receipt is missing verified HafnirCurveCreated event.",
    };
  }

  const tokenAddress = getAddress(created.args.token);
  const curvePoolAddress = getAddress(created.args.pool);

  const [graduated, progressBps, uniswapPool] = await Promise.all([
    publicClient.readContract({
      address: curvePoolAddress,
      abi: HAFNIR_BONDING_POOL_ABI,
      functionName: "graduated",
    }),
    publicClient.readContract({
      address: curvePoolAddress,
      abi: HAFNIR_BONDING_POOL_ABI,
      functionName: "getProgressBps",
    }),
    publicClient.readContract({
      address: curvePoolAddress,
      abi: HAFNIR_BONDING_POOL_ABI,
      functionName: "uniswapPool",
    }),
  ]);

  const progressPct = Number(progressBps) / 100;
  const confirmedAt = new Date();

  const catalogAsset = await upsertMarketAsset({
    network: "robinhood",
    address: tokenAddress,
    name: launch.tokenName,
    symbol: launch.tokenSymbol,
    decimals: 18,
    logoUrl: launch.imageUrl?.startsWith("data:image/")
      ? launch.metadataUri.replace("/metadata/", "/image/")
      : (launch.imageUrl ?? null),
    metadataUri: launch.metadataUri,
    origin: "hafnir_bonding",
    launchPlatform: "hafnir",
    graduated: Boolean(graduated),
    bondingCurveProgressPct: progressPct,
    primaryPoolAddress:
      graduated && uniswapPool !== zeroAddress ? getAddress(uniswapPool) : curvePoolAddress,
    providerSource: "hafnir_bonding_v1",
    tokenCreatedAt: confirmedAt,
  });

  await upsertMarketPool({
    network: "robinhood",
    poolAddress: curvePoolAddress,
    baseAssetId: catalogAsset.id,
    quoteSymbol: "ETH",
    quoteAddress: ROBINHOOD_UNISWAP_V3.weth9,
    dexId: "hafnir_bonding_v1",
    feeTierBps: 100,
    poolCreatedAt: confirmedAt,
    providerSource: "hafnir_bonding_v1",
  });

  const db = getDb();
  const [updated] = await db
    .update(nativeTokenLaunch)
    .set({
      assetId: catalogAsset.id,
      tokenMintAddress: tokenAddress,
      poolAddress: curvePoolAddress,
      curveAddress: curvePoolAddress,
      txSignature: input.txSignature,
      creationFeeTxHash: input.creationFeeTxHash,
      creationFeeAmountWei: feeTx.value.toString(),
      creationFeeRecipient: treasuryCfg.address,
      graduated: Boolean(graduated),
      graduatedPoolAddress:
        graduated && uniswapPool !== zeroAddress ? getAddress(uniswapPool) : null,
      launchStatus: graduated ? "graduated" : "confirmed",
      authoritiesRevoked: true,
      errorMessage: null,
      confirmedAt,
    })
    .where(eq(nativeTokenLaunch.id, launch.id))
    .returning();

  if (updated.creatorUserId) {
    const computed = updated.creationFeeEthPriceUsd
      ? computeAssetUsdFixedPoint({
          amountRaw: feeTx.value.toString(),
          assetDecimals: 18,
          priceUsd: updated.creationFeeEthPriceUsd,
        })
      : null;

    await db
      .insert(platformFeeLedger)
      .values({
        id: `fee_launch_${updated.id}`,
        idempotencyKey: `launch_fee:${updated.id}`,
        network: "robinhood",
        chainId: ROBINHOOD_CHAIN_ID,
        productCategory: "launchpad",
        venue: "hafnir_bonding_v1",
        solanaExecutionId: null,
        evmExecutionId: null,
        launchId: updated.id,
        txReference: input.creationFeeTxHash,
        eventName: "CreationFeeTransfer",
        eventLogIndex: null,
        tokenAddress,
        direction: "creation_fee",
        feeAssetAddress: zeroAddress,
        feeAssetSymbol: "ETH",
        feeAssetDecimals: 18,
        feeBps: 0,
        feeAmountRaw: feeTx.value.toString(),
        feeRecipient: treasuryCfg.address,
        feeAccount: treasuryCfg.address,
        usdValuationStatus: computed ? "available" : "unavailable",
        feeAssetPriceUsd: computed?.assetPriceUsd ?? null,
        feeUsdAmount: computed?.usdAmount ?? null,
        valuationSource: computed ? "CoinGecko:launchpad_prepare" : null,
        valuedAt: computed ? confirmedAt : null,
        traderUserId: updated.creatorUserId,
        traderWallet: updated.creatorWallet,
        creatorUserId: updated.creatorUserId,
        creatorWallet: updated.creatorWallet,
        referrerUserId: null,
        attributionStatus: "trader_only",
        reconciliationStatus: "reconciled",
        confirmedAt,
        reconciledAt: new Date(),
      })
      .onConflictDoNothing();
  }

  try {
    await verifyAndAssessAsset("robinhood", tokenAddress, { forceRefresh: true });
  } catch {
    // Non-fatal
  }

  return { ok: true, data: serializeRecord(updated) };
}

export async function syncRobinhoodBondingGraduation(
  poolAddress: string,
  clientOverride?: PublicClient,
): Promise<
  | { ok: true; graduated: boolean; uniswapPool: string | null }
  | { ok: false; error: string }
> {
  if (!isAddress(poolAddress)) {
    return { ok: false, error: "Invalid bonding curve pool address" };
  }
  const pool = getAddress(poolAddress);
  const client =
    clientOverride ??
    createPublicClient({
      transport: http(ROBINHOOD_RPC_URL, { timeout: 10_000 }),
    });

  const [graduated, uniswapPool, progressBps] = await Promise.all([
    client.readContract({
      address: pool,
      abi: HAFNIR_BONDING_POOL_ABI,
      functionName: "graduated",
    }),
    client.readContract({
      address: pool,
      abi: HAFNIR_BONDING_POOL_ABI,
      functionName: "uniswapPool",
    }),
    client.readContract({
      address: pool,
      abi: HAFNIR_BONDING_POOL_ABI,
      functionName: "getProgressBps",
    }),
  ]);

  const resolvedUniPool =
    uniswapPool !== zeroAddress ? getAddress(uniswapPool) : null;

  const db = getDb();
  const launch = await db.query.nativeTokenLaunch.findFirst({
    where: eq(nativeTokenLaunch.curveAddress, pool),
  });
  if (launch) {
    await db
      .update(nativeTokenLaunch)
      .set({
        graduated: Boolean(graduated),
        graduatedPoolAddress: resolvedUniPool,
        launchStatus: graduated ? "graduated" : launch.launchStatus,
      })
      .where(eq(nativeTokenLaunch.id, launch.id));

    if (launch.assetId) {
      await db
        .update(marketAsset)
        .set({
          graduated: Boolean(graduated),
          bondingCurveProgressPct: Number(progressBps) / 100,
          primaryPoolAddress: resolvedUniPool ?? pool,
        })
        .where(eq(marketAsset.id, launch.assetId));
    }
  }

  return { ok: true, graduated: Boolean(graduated), uniswapPool: resolvedUniPool };
}
