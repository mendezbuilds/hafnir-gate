import { randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbExecutor } from "@/lib/db";
import {
  evmTradeExecution,
  platformFeeLedger,
  referralAttribution,
  referralCode,
  referralRewardLedger,
  solanaTradeExecution,
  user,
} from "@/lib/db/schema";
import { formatScaledUsd } from "@/lib/services/fee-ledger";
import {
  isProductionRewardsEligibleNetwork,
  PRODUCTION_REWARD_NETWORK_IDS,
} from "@/lib/networks/registry";
import {
  computeLeaderboardRankings,
  type LeaderboardEvmCandidate,
  type LeaderboardSolanaCandidate,
  type LeaderboardUserRecord,
} from "@/lib/services/leaderboard";

const USD_SCALE = BigInt(100_000_000); // 1e8
export const REFERRAL_THRESHOLD_USD_SCALED = BigInt(10_000) * USD_SCALE; // $10,000.00000000
export const REFERRAL_THRESHOLD_USD = "10000.00000000";
export const REFERRAL_RATE_BPS = BigInt(5); // 0.05% = 5 bps
export const REFERRAL_MAX_REWARD_USD_SCALED = BigInt(5) * USD_SCALE; // $5.00 cap per referred user
export const REFERRAL_MAX_REWARD_USD = "5.00000000";
export const REFERRAL_WITHDRAWAL_THRESHOLD_USD = "5.00";
export const NEW_USER_ATTRIBUTION_WINDOW_MS = 60 * 60 * 1000; // 1 hour from registration

export function computeReferralRewardScaled(volumeScaled: bigint): bigint {
  if (volumeScaled <= BigInt(0)) return BigInt(0);
  const raw = (volumeScaled * REFERRAL_RATE_BPS) / BigInt(10_000);
  return raw > REFERRAL_MAX_REWARD_USD_SCALED
    ? REFERRAL_MAX_REWARD_USD_SCALED
    : raw;
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // Excludes ambiguous 0/O/I/1
const REFERRAL_CODE_RE = /^HAF-[A-Z2-9]{6,12}$/;

export const referralListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  status: z
    .enum(["all", "qualified", "in_progress", "under_review", "ineligible"])
    .default("all"),
});

export type ReferralListQuery = z.infer<typeof referralListQuerySchema>;

export const attributeReferralBodySchema = z.object({
  code: z.string().trim().min(4).max(32),
});

export type QualificationStatus =
  | "qualified"
  | "in_progress"
  | "under_review"
  | "ineligible";

export type ReferralRewardStatus =
  | "not_qualified"
  | "awaiting_economics"
  | "earned"
  | "pending_review"
  | "approved"
  | "paid"
  | "rejected";

export interface ReferredUserProgressItem {
  referralId: string;
  referredLabel: string;
  attributedAt: string;
  qualifyingVolumeUsd: string;
  thresholdUsd: string;
  progressPct: number;
  qualificationStatus: QualificationStatus;
  rewardStatus: ReferralRewardStatus;
  economicsStatus: "unconfigured" | "configured";
  rewardAssetSymbol: string | null;
  rewardAmount: string | null;
  qualifiedAt: string | null;
}

export interface ReferralOverviewResponse {
  referralCode: string;
  referralLink: string;
  qualificationThresholdUsd: string;
  withdrawalThresholdUsd: string;
  maxRewardPerReferralUsd: string;
  ratePct: string;
  economicsStatus: "configured";
  summary: {
    totalReferrals: number;
    qualifiedReferrals: number;
    inProgressReferrals: number;
    underReviewReferrals: number;
    ineligibleReferrals: number;
    awaitingEconomicsCount: number;
    totalQualifyingVolumeUsd: string;
    claimableRewardUsd: string;
  };
  referredBy: {
    attributed: boolean;
    attributedAt: string | null;
  };
}

export interface ReferralListResponse {
  items: ReferredUserProgressItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
  filters: ReferralListQuery;
}

export function normalizeReferralCode(raw: string): string {
  return raw.trim().toUpperCase();
}

export function isValidReferralCodeFormat(raw: string): boolean {
  return REFERRAL_CODE_RE.test(normalizeReferralCode(raw));
}

