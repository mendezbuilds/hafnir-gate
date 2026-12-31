import { randomUUID } from "node:crypto";
import { desc, eq, sql } from "drizzle-orm";
import { getDb, type DbExecutor } from "@/lib/db";
import {
  arenaCampaign,
  arenaMissionProgress,
  arenaMissionTradeEvent,
  arenaPointsLedger,
  arenaQuestCompletion,
  arenaSpecialQuest,
  arenaStreak,
  arenaStreakBonusAward,
  user,
} from "@/lib/db/schema";
import { formatScaledUsd } from "@/lib/services/fee-ledger";
import { isProductionRewardsEligibleNetwork } from "@/lib/networks/registry";
import { inspectUserRewardHoldStatus } from "@/lib/services/rewards/ledger";
import { formatScaledUsd2, parseUsdToScaled } from "@/lib/services/rewards/types";
import {
  CREATOR_CAMPAIGN_MIN_DISTINCT_TRADERS,
  DAILY_MISSIONS,
  DEFAULT_STREAK_CONFIG,
  DEFAULT_XP_CONFIG,
  getHighestStreakMilestone,
  getUtcDayKey,
  getUtcWeekKey,
  MAX_DAILY_BASE_POINTS,
  MAX_WEEKLY_BASE_POINTS,
  SEASON_TRADER_POOL_TIERS,
  SPECIAL_QUESTS,
  WEEKLY_MISSIONS,
  type MarketBucket,
} from "@/lib/services/arena/config";
import {
  loadSeason1Standings,
  SEASON_1_CAMPAIGN_ID,
} from "@/lib/services/arena/season1";
import { awardXpIdempotent } from "@/lib/services/progression/service";

export interface MissionProgressView {
  key: string;
  title: string;
  description: string;
  periodType: "daily" | "weekly";
  progressUsd: string;
  targetUsd: string | null;
  progressCount: number;
  targetCount: number | null;
  progressPct: number;
  points: number;
  pointsAwarded: number;
  completed: boolean;
  completedAt: string | null;
}

export interface SpecialQuestView {
  slug: string;
  title: string;
  description: string;
  questType: "token_creation" | "volume";
  marketBucket: MarketBucket | null;
  progressUsd: string;
  targetUsd: string | null;
  progressCount: number;
  targetCount: number | null;
  progressPct: number;
  completed: boolean;
  completedAt: string | null;
  economicsStatus: "unconfigured" | "configured";
  usdcRewardUsd: string | null;
  fundedPoolActive: boolean;
  claimStatus: string;
}

export interface ArenaLeaderboardRow {
  rank: number;
  userId: string;
  displayName: string;
  username: string | null;
  isPublicProfile: boolean;
  points: number;
  eligibleVolumeUsd?: string;
  eligibleTradeCount?: number;
  projectedPrizeUsd?: string;
}

export async function ensureArenaSeeds(executor?: DbExecutor): Promise<{
  activeCampaignId: string;
}> {
  const db = executor ?? getDb();
  const seasonId = SEASON_1_CAMPAIGN_ID;

  await db
    .insert(arenaCampaign)
    .values({
      id: seasonId,
      slug: "season-1-genesis",
      title: "Season 1: Genesis Arena",
      description:
        "2-month HAFNIR competitive trading season across Spots, Bonding, and Graduated markets.",
      seasonNumber: 1,
      status: "not_scheduled",
      economicsStatus: "configured",
      prizePoolUsd: "0.00000000",
      startsAt: null,
      endsAt: null,
      configJson: JSON.stringify(DEFAULT_STREAK_CONFIG),
    })
    .onConflictDoNothing();

  // Special USDC quests are NOT launching for Season 1 (kept inactive so UI hides them).
  for (const q of SPECIAL_QUESTS) {
    await db
      .insert(arenaSpecialQuest)
      .values({
        id: q.slug,
        slug: q.slug,
        title: q.title,
        description: q.description,
        questType: q.questType,
        marketBucket: q.marketBucket,
        targetUsd: q.targetUsd,
        targetCount: q.targetCount,
        economicsStatus: "unconfigured",
        usdcRewardUsd: null,
        fundedPoolActive: false,
        isActive: false,
      })
      .onConflictDoNothing();
  }

  const season1 = await db.query.arenaCampaign?.findFirst?.({
    where: eq(arenaCampaign.id, seasonId),
  });

  return { activeCampaignId: season1?.id ?? seasonId };
}

