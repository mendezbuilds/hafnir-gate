import { and, eq, ne } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth/auth";
import { requireNotSuspended } from "@/lib/auth/authorization";
import { getServerSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { user } from "@/lib/db/schema";
import {
  findDisallowedProfileFields,
  normalizeProfilePatchAliases,
  normalizeUsername,
  profilePatchSchema,
} from "@/lib/profile/validation";
import { recordPlatformActivity } from "@/lib/services/activity";

const PROFILE_USER_COLUMNS = {
  id: true,
  name: true,
  username: true,
  email: true,
  emailVerified: true,
  image: true,
  onboardingCompleted: true,
  preferredMarketChain: true,
  bio: true,
  websiteUrl: true,
  xHandle: true,
  isPublicProfile: true,
  accountStatus: true,
  platformRole: true,
  canTrade: true,
  canCreateTokens: true,
  createdAt: true,
  updatedAt: true,
} as const;

function serializeProfileUser(row: {
  id: string;
  name: string;
  username: string | null;
  email: string | null;
  emailVerified: boolean;
  image: string | null;
  onboardingCompleted: boolean;
  preferredMarketChain: string;
  bio: string | null;
  websiteUrl: string | null;
  xHandle: string | null;
  isPublicProfile: boolean;
  accountStatus: string;
  platformRole: string;
  canTrade: boolean;
  canCreateTokens: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}) {
  return {
    id: row.id,
    name: row.name,
    username: row.username,
    email: row.email,
    emailVerified: row.emailVerified,
    image: row.image,
    onboardingCompleted: row.onboardingCompleted,
    preferredMarketChain: row.preferredMarketChain,
    bio: row.bio,
    websiteUrl: row.websiteUrl,
    xHandle: row.xHandle,
    isPublicProfile: row.isPublicProfile,
    accountStatus: row.accountStatus,
    platformRole: row.platformRole,
    canTrade: row.canTrade,
    canCreateTokens: row.canCreateTokens,
    createdAt: row.createdAt ? row.createdAt.toISOString() : undefined,
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : undefined,
  };
}

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = getDb();
  const dbUser = await db.query.user.findFirst({
    where: eq(user.id, session.user.id),
    columns: PROFILE_USER_COLUMNS,
  });

  if (!dbUser) {
    return NextResponse.json({ error: "Account not found" }, { status: 404 });
  }

  return NextResponse.json({
    user: serializeProfileUser(dbUser),
  });
}

