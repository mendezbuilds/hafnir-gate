import { createHash } from "node:crypto";
import {
  type Blockhash,
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { eq } from "drizzle-orm";
import { requireTradingCapability } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import { solanaTradeExecution } from "@/lib/db/schema";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMeteoraDammV2SwapInstruction,
  createSyncNativeInstruction,
  findAssociatedTokenAddress,
  findMeteoraDammV2Addresses,
  METEORA_DAMM_V2_PROGRAM_ID,
  SPL_TOKEN_PROGRAM_ID,
  verifyMeteoraDammV2PoolAndVaults,
} from "@/lib/services/launchpad/solana-instructions";
import { requireOwnedWallet } from "@/lib/wallet/service";
import {
  getSolanaTradingRpcUrl,
  isSolanaTradingEnabled,
  resolveHafnirFeeConfig,
} from "./config";
import { computeMessageSha256 } from "./jupiter-execution";
import {
  PRIORITY_LAMPORTS,
  type PreparedSolanaTradeResult,
  type PrepareTradeRequest,
  type SolanaTradeQuoteResult,
  type SolanaTradingNetwork,
  type TradeQuoteRequest,
  WSOL_MINT,
} from "./types";

const WSOL_MINT_PK = new PublicKey(WSOL_MINT);
const BASE_TX_FEE_LAMPORTS = 5_000;
const ATA_RENT_BUFFER_LAMPORTS = BigInt(2_200_000);
const WSOL_ATA_RENT_LAMPORTS = BigInt(2_039_280);
const COMPUTE_UNIT_LIMIT = 250_000;
const BPS_DENOMINATOR = BigInt(10_000);
const FEE_DENOMINATOR = BigInt("1000000000"); // 1e9
const Q128_SHIFT = BigInt(128);
const Q64_FLOAT = 2 ** 64;
export const METEORA_DAMM_V2_POOL_ACCOUNT_MIN_SIZE = 472;

function readU128LE(buf: Buffer, offset: number): bigint {
  let out = BigInt(0);
  const shift = BigInt(8);
  for (let i = 15; i >= 0; i -= 1) {
    out = (out << shift) + BigInt(buf[offset + i] ?? 0);
  }
  return out;
}

function ceilDiv(a: bigint, b: bigint): bigint {
  if (b <= BigInt(0)) {
    throw new Error("Division by zero in DAMM v2 math.");
  }
  if (a === BigInt(0)) return BigInt(0);
  return (a + b - BigInt(1)) / b;
}

export function dammV2PoolAccountDiscriminator(): Buffer {
  return createHash("sha256")
    .update("account:Pool")
    .digest()
    .subarray(0, 8);
}

export interface DecodedDammV2Pool {
  discriminatorOk: boolean;
  cliffFeeNumerator: bigint;
  baseFeeMode: number;
  dynamicFeeEnabled: boolean;
  tokenAMint: string;
  tokenBMint: string;
  tokenAVault: string;
  tokenBVault: string;
  liquidity: bigint;
  sqrtMinPrice: bigint;
  sqrtMaxPrice: bigint;
  sqrtPrice: bigint;
}

/**
 * Decodes an on-chain Meteora DAMM v2 (`cp_amm`) `Pool` account.
 * Returns null if the buffer is smaller than the required 472-byte layout.
 */
export function decodeMeteoraDammV2PoolAccount(
  data: Buffer | Uint8Array,
): DecodedDammV2Pool | null {
  const buf = Buffer.from(data);
  if (buf.length < METEORA_DAMM_V2_POOL_ACCOUNT_MIN_SIZE) {
    return null;
  }
  const discriminatorOk = buf
    .subarray(0, 8)
    .equals(dammV2PoolAccountDiscriminator());

  return {
    discriminatorOk,
    cliffFeeNumerator: buf.readBigUInt64LE(8),
    baseFeeMode: buf[16] ?? 0,
    dynamicFeeEnabled: (buf[72] ?? 0) !== 0,
    tokenAMint: new PublicKey(new Uint8Array(buf.subarray(168, 200))).toBase58(),
    tokenBMint: new PublicKey(new Uint8Array(buf.subarray(200, 232))).toBase58(),
    tokenAVault: new PublicKey(new Uint8Array(buf.subarray(232, 264))).toBase58(),
    tokenBVault: new PublicKey(new Uint8Array(buf.subarray(264, 296))).toBase58(),
    liquidity: readU128LE(buf, 360),
    sqrtMinPrice: readU128LE(buf, 424),
    sqrtMaxPrice: readU128LE(buf, 440),
    sqrtPrice: readU128LE(buf, 456),
  };
}

