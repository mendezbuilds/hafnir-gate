import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { z } from "zod";
import { PUMP_FUN_PROGRAM_ID } from "@/lib/market-engine";
import {
  normalizedWebhookEventSchema,
  type NormalizedWebhookEvent,
} from "./external-discovery";

const PUMP_FUN_PROGRAM_ADDRESS = PUMP_FUN_PROGRAM_ID.toBase58();
const PUMP_SWAP_PROGRAM_ADDRESS = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";
const RAYDIUM_AMM_PROGRAM_ADDRESS = "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8";
const WSOL_MINT = "So11111111111111111111111111111111111111112";

/** Anchor discriminator for Pump.fun `global:create` instruction: sha256("global:create")[0..8] */
const PUMP_FUN_CREATE_DISCRIMINATOR = Uint8Array.from([
  0x18, 0x1e, 0xc8, 0x28, 0x05, 0x1c, 0x07, 0x77,
]);

/** Anchor discriminator for Pump.fun `global:create_v2` instruction: sha256("global:create_v2")[0..8] */
const PUMP_FUN_CREATE_V2_DISCRIMINATOR = Uint8Array.from([
  0xd6, 0x90, 0x4c, 0xec, 0x5f, 0x8b, 0x31, 0xb4,
]);

/** Anchor discriminator for Pump.fun `global:buy` instruction: sha256("global:buy")[0..8] */
export const PUMP_FUN_BUY_DISCRIMINATOR = Uint8Array.from([
  0x66, 0x06, 0x3d, 0x12, 0x01, 0xda, 0xeb, 0xea,
]);

/** Anchor discriminator for Pump.fun `global:sell` instruction: sha256("global:sell")[0..8] */
export const PUMP_FUN_SELL_DISCRIMINATOR = Uint8Array.from([
  0x33, 0xe6, 0x85, 0xa4, 0x01, 0x7f, 0x83, 0xad,
]);

/** Anchor discriminator for Pump.fun `global:migrate` instruction: sha256("global:migrate")[0..8] */
export const PUMP_FUN_MIGRATE_DISCRIMINATOR = Uint8Array.from([
  0x9b, 0xea, 0xe7, 0x92, 0xec, 0x9e, 0xa2, 0x1e,
]);

/** Anchor discriminator for Pump.fun `global:withdraw` instruction: sha256("global:withdraw")[0..8] */
export const PUMP_FUN_WITHDRAW_DISCRIMINATOR = Uint8Array.from([
  0xb7, 0x12, 0x46, 0x9c, 0x94, 0x6d, 0xa1, 0x22,
]);

/** Anchor discriminator for PumpSwap `global:create_pool` instruction: sha256("global:create_pool")[0..8] */
export const PUMP_SWAP_CREATE_POOL_DISCRIMINATOR = Uint8Array.from([
  0xe9, 0x92, 0xd1, 0x8e, 0xcf, 0x68, 0x40, 0xbc,
]);

const METADATA_FETCH_TIMEOUT_MS = 2_500;
const MAX_METADATA_BYTES = 1_048_576; // 1 MB
const MAX_METADATA_REDIRECTS = 3;
const MAX_NAME_LENGTH = 120;
const MAX_SYMBOL_LENGTH = 32;
const MAX_URI_LENGTH = 512;

const ALLOWED_JSON_CONTENT_TYPES = new Set([
  "application/json",
  "application/ld+json",
  "text/json",
  // Explicit compatibility exception: IPFS/Arweave gateways occasionally serve JSON metadata as text/plain.
  "text/plain",
]);

const heliusTokenTransferSchema = z
  .object({
    fromTokenAccount: z.string().nullish(),
    toTokenAccount: z.string().nullish(),
    fromUserAccount: z.string().nullish(),
    toUserAccount: z.string().nullish(),
    tokenAmount: z.number().nullish(),
    mint: z.string().nullish(),
    tokenStandard: z.string().nullish(),
  })
  .passthrough();

const heliusTokenBalanceChangeSchema = z
  .object({
    userAccount: z.string().nullish(),
    tokenAccount: z.string().nullish(),
    mint: z.string().nullish(),
    rawTokenAmount: z
      .object({
        tokenAmount: z.string().nullish(),
        decimals: z.number().int().min(0).max(36).nullish(),
      })
      .passthrough()
      .nullish(),
  })
  .passthrough();

const heliusAccountDataSchema = z
  .object({
    account: z.string().min(1),
    nativeBalanceChange: z.number().nullish(),
    tokenBalanceChanges: z.array(heliusTokenBalanceChangeSchema).nullish(),
  })
  .passthrough();

const heliusInnerInstructionSchema = z
  .object({
    accounts: z.array(z.string()).nullish(),
    data: z.string().nullish(),
    programId: z.string().min(1),
  })
  .passthrough();

const heliusInstructionSchema = z
  .object({
    accounts: z.array(z.string()).nullish(),
    data: z.string().nullish(),
    programId: z.string().min(1),
    innerInstructions: z.array(heliusInnerInstructionSchema).nullish(),
  })
  .passthrough();

const heliusPumpEventDataSchema = z
  .object({
    programId: z.string().nullish(),
    name: z.string().nullish(),
    symbol: z.string().nullish(),
    uri: z.string().nullish(),
    mint: z.string().nullish(),
    bondingCurve: z.string().nullish(),
    user: z.string().nullish(),
  })
  .passthrough();

export const heliusEnhancedTransactionSchema = z
  .object({
    signature: z.string().trim().min(8).max(160),
    type: z.string().trim().min(1).max(64),
    source: z.string().trim().max(64).nullish(),
    timestamp: z.number().int().positive(),
    slot: z.number().int().nonnegative().nullish(),
    fee: z.number().nonnegative().nullish(),
    feePayer: z.string().nullish(),
    description: z.string().nullish(),
    transactionError: z.unknown().nullish(),
    tokenTransfers: z.array(heliusTokenTransferSchema).nullish(),
    accountData: z.array(heliusAccountDataSchema).nullish(),
    instructions: z.array(heliusInstructionSchema).nullish(),
    events: z.record(z.string(), z.unknown()).nullish(),
  })
  .passthrough();

export type HeliusEnhancedTransaction = z.infer<
  typeof heliusEnhancedTransactionSchema
>;

const heliusRawInstructionSchema = z
  .object({
    programId: z.string().nullish(),
    programIdIndex: z.number().int().nonnegative().nullish(),
    accounts: z.array(z.unknown()).nullish(),
    data: z.string().nullish(),
  })
  .passthrough();