export function generateReferralCodeCandidate(): string {
  const bytes = randomBytes(8);
  let suffix = "";
  for (let i = 0; i < 8; i += 1) {
    suffix += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `HAF-${suffix}`;
}

export function buildReferralLink(code: string): string {
  const rawBase =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.BETTER_AUTH_URL?.trim() ||
    "http://localhost:3000";
  const base = rawBase.replace(/\/+$/, "");
  return `${base}/signup?ref=${encodeURIComponent(code)}`;
}

function parseNumericToScaledBigInt(val: string | null | undefined): bigint {
  if (!val) return BigInt(0);
  const trimmed = val.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return BigInt(0);
  const [whole, frac = ""] = trimmed.split(".");
  const paddedFrac = frac.padEnd(8, "0").slice(0, 8);
  return BigInt(whole) * USD_SCALE + BigInt(paddedFrac);
}

function computeProgressPct(volumeScaled: bigint): number {
  if (volumeScaled <= BigInt(0)) return 0;
  if (volumeScaled >= REFERRAL_THRESHOLD_USD_SCALED) return 100;
  const pct = Number(
    (volumeScaled * BigInt(10000)) / REFERRAL_THRESHOLD_USD_SCALED,
  );
  return Math.min(100, Math.max(0, Math.round(pct) / 100));
}

/**
 * Retrieves or idempotently creates the unique personal referral code for a user.
 */
export async function getOrCreateReferralCodeForUser(
  userId: string,
): Promise<{ id: string; code: string; referralLink: string }> {
  const db = getDb();
  const existing = await db.query.referralCode.findFirst({
    where: eq(referralCode.userId, userId),
  });
  if (existing) {
    return {
      id: existing.id,
      code: existing.code,
      referralLink: buildReferralLink(existing.code),
    };
  }

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = generateReferralCodeCandidate();
    const id = `refcode_${randomUUID()}`;
    try {
      const inserted = await db
        .insert(referralCode)
        .values({
          id,
          userId,
          code: candidate,
          codeNormalized: candidate,
        })
        .onConflictDoNothing()
        .returning({ id: referralCode.id, code: referralCode.code });

      if (inserted[0]) {
        return {
          id: inserted[0].id,
          code: inserted[0].code,
          referralLink: buildReferralLink(inserted[0].code),
        };
      }

      // Check if another concurrent request created a code for this userId
      const concurrent = await db.query.referralCode.findFirst({
        where: eq(referralCode.userId, userId),
      });
      if (concurrent) {
        return {
          id: concurrent.id,
          code: concurrent.code,
          referralLink: buildReferralLink(concurrent.code),
        };
      }
    } catch {
      // Retry on transient unique collision
    }
  }

  throw new Error("Unable to allocate unique referral code");
}

