import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { getDb, type DbExecutor } from "@/lib/db";
import {
  getChainFamilyForNetwork,
  isProductionRewardsEligibleNetwork,
  normalizeAssetAddressForNetwork,
  PRODUCTION_REWARD_NETWORK_IDS,
} from "@/lib/networks/registry";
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
import { recordTradeRewardsSafely } from "@/lib/services/rewards/ledger";

export type PostTradeStage = "referral" | "arena" | "xp" | "achievements";
export type PostLaunchStage = "quest" | "xp" | "achievements";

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
  /**
   * Optional override for transaction-local PostgreSQL `SET LOCAL lock_timeout`.
   */
  lockTimeoutMs?: number;
  /**
   * Optional override for atomic worker lease duration on `trade_attribution_snapshot`.
   */
  leaseDurationMs?: number;
}

export interface PostTradeEffectsResult {
  processed: boolean;
  duplicate: boolean;
  completed: boolean;
  status:
    | "skipped_zero_usd"
    | "skipped_non_production_network"
    | "completed"
    | "partial_failure"
    | "failed"
    | "lease_busy";
  executionKey: string;
  snapshotId?: string;
  completedStages: PostTradeStage[];
  skippedStages: PostTradeStage[];
  failedStages: Array<{ stage: PostTradeStage; error: string }>;
}

export interface PostLaunchEffectsDeps {
  afterStageWrites?: (
    stage: PostLaunchStage,
    tx: DbExecutor,
  ) => Promise<void> | void;
  lockTimeoutMs?: number;
  leaseDurationMs?: number;
}

export interface PostLaunchEffectsResult {
  processed: boolean;
  duplicate: boolean;
  completed: boolean;
  status:
    | "skipped_unconfirmed"
    | "skipped_non_production_network"
    | "completed"
    | "partial_failure"
    | "failed"
    | "lease_busy";
  launchId: string;
  completedStages: PostLaunchStage[];
  skippedStages: PostLaunchStage[];
  failedStages: Array<{ stage: PostLaunchStage; error: string }>;
}

const MAX_ERROR_LEN = 500;
export const DEFAULT_RETRY_COOLDOWN_MS = 60_000;
export const DEFAULT_MAX_RETRY_ATTEMPTS = 10;
export const DEFAULT_BACKFILL_RESERVE_PCT = 0.3;
/**
 * Default transaction-local lock timeout (5s). Short enough to fail fast inside
 * serverless routes/crons under row-lock contention so work retries cleanly, and
 * long enough to tolerate brief concurrent per-user bursts (typically 50–500ms).
 */
export const DEFAULT_LOCK_TIMEOUT_MS = 5_000;
/**
 * Default atomic processing lease duration (2m). Long enough for a 4-stage run
 * even under retries/cold starts, short enough to reclaim crashed workers rapidly.
 */
export const DEFAULT_LEASE_DURATION_MS = 120_000;

export function resolveLockTimeoutMs(override?: number): number {
  const envRaw = Number(process.env.POST_TRADE_LOCK_TIMEOUT_MS);
  const candidate =
    typeof override === "number" && Number.isFinite(override)
      ? override
      : Number.isFinite(envRaw) && envRaw > 0
        ? envRaw
        : DEFAULT_LOCK_TIMEOUT_MS;
  return Math.min(Math.max(Math.trunc(candidate), 250), 30_000);
}

export function resolveLeaseDurationMs(override?: number): number {
  const envRaw = Number(process.env.POST_TRADE_LEASE_DURATION_MS);
  const candidate =
    typeof override === "number" && Number.isFinite(override)
      ? override
      : Number.isFinite(envRaw) && envRaw > 0
        ? envRaw
        : DEFAULT_LEASE_DURATION_MS;
  return Math.min(Math.max(Math.trunc(candidate), 5_000), 900_000);
}

async function applyTransactionLockTimeout(
  tx: DbExecutor,
  lockTimeoutMs: number,
): Promise<void> {
  const safeMs = Math.min(Math.max(Math.trunc(lockTimeoutMs), 250), 30_000);
  if (typeof (tx as { execute?: unknown }).execute === "function") {
    await tx.execute(sql.raw(`SET LOCAL lock_timeout = '${safeMs}ms'`));
  }
}

export function isLockTimeoutError(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string }; message?: string } | null;
  if (e?.code === "55P03" || e?.cause?.code === "55P03") return true;
  const msg = e?.message ?? "";
  return msg.toLowerCase().includes("lock timeout");
}

