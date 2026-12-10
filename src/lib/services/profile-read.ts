import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { toUserAccountCapabilities } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import {
  marketAsset,
  nativeTokenLaunch,
  platformActivity,
  user,
} from "@/lib/db/schema";
import { normalizeUsername } from "@/lib/profile/validation";
import {
  type ActivityCategory,
  parseActivityMetadata,
} from "@/lib/services/activity";
import {
  type CreatorAttributedFeesSummary,
  type CreatorNetworkFeeSummary,
  getAuthoritativeTraderFinancials,
  getExcludedCreatorFinancialAggregates,
  type NetworkTradeMetrics,
  type ProductCategoryMetrics,
  type VerifiedTradeHistoryItem,
} from "@/lib/services/financial-aggregates";

export type {
  CreatorAttributedFeesSummary,
  CreatorNetworkFeeSummary,
  NetworkTradeMetrics,
  ProductCategoryMetrics,
  VerifiedTradeHistoryItem,
};

export const usernameParamSchema = z
  .string()
  .trim()
  .min(3, "Invalid username")
  .max(24, "Invalid username")
  .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/, "Invalid username");

export const traderProfileQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  network: z.enum(["all", "solana", "robinhood"]).default("all"),
  category: z.enum(["all", "spot", "trench", "perp"]).default("all"),
  sort: z.enum(["newest", "oldest"]).default("newest"),
});

export const creatorProfileQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  network: z
    .enum(["all", "solana", "solana-devnet", "robinhood"])
    .default("all"),
  sort: z.enum(["newest", "oldest"]).default("newest"),
});

export type TraderProfileQuery = z.infer<typeof traderProfileQuerySchema>;
export type CreatorProfileQuery = z.infer<typeof creatorProfileQuerySchema>;

export interface PublicProfileView {
  username: string;
  name: string;
  image: string | null;
  bio: string | null;
  websiteUrl: string | null;
  xHandle: string | null;
  isPublicProfile: boolean;
  memberSince: string;
  isOwner: boolean;
  capabilities?: {
    accountStatus: string;
    platformRole: string;
    canTrade: boolean;
    canCreateTokens: boolean;
  };
}

export type ProfileResolutionResult =
  | {
      ok: true;
      userId: string;
      isOwner: boolean;
      profile: PublicProfileView;
    }
  | { ok: false; status: 400 | 403 | 404; error: string };

interface ResolvedUserRow {
  id: string;
  name: string;
  username: string | null;
  image: string | null;
  bio: string | null;
  websiteUrl: string | null;
  xHandle: string | null;
  isPublicProfile: boolean;
  accountStatus: string;
  platformRole: string;
  canTrade: boolean;
  canCreateTokens: boolean;
  createdAt: Date;
}

/**
 * Resolves a canonical user by normalized username and enforces public/private boundaries.
 * Never exposes email, internal user ID, wallet addresses, or moderation status to non-owners.
 */
export async function resolveProfileForViewer(
  rawUsername: string,
  viewerUserId: string | null,
): Promise<ProfileResolutionResult> {
  const parsed = usernameParamSchema.safeParse(rawUsername);
  if (!parsed.success) {
    return { ok: false, status: 400, error: "Invalid username parameter" };
  }

  const normalized = normalizeUsername(parsed.data);
  const db = getDb();
  const row = (await db.query.user.findFirst({
    where: eq(user.usernameNormalized, normalized),
    columns: {
      id: true,
      name: true,
      username: true,
      image: true,
      bio: true,
      websiteUrl: true,
      xHandle: true,
      isPublicProfile: true,
      accountStatus: true,
      platformRole: true,
      canTrade: true,
      canCreateTokens: true,
      createdAt: true,
    },
  })) as ResolvedUserRow | undefined;

  if (!row || !row.username) {
    return { ok: false, status: 404, error: "Profile not found" };
  }

  const isOwner = Boolean(viewerUserId && viewerUserId === row.id);
  if (!row.isPublicProfile && !isOwner) {
    return { ok: false, status: 403, error: "This profile is private" };
  }

  const profile: PublicProfileView = {
    username: row.username,
    name: row.name,
    image: row.image,
    bio: row.bio,
    websiteUrl: row.websiteUrl,
    xHandle: row.xHandle,
    isPublicProfile: row.isPublicProfile,
    memberSince: row.createdAt.toISOString(),
    isOwner,
  };

  if (isOwner) {
    const caps = toUserAccountCapabilities(row);
    profile.capabilities = {
      accountStatus: caps.accountStatus,
      platformRole: caps.platformRole,
      canTrade: caps.canTrade,
      canCreateTokens: caps.canCreateTokens,
    };
  }

  return {
    ok: true,
    userId: row.id,
    isOwner,
    profile,
  };
}

