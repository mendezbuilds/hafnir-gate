import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, gte, inArray, lte, ne, or } from "drizzle-orm";
import type { Connection } from "@solana/web3.js";
import { getDb, type DbExecutor } from "@/lib/db";
import {
  arenaCampaign,
  arenaPointsLedger,
  campaignPrizeAward,
  campaignPrizeCertificate,
  evmTradeExecution,
  nativeTokenLaunch,
  platformFeeLedger,
  rewardPayoutRequest,
  solanaTradeExecution,
  tradeAttributionSnapshot,
  user,
  walletIdentity,
} from "@/lib/db/schema";
import { PRODUCTION_REWARD_NETWORK_IDS } from "@/lib/networks/registry";
import { formatScaledUsd } from "@/lib/services/fee-ledger";
import {
  computeLeaderboardRankings,
  type SuspiciousFlag,
} from "@/lib/services/leaderboard";
import {
  buildCertificateShareText,
  resolvePrizeCertificateHeading,
} from "@/lib/services/certificates/titles";
import {
  usdScaled8ToUsdcRaw,
  verifySolanaUsdcPayoutOnChain,
} from "@/lib/services/rewards/solana-usdc-verifier";
import {
  formatScaledUsd2,
  maskWalletAddress,
  parseUsdToScaled,
} from "@/lib/services/rewards/types";
import {
  computeCreatorCampaignPrizeForRank,
  computeSeasonEndUtc,
  computeTraderPoolUnlock,
  computeTraderPrizeAmountForRank,
  CREATOR_CAMPAIGN_MIN_DISTINCT_TRADERS,
} from "./config";

export const SEASON_1_CAMPAIGN_ID = "camp_season_1";

export interface SeasonFreezeBlocker {
  source: "solana_trade" | "evm_trade" | "snapshot";
  id: string;
  userId: string;
  network: string;
  confirmedAt: string;
  reason: string;
}

export interface SeasonTraderStanding {
  rank: number;
  userId: string;
  displayName: string;
  username: string | null;
  isPublicProfile: boolean;
  seasonPoints: number;
  eligibleVolumeUsd: string;
  eligibleVolumeUsdScaled: bigint;
  eligibleTradeCount: number;
  flags: SuspiciousFlag[];
  verifiedSolanaWallet: string | null;
  maskedSolanaWallet: string | null;
  projectedPrizeUsd: string;
  projectedPrizeUsdScaled: bigint;
}

export interface SeasonCreatorStanding {
  rank: number | null; // null if < 25 distinct real traders
  qualifies: boolean;
  tokenAddress: string;
  tokenName: string;
  tokenSymbol: string;
  network: string;
  creatorUserId: string;
  creatorDisplayName: string;
  distinctTradersCount: number;
  eligibleTradeCount: number;
  eligibleVolumeUsd: string;
  eligibleVolumeUsdScaled: bigint;
  flags: SuspiciousFlag[];
  verifiedSolanaWallet: string | null;
  maskedSolanaWallet: string | null;
  projectedPrizeUsd: string;
  projectedPrizeUsdScaled: bigint;
}

export interface PrizeCertificateRecord {
  referenceId: string;
  verificationCode: string;
  awardType: "trader_prize" | "creator_campaign";
  title: string;
  subtitle: string | null;
  rank: number;
  tokenName: string | null;
  recipientDisplayName: string;
  amountUsd: string;
  netAmountUsd: string;
  network: "solana";
  maskedDestinationAddress: string;
  txSignature: string;
  issuedAt: string;
  paidAt: string;
  shareText: string;
  verified: true;
}

function safePublicDisplayName(u: {
  id: string;
  username?: string | null;
  name?: string | null;
  isPublicProfile?: boolean;
}): string {
  if (u.isPublicProfile === false) {
    return `Trader #${u.id.slice(-4)}`;
  }
  if (u.username?.trim()) {
    return `@${u.username.trim().replace(/^@/, "")}`;
  }
  const raw = u.name?.trim();
  if (raw && !raw.includes("@")) return raw;
  return `Trader #${u.id.slice(-4)}`;
}

function generatePrizeReferenceId(awardType: "trader_prize" | "creator_campaign"): string {
  const prefix = awardType === "creator_campaign" ? "HAF-S1C" : "HAF-S1T";
  const token = randomBytes(4).toString("hex").toUpperCase();
  const datePart = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  return `${prefix}-${datePart}-${token}`;
}

function generatePrizeVerificationCode(params: {
  referenceId: string;
  awardId: string;
  txSignature: string;
}): string {
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (!secret) {
    throw new Error(
      "BETTER_AUTH_SECRET is not configured. Cannot generate prize certificate verification code.",
    );
  }
  const digest = createHmac("sha256", secret)
    .update(`${params.referenceId}:${params.awardId}:${params.txSignature}`)
    .digest("hex")
    .slice(0, 12)
    .toUpperCase();
  return `HAF-CERT-${digest}`;
}

/**
 * Resolves a user's single authoritative verified Solana wallet from `wallet_identity`.
 * Prefers primary Solana wallet, otherwise most recently verified Solana wallet.
 */
export async function getVerifiedSolanaWalletForUser(
  userId: string,
  executor?: DbExecutor,
): Promise<string | null> {
  const db = executor ?? getDb();
  const rows = await db
    .select({
      address: walletIdentity.address,
      isPrimary: walletIdentity.isPrimary,
      verifiedAt: walletIdentity.verifiedAt,
    })
    .from(walletIdentity)
    .where(
      and(
        eq(walletIdentity.userId, userId),
        eq(walletIdentity.chainFamily, "solana"),
      ),
    )
    .orderBy(desc(walletIdentity.isPrimary), desc(walletIdentity.verifiedAt))
    .limit(1);

  return rows[0]?.address ?? null;
}

/**
 * Pure helper: checks whether a Season 1 start date can be changed.
 * Locked permanently once `now >= startsAt` or campaign is frozen.
 */
export function canUpdateSeasonStartDate(params: {
  currentStartsAt: Date | null;
  currentStatus: string;
  frozenAt: Date | null;
  now?: Date;
}): { allowed: true } | { allowed: false; reason: string } {
  const now = params.now ?? new Date();
  if (params.frozenAt || params.currentStatus === "frozen") {
    return {
      allowed: false,
      reason: "Season 1 is frozen and its start date can no longer be changed.",
    };
  }
  if (params.currentStatus === "not_scheduled" || !params.currentStartsAt) {
    return { allowed: true };
  }
  if (now.getTime() >= params.currentStartsAt.getTime()) {
    return {
      allowed: false,
      reason:
        "Season 1 has already started. The start date cannot be changed once the season begins.",
    };
  }
  return { allowed: true };
}

/**
 * Admin-only update of Season 1 start date (UTC).
 * - Start date must be strictly in the future (`> now`).
 * - Automatically sets `endsAt = startsAt + 2 calendar months` in UTC.
 * - Locks once the season starts (`now >= startsAt`) or is frozen.
 */