/**
 * Exact Q64.64 concentrated-liquidity swap math matching Meteora's SDK
 * (`getNextSqrtPriceFromInput`, `getDeltaAmountBaseUnsigned`, `getDeltaAmountQuoteUnsigned`).
 */
export function computeDammV2ClmmSwapQuote(params: {
  sqrtPrice: bigint;
  sqrtMinPrice: bigint;
  sqrtMaxPrice: bigint;
  liquidity: bigint;
  cliffFeeNumerator: bigint;
  direction: "buy" | "sell";
  amountIn: bigint;
  slippageBps: number;
}):
  | {
      ok: true;
      outputAmount: bigint;
      minimumAmountOut: bigint;
      feeAmount: bigint;
      poolFeeBps: number;
      nextSqrtPrice: bigint;
    }
  | { ok: false; error: string } {
  const {
    sqrtPrice,
    sqrtMinPrice,
    sqrtMaxPrice,
    liquidity,
    cliffFeeNumerator,
    direction,
    amountIn,
    slippageBps,
  } = params;

  if (amountIn <= BigInt(0)) {
    return { ok: false, error: "Swap amount must be greater than zero." };
  }
  if (liquidity <= BigInt(0)) {
    return {
      ok: false,
      error: "DAMM v2 pool has zero active liquidity.",
    };
  }
  if (
    sqrtPrice <= BigInt(0) ||
    sqrtMinPrice <= BigInt(0) ||
    sqrtMaxPrice <= sqrtMinPrice ||
    sqrtPrice < sqrtMinPrice ||
    sqrtPrice > sqrtMaxPrice
  ) {
    return {
      ok: false,
      error: "DAMM v2 pool sqrtPrice is outside valid [sqrtMinPrice, sqrtMaxPrice] bounds.",
    };
  }
  if (cliffFeeNumerator < BigInt(0) || cliffFeeNumerator >= FEE_DENOMINATOR) {
    return {
      ok: false,
      error: "DAMM v2 pool fee numerator is invalid.",
    };
  }

  // Fee rounded up on input, matching Meteora getExcludedFeeAmount
  const feeAmount = ceilDiv(amountIn * cliffFeeNumerator, FEE_DENOMINATOR);
  const amountInAfterFee = amountIn - feeAmount;
  if (amountInAfterFee <= BigInt(0)) {
    return {
      ok: false,
      error: "Swap amount is too small after pool fee.",
    };
  }

  const poolFeeBps = Number(
    (cliffFeeNumerator * BPS_DENOMINATOR) / FEE_DENOMINATOR,
  );

  if (direction === "buy") {
    // Quote (tokenB) -> Base (tokenA): sqrtPrice increases up to sqrtMaxPrice
    const maxQuoteIn = ceilDiv(
      liquidity * (sqrtMaxPrice - sqrtPrice),
      BigInt(1) << Q128_SHIFT,
    );
    if (amountInAfterFee > maxQuoteIn) {
      return {
        ok: false,
        error: "Insufficient DAMM v2 liquidity in active range for this buy.",
      };
    }

    const nextSqrtPrice =
      sqrtPrice + ((amountInAfterFee << Q128_SHIFT) / liquidity);
    if (nextSqrtPrice > sqrtMaxPrice) {
      return {
        ok: false,
        error: "Insufficient DAMM v2 liquidity in active range for this buy.",
      };
    }

    const outputAmount =
      (liquidity * (nextSqrtPrice - sqrtPrice)) / (sqrtPrice * nextSqrtPrice);
    if (outputAmount <= BigInt(0)) {
      return { ok: false, error: "DAMM v2 buy quote returned zero output." };
    }
    const minimumAmountOut =
      (outputAmount * BigInt(10_000 - slippageBps)) / BPS_DENOMINATOR;

    return {
      ok: true,
      outputAmount,
      minimumAmountOut,
      feeAmount,
      poolFeeBps,
      nextSqrtPrice,
    };
  }

  // Sell: Base (tokenA) -> Quote (tokenB): sqrtPrice decreases down to sqrtMinPrice
  const maxBaseIn = ceilDiv(
    liquidity * (sqrtPrice - sqrtMinPrice),
    sqrtMinPrice * sqrtPrice,
  );
  if (amountInAfterFee > maxBaseIn) {
    return {
      ok: false,
      error: "Insufficient DAMM v2 liquidity in active range for this sell.",
    };
  }

  const denom = liquidity + amountInAfterFee * sqrtPrice;
  const nextSqrtPrice = ceilDiv(liquidity * sqrtPrice, denom);
  if (nextSqrtPrice < sqrtMinPrice) {
    return {
      ok: false,
      error: "Insufficient DAMM v2 liquidity in active range for this sell.",
    };
  }

  const outputAmount = (liquidity * (sqrtPrice - nextSqrtPrice)) >> Q128_SHIFT;
  if (outputAmount <= BigInt(0)) {
    return { ok: false, error: "DAMM v2 sell quote returned zero output." };
  }
  const minimumAmountOut =
    (outputAmount * BigInt(10_000 - slippageBps)) / BPS_DENOMINATOR;

  return {
    ok: true,
    outputAmount,
    minimumAmountOut,
    feeAmount,
    poolFeeBps,
    nextSqrtPrice,
  };
}

