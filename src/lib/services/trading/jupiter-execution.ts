import { createHash, randomUUID } from "node:crypto";
import { Connection, PublicKey, VersionedTransaction } from "@solana/web3.js";
import { and, eq } from "drizzle-orm";
import { requireTradingCapability } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import {
  marketAsset,
  solanaTradeExecution,
} from "@/lib/db/schema";
import { requireOwnedWallet } from "@/lib/wallet/service";
import { SPL_TOKEN_PROGRAM_ID } from "@/lib/services/launchpad/solana-instructions";
import {
  getJupiterSwapBaseUrl,
  getSolanaTradingRpcUrl,
  isSolanaTradingEnabled,
  resolveHafnirFeeConfig,
  verifyFeeAccountOnChain,
} from "./config";
import {
  HAFNIR_TRENCHES_FEE_BPS,
  type JupiterQuoteResponsePayload,
  type PreparedSolanaTradeResult,
  type PrepareTradeRequest,
  PRIORITY_LAMPORTS,
  type SolanaTradeQuoteResult,
  type TradeQuoteRequest,
  WSOL_MINT,
} from "./types";

const QUOTE_TIMEOUT_MS = 8_000;
const SWAP_TIMEOUT_MS = 10_000;
export const JUPITER_V6_PROGRAM_ID =
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const PREPARED_ALLOWED_PROGRAMS = new Set<string>([
  JUPITER_V6_PROGRAM_ID,
  "11111111111111111111111111111111", // SystemProgram
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", // SPL Token
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", // Token-2022
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", // Associated Token
  "ComputeBudget111111111111111111111111111111", // ComputeBudget
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", // Memo v2
  "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo", // Memo v1
]);

interface JupiterSwapResponsePayload {
  swapTransaction?: string;
  lastValidBlockHeight?: number;
  prioritizationFeeLamports?: number;
  simulationError?: unknown;
  error?: string;
}

export function computeMessageSha256(messageBytes: Uint8Array): string {
  return createHash("sha256").update(messageBytes).digest("hex");
}

/**
 * Slices the raw serialized Solana transaction message bytes directly from a
 * wire-format transaction (compact-u16 signature count + N * 64-byte signatures + message),
 * without deserializing and re-serializing/reconstructing the message.
 */
export function extractRawMessageBytesFromTransactionBytes(
  rawTxBytes: Uint8Array,
): Uint8Array | null {
  if (rawTxBytes.length < 2) return null;

  let sigCount = 0;
  let shift = 0;
  let offset = 0;
  for (let i = 0; i < 3; i++) {
    if (offset >= rawTxBytes.length) return null;
    const byte = rawTxBytes[offset++]!;
    sigCount |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7;
    if (i === 2) return null;
  }

  const messageOffset = offset + sigCount * 64;
  if (messageOffset >= rawTxBytes.length) return null;

  return Uint8Array.from(rawTxBytes.subarray(messageOffset));
}

function validateSolanaMint(raw: string, label: string): PublicKey {
  try {
    return new PublicKey(raw.trim());
  } catch {
    throw new Error(`Invalid ${label} address: ${raw}`);
  }
}

export function stripRawQuote(
  quote: SolanaTradeQuoteResult,
): Omit<SolanaTradeQuoteResult, "rawQuote"> {
  return {
    network: quote.network,
    venue: quote.venue,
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
    estimatedNetworkFeeLamports: quote.estimatedNetworkFeeLamports,
    routeLabels: quote.routeLabels,
    ...(quote.dbcTotalFeeBps !== undefined
      ? { dbcTotalFeeBps: quote.dbcTotalFeeBps }
      : {}),
    ...(quote.dbcHafnirFeeBps !== undefined
      ? { dbcHafnirFeeBps: quote.dbcHafnirFeeBps }
      : {}),
    ...(quote.dbcMeteoraFeeBps !== undefined
      ? { dbcMeteoraFeeBps: quote.dbcMeteoraFeeBps }
      : {}),
    ...(quote.additionalPlatformFeeBps !== undefined
      ? { additionalPlatformFeeBps: quote.additionalPlatformFeeBps }
      : {}),
    ...(quote.dbcTradingFeeRaw !== undefined
      ? { dbcTradingFeeRaw: quote.dbcTradingFeeRaw }
      : {}),
    ...(quote.dbcProtocolFeeRaw !== undefined
      ? { dbcProtocolFeeRaw: quote.dbcProtocolFeeRaw }
      : {}),
    ...(quote.dammV2PoolFeeBps !== undefined
      ? { dammV2PoolFeeBps: quote.dammV2PoolFeeBps }
      : {}),
    ...(quote.dammV2PoolFeeRaw !== undefined
      ? { dammV2PoolFeeRaw: quote.dammV2PoolFeeRaw }
      : {}),
    ...(quote.poolAddress !== undefined
      ? { poolAddress: quote.poolAddress }
      : {}),
    ...(quote.configAddress !== undefined
      ? { configAddress: quote.configAddress }
      : {}),
    quotedAt: quote.quotedAt,
  };
}

