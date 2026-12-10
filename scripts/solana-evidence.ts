import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import bs58 from "bs58";

export const EVIDENCE_SCHEMA_VERSION = "tier0-solana-evidence/1.0";
export const EVIDENCE_VERIFIER_VERSION = "1.0.0";
export const MAX_SUPPORTED_TRANSACTION_VERSION = 1;
export const SOLANA_MAINNET_GENESIS_HASH =
  "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

export const KNOWN_PROGRAM_IDS: Record<string, string> = {
  "11111111111111111111111111111111": "System Program",
  TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: "SPL Token",
  TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb: "Token-2022",
  ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL: "Associated Token Program",
  ComputeBudget111111111111111111111111111111: "Compute Budget",
  JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: "Jupiter v6",
};

export const WSOL_MINT = "So11111111111111111111111111111111111111112";

const ALLOWED_PUBLIC_MAINNET_HOSTS = new Set([
  "api.mainnet-beta.solana.com",
  "solana-rpc.publicnode.com",
  "rpc.ankr.com",
  "solana.drpc.org",
  "solana-mainnet.rpc.extrnode.com",
]);

const FORBIDDEN_ENV_EXACT = new Set([
  "DATABASE_URL",
  "BETTER_AUTH_SECRET",
  "GOOGLE_CLIENT_SECRET",
  "RESEND_API_KEY",
  "ALCHEMY_API_KEY",
  "COINGECKO_API_KEY",
  "JUPITER_API_KEY",
  "SOLANA_PRIVATE_KEY",
  "WALLET_PRIVATE_KEY",
  "PRIVATE_KEY",
  "SECRET_KEY",
  "MNEMONIC",
  "SEED_PHRASE",
  "SIGNER_KEY",
]);

const FORBIDDEN_ENV_PATTERN =
  /(PRIVATE_KEY|SECRET_KEY|SEED_PHRASE|MNEMONIC|SIGNER_KEY|KEYPAIR|SOLANA_SECRET)/i;

export type EvidenceSide = "buy" | "sell" | "unknown";

export interface RpcCompiledInstruction {
  programIdIndex: number;
  accounts: number[];
  data: string;
}

export interface RpcInnerInstructionGroup {
  index: number;
  instructions: Array<RpcCompiledInstruction & { stackHeight?: number }>;
}

export interface RpcTokenBalance {
  accountIndex: number;
  mint: string;
  owner?: string;
  programId?: string;
  uiTokenAmount?: {
    amount?: string;
    decimals?: number;
    uiAmountString?: string;
  };
}

export interface RpcAddressTableLookup {
  accountKey: string;
  writableIndexes: number[];
  readonlyIndexes: number[];
}

export interface RpcV1TransactionConfig {
  computeUnitLimit?: number | null;
  priorityFee?: number | null;
  heapSize?: number | null;
  loadedAccountsDataSizeLimit?: number | null;
}

export interface RpcGetTransactionResult {
  slot?: number;
  blockTime?: number | null;
  version?: "legacy" | number;
  transaction?: {
    message?: {
      header?: {
        numRequiredSignatures?: number;
        numReadonlySignedAccounts?: number;
        numReadonlyUnsignedAccounts?: number;
      };
      accountKeys?: Array<string | { pubkey: string }>;
      instructions?: RpcCompiledInstruction[];
      addressTableLookups?: RpcAddressTableLookup[];
      transactionConfig?: RpcV1TransactionConfig | null;
    };
    signatures?: string[];
  };
  meta?: {
    err?: unknown;
    fee?: number;
    computeUnitsConsumed?: number | null;
    costUnits?: number | null;
    preBalances?: number[];
    postBalances?: number[];
    preTokenBalances?: RpcTokenBalance[] | null;
    postTokenBalances?: RpcTokenBalance[] | null;
    innerInstructions?: RpcInnerInstructionGroup[] | null;
    loadedAddresses?: {
      writable?: string[];
      readonly?: string[];
    } | null;
    logMessages?: string[] | null;
  } | null;
}

export interface RawEvidenceRecord {
  schemaVersion: string;
  verifierVersion: string;
  retrievedAt: string;
  rpcEndpoint: string;
  cluster: "mainnet-beta";
  genesisHash: string;
  signature: string;
  side: EvidenceSide;
  commitment: "confirmed";
  slot: number | null;
  rawRpcResponse: RpcGetTransactionResult;
}

export interface ResolvedAccountEntry {
  index: number;
  pubkey: string;
  source: "static" | "lut_writable" | "lut_readonly";
  isSigner: boolean;
  isWritable: boolean;
}

export interface DecodedInstructionInfo {
  kind: string;
  details: Record<string, string | number | boolean | null>;
}

