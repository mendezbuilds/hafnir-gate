export const USD_SCALE = BigInt(100_000_000); // 1e8

export type MarketBucket = "spots" | "bonding" | "graduated";

export interface DailyMissionConfig {
  key: string;
  title: string;
  description: string;
  marketBucket?: MarketBucket;
  requiresCreatorToken?: boolean;
  minTradeUsdScaled?: bigint;
  targetUsd?: string;
  targetUsdScaled?: bigint;
  targetCount?: number;
  points: number;
}

export interface WeeklyMissionConfig {
  key: string;
  title: string;
  description: string;
  marketBucket?: MarketBucket;
  requiresHafnirLaunchpad?: boolean;
  minTradeUsdScaled?: bigint;
  targetUsd?: string;
  targetUsdScaled?: bigint;
  targetCount?: number;
  points: number;
}

export const CREATOR_TOKEN_MIN_TRADE_USD_SCALED = BigInt(10) * USD_SCALE; // $10 minimum
export const CREATOR_CAMPAIGN_MIN_DISTINCT_TRADERS = 25;
export const SEASON_DURATION_MONTHS = 2;

export interface SpecialQuestConfig {
  slug: string;
  title: string;
  description: string;
  questType: "token_creation" | "volume";
  marketBucket: MarketBucket | null;
  targetUsd: string | null;
  targetUsdScaled: bigint | null;
  targetCount: number | null;
  /**
   * Configurable reward economics. Remains "unconfigured" / null until
   * Mendez approves exact USDC reward amounts and campaign budgets.
   */
  economicsStatus: "unconfigured" | "configured";
  usdcRewardUsd: string | null;
  fundedPoolActive: boolean;
}

export interface StreakBonusConfig {
  economicsStatus: "unconfigured" | "configured";
  resetTimezone: "UTC";
  graceDays: number;
  milestones: Array<{
    days: number;
    bonusPoints: number | null;
    label: string;
  }>;
}

export interface XpProgressionConfig {
  economicsStatus: "configurable_active";
  xpPerConfirmedTrade: number;
  xpPerUsdTradedDivisor: number; // e.g., 1 XP per $100 traded
  xpPerTokenLaunch: number;
  xpPerMissionCompleted: number;
  xpPerLevelBase: number;
  xpLevelExponent: number;
}

export type BadgeRarity = "common" | "rare" | "epic" | "legendary";

export interface AchievementConfig {
  slug: string;
  title: string;
  description: string;
  category: "trading" | "arena" | "launchpad" | "social";
  rarity: BadgeRarity;
  metricType:
    | "confirmed_trades"
    | "total_volume_usd"
    | "token_launches"
    | "arena_points"
    | "streak_days";
  thresholdValue: string;
  xpReward: number;
}

/**
 * Approved Daily Missions (Max base daily points: 450).
 */
export const DAILY_MISSIONS: readonly DailyMissionConfig[] = [
  {
    key: "daily_spots_500",
    title: "Spots Volume",
    description: "Trade $500 in verified Spots volume today.",
    marketBucket: "spots",
    targetUsd: "500.00000000",
    targetUsdScaled: BigInt(500) * USD_SCALE,
    points: 100,
  },
  {
    key: "daily_bonding_500",
    title: "Bonding Curve Volume",
    description: "Trade $500 in verified Bonding Curve volume today.",
    marketBucket: "bonding",
    targetUsd: "500.00000000",
    targetUsdScaled: BigInt(500) * USD_SCALE,
    points: 100,
  },
  {
    key: "daily_graduated_500",
    title: "Graduated Volume",
    description: "Trade $500 in verified Graduated token volume today.",
    marketBucket: "graduated",
    targetUsd: "500.00000000",
    targetUsdScaled: BigInt(500) * USD_SCALE,
    points: 100,
  },
  {
    key: "daily_creator_token_trade",
    title: "Creator-Token Participation",
    description:
      "Complete 1 eligible trade ($10+ min) on a HAFNIR creator-launched token today.",
    requiresCreatorToken: true,
    minTradeUsdScaled: CREATOR_TOKEN_MIN_TRADE_USD_SCALED,
    targetCount: 1,
    points: 150,
  },
] as const;

export const MAX_DAILY_BASE_POINTS = 450;

/**
 * Approved Weekly Missions (Max base weekly points: 1,800).
 */