function toTimestampMs(val: Date | string | null | undefined): number | null {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  const ms = d.getTime();
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Establishes immutable referral attribution for a newly referred user.
 * Rejects invalid codes, self-referrals, established accounts, accounts with
 * prior trade executions, and duplicate/conflicting attribution attempts.
 */
export async function attributeReferralToUser(params: {
  referredUserId: string;
  code: string;
  nowMs?: number;
}): Promise<
  | {
      ok: true;
      attribution: {
        id: string;
        referrerUserId: string;
        referredUserId: string;
        referralCodeUsed: string;
        attributedAt: string;
      };
    }
  | { ok: false; status: 400 | 403 | 404 | 409; error: string }
> {
  const normalized = normalizeReferralCode(params.code);
  if (!isValidReferralCodeFormat(normalized)) {
    return { ok: false, status: 400, error: "Invalid referral code format." };
  }

  const db = getDb();
  const codeRow = await db.query.referralCode.findFirst({
    where: eq(referralCode.codeNormalized, normalized),
  });
  if (!codeRow) {
    return { ok: false, status: 404, error: "Referral code not found." };
  }

  if (codeRow.userId === params.referredUserId) {
    return {
      ok: false,
      status: 400,
      error: "Self-referral is not permitted.",
    };
  }

  const existingAttr = await db.query.referralAttribution.findFirst({
    where: eq(referralAttribution.referredUserId, params.referredUserId),
  });
  if (existingAttr) {
    return {
      ok: false,
      status: 409,
      error: "Referral attribution is already established and cannot be changed.",
    };
  }

  const userRows = await db
    .select({
      id: user.id,
      createdAt: user.createdAt,
    })
    .from(user)
    .where(eq(user.id, params.referredUserId))
    .limit(1);

  const userRow = userRows[0];
  if (!userRow) {
    return {
      ok: false,
      status: 404,
      error: "User account not found.",
    };
  }

  const createdAtMs = toTimestampMs(userRow.createdAt);
  if (createdAtMs === null) {
    return {
      ok: false,
      status: 403,
      error: "Account registration timestamp is unavailable for referral attribution.",
    };
  }

  const nowMs = params.nowMs ?? Date.now();
  if (nowMs - createdAtMs > NEW_USER_ATTRIBUTION_WINDOW_MS) {
    return {
      ok: false,
      status: 403,
      error: "Referral attribution is only permitted for newly registered accounts.",
    };
  }

  const [priorSolana, priorEvm] = await Promise.all([
    db
      .select({ id: solanaTradeExecution.id })
      .from(solanaTradeExecution)
      .where(
        and(
          eq(solanaTradeExecution.userId, params.referredUserId),
          inArray(solanaTradeExecution.network, [...PRODUCTION_REWARD_NETWORK_IDS]),
        ),
      )
      .limit(1),
    db
      .select({ id: evmTradeExecution.id })
      .from(evmTradeExecution)
      .where(
        and(
          eq(evmTradeExecution.userId, params.referredUserId),
          inArray(evmTradeExecution.network, [...PRODUCTION_REWARD_NETWORK_IDS]),
        ),
      )
      .limit(1),
  ]);

  if (priorSolana.length > 0 || priorEvm.length > 0) {
    return {
      ok: false,
      status: 403,
      error: "Referral attribution is not permitted for accounts with prior trade executions.",
    };
  }

  const now = new Date(nowMs);
  const inserted = await db
    .insert(referralAttribution)
    .values({
      id: `refattr_${randomUUID()}`,
      referrerUserId: codeRow.userId,
      referredUserId: params.referredUserId,
      referralCodeId: codeRow.id,
      referralCodeUsed: codeRow.code,
      status: "active",
      attributedAt: now,
    })
    .onConflictDoNothing({ target: referralAttribution.referredUserId })
    .returning();

  if (!inserted[0]) {
    return {
      ok: false,
      status: 409,
      error: "Referral attribution is already established and cannot be changed.",
    };
  }

  return {
    ok: true,
    attribution: {
      id: inserted[0].id,
      referrerUserId: inserted[0].referrerUserId,
      referredUserId: inserted[0].referredUserId,
      referralCodeUsed: inserted[0].referralCodeUsed,
      attributedAt: inserted[0].attributedAt.toISOString(),
    },
  };
}

/**
 * Pure evaluator combining Phase 3.4 authoritative volume/anti-abuse output with
 * the $10,000 referral qualification threshold and persisted ledger state.
 */
export function evaluateReferredUsersWithPhase34(params: {
  referrerUserId: string;
  attributions: Array<{
    id: string;
    referredUserId: string;
    status: string;
    attributedAt: Date | string;
  }>;
  referredUsers: LeaderboardUserRecord[];
  solanaCandidates: LeaderboardSolanaCandidate[];
  evmCandidates: LeaderboardEvmCandidate[];
  existingLedgerEntries: Array<{
    id: string;
    attributionId: string;
    referredUserId: string;
    qualifyingVolumeUsd: string;
    economicsStatus: string;
    rewardStatus: string;
    rewardAssetSymbol: string | null;
    rewardAmount: string | null;
    qualifiedAt: Date | string;
  }>;
}): {
  items: ReferredUserProgressItem[];
  newEntitlementsToRecord: Array<{
    id: string;
    idempotencyKey: string;
    attributionId: string;
    referrerUserId: string;
    referredUserId: string;
    qualifyingVolumeUsd: string;
    thresholdUsd: string;
    economicsStatus: "unconfigured" | "configured";
    rewardStatus: "awaiting_economics" | "approved" | "earned";
    rewardAssetSymbol: string | null;
    rewardAmount: string | null;
    qualifiedAt: Date;
    auditMetadata: string;
  }>;
  totalQualifyingVolumeUsd: string;
} {
  const userById = new Map<string, LeaderboardUserRecord>();
  for (const u of params.referredUsers) {
    userById.set(u.id, u);
  }

  const ledgerByReferredId = new Map(
    params.existingLedgerEntries.map((l) => [l.referredUserId, l]),
  );

  const evaluationFilters = {
    page: 1,
    limit: 50,
    network: "all" as const,
    product: "all" as const,
    window: "all" as const,
    includeFlagged: false,
  };

  // Compute per-user viewer detail via Phase 3.4 authoritative engine, scoped strictly
  // to executions confirmed at or after `attr.attributedAt`.
  const items: ReferredUserProgressItem[] = [];
  const newEntitlementsToRecord: Array<{
    id: string;
    idempotencyKey: string;
    attributionId: string;
    referrerUserId: string;
    referredUserId: string;
    qualifyingVolumeUsd: string;
    thresholdUsd: string;
    economicsStatus: "unconfigured" | "configured";
    rewardStatus: "awaiting_economics" | "approved" | "earned";
    rewardAssetSymbol: string | null;
    rewardAmount: string | null;
    qualifiedAt: Date;
    auditMetadata: string;
  }> = [];

  let totalVolumeScaled = BigInt(0);
  const now = new Date();

  for (const attr of params.attributions) {
    const u = userById.get(attr.referredUserId);
    const referredLabel = u?.isPublicProfile
      ? u.username || u.name || `Trader #${attr.referredUserId.slice(-4)}`
      : `Trader #${attr.referredUserId.slice(-4)}`;

    const attributedAtMs = toTimestampMs(attr.attributedAt);
    const postAttributionSolana =
      attributedAtMs === null
        ? []
        : params.solanaCandidates.filter((s) => {
            if (s.userId !== attr.referredUserId) return false;
            const confirmedMs = toTimestampMs(s.confirmedAt);
            return confirmedMs !== null && confirmedMs >= attributedAtMs;
          });
    const postAttributionEvm =
      attributedAtMs === null
        ? []
        : params.evmCandidates.filter((e) => {
            if (e.userId !== attr.referredUserId) return false;
            const confirmedMs = toTimestampMs(e.confirmedAt);
            return confirmedMs !== null && confirmedMs >= attributedAtMs;
          });

    const userEval = computeLeaderboardRankings({
      users: u ? [u] : [],
      solanaCandidates: postAttributionSolana,
      evmCandidates: postAttributionEvm,
      filters: evaluationFilters,
      viewerUserId: attr.referredUserId,
    });

    const viewer = userEval.viewer!;
    const existingLedger = ledgerByReferredId.get(attr.referredUserId);
    const volumeScaled = parseNumericToScaledBigInt(viewer.qualifyingVolumeUsd);
    totalVolumeScaled += volumeScaled;

    let qualificationStatus: QualificationStatus = "in_progress";
    let rewardStatus: ReferralRewardStatus = "not_qualified";
    let economicsStatus: "unconfigured" | "configured" = "unconfigured";
    let rewardAssetSymbol: string | null = null;
    let rewardAmount: string | null = null;
    let qualifiedAtIso: string | null = null;

    const accountRestricted =
      !u || u.accountStatus !== "active" || u.canTrade !== true;
    const earnedScaled = computeReferralRewardScaled(volumeScaled);
    const earnedStr = formatScaledUsd(earnedScaled);

    if (attr.status !== "active") {
      qualificationStatus = "ineligible";
    } else if (viewer.reviewStatus === "flagged_for_review") {
      qualificationStatus = "under_review";
    } else if (accountRestricted) {
      qualificationStatus = "ineligible";
    } else if (existingLedger) {
      qualificationStatus =
        volumeScaled >= REFERRAL_THRESHOLD_USD_SCALED
          ? "qualified"
          : "in_progress";
      economicsStatus = "configured";
      rewardAssetSymbol = existingLedger.rewardAssetSymbol ?? "USDC";
      const existingAmtScaled = parseNumericToScaledBigInt(
        existingLedger.rewardAmount,
      );
      const effectiveAmtScaled =
        earnedScaled > existingAmtScaled ? earnedScaled : existingAmtScaled;
      rewardAmount = formatScaledUsd(effectiveAmtScaled);
      rewardStatus =
        existingLedger.rewardStatus === "paid"
          ? "paid"
          : effectiveAmtScaled > BigInt(0)
            ? "approved"
            : (existingLedger.rewardStatus as ReferralRewardStatus);
      qualifiedAtIso =
        existingLedger.qualifiedAt instanceof Date
          ? existingLedger.qualifiedAt.toISOString()
          : new Date(existingLedger.qualifiedAt).toISOString();
    } else if (earnedScaled > BigInt(0)) {
      qualificationStatus =
        volumeScaled >= REFERRAL_THRESHOLD_USD_SCALED
          ? "qualified"
          : "in_progress";
      rewardStatus = "approved";
      economicsStatus = "configured";
      rewardAssetSymbol = "USDC";
      rewardAmount = earnedStr;
      qualifiedAtIso = now.toISOString();

      newEntitlementsToRecord.push({
        id: `refrew_${randomUUID()}`,
        idempotencyKey: `ref_qual:${attr.referredUserId}`,
        attributionId: attr.id,
        referrerUserId: params.referrerUserId,
        referredUserId: attr.referredUserId,
        qualifyingVolumeUsd: viewer.qualifyingVolumeUsd,
        thresholdUsd: REFERRAL_THRESHOLD_USD,
        economicsStatus: "configured",
        rewardStatus: "approved",
        rewardAssetSymbol: "USDC",
        rewardAmount: earnedStr,
        qualifiedAt: now,
        auditMetadata: JSON.stringify({
          source: "phase_3_4_leaderboard_engine",
          rateBps: 5,
          maxRewardUsd: REFERRAL_MAX_REWARD_USD,
          qualifyingTradesCount: viewer.qualifyingTradesCount,
          reviewStatus: viewer.reviewStatus,
        }),
      });
    }

    const attributedAtIso =
      attr.attributedAt instanceof Date
        ? attr.attributedAt.toISOString()
        : new Date(attr.attributedAt).toISOString();

    items.push({
      referralId: attr.id,
      referredLabel,
      attributedAt: attributedAtIso,
      qualifyingVolumeUsd: viewer.qualifyingVolumeUsd,
      thresholdUsd: REFERRAL_THRESHOLD_USD,
      progressPct: computeProgressPct(volumeScaled),
      qualificationStatus,
      rewardStatus,
      economicsStatus,
      rewardAssetSymbol,
      rewardAmount,
      qualifiedAt: qualifiedAtIso,
    });
  }

  return {
    items,
    newEntitlementsToRecord,
    totalQualifyingVolumeUsd: formatScaledUsd(totalVolumeScaled),
  };
}

/**
 * Evaluates a referrer's attributed users strictly read-only (no DB writes).
 * Reward ledger persistence happens exclusively in the confirmed-trade write
 * pipeline (`accrueReferralForConfirmedTrade`), never during GET handlers.
 */
async function loadAndEvaluateReferrerData(referrerUserId: string) {
  const db = getDb();

  const [attributions, existingLedgerEntries, selfAttribution] =
    await Promise.all([
      db
        .select()
        .from(referralAttribution)
        .where(eq(referralAttribution.referrerUserId, referrerUserId))
        .orderBy(desc(referralAttribution.attributedAt)),
      db
        .select()
        .from(referralRewardLedger)
        .where(eq(referralRewardLedger.referrerUserId, referrerUserId)),
      db.query.referralAttribution.findFirst({
        where: eq(referralAttribution.referredUserId, referrerUserId),
        columns: { attributedAt: true },
      }),
    ]);

  if (attributions.length === 0) {
    return {
      items: [] as ReferredUserProgressItem[],
      totalQualifyingVolumeUsd: "0.00000000",
      selfAttribution,
    };
  }

  const referredIds = attributions.map((a) => a.referredUserId);

  const [referredUsers, solRows, evmRows] = await Promise.all([
    db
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
      .where(inArray(user.id, referredIds)),
    db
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
          inArray(solanaTradeExecution.userId, referredIds),
          inArray(solanaTradeExecution.network, [...PRODUCTION_REWARD_NETWORK_IDS]),
        ),
      ),
    db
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
          inArray(evmTradeExecution.userId, referredIds),
          inArray(evmTradeExecution.network, [...PRODUCTION_REWARD_NETWORK_IDS]),
        ),
      ),
  ]);

  const evaluated = evaluateReferredUsersWithPhase34({
    referrerUserId,
    attributions,
    referredUsers,
    solanaCandidates: solRows,
    evmCandidates: evmRows,
    existingLedgerEntries,
  });

  // Intentionally read-only: GET overview/list endpoints must never mutate
  // `referral_reward_ledger`. Confirmed trade accrual writes idempotently via
  // `accrueReferralForConfirmedTrade` inside the post-trade transaction pipeline.
  return {
    items: evaluated.items,
    totalQualifyingVolumeUsd: evaluated.totalQualifyingVolumeUsd,
    selfAttribution,
  };
}

