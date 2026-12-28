import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import {
  evmTradeExecution,
  platformFeeLedger,
  solanaTradeExecution,
  user,
} from "@/lib/db/schema";
import { formatScaledUsd } from "@/lib/services/fee-ledger";
import {
  normalizeVerifiedEvmExecution,
  normalizeVerifiedSolanaExecution,
} from "@/lib/services/financial-aggregates";

const USD_SCALE = BigInt(100_000_000); // 1e8
const RAPID_ROUND_TRIP_MS = 5 * 60 * 1000; // 5 minutes
const HIGH_FREQ_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const HIGH_FREQ_MIN_TRADES = 10;
const ABNORMAL_SPIKE_MULTIPLIER = BigInt(10);

export type LeaderboardNetwork = "all" | "solana" | "robinhood";
export type LeaderboardProduct = "all" | "spot" | "trench";
export type LeaderboardWindow = "24h" | "7d" | "30d" | "all";

export type ExclusionReasonCode =
  | "unsupported_product_category"
  | "unconfirmed_execution"
  | "failed_or_reversed_execution"
  | "unreconciled_execution"
  | "missing_or_unreconciled_fee_ledger"
  | "duplicate_execution"
  | "unavailable_usd_valuation"
  | "outside_time_window"
  | "account_restricted_or_suspended";

export type SuspiciousFlagCode =
  | "self_trade_creator_token"
  | "rapid_round_trip_wash"
  | "high_frequency_repeat_pattern"
  | "abnormal_volume_spike";

export interface SuspiciousFlag {
  code: SuspiciousFlagCode;
  severity: "low" | "medium" | "high";
  detail: string;
  tradeIds: string[];
}

export interface CompetitionDefinition {
  id: string;
  name: string;
  description: string;
  network: LeaderboardNetwork;
  product: LeaderboardProduct;
  window: LeaderboardWindow;
  minQualifyingTrades: number;
  economicsStatus: "not_configured";
  entryFee: null;
  rewardPool: null;
}

export const HAFNIR_COMPETITIONS: readonly CompetitionDefinition[] = [
  {
    id: "hafnir-all-markets",
    name: "HAFNIR All-Markets Volume Ranking",
    description:
      "Cross-chain qualifying Spot and Trench volume across Solana and Robinhood Chain.",
    network: "all",
    product: "all",
    window: "30d",
    minQualifyingTrades: 1,
    economicsStatus: "not_configured",
    entryFee: null,
    rewardPool: null,
  },
  {
    id: "hafnir-spots-open",
    name: "HAFNIR Spots Ranking",
    description:
      "Qualifying Spot trading volume across supported chains.",
    network: "all",
    product: "spot",
    window: "30d",
    minQualifyingTrades: 1,
    economicsStatus: "not_configured",
    entryFee: null,
    rewardPool: null,
  },
  {
    id: "hafnir-trenches-open",
    name: "HAFNIR Trenches Ranking",
    description:
      "Qualifying Trench trading volume across supported chains.",
    network: "all",
    product: "trench",
    window: "30d",
    minQualifyingTrades: 1,
    economicsStatus: "not_configured",
    entryFee: null,
    rewardPool: null,
  },
  {
    id: "hafnir-solana-open",
    name: "HAFNIR Solana Ranking",
    description:
      "Qualifying Spot and Trench trading volume on Solana.",
    network: "solana",
    product: "all",
    window: "30d",
    minQualifyingTrades: 1,
    economicsStatus: "not_configured",
    entryFee: null,
    rewardPool: null,
  },
  {
    id: "hafnir-robinhood-open",
    name: "HAFNIR Robinhood Chain Ranking",
    description:
      "Qualifying Spot and Trench trading volume on Robinhood Chain.",
    network: "robinhood",
    product: "all",
    window: "30d",
    minQualifyingTrades: 1,
    economicsStatus: "not_configured",
    entryFee: null,
    rewardPool: null,
  },
] as const;

export const leaderboardQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  network: z.enum(["all", "solana", "robinhood"]).default("all"),
  product: z.enum(["all", "spot", "trench"]).default("all"),
  window: z.enum(["24h", "7d", "30d", "all"]).default("all"),
  includeFlagged: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
});

export type LeaderboardQuery = z.infer<typeof leaderboardQuerySchema>;

