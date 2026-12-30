import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { getDb, type DbExecutor } from "@/lib/db";
import {
  evmTradeExecution,
  platformFeeLedger,
  referralAttribution,
  solanaTradeExecution,
  tradeRewardLedger,
  user,
} from "@/lib/db/schema";
import {
  isProductionFeeLedgerEligibleNetwork,
  PRODUCTION_REWARD_NETWORK_IDS,
} from "@/lib/networks/registry";
import {
  computeAssetUsdFixedPoint,
  formatScaledUsd,
  parseDecimalPriceToScaledBigInt,
} from "@/lib/services/fee-ledger";
import { computeLeaderboardRankings } from "@/lib/services/leaderboard";
import { getMarketDataSnapshot } from "@/lib/services/market-data";

export const TRADE_REWARD_SHARE_BPS = {
  cashback: 2000, // 20% of HAFNIR's actual received trade fee -> Trader Rewards
  creator: 2500, // 25% of HAFNIR's actual received trade fee -> Creator Rewards (HAFNIR launches only)
  referrer: 500, // 5% of HAFNIR's actual received trade fee -> Referral Rewards (from first trade, no cap/threshold)
} as const;

export type TradeRewardType = keyof typeof TRADE_REWARD_SHARE_BPS;
export type TradeRewardStatus =
  | "pending"
  | "available"
  | "held_review"
  | "rejected";

export const TRADE_REWARD_DISPLAY_LABELS: Record<TradeRewardType, string> = {
  cashback: "Trader Rewards",
  creator: "Creator Rewards",
  referrer: "Referral Rewards",
};

const BPS_DENOMINATOR = BigInt(10_000);

export interface FeeLedgerRowForRewards {
  id: string;
  network: string;
  solanaExecutionId: string | null;
  evmExecutionId: string | null;
  launchId: string | null;
  direction: string;
  tokenAddress: string;
  feeAssetAddress: string;
  feeAssetSymbol: string;
  feeAssetDecimals: number;
  feeAmountRaw: string;
  reconciliationStatus: string;
  usdValuationStatus: string;
  feeAssetPriceUsd: string | null;
  feeUsdAmount: string | null;
  traderUserId: string;
  creatorUserId: string | null;
  referrerUserId: string | null;
  confirmedAt: Date;
  valuedAt: Date | null;
}

export interface ComputedRewardAllocation {
  rewardType: TradeRewardType;
  userId: string;
  shareBps: number;
  rewardAssetAmountRaw: string;
  usdValuationStatus: "available" | "unavailable";
  feeAssetPriceUsd: string | null;
  rewardUsdAmount: string | null;
  valuedAt: Date | null;
}

/**
 * Computes exact BigInt integer shares of HAFNIR's actual received trade fee.
 * - Launch / creation fees, devnet/testnet, unreconciled fees, or zero fees return [].
 * - Meteora's 25 bps is never included because `feeAmountRaw` is HAFNIR's collected fee only.
 * - Remainder from floor integer division and unclaimed shares stay with HAFNIR.
 */
