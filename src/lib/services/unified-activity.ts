import { randomUUID } from "node:crypto";
import { and, asc, eq, isNotNull, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { getDb, type DbExecutor } from "@/lib/db";
import {
  evmTradeExecution,
  marketAsset,
  nativeTokenLaunch,
  solanaTradeExecution,
  tradeAttributionSnapshot,
  user,
} from "@/lib/db/schema";
import { formatScaledUsd } from "@/lib/services/fee-ledger";
import { parseUsdToScaled } from "@/lib/services/rewards/types";
import {
  DEFAULT_XP_CONFIG,
  USD_SCALE,
  type MarketBucket,
} from "@/lib/services/arena/config";
import {
  recordArenaTradeProgress,
  recordSpecialQuestTokenCreation,
} from "@/lib/services/arena/service";
import {
  awardXpIdempotent,
  evaluateAchievementsForUser,
} from "@/lib/services/progression/service";
import { accrueReferralForConfirmedTrade } from "@/lib/services/referrals";

export type PostTradeStage = "referral" | "arena" | "xp" | "achievements";

export interface ConfirmedTradeEffectsInput {
  chainFamily: "solana" | "evm";
  executionId: string;
  userId: string;
  network: string;
  tokenAddress: string;
  productCategory?: string | null;
  tradeUsdAmount: string | null | undefined;
  confirmedAt: Date;
}

export interface PostTradeEffectsDeps {
  /**
   * Optional test hook executed inside the stage transaction right after the
   * stage performs its DB writes and before `<stage>_completed_at` is set.
   * Throwing rolls back the entire stage atomically.
   */
  afterStageWrites?: (
    stage: PostTradeStage,
    tx: DbExecutor,
  ) => Promise<void> | void;
  /**
   * Optional test hook executed immediately after the attribution snapshot
   * row is persisted, before any downstream stage executes.
   */
  afterSnapshotCreated?: (snapshotId: string) => Promise<void> | void;
}

export interface PostTradeEffectsResult {
  processed: boolean;
  duplicate: boolean;
  completed: boolean;
  status: "skipped_zero_usd" | "completed" | "partial_failure" | "failed";
  executionKey: string;
  snapshotId?: string;
  completedStages: PostTradeStage[];
  skippedStages: PostTradeStage[];
  failedStages: Array<{ stage: PostTradeStage; error: string }>;
}

const MAX_ERROR_LEN = 500;
const DEFAULT_RETRY_COOLDOWN_MS = 60_000;
const DEFAULT_MAX_RETRY_ATTEMPTS = 10;
const DEFAULT_BACKFILL_RESERVE_PCT = 0.3;

export function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "Unknown error");
  const redacted = raw
    .replace(/\bpostgres(?:ql)?:\/\/[^\s"'<>]+/gi, "postgresql://[REDACTED]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(
      /\b(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|authorization|cookie)\s*([:=])\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
      "$1$2[REDACTED]",
    );
  return redacted.replace(/\s+/g, " ").trim().slice(0, MAX_ERROR_LEN);
}

function incompleteSnapshotCondition() {
  return or(
    ne(tradeAttributionSnapshot.processingStatus, "completed"),
    isNull(tradeAttributionSnapshot.referralCompletedAt),
    isNull(tradeAttributionSnapshot.arenaCompletedAt),
    isNull(tradeAttributionSnapshot.xpCompletedAt),
    isNull(tradeAttributionSnapshot.achievementsCompletedAt),
  );
}

/**
 * Resolves the canonical Arena market bucket (`spots` | `bonding` | `graduated`)
 * and launchpad/creator flags from `market_asset` and `native_token_launch`.
 */