export async function updateSeason1StartDate(params: {
  startsAtIso: string;
  now?: Date;
}): Promise<
  | {
      ok: true;
      campaign: {
        id: string;
        status: string;
        startsAt: string;
        endsAt: string;
      };
    }
  | { ok: false; status: number; error: string }
> {
  const nextStart = new Date(params.startsAtIso);
  if (Number.isNaN(nextStart.getTime())) {
    return { ok: false, status: 400, error: "Invalid start date." };
  }

  const now = params.now ?? new Date();
  if (nextStart.getTime() <= now.getTime()) {
    return {
      ok: false,
      status: 400,
      error: "Start date must be in the future (UTC).",
    };
  }

  const db = getDb();
  let existing = await db.query.arenaCampaign.findFirst({
    where: eq(arenaCampaign.id, SEASON_1_CAMPAIGN_ID),
  });
  if (!existing) {
    await db
      .insert(arenaCampaign)
      .values({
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
      })
      .onConflictDoNothing();
    existing = await db.query.arenaCampaign.findFirst({
      where: eq(arenaCampaign.id, SEASON_1_CAMPAIGN_ID),
    });
  }
  if (!existing) {
    return { ok: false, status: 404, error: "Season 1 campaign not found." };
  }

  const lockCheck = canUpdateSeasonStartDate({
    currentStartsAt: existing.startsAt,
    currentStatus: existing.status,
    frozenAt: existing.frozenAt ?? null,
    now,
  });
  if (!lockCheck.allowed) {
    return { ok: false, status: 409, error: lockCheck.reason };
  }

  const nextEnd = computeSeasonEndUtc(nextStart);

  const [updated] = await db
    .update(arenaCampaign)
    .set({
      startsAt: nextStart,
      endsAt: nextEnd,
      status: "upcoming",
    })
    .where(eq(arenaCampaign.id, SEASON_1_CAMPAIGN_ID))
    .returning();

  if (!updated?.startsAt || !updated.endsAt) {
    return { ok: false, status: 500, error: "Failed to persist Season 1 dates." };
  }

  return {
    ok: true,
    campaign: {
      id: updated.id,
      status: updated.status,
      startsAt: updated.startsAt.toISOString(),
      endsAt: updated.endsAt.toISOString(),
    },
  };
}

/**
 * Finds any production trade with `confirmedAt` inside `[startsAt, endsAt]` that is
 * still waiting for reconciliation, USD valuation, or post-trade processing.
 * Season 1 MUST refuse to freeze while any blocker exists.
 */
export async function findSeasonFreezeBlockers(params: {
  startsAt: Date;
  endsAt: Date;
  executor?: DbExecutor;
}): Promise<SeasonFreezeBlocker[]> {
  const db = params.executor ?? getDb();
  const blockers: SeasonFreezeBlocker[] = [];

  const pendingSol = await db
    .select({
      id: solanaTradeExecution.id,
      userId: solanaTradeExecution.userId,
      network: solanaTradeExecution.network,
      confirmedAt: solanaTradeExecution.confirmedAt,
      reconciliationStatus: solanaTradeExecution.reconciliationStatus,
      usdValuationStatus: solanaTradeExecution.usdValuationStatus,
    })
    .from(solanaTradeExecution)
    .where(
      and(
        inArray(solanaTradeExecution.network, [...PRODUCTION_REWARD_NETWORK_IDS]),
        eq(solanaTradeExecution.executionStatus, "confirmed"),
        eq(solanaTradeExecution.confirmationStatus, "confirmed"),
        gte(solanaTradeExecution.confirmedAt, params.startsAt),
        lte(solanaTradeExecution.confirmedAt, params.endsAt),
        or(
          ne(solanaTradeExecution.reconciliationStatus, "reconciled"),
          ne(solanaTradeExecution.usdValuationStatus, "available"),
        ),
      ),
    )
    .limit(100);

  for (const r of pendingSol) {
    if (!r.confirmedAt) continue;
    const reasons: string[] = [];
    if (r.reconciliationStatus !== "reconciled") {
      reasons.push(`reconciliation:${r.reconciliationStatus}`);
    }
    if (r.usdValuationStatus !== "available") {
      reasons.push(`usd_valuation:${r.usdValuationStatus}`);
    }
    blockers.push({
      source: "solana_trade",
      id: r.id,
      userId: r.userId,
      network: r.network,
      confirmedAt: r.confirmedAt.toISOString(),
      reason: reasons.join(", "),
    });
  }

  const pendingEvm = await db
    .select({
      id: evmTradeExecution.id,
      userId: evmTradeExecution.userId,
      network: evmTradeExecution.network,
      confirmedAt: evmTradeExecution.confirmedAt,
      reconciliationStatus: evmTradeExecution.reconciliationStatus,
      usdValuationStatus: evmTradeExecution.usdValuationStatus,
    })
    .from(evmTradeExecution)
    .where(
      and(
        inArray(evmTradeExecution.network, [...PRODUCTION_REWARD_NETWORK_IDS]),
        eq(evmTradeExecution.executionStatus, "confirmed"),
        eq(evmTradeExecution.confirmationStatus, "confirmed"),
        gte(evmTradeExecution.confirmedAt, params.startsAt),
        lte(evmTradeExecution.confirmedAt, params.endsAt),
        or(
          ne(evmTradeExecution.reconciliationStatus, "reconciled"),
          ne(evmTradeExecution.usdValuationStatus, "available"),
        ),
      ),
    )
    .limit(100);

  for (const r of pendingEvm) {
    if (!r.confirmedAt) continue;
    const reasons: string[] = [];
    if (r.reconciliationStatus !== "reconciled") {
      reasons.push(`reconciliation:${r.reconciliationStatus}`);
    }
    if (r.usdValuationStatus !== "available") {
      reasons.push(`usd_valuation:${r.usdValuationStatus}`);
    }
    blockers.push({
      source: "evm_trade",
      id: r.id,
      userId: r.userId,
      network: r.network,
      confirmedAt: r.confirmedAt.toISOString(),
      reason: reasons.join(", "),
    });
  }

  const pendingSnaps = await db
    .select({
      id: tradeAttributionSnapshot.id,
      userId: tradeAttributionSnapshot.userId,
      network: tradeAttributionSnapshot.network,
      confirmedAt: tradeAttributionSnapshot.confirmedAt,
      processingStatus: tradeAttributionSnapshot.processingStatus,
    })
    .from(tradeAttributionSnapshot)
    .where(
      and(
        inArray(tradeAttributionSnapshot.network, [...PRODUCTION_REWARD_NETWORK_IDS]),
        gte(tradeAttributionSnapshot.confirmedAt, params.startsAt),
        lte(tradeAttributionSnapshot.confirmedAt, params.endsAt),
        ne(tradeAttributionSnapshot.processingStatus, "completed"),
      ),
    )
    .limit(100);

  for (const s of pendingSnaps) {
    blockers.push({
      source: "snapshot",
      id: s.id,
      userId: s.userId,
      network: s.network,
      confirmedAt: s.confirmedAt.toISOString(),
      reason: `snapshot_status:${s.processingStatus}`,
    });
  }

  return blockers;
}

