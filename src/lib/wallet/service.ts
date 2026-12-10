import crypto from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { resolveTrustedOrigins } from "@/lib/auth/origins";
import { getDb } from "@/lib/db";
import { account, user, walletIdentity, walletNonce } from "@/lib/db/schema";
import { isGoogleOAuthConfigured } from "@/lib/env";
import { recordPlatformActivity } from "@/lib/services/activity";
import {
  isSupportedChain,
  normalizeWalletAddress,
  type ChainFamily,
} from "./chains";
import { buildWalletAuthMessage, type WalletNoncePurpose } from "./message";
import { verifyWalletSignature } from "./verify-signature";

const NONCE_TTL_MS = 5 * 60 * 1000;

function resolveServerOrigin(): { domain: string; uri: string } {
  const raw =
    process.env.BETTER_AUTH_URL ??
    process.env.NEXT_PUBLIC_APP_URL ??
    "http://localhost:3000";
  try {
    const parsed = new URL(raw);
    return { domain: parsed.host, uri: parsed.origin };
  } catch {
    return { domain: "localhost:3000", uri: "http://localhost:3000" };
  }
}

export async function requireOwnedWallet(params: {
  userId: string;
  chainFamily: ChainFamily;
  address: string;
}): Promise<
  | {
      ok: true;
      wallet: typeof walletIdentity.$inferSelect;
      address: string;
      addressNormalized: string;
    }
  | { ok: false; status: number; error: string }
> {
  if (!params.userId.trim()) {
    return {
      ok: false,
      status: 401,
      error: "Unauthorized: authenticated user required.",
    };
  }

  let normalized;
  try {
    normalized = normalizeWalletAddress(params.chainFamily, params.address);
  } catch (err) {
    return {
      ok: false,
      status: 400,
      error: err instanceof Error ? err.message : "Invalid wallet address.",
    };
  }

  const db = getDb();
  const linkedWallet = await db.query.walletIdentity.findFirst({
    where: and(
      eq(walletIdentity.chainFamily, params.chainFamily),
      eq(walletIdentity.addressNormalized, normalized.addressNormalized),
    ),
  });

  if (!linkedWallet || linkedWallet.userId !== params.userId) {
    return {
      ok: false,
      status: 403,
      error: `Forbidden: ${params.chainFamily === "solana" ? "Solana" : "EVM"} wallet is not linked to your authenticated HAFNIR account.`,
    };
  }

  return {
    ok: true,
    wallet: linkedWallet,
    address: normalized.address,
    addressNormalized: normalized.addressNormalized,
  };
}

export async function issueWalletNonce(params: {
  chainFamily: ChainFamily;
  chainId: string;
  address: string;
  purpose: WalletNoncePurpose;
  requestedByUserId?: string;
  origin?: string;
}) {
  if (!isSupportedChain(params.chainFamily, params.chainId)) {
    throw new Error(`Unsupported ${params.chainFamily.toUpperCase()} network.`);
  }

  if (params.purpose === "link" && !params.requestedByUserId?.trim()) {
    throw new Error(
      "Authenticated user ID is required to issue a wallet-linking challenge.",
    );
  }

  const normalized = normalizeWalletAddress(params.chainFamily, params.address);
  const nonce = crypto.randomBytes(24).toString("hex");
  const now = Date.now();
  const issuedAt = new Date(now).toISOString();
  const expiresAtDate = new Date(now + NONCE_TTL_MS);
  const expiresAt = expiresAtDate.toISOString();

  const baseUrl =
    process.env.BETTER_AUTH_URL ??
    process.env.NEXT_PUBLIC_APP_URL ??
    "http://localhost:3000";
  let { domain, uri } = resolveServerOrigin();
  if (params.origin) {
    let originUrl: URL;
    try {
      originUrl = new URL(params.origin);
    } catch {
      throw new Error("Untrusted request origin for wallet authentication.");
    }
    const allowedOrigins = resolveTrustedOrigins(baseUrl, params.origin);
    if (!allowedOrigins.includes(originUrl.origin)) {
      throw new Error("Untrusted request origin for wallet authentication.");
    }
    domain = originUrl.host;
    uri = originUrl.origin;
  }

  const message = buildWalletAuthMessage({
    domain,
    uri,
    address: normalized.address,
    chainFamily: params.chainFamily,
    chainId: params.chainId,
    nonce,
    purpose: params.purpose,
    issuedAt,
    expiresAt,
  });

  const db = getDb();
  await db.insert(walletNonce).values({
    id: crypto.randomUUID(),
    nonce,
    chainFamily: params.chainFamily,
    chainId: params.chainId,
    addressNormalized: normalized.addressNormalized,
    purpose: params.purpose,
    requestedByUserId:
      params.purpose === "link" ? params.requestedByUserId! : null,
    message,
    expiresAt: expiresAtDate,
  });

  return {
    nonce,
    message,
    expiresAt,
  };
}

