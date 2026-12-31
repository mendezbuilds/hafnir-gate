import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeCreatorCampaignPrizeForRank,
  computeSeasonEndUtc,
  computeTraderPoolUnlock,
  computeTraderPrizeAmountForRank,
  CREATOR_CAMPAIGN_MIN_DISTINCT_TRADERS,
  CREATOR_TOKEN_MIN_TRADE_USD_SCALED,
  DAILY_MISSIONS,
  DEFAULT_STREAK_CONFIG,
  getTraderPrizeShareBps,
  MAX_DAILY_BASE_POINTS,
  MAX_WEEKLY_BASE_POINTS,
  USD_SCALE,
  WEEKLY_MISSIONS,
} from "@/lib/services/arena/config";
import {
  canUpdateSeasonStartDate,
  computeCreatorCampaignStandings,
  computeTraderPrizeStandings,
} from "@/lib/services/arena/season1";
import { computeStreakBonusDelta } from "@/lib/services/arena/service";
import {
  buildCertificateShareText,
  resolvePayoutCertificateHeading,
  resolvePrizeCertificateHeading,
} from "@/lib/services/certificates/titles";
import { SOLANA_MAINNET_USDC_MINT } from "@/lib/services/rewards/solana-usdc-verifier";

const VALID_SOLANA = "So11111111111111111111111111111111111111112";
const OTHER_SOLANA = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const VALID_SIG =
  "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW";

describe("Phase 3: Season 1 Scoring, Weekly Targets, $10 Creator Min & Streaks", () => {
  it("configures approved daily ($500) and weekly ($4,500) missions with $10 creator-token minimum", () => {
    expect(MAX_DAILY_BASE_POINTS).toBe(450);
    expect(MAX_WEEKLY_BASE_POINTS).toBe(1_800);
    expect(CREATOR_TOKEN_MIN_TRADE_USD_SCALED).toBe(BigInt(10) * USD_SCALE);

    const dailyCreator = DAILY_MISSIONS.find((m) => m.key === "daily_creator_token_trade");
    expect(dailyCreator?.points).toBe(150);
    expect(dailyCreator?.minTradeUsdScaled).toBe(BigInt(10) * USD_SCALE);

    const weeklySpots = WEEKLY_MISSIONS.find((m) => m.key === "weekly_spots_4500");
    const weeklyBonding = WEEKLY_MISSIONS.find((m) => m.key === "weekly_bonding_4500");
    const weeklyGraduated = WEEKLY_MISSIONS.find((m) => m.key === "weekly_graduated_4500");
    const weeklyCreator = WEEKLY_MISSIONS.find((m) => m.key === "weekly_launchpad_10_trades");
    expect(weeklySpots?.targetUsdScaled).toBe(BigInt(4_500) * USD_SCALE);
    expect(weeklyBonding?.targetUsdScaled).toBe(BigInt(4_500) * USD_SCALE);
    expect(weeklyGraduated?.targetUsdScaled).toBe(BigInt(4_500) * USD_SCALE);
    expect(weeklyCreator?.targetCount).toBe(10);
    expect(weeklyCreator?.points).toBe(600);
    expect(weeklyCreator?.minTradeUsdScaled).toBe(BigInt(10) * USD_SCALE);
  });

  it("awards only the highest streak bonus per run (3d +100, 5d +250, 7d +500) and earns again on a new run", () => {
    expect(DEFAULT_STREAK_CONFIG.economicsStatus).toBe("configured");
    expect(DEFAULT_STREAK_CONFIG.milestones).toEqual([
      { days: 3, bonusPoints: 100, label: "3-Day Streak" },
      { days: 5, bonusPoints: 250, label: "5-Day Streak" },
      { days: 7, bonusPoints: 500, label: "7-Day Streak" },
    ]);

    // Days 1-2: no bonus
    expect(computeStreakBonusDelta({ streakDays: 1, alreadyAwardedTotal: 0 })).toBeNull();
    expect(computeStreakBonusDelta({ streakDays: 2, alreadyAwardedTotal: 0 })).toBeNull();

    // Run 1: day 3 -> +100, day 4 -> null, day 5 -> +150 delta (total 250), day 7 -> +250 delta (total 500)
    expect(computeStreakBonusDelta({ streakDays: 3, alreadyAwardedTotal: 0 })).toEqual({
      milestoneDays: 3,
      newTotalBonus: 100,
      deltaPoints: 100,
    });
    expect(computeStreakBonusDelta({ streakDays: 4, alreadyAwardedTotal: 100 })).toBeNull();
    expect(computeStreakBonusDelta({ streakDays: 5, alreadyAwardedTotal: 100 })).toEqual({
      milestoneDays: 5,
      newTotalBonus: 250,
      deltaPoints: 150,
    });
    expect(computeStreakBonusDelta({ streakDays: 7, alreadyAwardedTotal: 250 })).toEqual({
      milestoneDays: 7,
      newTotalBonus: 500,
      deltaPoints: 250,
    });
    // Day 8 in same run -> no additional bonus
    expect(computeStreakBonusDelta({ streakDays: 8, alreadyAwardedTotal: 500 })).toBeNull();

    // New run after missing a day (alreadyAwardedTotal resets to 0 for new runStartDay)
    expect(computeStreakBonusDelta({ streakDays: 3, alreadyAwardedTotal: 0 })).toEqual({
      milestoneDays: 3,
      newTotalBonus: 100,
      deltaPoints: 100,
    });
  });

  it("computes exact 2-month UTC season end dates including month-end rollover", () => {
    const start = new Date("2027-01-01T00:00:00.000Z");
    const end = computeSeasonEndUtc(start);
    expect(end.toISOString()).toBe("2027-03-01T00:00:00.000Z");

    const dec31 = new Date("2026-12-31T00:00:00.000Z");
    const decEnd = computeSeasonEndUtc(dec31);
    expect(decEnd.getUTCMonth()).toBe(1); // February (not March!)
  });
});