/**
 * Pure computation for Season 1 Creator Campaign ranking.
 * - Counts DISTINCT REAL TRADER user accounts (`userId`), NOT wallets.
 * - Excludes the creator's own account, creatorWallet, and every linked wallet of the creator.
 * - Excludes suspended/restricted/flagged users.
 * - Requires >= 25 distinct real traders to qualify for Top 10 prizes.
 */
export function computeCreatorCampaignStandings(params: {
  launches: Array<{
    tokenMintAddress: string;
    tokenName: string;
    tokenSymbol: string;
    network: string;
    creatorUserId: string;
    creatorWallet: string;
  }>;
  trades: Array<{
    userId: string;
    tokenAddress: string;
    walletAddress?: string | null;
    tradeUsdScaled: bigint;
    confirmedAt: Date;
  }>;
  linkedWalletsByUserId: Map<string, Set<string>>;
  userMap: Map<
    string,
    {
      id: string;
      name: string;
      username: string | null;
      isPublicProfile: boolean;
      accountStatus: string;
      canTrade: boolean;
    }
  >;
  flaggedUserIds: Set<string>;
  flagsByUserId?: Map<string, SuspiciousFlag[]>;
  verifiedSolanaWalletByUserId: Map<string, string>;
  startsAt: Date;
  endsAt: Date;
}): SeasonCreatorStanding[] {
  const launchByToken = new Map<string, (typeof params.launches)[number]>();
  for (const l of params.launches) {
    launchByToken.set(l.tokenMintAddress.toLowerCase(), l);
  }

  const aggByToken = new Map<
    string,
    {
      launch: (typeof params.launches)[number];
      traderIds: Set<string>;
      volumeScaled: bigint;
      tradeCount: number;
    }
  >();

  for (const l of params.launches) {
    const key = l.tokenMintAddress.toLowerCase();
    aggByToken.set(key, {
      launch: l,
      traderIds: new Set(),
      volumeScaled: BigInt(0),
      tradeCount: 0,
    });
  }

  for (const t of params.trades) {
    const ts = t.confirmedAt.getTime();
    if (ts < params.startsAt.getTime() || ts > params.endsAt.getTime()) continue;
    if (t.tradeUsdScaled <= BigInt(0)) continue;

    const tokenKey = t.tokenAddress.toLowerCase();
    const bucket = aggByToken.get(tokenKey);
    if (!bucket) continue;

    const launch = bucket.launch;
    // Exclude creator account itself
    if (t.userId === launch.creatorUserId) continue;

    // Exclude suspended / restricted / flagged traders
    const trader = params.userMap.get(t.userId);
    if (!trader || trader.accountStatus !== "active" || trader.canTrade !== true) {
      continue;
    }
    if (params.flaggedUserIds.has(t.userId)) continue;

    // Exclude creator's wallet and all linked wallets of the creator
    const creatorWallets = new Set<string>(
      params.linkedWalletsByUserId.get(launch.creatorUserId) ?? [],
    );
    if (launch.creatorWallet?.trim()) {
      creatorWallets.add(launch.creatorWallet.trim().toLowerCase());
    }
    const traderWallets = params.linkedWalletsByUserId.get(t.userId) ?? new Set<string>();
    const tradeWalletNorm = t.walletAddress?.trim().toLowerCase() ?? "";

    let isLinkedToCreator =
      tradeWalletNorm.length > 0 && creatorWallets.has(tradeWalletNorm);
    if (!isLinkedToCreator) {
      for (const w of traderWallets) {
        if (creatorWallets.has(w)) {
          isLinkedToCreator = true;
          break;
        }
      }
    }
    if (isLinkedToCreator) continue;

    bucket.traderIds.add(t.userId);
    bucket.volumeScaled += t.tradeUsdScaled;
    bucket.tradeCount += 1;
  }

  const qualifying = Array.from(aggByToken.values())
    .filter((b) => {
      const creator = params.userMap.get(b.launch.creatorUserId);
      if (!creator || creator.accountStatus !== "active") return false;
      return b.traderIds.size >= CREATOR_CAMPAIGN_MIN_DISTINCT_TRADERS;
    })
    .sort((a, b) => {
      if (b.volumeScaled !== a.volumeScaled) {
        return b.volumeScaled > a.volumeScaled ? 1 : -1;
      }
      if (b.traderIds.size !== a.traderIds.size) {
        return b.traderIds.size - a.traderIds.size;
      }
      return a.launch.tokenMintAddress.localeCompare(b.launch.tokenMintAddress);
    });

  const nonQualifying = Array.from(aggByToken.values())
    .filter((b) => {
      const creator = params.userMap.get(b.launch.creatorUserId);
      return (
        b.volumeScaled > BigInt(0) &&
        (!creator ||
          creator.accountStatus !== "active" ||
          b.traderIds.size < CREATOR_CAMPAIGN_MIN_DISTINCT_TRADERS)
      );
    })
    .sort((a, b) =>
      b.volumeScaled > a.volumeScaled ? 1 : b.volumeScaled < a.volumeScaled ? -1 : 0,
    );

  const standings: SeasonCreatorStanding[] = [];

  qualifying.forEach((b, idx) => {
    const rank = idx + 1;
    const prizeScaled =
      rank <= 10 ? computeCreatorCampaignPrizeForRank(rank) : BigInt(0);
    const creator = params.userMap.get(b.launch.creatorUserId);
    const wallet =
      params.verifiedSolanaWalletByUserId.get(b.launch.creatorUserId) ?? null;

    standings.push({
      rank,
      qualifies: true,
      tokenAddress: b.launch.tokenMintAddress,
      tokenName: b.launch.tokenName,
      tokenSymbol: b.launch.tokenSymbol,
      network: b.launch.network,
      creatorUserId: b.launch.creatorUserId,
      creatorDisplayName: creator
        ? safePublicDisplayName(creator)
        : `Trader #${b.launch.creatorUserId.slice(-4)}`,
      distinctTradersCount: b.traderIds.size,
      eligibleTradeCount: b.tradeCount,
      eligibleVolumeUsd: formatScaledUsd(b.volumeScaled),
      eligibleVolumeUsdScaled: b.volumeScaled,
      flags: params.flagsByUserId?.get(b.launch.creatorUserId) ?? [],
      verifiedSolanaWallet: wallet,
      maskedSolanaWallet: wallet ? maskWalletAddress(wallet) : null,
      projectedPrizeUsd: formatScaledUsd2(prizeScaled),
      projectedPrizeUsdScaled: prizeScaled,
    });
  });

  for (const b of nonQualifying) {
    const creator = params.userMap.get(b.launch.creatorUserId);
    const wallet =
      params.verifiedSolanaWalletByUserId.get(b.launch.creatorUserId) ?? null;
    standings.push({
      rank: null,
      qualifies: false,
      tokenAddress: b.launch.tokenMintAddress,
      tokenName: b.launch.tokenName,
      tokenSymbol: b.launch.tokenSymbol,
      network: b.launch.network,
      creatorUserId: b.launch.creatorUserId,
      creatorDisplayName: creator
        ? safePublicDisplayName(creator)
        : `Trader #${b.launch.creatorUserId.slice(-4)}`,
      distinctTradersCount: b.traderIds.size,
      eligibleTradeCount: b.tradeCount,
      eligibleVolumeUsd: formatScaledUsd(b.volumeScaled),
      eligibleVolumeUsdScaled: b.volumeScaled,
      flags: params.flagsByUserId?.get(b.launch.creatorUserId) ?? [],
      verifiedSolanaWallet: wallet,
      maskedSolanaWallet: wallet ? maskWalletAddress(wallet) : null,
      projectedPrizeUsd: "0.00",
      projectedPrizeUsdScaled: BigInt(0),
    });
  }

  return standings;
}

