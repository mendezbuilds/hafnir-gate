import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  arenaCampaign,
  arenaMissionProgress,
  arenaPointsLedger,
  arenaQuestCompletion,
  arenaSpecialQuest,
  arenaStreak,
  user,
} from "@/lib/db/schema";
import { formatScaledUsd } from "@/lib/services/fee-ledger";
import { parseUsdToScaled } from "@/lib/services/rewards/types";
import {
  DAILY_MISSIONS,
  DEFAULT_STREAK_CONFIG,
  DEFAULT_XP_CONFIG,
  getUtcDayKey,
  getUtcWeekKey,
  MAX_DAILY_BASE_POINTS,
  MAX_WEEKLY_BASE_POINTS,
  SPECIAL_QUESTS,
  USD_SCALE,
  WEEKLY_MISSIONS,
  type MarketBucket,
} from "@/lib/services/arena/config";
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
}

export async function ensureArenaSeeds(): Promise<{
  activeCampaignId: string;
}> {
  const db = getDb();
  const seasonId = "camp_season_1";

  await db
    .insert(arenaCampaign)
    .values({
      id: seasonId,
      slug: "season-1-genesis",
      title: "Season 1: Genesis Arena",
      description:
        "Inaugural HAFNIR competitive trading season across Spots, Bonding, and Graduated markets.",
      seasonNumber: 1,
      status: "active",
      economicsStatus: "unconfigured",
      prizePoolUsd: null,
      startsAt: new Date("2026-12-01T00:00:00.000Z"),
      endsAt: new Date("2027-03-31T23:59:59.999Z"),
      configJson: JSON.stringify(DEFAULT_STREAK_CONFIG),
    })
    .onConflictDoNothing();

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
        economicsStatus: q.economicsStatus,
        usdcRewardUsd: q.usdcRewardUsd,
        fundedPoolActive: q.fundedPoolActive,
        isActive: true,
      })
      .onConflictDoNothing();
  }

  const active = await db.query.arenaCampaign?.findFirst?.({
    where: eq(arenaCampaign.status, "active"),
  });

  return { activeCampaignId: active?.id ?? seasonId };
}

/**
 * Updates daily/weekly Arena mission progress and awards capped base points
 * idempotently from one verified trade.
 */
