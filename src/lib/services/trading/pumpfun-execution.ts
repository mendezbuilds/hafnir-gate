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
import { decodePumpFunBondingCurveAccount } from "@/lib/market-engine/providers/solana-pumpfun";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  findAssociatedTokenAddress,
  SPL_TOKEN_PROGRAM_ID,
} from "@/lib/services/launchpad/solana-instructions";
import { requireOwnedWallet } from "@/lib/wallet/service";
import {
  getSolanaTradingRpcUrl,
  isSolanaTradingEnabled,
  resolveHafnirFeeConfig,
} from "./config";
import { computeMessageSha256 } from "./jupiter-execution";
import {
  HAFNIR_TRENCHES_FEE_BPS,
  PRIORITY_LAMPORTS,
  type PreparedSolanaTradeResult,
  type PrepareTradeRequest,
  type SolanaTradeQuoteResult,
  type TradeQuoteRequest,
  WSOL_MINT,
} from "./types";

export const PUMP_FUN_PROGRAM_ID = new PublicKey(
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
);
export const PUMP_FUN_GLOBAL_PDA = new PublicKey(
  "4wTV1YmiEkRvAtNtsSGPtUrqRYQMe5SKy2uB4Jjaxnjf",
);
export const PUMP_FUN_EVENT_AUTHORITY_PDA = new PublicKey(
  "Ce6TQqeHC9p8KetsN6JsjHK7UTZk7nasjjnr7XxXp9F1",
);

export const TOKEN_2022_PROGRAM_ID = new PublicKey(
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
);

/** Anchor sha256("global:buy")[0..8] */
export const PUMP_FUN_BUY_DISCRIMINATOR = Buffer.from([
  102, 6, 61, 18, 1, 218, 235, 234,
]);
/** Anchor sha256("global:sell")[0..8] */
export const PUMP_FUN_SELL_DISCRIMINATOR = Buffer.from([
  51, 230, 133, 164, 1, 127, 131, 173,
]);

const DEFAULT_PUMP_FUN_FEE_BPS = BigInt(100);
const GLOBAL_CACHE_TTL_MS = 300_000;
const BASE_TX_FEE_LAMPORTS = 5_000;
const ATA_RENT_BUFFER_LAMPORTS = BigInt(2_200_000);
const COMPUTE_UNIT_LIMIT = 200_000;

export interface PumpFunGlobalState {
  feeRecipient: PublicKey;
  feeBasisPoints: bigint;
}

export interface PumpFunCurveContext {
  mint: PublicKey;
  tokenProgram: PublicKey;
  bondingCurvePda: PublicKey;
  associatedBondingCurve: PublicKey;
  virtualTokenReserves: bigint;
  virtualSolReserves: bigint;
  realTokenReserves: bigint;
  realSolReserves: bigint;
  complete: boolean;
  creatorVault: PublicKey;
}

let cachedGlobalState: { value: PumpFunGlobalState; expiresAt: number } | null =
  null;

export function resetPumpFunGlobalCacheForTests(): void {
  cachedGlobalState = null;
}

function readU64LE(bytes: Uint8Array, offset: number): bigint {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getBigUint64(offset, true);
}

function writeU64LE(value: bigint): Buffer {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(value, 0);
  return buf;
}

export async function derivePumpFunBondingCurvePda(
  mint: PublicKey,
): Promise<PublicKey> {
  const [pda] = await PublicKey.findProgramAddress(
    [Buffer.from("bonding-curve"), mint.toBytes()],
    PUMP_FUN_PROGRAM_ID,
  );
  return pda;
}

export async function derivePumpFunCreatorVaultPda(
  creator: PublicKey,
): Promise<PublicKey> {
  const [pda] = await PublicKey.findProgramAddress(
    [Buffer.from("creator-vault"), creator.toBytes()],
    PUMP_FUN_PROGRAM_ID,
  );
  return pda;
}

export function decodePumpFunGlobalAccount(
  raw: Uint8Array,
): PumpFunGlobalState | null {
  // 8 (disc) + 1 (initialized) + 32 (authority) + 32 (feeRecipient) = 73 bytes minimum
  if (raw.byteLength < 73) return null;
  const feeRecipient = new PublicKey(raw.subarray(41, 73));
  const feeBasisPoints =
    raw.byteLength >= 113 ? readU64LE(raw, 105) : DEFAULT_PUMP_FUN_FEE_BPS;
  return {
    feeRecipient,
    feeBasisPoints:
      feeBasisPoints > BigInt(0) && feeBasisPoints <= BigInt(1000)
        ? feeBasisPoints
        : DEFAULT_PUMP_FUN_FEE_BPS,
  };
}