describe("Phase 3: Trader Pool Unlocks, Prize Math, Tie-Breaks & Creator 25-Trader Rule", () => {
  it("computes exact unlock steps ($1M=$1,000, $2.5M=$2,500, $5M=$5,000) and Top 50 share math (sum = 10,000 bps)", () => {
    expect(computeTraderPoolUnlock(BigInt(999_999) * USD_SCALE).unlockedPoolUsdScaled).toBe(
      BigInt(0),
    );
    expect(computeTraderPoolUnlock(BigInt(1_000_000) * USD_SCALE).unlockedPoolUsdScaled).toBe(
      BigInt(1_000) * USD_SCALE,
    );
    expect(computeTraderPoolUnlock(BigInt(2_500_000) * USD_SCALE).unlockedPoolUsdScaled).toBe(
      BigInt(2_500) * USD_SCALE,
    );
    expect(computeTraderPoolUnlock(BigInt(5_000_000) * USD_SCALE).unlockedPoolUsdScaled).toBe(
      BigInt(5_000) * USD_SCALE,
    );

    // Sum of Top 50 bps must equal exactly 10,000 (100%)
    let bpsSum = 0;
    for (let rank = 1; rank <= 50; rank += 1) {
      bpsSum += getTraderPrizeShareBps(rank);
    }
    expect(bpsSum).toBe(10_000);
    expect(getTraderPrizeShareBps(51)).toBe(0);

    // Verify exact amounts on $5,000 pool
    const pool = BigInt(5_000) * USD_SCALE;
    expect(computeTraderPrizeAmountForRank(pool, 1)).toBe(BigInt(1_000) * USD_SCALE); // 20%
    expect(computeTraderPrizeAmountForRank(pool, 2)).toBe(BigInt(600) * USD_SCALE); // 12%
    expect(computeTraderPrizeAmountForRank(pool, 3)).toBe(BigInt(400) * USD_SCALE); // 8%
    expect(computeTraderPrizeAmountForRank(pool, 4)).toBe(BigInt(200) * USD_SCALE); // 4%
    expect(computeTraderPrizeAmountForRank(pool, 10)).toBe(BigInt(200) * USD_SCALE); // 4%
    expect(computeTraderPrizeAmountForRank(pool, 11)).toBe(BigInt(40) * USD_SCALE); // 0.8%
    expect(computeTraderPrizeAmountForRank(pool, 50)).toBe(BigInt(40) * USD_SCALE); // 0.8%

    // Creator Campaign exact payouts: $300, $200, $100, $57 x 7
    expect(computeCreatorCampaignPrizeForRank(1)).toBe(BigInt(300) * USD_SCALE);
    expect(computeCreatorCampaignPrizeForRank(2)).toBe(BigInt(200) * USD_SCALE);
    expect(computeCreatorCampaignPrizeForRank(3)).toBe(BigInt(100) * USD_SCALE);
    expect(computeCreatorCampaignPrizeForRank(4)).toBe(BigInt(57) * USD_SCALE);
    expect(computeCreatorCampaignPrizeForRank(10)).toBe(BigInt(57) * USD_SCALE);
    expect(computeCreatorCampaignPrizeForRank(11)).toBe(BigInt(0));
  });

  it("ranks tied points by higher eligible volume, excludes suspended/flagged users, and does NOT redistribute unfilled places", () => {
    const userMap = new Map([
      ["u_low_vol", { id: "u_low_vol", name: "Low", username: "low", isPublicProfile: true, accountStatus: "active", canTrade: true }],
      ["u_high_vol", { id: "u_high_vol", name: "High", username: "high", isPublicProfile: true, accountStatus: "active", canTrade: true }],
      ["u_susp", { id: "u_susp", name: "Susp", username: "susp", isPublicProfile: true, accountStatus: "suspended", canTrade: false }],
      ["u_flag", { id: "u_flag", name: "Flag", username: "flag", isPublicProfile: true, accountStatus: "active", canTrade: true }],
    ]);
    const res = computeTraderPrizeStandings({
      pointsByUserId: new Map([
        ["u_low_vol", 500],
        ["u_high_vol", 500],
        ["u_susp", 9999],
        ["u_flag", 9999],
      ]),
      volumeByUserId: new Map([
        ["u_low_vol", { volumeScaled: BigInt(400_000) * USD_SCALE, tradeCount: 2 }],
        ["u_high_vol", { volumeScaled: BigInt(700_000) * USD_SCALE, tradeCount: 5 }],
        ["u_susp", { volumeScaled: BigInt(5_000_000) * USD_SCALE, tradeCount: 1 }],
        ["u_flag", { volumeScaled: BigInt(5_000_000) * USD_SCALE, tradeCount: 1 }],
      ]),
      userMap,
      flaggedUserIds: new Set(["u_flag"]),
      verifiedSolanaWalletByUserId: new Map([["u_high_vol", VALID_SOLANA]]),
    });

    // Only 2 eligible traders ($1.1M total -> $1,000 pool unlocked)
    expect(res.standings).toHaveLength(2);
    expect(res.pool.unlockedPoolUsdScaled).toBe(BigInt(1_000) * USD_SCALE);
    expect(res.standings[0]?.userId).toBe("u_high_vol"); // higher volume wins tie!
    expect(res.standings[0]?.projectedPrizeUsd).toBe("200.00"); // 20% only — unfilled 3rd-50th NOT redistributed!
    expect(res.standings[1]?.userId).toBe("u_low_vol");
    expect(res.standings[1]?.projectedPrizeUsd).toBe("120.00"); // 12% only
  });

  it("enforces 25 distinct REAL trader accounts for Creator Campaign, excluding creator, linked wallets, and flagged/suspended traders", () => {
    expect(CREATOR_CAMPAIGN_MIN_DISTINCT_TRADERS).toBe(25);
    const startsAt = new Date("2027-01-01T00:00:00.000Z");
    const endsAt = new Date("2027-03-01T00:00:00.000Z");

    const userMap = new Map<
      string,
      {
        id: string;
        name: string;
        username: string | null;
        isPublicProfile: boolean;
        accountStatus: string;
        canTrade: boolean;
      }
    >();
    const linkedWallets = new Map<string, Set<string>>();

    // Creator + linked wallet
    userMap.set("creator", {
      id: "creator",
      name: "Creator",
      username: "creator",
      isPublicProfile: true,
      accountStatus: "active",
      canTrade: true,
    });
    linkedWallets.set("creator", new Set(["creator_wallet_1"]));

    // Fake trader sharing creator's linked wallet
    userMap.set("alt_linked", {
      id: "alt_linked",
      name: "Alt",
      username: "alt",
      isPublicProfile: true,
      accountStatus: "active",
      canTrade: true,
    });
    linkedWallets.set("alt_linked", new Set(["creator_wallet_1"]));

    // Suspended trader
    userMap.set("susp", {
      id: "susp",
      name: "Susp",
      username: "susp",
      isPublicProfile: true,
      accountStatus: "suspended",
      canTrade: false,
    });

    // 24 distinct real traders (should NOT qualify yet!)
    const trades: Array<{
      userId: string;
      tokenAddress: string;
      walletAddress?: string | null;
      tradeUsdScaled: bigint;
      confirmedAt: Date;
    }> = [
      { userId: "creator", tokenAddress: "mint_a", walletAddress: "creator_wallet_1", tradeUsdScaled: BigInt(50_000) * USD_SCALE, confirmedAt: new Date("2027-01-10T00:00:00.000Z") },
      { userId: "alt_linked", tokenAddress: "mint_a", walletAddress: "other_w", tradeUsdScaled: BigInt(50_000) * USD_SCALE, confirmedAt: new Date("2027-01-10T00:00:00.000Z") },
      { userId: "susp", tokenAddress: "mint_a", walletAddress: "susp_w", tradeUsdScaled: BigInt(50_000) * USD_SCALE, confirmedAt: new Date("2027-01-10T00:00:00.000Z") },
    ];

    for (let i = 1; i <= 24; i += 1) {
      const uid = `real_${i}`;
      userMap.set(uid, {
        id: uid,
        name: uid,
        username: uid,
        isPublicProfile: true,
        accountStatus: "active",
        canTrade: true,
      });
      // Even 2 wallets for same user account count as ONLY 1 trader!
      trades.push({ userId: uid, tokenAddress: "mint_a", walletAddress: `w_${i}_a`, tradeUsdScaled: BigInt(100) * USD_SCALE, confirmedAt: new Date("2027-01-12T00:00:00.000Z") });
      trades.push({ userId: uid, tokenAddress: "mint_a", walletAddress: `w_${i}_b`, tradeUsdScaled: BigInt(100) * USD_SCALE, confirmedAt: new Date("2027-01-13T00:00:00.000Z") });
    }

    const launches = [
      {
        tokenMintAddress: "mint_a",
        tokenName: "Alpha Token",
        tokenSymbol: "ALPHA",
        network: "solana",
        creatorUserId: "creator",
        creatorWallet: "creator_wallet_1",
      },
    ];

    // 24 distinct real users -> does NOT qualify
    const res24 = computeCreatorCampaignStandings({
      launches,
      trades,
      linkedWalletsByUserId: linkedWallets,
      userMap,
      flaggedUserIds: new Set(),
      verifiedSolanaWalletByUserId: new Map(),
      startsAt,
      endsAt,
    });
    expect(res24[0]?.qualifies).toBe(false);
    expect(res24[0]?.distinctTradersCount).toBe(24);
    expect(res24[0]?.projectedPrizeUsd).toBe("0.00");

    // Add 25th distinct real user -> qualifies as Rank #1 ($300)!
    userMap.set("real_25", {
      id: "real_25",
      name: "real_25",
      username: "real_25",
      isPublicProfile: true,
      accountStatus: "active",
      canTrade: true,
    });
    trades.push({
      userId: "real_25",
      tokenAddress: "mint_a",
      walletAddress: "w_25",
      tradeUsdScaled: BigInt(100) * USD_SCALE,
      confirmedAt: new Date("2027-01-14T00:00:00.000Z"),
    });
    const res25 = computeCreatorCampaignStandings({
      launches,
      trades,
      linkedWalletsByUserId: linkedWallets,
      userMap,
      flaggedUserIds: new Set(),
      verifiedSolanaWalletByUserId: new Map(),
      startsAt,
      endsAt,
    });
    expect(res25[0]?.qualifies).toBe(true);
    expect(res25[0]?.rank).toBe(1);
    expect(res25[0]?.distinctTradersCount).toBe(25);
    expect(res25[0]?.projectedPrizeUsd).toBe("300.00");
    // Volume excludes creator/linked/suspended ($50k each): 25 * $200 - $100 = $4,900
    expect(res25[0]?.eligibleVolumeUsd).toBe("4900.00000000");
  });
});

