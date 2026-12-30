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
  REFERRAL_FEE_SHARE_BPS,
  REFERRAL_RATE_PCT,
  REFERRAL_WITHDRAWAL_THRESHOLD_USD,
} from "@/lib/services/referrals";
import { computeTradeRewardAllocations } from "@/lib/services/rewards/ledger";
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

describe("Phase 2 Referral & Payout Economics (5% of HAFNIR trade fee, $5 combined minimum)", () => {
  it("allocates 5% of HAFNIR's actual received trade fee from the very first trade with no cap", () => {
    expect(REFERRAL_FEE_SHARE_BPS).toBe(BigInt(500));
    expect(REFERRAL_RATE_PCT).toBe("5%");

    const allocations = computeTradeRewardAllocations(
      {
        id: "fee_1",
        network: "solana",
        solanaExecutionId: "exec_1",
        evmExecutionId: null,
        launchId: null,
        direction: "buy",
        tokenAddress: "Mint111111111111111111111111111111111111111",
        feeAssetAddress: "So11111111111111111111111111111111111111112",
        feeAssetSymbol: "SOL",
        feeAssetDecimals: 9,
        feeAmountRaw: "1000000000", // 1 SOL fee received by HAFNIR
        reconciliationStatus: "reconciled",
        usdValuationStatus: "available",
        feeAssetPriceUsd: "200.00000000",
        feeUsdAmount: "200.00000000",
        traderUserId: "u_trader",
        creatorUserId: null,
        referrerUserId: "u_ref",
        confirmedAt: new Date("2026-12-20T12:00:00.000Z"),
        valuedAt: new Date("2026-12-20T12:00:00.000Z"),
      },
      { hasActiveReferrer: true, activeReferrerUserId: "u_ref" },
    );

    const ref = allocations.find((a) => a.rewardType === "referrer");
    expect(ref).toBeDefined();
    expect(ref?.rewardAssetAmountRaw).toBe("50000000"); // 5% of 1 SOL
    expect(ref?.rewardUsdAmount).toBe("10.00000000"); // exceeds old $5 cap!
  });

  it("applies $5.00 minimum across the combined available balance", () => {
    expect(REFERRAL_WITHDRAWAL_THRESHOLD_USD).toBe("5.00");
    expect(REFERRAL_MINIMUM_PAYOUT_USD_SCALED).toBe(BigInt(5) * USD_SCALE);
    expect(MINIMUM_PAYOUT_USD_SCALED).toBe(BigInt(5) * USD_SCALE);
  });
});