export interface LeaderboardUserRecord {
  id: string;
  name: string;
  username: string | null;
  image: string | null;
  isPublicProfile: boolean;
  accountStatus: string;
  canTrade: boolean;
}

export interface LeaderboardSolanaCandidate {
  id: string;
  userId: string;
  idempotencyKey?: string;
  productCategory: string;
  direction: string;
  tokenMint: string;
  txSignature: string | null;
  executionStatus: string;
  confirmationStatus: string;
  reconciliationStatus: string;
  onChainFeeDelta: string | null;
  usdValuationStatus: string;
  tradeUsdAmount: string | null;
  confirmedAt: Date | string | null;
  createdAt: Date | string;
  ledgerReconciliationStatus: string | null;
  ledgerFeeAmountRaw: string | null;
  ledgerFeeUsdAmount: string | null;
  ledgerUsdValuationStatus: string | null;
  ledgerAuditMetadata: string | Record<string, unknown> | null;
  ledgerCreatorUserId?: string | null;
}

export interface LeaderboardEvmCandidate {
  id: string;
  userId: string;
  idempotencyKey?: string;
  productCategory: string;
  direction: string;
  tokenAddress: string;
  txHash: string | null;
  actualInputAmount: string | null;
  actualOutputAmount: string | null;
  onChainFeeEth: string | null;
  executionStatus: string;
  confirmationStatus: string;
  reconciliationStatus: string;
  usdValuationStatus: string;
  tradeUsdAmount: string | null;
  confirmedAt: Date | string | null;
  createdAt: Date | string;
  ledgerReconciliationStatus: string | null;
  ledgerFeeAmountRaw: string | null;
  ledgerFeeUsdAmount: string | null;
  ledgerUsdValuationStatus: string | null;
  ledgerCreatorUserId?: string | null;
}

export interface QualifyingTrade {
  tradeId: string;
  userId: string;
  network: "solana" | "robinhood";
  productCategory: "spot" | "trench";
  direction: "buy" | "sell";
  tokenAddress: string;
  txReference: string;
  tradeUsdScaled: bigint;
  tradeUsdAmount: string;
  confirmedAtMs: number;
  confirmedAtIso: string;
  creatorUserId: string | null;
}

export interface ExcludedRecordSummary {
  tradeId: string;
  network: "solana" | "robinhood";
  reason: ExclusionReasonCode;
}

export interface LeaderboardEntry {
  rank: number;
  traderLabel: string;
  username: string | null;
  avatarUrl: string | null;
  isCurrentUser: boolean;
  eligibilityStatus: "eligible" | "ineligible";
  ineligibleReason: string | null;
  reviewStatus: "clean" | "flagged_for_review";
  suspiciousFlagsCount: number;
  qualifyingVolumeUsd: string;
  qualifyingTradesCount: number;
  buyCount: number;
  sellCount: number;
  unvaluedConfirmedTradesCount: number;
  lastConfirmedAt: string | null;
}

export interface UserEligibilityDetail {
  eligibilityStatus: "eligible" | "ineligible";
  ineligibleReason: string | null;
  reviewStatus: "clean" | "flagged_for_review";
  suspiciousFlags: SuspiciousFlag[];
  qualifyingVolumeUsd: string;
  qualifyingTradesCount: number;
  unvaluedConfirmedTradesCount: number;
  excludedCount: number;
  exclusionReasons: Partial<Record<ExclusionReasonCode, number>>;
  rank: number | null;
}