export async function recordArenaTradeProgress(params: {
  userId: string;
  marketBucket: MarketBucket;
  isHafnirLaunchpad: boolean;
  isCreatorToken: boolean;
  tradeUsdScaled: bigint;
  confirmedAt: Date;
}): Promise<void> {
  const db = getDb();
  const { activeCampaignId } = await ensureArenaSeeds();
  const dayKey = getUtcDayKey(params.confirmedAt);
  const weekKey = getUtcWeekKey(params.confirmedAt);

  // 1. Daily Missions
  for (const m of DAILY_MISSIONS) {
    const matches =
      (m.marketBucket && m.marketBucket === params.marketBucket) ||
      (m.requiresCreatorToken && params.isCreatorToken);
    if (!matches) continue;

    const existing = await db.query.arenaMissionProgress?.findFirst?.({
      where: and(
        eq(arenaMissionProgress.userId, params.userId),
        eq(arenaMissionProgress.periodType, "daily"),
        eq(arenaMissionProgress.periodKey, dayKey),
        eq(arenaMissionProgress.missionKey, m.key),
      ),
    });

    const nextUsdScaled =
      (existing ? parseUsdToScaled(existing.progressUsd) : BigInt(0)) +
      params.tradeUsdScaled;
    const nextCount = (existing?.progressCount ?? 0) + 1;
    const targetMet =
      (m.targetUsdScaled !== undefined && nextUsdScaled >= m.targetUsdScaled) ||
      (m.targetCount !== undefined && nextCount >= m.targetCount);
    const alreadyAwarded = (existing?.pointsAwarded ?? 0) > 0;

    if (!existing) {
      await db
        .insert(arenaMissionProgress)
        .values({
          id: randomUUID(),
          userId: params.userId,
          campaignId: activeCampaignId,
          periodType: "daily",
          periodKey: dayKey,
          missionKey: m.key,
          progressUsd: formatScaledUsd(nextUsdScaled),
          progressCount: nextCount,
          targetUsd: m.targetUsd ?? null,
          targetCount: m.targetCount ?? null,
          pointsAwarded: targetMet ? m.points : 0,
          completedAt: targetMet ? params.confirmedAt : null,
        })
        .onConflictDoNothing();
    } else {
      await db
        .update(arenaMissionProgress)
        .set({
          progressUsd: formatScaledUsd(nextUsdScaled),
          progressCount: nextCount,
          pointsAwarded: alreadyAwarded
            ? existing.pointsAwarded
            : targetMet
              ? m.points
              : 0,
          completedAt: existing.completedAt ?? (targetMet ? params.confirmedAt : null),
        })
        .where(eq(arenaMissionProgress.id, existing.id));
    }

    if (targetMet && !alreadyAwarded) {
      const insertedPt = await db
        .insert(arenaPointsLedger)
        .values({
          id: randomUUID(),
          idempotencyKey: `arena:daily:${params.userId}:${dayKey}:${m.key}`,
          userId: params.userId,
          campaignId: activeCampaignId,
          periodDayKey: dayKey,
          periodWeekKey: weekKey,
          sourceType: "daily_mission",
          sourceRef: m.key,
          points: m.points,
        })
        .onConflictDoNothing()
        .returning({ id: arenaPointsLedger.id });

      if (insertedPt.length > 0) {
        await awardXpIdempotent({
          idempotencyKey: `xp:mission:daily:${params.userId}:${dayKey}:${m.key}`,
          userId: params.userId,
          sourceType: "mission",
          sourceRef: m.key,
          xpAmount: DEFAULT_XP_CONFIG.xpPerMissionCompleted,
        });
      }
    }
  }

  // 2. Weekly Missions
  for (const m of WEEKLY_MISSIONS) {
    const matches =
      (m.marketBucket && m.marketBucket === params.marketBucket) ||
      (m.requiresHafnirLaunchpad && params.isHafnirLaunchpad);
    if (!matches) continue;

    const existing = await db.query.arenaMissionProgress?.findFirst?.({
      where: and(
        eq(arenaMissionProgress.userId, params.userId),
        eq(arenaMissionProgress.periodType, "weekly"),
        eq(arenaMissionProgress.periodKey, weekKey),
        eq(arenaMissionProgress.missionKey, m.key),
      ),
    });

    const nextUsdScaled =
      (existing ? parseUsdToScaled(existing.progressUsd) : BigInt(0)) +
      params.tradeUsdScaled;
    const nextCount = (existing?.progressCount ?? 0) + 1;
    const targetMet =
      (m.targetUsdScaled !== undefined && nextUsdScaled >= m.targetUsdScaled) ||
      (m.targetCount !== undefined && nextCount >= m.targetCount);
    const alreadyAwarded = (existing?.pointsAwarded ?? 0) > 0;

    if (!existing) {
      await db
        .insert(arenaMissionProgress)
        .values({
          id: randomUUID(),
          userId: params.userId,
          campaignId: activeCampaignId,
          periodType: "weekly",
          periodKey: weekKey,
          missionKey: m.key,
          progressUsd: formatScaledUsd(nextUsdScaled),
          progressCount: nextCount,
          targetUsd: m.targetUsd ?? null,
          targetCount: m.targetCount ?? null,
          pointsAwarded: targetMet ? m.points : 0,
          completedAt: targetMet ? params.confirmedAt : null,
        })
        .onConflictDoNothing();
    } else {
      await db
        .update(arenaMissionProgress)
        .set({
          progressUsd: formatScaledUsd(nextUsdScaled),
          progressCount: nextCount,
          pointsAwarded: alreadyAwarded
            ? existing.pointsAwarded
            : targetMet
              ? m.points
              : 0,
          completedAt: existing.completedAt ?? (targetMet ? params.confirmedAt : null),
        })
        .where(eq(arenaMissionProgress.id, existing.id));
    }

    if (targetMet && !alreadyAwarded) {
      const insertedPt = await db
        .insert(arenaPointsLedger)
        .values({
          id: randomUUID(),
          idempotencyKey: `arena:weekly:${params.userId}:${weekKey}:${m.key}`,
          userId: params.userId,
          campaignId: activeCampaignId,
          periodDayKey: dayKey,
          periodWeekKey: weekKey,
          sourceType: "weekly_mission",
          sourceRef: m.key,
          points: m.points,
        })
        .onConflictDoNothing()
        .returning({ id: arenaPointsLedger.id });

      if (insertedPt.length > 0) {
        await awardXpIdempotent({
          idempotencyKey: `xp:mission:weekly:${params.userId}:${weekKey}:${m.key}`,
          userId: params.userId,
          sourceType: "mission",
          sourceRef: m.key,
          xpAmount: DEFAULT_XP_CONFIG.xpPerMissionCompleted,
        });
      }
    }
  }

  // 3. Streak update (UTC day)
  await updateArenaStreakForUser(params.userId, dayKey);

  // 4. Special Quests (volume-based)
  await evaluateSpecialQuestsForTrade({
    userId: params.userId,
    marketBucket: params.marketBucket,
    tradeUsdScaled: params.tradeUsdScaled,
    confirmedAt: params.confirmedAt,
  });
}