describe("Phase 3: Items 5, 6, 7, Freeze & Payment Verification", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("Item 7: locks Season 1 start date once the season has started or is frozen", () => {
    expect(
      canUpdateSeasonStartDate({
        currentStartsAt: new Date("2027-02-01T00:00:00.000Z"),
        currentStatus: "upcoming",
        frozenAt: null,
        now: new Date("2027-01-15T00:00:00.000Z"),
      }).allowed,
    ).toBe(true);

    const started = canUpdateSeasonStartDate({
      currentStartsAt: new Date("2027-01-01T00:00:00.000Z"),
      currentStatus: "active",
      frozenAt: null,
      now: new Date("2027-01-01T00:00:00.000Z"),
    });
    expect(started.allowed).toBe(false);

    const frozen = canUpdateSeasonStartDate({
      currentStartsAt: new Date("2027-02-01T00:00:00.000Z"),
      currentStatus: "frozen",
      frozenAt: new Date("2027-04-01T00:00:00.000Z"),
      now: new Date("2027-01-01T00:00:00.000Z"),
    });
    expect(frozen.allowed).toBe(false);
  });

  it("fresh DB seeds Season 1 as not_scheduled (no trades count, cannot freeze), accepts future start, rejects past start, and locks after start", async () => {
    let campaignRow: {
      id: string;
      status: string;
      startsAt: Date | null;
      endsAt: Date | null;
      frozenAt: Date | null;
    } | null = null;
    const tradeInsertSpy = vi.fn();

    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        query: {
          arenaCampaign: {
            findFirst: async () => campaignRow,
          },
          arenaSpecialQuest: {
            findFirst: async () => null,
          },
        },
        insert: () => ({
          values: (vals: Record<string, unknown>) => {
            // Only capture campaign insert from ensureArenaSeeds
            if (vals.id === "camp_season_1") {
              campaignRow = {
                id: String(vals.id),
                status: String(vals.status),
                startsAt: (vals.startsAt as Date | null) ?? null,
                endsAt: (vals.endsAt as Date | null) ?? null,
                frozenAt: null,
              };
            } else if (!("questType" in vals)) {
              tradeInsertSpy(vals);
            }
            return {
              onConflictDoNothing: async () => [],
            };
          },
        }),
        update: () => ({
          set: (vals: Record<string, unknown>) => ({
            where: () => ({
              returning: async () => {
                if (!campaignRow) return [];
                campaignRow = {
                  ...campaignRow,
                  status: String(vals.status ?? campaignRow.status),
                  startsAt: (vals.startsAt as Date | null) ?? campaignRow.startsAt,
                  endsAt: (vals.endsAt as Date | null) ?? campaignRow.endsAt,
                };
                return [campaignRow];
              },
            }),
          }),
        }),
      }),
    }));

    const { ensureArenaSeeds, recordArenaTradeProgress } = await import(
      "@/lib/services/arena/service"
    );
    const { freezeSeason1Campaign, updateSeason1StartDate } = await import(
      "@/lib/services/arena/season1"
    );

    // 1. Fresh DB -> not_scheduled with null dates (no placeholder date)
    await ensureArenaSeeds();
    expect(campaignRow).toMatchObject({
      id: "camp_season_1",
      status: "not_scheduled",
      startsAt: null,
      endsAt: null,
    });

    // No trades count while not_scheduled
    await recordArenaTradeProgress({
      userId: "u_1",
      executionKey: "solana:exec_unscheduled",
      network: "solana",
      marketBucket: "spots",
      isHafnirLaunchpad: false,
      isCreatorToken: false,
      tradeUsdScaled: BigInt(1000) * USD_SCALE,
      confirmedAt: new Date("2027-01-15T12:00:00.000Z"),
    });
    expect(tradeInsertSpy).not.toHaveBeenCalled();

    // Cannot freeze while not_scheduled
    const freezeUnscheduled = await freezeSeason1Campaign({
      adminUserId: "admin_1",
      now: new Date("2027-01-15T12:00:00.000Z"),
    });
    expect(freezeUnscheduled.ok).toBe(false);
    if (!freezeUnscheduled.ok) {
      expect(freezeUnscheduled.status).toBe(409);
      expect(freezeUnscheduled.error).toMatch(/not scheduled/i);
    }

    // 2. Past or current date rejected (400)
    const now = new Date("2027-01-10T12:00:00.000Z");
    const pastRes = await updateSeason1StartDate({
      startsAtIso: "2027-01-09T12:00:00.000Z",
      now,
    });
    expect(pastRes.ok).toBe(false);
    if (!pastRes.ok) {
      expect(pastRes.status).toBe(400);
      expect(pastRes.error).toMatch(/future/i);
    }
    const equalNowRes = await updateSeason1StartDate({
      startsAtIso: now.toISOString(),
      now,
    });
    expect(equalNowRes.ok).toBe(false);

    // 3. Future date works -> upcoming + 2 calendar months UTC end
    const futureRes = await updateSeason1StartDate({
      startsAtIso: "2027-02-01T00:00:00.000Z",
      now,
    });
    expect(futureRes.ok).toBe(true);
    if (futureRes.ok) {
      expect(futureRes.campaign.status).toBe("upcoming");
      expect(futureRes.campaign.startsAt).toBe("2027-02-01T00:00:00.000Z");
      expect(futureRes.campaign.endsAt).toBe("2027-04-01T00:00:00.000Z");
    }

    // 4. Locks once season starts (even if admin tries a new future date)
    const afterStartRes = await updateSeason1StartDate({
      startsAtIso: "2027-05-01T00:00:00.000Z",
      now: new Date("2027-02-01T00:00:00.000Z"),
    });
    expect(afterStartRes.ok).toBe(false);
    if (!afterStartRes.ok) {
      expect(afterStartRes.status).toBe(409);
      expect(afterStartRes.error).toMatch(/already started/i);
    }
  });

  it("Item 6: refuses to freeze before endsAt, and refuses while pending/unvalued trades exist inside [startsAt, endsAt] returning blockers", async () => {
    let selectCall = 0;
    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        query: {
          arenaCampaign: {
            findFirst: async () => ({
              id: "camp_season_1",
              status: "active",
              startsAt: new Date("2027-01-01T00:00:00.000Z"),
              endsAt: new Date("2027-03-01T00:00:00.000Z"),
              frozenAt: null,
            }),
          },
        },
        select: () => {
          const call = ++selectCall;
          const b = {
            from: () => b,
            where: () => b,
            limit: async () => {
              if (call === 1) {
                return [
                  {
                    id: "sol_pending_1",
                    userId: "u_1",
                    network: "solana",
                    confirmedAt: new Date("2027-02-15T10:00:00.000Z"),
                    reconciliationStatus: "reconciled",
                    usdValuationStatus: "unavailable",
                  },
                ];
              }
              return [];
            },
          };
          return b;
        },
      }),
    }));

    const { freezeSeason1Campaign } = await import("@/lib/services/arena/season1");

    // Before endsAt -> refused (no early-freeze bypass)
    const earlyRes = await freezeSeason1Campaign({
      adminUserId: "admin_1",
      now: new Date("2027-02-28T23:59:59.000Z"),
    });
    expect(earlyRes.ok).toBe(false);
    if (!earlyRes.ok) {
      expect(earlyRes.status).toBe(409);
      expect(earlyRes.error).toMatch(/before it ends/i);
    }

    // After endsAt but pending/unvalued trade inside season -> refused with exact blockers
    const blockedRes = await freezeSeason1Campaign({
      adminUserId: "admin_1",
      now: new Date("2027-03-02T00:00:00.000Z"),
    });
    expect(blockedRes.ok).toBe(false);
    if (!blockedRes.ok) {
      expect(blockedRes.status).toBe(409);
      expect(blockedRes.blockers).toHaveLength(1);
      expect(blockedRes.blockers?.[0]?.id).toBe("sol_pending_1");
      expect(blockedRes.blockers?.[0]?.reason).toContain("usd_valuation:unavailable");
    }
  });

  it("Item 5: refuses admin destinationAddress override and keeps prize waiting when winner has no verified Solana wallet", async () => {
    vi.doMock("@/lib/auth/session", () => ({
      getServerSession: async () => ({ user: { id: "admin_1" } }),
    }));
    vi.doMock("@/lib/auth/authorization", () => ({
      requireAdminCapability: async () => ({ ok: true }),
    }));
    const { PATCH: patchAward } = await import(
      "@/app/api/admin/campaigns/awards/[id]/route"
    );

    const overrideRes = await patchAward(
      new NextRequest("http://localhost:3000/api/admin/campaigns/awards/aw_1", {
        method: "PATCH",
        body: JSON.stringify({
          action: "mark_paid",
          txSignature: VALID_SIG,
          destinationAddress: OTHER_SOLANA,
        }),
      }),
      { params: Promise.resolve({ id: "aw_1" }) },
    );
    expect(overrideRes.status).toBe(400);
    expect((await overrideRes.json()).error).toMatch(/cannot be overridden/i);

    // Winner with NO verified Solana wallet -> 409 waiting
    vi.resetModules();
    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        query: {
          campaignPrizeAward: {
            findFirst: async () => ({
              id: "aw_1",
              status: "approved",
              userId: "u_no_wallet",
              payoutAmountRaw: "100000000",
              frozenAt: new Date(1766650000 * 1000),
            }),
          },
          rewardPayoutRequest: { findFirst: async () => null },
        },
        select: () => {
          const b = {
            from: () => b,
            where: () => b,
            orderBy: () => b,
            limit: async () => [], // NO verified Solana wallet!
          };
          return b;
        },
      }),
    }));
    const { verifyAndPayCampaignPrizeAward } = await import(
      "@/lib/services/arena/season1"
    );
    const noWalletRes = await verifyAndPayCampaignPrizeAward({
      awardId: "aw_1",
      adminUserId: "admin_1",
      txSignature: VALID_SIG,
    });
    expect(noWalletRes.ok).toBe(false);
    if (!noWalletRes.ok) {
      expect(noWalletRes.status).toBe(409);
      expect(noWalletRes.error).toMatch(/no verified Solana wallet/i);
    }

    // Winner WITH verified wallet but tx sent BEFORE freeze -> rejected!
    vi.resetModules();
    let awardFindCall = 0;
    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        query: {
          campaignPrizeAward: {
            findFirst: async () => {
              awardFindCall += 1;
              if (awardFindCall > 1) return null; // duplicate check returns null
              return {
                id: "aw_2",
                awardType: "trader_prize",
                rank: 1,
                status: "approved",
                userId: "u_winner",
                payoutAmountRaw: "100000000",
                frozenAt: new Date(1766650500 * 1000),
              };
            },
          },
          rewardPayoutRequest: { findFirst: async () => null },
        },
        select: () => {
          const b = {
            from: () => b,
            where: () => b,
            orderBy: () => b,
            limit: async () => [{ address: VALID_SOLANA, isPrimary: true, verifiedAt: new Date() }],
          };
          return b;
        },
      }),
    }));
    const { verifyAndPayCampaignPrizeAward: verifyOlder } = await import(
      "@/lib/services/arena/season1"
    );
    const olderRes = await verifyOlder({
      awardId: "aw_2",
      adminUserId: "admin_1",
      txSignature: VALID_SIG,
      connectionOverride: {
        getTransaction: async () => ({
          blockTime: 1766650100, // BEFORE frozenAt!
          meta: {
            err: null,
            preTokenBalances: [],
            postTokenBalances: [
              {
                accountIndex: 1,
                mint: SOLANA_MAINNET_USDC_MINT,
                owner: VALID_SOLANA,
                uiTokenAmount: { amount: "100000000", decimals: 6, uiAmount: 100, uiAmountString: "100" },
              },
            ],
          },
        }),
      } as never,
    });
    expect(olderRes.ok).toBe(false);
  });
});