export async function classifyTradeMarketContext(
  params: {
    network: string;
    tokenAddress: string;
    productCategory?: string | null;
  },
  executor?: DbExecutor,
): Promise<{
  marketBucket: MarketBucket;
  isHafnirLaunchpad: boolean;
  isCreatorToken: boolean;
}> {
  const db = executor ?? getDb();
  const [asset, launch] = await Promise.all([
    db.query.marketAsset?.findFirst?.({
      where: and(
        eq(marketAsset.network, params.network),
        eq(marketAsset.address, params.tokenAddress),
      ),
      columns: {
        graduated: true,
        origin: true,
      },
    }),
    db.query.nativeTokenLaunch?.findFirst?.({
      where: and(
        eq(nativeTokenLaunch.network, params.network),
        eq(nativeTokenLaunch.tokenMintAddress, params.tokenAddress),
      ),
      columns: {
        id: true,
        graduated: true,
        creatorUserId: true,
      },
    }),
  ]);

  const isHafnirLaunchpad = Boolean(
    launch ||
      asset?.origin === "hafnir_bonding" ||
      asset?.origin === "hafnir_instant_pool",
  );
  const isCreatorToken = Boolean(launch?.creatorUserId || isHafnirLaunchpad);

  let marketBucket: MarketBucket = "spots";
  if (asset) {
    if (asset.graduated) {
      marketBucket = "graduated";
    } else if (
      params.productCategory === "trench" ||
      asset.origin === "hafnir_bonding" ||
      asset.origin === "pumpfun"
    ) {
      marketBucket = "bonding";
    } else {
      marketBucket = "spots";
    }
  } else if (launch) {
    marketBucket = launch.graduated ? "graduated" : "bonding";
  } else if (params.productCategory === "trench") {
    marketBucket = "bonding";
  }

  return {
    marketBucket,
    isHafnirLaunchpad,
    isCreatorToken,
  };
}

type SnapshotRow = typeof tradeAttributionSnapshot.$inferSelect;

function isStageCompleted(row: SnapshotRow, stage: PostTradeStage): boolean {
  if (stage === "referral") return row.referralCompletedAt !== null;
  if (stage === "arena") return row.arenaCompletedAt !== null;
  if (stage === "xp") return row.xpCompletedAt !== null;
  return row.achievementsCompletedAt !== null;
}

function allStagesCompleted(row: SnapshotRow): boolean {
  return (
    row.referralCompletedAt !== null &&
    row.arenaCompletedAt !== null &&
    row.xpCompletedAt !== null &&
    row.achievementsCompletedAt !== null
  );
}

function stageCompletionPatch(
  stage: PostTradeStage,
  now: Date,
): Partial<typeof tradeAttributionSnapshot.$inferInsert> {
  if (stage === "referral") return { referralCompletedAt: now };
  if (stage === "arena") return { arenaCompletedAt: now };
  if (stage === "xp") return { xpCompletedAt: now };
  return { achievementsCompletedAt: now };
}

/**
 * Ensures the canonical `trade_attribution_snapshot` row exists and returns it.
 * Existence of the snapshot alone never indicates downstream completion.
 */
async function ensureTradeAttributionSnapshot(
  params: ConfirmedTradeEffectsInput,
  tradeUsdScaled: bigint,
  executionKey: string,
): Promise<{ snapshot: SnapshotRow; created: boolean }> {
  const db = getDb();
  const context = await classifyTradeMarketContext(
    {
      network: params.network,
      tokenAddress: params.tokenAddress,
      productCategory: params.productCategory,
    },
    db,
  );

  const inserted = await db
    .insert(tradeAttributionSnapshot)
    .values({
      id: randomUUID(),
      executionKey,
      solanaExecutionId:
        params.chainFamily === "solana" ? params.executionId : null,
      evmExecutionId: params.chainFamily === "evm" ? params.executionId : null,
      userId: params.userId,
      network: params.network,
      tokenAddress: params.tokenAddress,
      marketBucket: context.marketBucket,
      isHafnirLaunchpad: context.isHafnirLaunchpad,
      isCreatorToken: context.isCreatorToken,
      tradeUsdAmount: formatScaledUsd(tradeUsdScaled),
      confirmedAt: params.confirmedAt,
      processingStatus: "pending",
      processingAttempts: 0,
    })
    .onConflictDoNothing({ target: tradeAttributionSnapshot.executionKey })
    .returning();

  if (inserted[0]) {
    return { snapshot: inserted[0], created: true };
  }

  const existing = await db
    .select()
    .from(tradeAttributionSnapshot)
    .where(eq(tradeAttributionSnapshot.executionKey, executionKey))
    .limit(1);

  if (!existing[0]) {
    throw new Error(
      `Failed to load trade attribution snapshot for ${executionKey}.`,
    );
  }

  return { snapshot: existing[0], created: false };
}