function createCloseTokenAccountInstruction(params: {
  account: PublicKey;
  destination: PublicKey;
  owner: PublicKey;
}): TransactionInstruction {
  return new TransactionInstruction({
    programId: SPL_TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: params.account, isSigner: false, isWritable: true },
      { pubkey: params.destination, isSigner: false, isWritable: true },
      { pubkey: params.owner, isSigner: true, isWritable: false },
    ],
    data: Buffer.from([9]),
  });
}

export interface MeteoraDammV2PoolContext {
  poolAddress: string;
  tokenAMint: string;
  tokenBMint: string;
  tokenAVault: string;
  tokenBVault: string;
  tokenADecimals: number;
  baseReserve: bigint;
  quoteReserve: bigint;
  liquidity: bigint;
  sqrtPrice: bigint;
  sqrtMinPrice: bigint;
  sqrtMaxPrice: bigint;
  cliffFeeNumerator: bigint;
  poolFeeBps: number;
  priceSol: number | null;
}

/**
 * Discovers, decodes, and verifies an on-chain Meteora DAMM v2 graduated pool
 * and its SPL token vaults on the target network.
 */
export async function fetchMeteoraDammV2PoolContext(params: {
  tokenMint: string;
  network?: SolanaTradingNetwork;
  rpcUrl?: string;
}): Promise<
  { ok: true; data: MeteoraDammV2PoolContext } | { ok: false; error: string }
