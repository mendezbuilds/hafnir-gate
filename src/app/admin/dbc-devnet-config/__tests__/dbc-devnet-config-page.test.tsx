import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetSession, mockUserFindFirst, mockRedirect } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockUserFindFirst: vi.fn(),
  mockRedirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("@/lib/auth/auth", () => ({
  getAuth: () => ({
    api: {
      getSession: mockGetSession,
    },
  }),
}));

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    query: {
      user: {
        findFirst: mockUserFindFirst,
      },
    },
  }),
}));

vi.mock("../DbcDevnetConfigClient", () => ({
  DbcDevnetConfigClient: () => (
    <div data-testid="dbc-devnet-config-client">Authorized DBC Admin UI</div>
  ),
}));

import { DbcDevnetConfigAdminGate } from "../page";

describe("Admin Page Server-Side Access Guard: /admin/dbc-devnet-config", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.DATABASE_URL = "postgres://localhost:5432/hafnir_test";
  });

  function setSessionUser(
    role: "user" | "moderator" | "admin" | null,
    accountStatus: "active" | "restricted" | "suspended" = "active",
  ) {
    if (!role) {
      mockGetSession.mockResolvedValue(null);
      mockUserFindFirst.mockResolvedValue(null);
      return;
    }
    mockGetSession.mockResolvedValue({
      user: {
        id: "user_page_1",
        name: "Page User",
        username: "pageuser",
        email: "page@example.com",
        emailVerified: true,
        onboardingCompleted: true,
        platformRole: role,
      },
      session: {
        id: "sess_page_1",
        expiresAt: new Date(Date.now() + 60_000),
        userId: "user_page_1",
      },
    });
    mockUserFindFirst.mockResolvedValue({
      id: "user_page_1",
      accountStatus,
      platformRole: role,
      canTrade: true,
      canCreateTokens: true,
    });
  }

  it("redirects unauthenticated users to sign-in without rendering protected content", async () => {
    setSessionUser(null);

    await expect(DbcDevnetConfigAdminGate()).rejects.toThrow(
      "NEXT_REDIRECT:/login?callbackUrl=%2Fadmin%2Fdbc-devnet-config",
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      "/login?callbackUrl=%2Fadmin%2Fdbc-devnet-config",
    );
    expect(mockUserFindFirst).not.toHaveBeenCalled();
  });

  it("denies authenticated non-admin users with 403 and does not render protected client UI", async () => {
    setSessionUser("user", "active");

    const element = await DbcDevnetConfigAdminGate();
    render(element);

    expect(screen.getByText(/403 — Forbidden/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Administrator access required/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("dbc-devnet-config-client"),
    ).not.toBeInTheDocument();
  });

  it("denies suspended administrator accounts with 403 and does not render protected client UI", async () => {
    setSessionUser("admin", "suspended");

    const element = await DbcDevnetConfigAdminGate();
    render(element);

    expect(screen.getByText(/403 — Forbidden/i)).toBeInTheDocument();
    expect(screen.getByText(/account is suspended/i)).toBeInTheDocument();
    expect(
      screen.queryByTestId("dbc-devnet-config-client"),
    ).not.toBeInTheDocument();
  });

  it("allows authorized active administrator access and renders the client UI", async () => {
    setSessionUser("admin", "active");

    const element = await DbcDevnetConfigAdminGate();
    render(element);

    expect(screen.getByTestId("dbc-devnet-config-client")).toBeInTheDocument();
    expect(screen.queryByText(/403 — Forbidden/i)).not.toBeInTheDocument();
  });
});