export async function consumeAndVerifyWalletNonce(params: {
  nonce: string;
  chainFamily: ChainFamily;
  chainId: string;
  address: string;
  signature: string;
  expectedPurpose: WalletNoncePurpose;
  expectedUserId?: string;
}): Promise<
  | { ok: true; address: string; addressNormalized: string }
  | { ok: false; error: string }
> {
  if (params.expectedPurpose === "link" && !params.expectedUserId?.trim()) {
    return {
      ok: false,
      error: "Authenticated user ID is required for wallet linking.",
    };
  }

  let normalized;
  try {
    normalized = normalizeWalletAddress(params.chainFamily, params.address);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Invalid wallet address.",
    };
  }

  const db = getDb();
  const now = new Date();

  const whereConditions = [
    eq(walletNonce.nonce, params.nonce),
    eq(walletNonce.chainFamily, params.chainFamily),
    eq(walletNonce.chainId, params.chainId),
    eq(walletNonce.addressNormalized, normalized.addressNormalized),
    eq(walletNonce.purpose, params.expectedPurpose),
    isNull(walletNonce.usedAt),
    gt(walletNonce.expiresAt, now),
  ];

  if (params.expectedPurpose === "link" && params.expectedUserId) {
    whereConditions.push(
      eq(walletNonce.requestedByUserId, params.expectedUserId),
    );
  }

  // Atomic single-use consumption prevents concurrent nonce replay
  const [consumed] = await db
    .update(walletNonce)
    .set({ usedAt: now })
    .where(and(...whereConditions))
    .returning();

  if (!consumed) {
    return {
      ok: false,
      error: "Authentication challenge is invalid, expired, or already used.",
    };
  }

  const valid = await verifyWalletSignature({
    chainFamily: params.chainFamily,
    address: normalized.address,
    message: consumed.message,
    signature: params.signature,
  });

  if (!valid) {
    return {
      ok: false,
      error: "Wallet signature verification failed.",
    };
  }

  return {
    ok: true,
    address: normalized.address,
    addressNormalized: normalized.addressNormalized,
  };
}

export async function authenticateWithWallet(params: {
  nonce: string;
  chainFamily: ChainFamily;
  chainId: string;
  address: string;
  signature: string;
  walletProvider: string;
}): Promise<
  | {
      ok: true;
      user: typeof user.$inferSelect;
      isNewUser: boolean;
      needsOnboarding: boolean;
    }
  | { ok: false; error: string }
> {
  if (!isSupportedChain(params.chainFamily, params.chainId)) {
    return {
      ok: false,
      error: `Unsupported ${params.chainFamily.toUpperCase()} network.`,
    };
  }

  const verified = await consumeAndVerifyWalletNonce({
    nonce: params.nonce,
    chainFamily: params.chainFamily,
    chainId: params.chainId,
    address: params.address,
    signature: params.signature,
    expectedPurpose: "auth",
  });

  if (!verified.ok) {
    return verified;
  }

  const db = getDb();
  const existingWallet = await db.query.walletIdentity.findFirst({
    where: and(
      eq(walletIdentity.chainFamily, params.chainFamily),
      eq(walletIdentity.addressNormalized, verified.addressNormalized),
    ),
  });

  if (existingWallet) {
    const existingUser = await db.query.user.findFirst({
      where: eq(user.id, existingWallet.userId),
    });

    if (!existingUser) {
      return { ok: false, error: "Associated HAFNIR account not found." };
    }

    await db
      .update(walletIdentity)
      .set({
        lastUsedAt: new Date(),
        chainId: params.chainId,
        walletProvider: params.walletProvider,
      })
      .where(eq(walletIdentity.id, existingWallet.id));

    await recordPlatformActivity({
      userId: existingUser.id,
      category: "wallet",
      eventType: "wallet_authenticated",
      title: "Signed in with wallet",
      detail: `Authenticated via ${params.walletProvider} (${params.chainFamily.toUpperCase()})`,
      metadata: { chainFamily: params.chainFamily, chainId: params.chainId },
    });

    return {
      ok: true,
      user: existingUser,
      isNewUser: false,
      needsOnboarding: !existingUser.onboardingCompleted,
    };
  }

  const userId = crypto.randomUUID();
  const [createdUser] = await db
    .insert(user)
    .values({
      id: userId,
      name: "HAFNIR Trader",
      email: null,
      emailVerified: false,
      onboardingCompleted: false,
    })
    .returning();

  try {
    await db.insert(walletIdentity).values({
      id: crypto.randomUUID(),
      userId,
      chainFamily: params.chainFamily,
      chainId: params.chainId,
      address: verified.address,
      addressNormalized: verified.addressNormalized,
      walletProvider: params.walletProvider,
      isPrimary: true,
    });
  } catch (err) {
    // Compensating rollback for neon-http driver (no interactive transactions)
    await db.delete(user).where(eq(user.id, userId)).catch(() => {});
    throw err;
  }

  await recordPlatformActivity({
    userId: createdUser.id,
    category: "account",
    eventType: "account_created_wallet",
    title: "HAFNIR account created",
    detail: `Created via ${params.walletProvider} (${params.chainFamily.toUpperCase()})`,
    metadata: { chainFamily: params.chainFamily, chainId: params.chainId },
  });

  return {
    ok: true,
    user: createdUser,
    isNewUser: true,
    needsOnboarding: true,
  };
}

