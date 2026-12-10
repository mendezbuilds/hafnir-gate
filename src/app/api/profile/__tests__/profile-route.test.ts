import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockGetServerSession,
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
  });
});