/**
 * Pure helper: computes streak bonus delta for a continuous UTC streak run.
 * Only the highest milestone applies per run (3d +100, 5d +250 total, 7d +500 total).
 */
export function computeStreakBonusDelta(params: {
  streakDays: number;
  alreadyAwardedTotal: number;
}): { milestoneDays: number; newTotalBonus: number; deltaPoints: number } | null {
  const milestone = getHighestStreakMilestone(params.streakDays);
  if (!milestone) return null;
  if (milestone.bonusPoints <= params.alreadyAwardedTotal) return null;
  return {
    milestoneDays: milestone.days,
    newTotalBonus: milestone.bonusPoints,
    deltaPoints: milestone.bonusPoints - params.alreadyAwardedTotal,
  };
}

/**
 * Updates a user's UTC streak ONLY when at least one daily mission is completed on `dayKey`.
 * Awards streak milestone delta per continuous run (3d +100, 5d +250 total, 7d +500 total).
 * Starting a new run after missing a day earns the bonuses again.
 */
export async function updateArenaStreakForUser(
  userId: string,
  dayKey: string,
  executor?: DbExecutor,
  campaignId: string = SEASON_1_CAMPAIGN_ID,
): Promise<{
  currentStreak: number;
  longestStreak: number;
  runStartDay: string;
  bonusAwardedDelta: number;
}> {
  const db = executor ?? getDb();
  const inserted = await db
    .insert(arenaStreak)
    .values({
      userId,
      currentStreak: 1,
      longestStreak: 1,
      lastActiveDay: dayKey,
      currentRunStartDay: dayKey,
    })
    .onConflictDoNothing()
    .returning({ userId: arenaStreak.userId });

  let currentStreak = 1;
  let longestStreak = 1;
  let runStartDay = dayKey;

  if (inserted.length === 0) {
    const existing = await db.query.arenaStreak?.findFirst?.({
      where: eq(arenaStreak.userId, userId),
    });
    if (!existing) {
      return { currentStreak: 0, longestStreak: 0, runStartDay: dayKey, bonusAwardedDelta: 0 };
    }
    if (existing.lastActiveDay === dayKey) {
      currentStreak = existing.currentStreak;
      longestStreak = existing.longestStreak;
      runStartDay = existing.currentRunStartDay || dayKey;
    } else {
      const prevDate = existing.lastActiveDay
        ? new Date(`${existing.lastActiveDay}T00:00:00.000Z`)
        : null;
      const currDate = new Date(`${dayKey}T00:00:00.000Z`);
      const diffDays = prevDate
        ? Math.round((currDate.getTime() - prevDate.getTime()) / 86_400_000)
        : 999;

      // Never regress streak when processing an older backfilled trade
      if (diffDays <= 0) {
        return {
          currentStreak: existing.currentStreak,
          longestStreak: existing.longestStreak,
          runStartDay: existing.currentRunStartDay || existing.lastActiveDay || dayKey,
          bonusAwardedDelta: 0,
        };
      }

      if (diffDays === 1) {
        currentStreak = existing.currentStreak + 1;
        runStartDay = existing.currentRunStartDay || existing.lastActiveDay || dayKey;
      } else {
        // Missed a day -> brand-new run starts today (can earn bonuses again)
        currentStreak = 1;
        runStartDay = dayKey;
      }
      longestStreak = Math.max(existing.longestStreak, currentStreak);

      await db
        .update(arenaStreak)
        .set({
          currentStreak,
          longestStreak,
          lastActiveDay: dayKey,
          currentRunStartDay: runStartDay,
        })
        .where(eq(arenaStreak.userId, userId));
    }
  }

  // Evaluate highest-only-per-run streak bonus
  const milestone = getHighestStreakMilestone(currentStreak);
  if (!milestone) {
    return { currentStreak, longestStreak, runStartDay, bonusAwardedDelta: 0 };
  }

  const existingAward = await db.query.arenaStreakBonusAward?.findFirst?.({
    where: sql`${arenaStreakBonusAward.userId} = ${userId} AND ${arenaStreakBonusAward.campaignId} = ${campaignId} AND ${arenaStreakBonusAward.runStartDay} = ${runStartDay}`,
  });
  const alreadyAwardedTotal = existingAward?.totalBonusAwarded ?? 0;
  const bonus = computeStreakBonusDelta({
    streakDays: currentStreak,
    alreadyAwardedTotal,
  });
  if (!bonus) {
    return { currentStreak, longestStreak, runStartDay, bonusAwardedDelta: 0 };
  }

  if (!existingAward) {
    await db
      .insert(arenaStreakBonusAward)
      .values({
        id: randomUUID(),
        userId,
        campaignId,
        runStartDay,
        highestMilestoneDays: bonus.milestoneDays,
        totalBonusAwarded: bonus.newTotalBonus,
      })
      .onConflictDoNothing();
  } else {
    await db
      .update(arenaStreakBonusAward)
      .set({
        highestMilestoneDays: bonus.milestoneDays,
        totalBonusAwarded: bonus.newTotalBonus,
      })
      .where(eq(arenaStreakBonusAward.id, existingAward.id));
  }

  const weekKey = getUtcWeekKey(new Date(`${dayKey}T00:00:00.000Z`));
  await db
    .insert(arenaPointsLedger)
    .values({
      id: randomUUID(),
      idempotencyKey: `arena:streak:${campaignId}:${userId}:${runStartDay}:${bonus.milestoneDays}d`,
      userId,
      campaignId,
      periodDayKey: dayKey,
      periodWeekKey: weekKey,
      sourceType: "streak_bonus",
      sourceRef: `streak_${bonus.milestoneDays}d_run_${runStartDay}`,
      points: bonus.deltaPoints,
    })
    .onConflictDoNothing();

  return {
    currentStreak,
    longestStreak,
    runStartDay,
    bonusAwardedDelta: bonus.deltaPoints,
  };
}

