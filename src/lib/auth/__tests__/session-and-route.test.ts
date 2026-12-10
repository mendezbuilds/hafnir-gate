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

  it("returns authenticated session when Better Auth resolves a user", async () => {
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/hafnir";
    mockGetSession.mockResolvedValueOnce({
      user: {
        id: "user_1",
        name: "Alex Mercer",
        email: "alex@hafnir.io",
        emailVerified: true,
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
    expect(mockRedirect).not.toHaveBeenCalled();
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
