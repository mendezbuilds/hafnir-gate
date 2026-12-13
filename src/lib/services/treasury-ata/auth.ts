import crypto from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { treasuryAtaCallbackStates } from "@/lib/db/schema";

export const TREASURY_ATA_SESSION_COOKIE = "hafnir_treasury_ata_session";
export const SESSION_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const STATE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MIN_ADMIN_SECRET_LENGTH = 32;

export const SOLFLARE_CONNECTION_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const SIGN_REQUEST_TTL_MS = 2 * 60 * 1000; // 2 minutes
export const VERIFIED_TX_TTL_MS = 3 * 60 * 1000; // 3 minutes

export interface PendingSignRequest {
  expectedBlockhash: string;
  lastValidBlockHeight?: number;
  stateHash: string;
  expiresAt: number;
}

export interface PendingExtensionConnect {
  stateHash: string;
  challengeMessage: string;
  expiresAt: number;
}

export interface VerifiedSignedTxSummary {
  signatureBase58: string;
  blockhash: string;
  lastValidBlockHeight?: number;
  verifiedAt: number;
  expiresAt: number;
  signedTxBase64: string;
  ata: string;
  payer: string;
  mint: string;
}

export interface SolflareConnectSession {
  connectionMode?: "universal_link" | "extension";
  dappEncryptionSecretKey: string;
  dappEncryptionPublicKey: string;
  pendingConnectStateHash?: string;
  pendingExtensionConnect?: PendingExtensionConnect;
  solflareEncryptionPublicKey?: string;
  solflareSession?: string;
  connectedWallet?: string;
  connectedAt?: number;
  connectionExpiresAt?: number;
  pendingSign?: PendingSignRequest;
  verifiedSignedTx?: VerifiedSignedTxSummary;
}

export interface TreasuryAtaBroadcastSummary {
  signatureBase58: string;
  blockhash?: string;
  lastValidBlockHeight?: number;
  status: "ambiguous" | "finalized" | "failed";
  updatedAt: number;
}

export interface TreasuryAtaSession {
  sid: string;
  csrf: string;
  iat: number;
  exp: number;
  solflare?: SolflareConnectSession;
  ataBroadcast?: TreasuryAtaBroadcastSummary;
}

function getAdminSecret(): string | null {
  const raw = process.env.HAFNIR_TREASURY_ADMIN_SECRET?.trim();
  if (!raw || raw.length < MIN_ADMIN_SECRET_LENGTH) {
    return null;
  }
  return raw;
}

function deriveEncryptionKey(secret: string): Buffer {
  const derived = crypto.hkdfSync(
    "sha256",
    Buffer.from(secret, "utf8"),
    Buffer.from("hafnir-treasury-ata-v1", "utf8"),
    Buffer.from("aes-256-gcm-session-key", "utf8"),
    32,
  );
  return Buffer.from(derived);
}

export function hashCallbackState(state: string): string {
  return crypto.createHash("sha256").update(state, "utf8").digest("hex");
}