async function upsertMissionProgressAndAwardPoints(params: {
  db: DbExecutor;
  userId: string;
  activeCampaignId: string;
  periodType: "daily" | "weekly";
  periodKey: string;
  dayKey: string;
  weekKey: string;
  executionKey?: string;
  mission: {
    key: string;
    targetUsd?: string;
    targetUsdScaled?: bigint;
    targetCount?: number;
    points: number;
  };
  tradeUsdScaled: bigint;
  confirmedAt: Date;
}): Promise<{ completedDailyThisCall: boolean }> {
  const { db, mission: m } = params;
  const sourceType =
    params.periodType === "daily" ? "daily_mission" : "weekly_mission";

  // Hard per-trade mission deduplication: one trade is never counted twice for the same mission.
  if (params.executionKey?.trim()) {
    const evt = await db
      .insert(arenaMissionTradeEvent)
      .values({
        id: randomUUID(),
        executionKey: params.executionKey.trim(),
        missionKey: m.key,
        userId: params.userId,
        campaignId: params.activeCampaignId,
        periodType: params.periodType,
        periodKey: params.periodKey,
        tradeUsdAmount: formatScaledUsd(params.tradeUsdScaled),
        confirmedAt: params.confirmedAt,
      })
      .onConflictDoNothing()
      .returning({ id: arenaMissionTradeEvent.id });

    if (evt.length === 0) {
      return { completedDailyThisCall: false };
    }
  }

  const upserted = await db
    .insert(arenaMissionProgress)
    .values({
      id: randomUUID(),
      userId: params.userId,
      campaignId: params.activeCampaignId,
      periodType: params.periodType,
      periodKey: params.periodKey,
      missionKey: m.key,
      progressUsd: formatScaledUsd(params.tradeUsdScaled),
      progressCount: 1,
      targetUsd: m.targetUsd ?? null,
      targetCount: m.targetCount ?? null,
      pointsAwarded: 0,
      completedAt: null,
    })
    .onConflictDoUpdate({
      target: [
        arenaMissionProgress.userId,
        arenaMissionProgress.periodType,
        arenaMissionProgress.periodKey,
        arenaMissionProgress.missionKey,
      ],
      set: {
        progressUsd: sql`(${arenaMissionProgress.progressUsd}::numeric + ${formatScaledUsd(params.tradeUsdScaled)}::numeric)`,
        progressCount: sql`${arenaMissionProgress.progressCount} + 1`,
        updatedAt: new Date(),
      },
    })
    .returning();

  const row = upserted[0];
  if (!row) return { completedDailyThisCall: false };

  const nextUsdScaled = parseUsdToScaled(row.progressUsd);
  const nextCount = row.progressCount;
  const targetMet =
    (m.targetUsdScaled !== undefined && nextUsdScaled >= m.targetUsdScaled) ||
    (m.targetCount !== undefined && nextCount >= m.targetCount);
  const alreadyAwarded = row.pointsAwarded > 0;

  if (targetMet && (!alreadyAwarded || !row.completedAt)) {
    await db
      .update(arenaMissionProgress)
      .set({
        pointsAwarded: alreadyAwarded ? row.pointsAwarded : m.points,
        completedAt: row.completedAt ?? params.confirmedAt,
        updatedAt: new Date(),
      })
      .where(eq(arenaMissionProgress.id, row.id));
  }

  if (targetMet && !alreadyAwarded) {
    const insertedPt = await db
      .insert(arenaPointsLedger)
      .values({
        id: randomUUID(),
        idempotencyKey: `arena:${params.periodType}:${params.userId}:${params.periodKey}:${m.key}`,
        userId: params.userId,
        campaignId: params.activeCampaignId,
        periodDayKey: params.dayKey,
        periodWeekKey: params.weekKey,
        sourceType,
        sourceRef: m.key,
        points: m.points,
      })
      .onConflictDoNothing()
      .returning({ id: arenaPointsLedger.id });

    if (insertedPt.length > 0) {
      await awardXpIdempotent(
        {
          idempotencyKey: `xp:mission:${params.periodType}:${params.userId}:${params.periodKey}:${m.key}`,
          userId: params.userId,
          sourceType: "mission",
          sourceRef: m.key,
          xpAmount: DEFAULT_XP_CONFIG.xpPerMissionCompleted,
        },
        db,
      );
      return { completedDailyThisCall: params.periodType === "daily" };
    }
  }

  return { completedDailyThisCall: false };
}