export async function PATCH(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const authz = await requireNotSuspended(session.user.id);
  if (!authz.ok) {
    return NextResponse.json({ error: authz.error }, { status: authz.status });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid profile payload" }, { status: 400 });
  }

  const rawBody = body as Record<string, unknown>;
  const disallowedFields = findDisallowedProfileFields(rawBody);
  if (disallowedFields.length > 0) {
    return NextResponse.json(
      {
        error: "Cannot modify server-controlled account fields",
        fields: disallowedFields,
      },
      { status: 400 },
    );
  }

  const aliased = normalizeProfilePatchAliases(rawBody);
  if (!aliased.ok) {
    return NextResponse.json({ error: aliased.error }, { status: 400 });
  }

  const parsed = profilePatchSchema.safeParse(aliased.data);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid profile input",
        issues: parsed.error.issues,
      },
      { status: 400 },
    );
  }

  const db = getDb();
  const currentUser = await db.query.user.findFirst({
    where: eq(user.id, session.user.id),
    columns: PROFILE_USER_COLUMNS,
  });

  if (!currentUser) {
    return NextResponse.json({ error: "Account not found" }, { status: 404 });
  }

  const nextUsername = parsed.data.username ?? currentUser.username;
  if (!nextUsername) {
    return NextResponse.json(
      { error: "Username is required" },
      { status: 400 },
    );
  }

  const normalizedUsername = normalizeUsername(nextUsername);

  if (parsed.data.username !== undefined) {
    const usernameCollision = await db.query.user.findFirst({
      where: and(
        eq(user.usernameNormalized, normalizedUsername),
        ne(user.id, session.user.id),
      ),
      columns: { id: true },
    });

    if (usernameCollision) {
      return NextResponse.json(
        { error: "Username is already taken" },
        { status: 409 },
      );
    }
  }

  const nextEmail =
    parsed.data.email !== undefined
      ? parsed.data.email.trim() || null
      : currentUser.email;
  const emailChanged =
    parsed.data.email !== undefined &&
    nextEmail !== null &&
    nextEmail !== (currentUser.email ?? null);

  if (parsed.data.email !== undefined && nextEmail) {
    const emailCollision = await db.query.user.findFirst({
      where: and(eq(user.email, nextEmail), ne(user.id, session.user.id)),
      columns: { id: true },
    });
    if (emailCollision) {
      return NextResponse.json(
        { error: "Email address is already associated with another account" },
        { status: 409 },
      );
    }
  }

  const nextName =
    parsed.data.name !== undefined
      ? parsed.data.name.trim() ||
        (currentUser.name && currentUser.name !== "HAFNIR Trader"
          ? currentUser.name
          : nextUsername)
      : currentUser.name;

  const nextImage =
    parsed.data.image !== undefined
      ? parsed.data.image.trim() || null
      : currentUser.image;

  const updateSet: {
    username: string;
    usernameNormalized: string;
    name: string;
    email: string | null;
    emailVerified: boolean;
    image: string | null;
    onboardingCompleted: boolean;
    bio?: string | null;
    websiteUrl?: string | null;
    xHandle?: string | null;
    isPublicProfile?: boolean;
  } = {
    username: nextUsername,
    usernameNormalized: normalizedUsername,
    name: nextName,
    email: nextEmail ?? currentUser.email ?? null,
    emailVerified: emailChanged ? false : currentUser.emailVerified,
    image: nextImage,
    onboardingCompleted: true,
  };

  if (parsed.data.bio !== undefined) {
    updateSet.bio = parsed.data.bio;
  }
  if (parsed.data.websiteUrl !== undefined) {
    updateSet.websiteUrl = parsed.data.websiteUrl;
  }
  if (parsed.data.xHandle !== undefined) {
    updateSet.xHandle = parsed.data.xHandle;
  }
  if (parsed.data.isPublicProfile !== undefined) {
    updateSet.isPublicProfile = parsed.data.isPublicProfile;
  }

  const [updated] = await db
    .update(user)
    .set(updateSet)
    .where(eq(user.id, session.user.id))
    .returning();

  await recordPlatformActivity({
    userId: session.user.id,
    category: "profile",
    eventType: "profile_updated",
    title: "Profile updated",
    detail: `Username set to @${updated.username}`,
  });

  let verificationSent = false;
  if (emailChanged && nextEmail) {
    try {
      await getAuth().api.sendVerificationEmail({
        body: {
          email: nextEmail,
          callbackURL: "/verify-email",
        },
      });
      verificationSent = true;
    } catch (err) {
      console.error("[HAFNIR Profile] Failed to trigger email verification:", err);
    }
  }

  const response = NextResponse.json({
    user: serializeProfileUser(updated),
    verificationSent,
  });

  // Refresh Better Auth's signed session_data cookie cache so subsequent
  // server/client reads see the updated username and onboardingCompleted=true.
  const auth = getAuth();
  if (typeof auth.api.getSession === "function") {
    let refreshed: Response;
    try {
      refreshed = await auth.api.getSession({
        headers: request.headers,
        query: { disableCookieCache: true },
        asResponse: true,
      });
    } catch {
      return NextResponse.json(
        { error: "Unable to refresh authenticated session" },
        { status: 500 },
      );
    }

    if (!refreshed.ok) {
      return NextResponse.json(
        { error: "Unable to refresh authenticated session" },
        { status: refreshed.status >= 400 ? refreshed.status : 500 },
      );
    }

    let refreshedPayload: { session?: unknown; user?: unknown } | null = null;
    try {
      refreshedPayload = (await refreshed.clone().json()) as {
        session?: unknown;
        user?: unknown;
      } | null;
    } catch {
      refreshedPayload = null;
    }

    if (!refreshedPayload?.session || !refreshedPayload?.user) {
      return NextResponse.json(
        { error: "Session is no longer valid. Please sign in again." },
        { status: 401 },
      );
    }

    const setCookies =
      typeof refreshed.headers.getSetCookie === "function"
        ? refreshed.headers.getSetCookie()
        : [];
    if (setCookies.length > 0) {
      for (const cookie of setCookies) {
        response.headers.append("Set-Cookie", cookie);
      }
    } else {
      const single = refreshed.headers.get("set-cookie");
      if (single) {
        response.headers.append("Set-Cookie", single);
      }
    }
  }

  return response;
}