function classifySolanaSimulationError(err: unknown): string {
  const raw = JSON.stringify(err);
  if (raw.includes("6001") || raw.includes("0x1771")) {
    return "Swap simulation failed: slippage tolerance exceeded. Try increasing slippage or refreshing the quote.";
  }
  if (raw.includes("InsufficientFunds") || raw.includes('"Custom":1') || raw.includes("0x1")) {
    return "Swap simulation failed: insufficient SOL or token balance for swap and fees.";
  }
  return `Transaction simulation failed: ${raw}`;
}

function readU64LE(data: Uint8Array, offset: number): bigint {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return view.getBigUint64(offset, true);
}

/**
 * Deserializes a Jupiter VersionedTransaction, resolves any Address Lookup Tables,
 * verifies the user wallet is a signer, and independently verifies that an actual
 * SPL Token transfer or Jupiter swap instruction writes to `feeAccount`.
 */
export async function verifyPreparedSwapTransaction(params: {
  connection: Connection;
  serializedTransaction: string;
  userWallet: string;
  feeAccount: string;
}): Promise<
  | { ok: true; tx: VersionedTransaction; rawMessageBytes: Uint8Array }
  | { ok: false; error: string }
> {
  let tx: VersionedTransaction;
  let rawMessageBytes: Uint8Array | null;
  try {
    const rawBytes = Buffer.from(params.serializedTransaction, "base64");
    rawMessageBytes = extractRawMessageBytesFromTransactionBytes(rawBytes);
    if (!rawMessageBytes) {
      return {
        ok: false,
        error: "Unable to extract raw serialized message bytes from Jupiter transaction.",
      };
    }
    tx = VersionedTransaction.deserialize(rawBytes);
  } catch {
    return {
      ok: false,
      error: "Invalid serialized VersionedTransaction returned by Jupiter.",
    };
  }

  const staticKeys: string[] = tx.message.staticAccountKeys.map((k) =>
    k.toBase58(),
  );
  const userIdx = staticKeys.indexOf(params.userWallet);
  if (userIdx < 0 || !tx.message.isAccountSigner(userIdx)) {
    return {
      ok: false,
      error:
        "Prepared transaction does not require the connected user wallet as a signer.",
    };
  }

  // Resolve Address Lookup Tables (ALTs) when present (v0 messages)
  const writableLoaded: string[] = [];
  const readonlyLoaded: string[] = [];
  const lookups =
    "addressTableLookups" in tx.message &&
    Array.isArray(tx.message.addressTableLookups)
      ? tx.message.addressTableLookups
      : [];

  if (lookups.length > 0) {
    for (const lookup of lookups) {
      const altRes = await params.connection.getAddressLookupTable(
        lookup.accountKey,
      );
      if (!altRes.value) {
        return {
          ok: false,
          error: `Unable to resolve Address Lookup Table ${lookup.accountKey.toBase58()} for fee verification.`,
        };
      }
      const addresses = altRes.value.state.addresses;
      for (const idx of lookup.writableIndexes) {
        const addr = addresses[idx];
        if (!addr) {
          return {
            ok: false,
            error: "Address Lookup Table writable index out of bounds.",
          };
        }
        writableLoaded.push(addr.toBase58());
      }
      for (const idx of lookup.readonlyIndexes) {
        const addr = addresses[idx];
        if (!addr) {
          return {
            ok: false,
            error: "Address Lookup Table readonly index out of bounds.",
          };
        }
        readonlyLoaded.push(addr.toBase58());
      }
    }
  }

  const allKeys = [...staticKeys, ...writableLoaded, ...readonlyLoaded];
  const staticCount = staticKeys.length;
  const writableEnd = staticCount + writableLoaded.length;

  const isWritableAt = (idx: number): boolean => {
    if (idx < staticCount) {
      return tx.message.isAccountWritable(idx);
    }
    return idx >= staticCount && idx < writableEnd;
  };

  const feeIdx = allKeys.indexOf(params.feeAccount);
  if (feeIdx < 0 || !isWritableAt(feeIdx)) {
    return {
      ok: false,
      error:
        "Prepared transaction does not include HAFNIR's WSOL fee account as a writable account.",
    };
  }

  const splTokenId = SPL_TOKEN_PROGRAM_ID.toBase58();
  let verifiedFeeInstruction = false;

  for (const ix of tx.message.compiledInstructions) {
    const programId = allKeys[ix.programIdIndex];
    if (!programId || !PREPARED_ALLOWED_PROGRAMS.has(programId)) {
      return {
        ok: false,
        error: `Prepared transaction contains an unrecognized or unauthorized third-party instruction (${programId ?? "unknown"}).`,
      };
    }

    // 1. Direct SPL Token Transfer (3) or TransferChecked (12) to feeAccount
    if (programId === splTokenId && ix.data.length >= 9) {
      const op = ix.data[0];
      if (op === 3 && ix.accountKeyIndexes.length >= 2) {
        const destIdx = ix.accountKeyIndexes[1];
        const amt = readU64LE(ix.data, 1);
        if (destIdx === feeIdx && amt > BigInt(0)) {
          verifiedFeeInstruction = true;
        }
      } else if (op === 12 && ix.accountKeyIndexes.length >= 3) {
        const destIdx = ix.accountKeyIndexes[2];
        const amt = readU64LE(ix.data, 1);
        if (destIdx === feeIdx && amt > BigInt(0)) {
          verifiedFeeInstruction = true;
        }
      }
    }

    // 2. Jupiter v6 Swap instruction referencing writable feeAccount
    if (
      programId === JUPITER_V6_PROGRAM_ID &&
      ix.accountKeyIndexes.includes(feeIdx)
    ) {
      verifiedFeeInstruction = true;
    }
  }

  if (!verifiedFeeInstruction) {
    return {
      ok: false,
      error:
        "Prepared transaction does not contain a verifiable platform-fee instruction targeting HAFNIR's fee account.",
    };
  }

  return { ok: true, tx, rawMessageBytes };
}

