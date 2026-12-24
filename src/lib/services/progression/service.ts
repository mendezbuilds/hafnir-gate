import { randomUUID } from "node:crypto";
import { desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  achievementDefinition,
  arenaPointsLedger,
  arenaStreak,
  nativeTokenLaunch,
  tradeAttributionSnapshot,
  userAchievement,
  userProgression,
  userXpLedger,
} from "@/lib/db/schema";
import {
  computeLevelFromXp,
  DEFAULT_ACHIEVEMENTS,
  DEFAULT_XP_CONFIG,
  type BadgeRarity,
} from "@/lib/services/arena/config";

export interface ProgressionSummary {
  totalXp: number;
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
  progressPct: number;
}

export interface AchievementBadgeView {
  slug: string;
  title: string;
  description: string;
  category: string;
  rarity: BadgeRarity;
  xpReward: number;
  unlocked: boolean;
  unlockedAt: string | null;
}

/**
 * Ensures default achievement definitions exist in PostgreSQL (idempotent).
 */
export async function ensureAchievementDefinitions(): Promise<void> {
  const db = getDb();
  for (const def of DEFAULT_ACHIEVEMENTS) {
    await db
      .insert(achievementDefinition)
      .values({
        id: `ach_${def.slug}`,
        slug: def.slug,
        title: def.title,
        description: def.description,
        category: def.category,
        rarity: def.rarity,
        metricType: def.metricType,
        thresholdValue: def.thresholdValue,
        xpReward: def.xpReward,
      })
      .onConflictDoNothing();
  }
}

/**
 * Awards XP idempotently and updates the user's level in `user_progression`.
 */
export async function awardXpIdempotent(params: {
  idempotencyKey: string;
  userId: string;
  sourceType: "trade" | "launch" | "mission" | "quest" | "achievement";
  sourceRef: string;
  xpAmount: number;
}): Promise<void> {
  if (params.xpAmount <= 0) return;
  const db = getDb();

  const inserted = await db
    .insert(userXpLedger)
    .values({
      id: randomUUID(),
      idempotencyKey: params.idempotencyKey,
      userId: params.userId,
      sourceType: params.sourceType,
      sourceRef: params.sourceRef,
      xpAmount: params.xpAmount,
    })
    .onConflictDoNothing()
    .returning({ id: userXpLedger.id });

  if (inserted.length === 0) return;

  const existing = await db.query.userProgression?.findFirst?.({
    where: eq(userProgression.userId, params.userId),
  });

  const nextTotal = (existing?.totalXp ?? 0) + params.xpAmount;
  const { level } = computeLevelFromXp(nextTotal, DEFAULT_XP_CONFIG);

  if (!existing) {
    await db
      .insert(userProgression)
      .values({
        userId: params.userId,
        totalXp: nextTotal,
        level,
      })
      .onConflictDoNothing();
  } else {
    await db
      .update(userProgression)
      .set({ totalXp: nextTotal, level })
      .where(eq(userProgression.userId, params.userId));
  }
}

/**
 * Evaluates and unlocks achievements based on verified snapshots, launches,
 * Arena points, and streaks.
 */