/**
 * Updates daily/weekly Arena mission progress and awards capped base points
 * idempotently from one verified, reconciled, production trade inside Season 1.
 * - Excludes suspended/restricted/wash-trade flagged users.
 * - Enforces $10 minimum on creator-token missions (trade still counts toward category volume).
 * - Counts trades by `confirmedAt` timestamp (even if processed later).
 * - Advances UTC streak ONLY when at least one daily mission completes.
 */
export async function recordArenaTradeProgress(
  params: {
    userId: string;
    executionKey?: string;
    network: string;
    marketBucket: MarketBucket;
    isHafnirLaunchpad: boolean;
    isCreatorToken: boolean;
    tradeUsdScaled: bigint;
    confirmedAt: Date;
  },
  executor?: DbExecutor,
): Promise<void> {
  if (!isProductionRewardsEligibleNetwork(params.network)) return;
  if (params.tradeUsdScaled <= BigInt(0)) return;

  const db = executor ?? getDb();
  const { activeCampaignId } = await ensureArenaSeeds(db);

  // Enforce Season 1 schedule window strictly by `confirmedAt` (even if processed later).
  // When Season 1 is `not_scheduled` (startsAt/endsAt null), NO trades count.
  const campaign = await db.query.arenaCampaign?.findFirst?.({
    where: eq(arenaCampaign.id, activeCampaignId),
  });
  if (
    !campaign ||
    campaign.status === "not_scheduled" ||
    !campaign.startsAt ||
    !campaign.endsAt
  ) {
    return;
  }
  const ts = params.confirmedAt.getTime();
  if (ts < campaign.startsAt.getTime() || ts > campaign.endsAt.getTime()) {
    return;
  }
  if (campaign.frozenAt || campaign.status === "frozen") {
    return;
  }

  // Exclude suspended, restricted, or wash/self-trade flagged users from Arena scoring.
  const holdCheck = await inspectUserRewardHoldStatus(params.userId, db);
  if (holdCheck.held) return;

  const dayKey = getUtcDayKey(params.confirmedAt);
  const weekKey = getUtcWeekKey(params.confirmedAt);
  let anyDailyCompleted = false;

  // 1. Daily Missions
  for (const m of DAILY_MISSIONS) {
    const matchesBucket = Boolean(
      m.marketBucket && m.marketBucket === params.marketBucket,
    );
    const matchesCreator = Boolean(
      m.requiresCreatorToken &&
        params.isCreatorToken &&
        (!m.minTradeUsdScaled || params.tradeUsdScaled >= m.minTradeUsdScaled),
    );
    if (!matchesBucket && !matchesCreator) continue;

    const res = await upsertMissionProgressAndAwardPoints({
      db,
      userId: params.userId,
      activeCampaignId,
      periodType: "daily",
      periodKey: dayKey,
      dayKey,
      weekKey,
      executionKey: params.executionKey,
      mission: m,
      tradeUsdScaled: params.tradeUsdScaled,
      confirmedAt: params.confirmedAt,
    });
    if (res.completedDailyThisCall) anyDailyCompleted = true;
  }

  // 2. Weekly Missions ($4,500 volume / 10 creator-token trades >= $10)
  for (const m of WEEKLY_MISSIONS) {
    const matchesBucket = Boolean(
      m.marketBucket && m.marketBucket === params.marketBucket,
    );
    const matchesLaunchpad = Boolean(
      m.requiresHafnirLaunchpad &&
        params.isHafnirLaunchpad &&
        (!m.minTradeUsdScaled || params.tradeUsdScaled >= m.minTradeUsdScaled),
    );
    if (!matchesBucket && !matchesLaunchpad) continue;

    await upsertMissionProgressAndAwardPoints({
      db,
      userId: params.userId,
      activeCampaignId,
      periodType: "weekly",
      periodKey: weekKey,
      dayKey,
      weekKey,
      executionKey: params.executionKey,
      mission: m,
      tradeUsdScaled: params.tradeUsdScaled,
      confirmedAt: params.confirmedAt,
    });
  }

  // 3. Streak advances ONLY when at least one daily mission completes on this UTC day
  if (anyDailyCompleted) {
    await updateArenaStreakForUser(params.userId, dayKey, db, activeCampaignId);
  }
}