export async function updateArenaStreakForUser(
  userId: string,
  dayKey: string,
): Promise<void> {
  const db = getDb();
  const existing = await db.query.arenaStreak?.findFirst?.({
    where: eq(arenaStreak.userId, userId),
  });

  if (!existing) {
    await db
      .insert(arenaStreak)
      .values({
        userId,
        currentStreak: 1,
        longestStreak: 1,
        lastActiveDay: dayKey,
      })
      .onConflictDoNothing();
    return;
  }

  if (existing.lastActiveDay === dayKey) return;

  const prevDate = existing.lastActiveDay
    ? new Date(`${existing.lastActiveDay}T00:00:00.000Z`)
    : null;
  const currDate = new Date(`${dayKey}T00:00:00.000Z`);
  const diffDays = prevDate
    ? Math.round((currDate.getTime() - prevDate.getTime()) / 86_400_000)
    : 999;

  const nextStreak =
    diffDays === 1 ? existing.currentStreak + 1 : diffDays > 1 ? 1 : existing.currentStreak;
  const nextLongest = Math.max(existing.longestStreak, nextStreak);

  await db
    .update(arenaStreak)
    .set({
      currentStreak: nextStreak,
      longestStreak: nextLongest,
      lastActiveDay: dayKey,
    })
    .where(eq(arenaStreak.userId, userId));
}

export async function evaluateSpecialQuestsForTrade(params: {
  userId: string;
  marketBucket: MarketBucket;
  tradeUsdScaled: bigint;
  confirmedAt: Date;
}): Promise<void> {
  const db = getDb();
  const quests = await db
    .select()
    .from(arenaSpecialQuest)
    .where(eq(arenaSpecialQuest.isActive, true));

  for (const q of quests) {
    if (q.questType !== "volume") continue;
    if (q.marketBucket && q.marketBucket !== params.marketBucket) continue;

    const existing = await db.query.arenaQuestCompletion?.findFirst?.({
      where: and(
        eq(arenaQuestCompletion.userId, params.userId),
        eq(arenaQuestCompletion.questId, q.id),
      ),
    });

    const nextUsdScaled =
      (existing ? parseUsdToScaled(existing.progressUsd) : BigInt(0)) +
      params.tradeUsdScaled;
    const targetScaled = parseUsdToScaled(q.targetUsd);
    const completed = targetScaled > BigInt(0) && nextUsdScaled >= targetScaled;
    const isFunded =
      q.economicsStatus === "configured" &&
      q.fundedPoolActive &&
      q.usdcRewardUsd !== null;

    if (!existing) {
      await db
        .insert(arenaQuestCompletion)
        .values({
          id: randomUUID(),
          idempotencyKey: `quest:${params.userId}:${q.id}`,
          userId: params.userId,
          questId: q.id,
          progressUsd: formatScaledUsd(nextUsdScaled),
          progressCount: 1,
          completed,
          completedAt: completed ? params.confirmedAt : null,
          usdcRewardUsd: completed && isFunded ? q.usdcRewardUsd : null,
          claimStatus: completed
            ? isFunded
              ? "eligible"
              : "unconfigured"
            : "unconfigured",
        })
        .onConflictDoNothing();
    } else {
      const wasCompleted = existing.completed;
      await db
        .update(arenaQuestCompletion)
        .set({
          progressUsd: formatScaledUsd(nextUsdScaled),
          progressCount: existing.progressCount + 1,
          completed: wasCompleted || completed,
          completedAt:
            existing.completedAt ?? (completed ? params.confirmedAt : null),
          usdcRewardUsd:
            existing.usdcRewardUsd ??
            (completed && isFunded ? q.usdcRewardUsd : null),
          claimStatus:
            existing.claimStatus === "paid" || existing.claimStatus === "requested"
              ? existing.claimStatus
              : completed
                ? isFunded
                  ? "eligible"
                  : "unconfigured"
                : "unconfigured",
        })
        .where(eq(arenaQuestCompletion.id, existing.id));
    }
  }
}

