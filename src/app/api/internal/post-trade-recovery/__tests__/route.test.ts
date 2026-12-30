import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockRetryTrades = vi.fn();
const mockRetryLaunches = vi.fn();
const mockRecoverRewards = vi.fn();

vi.mock("@/lib/services/unified-activity", () => ({
  retryPendingTradeEffects: (...args: unknown[]) => mockRetryTrades(...args),
  retryPendingLaunchEffects: (...args: unknown[]) => mockRetryLaunches(...args),
  sanitizeErrorMessage: (err: unknown) =>
    err instanceof Error ? err.message : String(err),
}));

vi.mock("@/lib/services/rewards/ledger", () => ({
  recoverMissingAndPendingTradeRewards: (...args: unknown[]) =>
    mockRecoverRewards(...args),
}));

import { GET, POST } from "../route";

const TEST_SECRET = "cron_test_secret_1234567890_abcdef";

describe("/api/internal/post-trade-recovery", () => {
  const originalSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = TEST_SECRET;
    mockRetryTrades.mockResolvedValue({
      attempted: 2,
      completed: 2,
      partialFailures: 0,
      leaseBusy: 0,
      errors: [],
    });
    mockRetryLaunches.mockResolvedValue({
      attempted: 1,
      completed: 1,
      partialFailures: 0,
      leaseBusy: 0,
      errors: [],
    });
    mockRecoverRewards.mockResolvedValue({
      checkedFees: 3,
      insertedRewards: 2,
      skippedNoRewardFees: 1,
      valuedPendingRewards: 1,
      skippedUnpricedRows: 0,
    });
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = originalSecret;
  });

  it("returns 503 when CRON_SECRET is unset or shorter than 16 chars", async () => {
    delete process.env.CRON_SECRET;
    const resUnset = await GET(
      new NextRequest("http://localhost:3000/api/internal/post-trade-recovery", {
        headers: { authorization: `Bearer ${TEST_SECRET}` },
      }),
    );
    expect(resUnset.status).toBe(503);

    process.env.CRON_SECRET = "short_secret";
    const resShort = await GET(
      new NextRequest("http://localhost:3000/api/internal/post-trade-recovery", {
        headers: { authorization: "Bearer short_secret" },
      }),
    );
    expect(resShort.status).toBe(503);
    expect(mockRetryTrades).not.toHaveBeenCalled();
  });

  it("rejects missing, invalid, and query-string secrets with 401 without leaking secret", async () => {
    const resMissing = await GET(
      new NextRequest("http://localhost:3000/api/internal/post-trade-recovery"),
    );
    expect(resMissing.status).toBe(401);

    const resWrong = await GET(
      new NextRequest("http://localhost:3000/api/internal/post-trade-recovery", {
        headers: { authorization: "Bearer wrong_secret_value_1234567890" },
      }),
    );
    expect(resWrong.status).toBe(401);

    const resQuery = await GET(
      new NextRequest(
        `http://localhost:3000/api/internal/post-trade-recovery?secret=${TEST_SECRET}`,
        { headers: { authorization: `Bearer ${TEST_SECRET}` } },
      ),
    );
    expect(resQuery.status).toBe(401);
    expect(await resQuery.text()).not.toContain(TEST_SECRET);
    expect(mockRetryTrades).not.toHaveBeenCalled();
    expect(mockRetryLaunches).not.toHaveBeenCalled();
  });

  it("runs both trade and launch recovery with valid Authorization Bearer secret on GET", async () => {
    const logSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const res = await GET(
        new NextRequest(
          "http://localhost:3000/api/internal/post-trade-recovery?limit=30&launchLimit=10&backfillMissing=false",
          { headers: { authorization: `Bearer ${TEST_SECRET}` } },
        ),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const body = await res.json();
      expect(body.ok).toBe(true);
      expect(body.trades.completed).toBe(2);
      expect(body.launches.completed).toBe(1);
      expect(body.rewards).toEqual({
        ok: true,
        checkedFees: 3,
        insertedRewards: 2,
        skippedNoRewardFees: 1,
        valuedPendingRewards: 1,
        skippedUnpricedRows: 0,
      });
      expect(JSON.stringify(body)).not.toContain(TEST_SECRET);

      expect(mockRetryTrades).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 30, backfillMissing: false }),
      );
      expect(mockRetryLaunches).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 10 }),
      );
      expect(mockRecoverRewards).toHaveBeenCalledWith({ limit: 30 });
      expect(logSpy).toHaveBeenCalledTimes(1);
      const logPayload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
      expect(logPayload.rewards).toEqual({
        ok: true,
        checkedFees: 3,
        insertedRewards: 2,
        skippedNoRewardFees: 1,
        valuedPendingRewards: 1,
        skippedUnpricedRows: 0,
        fatalError: null,
      });
      expect(String(logSpy.mock.calls[0]?.[0])).not.toContain(TEST_SECRET);
    } finally {
      logSpy.mockRestore();
    }
  });

  it("accepts x-cron-secret on POST and validates JSON parameters", async () => {
    const resBad = await POST(
      new NextRequest("http://localhost:3000/api/internal/post-trade-recovery", {
        method: "POST",
        headers: {
          "x-cron-secret": TEST_SECRET,
          "content-type": "application/json",
        },
        body: JSON.stringify({ limit: 9999 }),
      }),
    );
    expect(resBad.status).toBe(400);
    expect(mockRetryTrades).not.toHaveBeenCalled();

    const resOk = await POST(
      new NextRequest("http://localhost:3000/api/internal/post-trade-recovery", {
        method: "POST",
        headers: {
          "x-cron-secret": TEST_SECRET,
          "content-type": "application/json",
        },
        body: JSON.stringify({ executionKey: "solana:exec_123" }),
      }),
    );
    expect(resOk.status).toBe(200);
    expect(mockRetryTrades).toHaveBeenCalledWith(
      expect.objectContaining({ executionKey: "solana:exec_123" }),
    );
    // Launch recovery and rewards recovery skipped when targeting a specific trade executionKey only
    expect(mockRetryLaunches).not.toHaveBeenCalled();
    expect(mockRecoverRewards).not.toHaveBeenCalled();
  });

  it("isolates a fatal failure in rewards recovery so trade and launch recovery still execute (207)", async () => {
    const logSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      mockRecoverRewards.mockRejectedValueOnce(new Error("Price feed outage"));
      const res = await GET(
        new NextRequest("http://localhost:3000/api/internal/post-trade-recovery", {
          headers: { authorization: `Bearer ${TEST_SECRET}` },
        }),
      );
      expect(res.status).toBe(207);
      const body = await res.json();
      expect(body.ok).toBe(false);
      expect(body.trades.ok).toBe(true);
      expect(body.trades.completed).toBe(2);
      expect(body.launches.ok).toBe(true);
      expect(body.launches.completed).toBe(1);
      expect(body.rewards.ok).toBe(false);
      expect(body.rewards.fatalError).toContain("Price feed outage");
    } finally {
      logSpy.mockRestore();
    }
  });

  it("isolates a fatal failure in trade recovery so launch recovery still executes (207)", async () => {
    const logSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      mockRetryTrades.mockRejectedValueOnce(new Error("DB timeout on trades"));
      const res = await GET(
        new NextRequest("http://localhost:3000/api/internal/post-trade-recovery", {
          headers: { authorization: `Bearer ${TEST_SECRET}` },
        }),
      );
      expect(res.status).toBe(207);
      const body = await res.json();
      expect(body.ok).toBe(false);
      expect(body.trades.ok).toBe(false);
      expect(body.trades.fatalError).toContain("DB timeout on trades");
      expect(body.launches.ok).toBe(true);
      expect(body.launches.completed).toBe(1);
    } finally {
      logSpy.mockRestore();
    }
  });
});
