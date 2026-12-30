import { randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import {
  evmTradeExecution,
  platformFeeLedger,
  referralAttribution,
  referralCode,
  solanaTradeExecution,
  tradeRewardLedger,
  user,
} from "@/lib/db/schema";
import { formatScaledUsd } from "@/lib/services/fee-ledger";
import { PRODUCTION_REWARD_NETWORK_IDS } from "@/lib/networks/registry";

const USD_SCALE = BigInt(100_000_000); // 1e8
export const REFERRAL_FEE_SHARE_BPS = BigInt(500); // 5% of HAFNIR's actual trade fee
export const REFERRAL_RATE_PCT = "5%";
export const REFERRAL_WITHDRAWAL_THRESHOLD_USD = "5.00";
export const NEW_USER_ATTRIBUTION_WINDOW_MS = 60 * 60 * 1000; // 1 hour from registration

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
  | "pending"
  | "available"
  | "held_review"
  | "rejected";

export interface ReferredUserProgressItem {
  referralId: string;
  referredLabel: string;
  attributedAt: string;
  tradesCount: number;
  qualificationStatus: QualificationStatus;
  rewardStatus: ReferralRewardStatus;
  economicsStatus: "configured";
  rewardAssetSymbol: string | null;
  rewardAmount: string | null;
  pendingRewardAmount: string | null;
  heldRewardAmount: string | null;
  lastRewardAt: string | null;
}

export interface ReferralOverviewResponse {
  referralCode: string;
  referralLink: string;
  withdrawalThresholdUsd: string;
  ratePct: string;
  economicsStatus: "configured";
  summary: {
    totalReferrals: number;
    qualifiedReferrals: number;
    inProgressReferrals: number;
    underReviewReferrals: number;
    ineligibleReferrals: number;
    claimableRewardUsd: string;
    pendingRewardUsd: string;
    heldRewardUsd: string;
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

function toTimestampMs(val: Date | string | null | undefined): number | null {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  const ms = d.getTime();
  return Number.isNaN(ms) ? null : ms;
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
      error:
        "Account registration timestamp is unavailable for referral attribution.",
    };
  }

  const nowMs = params.nowMs ?? Date.now();
  if (nowMs - createdAtMs > NEW_USER_ATTRIBUTION_WINDOW_MS) {
    return {
      ok: false,
      status: 403,
      error:
        "Referral attribution is only permitted for newly registered accounts.",
    };
  }

  const [priorSolana, priorEvm] = await Promise.all([
    db
      .select({ id: solanaTradeExecution.id })
      .from(solanaTradeExecution)
      .where(
        and(
          eq(solanaTradeExecution.userId, params.referredUserId),
          inArray(solanaTradeExecution.network, [
            ...PRODUCTION_REWARD_NETWORK_IDS,
          ]),
        ),
      )
      .limit(1),
    db
      .select({ id: evmTradeExecution.id })
      .from(evmTradeExecution)
      .where(
        and(
          eq(evmTradeExecution.userId, params.referredUserId),
          inArray(evmTradeExecution.network, [
            ...PRODUCTION_REWARD_NETWORK_IDS,
          ]),
        ),
      )
      .limit(1),
  ]);

  if (priorSolana.length > 0 || priorEvm.length > 0) {
    return {
      ok: false,
      status: 403,
      error:
        "Referral attribution is not permitted for accounts with prior trade executions.",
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
 * Loads a referrer's invited traders and aggregates their live Referral Rewards
 * strictly read-only from the unified `trade_reward_ledger` table
 * (`reward_type = 'referrer'`, 5% of HAFNIR's actual trade fee from first trade,
 * no minimum volume and no cap).
 */
async function loadReferrerLedgerData(referrerUserId: string) {
  const db = getDb();

  const [attributions, selfAttribution] = await Promise.all([
    db
      .select()
      .from(referralAttribution)
      .where(eq(referralAttribution.referrerUserId, referrerUserId))
      .orderBy(desc(referralAttribution.attributedAt)),
    db.query.referralAttribution.findFirst({
      where: eq(referralAttribution.referredUserId, referrerUserId),
      columns: { attributedAt: true },
    }),
  ]);

  if (attributions.length === 0) {
    return {
      items: [] as ReferredUserProgressItem[],
      claimableScaled: BigInt(0),
      pendingScaled: BigInt(0),
      heldScaled: BigInt(0),
      selfAttribution,
    };
  }

  const referredIds = attributions.map((a) => a.referredUserId);

  const [referredUsers, rewardRows] = await Promise.all([
    db
      .select({
        id: user.id,
        name: user.name,
        username: user.username,
        isPublicProfile: user.isPublicProfile,
        accountStatus: user.accountStatus,
        canTrade: user.canTrade,
      })
      .from(user)
      .where(inArray(user.id, referredIds)),
    db
      .select({
        id: tradeRewardLedger.id,
        traderUserId: platformFeeLedger.traderUserId,
        status: tradeRewardLedger.status,
        usdValuationStatus: tradeRewardLedger.usdValuationStatus,
        rewardUsdAmount: tradeRewardLedger.rewardUsdAmount,
        feeAssetSymbol: tradeRewardLedger.feeAssetSymbol,
        confirmedAt: tradeRewardLedger.confirmedAt,
      })
      .from(tradeRewardLedger)
      .innerJoin(
        platformFeeLedger,
        eq(tradeRewardLedger.feeLedgerId, platformFeeLedger.id),
      )
      .where(
        and(
          eq(tradeRewardLedger.userId, referrerUserId),
          eq(tradeRewardLedger.rewardType, "referrer"),
        ),
      ),
  ]);

  const userById = new Map(referredUsers.map((u) => [u.id, u]));
  const statsByReferredId = new Map<
    string,
    {
      tradesCount: number;
      availableScaled: bigint;
      pendingScaled: bigint;
      heldScaled: bigint;
      hasPending: boolean;
      hasHeld: boolean;
      hasAvailable: boolean;
      lastAsset: string | null;
      lastRewardAt: Date | null;
    }
  >();

  let claimableScaled = BigInt(0);
  let pendingScaled = BigInt(0);
  let heldScaled = BigInt(0);

  for (const row of rewardRows) {
    if (row.status === "rejected") continue;
    const amt =
      row.usdValuationStatus === "available" && row.rewardUsdAmount
        ? parseNumericToScaledBigInt(row.rewardUsdAmount)
        : BigInt(0);

    let bucket = statsByReferredId.get(row.traderUserId);
    if (!bucket) {
      bucket = {
        tradesCount: 0,
        availableScaled: BigInt(0),
        pendingScaled: BigInt(0),
        heldScaled: BigInt(0),
        hasPending: false,
        hasHeld: false,
        hasAvailable: false,
        lastAsset: null,
        lastRewardAt: null,
      };
      statsByReferredId.set(row.traderUserId, bucket);
    }

    bucket.tradesCount += 1;
    bucket.lastAsset = row.feeAssetSymbol;
    if (!bucket.lastRewardAt || row.confirmedAt > bucket.lastRewardAt) {
      bucket.lastRewardAt = row.confirmedAt;
    }

    if (row.status === "available") {
      bucket.hasAvailable = true;
      bucket.availableScaled += amt;
      claimableScaled += amt;
    } else if (row.status === "pending") {
      bucket.hasPending = true;
      bucket.pendingScaled += amt;
      pendingScaled += amt;
    } else if (row.status === "held_review") {
      bucket.hasHeld = true;
      bucket.heldScaled += amt;
      heldScaled += amt;
    }
  }

  const items: ReferredUserProgressItem[] = attributions.map((attr) => {
    const u = userById.get(attr.referredUserId);
    const referredLabel = u?.isPublicProfile
      ? u.username || u.name || `Trader #${attr.referredUserId.slice(-4)}`
      : `Trader #${attr.referredUserId.slice(-4)}`;

    const stats = statsByReferredId.get(attr.referredUserId);
    const accountRestricted =
      !u || u.accountStatus !== "active" || u.canTrade !== true;

    let qualificationStatus: QualificationStatus = "in_progress";
    let rewardStatus: ReferralRewardStatus = "not_qualified";

    if (attr.status !== "active" || accountRestricted) {
      qualificationStatus = "ineligible";
    } else if (stats?.hasHeld && !stats.hasAvailable) {
      qualificationStatus = "under_review";
      rewardStatus = "held_review";
    } else if (stats && stats.tradesCount > 0) {
      qualificationStatus = "qualified";
      rewardStatus = stats.hasAvailable
        ? "available"
        : stats.hasPending
          ? "pending"
          : "held_review";
    }

    const attributedAtIso =
      attr.attributedAt instanceof Date
        ? attr.attributedAt.toISOString()
        : new Date(attr.attributedAt).toISOString();

    return {
      referralId: attr.id,
      referredLabel,
      attributedAt: attributedAtIso,
      tradesCount: stats?.tradesCount ?? 0,
      qualificationStatus,
      rewardStatus,
      economicsStatus: "configured",
      rewardAssetSymbol: stats?.lastAsset ?? "USDC",
      rewardAmount: stats ? formatScaledUsd(stats.availableScaled) : "0.00000000",
      pendingRewardAmount: stats
        ? formatScaledUsd(stats.pendingScaled)
        : "0.00000000",
      heldRewardAmount: stats
        ? formatScaledUsd(stats.heldScaled)
        : "0.00000000",
      lastRewardAt: stats?.lastRewardAt
        ? stats.lastRewardAt.toISOString()
        : null,
    };
  });

  return {
    items,
    claimableScaled,
    pendingScaled,
    heldScaled,
    selfAttribution,
  };
}

/**
 * Returns the authenticated user's referral code, link, and live Referral Rewards
 * summary read directly from `trade_reward_ledger`.
 */
export async function getReferralOverviewForUser(
  userId: string,
): Promise<ReferralOverviewResponse> {
  const [codeInfo, loaded] = await Promise.all([
    getOrCreateReferralCodeForUser(userId),
    loadReferrerLedgerData(userId),
  ]);

  let qualifiedReferrals = 0;
  let inProgressReferrals = 0;
  let underReviewReferrals = 0;
  let ineligibleReferrals = 0;

  for (const item of loaded.items) {
    if (item.qualificationStatus === "qualified") qualifiedReferrals += 1;
    else if (item.qualificationStatus === "in_progress") inProgressReferrals += 1;
    else if (item.qualificationStatus === "under_review")
      underReviewReferrals += 1;
    else ineligibleReferrals += 1;
  }

  return {
    referralCode: codeInfo.code,
    referralLink: codeInfo.referralLink,
    withdrawalThresholdUsd: REFERRAL_WITHDRAWAL_THRESHOLD_USD,
    ratePct: REFERRAL_RATE_PCT,
    economicsStatus: "configured",
    summary: {
      totalReferrals: loaded.items.length,
      qualifiedReferrals,
      inProgressReferrals,
      underReviewReferrals,
      ineligibleReferrals,
      claimableRewardUsd: formatScaledUsd(loaded.claimableScaled),
      pendingRewardUsd: formatScaledUsd(loaded.pendingScaled),
      heldRewardUsd: formatScaledUsd(loaded.heldScaled),
    },
    referredBy: {
      attributed: Boolean(loaded.selfAttribution),
      attributedAt: loaded.selfAttribution?.attributedAt
        ? loaded.selfAttribution.attributedAt.toISOString()
        : null,
    },
  };
}

/**
 * Returns paginated, privacy-safe invited trader progress and Referral Rewards.
 */
export async function getReferralListForUser(
  userId: string,
  query: ReferralListQuery,
): Promise<ReferralListResponse> {
  const loaded = await loadReferrerLedgerData(userId);

  const filtered = loaded.items.filter((item) => {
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