export async function recordSpecialQuestTokenCreation(params: {
  userId: string;
  confirmedAt: Date;
}): Promise<void> {
  const db = getDb();
  await ensureArenaSeeds();
  const q = await db.query.arenaSpecialQuest?.findFirst?.({
    where: eq(arenaSpecialQuest.slug, "quest_token_creation"),
  });
  if (!q || !q.isActive) return;

  const isFunded =
    q.economicsStatus === "configured" &&
    q.fundedPoolActive &&
    q.usdcRewardUsd !== null;

  const existing = await db.query.arenaQuestCompletion?.findFirst?.({
    where: and(
      eq(arenaQuestCompletion.userId, params.userId),
      eq(arenaQuestCompletion.questId, q.id),
    ),
  });

  if (!existing) {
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
        usdcRewardUsd: isFunded ? q.usdcRewardUsd : null,
        claimStatus: isFunded ? "eligible" : "unconfigured",
      })
      .onConflictDoNothing();
  } else if (!existing.completed) {
    await db
      .update(arenaQuestCompletion)
      .set({
        progressCount: existing.progressCount + 1,
        completed: true,
        completedAt: params.confirmedAt,
        usdcRewardUsd: isFunded ? q.usdcRewardUsd : null,
        claimStatus: isFunded ? "eligible" : "unconfigured",
      })
      .where(eq(arenaQuestCompletion.id, existing.id));
  }
}

