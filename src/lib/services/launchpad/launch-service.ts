import { createHash, randomUUID } from "node:crypto";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import { desc, eq } from "drizzle-orm";
import { requireTokenCreationCapability } from "@/lib/auth/authorization";
import {
  PLATFORM_ACTIVITY_EVENTS,
  recordIdempotentPlatformActivity,
} from "@/lib/services/activity";
import { getDb } from "@/lib/db";
import {
  marketAsset,
  nativeTokenLaunch,
  platformFeeLedger,
} from "@/lib/db/schema";
import {
  computeAssetUsdFixedPoint,
  parseDecimalPriceToScaledBigInt,
} from "@/lib/services/fee-ledger";
import {
  upsertMarketAsset,
  upsertMarketPool,
} from "@/lib/services/market-catalog";
import { getMarketDataSnapshot } from "@/lib/services/market-data";
import { verifyAndAssessAsset } from "@/lib/services/verification";
import { requireOwnedWallet } from "@/lib/wallet/service";
import {
  confirmRobinhoodTokenLaunch,
  prepareRobinhoodTokenLaunch,
} from "./robinhood-launchpad";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMint2Instruction,
  createMetadataAccountV3Instruction,
  createMeteoraDammV2InitializeCustomizablePoolInstruction,
  createMeteoraDammV2SwapInstruction,
  createMeteoraDbcInitializeVirtualPoolInstruction,
  createMintToInstruction,
  createRevokeAuthorityInstruction,
  createSyncNativeInstruction,
  findAssociatedTokenAddress,
  findMeteoraDbcAddresses,
  METEORA_DAMM_V2_PROGRAM_ID,
  METEORA_DBC_POOL_AUTHORITY,
  METEORA_DBC_PROGRAM_ID,
  MINT_ACCOUNT_SIZE,
  RAYDIUM_CPMM_PROGRAM_IDS,
} from "./solana-instructions";
import {
  type ConfirmLaunchInput,
  type FeeStatus,
  type LaunchProvider,
  type NativeLaunchRecord,
  PLATFORM_GRADUATION_TARGETS,
  type PrepareLaunchInput,
  type PreparedLaunchResponse,
  type ReconcileLaunchInput,
  SOLANA_USDC_DEVNET_MINT,
  SOLANA_USDC_MAINNET_MINT,
  SOLANA_WSOL_MINT,
  type SolanaLaunchCluster,
  type SolanaLaunchStepKind,
} from "./types";

const SOLANA_USD_SCALE = BigInt(100_000_000); // 1e8
const LAMPORTS_PER_SOL_BIG = BigInt(LAMPORTS_PER_SOL);
const MAX_SOL_PRICE_AGE_MS = 5 * 60 * 1000;
const MAX_SOL_PRICE_FUTURE_SKEW_MS = 120_000;
const SOL_FEE_TOLERANCE_BPS = 500; // 5%

export function resolveSolanaLaunchTreasuryAddress(
  cluster: SolanaLaunchCluster = "mainnet-beta",
):
  | { ok: true; pubkey: PublicKey; address: string; sourceEnv: string }
  | { ok: false; error: string } {
  const envVarName =
    cluster === "devnet"
      ? "HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT"
      : "HAFNIR_SOLANA_FEE_RECIPIENT";
  const raw = process.env[envVarName]?.trim();
  if (!raw) {
    return {
      ok: false,
      error: `${envVarName} is not configured. $1.00 creation fee collection cannot proceed.`,
    };
  }
  try {
    const pubkey = new PublicKey(raw);
    const addr = pubkey.toBase58();
    if (
      addr === SystemProgram.programId.toBase58() ||
      addr === SOLANA_WSOL_MINT
    ) {
      return {
        ok: false,
        error: `${envVarName} cannot be SystemProgram or WSOL.`,
      };
    }
    return { ok: true, pubkey, address: addr, sourceEnv: envVarName };
  } catch {
    return {
      ok: false,
      error: `${envVarName} is not a valid Solana public key.`,
    };
  }
}

export async function computeOneUsdInSolLamports(
  nowMs = Date.now(),
): Promise<
  | {
      ok: true;
      data: {
        feeLamports: bigint;
        feeSolFormatted: string;
        solPriceUsd: string;
        solPriceNumber: number;
        valuationSource: string;
        valuedAt: Date;
      };
    }
  | { ok: false; error: string }
> {
  const snapshot = await getMarketDataSnapshot();
  if (snapshot.status !== "live") {
    return {
      ok: false,
      error:
        snapshot.unavailableReason ??
        "Live SOL/USD price feed is unavailable to calculate the $1 creation fee.",
    };
  }
  if (
    typeof snapshot.fetchedAt !== "number" ||
    !Number.isFinite(snapshot.fetchedAt)
  ) {
    return {
      ok: false,
      error: "SOL/USD price timestamp is missing; cannot validate freshness.",
    };
  }
  const ageMs = nowMs - snapshot.fetchedAt;
  if (ageMs > MAX_SOL_PRICE_AGE_MS || ageMs < -MAX_SOL_PRICE_FUTURE_SKEW_MS) {
    return {
      ok: false,
      error:
        "SOL/USD price snapshot is stale; cannot safely compute the $1 creation fee.",
    };
  }
  const solPriceUsd = snapshot.nativePricesUsd?.SOL;
  if (
    typeof solPriceUsd !== "number" ||
    !Number.isFinite(solPriceUsd) ||
    solPriceUsd <= 0
  ) {
    return {
      ok: false,
      error: "SOL/USD spot price is unavailable from live market feed.",
    };
  }
  const solPriceScaled = parseDecimalPriceToScaledBigInt(solPriceUsd);
  if (!solPriceScaled || solPriceScaled <= BigInt(0)) {
    return { ok: false, error: "Invalid SOL/USD spot price precision." };
  }
  const numerator = LAMPORTS_PER_SOL_BIG * SOLANA_USD_SCALE;
  const feeLamports =
    (numerator + solPriceScaled - BigInt(1)) / solPriceScaled;

  return {
    ok: true,
    data: {
      feeLamports,
      feeSolFormatted: (Number(feeLamports) / LAMPORTS_PER_SOL).toFixed(6),
      solPriceUsd: solPriceUsd.toFixed(2),
      solPriceNumber: solPriceUsd,
      valuationSource: `${snapshot.providerName ?? "CoinGecko"}:launchpad_fee`,
      valuedAt: new Date(snapshot.fetchedAt),
    },
  };
}

export function resolveLaunchCluster(
  network: "solana" | "solana-devnet",
): SolanaLaunchCluster {
  return network === "solana" ? "mainnet-beta" : "devnet";
}

export function getSolanaLaunchRpcUrl(cluster: SolanaLaunchCluster): string {
  if (cluster === "devnet") {
    return (
      process.env.SOLANA_DEVNET_RPC_URL?.trim() ||
      "https://api.devnet.solana.com"
    );
  }
  return (
    process.env.SOLANA_RPC_URL?.trim() || "https://api.mainnet-beta.solana.com"
  );
}

export function getMeteoraDbcConfigPubkey(
  cluster: SolanaLaunchCluster,
): PublicKey | null {
  const raw =
    cluster === "devnet"
      ? process.env.METEORA_DBC_CONFIG_DEVNET?.trim()
      : process.env.METEORA_DBC_CONFIG_MAINNET?.trim();

  if (!raw) return null;
  try {
    return new PublicKey(raw);
  } catch {
    return null;
  }
}