/**
 * Special USDC quests are NOT launching for Season 1 (kept inactive / no-op).
 */
export async function evaluateSpecialQuestsForTrade(
  _params: {
    userId: string;
    marketBucket: MarketBucket;
    tradeUsdScaled: bigint;
    confirmedAt: Date;
  },
  _executor?: DbExecutor,
): Promise<void> {
  void _params;
  void _executor;
}

export async function recordSpecialQuestTokenCreation(
  params: {
    userId: string;
    network: string;
    confirmedAt: Date;
  },
  executor?: DbExecutor,
): Promise<void> {
  if (!isProductionRewardsEligibleNetwork(params.network)) return;
  const db = executor ?? getDb();
  const q = await db.query.arenaSpecialQuest?.findFirst?.({
    where: eq(arenaSpecialQuest.slug, "quest_token_creation"),
  });
  if (!q || !q.isActive) return;

  await db
    .insert(arenaQuestCompletion)
    .values({
      id: randomUUID(),
      idempotencyKey: `quest:${params.userId}:${q.id}`,
      userId: params.userId,
      questId: q.id,
      progressUsd: "0.00000000",
      progressCount: 1,
      completed: true,
      completedAt: params.confirmedAt,
      usdcRewardUsd: null,
      claimStatus: "unconfigured",
    })
    .onConflictDoNothing();
}

function isMissingRelationError(err: unknown): boolean {
  const code =
    (err as { code?: string; cause?: { code?: string } } | null)?.code ??
    (err as { cause?: { code?: string } } | null)?.cause?.code;
  if (code === "42P01") return true;
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return msg.includes("does not exist");
}