export const WEEKLY_MISSIONS: readonly WeeklyMissionConfig[] = [
  {
    key: "weekly_spots_4500",
    title: "Weekly Spots Volume",
    description: "Trade $4,500 in verified Spots volume this week.",
    marketBucket: "spots",
    targetUsd: "4500.00000000",
    targetUsdScaled: BigInt(4_500) * USD_SCALE,
    points: 400,
  },
  {
    key: "weekly_bonding_4500",
    title: "Weekly Bonding Volume",
    description: "Trade $4,500 in verified Bonding Curve volume this week.",
    marketBucket: "bonding",
    targetUsd: "4500.00000000",
    targetUsdScaled: BigInt(4_500) * USD_SCALE,
    points: 400,
  },
  {
    key: "weekly_graduated_4500",
    title: "Weekly Graduated Volume",
    description: "Trade $4,500 in verified Graduated volume this week.",
    marketBucket: "graduated",
    targetUsd: "4500.00000000",
    targetUsdScaled: BigInt(4_500) * USD_SCALE,
    points: 400,
  },
  {
    key: "weekly_launchpad_10_trades",
    title: "HAFNIR Creator Token Trader",
    description:
      "Complete 10 eligible trades ($10+ min each) on HAFNIR creator-launched tokens this week.",
    requiresHafnirLaunchpad: true,
    minTradeUsdScaled: CREATOR_TOKEN_MIN_TRADE_USD_SCALED,
    targetCount: 10,
    points: 600,
  },
] as const;

export const MAX_WEEKLY_BASE_POINTS = 1_800;

/**
 * Approved Special Quests.
 * USDC reward amounts & fundedPoolActive remain configurable/unfunded until approved.
 */
export const SPECIAL_QUESTS: readonly SpecialQuestConfig[] = [
  {
    slug: "quest_token_creation",
    title: "Token Creator",
    description: "Confirm an authentic token launch through the HAFNIR Launchpad.",
    questType: "token_creation",
    marketBucket: null,
    targetUsd: null,
    targetUsdScaled: null,
    targetCount: 1,
    economicsStatus: "unconfigured",
    usdcRewardUsd: null,
    fundedPoolActive: false,
  },
  {
    slug: "quest_spots_20k",
    title: "Spots Titan ($20K)",
    description: "Reach $20,000 in cumulative verified Spots trading volume.",
    questType: "volume",
    marketBucket: "spots",
    targetUsd: "20000.00000000",
    targetUsdScaled: BigInt(20_000) * USD_SCALE,
    targetCount: null,
    economicsStatus: "unconfigured",
    usdcRewardUsd: null,
    fundedPoolActive: false,
  },
  {
    slug: "quest_graduated_15k",
    title: "Graduated Specialist ($15K)",
    description: "Reach $15,000 in cumulative verified Graduated token volume.",
    questType: "volume",
    marketBucket: "graduated",
    targetUsd: "15000.00000000",
    targetUsdScaled: BigInt(15_000) * USD_SCALE,
    targetCount: null,
    economicsStatus: "unconfigured",
    usdcRewardUsd: null,
    fundedPoolActive: false,
  },
  {
    slug: "quest_spots_10k",
    title: "Spots Striker ($10K)",
    description: "Reach $10,000 in cumulative verified Spots trading volume.",
    questType: "volume",
    marketBucket: "spots",
    targetUsd: "10000.00000000",
    targetUsdScaled: BigInt(10_000) * USD_SCALE,
    targetCount: null,
    economicsStatus: "unconfigured",
    usdcRewardUsd: null,
    fundedPoolActive: false,
  },
] as const;

/**
 * Season 1 Streak Bonus schedule (UTC reset).
 * A day counts ONLY if at least one daily mission is completed.
 * Only the highest milestone applies per continuous run; a new run earns bonuses again.
 */
export const DEFAULT_STREAK_CONFIG: StreakBonusConfig = {
  economicsStatus: "configured",
  resetTimezone: "UTC",
  graceDays: 0,
  milestones: [
    { days: 3, bonusPoints: 100, label: "3-Day Streak" },
    { days: 5, bonusPoints: 250, label: "5-Day Streak" },
    { days: 7, bonusPoints: 500, label: "7-Day Streak" },
  ],
};

export function getHighestStreakMilestone(streakDays: number): {
  days: number;
  bonusPoints: number;
} | null {
  if (streakDays >= 7) return { days: 7, bonusPoints: 500 };
  if (streakDays >= 5) return { days: 5, bonusPoints: 250 };
  if (streakDays >= 3) return { days: 3, bonusPoints: 100 };
  return null;
}