/**
 * Durable, idempotent, retry-safe post-confirmation fan-out for verified trades.
 *
 * Each downstream stage (`referral`, `arena`, `xp`, `achievements`) runs in its
 * own ACID PostgreSQL transaction with a deterministic lock order:
 *   1. `"user"` row (`FOR UPDATE`) — serializes per-user counters and prevents deadlocks.
 *   2. `trade_attribution_snapshot` row (`FOR UPDATE`) — prevents duplicate execution.
 *
 * Stage side effects and the matching `*_completed_at` timestamp commit or roll
 * back together. A snapshot only reaches `processing_status = 'completed'` once
 * every stage timestamp is durably recorded.
 */
export async function processConfirmedTradeEffects(
  params: ConfirmedTradeEffectsInput,
  deps?: PostTradeEffectsDeps,
): Promise<PostTradeEffectsResult> {
  const executionKey = `${params.chainFamily}:${params.executionId}`;
  const tradeUsdScaled = parseUsdToScaled(params.tradeUsdAmount);
  if (tradeUsdScaled <= BigInt(0)) {
    return {
      processed: false,
      duplicate: false,
      completed: true,
      status: "skipped_zero_usd",
      executionKey,
      completedStages: [],
      skippedStages: [],
      failedStages: [],
    };
  }

  const db = getDb();
  if (typeof (db as { transaction?: unknown }).transaction !== "function") {
    return {
      processed: false,
      duplicate: false,
      completed: false,
      status: "failed",
      executionKey,
      completedStages: [],
      skippedStages: [],
      failedStages: [
        {
          stage: "referral",
          error:
            "Database client does not support interactive transactions for durable post-trade processing.",
        },
      ],
    };
  }

  const { snapshot: initialSnapshot, created } =
    await ensureTradeAttributionSnapshot(params, tradeUsdScaled, executionKey);

  // Fast path: already durably completed across all four stages
  if (
    initialSnapshot.processingStatus === "completed" &&
    allStagesCompleted(initialSnapshot)
  ) {
    return {
      processed: false,
      duplicate: true,
      completed: true,
      status: "completed",
      executionKey,
      snapshotId: initialSnapshot.id,
      completedStages: [],
      skippedStages: ["referral", "arena", "xp", "achievements"],
      failedStages: [],
    };
  }

  // Record processing attempt before running stages (observable if process crashes mid-run)
  await db
    .update(tradeAttributionSnapshot)
    .set({
      processingStatus: "processing",
      processingAttempts: sql`${tradeAttributionSnapshot.processingAttempts} + 1`,
      lastAttemptAt: new Date(),
    })
    .where(
      and(
        eq(tradeAttributionSnapshot.id, initialSnapshot.id),
        incompleteSnapshotCondition(),
      ),
    );

  if (created && deps?.afterSnapshotCreated) {
    await deps.afterSnapshotCreated(initialSnapshot.id);
  }

  const completedStages: PostTradeStage[] = [];
  const skippedStages: PostTradeStage[] = [];
  const failedStages: Array<{ stage: PostTradeStage; error: string }> = [];

  const canonicalTradeUsdScaled = parseUsdToScaled(initialSnapshot.tradeUsdAmount);
  const canonicalBucket = initialSnapshot.marketBucket as MarketBucket;

  async function runAtomicStage(
    stage: PostTradeStage,
    work: (tx: DbExecutor, locked: SnapshotRow) => Promise<void>,
  ): Promise<SnapshotRow | null> {
    try {
      const outcome = await db.transaction(async (tx) => {
        // Deterministic lock order: user row first, then snapshot row
        await tx
          .select({ id: user.id })
          .from(user)
          .where(eq(user.id, initialSnapshot.userId))
          .for("update");

        const lockedRows = await tx
          .select()
          .from(tradeAttributionSnapshot)
          .where(eq(tradeAttributionSnapshot.id, initialSnapshot.id))
          .for("update");
        const locked = lockedRows[0];
        if (!locked) {
          throw new Error(
            `Trade attribution snapshot ${initialSnapshot.id} missing during ${stage} stage.`,
          );
        }

        if (isStageCompleted(locked, stage)) {
          return { kind: "skipped" as const, row: locked };
        }

        await work(tx, locked);

        if (deps?.afterStageWrites) {
          await deps.afterStageWrites(stage, tx);
        }

        const now = new Date();
        const updatedRows = await tx
          .update(tradeAttributionSnapshot)
          .set(stageCompletionPatch(stage, now))
          .where(eq(tradeAttributionSnapshot.id, locked.id))
          .returning();

        return { kind: "completed" as const, row: updatedRows[0] ?? locked };
      });

      if (outcome.kind === "skipped") {
        skippedStages.push(stage);
      } else {
        completedStages.push(stage);
      }
      return outcome.row;
    } catch (err) {
      const msg = sanitizeErrorMessage(err);
      failedStages.push({ stage, error: msg });
      return null;
    }
  }

  // 1. Referral earnings (0.05% up to $5.00 cap per referred user)
  await runAtomicStage("referral", async (tx, locked) => {
    await accrueReferralForConfirmedTrade(
      {
        referredUserId: locked.userId,
        tradeUsdScaled: canonicalTradeUsdScaled,
        confirmedAt: locked.confirmedAt,
      },
      tx,
    );
  });

  // 2. Arena daily/weekly missions, mission points/XP, streak, and special quests
  const afterArena = await runAtomicStage("arena", async (tx, locked) => {
    await recordArenaTradeProgress(
      {
        userId: locked.userId,
        marketBucket: canonicalBucket,
        isHafnirLaunchpad: locked.isHafnirLaunchpad,
        isCreatorToken: locked.isCreatorToken,
        tradeUsdScaled: canonicalTradeUsdScaled,
        confirmedAt: locked.confirmedAt,
      },
      tx,
    );
  });

  // 3. Separate XP progression (independent of Arena points & financial rewards)
  await runAtomicStage("xp", async (tx, locked) => {
    const wholeUsd = Number(canonicalTradeUsdScaled / USD_SCALE);
    const volumeXp = Math.floor(
      wholeUsd / DEFAULT_XP_CONFIG.xpPerUsdTradedDivisor,
    );
    const totalTradeXp = DEFAULT_XP_CONFIG.xpPerConfirmedTrade + volumeXp;
    await awardXpIdempotent(
      {
        idempotencyKey: `xp:trade:${locked.executionKey}`,
        userId: locked.userId,
        sourceType: "trade",
        sourceRef: locked.executionKey,
        xpAmount: totalTradeXp,
      },
      tx,
    );
  });

  // 4. Achievement & badge evaluation (runs only after Arena has completed so
  //    points/streak achievements observe consistent state before marking done)
  const arenaIsComplete =
    afterArena?.arenaCompletedAt !== null &&
    afterArena?.arenaCompletedAt !== undefined;
  const arenaPreviouslyDone =
    !afterArena &&
    skippedStages.includes("arena");

  if (arenaIsComplete || arenaPreviouslyDone) {
    await runAtomicStage("achievements", async (tx, locked) => {
      await evaluateAchievementsForUser(locked.userId, locked.executionKey, tx);
    });
  } else {
    failedStages.push({
      stage: "achievements",
      error: "Deferred until Arena stage completes.",
    });
  }

  // Finalize durable snapshot status under lock so concurrent runners cannot clobber 'completed'
  const finalRow = await db.transaction(async (tx) => {
    const lockedRows = await tx
      .select()
      .from(tradeAttributionSnapshot)
      .where(eq(tradeAttributionSnapshot.id, initialSnapshot.id))
      .for("update");
    const locked = lockedRows[0];
    if (!locked) return null;

    if (allStagesCompleted(locked)) {
      if (locked.processingStatus === "completed") {
        return locked;
      }
      const updated = await tx
        .update(tradeAttributionSnapshot)
        .set({
          processingStatus: "completed",
          completedAt: locked.completedAt ?? new Date(),
          lastError: null,
        })
        .where(eq(tradeAttributionSnapshot.id, locked.id))
        .returning();
      return updated[0] ?? locked;
    }

    const errorSummary =
      failedStages.length > 0
        ? failedStages
            .map((f) => `${f.stage}: ${f.error}`)
            .join("; ")
            .slice(0, MAX_ERROR_LEN)
        : "One or more post-trade stages remain incomplete.";

    const updated = await tx
      .update(tradeAttributionSnapshot)
      .set({
        processingStatus: "failed",
        lastError: errorSummary,
      })
      .where(eq(tradeAttributionSnapshot.id, locked.id))
      .returning();
    return updated[0] ?? locked;
  });

  const isCompleted = Boolean(finalRow && allStagesCompleted(finalRow));
  const duplicate = !created && completedStages.length === 0 && isCompleted;

  return {
    processed: completedStages.length > 0,
    duplicate,
    completed: isCompleted,
    status: isCompleted
      ? "completed"
      : completedStages.length > 0
        ? "partial_failure"
        : "failed",
    executionKey,
    snapshotId: initialSnapshot.id,
    completedStages,
    skippedStages,
    failedStages,
  };
}

