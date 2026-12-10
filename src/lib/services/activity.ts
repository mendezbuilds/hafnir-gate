import crypto from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { platformActivity } from "@/lib/db/schema";

export type ActivityCategory =
  | "account"
  | "wallet"
  | "profile"
  | "trading"
  | "launchpad";

export type ActivityProductCategory =
  | "spot"
  | "trench"
  | "perp"
  | "launchpad"
  | "wallet"
  | "account"
  | "profile";

export type ActivityEventStatus =
  | "pending"
  | "confirmed"
  | "failed"
  | "completed";

export const PLATFORM_ACTIVITY_EVENTS = {
  ACCOUNT_CREATED_WALLET: "account_created_wallet",
  WALLET_AUTHENTICATED: "wallet_authenticated",
  WALLET_LINKED: "wallet_linked",
  WALLET_UNLINKED: "wallet_unlinked",
  PROFILE_UPDATED: "profile_updated",
  SOLANA_SWAP_CONFIRMED: "solana_swap_confirmed",
  ROBINHOOD_SWAP_CONFIRMED: "robinhood_swap_confirmed",
  SOLANA_SWAP_FAILED: "solana_swap_failed",
  ROBINHOOD_SWAP_FAILED: "robinhood_swap_failed",
  TOKEN_LAUNCH_PREPARED: "token_launch_prepared",
  TOKEN_LAUNCH_CONFIRMED: "token_launch_confirmed",
  TOKEN_LAUNCH_FAILED: "token_launch_failed",
  PERP_PREVIEW_VIEWED: "perp_preview_viewed",
} as const;

export type PlatformActivityEventType =
  (typeof PLATFORM_ACTIVITY_EVENTS)[keyof typeof PLATFORM_ACTIVITY_EVENTS];

export interface PlatformActivityRecord {
  id: string;
  category: ActivityCategory;
  eventType: string;
  title: string;
  detail: string;
  metadata: string | null;
  createdAt: string;
}

const SENSITIVE_METADATA_KEYS = new Set([
  "password",
  "accesstoken",
  "access_token",
  "refreshtoken",
  "refresh_token",
  "idtoken",
  "id_token",
  "secret",
  "privatekey",
  "private_key",
  "seed",
  "mnemonic",
  "otp",
  "cookie",
  "sessiontoken",
  "session_token",
]);

/**
 * Strips private/auth-secret fields from activity metadata before persistence.
 */
export function sanitizeActivityMetadata(
  metadata?: Record<string, unknown>,
): Record<string, unknown> | null {
  if (!metadata) return null;
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (SENSITIVE_METADATA_KEYS.has(key.toLowerCase())) {
      continue;
    }
    if (value !== undefined) {
      cleaned[key] = value;
    }
  }
  return Object.keys(cleaned).length > 0 ? cleaned : null;
}

export function parseActivityMetadata(
  raw: string | null,
): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export interface BuildPlatformActivityInput {
  id?: string;
  userId: string;
  category: ActivityCategory;
  eventType: string;
  title: string;
  detail: string;
  metadata?: Record<string, unknown>;
}

export function buildPlatformActivityValues(
  params: BuildPlatformActivityInput,
): typeof platformActivity.$inferInsert {
  const sanitized = sanitizeActivityMetadata(params.metadata);
  return {
    id: params.id?.trim() || crypto.randomUUID(),
    userId: params.userId,
    category: params.category,
    eventType: params.eventType,
    title: params.title,
    detail: params.detail,
    metadata: sanitized ? JSON.stringify(sanitized) : null,
  };
}

/**
 * Persists a real user platform activity event. Never throws so primary flows remain resilient.
 */
export async function recordPlatformActivity(
  params: BuildPlatformActivityInput,
): Promise<void> {
  if (!process.env.DATABASE_URL || !params.userId.trim()) return;

  try {
    const db = getDb();
    const values = buildPlatformActivityValues(params);
    await db.insert(platformActivity).values(values);
  } catch (err) {
    console.warn("[HAFNIR Activity] Failed to record activity:", err);
  }
}

/**
 * Persists an idempotent platform activity event keyed by deterministic `id`.
 * Repeated callbacks or confirmations will not create duplicate activity records.
 */
export async function recordIdempotentPlatformActivity(
  params: BuildPlatformActivityInput & { id: string },
): Promise<void> {
  if (!process.env.DATABASE_URL || !params.userId.trim() || !params.id.trim()) {
    return;
  }

  try {
    const db = getDb();
    const values = buildPlatformActivityValues(params);
    await db
      .insert(platformActivity)
      .values(values)
      .onConflictDoNothing({ target: platformActivity.id });
  } catch (err) {
    console.warn("[HAFNIR Activity] Failed to record idempotent activity:", err);
  }
}

/**
 * Returns actual recorded platform activity for an authenticated user.
 */
export async function getUserPlatformActivity(
  userId: string,
  limit = 15,
): Promise<PlatformActivityRecord[]> {
  if (!process.env.DATABASE_URL || !userId.trim()) return [];

  const db = getDb();
  const rows = await db.query.platformActivity.findMany({
    where: eq(platformActivity.userId, userId),
    orderBy: [desc(platformActivity.createdAt)],
    limit,
  });

  return rows.map((row) => ({
    id: row.id,
    category: row.category as ActivityCategory,
    eventType: row.eventType,
    title: row.title,
    detail: row.detail,
    metadata: row.metadata,
    createdAt: row.createdAt.toISOString(),
  }));
}