export function computeTradeRewardAllocations(
  feeRow: FeeLedgerRowForRewards,
  options?: {
    hasActiveReferrer?: boolean;
    activeReferrerUserId?: string | null;
    isHafnirLaunchToken?: boolean;
  },
): ComputedRewardAllocation[] {
  // Rule 1: Only reconciled production TRADE fees create rewards.
  if (!isProductionFeeLedgerEligibleNetwork(feeRow.network)) return [];
  if (feeRow.reconciliationStatus !== "reconciled") return [];
  if (feeRow.launchId !== null) return [];
  if (!feeRow.solanaExecutionId && !feeRow.evmExecutionId) return [];
  if (feeRow.direction === "creation_fee") return [];
  if (!/^[1-9]\d*$/.test(feeRow.feeAmountRaw)) return [];

  const sourceFeeRaw = BigInt(feeRow.feeAmountRaw);
  if (sourceFeeRaw <= BigInt(0)) return [];

  const valuationAvailable =
    feeRow.usdValuationStatus === "available" &&
    feeRow.feeAssetPriceUsd !== null &&
    feeRow.valuedAt !== null;

  const priceScaled = valuationAvailable
    ? parseDecimalPriceToScaledBigInt(feeRow.feeAssetPriceUsd!)
    : null;
  const effectiveValuationOk = Boolean(valuationAvailable && priceScaled);

  const buildAllocation = (
    rewardType: TradeRewardType,
    userId: string,
  ): ComputedRewardAllocation | null => {
    const shareBps = TRADE_REWARD_SHARE_BPS[rewardType];
    const rewardRaw = (sourceFeeRaw * BigInt(shareBps)) / BPS_DENOMINATOR;
    if (rewardRaw <= BigInt(0)) return null;

    if (effectiveValuationOk && feeRow.feeAssetPriceUsd && feeRow.valuedAt) {
      const computedUsd = computeAssetUsdFixedPoint({
        amountRaw: rewardRaw.toString(),
        assetDecimals: feeRow.feeAssetDecimals,
        priceUsd: feeRow.feeAssetPriceUsd,
      });
      if (computedUsd) {
        return {
          rewardType,
          userId,
          shareBps,
          rewardAssetAmountRaw: rewardRaw.toString(),
          usdValuationStatus: "available",
          feeAssetPriceUsd: computedUsd.assetPriceUsd,
          rewardUsdAmount: computedUsd.usdAmount,
          valuedAt: feeRow.valuedAt,
        };
      }
    }

    return {
      rewardType,
      userId,
      shareBps,
      rewardAssetAmountRaw: rewardRaw.toString(),
      usdValuationStatus: "unavailable",
      feeAssetPriceUsd: null,
      rewardUsdAmount: null,
      valuedAt: null,
    };
  };

  const allocations: ComputedRewardAllocation[] = [];

  // 1. Trader Rewards (20%)
  if (feeRow.traderUserId?.trim()) {
    const traderAlloc = buildAllocation("cashback", feeRow.traderUserId.trim());
    if (traderAlloc) allocations.push(traderAlloc);
  }

  // 2. Creator Rewards (25%) — only on HAFNIR-launched tokens with verified creatorUserId
  const creatorAllowed =
    options?.isHafnirLaunchToken !== false && Boolean(feeRow.creatorUserId?.trim());
  if (creatorAllowed && feeRow.creatorUserId) {
    const creatorAlloc = buildAllocation("creator", feeRow.creatorUserId.trim());
    if (creatorAlloc) allocations.push(creatorAlloc);
  }

  // 3. Referral Rewards (5%) — from the referred user's very first trade, no threshold/cap
  const referrerId =
    options?.activeReferrerUserId !== undefined
      ? options.activeReferrerUserId
      : options?.hasActiveReferrer === false
        ? null
        : feeRow.referrerUserId;

  if (
    referrerId?.trim() &&
    referrerId.trim() !== feeRow.traderUserId?.trim()
  ) {
    const refAlloc = buildAllocation("referrer", referrerId.trim());
    if (refAlloc) allocations.push(refAlloc);
  }

  return allocations;
}