/**
 * Pure computation for Season 1 Trader Leaderboard & Prizes.
 * - Ranked by `seasonPoints DESC`, tie-break `eligibleVolumeUsdScaled DESC`.
 * - Excludes suspended/restricted/flagged users.
 * - Unfilled places are NOT redistributed.
 */
export function computeTraderPrizeStandings(params: {
  pointsByUserId: Map<string, number>;
  volumeByUserId: Map<string, { volumeScaled: bigint; tradeCount: number }>;
  userMap: Map<
    string,
    {
      id: string;
      name: string;
      username: string | null;
      isPublicProfile: boolean;
      accountStatus: string;
      canTrade: boolean;
    }
  >;
  flaggedUserIds: Set<string>;
  flagsByUserId?: Map<string, SuspiciousFlag[]>;
  verifiedSolanaWalletByUserId: Map<string, string>;
}): {
  totalEligibleVolumeScaled: bigint;
  pool: ReturnType<typeof computeTraderPoolUnlock>;
  standings: SeasonTraderStanding[];
} {
  let totalEligibleVolumeScaled = BigInt(0);
  const candidates: Array<{
    userId: string;
    points: number;
    volumeScaled: bigint;
    tradeCount: number;
  }> = [];

  for (const [userId, u] of params.userMap.entries()) {
    if (u.accountStatus !== "active" || u.canTrade !== true) continue;
    if (params.flaggedUserIds.has(userId)) continue;

    const points = params.pointsByUserId.get(userId) ?? 0;
    const vol = params.volumeByUserId.get(userId) ?? {
      volumeScaled: BigInt(0),
      tradeCount: 0,
    };

    totalEligibleVolumeScaled += vol.volumeScaled;

    if (points > 0) {
      candidates.push({
        userId,
        points,
        volumeScaled: vol.volumeScaled,
        tradeCount: vol.tradeCount,
      });
    }
  }

  candidates.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.volumeScaled !== a.volumeScaled) {
      return b.volumeScaled > a.volumeScaled ? 1 : -1;
    }
    return a.userId.localeCompare(b.userId);
  });

  const pool = computeTraderPoolUnlock(totalEligibleVolumeScaled);

  const standings: SeasonTraderStanding[] = candidates.map((c, idx) => {
    const rank = idx + 1;
    const prizeScaled =
      rank <= 50
        ? computeTraderPrizeAmountForRank(pool.unlockedPoolUsdScaled, rank)
        : BigInt(0);
    const u = params.userMap.get(c.userId)!;
    const wallet = params.verifiedSolanaWalletByUserId.get(c.userId) ?? null;

    return {
      rank,
      userId: c.userId,
      displayName: safePublicDisplayName(u),
      username: u.isPublicProfile ? u.username : null,
      isPublicProfile: u.isPublicProfile,
      seasonPoints: c.points,
      eligibleVolumeUsd: formatScaledUsd(c.volumeScaled),
      eligibleVolumeUsdScaled: c.volumeScaled,
      eligibleTradeCount: c.tradeCount,
      flags: params.flagsByUserId?.get(c.userId) ?? [],
      verifiedSolanaWallet: wallet,
      maskedSolanaWallet: wallet ? maskWalletAddress(wallet) : null,
      projectedPrizeUsd: formatScaledUsd2(prizeScaled),
      projectedPrizeUsdScaled: prizeScaled,
    };
  });

  return { totalEligibleVolumeScaled, pool, standings };
}

/**
 * Loads live Season 1 standings from DB using `confirmedAt` strictly inside `[startsAt, endsAt]`.
 */
