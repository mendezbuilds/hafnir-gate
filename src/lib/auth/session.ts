import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "./auth";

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
