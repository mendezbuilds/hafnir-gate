import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getCompetitionLeaderboard } from "@/app/api/competitions/[competitionId]/leaderboard/route";
import { GET as getCompetitions } from "@/app/api/competitions/route";
import { GET as getLeaderboardMe } from "@/app/api/leaderboard/me/route";
import { GET as getLeaderboard } from "@/app/api/leaderboard/route";

const mockGetServerSession = vi.fn();
vi.mock("@/lib/auth/session", () => ({
  getServerSession: () => mockGetServerSession(),
}));

const mockGetLeaderboardData = vi.fn();
const mockGetViewerEligibilityForUser = vi.fn();

vi.mock("@/lib/services/leaderboard", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/leaderboard")>();
  return {
    ...actual,
    getLeaderboardData: (...args: unknown[]) => mockGetLeaderboardData(...args),
    getViewerEligibilityForUser: (...args: unknown[]) =>
      mockGetViewerEligibilityForUser(...args),
  };
});

describe("Phase 3.4: Leaderboard & Competition API Routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects unauthenticated requests on /api/leaderboard/me with 401", async () => {
    mockGetServerSession.mockResolvedValue(null);
    const req = new NextRequest("http://localhost:3000/api/leaderboard/me");
    const res = await getLeaderboardMe(req);
    expect(res.status).toBe(401);
    expect(mockGetViewerEligibilityForUser).not.toHaveBeenCalled();
  });

  it("returns authenticated user's eligibility on /api/leaderboard/me", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "user_1" } });
    mockGetViewerEligibilityForUser.mockResolvedValue({
      eligibilityStatus: "eligible",
      ineligibleReason: null,
      reviewStatus: "clean",
      suspiciousFlags: [],
      qualifyingVolumeUsd: "500.00000000",
      qualifyingTradesCount: 2,
      unvaluedConfirmedTradesCount: 0,
      excludedCount: 0,
      exclusionReasons: {},
      rank: 1,
    });

    const req = new NextRequest(
      "http://localhost:3000/api/leaderboard/me?competitionId=hafnir-solana-open",
    );
    const res = await getLeaderboardMe(req);
    expect(res.status).toBe(200);
    expect(mockGetViewerEligibilityForUser).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user_1",
        competition: expect.objectContaining({ id: "hafnir-solana-open" }),
      }),
    );
  });

  it("validates query params on /api/leaderboard and forwards viewerUserId when signed in", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "user_9" } });
    mockGetLeaderboardData.mockResolvedValue({
      items: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0, hasMore: false },
      filters: {
        page: 1,
        limit: 20,
        network: "solana",
        product: "spot",
        window: "7d",
        includeFlagged: false,
      },
      competition: null,
      viewer: null,
      generatedAt: "2026-12-08T12:00:00.000Z",
    });

    const badReq = new NextRequest(
      "http://localhost:3000/api/leaderboard?window=99d",
    );
    expect((await getLeaderboard(badReq)).status).toBe(400);

    const goodReq = new NextRequest(
      "http://localhost:3000/api/leaderboard?network=solana&product=spot&window=7d&includeFlagged=false",
    );
    const res = await getLeaderboard(goodReq);
    expect(res.status).toBe(200);
    expect(mockGetLeaderboardData).toHaveBeenCalledWith({
      filters: {
        page: 1,
        limit: 20,
        network: "solana",
        product: "spot",
        window: "7d",
        includeFlagged: false,
      },
      viewerUserId: "user_9",
    });
  });

  it("lists competitions and handles competition leaderboard lookup including 404", async () => {
    const listRes = await getCompetitions();
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(listJson.competitions.length).toBeGreaterThanOrEqual(3);

    mockGetServerSession.mockResolvedValue(null);
    const notFoundRes = await getCompetitionLeaderboard(
      new NextRequest("http://localhost:3000/api/competitions/unknown/leaderboard"),
      { params: Promise.resolve({ competitionId: "unknown" }) },
    );
    expect(notFoundRes.status).toBe(404);

    mockGetLeaderboardData.mockResolvedValue({
      items: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0, hasMore: false },
      filters: {
        page: 1,
        limit: 20,
        network: "all",
        product: "all",
        window: "all",
        includeFlagged: true,
      },
      competition: listJson.competitions[0],
      viewer: null,
      generatedAt: "2026-12-08T12:00:00.000Z",
    });

    const okRes = await getCompetitionLeaderboard(
      new NextRequest(
        "http://localhost:3000/api/competitions/hafnir-all-markets/leaderboard",
      ),
      { params: Promise.resolve({ competitionId: "hafnir-all-markets" }) },
    );
    expect(okRes.status).toBe(200);
    expect(mockGetLeaderboardData).toHaveBeenCalledWith(
      expect.objectContaining({
        competition: expect.objectContaining({ id: "hafnir-all-markets" }),
      }),
    );
  });
});
