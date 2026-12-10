import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockRedirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});
const mockHeaders = vi.fn(async () => new Headers());
const mockGetSession = vi.fn();

vi.mock("next/navigation", () => ({
  redirect: (url: string) => mockRedirect(url),
}));

vi.mock("next/headers", () => ({
  headers: () => mockHeaders(),
}));

vi.mock("@/lib/auth/auth", () => ({
  getAuth: () => ({
    api: {
      getSession: mockGetSession,
    },
  }),
}));

describe("Server session protection and auth route handler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.DATABASE_URL;
  });

  it("redirects unauthenticated users to /login with callbackUrl", async () => {
    const { requireServerSession } = await import("@/lib/auth/session");

    await expect(requireServerSession("/dashboard")).rejects.toThrow(
      "NEXT_REDIRECT:/login?callbackUrl=%2Fdashboard",
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      "/login?callbackUrl=%2Fdashboard",
    );
  });

  it("returns authenticated session without extra uncached lookup when profile is completed", async () => {
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/hafnir";
    mockGetSession.mockResolvedValueOnce({
      user: {
        id: "user_1",
        name: "Alex Mercer",
        username: "alex_mercer",
        email: "alex@hafnir.io",
        emailVerified: true,
        onboardingCompleted: true,
      },
      session: {
        id: "sess_1",
        userId: "user_1",
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });

    const { requireServerSession } = await import("@/lib/auth/session");
    const result = await requireServerSession("/dashboard");

    expect(result.user.email).toBe("alex@hafnir.io");
    expect(mockGetSession).toHaveBeenCalledTimes(1);
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("re-fetches with disableCookieCache=true when cached session has stale onboarding state", async () => {
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/hafnir";
    mockGetSession
      .mockResolvedValueOnce({
        user: {
          id: "user_2",
          name: "HAFNIR Trader",
          username: null,
          email: "new@hafnir.io",
          emailVerified: true,
          onboardingCompleted: false,
        },
        session: {
          id: "sess_2",
          userId: "user_2",
          expiresAt: new Date(Date.now() + 3600_000),
        },
      })
      .mockResolvedValueOnce({
        user: {
          id: "user_2",
          name: "New Trader",
          username: "new_trader",
          email: "new@hafnir.io",
          emailVerified: true,
          onboardingCompleted: true,
        },
        session: {
          id: "sess_2",
          userId: "user_2",
          expiresAt: new Date(Date.now() + 3600_000),
        },
      });

    const { getServerSession, needsProfileOnboarding } = await import(
      "@/lib/auth/session"
    );
    const result = await getServerSession();

    expect(mockGetSession).toHaveBeenCalledTimes(2);
    expect(mockGetSession).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ query: { disableCookieCache: true } }),
    );
    expect(result?.user.username).toBe("new_trader");
    expect(needsProfileOnboarding(result!.user)).toBe(false);
  });

  it("keeps incomplete profiles protected when authoritative lookup still lacks username", async () => {
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/hafnir";
    const incompleteSession = {
      user: {
        id: "user_3",
        name: "HAFNIR Trader",
        username: null,
        email: null,
        emailVerified: false,
        onboardingCompleted: false,
      },
      session: {
        id: "sess_3",
        userId: "user_3",
        expiresAt: new Date(Date.now() + 3600_000),
      },
    };
    mockGetSession
      .mockResolvedValueOnce(incompleteSession)
      .mockResolvedValueOnce(incompleteSession);

    const { getServerSession, needsProfileOnboarding } = await import(
      "@/lib/auth/session"
    );
    const result = await getServerSession();

    expect(result).not.toBeNull();
    expect(needsProfileOnboarding(result!.user)).toBe(true);
  });

  it("returns null and redirects when authoritative lookup fails or session is revoked", async () => {
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/hafnir";
    mockGetSession
      .mockResolvedValueOnce({
        user: {
          id: "user_4",
          name: "Stale",
          username: null,
          emailVerified: false,
          onboardingCompleted: false,
        },
        session: {
          id: "sess_4",
          userId: "user_4",
          expiresAt: new Date(Date.now() + 3600_000),
        },
      })
      .mockResolvedValueOnce(null);

    const { requireServerSession } = await import("@/lib/auth/session");
    await expect(requireServerSession("/dashboard")).rejects.toThrow(
      "NEXT_REDIRECT:/login?callbackUrl=%2Fdashboard",
    );

    mockGetSession.mockRejectedValueOnce(new Error("DB offline"));
    await expect(requireServerSession("/dashboard")).rejects.toThrow(
      "NEXT_REDIRECT:/login?callbackUrl=%2Fdashboard",
    );
  });

  it("identifies incomplete profiles requiring onboarding when username is missing", async () => {
    const { needsProfileOnboarding } = await import("@/lib/auth/session");

    expect(
      needsProfileOnboarding({
        id: "u1",
        name: "alex@hafnir.io",
        username: null,
        email: "alex@hafnir.io",
        emailVerified: true,
        onboardingCompleted: true,
      }),
    ).toBe(true);

    expect(
      needsProfileOnboarding({
        id: "u2",
        name: "Alex",
        username: "alex_hf",
        email: "alex@hafnir.io",
        emailVerified: true,
        onboardingCompleted: true,
      }),
    ).toBe(false);
  });

  it("returns 503 JSON when /api/auth is called without DATABASE_URL", async () => {
    const { GET, POST } = await import("@/app/api/auth/[...all]/route");
    const req = new NextRequest("http://localhost:3000/api/auth/get-session");

    const getRes = await GET(req);
    expect(getRes.status).toBe(503);

    const postRes = await POST(req);
    expect(postRes.status).toBe(503);
  });
});