export function constantTimeEqualStrings(a: string, b: string): boolean {
  const digestA = crypto.createHash("sha256").update(a, "utf8").digest();
  const digestB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function verifyAdminSecret(
  candidate: string | null | undefined,
): { ok: true } | { ok: false; status: 401 | 503; error: string } {
  const expected = getAdminSecret();
  if (!expected) {
    return {
      ok: false,
      status: 503,
      error: "Treasury admin authentication is not configured.",
    };
  }
  const provided = candidate?.trim() ?? "";
  if (!provided || !constantTimeEqualStrings(provided, expected)) {
    return { ok: false, status: 401, error: "Invalid admin credentials." };
  }
  return { ok: true };
}

export function createTreasuryAtaSession(now = Date.now()): TreasuryAtaSession {
  return {
    sid: crypto.randomBytes(32).toString("hex"),
    csrf: crypto.randomBytes(32).toString("hex"),
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
}

export function encryptSessionCookie(
  session: TreasuryAtaSession,
): string | null {
  const secret = getAdminSecret();
  if (!secret) return null;
  const key = deriveEncryptionKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(session), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    iv.toString("base64url"),
    tag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}

export function decryptSessionCookie(
  token: string | undefined | null,
  now = Date.now(),
): TreasuryAtaSession | null {
  if (!token) return null;
  const secret = getAdminSecret();
  if (!secret) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  try {
    const [ivB64, tagB64, dataB64] = parts;
    const iv = Buffer.from(ivB64, "base64url");
    const tag = Buffer.from(tagB64, "base64url");
    const ciphertext = Buffer.from(dataB64, "base64url");
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
      return null;
    }

    const key = deriveEncryptionKey(secret);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    const parsed = JSON.parse(
      decrypted.toString("utf8"),
    ) as Partial<TreasuryAtaSession>;

    if (
      typeof parsed.sid !== "string" ||
      typeof parsed.csrf !== "string" ||
      typeof parsed.iat !== "number" ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }
    if (parsed.exp <= now) {
      return null;
    }

    let solflare: SolflareConnectSession | undefined;
    if (parsed.solflare && typeof parsed.solflare === "object") {
      const sf = parsed.solflare;
      const connExpired =
        typeof sf.connectionExpiresAt === "number" &&
        sf.connectionExpiresAt <= now;
      if (
        !connExpired &&
        typeof sf.dappEncryptionSecretKey === "string" &&
        typeof sf.dappEncryptionPublicKey === "string"
      ) {
        solflare = {
          ...(sf.connectionMode === "extension" || sf.connectionMode === "universal_link"
            ? { connectionMode: sf.connectionMode }
            : {}),
          dappEncryptionSecretKey: sf.dappEncryptionSecretKey,
          dappEncryptionPublicKey: sf.dappEncryptionPublicKey,
          ...(typeof sf.pendingConnectStateHash === "string"
            ? { pendingConnectStateHash: sf.pendingConnectStateHash }
            : {}),
          ...(sf.pendingExtensionConnect &&
          typeof sf.pendingExtensionConnect === "object" &&
          typeof sf.pendingExtensionConnect.stateHash === "string" &&
          typeof sf.pendingExtensionConnect.challengeMessage === "string" &&
          typeof sf.pendingExtensionConnect.expiresAt === "number" &&
          sf.pendingExtensionConnect.expiresAt > now
            ? { pendingExtensionConnect: sf.pendingExtensionConnect }
            : {}),
          ...(typeof sf.solflareEncryptionPublicKey === "string"
            ? { solflareEncryptionPublicKey: sf.solflareEncryptionPublicKey }
            : {}),
          ...(typeof sf.solflareSession === "string"
            ? { solflareSession: sf.solflareSession }
            : {}),
          ...(typeof sf.connectedWallet === "string"
            ? { connectedWallet: sf.connectedWallet }
            : {}),
          ...(typeof sf.connectedAt === "number"
            ? { connectedAt: sf.connectedAt }
            : {}),
          ...(typeof sf.connectionExpiresAt === "number"
            ? { connectionExpiresAt: sf.connectionExpiresAt }
            : {}),
          ...(sf.pendingSign &&
          typeof sf.pendingSign === "object" &&
          typeof sf.pendingSign.expectedBlockhash === "string" &&
          typeof sf.pendingSign.stateHash === "string" &&
          typeof sf.pendingSign.expiresAt === "number" &&
          sf.pendingSign.expiresAt > now
            ? { pendingSign: sf.pendingSign }
            : {}),
          ...(sf.verifiedSignedTx &&
          typeof sf.verifiedSignedTx === "object" &&
          typeof sf.verifiedSignedTx.signatureBase58 === "string" &&
          typeof sf.verifiedSignedTx.blockhash === "string" &&
          typeof sf.verifiedSignedTx.verifiedAt === "number" &&
          typeof sf.verifiedSignedTx.expiresAt === "number" &&
          sf.verifiedSignedTx.expiresAt > now &&
          typeof sf.verifiedSignedTx.signedTxBase64 === "string" &&
          sf.verifiedSignedTx.signedTxBase64.length > 0
            ? { verifiedSignedTx: sf.verifiedSignedTx }
            : {}),
        };
      }
    }

    let ataBroadcast: TreasuryAtaBroadcastSummary | undefined;
    if (
      parsed.ataBroadcast &&
      typeof parsed.ataBroadcast === "object" &&
      typeof parsed.ataBroadcast.signatureBase58 === "string" &&
      (parsed.ataBroadcast.status === "ambiguous" ||
        parsed.ataBroadcast.status === "finalized" ||
        parsed.ataBroadcast.status === "failed") &&
      typeof parsed.ataBroadcast.updatedAt === "number"
    ) {
      ataBroadcast = {
        signatureBase58: parsed.ataBroadcast.signatureBase58,
        ...(typeof parsed.ataBroadcast.blockhash === "string"
          ? { blockhash: parsed.ataBroadcast.blockhash }
          : {}),
        ...(typeof parsed.ataBroadcast.lastValidBlockHeight === "number"
          ? { lastValidBlockHeight: parsed.ataBroadcast.lastValidBlockHeight }
          : {}),
        status: parsed.ataBroadcast.status,
        updatedAt: parsed.ataBroadcast.updatedAt,
      };
    }

    return {
      sid: parsed.sid,
      csrf: parsed.csrf,
      iat: parsed.iat,
      exp: parsed.exp,
      ...(solflare ? { solflare } : {}),
      ...(ataBroadcast ? { ataBroadcast } : {}),
    };
  } catch {
    return null;
  }
}

export function isSecureRequest(request: NextRequest): boolean {
  const proto = request.headers.get("x-forwarded-proto")?.toLowerCase();
  if (proto === "https") return true;
  if (request.nextUrl.protocol === "https:") return true;
  return process.env.NODE_ENV === "production";
}

const APPROVED_VERCEL_HOST_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.vercel\.app$/;
const LOCALHOST_HOST_RE = /^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/;

export function getCanonicalAppOrigin(request: NextRequest): string {
  const rawHost = (
    request.headers.get("x-forwarded-host") ??
    request.headers.get("host") ??
    request.nextUrl.host ??
    ""
  )
    .trim()
    .toLowerCase();

  if (rawHost === "hafnir.systems" || rawHost === "www.hafnir.systems") {
    return "https://www.hafnir.systems";
  }

  if (rawHost === "ata-gate.hafnir.systems") {
    return "https://ata-gate.hafnir.systems";
  }

  const vercelHost = process.env.VERCEL_URL?.trim().toLowerCase();
  const vercelBranchHost = process.env.VERCEL_BRANCH_URL?.trim().toLowerCase();
  if (
    APPROVED_VERCEL_HOST_RE.test(rawHost) ||
    (vercelHost && rawHost === vercelHost) ||
    (vercelBranchHost && rawHost === vercelBranchHost)
  ) {
    return `https://${rawHost}`;
  }

  if (LOCALHOST_HOST_RE.test(rawHost)) {
    const proto = isSecureRequest(request) ? "https" : "http";
    return `${proto}://${rawHost}`;
  }

  throw new Error("Untrusted application origin.");
}

export function attachSessionCookie(
  response: NextResponse,
  request: NextRequest,
  session: TreasuryAtaSession,
): boolean {
  const encrypted = encryptSessionCookie(session);
  if (!encrypted) return false;
  response.cookies.set({
    name: TREASURY_ATA_SESSION_COOKIE,
    value: encrypted,
    httpOnly: true,
    secure: isSecureRequest(request),
    sameSite: "lax",
    path: "/",
    maxAge: Math.max(1, Math.floor((session.exp - Date.now()) / 1000)),
  });
  return true;
}

export function clearSessionCookie(
  response: NextResponse,
  request: NextRequest,
): void {
  response.cookies.set({
    name: TREASURY_ATA_SESSION_COOKIE,
    value: "",
    httpOnly: true,
    secure: isSecureRequest(request),
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export function readSessionFromRequest(
  request: NextRequest,
  now = Date.now(),
): TreasuryAtaSession | null {
  const raw = request.cookies.get(TREASURY_ATA_SESSION_COOKIE)?.value;
  return decryptSessionCookie(raw, now);
}

export function verifySameOrigin(
  request: NextRequest,
  { requireOriginOrReferer = false }: { requireOriginOrReferer?: boolean } = {},
): boolean {
  const host =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!host) return false;

  const expectedProto = isSecureRequest(request) ? "https:" : "http:";
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      const originUrl = new URL(origin);
      return originUrl.protocol === expectedProto && originUrl.host === host;
    } catch {
      return false;
    }
  }

  const referer = request.headers.get("referer");
  if (referer) {
    try {
      const refUrl = new URL(referer);
      return refUrl.protocol === expectedProto && refUrl.host === host;
    } catch {
      return false;
    }
  }

  return !requireOriginOrReferer;
}

export function verifyCsrfHeader(
  request: NextRequest,
  session: TreasuryAtaSession,
): boolean {
  const headerToken = request.headers.get("x-csrf-token")?.trim() ?? "";
  if (!headerToken) return false;
  return constantTimeEqualStrings(headerToken, session.csrf);
}

export async function issueCallbackState(
  session: TreasuryAtaSession,
  now = Date.now(),
): Promise<{ state: string; exp: number }> {
  const state = crypto.randomBytes(16).toString("hex");
  const stateHash = hashCallbackState(state);
  const expMs = Math.min(session.exp, now + STATE_TTL_MS);

  const db = getDb();
  await db.insert(treasuryAtaCallbackStates).values({
    stateHash,
    sessionId: session.sid,
    expiresAt: new Date(expMs),
    createdAt: new Date(now),
  });

  return { state, exp: expMs };
}

export async function consumeCallbackState(
  session: TreasuryAtaSession,
  providedState: string | null | undefined,
  now = Date.now(),
): Promise<{ ok: true } | { ok: false; status: 400 | 403; error: string }> {
  const normalized = providedState?.trim() ?? "";
  if (!/^[a-f0-9]{32}$/.test(normalized)) {
    return { ok: false, status: 400, error: "Malformed callback state." };
  }

  const stateHash = hashCallbackState(normalized);
  const nowDate = new Date(now);
  const db = getDb();

  const updated = await db
    .update(treasuryAtaCallbackStates)
    .set({ consumedAt: nowDate })
    .where(
      and(
        eq(treasuryAtaCallbackStates.stateHash, stateHash),
        eq(treasuryAtaCallbackStates.sessionId, session.sid),
        isNull(treasuryAtaCallbackStates.consumedAt),
        gt(treasuryAtaCallbackStates.expiresAt, nowDate),
      ),
    )
    .returning({ stateHash: treasuryAtaCallbackStates.stateHash });

  if (updated.length !== 1) {
    return {
      ok: false,
      status: 403,
      error: "Invalid, expired, or already-consumed callback state.",
    };
  }

  return { ok: true };
}