export async function getArenaOverviewForUser(userId: string | null) {
  const db = getDb();
  const now = new Date();
  const dayKey = getUtcDayKey(now);
  const weekKey = getUtcWeekKey(now);

  try {
    // Strictly read-only: NEVER call ensureArenaSeeds() on GET / build prerender.
    const activeCampaignId = SEASON_1_CAMPAIGN_ID;

    const [
      campaigns,
      progressRows,
      streakRow,
      pointsAgg,
      season1Data,
    ] = await Promise.all([
      db.select().from(arenaCampaign).orderBy(desc(arenaCampaign.seasonNumber)),
      userId
        ? db
            .select()
            .from(arenaMissionProgress)
            .where(eq(arenaMissionProgress.userId, userId))
        : Promise.resolve([]),
      userId
        ? db.query.arenaStreak?.findFirst?.({
            where: eq(arenaStreak.userId, userId),
          })
        : Promise.resolve(null),
      userId
        ? db
            .select({
              total: sql<number>`coalesce(sum(${arenaPointsLedger.points}), 0)::int`,
              daily: sql<number>`coalesce(sum(case when ${arenaPointsLedger.periodDayKey} = ${dayKey} then ${arenaPointsLedger.points} else 0 end), 0)::int`,
              weekly: sql<number>`coalesce(sum(case when ${arenaPointsLedger.periodWeekKey} = ${weekKey} then ${arenaPointsLedger.points} else 0 end), 0)::int`,
            })
            .from(arenaPointsLedger)
            .where(eq(arenaPointsLedger.userId, userId))
        : Promise.resolve([{ total: 0, daily: 0, weekly: 0 }]),
      loadSeason1Standings(db).catch(() => null),
    ]);

    const normalizedCampaigns =
      campaigns.length > 0
        ? campaigns
        : [
            {
              id: SEASON_1_CAMPAIGN_ID,
              slug: "season-1-genesis",
              title: "Season 1: Genesis Arena",
              description:
                "2-month HAFNIR competitive trading season across Spots, Bonding, and Graduated markets.",
              seasonNumber: 1,
              status: "not_scheduled",
              economicsStatus: "configured",
              prizePoolUsd: "0.00000000",
              startsAt: null,
              endsAt: null,
            },
          ];

    return buildArenaOverviewPayload({
      dayKey,
      weekKey,
      activeCampaignId,
      campaigns: normalizedCampaigns,
      progressRows,
      streakRow: streakRow ?? null,
      pointsAgg: pointsAgg[0] ?? { total: 0, daily: 0, weekly: 0 },
      season1Data,
    });
  } catch (err) {
    if (!isMissingRelationError(err)) throw err;
    return buildArenaOverviewPayload({
      dayKey,
      weekKey,
      activeCampaignId: SEASON_1_CAMPAIGN_ID,
      campaigns: [
        {
          id: SEASON_1_CAMPAIGN_ID,
          slug: "season-1-genesis",
          title: "Season 1: Genesis Arena",
          description:
            "2-month HAFNIR competitive trading season across Spots, Bonding, and Graduated markets.",
          seasonNumber: 1,
          status: "not_scheduled",
          economicsStatus: "configured",
          prizePoolUsd: "0.00000000",
          startsAt: null,
          endsAt: null,
        },
      ],
      progressRows: [],
      streakRow: null,
      pointsAgg: { total: 0, daily: 0, weekly: 0 },
      season1Data: null,
    });
  }
}

