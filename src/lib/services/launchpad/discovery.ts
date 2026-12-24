import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  assetVerification,
  marketAsset,
  marketPool,
  nativeTokenLaunch,
  poolVerification,
} from "@/lib/db/schema";
import { robinhoodRpcAdapter } from "@/lib/market-engine";
import { getMarketDataSnapshot } from "@/lib/services/market-data";
import { cachedMarketQuery } from "@/lib/services/market-query-cache";
import { getDevnetDbcPoolSnapshot } from "./devnet-dbc-terminal";

export interface LaunchpadDiscoveryItem {
  launchId: string;
  assetId: string | null;
  network: string;
  tokenMintAddress: string;
  tokenName: string;
  tokenSymbol: string;
  decimals: number;
  description: string | null;
  imageUrl: string | null;
  category: string;
  creatorWallet: string;
  launchMechanism: string;
  launchProvider: string;
  authoritiesRevoked: boolean;
  initialSupply: string;
  initialLiquidity: string | null;
  initialBuyAmount: string | null;
  quoteSymbol: string | null;
  poolAddress: string | null;
  txSignature: string | null;
  websiteUrl: string | null;
  xUrl: string | null;
  telegramUrl: string | null;
  discordUrl: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  change24hPct: number | null;
  verificationStatus: string;
  riskStatus: string;
  tradabilityStatus: string;
  graduated: boolean;
  confirmedAt: string | null;
  createdAt: string;
}

export interface ListFirstPartyLaunchesParams {
  network?: "robinhood" | "solana" | "all";
  category?: string;
  search?: string;
  sort?: "newest" | "trending" | "liquidity" | "market_cap";
  page?: number;
  limit?: number;
}

function resolveDisplayImageUrl(
  imageUrl: string | null,
  metadataUri: string,
): string | null {
  if (!imageUrl) return null;
  if (imageUrl.startsWith("data:image/")) {
    return metadataUri.replace("/metadata/", "/image/");
  }
  return imageUrl;
}