/**
 * Returns the authenticated user's referral code, link, aggregate performance,
 * and reward ledger status without exposing private referred-user data.
 */
export async function getReferralOverviewForUser(
  userId: string,
): Promise<ReferralOverviewResponse> {
  const [codeInfo, evaluated] = await Promise.all([
    getOrCreateReferralCodeForUser(userId),
    loadAndEvaluateReferrerData(userId),
  ]);

  let qualifiedReferrals = 0;
  let inProgressReferrals = 0;
  let underReviewReferrals = 0;
  let ineligibleReferrals = 0;
  let awaitingEconomicsCount = 0;
  let claimableScaled = BigInt(0);

  for (const item of evaluated.items) {
    if (item.qualificationStatus === "qualified") qualifiedReferrals += 1;
    else if (item.qualificationStatus === "in_progress") inProgressReferrals += 1;
    else if (item.qualificationStatus === "under_review")
      underReviewReferrals += 1;
    else ineligibleReferrals += 1;

    if (item.rewardStatus === "awaiting_economics") {
      awaitingEconomicsCount += 1;
    } else if (
      (item.rewardStatus === "approved" || item.rewardStatus === "earned") &&
      item.rewardAmount
    ) {
      claimableScaled += parseNumericToScaledBigInt(item.rewardAmount);
    }
  }

  return {
    referralCode: codeInfo.code,
    referralLink: codeInfo.referralLink,
    qualificationThresholdUsd: REFERRAL_THRESHOLD_USD,
    withdrawalThresholdUsd: REFERRAL_WITHDRAWAL_THRESHOLD_USD,
    maxRewardPerReferralUsd: "5.00",
    ratePct: "0.05%",
    economicsStatus: "configured",
    summary: {
      totalReferrals: evaluated.items.length,
      qualifiedReferrals,
      inProgressReferrals,
      underReviewReferrals,
      ineligibleReferrals,
      awaitingEconomicsCount,
      totalQualifyingVolumeUsd: evaluated.totalQualifyingVolumeUsd,
      claimableRewardUsd: formatScaledUsd(claimableScaled),
    },
    referredBy: {
      attributed: Boolean(evaluated.selfAttribution),
      attributedAt: evaluated.selfAttribution?.attributedAt
        ? evaluated.selfAttribution.attributedAt.toISOString()
        : null,
    },
  };
}