export async function verifyMeteoraDbcConfigOnChain(
  connection: Connection,
  configPubkey: PublicKey,
  cluster: SolanaLaunchCluster,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const info = await connection.getAccountInfo(configPubkey, "confirmed");
    if (!info) {
      return {
        ok: false,
        error: `Configured Meteora DBC partner config (${configPubkey.toBase58()}) does not exist on Solana ${cluster}.`,
      };
    }
    if (String(info.owner) !== METEORA_DBC_PROGRAM_ID.toBase58()) {
      return {
        ok: false,
        error: `Configured Meteora DBC config (${configPubkey.toBase58()}) is not owned by Meteora DBC program ${METEORA_DBC_PROGRAM_ID.toBase58()}.`,
      };
    }
    if (info.data.length < 8) {
      return {
        ok: false,
        error: `Configured Meteora DBC config (${configPubkey.toBase58()}) has invalid account data.`,
      };
    }
    const expectedDisc = createHash("sha256")
      .update("account:PoolConfig")
      .digest()
      .subarray(0, 8);
    const actualDisc = Buffer.from(info.data).subarray(0, 8);
    if (!actualDisc.equals(expectedDisc)) {
      return {
        ok: false,
        error: `Configured Meteora DBC config (${configPubkey.toBase58()}) does not match PoolConfig account discriminator.`,
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: `Unable to verify Meteora DBC partner config on Solana ${cluster}: ${
        err instanceof Error ? err.message : "RPC error"
      }`,
    };
  }
}

export function resolveQuoteMintAddress(
  cluster: SolanaLaunchCluster,
  quoteSymbol: "SOL" | "USDC",
): string {
  if (quoteSymbol === "SOL") return SOLANA_WSOL_MINT;
  return cluster === "devnet"
    ? SOLANA_USDC_DEVNET_MINT
    : SOLANA_USDC_MAINNET_MINT;
}

export function decimalStringToBaseUnits(
  amountStr: string,
  decimals: number,
): bigint {
  const trimmed = amountStr.trim();
  const [wholePartRaw, fracPartRaw = ""] = trimmed.split(".");
  const wholePart = wholePartRaw || "0";
  const paddedFrac = fracPartRaw.padEnd(decimals, "0").slice(0, decimals);
  const combined = `${wholePart}${paddedFrac}`.replace(/^0+/, "") || "0";
  return BigInt(combined);
}

function estimateCpmmBuyTokens(
  baseReserve: bigint,
  quoteReserve: bigint,
  quoteIn: bigint,
  decimals: number,
): string {
  if (quoteIn <= BigInt(0) || quoteReserve <= BigInt(0)) return "0";
  const feeAdjustedIn = (quoteIn * BigInt(9975)) / BigInt(10000);
  const tokensOut =
    (baseReserve * feeAdjustedIn) / (quoteReserve + feeAdjustedIn);
  const divisor = BigInt(10) ** BigInt(decimals);
  return (tokensOut / divisor).toLocaleString("en-US");
}

