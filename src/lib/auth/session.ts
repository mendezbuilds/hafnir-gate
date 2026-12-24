import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "./auth";
import {
  requireAdminCapability,
  type UserAccountCapabilities,
} from "./authorization";

export interface AuthenticatedUser {
  id: string;
  name: string;
  username?: string | null;
  email?: string | null;
  emailVerified: boolean;
  image?: string | null;
  onboardingCompleted?: boolean;
  preferredMarketChain?: string;
  accountStatus?: "active" | "restricted" | "suspended";
  platformRole?: "user" | "moderator" | "admin";
  canTrade?: boolean;
  canCreateTokens?: boolean;
  bio?: string | null;
  websiteUrl?: string | null;
  xHandle?: string | null;
  isPublicProfile?: boolean;
}

export interface ServerAuthSession {
  user: AuthenticatedUser;
  session: {
    id: string;
    expiresAt: Date;
    userId: string;
  };
}

/**
 * Retrieves the current Better Auth session on the server, returning null if unauthenticated
 * or if the database is not yet configured.
 */
export async function getServerSession(): Promise<ServerAuthSession | null> {
  if (!process.env.DATABASE_URL) {
    return null;
  }

  try {
    const auth = getAuth();
    const reqHeaders = await headers();
    const result = await auth.api.getSession({
      headers: reqHeaders,
    });
    if (!result) return null;

    const session = result as ServerAuthSession;
    if (needsProfileOnboarding(session.user)) {
      const freshResult = await auth.api.getSession({
        headers: reqHeaders,
        query: { disableCookieCache: true },
      });
      if (!freshResult) return null;
      return freshResult as ServerAuthSession;
    }

    return session;
  } catch {
    return null;
  }
}

export function needsProfileOnboarding(user: AuthenticatedUser): boolean {
  return !user.username?.trim() || user.onboardingCompleted === false;
}

/**
 * Enforces authentication for protected Server Components / layouts, redirecting to /login.
 */
export async function requireServerSession(
  callbackPath = "/dashboard",
): Promise<ServerAuthSession> {
  const session = await getServerSession();
  if (!session) {
    const target = encodeURIComponent(callbackPath);
    redirect(`/login?callbackUrl=${target}`);
  }
  return session;
}

/**
 * Enforces both Better Auth authentication (401) and live DB admin role check (403)
 * for administrator API routes.
 */
export async function requireAdminSession(): Promise<
  | {
      ok: true;
      session: ServerAuthSession;
      capabilities: UserAccountCapabilities;
    }
  | { ok: false; status: 401 | 403; error: string }
> {
  const session = await getServerSession();
  if (!session) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }

  const authz = await requireAdminCapability(session.user.id);
  if (!authz.ok) {
    return { ok: false, status: authz.status, error: authz.error };
  }

  return { ok: true, session, capabilities: authz.capabilities };
}