export interface TraderProfileResponse {
  profile: PublicProfileView;
  summary: {
    confirmedTradesCount: number;
    byProductCategory: {
      spot: ProductCategoryMetrics;
      trench: ProductCategoryMetrics;
      perp: ProductCategoryMetrics;
    };
    byNetwork: {
      solana: NetworkTradeMetrics;
      robinhood: NetworkTradeMetrics;
    };
  };
  trades: {
    items: VerifiedTradeHistoryItem[];
    page: number;
    limit: number;
    total: number;
    hasMore: boolean;
  };
  activity: {
    items: ProfileActivityItem[];
    page: number;
    limit: number;
    total: number;
    hasMore: boolean;
  };
}

/**
 * Aggregates verified trading statistics, confirmed execution history, and trading activity
 * for a resolved canonical user via the authoritative financial-aggregates module.
 */
export async function getTraderProfileData(
  resolved: Extract<ProfileResolutionResult, { ok: true }>,
  query: TraderProfileQuery,
): Promise<TraderProfileResponse> {
  const db = getDb();
  const { userId } = resolved;

  const includeSolana = query.network === "all" || query.network === "solana";
  const includeRobinhood =
    query.network === "all" || query.network === "robinhood";

  const offset = (query.page - 1) * query.limit;
  const includeSpotTrades =
    query.category === "all" || query.category === "spot";
  const activityOrder = query.sort === "oldest" ? asc : desc;

  const [financials, actCountRows, actRows] = await Promise.all([
    getAuthoritativeTraderFinancials({
      userId,
      includeSolana,
      includeRobinhood,
      sort: query.sort,
    }),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(platformActivity)
      .where(
        and(
          eq(platformActivity.userId, userId),
          eq(platformActivity.category, "trading"),
        ),
      ),
    db
      .select()
      .from(platformActivity)
      .where(
        and(
          eq(platformActivity.userId, userId),
          eq(platformActivity.category, "trading"),
        ),
      )
      .orderBy(
        activityOrder(platformActivity.createdAt),
        activityOrder(platformActivity.id),
      )
      .limit(query.limit)
      .offset(offset),
  ]);

  const totalTrades = includeSpotTrades ? financials.verifiedTrades.length : 0;
  const tradeItems = includeSpotTrades
    ? financials.verifiedTrades.slice(offset, offset + query.limit)
    : [];
  const totalActivity = Number(actCountRows[0]?.count ?? 0);

  return {
    profile: resolved.profile,
    summary: financials.summary,
    trades: {
      items: tradeItems,
      page: query.page,
      limit: query.limit,
      total: totalTrades,
      hasMore: offset + tradeItems.length < totalTrades,
    },
    activity: {
      items: actRows.map((row) => ({
        id: row.id,
        category: row.category as ActivityCategory,
        eventType: row.eventType,
        title: row.title,
        detail: row.detail,
        metadata: parseActivityMetadata(row.metadata),
        createdAt: row.createdAt.toISOString(),
      })),
      page: query.page,
      limit: query.limit,
      total: totalActivity,
      hasMore: offset + actRows.length < totalActivity,
    },
  };
}

export interface CreatedTokenItem {
  launchId: string;
  network: string;
  launchMechanism: string;
  launchProvider: string;
  tokenMintAddress: string;
  tokenName: string;
  tokenSymbol: string;
  decimals: number;
  initialSupply: string;
  graduated: boolean;
  txSignature: string | null;
  confirmedAt: string | null;
  performance: {
    status: "available" | "unavailable";
    priceUsd: number | null;
    liquidityUsd: number | null;
    volume24hUsd: number | null;
    change24hPct: number | null;
    bondingCurveProgressPct: number | null;
    verificationStatus: string | null;
    riskStatus: string | null;
    tradabilityStatus: string | null;
    lastUpdatedAt: string | null;
  };
}