/**
 * Season 1 Trader Prize pool unlock steps (based on total eligible season volume).
 */
export const SEASON_TRADER_POOL_TIERS = [
  {
    tier: 1,
    thresholdUsd: "1000000.00000000",
    thresholdUsdScaled: BigInt(1_000_000) * USD_SCALE,
    poolUsd: "1000.00000000",
    poolUsdScaled: BigInt(1_000) * USD_SCALE,
    label: "$1M",
  },
  {
    tier: 2,
    thresholdUsd: "2500000.00000000",
    thresholdUsdScaled: BigInt(2_500_000) * USD_SCALE,
    poolUsd: "2500.00000000",
    poolUsdScaled: BigInt(2_500) * USD_SCALE,
    label: "$2.5M",
  },
  {
    tier: 3,
    thresholdUsd: "5000000.00000000",
    thresholdUsdScaled: BigInt(5_000_000) * USD_SCALE,
    poolUsd: "5000.00000000",
    poolUsdScaled: BigInt(5_000) * USD_SCALE,
    label: "$5M",
  },
] as const;

export function computeTraderPoolUnlock(eligibleVolumeScaled: bigint): {
  unlockedTier: number;
  unlockedPoolUsdScaled: bigint;
  nextTierLabel: string | null;
  nextThresholdUsdScaled: bigint | null;
  nextPoolUsdScaled: bigint | null;
  progressPctToNext: number;
} {
  const safeVol = eligibleVolumeScaled > BigInt(0) ? eligibleVolumeScaled : BigInt(0);
  let unlockedTier = 0;
  let unlockedPoolUsdScaled = BigInt(0);
  let prevThreshold = BigInt(0);

  for (const tier of SEASON_TRADER_POOL_TIERS) {
    if (safeVol >= tier.thresholdUsdScaled) {
      unlockedTier = tier.tier;
      unlockedPoolUsdScaled = tier.poolUsdScaled;
      prevThreshold = tier.thresholdUsdScaled;
    } else {
      const span = tier.thresholdUsdScaled - prevThreshold;
      const done = safeVol - prevThreshold;
      const pct =
        span > BigInt(0)
          ? Math.min(100, Number((done * BigInt(100)) / span))
          : 0;
      return {
        unlockedTier,
        unlockedPoolUsdScaled,
        nextTierLabel: tier.label,
        nextThresholdUsdScaled: tier.thresholdUsdScaled,
        nextPoolUsdScaled: tier.poolUsdScaled,
        progressPctToNext: Math.max(0, pct),
      };
    }
  }

  return {
    unlockedTier,
    unlockedPoolUsdScaled,
    nextTierLabel: null,
    nextThresholdUsdScaled: null,
    nextPoolUsdScaled: null,
    progressPctToNext: 100,
  };
}

/**
 * Top 50 Trader Prize share in basis points (exact sum = 10,000 bps = 100%).
 * Unfilled places are NOT redistributed.
 */
export function getTraderPrizeShareBps(rank: number): number {
  if (rank === 1) return 2000; // 20%
  if (rank === 2) return 1200; // 12%
  if (rank === 3) return 800; // 8%
  if (rank >= 4 && rank <= 10) return 400; // 4% each (7 * 4% = 28%)
  if (rank >= 11 && rank <= 50) return 80; // 0.8% each (40 * 0.8% = 32%)
  return 0;
}

export function computeTraderPrizeAmountForRank(
  unlockedPoolUsdScaled: bigint,
  rank: number,
): bigint {
  if (unlockedPoolUsdScaled <= BigInt(0)) return BigInt(0);
  const bps = getTraderPrizeShareBps(rank);
  if (bps <= 0) return BigInt(0);
  return (unlockedPoolUsdScaled * BigInt(bps)) / BigInt(10_000);
}

/**
 * Creator Campaign Top 10 prizes (paid from marketing budget):
 * 1st $300, 2nd $200, 3rd $100, 4th-10th $57 each ($999 total).
 */
export function computeCreatorCampaignPrizeForRank(rank: number): bigint {
  if (rank === 1) return BigInt(300) * USD_SCALE;
  if (rank === 2) return BigInt(200) * USD_SCALE;
  if (rank === 3) return BigInt(100) * USD_SCALE;
  if (rank >= 4 && rank <= 10) return BigInt(57) * USD_SCALE;
  return BigInt(0);
}