/**
 * Retrieves a live Jupiter Swap v1 quote with HAFNIR's 1% (100 bps) platform fee enforced.
 * Rejects any route where Jupiter cannot guarantee the 100 bps platform fee or where
 * the fee mint conflicts with the configured/on-chain fee account mint.
 */
export async function fetchJupiterTradeQuote(
  input: TradeQuoteRequest,
  options?: { expectedFeeMint?: string | null },
): Promise<
  { ok: true; data: SolanaTradeQuoteResult } | { ok: false; error: string }
> {
  if (input.network !== "solana") {
    return { ok: false, error: "Only Solana mainnet swaps are supported." };
  }

  let tokenPubkey: PublicKey;
  try {
    tokenPubkey = validateSolanaMint(input.tokenMint, "token mint");
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Invalid token mint",
    };
  }

  const tokenMint = tokenPubkey.toBase58();
  if (tokenMint === WSOL_MINT) {
    return {
      ok: false,
      error: "Cannot swap WSOL to WSOL. Select a graduated SPL token.",
    };
  }

  const inputMint = input.direction === "buy" ? WSOL_MINT : tokenMint;
  const outputMint = input.direction === "buy" ? tokenMint : WSOL_MINT;

  const { quoteUrl, apiKey } = getJupiterSwapBaseUrl();
  const params = new URLSearchParams({
    inputMint,
    outputMint,
    amount: input.amountBaseUnits,
    slippageBps: String(input.slippageBps),
    platformFeeBps: String(HAFNIR_TRENCHES_FEE_BPS),
    swapMode: "ExactIn",
  });

  const headers: Record<string, string> = { accept: "application/json" };
  if (apiKey) headers["x-api-key"] = apiKey;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUOTE_TIMEOUT_MS);

  let payload: JupiterQuoteResponsePayload;
  try {
    const res = await fetch(`${quoteUrl}?${params.toString()}`, {
      headers,
      signal: controller.signal,
      cache: "no-store",
    });
    const text = await res.text();
    if (!res.ok) {
      let errMsg = `Jupiter quote failed (HTTP ${res.status})`;
      try {
        const parsedErr = JSON.parse(text) as { error?: string; errorCode?: string };
        if (parsedErr.errorCode === "COULD_NOT_FIND_ANY_ROUTE") {
          errMsg = "No graduated Jupiter swap route found for this token.";
        } else if (parsedErr.error) {
          errMsg = parsedErr.error;
        }
      } catch {
        // non-JSON response
      }
      return { ok: false, error: errMsg };
    }
    payload = JSON.parse(text) as JupiterQuoteResponsePayload;
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error && err.name === "AbortError"
          ? "Jupiter quote request timed out."
          : "Failed to reach Jupiter quote API.",
    };
  } finally {
    clearTimeout(timer);
  }

  if (!payload.outAmount || !payload.inAmount) {
    return { ok: false, error: "Malformed Jupiter quote response." };
  }

  if (payload.swapMode !== "ExactIn") {
    return {
      ok: false,
      error: `Unsupported Jupiter swapMode (${payload.swapMode ?? "missing"}); expected ExactIn.`,
    };
  }

  // Resolve actual fee mint from Jupiter quote / configured fee account rather than assuming WSOL
  const rawQuotedFeeMint = payload.platformFee?.feeMint?.trim() || null;
  let quotedFeeMint: string | null = null;
  if (rawQuotedFeeMint) {
    try {
      quotedFeeMint = new PublicKey(rawQuotedFeeMint).toBase58();
    } catch {
      return {
        ok: false,
        error: `Invalid Jupiter platform fee mint (${rawQuotedFeeMint}).`,
      };
    }
  }

  const configuredFeeMint = process.env.HAFNIR_SOLANA_FEE_MINT?.trim() || null;
  const hasExplicitFeeAccount = Boolean(
    process.env.HAFNIR_SOLANA_FEE_ACCOUNT?.trim() ||
      process.env.HAFNIR_SOLANA_WSOL_FEE_ACCOUNT?.trim(),
  );
  const expectedFeeMint =
    options?.expectedFeeMint ??
    configuredFeeMint ??
    (hasExplicitFeeAccount ? null : WSOL_MINT);

  const isWsolInputBuy =
    input.direction === "buy" &&
    inputMint === WSOL_MINT &&
    expectedFeeMint === WSOL_MINT;

  if (quotedFeeMint && expectedFeeMint) {
    const allowedBuyOutputFeeMint =
      isWsolInputBuy && quotedFeeMint === outputMint;
    if (quotedFeeMint !== expectedFeeMint && !allowedBuyOutputFeeMint) {
      return {
        ok: false,
        error: `Unsupported Jupiter platform fee mint (${quotedFeeMint}); expected ${expectedFeeMint}.`,
      };
    }
  }

  const feeMint = isWsolInputBuy
    ? WSOL_MINT
    : (quotedFeeMint ?? expectedFeeMint);
  if (!feeMint) {
    return {
      ok: false,
      error:
        "Unable to resolve platform fee mint from Jupiter quote or HAFNIR fee configuration.",
    };
  }
  const feeAsset = feeMint === WSOL_MINT ? "WSOL" : feeMint;

  // Strictly enforce HAFNIR's 1% (100 bps) platform fee
  const feeBps = payload.platformFee?.feeBps;
  const feeAmountStr = payload.platformFee?.amount ?? "0";
  let quotedPlatformFeeAmount = BigInt(0);
  try {
    quotedPlatformFeeAmount = BigInt(feeAmountStr);
  } catch {
    quotedPlatformFeeAmount = BigInt(0);
  }

  if (
    feeBps !== HAFNIR_TRENCHES_FEE_BPS ||
    quotedPlatformFeeAmount <= BigInt(0)
  ) {
    return {
      ok: false,
      error:
        "Jupiter route does not support HAFNIR's 1% platform fee for this trade size or token.",
    };
  }

  // On ExactIn BUY swaps with a WSOL feeAccount, Jupiter /quote reports platformFee.amount
  // in outputMint units while Jupiter /swap deducts 100 bps from WSOL inputMint on-chain.
  const feeAmountBig = isWsolInputBuy
    ? (BigInt(payload.inAmount) * BigInt(HAFNIR_TRENCHES_FEE_BPS)) /
      BigInt(10_000)
    : quotedPlatformFeeAmount;

  if (feeAmountBig <= BigInt(0)) {
    return {
      ok: false,
      error:
        "Jupiter route does not support HAFNIR's 1% platform fee for this trade size or token.",
    };
  }

  const impactRaw =
    payload.priceImpactPct !== undefined ? Number(payload.priceImpactPct) : null;
  const routeLabels = Array.isArray(payload.routePlan)
    ? Array.from(
        new Set(
          payload.routePlan
            .map((r) => r.swapInfo?.label)
            .filter((s): s is string => Boolean(s)),
        ),
      )
    : [];

  const grossSolAmount =
    input.direction === "buy" ? payload.inAmount : payload.outAmount;

  return {
    ok: true,
    data: {
      network: "solana",
      venue: "jupiter",
      direction: input.direction,
      tokenMint,
      inputMint,
      outputMint,
      inputAmount: payload.inAmount,
      outputAmount: payload.outAmount,
      minOutputAmount: payload.otherAmountThreshold ?? payload.outAmount,
      grossSolAmount,
      slippageBps: payload.slippageBps ?? input.slippageBps,
      priceImpactPct:
        impactRaw !== null && Number.isFinite(impactRaw)
          ? impactRaw * 100
          : null,
      hafnirFeeBps: HAFNIR_TRENCHES_FEE_BPS,
      hafnirFeeAmount: feeAmountBig.toString(),
      feeAsset,
      feeMint,
      swapMode: "ExactIn",
      estimatedNetworkFeeLamports: 5_000 + PRIORITY_LAMPORTS.fast,
      routeLabels,
      rawQuote: payload,
      quotedAt: Date.now(),
    },
  };
}