export async function listFirstPartyLaunchpadTokens(
  params: ListFirstPartyLaunchesParams = {},
): Promise<{
  items: LaunchpadDiscoveryItem[];
  total: number;
  stats: {
    totalLaunches: number;
    robinhoodLaunches: number;
    totalLiquidityUsd: number | null;
  };
}> {
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(50, Math.max(1, params.limit ?? 24));
  const search = params.search?.trim();
  const cacheKey = `launchpad_discover:${params.network ?? "all"}:${params.category ?? "all"}:${search?.toLowerCase() ?? ""}:${params.sort ?? "newest"}:${page}:${limit}`;
  const ttlMs = search ? 5_000 : 15_000;

  return cachedMarketQuery(cacheKey, ttlMs, async () => {
  const db = getDb();
  const offset = (page - 1) * limit;

  const conditions = [
    eq(nativeTokenLaunch.launchPlatform, "hafnir"),
    inArray(nativeTokenLaunch.launchStatus, ["confirmed", "graduated"]),
  ];

  if (params.network && params.network !== "all") {
    conditions.push(eq(nativeTokenLaunch.network, params.network));
  } else {
    conditions.push(inArray(nativeTokenLaunch.network, ["robinhood", "solana"]));
  }

  if (params.category && params.category !== "all") {
    conditions.push(eq(nativeTokenLaunch.category, params.category));
  }

  if (search) {
    const pattern = `%${search}%`;
    conditions.push(
      or(
        ilike(nativeTokenLaunch.tokenName, pattern),
        ilike(nativeTokenLaunch.tokenSymbol, pattern),
        ilike(nativeTokenLaunch.tokenMintAddress, pattern),
      )!,
    );
  }

  const whereClause = and(...conditions);

  const orderBy =
    params.sort === "trending"
      ? desc(sql`COALESCE(${marketAsset.volume24hUsd}, 0)`)
      : params.sort === "liquidity"
        ? desc(sql`COALESCE(${marketAsset.liquidityUsd}, 0)`)
        : params.sort === "market_cap"
          ? desc(sql`COALESCE(${marketAsset.marketCapUsd}, 0)`)
          : desc(
              sql`COALESCE(${nativeTokenLaunch.confirmedAt}, ${nativeTokenLaunch.createdAt})`,
            );

  const [rows, statsRows] = await Promise.all([
    db
      .select({
        launch: nativeTokenLaunch,
        asset: marketAsset,
      })
      .from(nativeTokenLaunch)
      .leftJoin(marketAsset, eq(nativeTokenLaunch.assetId, marketAsset.id))
      .where(whereClause)
      .orderBy(orderBy, desc(nativeTokenLaunch.createdAt))
      .limit(limit)
      .offset(offset),
    db
      .select({
        totalLaunches: sql<number>`count(*)::int`,
        robinhoodLaunches: sql<number>`count(*) filter (where ${nativeTokenLaunch.network} = 'robinhood')::int`,
        totalLiquidityUsd: sql<number | null>`sum(${marketAsset.liquidityUsd})`,
      })
      .from(nativeTokenLaunch)
      .leftJoin(marketAsset, eq(nativeTokenLaunch.assetId, marketAsset.id))
      .where(
        and(
          eq(nativeTokenLaunch.launchPlatform, "hafnir"),
          inArray(nativeTokenLaunch.launchStatus, ["confirmed", "graduated"]),
          inArray(nativeTokenLaunch.network, ["robinhood", "solana"]),
        ),
      ),
  ]);

  const needCount = page > 1 || rows.length === limit;
  const countRows = needCount
    ? await db
        .select({ count: sql<number>`count(*)::int` })
        .from(nativeTokenLaunch)
        .leftJoin(marketAsset, eq(nativeTokenLaunch.assetId, marketAsset.id))
        .where(whereClause)
    : [];

  const items: LaunchpadDiscoveryItem[] = rows.map(({ launch, asset }) => ({
    launchId: launch.id,
    assetId: launch.assetId ?? null,
    network: launch.network,
    tokenMintAddress: launch.tokenMintAddress,
    tokenName: launch.tokenName,
    tokenSymbol: launch.tokenSymbol,
    decimals: launch.decimals,
    description: launch.description ?? null,
    imageUrl:
      asset?.logoUrl ??
      resolveDisplayImageUrl(launch.imageUrl ?? null, launch.metadataUri),
    category: launch.category,
    creatorWallet: launch.creatorWallet,
    launchMechanism: launch.launchMechanism,
    launchProvider: launch.launchProvider,
    authoritiesRevoked: launch.authoritiesRevoked,
    initialSupply: launch.initialSupply,
    initialLiquidity: launch.initialLiquidity ?? null,
    initialBuyAmount: launch.initialBuyAmount ?? null,
    quoteSymbol: launch.quoteSymbol ?? null,
    poolAddress: launch.poolAddress ?? asset?.primaryPoolAddress ?? null,
    txSignature: launch.txSignature ?? null,
    websiteUrl: launch.websiteUrl ?? null,
    xUrl: launch.xUrl ?? null,
    telegramUrl: launch.telegramUrl ?? null,
    discordUrl: launch.discordUrl ?? null,
    priceUsd: asset?.priceUsd ?? null,
    marketCapUsd: asset?.marketCapUsd ?? null,
    liquidityUsd: asset?.liquidityUsd ?? null,
    volume24hUsd: asset?.volume24hUsd ?? null,
    change24hPct: asset?.change24hPct ?? null,
    verificationStatus: asset?.verificationStatus ?? "verified",
    riskStatus: asset?.riskStatus ?? "low",
    tradabilityStatus: asset?.tradabilityStatus ?? "unavailable",
    graduated: launch.graduated,
    confirmedAt: launch.confirmedAt ? launch.confirmedAt.toISOString() : null,
    createdAt: launch.createdAt.toISOString(),
  }));

  const statsRow = statsRows[0];

  return {
    items,
    total: needCount ? Number(countRows[0]?.count ?? 0) : rows.length,
    stats: {
      totalLaunches: Number(statsRow?.totalLaunches ?? 0),
      robinhoodLaunches: Number(statsRow?.robinhoodLaunches ?? 0),
      totalLiquidityUsd:
        statsRow?.totalLiquidityUsd !== null &&
        statsRow?.totalLiquidityUsd !== undefined
          ? Number(statsRow.totalLiquidityUsd)
          : null,
    },
  };
  });
}

export interface PublicTokenProfileData {
  launch: {
    id: string;
    network: string;
    creatorWallet: string;
    launchMechanism: string;
    launchProvider: string;
    launchStatus: string;
    category: string;
    tokenMintAddress: string;
    tokenName: string;
    tokenSymbol: string;
    decimals: number;
    description: string | null;
    imageUrl: string | null;
    metadataUri: string;
    websiteUrl: string | null;
    xUrl: string | null;
    telegramUrl: string | null;
    discordUrl: string | null;
    initialSupply: string;
    initialLiquidity: string | null;
    initialBuyAmount: string | null;
    quoteSymbol: string | null;
    authoritiesRevoked: boolean;
    poolAddress: string | null;
    txSignature: string | null;
    setupTxSignature: string | null;
    initialBuyTxSignature: string | null;
    creationFeeTxHash: string | null;
    creationFeeUsdAmount: string | null;
    confirmedAt: string | null;
    createdAt: string;
  };
  market: {
    priceUsd: number | null;
    priceEth: number | null;
    marketCapUsd: number | null;
    liquidityUsd: number | null;
    volume24hUsd: number | null;
    change24hPct: number | null;
    verificationStatus: string;
    riskStatus: string;
    tradabilityStatus: string;
    publicTradingEnabled: boolean;
  };
  pool: {
    poolAddress: string | null;
    dexId: string | null;
    feeTierBps: number | null;
    quoteSymbol: string | null;
    wethBalanceFormatted: string | null;
    tokenBalanceFormatted: string | null;
    sqrtPriceX96: string | null;
    tick: number | null;
    liquidity: string | null;
  };
  verification: {
    verificationStatus: string;
    tradabilityStatus: string;
    riskStatus: string;
    poolQualityStatus: string | null;
    poolReason: string | null;
    riskIndicators: Array<{
      code: string;
      severity: string;
      description: string;
    }>;
  } | null;
}

