import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockGetServerSession,
  mockAuthGetSession,
  mockSendVerificationEmail,
  mockRecordPlatformActivity,
  mockDb,
  state,
} = vi.hoisted(() => {
  const s = {
    sessionUser: null as { id: string } | null,
    userRow: null as Record<string, unknown> | null,
    usernameCollision: null as { id: string } | null,
    emailCollision: null as { id: string } | null,
    lastUpdateSet: null as Record<string, unknown> | null,
  };

  let findFirstCall = 0;

  const db = {
    query: {
      user: {
        findFirst: vi.fn(async (args?: { columns?: Record<string, boolean> }) => {
          // Collision queries only select { id: true }
          if (args?.columns && Object.keys(args.columns).length === 1 && args.columns.id) {
            findFirstCall += 1;
            if (findFirstCall === 1 && s.usernameCollision) return s.usernameCollision;
            if (s.emailCollision) return s.emailCollision;
            return null;
          }
          return s.userRow;
        }),
      },
    },
    update: vi.fn(() => ({
      set: vi.fn((vals: Record<string, unknown>) => {
        s.lastUpdateSet = vals;
        return {
          where: vi.fn(() => ({
            returning: vi.fn(async () => [
              {
                ...s.userRow,
                ...vals,
                updatedAt: new Date("2026-12-05T10:00:00.000Z"),
              },
            ]),
          })),
        };
      }),
    })),
  };

  return {
    mockGetServerSession: vi.fn(async () =>
      s.sessionUser ? { user: s.sessionUser } : null,
    ),
    mockAuthGetSession: vi.fn(
      async () =>
        new Response(JSON.stringify({ session: {}, user: {} }), {
          status: 200,
          headers: {
            "set-cookie":
              "better-auth.session_data=refreshed_cookie; Path=/; HttpOnly",
          },
        }),
    ),
    mockSendVerificationEmail: vi.fn(async () => ({})),
    mockRecordPlatformActivity: vi.fn(async () => undefined),
    mockDb: db,
    state: s,
  };
});

vi.mock("@/lib/auth/session", () => ({
  getServerSession: mockGetServerSession,
}));

vi.mock("@/lib/auth/auth", () => ({
  getAuth: () => ({
    api: {
      sendVerificationEmail: mockSendVerificationEmail,
      getSession: mockAuthGetSession,
    },
  }),
}));

vi.mock("@/lib/db", () => ({
  getDb: () => mockDb,
}));

vi.mock("@/lib/services/activity", () => ({
  recordPlatformActivity: mockRecordPlatformActivity,
}));

import { GET, PATCH } from "../route";