/**
 * Fail-closed graduation eligibility check for post-graduation Jupiter trading.
 * Rejects uncatalogued mints, inactive or restricted tokens, missing graduation
 * metadata, ungraduated bonding-curve tokens, and catalog query errors.
 */
export async function verifySolanaGraduationEligibility(
  tokenMint: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const db = getDb();
  let catalogRow:
    | {
        origin?: string | null;
        graduated?: unknown;
        isActive?: boolean;
        verificationStatus?: string | null;
        tradabilityStatus?: string | null;
        primaryPoolAddress?: string | null;
      }
    | null
    | undefined;

  try {
    catalogRow = await db.query.marketAsset.findFirst({
      where: and(
        eq(marketAsset.network, "solana"),
        eq(marketAsset.addressNormalized, tokenMint),
      ),
    });
  } catch {
    return {
      ok: false,
      error:
        "Unable to verify token graduation eligibility. Trading is blocked.",
    };
  }

  if (!catalogRow) {
    return {
      ok: false,
      error:
        "Token is not registered in HAFNIR's market catalog; graduation eligibility cannot be verified.",
    };
  }

  if (catalogRow.isActive === false) {
    return {
      ok: false,
      error: "Token is inactive in HAFNIR's market catalog.",
    };
  }

  if (
    catalogRow.tradabilityStatus === "non_tradable" ||
    catalogRow.tradabilityStatus === "restricted"
  ) {
    return {
      ok: false,
      error: `Token is currently marked ${catalogRow.tradabilityStatus} and cannot be traded.`,
    };
  }

  // Instant-pool HAFNIR launches do not graduate from a bonding curve;
  // they are eligible once their pool and route are independently verified.
  if (catalogRow.origin === "hafnir_instant_pool") {
    if (
      catalogRow.verificationStatus !== "verified" ||
      catalogRow.tradabilityStatus !== "tradable" ||
      !catalogRow.primaryPoolAddress?.trim()
    ) {
      return {
        ok: false,
        error:
          "Instant-pool token has not passed independent pool and tradability verification.",
      };
    }
    return { ok: true };
  }

  if (typeof catalogRow.graduated !== "boolean") {
    return {
      ok: false,
      error:
        "Token graduation metadata is missing; cannot verify post-graduation eligibility.",
    };
  }

  if (!catalogRow.graduated) {
    return {
      ok: false,
      error:
        "Token has not graduated. Pre-graduation bonding-curve trading is not enabled in Phase D1.",
    };
  }

  return { ok: true };
}

