import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { user } from "@/lib/db/schema";

export const ACCOUNT_STATUSES = ["active", "restricted", "suspended"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const PLATFORM_ROLES = ["user", "moderator", "admin"] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export interface UserAccountCapabilities {
  userId: string;
  accountStatus: AccountStatus;
  platformRole: PlatformRole;
  canTrade: boolean;
  canCreateTokens: boolean;
}

export type AuthorizationErrorCode =
  | "UNAUTHENTICATED"
  | "ACCOUNT_NOT_FOUND"
  | "ACCOUNT_SUSPENDED"
  | "ACCOUNT_RESTRICTED"
  | "TRADING_DISABLED"
  | "TOKEN_CREATION_DISABLED"
  | "ADMIN_REQUIRED";

export type AuthorizationResult =
  | { ok: true; capabilities: UserAccountCapabilities }
  | {
      ok: false;
      status: 401 | 403;
      code: AuthorizationErrorCode;
      error: string;
    };

function normalizeAccountStatus(raw: string | null | undefined): AccountStatus {
  if (raw === "restricted" || raw === "suspended" || raw === "active") {
    return raw;
  }
  return "active";
}

function normalizePlatformRole(raw: string | null | undefined): PlatformRole {
  if (raw === "moderator" || raw === "admin" || raw === "user") {
    return raw;
  }
  return "user";
}

/**
 * Normalizes a persisted user record into a typed capability snapshot.
 */
export function toUserAccountCapabilities(row: {
  id: string;
  accountStatus?: string | null;
  platformRole?: string | null;
  canTrade?: boolean | null;
  canCreateTokens?: boolean | null;
}): UserAccountCapabilities {
  return {
    userId: row.id,
    accountStatus: normalizeAccountStatus(row.accountStatus),
    platformRole: normalizePlatformRole(row.platformRole),
    canTrade: row.canTrade ?? true,
    canCreateTokens: row.canCreateTokens ?? true,
  };
}

/**
 * Blocks suspended accounts from authenticated product actions and profile mutations.
 * Active and restricted accounts pass this check.
 */
export function checkNotSuspended(
  capabilities: UserAccountCapabilities,
): AuthorizationResult {
  if (capabilities.accountStatus === "suspended") {
    return {
      ok: false,
      status: 403,
      code: "ACCOUNT_SUSPENDED",
      error: "Forbidden: Your account is suspended.",
    };
  }
  return { ok: true, capabilities };
}

/**
 * Enforces trading eligibility: account must be active and have `canTrade = true`.
 */
export function checkTradingCapability(
  capabilities: UserAccountCapabilities,
): AuthorizationResult {
  if (capabilities.accountStatus === "suspended") {
    return {
      ok: false,
      status: 403,
      code: "ACCOUNT_SUSPENDED",
      error: "Forbidden: Your account is suspended and cannot trade.",
    };
  }
  if (capabilities.accountStatus === "restricted") {
    return {
      ok: false,
      status: 403,
      code: "ACCOUNT_RESTRICTED",
      error: "Forbidden: Your account is restricted from trading.",
    };
  }
  if (!capabilities.canTrade) {
    return {
      ok: false,
      status: 403,
      code: "TRADING_DISABLED",
      error: "Forbidden: Trading is disabled for this account.",
    };
  }
  return { ok: true, capabilities };
}

/**
 * Enforces token-creation eligibility: account must be active and have `canCreateTokens = true`.
 */
export function checkTokenCreationCapability(
  capabilities: UserAccountCapabilities,
): AuthorizationResult {
  if (capabilities.accountStatus === "suspended") {
    return {
      ok: false,
      status: 403,
      code: "ACCOUNT_SUSPENDED",
      error: "Forbidden: Your account is suspended and cannot create tokens.",
    };
  }
  if (capabilities.accountStatus === "restricted") {
    return {
      ok: false,
      status: 403,
      code: "ACCOUNT_RESTRICTED",
      error: "Forbidden: Your account is restricted from creating tokens.",
    };
  }
  if (!capabilities.canCreateTokens) {
    return {
      ok: false,
      status: 403,
      code: "TOKEN_CREATION_DISABLED",
      error: "Forbidden: Token creation is disabled for this account.",
    };
  }
  return { ok: true, capabilities };
}

/**
 * Enforces administrator eligibility: account must be active and have `platformRole = "admin"`.
 */
export function checkAdminCapability(
  capabilities: UserAccountCapabilities,
): AuthorizationResult {
  if (capabilities.accountStatus === "suspended") {
    return {
      ok: false,
      status: 403,
      code: "ACCOUNT_SUSPENDED",
      error: "Forbidden: Your account is suspended.",
    };
  }
  if (capabilities.accountStatus === "restricted") {
    return {
      ok: false,
      status: 403,
      code: "ACCOUNT_RESTRICTED",
      error: "Forbidden: Your account is restricted.",
    };
  }
  if (capabilities.platformRole !== "admin") {
    return {
      ok: false,
      status: 403,
      code: "ADMIN_REQUIRED",
      error: "Forbidden: Administrator access required.",
    };
  }
  return { ok: true, capabilities };
}

/**
 * Fetches live account status, role, and capabilities from the database so
 * enforcement cannot be bypassed by stale session cookie caches.
 */
export async function getUserAccountCapabilities(
  userId: string,
): Promise<UserAccountCapabilities | null> {
  if (!userId.trim()) {
    return null;
  }

  const db = getDb();
  const row = await db.query.user.findFirst({
    where: eq(user.id, userId),
    columns: {
      id: true,
      accountStatus: true,
      platformRole: true,
      canTrade: true,
      canCreateTokens: true,
    },
  });

  if (!row) {
    return null;
  }

  return toUserAccountCapabilities(row);
}

async function resolveCapabilitiesOrFail(
  userId: string,
): Promise<AuthorizationResult> {
  if (!userId.trim()) {
    return {
      ok: false,
      status: 401,
      code: "UNAUTHENTICATED",
      error: "Unauthorized: authenticated user required.",
    };
  }

  const capabilities = await getUserAccountCapabilities(userId);
  if (!capabilities) {
    return {
      ok: false,
      status: 401,
      code: "ACCOUNT_NOT_FOUND",
      error: "Unauthorized: authenticated user account not found.",
    };
  }

  return { ok: true, capabilities };
}

/**
 * Server-side guard for authenticated product actions and profile mutations.
 */
export async function requireNotSuspended(
  userId: string,
): Promise<AuthorizationResult> {
  const resolved = await resolveCapabilitiesOrFail(userId);
  if (!resolved.ok) return resolved;
  return checkNotSuspended(resolved.capabilities);
}

/**
 * Server-side guard for trading preparation and execution services.
 */
export async function requireTradingCapability(
  userId: string,
): Promise<AuthorizationResult> {
  const resolved = await resolveCapabilitiesOrFail(userId);
  if (!resolved.ok) return resolved;
  return checkTradingCapability(resolved.capabilities);
}

/**
 * Server-side guard for token-creation and launchpad services.
 */
export async function requireTokenCreationCapability(
  userId: string,
): Promise<AuthorizationResult> {
  const resolved = await resolveCapabilitiesOrFail(userId);
  if (!resolved.ok) return resolved;
  return checkTokenCreationCapability(resolved.capabilities);
}

/**
 * Server-side guard for administrator-only API routes and services.
 */
export async function requireAdminCapability(
  userId: string,
): Promise<AuthorizationResult> {
  const resolved = await resolveCapabilitiesOrFail(userId);
  if (!resolved.ok) return resolved;
  return checkAdminCapability(resolved.capabilities);
}
