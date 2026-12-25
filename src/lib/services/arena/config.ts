export const USD_SCALE = BigInt(100_000_000); // 1e8

export type MarketBucket = "spots" | "bonding" | "graduated";

export interface DailyMissionConfig {
  key: string;
  title: string;
  description: string;
  marketBucket?: MarketBucket;
  requiresCreatorToken?: boolean;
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
  targetUsd?: string;
  targetUsdScaled?: bigint;
  targetCount?: number;
  points: number;
}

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
    description: "Complete 1 eligible trade on a creator-launched token today.",
    requiresCreatorToken: true,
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
    key: "weekly_spots_4000",
    title: "Weekly Spots Volume",
    description: "Trade $4,000 in verified Spots volume this week.",
    marketBucket: "spots",
    targetUsd: "4000.00000000",
    targetUsdScaled: BigInt(4_000) * USD_SCALE,
    points: 400,
  },
  {
    key: "weekly_bonding_4000",
    title: "Weekly Bonding Volume",
    description: "Trade $4,000 in verified Bonding Curve volume this week.",
    marketBucket: "bonding",
    targetUsd: "4000.00000000",
    targetUsdScaled: BigInt(4_000) * USD_SCALE,
    points: 400,
  },
  {
    key: "weekly_graduated_4000",
    title: "Weekly Graduated Volume",
    description: "Trade $4,000 in verified Graduated volume this week.",
    marketBucket: "graduated",
    targetUsd: "4000.00000000",
    targetUsdScaled: BigInt(4_000) * USD_SCALE,
    points: 400,
  },
  {
    key: "weekly_launchpad_10_trades",
    title: "HAFNIR Launchpad Trader",
    description: "Complete 10 eligible trades on HAFNIR Launchpad tokens this week.",
    requiresHafnirLaunchpad: true,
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
 * Configurable Streak Bonus schedule. Bonus points remain null/unconfigured
 * until final streak multiplier values are approved.
 */
export const DEFAULT_STREAK_CONFIG: StreakBonusConfig = {
  economicsStatus: "unconfigured",
  resetTimezone: "UTC",
  graceDays: 0,
  milestones: [
    { days: 3, bonusPoints: null, label: "3-Day Streak" },
    { days: 7, bonusPoints: null, label: "7-Day Streak" },
    { days: 14, bonusPoints: null, label: "14-Day Streak" },
    { days: 30, bonusPoints: null, label: "30-Day Streak" },
  ],
};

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