export async function fetchPumpFunGlobalState(
  connection: Connection,
): Promise<
  { ok: true; data: PumpFunGlobalState } | { ok: false; error: string }
> {
  const now = Date.now();
  if (cachedGlobalState && cachedGlobalState.expiresAt > now) {
    return { ok: true, data: cachedGlobalState.value };
  }

  try {
    const info = await connection.getAccountInfo(PUMP_FUN_GLOBAL_PDA);
    if (!info?.data) {
      return {
        ok: false,
        error: "Pump.fun global configuration account not found on-chain.",
      };
    }
    const decoded = decodePumpFunGlobalAccount(info.data);
    if (!decoded) {
      return {
        ok: false,
        error: "Failed to decode Pump.fun global configuration account.",
      };
    }
    cachedGlobalState = {
      value: decoded,
      expiresAt: now + GLOBAL_CACHE_TTL_MS,
    };
    return { ok: true, data: decoded };
  } catch {
    return {
      ok: false,
      error: "Failed to read Pump.fun global state from Solana RPC.",
    };
  }
}

export async function fetchPumpFunCurveContext(
  connection: Connection,
  tokenMint: PublicKey,
): Promise<
  { ok: true; data: PumpFunCurveContext } | { ok: false; error: string }
> {
  const bondingCurvePda = await derivePumpFunBondingCurvePda(tokenMint);
  let mintInfo: Awaited<ReturnType<Connection["getMultipleAccountsInfo"]>>[0];
  let curveInfo: Awaited<ReturnType<Connection["getMultipleAccountsInfo"]>>[1];

  try {
    const accounts = await connection.getMultipleAccountsInfo([
      tokenMint,
      bondingCurvePda,
    ]);
    mintInfo = accounts[0];
    curveInfo = accounts[1];
  } catch {
    return {
      ok: false,
      error: "Failed to load Pump.fun bonding-curve state from Solana RPC.",
    };
  }

  if (!mintInfo) {
    return { ok: false, error: "Token mint account does not exist on-chain." };
  }

  const tokenProgram = mintInfo.owner.equals(TOKEN_2022_PROGRAM_ID)
    ? TOKEN_2022_PROGRAM_ID
    : SPL_TOKEN_PROGRAM_ID;

  if (!curveInfo?.data) {
    return {
      ok: false,
      error: "Pump.fun bonding-curve account not found for this token.",
    };
  }

  const decoded = decodePumpFunBondingCurveAccount(curveInfo.data);
  if (!decoded) {
    return {
      ok: false,
      error: "Account is not a valid Pump.fun bonding curve.",
    };
  }

  if (decoded.complete) {
    return {
      ok: false,
      error:
        "Token has already graduated from the Pump.fun bonding curve; trade via Jupiter.",
    };
  }

  if (
    decoded.virtualSolReserves <= BigInt(0) ||
    decoded.virtualTokenReserves <= BigInt(0) ||
    decoded.realTokenReserves <= BigInt(0)
  ) {
    return {
      ok: false,
      error: "Pump.fun bonding curve has insufficient reserves for trading.",
    };
  }

  // Creator pubkey sits at offset 49..81 when account uses creator-fee layout
  const creator =
    curveInfo.data.byteLength >= 81
      ? new PublicKey(curveInfo.data.subarray(49, 81))
      : PUMP_FUN_PROGRAM_ID;
  const creatorVault = await derivePumpFunCreatorVaultPda(creator);
  const associatedBondingCurve = await findAssociatedTokenAddress(
    tokenMint,
    bondingCurvePda,
    tokenProgram,
  );

  return {
    ok: true,
    data: {
      mint: tokenMint,
      tokenProgram,
      bondingCurvePda,
      associatedBondingCurve,
      virtualTokenReserves: decoded.virtualTokenReserves,
      virtualSolReserves: decoded.virtualSolReserves,
      realTokenReserves: decoded.realTokenReserves,
      realSolReserves: decoded.realSolReserves,
      complete: decoded.complete,
      creatorVault,
    },
  };
}