/**
 * Returns paginated, privacy-safe referred user progress and reward status.
 */
export async function getReferralListForUser(
  userId: string,
  query: ReferralListQuery,
): Promise<ReferralListResponse> {
  const evaluated = await loadAndEvaluateReferrerData(userId);

  const filtered = evaluated.items.filter((item) => {
    if (query.status !== "all" && item.qualificationStatus !== query.status) {
      return false;
    }
    return true;
  });

  const total = filtered.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);
  const offset = (query.page - 1) * query.limit;
  const pageItems = filtered.slice(offset, offset + query.limit);

  return {
    items: pageItems,
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
      hasMore: offset + pageItems.length < total,
    },
    filters: query,
  };
}

/**
 * Resolves a user's active server-persisted referrerUserId for fee-ledger attribution.
 */
export async function resolveActiveReferrerForUser(
  referredUserId: string,
): Promise<string | null> {
  const db = getDb();
  const attr = await db.query.referralAttribution?.findFirst?.({
    where: and(
      eq(referralAttribution.referredUserId, referredUserId),
      eq(referralAttribution.status, "active"),
    ),
    columns: { referrerUserId: true },
  });
  return attr?.referrerUserId ?? null;
}

function parseCountedExecutionKeys(rawMeta: string | null | undefined): {
  meta: Record<string, unknown>;
  countedExecutionKeys: string[];
} {
  if (!rawMeta) return { meta: {}, countedExecutionKeys: [] };
  try {
    const parsed = JSON.parse(rawMeta) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { meta: {}, countedExecutionKeys: [] };
    }
    const meta = parsed as Record<string, unknown>;
    const existing = Array.isArray(meta.countedExecutionKeys)
      ? meta.countedExecutionKeys.filter(
          (k): k is string => typeof k === "string" && k.trim().length > 0,
        )
      : [];
    return { meta, countedExecutionKeys: existing };
  } catch {
    return { meta: {}, countedExecutionKeys: [] };
  }
}