> {
  const network = params.network ?? "solana-devnet";
  const rpcUrl = params.rpcUrl ?? getSolanaTradingRpcUrl(network);
  const connection = new Connection(rpcUrl, "confirmed");

  let tokenPk: PublicKey;
  try {
    tokenPk = new PublicKey(params.tokenMint.trim());
  } catch {
    return { ok: false, error: "Invalid Solana token mint address." };
  }

  const addrs = await findMeteoraDammV2Addresses({
    tokenAMint: tokenPk,
    tokenBMint: WSOL_MINT_PK,
  });

  const verified = await verifyMeteoraDammV2PoolAndVaults(connection, {
    pool: addrs.pool,
    tokenAVault: addrs.tokenAVault,
    tokenBVault: addrs.tokenBVault,
  }).catch((err) => ({
    ok: false as const,
    error:
      err instanceof Error
        ? err.message
        : "Failed to verify Meteora DAMM v2 pool on-chain.",
  }));

  if (!verified.ok) {
    return verified;
  }

  const [poolInfo, vaultABal, vaultBBal] = await Promise.all([
    connection.getAccountInfo(addrs.pool, "confirmed").catch(() => null),
    connection
      .getTokenAccountBalance(addrs.tokenAVault, "confirmed")
      .catch(() => null),
    connection
      .getTokenAccountBalance(addrs.tokenBVault, "confirmed")
      .catch(() => null),
  ]);

  if (!poolInfo || !poolInfo.data) {
    return {
      ok: false,
      error: "Failed to load Meteora DAMM v2 pool account state.",
    };
  }

  const decoded = decodeMeteoraDammV2PoolAccount(poolInfo.data);
  if (!decoded || !decoded.discriminatorOk) {
    return {
      ok: false,
      error:
        "Meteora DAMM v2 pool account failed Account:Pool discriminator or layout validation.",
    };
  }

  if (
    decoded.tokenAMint !== tokenPk.toBase58() ||
    decoded.tokenBMint !== WSOL_MINT ||
    decoded.tokenAVault !== addrs.tokenAVault.toBase58() ||
    decoded.tokenBVault !== addrs.tokenBVault.toBase58()
  ) {
    return {
      ok: false,
      error:
        "Meteora DAMM v2 pool mints or vaults do not match the expected token/WSOL pair.",
    };
  }

  if (!vaultABal?.value || !vaultBBal?.value) {
    return {
      ok: false,
      error: "Failed to load Meteora DAMM v2 vault reserves from RPC.",
    };
  }

  const baseReserve = BigInt(vaultABal.value.amount ?? "0");
  const quoteReserve = BigInt(vaultBBal.value.amount ?? "0");
  const tokenADecimals =
    typeof vaultABal.value.decimals === "number" ? vaultABal.value.decimals : 9;

  if (
    baseReserve <= BigInt(0) ||
    quoteReserve <= BigInt(0) ||
    decoded.liquidity <= BigInt(0)
  ) {
    return {
      ok: false,
      error:
        "Meteora DAMM v2 pool holds zero active liquidity and cannot be traded.",
    };
  }

  const poolFeeBps = Number(
    (decoded.cliffFeeNumerator * BPS_DENOMINATOR) / FEE_DENOMINATOR,
  );
  const sqrtNum = Number(decoded.sqrtPrice);
  const priceSol =
    Number.isFinite(sqrtNum) && sqrtNum > 0
      ? (sqrtNum / Q64_FLOAT) ** 2 * 10 ** (tokenADecimals - 9)
      : null;

  return {
    ok: true,
    data: {
      poolAddress: addrs.pool.toBase58(),
      tokenAMint: decoded.tokenAMint,
      tokenBMint: decoded.tokenBMint,
      tokenAVault: decoded.tokenAVault,
      tokenBVault: decoded.tokenBVault,
      tokenADecimals,
      baseReserve,
      quoteReserve,
      liquidity: decoded.liquidity,
      sqrtPrice: decoded.sqrtPrice,
      sqrtMinPrice: decoded.sqrtMinPrice,
      sqrtMaxPrice: decoded.sqrtMaxPrice,
      cliffFeeNumerator: decoded.cliffFeeNumerator,
      poolFeeBps,
      priceSol,
    },
  };
}

/**
 * Computes a live Meteora DAMM v2 quote using exact Q64.64 concentrated-liquidity
 * mathematics from decoded on-chain Pool state (`sqrtPrice`, `liquidity`, `poolFees`).
 */
export async function fetchMeteoraDammV2TradeQuote(
  input: TradeQuoteRequest,
): Promise<
  { ok: true; data: SolanaTradeQuoteResult } | { ok: false; error: string }
> {
  const network = input.network ?? "solana-devnet";
  const ctxRes = await fetchMeteoraDammV2PoolContext({
    tokenMint: input.tokenMint,
    network,
  });
  if (!ctxRes.ok) return ctxRes;
  const ctx = ctxRes.data;

  const amountBig = BigInt(input.amountBaseUnits);
  const quoteCalc = computeDammV2ClmmSwapQuote({
    sqrtPrice: ctx.sqrtPrice,
    sqrtMinPrice: ctx.sqrtMinPrice,
    sqrtMaxPrice: ctx.sqrtMaxPrice,
    liquidity: ctx.liquidity,
    cliffFeeNumerator: ctx.cliffFeeNumerator,
    direction: input.direction,
    amountIn: amountBig,
    slippageBps: input.slippageBps,
  });

  if (!quoteCalc.ok) {
    return quoteCalc;
  }

  const curSqrtNum = Number(ctx.sqrtPrice);
  const nextSqrtNum = Number(quoteCalc.nextSqrtPrice);
  let priceImpactPct: number | null = null;
  if (
    Number.isFinite(curSqrtNum) &&
    Number.isFinite(nextSqrtNum) &&
    curSqrtNum > 0 &&
    nextSqrtNum > 0
  ) {
    const curP = (curSqrtNum / Q64_FLOAT) ** 2;
    const nextP = (nextSqrtNum / Q64_FLOAT) ** 2;
    if (curP > 0) {
      priceImpactPct = Math.round(Math.abs((nextP - curP) / curP) * 10_000) / 100;
    }
  }

  return {
    ok: true,
    data: {
      network,
      venue: "meteora_damm_v2",
      direction: input.direction,
      tokenMint: ctx.tokenAMint,
      inputMint: input.direction === "buy" ? WSOL_MINT : ctx.tokenAMint,
      outputMint: input.direction === "buy" ? ctx.tokenAMint : WSOL_MINT,
      inputAmount: amountBig.toString(),
      outputAmount: quoteCalc.outputAmount.toString(),
      minOutputAmount: quoteCalc.minimumAmountOut.toString(),
      grossSolAmount:
        input.direction === "buy"
          ? amountBig.toString()
          : quoteCalc.outputAmount.toString(),
      slippageBps: input.slippageBps,
      priceImpactPct,
      hafnirFeeBps: 0,
      hafnirFeeAmount: "0",
      feeAsset: "SOL",
      feeMint: WSOL_MINT,
      swapMode: "ExactIn",
      estimatedNetworkFeeLamports:
        BASE_TX_FEE_LAMPORTS + PRIORITY_LAMPORTS.fast,
      routeLabels: ["Meteora DAMM v2 (Graduated Pool)"],
      additionalPlatformFeeBps: 0,
      dammV2PoolFeeBps: quoteCalc.poolFeeBps,
      dammV2PoolFeeRaw: quoteCalc.feeAmount.toString(),
      poolAddress: ctx.poolAddress,
      rawQuote: null,
      quotedAt: Date.now(),
    },
  };
}

