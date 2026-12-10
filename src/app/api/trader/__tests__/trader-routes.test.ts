import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getHistory } from "@/app/api/trader/history/route";
import { GET as getOverview } from "@/app/api/trader/overview/route";

const mockGetServerSession = vi.fn();
vi.mock("@/lib/auth/session", () => ({
  getServerSession: () => mockGetServerSession(),
}));

const mockGetTraderOverviewForUser = vi.fn();
const mockGetTraderHistoryForUser = vi.fn();

vi.mock("@/lib/services/trader-overview", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/trader-overview")>();
  return {
    ...actual,
    getTraderOverviewForUser: (...args: unknown[]) =>
      mockGetTraderOverviewForUser(...args),
    getTraderHistoryForUser: (...args: unknown[]) =>
      mockGetTraderHistoryForUser(...args),
  };
});

describe("Phase 3.2: Trader Overview & History API Routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects unauthorized requests to /api/trader/overview and /api/trader/history", async () => {
    mockGetServerSession.mockResolvedValue(null);

    const overviewRes = await getOverview();
    expect(overviewRes.status).toBe(401);

    const historyReq = new NextRequest(
      "http://localhost:3000/api/trader/history",
    );
    const historyRes = await getHistory(historyReq);
    expect(historyRes.status).toBe(401);

    expect(mockGetTraderOverviewForUser).not.toHaveBeenCalled();
    expect(mockGetTraderHistoryForUser).not.toHaveBeenCalled();
  });

  it("returns authenticated user's overview scoped to session.user.id", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "user_123" } });
    mockGetTraderOverviewForUser.mockResolvedValue({
      totalQualifyingVolumeUsd: "0.00000000",
      totalVolumeValuationStatus: "zero",
      totalConfirmedTradesCount: 0,
    });

    const res = await getOverview();
    expect(res.status).toBe(200);
    expect(mockGetTraderOverviewForUser).toHaveBeenCalledWith("user_123");
    const json = await res.json();
    expect(json.totalConfirmedTradesCount).toBe(0);
  });

  it("rejects invalid query parameters on /api/trader/history with 400", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "user_123" } });

    const badPageReq = new NextRequest(
      "http://localhost:3000/api/trader/history?page=0",
    );
    expect((await getHistory(badPageReq)).status).toBe(400);

    const badNetworkReq = new NextRequest(
      "http://localhost:3000/api/trader/history?network=ethereum",
    );
    expect((await getHistory(badNetworkReq)).status).toBe(400);

    const badProductReq = new NextRequest(
      "http://localhost:3000/api/trader/history?product=perp",
    );
    expect((await getHistory(badProductReq)).status).toBe(400);

    const badLimitReq = new NextRequest(
      "http://localhost:3000/api/trader/history?limit=100",
    );
    expect((await getHistory(badLimitReq)).status).toBe(400);

    expect(mockGetTraderHistoryForUser).not.toHaveBeenCalled();
  });

  it("forwards validated pagination and filter parameters for /api/trader/history", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "user_456" } });
    mockGetTraderHistoryForUser.mockResolvedValue({
      items: [],
      pagination: {
        page: 2,
        limit: 10,
        total: 0,
        totalPages: 0,
        hasMore: false,
      },
      filters: {
        page: 2,
        limit: 10,
        network: "solana",
        product: "spot",
        side: "buy",
        status: "confirmed",
        sort: "oldest",
      },
    });

    const req = new NextRequest(
      "http://localhost:3000/api/trader/history?page=2&limit=10&network=solana&product=spot&side=buy&status=confirmed&sort=oldest",
    );
    const res = await getHistory(req);
    expect(res.status).toBe(200);
    expect(mockGetTraderHistoryForUser).toHaveBeenCalledWith("user_456", {
      page: 2,
      limit: 10,
      network: "solana",
      product: "spot",
      side: "buy",
      status: "confirmed",
      sort: "oldest",
    });
  });
});