export async function loadSeason1Standings(executor?: DbExecutor) {
  const db = executor ?? getDb();
  const campaign = await db.query.arenaCampaign.findFirst({
    where: eq(arenaCampaign.id, SEASON_1_CAMPAIGN_ID),
  });
  if (!campaign) return null;

  // When Season 1 is not yet scheduled, no trades count and standings stay empty.
  if (
    campaign.status === "not_scheduled" ||
    !campaign.startsAt ||
    !campaign.endsAt
  ) {
    return {
      campaign,
      totalEligibleVolumeScaled: BigInt(0),
      pool: computeTraderPoolUnlock(BigInt(0)),
      traderStandings: [] as SeasonTraderStanding[],
      creatorStandings: [] as SeasonCreatorStanding[],
    };
  }

  const users = await db
    .select({
      id: user.id,
      name: user.name,
      username: user.username,
      image: user.image,
      isPublicProfile: user.isPublicProfile,
      accountStatus: user.accountStatus,
      canTrade: user.canTrade,
    })
    .from(user);

  const userMap = new Map(users.map((u) => [u.id, u]));

  const wallets = await db
    .select({
      userId: walletIdentity.userId,
      chainFamily: walletIdentity.chainFamily,
      address: walletIdentity.address,
      addressNormalized: walletIdentity.addressNormalized,
      isPrimary: walletIdentity.isPrimary,
      verifiedAt: walletIdentity.verifiedAt,
    })
    .from(walletIdentity)
    .orderBy(desc(walletIdentity.isPrimary), desc(walletIdentity.verifiedAt));

  const linkedWalletsByUserId = new Map<string, Set<string>>();
  const verifiedSolanaWalletByUserId = new Map<string, string>();
  for (const w of wallets) {
    let set = linkedWalletsByUserId.get(w.userId);
    if (!set) {
      set = new Set();
      linkedWalletsByUserId.set(w.userId, set);
    }
    set.add(w.addressNormalized.toLowerCase());
    if (w.chainFamily === "solana" && !verifiedSolanaWalletByUserId.has(w.userId)) {
      verifiedSolanaWalletByUserId.set(w.userId, w.address);
    }
  }

  const [solRows, evmRows, pointsRows, launchRows] = await Promise.all([
    db
      .select({
        id: solanaTradeExecution.id,
        userId: solanaTradeExecution.userId,
        idempotencyKey: solanaTradeExecution.idempotencyKey,
        productCategory: solanaTradeExecution.productCategory,
        direction: solanaTradeExecution.direction,
        tokenMint: solanaTradeExecution.tokenMint,
        txSignature: solanaTradeExecution.txSignature,
        userWallet: solanaTradeExecution.userWallet,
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
          inArray(solanaTradeExecution.network, [...PRODUCTION_REWARD_NETWORK_IDS]),
          gte(solanaTradeExecution.confirmedAt, campaign.startsAt),
          lte(solanaTradeExecution.confirmedAt, campaign.endsAt),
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
        userWallet: evmTradeExecution.userWallet,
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
          inArray(evmTradeExecution.network, [...PRODUCTION_REWARD_NETWORK_IDS]),
          gte(evmTradeExecution.confirmedAt, campaign.startsAt),
          lte(evmTradeExecution.confirmedAt, campaign.endsAt),
        ),
      ),
    db
      .select({
        userId: arenaPointsLedger.userId,
        points: arenaPointsLedger.points,
      })
      .from(arenaPointsLedger)
      .where(eq(arenaPointsLedger.campaignId, campaign.id)),
    db
      .select({
        tokenMintAddress: nativeTokenLaunch.tokenMintAddress,
        tokenName: nativeTokenLaunch.tokenName,
        tokenSymbol: nativeTokenLaunch.tokenSymbol,
        network: nativeTokenLaunch.network,
        creatorUserId: nativeTokenLaunch.creatorUserId,
        creatorWallet: nativeTokenLaunch.creatorWallet,
      })
      .from(nativeTokenLaunch)
      .where(
        and(
          eq(nativeTokenLaunch.launchPlatform, "hafnir"),
          inArray(nativeTokenLaunch.launchStatus, ["confirmed", "graduated"]),
          inArray(nativeTokenLaunch.network, [...PRODUCTION_REWARD_NETWORK_IDS]),
        ),
      ),
  ]);

  const flaggedUserIds = new Set<string>();
  const flagsByUserId = new Map<string, SuspiciousFlag[]>();
  const volumeByUserId = new Map<string, { volumeScaled: bigint; tradeCount: number }>();

  const activeSeasonTraderIds = new Set<string>();
  for (const r of solRows) activeSeasonTraderIds.add(r.userId);
  for (const r of evmRows) activeSeasonTraderIds.add(r.userId);

  for (const uid of activeSeasonTraderIds) {
    const u = userMap.get(uid);
    if (!u) continue;
    const userSol = solRows.filter((r) => r.userId === uid);
    const userEvm = evmRows.filter((r) => r.userId === uid);
    const evalRes = computeLeaderboardRankings({
      users: [u],
      solanaCandidates: userSol,
      evmCandidates: userEvm,
      filters: {
        page: 1,
        limit: 1,
        network: "all",
        product: "all",
        window: "all",
        includeFlagged: true,
      },
      viewerUserId: uid,
    });
    const viewer = evalRes.viewer;
    if (!viewer) continue;
    if (viewer.reviewStatus === "flagged_for_review") {
      flaggedUserIds.add(uid);
    }
    if (viewer.suspiciousFlags.length > 0) {
      flagsByUserId.set(uid, viewer.suspiciousFlags);
    }
    volumeByUserId.set(uid, {
      volumeScaled: parseUsdToScaled(viewer.qualifyingVolumeUsd),
      tradeCount: viewer.qualifyingTradesCount,
    });
  }

  const pointsByUserId = new Map<string, number>();
  for (const p of pointsRows) {
    pointsByUserId.set(p.userId, (pointsByUserId.get(p.userId) ?? 0) + p.points);
  }

  const traderResult = computeTraderPrizeStandings({
    pointsByUserId,
    volumeByUserId,
    userMap,
    flaggedUserIds,
    flagsByUserId,
    verifiedSolanaWalletByUserId,
  });

  const creatorTrades: Array<{
    userId: string;
    tokenAddress: string;
    walletAddress?: string | null;
    tradeUsdScaled: bigint;
    confirmedAt: Date;
  }> = [];

  for (const r of solRows) {
    if (
      r.executionStatus !== "confirmed" ||
      r.confirmationStatus !== "confirmed" ||
      r.reconciliationStatus !== "reconciled" ||
      r.usdValuationStatus !== "available" ||
      !r.confirmedAt ||
      !r.tradeUsdAmount ||
      !r.tokenMint
    ) {
      continue;
    }
    creatorTrades.push({
      userId: r.userId,
      tokenAddress: r.tokenMint,
      walletAddress: r.userWallet,
      tradeUsdScaled: parseUsdToScaled(r.tradeUsdAmount),
      confirmedAt: r.confirmedAt,
    });
  }

  for (const r of evmRows) {
    if (
      r.executionStatus !== "confirmed" ||
      r.confirmationStatus !== "confirmed" ||
      r.reconciliationStatus !== "reconciled" ||
      r.usdValuationStatus !== "available" ||
      !r.confirmedAt ||
      !r.tradeUsdAmount ||
      !r.tokenAddress
    ) {
      continue;
    }
    creatorTrades.push({
      userId: r.userId,
      tokenAddress: r.tokenAddress,
      walletAddress: r.userWallet,
      tradeUsdScaled: parseUsdToScaled(r.tradeUsdAmount),
      confirmedAt: r.confirmedAt,
    });
  }

  const validLaunches = launchRows.filter(
    (l): l is typeof l & { creatorUserId: string } => Boolean(l.creatorUserId),
  );

  const creatorStandings = computeCreatorCampaignStandings({
    launches: validLaunches,
    trades: creatorTrades,
    linkedWalletsByUserId,
    userMap,
    flaggedUserIds,
    flagsByUserId,
    verifiedSolanaWalletByUserId,
    startsAt: campaign.startsAt,
    endsAt: campaign.endsAt,
  });

  return {
    campaign,
    totalEligibleVolumeScaled: traderResult.totalEligibleVolumeScaled,
    pool: traderResult.pool,
    traderStandings: traderResult.standings,
    creatorStandings,
  };
}

/**
 * Freezes Season 1 winners at or after `endsAt` (NO early-freeze bypass!).
 * Refuses to freeze if any production trade with `confirmedAt` inside `[startsAt, endsAt]`
 * is still pending reconciliation, USD valuation, or post-trade processing.
 */
export async function freezeSeason1Campaign(params: {
  adminUserId: string;
  now?: Date;
}): Promise<
  | {
      ok: true;
      frozenAt: string;
      unlockedPoolUsd: string;
      traderAwardsCount: number;
      creatorAwardsCount: number;
    }
  | {
      ok: false;
      status: number;
      error: string;
      blockers?: SeasonFreezeBlocker[];
    }