/**
 * Prepares a fee-enforced Jupiter VersionedTransaction for client-side wallet signing.
 * Verifies wallet ownership, treasury ATA ownership, fee-instruction presence,
 * simulation outcome, and race-safe idempotency.
 */
export async function prepareJupiterTrade(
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

  if (input.network !== "solana") {
    return { ok: false, error: "Only Solana mainnet swaps are supported." };
  }

  let userWalletPubkey: PublicKey;
  let tokenPubkey: PublicKey;
  try {
    userWalletPubkey = validateSolanaMint(input.userWallet, "user wallet");
    tokenPubkey = validateSolanaMint(input.tokenMint, "token mint");
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Invalid Solana address",
    };
  }

  const userWallet = userWalletPubkey.toBase58();
  const tokenMint = tokenPubkey.toBase58();

  const db = getDb();

  const authz = await requireTradingCapability(userId);
  if (!authz.ok) {
    return { ok: false, error: authz.error };
  }

  const ownedWallet = await requireOwnedWallet({
    userId,
    chainFamily: "solana",
    address: userWallet,
  });
  if (!ownedWallet.ok) {
    return { ok: false, error: ownedWallet.error };
  }

  const feeCfg = await resolveHafnirFeeConfig();
  if (!feeCfg.ok) {
    return { ok: false, error: feeCfg.error };
  }

  // Fast pre-check for duplicate idempotencyKey
  const existingByKey = await db.query.solanaTradeExecution.findFirst({
    where: eq(solanaTradeExecution.idempotencyKey, input.idempotencyKey),
  });
  if (existingByKey) {
    return {
      ok: false,
      error: `Duplicate trade submission blocked (idempotency key already used with status: ${existingByKey.executionStatus}).`,
    };
  }

  // Enforce fail-closed Phase D1 boundary: verifiable graduated catalog eligibility
  const eligibility = await verifySolanaGraduationEligibility(tokenMint);
  if (!eligibility.ok) {
    return eligibility;
  }

  const connection = new Connection(getSolanaTradingRpcUrl(), "confirmed");
  const feeAccountCheck = await verifyFeeAccountOnChain(
    connection,
    feeCfg.data.feeAccount,
    feeCfg.data.feeRecipient,
    feeCfg.data.feeMint,
  );
  if (!feeAccountCheck.ok) {
    return { ok: false, error: feeAccountCheck.error };
  }

  if (feeAccountCheck.owner !== feeCfg.data.feeRecipient) {
    return {
      ok: false,
      error: `On-chain fee account owner (${feeAccountCheck.owner}) does not match configured feeRecipient (${feeCfg.data.feeRecipient}).`,
    };
  }

  const quoteRes = await fetchJupiterTradeQuote(
    {
      network: "solana",
      tokenMint,
      direction: input.direction,
      amountBaseUnits: input.amountBaseUnits,
      slippageBps: input.slippageBps,
    },
    { expectedFeeMint: feeAccountCheck.mint },
  );
  if (!quoteRes.ok) {
    return { ok: false, error: quoteRes.error };
  }

  const quote = quoteRes.data;
  if (quote.feeMint !== feeAccountCheck.mint) {
    return {
      ok: false,
      error: `Quote fee mint (${quote.feeMint}) does not match verified on-chain fee account mint (${feeAccountCheck.mint}).`,
    };
  }
  const priorityLamports = PRIORITY_LAMPORTS[input.priority];
  const { swapUrl, apiKey } = getJupiterSwapBaseUrl();

  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
  };
  if (apiKey) headers["x-api-key"] = apiKey;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SWAP_TIMEOUT_MS);

  let swapPayload: JupiterSwapResponsePayload;
  try {
    const res = await fetch(swapUrl, {
      method: "POST",
      headers,
      signal: controller.signal,
      cache: "no-store",
      body: JSON.stringify({
        quoteResponse: quote.rawQuote,
        userPublicKey: userWallet,
        wrapAndUnwrapSol: true,
        dynamicComputeUnitLimit: true,
        prioritizationFeeLamports: priorityLamports,
        feeAccount: feeCfg.data.feeAccount,
      }),
    });
    const text = await res.text();
    if (!res.ok) {
      let errMsg = `Jupiter swap preparation failed (HTTP ${res.status})`;
      try {
        const parsedErr = JSON.parse(text) as { error?: string };
        if (parsedErr.error) errMsg = parsedErr.error;
      } catch {
        // non-JSON
      }
      return { ok: false, error: errMsg };
    }
    swapPayload = JSON.parse(text) as JupiterSwapResponsePayload;
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error && err.name === "AbortError"
          ? "Jupiter swap preparation timed out."
          : "Failed to prepare Jupiter swap transaction.",
    };
  } finally {
    clearTimeout(timer);
  }

  if (swapPayload.simulationError) {
    return {
      ok: false,
      error: `Swap simulation failed: ${JSON.stringify(swapPayload.simulationError)}`,
    };
  }

  if (!swapPayload.swapTransaction || !swapPayload.lastValidBlockHeight) {
    return {
      ok: false,
      error: "Jupiter swap response missing serialized transaction or blockheight.",
    };
  }

  // H2: Verify VersionedTransaction, ALTs, signer, and platform-fee instruction
  const verifiedTx = await verifyPreparedSwapTransaction({
    connection,
    serializedTransaction: swapPayload.swapTransaction,
    userWallet,
    feeAccount: feeCfg.data.feeAccount,
  });
  if (!verifiedTx.ok) {
    return { ok: false, error: verifiedTx.error };
  }

  // Server-side RPC simulation preflight (safe, sigVerify: false)
  if (typeof connection.simulateTransaction === "function") {
    try {
      const sim = await connection.simulateTransaction(verifiedTx.tx, {
        sigVerify: false,
        replaceRecentBlockhash: true,
      });
      if (sim.value?.err) {
        return {
          ok: false,
          error: classifySolanaSimulationError(sim.value.err),
        };
      }
    } catch (err) {
      return {
        ok: false,
        error: `Unable to simulate swap transaction: ${
          err instanceof Error ? err.message : "RPC simulation error"
        }`,
      };
    }
  }

  const preparedMessageHash = computeMessageSha256(
    verifiedTx.rawMessageBytes,
  );
  const tradeId = `trade_${randomUUID()}`;
  const publicQuote = stripRawQuote(quote);
  publicQuote.estimatedNetworkFeeLamports = 5_000 + priorityLamports;

  // H3: Race-safe idempotent insert
  try {
    const inserted = await db
      .insert(solanaTradeExecution)
      .values({
        id: tradeId,
        userId,
        idempotencyKey: input.idempotencyKey,
        network: "solana",
        venue: "jupiter",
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
        feeAsset: quote.feeAsset,
        feeMint: quote.feeMint,
        swapMode: quote.swapMode,
        preparedMessageHash,
        feeRecipient: feeCfg.data.feeRecipient,
        feeAccount: feeCfg.data.feeAccount,
        slippageBps: quote.slippageBps,
        priceImpactPct:
          quote.priceImpactPct !== null ? quote.priceImpactPct.toFixed(4) : null,
        executionStatus: "prepared",
        confirmationStatus: "unconfirmed",
        reconciliationStatus: "pending",
      })
      .onConflictDoNothing({ target: solanaTradeExecution.idempotencyKey })
      .returning({ id: solanaTradeExecution.id });

    if (inserted.length === 0) {
      return {
        ok: false,
        error: "Duplicate trade submission blocked (concurrent idempotency conflict).",
      };
    }
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === "23505") {
      return {
        ok: false,
        error: "Duplicate trade submission blocked (concurrent idempotency conflict).",
      };
    }
    throw err;
  }

  return {
    ok: true,
    data: {
      tradeId,
      network: "solana",
      direction: input.direction,
      tokenMint,
      userWallet,
      serializedTransaction: swapPayload.swapTransaction,
      preparedMessageHash,
      lastValidBlockHeight: swapPayload.lastValidBlockHeight,
      feeRecipient: feeCfg.data.feeRecipient,
      feeAccount: feeCfg.data.feeAccount,
      quote: publicQuote,
    },
  };
}