export async function getPublicLaunchTokenProfile(
  network: "robinhood" | "solana" | "solana-devnet",
  address: string,
): Promise<PublicTokenProfileData | null> {
  const db = getDb();
  const trimmed = address.trim();

  const addressMatch =
    network === "robinhood"
      ? sql`lower(${nativeTokenLaunch.tokenMintAddress}) = lower(${trimmed})`
      : eq(nativeTokenLaunch.tokenMintAddress, trimmed);

  const rows = await db
    .select({
      launch: nativeTokenLaunch,
      asset: marketAsset,
    })
    .from(nativeTokenLaunch)
    .leftJoin(marketAsset, eq(nativeTokenLaunch.assetId, marketAsset.id))
    .where(
      and(
        eq(nativeTokenLaunch.network, network),
        eq(nativeTokenLaunch.launchPlatform, "hafnir"),
        inArray(nativeTokenLaunch.launchStatus, ["confirmed", "graduated"]),
        addressMatch,
      ),
    )
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  const { launch, asset } = row;

  const [poolRow, latestVerification, latestPoolVer] = asset
    ? await Promise.all([
        db.query.marketPool.findFirst({
          where: eq(marketPool.baseAssetId, asset.id),
          orderBy: desc(marketPool.lastObservedAt),
        }),
        db.query.assetVerification.findFirst({
          where: eq(assetVerification.assetId, asset.id),
          orderBy: desc(assetVerification.verifiedAt),
        }),
        db.query.poolVerification.findFirst({
          where: eq(poolVerification.network, network),
          orderBy: desc(poolVerification.verifiedAt),
        }),
      ])
    : [null, null, null];

  // For Robinhood Chain tokens, enrich with live on-chain RPC pool state when available
  let livePriceEth: number | null = null;
  let livePriceUsd: number | null = asset?.priceUsd ?? null;
  let liveLiquidityUsd: number | null = asset?.liquidityUsd ?? null;
  let liveMarketCapUsd: number | null = asset?.marketCapUsd ?? null;
  let wethBalanceFormatted: string | null = null;
  let tokenBalanceFormatted: string | null = null;
  let sqrtPriceX96: string | null = null;
  let tick: number | null = null;
  let liquidity: string | null = null;

  if (network === "robinhood") {
    try {
      const snapshot = await getMarketDataSnapshot().catch(() => null);
      const ethPriceUsd =
        snapshot?.status === "live" &&
        typeof snapshot.nativePricesUsd?.ETH === "number" &&
        snapshot.nativePricesUsd.ETH > 0
          ? snapshot.nativePricesUsd.ETH
          : null;

      const poolStateRes = await robinhoodRpcAdapter.getUniswapV3PoolState(
        launch.tokenMintAddress,
        {
          poolAddress: launch.poolAddress ?? poolRow?.poolAddress ?? undefined,
          ethPriceUsd,
        },
      );
      if (poolStateRes.status === "live" && poolStateRes.data) {
        const s = poolStateRes.data;
        livePriceEth = s.priceEth;
        if (s.priceUsd !== null) livePriceUsd = s.priceUsd;
        if (s.liquidityUsd !== null) liveLiquidityUsd = s.liquidityUsd;
        if (s.marketCapUsd !== null) liveMarketCapUsd = s.marketCapUsd;
        wethBalanceFormatted = s.wethBalanceFormatted;
        tokenBalanceFormatted = s.tokenBalanceFormatted;
        sqrtPriceX96 = s.sqrtPriceX96;
        tick = s.tick;
        liquidity = s.liquidity;
      }
    } catch {
      // Non-fatal: fall back to persisted DB values
    }
  }

  if (network === "solana-devnet") {
    try {
      const devnetSnap = await getDevnetDbcPoolSnapshot({
        mintAddress: launch.tokenMintAddress,
        poolAddress: launch.poolAddress ?? null,
      });
      if (devnetSnap) {
        if (devnetSnap.priceUsd !== null) livePriceUsd = devnetSnap.priceUsd;
        if (devnetSnap.liquidityUsd !== null) liveLiquidityUsd = devnetSnap.liquidityUsd;
        if (devnetSnap.marketCapUsd !== null) liveMarketCapUsd = devnetSnap.marketCapUsd;
        tokenBalanceFormatted = devnetSnap.baseReserveFormatted;
      }
    } catch {
      // Non-fatal: fall back to persisted launch record
    }
  }

  let parsedIndicators: Array<{
    code: string;
    severity: string;
    description: string;
  }> = [];
  let poolQualityStatus: string | null = latestPoolVer?.qualityStatus ?? null;
  let poolReason: string | null = null;

  if (latestVerification) {
    try {
      const rawIndicators = JSON.parse(
        latestVerification.riskIndicatorsJson,
      ) as Array<{ code: string; severity: string; description: string }>;
      parsedIndicators = rawIndicators.map((i) => ({
        code: i.code,
        severity: i.severity,
        description: i.description,
      }));
    } catch {
      parsedIndicators = [];
    }
    try {
      const rawPools = JSON.parse(
        latestVerification.poolVerificationJson,
      ) as Array<{ qualityStatus?: string; reason?: string | null }>;
      if (rawPools[0]) {
        poolQualityStatus = rawPools[0].qualityStatus ?? poolQualityStatus;
        poolReason = rawPools[0].reason ?? null;
      }
    } catch {
      // ignore
    }
  }

  const publicTradingEnabled =
    network === "solana-devnet"
      ? true
      : network === "robinhood"
        ? process.env.ROBINHOOD_TRADING_ENABLED?.trim().toLowerCase() === "true"
        : process.env.SOLANA_TRADING_ENABLED?.trim().toLowerCase() === "true";

  return {
    launch: {
      id: launch.id,
      network: launch.network,
      creatorWallet: launch.creatorWallet,
      launchMechanism: launch.launchMechanism,
      launchProvider: launch.launchProvider,
      launchStatus: launch.launchStatus,
      category: launch.category,
      tokenMintAddress: launch.tokenMintAddress,
      tokenName: launch.tokenName,
      tokenSymbol: launch.tokenSymbol,
      decimals: launch.decimals,
      description: launch.description ?? null,
      imageUrl:
        asset?.logoUrl ??
        resolveDisplayImageUrl(launch.imageUrl ?? null, launch.metadataUri),
      metadataUri: launch.metadataUri,
      websiteUrl: launch.websiteUrl ?? null,
      xUrl: launch.xUrl ?? null,
      telegramUrl: launch.telegramUrl ?? null,
      discordUrl: launch.discordUrl ?? null,
      initialSupply: launch.initialSupply,
      initialLiquidity: launch.initialLiquidity ?? null,
      initialBuyAmount: launch.initialBuyAmount ?? null,
      quoteSymbol: launch.quoteSymbol ?? null,
      authoritiesRevoked: launch.authoritiesRevoked,
      poolAddress: launch.poolAddress ?? poolRow?.poolAddress ?? null,
      txSignature: launch.txSignature ?? null,
      setupTxSignature: launch.setupTxSignature ?? null,
      initialBuyTxSignature: launch.initialBuyTxSignature ?? null,
      creationFeeTxHash: launch.creationFeeTxHash ?? null,
      creationFeeUsdAmount: launch.creationFeeUsdAmount ?? null,
      confirmedAt: launch.confirmedAt ? launch.confirmedAt.toISOString() : null,
      createdAt: launch.createdAt.toISOString(),
    },
    market: {
      priceUsd: livePriceUsd,
      priceEth: livePriceEth,
      marketCapUsd: liveMarketCapUsd,
      liquidityUsd: liveLiquidityUsd,
      volume24hUsd: asset?.volume24hUsd ?? poolRow?.volume24hUsd ?? null,
      change24hPct: asset?.change24hPct ?? null,
      verificationStatus: asset?.verificationStatus ?? "verified",
      riskStatus: asset?.riskStatus ?? "low",
      tradabilityStatus: asset?.tradabilityStatus ?? "unavailable",
      publicTradingEnabled,
    },
    pool: {
      poolAddress: launch.poolAddress ?? poolRow?.poolAddress ?? null,
      dexId: poolRow?.dexId ?? launch.launchProvider,
      feeTierBps: poolRow?.feeTierBps ?? (network === "robinhood" ? 30 : null),
      quoteSymbol: poolRow?.quoteSymbol ?? launch.quoteSymbol ?? "ETH",
      wethBalanceFormatted,
      tokenBalanceFormatted,
      sqrtPriceX96,
      tick,
      liquidity,
    },
    verification: latestVerification
      ? {
          verificationStatus: latestVerification.verificationStatus,
          tradabilityStatus: latestVerification.tradabilityStatus,
          riskStatus: latestVerification.riskStatus,
          poolQualityStatus,
          poolReason,
          riskIndicators: parsedIndicators,
        }
      : null,
  };
}