class LeaseOwnershipLostError extends Error {
  constructor(entity: string, id: string) {
    super(`Processing lease ownership lost for ${entity} ${id}.`);
    this.name = "LeaseOwnershipLostError";
  }
}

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

function claimableSnapshotLeaseCondition(now: Date) {
  return or(
    ne(tradeAttributionSnapshot.processingStatus, "processing"),
    isNull(tradeAttributionSnapshot.leaseExpiresAt),
    lte(tradeAttributionSnapshot.leaseExpiresAt, now),
  );
}

function incompleteLaunchEffectsCondition() {
  return or(
    ne(nativeTokenLaunch.effectsStatus, "completed"),
    isNull(nativeTokenLaunch.questCompletedAt),
    isNull(nativeTokenLaunch.xpCompletedAt),
    isNull(nativeTokenLaunch.achievementsCompletedAt),
  );
}

function claimableLaunchLeaseCondition(now: Date) {
  return or(
    ne(nativeTokenLaunch.effectsStatus, "processing"),
    isNull(nativeTokenLaunch.effectsLeaseExpiresAt),
    lte(nativeTokenLaunch.effectsLeaseExpiresAt, now),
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
  const normalizedAddress = normalizeAssetAddressForNetwork(
    params.network,
    params.tokenAddress,
  );
  const chainFamily = getChainFamilyForNetwork(params.network);
  const launchMintPredicate =
    chainFamily === "evm"
      ? sql`lower(${nativeTokenLaunch.tokenMintAddress}) = ${normalizedAddress}`
      : eq(nativeTokenLaunch.tokenMintAddress, normalizedAddress);

  const [asset, launch] = await Promise.all([
    db.query.marketAsset?.findFirst?.({
      where: and(
        eq(marketAsset.network, params.network),
        eq(marketAsset.addressNormalized, normalizedAddress),
      ),
      columns: {
        graduated: true,
        origin: true,
      },
    }),
    db.query.nativeTokenLaunch?.findFirst?.({
      where: and(
        eq(nativeTokenLaunch.network, params.network),
        launchMintPredicate,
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
type LaunchRow = typeof nativeTokenLaunch.$inferSelect;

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

function isLaunchStageCompleted(row: LaunchRow, stage: PostLaunchStage): boolean {
  if (stage === "quest") return row.questCompletedAt !== null;
  if (stage === "xp") return row.xpCompletedAt !== null;
  return row.achievementsCompletedAt !== null;
}

function allLaunchStagesCompleted(row: LaunchRow): boolean {
  return (
    row.questCompletedAt !== null &&
    row.xpCompletedAt !== null &&
    row.achievementsCompletedAt !== null
  );
}

function launchStageCompletionPatch(
  stage: PostLaunchStage,
  now: Date,
): Partial<typeof nativeTokenLaunch.$inferInsert> {
  if (stage === "quest") return { questCompletedAt: now };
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
  lockTimeoutMs: number,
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

  const inserted = await db.transaction(async (tx) => {
    await applyTransactionLockTimeout(tx, lockTimeoutMs);
    return tx
      .insert(tradeAttributionSnapshot)
      .values({
        id: randomUUID(),
        executionKey,
        solanaExecutionId:
          params.chainFamily === "solana" ? params.executionId : null,
        evmExecutionId:
          params.chainFamily === "evm" ? params.executionId : null,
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
  });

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
 * Concurrency & crash safety:
 * - Acquires an atomic worker lease (`processing_owner` + `lease_expires_at`)
 *   before running stages; active unexpired leases cannot be stolen.
 * - Each downstream stage (`referral`, `arena`, `xp`, `achievements`) runs in
 *   its own ACID PostgreSQL transaction with `SET LOCAL lock_timeout` and
 *   deterministic lock order: `"user"` (`FOR UPDATE`) -> snapshot (`FOR UPDATE`).
 * - Verifies `processing_owner` inside every stage and finalize transaction so a
 *   stalled worker whose lease expired can never overwrite a newer worker's state.
 */
export async function processConfirmedTradeEffects(
  params: ConfirmedTradeEffectsInput,
  deps?: PostTradeEffectsDeps,
): Promise<PostTradeEffectsResult> {
  const executionKey = `${params.chainFamily}:${params.executionId}`;
  // Strict fail-closed network isolation: development or unknown networks may never
  // enter production trade_attribution_snapshot, referrals, Arena, XP, or achievements.
  if (!isProductionRewardsEligibleNetwork(params.network)) {
    return {
      processed: false,
      duplicate: false,
      completed: false,
      status: "skipped_non_production_network",
      executionKey,
      completedStages: [],
      skippedStages: [],
      failedStages: [],
    };
  }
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

  const lockTimeoutMs = resolveLockTimeoutMs(deps?.lockTimeoutMs);
  const leaseDurationMs = resolveLeaseDurationMs(deps?.leaseDurationMs);
  const ownerId = `worker_${randomUUID()}`;

  const { snapshot: initialSnapshot, created } =
    await ensureTradeAttributionSnapshot(
      params,
      tradeUsdScaled,
      executionKey,
      lockTimeoutMs,
    );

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

  // Atomically acquire processing lease (blocks concurrent duplicate workers and reclaims expired leases)
  const claimNow = new Date();
  const leaseExpiresAt = new Date(claimNow.getTime() + leaseDurationMs);
  const claimedRows = await db
    .update(tradeAttributionSnapshot)
    .set({
      processingStatus: "processing",
      processingOwner: ownerId,
      leaseExpiresAt,
      processingAttempts: sql`${tradeAttributionSnapshot.processingAttempts} + 1`,
      lastAttemptAt: claimNow,
    })
    .where(
      and(
        eq(tradeAttributionSnapshot.id, initialSnapshot.id),
        incompleteSnapshotCondition(),
        claimableSnapshotLeaseCondition(claimNow),
      ),
    )
    .returning();

  const claimed = claimedRows[0];
  if (!claimed) {
    const reread = await db
      .select()
      .from(tradeAttributionSnapshot)
      .where(eq(tradeAttributionSnapshot.id, initialSnapshot.id))
      .limit(1);
    const current = reread[0];
    if (
      current &&
      current.processingStatus === "completed" &&
      allStagesCompleted(current)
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
    return {
      processed: false,
      duplicate: false,
      completed: false,
      status: "lease_busy",
      executionKey,
      snapshotId: initialSnapshot.id,
      completedStages: [],
      skippedStages: [],
      failedStages: [],
    };
  }

  if (created && deps?.afterSnapshotCreated) {
    try {
      await deps.afterSnapshotCreated(initialSnapshot.id);
    } catch (hookErr) {
      const sanitized = sanitizeErrorMessage(hookErr);
      await db
        .update(tradeAttributionSnapshot)
        .set({
          processingStatus: "failed",
          processingOwner: null,
          leaseExpiresAt: null,
          lastError: sanitized,
        })
        .where(
          and(
            eq(tradeAttributionSnapshot.id, initialSnapshot.id),
            eq(tradeAttributionSnapshot.processingOwner, ownerId),
          ),
        );
      throw hookErr;
    }
  }

  const completedStages: PostTradeStage[] = [];
  const skippedStages: PostTradeStage[] = [];
  const failedStages: Array<{ stage: PostTradeStage; error: string }> = [];
  let leaseLost = false;

  const canonicalTradeUsdScaled = parseUsdToScaled(claimed.tradeUsdAmount);
  const canonicalBucket = claimed.marketBucket as MarketBucket;

  async function runAtomicStage(
    stage: PostTradeStage,
    work: (tx: DbExecutor, locked: SnapshotRow) => Promise<void>,
  ): Promise<SnapshotRow | null> {
    if (leaseLost) {
      failedStages.push({
        stage,
        error: "Deferred because processing lease ownership was lost.",
      });
      return null;
    }
    try {
      const outcome = await db.transaction(async (tx) => {
        await applyTransactionLockTimeout(tx, lockTimeoutMs);

        // Deterministic lock order: user row first (FOR NO KEY UPDATE serializes
        // concurrent per-user mutations without blocking FK inserts), then snapshot row.
        await tx
          .select({ id: user.id })
          .from(user)
          .where(eq(user.id, claimed.userId))
          .for("no key update");

        const lockedRows = await tx
          .select()
          .from(tradeAttributionSnapshot)
          .where(eq(tradeAttributionSnapshot.id, claimed.id))
          .for("update");
        const locked = lockedRows[0];
        if (!locked) {
          throw new Error(
            `Trade attribution snapshot ${claimed.id} missing during ${stage} stage.`,
          );
        }

        if (isStageCompleted(locked, stage)) {
          return { kind: "skipped" as const, row: locked };
        }

        if (locked.processingOwner !== ownerId) {
          throw new LeaseOwnershipLostError("trade_attribution_snapshot", locked.id);
        }

        await work(tx, locked);

        if (deps?.afterStageWrites) {
          await deps.afterStageWrites(stage, tx);
        }

        const now = new Date();
        const updatedRows = await tx
          .update(tradeAttributionSnapshot)
          .set({
            ...stageCompletionPatch(stage, now),
            leaseExpiresAt: new Date(now.getTime() + leaseDurationMs),
          })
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
      if (err instanceof LeaseOwnershipLostError) {
        leaseLost = true;
      }
      const msg = isLockTimeoutError(err)
        ? `Lock timeout after ${lockTimeoutMs}ms: ${sanitizeErrorMessage(err)}`
        : sanitizeErrorMessage(err);
      failedStages.push({ stage, error: msg });
      return null;
    }
  }

  // 1. Unified trade rewards (20% Trader / 25% Creator / 5% Referral of HAFNIR's actual trade fee).
  // Non-fatal: a reward error never fails trade confirmation; recovery job reconciles any missing rows.
  await runAtomicStage("referral", async (_tx, locked) => {
    const chainFamily =
      getChainFamilyForNetwork(locked.network) === "evm" ? "evm" : "solana";
    const executionId =
      chainFamily === "solana"
        ? locked.solanaExecutionId
        : locked.evmExecutionId;
    if (!executionId) return;
    await recordTradeRewardsSafely({ chainFamily, executionId });
  });

  // 2. Arena daily/weekly missions, mission points/XP, and daily-mission-gated streak
  const afterArena = await runAtomicStage("arena", async (tx, locked) => {
    await recordArenaTradeProgress(
      {
        userId: locked.userId,
        executionKey: locked.executionKey,
        network: locked.network,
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
  const arenaPreviouslyDone = !afterArena && skippedStages.includes("arena");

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

  // Finalize durable snapshot status & release lease under ownership fence
  let finalRow: SnapshotRow | null = null;
  try {
    finalRow = await db.transaction(async (tx) => {
      await applyTransactionLockTimeout(tx, lockTimeoutMs);

      const lockedRows = await tx
        .select()
        .from(tradeAttributionSnapshot)
        .where(eq(tradeAttributionSnapshot.id, claimed.id))
        .for("update");
      const locked = lockedRows[0];
      if (!locked) return null;

      if (allStagesCompleted(locked)) {
        if (locked.processingStatus === "completed" && locked.leaseExpiresAt === null) {
          return locked;
        }
        const updated = await tx
          .update(tradeAttributionSnapshot)
          .set({
            processingStatus: "completed",
            processingOwner: null,
            leaseExpiresAt: null,
            completedAt: locked.completedAt ?? new Date(),
            lastError: null,
          })
          .where(eq(tradeAttributionSnapshot.id, locked.id))
          .returning();
        return updated[0] ?? locked;
      }

      // Never overwrite state if another worker reclaimed our expired lease
      if (locked.processingOwner !== ownerId) {
        return locked;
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
          processingOwner: null,
          leaseExpiresAt: null,
          lastError: errorSummary,
        })
        .where(eq(tradeAttributionSnapshot.id, locked.id))
        .returning();
      return updated[0] ?? locked;
    });
  } catch (finalizeErr) {
    failedStages.push({
      stage: "achievements",
      error: isLockTimeoutError(finalizeErr)
        ? `Finalize lock timeout after ${lockTimeoutMs}ms: ${sanitizeErrorMessage(finalizeErr)}`
        : `Finalize error: ${sanitizeErrorMessage(finalizeErr)}`,
    });
  }

  const isCompleted = Boolean(finalRow && allStagesCompleted(finalRow));
  const duplicate = !created && completedStages.length === 0 && isCompleted;

  return {
    processed: completedStages.length > 0,
    duplicate,
    completed: isCompleted,
    status: isCompleted
      ? "completed"
      : leaseLost
        ? "lease_busy"
        : completedStages.length > 0
          ? "partial_failure"
          : "failed",
    executionKey,
    snapshotId: claimed.id,
    completedStages,
    skippedStages,
    failedStages,
  };
}

/**
 * Operational recovery worker for incomplete/failed/stale-leased
 * `trade_attribution_snapshot` rows and (optionally) confirmed/reconciled
 * trades missing a snapshot row after a hard crash before snapshot insertion.
 */
export async function retryPendingTradeEffects(params?: {
  limit?: number;
  executionKey?: string;
  backfillMissing?: boolean;
  retryCooldownMs?: number;
  maxAttempts?: number;
  backfillReservePct?: number;
  leaseDurationMs?: number;
  lockTimeoutMs?: number;
  deps?: PostTradeEffectsDeps;
}): Promise<{
  attempted: number;
  completed: number;
  partialFailures: number;
  leaseBusy: number;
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
  const mergedDeps: PostTradeEffectsDeps = {
    ...params?.deps,
    ...(params?.leaseDurationMs !== undefined
      ? { leaseDurationMs: params.leaseDurationMs }
      : {}),
    ...(params?.lockTimeoutMs !== undefined
      ? { lockTimeoutMs: params.lockTimeoutMs }
      : {}),
  };
  const errors: Array<{ executionKey: string; error: string }> = [];
  let attempted = 0;
  let completed = 0;
  let partialFailures = 0;
  let leaseBusy = 0;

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

  const now = new Date();
  const cooldownCutoff = new Date(now.getTime() - retryCooldownMs);
  const pendingWhere = params?.executionKey
    ? and(
        eq(tradeAttributionSnapshot.executionKey, params.executionKey),
        inArray(tradeAttributionSnapshot.network, [
          ...PRODUCTION_REWARD_NETWORK_IDS,
        ]),
        incompleteSnapshotCondition(),
        claimableSnapshotLeaseCondition(now),
      )
    : and(
        inArray(tradeAttributionSnapshot.network, [
          ...PRODUCTION_REWARD_NETWORK_IDS,
        ]),
        incompleteSnapshotCondition(),
        lt(tradeAttributionSnapshot.processingAttempts, maxAttempts),
        claimableSnapshotLeaseCondition(now),
        or(
          and(
            eq(tradeAttributionSnapshot.processingStatus, "processing"),
            or(
              isNull(tradeAttributionSnapshot.leaseExpiresAt),
              lte(tradeAttributionSnapshot.leaseExpiresAt, now),
            ),
          ),
          retryCooldownMs > 0
            ? or(
                isNull(tradeAttributionSnapshot.lastAttemptAt),
                lte(tradeAttributionSnapshot.lastAttemptAt, cooldownCutoff),
              )
            : sql`true`,
        ),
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
    if (!isProductionRewardsEligibleNetwork(snap.network)) continue;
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
          processingOwner: null,
          leaseExpiresAt: null,
          processingAttempts: sql`${tradeAttributionSnapshot.processingAttempts} + 1`,
          lastAttemptAt: new Date(),
          lastError:
            "Snapshot missing solana_execution_id and evm_execution_id.",
        })
        .where(
          and(
            eq(tradeAttributionSnapshot.id, snap.id),
            claimableSnapshotLeaseCondition(new Date()),
          ),
        );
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
        mergedDeps,
      );
      if (res.completed) completed += 1;
      else if (res.status === "lease_busy") leaseBusy += 1;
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
            eq(solanaTradeExecution.network, "solana"),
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
            eq(evmTradeExecution.network, "robinhood"),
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
        const res = await processConfirmedTradeEffects(trade, mergedDeps);
        if (res.completed) completed += 1;
        else if (res.status === "lease_busy") leaseBusy += 1;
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

  return { attempted, completed, partialFailures, leaseBusy, errors };
}

/**
 * Durable, stage-level, lease-protected post-confirmation fan-out for
 * confirmed token launches (`quest`, `xp`, `achievements`).
 *
 * Refuses to process unconfirmed launches and uses the exact same deterministic
 * `user` -> launch row lock order, `SET LOCAL lock_timeout`, and lease-owner
 * fencing as `processConfirmedTradeEffects`.
 */
export async function processConfirmedLaunchEffects(
  params: {
    launchId: string;
    userId: string;
    confirmedAt: Date;
  },
  deps?: PostLaunchEffectsDeps,
): Promise<PostLaunchEffectsResult> {
  const db = getDb();
  if (typeof (db as { transaction?: unknown }).transaction !== "function") {
    return {
      processed: false,
      duplicate: false,
      completed: false,
      status: "failed",
      launchId: params.launchId,
      completedStages: [],
      skippedStages: [],
      failedStages: [
        {
          stage: "quest",
          error:
            "Database client does not support interactive transactions for durable launch effects.",
        },
      ],
    };
  }

  const lockTimeoutMs = resolveLockTimeoutMs(deps?.lockTimeoutMs);
  const leaseDurationMs = resolveLeaseDurationMs(deps?.leaseDurationMs);
  const ownerId = `launch_worker_${randomUUID()}`;

  const existingRows = await db
    .select()
    .from(nativeTokenLaunch)
    .where(eq(nativeTokenLaunch.id, params.launchId))
    .limit(1);
  const existing = existingRows[0];

  if (
    !existing ||
    existing.launchStatus !== "confirmed" ||
    !existing.creatorUserId
  ) {
    return {
      processed: false,
      duplicate: false,
      completed: false,
      status: "skipped_unconfirmed",
      launchId: params.launchId,
      completedStages: [],
      skippedStages: [],
      failedStages: [],
    };
  }

  // Strict fail-closed network isolation: development or unknown launch networks
  // may never trigger production quest, XP, or achievement effects.
  if (!isProductionRewardsEligibleNetwork(existing.network)) {
    return {
      processed: false,
      duplicate: false,
      completed: false,
      status: "skipped_non_production_network",
      launchId: params.launchId,
      completedStages: [],
      skippedStages: [],
      failedStages: [],
    };
  }

  if (
    existing.effectsStatus === "completed" &&
    allLaunchStagesCompleted(existing)
  ) {
    return {
      processed: false,
      duplicate: true,
      completed: true,
      status: "completed",
      launchId: params.launchId,
      completedStages: [],
      skippedStages: ["quest", "xp", "achievements"],
      failedStages: [],
    };
  }

  const claimNow = new Date();
  const leaseExpiresAt = new Date(claimNow.getTime() + leaseDurationMs);
  const claimedRows = await db
    .update(nativeTokenLaunch)
    .set({
      effectsStatus: "processing",
      effectsProcessingOwner: ownerId,
      effectsLeaseExpiresAt: leaseExpiresAt,
      effectsAttempts: sql`${nativeTokenLaunch.effectsAttempts} + 1`,
      effectsLastAttemptAt: claimNow,
    })
    .where(
      and(
        eq(nativeTokenLaunch.id, params.launchId),
        eq(nativeTokenLaunch.launchStatus, "confirmed"),
        isNotNull(nativeTokenLaunch.creatorUserId),
        incompleteLaunchEffectsCondition(),
        claimableLaunchLeaseCondition(claimNow),
      ),
    )
    .returning();

  const claimed = claimedRows[0];
  if (!claimed) {
    const reread = await db
      .select()
      .from(nativeTokenLaunch)
      .where(eq(nativeTokenLaunch.id, params.launchId))
      .limit(1);
    const current = reread[0];
    if (
      current &&
      current.effectsStatus === "completed" &&
      allLaunchStagesCompleted(current)
    ) {
      return {
        processed: false,
        duplicate: true,
        completed: true,
        status: "completed",
        launchId: params.launchId,
        completedStages: [],
        skippedStages: ["quest", "xp", "achievements"],
        failedStages: [],
      };
    }
    return {
      processed: false,
      duplicate: false,
      completed: false,
      status: "lease_busy",
      launchId: params.launchId,
      completedStages: [],
      skippedStages: [],
      failedStages: [],
    };
  }

  const creatorUserId = claimed.creatorUserId!;
  const canonicalConfirmedAt = claimed.confirmedAt ?? params.confirmedAt;
  const completedStages: PostLaunchStage[] = [];
  const skippedStages: PostLaunchStage[] = [];
  const failedStages: Array<{ stage: PostLaunchStage; error: string }> = [];
  let leaseLost = false;

  async function runAtomicLaunchStage(
    stage: PostLaunchStage,
    work: (tx: DbExecutor, locked: LaunchRow) => Promise<void>,
  ): Promise<LaunchRow | null> {
    if (leaseLost) {
      failedStages.push({
        stage,
        error: "Deferred because launch effects lease ownership was lost.",
      });
      return null;
    }
    try {
      const outcome = await db.transaction(async (tx) => {
        await applyTransactionLockTimeout(tx, lockTimeoutMs);

        await tx
          .select({ id: user.id })
          .from(user)
          .where(eq(user.id, creatorUserId))
          .for("no key update");

        const lockedRows = await tx
          .select()
          .from(nativeTokenLaunch)
          .where(eq(nativeTokenLaunch.id, claimed.id))
          .for("update");
        const locked = lockedRows[0];
        if (!locked || locked.launchStatus !== "confirmed") {
          throw new Error(
            `Confirmed launch ${claimed.id} missing or unconfirmed during ${stage} stage.`,
          );
        }

        if (isLaunchStageCompleted(locked, stage)) {
          return { kind: "skipped" as const, row: locked };
        }

        if (locked.effectsProcessingOwner !== ownerId) {
          throw new LeaseOwnershipLostError("native_token_launch", locked.id);
        }

        await work(tx, locked);

        if (deps?.afterStageWrites) {
          await deps.afterStageWrites(stage, tx);
        }

        const now = new Date();
        const updatedRows = await tx
          .update(nativeTokenLaunch)
          .set({
            ...launchStageCompletionPatch(stage, now),
            effectsLeaseExpiresAt: new Date(now.getTime() + leaseDurationMs),
          })
          .where(eq(nativeTokenLaunch.id, locked.id))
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
      if (err instanceof LeaseOwnershipLostError) {
        leaseLost = true;
      }
      const msg = isLockTimeoutError(err)
        ? `Lock timeout after ${lockTimeoutMs}ms: ${sanitizeErrorMessage(err)}`
        : sanitizeErrorMessage(err);
      failedStages.push({ stage, error: msg });
      return null;
    }
  }

  // 1. Special quest completion for token creation
  const afterQuest = await runAtomicLaunchStage("quest", async (tx, locked) => {
    await recordSpecialQuestTokenCreation(
      {
        userId: creatorUserId,
        network: locked.network,
        confirmedAt: canonicalConfirmedAt,
      },
      tx,
    );
  });

  // 2. Launch XP award (idempotent)
  await runAtomicLaunchStage("xp", async (tx, locked) => {
    await awardXpIdempotent(
      {
        idempotencyKey: `xp:launch:${locked.id}`,
        userId: creatorUserId,
        sourceType: "launch",
        sourceRef: locked.id,
        xpAmount: DEFAULT_XP_CONFIG.xpPerTokenLaunch,
      },
      tx,
    );
  });

  // 3. Achievement evaluation (after quest stage completes or was already completed)
  const questIsComplete =
    afterQuest?.questCompletedAt !== null &&
    afterQuest?.questCompletedAt !== undefined;
  const questPreviouslyDone = !afterQuest && skippedStages.includes("quest");

  if (questIsComplete || questPreviouslyDone) {
    await runAtomicLaunchStage("achievements", async (tx, locked) => {
      await evaluateAchievementsForUser(
        creatorUserId,
        `launch:${locked.id}`,
        tx,
      );
    });
  } else {
    failedStages.push({
      stage: "achievements",
      error: "Deferred until quest stage completes.",
    });
  }

  let finalRow: LaunchRow | null = null;
  try {
    finalRow = await db.transaction(async (tx) => {
      await applyTransactionLockTimeout(tx, lockTimeoutMs);

      const lockedRows = await tx
        .select()
        .from(nativeTokenLaunch)
        .where(eq(nativeTokenLaunch.id, claimed.id))
        .for("update");
      const locked = lockedRows[0];
      if (!locked) return null;

      if (allLaunchStagesCompleted(locked)) {
        if (
          locked.effectsStatus === "completed" &&
          locked.effectsLeaseExpiresAt === null
        ) {
          return locked;
        }
        const updated = await tx
          .update(nativeTokenLaunch)
          .set({
            effectsStatus: "completed",
            effectsProcessingOwner: null,
            effectsLeaseExpiresAt: null,
            effectsCompletedAt: locked.effectsCompletedAt ?? new Date(),
            effectsLastError: null,
          })
          .where(eq(nativeTokenLaunch.id, locked.id))
          .returning();
        return updated[0] ?? locked;
      }

      if (locked.effectsProcessingOwner !== ownerId) {
        return locked;
      }

      const errorSummary =
        failedStages.length > 0
          ? failedStages
              .map((f) => `${f.stage}: ${f.error}`)
              .join("; ")
              .slice(0, MAX_ERROR_LEN)
          : "One or more launch-effect stages remain incomplete.";

      const updated = await tx
        .update(nativeTokenLaunch)
        .set({
          effectsStatus: "failed",
          effectsProcessingOwner: null,
          effectsLeaseExpiresAt: null,
          effectsLastError: errorSummary,
        })
        .where(eq(nativeTokenLaunch.id, locked.id))
        .returning();
      return updated[0] ?? locked;
    });
  } catch (finalizeErr) {
    failedStages.push({
      stage: "achievements",
      error: isLockTimeoutError(finalizeErr)
        ? `Finalize lock timeout after ${lockTimeoutMs}ms: ${sanitizeErrorMessage(finalizeErr)}`
        : `Finalize error: ${sanitizeErrorMessage(finalizeErr)}`,
    });
  }

  const isCompleted = Boolean(finalRow && allLaunchStagesCompleted(finalRow));
  const duplicate = completedStages.length === 0 && isCompleted;

  return {
    processed: completedStages.length > 0,
    duplicate,
    completed: isCompleted,
    status: isCompleted
      ? "completed"
      : leaseLost
        ? "lease_busy"
        : completedStages.length > 0
          ? "partial_failure"
          : "failed",
    launchId: claimed.id,
    completedStages,
    skippedStages,
    failedStages,
  };
}

/**
 * Operational recovery worker for confirmed token launches whose downstream
 * `quest`, `xp`, or `achievements` stages are incomplete, failed, or stuck with
 * an expired processing lease.
 */
export async function retryPendingLaunchEffects(params?: {
  limit?: number;
  launchId?: string;
  retryCooldownMs?: number;
  maxAttempts?: number;
  leaseDurationMs?: number;
  lockTimeoutMs?: number;
  deps?: PostLaunchEffectsDeps;
}): Promise<{
  attempted: number;
  completed: number;
  partialFailures: number;
  leaseBusy: number;
  errors: Array<{ launchId: string; error: string }>;
}> {
  const db = getDb();
  const limit = Math.min(Math.max(params?.limit ?? 25, 1), 100);
  const retryCooldownMs = Math.max(
    params?.retryCooldownMs ?? DEFAULT_RETRY_COOLDOWN_MS,
    0,
  );
  const maxAttempts = Math.max(
    params?.maxAttempts ?? DEFAULT_MAX_RETRY_ATTEMPTS,
    1,
  );
  const mergedDeps: PostLaunchEffectsDeps = {
    ...params?.deps,
    ...(params?.leaseDurationMs !== undefined
      ? { leaseDurationMs: params.leaseDurationMs }
      : {}),
    ...(params?.lockTimeoutMs !== undefined
      ? { lockTimeoutMs: params.lockTimeoutMs }
      : {}),
  };

  const now = new Date();
  const cooldownCutoff = new Date(now.getTime() - retryCooldownMs);
  const pendingWhere = params?.launchId
    ? and(
        eq(nativeTokenLaunch.id, params.launchId),
        inArray(nativeTokenLaunch.network, [...PRODUCTION_REWARD_NETWORK_IDS]),
        eq(nativeTokenLaunch.launchStatus, "confirmed"),
        isNotNull(nativeTokenLaunch.creatorUserId),
        incompleteLaunchEffectsCondition(),
        claimableLaunchLeaseCondition(now),
      )
    : and(
        inArray(nativeTokenLaunch.network, [...PRODUCTION_REWARD_NETWORK_IDS]),
        eq(nativeTokenLaunch.launchStatus, "confirmed"),
        isNotNull(nativeTokenLaunch.creatorUserId),
        incompleteLaunchEffectsCondition(),
        lt(nativeTokenLaunch.effectsAttempts, maxAttempts),
        claimableLaunchLeaseCondition(now),
        or(
          and(
            eq(nativeTokenLaunch.effectsStatus, "processing"),
            or(
              isNull(nativeTokenLaunch.effectsLeaseExpiresAt),
              lte(nativeTokenLaunch.effectsLeaseExpiresAt, now),
            ),
          ),
          retryCooldownMs > 0
            ? or(
                isNull(nativeTokenLaunch.effectsLastAttemptAt),
                lte(nativeTokenLaunch.effectsLastAttemptAt, cooldownCutoff),
              )
            : sql`true`,
        ),
      );

  const candidates = await db
    .select({
      id: nativeTokenLaunch.id,
      network: nativeTokenLaunch.network,
      creatorUserId: nativeTokenLaunch.creatorUserId,
      confirmedAt: nativeTokenLaunch.confirmedAt,
    })
    .from(nativeTokenLaunch)
    .where(pendingWhere)
    .orderBy(
      sql`${nativeTokenLaunch.effectsLastAttemptAt} ASC NULLS FIRST`,
      asc(nativeTokenLaunch.confirmedAt),
      asc(nativeTokenLaunch.id),
    )
    .limit(limit);

  let attempted = 0;
  let completed = 0;
  let partialFailures = 0;
  let leaseBusy = 0;
  const errors: Array<{ launchId: string; error: string }> = [];

  for (const launch of candidates) {
    if (!launch.creatorUserId) continue;
    if (!isProductionRewardsEligibleNetwork(launch.network)) continue;
    attempted += 1;
    try {
      const res = await processConfirmedLaunchEffects(
        {
          launchId: launch.id,
          userId: launch.creatorUserId,
          confirmedAt: launch.confirmedAt ?? new Date(0),
        },
        mergedDeps,
      );
      if (res.completed) completed += 1;
      else if (res.status === "lease_busy") leaseBusy += 1;
      else {
        partialFailures += 1;
        errors.push({
          launchId: launch.id,
          error: res.failedStages
            .map((f) => `${f.stage}: ${f.error}`)
            .join("; "),
        });
      }
    } catch (err) {
      partialFailures += 1;
      errors.push({
        launchId: launch.id,
        error: sanitizeErrorMessage(err),
      });
    }
  }

  return { attempted, completed, partialFailures, leaseBusy, errors };
}