function isMissingRelationError(err: unknown): boolean {
  const code = (err as { code?: string; cause?: { code?: string } } | null)
    ?.code ?? (err as { cause?: { code?: string } } | null)?.cause?.code;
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
    const { activeCampaignId } = await ensureArenaSeeds();

    const [campaigns, quests, progressRows, completionRows, streakRow, pointsAgg] =
      await Promise.all([
        db.select().from(arenaCampaign).orderBy(desc(arenaCampaign.seasonNumber)),
        db
          .select()
          .from(arenaSpecialQuest)
          .where(eq(arenaSpecialQuest.isActive, true)),
        userId
          ? db
              .select()
              .from(arenaMissionProgress)
              .where(eq(arenaMissionProgress.userId, userId))
          : Promise.resolve([]),
        userId
          ? db
              .select()
              .from(arenaQuestCompletion)
              .where(eq(arenaQuestCompletion.userId, userId))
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
      ]);

    return buildArenaOverviewPayload({
      dayKey,
      weekKey,
      activeCampaignId,
      campaigns,
      quests,
      progressRows,
      completionRows,
      streakRow: streakRow ?? null,
      pointsAgg: pointsAgg[0] ?? { total: 0, daily: 0, weekly: 0 },
    });
  } catch (err) {
    if (!isMissingRelationError(err)) throw err;
    return buildArenaOverviewPayload({
      dayKey,
      weekKey,
      activeCampaignId: "camp_season_1",
      campaigns: [
        {
          id: "camp_season_1",
          slug: "season-1-genesis",
          title: "Season 1: Genesis Arena",
          description:
            "Inaugural HAFNIR competitive trading season across Spots, Bonding, and Graduated markets.",
          seasonNumber: 1,
          status: "active",
          economicsStatus: "unconfigured",
          prizePoolUsd: null,
          startsAt: new Date("2026-12-01T00:00:00.000Z"),
          endsAt: new Date("2027-03-31T23:59:59.999Z"),
        },
      ],
      quests: SPECIAL_QUESTS.map((q) => ({
        id: q.slug,
        slug: q.slug,
        title: q.title,
        description: q.description,
        questType: q.questType,
        marketBucket: q.marketBucket,
        targetUsd: q.targetUsd,
        targetCount: q.targetCount,
        economicsStatus: q.economicsStatus,
        usdcRewardUsd: q.usdcRewardUsd,
        fundedPoolActive: q.fundedPoolActive,
      })),
      progressRows: [],
      completionRows: [],
      streakRow: null,
      pointsAgg: { total: 0, daily: 0, weekly: 0 },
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
    startsAt: Date;
    endsAt: Date;
  }>;
  quests: Array<{
    id: string;
    slug: string;
    title: string;
    description: string;
    questType: string;
    marketBucket: string | null;
    targetUsd: string | null;
    targetCount: number | null;
    economicsStatus: string;
    usdcRewardUsd: string | null;
    fundedPoolActive: boolean;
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
  completionRows: Array<{
    questId: string;
    progressUsd: string;
    progressCount: number;
    completed: boolean;
    completedAt: Date | null;
    claimStatus: string;
  }>;
  streakRow: { currentStreak: number; longestStreak: number; lastActiveDay: string | null } | null;
  pointsAgg: { total: number; daily: number; weekly: number };
}) {
  const {
    dayKey,
    weekKey,
    activeCampaignId,
    campaigns,
    quests,
    progressRows,
    completionRows,
    streakRow,
    pointsAgg,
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
  const completionMap = new Map(completionRows.map((c) => [c.questId, c]));

  const dailyMissions: MissionProgressView[] = DAILY_MISSIONS.map((m) => {
    const row = dailyMap.get(m.key);
    const progScaled = row ? parseUsdToScaled(row.progressUsd) : BigInt(0);
    const progCount = row?.progressCount ?? 0;
    let pct = 0;
    if (m.targetUsdScaled && m.targetUsdScaled > BigInt(0)) {
      pct = Math.min(
        100,
        Number((progScaled * BigInt(100)) / m.targetUsdScaled),
      );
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
      pct = Math.min(
        100,
        Number((progScaled * BigInt(100)) / m.targetUsdScaled),
      );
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

  const specialQuests: SpecialQuestView[] = quests.map((q) => {
    const comp = completionMap.get(q.id);
    const progScaled = comp ? parseUsdToScaled(comp.progressUsd) : BigInt(0);
    const targetScaled = parseUsdToScaled(q.targetUsd);
    const progCount = comp?.progressCount ?? 0;
    let pct = 0;
    if (targetScaled > BigInt(0)) {
      pct = Math.min(100, Number((progScaled * BigInt(100)) / targetScaled));
    } else if (q.targetCount && q.targetCount > 0) {
      pct = Math.min(100, Math.round((progCount / q.targetCount) * 100));
    }
    return {
      slug: q.slug,
      title: q.title,
      description: q.description,
      questType: q.questType as "token_creation" | "volume",
      marketBucket: (q.marketBucket as MarketBucket | null) ?? null,
      progressUsd: formatScaledUsd(progScaled),
      targetUsd: q.targetUsd ?? null,
      progressCount: progCount,
      targetCount: q.targetCount ?? null,
      progressPct: pct,
      completed: comp?.completed ?? false,
      completedAt: comp?.completedAt ? comp.completedAt.toISOString() : null,
      economicsStatus: q.economicsStatus as "unconfigured" | "configured",
      usdcRewardUsd: q.usdcRewardUsd,
      fundedPoolActive: q.fundedPoolActive,
      claimStatus: comp?.claimStatus ?? "unconfigured",
    };
  });

  const activeCampaign =
    campaigns.find((c) => c.id === activeCampaignId) ?? campaigns[0] ?? null;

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
          prizePoolUsd: activeCampaign.prizePoolUsd,
          startsAt: activeCampaign.startsAt.toISOString(),
          endsAt: activeCampaign.endsAt.toISOString(),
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
      startsAt: c.startsAt.toISOString(),
      endsAt: c.endsAt.toISOString(),
    })),
    dailyMissions,
    weeklyMissions,
    specialQuests,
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
  const limit = Math.min(Math.max(params.limit ?? 25, 1), 100);

  const whereClause =
    params.period === "daily"
      ? eq(arenaPointsLedger.periodDayKey, dayKey)
      : params.period === "weekly"
        ? eq(arenaPointsLedger.periodWeekKey, weekKey)
        : undefined;

  try {
    const rows = await db
      .select({
        userId: arenaPointsLedger.userId,
        points: sql<number>`coalesce(sum(${arenaPointsLedger.points}), 0)::int`,
        name: user.name,
        username: user.username,
        isPublicProfile: user.isPublicProfile,
      })
      .from(arenaPointsLedger)
      .innerJoin(user, eq(arenaPointsLedger.userId, user.id))
      .where(whereClause)
      .groupBy(
        arenaPointsLedger.userId,
        user.name,
        user.username,
        user.isPublicProfile,
      )
      .orderBy(desc(sql`coalesce(sum(${arenaPointsLedger.points}), 0)`))
      .limit(limit);

    return {
      period: params.period,
      periodKey:
        params.period === "daily"
          ? dayKey
          : params.period === "weekly"
            ? weekKey
            : "season-1",
      items: rows.map((r, idx) => ({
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
      periodKey:
        params.period === "daily"
          ? dayKey
          : params.period === "weekly"
            ? weekKey
            : "season-1",
      items: [],
    };
  }
}