function makePatchReq(body: unknown): NextRequest {
  return new NextRequest("http://localhost:3000/api/profile", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Milestone 2.2: GET & PATCH /api/profile", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.sessionUser = { id: "user_1" };
    state.usernameCollision = null;
    state.emailCollision = null;
    state.lastUpdateSet = null;
    state.userRow = {
      id: "user_1",
      name: "Alex Mercer",
      username: "alex_hf",
      usernameNormalized: "alex_hf",
      email: "alex@hafnir.io",
      emailVerified: true,
      image: null,
      onboardingCompleted: true,
      preferredMarketChain: "all",
      bio: null,
      websiteUrl: null,
      xHandle: null,
      isPublicProfile: false,
      accountStatus: "active",
      platformRole: "user",
      canTrade: true,
      canCreateTokens: true,
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    };
  });

  it("rejects unauthenticated GET and PATCH requests with 401", async () => {
    state.sessionUser = null;

    const getRes = await GET();
    expect(getRes.status).toBe(401);

    const patchRes = await PATCH(makePatchReq({ bio: "Hello" }));
    expect(patchRes.status).toBe(401);
  });

  it("returns permitted profile and capability fields on GET without exposing secrets", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user: Record<string, unknown> };

    expect(body.user).toMatchObject({
      id: "user_1",
      username: "alex_hf",
      accountStatus: "active",
      platformRole: "user",
      canTrade: true,
      canCreateTokens: true,
      isPublicProfile: false,
      bio: null,
      websiteUrl: null,
      xHandle: null,
    });
    expect(body.user.password).toBeUndefined();
    expect(body.user.accessToken).toBeUndefined();
    expect(body.user.refreshToken).toBeUndefined();
  });

  it("allows suspended users to read GET /api/profile for status visibility, but blocks PATCH", async () => {
    state.userRow = {
      ...state.userRow,
      accountStatus: "suspended",
    };

    const getRes = await GET();
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as { user: { accountStatus: string } };
    expect(getBody.user.accountStatus).toBe("suspended");

    const patchRes = await PATCH(makePatchReq({ bio: "Should fail" }));
    expect(patchRes.status).toBe(403);
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it("validates and normalizes bio, websiteUrl, xHandle, and isPublicProfile on PATCH", async () => {
    const res = await PATCH(
      makePatchReq({
        bio: "  Building on Solana & Robinhood Chain  ",
        website_url: "https://HAFNIR.IO/docs",
        x_handle: "@Hafnir_Dev",
        is_public_profile: true,
      }),
    );

    expect(res.status).toBe(200);
    expect(state.lastUpdateSet).toMatchObject({
      bio: "Building on Solana & Robinhood Chain",
      websiteUrl: "https://hafnir.io/docs",
      xHandle: "hafnir_dev",
      isPublicProfile: true,
    });

    const body = (await res.json()) as { user: Record<string, unknown> };
    expect(body.user.xHandle).toBe("hafnir_dev");
    expect(body.user.websiteUrl).toBe("https://hafnir.io/docs");
    expect(body.user.isPublicProfile).toBe(true);
  });

  it("rejects invalid bio, non-HTTPS websiteUrl, and malformed xHandle", async () => {
    const badBio = await PATCH(makePatchReq({ bio: "a".repeat(281) }));
    expect(badBio.status).toBe(400);

    const badUrl = await PATCH(
      makePatchReq({ websiteUrl: "http://insecure.example.com" }),
    );
    expect(badUrl.status).toBe(400);

    const badCredUrl = await PATCH(
      makePatchReq({ websiteUrl: "https://user:pass@hafnir.io" }),
    );
    expect(badCredUrl.status).toBe(400);

    const badHandle = await PATCH(makePatchReq({ xHandle: "@invalid-handle!" }));
    expect(badHandle.status).toBe(400);
  });

  it("rejects privilege-field injection attempts for role, status, and capabilities", async () => {
    for (const payload of [
      { platform_role: "admin" },
      { platformRole: "moderator" },
      { account_status: "active" },
      { accountStatus: "active" },
      { can_trade: true },
      { canTrade: false },
      { can_create_tokens: true },
      { canCreateTokens: false },
    ]) {
      const res = await PATCH(makePatchReq({ bio: "Valid bio", ...payload }));
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toContain("server-controlled");
    }

    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it("preserves backward-compatible onboarding profile update payload", async () => {
    state.userRow = {
      ...state.userRow,
      name: "HAFNIR Trader",
      username: null,
      usernameNormalized: null,
      onboardingCompleted: false,
    };

    const res = await PATCH(
      makePatchReq({
        username: "new_trader",
        name: "",
        email: "",
        image: "",
      }),
    );

    expect(res.status).toBe(200);
    expect(state.lastUpdateSet).toMatchObject({
      username: "new_trader",
      usernameNormalized: "new_trader",
      name: "new_trader",
      onboardingCompleted: true,
    });
    expect(mockAuthGetSession).toHaveBeenCalledWith(
      expect.objectContaining({
        query: { disableCookieCache: true },
        asResponse: true,
      }),
    );
    expect(res.headers.get("set-cookie")).toContain(
      "better-auth.session_data=refreshed_cookie",
    );
  });

  it("preserves multiple Set-Cookie headers and attributes on successful refresh", async () => {
    const multiHeaders = new Headers();
    multiHeaders.append(
      "Set-Cookie",
      "better-auth.session_data.0=chunk0; Path=/; HttpOnly; SameSite=Lax; Max-Age=300",
    );
    multiHeaders.append(
      "Set-Cookie",
      "better-auth.session_data.1=chunk1; Path=/; HttpOnly; SameSite=Lax; Max-Age=300",
    );
    mockAuthGetSession.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ session: { id: "s1" }, user: { id: "u1" } }),
        { status: 200, headers: multiHeaders },
      ),
    );

    const res = await PATCH(makePatchReq({ username: "multi_cookie_user" }));
    expect(res.status).toBe(200);
    const cookies = res.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies[0]).toBe(
      "better-auth.session_data.0=chunk0; Path=/; HttpOnly; SameSite=Lax; Max-Age=300",
    );
    expect(cookies[1]).toBe(
      "better-auth.session_data.1=chunk1; Path=/; HttpOnly; SameSite=Lax; Max-Age=300",
    );
  });

  it("does not forward cookies or return 200 when authoritative refresh returns non-2xx", async () => {
    const errHeaders = new Headers();
    errHeaders.append(
      "Set-Cookie",
      "better-auth.session_data=stale; Path=/; HttpOnly",
    );
    mockAuthGetSession.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Session store error" }), {
        status: 500,
        headers: errHeaders,
      }),
    );

    const res = await PATCH(makePatchReq({ username: "err_refresh_user" }));
    expect(res.status).toBe(500);
    expect(res.headers.getSetCookie()).toHaveLength(0);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("Unable to refresh");
  });

  it("does not forward deletion cookies or return 200 when authoritative refresh returns null session", async () => {
    const delHeaders = new Headers();
    delHeaders.append(
      "Set-Cookie",
      "better-auth.session_token=; Path=/; Max-Age=0; HttpOnly",
    );
    delHeaders.append(
      "Set-Cookie",
      "better-auth.session_data=; Path=/; Max-Age=0; HttpOnly",
    );
    mockAuthGetSession.mockResolvedValueOnce(
      new Response(JSON.stringify(null), {
        status: 200,
        headers: delHeaders,
      }),
    );

    const res = await PATCH(makePatchReq({ username: "revoked_user" }));
    expect(res.status).toBe(401);
    expect(res.headers.getSetCookie()).toHaveLength(0);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("no longer valid");
  });
});