export function computePumpFunBuyQuote(params: {
  grossSolLamports: bigint;
  virtualSolReserves: bigint;
  virtualTokenReserves: bigint;
  realTokenReserves: bigint;
  pumpFeeBps: bigint;
  slippageBps: number;
}):
  | {
      ok: true;
      hafnirFeeLamports: bigint;
      netSolAfterHafnir: bigint;
      tokensOut: bigint;
      minTokensOut: bigint;
      maxSolCost: bigint;
      priceImpactPct: number;
    }
  | { ok: false; error: string } {
  const {
    grossSolLamports,
    virtualSolReserves,
    virtualTokenReserves,
    realTokenReserves,
    pumpFeeBps,
    slippageBps,
  } = params;

  if (grossSolLamports <= BigInt(0)) {
    return { ok: false, error: "Buy amount must be greater than zero." };
  }

  const hafnirFeeLamports =
    (grossSolLamports * BigInt(HAFNIR_TRENCHES_FEE_BPS)) / BigInt(10_000);
  if (hafnirFeeLamports <= BigInt(0)) {
    return {
      ok: false,
      error: "Buy amount is too small to satisfy the 1% HAFNIR fee.",
    };
  }

  const netSolAfterHafnir = grossSolLamports - hafnirFeeLamports;
  const solForCurve =
    (netSolAfterHafnir * BigInt(10_000)) / (BigInt(10_000) + pumpFeeBps);
  if (solForCurve <= BigInt(0)) {
    return { ok: false, error: "Buy amount is too small after fees." };
  }

  const k = virtualSolReserves * virtualTokenReserves;
  const newVirtualSol = virtualSolReserves + solForCurve;
  const newVirtualToken = (k + newVirtualSol - BigInt(1)) / newVirtualSol;
  const rawTokensOut = virtualTokenReserves - newVirtualToken;
  const tokensOut =
    rawTokensOut > realTokenReserves ? realTokenReserves : rawTokensOut;

  if (tokensOut <= BigInt(0)) {
    return {
      ok: false,
      error: "Bonding curve output is zero for the requested buy amount.",
    };
  }

  const minTokensOut =
    (tokensOut * BigInt(10_000 - slippageBps)) / BigInt(10_000);
  const maxSolCost =
    (netSolAfterHafnir * BigInt(10_000 + slippageBps)) / BigInt(10_000);
  const priceImpactPct =
    Math.round(Number((solForCurve * BigInt(10_000)) / newVirtualSol)) / 100;

  return {
    ok: true,
    hafnirFeeLamports,
    netSolAfterHafnir,
    tokensOut,
    minTokensOut,
    maxSolCost,
    priceImpactPct,
  };
}

export function computePumpFunSellQuote(params: {
  tokenAmountIn: bigint;
  virtualSolReserves: bigint;
  virtualTokenReserves: bigint;
  pumpFeeBps: bigint;
  slippageBps: number;
}):
  | {
      ok: true;
      solOutBeforeHafnir: bigint;
      hafnirFeeLamports: bigint;
      netSolOut: bigint;
      minSolOutForCurve: bigint;
      minNetSolOut: bigint;
      priceImpactPct: number;
    }
  | { ok: false; error: string } {
  const {
    tokenAmountIn,
    virtualSolReserves,
    virtualTokenReserves,
    pumpFeeBps,
    slippageBps,
  } = params;

  if (tokenAmountIn <= BigInt(0)) {
    return { ok: false, error: "Sell amount must be greater than zero." };
  }

  const k = virtualSolReserves * virtualTokenReserves;
  const newVirtualToken = virtualTokenReserves + tokenAmountIn;
  const newVirtualSol = (k + newVirtualToken - BigInt(1)) / newVirtualToken;
  const grossCurveSolOut = virtualSolReserves - newVirtualSol;
  const pumpFee = (grossCurveSolOut * pumpFeeBps) / BigInt(10_000);
  const solOutBeforeHafnir = grossCurveSolOut - pumpFee;

  if (solOutBeforeHafnir <= BigInt(0)) {
    return {
      ok: false,
      error: "Sell amount produces zero SOL output on the bonding curve.",
    };
  }

  const hafnirFeeLamports =
    (solOutBeforeHafnir * BigInt(HAFNIR_TRENCHES_FEE_BPS)) / BigInt(10_000);
  if (hafnirFeeLamports <= BigInt(0)) {
    return {
      ok: false,
      error: "Sell output is too small to satisfy the 1% HAFNIR fee.",
    };
  }

  const netSolOut = solOutBeforeHafnir - hafnirFeeLamports;
  const minSolOutForCurve =
    (solOutBeforeHafnir * BigInt(10_000 - slippageBps)) / BigInt(10_000);
  const minNetSolOut =
    (netSolOut * BigInt(10_000 - slippageBps)) / BigInt(10_000);
  const priceImpactPct =
    Math.round(Number((tokenAmountIn * BigInt(10_000)) / newVirtualToken)) /
    100;

  return {
    ok: true,
    solOutBeforeHafnir,
    hafnirFeeLamports,
    netSolOut,
    minSolOutForCurve,
    minNetSolOut,
    priceImpactPct,
  };
}