export async function linkWalletToAuthenticatedUser(params: {
  userId: string;
  nonce: string;
  chainFamily: ChainFamily;
  chainId: string;
  address: string;
  signature: string;
  walletProvider: string;
}): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  if (!isSupportedChain(params.chainFamily, params.chainId)) {
    return {
      ok: false,
      status: 400,
      error: `Unsupported ${params.chainFamily.toUpperCase()} network.`,
    };
  }

  const verified = await consumeAndVerifyWalletNonce({
    nonce: params.nonce,
    chainFamily: params.chainFamily,
    chainId: params.chainId,
    address: params.address,
    signature: params.signature,
    expectedPurpose: "link",
    expectedUserId: params.userId,
  });

  if (!verified.ok) {
    return { ok: false, status: 401, error: verified.error };
  }

  const db = getDb();
  const existing = await db.query.walletIdentity.findFirst({
    where: and(
      eq(walletIdentity.chainFamily, params.chainFamily),
      eq(walletIdentity.addressNormalized, verified.addressNormalized),
    ),
  });

  if (existing) {
    if (existing.userId === params.userId) {
      return { ok: true };
    }
    return {
      ok: false,
      status: 409,
      error: "This wallet is already linked to another HAFNIR account.",
    };
  }

  const userWallets = await db.query.walletIdentity.findMany({
    where: eq(walletIdentity.userId, params.userId),
  });

  await db.insert(walletIdentity).values({
    id: crypto.randomUUID(),
    userId: params.userId,
    chainFamily: params.chainFamily,
    chainId: params.chainId,
    address: verified.address,
    addressNormalized: verified.addressNormalized,
    walletProvider: params.walletProvider,
    isPrimary: !userWallets.some((w) => w.chainFamily === params.chainFamily),
  });

  await recordPlatformActivity({
    userId: params.userId,
    category: "wallet",
    eventType: "wallet_linked",
    title: "External wallet linked",
    detail: `Linked ${params.walletProvider} (${params.chainFamily.toUpperCase()})`,
    metadata: { chainFamily: params.chainFamily, chainId: params.chainId },
  });

  return { ok: true };
}

/**
 * Safely unlinks a wallet from an authenticated user:
 * - Requires a verified fallback auth method (OAuth/account or verified email) or another linked wallet
 * - Uses atomic conditional DELETE + same-family primary promotion inside db.batch()
 * - Prevents concurrent unlink races from locking out the user
 */