/**
 * Prepares, simulates (fail-closed), and persists a non-custodial Meteora DAMM v2
 * graduated-pool swap transaction in `solanaTradeExecution`.
 */
export async function prepareMeteoraDammV2Trade(
  userId: string,
  input: PrepareTradeRequest,
): Promise<
  { ok: true; data: PreparedSolanaTradeResult } | { ok: false; error: string }
> {
  const network = input.network ?? "solana-devnet";
  if (!isSolanaTradingEnabled(network)) {
    return {
      ok: false,
      error:
        network === "solana-devnet"
          ? "Solana Devnet trading is disabled."
          : "Live Solana trading is disabled.",
    };
  }

  let userWalletPubkey: PublicKey;
  let tokenPubkey: PublicKey;
  try {
    userWalletPubkey = new PublicKey(input.userWallet.trim());
    tokenPubkey = new PublicKey(input.tokenMint.trim());
  } catch {
    return { ok: false, error: "Invalid Solana address." };
  }

  const userWallet = userWalletPubkey.toBase58();
  const tokenMint = tokenPubkey.toBase58();
  const db = getDb();

  const authz = await requireTradingCapability(userId);
  if (!authz.ok) return { ok: false, error: authz.error };

  const ownedWallet = await requireOwnedWallet({
    userId,
    chainFamily: "solana",
    address: userWallet,
  });
  if (!ownedWallet.ok) return { ok: false, error: ownedWallet.error };

  const feeCfg = await resolveHafnirFeeConfig(undefined, network);
  if (!feeCfg.ok) return { ok: false, error: feeCfg.error };

  const scopedIdempotencyKey = `${userId}:${network}:${userWallet}:${input.idempotencyKey}`;
  const existingByKey = await db.query.solanaTradeExecution.findFirst({
    where: eq(solanaTradeExecution.idempotencyKey, scopedIdempotencyKey),
  });
  if (existingByKey) {
    return {
      ok: false,
      error: `Duplicate trade submission blocked (idempotency key already used with status: ${existingByKey.executionStatus}).`,
    };
  }

  const quoteRes = await fetchMeteoraDammV2TradeQuote({
    network,
    tokenMint,
    direction: input.direction,
    amountBaseUnits: input.amountBaseUnits,
    slippageBps: input.slippageBps,
  });
  if (!quoteRes.ok) return quoteRes;
  const quote = quoteRes.data;

  const rpcUrl = getSolanaTradingRpcUrl(network);
  const connection = new Connection(rpcUrl, "confirmed");
  const amountBig = BigInt(input.amountBaseUnits);
  const priorityLamports = PRIORITY_LAMPORTS[input.priority];

  const wsolAta = await findAssociatedTokenAddress(
    userWalletPubkey,
    WSOL_MINT_PK,
    SPL_TOKEN_PROGRAM_ID,
  );
  const baseAta = await findAssociatedTokenAddress(
    userWalletPubkey,
    tokenPubkey,
    SPL_TOKEN_PROGRAM_ID,
  );

  let solBalanceLamports: bigint;
  let wsolAtaExists = true;
  try {
    const [userBal, wsolAtaInfo] = await Promise.all([
      connection.getBalance(userWalletPubkey),
      input.direction === "sell"
        ? connection.getAccountInfo(wsolAta, "confirmed")
        : Promise.resolve(null),
    ]);
    solBalanceLamports = BigInt(userBal);
    if (input.direction === "sell") {
      wsolAtaExists = wsolAtaInfo !== null;
    }
  } catch {
    return {
      ok: false,
      error: "Failed to verify wallet SOL balance on-chain.",
    };
  }

  const instructions: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_UNIT_LIMIT }),
    ComputeBudgetProgram.setComputeUnitPrice({
      microLamports: Math.max(
        1,
        Math.floor((priorityLamports * 1_000_000) / COMPUTE_UNIT_LIMIT),
      ),
    }),
    createAssociatedTokenAccountIdempotentInstruction({
      payer: userWalletPubkey,
      ata: wsolAta,
      owner: userWalletPubkey,
      mint: WSOL_MINT_PK,
      tokenProgramId: SPL_TOKEN_PROGRAM_ID,
    }),
    createAssociatedTokenAccountIdempotentInstruction({
      payer: userWalletPubkey,
      ata: baseAta,
      owner: userWalletPubkey,
      mint: tokenPubkey,
      tokenProgramId: SPL_TOKEN_PROGRAM_ID,
    }),
  ];

  if (input.direction === "buy") {
    const requiredLamports =
      amountBig + BigInt(priorityLamports) + ATA_RENT_BUFFER_LAMPORTS;
    if (solBalanceLamports < requiredLamports) {
      return {
        ok: false,
        error: `Insufficient SOL balance (need ${(Number(requiredLamports) / 1e9).toFixed(4)} SOL incl. fees & rent).`,
      };
    }

    if (amountBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      return {
        ok: false,
        error: "SOL amount exceeds supported transfer precision.",
      };
    }

    instructions.push(
      SystemProgram.transfer({
        fromPubkey: userWalletPubkey,
        toPubkey: wsolAta,
        lamports: Number(amountBig),
      }),
      createSyncNativeInstruction(wsolAta),
      await createMeteoraDammV2SwapInstruction({
        payer: userWalletPubkey,
        tokenAMint: tokenPubkey,
        tokenBMint: WSOL_MINT_PK,
        inputMint: WSOL_MINT_PK,
        outputMint: tokenPubkey,
        amountIn: amountBig,
        minimumAmountOut: BigInt(quote.minOutputAmount),
      }),
      createCloseTokenAccountInstruction({
        account: wsolAta,
        destination: userWalletPubkey,
        owner: userWalletPubkey,
      }),
    );
  } else {
    let userTokenBal = BigInt(0);
    try {
      const tokenAccInfo = await connection.getTokenAccountBalance(baseAta);
      userTokenBal = BigInt(tokenAccInfo.value.amount);
    } catch {
      return {
        ok: false,
        error: "Wallet does not hold a token account for this DAMM v2 token.",
      };
    }

    if (userTokenBal < amountBig) {
      return {
        ok: false,
        error: "Insufficient token balance for this DAMM v2 sell.",
      };
    }

    const requiredSellLamports =
      BigInt(BASE_TX_FEE_LAMPORTS + priorityLamports) +
      (wsolAtaExists ? BigInt(0) : WSOL_ATA_RENT_LAMPORTS);
    if (solBalanceLamports < requiredSellLamports) {
      return {
        ok: false,
        error: wsolAtaExists
          ? "Insufficient SOL balance for network transaction fees."
          : `Insufficient SOL balance for temporary WSOL account rent and network fees (need ${(Number(requiredSellLamports) / 1e9).toFixed(4)} SOL).`,
      };
    }

    instructions.push(
      await createMeteoraDammV2SwapInstruction({
        payer: userWalletPubkey,
        tokenAMint: tokenPubkey,
        tokenBMint: WSOL_MINT_PK,
        inputMint: tokenPubkey,
        outputMint: WSOL_MINT_PK,
        amountIn: amountBig,
        minimumAmountOut: BigInt(quote.minOutputAmount),
      }),
      createCloseTokenAccountInstruction({
        account: wsolAta,
        destination: userWalletPubkey,
        owner: userWalletPubkey,
      }),
    );
  }

  let latestBlockhash: { blockhash: Blockhash; lastValidBlockHeight: bigint };
  try {
    latestBlockhash = await connection.getLatestBlockhash("confirmed");
  } catch {
    return {
      ok: false,
      error: "Failed to fetch recent blockhash from Solana RPC.",
    };
  }

  const messageV0 = new TransactionMessage({
    payerKey: userWalletPubkey,
    recentBlockhash: latestBlockhash.blockhash,
    instructions,
  }).compileToV0Message();

  const tx = new VersionedTransaction(messageV0);
  const rawTxBytes = tx.serialize();
  const serializedTransaction = Buffer.from(rawTxBytes).toString("base64");
  const preparedMessageHash = computeMessageSha256(tx.message.serialize());

  try {
    const sim = await connection.simulateTransaction(tx, {
      sigVerify: false,
      replaceRecentBlockhash: true,
    });
    if (sim.value.err) {
      return {
        ok: false,
        error: `Meteora DAMM v2 transaction simulation failed: ${JSON.stringify(sim.value.err)}`,
      };
    }
  } catch {
    return {
      ok: false,
      error: "Failed to simulate Meteora DAMM v2 transaction.",
    };
  }

  const tradeId = `tr_${crypto.randomUUID()}`;
  const cleanQuote: Omit<SolanaTradeQuoteResult, "rawQuote"> = {
    network: quote.network,
    venue: "meteora_damm_v2",
    direction: quote.direction,
    tokenMint: quote.tokenMint,
    inputMint: quote.inputMint,
    outputMint: quote.outputMint,
    inputAmount: quote.inputAmount,
    outputAmount: quote.outputAmount,
    minOutputAmount: quote.minOutputAmount,
    grossSolAmount: quote.grossSolAmount,
    slippageBps: quote.slippageBps,
    priceImpactPct: quote.priceImpactPct,
    hafnirFeeBps: quote.hafnirFeeBps,
    hafnirFeeAmount: quote.hafnirFeeAmount,
    feeAsset: quote.feeAsset,
    feeMint: quote.feeMint,
    swapMode: quote.swapMode,
    estimatedNetworkFeeLamports: BASE_TX_FEE_LAMPORTS + priorityLamports,
    routeLabels: quote.routeLabels,
    additionalPlatformFeeBps: quote.additionalPlatformFeeBps,
    dammV2PoolFeeBps: quote.dammV2PoolFeeBps,
    dammV2PoolFeeRaw: quote.dammV2PoolFeeRaw,
    poolAddress: quote.poolAddress,
    quotedAt: quote.quotedAt,
  };

  try {
    await db.insert(solanaTradeExecution).values({
      id: tradeId,
      userId,
      idempotencyKey: scopedIdempotencyKey,
      network,
      productCategory: "trench",
      venue: "meteora_damm_v2",
      userWallet,
      tokenMint,
      direction: input.direction,
      inputMint: cleanQuote.inputMint,
      outputMint: cleanQuote.outputMint,
      inputAmount: cleanQuote.inputAmount,
      outputAmount: cleanQuote.outputAmount,
      grossSolAmount: cleanQuote.grossSolAmount,
      hafnirFeeBps: 0,
      hafnirFeeAmount: "0",
      feeAsset: "SOL",
      feeRecipient: feeCfg.data.feeRecipient,
      feeAccount: feeCfg.data.feeRecipient,
      swapMode: "ExactIn",
      feeMint: WSOL_MINT,
      preparedMessageHash,
      slippageBps: input.slippageBps,
      priceImpactPct: String(cleanQuote.priceImpactPct ?? 0),
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
    });
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === "23505") {
      return {
        ok: false,
        error:
          "Duplicate trade submission blocked (idempotency key already used).",
      };
    }
    return {
      ok: false,
      error: "Failed to persist prepared DAMM v2 trade execution.",
    };
  }

  void METEORA_DAMM_V2_PROGRAM_ID;

  return {
    ok: true,
    data: {
      tradeId,
      network,
      direction: input.direction,
      tokenMint,
      userWallet,
      serializedTransaction,
      preparedMessageHash,
      blockhash: latestBlockhash.blockhash,
      lastValidBlockHeight: Number(latestBlockhash.lastValidBlockHeight),
      feeRecipient: feeCfg.data.feeRecipient,
      feeAccount: feeCfg.data.feeRecipient,
      quote: cleanQuote,
    },
  };
}