function buildArenaOverviewPayload(params: {
  dayKey: string;
  weekKey: string;
  activeCampaignId: string;
  campaigns: Array<{
    id: string;
    slug: string;
    title: string;
    description: string;
    seasonNumber: number;
    status: string;
    economicsStatus: string;
    prizePoolUsd: string | null;
    startsAt: Date | null;
    endsAt: Date | null;
  }>;
  progressRows: Array<{
    periodType: string;
    periodKey: string;
    missionKey: string;
    progressUsd: string;
    progressCount: number;
    pointsAwarded: number;
    completedAt: Date | null;
  }>;
  streakRow: {
    currentStreak: number;
    longestStreak: number;
    lastActiveDay: string | null;
  } | null;
  pointsAgg: { total: number; daily: number; weekly: number };
  season1Data: Awaited<ReturnType<typeof loadSeason1Standings>>;
}) {
  const {
    dayKey,
    weekKey,
    activeCampaignId,
    campaigns,
    progressRows,
    streakRow,
    pointsAgg,
    season1Data,
  } = params;

  const dailyMap = new Map(
    progressRows
      .filter((r) => r.periodType === "daily" && r.periodKey === dayKey)
      .map((r) => [r.missionKey, r]),
  );
  const weeklyMap = new Map(
    progressRows
      .filter((r) => r.periodType === "weekly" && r.periodKey === weekKey)
      .map((r) => [r.missionKey, r]),
  );

  const dailyMissions: MissionProgressView[] = DAILY_MISSIONS.map((m) => {
    const row = dailyMap.get(m.key);
    const progScaled = row ? parseUsdToScaled(row.progressUsd) : BigInt(0);
    const progCount = row?.progressCount ?? 0;
    let pct = 0;
    if (m.targetUsdScaled && m.targetUsdScaled > BigInt(0)) {
      pct = Math.min(100, Number((progScaled * BigInt(100)) / m.targetUsdScaled));
    } else if (m.targetCount && m.targetCount > 0) {
      pct = Math.min(100, Math.round((progCount / m.targetCount) * 100));
    }
    return {
      key: m.key,
      title: m.title,
      description: m.description,
      periodType: "daily",
      progressUsd: formatScaledUsd(progScaled),
      targetUsd: m.targetUsd ?? null,
      progressCount: progCount,
      targetCount: m.targetCount ?? null,
      progressPct: pct,
      points: m.points,
      pointsAwarded: row?.pointsAwarded ?? 0,
      completed: Boolean(row?.completedAt),
      completedAt: row?.completedAt ? row.completedAt.toISOString() : null,
    };
  });

  const weeklyMissions: MissionProgressView[] = WEEKLY_MISSIONS.map((m) => {
    const row = weeklyMap.get(m.key);
    const progScaled = row ? parseUsdToScaled(row.progressUsd) : BigInt(0);
    const progCount = row?.progressCount ?? 0;
    let pct = 0;
    if (m.targetUsdScaled && m.targetUsdScaled > BigInt(0)) {
      pct = Math.min(100, Number((progScaled * BigInt(100)) / m.targetUsdScaled));
    } else if (m.targetCount && m.targetCount > 0) {
      pct = Math.min(100, Math.round((progCount / m.targetCount) * 100));
    }
    return {
      key: m.key,
      title: m.title,
      description: m.description,
      periodType: "weekly",
      progressUsd: formatScaledUsd(progScaled),
      targetUsd: m.targetUsd ?? null,
      progressCount: progCount,
      targetCount: m.targetCount ?? null,
      progressPct: pct,
      points: m.points,
      pointsAwarded: row?.pointsAwarded ?? 0,
      completed: Boolean(row?.completedAt),
      completedAt: row?.completedAt ? row.completedAt.toISOString() : null,
    };
  });

  const activeCampaign =
    campaigns.find((c) => c.id === activeCampaignId) ?? campaigns[0] ?? null;

  const poolSummary = season1Data
    ? {
        eligibleVolumeUsd: formatScaledUsd2(season1Data.totalEligibleVolumeScaled),
        unlockedTier: season1Data.pool.unlockedTier,
        unlockedPoolUsd: formatScaledUsd2(season1Data.pool.unlockedPoolUsdScaled),
        nextTierLabel: season1Data.pool.nextTierLabel,
        nextThresholdUsd: season1Data.pool.nextThresholdUsdScaled
          ? formatScaledUsd2(season1Data.pool.nextThresholdUsdScaled)
          : null,
        nextPoolUsd: season1Data.pool.nextPoolUsdScaled
          ? formatScaledUsd2(season1Data.pool.nextPoolUsdScaled)
          : null,
        progressPctToNext: season1Data.pool.progressPctToNext,
        tiers: SEASON_TRADER_POOL_TIERS.map((t) => ({
          tier: t.tier,
          label: t.label,
          thresholdUsd: formatScaledUsd2(t.thresholdUsdScaled),
          poolUsd: formatScaledUsd2(t.poolUsdScaled),
        })),
      }
    : {
        eligibleVolumeUsd: "0.00",
        unlockedTier: 0,
        unlockedPoolUsd: "0.00",
        nextTierLabel: "$1M",
        nextThresholdUsd: "1000000.00",
        nextPoolUsd: "1000.00",
        progressPctToNext: 0,
        tiers: SEASON_TRADER_POOL_TIERS.map((t) => ({
          tier: t.tier,
          label: t.label,
          thresholdUsd: formatScaledUsd2(t.thresholdUsdScaled),
          poolUsd: formatScaledUsd2(t.poolUsdScaled),
        })),
      };

  const creatorCampaignTop10 = (season1Data?.creatorStandings ?? [])
    .slice(0, 10)
    .map((c) => ({
      rank: c.rank,
      qualifies: c.qualifies,
      tokenAddress: c.tokenAddress,
      tokenName: c.tokenName,
      tokenSymbol: c.tokenSymbol,
      network: c.network,
      creatorDisplayName: c.creatorDisplayName,
      distinctTradersCount: c.distinctTradersCount,
      minDistinctTradersRequired: CREATOR_CAMPAIGN_MIN_DISTINCT_TRADERS,
      eligibleVolumeUsd: formatScaledUsd2(c.eligibleVolumeUsdScaled),
      projectedPrizeUsd: c.projectedPrizeUsd,
    }));

  return {
    dayKey,
    weekKey,
    maxDailyBasePoints: MAX_DAILY_BASE_POINTS,
    maxWeeklyBasePoints: MAX_WEEKLY_BASE_POINTS,
    points: {
      total: pointsAgg.total,
      daily: pointsAgg.daily,
      weekly: pointsAgg.weekly,
    },
    streak: {
      currentStreak: streakRow?.currentStreak ?? 0,
      longestStreak: streakRow?.longestStreak ?? 0,
      lastActiveDay: streakRow?.lastActiveDay ?? null,
      config: DEFAULT_STREAK_CONFIG,
    },
    activeCampaign: activeCampaign
      ? {
          id: activeCampaign.id,
          slug: activeCampaign.slug,
          title: activeCampaign.title,
          description: activeCampaign.description,
          seasonNumber: activeCampaign.seasonNumber,
          status: activeCampaign.status,
          economicsStatus: activeCampaign.economicsStatus,
          prizePoolUsd: poolSummary.unlockedPoolUsd,
          startsAt: activeCampaign.startsAt
            ? activeCampaign.startsAt.toISOString()
            : null,
          endsAt: activeCampaign.endsAt
            ? activeCampaign.endsAt.toISOString()
            : null,
        }
      : null,
    campaigns: campaigns.map((c) => ({
      id: c.id,
      slug: c.slug,
      title: c.title,
      seasonNumber: c.seasonNumber,
      status: c.status,
      economicsStatus: c.economicsStatus,
      prizePoolUsd: c.prizePoolUsd,
      startsAt: c.startsAt ? c.startsAt.toISOString() : null,
      endsAt: c.endsAt ? c.endsAt.toISOString() : null,
    })),
    season1Pool: poolSummary,
    creatorCampaignTop10,
    dailyMissions,
    weeklyMissions,
    // Special USDC quests are NOT launching — always hidden.
    specialQuests: [] as SpecialQuestView[],
  };
}