/**
 * Computes Season end date = exact 2 calendar months after start date in UTC.
 */
export function computeSeasonEndUtc(startsAt: Date): Date {
  const end = new Date(startsAt.getTime());
  const startDay = end.getUTCDate();
  end.setUTCMonth(end.getUTCMonth() + SEASON_DURATION_MONTHS);
  // Handle month-end rollover (e.g., Dec 31 + 2 months -> Feb 28/29 instead of Mar 3)
  if (end.getUTCDate() !== startDay) {
    end.setUTCDate(0);
    end.setUTCHours(23, 59, 59, 999);
  }
  return end;
}

/**
 * Configurable XP & Level curve (non-monetary progression, separate from Arena Points).
 */
export const DEFAULT_XP_CONFIG: XpProgressionConfig = {
  economicsStatus: "configurable_active",
  xpPerConfirmedTrade: 25,
  xpPerUsdTradedDivisor: 100,
  xpPerTokenLaunch: 150,
  xpPerMissionCompleted: 100,
  xpPerLevelBase: 250,
  xpLevelExponent: 1.5,
};

export function computeLevelFromXp(
  totalXp: number,
  config: XpProgressionConfig = DEFAULT_XP_CONFIG,
): {
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
  progressPct: number;
} {
  const safeXp = Math.max(0, Math.floor(totalXp));
  let level = 1;
  let floorXp = 0;

  while (true) {
    const span = Math.round(
      config.xpPerLevelBase * Math.pow(level, config.xpLevelExponent),
    );
    if (safeXp < floorXp + span) {
      const progress = safeXp - floorXp;
      const progressPct = span > 0 ? Math.min(100, Math.round((progress / span) * 100)) : 100;
      return {
        level,
        currentLevelXp: progress,
        nextLevelXp: span,
        progressPct,
      };
    }
    floorXp += span;
    level += 1;
    if (level > 500) {
      return { level: 500, currentLevelXp: 0, nextLevelXp: 0, progressPct: 100 };
    }
  }
}

export const DEFAULT_ACHIEVEMENTS: readonly AchievementConfig[] = [
  {
    slug: "first_verified_trade",
    title: "First Blood",
    description: "Execute your first verified on-chain trade on HAFNIR.",
    category: "trading",
    rarity: "common",
    metricType: "confirmed_trades",
    thresholdValue: "1.00000000",
    xpReward: 50,
  },
  {
    slug: "volume_10k",
    title: "Obsidian Operator",
    description: "Reach $10,000 in cumulative verified trading volume.",
    category: "trading",
    rarity: "rare",
    metricType: "total_volume_usd",
    thresholdValue: "10000.00000000",
    xpReward: 200,
  },
  {
    slug: "volume_100k",
    title: "Emerald Whale",
    description: "Reach $100,000 in cumulative verified trading volume.",
    category: "trading",
    rarity: "epic",
    metricType: "total_volume_usd",
    thresholdValue: "100000.00000000",
    xpReward: 500,
  },
  {
    slug: "first_launch",
    title: "Token Architect",
    description: "Launch a verified token on the HAFNIR Launchpad.",
    category: "launchpad",
    rarity: "rare",
    metricType: "token_launches",
    thresholdValue: "1.00000000",
    xpReward: 200,
  },
  {
    slug: "arena_1000_pts",
    title: "Arena Contender",
    description: "Earn 1,000 cumulative Arena points.",
    category: "arena",
    rarity: "rare",
    metricType: "arena_points",
    thresholdValue: "1000.00000000",
    xpReward: 150,
  },
  {
    slug: "streak_7_days",
    title: "Iron Discipline",
    description: "Maintain a 7-day Arena trading streak.",
    category: "arena",
    rarity: "epic",
    metricType: "streak_days",
    thresholdValue: "7.00000000",
    xpReward: 300,
  },
  {
    slug: "arena_10000_pts",
    title: "Apex Gladiator",
    description: "Earn 10,000 cumulative Arena points.",
    category: "arena",
    rarity: "legendary",
    metricType: "arena_points",
    thresholdValue: "10000.00000000",
    xpReward: 1000,
  },
] as const;

export function getUtcDayKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function getUtcWeekKey(date: Date = new Date()): string {
  const d = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}