export async function inspectUserRewardHoldStatus(
  userId: string,
  executor?: DbExecutor,
): Promise<{ held: boolean; reason: string | null }> {
  const db = executor ?? getDb();

  const uRows = await db
    .select({
      id: user.id,
      name: user.name,
      username: user.username,
      image: user.image,
      isPublicProfile: user.isPublicProfile,
      accountStatus: user.accountStatus,
      canTrade: user.canTrade,
    })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);

  const u = uRows[0];
  if (!u) {
    return { held: true, reason: "account_not_found" };
  }
  if (u.accountStatus === "suspended") {
    return { held: true, reason: "account_suspended" };
  }
  if (u.accountStatus === "restricted" || u.canTrade !== true) {
    return { held: true, reason: "account_restricted" };
  }

  // Check wash-trade / suspicious patterns sequentially so pg transactions never pipeline.
  const solCandidates = await db
    .select({
      id: solanaTradeExecution.id,
      userId: solanaTradeExecution.userId,
      idempotencyKey: solanaTradeExecution.idempotencyKey,
      productCategory: solanaTradeExecution.productCategory,
      direction: solanaTradeExecution.direction,
      tokenMint: solanaTradeExecution.tokenMint,
      txSignature: solanaTradeExecution.txSignature,
      executionStatus: solanaTradeExecution.executionStatus,
      confirmationStatus: solanaTradeExecution.confirmationStatus,
      reconciliationStatus: solanaTradeExecution.reconciliationStatus,
      onChainFeeDelta: solanaTradeExecution.onChainFeeDelta,
      usdValuationStatus: solanaTradeExecution.usdValuationStatus,
      tradeUsdAmount: solanaTradeExecution.tradeUsdAmount,
      confirmedAt: solanaTradeExecution.confirmedAt,
      createdAt: solanaTradeExecution.createdAt,
      ledgerReconciliationStatus: platformFeeLedger.reconciliationStatus,
      ledgerFeeAmountRaw: platformFeeLedger.feeAmountRaw,
      ledgerFeeUsdAmount: platformFeeLedger.feeUsdAmount,
      ledgerUsdValuationStatus: platformFeeLedger.usdValuationStatus,
      ledgerAuditMetadata: platformFeeLedger.auditMetadata,
      ledgerCreatorUserId: platformFeeLedger.creatorUserId,
    })
    .from(solanaTradeExecution)
    .leftJoin(
      platformFeeLedger,
      eq(platformFeeLedger.solanaExecutionId, solanaTradeExecution.id),
    )
    .where(
      and(
        eq(solanaTradeExecution.userId, userId),
        inArray(solanaTradeExecution.network, [...PRODUCTION_REWARD_NETWORK_IDS]),
      ),
    );

  const evmCandidates = await db
    .select({
      id: evmTradeExecution.id,
      userId: evmTradeExecution.userId,
      idempotencyKey: evmTradeExecution.idempotencyKey,
      productCategory: evmTradeExecution.productCategory,
      direction: evmTradeExecution.direction,
      tokenAddress: evmTradeExecution.tokenAddress,
      txHash: evmTradeExecution.txHash,
      actualInputAmount: evmTradeExecution.actualInputAmount,
      actualOutputAmount: evmTradeExecution.actualOutputAmount,
      onChainFeeEth: evmTradeExecution.onChainFeeEth,
      executionStatus: evmTradeExecution.executionStatus,
      confirmationStatus: evmTradeExecution.confirmationStatus,
      reconciliationStatus: evmTradeExecution.reconciliationStatus,
      usdValuationStatus: evmTradeExecution.usdValuationStatus,
      tradeUsdAmount: evmTradeExecution.tradeUsdAmount,
      confirmedAt: evmTradeExecution.confirmedAt,
      createdAt: evmTradeExecution.createdAt,
      ledgerReconciliationStatus: platformFeeLedger.reconciliationStatus,
      ledgerFeeAmountRaw: platformFeeLedger.feeAmountRaw,
      ledgerFeeUsdAmount: platformFeeLedger.feeUsdAmount,
      ledgerUsdValuationStatus: platformFeeLedger.usdValuationStatus,
      ledgerCreatorUserId: platformFeeLedger.creatorUserId,
    })
    .from(evmTradeExecution)
    .leftJoin(
      platformFeeLedger,
      eq(platformFeeLedger.evmExecutionId, evmTradeExecution.id),
    )
    .where(
      and(
        eq(evmTradeExecution.userId, userId),
        inArray(evmTradeExecution.network, [...PRODUCTION_REWARD_NETWORK_IDS]),
      ),
    );

  const evalRes = computeLeaderboardRankings({
    users: [u],
    solanaCandidates: solCandidates,
    evmCandidates: evmCandidates,
    filters: {
      page: 1,
      limit: 50,
      network: "all",
      product: "all",
      window: "all",
      includeFlagged: false,
    },
    viewerUserId: userId,
  });

  if (evalRes.viewer?.reviewStatus === "flagged_for_review") {
    return { held: true, reason: "wash_trade_flagged" };
  }

  return { held: false, reason: null };
}