export const heliusRawTransactionSchema = z
  .object({
    blockTime: z.number().int().positive().nullish(),
    slot: z.number().int().nonnegative().nullish(),
    meta: z
      .object({
        err: z.unknown().nullish(),
        innerInstructions: z
          .array(
            z
              .object({
                index: z.number().int().nonnegative().nullish(),
                instructions: z.array(heliusRawInstructionSchema).nullish(),
              })
              .passthrough(),
          )
          .nullish(),
        loadedAddresses: z
          .object({
            writable: z.array(z.string()).nullish(),
            readonly: z.array(z.string()).nullish(),
          })
          .passthrough()
          .nullish(),
        postTokenBalances: z
          .array(
            z
              .object({
                mint: z.string().nullish(),
                uiTokenAmount: z
                  .object({
                    decimals: z.number().int().min(0).max(36).nullish(),
                  })
                  .passthrough()
                  .nullish(),
              })
              .passthrough(),
          )
          .nullish(),
      })
      .passthrough()
      .nullish(),
    transaction: z
      .object({
        signatures: z.array(z.string().trim().min(8).max(160)).min(1),
        message: z
          .object({
            accountKeys: z.array(z.unknown()).min(1),
            instructions: z.array(heliusRawInstructionSchema).nullish(),
          })
          .passthrough(),
      })
      .passthrough(),
  })
  .passthrough();

export type HeliusRawTransaction = z.infer<typeof heliusRawTransactionSchema>;

export type WebhookLogLevel = "info" | "warn" | "error";

export function logWebhookEvent(
  level: WebhookLogLevel,
  event: string,
  details: Record<string, unknown>,
): void {
  const payload = JSON.stringify({ event, ...details });
  if (level === "error") {
    console.error("[HAFNIR Webhook]", payload);
  } else if (level === "warn") {
    console.warn("[HAFNIR Webhook]", payload);
  } else {
    console.info("[HAFNIR Webhook]", payload);
  }
}

export interface NormalizedTradeEvent {
  eventId: string;
  txSignature: string;
  mint: string;
  side: "buy" | "sell";
  solAmount: number | null;
  tokenAmount: number | null;
  timestampMs: number;
}

export type HeliusAdaptationResult =
  | {
      kind: "normalized";
      event: NormalizedWebhookEvent;
      sourceFormat: "normalized" | "helius_enhanced" | "helius_raw";
      enrichmentFailed?: boolean;
    }
  | {
      kind: "trade";
      event: NormalizedTradeEvent;
      sourceFormat: "normalized" | "helius_enhanced";
    }
  | {
      kind: "ignored";
      reason: string;
      signature?: string;
      heliusType?: string;
      heliusSource?: string | null;
    }
  | {
      kind: "invalid";
      reason: string;
      signature?: string;
    };

function isValidSolanaPublicKey(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    new PublicKey(value.trim());
    return true;
  } catch {
    return false;
  }
}

function matchesDiscriminator(decoded: Uint8Array, expected: Uint8Array): boolean {
  if (decoded.length < expected.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (decoded[i] !== expected[i]) return false;
  }
  return true;
}

function getPumpFunCreateInstructionKind(
  dataBase58: string | null | undefined,
): "create" | "create_v2" | null {
  if (!dataBase58) return null;
  try {
    const decoded = bs58.decode(dataBase58.trim());
    if (matchesDiscriminator(decoded, PUMP_FUN_CREATE_DISCRIMINATOR)) {
      return "create";
    }
    if (matchesDiscriminator(decoded, PUMP_FUN_CREATE_V2_DISCRIMINATOR)) {
      return "create_v2";
    }
    return null;
  } catch {
    return null;
  }
}

function hasPumpFunCreateDiscriminator(dataBase58: string | null | undefined): boolean {
  return getPumpFunCreateInstructionKind(dataBase58) !== null;
}

function matchesBase58Discriminator(
  dataBase58: string | null | undefined,
  discriminators: Uint8Array[],
): boolean {
  if (!dataBase58) return false;
  try {
    const decoded = bs58.decode(dataBase58.trim());
    return discriminators.some((disc) => matchesDiscriminator(decoded, disc));
  } catch {
    return false;
  }
}

interface DetectedGraduationInfo {
  dexId: "pumpswap" | "raydium";
  poolAddress: string | null;
  mintHint: string | null;
}

function detectPumpFunGraduationFromEnhancedTx(
  tx: HeliusEnhancedTransaction,
): DetectedGraduationInfo | null {
  if (tx.transactionError !== undefined && tx.transactionError !== null) {
    return null;
  }
  const allIxs: Array<{ programId: string; data?: string | null; accounts?: string[] | null }> = [];
  for (const ix of tx.instructions ?? []) {
    allIxs.push(ix);
    for (const inner of ix.innerInstructions ?? []) {
      allIxs.push(inner);
    }
  }

  const pumpSwapCreateIx = allIxs.find(
    (ix) =>
      ix.programId === PUMP_SWAP_PROGRAM_ADDRESS &&
      (ix.accounts?.length ?? 0) >= 10 &&
      matchesBase58Discriminator(ix.data, [PUMP_SWAP_CREATE_POOL_DISCRIMINATOR]),
  );
  const pumpMigrateIx = allIxs.find(
    (ix) =>
      ix.programId === PUMP_FUN_PROGRAM_ADDRESS &&
      matchesBase58Discriminator(ix.data, [
        PUMP_FUN_MIGRATE_DISCRIMINATOR,
        PUMP_FUN_WITHDRAW_DISCRIMINATOR,
      ]),
  );
  const raydiumInitIx = allIxs.find(
    (ix) => ix.programId === RAYDIUM_AMM_PROGRAM_ADDRESS,
  );
  const pumpSwapAnyIx = allIxs.find(
    (ix) =>
      ix.programId === PUMP_SWAP_PROGRAM_ADDRESS &&
      (ix.accounts?.length ?? 0) >= 10,
  );
  const pumpFunAnyIx = allIxs.find(
    (ix) =>
      ix.programId === PUMP_FUN_PROGRAM_ADDRESS &&
      (ix.accounts?.length ?? 0) >= 4 &&
      !matchesBase58Discriminator(ix.data, [
        PUMP_FUN_CREATE_DISCRIMINATOR,
        PUMP_FUN_CREATE_V2_DISCRIMINATOR,
        PUMP_FUN_BUY_DISCRIMINATOR,
        PUMP_FUN_SELL_DISCRIMINATOR,
      ]),
  );

  if (!pumpSwapCreateIx && !pumpMigrateIx && !(pumpFunAnyIx && pumpSwapAnyIx)) {
    return null;
  }

  const effectiveMigrateIx = pumpMigrateIx ?? pumpFunAnyIx;
  const rawMintHint =
    (effectiveMigrateIx?.accounts?.[2] &&
    isValidSolanaPublicKey(effectiveMigrateIx.accounts[2]) &&
    effectiveMigrateIx.accounts[2] !== WSOL_MINT
      ? new PublicKey(effectiveMigrateIx.accounts[2]).toBase58()
      : null) ??
    (pumpSwapCreateIx?.accounts?.[3] &&
    isValidSolanaPublicKey(pumpSwapCreateIx.accounts[3]) &&
    pumpSwapCreateIx.accounts[3] !== WSOL_MINT
      ? new PublicKey(pumpSwapCreateIx.accounts[3]).toBase58()
      : null);

  if (pumpSwapCreateIx) {
    const poolCandidate = pumpSwapCreateIx.accounts?.[0] ?? null;
    const poolAddress =
      isValidSolanaPublicKey(poolCandidate) && poolCandidate !== WSOL_MINT
        ? new PublicKey(poolCandidate).toBase58()
        : null;
    return { dexId: "pumpswap", poolAddress, mintHint: rawMintHint };
  }

  if (raydiumInitIx) {
    const poolCandidate = raydiumInitIx.accounts?.[4] ?? null;
    const poolAddress =
      isValidSolanaPublicKey(poolCandidate) && poolCandidate !== WSOL_MINT
        ? new PublicKey(poolCandidate).toBase58()
        : null;
    return { dexId: "raydium", poolAddress, mintHint: rawMintHint };
  }

  // Pump.fun migrate transaction: if a PumpSwap top-level/inner instruction with >=10 accounts
  // is present, accounts[2] holds the pool in newer layouts; otherwise leave null for immediate DexScreener lookup.
  const candidatePool = pumpSwapAnyIx?.accounts?.[2] ?? null;
  const poolAddress =
    isValidSolanaPublicKey(candidatePool) &&
    candidatePool !== WSOL_MINT &&
    candidatePool !== rawMintHint
      ? new PublicKey(candidatePool).toBase58()
      : null;
  return { dexId: "pumpswap", poolAddress, mintHint: rawMintHint };
}