export async function getArenaPointsLeaderboard(params: {
  period: "daily" | "weekly" | "seasonal";
  limit?: number;
}): Promise<{ period: string; periodKey: string; items: ArenaLeaderboardRow[] }> {
  const db = getDb();
  const now = new Date();
  const dayKey = getUtcDayKey(now);
  const weekKey = getUtcWeekKey(now);
  const limit = Math.min(Math.max(params.limit ?? 50, 1), 100);

  if (params.period === "seasonal") {
    try {
      const season1 = await loadSeason1Standings(db);
      if (!season1) {
        return { period: "seasonal", periodKey: "season-1", items: [] };
      }
      return {
        period: "seasonal",
        periodKey: "season-1",
        items: season1.traderStandings.slice(0, limit).map((s) => ({
          rank: s.rank,
          userId: s.userId,
          displayName: s.displayName,
          username: s.username,
          isPublicProfile: s.isPublicProfile,
          points: s.seasonPoints,
          eligibleVolumeUsd: formatScaledUsd2(s.eligibleVolumeUsdScaled),
          eligibleTradeCount: s.eligibleTradeCount,
          projectedPrizeUsd: s.projectedPrizeUsd,
        })),
      };
    } catch (err) {
      if (!isMissingRelationError(err)) throw err;
      return { period: "seasonal", periodKey: "season-1", items: [] };
    }
  }

  const whereClause =
    params.period === "daily"
      ? eq(arenaPointsLedger.periodDayKey, dayKey)
      : eq(arenaPointsLedger.periodWeekKey, weekKey);

  try {
    const rows = await db
      .select({
        userId: arenaPointsLedger.userId,
        points: sql<number>`coalesce(sum(${arenaPointsLedger.points}), 0)::int`,
        name: user.name,
        username: user.username,
        isPublicProfile: user.isPublicProfile,
        accountStatus: user.accountStatus,
        canTrade: user.canTrade,
      })
      .from(arenaPointsLedger)
      .innerJoin(user, eq(arenaPointsLedger.userId, user.id))
      .where(whereClause)
      .groupBy(
        arenaPointsLedger.userId,
        user.name,
        user.username,
        user.isPublicProfile,
        user.accountStatus,
        user.canTrade,
      )
      .orderBy(desc(sql`coalesce(sum(${arenaPointsLedger.points}), 0)`))
      .limit(limit);

    const eligibleRows = rows.filter(
      (r) => r.accountStatus === "active" && r.canTrade === true,
    );

    return {
      period: params.period,
      periodKey: params.period === "daily" ? dayKey : weekKey,
      items: eligibleRows.map((r, idx) => ({
        rank: idx + 1,
        userId: r.userId,
        displayName: r.isPublicProfile
          ? r.username
            ? `@${r.username}`
            : r.name
          : `Trader #${r.userId.slice(-4)}`,
        username: r.isPublicProfile ? r.username : null,
        isPublicProfile: r.isPublicProfile,
        points: r.points,
      })),
    };
  } catch (err) {
    if (!isMissingRelationError(err)) throw err;
    return {
      period: params.period,
      periodKey: params.period === "daily" ? dayKey : weekKey,
      items: [],
    };
  }
}