/**
 * Idempotently writes `trade_reward_ledger` rows for a reconciled `platform_fee_ledger` row.
 * Never throws in trade confirmation callers when wrapped with `recordTradeRewardsSafely`.
 * Enforces one row per `(fee_ledger_id, reward_type)` via DB unique constraint + `ON CONFLICT DO NOTHING`.
 */
export async function recordTradeRewardsForFeeLedgerRow(
  feeRow: FeeLedgerRowForRewards,
  executor?: DbExecutor,
  deps?: {
    checkUserHold?: (userId: string) => Promise<{ held: boolean; reason: string | null }>;
  },
): Promise<{ inserted: number; held: number; skipped: number }> {
  const db = executor ?? getDb();

  // Verify active referrer attribution timestamp <= confirmedAt if referrerUserId is set
  let effectiveReferrerId = feeRow.referrerUserId;
  if (effectiveReferrerId) {
    const attr = await db.query?.referralAttribution?.findFirst?.({
      where: and(
        eq(referralAttribution.referredUserId, feeRow.traderUserId),
        eq(referralAttribution.status, "active"),
      ),
      columns: { referrerUserId: true, attributedAt: true },
    });
    if (
      attr &&
      attr.attributedAt.getTime() <= feeRow.confirmedAt.getTime() &&
      attr.referrerUserId !== feeRow.traderUserId
    ) {
      effectiveReferrerId = attr.referrerUserId;
    } else if (attr) {
      effectiveReferrerId = null;
    }
  }

  const allocations = computeTradeRewardAllocations(feeRow, {
    activeReferrerUserId: effectiveReferrerId,
  });
  if (allocations.length === 0) {
    return { inserted: 0, held: 0, skipped: 0 };
  }

  const holdCache = new Map<string, { held: boolean; reason: string | null }>();
  const getHold = async (uid: string) => {
    const cached = holdCache.get(uid);
    if (cached) return cached;
    const res = deps?.checkUserHold
      ? await deps.checkUserHold(uid)
      : await inspectUserRewardHoldStatus(uid, db);
    holdCache.set(uid, res);
    return res;
  };

  let inserted = 0;
  let held = 0;
  let skipped = 0;

  for (const alloc of allocations) {
    const hold = await getHold(alloc.userId);
    const status: TradeRewardStatus = hold.held
      ? "held_review"
      : alloc.usdValuationStatus === "available"
        ? "available"
        : "pending";

    const rows = await db
      .insert(tradeRewardLedger)
      .values({
        id: `trw_${randomUUID()}`,
        feeLedgerId: feeRow.id,
        rewardType: alloc.rewardType,
        userId: alloc.userId,
        network: feeRow.network,
        tokenAddress: feeRow.tokenAddress,
        feeAssetAddress: feeRow.feeAssetAddress,
        feeAssetSymbol: feeRow.feeAssetSymbol,
        feeAssetDecimals: feeRow.feeAssetDecimals,
        sourceFeeAmountRaw: feeRow.feeAmountRaw,
        shareBps: alloc.shareBps,
        rewardAssetAmountRaw: alloc.rewardAssetAmountRaw,
        usdValuationStatus: alloc.usdValuationStatus,
        feeAssetPriceUsd: alloc.feeAssetPriceUsd,
        rewardUsdAmount: alloc.rewardUsdAmount,
        status,
        holdReason: hold.held ? hold.reason : null,
        confirmedAt: feeRow.confirmedAt,
        valuedAt: alloc.valuedAt,
      })
      .onConflictDoNothing({
        target: [tradeRewardLedger.feeLedgerId, tradeRewardLedger.rewardType],
      })
      .returning({ id: tradeRewardLedger.id });

    if (rows.length > 0) {
      inserted += 1;
      if (hold.held) held += 1;
    } else {
      skipped += 1;
    }
  }

  return { inserted, held, skipped };
}

/**
 * Non-throwing wrapper for trade confirmation paths: a reward error MUST NEVER fail a trade.
 */