> {
  const now = params.now ?? new Date();
  const db = getDb();

  const campaign = await db.query.arenaCampaign.findFirst({
    where: eq(arenaCampaign.id, SEASON_1_CAMPAIGN_ID),
  });
  if (!campaign) {
    return { ok: false, status: 404, error: "Season 1 campaign not found." };
  }
  if (campaign.frozenAt || campaign.status === "frozen") {
    return { ok: false, status: 409, error: "Season 1 is already frozen." };
  }
  if (
    campaign.status === "not_scheduled" ||
    !campaign.startsAt ||
    !campaign.endsAt
  ) {
    return {
      ok: false,
      status: 409,
      error: "Season 1 is not scheduled yet and cannot be frozen.",
    };
  }
  if (now.getTime() < campaign.endsAt.getTime()) {
    return {
      ok: false,
      status: 409,
      error: `Season 1 cannot be frozen before it ends (${campaign.endsAt.toISOString()}).`,
    };
  }

  const blockers = await findSeasonFreezeBlockers({
    startsAt: campaign.startsAt,
    endsAt: campaign.endsAt,
    executor: db,
  });
  if (blockers.length > 0) {
    return {
      ok: false,
      status: 409,
      error: `Cannot freeze Season 1 while ${blockers.length} trade(s) inside the season window are still waiting for processing or USD valuation.`,
      blockers,
    };
  }

  const standingsData = await loadSeason1Standings(db);
  if (!standingsData) {
    return { ok: false, status: 404, error: "Season 1 campaign not found." };
  }

  const frozenAt = now;
  const result = await db.transaction(async (tx) => {
    const updatedCamp = await tx
      .update(arenaCampaign)
      .set({
        status: "frozen",
        frozenAt,
        frozenBy: params.adminUserId,
        eligibleVolumeUsd: formatScaledUsd(standingsData.totalEligibleVolumeScaled),
        unlockedPoolUsd: formatScaledUsd(standingsData.pool.unlockedPoolUsdScaled),
        prizePoolUsd: formatScaledUsd(standingsData.pool.unlockedPoolUsdScaled),
        economicsStatus: "configured",
      })
      .where(
        and(
          eq(arenaCampaign.id, SEASON_1_CAMPAIGN_ID),
          ne(arenaCampaign.status, "frozen"),
        ),
      )
      .returning({ id: arenaCampaign.id });

    if (updatedCamp.length === 0) {
      return { conflict: true as const, traderAwardsCount: 0, creatorAwardsCount: 0 };
    }

    let traderAwardsCount = 0;
    for (const s of standingsData.traderStandings) {
      if (s.rank > 50 || s.projectedPrizeUsdScaled <= BigInt(0)) continue;
      const payoutRaw = usdScaled8ToUsdcRaw(s.projectedPrizeUsdScaled);
      if (payoutRaw <= BigInt(0)) continue;

      await tx
        .insert(campaignPrizeAward)
        .values({
          id: `cpa_${randomUUID()}`,
          campaignId: SEASON_1_CAMPAIGN_ID,
          awardType: "trader_prize",
          rank: s.rank,
          userId: s.userId,
          seasonPoints: s.seasonPoints,
          eligibleVolumeUsd: s.eligibleVolumeUsd,
          eligibleTradeCount: s.eligibleTradeCount,
          flagsJson: JSON.stringify(s.flags),
          amountUsd: formatScaledUsd(s.projectedPrizeUsdScaled),
          payoutAsset: "USDC",
          payoutAmountRaw: payoutRaw.toString(),
          destinationAddress: s.verifiedSolanaWallet,
          status: "pending_review",
          frozenAt,
        })
        .onConflictDoNothing();
      traderAwardsCount += 1;
    }

    let creatorAwardsCount = 0;
    for (const c of standingsData.creatorStandings) {
      if (!c.qualifies || !c.rank || c.rank > 10 || c.projectedPrizeUsdScaled <= BigInt(0)) {
        continue;
      }
      const payoutRaw = usdScaled8ToUsdcRaw(c.projectedPrizeUsdScaled);
      if (payoutRaw <= BigInt(0)) continue;

      await tx
        .insert(campaignPrizeAward)
        .values({
          id: `cpa_${randomUUID()}`,
          campaignId: SEASON_1_CAMPAIGN_ID,
          awardType: "creator_campaign",
          rank: c.rank,
          userId: c.creatorUserId,
          tokenAddress: c.tokenAddress,
          tokenName: c.tokenName,
          eligibleVolumeUsd: c.eligibleVolumeUsd,
          eligibleTradeCount: c.eligibleTradeCount,
          distinctTradersCount: c.distinctTradersCount,
          flagsJson: JSON.stringify(c.flags),
          amountUsd: formatScaledUsd(c.projectedPrizeUsdScaled),
          payoutAsset: "USDC",
          payoutAmountRaw: payoutRaw.toString(),
          destinationAddress: c.verifiedSolanaWallet,
          status: "pending_review",
          frozenAt,
        })
        .onConflictDoNothing();
      creatorAwardsCount += 1;
    }

    return { conflict: false as const, traderAwardsCount, creatorAwardsCount };
  });

  if (result.conflict) {
    return { ok: false, status: 409, error: "Season 1 was already frozen concurrently." };
  }

  return {
    ok: true,
    frozenAt: frozenAt.toISOString(),
    unlockedPoolUsd: formatScaledUsd2(standingsData.pool.unlockedPoolUsdScaled),
    traderAwardsCount: result.traderAwardsCount,
    creatorAwardsCount: result.creatorAwardsCount,
  };
}

/**
 * Admin review action: approve or disqualify a frozen winner.
 * Disqualified places remain empty (no automatic replacement).
 */
export async function reviewCampaignPrizeAward(params: {
  awardId: string;
  adminUserId: string;
  decision: "approve" | "disqualify";
  reason?: string;
}): Promise<
  | { ok: true; status: string }
  | { ok: false; status: number; error: string }
> {
  const db = getDb();
  const award = await db.query.campaignPrizeAward.findFirst({
    where: eq(campaignPrizeAward.id, params.awardId),
  });
  if (!award) {
    return { ok: false, status: 404, error: "Prize award not found." };
  }
  if (award.status === "paid") {
    return {
      ok: false,
      status: 409,
      error: "Cannot change a prize award that has already been paid.",
    };
  }
  if (award.status !== "pending_review" && award.status !== "approved") {
    return {
      ok: false,
      status: 409,
      error: `Cannot ${params.decision} award in status ${award.status}.`,
    };
  }

  const now = new Date();
  if (params.decision === "approve") {
    if (award.status === "approved") {
      return { ok: true, status: "approved" };
    }
    const verifiedWallet = await getVerifiedSolanaWalletForUser(award.userId, db);
    await db
      .update(campaignPrizeAward)
      .set({
        status: "approved",
        approvedAt: now,
        approvedBy: params.adminUserId,
        destinationAddress: verifiedWallet,
      })
      .where(eq(campaignPrizeAward.id, award.id));
    return { ok: true, status: "approved" };
  }

  await db
    .update(campaignPrizeAward)
    .set({
      status: "disqualified",
      disqualifiedAt: now,
      disqualifiedBy: params.adminUserId,
      disqualifyReason: params.reason?.trim() || "Disqualified by administrator.",
    })
    .where(eq(campaignPrizeAward.id, award.id));
  return { ok: true, status: "disqualified" };
}