export async function unlinkWalletForUser(params: {
  userId: string;
  walletId: string;
}): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const db = getDb();

  const [dbUser, authAccounts, wallets] = await Promise.all([
    db.query.user.findFirst({
      where: eq(user.id, params.userId),
      columns: { email: true, emailVerified: true },
    }),
    db.query.account.findMany({
      where: eq(account.userId, params.userId),
      columns: { id: true, providerId: true },
    }),
    db.query.walletIdentity.findMany({
      where: eq(walletIdentity.userId, params.userId),
    }),
  ]);

  const target = wallets.find((w) => w.id === params.walletId);
  if (!target) {
    return { ok: false, status: 404, error: "Wallet not found" };
  }

  const googleOAuthEnabled = isGoogleOAuthConfigured();
  const hasVerifiedEmail = Boolean(dbUser?.email && dbUser.emailVerified);
  const hasUsableOAuth =
    googleOAuthEnabled &&
    authAccounts.some((a) => a.providerId === "google");
  const hasNonWalletLogin = hasUsableOAuth || hasVerifiedEmail;

  if (wallets.length <= 1 && !hasNonWalletLogin) {
    return {
      ok: false,
      status: 400,
      error:
        "Cannot unlink your only authentication method. Add and verify an email or link another wallet first.",
    };
  }

  let deletedCount = 0;

  if (
    typeof (db as { batch?: unknown }).batch === "function" &&
    typeof (db as { execute?: unknown }).execute === "function"
  ) {
    // Acquire row-level lock on user row first so concurrent unlinks serialize
    const lockUserQuery = db.execute(sql`
      SELECT "id" FROM "user"
      WHERE "id" = ${params.userId}
      FOR UPDATE
    `);

    const deleteQuery = db.execute(sql`
      DELETE FROM "wallet_identity"
      WHERE "id" = ${params.walletId}
        AND "user_id" = ${params.userId}
        AND (
          EXISTS (
            SELECT 1 FROM "user"
            WHERE "id" = ${params.userId}
              AND "email" IS NOT NULL
              AND "email_verified" = true
          )
          OR (
            ${googleOAuthEnabled}::boolean = true
            AND EXISTS (
              SELECT 1 FROM "account"
              WHERE "user_id" = ${params.userId}
                AND "provider_id" = 'google'
            )
          )
          OR (
            SELECT COUNT(*) FROM "wallet_identity"
            WHERE "user_id" = ${params.userId}
          ) > 1
        )
      RETURNING "id"
    `);

    const queries: unknown[] = [lockUserQuery, deleteQuery];
    if (target.isPrimary) {
      queries.push(
        db.execute(sql`
          UPDATE "wallet_identity"
          SET "is_primary" = true
          WHERE "id" = (
            SELECT "id" FROM "wallet_identity"
            WHERE "user_id" = ${params.userId}
              AND "chain_family" = ${target.chainFamily}
              AND "id" <> ${params.walletId}
            ORDER BY "created_at" ASC, "id" ASC
            LIMIT 1
          )
          AND NOT EXISTS (
            SELECT 1 FROM "wallet_identity"
            WHERE "user_id" = ${params.userId}
              AND "chain_family" = ${target.chainFamily}
              AND "is_primary" = true
          )
        `),
      );
    }

    const batchRes = await (
      db as unknown as { batch: (q: unknown[]) => Promise<unknown[]> }
    ).batch(queries);
    const deleteRes = batchRes[1] as
      | { rows?: unknown[] }
      | unknown[]
      | undefined;
    deletedCount = Array.isArray(deleteRes)
      ? deleteRes.length
      : Array.isArray(deleteRes?.rows)
        ? deleteRes.rows.length
        : 0;
  } else {
    const deletedRows = await db
      .delete(walletIdentity)
      .where(
        and(
          eq(walletIdentity.id, params.walletId),
          eq(walletIdentity.userId, params.userId),
        ),
      )
      .returning({ id: walletIdentity.id });
    deletedCount = deletedRows.length;

    if (deletedCount > 0 && target.isPrimary) {
      const remainingSameFamily = wallets.find(
        (w) =>
          w.id !== params.walletId && w.chainFamily === target.chainFamily,
      );
      if (remainingSameFamily) {
        await db
          .update(walletIdentity)
          .set({ isPrimary: true })
          .where(
            and(
              eq(walletIdentity.id, remainingSameFamily.id),
              eq(walletIdentity.userId, params.userId),
            ),
          );
      }
    }
  }

  if (deletedCount === 0) {
    return {
      ok: false,
      status: 400,
      error:
        "Cannot unlink your only authentication method. Add and verify an email or link another wallet first.",
    };
  }

  await recordPlatformActivity({
    userId: params.userId,
    category: "wallet",
    eventType: "wallet_unlinked",
    title: "External wallet unlinked",
    detail: `Unlinked ${target.walletProvider} (${target.chainFamily.toUpperCase()})`,
  });

  return { ok: true };
}