export async function recordTradeRewardsSafely(params: {
  chainFamily: "solana" | "evm";
  executionId: string;
}): Promise<void> {
  try {
    const db = getDb();
    const feeRow = await db.query?.platformFeeLedger?.findFirst?.({
      where:
        params.chainFamily === "solana"
          ? eq(platformFeeLedger.solanaExecutionId, params.executionId)
          : eq(platformFeeLedger.evmExecutionId, params.executionId),
    });
    if (!feeRow) return;
    await recordTradeRewardsForFeeLedgerRow(feeRow, db);
  } catch (err) {
    console.error("[HAFNIR TradeRewards] Non-fatal reward write error:", {
      chainFamily: params.chainFamily,
      executionId: params.executionId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Recovery & backfill job:
 * 1. Finds reconciled TRADE fees in `platform_fee_ledger` missing expected `trade_reward_ledger` rows
 *    and creates them idempotently.
 * 2. Backfills `pending` reward rows whose USD valuation was unavailable at trade time once a
 *    price snapshot is available (never drops pending rewards).
 */
export async function recoverMissingAndPendingTradeRewards(options?: {
  limit?: number;
  priceOverridesUsd?: Partial<Record<"SOL" | "ETH", string>>;
}): Promise<{
  checkedFees: number;
  insertedRewards: number;
  valuedPendingRewards: number;
}> {
  const db = getDb();
  const limit = Math.min(Math.max(options?.limit ?? 100, 1), 500);

  // 1. Reconciled trade fees missing reward rows (NOT EXISTS catches older unrewarded rows too)
  const tradeFees = await db
    .select()
    .from(platformFeeLedger)
    .where(
      and(
        eq(platformFeeLedger.reconciliationStatus, "reconciled"),
        isNull(platformFeeLedger.launchId),
        ne(platformFeeLedger.direction, "creation_fee"),
        inArray(platformFeeLedger.network, [...PRODUCTION_REWARD_NETWORK_IDS]),
        sql`NOT EXISTS (SELECT 1 FROM ${tradeRewardLedger} tr WHERE tr.fee_ledger_id = ${platformFeeLedger.id})`,
      ),
    )
    .orderBy(desc(platformFeeLedger.confirmedAt))
    .limit(limit);

  let insertedRewards = 0;
  for (const fee of tradeFees) {
    try {
      const res = await recordTradeRewardsForFeeLedgerRow(fee, db);
      insertedRewards += res.inserted;
    } catch (err) {
      console.error("[HAFNIR TradeRewards][recover] Failed fee row:", fee.id, err);
    }
  }

  // 2. Pending rewards awaiting USD valuation
  const pendingRows = await db
    .select()
    .from(tradeRewardLedger)
    .where(
      and(
        eq(tradeRewardLedger.usdValuationStatus, "unavailable"),
        inArray(tradeRewardLedger.status, ["pending", "held_review"]),
      ),
    )
    .limit(limit);

  let valuedPendingRewards = 0;
  if (pendingRows.length > 0) {
    let solPrice = options?.priceOverridesUsd?.SOL ?? null;
    let ethPrice = options?.priceOverridesUsd?.ETH ?? null;
    if (!solPrice || !ethPrice) {
      try {
        const snap = await getMarketDataSnapshot();
        if (snap.status === "live") {
          if (!solPrice && typeof snap.nativePricesUsd?.SOL === "number" && snap.nativePricesUsd.SOL > 0) {
            solPrice = snap.nativePricesUsd.SOL.toFixed(8);
          }
          if (!ethPrice && typeof snap.nativePricesUsd?.ETH === "number" && snap.nativePricesUsd.ETH > 0) {
            ethPrice = snap.nativePricesUsd.ETH.toFixed(8);
          }
        }
      } catch {
        // Leave rows pending if price feed is unavailable.
      }
    }

    const now = new Date();
    for (const row of pendingRows) {
      const isSol =
        row.feeAssetSymbol === "WSOL" || row.feeAssetSymbol === "SOL";
      const isEth = row.feeAssetSymbol === "ETH";
      const priceUsd = isSol ? solPrice : isEth ? ethPrice : null;
      if (!priceUsd) continue;

      const computed = computeAssetUsdFixedPoint({
        amountRaw: row.rewardAssetAmountRaw,
        assetDecimals: row.feeAssetDecimals,
        priceUsd,
      });
      if (!computed) continue;

      const nextStatus: TradeRewardStatus =
        row.status === "held_review" ? "held_review" : "available";

      const updated = await db
        .update(tradeRewardLedger)
        .set({
          usdValuationStatus: "available",
          feeAssetPriceUsd: computed.assetPriceUsd,
          rewardUsdAmount: computed.usdAmount,
          valuedAt: now,
          status: nextStatus,
        })
        .where(
          and(
            eq(tradeRewardLedger.id, row.id),
            eq(tradeRewardLedger.usdValuationStatus, "unavailable"),
          ),
        )
        .returning({ id: tradeRewardLedger.id });

      if (updated.length > 0) {
        valuedPendingRewards += 1;
      }
    }
  }

  return {
    checkedFees: tradeFees.length,
    insertedRewards,
    valuedPendingRewards,
  };
}

/**
 * Admin action to release or reject a held reward (`status = 'held_review'`).
 */
export async function reviewHeldTradeReward(params: {
  rewardId: string;
  adminUserId: string;
  decision: "release" | "reject";
  note?: string | null;
}): Promise<
  | { ok: true; status: TradeRewardStatus }
  | { ok: false; status: number; error: string }
> {
  const db = getDb();
  const row = await db.query.tradeRewardLedger.findFirst({
    where: eq(tradeRewardLedger.id, params.rewardId),
  });
  if (!row) {
    return { ok: false, status: 404, error: "Reward entry not found." };
  }
  if (row.status !== "held_review") {
    return {
      ok: false,
      status: 409,
      error: `Only held rewards can be reviewed (current status: ${row.status}).`,
    };
  }

  const nextStatus: TradeRewardStatus =
    params.decision === "reject"
      ? "rejected"
      : row.usdValuationStatus === "available"
        ? "available"
        : "pending";

  const updated = await db
    .update(tradeRewardLedger)
    .set({
      status: nextStatus,
      holdReason: params.decision === "reject" ? (params.note?.trim() || "rejected_by_admin") : null,
      reviewedBy: params.adminUserId,
      reviewedAt: new Date(),
    })
    .where(
      and(
        eq(tradeRewardLedger.id, row.id),
        eq(tradeRewardLedger.status, "held_review"),
      ),
    )
    .returning({ status: tradeRewardLedger.status });

  if (updated.length === 0) {
    return {
      ok: false,
      status: 409,
      error: "Reward entry was already reviewed concurrently.",
    };
  }

  return { ok: true, status: nextStatus };
}

/**
 * Returns formatted breakdown of a user's `trade_reward_ledger` rows for UI & balance math.
 */
export function summarizeTradeRewardRows(
  rows: Array<{
    rewardType: string;
    status: string;
    usdValuationStatus: string;
    rewardUsdAmount: string | null;
  }>,
): {
  availableGrossScaled: bigint;
  pendingScaled: bigint;
  heldScaled: bigint;
  byType: Record<
    TradeRewardType,
    { availableScaled: bigint; pendingScaled: bigint; heldScaled: bigint; count: number }
  >;
  activeTypeLabels: string[];
} {
  let availableGrossScaled = BigInt(0);
  let pendingScaled = BigInt(0);
  let heldScaled = BigInt(0);
  const byType: Record<
    TradeRewardType,
    { availableScaled: bigint; pendingScaled: bigint; heldScaled: bigint; count: number }
  > = {
    cashback: {
      availableScaled: BigInt(0),
      pendingScaled: BigInt(0),
      heldScaled: BigInt(0),
      count: 0,
    },
    creator: {
      availableScaled: BigInt(0),
      pendingScaled: BigInt(0),
      heldScaled: BigInt(0),
      count: 0,
    },
    referrer: {
      availableScaled: BigInt(0),
      pendingScaled: BigInt(0),
      heldScaled: BigInt(0),
      count: 0,
    },
  };

  for (const r of rows) {
    const typeKey =
      r.rewardType === "creator" || r.rewardType === "referrer"
        ? r.rewardType
        : "cashback";
    if (r.status === "rejected") continue;

    byType[typeKey].count += 1;
    const amt =
      r.usdValuationStatus === "available" && r.rewardUsdAmount
        ? parseDecimalPriceToScaledBigInt(r.rewardUsdAmount) ?? BigInt(0)
        : BigInt(0);

    if (r.status === "available") {
      availableGrossScaled += amt;
      byType[typeKey].availableScaled += amt;
    } else if (r.status === "pending") {
      pendingScaled += amt;
      byType[typeKey].pendingScaled += amt;
    } else if (r.status === "held_review") {
      heldScaled += amt;
      byType[typeKey].heldScaled += amt;
    }
  }

  const activeTypeLabels: string[] = [];
  if (byType.cashback.availableScaled > BigInt(0)) {
    activeTypeLabels.push(TRADE_REWARD_DISPLAY_LABELS.cashback);
  }
  if (byType.creator.availableScaled > BigInt(0)) {
    activeTypeLabels.push(TRADE_REWARD_DISPLAY_LABELS.creator);
  }
  if (byType.referrer.availableScaled > BigInt(0)) {
    activeTypeLabels.push(TRADE_REWARD_DISPLAY_LABELS.referrer);
  }

  return {
    availableGrossScaled,
    pendingScaled,
    heldScaled,
    byType,
    activeTypeLabels,
  };
}

/**
 * Helper to list held rewards for admin review.
 */
export async function listHeldTradeRewardsForAdmin(limit = 100) {
  const db = getDb();
  const rows = await db
    .select({
      id: tradeRewardLedger.id,
      feeLedgerId: tradeRewardLedger.feeLedgerId,
      rewardType: tradeRewardLedger.rewardType,
      userId: tradeRewardLedger.userId,
      username: user.username,
      userName: user.name,
      network: tradeRewardLedger.network,
      tokenAddress: tradeRewardLedger.tokenAddress,
      feeAssetSymbol: tradeRewardLedger.feeAssetSymbol,
      rewardAssetAmountRaw: tradeRewardLedger.rewardAssetAmountRaw,
      rewardUsdAmount: tradeRewardLedger.rewardUsdAmount,
      usdValuationStatus: tradeRewardLedger.usdValuationStatus,
      holdReason: tradeRewardLedger.holdReason,
      confirmedAt: tradeRewardLedger.confirmedAt,
    })
    .from(tradeRewardLedger)
    .leftJoin(user, eq(tradeRewardLedger.userId, user.id))
    .where(eq(tradeRewardLedger.status, "held_review"))
    .orderBy(desc(tradeRewardLedger.confirmedAt))
    .limit(Math.min(Math.max(limit, 1), 200));

  return rows.map((r) => ({
    id: r.id,
    feeLedgerId: r.feeLedgerId,
    rewardType: r.rewardType as TradeRewardType,
    rewardTypeLabel:
      TRADE_REWARD_DISPLAY_LABELS[r.rewardType as TradeRewardType] ??
      r.rewardType,
    userId: r.userId,
    recipientLabel: r.username ? `@${r.username}` : (r.userName ?? "HAFNIR Member"),
    network: r.network,
    tokenAddress: r.tokenAddress,
    feeAssetSymbol: r.feeAssetSymbol,
    rewardAssetAmountRaw: r.rewardAssetAmountRaw,
    rewardUsdAmount: r.rewardUsdAmount
      ? formatScaledUsd(parseDecimalPriceToScaledBigInt(r.rewardUsdAmount) ?? BigInt(0))
      : null,
    usdValuationStatus: r.usdValuationStatus,
    holdReason: r.holdReason,
    confirmedAt: r.confirmedAt.toISOString(),
  }));
}

/**
 * Helper to avoid accidental circular dependency when computing SQL sums in tests.
 */
export const _sqlRef = sql;