export interface ProfileActivityItem {
  id: string;
  category: ActivityCategory;
  eventType: string;
  title: string;
  detail: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface CreatorProfileResponse {
  profile: PublicProfileView;
  summary: {
    confirmedLaunchesCount: number;
    graduatedLaunchesCount: number;
    attributedFees: CreatorAttributedFeesSummary;
  };
  tokens: {
    items: CreatedTokenItem[];
    page: number;
    limit: number;
    total: number;
    hasMore: boolean;
  };
  activity: {
    items: ProfileActivityItem[];
    page: number;
    limit: number;
    total: number;
    hasMore: boolean;
  };
}

/**
 * Aggregates verified creator launches, token performance (when available in market_asset),
 * creator-attributed fee earnings from platform_fee_ledger, and launchpad activity.
 */
export async function getCreatorProfileData(
  resolved: Extract<ProfileResolutionResult, { ok: true }>,
  query: CreatorProfileQuery,
): Promise<CreatorProfileResponse> {
  const db = getDb();
  const { userId } = resolved;

  const launchWhere =
    query.network === "all"
      ? and(
          eq(nativeTokenLaunch.creatorUserId, userId),
          eq(nativeTokenLaunch.launchStatus, "confirmed"),
        )
      : and(
          eq(nativeTokenLaunch.creatorUserId, userId),
          eq(nativeTokenLaunch.launchStatus, "confirmed"),
          eq(nativeTokenLaunch.network, query.network),
        );

  const offset = (query.page - 1) * query.limit;
  const orderDir = query.sort === "oldest" ? asc : desc;

  const [launchCountRows, launchRows, actCountRows, actRows] = await Promise.all([
    db
      .select({
        total: sql<number>`count(*)::int`,
        graduated: sql<number>`count(*) filter (where ${nativeTokenLaunch.graduated} = true)::int`,
      })
      .from(nativeTokenLaunch)
      .where(launchWhere),
    db
      .select({
        launch: nativeTokenLaunch,
        asset: marketAsset,
      })
      .from(nativeTokenLaunch)
      .leftJoin(marketAsset, eq(nativeTokenLaunch.assetId, marketAsset.id))
      .where(launchWhere)
      .orderBy(
        orderDir(nativeTokenLaunch.confirmedAt),
        orderDir(nativeTokenLaunch.id),
      )
      .limit(query.limit)
      .offset(offset),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(platformActivity)
      .where(
        and(
          eq(platformActivity.userId, userId),
          eq(platformActivity.category, "launchpad"),
        ),
      ),
    db
      .select()
      .from(platformActivity)
      .where(
        and(
          eq(platformActivity.userId, userId),
          eq(platformActivity.category, "launchpad"),
        ),
      )
      .orderBy(
        orderDir(platformActivity.createdAt),
        orderDir(platformActivity.id),
      )
      .limit(query.limit)
      .offset(offset),
  ]);

  const totalLaunches = Number(launchCountRows[0]?.total ?? 0);
  const graduatedLaunches = Number(launchCountRows[0]?.graduated ?? 0);
  const totalActivity = Number(actCountRows[0]?.count ?? 0);

  return {
    profile: resolved.profile,
    summary: {
      confirmedLaunchesCount: totalLaunches,
      graduatedLaunchesCount: graduatedLaunches,
      attributedFees: getExcludedCreatorFinancialAggregates(),
    },
    tokens: {
      items: launchRows.map(({ launch, asset }) => {
        const hasPerf =
          asset !== null &&
          (asset.priceUsd !== null ||
            asset.liquidityUsd !== null ||
            asset.volume24hUsd !== null);

        return {
          launchId: launch.id,
          network: launch.network,
          launchMechanism: launch.launchMechanism,
          launchProvider: launch.launchProvider,
          tokenMintAddress: launch.tokenMintAddress,
          tokenName: launch.tokenName,
          tokenSymbol: launch.tokenSymbol,
          decimals: launch.decimals,
          initialSupply: launch.initialSupply,
          graduated: launch.graduated,
          txSignature: launch.txSignature ?? null,
          confirmedAt: launch.confirmedAt
            ? launch.confirmedAt.toISOString()
            : null,
          performance: {
            status: hasPerf ? "available" : "unavailable",
            priceUsd: asset?.priceUsd ?? null,
            liquidityUsd: asset?.liquidityUsd ?? null,
            volume24hUsd: asset?.volume24hUsd ?? null,
            change24hPct: asset?.change24hPct ?? null,
            bondingCurveProgressPct: asset?.bondingCurveProgressPct ?? null,
            verificationStatus: asset?.verificationStatus ?? null,
            riskStatus: asset?.riskStatus ?? null,
            tradabilityStatus: asset?.tradabilityStatus ?? null,
            lastUpdatedAt: asset?.lastMarketDataUpdatedAt
              ? asset.lastMarketDataUpdatedAt.toISOString()
              : null,
          },
        };
      }),
      page: query.page,
      limit: query.limit,
      total: totalLaunches,
      hasMore: offset + launchRows.length < totalLaunches,
    },
    activity: {
      items: actRows.map((row) => ({
        id: row.id,
        category: row.category as ActivityCategory,
        eventType: row.eventType,
        title: row.title,
        detail: row.detail,
        metadata: parseActivityMetadata(row.metadata),
        createdAt: row.createdAt.toISOString(),
      })),
      page: query.page,
      limit: query.limit,
      total: totalActivity,
      hasMore: offset + actRows.length < totalActivity,
    },
  };
}