/**
 * Verifies an admin-sent USDC payout for a frozen campaign prize on-chain.
 * - Item 5: Pays ONLY to the winner's own verified Solana wallet from `wallet_identity`.
 *   Admin CANNOT pass or override a destination address.
 * - Rejects transactions without blockTime or sent BEFORE `award.frozenAt`.
 * - Rejects any `txSignature` already used in EITHER `campaign_prize_award` OR `reward_payout_request`.
 * - Issues `campaign_prize_certificate` ONLY after verification succeeds.
 */
export async function verifyAndPayCampaignPrizeAward(params: {
  awardId: string;
  adminUserId: string;
  txSignature: string;
  connectionOverride?: Pick<Connection, "getTransaction">;
}): Promise<
  | { ok: true; status: "paid"; certificateReferenceId: string }
  | { ok: false; status: number; error: string }
> {
  const sig = params.txSignature.trim();
  if (!sig || sig.length < 32 || sig.length > 128) {
    return { ok: false, status: 400, error: "Invalid Solana transaction signature." };
  }

  const db = getDb();
  const award = await db.query.campaignPrizeAward.findFirst({
    where: eq(campaignPrizeAward.id, params.awardId),
  });
  if (!award) {
    return { ok: false, status: 404, error: "Prize award not found." };
  }
  if (award.status !== "approved") {
    return {
      ok: false,
      status: 409,
      error: `Prize award must be approved before marking paid (current status: ${award.status}).`,
    };
  }

  // Item 5: Always resolve destination strictly from winner's verified linked Solana wallet.
  const verifiedWallet = await getVerifiedSolanaWalletForUser(award.userId, db);
  if (!verifiedWallet) {
    return {
      ok: false,
      status: 409,
      error:
        "Winner has no verified Solana wallet linked to their account. Keep the prize waiting until they link one.",
    };
  }

  // Check signature uniqueness across BOTH campaign prizes and rewards payouts
  const [dupPrize, dupPayout] = await Promise.all([
    db.query.campaignPrizeAward.findFirst({
      where: eq(campaignPrizeAward.txSignature, sig),
      columns: { id: true },
    }),
    db.query.rewardPayoutRequest.findFirst({
      where: eq(rewardPayoutRequest.txSignature, sig),
      columns: { id: true },
    }),
  ]);
  if (dupPrize || dupPayout) {
    return {
      ok: false,
      status: 409,
      error: "This transaction signature has already been used for another payment.",
    };
  }

  const expectedUsdcRaw = BigInt(award.payoutAmountRaw);
  const verified = await verifySolanaUsdcPayoutOnChain({
    txSignature: sig,
    expectedRecipient: verifiedWallet,
    expectedUsdcRaw,
    requestedAt: award.frozenAt, // Must have blockTime and be sent after season freeze
    connectionOverride: params.connectionOverride,
  });
  if (!verified.ok) {
    return { ok: false, status: 400, error: verified.error };
  }

  const now = new Date();
  const awardType = award.awardType as "trader_prize" | "creator_campaign";
  const heading = resolvePrizeCertificateHeading({
    awardType,
    seasonNumber: 1,
    rank: award.rank,
    tokenName: award.tokenName,
  });
  const referenceId = generatePrizeReferenceId(awardType);
  const verificationCode = generatePrizeVerificationCode({
    referenceId,
    awardId: award.id,
    txSignature: verified.txSignature,
  });

  const paid = await db.transaction(async (tx) => {
    const updated = await tx
      .update(campaignPrizeAward)
      .set({
        status: "paid",
        destinationAddress: verifiedWallet,
        txSignature: verified.txSignature,
        paidAt: now,
      })
      .where(
        and(
          eq(campaignPrizeAward.id, award.id),
          eq(campaignPrizeAward.status, "approved"),
        ),
      )
      .returning({ id: campaignPrizeAward.id });

    if (updated.length === 0) {
      return false;
    }

    const winner = await tx.query.user.findFirst({
      where: eq(user.id, award.userId),
      columns: { id: true, username: true, name: true },
    });
    const recipientDisplayName = winner
      ? safePublicDisplayName({
          id: winner.id,
          username: winner.username,
          name: winner.name,
          isPublicProfile: true,
        })
      : `Trader #${award.userId.slice(-4)}`;

    await tx.insert(campaignPrizeCertificate).values({
      id: `cpc_${randomUUID()}`,
      awardId: award.id,
      referenceId,
      verificationCode,
      campaignId: award.campaignId,
      userId: award.userId,
      awardType,
      title: heading.title,
      rank: award.rank,
      tokenName: award.tokenName,
      recipientDisplayName,
      amountUsd: award.amountUsd,
      network: "solana",
      destinationAddress: verifiedWallet,
      txSignature: verified.txSignature,
      issuedAt: now,
    });

    return true;
  });

  if (!paid) {
    return {
      ok: false,
      status: 409,
      error: "Concurrent update detected on this prize award.",
    };
  }

  return { ok: true, status: "paid", certificateReferenceId: referenceId };
}

/**
 * Fetches a public campaign prize certificate by reference ID.
 * Returns null unless the underlying award is verified `paid` with a txSignature.
 */
export async function getPrizeCertificateByReference(
  referenceId: string,
): Promise<PrizeCertificateRecord | null> {
  const db = getDb();
  const cert = await db.query.campaignPrizeCertificate.findFirst({
    where: eq(campaignPrizeCertificate.referenceId, referenceId.trim()),
  });
  if (!cert) return null;

  const award = await db.query.campaignPrizeAward.findFirst({
    where: and(
      eq(campaignPrizeAward.id, cert.awardId),
      eq(campaignPrizeAward.status, "paid"),
    ),
  });
  if (!award || !award.txSignature || !award.paidAt) return null;

  const awardType = cert.awardType as "trader_prize" | "creator_campaign";
  const heading = resolvePrizeCertificateHeading({
    awardType,
    seasonNumber: 1,
    rank: cert.rank,
    tokenName: cert.tokenName,
  });
  const amountUsd = formatScaledUsd2(parseUsdToScaled(cert.amountUsd));
  const safeName =
    cert.recipientDisplayName.includes("@") &&
    !cert.recipientDisplayName.startsWith("@")
      ? "HAFNIR Member"
      : cert.recipientDisplayName;

  return {
    referenceId: cert.referenceId,
    verificationCode: cert.verificationCode,
    awardType,
    title: heading.title,
    subtitle: heading.subtitle,
    rank: cert.rank,
    tokenName: cert.tokenName,
    recipientDisplayName: safeName,
    amountUsd,
    netAmountUsd: amountUsd,
    network: "solana",
    maskedDestinationAddress: maskWalletAddress(cert.destinationAddress),
    txSignature: cert.txSignature,
    issuedAt: cert.issuedAt.toISOString(),
    paidAt: award.paidAt.toISOString(),
    shareText: buildCertificateShareText({
      title: heading.title,
      subtitle: heading.subtitle,
      amountUsd,
      referenceId: cert.referenceId,
    }),
    verified: true,
  };
}

