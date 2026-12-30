import {
  type Blockhash,
  Connection,
  Message,
  MessageV0,
  PublicKey,
} from "@solana/web3.js";
import bs58 from "bs58";
import { and, eq, inArray, isNull, or } from "drizzle-orm";
import {
  requireNotSuspended,
  requireTradingCapability,
} from "@/lib/auth/authorization";
import {
  PLATFORM_ACTIVITY_EVENTS,
  recordIdempotentPlatformActivity,
} from "@/lib/services/activity";
import { getDb } from "@/lib/db";
import { processConfirmedTradeEffects } from "@/lib/services/unified-activity";
import { recordTradeRewardsSafely } from "@/lib/services/rewards/ledger";
import {
  isProductionFeeLedgerEligibleNetwork,
  isProductionRewardsEligibleNetwork,
} from "@/lib/networks/registry";
import {
  nativeTokenLaunch,
  platformActivity,
  platformFeeLedger,
  solanaTradeExecution,
} from "@/lib/db/schema";
import {
  buildConditionalActivityInsertQuery,
  buildConditionalLedgerInsertQuery,
  buildConfirmedTradeActivityValues,
  buildVerifiedFeeLedgerValues,
  resolveFeeUsdValuation,
  resolveTradeNotionalUsdValuation,
  resolveTrustedFeeAttribution,
} from "@/lib/services/fee-ledger";
import { decodeMeteoraDbcPoolConfigAccount } from "@/lib/services/launchpad/meteora-dbc-config";
import { findMeteoraDammV2Addresses } from "@/lib/services/launchpad/solana-instructions";
import { getSolanaTradingRpcUrl } from "./config";
import {
  computeMessageSha256,
  extractRawMessageBytesFromTransactionBytes,
  JUPITER_V6_PROGRAM_ID,
} from "./jupiter-execution";
import {
  type ConfirmTradeRequest,
  type ConfirmedSolanaTradeResult,
  type FailTradeRequest,
  WSOL_MINT,
} from "./types";

const MAX_CLOCK_SKEW_MS = 120_000; // 2 minutes bounded skew
const MAX_SUPPORTED_TRANSACTION_VERSION = 1;
const SPL_TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";
const ASSOCIATED_TOKEN_PROGRAM_ID =
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const COMPUTE_BUDGET_PROGRAM_ID =
  "ComputeBudget111111111111111111111111111111";
const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const MEMO_V1_PROGRAM_ID = "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo";
const PUMP_FUN_PROGRAM_ID_STR = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const METEORA_DBC_PROGRAM_ID_STR = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
const METEORA_DAMM_V2_PROGRAM_ID_STR = "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG";
const ALLOWED_NON_JUPITER_TOP_LEVEL_PROGRAMS = new Set<string>([
  SYSTEM_PROGRAM_ID,
  SPL_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  COMPUTE_BUDGET_PROGRAM_ID,
  MEMO_PROGRAM_ID,
  MEMO_V1_PROGRAM_ID,
]);
const WSOL_DECIMALS = 9;

function parseStrictSolanaExecutionNetwork(
  raw: string | null | undefined,
): "solana" | "solana-devnet" | null {
  if (raw === "solana" || raw === "solana-devnet") {
    return raw;
  }
  return null;
}

function serializeTradeRecord(
  row: typeof solanaTradeExecution.$inferSelect,
): ConfirmedSolanaTradeResult {
  const network = parseStrictSolanaExecutionNetwork(row.network);
  if (!network) {
    throw new Error(
      `Unsupported or missing Solana execution network: "${String(row.network ?? "")}".`,
    );
  }
  return {
    tradeId: row.id,
    txSignature: row.txSignature ?? "",
    network,
    direction: row.direction as "buy" | "sell",
    tokenMint: row.tokenMint,
    userWallet: row.userWallet,
    inputAmount: row.inputAmount,
    outputAmount: row.outputAmount,
    grossSolAmount: row.grossSolAmount,
    hafnirFeeBps: row.hafnirFeeBps,
    hafnirFeeAmount: row.hafnirFeeAmount,
    feeAsset: row.feeAsset,
    feeMint: row.feeMint ?? null,
    swapMode: row.swapMode ?? null,
    feeRecipient: row.feeRecipient,
    feeAccount: row.feeAccount,
    executionStatus: row.executionStatus,
    confirmationStatus: row.confirmationStatus,
    reconciliationStatus: row.reconciliationStatus,
    onChainFeeDelta: row.onChainFeeDelta ?? null,
    confirmedAt: row.confirmedAt ? row.confirmedAt.toISOString() : null,
  };
}

function classifyOnChainError(err: unknown): string {
  const raw = JSON.stringify(err);
  if (raw.includes("6001") || raw.includes("0x1771")) {
    return "Swap failed on-chain: Slippage tolerance exceeded (Jupiter error 6001).";
  }
  if (raw.includes("InsufficientFunds") || raw.includes("0x1")) {
    return "Swap failed on-chain: Insufficient SOL or token balance.";
  }
  return `On-chain transaction failed: ${raw}`;
}

/**
 * Computes the fee-mint token balance delta received by `feeAccount` from transaction token balances.
 */
export function extractWsolFeeDelta(params: {
  accountKeys: string[];
  feeAccount: string;
  feeMint?: string;
  preTokenBalances: Array<{
    accountIndex: number;
    mint: string;
    uiTokenAmount?: { amount?: string; decimals?: number };
  }> | null;
  postTokenBalances: Array<{
    accountIndex: number;
    mint: string;
    uiTokenAmount?: { amount?: string; decimals?: number };
  }> | null;
}): bigint {
  const idx = params.accountKeys.indexOf(params.feeAccount);
  if (idx < 0) return BigInt(0);
  const targetMint = params.feeMint ?? WSOL_MINT;

  const preEntry = (params.preTokenBalances ?? []).find(
    (b) => b.accountIndex === idx && b.mint === targetMint,
  );
  const postEntry = (params.postTokenBalances ?? []).find(
    (b) => b.accountIndex === idx && b.mint === targetMint,
  );

  const preAmt = BigInt(preEntry?.uiTokenAmount?.amount ?? "0");
  const postAmt = BigInt(postEntry?.uiTokenAmount?.amount ?? "0");
  return postAmt - preAmt;
}

type OnChainTxResult = NonNullable<
  Awaited<ReturnType<Connection["getTransaction"]>>
>;

interface RawInstructionLike {
  programIdIndex: number;
  accountKeyIndexes?: number[];
  accounts?: number[];
  data?: Uint8Array | string;
}