const STRICT_UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });

function decodePumpFunCreateInstructionArgs(dataBase58: string | null | undefined): {
  name: string | null;
  symbol: string | null;
  uri: string | null;
} | null {
  if (!dataBase58) return null;
  try {
    const decoded = bs58.decode(dataBase58.trim());
    const isCreate =
      matchesDiscriminator(decoded, PUMP_FUN_CREATE_DISCRIMINATOR) ||
      matchesDiscriminator(decoded, PUMP_FUN_CREATE_V2_DISCRIMINATOR);
    if (!isCreate || decoded.length <= 8) {
      return null;
    }

    const buf = Buffer.from(decoded);
    let offset = 8;
    const readBorshString = (): { validFraming: boolean; value: string | null } => {
      if (offset + 4 > buf.length) return { validFraming: false, value: null };
      const len = buf.readUInt32LE(offset);
      offset += 4;
      if (len > 1024 || offset + len > buf.length) {
        return { validFraming: false, value: null };
      }
      const slice = buf.subarray(offset, offset + len);
      offset += len;
      try {
        return { validFraming: true, value: STRICT_UTF8_DECODER.decode(slice) };
      } catch {
        return { validFraming: true, value: null };
      }
    };

    const rawName = readBorshString();
    if (!rawName.validFraming) return null;
    const rawSymbol = readBorshString();
    if (!rawSymbol.validFraming) return null;
    const rawUri = readBorshString();
    if (!rawUri.validFraming) return null;

    return {
      name: sanitizeTokenText(rawName.value, MAX_NAME_LENGTH),
      symbol: sanitizeTokenText(rawSymbol.value, MAX_SYMBOL_LENGTH),
      uri: sanitizeMetadataUri(rawUri.value),
    };
  } catch {
    return null;
  }
}

function isPublicIpv4(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  const octets = parts.map((p) => Number(p));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b, c] = octets;

  if (a === 0) return false; // 0.0.0.0/8 ("this" network)
  if (a === 10) return false; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return false; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return false; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return false; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return false; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return false; // 192.0.0.0/24 (IETF protocol)
  if (a === 192 && b === 0 && c === 2) return false; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return false; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return false; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return false; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return false; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return false; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast

  return true;
}

function parseIpv6Groups(rawIp: string): number[] | null {
  const ip = rawIp.replace(/^\[|\]$/g, "").toLowerCase();
  if (!ip || ip.includes("%")) return null;

  const doubleColonParts = ip.split("::");
  if (doubleColonParts.length > 2) return null;

  const expandHalf = (half: string): string[] | null => {
    if (!half) return [];
    const tokens = half.split(":");
    const last = tokens[tokens.length - 1];
    if (last && last.includes(".")) {
      if (!net.isIPv4(last)) return null;
      const [a, b, c, d] = last.split(".").map(Number);
      tokens.pop();
      tokens.push(((a << 8) | b).toString(16));
      tokens.push(((c << 8) | d).toString(16));
    }
    return tokens;
  };

  const left = expandHalf(doubleColonParts[0] ?? "");
  const right =
    doubleColonParts.length === 2 ? expandHalf(doubleColonParts[1] ?? "") : [];
  if (!left || !right) return null;

  const total = left.length + right.length;
  if (doubleColonParts.length === 1 && total !== 8) return null;
  if (doubleColonParts.length === 2 && total >= 8) return null;

  const zeros =
    doubleColonParts.length === 2 ? new Array<string>(8 - total).fill("0") : [];
  const full = [...left, ...zeros, ...right];
  if (full.length !== 8) return null;

  const groups: number[] = [];
  for (const hex of full) {
    if (!/^[0-9a-f]{1,4}$/.test(hex)) return null;
    groups.push(Number.parseInt(hex, 16));
  }
  return groups;
}

export function isPublicIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, "");
  if (!ip || ip.includes("%")) return false;

  if (net.isIPv4(ip)) {
    return isPublicIpv4(ip);
  }

  if (net.isIPv6(ip)) {
    const groups = parseIpv6Groups(ip);
    if (!groups) return false;

    const allZero = groups.every((g) => g === 0);
    if (allZero) return false; // :: unspecified

    const isLoopback =
      groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1;
    if (isLoopback) return false; // ::1

    // ::ffff:0:0/96 IPv4-mapped IPv6
    const isIpv4Mapped =
      groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
    if (isIpv4Mapped) {
      const ipv4 = `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`;
      return isPublicIpv4(ipv4);
    }

    // ::/96 IPv4-compatible IPv6 (deprecated)
    const isIpv4Compat = groups.slice(0, 6).every((g) => g === 0);
    if (isIpv4Compat) return false;

    // fc00::/7 Unique Local Address (ULA)
    if ((groups[0] & 0xfe00) === 0xfc00) return false;

    // fe80::/10 Link-Local
    if ((groups[0] & 0xffc0) === 0xfe80) return false;

    // fec0::/10 Site-Local (deprecated)
    if ((groups[0] & 0xffc0) === 0xfec0) return false;

    // ff00::/8 Multicast
    if ((groups[0] & 0xff00) === 0xff00) return false;

    // 2001::/32 Teredo & 2001:db8::/32 Documentation
    if (groups[0] === 0x2001 && (groups[1] === 0x0000 || groups[1] === 0x0db8)) {
      return false;
    }

    // 2002::/16 6to4 (can embed private IPv4)
    if (groups[0] === 0x2002) return false;

    // 100::/64 Discard-Only (RFC 6666)
    if (
      groups[0] === 0x0100 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0
    ) {
      return false;
    }

    // 64:ff9b::/96 NAT64 well-known prefix
    if (
      groups[0] === 0x0064 &&
      groups[1] === 0xff9b &&
      groups.slice(2, 6).every((g) => g === 0)
    ) {
      return false;
    }

    return true;
  }

  return false;
}