/**
 * Incrementally accrues referral volume and 0.05% reward (capped at $5.00 per
 * referred user) on each verified & reconciled post-attribution trade.
 *
 * Safeguards:
 * - `executionKey` is required and deduplicated inside the same transaction under row locks.
 * - Skips suspended or trade-restricted referred users.
 * - Skips referred users flagged for wash-trading / suspicious patterns by the leaderboard engine.
 */
export async function accrueReferralForConfirmedTrade(
  params: {
    referredUserId: string;
    executionKey: string;
    network: string;
    tradeUsdScaled: bigint;
    confirmedAt: Date;
  },
  executor?: DbExecutor,
): Promise<void> {
  const executionKey = params.executionKey?.trim();
  if (!executionKey) {
    throw new Error("executionKey is required for referral trade accrual.");
  }
  if (!isProductionRewardsEligibleNetwork(params.network)) return;
  if (params.tradeUsdScaled <= BigInt(0)) return;

  const runAccrual = async (tx: DbExecutor): Promise<void> => {
    // 1. Lock user row first (matches unified-activity lock order) and verify account eligibility.
    const referredUserRows = await tx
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
      .where(eq(user.id, params.referredUserId))
      .for("no key update");
    const referredUser = referredUserRows[0];
    if (
      !referredUser ||
      referredUser.accountStatus !== "active" ||
      referredUser.canTrade !== true
    ) {
      return;
    }

    // 2. Verify active post-attribution relationship.
    const attr = await tx.query.referralAttribution?.findFirst?.({
      where: and(
        eq(referralAttribution.referredUserId, params.referredUserId),
        eq(referralAttribution.status, "active"),
      ),
    });
    if (!attr) return;
    if (params.confirmedAt.getTime() < attr.attributedAt.getTime()) return;

    // 3. Skip wash-trade flagged referred users using the authoritative Phase 3.4 detector.
    // Query sequentially because a single `pg` transaction client cannot pipeline parallel queries.
    const solCandidates = await tx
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
          eq(solanaTradeExecution.userId, params.referredUserId),
          inArray(solanaTradeExecution.network, [
            ...PRODUCTION_REWARD_NETWORK_IDS,
          ]),
        ),
      );
    const evmCandidates = await tx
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
          eq(evmTradeExecution.userId, params.referredUserId),
          inArray(evmTradeExecution.network, [
            ...PRODUCTION_REWARD_NETWORK_IDS,
          ]),
        ),
      );

    const attributedAtMs = toTimestampMs(attr.attributedAt) ?? 0;
    const postAttrSol = solCandidates.filter((s) => {
      const ms = toTimestampMs(s.confirmedAt);
      return ms !== null && ms >= attributedAtMs;
    });
    const postAttrEvm = evmCandidates.filter((e) => {
      const ms = toTimestampMs(e.confirmedAt);
      return ms !== null && ms >= attributedAtMs;
    });
    const userEval = computeLeaderboardRankings({
      users: [referredUser],
      solanaCandidates: postAttrSol,
      evmCandidates: postAttrEvm,
      filters: {
        page: 1,
        limit: 50,
        network: "all",
        product: "all",
        window: "all",
        includeFlagged: false,
      },
      viewerUserId: params.referredUserId,
    });
    if (userEval.viewer?.reviewStatus === "flagged_for_review") {
      return;
    }

    // 4. Lock ledger row, deduplicate executionKey, and update atomically in the same transaction.
    const existingRows = await tx
      .select()
      .from(referralRewardLedger)
      .where(eq(referralRewardLedger.referredUserId, params.referredUserId))
      .for("update");
    const existing = existingRows[0];

    if (
      existing &&
      (existing.rewardStatus === "paid" || existing.rewardStatus === "rejected")
    ) {
      return;
    }

    const { meta, countedExecutionKeys } = parseCountedExecutionKeys(
      existing?.auditMetadata,
    );
    if (countedExecutionKeys.includes(executionKey)) {
      return;
    }

    const nextCountedKeys = [...countedExecutionKeys, executionKey];
    const prevVolScaled = existing
      ? parseNumericToScaledBigInt(existing.qualifyingVolumeUsd)
      : BigInt(0);
    const nextVolScaled = prevVolScaled + params.tradeUsdScaled;
    const nextRewardScaled = computeReferralRewardScaled(nextVolScaled);
    if (nextRewardScaled <= BigInt(0)) return;

    const nextVolStr = formatScaledUsd(nextVolScaled);
    const nextRewardStr = formatScaledUsd(nextRewardScaled);
    const nextAuditMetadata = JSON.stringify({
      ...meta,
      source: "unified_trade_accrual",
      rateBps: 5,
      maxRewardUsd: REFERRAL_MAX_REWARD_USD,
      countedExecutionKeys: nextCountedKeys,
    });

    if (!existing) {
      const inserted = await tx
        .insert(referralRewardLedger)
        .values({
          id: `refrew_${randomUUID()}`,
          idempotencyKey: `ref_qual:${params.referredUserId}`,
          attributionId: attr.id,
          referrerUserId: attr.referrerUserId,
          referredUserId: params.referredUserId,
          qualifyingVolumeUsd: nextVolStr,
          thresholdUsd: REFERRAL_THRESHOLD_USD,
          economicsStatus: "configured",
          rewardStatus: "approved",
          rewardAssetSymbol: "USDC",
          rewardAmount: nextRewardStr,
          qualifiedAt: params.confirmedAt,
          auditMetadata: nextAuditMetadata,
        })
        .onConflictDoNothing()
        .returning({ id: referralRewardLedger.id });

      if (inserted.length > 0) {
        return;
      }

      const lockedExistingRows = await tx
        .select()
        .from(referralRewardLedger)
        .where(eq(referralRewardLedger.referredUserId, params.referredUserId))
        .for("update");
      const lockedExisting = lockedExistingRows[0];
      if (
        !lockedExisting ||
        lockedExisting.rewardStatus === "paid" ||
        lockedExisting.rewardStatus === "rejected"
      ) {
        return;
      }
      const mergedParsed = parseCountedExecutionKeys(
        lockedExisting.auditMetadata,
      );
      if (mergedParsed.countedExecutionKeys.includes(executionKey)) {
        return;
      }
      const mergedVolScaled =
        parseNumericToScaledBigInt(lockedExisting.qualifyingVolumeUsd) +
        params.tradeUsdScaled;
      const mergedRewardScaled = computeReferralRewardScaled(mergedVolScaled);
      if (mergedRewardScaled <= BigInt(0)) return;
      await tx
        .update(referralRewardLedger)
        .set({
          qualifyingVolumeUsd: formatScaledUsd(mergedVolScaled),
          economicsStatus: "configured",
          rewardStatus: "approved",
          rewardAssetSymbol: "USDC",
          rewardAmount: formatScaledUsd(mergedRewardScaled),
          auditMetadata: JSON.stringify({
            ...mergedParsed.meta,
            source: "unified_trade_accrual",
            rateBps: 5,
            maxRewardUsd: REFERRAL_MAX_REWARD_USD,
            countedExecutionKeys: [
              ...mergedParsed.countedExecutionKeys,
              executionKey,
            ],
          }),
        })
        .where(eq(referralRewardLedger.id, lockedExisting.id));
      return;
    }

    await tx
      .update(referralRewardLedger)
      .set({
        qualifyingVolumeUsd: nextVolStr,
        economicsStatus: "configured",
        rewardStatus: "approved",
        rewardAssetSymbol: "USDC",
        rewardAmount: nextRewardStr,
        auditMetadata: nextAuditMetadata,
      })
      .where(eq(referralRewardLedger.id, existing.id));
  };

  if (executor) {
    await runAccrual(executor);
    return;
  }

  const db = getDb();
  if (typeof (db as { transaction?: unknown }).transaction === "function") {
    await db.transaction(async (tx) => {
      await runAccrual(tx);
    });
    return;
  }

  await runAccrual(db);
}
