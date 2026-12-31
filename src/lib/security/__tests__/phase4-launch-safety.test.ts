import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { evaluateCountryAccess } from "@/lib/security/country-block";
import { proxy } from "@/proxy";
import { isLaunchpadEnabled } from "@/lib/services/launchpad/feature-flag";
import { formatExecutionRewardResponse } from "@/app/api/rewards/by-execution/route";
import { POST as postQuestClaim } from "@/app/api/arena/quests/[slug]/claim/route";

describe("Phase 4: LAUNCHPAD_ENABLED kill switch (new actions only)", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("is off by default and blocks POST /api/launchpad/prepare with 403", async () => {
    delete process.env.LAUNCHPAD_ENABLED;
    expect(isLaunchpadEnabled()).toBe(false);

    const { POST: postPrepare } = await import(
      "@/app/api/launchpad/prepare/route"
    );
    const res = await postPrepare(
      new NextRequest("http://localhost:3000/api/launchpad/prepare", {
        method: "POST",
        body: JSON.stringify({}),
      }),
    );
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/paused|LAUNCHPAD_ENABLED/i);
  });

  it("does not block confirm for already-signed launches when LAUNCHPAD_ENABLED is off", async () => {
    delete process.env.LAUNCHPAD_ENABLED;
    vi.doMock("@/lib/auth/session", () => ({
      getServerSession: async () => null,
    }));
    const { POST: postConfirm } = await import(
      "@/app/api/launchpad/confirm/route"
    );
    const res = await postConfirm(
      new NextRequest("http://localhost:3000/api/launchpad/confirm", {
        method: "POST",
        body: JSON.stringify({}),
      }),
    );
    // Reaches auth (401) rather than being blocked by LAUNCHPAD_ENABLED (403)
    expect(res.status).toBe(401);
  });

  it("enables launch preparation when LAUNCHPAD_ENABLED=true", () => {
    vi.stubEnv("LAUNCHPAD_ENABLED", "true");
    expect(isLaunchpadEnabled()).toBe(true);
  });
});

describe("Phase 4: BLOCKED_COUNTRIES geo blocking (new actions & pages only)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("allows all countries when BLOCKED_COUNTRIES is empty (default)", () => {
    vi.stubEnv("BLOCKED_COUNTRIES", "");
    const decision = evaluateCountryAccess({
      pathname: "/trade",
      headers: new Headers({ "x-vercel-ip-country": "US" }),
    });
    expect(decision.blocked).toBe(false);

    const apiRes = proxy(
      new NextRequest("http://localhost:3000/api/trade/prepare", {
        method: "POST",
        headers: { "x-vercel-ip-country": "US" },
      }),
    );
    expect(apiRes.status).toBe(200);
  });

  it("blocks configured countries on pages (rewrite /blocked) and new-action APIs (451)", () => {
    vi.stubEnv("BLOCKED_COUNTRIES", "us, kp, IR");

    // Non-exempt page -> 451 rewrite to /blocked
    const pageRes = proxy(
      new NextRequest("http://localhost:3000/trade", {
        headers: { "x-vercel-ip-country": "US" },
      }),
    );
    expect(pageRes.status).toBe(451);

    // Non-blocked country -> allowed
    const okRes = proxy(
      new NextRequest("http://localhost:3000/trade", {
        headers: { "x-vercel-ip-country": "GB" },
      }),
    );
    expect(okRes.status).toBe(200);

    // New-action APIs -> 451
    for (const path of [
      "/api/trade/prepare",
      "/api/launchpad/prepare",
      "/api/rewards/payouts",
    ]) {
      const res = proxy(
        new NextRequest(`http://localhost:3000${path}`, {
          method: "POST",
          headers: { "x-vercel-ip-country": "KP" },
        }),
      );
      expect(res.status).toBe(451);
    }
  });

  it("NEVER blocks cron, internal, webhook, health, legal, confirm, status, or recovery routes", () => {
    vi.stubEnv("BLOCKED_COUNTRIES", "US,KP,IR");

    for (const path of [
      "/api/internal/post-trade-recovery",
      "/api/markets/ingest/webhook",
      "/api/markets/health",
      "/api/trade/confirm",
      "/api/trade/status",
      "/api/launchpad/confirm",
      "/api/launchpad/recover",
      "/terms",
      "/privacy",
      "/risk",
      "/blocked",
    ]) {
      const res = proxy(
        new NextRequest(`http://localhost:3000${path}`, {
          method: "POST",
          headers: { "x-vercel-ip-country": "US" },
        }),
      );
      expect(res.status).not.toBe(451);
    }
  });
});

describe("Phase 4: You earned endpoint privacy & held-review masking", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("formats earned, pending, held_review, rejected, and foreign rows safely", () => {
    // Own available + valued row -> shows exact USD amount
    expect(
      formatExecutionRewardResponse(
        {
          userId: "u_me",
          rewardType: "cashback",
          status: "available",
          usdValuationStatus: "available",
          rewardUsdAmount: "12.50000000",
        },
        "u_me",
      ),
    ).toEqual({
      status: "earned",
      amountUsd: "12.50",
      label: "Trader Rewards",
    });

    // Held for review -> MUST show "pending" with NO amount
    expect(
      formatExecutionRewardResponse(
        {
          userId: "u_me",
          rewardType: "cashback",
          status: "held_review",
          usdValuationStatus: "available",
          rewardUsdAmount: "99.00000000",
        },
        "u_me",
      ),
    ).toEqual({ status: "pending", amountUsd: null });

    // Unvalued pending row -> "pending" with NO amount
    expect(
      formatExecutionRewardResponse(
        {
          userId: "u_me",
          rewardType: "cashback",
          status: "pending",
          usdValuationStatus: "unavailable",
          rewardUsdAmount: null,
        },
        "u_me",
      ),
    ).toEqual({ status: "pending", amountUsd: null });

    // Someone else's trade -> returns "none" (zero leakage)
    expect(
      formatExecutionRewardResponse(
        {
          userId: "u_other",
          rewardType: "cashback",
          status: "available",
          usdValuationStatus: "available",
          rewardUsdAmount: "50.00000000",
        },
        "u_me",
      ),
    ).toEqual({ status: "none", amountUsd: null });
  });

  it("GET /api/rewards/by-execution returns nothing for another user's trade", async () => {
    vi.doMock("@/lib/auth/session", () => ({
      getServerSession: async () => ({ user: { id: "u_me" } }),
    }));
    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        query: {
          platformFeeLedger: {
            findFirst: async () => ({
              id: "fee_other",
              traderUserId: "u_someone_else",
            }),
          },
          tradeRewardLedger: {
            findFirst: async () => ({
              userId: "u_someone_else",
              rewardType: "cashback",
              status: "available",
              usdValuationStatus: "available",
              rewardUsdAmount: "75.00000000",
            }),
          },
        },
      }),
    }));

    const { GET } = await import("@/app/api/rewards/by-execution/route");
    const res = await GET(
      new NextRequest(
        "http://localhost:3000/api/rewards/by-execution?chainFamily=solana&executionId=exec_other",
      ),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "none", amountUsd: null });
  });
});

describe("Phase 4: Special Quest claim route disabled (410 Gone)", () => {
  it("returns 410 Gone", async () => {
    const res = await postQuestClaim();
    expect(res.status).toBe(410);
  });
});