function isProhibitedHostname(rawHostname: string): boolean {
  const host = rawHostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (!host || host.includes("%")) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localdomain")
  ) {
    return true;
  }
  if (net.isIP(host) !== 0) {
    return !isPublicIpAddress(host);
  }
  // Reject single-label hostnames (e.g. "redis", "metadata", "db")
  if (!host.includes(".")) return true;
  return false;
}

function normalizeHttpOrIpfsUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;

  let candidate = trimmed;
  if (candidate.startsWith("ipfs://")) {
    const cidPath = candidate
      .slice("ipfs://".length)
      .replace(/^\/+/, "")
      .replace(/^ipfs\//, "");
    if (
      !cidPath ||
      cidPath.includes("@") ||
      cidPath.split("/").some((seg) => seg === ".." || seg === ".")
    ) {
      return null;
    }
    candidate = `https://ipfs.io/ipfs/${cidPath}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    if (
      parsed.port !== "" &&
      !(parsed.protocol === "https:" && parsed.port === "443") &&
      !(parsed.protocol === "http:" && parsed.port === "80")
    ) {
      return null;
    }
    if (isProhibitedHostname(parsed.hostname)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

interface PinnedAddress {
  address: string;
  family: 4 | 6;
}

async function resolveAndPinPublicHost(
  url: URL,
  signal?: AbortSignal,
): Promise<PinnedAddress> {
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (isProhibitedHostname(host)) {
    throw new Error(`Prohibited metadata hostname: ${host}`);
  }

  const ipType = net.isIP(host);
  if (ipType !== 0) {
    if (!isPublicIpAddress(host)) {
      throw new Error(`Prohibited metadata IP address: ${host}`);
    }
    return { address: host, family: ipType === 6 ? 6 : 4 };
  }

  const lookupPromise = dns.lookup(host, { all: true, verbatim: true });
  const resolved = signal
    ? await new Promise<Awaited<typeof lookupPromise>>((resolve, reject) => {
        if (signal.aborted) {
          reject(new Error("Metadata DNS resolution aborted"));
          return;
        }
        const onAbort = () => reject(new Error("Metadata DNS resolution timed out"));
        signal.addEventListener("abort", onAbort, { once: true });
        lookupPromise.then(
          (res) => {
            signal.removeEventListener("abort", onAbort);
            resolve(res);
          },
          (err) => {
            signal.removeEventListener("abort", onAbort);
            reject(err);
          },
        );
      })
    : await lookupPromise;

  if (!resolved.length) {
    throw new Error(`DNS resolution returned no addresses for ${host}`);
  }
  for (const entry of resolved) {
    if (!isPublicIpAddress(entry.address)) {
      throw new Error(`Hostname ${host} resolved to non-public IP address`);
    }
  }

  const first = resolved[0]!;
  return { address: first.address, family: first.family === 6 ? 6 : 4 };
}

function isAllowedJsonContentType(contentTypeHeader: string | string[] | undefined): boolean {
  const raw = Array.isArray(contentTypeHeader)
    ? contentTypeHeader[0]
    : contentTypeHeader;
  if (!raw) return false;
  const mediaType = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!mediaType) return false;
  if (ALLOWED_JSON_CONTENT_TYPES.has(mediaType)) return true;
  return mediaType.startsWith("application/") && mediaType.endsWith("+json");
}

function performPinnedHttpGet(
  url: URL,
  pinned: PinnedAddress,
  signal: AbortSignal,
): Promise<{
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}> {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http;
    const pinnedLookup = (
      _hostname: string,
      options: unknown,
      callback: (
        err: NodeJS.ErrnoException | null,
        address: string | Array<{ address: string; family: number }>,
        family?: number,
      ) => void,
    ) => {
      const opts = options as { all?: boolean } | undefined;
      if (opts?.all) {
        callback(null, [{ address: pinned.address, family: pinned.family }]);
      } else {
        callback(null, pinned.address, pinned.family);
      }
    };

    const req = transport.request(
      url,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": "HafnirGate-MetadataFetcher/1.0",
        },
        lookup: pinnedLookup as unknown as http.RequestOptions["lookup"],
        signal,
      },
      (res) => {
        const statusCode = res.statusCode ?? 0;
        const contentLengthHeader = res.headers["content-length"];
        if (contentLengthHeader !== undefined) {
          const declaredSize = Number(
            Array.isArray(contentLengthHeader)
              ? contentLengthHeader[0]
              : contentLengthHeader,
          );
          if (Number.isFinite(declaredSize) && declaredSize > MAX_METADATA_BYTES) {
            res.resume();
            req.destroy();
            reject(new Error("Metadata Content-Length exceeded 1 MB limit"));
            return;
          }
        }

        if (statusCode >= 300 && statusCode < 400) {
          res.resume();
          resolve({ statusCode, headers: res.headers, body: Buffer.alloc(0) });
          return;
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;
        let settled = false;

        res.on("data", (chunk: Buffer | string) => {
          if (settled) return;
          const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
          totalBytes += buf.length;
          if (totalBytes > MAX_METADATA_BYTES) {
            settled = true;
            res.destroy();
            req.destroy();
            reject(new Error("Metadata response body exceeded 1 MB limit"));
            return;
          }
          chunks.push(buf);
        });

        res.on("end", () => {
          if (settled) return;
          settled = true;
          resolve({
            statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });

        res.on("error", (err) => {
          if (settled) return;
          settled = true;
          reject(err);
        });
      },
    );

    req.on("error", (err) => {
      reject(err);
    });

    req.end();
  });
}

function sanitizeMetadataUri(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, MAX_URI_LENGTH);
}

function sanitizeTokenText(
  raw: string | null | undefined,
  maxLength: number,
): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
}

interface OffchainMetadataResult {
  name: string | null;
  symbol: string | null;
  logoUrl: string | null;
  failed: boolean;
}

async function fetchOffchainTokenMetadata(
  metadataUri: string,
  signature: string,
): Promise<OffchainMetadataResult> {
  let currentUrlStr = normalizeHttpOrIpfsUrl(metadataUri);
  if (!currentUrlStr) {
    logWebhookEvent("warn", "metadata_enrichment_failed", {
      signature,
      reason: "Rejected prohibited or invalid metadata URI",
    });
    return { name: null, symbol: null, logoUrl: null, failed: true };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), METADATA_FETCH_TIMEOUT_MS);

  try {
    let response:
      | { statusCode: number; headers: http.IncomingHttpHeaders; body: Buffer }
      | undefined;

    for (let hop = 0; hop <= MAX_METADATA_REDIRECTS; hop++) {
      const currentUrl = new URL(currentUrlStr);
      const pinned = await resolveAndPinPublicHost(currentUrl, controller.signal);
      const res = await performPinnedHttpGet(currentUrl, pinned, controller.signal);

      if (
        res.statusCode === 301 ||
        res.statusCode === 302 ||
        res.statusCode === 303 ||
        res.statusCode === 307 ||
        res.statusCode === 308
      ) {
        if (hop >= MAX_METADATA_REDIRECTS) {
          logWebhookEvent("warn", "metadata_enrichment_failed", {
            signature,
            reason: "Metadata redirect hop limit exceeded",
          });
          return { name: null, symbol: null, logoUrl: null, failed: true };
        }

        const locationHeader = res.headers.location;
        const rawLocation = Array.isArray(locationHeader)
          ? locationHeader[0]
          : locationHeader;
        if (!rawLocation) {
          logWebhookEvent("warn", "metadata_enrichment_failed", {
            signature,
            reason: "Redirect response missing Location header",
          });
          return { name: null, symbol: null, logoUrl: null, failed: true };
        }

        let resolvedRedirect: string;
        try {
          resolvedRedirect = new URL(rawLocation, currentUrl).toString();
        } catch {
          logWebhookEvent("warn", "metadata_enrichment_failed", {
            signature,
            reason: "Malformed redirect Location URL",
          });
          return { name: null, symbol: null, logoUrl: null, failed: true };
        }

        const validatedNext = normalizeHttpOrIpfsUrl(resolvedRedirect);
        if (!validatedNext) {
          logWebhookEvent("warn", "metadata_enrichment_failed", {
            signature,
            reason: "Redirect destination blocked by SSRF policy",
          });
          return { name: null, symbol: null, logoUrl: null, failed: true };
        }

        currentUrlStr = validatedNext;
        continue;
      }

      response = res;
      break;
    }

    if (!response) {
      return { name: null, symbol: null, logoUrl: null, failed: true };
    }

    if (response.statusCode < 200 || response.statusCode >= 300) {
      logWebhookEvent("warn", "metadata_enrichment_failed", {
        signature,
        status: response.statusCode,
        reason: "Non-OK HTTP response fetching metadata URI",
      });
      return { name: null, symbol: null, logoUrl: null, failed: true };
    }

    if (!isAllowedJsonContentType(response.headers["content-type"])) {
      logWebhookEvent("warn", "metadata_enrichment_failed", {
        signature,
        reason: "Unsupported metadata Content-Type",
      });
      return { name: null, symbol: null, logoUrl: null, failed: true };
    }

    const parsedJson = JSON.parse(response.body.toString("utf8")) as unknown;
    if (!parsedJson || typeof parsedJson !== "object" || Array.isArray(parsedJson)) {
      return { name: null, symbol: null, logoUrl: null, failed: true };
    }
    const json = parsedJson as Record<string, unknown>;

    const name =
      typeof json.name === "string"
        ? sanitizeTokenText(json.name, MAX_NAME_LENGTH)
        : null;
    const symbol =
      typeof json.symbol === "string"
        ? sanitizeTokenText(json.symbol, MAX_SYMBOL_LENGTH)
        : null;
    const logoUrl =
      typeof json.image === "string" ? normalizeHttpOrIpfsUrl(json.image) : null;

    return { name, symbol, logoUrl, failed: false };
  } catch (err) {
    logWebhookEvent("warn", "metadata_enrichment_failed", {
      signature,
      reason: err instanceof Error ? err.message : "Metadata fetch error",
    });
    return { name: null, symbol: null, logoUrl: null, failed: true };
  } finally {
    clearTimeout(timeoutId);
  }
}

function extractPumpFunInstructions(tx: HeliusEnhancedTransaction): Array<{
  accounts: string[];
  data: string | null | undefined;
}> {
  const matched: Array<{ accounts: string[]; data: string | null | undefined }> = [];
  for (const ix of tx.instructions ?? []) {
    if (ix.programId === PUMP_FUN_PROGRAM_ADDRESS) {
      matched.push({ accounts: ix.accounts ?? [], data: ix.data });
    }
    for (const inner of ix.innerInstructions ?? []) {
      if (inner.programId === PUMP_FUN_PROGRAM_ADDRESS) {
        matched.push({ accounts: inner.accounts ?? [], data: inner.data });
      }
    }
  }
  return matched;
}

function getParsedPumpEventData(
  tx: HeliusEnhancedTransaction,
): z.infer<typeof heliusPumpEventDataSchema> | null {
  const rawData = tx.events?.data;
  if (!rawData || typeof rawData !== "object" || Array.isArray(rawData)) {
    return null;
  }
  const parsed = heliusPumpEventDataSchema.safeParse(rawData);
  return parsed.success ? parsed.data : null;
}

function isPumpFunCreationEnhancedTx(tx: HeliusEnhancedTransaction): {
  isPumpCreate: boolean;
  reason?: string;
} {
  if (tx.transactionError !== null && tx.transactionError !== undefined) {
    return { isPumpCreate: false, reason: "Transaction failed on-chain" };
  }

  const txType = tx.type.toUpperCase();
  const txSource = (tx.source ?? "").toUpperCase();
  const pumpIxs = extractPumpFunInstructions(tx);
  const hasCreateIx = pumpIxs.some((ix) => hasPumpFunCreateDiscriminator(ix.data));
  const eventData = getParsedPumpEventData(tx);
  const eventProgramId = eventData?.programId;

  // Verified Pump.fun `global:create` instruction (top-level or innerInstruction) is authoritative
  // even when Helius classifies `type` as UNKNOWN or TOKEN_MINT.
  if (hasCreateIx) {
    return { isPumpCreate: true };
  }

  // If Pump.fun instructions are present in the payload without `global:create`, they are
  // non-creation instructions (e.g. buy/sell) — do not misclassify on broad labels.
  if (pumpIxs.length > 0) {
    if (
      txType === "CREATE" &&
      txSource === "PUMP_FUN" &&
      eventProgramId === PUMP_FUN_PROGRAM_ADDRESS &&
      isValidSolanaPublicKey(eventData?.mint)
    ) {
      return { isPumpCreate: true };
    }
    return {
      isPumpCreate: false,
      reason: `Pump.fun instructions present without creation evidence (${tx.source ?? "unknown"} / ${tx.type})`,
    };
  }

  // When `instructions` is omitted by a minimal Enhanced payload, require explicit PUMP_FUN CREATE event evidence.
  const hasInstructions = (tx.instructions?.length ?? 0) > 0;
  if (
    !hasInstructions &&
    txType === "CREATE" &&
    txSource === "PUMP_FUN" &&
    (eventProgramId === PUMP_FUN_PROGRAM_ADDRESS ||
      isValidSolanaPublicKey(eventData?.mint))
  ) {
    return { isPumpCreate: true };
  }

  return {
    isPumpCreate: false,
    reason: `Unsupported source/program (${tx.source ?? "unknown"} / ${tx.type})`,
  };
}

function extractMintFromEnhancedTx(tx: HeliusEnhancedTransaction): {
  mint: string | null;
  decimals: number | null;
} {
  let decimals: number | null = null;
  for (const acc of tx.accountData ?? []) {
    for (const change of acc.tokenBalanceChanges ?? []) {
      if (
        change.mint &&
        change.mint !== WSOL_MINT &&
        change.rawTokenAmount?.decimals != null
      ) {
        decimals = change.rawTokenAmount.decimals;
        break;
      }
    }
    if (decimals !== null) break;
  }

  const eventData = getParsedPumpEventData(tx);
  const eventMint = eventData?.mint;
  if (isValidSolanaPublicKey(eventMint) && eventMint !== WSOL_MINT) {
    return { mint: new PublicKey(eventMint).toBase58(), decimals };
  }

  for (const transfer of tx.tokenTransfers ?? []) {
    if (isValidSolanaPublicKey(transfer.mint) && transfer.mint !== WSOL_MINT) {
      return { mint: new PublicKey(transfer.mint).toBase58(), decimals };
    }
  }

  for (const acc of tx.accountData ?? []) {
    for (const change of acc.tokenBalanceChanges ?? []) {
      if (isValidSolanaPublicKey(change.mint) && change.mint !== WSOL_MINT) {
        return { mint: new PublicKey(change.mint).toBase58(), decimals };
      }
    }
  }

  const pumpIxs = extractPumpFunInstructions(tx);
  for (const ix of pumpIxs) {
    if (
      hasPumpFunCreateDiscriminator(ix.data) &&
      ix.accounts.length >= 3 &&
      isValidSolanaPublicKey(ix.accounts[0]) &&
      ix.accounts[0] !== WSOL_MINT
    ) {
      return { mint: new PublicKey(ix.accounts[0]).toBase58(), decimals };
    }
  }

  return { mint: null, decimals };
}

function extractRawAccountKey(entry: unknown): string | null {
  if (typeof entry === "string") return entry;
  if (entry && typeof entry === "object" && "pubkey" in entry) {
    const pubkey = (entry as { pubkey?: unknown }).pubkey;
    return typeof pubkey === "string" ? pubkey : null;
  }
  return null;
}

async function adaptHeliusRawTransaction(
  rawTx: HeliusRawTransaction,
): Promise<HeliusAdaptationResult> {
  const signature = rawTx.transaction.signatures[0];
  if (rawTx.meta?.err !== null && rawTx.meta?.err !== undefined) {
    return {
      kind: "ignored",
      reason: "Raw transaction failed on-chain",
      signature,
      heliusType: "RAW",
    };
  }

  const accountKeys = [
    ...rawTx.transaction.message.accountKeys
      .map(extractRawAccountKey)
      .filter((k): k is string => Boolean(k)),
    ...(rawTx.meta?.loadedAddresses?.writable ?? []),
    ...(rawTx.meta?.loadedAddresses?.readonly ?? []),
  ];

  const isPumpCreateRawIx = (ix: z.infer<typeof heliusRawInstructionSchema>) => {
    const progId =
      ix.programId ??
      (ix.programIdIndex !== undefined && ix.programIdIndex !== null
        ? accountKeys[ix.programIdIndex]
        : null);
    return (
      progId === PUMP_FUN_PROGRAM_ADDRESS &&
      hasPumpFunCreateDiscriminator(ix.data)
    );
  };

  const topLevelInstructions = rawTx.transaction.message.instructions ?? [];
  const innerInstructions = (rawTx.meta?.innerInstructions ?? []).flatMap(
    (group) => group.instructions ?? [],
  );

  const createIx =
    topLevelInstructions.find(isPumpCreateRawIx) ??
    innerInstructions.find(isPumpCreateRawIx);

  if (!createIx) {
    const allRawIxs = [...topLevelInstructions, ...innerInstructions];
    const getIxProgramId = (ix: z.infer<typeof heliusRawInstructionSchema>) =>
      ix.programId ??
      (ix.programIdIndex !== undefined && ix.programIdIndex !== null
        ? accountKeys[ix.programIdIndex]
        : null);
    const getIxAccount = (
      ix: z.infer<typeof heliusRawInstructionSchema>,
      idx: number,
    ): string | null => {
      const acc = ix.accounts?.[idx];
      return typeof acc === "number"
        ? (accountKeys[acc] ?? null)
        : typeof acc === "string"
          ? acc
          : null;
    };

    const pumpSwapCreateRawIx = allRawIxs.find(
      (ix) =>
        getIxProgramId(ix) === PUMP_SWAP_PROGRAM_ADDRESS &&
        matchesBase58Discriminator(ix.data, [PUMP_SWAP_CREATE_POOL_DISCRIMINATOR]),
    );
    const pumpMigrateRawIx = allRawIxs.find(
      (ix) =>
        getIxProgramId(ix) === PUMP_FUN_PROGRAM_ADDRESS &&
        matchesBase58Discriminator(ix.data, [
          PUMP_FUN_MIGRATE_DISCRIMINATOR,
          PUMP_FUN_WITHDRAW_DISCRIMINATOR,
        ]),
    );

    if (pumpSwapCreateRawIx || pumpMigrateRawIx) {
      const postBalanceGrad = (rawTx.meta?.postTokenBalances ?? []).find(
        (b) => isValidSolanaPublicKey(b.mint) && b.mint !== WSOL_MINT,
      );
      const mintCandidate =
        postBalanceGrad?.mint ??
        (pumpSwapCreateRawIx ? getIxAccount(pumpSwapCreateRawIx, 3) : null) ??
        (pumpMigrateRawIx ? getIxAccount(pumpMigrateRawIx, 2) : null);

      if (
        isValidSolanaPublicKey(mintCandidate) &&
        mintCandidate !== WSOL_MINT &&
        rawTx.blockTime &&
        rawTx.blockTime > 0
      ) {
        const mint = new PublicKey(mintCandidate).toBase58();
        const decimals = postBalanceGrad?.uiTokenAmount?.decimals ?? null;
        const poolCandidate =
          (pumpSwapCreateRawIx ? getIxAccount(pumpSwapCreateRawIx, 0) : null) ??
          (pumpMigrateRawIx ? getIxAccount(pumpMigrateRawIx, 9) : null);
        const poolAddress =
          isValidSolanaPublicKey(poolCandidate) && poolCandidate !== WSOL_MINT
            ? new PublicKey(poolCandidate).toBase58()
            : null;
        const normalized = normalizedWebhookEventSchema.parse({
          eventId: `helius:${signature}:curve_graduated:${mint}`,
          network: "solana",
          eventType: "curve_graduated",
          txSignature: signature,
          programOrFactoryAddress: PUMP_FUN_PROGRAM_ADDRESS,
          timestamp: rawTx.blockTime,
          token: {
            address: mint,
            name: "Unknown Token",
            symbol: "UNKNOWN",
            decimals,
            logoUrl: null,
            metadataUri: null,
            bondingCurveProgressPct: 100,
          },
          ...(poolAddress
            ? {
                pool: {
                  poolAddress,
                  dexId: "pumpswap",
                  quoteSymbol: "SOL",
                  quoteAddress: WSOL_MINT,
                },
              }
            : {}),
        });
        return {
          kind: "normalized",
          event: normalized,
          sourceFormat: "helius_raw",
        };
      }
    }

    return {
      kind: "ignored",
      reason: "Raw transaction is not a Pump.fun token creation",
      signature,
      heliusType: "RAW",
    };
  }

  const postBalance = (rawTx.meta?.postTokenBalances ?? []).find(
    (b) => isValidSolanaPublicKey(b.mint) && b.mint !== WSOL_MINT,
  );
  const hasRequiredCreateAccounts = (createIx.accounts?.length ?? 0) >= 3;
  const firstIxAccount = hasRequiredCreateAccounts
    ? createIx.accounts?.[0]
    : undefined;
  const ixMintCandidate =
    typeof firstIxAccount === "number"
      ? accountKeys[firstIxAccount]
      : typeof firstIxAccount === "string"
        ? firstIxAccount
        : null;

  const mintRaw = postBalance?.mint ?? ixMintCandidate;
  if (!isValidSolanaPublicKey(mintRaw) || mintRaw === WSOL_MINT) {
    return {
      kind: "invalid",
      reason: "Pump.fun raw creation transaction missing valid mint address",
      signature,
    };
  }

  if (!rawTx.blockTime || rawTx.blockTime <= 0) {
    return {
      kind: "invalid",
      reason: "Pump.fun raw creation transaction missing valid blockTime",
      signature,
    };
  }

  const mint = new PublicKey(mintRaw).toBase58();
  const decimals = postBalance?.uiTokenAmount?.decimals ?? null;
  const decodedArgs = decodePumpFunCreateInstructionArgs(createIx.data);

  const normalized = normalizedWebhookEventSchema.parse({
    eventId: `helius:${signature}:token_created:${mint}`,
    network: "solana",
    eventType: "token_created",
    txSignature: signature,
    programOrFactoryAddress: PUMP_FUN_PROGRAM_ADDRESS,
    timestamp: rawTx.blockTime,
    token: {
      address: mint,
      name: decodedArgs?.name ?? "Unknown Token",
      symbol: decodedArgs?.symbol ?? "UNKNOWN",
      decimals,
      logoUrl: null,
      metadataUri: decodedArgs?.uri ?? null,
      bondingCurveProgressPct: 0,
    },
  });

  return {
    kind: "normalized",
    event: normalized,
    sourceFormat: "helius_raw",
  };
}

export interface AdaptWebhookOptions {
  skipMetadataFetch?: boolean;
}

/**
 * Adapts a single incoming webhook item (already-normalized event, Helius Enhanced transaction,
 * or Helius Raw transaction) into a `NormalizedWebhookEvent` or an explicit `ignored`/`invalid` result.
 */
export async function adaptWebhookPayloadItem(
  item: unknown,
  options?: AdaptWebhookOptions,
): Promise<HeliusAdaptationResult> {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return {
      kind: "invalid",
      reason: "Webhook item must be a JSON object",
    };
  }

  // 1. Preserve direct support for HAFNIR's existing normalized event format
  const normalizedCheck = normalizedWebhookEventSchema.safeParse(item);
  if (normalizedCheck.success) {
    return {
      kind: "normalized",
      event: normalizedCheck.data,
      sourceFormat: "normalized",
    };
  }

  // If the caller explicitly sent a normalized-shaped payload that failed validation, reject as invalid
  const record = item as Record<string, unknown>;
  if ("eventId" in record && "eventType" in record && "network" in record) {
    const issue = normalizedCheck.error.issues[0];
    return {
      kind: "invalid",
      reason: issue
        ? `Invalid normalized event (${issue.path.join(".")}): ${issue.message}`
        : "Invalid normalized event payload",
      signature:
        typeof record.txSignature === "string" ? record.txSignature : undefined,
    };
  }

  // 2. Helius Enhanced Transaction format
  if ("signature" in record || "type" in record) {
    const enhancedCheck = heliusEnhancedTransactionSchema.safeParse(item);
    if (!enhancedCheck.success) {
      const issue = enhancedCheck.error.issues[0];
      return {
        kind: "invalid",
        reason: issue
          ? `Malformed Helius enhanced payload (${issue.path.join(".")}): ${issue.message}`
          : "Malformed Helius enhanced transaction payload",
        signature:
          typeof record.signature === "string" ? record.signature : undefined,
      };
    }

    const tx = enhancedCheck.data;
    const classification = isPumpFunCreationEnhancedTx(tx);
function detectPumpFunTradeSide(
  tx: HeliusEnhancedTransaction,
): "buy" | "sell" | null {
  if (tx.transactionError !== undefined && tx.transactionError !== null) {
    return null;
  }
  const txType = tx.type.toUpperCase();
  const txSource = (tx.source ?? "").toUpperCase();
  if (txType === "TOKEN_MINT" && txSource !== "PUMP_FUN") {
    return null;
  }
  const pumpIxs = extractPumpFunInstructions(tx);
  for (const ix of pumpIxs) {
    if (!ix.data) continue;
    try {
      const decoded = bs58.decode(ix.data);
      if (matchesDiscriminator(decoded, PUMP_FUN_BUY_DISCRIMINATOR)) {
        return "buy";
      }
      if (matchesDiscriminator(decoded, PUMP_FUN_SELL_DISCRIMINATOR)) {
        return "sell";
      }
    } catch {
      // Ignore malformed base58
    }
  }
  if (
    tx.type.toUpperCase() === "SWAP" &&
    (tx.source ?? "").toUpperCase() === "PUMP_FUN"
  ) {
    const feePayer = tx.feePayer;
    if (feePayer) {
      const feePayerNet = (tx.accountData ?? []).find(
        (a) => a.account === feePayer,
      )?.nativeBalanceChange;
      if (typeof feePayerNet === "number" && feePayerNet < 0) return "buy";
      if (typeof feePayerNet === "number" && feePayerNet > 0) return "sell";
    }
  }
  return null;
}

function extractTradeAmountsFromEnhancedTx(
  tx: HeliusEnhancedTransaction,
  mint: string,
): { solAmount: number | null; tokenAmount: number | null } {
  let solAmount: number | null = null;
  let tokenAmount: number | null = null;

  for (const t of tx.tokenTransfers ?? []) {
    if (t.mint === mint && typeof t.tokenAmount === "number" && t.tokenAmount > 0) {
      tokenAmount = t.tokenAmount;
    }
    if (
      t.mint === WSOL_MINT &&
      typeof t.tokenAmount === "number" &&
      t.tokenAmount > 0
    ) {
      solAmount = t.tokenAmount;
    }
  }

  if (solAmount === null && tx.feePayer) {
    const feePayerChange = (tx.accountData ?? []).find(
      (a) => a.account === tx.feePayer,
    )?.nativeBalanceChange;
    if (typeof feePayerChange === "number" && feePayerChange !== 0) {
      const absSol = Math.abs(feePayerChange) / 1_000_000_000;
      if (Number.isFinite(absSol) && absSol > 0) {
        solAmount = absSol;
      }
    }
  }

  return { solAmount, tokenAmount };
}

    if (!classification.isPumpCreate) {
      const gradInfo = detectPumpFunGraduationFromEnhancedTx(tx);
      if (gradInfo) {
        const extracted = extractMintFromEnhancedTx(tx);
        const mint = extracted.mint ?? gradInfo.mintHint;
        const decimals = extracted.decimals;
        if (mint) {
          const normalized = normalizedWebhookEventSchema.parse({
            eventId: `helius:${tx.signature}:curve_graduated:${mint}`,
            network: "solana",
            eventType: "curve_graduated",
            txSignature: tx.signature,
            programOrFactoryAddress: PUMP_FUN_PROGRAM_ADDRESS,
            timestamp: tx.timestamp,
            token: {
              address: mint,
              name: "Unknown Token",
              symbol: "UNKNOWN",
              decimals,
              logoUrl: null,
              metadataUri: null,
              bondingCurveProgressPct: 100,
            },
            ...(gradInfo.poolAddress
              ? {
                  pool: {
                    poolAddress: gradInfo.poolAddress,
                    dexId: gradInfo.dexId,
                    quoteSymbol: "SOL",
                    quoteAddress: WSOL_MINT,
                  },
                }
              : {}),
          });
          return {
            kind: "normalized",
            event: normalized,
            sourceFormat: "helius_enhanced",
          };
        }
      }

      const tradeSide = detectPumpFunTradeSide(tx);
      if (tradeSide) {
        const { mint } = extractMintFromEnhancedTx(tx);
        if (mint) {
          const { solAmount, tokenAmount } = extractTradeAmountsFromEnhancedTx(
            tx,
            mint,
          );
          const timestampMs =
            typeof tx.timestamp === "number" && tx.timestamp > 0
              ? tx.timestamp * 1000
              : Date.now();
          return {
            kind: "trade",
            sourceFormat: "helius_enhanced",
            event: {
              eventId: `helius:${tx.signature}:token_trade:${mint}:${tradeSide}`,
              txSignature: tx.signature,
              mint,
              side: tradeSide,
              solAmount,
              tokenAmount,
              timestampMs,
            },
          };
        }
      }
      return {
        kind: "ignored",
        reason: classification.reason ?? "Unsupported Helius transaction",
        signature: tx.signature,
        heliusType: tx.type,
        heliusSource: tx.source ?? null,
      };
    }

    const { mint, decimals } = extractMintFromEnhancedTx(tx);
    if (!mint) {
      return {
        kind: "invalid",
        reason: "Pump.fun creation event missing valid mint address",
        signature: tx.signature,
      };
    }

    const eventData = getParsedPumpEventData(tx);
    const createIx = extractPumpFunInstructions(tx).find((ix) =>
      hasPumpFunCreateDiscriminator(ix.data),
    );
    const decodedArgs = decodePumpFunCreateInstructionArgs(createIx?.data);
    let name =
      sanitizeTokenText(eventData?.name, MAX_NAME_LENGTH) ??
      decodedArgs?.name ??
      null;
    let symbol =
      sanitizeTokenText(eventData?.symbol, MAX_SYMBOL_LENGTH) ??
      decodedArgs?.symbol ??
      null;
    const metadataUri =
      sanitizeMetadataUri(eventData?.uri) ?? decodedArgs?.uri ?? null;
    let logoUrl: string | null = null;
    let enrichmentFailed = false;

    if (metadataUri && !options?.skipMetadataFetch && (!name || !symbol || !logoUrl)) {
      const enriched = await fetchOffchainTokenMetadata(
        metadataUri,
        tx.signature,
      );
      enrichmentFailed = enriched.failed;
      if (!name && enriched.name) name = enriched.name;
      if (!symbol && enriched.symbol) symbol = enriched.symbol;
      if (!logoUrl && enriched.logoUrl) logoUrl = enriched.logoUrl;
    }

    // Use explicit placeholder markers recognized by `upsertMarketAsset` when metadata is unavailable
    const finalName = name ?? "Unknown Token";
    const finalSymbol = symbol ?? "UNKNOWN";

    const normalized = normalizedWebhookEventSchema.parse({
      eventId: `helius:${tx.signature}:token_created:${mint}`,
      network: "solana",
      eventType: "token_created",
      txSignature: tx.signature,
      programOrFactoryAddress: PUMP_FUN_PROGRAM_ADDRESS,
      timestamp: tx.timestamp,
      token: {
        address: mint,
        name: finalName,
        symbol: finalSymbol,
        decimals,
        logoUrl,
        metadataUri,
        bondingCurveProgressPct: 0,
      },
    });

    return {
      kind: "normalized",
      event: normalized,
      sourceFormat: "helius_enhanced",
      enrichmentFailed,
    };
  }

  // 3. Helius Raw Transaction format
  if ("transaction" in record) {
    const rawCheck = heliusRawTransactionSchema.safeParse(item);
    if (!rawCheck.success) {
      const issue = rawCheck.error.issues[0];
      return {
        kind: "invalid",
        reason: issue
          ? `Malformed Helius raw payload (${issue.path.join(".")}): ${issue.message}`
          : "Malformed Helius raw transaction payload",
      };
    }
    return adaptHeliusRawTransaction(rawCheck.data);
  }

  return {
    kind: "invalid",
    reason: "Unrecognized webhook payload format",
  };
}