/**
 * Full admin dashboard payload for Season 1 Campaigns.
 */
export async function getAdminSeason1Overview() {
  const db = getDb();
  const standingsData = await loadSeason1Standings(db);
  if (!standingsData) {
    const emptyPool = computeTraderPoolUnlock(BigInt(0));
    return {
      campaign: {
        id: SEASON_1_CAMPAIGN_ID,
        title: "Season 1: Genesis Arena",
        status: "not_scheduled",
        startsAt: null,
        endsAt: null,
        frozenAt: null,
        canEditStartDate: true,
        startDateLockReason: null,
        canFreeze: false,
        hasEnded: false,
      },
      pool: {
        eligibleVolumeUsd: "0.00",
        unlockedTier: emptyPool.unlockedTier,
        unlockedPoolUsd: "0.00",
        nextTierLabel: emptyPool.nextTierLabel,
        nextThresholdUsd: emptyPool.nextThresholdUsdScaled
          ? formatScaledUsd2(emptyPool.nextThresholdUsdScaled)
          : null,
        nextPoolUsd: emptyPool.nextPoolUsdScaled
          ? formatScaledUsd2(emptyPool.nextPoolUsdScaled)
          : null,
        progressPctToNext: emptyPool.progressPctToNext,
      },
      freezeBlockers: [] as SeasonFreezeBlocker[],
      previewTraders: [],
      previewCreators: [],
      awards: [],
    };
  }

  const { campaign } = standingsData;
  const now = new Date();
  const isScheduled =
    campaign.status !== "not_scheduled" &&
    campaign.startsAt !== null &&
    campaign.endsAt !== null;
  const startDateLock = canUpdateSeasonStartDate({
    currentStartsAt: campaign.startsAt,
    currentStatus: campaign.status,
    frozenAt: campaign.frozenAt ?? null,
    now,
  });

  const blockers =
    !isScheduled || campaign.status === "frozen"
      ? []
      : await findSeasonFreezeBlockers({
          startsAt: campaign.startsAt!,
          endsAt: campaign.endsAt!,
          executor: db,
        });

  const awardsRows = await db
    .select({
      award: campaignPrizeAward,
      username: user.username,
      name: user.name,
    })
    .from(campaignPrizeAward)
    .leftJoin(user, eq(campaignPrizeAward.userId, user.id))
    .where(eq(campaignPrizeAward.campaignId, SEASON_1_CAMPAIGN_ID));

  const certs = await db
    .select({
      awardId: campaignPrizeCertificate.awardId,
      referenceId: campaignPrizeCertificate.referenceId,
    })
    .from(campaignPrizeCertificate)
    .where(eq(campaignPrizeCertificate.campaignId, SEASON_1_CAMPAIGN_ID));
  const certByAward = new Map(certs.map((c) => [c.awardId, c.referenceId]));

  const awards = await Promise.all(
    awardsRows.map(async ({ award, username, name }) => {
      const liveWallet = await getVerifiedSolanaWalletForUser(award.userId, db);
      let flags: SuspiciousFlag[] = [];
      try {
        flags = award.flagsJson ? (JSON.parse(award.flagsJson) as SuspiciousFlag[]) : [];
      } catch {
        flags = [];
      }
      return {
        id: award.id,
        awardType: award.awardType as "trader_prize" | "creator_campaign",
        rank: award.rank,
        userId: award.userId,
        recipientLabel: safePublicDisplayName({
          id: award.userId,
          username,
          name,
          isPublicProfile: true,
        }),
        tokenAddress: award.tokenAddress,
        tokenName: award.tokenName,
        seasonPoints: award.seasonPoints,
        eligibleVolumeUsd: formatScaledUsd2(parseUsdToScaled(award.eligibleVolumeUsd)),
        eligibleTradeCount: award.eligibleTradeCount,
        distinctTradersCount: award.distinctTradersCount,
        flags,
        amountUsd: formatScaledUsd2(parseUsdToScaled(award.amountUsd)),
        payoutAmountRaw: award.payoutAmountRaw,
        verifiedSolanaWallet: liveWallet,
        maskedSolanaWallet: liveWallet ? maskWalletAddress(liveWallet) : null,
        awaitingWallet: !liveWallet,
        status: award.status,
        disqualifyReason: award.disqualifyReason,
        txSignature: award.txSignature,
        certificateReferenceId: certByAward.get(award.id) ?? null,
        frozenAt: award.frozenAt.toISOString(),
        paidAt: award.paidAt ? award.paidAt.toISOString() : null,
      };
    }),
  );

  return {
    campaign: {
      id: campaign.id,
      title: campaign.title,
      status: campaign.status,
      startsAt: campaign.startsAt ? campaign.startsAt.toISOString() : null,
      endsAt: campaign.endsAt ? campaign.endsAt.toISOString() : null,
      frozenAt: campaign.frozenAt ? campaign.frozenAt.toISOString() : null,
      canEditStartDate: startDateLock.allowed,
      startDateLockReason: startDateLock.allowed ? null : startDateLock.reason,
      canFreeze:
        isScheduled &&
        !campaign.frozenAt &&
        campaign.status !== "frozen" &&
        now.getTime() >= campaign.endsAt!.getTime() &&
        blockers.length === 0,
      hasEnded: isScheduled && now.getTime() >= campaign.endsAt!.getTime(),
    },
    pool: {
      eligibleVolumeUsd: formatScaledUsd2(standingsData.totalEligibleVolumeScaled),
      unlockedTier: standingsData.pool.unlockedTier,
      unlockedPoolUsd: formatScaledUsd2(standingsData.pool.unlockedPoolUsdScaled),
      nextTierLabel: standingsData.pool.nextTierLabel,
      nextThresholdUsd: standingsData.pool.nextThresholdUsdScaled
        ? formatScaledUsd2(standingsData.pool.nextThresholdUsdScaled)
        : null,
      nextPoolUsd: standingsData.pool.nextPoolUsdScaled
        ? formatScaledUsd2(standingsData.pool.nextPoolUsdScaled)
        : null,
      progressPctToNext: standingsData.pool.progressPctToNext,
    },
    freezeBlockers: blockers,
    previewTraders: standingsData.traderStandings.slice(0, 50).map((t) => ({
      ...t,
      eligibleVolumeUsd: formatScaledUsd2(t.eligibleVolumeUsdScaled),
      eligibleVolumeUsdScaled: undefined,
      projectedPrizeUsdScaled: undefined,
    })),
    previewCreators: standingsData.creatorStandings.slice(0, 25).map((c) => ({
      ...c,
      eligibleVolumeUsd: formatScaledUsd2(c.eligibleVolumeUsdScaled),
      eligibleVolumeUsdScaled: undefined,
      projectedPrizeUsdScaled: undefined,
    })),
    awards: awards.sort((a, b) =>
      a.awardType !== b.awardType
        ? a.awardType.localeCompare(b.awardType)
        : a.rank - b.rank,
    ),
  };
}