export interface LeaderboardResponse {
  items: LeaderboardEntry[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
  filters: LeaderboardQuery;
  competition: CompetitionDefinition | null;
  viewer: UserEligibilityDetail | null;
  generatedAt: string;
}

function parseNumericToScaledBigInt(val: string | null | undefined): bigint {
  if (!val) return BigInt(0);
  const trimmed = val.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return BigInt(0);
  const [whole, frac = ""] = trimmed.split(".");
  const paddedFrac = frac.padEnd(8, "0").slice(0, 8);
  return BigInt(whole) * USD_SCALE + BigInt(paddedFrac);
}

function toMs(val: Date | string | null | undefined): number | null {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  const t = d.getTime();
  return Number.isNaN(t) ? null : t;
}

export function getWindowStartMs(
  window: LeaderboardWindow,
  nowMs: number = Date.now(),
): number | null {
  if (window === "all") return null;
  if (window === "24h") return nowMs - 24 * 60 * 60 * 1000;
  if (window === "7d") return nowMs - 7 * 24 * 60 * 60 * 1000;
  return nowMs - 30 * 24 * 60 * 60 * 1000;
}

function classifyExclusionReason(row: {
  productCategory: string;
  executionStatus: string;
  confirmationStatus: string;
  reconciliationStatus: string;
  ledgerReconciliationStatus: string | null;
}): ExclusionReasonCode {
  if (row.productCategory !== "spot" && row.productCategory !== "trench") {
    return "unsupported_product_category";
  }
  if (
    row.executionStatus === "failed" ||
    row.executionStatus === "reversed" ||
    row.executionStatus === "cancelled" ||
    row.confirmationStatus === "failed" ||
    row.reconciliationStatus === "reversed" ||
    row.reconciliationStatus === "failed"
  ) {
    return "failed_or_reversed_execution";
  }
  if (
    row.executionStatus !== "confirmed" ||
    row.confirmationStatus !== "confirmed"
  ) {
    return "unconfirmed_execution";
  }
  if (row.reconciliationStatus !== "reconciled") {
    return "unreconciled_execution";
  }
  if (row.ledgerReconciliationStatus !== "reconciled") {
    return "missing_or_unreconciled_fee_ledger";
  }
  return "unreconciled_execution";
}

/**
 * Deterministic anti-abuse / wash-trading detector.
 * Flags suspicious patterns for human review without auto-banning or fabricating zero volume.
 */
export function detectSuspiciousPatternsForUser(
  userId: string,
  trades: QualifyingTrade[],
): SuspiciousFlag[] {
  if (trades.length === 0) return [];
  const flags: SuspiciousFlag[] = [];

  // 1. Self-trading own launched token
  const selfTrades = trades.filter(
    (t) => t.creatorUserId !== null && t.creatorUserId === userId,
  );
  if (selfTrades.length > 0) {
    flags.push({
      code: "self_trade_creator_token",
      severity: "high",
      detail: `${selfTrades.length} confirmed trade(s) executed on a token attributed to the same user as creator.`,
      tradeIds: selfTrades.map((t) => t.tradeId),
    });
  }

  // Group trades by (network, normalized tokenAddress)
  const byToken = new Map<string, QualifyingTrade[]>();
  for (const t of trades) {
    const addr =
      t.network === "robinhood" ? t.tokenAddress.toLowerCase() : t.tokenAddress;
    const key = `${t.network}:${addr}`;
    const list = byToken.get(key) ?? [];
    list.push(t);
    byToken.set(key, list);
  }

  // 2. Rapid round-trip wash trading (opposite sides within 5m and +/-15% notional)
  const roundTripTradeIds = new Set<string>();
  for (const tokenTrades of byToken.values()) {
    const sorted = [...tokenTrades].sort(
      (a, b) => a.confirmedAtMs - b.confirmedAtMs,
    );
    for (let i = 0; i < sorted.length; i += 1) {
      const a = sorted[i];
      for (let j = i + 1; j < sorted.length; j += 1) {
        const b = sorted[j];
        if (b.confirmedAtMs - a.confirmedAtMs > RAPID_ROUND_TRIP_MS) break;
        if (a.direction === b.direction) continue;
        const maxAmt =
          a.tradeUsdScaled >= b.tradeUsdScaled
            ? a.tradeUsdScaled
            : b.tradeUsdScaled;
        const diff =
          a.tradeUsdScaled >= b.tradeUsdScaled
            ? a.tradeUsdScaled - b.tradeUsdScaled
            : b.tradeUsdScaled - a.tradeUsdScaled;
        if (maxAmt > BigInt(0) && diff * BigInt(100) <= maxAmt * BigInt(15)) {
          roundTripTradeIds.add(a.tradeId);
          roundTripTradeIds.add(b.tradeId);
        }
      }
    }
  }
  if (roundTripTradeIds.size > 0) {
    flags.push({
      code: "rapid_round_trip_wash",
      severity: "high",
      detail:
        "Opposite-side trades on the same token within 5 minutes at near-identical notional.",
      tradeIds: Array.from(roundTripTradeIds),
    });
  }

  // 3. High-frequency repeat pattern (>= 10 trades on same token within 10 minutes)
  const highFreqIds = new Set<string>();
  for (const tokenTrades of byToken.values()) {
    if (tokenTrades.length < HIGH_FREQ_MIN_TRADES) continue;
    const sorted = [...tokenTrades].sort(
      (a, b) => a.confirmedAtMs - b.confirmedAtMs,
    );
    let left = 0;
    for (let right = 0; right < sorted.length; right += 1) {
      while (
        sorted[right].confirmedAtMs - sorted[left].confirmedAtMs >
        HIGH_FREQ_WINDOW_MS
      ) {
        left += 1;
      }
      if (right - left + 1 >= HIGH_FREQ_MIN_TRADES) {
        for (let k = left; k <= right; k += 1) {
          highFreqIds.add(sorted[k].tradeId);
        }
      }
    }
  }
  if (highFreqIds.size > 0) {
    flags.push({
      code: "high_frequency_repeat_pattern",
      severity: "medium",
      detail: `${HIGH_FREQ_MIN_TRADES}+ confirmed trades on the same token within a 10-minute window.`,
      tradeIds: Array.from(highFreqIds),
    });
  }

  // 4. Abnormal volume spike (>= 10x user median when >= 5 trades)
  if (trades.length >= 5) {
    const sortedAmts = [...trades]
      .map((t) => t.tradeUsdScaled)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const median = sortedAmts[Math.floor(sortedAmts.length / 2)];
    if (median > BigInt(0)) {
      const spikeTrades = trades.filter(
        (t) => t.tradeUsdScaled >= median * ABNORMAL_SPIKE_MULTIPLIER,
      );
      if (spikeTrades.length > 0) {
        flags.push({
          code: "abnormal_volume_spike",
          severity: "low",
          detail:
            "One or more trades exceed 10x the trader's median execution notional.",
          tradeIds: spikeTrades.map((t) => t.tradeId),
        });
      }
    }
  }

  return flags;
}

/**
 * Pure deterministic leaderboard and eligibility computation engine.
 */
export function computeLeaderboardRankings(params: {
  users: LeaderboardUserRecord[];
  solanaCandidates: LeaderboardSolanaCandidate[];
  evmCandidates: LeaderboardEvmCandidate[];
  filters: LeaderboardQuery;
  competition?: CompetitionDefinition | null;
  viewerUserId?: string | null;
  nowMs?: number;
}): LeaderboardResponse {
  const nowMs = params.nowMs ?? Date.now();
  const windowStartMs = getWindowStartMs(params.filters.window, nowMs);
  const minQualifyingTrades = params.competition?.minQualifyingTrades ?? 1;

  const userMap = new Map<string, LeaderboardUserRecord>();
  for (const u of params.users) {
    userMap.set(u.id, u);
  }

  const seenIds = new Set<string>();
  const seenTxRefs = new Set<string>();
  const seenIdempotencyKeys = new Set<string>();

  const qualifyingByUser = new Map<string, QualifyingTrade[]>();
  const unvaluedCountByUser = new Map<string, number>();
  const exclusionsByUser = new Map<
    string,
    Partial<Record<ExclusionReasonCode, number>>
  >();

  const recordExclusion = (userId: string, reason: ExclusionReasonCode) => {
    const map = exclusionsByUser.get(userId) ?? {};
    map[reason] = (map[reason] ?? 0) + 1;
    exclusionsByUser.set(userId, map);
  };

  if (params.filters.network === "all" || params.filters.network === "solana") {
    for (const row of params.solanaCandidates) {
      if (
        params.filters.product !== "all" &&
        row.productCategory !== params.filters.product
      ) {
        continue;
      }

      if (row.productCategory !== "spot" && row.productCategory !== "trench") {
        recordExclusion(row.userId, "unsupported_product_category");
        continue;
      }

      const norm = normalizeVerifiedSolanaExecution(row);
      if (!norm) {
        recordExclusion(row.userId, classifyExclusionReason(row));
        continue;
      }

      const idKey = `solana:${norm.tradeId}`;
      const txKey = `solana:${norm.txReference}`;
      const idemKey = row.idempotencyKey
        ? `solana:${row.idempotencyKey}`
        : null;
      if (
        seenIds.has(idKey) ||
        seenTxRefs.has(txKey) ||
        (idemKey && seenIdempotencyKeys.has(idemKey))
      ) {
        recordExclusion(row.userId, "duplicate_execution");
        continue;
      }
      seenIds.add(idKey);
      seenTxRefs.add(txKey);
      if (idemKey) seenIdempotencyKeys.add(idemKey);

      const confirmedAtMs = toMs(norm.confirmedAt);
      if (confirmedAtMs === null) {
        recordExclusion(row.userId, "unconfirmed_execution");
        continue;
      }
      if (windowStartMs !== null && confirmedAtMs < windowStartMs) {
        recordExclusion(row.userId, "outside_time_window");
        continue;
      }

      if (norm.tradeUsdAmount === null) {
        unvaluedCountByUser.set(
          row.userId,
          (unvaluedCountByUser.get(row.userId) ?? 0) + 1,
        );
        recordExclusion(row.userId, "unavailable_usd_valuation");
        continue;
      }

      const scaled = parseNumericToScaledBigInt(norm.tradeUsdAmount);
      if (scaled <= BigInt(0)) {
        recordExclusion(row.userId, "unavailable_usd_valuation");
        continue;
      }

      const list = qualifyingByUser.get(row.userId) ?? [];
      list.push({
        tradeId: norm.tradeId,
        userId: row.userId,
        network: "solana",
        productCategory: row.productCategory as "spot" | "trench",
        direction: norm.direction,
        tokenAddress: norm.tokenAddress,
        txReference: norm.txReference,
        tradeUsdScaled: scaled,
        tradeUsdAmount: norm.tradeUsdAmount,
        confirmedAtMs,
        confirmedAtIso: norm.confirmedAt,
        creatorUserId: row.ledgerCreatorUserId ?? null,
      });
      qualifyingByUser.set(row.userId, list);
    }
  }

  if (
    params.filters.network === "all" ||
    params.filters.network === "robinhood"
  ) {
    for (const row of params.evmCandidates) {
      if (
        params.filters.product !== "all" &&
        row.productCategory !== params.filters.product
      ) {
        continue;
      }

      if (row.productCategory !== "spot" && row.productCategory !== "trench") {
        recordExclusion(row.userId, "unsupported_product_category");
        continue;
      }

      const norm = normalizeVerifiedEvmExecution(row);
      if (!norm) {
        recordExclusion(row.userId, classifyExclusionReason(row));
        continue;
      }

      const idKey = `robinhood:${norm.tradeId}`;
      const txKey = `robinhood:${norm.txReference.toLowerCase()}`;
      const idemKey = row.idempotencyKey
        ? `robinhood:${row.idempotencyKey}`
        : null;
      if (
        seenIds.has(idKey) ||
        seenTxRefs.has(txKey) ||
        (idemKey && seenIdempotencyKeys.has(idemKey))
      ) {
        recordExclusion(row.userId, "duplicate_execution");
        continue;
      }
      seenIds.add(idKey);
      seenTxRefs.add(txKey);
      if (idemKey) seenIdempotencyKeys.add(idemKey);

      const confirmedAtMs = toMs(norm.confirmedAt);
      if (confirmedAtMs === null) {
        recordExclusion(row.userId, "unconfirmed_execution");
        continue;
      }
      if (windowStartMs !== null && confirmedAtMs < windowStartMs) {
        recordExclusion(row.userId, "outside_time_window");
        continue;
      }

      if (norm.tradeUsdAmount === null) {
        unvaluedCountByUser.set(
          row.userId,
          (unvaluedCountByUser.get(row.userId) ?? 0) + 1,
        );
        recordExclusion(row.userId, "unavailable_usd_valuation");
        continue;
      }

      const scaled = parseNumericToScaledBigInt(norm.tradeUsdAmount);
      if (scaled <= BigInt(0)) {
        recordExclusion(row.userId, "unavailable_usd_valuation");
        continue;
      }

      const list = qualifyingByUser.get(row.userId) ?? [];
      list.push({
        tradeId: norm.tradeId,
        userId: row.userId,
        network: "robinhood",
        productCategory: row.productCategory as "spot" | "trench",
        direction: norm.direction,
        tokenAddress: norm.tokenAddress,
        txReference: norm.txReference,
        tradeUsdScaled: scaled,
        tradeUsdAmount: norm.tradeUsdAmount,
        confirmedAtMs,
        confirmedAtIso: norm.confirmedAt,
        creatorUserId: row.ledgerCreatorUserId ?? null,
      });
      qualifyingByUser.set(row.userId, list);
    }
  }

  interface RankedCandidate {
    userId: string;
    volumeScaled: bigint;
    tradesCount: number;
    buyCount: number;
    sellCount: number;
    lastConfirmedAtMs: number;
    lastConfirmedAtIso: string;
    flags: SuspiciousFlag[];
    entry: LeaderboardEntry;
  }

  const rankedCandidates: RankedCandidate[] = [];
  const viewerDetailsMap = new Map<string, UserEligibilityDetail>();

  const allUserIds = new Set<string>([
    ...userMap.keys(),
    ...qualifyingByUser.keys(),
    ...exclusionsByUser.keys(),
  ]);

  for (const uid of allUserIds) {
    const u = userMap.get(uid);
    const trades = qualifyingByUser.get(uid) ?? [];
    const unvaluedCount = unvaluedCountByUser.get(uid) ?? 0;
    const exclusions = exclusionsByUser.get(uid) ?? {};
    const flags = detectSuspiciousPatternsForUser(uid, trades);
    const reviewStatus: "clean" | "flagged_for_review" =
      flags.length > 0 ? "flagged_for_review" : "clean";

    let volumeScaled = BigInt(0);
    let buyCount = 0;
    let sellCount = 0;
    let lastMs = 0;
    let lastIso = "";
    for (const t of trades) {
      volumeScaled += t.tradeUsdScaled;
      if (t.direction === "buy") buyCount += 1;
      else sellCount += 1;
      if (t.confirmedAtMs >= lastMs) {
        lastMs = t.confirmedAtMs;
        lastIso = t.confirmedAtIso;
      }
    }

    const accountEligible =
      Boolean(u) && u?.accountStatus === "active" && u?.canTrade === true;
    let eligibilityStatus: "eligible" | "ineligible" = "eligible";
    let ineligibleReason: string | null = null;

    if (!accountEligible) {
      eligibilityStatus = "ineligible";
      ineligibleReason = "Account is restricted, suspended, or cannot trade.";
      if (trades.length > 0) {
        exclusions.account_restricted_or_suspended =
          (exclusions.account_restricted_or_suspended ?? 0) + trades.length;
      }
    } else if (trades.length < minQualifyingTrades) {
      eligibilityStatus = "ineligible";
      ineligibleReason = `Requires at least ${minQualifyingTrades} qualifying valued trade(s).`;
    }

    const excludedCount = Object.values(exclusions).reduce(
      (acc, n) => acc + (n ?? 0),
      0,
    );

    viewerDetailsMap.set(uid, {
      eligibilityStatus,
      ineligibleReason,
      reviewStatus,
      suspiciousFlags: flags,
      qualifyingVolumeUsd: formatScaledUsd(volumeScaled),
      qualifyingTradesCount: trades.length,
      unvaluedConfirmedTradesCount: unvaluedCount,
      excludedCount,
      exclusionReasons: exclusions,
      rank: null,
    });

    if (eligibilityStatus !== "eligible") continue;
    if (!params.filters.includeFlagged && reviewStatus === "flagged_for_review") {
      continue;
    }

    const isCurrentUser = Boolean(
      params.viewerUserId && params.viewerUserId === uid,
    );
    const showPublicIdentity = Boolean(u?.isPublicProfile) || isCurrentUser;

    rankedCandidates.push({
      userId: uid,
      volumeScaled,
      tradesCount: trades.length,
      buyCount,
      sellCount,
      lastConfirmedAtMs: lastMs,
      lastConfirmedAtIso: lastIso,
      flags,
      entry: {
        rank: 0,
        traderLabel: showPublicIdentity
          ? u?.username || u?.name || `Trader #${uid.slice(-4)}`
          : `Trader #${uid.slice(-4)}`,
        username: showPublicIdentity ? (u?.username ?? null) : null,
        avatarUrl: showPublicIdentity ? (u?.image ?? null) : null,
        isCurrentUser,
        eligibilityStatus: "eligible",
        ineligibleReason: null,
        reviewStatus,
        suspiciousFlagsCount: flags.length,
        qualifyingVolumeUsd: formatScaledUsd(volumeScaled),
        qualifyingTradesCount: trades.length,
        buyCount,
        sellCount,
        unvaluedConfirmedTradesCount: unvaluedCount,
        lastConfirmedAt: lastIso || null,
      },
    });
  }

  // Deterministic ranking sort
  rankedCandidates.sort((a, b) => {
    if (a.volumeScaled !== b.volumeScaled) {
      return a.volumeScaled > b.volumeScaled ? -1 : 1;
    }
    if (a.tradesCount !== b.tradesCount) {
      return b.tradesCount - a.tradesCount;
    }
    if (a.lastConfirmedAtMs !== b.lastConfirmedAtMs) {
      return a.lastConfirmedAtMs - b.lastConfirmedAtMs;
    }
    return a.userId.localeCompare(b.userId);
  });

  rankedCandidates.forEach((c, idx) => {
    const rank = idx + 1;
    c.entry.rank = rank;
    const vd = viewerDetailsMap.get(c.userId);
    if (vd) vd.rank = rank;
  });

  const total = rankedCandidates.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / params.filters.limit);
  const offset = (params.filters.page - 1) * params.filters.limit;
  const pageItems = rankedCandidates
    .slice(offset, offset + params.filters.limit)
    .map((c) => c.entry);