describe("Phase 3: All 6 Canonical Certificate Titles", () => {
  it("computes the exact canonical title for every payout & prize type", () => {
    expect(
      resolvePayoutCertificateHeading({ rewardTypesSummary: "Trader Rewards" }).title,
    ).toBe("Trader Rewards Payout");
    expect(
      resolvePayoutCertificateHeading({ rewardTypesSummary: "Creator Rewards" }).title,
    ).toBe("Creator Rewards Payout");
    expect(
      resolvePayoutCertificateHeading({ rewardTypesSummary: "Referral Rewards" }).title,
    ).toBe("Referral Rewards Payout");

    // Multi-type WITH stored breakdown JSON (new payouts)
    const combinedNew = resolvePayoutCertificateHeading({
      rewardBreakdownJson: JSON.stringify([
        { type: "cashback", label: "Trader Rewards", amountUsd: "12.50" },
        { type: "creator", label: "Creator Rewards", amountUsd: "7.50" },
      ]),
    });
    expect(combinedNew.title).toBe("Rewards Payout");
    expect(combinedNew.subtitle).toContain("Trader Rewards ($12.50)");
    expect(combinedNew.subtitle).toContain("Creator Rewards ($7.50)");

    // Legacy multi-type WITHOUT breakdown JSON -> type names only, NO fabricated amounts
    const combinedLegacy = resolvePayoutCertificateHeading({
      rewardTypesSummary: "Trader Rewards, Referral Rewards",
    });
    expect(combinedLegacy.title).toBe("Rewards Payout");
    expect(combinedLegacy.subtitle).toBe("Trader Rewards · Referral Rewards");
    expect(combinedLegacy.subtitle).not.toContain("$");

    // Season 1 Trader Prize (with rank)
    const traderPrize = resolvePrizeCertificateHeading({
      awardType: "trader_prize",
      seasonNumber: 1,
      rank: 3,
    });
    expect(traderPrize.title).toBe("Season 1 Trader Prize");
    expect(traderPrize.subtitle).toBe("Rank #3");

    // Season 1 Creator Campaign (with rank and token name)
    const creatorPrize = resolvePrizeCertificateHeading({
      awardType: "creator_campaign",
      seasonNumber: 1,
      rank: 2,
      tokenName: "MoonCat",
    });
    expect(creatorPrize.title).toBe("Season 1 Creator Campaign");
    expect(creatorPrize.subtitle).toBe("Rank #2 · MoonCat");

    // Share text always uses exact title
    expect(
      buildCertificateShareText({
        title: creatorPrize.title,
        subtitle: creatorPrize.subtitle,
        amountUsd: "200.00",
        referenceId: "HAF-S1C-123",
      }),
    ).toContain("Season 1 Creator Campaign");
  });
});