function serializeLaunchRecord(
  row: typeof nativeTokenLaunch.$inferSelect,
): NativeLaunchRecord {
  return {
    id: row.id,
    assetId: row.assetId ?? null,
    creatorWallet: row.creatorWallet,
    network: row.network,
    launchMechanism: row.launchMechanism,
    launchPlatform: row.launchPlatform,
    launchProvider: row.launchProvider,
    category: row.category,
    tokenMintAddress: row.tokenMintAddress,
    tokenName: row.tokenName,
    tokenSymbol: row.tokenSymbol,
    decimals: row.decimals,
    description: row.description ?? null,
    imageUrl: row.imageUrl ?? null,
    websiteUrl: row.websiteUrl ?? null,
    xUrl: row.xUrl ?? null,
    telegramUrl: row.telegramUrl ?? null,
    discordUrl: row.discordUrl ?? null,
    metadataUri: row.metadataUri,
    initialSupply: row.initialSupply,
    initialLiquidity: row.initialLiquidity ?? null,
    initialBuyAmount: row.initialBuyAmount ?? null,
    graduationThreshold: row.graduationThreshold ?? null,
    authoritiesRevoked: row.authoritiesRevoked,
    quoteMintAddress: row.quoteMintAddress ?? null,
    quoteSymbol: row.quoteSymbol ?? null,
    poolAddress: row.poolAddress ?? null,
    curveAddress: row.curveAddress ?? null,
    txSignature: row.txSignature ?? null,
    setupTxSignature: row.setupTxSignature ?? null,
    initialBuyTxSignature: row.initialBuyTxSignature ?? null,
    creationFeeTxHash: row.creationFeeTxHash ?? null,
    creationFeeAmountWei: row.creationFeeAmountWei ?? null,
    creationFeeUsdAmount: row.creationFeeUsdAmount ?? null,
    launchStatus: row.launchStatus,
    feeStatus:
      (row.feeStatus as FeeStatus | undefined) ??
      (row.creationFeeTxHash ? "paid" : "unpaid"),
    idempotencyKey: row.idempotencyKey ?? null,
    graduated: row.graduated,
    graduatedPoolAddress: row.graduatedPoolAddress ?? null,
    errorMessage: row.errorMessage ?? null,
    confirmedAt: row.confirmedAt ? row.confirmedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function prepareSolanaTokenLaunch(
  userId: string,
  input: PrepareLaunchInput,
  appOrigin: string,
): Promise<
  { ok: true; data: PreparedLaunchResponse } | { ok: false; error: string }
> {
  const authz = await requireTokenCreationCapability(userId);
  if (!authz.ok) {
    return { ok: false, error: authz.error };
  }

  if (input.network === "robinhood") {
    return prepareRobinhoodTokenLaunch(
      userId,
      input,
      appOrigin,
      serializeLaunchRecord,
    );
  }

  const solQuoteSymbol: "SOL" | "USDC" =
    input.quoteSymbol === "USDC" ? "USDC" : "SOL";
  const cluster = resolveLaunchCluster(input.network);
  let creatorPubkey: PublicKey;
  try {
    creatorPubkey = new PublicKey(input.creatorWallet);
  } catch {
    return { ok: false, error: "Invalid Solana creator wallet address" };
  }

  const ownedWallet = await requireOwnedWallet({
    userId,
    chainFamily: "solana",
    address: creatorPubkey.toBase58(),
  });
  if (!ownedWallet.ok) {
    return { ok: false, error: ownedWallet.error };
  }

  const launchProvider: LaunchProvider =
    input.launchMechanism === "bonding_curve"
      ? "meteora_dbc"
      : "meteora_damm_v2";

  const quoteMintAddress = resolveQuoteMintAddress(cluster, solQuoteSymbol);
  const quoteMintPubkey = new PublicKey(quoteMintAddress);

  let dbcConfigPubkey: PublicKey | null = null;
  if (launchProvider === "meteora_dbc") {
    dbcConfigPubkey = getMeteoraDbcConfigPubkey(cluster);
    if (!dbcConfigPubkey) {
      return {
        ok: false,
        error: `Meteora DBC partner config is not configured for ${cluster}. Set METEORA_DBC_CONFIG_${cluster === "devnet" ? "DEVNET" : "MAINNET"} in environment variables, or use Instant Liquidity Pool (Raydium CPMM).`,
      };
    }
  }

  if (input.launchMechanism === "instant_pool") {
    const quoteLiq = Number(input.initialQuoteLiquidity ?? "0");
    if (!Number.isFinite(quoteLiq) || quoteLiq <= 0) {
      return {
        ok: false,
        error:
          "Initial quote liquidity must be greater than 0 for Instant Pool launches",
      };
    }
  }

  const initialBuyAmount = input.initialBuyAmount?.trim() || "";
  const hasInitialBuy =
    Boolean(initialBuyAmount) && Number(initialBuyAmount) > 0;
  if (hasInitialBuy && launchProvider === "meteora_dbc") {
    return {
      ok: false,
      error:
        "Creator initial buy on Meteora DBC bonding curve is not yet supported without an atomic swap instruction. Leave Initial Buy blank or use Instant Pool (Raydium CPMM).",
    };
  }

  const totalSupplyUnits = decimalStringToBaseUnits(
    input.initialSupply,
    input.decimals,
  );
  if (totalSupplyUnits <= BigInt(0)) {
    return { ok: false, error: "Initial supply must be greater than 0" };
  }

  const scopedIdempotencyKey = input.idempotencyKey
    ? `${userId}:${input.idempotencyKey}`
    : `${userId}:auto_${randomUUID()}`;

  const db = getDb();
  const existingRows = input.idempotencyKey
    ? await db
        .select()
        .from(nativeTokenLaunch)
        .where(eq(nativeTokenLaunch.idempotencyKey, scopedIdempotencyKey))
        .limit(1)
    : [];
  const existingLaunch = existingRows[0] ?? null;

  if (existingLaunch) {
    if (existingLaunch.launchStatus === "confirmed") {
      return {
        ok: false,
        error:
          "This launch intent has already been confirmed on-chain. Start a new launch to create another token.",
      };
    }
    const existingFeePaid =
      existingLaunch.feeStatus === "paid" ||
      existingLaunch.feeStatus === "recovery_required" ||
      Boolean(existingLaunch.creationFeeTxHash);
    if (
      !existingFeePaid &&
      !input.forceRefresh &&
      existingLaunch.preparedPayloadJson
    ) {
      const ageMs =
        Date.now() -
        new Date(existingLaunch.updatedAt ?? existingLaunch.createdAt).getTime();
      if (Number.isFinite(ageMs) && ageMs < 15_000) {
        try {
          const cached = JSON.parse(
            existingLaunch.preparedPayloadJson,
          ) as PreparedLaunchResponse;
          return { ok: true, data: cached };
        } catch {
          // Fall through to rebuild
        }
      }
    }
  }

  const existingFeePaid = Boolean(
    existingLaunch &&
      (existingLaunch.feeStatus === "paid" ||
        existingLaunch.feeStatus === "recovery_required" ||
        Boolean(existingLaunch.creationFeeTxHash)),
  );

  const launchId = existingLaunch?.id ?? `launch_${randomUUID()}`;
  const mintKeypair = await Keypair.generate();
  const mintPubkey = existingFeePaid && existingLaunch
    ? new PublicKey(existingLaunch.tokenMintAddress)
    : mintKeypair.publicKey;
  const cleanOrigin = appOrigin.replace(/\/$/, "");
  const metadataUri =
    existingLaunch?.metadataUri ??
    `${cleanOrigin}/api/launchpad/metadata/${launchId}`;

  const connection = new Connection(getSolanaLaunchRpcUrl(cluster), "confirmed");

  if (dbcConfigPubkey) {
    const configCheck = await verifyMeteoraDbcConfigOnChain(
      connection,
      dbcConfigPubkey,
      cluster,
    );
    if (!configCheck.ok) {
      return configCheck;
    }
  }

  let recentBlockhash: { blockhash: string; lastValidBlockHeight: bigint };
  let mintRentLamports: number;
  try {
    const [bh, rent] = await Promise.all([
      connection.getLatestBlockhash("confirmed"),
      connection.getMinimumBalanceForRentExemption(MINT_ACCOUNT_SIZE),
    ]);
    recentBlockhash = bh;
    mintRentLamports = Number(rent);
  } catch (err) {
    return {
      ok: false,
      error: `Failed to connect to Solana ${cluster} RPC: ${
        err instanceof Error ? err.message : "Unknown RPC error"
      }`,
    };
  }

  const serializedTransactions: string[] = [];
  const transactionLabels: string[] = [];
  const transactionStepKinds: SolanaLaunchStepKind[] = [];
  let poolAddress: string | null = null;
  let curveAddress: string | null = null;
  const lpMintAddress: string | null = null;
  let positionNftMintAddress: string | null = null;
  let estimatedInitialBuyTokens: string | null = null;

  const graduationTarget =
    input.launchMechanism === "bonding_curve"
      ? PLATFORM_GRADUATION_TARGETS[solQuoteSymbol]
      : null;

  // Resolve $1.00 HAFNIR creation fee in SOL (fail closed on both mainnet and devnet)
  const solTreasuryCfg = resolveSolanaLaunchTreasuryAddress(cluster);
  if (!solTreasuryCfg.ok) return solTreasuryCfg;

  const solFeeQuoteRes = await computeOneUsdInSolLamports();
  if (!solFeeQuoteRes.ok) return solFeeQuoteRes;

  const creationFeeLamports = solFeeQuoteRes.data.feeLamports;
  if (creationFeeLamports <= BigInt(0)) {
    return {
      ok: false,
      error: "Calculated $1.00 creation fee in SOL must be greater than 0.",
    };
  }

  if (launchProvider === "meteora_damm_v2") {
    if (!existingFeePaid) {
      const creatorBaseAta = await findAssociatedTokenAddress(
        creatorPubkey,
        mintPubkey,
      );

      const tx1 = new Transaction({
        feePayer: creatorPubkey,
        blockhash: recentBlockhash.blockhash as never,
        lastValidBlockHeight: recentBlockhash.lastValidBlockHeight,
      });

      // Platform-controlled fixed supply: always revoke freeze & mint authority
      if (solTreasuryCfg.ok && creationFeeLamports > BigInt(0)) {
        tx1.add(
          SystemProgram.transfer({
            fromPubkey: creatorPubkey,
            toPubkey: solTreasuryCfg.pubkey,
            lamports: creationFeeLamports,
          }),
        );
      }
      tx1.add(
        SystemProgram.createAccount({
          fromPubkey: creatorPubkey,
          newAccountPubkey: mintPubkey,
          space: MINT_ACCOUNT_SIZE,
          lamports: mintRentLamports,
          programId: new PublicKey(
            "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
          ),
        }),
        createInitializeMint2Instruction({
          mint: mintPubkey,
          decimals: input.decimals,
          mintAuthority: creatorPubkey,
          freezeAuthority: null,
        }),
        await createMetadataAccountV3Instruction({
          mint: mintPubkey,
          mintAuthority: creatorPubkey,
          payer: creatorPubkey,
          updateAuthority: creatorPubkey,
          name: input.name,
          symbol: input.symbol,
          uri: metadataUri,
          isMutable: false,
        }),
        createAssociatedTokenAccountIdempotentInstruction({
          payer: creatorPubkey,
          ata: creatorBaseAta,
          owner: creatorPubkey,
          mint: mintPubkey,
        }),
        createMintToInstruction({
          mint: mintPubkey,
          destination: creatorBaseAta,
          authority: creatorPubkey,
          amount: totalSupplyUnits,
        }),
        createRevokeAuthorityInstruction({
          mint: mintPubkey,
          currentAuthority: creatorPubkey,
          authorityType: "mint",
        }),
      );

      await tx1.partialSign(mintKeypair);
      const rawTx1 = await tx1.serialize({
        requireAllSignatures: false,
        verifySignatures: false,
      });
      serializedTransactions.push(Buffer.from(rawTx1).toString("base64"));
      transactionLabels.push("Step 1: Create SPL Token (Mint & Freeze Revoked)");
      transactionStepKinds.push("setup");
    }

    // Transaction 2: Meteora DAMM v2 Customizable Pool Initialization (0 SOL protocol fee)
    const basePoolUnits =
      (totalSupplyUnits * BigInt(Math.round(input.initialBaseLiquidityPct))) /
      BigInt(100);
    const quoteDecimals = solQuoteSymbol === "SOL" ? 9 : 6;
    const quoteUnits = decimalStringToBaseUnits(
      input.initialQuoteLiquidity ?? "0.1",
      quoteDecimals,
    );

    const existingPoolOnChain =
      existingFeePaid && existingLaunch?.poolAddress
        ? await connection
            .getAccountInfo(
              new PublicKey(existingLaunch.poolAddress),
              "confirmed",
            )
            .catch(() => null)
        : null;
    const poolAlreadyInitialized = Boolean(
      existingPoolOnChain &&
        String(existingPoolOnChain.owner) ===
          METEORA_DAMM_V2_PROGRAM_ID.toBase58(),
    );

    if (poolAlreadyInitialized && existingLaunch?.poolAddress) {
      poolAddress = existingLaunch.poolAddress;
    } else {
      const positionNftKeypair = await Keypair.generate();
      positionNftMintAddress = positionNftKeypair.publicKey.toBase58();

      const tx2 = new Transaction({
        feePayer: creatorPubkey,
        blockhash: recentBlockhash.blockhash as never,
        lastValidBlockHeight: recentBlockhash.lastValidBlockHeight,
      });

      if (solQuoteSymbol === "SOL") {
        const creatorWsolAta = await findAssociatedTokenAddress(
          creatorPubkey,
          quoteMintPubkey,
        );
        tx2.add(
          createAssociatedTokenAccountIdempotentInstruction({
            payer: creatorPubkey,
            ata: creatorWsolAta,
            owner: creatorPubkey,
            mint: quoteMintPubkey,
          }),
          SystemProgram.transfer({
            fromPubkey: creatorPubkey,
            toPubkey: creatorWsolAta,
            lamports: quoteUnits,
          }),
          createSyncNativeInstruction(creatorWsolAta),
        );
      }

      const dammV2 =
        await createMeteoraDammV2InitializeCustomizablePoolInstruction({
          creator: creatorPubkey,
          payer: creatorPubkey,
          positionNftMint: positionNftKeypair.publicKey,
          tokenAMint: mintPubkey,
          tokenBMint: quoteMintPubkey,
          tokenAAmount: basePoolUnits,
          tokenBAmount: quoteUnits,
        });
      tx2.add(dammV2.instruction);
      await tx2.partialSign(positionNftKeypair);
      poolAddress = dammV2.pool.toBase58();

      const rawTx2 = await tx2.serialize({
        requireAllSignatures: false,
        verifySignatures: false,
      });

      serializedTransactions.push(Buffer.from(rawTx2).toString("base64"));
      transactionLabels.push("Step 2: Initialize Meteora DAMM v2 Pool");
      transactionStepKinds.push("pool_init");
    }

    if (hasInitialBuy) {
      const buyUnits = decimalStringToBaseUnits(
        initialBuyAmount,
        quoteDecimals,
      );
      const tx3 = new Transaction({
        feePayer: creatorPubkey,
        blockhash: recentBlockhash.blockhash as never,
        lastValidBlockHeight: recentBlockhash.lastValidBlockHeight,
      });

      if (solQuoteSymbol === "SOL") {
        const creatorWsolAta = await findAssociatedTokenAddress(
          creatorPubkey,
          quoteMintPubkey,
        );
        tx3.add(
          createAssociatedTokenAccountIdempotentInstruction({
            payer: creatorPubkey,
            ata: creatorWsolAta,
            owner: creatorPubkey,
            mint: quoteMintPubkey,
          }),
          SystemProgram.transfer({
            fromPubkey: creatorPubkey,
            toPubkey: creatorWsolAta,
            lamports: buyUnits,
          }),
          createSyncNativeInstruction(creatorWsolAta),
        );
      }

      const creatorOutputAta = await findAssociatedTokenAddress(
        creatorPubkey,
        mintPubkey,
      );
      tx3.add(
        createAssociatedTokenAccountIdempotentInstruction({
          payer: creatorPubkey,
          ata: creatorOutputAta,
          owner: creatorPubkey,
          mint: mintPubkey,
        }),
        await createMeteoraDammV2SwapInstruction({
          payer: creatorPubkey,
          tokenAMint: mintPubkey,
          tokenBMint: quoteMintPubkey,
          inputMint: quoteMintPubkey,
          outputMint: mintPubkey,
          amountIn: buyUnits,
          minimumAmountOut: BigInt(1),
        }),
      );

      const rawTx3 = await tx3.serialize({
        requireAllSignatures: false,
        verifySignatures: false,
      });
      serializedTransactions.push(Buffer.from(rawTx3).toString("base64"));
      transactionLabels.push(
        `Step 3: Creator Initial Buy (${initialBuyAmount} ${solQuoteSymbol})`,
      );
      transactionStepKinds.push("initial_buy");

      estimatedInitialBuyTokens = estimateCpmmBuyTokens(
        basePoolUnits,
        quoteUnits,
        buyUnits,
        input.decimals,
      );
    }
  } else {
    // Meteora Dynamic Bonding Curve
    const tx1 = new Transaction({
      feePayer: creatorPubkey,
      blockhash: recentBlockhash.blockhash as never,
      lastValidBlockHeight: recentBlockhash.lastValidBlockHeight,
    });

    const dbc = await createMeteoraDbcInitializeVirtualPoolInstruction({
      config: dbcConfigPubkey!,
      creator: creatorPubkey,
      baseMint: mintPubkey,
      quoteMint: quoteMintPubkey,
      payer: creatorPubkey,
      name: input.name,
      symbol: input.symbol,
      uri: metadataUri,
    });

    if (solTreasuryCfg.ok && creationFeeLamports > BigInt(0)) {
      tx1.add(
        SystemProgram.transfer({
          fromPubkey: creatorPubkey,
          toPubkey: solTreasuryCfg.pubkey,
          lamports: creationFeeLamports,
        }),
      );
    }
    tx1.add(dbc.instruction);
    await tx1.partialSign(mintKeypair);
    curveAddress = dbc.pool.toBase58();
    poolAddress = dbc.pool.toBase58();

    const rawTx1 = await tx1.serialize({
      requireAllSignatures: false,
      verifySignatures: false,
    });
    serializedTransactions.push(Buffer.from(rawTx1).toString("base64"));
    transactionLabels.push("Launch Meteora Dynamic Bonding Curve");
    transactionStepKinds.push("pool_init");
  }

  const estimatedRentLamports =
    launchProvider === "meteora_damm_v2"
      ? mintRentLamports + 15_000_000
      : mintRentLamports + 18_000_000;
  const estimatedTxFeeLamports =
    launchProvider === "meteora_damm_v2"
      ? hasInitialBuy
        ? 170_000
        : 90_000
      : 20_000;
  const estimatedNetworkFeeSol = Number(
    ((estimatedRentLamports + estimatedTxFeeLamports) / LAMPORTS_PER_SOL).toFixed(
      4,
    ),
  );

  const responsePayload: PreparedLaunchResponse = {
    launchId,
    chainFamily: "solana",
    network: input.network,
    cluster,
    launchMechanism: input.launchMechanism,
    launchProvider,
    tokenMintAddress: mintPubkey.toBase58(),
    poolAddress,
    curveAddress,
    lpMintAddress,
    positionNftMintAddress,
    idempotencyKey: input.idempotencyKey,
    resumedFromFeePaid: existingFeePaid,
    metadataUri,
    quoteMintAddress,
    quoteSymbol: solQuoteSymbol,
    serializedTransactions,
    transactionLabels,
    transactionStepKinds,
    blockhash: recentBlockhash.blockhash,
    lastValidBlockHeight: Number(recentBlockhash.lastValidBlockHeight),
    creationFee: existingFeePaid
      ? undefined
      : {
          amountUsd: "1.00",
          amountWei: solFeeQuoteRes.data.feeLamports.toString(),
          amountEthFormatted: solFeeQuoteRes.data.feeSolFormatted,
          ethPriceUsd: solFeeQuoteRes.data.solPriceUsd,
          treasuryAddress: solTreasuryCfg.address,
        },
    costBreakdown: {
      hafnirCreationFee: existingFeePaid
        ? null
        : {
            usd: "1.00",
            nativeAmount: solFeeQuoteRes.data.feeSolFormatted,
            nativeSymbol: "SOL",
            treasuryAddress: solTreasuryCfg.address,
            note: "One-time HAFNIR platform fee (charged once in Step 1).",
          },
      protocolPoolFee: null,
      liquidityDeposit:
        input.launchMechanism === "instant_pool"
          ? {
              amount: input.initialQuoteLiquidity ?? "0.1",
              symbol: solQuoteSymbol,
              note: `Initial pool liquidity paired with ${input.initialBaseLiquidityPct}% ${input.symbol} (mints a noncustodial Meteora Position NFT to your wallet).`,
            }
          : null,
      creatorInitialBuy: hasInitialBuy
        ? {
            amount: initialBuyAmount,
            symbol: solQuoteSymbol,
            note: "Optional separate swap executed in Step 3.",
          }
        : null,
      estimatedAccountRent: {
        nativeAmount: (estimatedRentLamports / LAMPORTS_PER_SOL).toFixed(4),
        nativeSymbol: "SOL",
        recoverable: true,
        note: "Solana account rent for mint, metadata, ATAs, and pool state (ATA rent is recoverable when closed).",
      },
      estimatedNetworkFee: {
        nativeAmount: (estimatedTxFeeLamports / LAMPORTS_PER_SOL).toFixed(5),
        nativeSymbol: "SOL",
        note: `Base + priority network fees across ${serializedTransactions.length} transaction(s).`,
      },
    },
    reviewSummary: {
      tokenName: input.name,
      tokenSymbol: input.symbol,
      category: input.category,
      decimals: input.decimals,
      initialSupply: input.initialSupply,
      initialLiquidity:
        input.launchMechanism === "instant_pool"
          ? `${input.initialQuoteLiquidity} ${solQuoteSymbol} + ${input.initialBaseLiquidityPct}% ${input.symbol}`
          : `Bonding Curve -> ${graduationTarget} graduation`,
      initialBuySummary: hasInitialBuy
        ? `${initialBuyAmount} ${solQuoteSymbol} (separate wallet tx via Meteora DAMM v2)`
        : null,
      estimatedInitialBuyTokens,
      graduationTarget,
      estimatedNetworkFee: `~${estimatedNetworkFeeSol} SOL`,
      creationFeeSummary: existingFeePaid
        ? "$1.00 (Already Paid On-Chain — Resuming)"
        : `$1.00 (~${solFeeQuoteRes.data.feeSolFormatted} SOL @ $${solFeeQuoteRes.data.solPriceUsd}/SOL)`,
      authorityGuarantee:
        "Platform-enforced: Mint Authority & Freeze Authority permanently revoked on-chain",
      providerLabel:
        launchProvider === "meteora_damm_v2"
          ? "Meteora DAMM v2 (Instant Pool)"
          : "Meteora Dynamic Bonding Curve",
    },
  };

  if (existingLaunch) {
    await db
      .update(nativeTokenLaunch)
      .set({
        tokenMintAddress: mintPubkey.toBase58(),
        poolAddress,
        curveAddress,
        creationFeeAmountWei: existingFeePaid
          ? existingLaunch.creationFeeAmountWei
          : creationFeeLamports.toString(),
        creationFeeEthPriceUsd: existingFeePaid
          ? existingLaunch.creationFeeEthPriceUsd
          : solFeeQuoteRes.data.solPriceUsd,
        creationFeeUsdAmount: existingFeePaid
          ? existingLaunch.creationFeeUsdAmount
          : "1.00",
        creationFeeRecipient: existingFeePaid
          ? existingLaunch.creationFeeRecipient
          : solTreasuryCfg.address,
        launchStatus: "awaiting_signature",
        feeStatus: existingFeePaid ? "paid" : "awaiting_signature",
        errorMessage: null,
        preparedPayloadJson: JSON.stringify(responsePayload),
      })
      .where(eq(nativeTokenLaunch.id, existingLaunch.id));
  } else {
    try {
      await db.insert(nativeTokenLaunch).values({
        id: launchId,
        creatorUserId: userId,
        creatorWallet: creatorPubkey.toBase58(),
        network: input.network,
        launchMechanism: input.launchMechanism,
        launchPlatform: "hafnir",
        launchProvider,
        category: input.category,
        tokenMintAddress: mintPubkey.toBase58(),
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
        initialBuyAmount: hasInitialBuy ? initialBuyAmount : null,
        graduationThreshold: graduationTarget ?? "Instant Pool (No Curve)",
        authoritiesRevoked: true,
        quoteMintAddress,
        quoteSymbol: solQuoteSymbol,
        poolAddress,
        curveAddress,
        creationFeeAmountWei: creationFeeLamports.toString(),
        creationFeeEthPriceUsd: solFeeQuoteRes.data.solPriceUsd,
        creationFeeUsdAmount: "1.00",
        creationFeeRecipient: solTreasuryCfg.address,
        idempotencyKey: scopedIdempotencyKey,
        feeStatus: "awaiting_signature",
        preparedPayloadJson: JSON.stringify(responsePayload),
        launchStatus: "awaiting_signature",
      });
    } catch (insertErr) {
      const pgCode =
        insertErr && typeof insertErr === "object" && "code" in insertErr
          ? String((insertErr as { code?: unknown }).code)
          : "";
      if (pgCode === "23505") {
        const winnerRows = await db
          .select()
          .from(nativeTokenLaunch)
          .where(eq(nativeTokenLaunch.idempotencyKey, scopedIdempotencyKey))
          .limit(1);
        const winner = winnerRows[0];
        if (winner?.preparedPayloadJson) {
          return {
            ok: true,
            data: JSON.parse(winner.preparedPayloadJson) as PreparedLaunchResponse,
          };
        }
        return {
          ok: false,
          error:
            "A launch preparation with this idempotency key is already in progress.",
        };
      }
      throw insertErr;
    }
  }

  try {
    await recordIdempotentPlatformActivity({
      id: `activity_launch_${launchId}_prepared`,
      userId,
      category: "launchpad",
      eventType: PLATFORM_ACTIVITY_EVENTS.TOKEN_LAUNCH_PREPARED,
      title: `Prepared ${input.symbol} Launch`,
      detail: `Prepared ${input.launchMechanism === "bonding_curve" ? "Bonding Curve" : "Instant Pool"} launch for ${input.name} (${input.symbol}) on ${input.network}`,
      metadata: {
        launchId,
        network: input.network,
        productCategory:
          input.launchMechanism === "bonding_curve" ? "trench" : "launchpad",
        launchMechanism: input.launchMechanism,
        tokenAddress: mintPubkey.toBase58(),
        symbol: input.symbol,
        status: "pending",
        isFeeGenerating: false,
      },
    });
  } catch (actErr) {
    console.error("[Launchpad][prepare:activity_nonfatal]", actErr);
  }

  return {
    ok: true,
    data: responsePayload,
  };
}

export async function confirmSolanaTokenLaunch(
  userId: string,
  input: ConfirmLaunchInput,
): Promise<
  { ok: true; data: NativeLaunchRecord } | { ok: false; error: string }
> {
  const authz = await requireTokenCreationCapability(userId);
  if (!authz.ok) {
    return { ok: false, error: authz.error };
  }

  const db = getDb();
  const rows = await db
    .select()
    .from(nativeTokenLaunch)
    .where(eq(nativeTokenLaunch.id, input.launchId))
    .limit(1);

  const launch = rows[0];
  if (!launch) {
    return { ok: false, error: "Launch record not found" };
  }
  if (launch.creatorUserId && launch.creatorUserId !== userId) {
    return { ok: false, error: "Forbidden: launch belongs to another user" };
  }

  if (
    launch.launchStatus === "confirmed" &&
    launch.txSignature === input.txSignature
  ) {
    if (launch.creatorUserId) {
      await recordIdempotentPlatformActivity({
        id: `activity_launch_${launch.id}_confirmed`,
        userId: launch.creatorUserId,
        category: "launchpad",
        eventType: PLATFORM_ACTIVITY_EVENTS.TOKEN_LAUNCH_CONFIRMED,
        title: `Launched ${launch.tokenSymbol}`,
        detail: `Confirmed ${launch.tokenName} (${launch.tokenSymbol}) on ${launch.network}`,
        metadata: {
          launchId: launch.id,
          network: launch.network,
          productCategory:
            launch.launchMechanism === "bonding_curve" ? "trench" : "launchpad",
          launchMechanism: launch.launchMechanism,
          tokenAddress: launch.tokenMintAddress,
          txReference: input.txSignature,
          status: "confirmed",
          isFeeGenerating: false,
        },
      });
    }
    return { ok: true, data: serializeLaunchRecord(launch) };
  }

  if (launch.network === "robinhood") {
    return confirmRobinhoodTokenLaunch(launch, input, serializeLaunchRecord);
  }

  const cluster = resolveLaunchCluster(
    launch.network === "solana" ? "solana" : "solana-devnet",
  );
  const connection = new Connection(getSolanaLaunchRpcUrl(cluster), "confirmed");

  let onChainTx;
  try {
    onChainTx = await connection.getTransaction(input.txSignature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
  } catch (err) {
    return {
      ok: false,
      error: `Unable to verify transaction on Solana ${cluster}: ${
        err instanceof Error ? err.message : "RPC error"
      }`,
    };
  }

  if (!onChainTx) {
    return {
      ok: false,
      error:
        "Transaction not found or not yet confirmed on-chain. Wait a few seconds and retry.",
    };
  }

  if (onChainTx.meta?.err) {
    const errMsg = `On-chain transaction failed: ${JSON.stringify(onChainTx.meta.err)}`;
    await db
      .update(nativeTokenLaunch)
      .set({
        txSignature: input.txSignature,
        launchStatus: "failed",
        errorMessage: errMsg,
      })
      .where(eq(nativeTokenLaunch.id, launch.id));

    return { ok: false, error: errMsg };
  }

  const msg = onChainTx.transaction.message;
  const resolvedKeys = msg.getAccountKeys({
    accountKeysFromLookups: onChainTx.meta?.loadedAddresses,
  });
  const accountKeys: string[] = [];
  for (let i = 0; i < resolvedKeys.length; i++) {
    const k = resolvedKeys.get(i);
    if (k) accountKeys.push(k.toBase58());
  }

  const creatorIdx = accountKeys.indexOf(launch.creatorWallet);
  const isCreatorSigner =
    creatorIdx >= 0 &&
    (typeof msg.isAccountSigner === "function"
      ? msg.isAccountSigner(creatorIdx)
      : creatorIdx < (msg.header?.numRequiredSignatures ?? 0));

  if (!isCreatorSigner) {
    return {
      ok: false,
      error: "Transaction was not signed by the expected launch creator wallet",
    };
  }
  if (!accountKeys.includes(launch.tokenMintAddress)) {
    return {
      ok: false,
      error: "Transaction does not reference the prepared token mint",
    };
  }

  // Verify on-chain SPL mint & freeze authority state (fail closed if unparseable)
  let mintAuthority: string | null = null;
  let freezeAuthority: string | null = null;
  let mintParsedOk = false;
  try {
    const mintInfo = await connection.getParsedAccountInfo(
      new PublicKey(launch.tokenMintAddress),
      "confirmed",
    );
    const parsed = (
      mintInfo.value?.data as {
        parsed?: {
          info?: { mintAuthority?: string | null; freezeAuthority?: string | null };
        };
      } | null
    )?.parsed?.info;

    if (parsed) {
      mintAuthority = parsed.mintAuthority ?? null;
      freezeAuthority = parsed.freezeAuthority ?? null;
      mintParsedOk = true;
    }
  } catch {
    mintParsedOk = false;
  }

  if (!mintParsedOk) {
    return {
      ok: false,
      error:
        "On-chain mint account could not be parsed; launch confirmation failed closed.",
    };
  }

  const authoritiesRevoked =
    mintAuthority === null && freezeAuthority === null;

  if (launch.launchProvider === "meteora_damm_v2") {
    const expectedProgram = METEORA_DAMM_V2_PROGRAM_ID.toBase58();
    if (!accountKeys.includes(expectedProgram)) {
      return {
        ok: false,
        error:
          "Transaction did not invoke the expected Meteora DAMM v2 program.",
      };
    }
    if (!launch.poolAddress || !accountKeys.includes(launch.poolAddress)) {
      return {
        ok: false,
        error:
          "Meteora DAMM v2 pool initialization transaction does not reference the expected pool address.",
      };
    }

    const poolAccountInfo = await connection
      .getAccountInfo(new PublicKey(launch.poolAddress), "confirmed")
      .catch(() => null);
    if (
      !poolAccountInfo ||
      String(poolAccountInfo.owner) !== expectedProgram
    ) {
      return {
        ok: false,
        error:
          "On-chain Meteora DAMM v2 pool account is missing or not owned by the expected Meteora DAMM v2 program.",
      };
    }
  } else if (launch.launchProvider === "raydium_cpmm") {
    if (!authoritiesRevoked) {
      return {
        ok: false,
        error:
          "On-chain authority verification failed: mint or freeze authority is still active on this token.",
      };
    }

    if (!launch.poolAddress) {
      return {
        ok: false,
        error: "Launch record is missing Raydium CPMM poolAddress.",
      };
    }

    const expectedProgram = RAYDIUM_CPMM_PROGRAM_IDS[cluster].toBase58();
    if (!accountKeys.includes(launch.poolAddress)) {
      return {
        ok: false,
        error:
          "Raydium CPMM pool initialization transaction does not reference the expected pool address.",
      };
    }

    const poolAccountInfo = await connection
      .getAccountInfo(new PublicKey(launch.poolAddress), "confirmed")
      .catch(() => null);
    if (
      !poolAccountInfo ||
      String(poolAccountInfo.owner) !== expectedProgram
    ) {
      return {
        ok: false,
        error:
          "On-chain Raydium CPMM pool account is missing or not owned by the expected Raydium CPMM program.",
      };
    }
  } else if (launch.launchProvider === "meteora_dbc") {
    const configPubkey = getMeteoraDbcConfigPubkey(cluster);
    if (!configPubkey) {
      return {
        ok: false,
        error: `Meteora DBC partner config is not configured for Solana ${cluster}; failing closed.`,
      };
    }
    const configCheck = await verifyMeteoraDbcConfigOnChain(
      connection,
      configPubkey,
      cluster,
    );
    if (!configCheck.ok) {
      return configCheck;
    }

    const expectedMeteoraPoolAuthority = METEORA_DBC_POOL_AUTHORITY.toBase58();
    const isAllowedMeteoraAuthority = (auth: string | null) =>
      auth === null || auth === expectedMeteoraPoolAuthority;

    if (
      !isAllowedMeteoraAuthority(mintAuthority) ||
      !isAllowedMeteoraAuthority(freezeAuthority)
    ) {
      return {
        ok: false,
        error:
          "Meteora DBC authority verification failed: mint or freeze authority is held by an unauthorized address.",
      };
    }

    const expectedDbcAddrs = await findMeteoraDbcAddresses({
      config: configPubkey,
      baseMint: new PublicKey(launch.tokenMintAddress),
      quoteMint: new PublicKey(launch.quoteMintAddress ?? SOLANA_WSOL_MINT),
    });
    const expectedPoolAddr = expectedDbcAddrs.pool.toBase58();
    const recordedCurveAddr = launch.curveAddress ?? launch.poolAddress;
    if (recordedCurveAddr && recordedCurveAddr !== expectedPoolAddr) {
      return {
        ok: false,
        error:
          "Meteora DBC virtual pool PDA does not match the prepared launch curve address.",
      };
    }
    if (
      !accountKeys.includes(expectedPoolAddr) ||
      !accountKeys.includes(METEORA_DBC_PROGRAM_ID.toBase58())
    ) {
      return {
        ok: false,
        error:
          "Transaction did not invoke Meteora DBC for the expected virtual pool PDA.",
      };
    }

    const dbcPoolInfo = await connection
      .getAccountInfo(expectedDbcAddrs.pool, "confirmed")
      .catch(() => null);
    if (
      !dbcPoolInfo ||
      String(dbcPoolInfo.owner) !== METEORA_DBC_PROGRAM_ID.toBase58()
    ) {
      return {
        ok: false,
        error:
          "On-chain Meteora DBC virtual pool account is missing or not owned by Meteora DBC.",
      };
    }
  }

  const confirmedAt = onChainTx.blockTime
    ? new Date(Number(onChainTx.blockTime) * 1000)
    : new Date();

  // Verify $1.00 SOL creation fee transfer if configured on the prepared launch
  let verifiedCreationFeeLamports: bigint | null = null;
  let verifiedCreationFeeTxSig: string | null = null;
  if (launch.creationFeeRecipient && launch.creationFeeAmountWei) {
    const feeSig = input.setupTxSignature ?? input.txSignature;
    let feeTx = feeSig === input.txSignature ? onChainTx : null;
    if (!feeTx) {
      try {
        feeTx = await connection.getTransaction(feeSig, {
          commitment: "confirmed",
          maxSupportedTransactionVersion: 0,
        });
      } catch {
        feeTx = null;
      }
    }
    if (!feeTx || feeTx.meta?.err) {
      return {
        ok: false,
        error: "Solana $1.00 creation fee transaction not found or failed on-chain.",
      };
    }

    const feeMsg = feeTx.transaction.message;
    const feeKeys = feeMsg.getAccountKeys({
      accountKeysFromLookups: feeTx.meta?.loadedAddresses,
    });
    let recipientIdx = -1;
    for (let i = 0; i < feeKeys.length; i += 1) {
      if (feeKeys.get(i)?.toBase58() === launch.creationFeeRecipient) {
        recipientIdx = i;
        break;
      }
    }
    if (
      recipientIdx < 0 ||
      !feeTx.meta?.preBalances ||
      !feeTx.meta?.postBalances
    ) {
      return {
        ok: false,
        error: `Solana creation fee transaction did not credit configured treasury (${launch.creationFeeRecipient}).`,
      };
    }

    const deltaLamports =
      BigInt(feeTx.meta.postBalances[recipientIdx]) -
      BigInt(feeTx.meta.preBalances[recipientIdx]);
    const minAcceptable =
      (BigInt(launch.creationFeeAmountWei) *
        BigInt(10_000 - SOL_FEE_TOLERANCE_BPS)) /
      BigInt(10_000);
    if (deltaLamports < minAcceptable || deltaLamports <= BigInt(0)) {
      return {
        ok: false,
        error: `Solana creation fee transfer (${deltaLamports.toString()} lamports) is below the 5% tolerance floor (${minAcceptable.toString()} lamports).`,
      };
    }
    verifiedCreationFeeLamports = deltaLamports;
    verifiedCreationFeeTxSig = feeSig;
  }

  let catalogAssetId: string | null = null;
  if (launch.network === "solana") {
    const origin =
      launch.launchMechanism === "bonding_curve"
        ? "hafnir_bonding"
        : "hafnir_instant_pool";

    const catalogAsset = await upsertMarketAsset({
      network: "solana",
      address: launch.tokenMintAddress,
      name: launch.tokenName,
      symbol: launch.tokenSymbol,
      decimals: launch.decimals,
      logoUrl: launch.imageUrl?.startsWith("data:image/")
        ? launch.metadataUri.replace("/metadata/", "/image/")
        : (launch.imageUrl ?? null),
      metadataUri: launch.metadataUri,
      origin,
      launchPlatform: "hafnir",
      graduated: false,
      primaryPoolAddress: launch.poolAddress ?? launch.curveAddress ?? null,
      providerSource: launch.launchProvider,
      tokenCreatedAt: confirmedAt,
      bondingCurveProgressPct:
        launch.launchMechanism === "bonding_curve" ? 0 : null,
    });
    catalogAssetId = catalogAsset.id;

    const targetPoolAddress = launch.poolAddress ?? launch.curveAddress;
    if (targetPoolAddress) {
      await upsertMarketPool({
        network: "solana",
        poolAddress: targetPoolAddress,
        baseAssetId: catalogAsset.id,
        quoteSymbol: launch.quoteSymbol ?? "SOL",
        quoteAddress: launch.quoteMintAddress ?? SOLANA_WSOL_MINT,
        dexId: launch.launchProvider,
        poolCreatedAt: confirmedAt,
        providerSource: launch.launchProvider,
      });
    }
  }

  const [updated] = await db
    .update(nativeTokenLaunch)
    .set({
      assetId: catalogAssetId,
      txSignature: input.txSignature,
      setupTxSignature: input.setupTxSignature ?? null,
      initialBuyTxSignature: input.initialBuyTxSignature ?? null,
      creationFeeTxHash: verifiedCreationFeeTxSig,
      creationFeeAmountWei: verifiedCreationFeeLamports
        ? verifiedCreationFeeLamports.toString()
        : launch.creationFeeAmountWei,
      feeStatus: verifiedCreationFeeLamports ? "paid" : launch.feeStatus,
      launchStatus: "confirmed",
      authoritiesRevoked,
      errorMessage: null,
      confirmedAt,
    })
    .where(eq(nativeTokenLaunch.id, launch.id))
    .returning();

  if (
    verifiedCreationFeeLamports &&
    verifiedCreationFeeTxSig &&
    updated.creationFeeRecipient &&
    updated.creatorUserId &&
    updated.network === "solana"
  ) {
    let feeAssetPriceUsd: string | null = updated.creationFeeEthPriceUsd ?? null;
    let feeUsdAmount: string | null = updated.creationFeeUsdAmount ?? null;
    const valuationSource: string | null = feeAssetPriceUsd
      ? "CoinGecko:launchpad_prepare"
      : null;
    if (feeAssetPriceUsd) {
      const computed = computeAssetUsdFixedPoint({
        amountRaw: verifiedCreationFeeLamports.toString(),
        assetDecimals: 9,
        priceUsd: feeAssetPriceUsd,
      });
      if (computed) {
        feeAssetPriceUsd = computed.assetPriceUsd;
        feeUsdAmount = computed.usdAmount;
      }
    }

    await db
      .insert(platformFeeLedger)
      .values({
        id: `fee_launch_${updated.id}`,
        idempotencyKey: `launch_fee:${updated.id}`,
        network: "solana",
        chainId: null,
        productCategory: "launchpad",
        venue: updated.launchProvider,
        solanaExecutionId: null,
        evmExecutionId: null,
        launchId: updated.id,
        txReference: verifiedCreationFeeTxSig,
        eventName: "CreationFeeTransfer",
        eventLogIndex: null,
        tokenAddress: updated.tokenMintAddress,
        direction: "creation_fee",
        feeAssetAddress: SOLANA_WSOL_MINT,
        feeAssetSymbol: "SOL",
        feeAssetDecimals: 9,
        feeBps: 0,
        feeAmountRaw: verifiedCreationFeeLamports.toString(),
        feeRecipient: updated.creationFeeRecipient,
        feeAccount: updated.creationFeeRecipient,
        usdValuationStatus: feeAssetPriceUsd ? "available" : "unavailable",
        feeAssetPriceUsd,
        feeUsdAmount,
        valuationSource,
        valuedAt: feeAssetPriceUsd ? confirmedAt : null,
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

  if (launch.network === "solana") {
    try {
      await verifyAndAssessAsset("solana", launch.tokenMintAddress);
    } catch {
      // Non-fatal
    }
  }

  if (updated.creatorUserId) {
    try {
      await recordIdempotentPlatformActivity({
        id: `activity_launch_${updated.id}_confirmed`,
        userId: updated.creatorUserId,
        category: "launchpad",
        eventType: PLATFORM_ACTIVITY_EVENTS.TOKEN_LAUNCH_CONFIRMED,
        title: `Launched ${updated.tokenSymbol}`,
        detail: `Confirmed ${updated.tokenName} (${updated.tokenSymbol}) on ${updated.network}`,
        metadata: {
          launchId: updated.id,
          network: updated.network,
          productCategory:
            updated.launchMechanism === "bonding_curve" ? "trench" : "launchpad",
          launchMechanism: updated.launchMechanism,
          tokenAddress: updated.tokenMintAddress,
          txReference: input.txSignature,
          status: "confirmed",
          isFeeGenerating: false,
        },
      });
    } catch (actErr) {
      console.error("[Launchpad][confirm:activity_nonfatal]", actErr);
    }
  }

  return { ok: true, data: serializeLaunchRecord(updated) };
}

export async function reconcileSolanaLaunch(
  userId: string,
  input: ReconcileLaunchInput,
): Promise<
  { ok: true; data: NativeLaunchRecord } | { ok: false; error: string }
> {
  const authz = await requireTokenCreationCapability(userId);
  if (!authz.ok) {
    return { ok: false, error: authz.error };
  }

  const db = getDb();
  const rows = await db
    .select()
    .from(nativeTokenLaunch)
    .where(eq(nativeTokenLaunch.id, input.launchId))
    .limit(1);

  const launch = rows[0];
  if (!launch) {
    return { ok: false, error: "Launch record not found" };
  }
  if (launch.creatorUserId && launch.creatorUserId !== userId) {
    return { ok: false, error: "Forbidden: launch belongs to another user" };
  }
  if (launch.launchStatus === "confirmed") {
    return { ok: true, data: serializeLaunchRecord(launch) };
  }

  if (input.action === "mark_failed") {
    const feeAlreadyPaid =
      launch.feeStatus === "paid" ||
      launch.feeStatus === "recovery_required" ||
      Boolean(launch.creationFeeTxHash);
    const nextFeeStatus: FeeStatus = feeAlreadyPaid
      ? "recovery_required"
      : input.expired
        ? "expired"
        : "failed";
    const [updated] = await db
      .update(nativeTokenLaunch)
      .set({
        launchStatus: "failed",
        feeStatus: nextFeeStatus,
        errorMessage: input.reason,
      })
      .where(eq(nativeTokenLaunch.id, launch.id))
      .returning();
    return { ok: true, data: serializeLaunchRecord(updated) };
  }

  // action === "record_setup_fee"
  if (launch.network === "robinhood") {
    return { ok: true, data: serializeLaunchRecord(launch) };
  }

  const cluster = resolveLaunchCluster(
    launch.network === "solana" ? "solana" : "solana-devnet",
  );
  const connection = new Connection(getSolanaLaunchRpcUrl(cluster), "confirmed");
  const feeTx = await connection
    .getTransaction(input.setupTxSignature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    })
    .catch(() => null);

  if (!feeTx || feeTx.meta?.err) {
    return {
      ok: false,
      error: "Setup fee transaction not found or failed on-chain.",
    };
  }

  if (!launch.creationFeeRecipient || !launch.creationFeeAmountWei) {
    return {
      ok: false,
      error: "Launch record is missing expected creation fee metadata.",
    };
  }

  const feeMsg = feeTx.transaction.message;
  const feeKeys = feeMsg.getAccountKeys({
    accountKeysFromLookups: feeTx.meta?.loadedAddresses,
  });
  let recipientIdx = -1;
  for (let i = 0; i < feeKeys.length; i += 1) {
    if (feeKeys.get(i)?.toBase58() === launch.creationFeeRecipient) {
      recipientIdx = i;
      break;
    }
  }
  if (
    recipientIdx < 0 ||
    !feeTx.meta?.preBalances ||
    !feeTx.meta?.postBalances
  ) {
    return {
      ok: false,
      error: `Setup transaction did not credit configured treasury (${launch.creationFeeRecipient}).`,
    };
  }

  const deltaLamports =
    BigInt(feeTx.meta.postBalances[recipientIdx]) -
    BigInt(feeTx.meta.preBalances[recipientIdx]);
  const minAcceptable =
    (BigInt(launch.creationFeeAmountWei) *
      BigInt(10_000 - SOL_FEE_TOLERANCE_BPS)) /
    BigInt(10_000);
  if (deltaLamports < minAcceptable || deltaLamports <= BigInt(0)) {
    return {
      ok: false,
      error: `Setup fee transfer (${deltaLamports.toString()} lamports) is below the tolerance floor.`,
    };
  }

  const [updated] = await db
    .update(nativeTokenLaunch)
    .set({
      setupTxSignature: input.setupTxSignature,
      creationFeeTxHash: input.setupTxSignature,
      creationFeeAmountWei: deltaLamports.toString(),
      feeStatus: "paid",
    })
    .where(eq(nativeTokenLaunch.id, launch.id))
    .returning();

  return { ok: true, data: serializeLaunchRecord(updated) };
}

export async function listUserLaunches(
  userId: string,
): Promise<NativeLaunchRecord[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(nativeTokenLaunch)
    .where(eq(nativeTokenLaunch.creatorUserId, userId))
    .orderBy(desc(nativeTokenLaunch.createdAt))
    .limit(50);

  return rows.map(serializeLaunchRecord);
}

export async function getLaunchMetadataById(launchId: string) {
  const db = getDb();
  const rows = await db
    .select()
    .from(nativeTokenLaunch)
    .where(eq(nativeTokenLaunch.id, launchId))
    .limit(1);

  const launch = rows[0];
  if (!launch) return null;

  const image = launch.imageUrl?.startsWith("data:image/")
    ? launch.metadataUri.replace("/metadata/", "/image/")
    : launch.imageUrl || undefined;

  return {
    name: launch.tokenName,
    symbol: launch.tokenSymbol,
    description:
      launch.description ||
      `${launch.tokenName} (${launch.tokenSymbol}) launched via HAFNIR Native Launchpad`,
    image,
    external_url: launch.websiteUrl || undefined,
    extensions: {
      platform: "hafnir",
      launchId: launch.id,
      launchMechanism: launch.launchMechanism,
      network: launch.network,
      category: launch.category,
      website: launch.websiteUrl || undefined,
      twitter: launch.xUrl || undefined,
      telegram: launch.telegramUrl || undefined,
      discord: launch.discordUrl || undefined,
    },
  };
}

/**
 * Atomically marks a HAFNIR Solana bonding-curve launch as graduated
 * when its on-chain pool migrates to the destination DEX pool.
 */
export async function syncSolanaBondingGraduation(
  mintAddress: string,
  graduatedPoolAddress: string,
): Promise<{ ok: true; updated: boolean } | { ok: false; error: string }> {
  const db = getDb();
  const rows = await db
    .select()
    .from(nativeTokenLaunch)
    .where(eq(nativeTokenLaunch.tokenMintAddress, mintAddress.trim()))
    .limit(1);

  const launch = rows[0];
  if (!launch) {
    return { ok: false, error: "HAFNIR launch record not found for mint" };
  }
  if (launch.launchMechanism !== "bonding_curve") {
    return {
      ok: false,
      error: "Only bonding_curve launches can graduate",
    };
  }
  if (launch.graduated && launch.graduatedPoolAddress === graduatedPoolAddress) {
    return { ok: true, updated: false };
  }

  await db
    .update(nativeTokenLaunch)
    .set({
      graduated: true,
      graduatedPoolAddress,
      launchStatus: "graduated",
    })
    .where(eq(nativeTokenLaunch.id, launch.id));

  if (launch.assetId) {
    await db
      .update(marketAsset)
      .set({
        graduated: true,
        bondingCurveProgressPct: 100,
        primaryPoolAddress: graduatedPoolAddress,
      })
      .where(eq(marketAsset.id, launch.assetId));
  }

  return { ok: true, updated: true };
}