/**
 * Operational recovery worker for incomplete/failed `trade_attribution_snapshot`
 * rows and (optionally) confirmed/reconciled trades missing a snapshot row after
 * a hard process crash between trade confirmation and snapshot insertion.
 */
export async function retryPendingTradeEffects(params?: {
  limit?: number;
  executionKey?: string;
  backfillMissing?: boolean;
  retryCooldownMs?: number;
  maxAttempts?: number;
  backfillReservePct?: number;
  deps?: PostTradeEffectsDeps;
}): Promise<{
  attempted: number;
  completed: number;
  partialFailures: number;
  errors: Array<{ executionKey: string; error: string }>;
}> {
  const db = getDb();
  const limit = Math.min(Math.max(params?.limit ?? 50, 1), 200);
  const retryCooldownMs = Math.max(
    params?.retryCooldownMs ?? DEFAULT_RETRY_COOLDOWN_MS,
    0,
  );
  const maxAttempts = Math.max(
    params?.maxAttempts ?? DEFAULT_MAX_RETRY_ATTEMPTS,
    1,
  );
  const backfillReservePct = Math.min(
    Math.max(params?.backfillReservePct ?? DEFAULT_BACKFILL_RESERVE_PCT, 0),
    0.9,
  );
  const errors: Array<{ executionKey: string; error: string }> = [];
  let attempted = 0;
  let completed = 0;
  let partialFailures = 0;

  const shouldBackfill =
    (params?.backfillMissing ?? true) && !params?.executionKey;
  const reservedBackfill = shouldBackfill
    ? limit >= 2
      ? Math.max(1, Math.floor(limit * backfillReservePct))
      : 0
    : 0;
  const retryLimit = shouldBackfill
    ? Math.max(0, limit - reservedBackfill)
    : limit;

  // 1. Retry incomplete or inconsistent snapshots (never trust processing_status='completed' alone).
  //    Broad scheduled runs apply cooldown + maxAttempts + LRU ordering (`last_attempt_at ASC NULLS FIRST`)
  //    so permanently failing poison pills cannot starve newer eligible snapshots or backfills.
  const cooldownCutoff = new Date(Date.now() - retryCooldownMs);
  const pendingWhere = params?.executionKey
    ? and(
        eq(tradeAttributionSnapshot.executionKey, params.executionKey),
        incompleteSnapshotCondition(),
      )
    : and(
        incompleteSnapshotCondition(),
        lt(tradeAttributionSnapshot.processingAttempts, maxAttempts),
        retryCooldownMs > 0
          ? or(
              isNull(tradeAttributionSnapshot.lastAttemptAt),
              lte(tradeAttributionSnapshot.lastAttemptAt, cooldownCutoff),
            )
          : undefined,
      );

  const pendingSnapshots =
    retryLimit > 0
      ? await db
          .select()
          .from(tradeAttributionSnapshot)
          .where(pendingWhere)
          .orderBy(
            sql`${tradeAttributionSnapshot.lastAttemptAt} ASC NULLS FIRST`,
            asc(tradeAttributionSnapshot.confirmedAt),
            asc(tradeAttributionSnapshot.id),
          )
          .limit(retryLimit)
      : [];

  for (const snap of pendingSnapshots) {
    attempted += 1;
    const chainFamily: "solana" | "evm" = snap.solanaExecutionId
      ? "solana"
      : "evm";
    const executionId = snap.solanaExecutionId ?? snap.evmExecutionId ?? "";
    if (!executionId) {
      partialFailures += 1;
      await db
        .update(tradeAttributionSnapshot)
        .set({
          processingStatus: "failed",
          processingAttempts: sql`${tradeAttributionSnapshot.processingAttempts} + 1`,
          lastAttemptAt: new Date(),
          lastError:
            "Snapshot missing solana_execution_id and evm_execution_id.",
        })
        .where(eq(tradeAttributionSnapshot.id, snap.id));
      errors.push({
        executionKey: snap.executionKey,
        error: "Snapshot missing solana_execution_id and evm_execution_id.",
      });
      continue;
    }
    try {
      const res = await processConfirmedTradeEffects(
        {
          chainFamily,
          executionId,
          userId: snap.userId,
          network: snap.network,
          tokenAddress: snap.tokenAddress,
          tradeUsdAmount: snap.tradeUsdAmount,
          confirmedAt: snap.confirmedAt,
        },
        params?.deps,
      );
      if (res.completed) completed += 1;
      else {
        partialFailures += 1;
        errors.push({
          executionKey: snap.executionKey,
          error: res.failedStages
            .map((f) => `${f.stage}: ${f.error}`)
            .join("; "),
        });
      }
    } catch (err) {
      partialFailures += 1;
      errors.push({
        executionKey: snap.executionKey,
        error: sanitizeErrorMessage(err),
      });
    }
  }

  // 2. Backfill confirmed & reconciled trades that have no snapshot row yet.
  //    Always retains at least `reservedBackfill` slots (plus any unused retry slots)
  //    and merges Solana + EVM candidates sorted chronologically by confirmedAt.
  const remainingBudget = Math.max(0, limit - attempted);
  if (shouldBackfill && remainingBudget > 0) {
    const [missingSol, missingEvm] = await Promise.all([
      db
        .select({
          id: solanaTradeExecution.id,
          userId: solanaTradeExecution.userId,
          network: solanaTradeExecution.network,
          tokenMint: solanaTradeExecution.tokenMint,
          productCategory: solanaTradeExecution.productCategory,
          tradeUsdAmount: solanaTradeExecution.tradeUsdAmount,
          confirmedAt: solanaTradeExecution.confirmedAt,
        })
        .from(solanaTradeExecution)
        .leftJoin(
          tradeAttributionSnapshot,
          eq(tradeAttributionSnapshot.solanaExecutionId, solanaTradeExecution.id),
        )
        .where(
          and(
            eq(solanaTradeExecution.executionStatus, "confirmed"),
            eq(solanaTradeExecution.confirmationStatus, "confirmed"),
            eq(solanaTradeExecution.reconciliationStatus, "reconciled"),
            isNotNull(solanaTradeExecution.tradeUsdAmount),
            isNull(tradeAttributionSnapshot.id),
          ),
        )
        .orderBy(asc(solanaTradeExecution.confirmedAt))
        .limit(remainingBudget),
      db
        .select({
          id: evmTradeExecution.id,
          userId: evmTradeExecution.userId,
          network: evmTradeExecution.network,
          tokenAddress: evmTradeExecution.tokenAddress,
          productCategory: evmTradeExecution.productCategory,
          tradeUsdAmount: evmTradeExecution.tradeUsdAmount,
          confirmedAt: evmTradeExecution.confirmedAt,
        })
        .from(evmTradeExecution)
        .leftJoin(
          tradeAttributionSnapshot,
          eq(tradeAttributionSnapshot.evmExecutionId, evmTradeExecution.id),
        )
        .where(
          and(
            eq(evmTradeExecution.executionStatus, "confirmed"),
            eq(evmTradeExecution.confirmationStatus, "confirmed"),
            eq(evmTradeExecution.reconciliationStatus, "reconciled"),
            isNotNull(evmTradeExecution.tradeUsdAmount),
            isNull(tradeAttributionSnapshot.id),
          ),
        )
        .orderBy(asc(evmTradeExecution.confirmedAt))
        .limit(remainingBudget),
    ]);

    const missingTrades = [
      ...missingSol.map((t) => ({
        chainFamily: "solana" as const,
        executionId: t.id,
        userId: t.userId,
        network: t.network,
        tokenAddress: t.tokenMint,
        productCategory: t.productCategory,
        tradeUsdAmount: t.tradeUsdAmount,
        confirmedAt: t.confirmedAt ?? new Date(0),
      })),
      ...missingEvm.map((t) => ({
        chainFamily: "evm" as const,
        executionId: t.id,
        userId: t.userId,
        network: t.network,
        tokenAddress: t.tokenAddress,
        productCategory: t.productCategory,
        tradeUsdAmount: t.tradeUsdAmount,
        confirmedAt: t.confirmedAt ?? new Date(0),
      })),
    ]
      .sort((a, b) => {
        const diff = a.confirmedAt.getTime() - b.confirmedAt.getTime();
        if (diff !== 0) return diff;
        return `${a.chainFamily}:${a.executionId}`.localeCompare(
          `${b.chainFamily}:${b.executionId}`,
        );
      })
      .slice(0, remainingBudget);

    for (const trade of missingTrades) {
      attempted += 1;
      const key = `${trade.chainFamily}:${trade.executionId}`;
      try {
        const res = await processConfirmedTradeEffects(trade, params?.deps);
        if (res.completed) completed += 1;
        else {
          partialFailures += 1;
          errors.push({
            executionKey: key,
            error: res.failedStages
              .map((f) => `${f.stage}: ${f.error}`)
              .join("; "),
          });
        }
      } catch (err) {
        partialFailures += 1;
        errors.push({
          executionKey: key,
          error: sanitizeErrorMessage(err),
        });
      }
    }
  }

  return { attempted, completed, partialFailures, errors };
}

/**
 * Single idempotent post-confirmation fan-out for confirmed token launches.
 */
export async function processConfirmedLaunchEffects(params: {
  launchId: string;
  userId: string;
  confirmedAt: Date;
}): Promise<void> {
  await recordSpecialQuestTokenCreation({
    userId: params.userId,
    confirmedAt: params.confirmedAt,
  });

  await awardXpIdempotent({
    idempotencyKey: `xp:launch:${params.launchId}`,
    userId: params.userId,
    sourceType: "launch",
    sourceRef: params.launchId,
    xpAmount: DEFAULT_XP_CONFIG.xpPerTokenLaunch,
  });

  await evaluateAchievementsForUser(params.userId, `launch:${params.launchId}`);
}
