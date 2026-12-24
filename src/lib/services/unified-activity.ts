import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  marketAsset,
  nativeTokenLaunch,
  tradeAttributionSnapshot,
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

/**
 * Resolves the canonical Arena market bucket (`spots` | `bonding` | `graduated`)
 * and launchpad/creator flags from `market_asset` and `native_token_launch`.
 */
export async function classifyTradeMarketContext(params: {
  network: string;
  tokenAddress: string;
  productCategory?: string | null;
}): Promise<{
  marketBucket: MarketBucket;
  isHafnirLaunchpad: boolean;
  isCreatorToken: boolean;
}> {
  const db = getDb();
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

/**
 * Single idempotent post-confirmation fan-out for verified trades.
 * Feeds Referrals, Arena Missions/Quests/Streaks, XP/Levels, and Achievements
 * from one canonical `trade_attribution_snapshot` record.
 */
export async function processConfirmedTradeEffects(
  params: ConfirmedTradeEffectsInput,
): Promise<{ processed: boolean; duplicate: boolean }> {
  const tradeUsdScaled = parseUsdToScaled(params.tradeUsdAmount);
  if (tradeUsdScaled <= BigInt(0)) {
    return { processed: false, duplicate: false };
  }

  const db = getDb();
  const executionKey = `${params.chainFamily}:${params.executionId}`;
  const context = await classifyTradeMarketContext({
    network: params.network,
    tokenAddress: params.tokenAddress,
    productCategory: params.productCategory,
  });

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
    })
    .onConflictDoNothing()
    .returning({ id: tradeAttributionSnapshot.id });

  if (inserted.length === 0) {
    return { processed: false, duplicate: true };
  }

  // 1. Referral earnings (0.05% up to $5.00 cap per referred user)
  await accrueReferralForConfirmedTrade({
    referredUserId: params.userId,
    tradeUsdScaled,
    confirmedAt: params.confirmedAt,
  });

  // 2. Arena daily/weekly missions, streaks, and special quests
  await recordArenaTradeProgress({
    userId: params.userId,
    marketBucket: context.marketBucket,
    isHafnirLaunchpad: context.isHafnirLaunchpad,
    isCreatorToken: context.isCreatorToken,
    tradeUsdScaled,
    confirmedAt: params.confirmedAt,
  });

  // 3. Separate XP progression
  const wholeUsd = Number(tradeUsdScaled / USD_SCALE);
  const volumeXp = Math.floor(wholeUsd / DEFAULT_XP_CONFIG.xpPerUsdTradedDivisor);
  const totalTradeXp = DEFAULT_XP_CONFIG.xpPerConfirmedTrade + volumeXp;
  await awardXpIdempotent({
    idempotencyKey: `xp:trade:${executionKey}`,
    userId: params.userId,
    sourceType: "trade",
    sourceRef: executionKey,
    xpAmount: totalTradeXp,
  });

  // 4. Achievement & badge evaluation
  await evaluateAchievementsForUser(params.userId, executionKey);

  return { processed: true, duplicate: false };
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