  const viewer = params.viewerUserId
    ? (viewerDetailsMap.get(params.viewerUserId) ?? {
        eligibilityStatus: "ineligible",
        ineligibleReason: `Requires at least ${minQualifyingTrades} qualifying valued trade(s).`,
        reviewStatus: "clean",
        suspiciousFlags: [],
        qualifyingVolumeUsd: "0.00000000",
        qualifyingTradesCount: 0,
        unvaluedConfirmedTradesCount: 0,
        excludedCount: 0,
        exclusionReasons: {},
        rank: null,
      })
    : null;

  return {
    items: pageItems,
    pagination: {
      page: params.filters.page,
      limit: params.filters.limit,
      total,
      totalPages,
      hasMore: offset + pageItems.length < total,
    },
    filters: params.filters,
    competition: params.competition ?? null,
    viewer,
    generatedAt: new Date(nowMs).toISOString(),
  };
}

export function getCompetitionById(
  competitionId: string,
): CompetitionDefinition | null {
  return HAFNIR_COMPETITIONS.find((c) => c.id === competitionId) ?? null;
}

/**
 * Queries authoritative user, execution, and fee-ledger records and computes
 * deterministic leaderboard or competition rankings.
 */
export async function getLeaderboardData(params: {
  filters: LeaderboardQuery;
  competition?: CompetitionDefinition | null;
  viewerUserId?: string | null;
}): Promise<LeaderboardResponse> {
  const db = getDb();
  const effectiveFilters: LeaderboardQuery = params.competition
    ? {
        ...params.filters,
        network: params.competition.network,
        product: params.competition.product,
        window: params.competition.window,
      }
    : params.filters;

  const [users, solRows, evmRows] = await Promise.all([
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
      .from(user),
    effectiveFilters.network === "all" || effectiveFilters.network === "solana"
      ? db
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
          .where(eq(solanaTradeExecution.network, "solana"))
      : Promise.resolve([]),
    effectiveFilters.network === "all" ||
    effectiveFilters.network === "robinhood"
      ? db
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
          .where(eq(evmTradeExecution.network, "robinhood"))
      : Promise.resolve([]),
  ]);

  return computeLeaderboardRankings({
    users,
    solanaCandidates: solRows,
    evmCandidates: evmRows,
    filters: effectiveFilters,
    competition: params.competition ?? null,
    viewerUserId: params.viewerUserId ?? null,
  });
}

/**
 * Returns only the authenticated user's own qualifying volume, eligibility status,
 * suspicious-activity review flags, and transparent exclusion breakdown.
 */
export async function getViewerEligibilityForUser(params: {
  userId: string;
  filters: LeaderboardQuery;
  competition?: CompetitionDefinition | null;
}): Promise<UserEligibilityDetail> {
  const res = await getLeaderboardData({
    filters: params.filters,
    competition: params.competition,
    viewerUserId: params.userId,
  });
  return res.viewer!;
}