function decodeInstructionData(
  data: Uint8Array | string | undefined,
): Uint8Array | null {
  if (!data) return null;
  if (data instanceof Uint8Array || Buffer.isBuffer(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (typeof data === "string") {
    try {
      return bs58.decode(data);
    } catch {
      return null;
    }
  }
  return null;
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(offset, true);
}

function readU64LE(bytes: Uint8Array, offset: number): bigint {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getBigUint64(offset, true);
}

function getInstructionAccountIndices(ix: RawInstructionLike): number[] {
  return ix.accountKeyIndexes ?? ix.accounts ?? [];
}

function resolveAccountKey(
  accountKeys: string[],
  index: number | undefined,
): string | null {
  if (
    typeof index !== "number" ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= accountKeys.length
  ) {
    return null;
  }
  const key = accountKeys[index];
  return key && key.length > 0 ? key : null;
}

type ParsedSplTokenInstruction =
  | {
      kind: "transfer";
      programId: string;
      source: string;
      dest: string;
      authority: string;
      mint: null;
      decimals: null;
      amount: bigint;
    }
  | {
      kind: "transferChecked";
      programId: string;
      source: string;
      dest: string;
      authority: string;
      mint: string;
      decimals: number;
      amount: bigint;
    };

function parseSplTokenTransfer(
  programId: string | undefined,
  ix: RawInstructionLike,
  accountKeys: string[],
): ParsedSplTokenInstruction | null {
  if (programId !== SPL_TOKEN_PROGRAM_ID && programId !== TOKEN_2022_PROGRAM_ID) {
    return null;
  }
  const bytes = decodeInstructionData(ix.data);
  if (!bytes || bytes.length < 1) return null;
  const acctIdx = getInstructionAccountIndices(ix);

  // SPL Token / Token-2022 Transfer (opcode 3): [source, dest, authority], u64 amount at offset 1
  if (bytes[0] === 3) {
    if (bytes.length !== 9 || acctIdx.length < 3) return null;
    const source = resolveAccountKey(accountKeys, acctIdx[0]);
    const dest = resolveAccountKey(accountKeys, acctIdx[1]);
    const authority = resolveAccountKey(accountKeys, acctIdx[2]);
    if (!source || !dest || !authority) return null;
    return {
      kind: "transfer",
      programId,
      source,
      dest,
      authority,
      mint: null,
      decimals: null,
      amount: readU64LE(bytes, 1),
    };
  }

  // SPL Token / Token-2022 TransferChecked (opcode 12): [source, mint, dest, authority], u64 amount at offset 1, u8 decimals at offset 9
  if (bytes[0] === 12) {
    if (bytes.length !== 10 || acctIdx.length < 4) return null;
    const source = resolveAccountKey(accountKeys, acctIdx[0]);
    const mint = resolveAccountKey(accountKeys, acctIdx[1]);
    const dest = resolveAccountKey(accountKeys, acctIdx[2]);
    const authority = resolveAccountKey(accountKeys, acctIdx[3]);
    if (!source || !mint || !dest || !authority) return null;
    return {
      kind: "transferChecked",
      programId,
      source,
      dest,
      authority,
      mint,
      decimals: bytes[9]!,
      amount: readU64LE(bytes, 1),
    };
  }

  return null;
}

type ParsedSplAccountControl =
  | {
      kind: "closeAccount";
      account: string;
      destination: string;
      authority: string;
    }
  | {
      kind: "burn";
      account: string;
      mint: string;
      authority: string;
    }
  | {
      kind: "syncNative";
      account: string;
    }
  | {
      kind: "initializeAccount";
      account: string;
      mint: string;
      accounts: string[];
    }
  | {
      kind: "authorityOrSupplyMutation";
      opcode: number;
      accounts: string[];
    }
  | {
      kind: "transferCheckedWithFee";
      source: string;
      mint: string;
      dest: string;
      authority: string;
      amount: bigint;
      decimals: number;
      withheldFee: bigint;
      accounts: string[];
    }
  | {
      kind: "transferFeeHarvestOrWithdraw";
      subOpcode: number;
      accounts: string[];
    }
  | {
      kind: "malformed";
      accounts: string[];
    };

function parseSplAccountControl(
  programId: string | undefined,
  ix: RawInstructionLike,
  accountKeys: string[],
): ParsedSplAccountControl | null {
  if (programId !== SPL_TOKEN_PROGRAM_ID && programId !== TOKEN_2022_PROGRAM_ID) {
    return null;
  }
  const acctIdx = getInstructionAccountIndices(ix);
  const resolvedAccounts: string[] = [];
  for (const idx of acctIdx) {
    const k = resolveAccountKey(accountKeys, idx);
    if (!k) {
      return { kind: "malformed", accounts: resolvedAccounts };
    }
    resolvedAccounts.push(k);
  }

  const bytes = decodeInstructionData(ix.data);
  if (!bytes || bytes.length < 1) {
    return { kind: "malformed", accounts: resolvedAccounts };
  }

  const opcode = bytes[0]!;
  // CloseAccount (opcode 9): [account, destination, authority]
  if (opcode === 9) {
    if (bytes.length !== 1 || resolvedAccounts.length < 3) {
      return { kind: "malformed", accounts: resolvedAccounts };
    }
    return {
      kind: "closeAccount",
      account: resolvedAccounts[0]!,
      destination: resolvedAccounts[1]!,
      authority: resolvedAccounts[2]!,
    };
  }

  // Burn (opcode 8) or BurnChecked (opcode 15): [account, mint, authority]
  if (opcode === 8 || opcode === 15) {
    const minLen = opcode === 8 ? 9 : 10;
    if (bytes.length !== minLen || resolvedAccounts.length < 3) {
      return { kind: "malformed", accounts: resolvedAccounts };
    }
    return {
      kind: "burn",
      account: resolvedAccounts[0]!,
      mint: resolvedAccounts[1]!,
      authority: resolvedAccounts[2]!,
    };
  }

  // SyncNative (opcode 17): [account]
  if (opcode === 17) {
    if (bytes.length !== 1 || resolvedAccounts.length < 1) {
      return { kind: "malformed", accounts: resolvedAccounts };
    }
    return {
      kind: "syncNative",
      account: resolvedAccounts[0]!,
    };
  }

  // InitializeAccount (1), InitializeAccount2 (16), InitializeAccount3 (18)
  if (opcode === 1 || opcode === 16 || opcode === 18) {
    if (resolvedAccounts.length < 2) {
      return { kind: "malformed", accounts: resolvedAccounts };
    }
    return {
      kind: "initializeAccount",
      account: resolvedAccounts[0]!,
      mint: resolvedAccounts[1]!,
      accounts: resolvedAccounts,
    };
  }

  // Approve (4), Revoke (5), SetAuthority (6), MintTo (7), FreezeAccount (10), ThawAccount (11),
  // ApproveChecked (13), MintToChecked (14)
  if (
    opcode === 4 ||
    opcode === 5 ||
    opcode === 6 ||
    opcode === 7 ||
    opcode === 10 ||
    opcode === 11 ||
    opcode === 13 ||
    opcode === 14
  ) {
    return {
      kind: "authorityOrSupplyMutation",
      opcode,
      accounts: resolvedAccounts,
    };
  }

  // Token-2022 TransferFeeExtension (opcode 26)
  if (programId === TOKEN_2022_PROGRAM_ID && opcode === 26) {
    if (bytes.length < 2) {
      return { kind: "malformed", accounts: resolvedAccounts };
    }
    const subOpcode = bytes[1]!;
    // TransferCheckedWithFee (sub-opcode 1): [source, mint, dest, authority], amount u64@2, decimals u8@10, fee u64@11
    if (subOpcode === 1) {
      if (bytes.length !== 19 || resolvedAccounts.length < 4) {
        return { kind: "malformed", accounts: resolvedAccounts };
      }
      return {
        kind: "transferCheckedWithFee",
        source: resolvedAccounts[0]!,
        mint: resolvedAccounts[1]!,
        dest: resolvedAccounts[2]!,
        authority: resolvedAccounts[3]!,
        amount: readU64LE(bytes, 2),
        decimals: bytes[10]!,
        withheldFee: readU64LE(bytes, 11),
        accounts: resolvedAccounts,
      };
    }
    // WithdrawWithheldTokensFromMint (2), WithdrawWithheldTokensFromAccounts (3), HarvestWithheldTokensToMint (4)
    if (subOpcode === 2 || subOpcode === 3 || subOpcode === 4) {
      return {
        kind: "transferFeeHarvestOrWithdraw",
        subOpcode,
        accounts: resolvedAccounts,
      };
    }
    return { kind: "malformed", accounts: resolvedAccounts };
  }

  // Transfer / TransferChecked that failed parseSplTokenTransfer are malformed
  if (opcode === 3 || opcode === 12) {
    if (!parseSplTokenTransfer(programId, ix, accountKeys)) {
      return { kind: "malformed", accounts: resolvedAccounts };
    }
  }

  return null;
}

type ParsedSystemInstruction =
  | {
      kind: "transfer";
      from: string;
      to: string;
      lamports: bigint;
    }
  | {
      kind: "createAccount";
      from: string;
      newAccount: string;
      lamports: bigint;
    }
  | {
      kind: "transferWithSeed";
      from: string;
      to: string;
      lamports: bigint;
    }
  | {
      kind: "unsupported";
      accounts: string[];
    };

function parseSystemInstruction(
  programId: string | undefined,
  ix: RawInstructionLike,
  accountKeys: string[],
): ParsedSystemInstruction | null {
  if (programId !== SYSTEM_PROGRAM_ID) return null;
  const acctIdx = getInstructionAccountIndices(ix);
  const resolvedAccounts: string[] = [];
  for (const idx of acctIdx) {
    const k = resolveAccountKey(accountKeys, idx);
    if (!k) {
      return { kind: "unsupported", accounts: resolvedAccounts };
    }
    resolvedAccounts.push(k);
  }

  const bytes = decodeInstructionData(ix.data);
  if (!bytes || bytes.length < 4) {
    return { kind: "unsupported", accounts: resolvedAccounts };
  }

  const opcode = readU32LE(bytes, 0);
  // SystemInstruction::CreateAccount = 0: [from, newAccount], u64 lamports at offset 4, u64 space at 12, Pubkey owner at 20
  if (opcode === 0) {
    if (bytes.length < 52 || resolvedAccounts.length < 2) {
      return { kind: "unsupported", accounts: resolvedAccounts };
    }
    return {
      kind: "createAccount",
      from: resolvedAccounts[0]!,
      newAccount: resolvedAccounts[1]!,
      lamports: readU64LE(bytes, 4),
    };
  }

  // SystemInstruction::Transfer = 2: [from, to], u64 lamports at offset 4
  if (opcode === 2) {
    if (bytes.length < 12 || resolvedAccounts.length < 2) {
      return { kind: "unsupported", accounts: resolvedAccounts };
    }
    return {
      kind: "transfer",
      from: resolvedAccounts[0]!,
      to: resolvedAccounts[1]!,
      lamports: readU64LE(bytes, 4),
    };
  }

  // SystemInstruction::TransferWithSeed = 11: [from, base, to], u64 lamports at offset 4
  if (opcode === 11) {
    if (bytes.length < 12 || resolvedAccounts.length < 3) {
      return { kind: "unsupported", accounts: resolvedAccounts };
    }
    return {
      kind: "transferWithSeed",
      from: resolvedAccounts[0]!,
      to: resolvedAccounts[2]!,
      lamports: readU64LE(bytes, 4),
    };
  }

  return { kind: "unsupported", accounts: resolvedAccounts };
}

function parseAssociatedTokenCreate(
  programId: string | undefined,
  ix: RawInstructionLike,
  accountKeys: string[],
): { payer: string; ata: string; owner: string; mint: string } | null {
  if (programId !== ASSOCIATED_TOKEN_PROGRAM_ID) return null;
  const acctIdx = getInstructionAccountIndices(ix);
  if (acctIdx.length < 4) return null;
  const payer = resolveAccountKey(accountKeys, acctIdx[0]);
  const ata = resolveAccountKey(accountKeys, acctIdx[1]);
  const owner = resolveAccountKey(accountKeys, acctIdx[2]);
  const mint = resolveAccountKey(accountKeys, acctIdx[3]);
  if (!payer || !ata || !owner || !mint) return null;
  const bytes = decodeInstructionData(ix.data);
  // Create has empty data or [0]; CreateIdempotent has [1]
  if (bytes && bytes.length > 0 && bytes[0] !== 0 && bytes[0] !== 1) {
    return null;
  }
  return { payer, ata, owner, mint };
}

function getTopLevelInstructions(onChainTx: OnChainTxResult): RawInstructionLike[] {
  const msg = onChainTx.transaction?.message as
    | {
        compiledInstructions?: RawInstructionLike[];
        instructions?: RawInstructionLike[];
      }
    | undefined;
  return msg?.compiledInstructions ?? msg?.instructions ?? [];
}

/**
 * Strictly resolves the single top-level Jupiter v6 invocation index.
 * Rejects wrapper CPIs (non-Jupiter top-level instructions calling Jupiter),
 * multiple Jupiter invocations, and out-of-range or duplicate inner-instruction groups.
 */
function resolveSingleJupiterInvocation(
  onChainTx: OnChainTxResult,
  accountKeys: string[],
): { ok: true; jupiterTopIndex: number } | { ok: false; reason: string } {
  const topLevel = getTopLevelInstructions(onChainTx);
  if (topLevel.length === 0) {
    return {
      ok: false,
      reason: "On-chain transaction has no top-level instructions.",
    };
  }

  const jupTopIndices: number[] = [];
  let thirdPartyTopLevelError: string | null = null;
  for (let idx = 0; idx < topLevel.length; idx++) {
    const ix = topLevel[idx]!;
    const programId = resolveAccountKey(accountKeys, ix.programIdIndex);
    if (!programId) {
      return {
        ok: false,
        reason:
          "On-chain transaction contains a top-level instruction with an unresolvable program ID.",
      };
    }
    if (programId === JUPITER_V6_PROGRAM_ID) {
      jupTopIndices.push(idx);
    } else if (
      !ALLOWED_NON_JUPITER_TOP_LEVEL_PROGRAMS.has(programId) &&
      !thirdPartyTopLevelError
    ) {
      thirdPartyTopLevelError = `On-chain transaction contains an unrecognized or unauthorized top-level third-party instruction (${programId}).`;
    }
  }

  if (jupTopIndices.length === 0) {
    return {
      ok: false,
      reason:
        "On-chain transaction does not contain a top-level Jupiter v6 swap instruction.",
    };
  }

  if (jupTopIndices.length > 1) {
    return {
      ok: false,
      reason:
        "On-chain transaction contains multiple top-level Jupiter v6 invocations and cannot be isolated.",
    };
  }

  if (thirdPartyTopLevelError) {
    return {
      ok: false,
      reason: thirdPartyTopLevelError,
    };
  }

  const jupiterTopIndex = jupTopIndices[0]!;
  const innerGroups = onChainTx.meta?.innerInstructions;
  if (Array.isArray(innerGroups)) {
    let seenJupGroup = false;
    for (const group of innerGroups) {
      if (
        typeof group.index !== "number" ||
        !Number.isInteger(group.index) ||
        group.index < 0 ||
        group.index >= topLevel.length
      ) {
        return {
          ok: false,
          reason:
            "On-chain transaction contains an invalid or out-of-range inner-instruction group index.",
        };
      }
      if (group.index === jupiterTopIndex) {
        if (seenJupGroup) {
          return {
            ok: false,
            reason:
              "On-chain transaction contains ambiguous duplicate inner-instruction groups for Jupiter.",
          };
        }
        seenJupGroup = true;
      } else {
        // Non-Jupiter top-level instructions (e.g. ATA creation) may only invoke safe system/token CPIs,
        // whereas Jupiter's own inner-instruction group may invoke downstream AMM CPIs.
        for (const ix of (group.instructions ?? []) as RawInstructionLike[]) {
          const innerProgramId = resolveAccountKey(accountKeys, ix.programIdIndex);
          if (!innerProgramId) {
            return {
              ok: false,
              reason:
                "On-chain transaction contains a non-Jupiter inner instruction with an unresolvable program ID.",
            };
          }
          if (
            innerProgramId === JUPITER_V6_PROGRAM_ID ||
            !ALLOWED_NON_JUPITER_TOP_LEVEL_PROGRAMS.has(innerProgramId)
          ) {
            return {
              ok: false,
              reason: `On-chain transaction contains an unrecognized or unauthorized inner third-party instruction (${innerProgramId}) outside Jupiter.`,
            };
          }
        }
      }
    }
  }

  return { ok: true, jupiterTopIndex };
}

/**
 * Verifies complete fee-account inflow/outflow conservation:
 * - 100% of `feeDelta` received by `feeAccount` originated from SPL Token
 *   Transfer / TransferChecked instructions inside the single verified top-level
 *   Jupiter v6 inner-instruction group.
 * - Zero outflows from `feeAccount` (inside or outside Jupiter).
 * - Zero inflows to `feeAccount` outside Jupiter.
 * - Zero control/authority/withheld-fee/SystemProgram mutations on `feeAccount`.
 */
export function verifyJupiterFeeAttribution(params: {
  onChainTx: OnChainTxResult;
  accountKeys: string[];
  feeAccount: string;
  feeMint?: string;
  feeRecipient?: string;
  feeDelta: bigint;
  preTokenBalances: TokenBalanceLike[];
  postTokenBalances: TokenBalanceLike[];
}): { ok: true; attributedFee: bigint } | { ok: false; reason: string } {
  const {
    onChainTx,
    accountKeys,
    feeAccount,
    feeRecipient,
    feeDelta,
    preTokenBalances,
    postTokenBalances,
  } = params;
  const targetMint = params.feeMint ?? WSOL_MINT;

  if (feeDelta <= BigInt(0)) {
    return { ok: false, reason: "On-chain fee delta is non-positive." };
  }

  const feeAccountIdx = accountKeys.indexOf(feeAccount);
  if (feeAccountIdx < 0) {
    return {
      ok: false,
      reason: "HAFNIR feeAccount is not present in on-chain transaction accountKeys.",
    };
  }

  // Verify no conflicting mint entries exist on feeAccountIdx and verify owner when present
  const feeAccountBalances = [...preTokenBalances, ...postTokenBalances].filter(
    (b) => b.accountIndex === feeAccountIdx,
  );
  const conflictingMint = feeAccountBalances.find((b) => b.mint !== targetMint);
  if (conflictingMint) {
    return {
      ok: false,
      reason: `Ambiguous token balance mint (${conflictingMint.mint}) on HAFNIR feeAccount; expected ${targetMint}.`,
    };
  }
  if (feeRecipient) {
    const wrongOwner = feeAccountBalances.find(
      (b) => typeof b.owner === "string" && b.owner.length > 0 && b.owner !== feeRecipient,
    );
    if (wrongOwner) {
      return {
        ok: false,
        reason: `HAFNIR feeAccount on-chain owner (${wrongOwner.owner}) does not match expected feeRecipient (${feeRecipient}).`,
      };
    }
  }

  // Verify no unexplained native SOL lamport outflow on feeAccount (when not the tx feePayer)
  const preLamports = onChainTx.meta?.preBalances;
  const postLamports = onChainTx.meta?.postBalances;
  if (
    feeAccountIdx > 0 &&
    Array.isArray(preLamports) &&
    Array.isArray(postLamports) &&
    typeof preLamports[feeAccountIdx] === "number" &&
    typeof postLamports[feeAccountIdx] === "number" &&
    BigInt(postLamports[feeAccountIdx]!) < BigInt(preLamports[feeAccountIdx]!)
  ) {
    return {
      ok: false,
      reason: "Unexplained native SOL lamport outflow from HAFNIR feeAccount.",
    };
  }

  const feeBalanceEntry = [...postTokenBalances, ...preTokenBalances].find(
    (b) => b.accountIndex === feeAccountIdx && b.mint === targetMint,
  );
  const expectedDecimals =
    typeof feeBalanceEntry?.uiTokenAmount?.decimals === "number"
      ? feeBalanceEntry.uiTokenAmount.decimals
      : targetMint === WSOL_MINT
        ? WSOL_DECIMALS
        : null;

  const jupRes = resolveSingleJupiterInvocation(onChainTx, accountKeys);
  if (!jupRes.ok) {
    return { ok: false, reason: jupRes.reason };
  }

  const innerGroups = onChainTx.meta?.innerInstructions ?? [];
  const jupGroup = innerGroups.find((g) => g.index === jupRes.jupiterTopIndex);
  if (!jupGroup || !Array.isArray(jupGroup.instructions)) {
    return {
      ok: false,
      reason:
        "No inner-instruction group found for the verified top-level Jupiter v6 instruction.",
    };
  }

  const feeMintAccountSet = new Set<string>();
  for (const b of [...preTokenBalances, ...postTokenBalances]) {
    if (b.mint === targetMint && accountKeys[b.accountIndex]) {
      feeMintAccountSet.add(accountKeys[b.accountIndex]!);
    }
  }

  const checkFeeAccountControlOrSystem = (
    ix: RawInstructionLike,
  ): string | null => {
    const programId = accountKeys[ix.programIdIndex];
    const sysIx = parseSystemInstruction(programId, ix, accountKeys);
    if (sysIx) {
      if (sysIx.kind === "transfer" && (sysIx.to === feeAccount || sysIx.from === feeAccount)) {
        return "SystemProgram SOL transfer cannot target HAFNIR feeAccount.";
      }
      if (sysIx.kind === "createAccount" && (sysIx.newAccount === feeAccount || sysIx.from === feeAccount)) {
        return "SystemProgram CreateAccount cannot target HAFNIR feeAccount.";
      }
      if (sysIx.kind === "transferWithSeed" && (sysIx.to === feeAccount || sysIx.from === feeAccount)) {
        return "SystemProgram TransferWithSeed cannot target HAFNIR feeAccount.";
      }
      if (sysIx.kind === "unsupported" && sysIx.accounts.includes(feeAccount)) {
        return "Unsupported SystemProgram instruction cannot target HAFNIR feeAccount.";
      }
    }

    const control = parseSplAccountControl(programId, ix, accountKeys);
    if (!control) return null;

    if (
      control.kind === "transferCheckedWithFee" &&
      (control.dest === feeAccount ||
        control.source === feeAccount ||
        control.accounts.includes(feeAccount))
    ) {
      return "Token-2022 TransferCheckedWithFee is not supported for WSOL fee attribution.";
    }
    if (
      control.kind === "transferFeeHarvestOrWithdraw" &&
      control.accounts.includes(feeAccount)
    ) {
      return "Token-2022 withheld-fee harvest/withdraw instruction cannot target HAFNIR feeAccount.";
    }
    if (control.kind === "closeAccount" && control.account === feeAccount) {
      return "CloseAccount instruction cannot target HAFNIR feeAccount.";
    }
    if (control.kind === "burn" && control.account === feeAccount) {
      return "Burn instruction cannot target HAFNIR feeAccount.";
    }
    if (control.kind === "syncNative" && control.account === feeAccount) {
      return "SyncNative instruction cannot target HAFNIR feeAccount.";
    }
    if (
      control.kind === "initializeAccount" &&
      control.account === feeAccount
    ) {
      return "InitializeAccount instruction cannot target HAFNIR feeAccount.";
    }
    if (
      control.kind === "authorityOrSupplyMutation" &&
      control.accounts.includes(feeAccount)
    ) {
      return "SPL Token authority or supply mutation cannot target HAFNIR feeAccount.";
    }
    if (control.kind === "malformed" && control.accounts.includes(feeAccount)) {
      return "Malformed SPL Token instruction targeting HAFNIR feeAccount.";
    }
    return null;
  };

  let jupiterInflow = BigInt(0);
  let jupiterOutflow = BigInt(0);

  for (const ix of jupGroup.instructions as RawInstructionLike[]) {
    const ctrlErr = checkFeeAccountControlOrSystem(ix);
    if (ctrlErr) return { ok: false, reason: ctrlErr };

    const programId = accountKeys[ix.programIdIndex];
    const parsed = parseSplTokenTransfer(programId, ix, accountKeys);
    if (!parsed) continue;

    if (parsed.source === feeAccount) {
      jupiterOutflow += parsed.amount;
    }
    if (parsed.dest !== feeAccount) continue;

    if (parsed.kind === "transferChecked") {
      if (parsed.mint !== targetMint) {
        return {
          ok: false,
          reason: `Fee account transfer mint (${parsed.mint}) does not match expected feeMint (${targetMint}).`,
        };
      }
      if (
        expectedDecimals !== null &&
        parsed.decimals !== expectedDecimals
      ) {
        return {
          ok: false,
          reason: `Fee account TransferChecked decimals (${parsed.decimals}) do not match expected decimals (${expectedDecimals}).`,
        };
      }
    } else {
      const matchesFeeMint =
        feeMintAccountSet.has(parsed.dest) ||
        feeMintAccountSet.has(parsed.source);
      if (!matchesFeeMint) {
        return {
          ok: false,
          reason: `Fee account transfer mint could not be verified as ${targetMint}.`,
        };
      }
    }

    jupiterInflow += parsed.amount;
  }

  // Verify zero inflows/outflows or control mutations on feeAccount outside Jupiter
  let nonJupiterInflow = BigInt(0);
  let nonJupiterOutflow = BigInt(0);
  const topLevel = getTopLevelInstructions(onChainTx);
  const nonJupiterIxs: RawInstructionLike[] = [];
  for (let i = 0; i < topLevel.length; i++) {
    if (i !== jupRes.jupiterTopIndex) {
      nonJupiterIxs.push(topLevel[i]!);
    }
  }
  for (const group of innerGroups) {
    if (group.index !== jupRes.jupiterTopIndex) {
      for (const ix of (group.instructions ?? []) as RawInstructionLike[]) {
        nonJupiterIxs.push(ix);
      }
    }
  }

  for (const ix of nonJupiterIxs) {
    const ctrlErr = checkFeeAccountControlOrSystem(ix);
    if (ctrlErr) return { ok: false, reason: ctrlErr };

    const programId = accountKeys[ix.programIdIndex];
    const parsed = parseSplTokenTransfer(programId, ix, accountKeys);
    if (!parsed) continue;
    if (parsed.dest === feeAccount) {
      nonJupiterInflow += parsed.amount;
    }
    if (parsed.source === feeAccount) {
      nonJupiterOutflow += parsed.amount;
    }
  }

  if (nonJupiterInflow > BigInt(0)) {
    return {
      ok: false,
      reason: `Unauthorized non-Jupiter inflow (${nonJupiterInflow.toString()}) to HAFNIR feeAccount.`,
    };
  }
  if (jupiterOutflow > BigInt(0) || nonJupiterOutflow > BigInt(0)) {
    return {
      ok: false,
      reason: `Unauthorized outflow (${(jupiterOutflow + nonJupiterOutflow).toString()}) from HAFNIR feeAccount.`,
    };
  }

  if (jupiterInflow <= BigInt(0)) {
    return {
      ok: false,
      reason:
        "No WSOL fee transfer to HAFNIR feeAccount found inside Jupiter inner instructions.",
    };
  }

  const netAttributedFee = jupiterInflow - jupiterOutflow;
  if (netAttributedFee !== feeDelta) {
    return {
      ok: false,
      reason: `Fee account delta (${feeDelta.toString()}) does not match Jupiter-attributed net fee flow (${netAttributedFee.toString()}).`,
    };
  }

  return { ok: true, attributedFee: netAttributedFee };
}

export interface FeeAccountReconciliationResult {
  reconciled: boolean;
  feeDelta: bigint;
  hasBalanceEvidence: boolean;
  reason: string | null;
}

/**
 * Complete Blocker 3 fee-account inflow/outflow conservation check:
 * verifies token balance evidence, feeRecipient ownership, exact delta conservation,
 * and expectedFee sufficiency without double-counting.
 */
export function reconcileSolanaFeeAccountFlow(params: {
  onChainTx: OnChainTxResult;
  accountKeys: string[];
  feeAccount: string;
  feeRecipient: string;
  feeMint: string;
  expectedFeeAmount: bigint;
}): FeeAccountReconciliationResult {
  const preRaw = params.onChainTx.meta?.preTokenBalances;
  const postRaw = params.onChainTx.meta?.postTokenBalances;

  if (!Array.isArray(preRaw) || !Array.isArray(postRaw)) {
    return {
      reconciled: false,
      feeDelta: BigInt(0),
      hasBalanceEvidence: false,
      reason:
        "On-chain transaction is missing preTokenBalances or postTokenBalances evidence.",
    };
  }

  const feeAccountIdx = params.accountKeys.indexOf(params.feeAccount);
  if (feeAccountIdx < 0) {
    return {
      reconciled: false,
      feeDelta: BigInt(0),
      hasBalanceEvidence: false,
      reason: "HAFNIR feeAccount is not present in transaction accountKeys.",
    };
  }

  const hasPostFeeEntry = postRaw.some(
    (b) => b.accountIndex === feeAccountIdx && b.mint === params.feeMint,
  );
  if (!hasPostFeeEntry) {
    return {
      reconciled: false,
      feeDelta: BigInt(0),
      hasBalanceEvidence: false,
      reason: `On-chain postTokenBalances is missing feeAccount entry for feeMint (${params.feeMint}).`,
    };
  }

  const feeDelta = extractWsolFeeDelta({
    accountKeys: params.accountKeys,
    feeAccount: params.feeAccount,
    feeMint: params.feeMint,
    preTokenBalances: preRaw,
    postTokenBalances: postRaw,
  });

  const attribution = verifyJupiterFeeAttribution({
    onChainTx: params.onChainTx,
    accountKeys: params.accountKeys,
    feeAccount: params.feeAccount,
    feeMint: params.feeMint,
    feeRecipient: params.feeRecipient,
    feeDelta,
    preTokenBalances: preRaw as TokenBalanceLike[],
    postTokenBalances: postRaw as TokenBalanceLike[],
  });

  if (!attribution.ok) {
    return {
      reconciled: false,
      feeDelta,
      hasBalanceEvidence: true,
      reason: attribution.reason,
    };
  }

  if (feeDelta <= BigInt(0)) {
    return {
      reconciled: false,
      feeDelta,
      hasBalanceEvidence: true,
      reason: `On-chain fee delta (${feeDelta.toString()}) is less than expected fee (${params.expectedFeeAmount.toString()}).`,
    };
  }

  const feeTolerance = BigInt(1);
  if (feeDelta < params.expectedFeeAmount - feeTolerance) {
    return {
      reconciled: false,
      feeDelta,
      hasBalanceEvidence: true,
      reason: `On-chain fee delta (${feeDelta.toString()}) is less than expected fee (${params.expectedFeeAmount.toString()}).`,
    };
  }

  if (feeDelta > params.expectedFeeAmount + feeTolerance) {
    return {
      reconciled: false,
      feeDelta,
      hasBalanceEvidence: true,
      reason: `On-chain fee delta (${feeDelta.toString()}) exceeds expected fee (${params.expectedFeeAmount.toString()}) beyond ±1 tolerance.`,
    };
  }

  return {
    reconciled: true,
    feeDelta,
    hasBalanceEvidence: true,
    reason: null,
  };
}

function hasUnrelatedUserSolOrWsolTransfer(params: {
  onChainTx: OnChainTxResult;
  accountKeys: string[];
  jupiterTopIndex: number;
  userWallet: string;
  feePayer: string;
  feeAccount: string;
  userTokenAccounts: Set<string>;
  userWsolAccounts: Set<string>;
  allWsolAccounts: Set<string>;
  createdUserAtaRentMap: Map<string, bigint>;
  closedUserAtaRentMap: Map<string, bigint>;
  ataCloseDestinations: Map<string, Set<string>>;
  ataRentPayersByAccount: Map<string, Set<string>>;
}): string | null {
  const {
    onChainTx,
    accountKeys,
    jupiterTopIndex,
    userWallet,
    feePayer,
    feeAccount,
    userTokenAccounts,
    userWsolAccounts,
    allWsolAccounts,
    createdUserAtaRentMap,
    closedUserAtaRentMap,
    ataCloseDestinations,
    ataRentPayersByAccount,
  } = params;

  const isSponsoredByFeePayer = (acct: string): boolean => {
    if (feePayer === userWallet) return false;
    // Sponsored if funded solely by feePayer in this tx (and not a pre-existing user ATA)
    if (closedUserAtaRentMap.has(acct) && !createdUserAtaRentMap.has(acct)) {
      return false;
    }
    const payers = ataRentPayersByAccount.get(acct);
    return Boolean(payers && payers.size === 1 && payers.has(feePayer));
  };

  const checkNonJupiterIx = (ix: RawInstructionLike): string | null => {
    const programId = accountKeys[ix.programIdIndex];
    if (!programId) {
      return "Transaction contains an instruction with an unresolvable program ID.";
    }

    if (
      programId === JUPITER_V6_PROGRAM_ID ||
      programId === COMPUTE_BUDGET_PROGRAM_ID ||
      programId === MEMO_PROGRAM_ID ||
      programId === MEMO_V1_PROGRAM_ID
    ) {
      return null;
    }

    if (programId === ASSOCIATED_TOKEN_PROGRAM_ID) {
      const ataIx = parseAssociatedTokenCreate(programId, ix, accountKeys);
      if (!ataIx) {
        return "Transaction contains a malformed AssociatedTokenProgram instruction.";
      }
      const isAllowedPayer =
        ataIx.payer === userWallet || ataIx.payer === feePayer;
      const isAllowedOwner =
        ataIx.owner === userWallet || userTokenAccounts.has(ataIx.ata);
      if (!isAllowedPayer || !isAllowedOwner) {
        return "Transaction contains an unauthorized AssociatedTokenAccount creation.";
      }
      return null;
    }

    const sysIx = parseSystemInstruction(programId, ix, accountKeys);
    if (sysIx) {
      if (sysIx.kind === "transfer") {
        if (
          sysIx.from === userWallet ||
          sysIx.to === userWallet ||
          sysIx.to === feeAccount ||
          userTokenAccounts.has(sysIx.to)
        ) {
          const isAllowedPayer =
            sysIx.from === userWallet || sysIx.from === feePayer;
          const isFundingOwnWsol =
            isAllowedPayer && userWsolAccounts.has(sysIx.to);
          const isFundingOwnNewAtaRent =
            isAllowedPayer &&
            userTokenAccounts.has(sysIx.to) &&
            createdUserAtaRentMap.has(sysIx.to) &&
            sysIx.lamports <= createdUserAtaRentMap.get(sysIx.to)!;
          if (!isFundingOwnWsol && !isFundingOwnNewAtaRent) {
            return "Transaction contains an unrelated SystemProgram SOL transfer involving user or fee accounts.";
          }
        }
        return null;
      }
      if (sysIx.kind === "createAccount") {
        if (
          sysIx.from === userWallet ||
          sysIx.newAccount === userWallet ||
          sysIx.newAccount === feeAccount ||
          userTokenAccounts.has(sysIx.newAccount)
        ) {
          const isOwnNewAta =
            userTokenAccounts.has(sysIx.newAccount) &&
            (createdUserAtaRentMap.has(sysIx.newAccount) ||
              ataCloseDestinations.has(sysIx.newAccount)) &&
            sysIx.newAccount !== feeAccount &&
            sysIx.from !== feeAccount;
          if (!isOwnNewAta) {
            return "Transaction contains an unrelated SystemProgram CreateAccount involving user or fee accounts.";
          }
        }
        return null;
      }
      if (sysIx.kind === "transferWithSeed") {
        if (
          sysIx.from === userWallet ||
          sysIx.to === userWallet ||
          sysIx.to === feeAccount
        ) {
          return "Transaction contains an unsupported SystemProgram TransferWithSeed involving user or fee accounts.";
        }
        return null;
      }
      if (
        sysIx.accounts.includes(userWallet) ||
        sysIx.accounts.some((a) => userWsolAccounts.has(a) || userTokenAccounts.has(a)) ||
        sysIx.accounts.includes(feeAccount)
      ) {
        return "Transaction contains an unsupported or malformed SystemProgram instruction involving user or fee accounts.";
      }
      return null;
    }

    const tokTx = parseSplTokenTransfer(programId, ix, accountKeys);
    if (tokTx) {
      const isWsol =
        tokTx.mint === WSOL_MINT ||
        (tokTx.mint === null &&
          (allWsolAccounts.has(tokTx.source) || allWsolAccounts.has(tokTx.dest)));
      if (isWsol) {
        const involvesUserOrFee =
          userWsolAccounts.has(tokTx.source) ||
          userWsolAccounts.has(tokTx.dest) ||
          tokTx.dest === feeAccount ||
          tokTx.source === feeAccount;
        const isSelfWsol =
          userWsolAccounts.has(tokTx.source) && userWsolAccounts.has(tokTx.dest);
        if (involvesUserOrFee && !isSelfWsol) {
          return "Transaction contains an unrelated WSOL transfer outside the Jupiter swap.";
        }
        return null;
      }
      // Non-WSOL SPL / Token-2022 transfer outside Jupiter involving user or fee accounts
      if (
        userTokenAccounts.has(tokTx.source) ||
        userTokenAccounts.has(tokTx.dest) ||
        tokTx.authority === userWallet ||
        tokTx.dest === feeAccount ||
        tokTx.source === feeAccount
      ) {
        return "Transaction contains an unrelated non-WSOL token transfer outside the Jupiter swap.";
      }
      return null;
    }

    const tokControl = parseSplAccountControl(programId, ix, accountKeys);
    if (tokControl) {
      if (tokControl.kind === "closeAccount") {
        if (tokControl.account === feeAccount) {
          return "Transaction contains an unauthorized CloseAccount on HAFNIR feeAccount.";
        }
        if (
          userWsolAccounts.has(tokControl.account) ||
          userTokenAccounts.has(tokControl.account)
        ) {
          const isUserSelfClose =
            tokControl.destination === userWallet &&
            tokControl.authority === userWallet;
          const isValidSponsoredClose =
            isSponsoredByFeePayer(tokControl.account) &&
            tokControl.destination === feePayer &&
            (tokControl.authority === userWallet ||
              tokControl.authority === feePayer);
          if (!isUserSelfClose && !isValidSponsoredClose) {
            return "Transaction contains an unauthorized CloseAccount or rent diversion on a user token account.";
          }
        }
        return null;
      }
      if (tokControl.kind === "syncNative") {
        if (tokControl.account === feeAccount) {
          return "Transaction contains an unauthorized SyncNative on HAFNIR feeAccount.";
        }
        if (!userWsolAccounts.has(tokControl.account)) {
          return "Transaction contains an unrelated SyncNative outside user WSOL accounts.";
        }
        return null;
      }
      if (tokControl.kind === "initializeAccount") {
        if (
          tokControl.account === feeAccount ||
          (!userTokenAccounts.has(tokControl.account) &&
            !userWsolAccounts.has(tokControl.account))
        ) {
          return "Transaction contains an unrelated SPL Token InitializeAccount outside user ATAs.";
        }
        return null;
      }
      if (tokControl.kind === "burn") {
        if (
          userWsolAccounts.has(tokControl.account) ||
          userTokenAccounts.has(tokControl.account) ||
          tokControl.account === feeAccount ||
          tokControl.authority === userWallet
        ) {
          return "Transaction contains an unsupported SPL Burn outside Jupiter.";
        }
        return null;
      }
      if (tokControl.kind === "authorityOrSupplyMutation") {
        if (
          tokControl.accounts.some(
            (a) =>
              userWsolAccounts.has(a) ||
              userTokenAccounts.has(a) ||
              a === feeAccount ||
              a === userWallet,
          )
        ) {
          return "Transaction contains an unauthorized SPL Token authority or supply mutation outside Jupiter.";
        }
        return null;
      }
      if (tokControl.kind === "transferCheckedWithFee") {
        if (
          tokControl.authority === userWallet ||
          tokControl.accounts.some(
            (a) =>
              userWsolAccounts.has(a) ||
              userTokenAccounts.has(a) ||
              a === feeAccount ||
              a === WSOL_MINT,
          )
        ) {
          return "Transaction contains an unsupported Token-2022 TransferCheckedWithFee instruction outside Jupiter.";
        }
        return null;
      }
      if (tokControl.kind === "transferFeeHarvestOrWithdraw") {
        if (
          tokControl.accounts.some(
            (a) =>
              userWsolAccounts.has(a) ||
              userTokenAccounts.has(a) ||
              a === feeAccount ||
              a === userWallet,
          )
        ) {
          return "Transaction contains an unauthorized Token-2022 withheld-fee harvest/withdraw instruction outside Jupiter.";
        }
        return null;
      }
      if (tokControl.kind === "malformed") {
        if (
          tokControl.accounts.some(
            (a) =>
              userWsolAccounts.has(a) ||
              userTokenAccounts.has(a) ||
              a === feeAccount ||
              a === userWallet,
          )
        ) {
          return "Transaction contains a malformed SPL Token instruction involving user or fee accounts.";
        }
        return null;
      }
      return null;
    }

    // Any other program outside Jupiter (not ComputeBudget, Memo, ATA, System, SPL Token, Token-2022)
    return `Transaction contains an unrecognized or unauthorized third-party instruction (${programId}).`;
  };

  const topLevel = getTopLevelInstructions(onChainTx);
  for (let i = 0; i < topLevel.length; i++) {
    if (i === jupiterTopIndex) continue;
    const err = checkNonJupiterIx(topLevel[i]!);
    if (err) return err;
  }

  const innerGroups = onChainTx.meta?.innerInstructions ?? [];
  for (const group of innerGroups) {
    if (group.index === jupiterTopIndex) continue;
    for (const ix of (group.instructions ?? []) as RawInstructionLike[]) {
      const err = checkNonJupiterIx(ix);
      if (err) return err;
    }
  }

  return null;
}

/**
 * Verifies that the confirmed Solana transaction actually invokes Jupiter v6
 * as a single top-level instruction with valid inner-instruction group indices.
 */
export function verifyJupiterExecutionInstruction(params: {
  onChainTx: OnChainTxResult;
  accountKeys: string[];
}): boolean {
  return resolveSingleJupiterInvocation(params.onChainTx, params.accountKeys).ok;
}

export function verifyPumpFunExecutionInstruction(params: {
  onChainTx: OnChainTxResult;
  accountKeys: string[];
}): boolean {
  const { onChainTx, accountKeys } = params;
  const topLevel = getTopLevelInstructions(onChainTx);
  if (topLevel.length === 0) return false;

  let pumpCount = 0;
  for (const ix of topLevel) {
    const programId = resolveAccountKey(accountKeys, ix.programIdIndex);
    if (!programId) return false;
    if (programId === PUMP_FUN_PROGRAM_ID_STR) {
      pumpCount += 1;
    } else if (!ALLOWED_NON_JUPITER_TOP_LEVEL_PROGRAMS.has(programId)) {
      return false;
    }
  }
  return pumpCount === 1;
}

export function verifyMeteoraDbcExecutionInstruction(params: {
  onChainTx: OnChainTxResult;
  accountKeys: string[];
}): boolean {
  const { onChainTx, accountKeys } = params;
  const topLevel = getTopLevelInstructions(onChainTx);
  if (topLevel.length === 0) return false;

  let dbcCount = 0;
  for (const ix of topLevel) {
    const programId = resolveAccountKey(accountKeys, ix.programIdIndex);
    if (!programId) return false;
    if (programId === METEORA_DBC_PROGRAM_ID_STR) {
      dbcCount += 1;
    } else if (!ALLOWED_NON_JUPITER_TOP_LEVEL_PROGRAMS.has(programId)) {
      return false;
    }
  }
  return dbcCount === 1;
}

export function verifyMeteoraDammV2ExecutionInstruction(params: {
  onChainTx: OnChainTxResult;
  accountKeys: string[];
}): boolean {
  const { onChainTx, accountKeys } = params;
  const topLevel = getTopLevelInstructions(onChainTx);
  if (topLevel.length === 0) return false;

  let dammCount = 0;
  for (const ix of topLevel) {
    const programId = resolveAccountKey(accountKeys, ix.programIdIndex);
    if (!programId) return false;
    if (programId === METEORA_DAMM_V2_PROGRAM_ID_STR) {
      dammCount += 1;
    } else if (!ALLOWED_NON_JUPITER_TOP_LEVEL_PROGRAMS.has(programId)) {
      return false;
    }
  }
  return dammCount === 1;
}

export function extractMeteoraDammV2SwapAccounts(params: {
  onChainTx: OnChainTxResult;
  accountKeys: string[];
}): { poolAddress: string | null } {
  const topLevel = getTopLevelInstructions(params.onChainTx);
  for (const ix of topLevel) {
    const programId = resolveAccountKey(params.accountKeys, ix.programIdIndex);
    if (programId === METEORA_DAMM_V2_PROGRAM_ID_STR) {
      const indices = getInstructionAccountIndices(ix);
      return {
        poolAddress: resolveAccountKey(params.accountKeys, indices[1]),
      };
    }
  }
  return { poolAddress: null };
}

/**
 * Extracts verified gross SOL notional for a Meteora DBC bonding-curve swap
 * directly from on-chain lamport and token balance snapshots.
 */
export function extractMeteoraDbcNotional(params: {
  onChainTx: OnChainTxResult;
  accountKeys: string[];
  userWallet: string;
  tokenMint: string;
  direction: "buy" | "sell";
  feeDelta: bigint;
  venue?: "meteora_dbc" | "meteora_damm_v2";
}):
  | { ok: true; grossSolAmount: string; withheldFeeAmount: string }
  | { ok: false; reason: string } {
  const { onChainTx, accountKeys, userWallet, tokenMint, direction, feeDelta } =
    params;

  const isDammV2 = params.venue === "meteora_damm_v2";
  const ixValid = isDammV2
    ? verifyMeteoraDammV2ExecutionInstruction({ onChainTx, accountKeys })
    : verifyMeteoraDbcExecutionInstruction({ onChainTx, accountKeys });
  if (!ixValid) {
    return {
      ok: false,
      reason: isDammV2
        ? "Transaction does not contain a verified Meteora DAMM v2 instruction."
        : "Transaction does not contain a verified Meteora DBC instruction.",
    };
  }

  const meta = onChainTx.meta;
  if (
    !meta ||
    !Array.isArray(meta.preBalances) ||
    !Array.isArray(meta.postBalances) ||
    meta.preBalances.length !== meta.postBalances.length ||
    meta.preBalances.length === 0
  ) {
    return {
      ok: false,
      reason: "On-chain transaction is missing native balance snapshots.",
    };
  }

  const walletIdx = accountKeys.indexOf(userWallet);
  if (
    walletIdx !== 0 ||
    walletIdx >= meta.preBalances.length ||
    walletIdx >= meta.postBalances.length
  ) {
    return {
      ok: false,
      reason: "User wallet fee-payer balance snapshot is missing or invalid.",
    };
  }

  if (feeDelta < BigInt(0)) {
    return {
      ok: false,
      reason: "Verified SOL fee delta cannot be negative for notional extraction.",
    };
  }

  const preTokens = (meta.preTokenBalances ?? []) as TokenBalanceLike[];
  const postTokens = (meta.postTokenBalances ?? []) as TokenBalanceLike[];

  const preTokByIdx = new Map<number, bigint>();
  for (const b of preTokens) {
    preTokByIdx.set(b.accountIndex, BigInt(b.uiTokenAmount?.amount ?? "0"));
  }
  const postTokByIdx = new Map<number, bigint>();
  for (const b of postTokens) {
    postTokByIdx.set(b.accountIndex, BigInt(b.uiTokenAmount?.amount ?? "0"));
  }

  let tokenDelta = BigInt(0);
  let createdAtaRent = BigInt(0);
  let closedWsolLamports = BigInt(0);
  const seenIndices = new Set<number>();

  for (const b of [...preTokens, ...postTokens]) {
    if (b.owner !== userWallet || b.accountIndex === walletIdx) continue;
    if (b.mint === tokenMint && !seenIndices.has(b.accountIndex)) {
      const preAmt = preTokByIdx.get(b.accountIndex) ?? BigInt(0);
      const postAmt = postTokByIdx.get(b.accountIndex) ?? BigInt(0);
      tokenDelta += postAmt - preAmt;
    }
    if (seenIndices.has(b.accountIndex)) continue;
    seenIndices.add(b.accountIndex);

    if (b.accountIndex >= meta.preBalances.length) continue;
    const preLamports = BigInt(meta.preBalances[b.accountIndex]!);
    const postLamports = BigInt(meta.postBalances[b.accountIndex]!);
    if (preLamports === BigInt(0) && postLamports > BigInt(0)) {
      createdAtaRent += postLamports;
    } else if (
      b.mint === WSOL_MINT &&
      preLamports > BigInt(0) &&
      postLamports === BigInt(0)
    ) {
      closedWsolLamports += preLamports;
    }
  }

  if (direction === "buy" && tokenDelta <= BigInt(0)) {
    return {
      ok: false,
      reason: "Buy transaction did not deliver tokens to user wallet.",
    };
  }
  if (direction === "sell" && tokenDelta >= BigInt(0)) {
    return {
      ok: false,
      reason: "Sell transaction did not debit tokens from user wallet.",
    };
  }

  const txFee = BigInt(meta.fee ?? 0);
  const preSol = BigInt(meta.preBalances[walletIdx]!);
  const postSol = BigInt(meta.postBalances[walletIdx]!);

  const grossSol =
    direction === "buy"
      ? preSol - postSol - txFee - createdAtaRent + closedWsolLamports
      : postSol - preSol + txFee + feeDelta - closedWsolLamports;

  if (grossSol <= BigInt(0) || grossSol < feeDelta) {
    return {
      ok: false,
      reason: "Derived Meteora DBC gross SOL notional is inconsistent with fee delta.",
    };
  }

  return {
    ok: true,
    grossSolAmount: grossSol.toString(),
    withheldFeeAmount: "0",
  };
}

export function extractMeteoraDbcSwapAccounts(params: {
  onChainTx: OnChainTxResult;
  accountKeys: string[];
}): { configAddress: string | null; poolAddress: string | null } {
  const topLevel = getTopLevelInstructions(params.onChainTx);
  for (const ix of topLevel) {
    const programId = resolveAccountKey(params.accountKeys, ix.programIdIndex);
    if (programId === METEORA_DBC_PROGRAM_ID_STR) {
      const indices = getInstructionAccountIndices(ix);
      return {
        configAddress: resolveAccountKey(params.accountKeys, indices[1]),
        poolAddress: resolveAccountKey(params.accountKeys, indices[2]),
      };
    }
  }
  return { configAddress: null, poolAddress: null };
}

/**
 * Reconciles Meteora DBC trades where the single 1.25% fee (1.00% HAFNIR partner
 * / 0.25% Meteora protocol) is collected on-chain inside the DBC virtualPool
 * rather than via a separate SystemProgram.transfer to feeRecipient.
 */
export function reconcileMeteoraDbcPoolFeeFlow(params: {
  onChainTx: OnChainTxResult;
  accountKeys: string[];
  userWallet: string;
  tokenMint: string;
  direction: "buy" | "sell";
  expectedPartnerFeeAmount: bigint;
}): FeeAccountReconciliationResult & { grossSolAmount: string | null } {
  const notional = extractMeteoraDbcNotional({
    onChainTx: params.onChainTx,
    accountKeys: params.accountKeys,
    userWallet: params.userWallet,
    tokenMint: params.tokenMint,
    direction: params.direction,
    feeDelta: BigInt(0),
  });

  if (!notional.ok) {
    return {
      reconciled: false,
      feeDelta: BigInt(0),
      hasBalanceEvidence: false,
      reason: notional.reason,
      grossSolAmount: null,
    };
  }

  if (params.expectedPartnerFeeAmount <= BigInt(0)) {
    return {
      reconciled: false,
      feeDelta: BigInt(0),
      hasBalanceEvidence: true,
      reason: "Expected DBC partner fee must be positive.",
      grossSolAmount: notional.grossSolAmount,
    };
  }

  return {
    reconciled: true,
    feeDelta: params.expectedPartnerFeeAmount,
    hasBalanceEvidence: true,
    reason: null,
    grossSolAmount: notional.grossSolAmount,
  };
}

export function reconcileMeteoraDammV2PoolFeeFlow(params: {
  onChainTx: OnChainTxResult;
  accountKeys: string[];
  userWallet: string;
  tokenMint: string;
  direction: "buy" | "sell";
}): FeeAccountReconciliationResult & { grossSolAmount: string | null } {
  const notional = extractMeteoraDbcNotional({
    onChainTx: params.onChainTx,
    accountKeys: params.accountKeys,
    userWallet: params.userWallet,
    tokenMint: params.tokenMint,
    direction: params.direction,
    feeDelta: BigInt(0),
    venue: "meteora_damm_v2",
  });

  if (!notional.ok) {
    return {
      reconciled: false,
      feeDelta: BigInt(0),
      hasBalanceEvidence: false,
      reason: notional.reason,
      grossSolAmount: null,
    };
  }

  return {
    reconciled: true,
    feeDelta: BigInt(0),
    hasBalanceEvidence: true,
    reason: null,
    grossSolAmount: notional.grossSolAmount,
  };
}

export function reconcilePumpFunSolFeeFlow(params: {
  onChainTx: OnChainTxResult;
  accountKeys: string[];
  feeRecipient: string;
  expectedFeeAmount: bigint;
}): FeeAccountReconciliationResult {
  const idx = params.accountKeys.indexOf(params.feeRecipient);
  const pre = params.onChainTx.meta?.preBalances;
  const post = params.onChainTx.meta?.postBalances;
  if (
    idx < 0 ||
    !Array.isArray(pre) ||
    !Array.isArray(post) ||
    idx >= pre.length ||
    idx >= post.length
  ) {
    return {
      reconciled: false,
      feeDelta: BigInt(0),
      hasBalanceEvidence: false,
      reason: "On-chain balance evidence is missing for feeRecipient.",
    };
  }

  const feeDelta = BigInt(post[idx]!) - BigInt(pre[idx]!);
  if (feeDelta <= BigInt(0)) {
    return {
      reconciled: false,
      feeDelta,
      hasBalanceEvidence: true,
      reason: `On-chain SOL fee delta (${feeDelta.toString()}) is not positive.`,
    };
  }

  const tolerance = BigInt(1);
  if (feeDelta + tolerance < params.expectedFeeAmount) {
    return {
      reconciled: false,
      feeDelta,
      hasBalanceEvidence: true,
      reason: `On-chain SOL fee delta (${feeDelta.toString()}) is below expected (${params.expectedFeeAmount.toString()}).`,
    };
  }

  return {
    reconciled: true,
    feeDelta,
    hasBalanceEvidence: true,
    reason: null,
  };
}

interface TokenBalanceLike {
  accountIndex: number;
  mint: string;
  owner?: string;
  uiTokenAmount?: { amount?: string; decimals?: number };
}

function sumOwnerMintBalance(
  balances: TokenBalanceLike[],
  owner: string,
  mint: string,
): { sum: bigint; hasOwnerInfo: boolean } {
  let sum = BigInt(0);
  let hasOwnerInfo = false;
  for (const b of balances) {
    if (b.mint !== mint) continue;
    if (b.owner) {
      hasOwnerInfo = true;
      if (b.owner === owner) {
        sum += BigInt(b.uiTokenAmount?.amount ?? "0");
      }
    }
  }
  return { sum, hasOwnerInfo };
}

/**
 * Derives actual gross WSOL notional from confirmed on-chain balance changes
 * for `userWallet` (native SOL + WSOL token accounts, adjusted for tx fee and
 * newly created/closed ATA rent) and verifies tokenMint moved in the expected direction.
 */
export function extractActualSolanaNotional(params: {
  onChainTx: OnChainTxResult;
  accountKeys: string[];
  userWallet: string;
  tokenMint: string;
  feeAccount: string;
  direction: "buy" | "sell";
  feeDelta: bigint;
}):
  | { ok: true; grossSolAmount: string; withheldFeeAmount: string }
  | { ok: false; reason: string } {
  const { onChainTx, accountKeys, userWallet, tokenMint, feeAccount, direction, feeDelta } =
    params;

  const meta = onChainTx.meta;
  if (
    !meta ||
    !Array.isArray(meta.preBalances) ||
    !Array.isArray(meta.postBalances) ||
    meta.preBalances.length !== meta.postBalances.length ||
    meta.preBalances.length === 0
  ) {
    return {
      ok: false,
      reason: "On-chain transaction is missing native balance snapshots.",
    };
  }

  const walletIdx = accountKeys.indexOf(userWallet);
  if (
    walletIdx < 0 ||
    walletIdx >= meta.preBalances.length ||
    walletIdx >= meta.postBalances.length
  ) {
    return {
      ok: false,
      reason: "User wallet balance snapshot is missing from transaction metadata.",
    };
  }

  const preTokens = (meta.preTokenBalances ?? []) as TokenBalanceLike[];
  const postTokens = (meta.postTokenBalances ?? []) as TokenBalanceLike[];

  const jupRes = resolveSingleJupiterInvocation(onChainTx, accountKeys);
  if (!jupRes.ok) {
    return { ok: false, reason: jupRes.reason };
  }

  for (const b of [...preTokens, ...postTokens]) {
    if (b.mint === WSOL_MINT && accountKeys[b.accountIndex] !== feeAccount && !b.owner) {
      return {
        ok: false,
        reason: "WSOL token balance owner metadata is missing; cannot verify swap notional.",
      };
    }
  }

  const userTokenAccounts = new Set<string>();
  const userTokenMintAccounts = new Set<string>();
  const userWsolAccounts = new Set<string>();
  const allWsolAccounts = new Set<string>();
  const preWsolByIndex = new Map<number, bigint>();
  const postWsolByIndex = new Map<number, bigint>();
  let expectedTokenDecimals: number | null = null;

  for (const b of preTokens) {
    const addr = accountKeys[b.accountIndex];
    if (b.mint === tokenMint && typeof b.uiTokenAmount?.decimals === "number") {
      expectedTokenDecimals = b.uiTokenAmount.decimals;
    }
    if (b.mint === WSOL_MINT) {
      preWsolByIndex.set(b.accountIndex, BigInt(b.uiTokenAmount?.amount ?? "0"));
      if (addr) allWsolAccounts.add(addr);
    }
    if (b.owner === userWallet && addr && addr !== feeAccount && b.accountIndex !== walletIdx) {
      userTokenAccounts.add(addr);
      if (b.mint === tokenMint) userTokenMintAccounts.add(addr);
      if (b.mint === WSOL_MINT) userWsolAccounts.add(addr);
    }
  }
  for (const b of postTokens) {
    const addr = accountKeys[b.accountIndex];
    if (b.mint === tokenMint && typeof b.uiTokenAmount?.decimals === "number") {
      expectedTokenDecimals = b.uiTokenAmount.decimals;
    }
    if (b.mint === WSOL_MINT) {
      postWsolByIndex.set(b.accountIndex, BigInt(b.uiTokenAmount?.amount ?? "0"));
      if (addr) allWsolAccounts.add(addr);
    }
    if (b.owner === userWallet && addr && addr !== feeAccount && b.accountIndex !== walletIdx) {
      userTokenAccounts.add(addr);
      if (b.mint === tokenMint) userTokenMintAccounts.add(addr);
      if (b.mint === WSOL_MINT) userWsolAccounts.add(addr);
    }
  }

  const createdUserAtaRentMap = new Map<string, bigint>();
  const closedUserAtaRentMap = new Map<string, bigint>();
  let rentConsistencyError: string | null = null;
  const seenIndices = new Set<number>();
  for (const b of [...preTokens, ...postTokens]) {
    if (b.owner !== userWallet) continue;
    const addr = accountKeys[b.accountIndex];
    if (!addr || addr === feeAccount) continue;
    if (b.accountIndex === walletIdx || seenIndices.has(b.accountIndex)) continue;
    seenIndices.add(b.accountIndex);
    if (b.accountIndex >= meta.preBalances.length) {
      return {
        ok: false,
        reason: "Token account native balance snapshot is out of range.",
      };
    }
    const preLamportBal = BigInt(meta.preBalances[b.accountIndex]!);
    const postLamportBal = BigInt(meta.postBalances[b.accountIndex]!);
    const rentPre = preLamportBal - (preWsolByIndex.get(b.accountIndex) ?? BigInt(0));
    const rentPost = postLamportBal - (postWsolByIndex.get(b.accountIndex) ?? BigInt(0));
    if (rentPre < BigInt(0) || rentPost < BigInt(0)) {
      rentConsistencyError =
        "Inconsistent token account lamport and WSOL balance metadata.";
    } else if (rentPre === BigInt(0) && rentPost > BigInt(0)) {
      createdUserAtaRentMap.set(addr, rentPost);
    } else if (rentPre > BigInt(0) && rentPost === BigInt(0)) {
      closedUserAtaRentMap.set(addr, rentPre);
    } else if (rentPre > BigInt(0) && rentPost > BigInt(0) && rentPre !== rentPost) {
      rentConsistencyError =
        "Token account unwrapped lamport balance changed unexpectedly.";
    }
  }

  // Build instruction-level rent payer and close-destination maps before classification
  const feePayer = accountKeys[0];
  if (!feePayer) {
    return {
      ok: false,
      reason: "Transaction feePayer is missing from accountKeys.",
    };
  }
  const sysCreatePayers = new Map<string, Set<string>>();
  const sysTransferPayers = new Map<string, Set<string>>();
  const ataCreatePayers = new Map<string, Set<string>>();
  const ataCloseDestinations = new Map<string, Set<string>>();
  const ataCloseControls: Array<{
    account: string;
    destination: string;
    authority: string;
  }> = [];
  const addMapEntry = (m: Map<string, Set<string>>, key: string, val: string) => {
    const s = m.get(key) ?? new Set<string>();
    s.add(val);
    m.set(key, s);
  };

  const allInstructions: RawInstructionLike[] = [
    ...getTopLevelInstructions(onChainTx),
    ...((meta.innerInstructions ?? []).flatMap(
      (g) => g.instructions ?? [],
    ) as RawInstructionLike[]),
  ];

  for (const ix of allInstructions) {
    const programId = accountKeys[ix.programIdIndex];
    const sysIx = parseSystemInstruction(programId, ix, accountKeys);
    if (sysIx) {
      if (sysIx.kind === "createAccount") {
        addMapEntry(sysCreatePayers, sysIx.newAccount, sysIx.from);
      } else if (sysIx.kind === "transfer") {
        addMapEntry(sysTransferPayers, sysIx.to, sysIx.from);
      }
      continue;
    }
    const ataIx = parseAssociatedTokenCreate(programId, ix, accountKeys);
    if (ataIx) {
      addMapEntry(ataCreatePayers, ataIx.ata, ataIx.payer);
      continue;
    }
    const tokControl = parseSplAccountControl(programId, ix, accountKeys);
    if (tokControl?.kind === "malformed") {
      const rawBytes = decodeInstructionData(ix.data);
      if (
        (programId === SPL_TOKEN_PROGRAM_ID ||
          programId === TOKEN_2022_PROGRAM_ID) &&
        rawBytes !== null &&
        rawBytes.length >= 1 &&
        rawBytes[0] === 9
      ) {
        return {
          ok: false,
          reason: "Malformed SPL Token CloseAccount instruction in transaction.",
        };
      }
    } else if (tokControl?.kind === "closeAccount") {
      addMapEntry(ataCloseDestinations, tokControl.account, tokControl.destination);
      ataCloseControls.push({
        account: tokControl.account,
        destination: tokControl.destination,
        authority: tokControl.authority,
      });
    }
  }

  const ataRentPayersByAccount = new Map<string, Set<string>>();
  for (const acct of new Set([
    ...sysCreatePayers.keys(),
    ...ataCreatePayers.keys(),
    ...sysTransferPayers.keys(),
  ])) {
    const createSet = sysCreatePayers.get(acct);
    const ataSet = ataCreatePayers.get(acct);
    if (createSet || ataSet) {
      const merged = new Set<string>([
        ...(createSet ?? []),
        ...(ataSet ?? []),
      ]);
      ataRentPayersByAccount.set(acct, merged);
    } else {
      const transferSet = sysTransferPayers.get(acct);
      if (transferSet) ataRentPayersByAccount.set(acct, transferSet);
    }
  }

  // Blocker 6: Validate all CloseAccount instructions across the transaction (including inside Jupiter
  // and same-tx created+closed ATAs) so sponsored ATA rent always returns to original feePayer.
  for (const closeIx of ataCloseControls) {
    if (closeIx.account === feeAccount) {
      return {
        ok: false,
        reason: "Transaction contains an unauthorized CloseAccount on HAFNIR feeAccount.",
      };
    }
    const payers = ataRentPayersByAccount.get(closeIx.account);
    if (payers && payers.size > 1) {
      return {
        ok: false,
        reason: "Ambiguous multiple payers for created ATA rent.",
      };
    }
    const isPreExistingClosed =
      closedUserAtaRentMap.has(closeIx.account) &&
      !createdUserAtaRentMap.has(closeIx.account);
    const isSponsored =
      feePayer !== userWallet &&
      !isPreExistingClosed &&
      Boolean(payers && payers.size === 1 && payers.has(feePayer));

    if (isSponsored) {
      if (closeIx.destination !== feePayer) {
        return {
          ok: false,
          reason:
            "Unauthorized rent diversion: sponsored ATA closure must return rent to original feePayer.",
        };
      }
      if (closeIx.authority !== userWallet && closeIx.authority !== feePayer) {
        return {
          ok: false,
          reason: "Unauthorized CloseAccount authority on sponsored ATA.",
        };
      }
    } else if (
      userTokenAccounts.has(closeIx.account) ||
      userWsolAccounts.has(closeIx.account) ||
      Boolean(payers && payers.has(userWallet))
    ) {
      if (closeIx.destination !== userWallet) {
        return {
          ok: false,
          reason:
            "Unauthorized CloseAccount rent diversion from closed ATA to non-user destination.",
        };
      }
      if (closeIx.authority !== userWallet) {
        return {
          ok: false,
          reason: "Unauthorized CloseAccount authority on user token account.",
        };
      }
    }
  }

  const unrelatedReason = hasUnrelatedUserSolOrWsolTransfer({
    onChainTx,
    accountKeys,
    jupiterTopIndex: jupRes.jupiterTopIndex,
    userWallet,
    feePayer,
    feeAccount,
    userTokenAccounts,
    userWsolAccounts,
    allWsolAccounts,
    createdUserAtaRentMap,
    closedUserAtaRentMap,
    ataCloseDestinations,
    ataRentPayersByAccount,
  });
  if (unrelatedReason) {
    return { ok: false, reason: unrelatedReason };
  }
  if (rentConsistencyError) {
    return { ok: false, reason: rentConsistencyError };
  }

  // Blocker 5: Decode and account for Token-2022 withheld transfer fees on tokenMint
  let token2022WithheldFeeTotal = BigInt(0);
  let hasObservedUserTokenMintTransfer = false;
  let observedUserTokenMintNetFlow = BigInt(0);
  const jupGroup = (meta.innerInstructions ?? []).find(
    (g) => g.index === jupRes.jupiterTopIndex,
  );
  for (const ix of (jupGroup?.instructions ?? []) as RawInstructionLike[]) {
    const programId = accountKeys[ix.programIdIndex];
    const tokTx = parseSplTokenTransfer(programId, ix, accountKeys);
    if (tokTx) {
      const isTargetMint =
        tokTx.mint === tokenMint ||
        (tokTx.mint === null &&
          (userTokenMintAccounts.has(tokTx.dest) ||
            userTokenMintAccounts.has(tokTx.source)));
      if (isTargetMint) {
        if (userTokenMintAccounts.has(tokTx.dest)) {
          hasObservedUserTokenMintTransfer = true;
          observedUserTokenMintNetFlow += tokTx.amount;
        }
        if (userTokenMintAccounts.has(tokTx.source)) {
          hasObservedUserTokenMintTransfer = true;
          observedUserTokenMintNetFlow -= tokTx.amount;
        }
      }
      continue;
    }

    const tokControl = parseSplAccountControl(programId, ix, accountKeys);
    if (!tokControl) continue;

    if (tokControl.kind === "malformed") {
      const rawBytes = decodeInstructionData(ix.data);
      const isToken2022TransferFeeExt =
        programId === TOKEN_2022_PROGRAM_ID &&
        rawBytes !== null &&
        rawBytes.length >= 1 &&
        rawBytes[0] === 26;
      if (
        isToken2022TransferFeeExt ||
        tokControl.accounts.some(
          (a) =>
            userTokenAccounts.has(a) ||
            userWsolAccounts.has(a) ||
            a === feeAccount ||
            a === tokenMint,
        )
      ) {
        return {
          ok: false,
          reason:
            "Malformed Token-2022 or SPL Token instruction involving user, tokenMint, or fee accounts.",
        };
      }
      continue;
    }

    if (tokControl.kind === "transferCheckedWithFee") {
      if (tokControl.mint === tokenMint) {
        if (
          expectedTokenDecimals !== null &&
          tokControl.decimals !== expectedTokenDecimals
        ) {
          return {
            ok: false,
            reason: `Token-2022 TransferCheckedWithFee decimals (${tokControl.decimals}) do not match tokenMint decimals (${expectedTokenDecimals}).`,
          };
        }
        const involvesUser =
          userTokenMintAccounts.has(tokControl.dest) ||
          userTokenMintAccounts.has(tokControl.source);
        if (involvesUser) {
          if (tokControl.withheldFee > tokControl.amount) {
            return {
              ok: false,
              reason:
                "Malformed Token-2022 TransferCheckedWithFee: withheld fee exceeds transfer amount.",
            };
          }
          if (
            direction === "buy" &&
            userTokenMintAccounts.has(tokControl.dest) &&
            tokControl.amount > BigInt(0) &&
            tokControl.withheldFee >= tokControl.amount
          ) {
            return {
              ok: false,
              reason:
                "Token-2022 transfer fee withheld 100% of delivered tokens.",
            };
          }
          if (
            direction === "sell" &&
            userTokenMintAccounts.has(tokControl.source) &&
            tokControl.amount > BigInt(0) &&
            tokControl.withheldFee >= tokControl.amount
          ) {
            return {
              ok: false,
              reason:
                "Token-2022 transfer fee withheld 100% of transferred tokens.",
            };
          }
          hasObservedUserTokenMintTransfer = true;
          if (userTokenMintAccounts.has(tokControl.dest)) {
            observedUserTokenMintNetFlow +=
              tokControl.amount - tokControl.withheldFee;
          }
          if (userTokenMintAccounts.has(tokControl.source)) {
            observedUserTokenMintNetFlow -= tokControl.amount;
          }
          token2022WithheldFeeTotal += tokControl.withheldFee;
        }
      }
    } else if (
      tokControl.kind === "transferFeeHarvestOrWithdraw" &&
      tokControl.accounts.some(
        (a) =>
          userTokenAccounts.has(a) ||
          userWsolAccounts.has(a) ||
          a === feeAccount ||
          a === userWallet,
      )
    ) {
      return {
        ok: false,
        reason:
          "Unauthorized Token-2022 withheld-fee harvest/withdraw targeting user or fee account.",
      };
    }
  }

  // Verify the target SPL token moved in the expected direction for userWallet
  const preTokenBal = sumOwnerMintBalance(preTokens, userWallet, tokenMint);
  const postTokenBal = sumOwnerMintBalance(postTokens, userWallet, tokenMint);
  if (!preTokenBal.hasOwnerInfo && !postTokenBal.hasOwnerInfo) {
    return {
      ok: false,
      reason: "Token balance owner metadata is missing; cannot verify swap direction.",
    };
  }
  const tokenDelta = postTokenBal.sum - preTokenBal.sum;
  if (direction === "buy" && tokenDelta <= BigInt(0)) {
    return {
      ok: false,
      reason: "On-chain token balance did not increase for buy execution.",
    };
  }
  if (direction === "sell" && tokenDelta >= BigInt(0)) {
    return {
      ok: false,
      reason: "On-chain token balance did not decrease for sell execution.",
    };
  }
  if (
    hasObservedUserTokenMintTransfer &&
    observedUserTokenMintNetFlow !== tokenDelta
  ) {
    return {
      ok: false,
      reason: `Token-2022 / SPL token movement (${observedUserTokenMintNetFlow.toString()}) does not match on-chain balance delta (${tokenDelta.toString()}).`,
    };
  }

  // WSOL token balance delta owned by userWallet (excluding feeAccount if somehow same)
  const preWsol = sumOwnerMintBalance(
    preTokens.filter((b) => accountKeys[b.accountIndex] !== feeAccount),
    userWallet,
    WSOL_MINT,
  );
  const postWsol = sumOwnerMintBalance(
    postTokens.filter((b) => accountKeys[b.accountIndex] !== feeAccount),
    userWallet,
    WSOL_MINT,
  );
  const wsolTokenDelta = postWsol.sum - preWsol.sum;

  // Native SOL delta for userWallet, adding back network tx fee if userWallet is fee payer (index 0)
  const preLamports = BigInt(meta.preBalances[walletIdx]!);
  const postLamports = BigInt(meta.postBalances[walletIdx]!);
  const txFeeLamports = walletIdx === 0 ? BigInt(meta.fee ?? 0) : BigInt(0);
  const nativeSolDelta = postLamports - preLamports + txFeeLamports;

  let ataRentNet = BigInt(0);
  let unattributedCreatedRent = BigInt(0);
  for (const [acctAddr, rentPost] of createdUserAtaRentMap.entries()) {
    const payers = ataRentPayersByAccount.get(acctAddr);
    if (payers && payers.size > 1) {
      return {
        ok: false,
        reason: "Ambiguous multiple payers for created ATA rent.",
      };
    }
    if (payers && payers.size === 1) {
      const [payer] = payers;
      if (payer === userWallet) {
        ataRentNet += rentPost;
      }
    } else if (walletIdx === 0) {
      ataRentNet += rentPost;
    } else {
      unattributedCreatedRent += rentPost;
    }
  }

  if (unattributedCreatedRent > BigInt(0)) {
    const feePayerSpent =
      BigInt(meta.preBalances[0]!) - BigInt(meta.postBalances[0]!);
    const minRequired = unattributedCreatedRent + BigInt(meta.fee ?? 0);
    if (feePayerSpent < minRequired) {
      return {
        ok: false,
        reason:
          "Cannot attribute created ATA rent payer when userWallet is not fee payer.",
      };
    }
  }

  for (const [acctAddr, rentPre] of closedUserAtaRentMap.entries()) {
    const dests = ataCloseDestinations.get(acctAddr);
    if (dests && dests.size > 1) {
      return {
        ok: false,
        reason: "Ambiguous multiple destinations for closed ATA rent.",
      };
    }
    if (dests && dests.size === 1) {
      const [dest] = dests;
      if (dest === userWallet) {
        ataRentNet -= rentPre;
      } else if (walletIdx !== 0 && dest === feePayer) {
        const payers = ataRentPayersByAccount.get(acctAddr);
        const sponsoredByFeePayer =
          createdUserAtaRentMap.has(acctAddr) &&
          payers &&
          payers.size === 1 &&
          payers.has(feePayer);
        if (!sponsoredByFeePayer) {
          return {
            ok: false,
            reason:
              "Unauthorized rent diversion from closed ATA to non-payer feePayer.",
          };
        }
      } else {
        return {
          ok: false,
          reason:
            "Unauthorized rent diversion from closed ATA to third-party destination.",
        };
      }
    } else if (walletIdx === 0) {
      ataRentNet -= rentPre;
    } else {
      return {
        ok: false,
        reason:
          "Cannot attribute closed ATA rent destination when userWallet is not fee payer.",
      };
    }
  }

  // Reconcile rent received by userWallet from any closed non-userWallet account
  for (const [acctAddr, dests] of ataCloseDestinations.entries()) {
    if (closedUserAtaRentMap.has(acctAddr)) continue;
    if (!dests.has(userWallet)) continue;
    const acctIdx = accountKeys.indexOf(acctAddr);
    if (
      acctIdx < 0 ||
      acctIdx >= meta.preBalances.length ||
      acctIdx >= meta.postBalances.length
    ) {
      return {
        ok: false,
        reason:
          "Closed account sending rent to userWallet is missing balance snapshots.",
      };
    }
    const rentPre =
      BigInt(meta.preBalances[acctIdx]!) -
      (preWsolByIndex.get(acctIdx) ?? BigInt(0));
    if (rentPre > BigInt(0)) {
      ataRentNet -= rentPre;
    }
  }

  const netSwapLamports = wsolTokenDelta + nativeSolDelta + ataRentNet;

  if (direction === "buy") {
    const grossSpent = -netSwapLamports;
    if (grossSpent <= BigInt(0) || (feeDelta > BigInt(0) && grossSpent <= feeDelta)) {
      return {
        ok: false,
        reason: "Could not establish valid positive WSOL spent for buy execution.",
      };
    }
    return {
      ok: true,
      grossSolAmount: grossSpent.toString(),
      withheldFeeAmount: token2022WithheldFeeTotal.toString(),
    };
  }

  // Sell: userWallet receives net WSOL/SOL after 1% platform fee was sent to feeAccount
  if (netSwapLamports <= BigInt(0)) {
    return {
      ok: false,
      reason: "Could not establish positive WSOL received for sell execution.",
    };
  }
  const grossProduced = netSwapLamports + feeDelta;
  if (feeDelta > BigInt(0) && grossProduced <= feeDelta) {
    return {
      ok: false,
      reason: "Could not establish valid gross WSOL produced for sell execution.",
    };
  }
  return {
    ok: true,
    grossSolAmount: grossProduced.toString(),
    withheldFeeAmount: token2022WithheldFeeTotal.toString(),
  };
}

function toPublicKey(val: unknown): PublicKey | null {
  if (val instanceof PublicKey) return val;
  if (typeof val === "string") {
    try {
      return new PublicKey(val);
    } catch {
      return null;
    }
  }
  if (val && typeof (val as { toBase58?: unknown }).toBase58 === "function") {
    try {
      return new PublicKey((val as { toBase58: () => string }).toBase58());
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Extracts canonical serialized message bytes from an on-chain transaction response.
 * Supports web3.js VersionedMessage/Message instances, raw serialized transactions
 * (Uint8Array or base64/base58 string), and plain JSON-RPC message objects.
 */
export function extractOnChainMessageBytes(
  onChainTx: OnChainTxResult,
): Uint8Array | null {
  const rawTx = onChainTx.transaction as unknown;
  if (!rawTx) return null;

  if (rawTx instanceof Uint8Array) {
    return extractRawMessageBytesFromTransactionBytes(rawTx);
  }
  if (typeof rawTx === "string") {
    for (const encoding of ["base64", "base58"] as const) {
      try {
        const bytes =
          encoding === "base64"
            ? Buffer.from(rawTx, "base64")
            : bs58.decode(rawTx);
        const extracted = extractRawMessageBytesFromTransactionBytes(bytes);
        if (extracted) {
          return extracted;
        }
      } catch {
        // try next encoding
      }
    }
    return null;
  }

  const msg = (rawTx as { message?: unknown }).message as
    | ({
        serialize?: () => Uint8Array;
        header?: {
          numRequiredSignatures: number;
          numReadonlySignedAccounts: number;
          numReadonlyUnsignedAccounts: number;
        };
        recentBlockhash?: string;
        staticAccountKeys?: unknown[];
        accountKeys?: unknown[];
        compiledInstructions?: RawInstructionLike[];
        instructions?: RawInstructionLike[];
        addressTableLookups?: Array<{
          accountKey: unknown;
          writableIndexes: number[];
          readonlyIndexes: number[];
        }>;
      })
    | undefined;

  if (!msg) return null;

  if (typeof msg.serialize === "function") {
    try {
      return Uint8Array.from(msg.serialize());
    } catch {
      return null;
    }
  }

  if (!msg.header || typeof msg.recentBlockhash !== "string") {
    return null;
  }

  const isV0 =
    Array.isArray(msg.staticAccountKeys) ||
    Array.isArray(msg.addressTableLookups);

  if (isV0) {
    const rawStatic = msg.staticAccountKeys ?? msg.accountKeys ?? [];
    const staticAccountKeys: PublicKey[] = [];
    for (const k of rawStatic) {
      const pk = toPublicKey(k);
      if (!pk) return null;
      staticAccountKeys.push(pk);
    }

    const rawLookups = msg.addressTableLookups ?? [];
    const addressTableLookups = [];
    for (const lookup of rawLookups) {
      const pk = toPublicKey(lookup.accountKey);
      if (!pk) return null;
      addressTableLookups.push({
        accountKey: pk,
        writableIndexes: lookup.writableIndexes ?? [],
        readonlyIndexes: lookup.readonlyIndexes ?? [],
      });
    }

    const rawIxs = msg.compiledInstructions ?? msg.instructions ?? [];
    const compiledInstructions = [];
    for (const ix of rawIxs) {
      const data = decodeInstructionData(ix.data) ?? new Uint8Array(0);
      compiledInstructions.push({
        programIdIndex: ix.programIdIndex,
        accountKeyIndexes: getInstructionAccountIndices(ix),
        data,
      });
    }

    try {
      return new MessageV0({
        header: msg.header,
        staticAccountKeys,
        recentBlockhash: msg.recentBlockhash as Blockhash,
        compiledInstructions,
        addressTableLookups,
      }).serialize();
    } catch {
      return null;
    }
  }

  const rawKeys = msg.accountKeys ?? [];
  const accountKeys: PublicKey[] = [];
  for (const k of rawKeys) {
    const pk = toPublicKey(k);
    if (!pk) return null;
    accountKeys.push(pk);
  }

  const rawIxs = msg.instructions ?? msg.compiledInstructions ?? [];
  const instructions = [];
  for (const ix of rawIxs) {
    const data = decodeInstructionData(ix.data) ?? new Uint8Array(0);
    instructions.push({
      programIdIndex: ix.programIdIndex,
      accounts: getInstructionAccountIndices(ix),
      data: bs58.encode(data),
    });
  }

  try {
    return new Message({
      header: msg.header,
      accountKeys,
      recentBlockhash: msg.recentBlockhash as Blockhash,
      instructions,
    }).serialize();
  } catch {
    return null;
  }
}

function verifySolanaOnChainTxIdentity(params: {
  onChainTx: OnChainTxResult;
  trade: typeof solanaTradeExecution.$inferSelect;
}):
  | {
      ok: true;
      txBlockTimeMs: number;
      accountKeys: string[];
    }
  | { ok: false; error: string } {
  const { onChainTx, trade } = params;

  // C1: Verify blockTime is present and not older than trade creation (minus bounded clock skew)
  if (
    typeof onChainTx.blockTime !== "number" ||
    !Number.isFinite(onChainTx.blockTime)
  ) {
    return {
      ok: false,
      error:
        "On-chain transaction is missing blockTime and cannot be verified against trade creation.",
    };
  }
  const txBlockTimeMs = Number(onChainTx.blockTime) * 1000;
  const createdAtMs =
    trade.createdAt instanceof Date
      ? trade.createdAt.getTime()
      : new Date(trade.createdAt).getTime();
  if (txBlockTimeMs < createdAtMs - MAX_CLOCK_SKEW_MS) {
    return {
      ok: false,
      error:
        "On-chain transaction predates this trade preparation (rejected as stale or substituted signature).",
    };
  }

  const msg = onChainTx.transaction?.message;
  if (!msg || typeof msg.getAccountKeys !== "function") {
    return {
      ok: false,
      error: "On-chain transaction message is missing or malformed.",
    };
  }

  const hasAddressTableLookups =
    "addressTableLookups" in msg &&
    Array.isArray(
      (msg as { addressTableLookups?: unknown[] }).addressTableLookups,
    ) &&
    (msg as { addressTableLookups: unknown[] }).addressTableLookups.length > 0;
  const loadedAddresses = onChainTx.meta?.loadedAddresses;
  if (
    hasAddressTableLookups &&
    (!loadedAddresses ||
      !Array.isArray(loadedAddresses.writable) ||
      !Array.isArray(loadedAddresses.readonly))
  ) {
    return {
      ok: false,
      error:
        "On-chain versioned transaction references address lookup tables but loadedAddresses metadata is unavailable.",
    };
  }

  // Blocker 1: Verify exact prepared-to-executed transaction message binding
  if (!trade.preparedMessageHash) {
    return {
      ok: false,
      error:
        "Trade execution record is missing prepared message binding hash.",
    };
  }
  const canonicalMessageBytes = extractOnChainMessageBytes(onChainTx);
  if (!canonicalMessageBytes) {
    return {
      ok: false,
      error:
        "Unable to extract canonical serialized message bytes from on-chain transaction.",
    };
  }
  const executedMessageHash = computeMessageSha256(canonicalMessageBytes);
  if (executedMessageHash !== trade.preparedMessageHash) {
    return {
      ok: false,
      error:
        "On-chain transaction message does not match the prepared transaction message (rejected as substituted or modified transaction).",
    };
  }

  let accountKeys: string[];
  try {
    const resolvedKeys = msg.getAccountKeys({
      accountKeysFromLookups: loadedAddresses,
    });
    accountKeys = [];
    for (let i = 0; i < resolvedKeys.length; i++) {
      const k = resolvedKeys.get(i);
      if (!k) {
        return {
          ok: false,
          error:
            "On-chain transaction account key resolution returned a missing key.",
        };
      }
      accountKeys.push(k.toBase58());
    }
  } catch (err) {
    return {
      ok: false,
      error: `Failed to resolve on-chain transaction account keys: ${
        err instanceof Error ? err.message : "unknown error"
      }`,
    };
  }

  // C1: Verify userWallet is an actual transaction signer (not merely in accountKeys)
  const walletIdx = accountKeys.indexOf(trade.userWallet);
  const isSigner =
    walletIdx >= 0 &&
    (typeof msg.isAccountSigner === "function"
      ? msg.isAccountSigner(walletIdx)
      : walletIdx < (msg.header?.numRequiredSignatures ?? 0));

  if (!isSigner) {
    return {
      ok: false,
      error:
        "On-chain transaction was not signed by the expected user wallet.",
    };
  }

  // C1: Verify expected tokenMint is actually involved in the transaction
  const preBalances = onChainTx.meta?.preTokenBalances ?? [];
  const postBalances = onChainTx.meta?.postTokenBalances ?? [];
  const mintInvolved =
    accountKeys.includes(trade.tokenMint) ||
    preBalances.some((b) => b.mint === trade.tokenMint) ||
    postBalances.some((b) => b.mint === trade.tokenMint);

  if (!mintInvolved) {
    return {
      ok: false,
      error:
        "On-chain transaction does not involve the expected token mint for this trade.",
    };
  }

  return { ok: true, txBlockTimeMs, accountKeys };
}

/**
 * Only confirmed, fee-reconciled trades on production reward-eligible networks
 * may trigger downstream rewards, Arena progress, XP, or achievement effects.
 * Unknown, missing, or development networks fail closed.
 */
export function isTradeEligibleForPostTradeEffects(trade: {
  network?: string | null;
  confirmationStatus: string;
  reconciliationStatus: string;
}): boolean {
  return (
    isProductionRewardsEligibleNetwork(trade.network) &&
    trade.confirmationStatus === "confirmed" &&
    trade.reconciliationStatus === "reconciled"
  );
}

/**
 * Confirms a submitted Solana swap transaction on-chain, verifies signer authorization,
 * token mint involvement, bounded timestamp, and HAFNIR WSOL fee delta, and atomically
 * records the confirmed ledger row.
 */
export async function confirmAndReconcileSolanaTrade(
  userId: string,
  input: ConfirmTradeRequest,
): Promise<
  | { ok: true; data: ConfirmedSolanaTradeResult }
  | { ok: false; retryable?: boolean; error: string }
> {
  const authz = await requireTradingCapability(userId);
  if (!authz.ok) {
    return { ok: false, error: authz.error };
  }

  const db = getDb();
  const trade = await db.query.solanaTradeExecution.findFirst({
    where: eq(solanaTradeExecution.id, input.tradeId),
  });

  if (!trade) {
    return { ok: false, error: "Trade execution record not found." };
  }
  if (trade.userId !== userId) {
    return { ok: false, error: "Forbidden: trade belongs to another user." };
  }
  const tradeNetwork = parseStrictSolanaExecutionNetwork(trade.network);
  if (!tradeNetwork) {
    return {
      ok: false,
      error: `Unsupported or missing Solana execution network: "${String(trade.network ?? "")}".`,
    };
  }
  if (input.network && input.network !== tradeNetwork) {
    return {
      ok: false,
      error: `Network mismatch: execution belongs to ${tradeNetwork}, not ${input.network}.`,
    };
  }
  const isDevnetTrade = tradeNetwork === "solana-devnet";

  // Idempotent replay handling (MED-3: verify & recover missing accounting records)
  if (
    trade.executionStatus === "confirmed" &&
    trade.txSignature === input.txSignature
  ) {
    if (
      trade.confirmationStatus !== "confirmed" ||
      (trade.reconciliationStatus !== "reconciled" &&
        trade.reconciliationStatus !== "mismatch")
    ) {
      return {
        ok: false,
        error:
          "Trade record is marked confirmed without a valid reconciliation state.",
      };
    }

    const ledgerFinder = db.query.platformFeeLedger?.findFirst;
    const activityFinder = db.query.platformActivity?.findFirst;
    if (
      typeof ledgerFinder !== "function" ||
      typeof activityFinder !== "function"
    ) {
      return {
        ok: false,
        error:
          "Ledger and activity query stores are unavailable for replay verification.",
      };
    }

    const existingLedger = await ledgerFinder({
      where: eq(platformFeeLedger.solanaExecutionId, trade.id),
    });
    const existingActivity = await activityFinder({
      where: eq(platformActivity.id, `activity_trade_${trade.id}`),
    });

    const needLedger =
      !isDevnetTrade &&
      trade.reconciliationStatus === "reconciled" &&
      !existingLedger;
    const needActivity = !existingActivity;

    if (!needLedger && !needActivity) {
      return { ok: true, data: serializeTradeRecord(trade) };
    }

    let verifiedFeeRaw = trade.onChainFeeDelta ?? null;
    if (needLedger) {
      let validStoredFee = false;
      if (verifiedFeeRaw && /^[1-9]\d*$/.test(verifiedFeeRaw)) {
        if (BigInt(verifiedFeeRaw) >= BigInt(trade.hafnirFeeAmount)) {
          validStoredFee = true;
        }
      }

      if (!validStoredFee) {
        const connection = new Connection(
          getSolanaTradingRpcUrl(tradeNetwork),
          "confirmed",
        );
        let onChainTx;
        try {
          onChainTx = await connection.getTransaction(trade.txSignature, {
            commitment: "confirmed",
            maxSupportedTransactionVersion: MAX_SUPPORTED_TRANSACTION_VERSION,
          });
        } catch {
          return {
            ok: false,
            retryable: true,
            error:
              "Confirmed trade is missing verified fee ledger data and RPC recovery failed.",
          };
        }
        if (!onChainTx || onChainTx.meta?.err) {
          return {
            ok: false,
            retryable: true,
            error:
              "Confirmed trade is missing verified fee ledger data and could not be verified on-chain.",
          };
        }
        const identity = verifySolanaOnChainTxIdentity({ onChainTx, trade });
        if (!identity.ok) {
          return {
            ok: false,
            error:
              "Confirmed trade failed on-chain identity verification during ledger recovery.",
          };
        }
        const isPumpFunRecovery = trade.venue === "pumpfun";
        const isMeteoraDbcRecovery = trade.venue === "meteora_dbc";
        const isMeteoraDammV2Recovery = trade.venue === "meteora_damm_v2";
        const recoveryIxOk = isPumpFunRecovery
          ? verifyPumpFunExecutionInstruction({
              onChainTx,
              accountKeys: identity.accountKeys,
            })
          : isMeteoraDbcRecovery
            ? verifyMeteoraDbcExecutionInstruction({
                onChainTx,
                accountKeys: identity.accountKeys,
              })
            : isMeteoraDammV2Recovery
              ? verifyMeteoraDammV2ExecutionInstruction({
                  onChainTx,
                  accountKeys: identity.accountKeys,
                })
              : verifyJupiterExecutionInstruction({
                  onChainTx,
                  accountKeys: identity.accountKeys,
                });
        if (!recoveryIxOk) {
          return {
            ok: false,
            error:
              "Confirmed trade failed execution instruction verification during ledger recovery.",
          };
        }
        const recoveredFeeMint = trade.feeMint ?? WSOL_MINT;
        const recoveryFlow =
          isPumpFunRecovery || isMeteoraDbcRecovery
            ? reconcilePumpFunSolFeeFlow({
                onChainTx,
                accountKeys: identity.accountKeys,
                feeRecipient: trade.feeRecipient,
                expectedFeeAmount: BigInt(trade.hafnirFeeAmount),
              })
            : isMeteoraDammV2Recovery
              ? reconcileMeteoraDammV2PoolFeeFlow({
                  onChainTx,
                  accountKeys: identity.accountKeys,
                  userWallet: trade.userWallet,
                  tokenMint: trade.tokenMint,
                  direction: trade.direction as "buy" | "sell",
                })
              : reconcileSolanaFeeAccountFlow({
                  onChainTx,
                  accountKeys: identity.accountKeys,
                  feeAccount: trade.feeAccount,
                  feeRecipient: trade.feeRecipient,
                  feeMint: recoveredFeeMint,
                  expectedFeeAmount: BigInt(trade.hafnirFeeAmount),
                });
        if (!recoveryFlow.reconciled) {
          return {
            ok: false,
            error:
              recoveryFlow.reason ??
              "Confirmed trade does not have a verifiable collected platform fee for ledger recovery.",
          };
        }
        verifiedFeeRaw = recoveryFlow.feeDelta.toString();
      }
    }

    const recoveryFeeMint = trade.feeMint ?? WSOL_MINT;
    const recoveryFeeSymbol =
      trade.feeAsset || (recoveryFeeMint === WSOL_MINT ? "WSOL" : recoveryFeeMint);
    const recoveryFeeDecimals = recoveryFeeMint === WSOL_MINT ? 9 : 0;
    const feeStr = verifiedFeeRaw ?? "0";
    const valuation =
      needLedger &&
      recoveryFeeMint === WSOL_MINT &&
      /^[1-9]\d*$/.test(feeStr)
        ? await resolveFeeUsdValuation({
            feeAssetSymbol: "WSOL",
            feeAmountRaw: feeStr,
            feeAssetDecimals: 9,
          })
        : {
            usdValuationStatus: "unavailable" as const,
            feeAssetPriceUsd: null,
            feeUsdAmount: null,
            valuationSource: null,
            valuedAt: null,
          };

    const attribution = needLedger
      ? await resolveTrustedFeeAttribution({
          network: "solana",
          tokenAddress: trade.tokenMint,
          traderUserId: trade.userId,
          traderWallet: trade.userWallet,
        })
      : null;

    const ledgerValues =
      needLedger && attribution
        ? buildVerifiedFeeLedgerValues({
            network: "solana",
            chainId: null,
            productCategory:
              trade.venue === "pumpfun" || trade.venue === "meteora_dbc"
                ? "trench"
                : "spot",
            venue:
              trade.venue === "pumpfun"
                ? "pumpfun"
                : trade.venue === "meteora_dbc"
                  ? "meteora_dbc"
                  : trade.venue === "meteora_damm_v2"
                    ? "meteora_damm_v2"
                    : "jupiter",
            solanaExecutionId: trade.id,
            evmExecutionId: null,
            txReference: trade.txSignature,
            eventName:
              trade.venue === "pumpfun"
                ? "PumpFunPlatformFee"
                : trade.venue === "meteora_dbc"
                  ? "MeteoraDbcPlatformFee"
                  : trade.venue === "meteora_damm_v2"
                    ? "MeteoraDammV2PoolFee"
                    : "JupiterPlatformFee",
            eventLogIndex: null,
            tokenAddress: trade.tokenMint,
            direction: trade.direction as "buy" | "sell",
            feeAssetAddress: recoveryFeeMint,
            feeAssetSymbol: recoveryFeeSymbol,
            feeAssetDecimals: recoveryFeeDecimals,
            feeBps: trade.hafnirFeeBps,
            feeAmountRaw: feeStr,
            feeRecipient: trade.feeRecipient,
            feeAccount: trade.feeAccount,
            reconciliationStatus: "reconciled",
            confirmedAt: trade.confirmedAt ?? trade.createdAt,
            valuation,
            attribution,
            auditMetadata: { recoveredOnReplay: true },
          })
        : null;

    const activityValues = needActivity
      ? buildConfirmedTradeActivityValues({
          tradeId: trade.id,
          userId: trade.userId,
          network: "solana",
          direction: trade.direction as "buy" | "sell",
          tokenAddress: trade.tokenMint,
          txReference: trade.txSignature,
          feeAssetSymbol: recoveryFeeSymbol,
          feeAmountRaw: feeStr,
          reconciliationStatus:
            trade.reconciliationStatus === "reconciled"
              ? "reconciled"
              : "mismatch",
          valuation,
        })
      : null;

    const recoveryCond = {
      network: "solana" as const,
      executionId: trade.id,
      txReference: trade.txSignature,
    };
    const useCondSql = typeof (db as { execute?: unknown }).execute === "function";
    const queries: unknown[] = [];

    if (ledgerValues) {
      queries.push(
        useCondSql
          ? buildConditionalLedgerInsertQuery(db, ledgerValues, recoveryCond)
          : db
              .insert(platformFeeLedger)
              .values(ledgerValues)
              .onConflictDoNothing({ target: platformFeeLedger.idempotencyKey }),
      );
    }
    if (activityValues) {
      queries.push(
        useCondSql
          ? buildConditionalActivityInsertQuery(db, activityValues, recoveryCond)
          : db
              .insert(platformActivity)
              .values(activityValues)
              .onConflictDoNothing({ target: platformActivity.id }),
      );
    }

    if (queries.length > 0) {
      if (typeof (db as { batch?: unknown }).batch === "function") {
        await (
          db as unknown as { batch: (q: unknown[]) => Promise<unknown[]> }
        ).batch(queries);
      } else {
        for (const q of queries) {
          await q;
        }
      }
    }

    await recordTradeRewardsSafely({
      chainFamily: "solana",
      executionId: trade.id,
    });

    return { ok: true, data: serializeTradeRecord(trade) };
  }

  if (trade.executionStatus === "failed") {
    return {
      ok: false,
      error: "Trade has already been marked as failed.",
    };
  }

  if (trade.txSignature && trade.txSignature !== input.txSignature) {
    return {
      ok: false,
      error: "Trade record is already bound to a different transaction signature.",
    };
  }

  // Blocker 2: Require persisted swapMode, valid feeMint, feeRecipient, and feeAccount before confirmation
  if (trade.swapMode !== "ExactIn") {
    return {
      ok: false,
      error: `Trade record has missing or unsupported swapMode (${trade.swapMode ?? "null"}).`,
    };
  }
  if (!trade.feeMint) {
    return {
      ok: false,
      error: "Trade record is missing feeMint and cannot be reconciled.",
    };
  }
  try {
    new PublicKey(trade.feeMint);
    new PublicKey(trade.feeRecipient);
    new PublicKey(trade.feeAccount);
  } catch {
    return {
      ok: false,
      error: "Trade record has invalid Solana fee configuration addresses.",
    };
  }

  const connection = new Connection(
    getSolanaTradingRpcUrl(tradeNetwork),
    "confirmed",
  );
  let onChainTx;
  try {
    onChainTx = await connection.getTransaction(input.txSignature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: MAX_SUPPORTED_TRANSACTION_VERSION,
    });
  } catch (err) {
    return {
      ok: false,
      retryable: true,
      error: `Unable to query Solana RPC for signature ${input.txSignature}: ${
        err instanceof Error ? err.message : "RPC error"
      }`,
    };
  }

  if (!onChainTx) {
    return {
      ok: false,
      retryable: true,
      error:
        "Transaction not yet confirmed on-chain. Wait a moment and retry confirmation.",
    };
  }

  const identity = verifySolanaOnChainTxIdentity({ onChainTx, trade });
  if (!identity.ok) {
    return identity;
  }

  if (onChainTx.meta?.err) {
    const errMsg = classifyOnChainError(onChainTx.meta.err);
    await db
      .update(solanaTradeExecution)
      .set({
        txSignature: input.txSignature,
        executionStatus: "failed",
        confirmationStatus: "failed",
        reconciliationStatus: "failed",
        errorMessage: errMsg,
      })
      .where(
        and(
          eq(solanaTradeExecution.id, trade.id),
          inArray(solanaTradeExecution.executionStatus, [
            "prepared",
            "submitted",
          ]),
        ),
      );

    return { ok: false, error: errMsg };
  }

  const { txBlockTimeMs, accountKeys } = identity;
  const isPumpFun = trade.venue === "pumpfun";
  const isMeteoraDbc = trade.venue === "meteora_dbc";
  const isMeteoraDammV2 = trade.venue === "meteora_damm_v2";

  const ixVerified = isPumpFun
    ? verifyPumpFunExecutionInstruction({ onChainTx, accountKeys })
    : isMeteoraDbc
      ? verifyMeteoraDbcExecutionInstruction({ onChainTx, accountKeys })
      : isMeteoraDammV2
        ? verifyMeteoraDammV2ExecutionInstruction({ onChainTx, accountKeys })
        : verifyJupiterExecutionInstruction({ onChainTx, accountKeys });
  if (!ixVerified) {
    return {
      ok: false,
      error: isPumpFun
        ? "On-chain transaction does not contain a verified Pump.fun bonding-curve instruction."
        : isMeteoraDbc
          ? "On-chain transaction does not contain a verified Meteora DBC bonding-curve instruction."
          : isMeteoraDammV2
            ? "On-chain transaction does not contain a verified Meteora DAMM v2 swap instruction."
            : "On-chain transaction does not contain a verified Jupiter swap instruction.",
    };
  }

  const preBalances = onChainTx.meta?.preTokenBalances ?? [];
  const postBalances = onChainTx.meta?.postTokenBalances ?? [];

  let expectedFee = BigInt(trade.hafnirFeeAmount);
  let actualDbcTotalFeeBps = 125;
  let actualDbcPartnerFeeBps = 100;
  let actualDbcProtocolFeeBps = 25;
  let verifiedDbcConfigAddress: string | null = null;
  let verifiedDbcPoolAddress: string | null = null;

  const dbcReconcile = isMeteoraDbc
    ? reconcileMeteoraDbcPoolFeeFlow({
        onChainTx,
        accountKeys,
        userWallet: trade.userWallet,
        tokenMint: trade.tokenMint,
        direction: trade.direction as "buy" | "sell",
        expectedPartnerFeeAmount: expectedFee,
      })
    : null;

  if (isMeteoraDbc && dbcReconcile?.reconciled && dbcReconcile.grossSolAmount) {
    const swapAddrs = extractMeteoraDbcSwapAccounts({ onChainTx, accountKeys });
    verifiedDbcConfigAddress = swapAddrs.configAddress;
    verifiedDbcPoolAddress = swapAddrs.poolAddress;

    // Bind DBC swap pool to trusted server-side nativeTokenLaunch record when present
    const launchFinder = (
      db.query as unknown as {
        nativeTokenLaunch?: {
          findFirst?: (args: unknown) => Promise<{
            curveAddress?: string | null;
            poolAddress?: string | null;
          } | null>;
        };
      }
    )?.nativeTokenLaunch?.findFirst;
    if (typeof launchFinder === "function") {
      const launchRow = await launchFinder({
        where: and(
          eq(nativeTokenLaunch.network, tradeNetwork),
          eq(nativeTokenLaunch.tokenMintAddress, trade.tokenMint),
        ),
      }).catch(() => null);
      const expectedLaunchPool =
        launchRow?.curveAddress ?? launchRow?.poolAddress ?? null;
      if (
        expectedLaunchPool &&
        verifiedDbcPoolAddress !== expectedLaunchPool
      ) {
        return {
          ok: false,
          error: `On-chain DBC pool (${verifiedDbcPoolAddress ?? "missing"}) does not match expected launch pool (${expectedLaunchPool}).`,
        };
      }
    }

    if (swapAddrs.configAddress) {
      try {
        const cfgInfo = await connection.getAccountInfo(
          new PublicKey(swapAddrs.configAddress),
          "confirmed",
        );
        if (cfgInfo?.data) {
          const decodedCfg = decodeMeteoraDbcPoolConfigAccount(cfgInfo.data);
          if (decodedCfg?.discriminatorOk) {
            if (decodedCfg.cliffFeeNumerator === "10000000") {
              actualDbcTotalFeeBps = 100;
              actualDbcPartnerFeeBps = 80;
              actualDbcProtocolFeeBps = 20;
            } else if (decodedCfg.cliffFeeNumerator === "12500000") {
              actualDbcTotalFeeBps = 125;
              actualDbcPartnerFeeBps = 100;
              actualDbcProtocolFeeBps = 25;
            }
            const computedPartnerFee =
              (BigInt(dbcReconcile.grossSolAmount) *
                BigInt(actualDbcPartnerFeeBps)) /
              BigInt(10_000);
            if (computedPartnerFee > BigInt(0)) {
              expectedFee = computedPartnerFee;
              dbcReconcile.feeDelta = computedPartnerFee;
            }
          }
        }
      } catch {
        // Non-fatal: fall back to prepared trade expected fee if config lookup unavailable
      }
    }
  }
  const dammV2Reconcile = isMeteoraDammV2
    ? reconcileMeteoraDammV2PoolFeeFlow({
        onChainTx,
        accountKeys,
        userWallet: trade.userWallet,
        tokenMint: trade.tokenMint,
        direction: trade.direction as "buy" | "sell",
      })
    : null;
  const verifiedDammV2PoolAddress = isMeteoraDammV2
    ? extractMeteoraDammV2SwapAccounts({ onChainTx, accountKeys }).poolAddress
    : null;

  if (isMeteoraDammV2) {
    const expectedDammAddrs = await findMeteoraDammV2Addresses({
      tokenAMint: new PublicKey(trade.tokenMint),
      tokenBMint: new PublicKey(WSOL_MINT),
    });
    const expectedDammPool = expectedDammAddrs.pool.toBase58();
    if (verifiedDammV2PoolAddress !== expectedDammPool) {
      return {
        ok: false,
        error: `On-chain DAMM v2 pool (${verifiedDammV2PoolAddress ?? "missing"}) does not match expected graduated pool (${expectedDammPool}).`,
      };
    }

    const launchFinder = (
      db.query as unknown as {
        nativeTokenLaunch?: {
          findFirst?: (args: unknown) => Promise<{
            graduatedPoolAddress?: string | null;
          } | null>;
        };
      }
    )?.nativeTokenLaunch?.findFirst;
    if (typeof launchFinder === "function") {
      const launchRow = await launchFinder({
        where: and(
          eq(nativeTokenLaunch.network, tradeNetwork),
          eq(nativeTokenLaunch.tokenMintAddress, trade.tokenMint),
        ),
      }).catch(() => null);
      if (
        launchRow?.graduatedPoolAddress &&
        launchRow.graduatedPoolAddress !== expectedDammPool
      ) {
        return {
          ok: false,
          error: `Launch graduatedPoolAddress (${launchRow.graduatedPoolAddress}) does not match derived DAMM v2 pool (${expectedDammPool}).`,
        };
      }
    }
  }

  const feeFlow = isMeteoraDbc
    ? dbcReconcile!
    : isMeteoraDammV2
      ? dammV2Reconcile!
      : isPumpFun
        ? reconcilePumpFunSolFeeFlow({
            onChainTx,
            accountKeys,
            feeRecipient: trade.feeRecipient,
            expectedFeeAmount: expectedFee,
          })
        : reconcileSolanaFeeAccountFlow({
            onChainTx,
            accountKeys,
            feeAccount: trade.feeAccount,
            feeRecipient: trade.feeRecipient,
            feeMint: trade.feeMint,
            expectedFeeAmount: expectedFee,
          });
  const feeDelta = feeFlow.feeDelta;
  const reconciliationStatus = feeFlow.reconciled ? "reconciled" : "mismatch";

  const actualNotional = isMeteoraDbc
    ? dbcReconcile?.grossSolAmount
      ? {
          ok: true as const,
          grossSolAmount: dbcReconcile.grossSolAmount,
          withheldFeeAmount: "0",
        }
      : {
          ok: false as const,
          reason: dbcReconcile?.reason ?? "DBC notional extraction failed.",
        }
    : isMeteoraDammV2
      ? dammV2Reconcile?.grossSolAmount
        ? {
            ok: true as const,
            grossSolAmount: dammV2Reconcile.grossSolAmount,
            withheldFeeAmount: "0",
          }
        : {
            ok: false as const,
            reason:
              dammV2Reconcile?.reason ??
              "DAMM v2 notional extraction failed.",
          }
      : extractActualSolanaNotional({
        onChainTx,
        accountKeys,
        userWallet: trade.userWallet,
        tokenMint: trade.tokenMint,
        feeAccount: trade.feeAccount,
        direction: trade.direction as "buy" | "sell",
        feeDelta,
      });

  const confirmedAt = new Date(txBlockTimeMs);
  const feeAmountRaw = feeDelta.toString();
  const feeAccountIdx = accountKeys.indexOf(trade.feeAccount);
  const feeBalanceEntry = [...postBalances, ...preBalances].find(
    (b) => b.accountIndex === feeAccountIdx && b.mint === trade.feeMint,
  ) as TokenBalanceLike | undefined;
  const feeAssetSymbol =
    trade.feeAsset ||
    (trade.feeMint === WSOL_MINT ? "WSOL" : trade.feeMint);
  const feeAssetDecimals =
    typeof feeBalanceEntry?.uiTokenAmount?.decimals === "number"
      ? feeBalanceEntry.uiTokenAmount.decimals
      : trade.feeMint === WSOL_MINT
        ? 9
        : 0;

  const isProductionFeeNetwork =
    !isDevnetTrade && isProductionFeeLedgerEligibleNetwork(tradeNetwork);

  const [valuation, tradeValuation] =
    isProductionFeeNetwork &&
    reconciliationStatus === "reconciled" &&
    feeDelta > BigInt(0)
      ? await Promise.all([
          trade.feeMint === WSOL_MINT
            ? resolveFeeUsdValuation({
                feeAssetSymbol: "WSOL",
                feeAmountRaw,
                feeAssetDecimals: 9,
              })
            : Promise.resolve({
                usdValuationStatus: "unavailable" as const,
                feeAssetPriceUsd: null,
                feeUsdAmount: null,
                valuationSource: null,
                valuedAt: null,
              }),
          actualNotional.ok
            ? resolveTradeNotionalUsdValuation({
                assetSymbol: "WSOL",
                amountRaw: actualNotional.grossSolAmount,
                assetDecimals: 9,
                executedAt: confirmedAt,
              })
            : Promise.resolve({
                usdValuationStatus: "unavailable" as const,
                tradeUsdAmount: null,
                valuationSource: null,
                valuedAt: null,
              }),
        ])
      : [
          {
            usdValuationStatus: "unavailable" as const,
            feeAssetPriceUsd: null,
            feeUsdAmount: null,
            valuationSource: null,
            valuedAt: null,
          },
          {
            usdValuationStatus: "unavailable" as const,
            tradeUsdAmount: null,
            valuationSource: null,
            valuedAt: null,
          },
        ];

  const attribution = isProductionFeeNetwork
    ? await resolveTrustedFeeAttribution({
        network: "solana",
        tokenAddress: trade.tokenMint,
        traderUserId: trade.userId,
        traderWallet: trade.userWallet,
      })
    : {
        traderUserId: trade.userId,
        traderWallet: trade.userWallet,
        creatorUserId: null,
        creatorWallet: null,
        referrerUserId: null,
        attributionStatus: "unavailable" as const,
      };

  // platform_fee_ledger enforces network IN ('solana', 'robinhood'); Devnet DBC partner fees
  // accrue on-chain in virtualPool.partnerQuoteFee and are tracked via dbc_revenue_claim.
  const ledgerValues = isDevnetTrade
    ? null
    : buildVerifiedFeeLedgerValues({
        network: "solana",
        chainId: null,
        productCategory: isPumpFun || isMeteoraDbc ? "trench" : "spot",
        venue: isPumpFun
          ? "pumpfun"
          : isMeteoraDbc
            ? "meteora_dbc"
            : isMeteoraDammV2
              ? "meteora_damm_v2"
              : "jupiter",
        solanaExecutionId: trade.id,
        evmExecutionId: null,
        txReference: input.txSignature,
        eventName: isPumpFun
          ? "PumpFunPlatformFee"
          : isMeteoraDbc
            ? "MeteoraDbcPartnerFeeAccrual"
            : isMeteoraDammV2
              ? "MeteoraDammV2PoolFee"
              : "JupiterPlatformFee",
        eventLogIndex: null,
        tokenAddress: trade.tokenMint,
        direction: trade.direction as "buy" | "sell",
        feeAssetAddress: trade.feeMint,
        feeAssetSymbol,
        feeAssetDecimals,
        feeBps: isMeteoraDbc ? actualDbcPartnerFeeBps : trade.hafnirFeeBps,
        feeAmountRaw,
        feeRecipient: trade.feeRecipient,
        feeAccount: trade.feeAccount,
        reconciliationStatus,
        confirmedAt,
        valuation,
        attribution,
        auditMetadata: {
          expectedFeeAmount: expectedFee.toString(),
          onChainFeeDelta: feeAmountRaw,
          feeBalanceEvidencePresent: feeFlow.hasBalanceEvidence,
          feeReconciliationReason: feeFlow.reason,
          quotedGrossSolAmount: trade.grossSolAmount,
          verifiedGrossSolAmount: actualNotional.ok
            ? actualNotional.grossSolAmount
            : null,
          token2022WithheldFeeAmount: actualNotional.ok
            ? actualNotional.withheldFeeAmount
            : null,
          notionalVerificationReason: actualNotional.ok
            ? null
            : actualNotional.reason,
          ...(isMeteoraDbc
            ? {
                feeModel: `dbc_${actualDbcTotalFeeBps}bps_total`,
                hafnirPartnerFeeBps: actualDbcPartnerFeeBps,
                meteoraProtocolFeeBps: actualDbcProtocolFeeBps,
                additionalPlatformFeeBps: 0,
                verifiedDbcConfigAddress,
                verifiedDbcPoolAddress,
                collectionMechanism: "on_chain_dbc_virtual_pool_accrual",
              }
            : {}),
        },
      });

  const activityValues = isDevnetTrade
    ? {
        id: `activity_trade_${trade.id}`,
        userId: trade.userId,
        category: "trading",
        eventType: PLATFORM_ACTIVITY_EVENTS.SOLANA_SWAP_CONFIRMED,
        title: `Solana Devnet ${trade.direction === "buy" ? "Buy" : "Sell"} Confirmed`,
        detail: `Confirmed Devnet ${trade.direction} for ${trade.tokenMint} (${input.txSignature.slice(0, 12)}…)`,
        metadata: JSON.stringify({
          tradeId: trade.id,
          network: "solana-devnet",
          productCategory: "trench",
          venue: trade.venue,
          direction: trade.direction,
          tokenAddress: trade.tokenMint,
          txReference: input.txSignature,
          feeAssetSymbol,
          feeAmountRaw,
          ...(isMeteoraDbc
            ? {
                dbcTotalFeeBps: actualDbcTotalFeeBps,
                dbcHafnirFeeBps: actualDbcPartnerFeeBps,
                dbcMeteoraFeeBps: actualDbcProtocolFeeBps,
                verifiedDbcConfigAddress,
                verifiedDbcPoolAddress,
              }
            : {}),
          ...(isMeteoraDammV2
            ? {
                verifiedDammV2PoolAddress,
                dammV2PoolFeeBps: 25,
                additionalPlatformFeeBps: 0,
              }
            : {}),
          reconciliationStatus,
          status: "confirmed",
          isFeeGenerating: false,
        }),
      }
    : buildConfirmedTradeActivityValues({
        tradeId: trade.id,
        userId: trade.userId,
        network: "solana",
        direction: trade.direction as "buy" | "sell",
        tokenAddress: trade.tokenMint,
        txReference: input.txSignature,
        feeAssetSymbol,
        feeAmountRaw,
        reconciliationStatus,
        valuation,
      });

  // H3: Atomic state transition from prepared/submitted -> confirmed + ledger + activity
  let updatedRows: Array<typeof solanaTradeExecution.$inferSelect>;
  try {
    const updateTradeQuery = db
      .update(solanaTradeExecution)
      .set({
        txSignature: input.txSignature,
        executionStatus: "confirmed",
        confirmationStatus: "confirmed",
        reconciliationStatus,
        onChainFeeDelta: feeAmountRaw,
        grossSolAmount: actualNotional.ok
          ? actualNotional.grossSolAmount
          : trade.grossSolAmount,
        usdValuationStatus: tradeValuation.usdValuationStatus,
        tradeUsdAmount: tradeValuation.tradeUsdAmount,
        valuationSource: tradeValuation.valuationSource,
        valuedAt: tradeValuation.valuedAt,
        errorMessage:
          reconciliationStatus === "mismatch"
            ? (feeFlow.reason ??
              `On-chain fee delta (${feeAmountRaw}) did not match expected fee (${expectedFee.toString()}).`)
            : null,
        confirmedAt,
      })
      .where(
        and(
          eq(solanaTradeExecution.id, trade.id),
          inArray(solanaTradeExecution.executionStatus, [
            "prepared",
            "submitted",
          ]),
          or(
            isNull(solanaTradeExecution.txSignature),
            eq(solanaTradeExecution.txSignature, input.txSignature),
          ),
        ),
      )
      .returning();

    const execCond = {
      network: "solana" as const,
      executionId: trade.id,
      txReference: input.txSignature,
    };
    const useConditionalSql =
      typeof (db as { execute?: unknown }).execute === "function";

    const insertActivityQuery = useConditionalSql
      ? buildConditionalActivityInsertQuery(db, activityValues, execCond)
      : db
          .insert(platformActivity)
          .values(activityValues)
          .onConflictDoNothing({ target: platformActivity.id });

    const insertLedgerQuery = ledgerValues
      ? useConditionalSql
        ? buildConditionalLedgerInsertQuery(db, ledgerValues, execCond)
        : db
            .insert(platformFeeLedger)
            .values(ledgerValues)
            .onConflictDoNothing({ target: platformFeeLedger.idempotencyKey })
      : null;

    if (typeof (db as { batch?: unknown }).batch === "function") {
      const batchQueries = insertLedgerQuery
        ? [updateTradeQuery, insertLedgerQuery, insertActivityQuery]
        : [updateTradeQuery, insertActivityQuery];
      const batchRes = await (
        db as unknown as { batch: (q: unknown[]) => Promise<unknown[]> }
      ).batch(batchQueries);
      updatedRows = (batchRes[0] ?? []) as Array<
        typeof solanaTradeExecution.$inferSelect
      >;
    } else {
      updatedRows = await updateTradeQuery;
      if (updatedRows.length > 0) {
        if (insertLedgerQuery) await insertLedgerQuery;
        await insertActivityQuery;
      }
    }
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === "23505") {
      return {
        ok: false,
        error:
          "Transaction signature is already bound to another trade execution.",
      };
    }
    throw err;
  }

  if (updatedRows.length === 0) {
    const reread = await db.query.solanaTradeExecution.findFirst({
      where: eq(solanaTradeExecution.id, trade.id),
    });
    if (
      reread &&
      reread.executionStatus === "confirmed" &&
      reread.txSignature === input.txSignature
    ) {
      if (isTradeEligibleForPostTradeEffects(reread)) {
        try {
          const effectRes = await processConfirmedTradeEffects({
            chainFamily: "solana",
            executionId: reread.id,
            userId: reread.userId,
            network: reread.network,
            tokenAddress: reread.tokenMint,
            productCategory: reread.productCategory,
            tradeUsdAmount: reread.tradeUsdAmount,
            confirmedAt: reread.confirmedAt ?? new Date(),
          });
          if (!effectRes.completed && effectRes.status !== "lease_busy") {
            console.error(
              "[HAFNIR UnifiedActivity] Incomplete Solana post-trade effects on re-confirm:",
              {
                executionKey: effectRes.executionKey,
                status: effectRes.status,
                failedStages: effectRes.failedStages,
              },
            );
          }
        } catch (err) {
          console.error(
            "[HAFNIR UnifiedActivity] Solana post-trade recovery error on re-confirm:",
            err,
          );
        }
      }
      return { ok: true, data: serializeTradeRecord(reread) };
    }
    return {
      ok: false,
      error:
        "Trade execution state changed concurrently and could not be confirmed.",
    };
  }

  const confirmed = updatedRows[0]!;
  if (isTradeEligibleForPostTradeEffects(confirmed)) {
    try {
      const effectRes = await processConfirmedTradeEffects({
        chainFamily: "solana",
        executionId: confirmed.id,
        userId: confirmed.userId,
        network: confirmed.network,
        tokenAddress: confirmed.tokenMint,
        productCategory: confirmed.productCategory,
        tradeUsdAmount: confirmed.tradeUsdAmount,
        confirmedAt: confirmed.confirmedAt ?? new Date(),
      });
      if (!effectRes.completed && effectRes.status !== "lease_busy") {
        console.error(
          "[HAFNIR UnifiedActivity] Incomplete Solana post-trade effects (recoverable):",
          {
            executionKey: effectRes.executionKey,
            status: effectRes.status,
            completedStages: effectRes.completedStages,
            failedStages: effectRes.failedStages,
          },
        );
      }
    } catch (err) {
      console.error(
        "[HAFNIR UnifiedActivity] Solana post-trade processing error (recoverable):",
        err,
      );
    }
  } else {
    console.error(
      "[HAFNIR UnifiedActivity] Skipped Solana post-trade effects: trade not reconciled:",
      {
        executionKey: `solana:${confirmed.id}`,
        confirmationStatus: confirmed.confirmationStatus,
        reconciliationStatus: confirmed.reconciliationStatus,
        reason:
          confirmed.errorMessage ??
          "Trade failed fee reconciliation and is ineligible for downstream effects.",
      },
    );
  }

  return { ok: true, data: serializeTradeRecord(confirmed) };
}

/**
 * Atomically marks a prepared/submitted trade as failed.
 * If a broadcast `txSignature` is present (in the request or persisted on the trade),
 * requires on-chain RPC verification proving the transaction actually failed execution;
 * preserves a recoverable state for pending/missing/RPC-timeout transactions and never
 * overwrites an already confirmed or on-chain successful transaction.
 */
export async function markSolanaTradeFailed(
  userId: string,
  input: FailTradeRequest,
): Promise<{ ok: true } | { ok: false; retryable?: boolean; error: string }> {
  const authz = await requireNotSuspended(userId);
  if (!authz.ok) {
    return { ok: false, error: authz.error };
  }

  const db = getDb();
  const trade = await db.query.solanaTradeExecution.findFirst({
    where: eq(solanaTradeExecution.id, input.tradeId),
  });

  if (!trade) {
    return { ok: false, error: "Trade execution record not found." };
  }
  if (trade.userId !== userId) {
    return { ok: false, error: "Forbidden: trade belongs to another user." };
  }
  const tradeNetwork = parseStrictSolanaExecutionNetwork(trade.network);
  if (!tradeNetwork) {
    return {
      ok: false,
      error: `Unsupported or missing Solana execution network: "${String(trade.network ?? "")}".`,
    };
  }
  if (input.network && input.network !== tradeNetwork) {
    return {
      ok: false,
      error: `Network mismatch: execution belongs to ${tradeNetwork}, not ${input.network}.`,
    };
  }
  const isDevnetTrade = tradeNetwork === "solana-devnet";
  if (trade.executionStatus === "confirmed") {
    return {
      ok: false,
      error: "Cannot mark an already confirmed trade as failed.",
    };
  }

  const requestedSignature = input.txSignature?.trim() || null;
  const existingSignature = trade.txSignature?.trim() || null;

  if (
    existingSignature &&
    requestedSignature &&
    existingSignature !== requestedSignature
  ) {
    return {
      ok: false,
      error: "Trade record is already bound to a different transaction signature.",
    };
  }

  // Idempotent replay handling for duplicate failure requests
  if (trade.executionStatus === "failed") {
    return { ok: true };
  }

  const candidateSignature = requestedSignature ?? existingSignature;
  let errorMessage = input.reason;

  if (candidateSignature) {
    const connection = new Connection(
      getSolanaTradingRpcUrl(tradeNetwork),
      "confirmed",
    );
    let onChainTx: Awaited<ReturnType<Connection["getTransaction"]>>;
    try {
      onChainTx = await connection.getTransaction(candidateSignature, {
        commitment: "confirmed",
        maxSupportedTransactionVersion: MAX_SUPPORTED_TRANSACTION_VERSION,
      });
    } catch (err) {
      return {
        ok: false,
        retryable: true,
        error: `Unable to verify Solana transaction on-chain: ${
          err instanceof Error ? err.message : "RPC error"
        }`,
      };
    }

    if (!onChainTx) {
      return {
        ok: false,
        retryable: true,
        error:
          "Broadcast transaction is still pending or not yet confirmed on-chain and cannot be marked as failed.",
      };
    }

    const identity = verifySolanaOnChainTxIdentity({ onChainTx, trade });
    if (!identity.ok) {
      return identity;
    }

    if (!onChainTx.meta || onChainTx.meta.err === null) {
      return {
        ok: false,
        error:
          "Broadcast transaction succeeded on-chain and cannot be marked as failed. Confirm the trade instead.",
      };
    }

    errorMessage = classifyOnChainError(onChainTx.meta.err);
  }

  const updated = await db
    .update(solanaTradeExecution)
    .set({
      txSignature: candidateSignature ?? trade.txSignature,
      executionStatus: "failed",
      confirmationStatus: "failed",
      reconciliationStatus: "failed",
      errorMessage,
    })
    .where(
      and(
        eq(solanaTradeExecution.id, trade.id),
        inArray(solanaTradeExecution.executionStatus, [
          "prepared",
          "submitted",
        ]),
      ),
    )
    .returning({ id: solanaTradeExecution.id });

  if (updated.length === 0) {
    const reread = await db.query.solanaTradeExecution.findFirst({
      where: eq(solanaTradeExecution.id, trade.id),
    });
    if (
      reread &&
      reread.executionStatus === "failed" &&
      (!candidateSignature ||
        !reread.txSignature ||
        reread.txSignature === candidateSignature)
    ) {
      return { ok: true };
    }
    return {
      ok: false,
      error:
        "Cannot mark trade as failed because it was already confirmed or finalized.",
    };
  }

  await recordIdempotentPlatformActivity({
    id: `activity_trade_${trade.id}_failed`,
    userId,
    category: "trading",
    eventType: PLATFORM_ACTIVITY_EVENTS.SOLANA_SWAP_FAILED,
    title: `${isDevnetTrade ? "Solana Devnet" : "Solana"} ${trade.direction === "buy" ? "Buy" : "Sell"} Failed`,
    detail: errorMessage,
    metadata: {
      tradeId: trade.id,
      network: tradeNetwork,
      productCategory: isDevnetTrade ? "trench" : "spot",
      direction: trade.direction,
      tokenAddress: trade.tokenMint,
      txReference: candidateSignature ?? trade.txSignature ?? null,
      status: "failed",
      isFeeGenerating: false,
    },
  });

  return { ok: true };
}
