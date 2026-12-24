import { describe, expect, it } from "vitest";
import {
  computeLevelFromXp,
  DAILY_MISSIONS,
  DEFAULT_STREAK_CONFIG,
  MAX_DAILY_BASE_POINTS,
  MAX_WEEKLY_BASE_POINTS,
  SPECIAL_QUESTS,
  USD_SCALE,
  WEEKLY_MISSIONS,
} from "@/lib/services/arena/config";
import {
  computeReferralRewardScaled,
  REFERRAL_MAX_REWARD_USD_SCALED,
  REFERRAL_WITHDRAWAL_THRESHOLD_USD,
} from "@/lib/services/referrals";
import {
  MINIMUM_PAYOUT_USD_SCALED,
  REFERRAL_MINIMUM_PAYOUT_USD_SCALED,
} from "@/lib/services/rewards/types";

describe("Arena Configuration & Progression", () => {
  it("enforces exact daily (450) and weekly (1,800) base point caps", () => {
    const dailySum = DAILY_MISSIONS.reduce((acc, m) => acc + m.points, 0);
    const weeklySum = WEEKLY_MISSIONS.reduce((acc, m) => acc + m.points, 0);
    expect(dailySum).toBe(MAX_DAILY_BASE_POINTS);
    expect(weeklySum).toBe(MAX_WEEKLY_BASE_POINTS);
  });

  it("keeps unfunded special quests and streak bonuses unconfigured by default", () => {
    expect(SPECIAL_QUESTS).toHaveLength(4);
    for (const q of SPECIAL_QUESTS) {
      expect(q.economicsStatus).toBe("unconfigured");
      expect(q.fundedPoolActive).toBe(false);
      expect(q.usdcRewardUsd).toBeNull();
    }
    expect(DEFAULT_STREAK_CONFIG.economicsStatus).toBe("unconfigured");
  });

  it("computes XP levels monotonically", () => {
    expect(computeLevelFromXp(0).level).toBe(1);
    expect(computeLevelFromXp(250).level).toBe(2);
    expect(computeLevelFromXp(2500).level).toBeGreaterThan(2);
  });
});

describe("Approved Referral Economics (0.05% / $5 cap / $5 withdrawal)", () => {
  it("accrues 0.05% up to $5.00 max per referred user", () => {
    // $2,000 * 0.05% = $1.00
    expect(computeReferralRewardScaled(BigInt(2_000) * USD_SCALE)).toBe(
      BigInt(1) * USD_SCALE,
    );
    // $10,000 * 0.05% = $5.00
    expect(computeReferralRewardScaled(BigInt(10_000) * USD_SCALE)).toBe(
      REFERRAL_MAX_REWARD_USD_SCALED,
    );
    // $50,000 capped at $5.00
    expect(computeReferralRewardScaled(BigInt(50_000) * USD_SCALE)).toBe(
      BigInt(5) * USD_SCALE,
    );
  });

  it("applies $5.00 withdrawal minimum specifically to referrals while keeping $25.00 general minimum", () => {
    expect(REFERRAL_WITHDRAWAL_THRESHOLD_USD).toBe("5.00");
    expect(REFERRAL_MINIMUM_PAYOUT_USD_SCALED).toBe(BigInt(5) * USD_SCALE);
    expect(MINIMUM_PAYOUT_USD_SCALED).toBe(BigInt(25) * USD_SCALE);
  });
});