export interface SummarizedInnerInstruction {
  stackHeight: number | null;
  programId: string;
  programLabel: string;
  accounts: string[];
  dataBase58: string;
  decoded: DecodedInstructionInfo | null;
}

export interface SummarizedInstruction {
  index: number;
  programId: string;
  programLabel: string;
  accounts: string[];
  dataBase58: string;
  decoded: DecodedInstructionInfo | null;
  innerInstructions: SummarizedInnerInstruction[];
}

export interface SolBalanceChange {
  accountIndex: number;
  pubkey: string;
  preLamports: string;
  postLamports: string;
  deltaLamports: string;
}

export interface TokenBalanceChange {
  accountIndex: number;
  pubkey: string | null;
  mint: string;
  owner: string | null;
  decimals: number | null;
  preAmount: string;
  postAmount: string;
  deltaAmount: string;
}

export interface V1TransactionConfigSummary {
  computeUnitLimit?: number | null;
  priorityFee?: number | null;
  priorityFeeUnit: "lamports";
  heapSize?: number | null;
  loadedAccountsDataSizeLimit?: number | null;
  unknownFields?: Record<string, unknown>;
}

export interface EvidenceSummary {
  schemaVersion: string;
  verifierVersion: string;
  rawSha256: string;
  retrievedAt: string;
  rpcEndpoint: string;
  cluster: "mainnet-beta";
  genesisHash: string;
  signature: string;
  side: EvidenceSide;
  slot: number | null;
  blockTimeUnix: number | null;
  blockTimeIso: string | null;
  version: "legacy" | number | "unavailable";
  commitment: "confirmed";
  status: "success" | "failed" | "unknown";
  err: unknown;
  networkFeeLamports: number | null;
  computeUnitsConsumed?: number | null;
  costUnits?: number | null;
  transactionConfig?: V1TransactionConfigSummary | null;
  accountKeys: {
    staticCount: number;
    loadedWritableCount: number;
    loadedReadonlyCount: number;
    addressTableLookups: RpcAddressTableLookup[];
    resolved: ResolvedAccountEntry[];
  };
  instructions: SummarizedInstruction[];
  balanceChanges: {
    solChanges: SolBalanceChange[];
    tokenChanges: TokenBalanceChange[];
    wsolActivity: {
      wsolBalanceChanges: TokenBalanceChange[];
      syncNativeCount: number;
      closeAccountCount: number;
    };
    ataActivity: {
      createCount: number;
      closeCount: number;
    };
    observedTransferCandidates: Array<{
      source: string;
      destination: string;
      amount: string;
      asset: "SOL" | "SPL";
      mint: string | null;
      stackHeight: number | null;
      topLevelIndex: number;
    }>;
  };
  warnings: string[];
}

export function checkSafeEnvironment(
  env: Record<string, string | undefined> = process.env,
): { ok: true } | { ok: false; reason: string } {
  if (
    env.NODE_ENV?.trim().toLowerCase() === "production" ||
    env.VERCEL_ENV?.trim().toLowerCase() === "production" ||
    env.HAFNIR_ENV?.trim().toLowerCase() === "production"
  ) {
    return {
      ok: false,
      reason: "Refusing to run in a production environment.",
    };
  }

  if (
    env.SOLANA_TRADING_ENABLED?.trim().toLowerCase() === "true" ||
    env.ROBINHOOD_TRADING_ENABLED?.trim().toLowerCase() === "true"
  ) {
    return {
      ok: false,
      reason:
        "Refusing to run while live trading feature flags are enabled.",
    };
  }

  for (const [key, value] of Object.entries(env)) {
    if (!value || !value.trim()) continue;
    if (FORBIDDEN_ENV_EXACT.has(key) || FORBIDDEN_ENV_PATTERN.test(key)) {
      return {
        ok: false,
        reason: `Refusing to run because sensitive/production environment variable '${key}' is set.`,
      };
    }
  }

  return { ok: true };
}