export function buildPumpFunBuyInstruction(params: {
  feeRecipient: PublicKey;
  mint: PublicKey;
  bondingCurve: PublicKey;
  associatedBondingCurve: PublicKey;
  associatedUser: PublicKey;
  user: PublicKey;
  tokenProgram: PublicKey;
  creatorVault: PublicKey;
  amount: bigint;
  maxSolCost: bigint;
}): TransactionInstruction {
  const data = Buffer.concat([
    PUMP_FUN_BUY_DISCRIMINATOR,
    writeU64LE(params.amount),
    writeU64LE(params.maxSolCost),
  ]);

  return new TransactionInstruction({
    programId: PUMP_FUN_PROGRAM_ID,
    keys: [
      { pubkey: PUMP_FUN_GLOBAL_PDA, isSigner: false, isWritable: false },
      { pubkey: params.feeRecipient, isSigner: false, isWritable: true },
      { pubkey: params.mint, isSigner: false, isWritable: false },
      { pubkey: params.bondingCurve, isSigner: false, isWritable: true },
      {
        pubkey: params.associatedBondingCurve,
        isSigner: false,
        isWritable: true,
      },
      { pubkey: params.associatedUser, isSigner: false, isWritable: true },
      { pubkey: params.user, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: params.tokenProgram, isSigner: false, isWritable: false },
      { pubkey: params.creatorVault, isSigner: false, isWritable: true },
      {
        pubkey: PUMP_FUN_EVENT_AUTHORITY_PDA,
        isSigner: false,
        isWritable: false,
      },
      { pubkey: PUMP_FUN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data,
  });
}

export function buildPumpFunSellInstruction(params: {
  feeRecipient: PublicKey;
  mint: PublicKey;
  bondingCurve: PublicKey;
  associatedBondingCurve: PublicKey;
  associatedUser: PublicKey;
  user: PublicKey;
  tokenProgram: PublicKey;
  creatorVault: PublicKey;
  amount: bigint;
  minSolOutput: bigint;
}): TransactionInstruction {
  const data = Buffer.concat([
    PUMP_FUN_SELL_DISCRIMINATOR,
    writeU64LE(params.amount),
    writeU64LE(params.minSolOutput),
  ]);

  return new TransactionInstruction({
    programId: PUMP_FUN_PROGRAM_ID,
    keys: [
      { pubkey: PUMP_FUN_GLOBAL_PDA, isSigner: false, isWritable: false },
      { pubkey: params.feeRecipient, isSigner: false, isWritable: true },
      { pubkey: params.mint, isSigner: false, isWritable: false },
      { pubkey: params.bondingCurve, isSigner: false, isWritable: true },
      {
        pubkey: params.associatedBondingCurve,
        isSigner: false,
        isWritable: true,
      },
      { pubkey: params.associatedUser, isSigner: false, isWritable: true },
      { pubkey: params.user, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: params.creatorVault, isSigner: false, isWritable: true },
      { pubkey: params.tokenProgram, isSigner: false, isWritable: false },
      {
        pubkey: PUMP_FUN_EVENT_AUTHORITY_PDA,
        isSigner: false,
        isWritable: false,
      },
      { pubkey: PUMP_FUN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data,
  });
}

export async function fetchPumpFunTradeQuote(
  input: TradeQuoteRequest,
): Promise<
  { ok: true; data: SolanaTradeQuoteResult } | { ok: false; error: string }
> {
  let tokenPubkey: PublicKey;
  try {
    tokenPubkey = new PublicKey(input.tokenMint.trim());
  } catch {
    return { ok: false, error: "Invalid Solana token mint address." };
  }

  const connection = new Connection(getSolanaTradingRpcUrl(), "confirmed");
  const [globalRes, curveRes] = await Promise.all([
    fetchPumpFunGlobalState(connection),
    fetchPumpFunCurveContext(connection, tokenPubkey),
  ]);

  if (!globalRes.ok) return globalRes;
  if (!curveRes.ok) return curveRes;

  const amountBig = BigInt(input.amountBaseUnits);
  const curve = curveRes.data;
  const pumpFeeBps = globalRes.data.feeBasisPoints;

  if (input.direction === "buy") {
    const q = computePumpFunBuyQuote({
      grossSolLamports: amountBig,
      virtualSolReserves: curve.virtualSolReserves,
      virtualTokenReserves: curve.virtualTokenReserves,
      realTokenReserves: curve.realTokenReserves,
      pumpFeeBps,
      slippageBps: input.slippageBps,
    });
    if (!q.ok) return q;

    return {
      ok: true,
      data: {
        network: "solana",
        venue: "pumpfun",
        direction: "buy",
        tokenMint: tokenPubkey.toBase58(),
        inputMint: WSOL_MINT,
        outputMint: tokenPubkey.toBase58(),
        inputAmount: amountBig.toString(),
        outputAmount: q.tokensOut.toString(),
        minOutputAmount: q.minTokensOut.toString(),
        grossSolAmount: amountBig.toString(),
        slippageBps: input.slippageBps,
        priceImpactPct: q.priceImpactPct,
        hafnirFeeBps: HAFNIR_TRENCHES_FEE_BPS,
        hafnirFeeAmount: q.hafnirFeeLamports.toString(),
        feeAsset: "SOL",
        feeMint: WSOL_MINT,
        swapMode: "ExactIn",
        estimatedNetworkFeeLamports:
          BASE_TX_FEE_LAMPORTS + PRIORITY_LAMPORTS.fast,
        routeLabels: ["Pump.fun Bonding Curve"],
        rawQuote: null,
        quotedAt: Date.now(),
      },
    };
  }

  const q = computePumpFunSellQuote({
    tokenAmountIn: amountBig,
    virtualSolReserves: curve.virtualSolReserves,
    virtualTokenReserves: curve.virtualTokenReserves,
    pumpFeeBps,
    slippageBps: input.slippageBps,
  });
  if (!q.ok) return q;

  return {
    ok: true,
    data: {
      network: "solana",
      venue: "pumpfun",
      direction: "sell",
      tokenMint: tokenPubkey.toBase58(),
      inputMint: tokenPubkey.toBase58(),
      outputMint: WSOL_MINT,
      inputAmount: amountBig.toString(),
      outputAmount: q.netSolOut.toString(),
      minOutputAmount: q.minNetSolOut.toString(),
      grossSolAmount: q.solOutBeforeHafnir.toString(),
      slippageBps: input.slippageBps,
      priceImpactPct: q.priceImpactPct,
      hafnirFeeBps: HAFNIR_TRENCHES_FEE_BPS,
      hafnirFeeAmount: q.hafnirFeeLamports.toString(),
      feeAsset: "SOL",
      feeMint: WSOL_MINT,
      swapMode: "ExactIn",
      estimatedNetworkFeeLamports:
        BASE_TX_FEE_LAMPORTS + PRIORITY_LAMPORTS.fast,
      routeLabels: ["Pump.fun Bonding Curve"],
      rawQuote: null,
      quotedAt: Date.now(),
    },
  };
}

export async function preparePumpFunTrade(
  userId: string,
  input: PrepareTradeRequest,
): Promise<
  { ok: true; data: PreparedSolanaTradeResult } | { ok: false; error: string }
> {
  if (!isSolanaTradingEnabled()) {
    return {
      ok: false,
      error:
        "Live Solana trading is disabled (SOLANA_TRADING_ENABLED is not enabled).",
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

  const feeCfg = await resolveHafnirFeeConfig();
  if (!feeCfg.ok) return { ok: false, error: feeCfg.error };

  const existingByKey = await db.query.solanaTradeExecution.findFirst({
    where: eq(solanaTradeExecution.idempotencyKey, input.idempotencyKey),
  });
  if (existingByKey) {
    return {
      ok: false,
      error: `Duplicate trade submission blocked (idempotency key already used with status: ${existingByKey.executionStatus}).`,
    };
  }

  const connection = new Connection(getSolanaTradingRpcUrl(), "confirmed");
  const [globalRes, curveRes] = await Promise.all([
    fetchPumpFunGlobalState(connection),
    fetchPumpFunCurveContext(connection, tokenPubkey),
  ]);
  if (!globalRes.ok) return globalRes;
  if (!curveRes.ok) return curveRes;

  const curve = curveRes.data;
  const globalState = globalRes.data;
  const associatedUser = await findAssociatedTokenAddress(
    tokenPubkey,
    userWalletPubkey,
    curve.tokenProgram,
  );
  const amountBig = BigInt(input.amountBaseUnits);
  const priorityLamports = PRIORITY_LAMPORTS[input.priority];

  // Validate user SOL balance (and token balance on sell)
  let solBalanceLamports: bigint;
  try {
    solBalanceLamports = BigInt(await connection.getBalance(userWalletPubkey));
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
  ];

  const feeRecipientPubkey = new PublicKey(feeCfg.data.feeRecipient);
  let quote: Omit<SolanaTradeQuoteResult, "rawQuote">;

  if (input.direction === "buy") {
    const q = computePumpFunBuyQuote({
      grossSolLamports: amountBig,
      virtualSolReserves: curve.virtualSolReserves,
      virtualTokenReserves: curve.virtualTokenReserves,
      realTokenReserves: curve.realTokenReserves,
      pumpFeeBps: globalState.feeBasisPoints,
      slippageBps: input.slippageBps,
    });
    if (!q.ok) return q;

    const requiredLamports =
      amountBig + BigInt(priorityLamports) + ATA_RENT_BUFFER_LAMPORTS;
    if (solBalanceLamports < requiredLamports) {
      return {
        ok: false,
        error: `Insufficient SOL balance (need ${(Number(requiredLamports) / 1e9).toFixed(4)} SOL incl. fees & rent).`,
      };
    }

    instructions.push(
      createAssociatedTokenAccountIdempotentInstruction({
        payer: userWalletPubkey,
        ata: associatedUser,
        owner: userWalletPubkey,
        mint: tokenPubkey,
        tokenProgramId: curve.tokenProgram,
      }),
      SystemProgram.transfer({
        fromPubkey: userWalletPubkey,
        toPubkey: feeRecipientPubkey,
        lamports: q.hafnirFeeLamports,
      }),
      buildPumpFunBuyInstruction({
        feeRecipient: globalState.feeRecipient,
        mint: tokenPubkey,
        bondingCurve: curve.bondingCurvePda,
        associatedBondingCurve: curve.associatedBondingCurve,
        associatedUser,
        user: userWalletPubkey,
        tokenProgram: curve.tokenProgram,
        creatorVault: curve.creatorVault,
        amount: q.tokensOut,
        maxSolCost: q.maxSolCost,
      }),
    );

    quote = {
      network: "solana",
      venue: "pumpfun",
      direction: "buy",
      tokenMint,
      inputMint: WSOL_MINT,
      outputMint: tokenMint,
      inputAmount: amountBig.toString(),
      outputAmount: q.tokensOut.toString(),
      minOutputAmount: q.minTokensOut.toString(),
      grossSolAmount: amountBig.toString(),
      slippageBps: input.slippageBps,
      priceImpactPct: q.priceImpactPct,
      hafnirFeeBps: HAFNIR_TRENCHES_FEE_BPS,
      hafnirFeeAmount: q.hafnirFeeLamports.toString(),
      feeAsset: "SOL",
      feeMint: WSOL_MINT,
      swapMode: "ExactIn",
      estimatedNetworkFeeLamports: BASE_TX_FEE_LAMPORTS + priorityLamports,
      routeLabels: ["Pump.fun Bonding Curve"],
      quotedAt: Date.now(),
    };
  } else {
    // Sell: verify on-chain token balance
    let userTokenBal = BigInt(0);
    try {
      const tokenAccInfo = await connection.getTokenAccountBalance(associatedUser);
      userTokenBal = BigInt(tokenAccInfo.value.amount);
    } catch {
      return {
        ok: false,
        error: "Wallet does not hold a token account for this bonding-curve token.",
      };
    }

    if (userTokenBal < amountBig) {
      return {
        ok: false,
        error: "Insufficient token balance for this bonding-curve sell.",
      };
    }

    const q = computePumpFunSellQuote({
      tokenAmountIn: amountBig,
      virtualSolReserves: curve.virtualSolReserves,
      virtualTokenReserves: curve.virtualTokenReserves,
      pumpFeeBps: globalState.feeBasisPoints,
      slippageBps: input.slippageBps,
    });
    if (!q.ok) return q;

    if (solBalanceLamports < BigInt(BASE_TX_FEE_LAMPORTS + priorityLamports)) {
      return {
        ok: false,
        error: "Insufficient SOL balance for network transaction fees.",
      };
    }

    instructions.push(
      buildPumpFunSellInstruction({
        feeRecipient: globalState.feeRecipient,
        mint: tokenPubkey,
        bondingCurve: curve.bondingCurvePda,
        associatedBondingCurve: curve.associatedBondingCurve,
        associatedUser,
        user: userWalletPubkey,
        tokenProgram: curve.tokenProgram,
        creatorVault: curve.creatorVault,
        amount: amountBig,
        minSolOutput: q.minSolOutForCurve,
      }),
      SystemProgram.transfer({
        fromPubkey: userWalletPubkey,
        toPubkey: feeRecipientPubkey,
        lamports: q.hafnirFeeLamports,
      }),
    );

    quote = {
      network: "solana",
      venue: "pumpfun",
      direction: "sell",
      tokenMint,
      inputMint: tokenMint,
      outputMint: WSOL_MINT,
      inputAmount: amountBig.toString(),
      outputAmount: q.netSolOut.toString(),
      minOutputAmount: q.minNetSolOut.toString(),
      grossSolAmount: q.solOutBeforeHafnir.toString(),
      slippageBps: input.slippageBps,
      priceImpactPct: q.priceImpactPct,
      hafnirFeeBps: HAFNIR_TRENCHES_FEE_BPS,
      hafnirFeeAmount: q.hafnirFeeLamports.toString(),
      feeAsset: "SOL",
      feeMint: WSOL_MINT,
      swapMode: "ExactIn",
      estimatedNetworkFeeLamports: BASE_TX_FEE_LAMPORTS + priorityLamports,
      routeLabels: ["Pump.fun Bonding Curve"],
      quotedAt: Date.now(),
    };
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
        error: `Bonding-curve transaction simulation failed: ${JSON.stringify(sim.value.err)}`,
      };
    }
  } catch {
    return {
      ok: false,
      error: "Failed to simulate Pump.fun bonding-curve transaction.",
    };
  }

  const tradeId = `tr_${crypto.randomUUID()}`;
  await db.insert(solanaTradeExecution).values({
    id: tradeId,
    userId,
    idempotencyKey: input.idempotencyKey,
    network: "solana",
    productCategory: "trench",
    venue: "pumpfun",
    userWallet,
    tokenMint,
    direction: input.direction,
    inputMint: quote.inputMint,
    outputMint: quote.outputMint,
    inputAmount: quote.inputAmount,
    outputAmount: quote.outputAmount,
    grossSolAmount: quote.grossSolAmount,
    hafnirFeeBps: quote.hafnirFeeBps,
    hafnirFeeAmount: quote.hafnirFeeAmount,
    feeAsset: "SOL",
    feeRecipient: feeCfg.data.feeRecipient,
    feeAccount: feeCfg.data.feeRecipient,
    swapMode: "ExactIn",
    feeMint: WSOL_MINT,
    preparedMessageHash,
    slippageBps: input.slippageBps,
    priceImpactPct: String(quote.priceImpactPct ?? 0),
    executionStatus: "prepared",
    confirmationStatus: "unconfirmed",
    reconciliationStatus: "pending",
  });

  return {
    ok: true,
    data: {
      tradeId,
      network: "solana",
      direction: input.direction,
      tokenMint,
      userWallet,
      serializedTransaction,
      preparedMessageHash,
      lastValidBlockHeight: Number(latestBlockhash.lastValidBlockHeight),
      feeRecipient: feeCfg.data.feeRecipient,
      feeAccount: feeCfg.data.feeRecipient,
      quote,
    },
  };
}