export async function evaluateAchievementsForUser(
  userId: string,
  sourceRef: string,
): Promise<void> {
  const db = getDb();
  await ensureAchievementDefinitions();

  const [tradeAgg, launchAgg, pointsAgg, streakRow, existingUnlocked, defs] =
    await Promise.all([
      db
        .select({
          count: sql<number>`count(*)::int`,
          volumeUsd: sql<string>`coalesce(sum(${tradeAttributionSnapshot.tradeUsdAmount}), 0)::text`,
        })
        .from(tradeAttributionSnapshot)
        .where(eq(tradeAttributionSnapshot.userId, userId)),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(nativeTokenLaunch)
        .where(eq(nativeTokenLaunch.creatorUserId, userId)),
      db
        .select({
          points: sql<number>`coalesce(sum(${arenaPointsLedger.points}), 0)::int`,
        })
        .from(arenaPointsLedger)
        .where(eq(arenaPointsLedger.userId, userId)),
      db.query.arenaStreak?.findFirst?.({
        where: eq(arenaStreak.userId, userId),
      }),
      db
        .select({ achievementId: userAchievement.achievementId })
        .from(userAchievement)
        .where(eq(userAchievement.userId, userId)),
      db.select().from(achievementDefinition),
    ]);

  const unlockedSet = new Set(existingUnlocked.map((u) => u.achievementId));
  const confirmedTrades = tradeAgg[0]?.count ?? 0;
  const totalVolumeUsd = Number(tradeAgg[0]?.volumeUsd ?? 0);
  const tokenLaunches = launchAgg[0]?.count ?? 0;
  const arenaPoints = pointsAgg[0]?.points ?? 0;
  const longestStreak = streakRow?.longestStreak ?? 0;

  for (const def of defs) {
    if (unlockedSet.has(def.id)) continue;
    const threshold = Number(def.thresholdValue);
    let met = false;

    if (def.metricType === "confirmed_trades") met = confirmedTrades >= threshold;
    else if (def.metricType === "total_volume_usd")
      met = totalVolumeUsd >= threshold;
    else if (def.metricType === "token_launches") met = tokenLaunches >= threshold;
    else if (def.metricType === "arena_points") met = arenaPoints >= threshold;
    else if (def.metricType === "streak_days") met = longestStreak >= threshold;

    if (!met) continue;

    const inserted = await db
      .insert(userAchievement)
      .values({
        id: randomUUID(),
        userId,
        achievementId: def.id,
        sourceRef,
      })
      .onConflictDoNothing()
      .returning({ id: userAchievement.id });

    if (inserted.length > 0 && def.xpReward > 0) {
      await awardXpIdempotent({
        idempotencyKey: `xp:ach:${userId}:${def.slug}`,
        userId,
        sourceType: "achievement",
        sourceRef: def.slug,
        xpAmount: def.xpReward,
      });
    }
  }
}

export async function getUserProgressionAndBadges(userId: string): Promise<{
  progression: ProgressionSummary;
  badges: AchievementBadgeView[];
  unlockedCount: number;
  totalBadgesCount: number;
}> {
  const db = getDb();
  try {
    await ensureAchievementDefinitions();

    const [progRow, defs, unlockedRows] = await Promise.all([
      db.query.userProgression?.findFirst?.({
        where: eq(userProgression.userId, userId),
      }),
      db.select().from(achievementDefinition),
      db
        .select()
        .from(userAchievement)
        .where(eq(userAchievement.userId, userId))
        .orderBy(desc(userAchievement.unlockedAt)),
    ]);

    const totalXp = progRow?.totalXp ?? 0;
    const levelInfo = computeLevelFromXp(totalXp, DEFAULT_XP_CONFIG);
    const unlockedMap = new Map(
      unlockedRows.map((r) => [r.achievementId, r.unlockedAt]),
    );

    const badges: AchievementBadgeView[] = defs.map((def) => {
      const unlockedAt = unlockedMap.get(def.id) ?? null;
      return {
        slug: def.slug,
        title: def.title,
        description: def.description,
        category: def.category,
        rarity: (def.rarity as BadgeRarity) || "common",
        xpReward: def.xpReward,
        unlocked: unlockedAt !== null,
        unlockedAt: unlockedAt ? unlockedAt.toISOString() : null,
      };
    });

    return {
      progression: {
        totalXp,
        ...levelInfo,
      },
      badges,
      unlockedCount: unlockedRows.length,
      totalBadgesCount: defs.length,
    };
  } catch (err) {
    const code = (err as { code?: string; cause?: { code?: string } } | null)
      ?.code ?? (err as { cause?: { code?: string } } | null)?.cause?.code;
    const msg = err instanceof Error ? err.message : String(err ?? "");
    if (code !== "42P01" && !msg.includes("does not exist")) throw err;

    const levelInfo = computeLevelFromXp(0, DEFAULT_XP_CONFIG);
    return {
      progression: { totalXp: 0, ...levelInfo },
      badges: DEFAULT_ACHIEVEMENTS.map((def) => ({
        slug: def.slug,
        title: def.title,
        description: def.description,
        category: def.category,
        rarity: def.rarity,
        xpReward: def.xpReward,
        unlocked: false,
        unlockedAt: null,
      })),
      unlockedCount: 0,
      totalBadgesCount: DEFAULT_ACHIEVEMENTS.length,
    };
  }
}