export function validateMainnetRpcEndpoint(
  rawUrl: string | undefined,
):
  | { ok: true; rpcUrl: string; sanitizedEndpoint: string }
  | { ok: false; reason: string } {
  const trimmed = rawUrl?.trim();
  if (!trimmed) {
    return {
      ok: false,
      reason:
        "Explicit public Solana mainnet RPC URL is required (--rpc <url> or EVIDENCE_SOLANA_RPC_URL). Automatic RPC discovery is disabled.",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "Invalid RPC URL format." };
  }

  if (parsed.protocol !== "https:") {
    return {
      ok: false,
      reason: "RPC endpoint must use https:// (ws/wss/http are rejected).",
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      reason: "RPC URL must not contain embedded credentials.",
    };
  }

  if (parsed.search && parsed.search.length > 0) {
    return {
      ok: false,
      reason:
        "RPC URL must not contain query parameters or API keys.",
    };
  }

  const hostLower = parsed.hostname.toLowerCase();
  const fullLower = trimmed.toLowerCase();

  if (
    fullLower.includes("devnet") ||
    fullLower.includes("testnet") ||
    fullLower.includes("localnet") ||
    hostLower === "localhost" ||
    hostLower === "127.0.0.1" ||
    hostLower === "::1"
  ) {
    return {
      ok: false,
      reason: `Unsupported cluster or local RPC endpoint '${hostLower}'. Only public Solana mainnet-beta endpoints are allowed.`,
    };
  }

  if (!ALLOWED_PUBLIC_MAINNET_HOSTS.has(hostLower)) {
    return {
      ok: false,
      reason: `RPC host '${hostLower}' is not in the explicit public Solana mainnet-beta allowlist.`,
    };
  }

  if (hostLower === "rpc.ankr.com" && parsed.pathname !== "/solana") {
    return {
      ok: false,
      reason:
        "Only credential-free public /solana path is allowed for rpc.ankr.com.",
    };
  }

  const sanitizedEndpoint = `${parsed.origin}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  return { ok: true, rpcUrl: sanitizedEndpoint, sanitizedEndpoint };
}

export function isValidSolanaSignature(sig: string): boolean {
  const trimmed = sig.trim();
  if (!trimmed || trimmed.length < 64 || trimmed.length > 100) return false;
  try {
    return bs58.decode(trimmed).length === 64;
  } catch {
    return false;
  }
}

export function computeSha256Hex(content: string | Uint8Array): string {
  return crypto.createHash("sha256").update(content).digest("hex");
}

function readU64LE(bytes: Uint8Array, offset: number): bigint {
  let out = BigInt(0);
  for (let i = 0; i < 8; i++) {
    out |= BigInt(bytes[offset + i] ?? 0) << BigInt(i * 8);
  }
  return out;
}

function decodeBase58Safe(data: string): Uint8Array | null {
  try {
    return bs58.decode(data);
  } catch {
    return null;
  }
}

function decodeInstruction(
  programId: string,
  accounts: string[],
  dataBase58: string,
): DecodedInstructionInfo | null {
  const bytes = decodeBase58Safe(dataBase58);
  if (!bytes || bytes.length === 0) return null;

  // System Program Transfer (u32 LE opcode 2 + u64 LE lamports)
  if (programId === "11111111111111111111111111111111") {
    if (bytes.length >= 12 && bytes[0] === 2 && bytes[1] === 0 && bytes[2] === 0 && bytes[3] === 0) {
      return {
        kind: "system_transfer",
        details: {
          source: accounts[0] ?? null,
          destination: accounts[1] ?? null,
          lamports: readU64LE(bytes, 4).toString(),
        },
      };
    }
    return null;
  }

  // Associated Token Program
  if (programId === "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL") {
    const op = bytes[0];
    if (op === 0 || op === 1) {
      return {
        kind: op === 0 ? "ata_create" : "ata_create_idempotent",
        details: {
          payer: accounts[0] ?? null,
          ata: accounts[1] ?? null,
          owner: accounts[2] ?? null,
          mint: accounts[3] ?? null,
        },
      };
    }
    return null;
  }

  // SPL Token / Token-2022
  if (
    programId === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" ||
    programId === "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
  ) {
    const op = bytes[0];
    if (op === 3 && bytes.length === 9 && accounts.length >= 3) {
      return {
        kind: "spl_transfer",
        details: {
          source: accounts[0] ?? null,
          destination: accounts[1] ?? null,
          authority: accounts[2] ?? null,
          amount: readU64LE(bytes, 1).toString(),
        },
      };
    }
    if (op === 12 && bytes.length === 10 && accounts.length >= 4) {
      return {
        kind: "spl_transfer_checked",
        details: {
          source: accounts[0] ?? null,
          mint: accounts[1] ?? null,
          destination: accounts[2] ?? null,
          authority: accounts[3] ?? null,
          amount: readU64LE(bytes, 1).toString(),
          decimals: bytes[9] ?? null,
        },
      };
    }
    if (op === 9 && bytes.length === 1 && accounts.length >= 3) {
      return {
        kind: "spl_close_account",
        details: {
          account: accounts[0] ?? null,
          destination: accounts[1] ?? null,
          authority: accounts[2] ?? null,
        },
      };
    }
    if (op === 17 && bytes.length === 1 && accounts.length >= 1) {
      return {
        kind: "spl_sync_native",
        details: {
          account: accounts[0] ?? null,
        },
      };
    }
    if ((op === 1 || op === 18) && accounts.length >= 2) {
      return {
        kind: "spl_initialize_account",
        details: {
          account: accounts[0] ?? null,
          mint: accounts[1] ?? null,
        },
      };
    }
    return null;
  }

  // Jupiter v6 discriminator (first 8 bytes hex)
  if (programId === "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4") {
    const discHex = Buffer.from(bytes.slice(0, Math.min(8, bytes.length))).toString("hex");
    return {
      kind: "jupiter_v6_instruction",
      details: {
        discriminatorHex: discHex,
        dataLength: bytes.length,
      },
    };
  }

  return null;
}

export function summarizeSolanaTransaction(params: {
  rawRecord: RawEvidenceRecord;
  rawSha256: string;
}): EvidenceSummary {
  const { rawRecord, rawSha256 } = params;
  const tx = rawRecord.rawRpcResponse;
  const warnings: string[] = [];

  const msg = tx.transaction?.message;
  if (!msg) {
    warnings.push("Missing transaction.message in RPC response.");
  }

  const meta = tx.meta;
  if (!meta) {
    warnings.push(
      "Missing transaction.meta in RPC response; balance changes, fees, and inner instructions are unavailable.",
    );
  }

  if (tx.blockTime === null || tx.blockTime === undefined) {
    warnings.push("Missing blockTime in RPC response.");
  }

  const rawStaticKeys = (msg?.accountKeys ?? []).map((k) =>
    typeof k === "string" ? k : k.pubkey,
  );
  const loadedWritable = meta?.loadedAddresses?.writable ?? [];
  const loadedReadonly = meta?.loadedAddresses?.readonly ?? [];
  const addressTableLookups = msg?.addressTableLookups ?? [];

  if (
    addressTableLookups.length > 0 &&
    loadedWritable.length === 0 &&
    loadedReadonly.length === 0
  ) {
    warnings.push(
      "Transaction contains addressTableLookups but meta.loadedAddresses is empty or missing; resolved LUT accounts may be incomplete.",
    );
  }

  const header = msg?.header;
  const numReqSig = header?.numRequiredSignatures ?? 0;
  const numRoSigned = header?.numReadonlySignedAccounts ?? 0;
  const numRoUnsigned = header?.numReadonlyUnsignedAccounts ?? 0;
  if (!header) {
    warnings.push("Missing message.header; signer/writable flags cannot be fully determined.");
  }

  const resolvedAccounts: ResolvedAccountEntry[] = [];
  for (let i = 0; i < rawStaticKeys.length; i++) {
    const isSigner = i < numReqSig;
    const isWritable = isSigner
      ? i < numReqSig - numRoSigned
      : i < rawStaticKeys.length - numRoUnsigned;
    resolvedAccounts.push({
      index: i,
      pubkey: rawStaticKeys[i]!,
      source: "static",
      isSigner,
      isWritable,
    });
  }
  for (const key of loadedWritable) {
    resolvedAccounts.push({
      index: resolvedAccounts.length,
      pubkey: key,
      source: "lut_writable",
      isSigner: false,
      isWritable: true,
    });
  }
  for (const key of loadedReadonly) {
    resolvedAccounts.push({
      index: resolvedAccounts.length,
      pubkey: key,
      source: "lut_readonly",
      isSigner: false,
      isWritable: false,
    });
  }

  const resolveKey = (idx: number): string => {
    const entry = resolvedAccounts[idx];
    if (!entry) {
      warnings.push(
        `Instruction references unresolved account index ${idx} (resolved account count: ${resolvedAccounts.length}).`,
      );
      return `UNRESOLVED_INDEX_${idx}`;
    }
    return entry.pubkey;
  };

  const innerMap = new Map<
    number,
    Array<RpcCompiledInstruction & { stackHeight?: number }>
  >();
  for (const group of meta?.innerInstructions ?? []) {
    innerMap.set(group.index, group.instructions ?? []);
  }

  let syncNativeCount = 0;
  let closeAccountCount = 0;
  let ataCreateCount = 0;
  const observedTransferCandidates: EvidenceSummary["balanceChanges"]["observedTransferCandidates"] =
    [];

  const instructions: SummarizedInstruction[] = (msg?.instructions ?? []).map(
    (ix, idx) => {
      const programId = resolveKey(ix.programIdIndex);
      const programLabel = KNOWN_PROGRAM_IDS[programId] ?? "Unknown";
      const accounts = (ix.accounts ?? []).map(resolveKey);
      const decoded = decodeInstruction(programId, accounts, ix.data);

      if (decoded?.kind === "spl_sync_native") syncNativeCount += 1;
      if (decoded?.kind === "spl_close_account") closeAccountCount += 1;
      if (
        decoded?.kind === "ata_create" ||
        decoded?.kind === "ata_create_idempotent"
      ) {
        ataCreateCount += 1;
      }

      if (decoded?.kind === "system_transfer") {
        observedTransferCandidates.push({
          source: String(decoded.details.source ?? ""),
          destination: String(decoded.details.destination ?? ""),
          amount: String(decoded.details.lamports ?? "0"),
          asset: "SOL",
          mint: null,
          stackHeight: 1,
          topLevelIndex: idx,
        });
      } else if (
        decoded?.kind === "spl_transfer" ||
        decoded?.kind === "spl_transfer_checked"
      ) {
        observedTransferCandidates.push({
          source: String(decoded.details.source ?? ""),
          destination: String(decoded.details.destination ?? ""),
          amount: String(decoded.details.amount ?? "0"),
          asset: "SPL",
          mint: decoded.details.mint ? String(decoded.details.mint) : null,
          stackHeight: 1,
          topLevelIndex: idx,
        });
      }

      const rawInners = innerMap.get(idx) ?? [];
      const innerInstructions: SummarizedInnerInstruction[] = rawInners.map(
        (inner) => {
          const innerProgId = resolveKey(inner.programIdIndex);
          const innerProgLabel = KNOWN_PROGRAM_IDS[innerProgId] ?? "Unknown";
          const innerAccounts = (inner.accounts ?? []).map(resolveKey);
          const innerDecoded = decodeInstruction(
            innerProgId,
            innerAccounts,
            inner.data,
          );
          const stackHeight =
            typeof inner.stackHeight === "number" ? inner.stackHeight : null;
          if (stackHeight === null) {
            warnings.push(
              `Inner instruction under top-level index ${idx} is missing stackHeight.`,
            );
          }

          if (innerDecoded?.kind === "spl_sync_native") syncNativeCount += 1;
          if (innerDecoded?.kind === "spl_close_account") closeAccountCount += 1;
          if (
            innerDecoded?.kind === "ata_create" ||
            innerDecoded?.kind === "ata_create_idempotent"
          ) {
            ataCreateCount += 1;
          }

          if (innerDecoded?.kind === "system_transfer") {
            observedTransferCandidates.push({
              source: String(innerDecoded.details.source ?? ""),
              destination: String(innerDecoded.details.destination ?? ""),
              amount: String(innerDecoded.details.lamports ?? "0"),
              asset: "SOL",
              mint: null,
              stackHeight,
              topLevelIndex: idx,
            });
          } else if (
            innerDecoded?.kind === "spl_transfer" ||
            innerDecoded?.kind === "spl_transfer_checked"
          ) {
            observedTransferCandidates.push({
              source: String(innerDecoded.details.source ?? ""),
              destination: String(innerDecoded.details.destination ?? ""),
              amount: String(innerDecoded.details.amount ?? "0"),
              asset: "SPL",
              mint: innerDecoded.details.mint
                ? String(innerDecoded.details.mint)
                : null,
              stackHeight,
              topLevelIndex: idx,
            });
          }

          return {
            stackHeight,
            programId: innerProgId,
            programLabel: innerProgLabel,
            accounts: innerAccounts,
            dataBase58: inner.data,
            decoded: innerDecoded,
          };
        },
      );

      return {
        index: idx,
        programId,
        programLabel,
        accounts,
        dataBase58: ix.data,
        decoded,
        innerInstructions,
      };
    },
  );

  // SOL balance changes
  const solChanges: SolBalanceChange[] = [];
  const preBals = meta?.preBalances ?? [];
  const postBals = meta?.postBalances ?? [];
  if (meta && (preBals.length === 0 || postBals.length === 0)) {
    warnings.push("Missing preBalances or postBalances in transaction.meta.");
  }
  const balLen = Math.min(preBals.length, postBals.length);
  for (let i = 0; i < balLen; i++) {
    const pre = BigInt(preBals[i] ?? 0);
    const post = BigInt(postBals[i] ?? 0);
    const delta = post - pre;
    if (delta !== BigInt(0)) {
      solChanges.push({
        accountIndex: i,
        pubkey: resolveKey(i),
        preLamports: pre.toString(),
        postLamports: post.toString(),
        deltaLamports: delta.toString(),
      });
    }
  }

  // Token balance changes
  const preTok = meta?.preTokenBalances ?? null;
  const postTok = meta?.postTokenBalances ?? null;
  if (meta && (preTok === null || postTok === null)) {
    warnings.push(
      "preTokenBalances or postTokenBalances is null/unavailable in transaction.meta.",
    );
  }

  const tokenMap = new Map<
    string,
    {
      accountIndex: number;
      mint: string;
      owner: string | null;
      decimals: number | null;
      pre: bigint;
      post: bigint;
    }
  >();

  for (const b of preTok ?? []) {
    const key = `${b.accountIndex}:${b.mint}`;
    tokenMap.set(key, {
      accountIndex: b.accountIndex,
      mint: b.mint,
      owner: b.owner ?? null,
      decimals: b.uiTokenAmount?.decimals ?? null,
      pre: BigInt(b.uiTokenAmount?.amount ?? "0"),
      post: BigInt(0),
    });
  }
  for (const b of postTok ?? []) {
    const key = `${b.accountIndex}:${b.mint}`;
    const existing = tokenMap.get(key);
    if (existing) {
      existing.post = BigInt(b.uiTokenAmount?.amount ?? "0");
      existing.owner = existing.owner ?? b.owner ?? null;
      existing.decimals =
        existing.decimals ?? b.uiTokenAmount?.decimals ?? null;
    } else {
      tokenMap.set(key, {
        accountIndex: b.accountIndex,
        mint: b.mint,
        owner: b.owner ?? null,
        decimals: b.uiTokenAmount?.decimals ?? null,
        pre: BigInt(0),
        post: BigInt(b.uiTokenAmount?.amount ?? "0"),
      });
    }
  }

  const tokenChanges: TokenBalanceChange[] = [];
  for (const entry of tokenMap.values()) {
    const delta = entry.post - entry.pre;
    tokenChanges.push({
      accountIndex: entry.accountIndex,
      pubkey: resolvedAccounts[entry.accountIndex]?.pubkey ?? null,
      mint: entry.mint,
      owner: entry.owner,
      decimals: entry.decimals,
      preAmount: entry.pre.toString(),
      postAmount: entry.post.toString(),
      deltaAmount: delta.toString(),
    });
  }

  const wsolBalanceChanges = tokenChanges.filter((t) => t.mint === WSOL_MINT);

  const status: EvidenceSummary["status"] = !meta
    ? "unknown"
    : meta.err === null || meta.err === undefined
      ? "success"
      : "failed";

  let transactionConfig: V1TransactionConfigSummary | null | undefined =
    undefined;
  if (tx.version === 1) {
    if (msg && Object.prototype.hasOwnProperty.call(msg, "transactionConfig")) {
      const rawCfg = msg.transactionConfig;
      if (rawCfg === null) {
        transactionConfig = null;
        warnings.push("Transaction version 1 has explicit null message.transactionConfig.");
      } else if (rawCfg && typeof rawCfg === "object") {
        const cfgSummary: V1TransactionConfigSummary = {
          priorityFeeUnit: "lamports",
        };
        const cfgKeys = new Set([
          "computeUnitLimit",
          "priorityFee",
          "heapSize",
          "loadedAccountsDataSizeLimit",
        ]);
        const unknownFields: Record<string, unknown> = {};
        for (const k of Object.keys(rawCfg)) {
          const val = (rawCfg as Record<string, unknown>)[k];
          if (cfgKeys.has(k)) {
            if (typeof val === "number" || val === null) {
              (cfgSummary as unknown as Record<string, unknown>)[k] = val;
            } else if (val !== undefined) {
              warnings.push(
                `Unexpected non-numeric value for v1 transactionConfig.${k}.`,
              );
            }
          } else if (val !== undefined) {
            unknownFields[k] = val;
            warnings.push(
              `Transaction version 1 contains unknown message.transactionConfig field '${k}'.`,
            );
          }
        }
        if (Object.keys(unknownFields).length > 0) {
          cfgSummary.unknownFields = unknownFields;
        }
        transactionConfig = cfgSummary;
      } else {
        warnings.push("Transaction version 1 has missing or invalid message.transactionConfig.");
      }
    } else {
      warnings.push("Transaction version 1 is missing message.transactionConfig.");
    }
  }

  const summaryOut: EvidenceSummary = {
    schemaVersion: rawRecord.schemaVersion,
    verifierVersion: rawRecord.verifierVersion,
    rawSha256,
    retrievedAt: rawRecord.retrievedAt,
    rpcEndpoint: rawRecord.rpcEndpoint,
    cluster: rawRecord.cluster,
    genesisHash: rawRecord.genesisHash,
    signature: rawRecord.signature,
    side: rawRecord.side,
    slot: rawRecord.slot,
    blockTimeUnix: tx.blockTime ?? null,
    blockTimeIso:
      typeof tx.blockTime === "number"
        ? new Date(tx.blockTime * 1000).toISOString()
        : null,
    version:
      tx.version === "legacy" || typeof tx.version === "number"
        ? tx.version
        : "unavailable",
    commitment: rawRecord.commitment,
    status,
    err: meta?.err ?? null,
    networkFeeLamports: typeof meta?.fee === "number" ? meta.fee : null,
    accountKeys: {
      staticCount: rawStaticKeys.length,
      loadedWritableCount: loadedWritable.length,
      loadedReadonlyCount: loadedReadonly.length,
      addressTableLookups,
      resolved: resolvedAccounts,
    },
    instructions,
    balanceChanges: {
      solChanges,
      tokenChanges,
      wsolActivity: {
        wsolBalanceChanges,
        syncNativeCount,
        closeAccountCount,
      },
      ataActivity: {
        createCount: ataCreateCount,
        closeCount: closeAccountCount,
      },
      observedTransferCandidates,
    },
    warnings: Array.from(new Set(warnings)),
  };

  if (
    meta &&
    Object.prototype.hasOwnProperty.call(meta, "computeUnitsConsumed") &&
    (typeof meta.computeUnitsConsumed === "number" ||
      meta.computeUnitsConsumed === null)
  ) {
    summaryOut.computeUnitsConsumed = meta.computeUnitsConsumed;
  }

  if (
    meta &&
    Object.prototype.hasOwnProperty.call(meta, "costUnits") &&
    (typeof meta.costUnits === "number" || meta.costUnits === null)
  ) {
    summaryOut.costUnits = meta.costUnits;
  }

  if (tx.version === 1 && transactionConfig !== undefined) {
    summaryOut.transactionConfig = transactionConfig;
  }

  return summaryOut;
}

async function rpcPost<T>(
  rpcUrl: string,
  method: string,
  params: unknown[],
  fetchImpl: typeof fetch,
): Promise<T> {
  const res = await fetchImpl(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    redirect: "error",
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params,
    }),
  });

  if (
    res.redirected ||
    res.type === "opaqueredirect" ||
    (res.status >= 300 && res.status < 400)
  ) {
    throw new Error(
      `RPC redirect rejected (${res.status}): automatic redirects are disabled.`,
    );
  }

  if (!res.ok) {
    throw new Error(`RPC HTTP error ${res.status}`);
  }

  const json = (await res.json()) as {
    result?: T;
    error?: { code?: number; message?: string };
  };

  if (json.error) {
    throw new Error(
      `RPC error ${json.error.code ?? ""}: ${json.error.message ?? "Unknown RPC error"}`,
    );
  }

  return json.result as T;
}

export async function retrieveSolanaEvidence(params: {
  signature: string;
  side: EvidenceSide;
  rpcUrl: string;
  outDir: string;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
  now?: Date;
}): Promise<
  | {
      ok: true;
      rawPath: string;
      sha256Path: string;
      summaryPath: string;
      rawSha256: string;
      summary: EvidenceSummary;
    }
  | { ok: false; reason: string }
> {
  const envCheck = checkSafeEnvironment(params.env);
  if (!envCheck.ok) return envCheck;

  const rpcCheck = validateMainnetRpcEndpoint(params.rpcUrl);
  if (!rpcCheck.ok) return rpcCheck;

  if (!isValidSolanaSignature(params.signature)) {
    return {
      ok: false,
      reason: "Invalid Solana transaction signature (expected base58 64-byte signature).",
    };
  }

  const fetchImpl = params.fetchImpl ?? fetch;

  let genesisHash: string;
  try {
    genesisHash = await rpcPost<string>(
      rpcCheck.rpcUrl,
      "getGenesisHash",
      [],
      fetchImpl,
    );
  } catch (err) {
    return {
      ok: false,
      reason: `Failed to verify RPC genesis hash: ${err instanceof Error ? err.message : "RPC error"}`,
    };
  }

  if (genesisHash !== SOLANA_MAINNET_GENESIS_HASH) {
    return {
      ok: false,
      reason: `RPC genesis hash '${genesisHash}' does not match Solana mainnet-beta (${SOLANA_MAINNET_GENESIS_HASH}).`,
    };
  }

  let txResult: RpcGetTransactionResult | null;
  try {
    txResult = await rpcPost<RpcGetTransactionResult | null>(
      rpcCheck.rpcUrl,
      "getTransaction",
      [
        params.signature.trim(),
        {
          encoding: "json",
          commitment: "confirmed",
          maxSupportedTransactionVersion: MAX_SUPPORTED_TRANSACTION_VERSION,
        },
      ],
      fetchImpl,
    );
  } catch (err) {
    return {
      ok: false,
      reason: `Failed to fetch transaction: ${err instanceof Error ? err.message : "RPC error"}`,
    };
  }

  if (!txResult) {
    return {
      ok: false,
      reason: `Transaction '${params.signature.trim()}' was not found on Solana mainnet-beta (confirmed).`,
    };
  }

  if (
    txResult.version !== undefined &&
    txResult.version !== "legacy" &&
    (typeof txResult.version !== "number" ||
      !Number.isInteger(txResult.version) ||
      txResult.version < 0 ||
      txResult.version > MAX_SUPPORTED_TRANSACTION_VERSION)
  ) {
    return {
      ok: false,
      reason: `Unsupported Solana transaction version '${String(txResult.version)}' (max supported: ${MAX_SUPPORTED_TRANSACTION_VERSION}).`,
    };
  }

  if (
    !txResult.transaction ||
    typeof txResult.transaction !== "object" ||
    !txResult.transaction.message ||
    !Array.isArray(txResult.transaction.message.accountKeys) ||
    !Array.isArray(txResult.transaction.message.instructions)
  ) {
    return {
      ok: false,
      reason:
        "Unsupported or incomplete RPC transaction structure: expected JSON transaction.message with accountKeys and instructions arrays.",
    };
  }

  const sideDir = path.join(params.outDir, params.side);
  fs.mkdirSync(sideDir, { recursive: true });

  const sig = params.signature.trim();
  const rawPath = path.join(sideDir, `${sig}.raw.json`);
  const sha256Path = path.join(sideDir, `${sig}.sha256`);

  let rawRecord: RawEvidenceRecord;
  let rawSha256: string;
  let summaryPath: string;

  if (fs.existsSync(rawPath)) {
    // Immutable raw evidence: never overwrite existing raw evidence; derive a new timestamped summary
    const existingBytes = fs.readFileSync(rawPath, "utf8");
    rawSha256 = computeSha256Hex(existingBytes);
    rawRecord = JSON.parse(existingBytes) as RawEvidenceRecord;
    const stamp = (params.now ?? new Date())
      .toISOString()
      .replace(/[:.]/g, "-");
    summaryPath = path.join(sideDir, `${sig}.summary.${stamp}.json`);
  } else {
    rawRecord = {
      schemaVersion: EVIDENCE_SCHEMA_VERSION,
      verifierVersion: EVIDENCE_VERIFIER_VERSION,
      retrievedAt: (params.now ?? new Date()).toISOString(),
      rpcEndpoint: rpcCheck.sanitizedEndpoint,
      cluster: "mainnet-beta",
      genesisHash,
      signature: sig,
      side: params.side,
      commitment: "confirmed",
      slot: typeof txResult.slot === "number" ? txResult.slot : null,
      rawRpcResponse: txResult,
    };
    const rawJson = `${JSON.stringify(rawRecord, null, 2)}\n`;
    rawSha256 = computeSha256Hex(rawJson);
    fs.writeFileSync(rawPath, rawJson, "utf8");
    fs.writeFileSync(sha256Path, `${rawSha256}  ${sig}.raw.json\n`, "utf8");
    summaryPath = path.join(sideDir, `${sig}.summary.json`);
  }

  const summary = summarizeSolanaTransaction({ rawRecord, rawSha256 });
  fs.writeFileSync(
    summaryPath,
    `${JSON.stringify(summary, null, 2)}\n`,
    "utf8",
  );

  return {
    ok: true,
    rawPath,
    sha256Path,
    summaryPath,
    rawSha256,
    summary,
  };
}

export function parseCliArgs(argv: string[]): {
  rpcUrl: string | undefined;
  outDir: string;
  targets: Array<{ signature: string; side: EvidenceSide }>;
} {
  let rpcUrl = process.env.EVIDENCE_SOLANA_RPC_URL;
  let outDir = path.join(process.cwd(), ".evidence", "solana");
  const targets: Array<{ signature: string; side: EvidenceSide }> = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--rpc" && argv[i + 1]) {
      rpcUrl = argv[++i];
    } else if (arg === "--out" && argv[i + 1]) {
      outDir = path.resolve(argv[++i]!);
    } else if (arg === "--buy" && argv[i + 1]) {
      targets.push({ signature: argv[++i]!, side: "buy" });
    } else if (arg === "--sell" && argv[i + 1]) {
      targets.push({ signature: argv[++i]!, side: "sell" });
    } else if (arg === "--sig" && argv[i + 1]) {
      targets.push({ signature: argv[++i]!, side: "unknown" });
    }
  }

  return { rpcUrl, outDir, targets };
}

async function main(): Promise<void> {
  const { rpcUrl, outDir, targets } = parseCliArgs(process.argv.slice(2));
  if (targets.length === 0) {
    console.error(
      "Usage: node scripts/solana-evidence.ts --rpc <mainnet-https-url> [--buy <sig>] [--sell <sig>] [--sig <sig>] [--out <dir>]",
    );
    process.exitCode = 1;
    return;
  }

  for (const target of targets) {
    const res = await retrieveSolanaEvidence({
      signature: target.signature,
      side: target.side,
      rpcUrl: rpcUrl ?? "",
      outDir,
    });
    if (!res.ok) {
      console.error(`[ERROR] (${target.side}) ${res.reason}`);
      process.exitCode = 1;
      return;
    }
    console.log(
      JSON.stringify(
        {
          status: "ok",
          side: target.side,
          signature: res.summary.signature,
          slot: res.summary.slot,
          rawSha256: res.rawSha256,
          warnings: res.summary.warnings,
          rawPath: res.rawPath,
          summaryPath: res.summaryPath,
        },
        null,
        2,
      ),
    );
  }
}

const isDirectRun =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  void main();
}
