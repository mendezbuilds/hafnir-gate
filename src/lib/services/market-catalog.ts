import crypto from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { and, desc, eq, ilike, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { getAddress, isAddress } from "viem";
import { z } from "zod";
import { getDb } from "@/lib/db";
import {
  ingestionEvent,
  marketAsset,
  marketPool,
  nativeTokenLaunch,
} from "@/lib/db/schema";
import {
  buildSpotCanonicalId,
  isBondingCurveDexId,
  isListedSpotDexId,
  type ChainNetworkId,
  type SpotAsset,
} from "@/lib/market-engine";
import {
  cachedMarketQuery,
  invalidateMarketQueryCache,
} from "./market-query-cache";

export const CATALOG_NETWORKS = ["solana", "robinhood"] as const;
export type CatalogNetwork = (typeof CATALOG_NETWORKS)[number];

export const ASSET_ORIGINS = [
  "pumpfun",
  "raydium",
  "meteora",
  "robinhood_dex",
  "hafnir_bonding",
  "hafnir_instant_pool",
  "unknown",
] as const;
export type AssetOrigin = (typeof ASSET_ORIGINS)[number];

export const VERIFICATION_STATUSES = [
  "discovered",
  "verified",
  "flagged",
] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const RISK_STATUSES = [
  "unassessed",
  "low",
  "medium",
  "high",
] as const;
export type RiskStatus = (typeof RISK_STATUSES)[number];

export const TRADABILITY_STATUSES = [
  "unverified",
  "tradable",
  "restricted",
  "non_tradable",
] as const;
export type TradabilityStatus = (typeof TRADABILITY_STATUSES)[number];

export type MarketAssetRow = typeof marketAsset.$inferSelect;
export type MarketPoolRow = typeof marketPool.$inferSelect;

export const upsertMarketAssetSchema = z.object({
  network: z.enum(CATALOG_NETWORKS),
  address: z.string().trim().min(3).max(128),
  name: z.string().trim().min(1).max(120),
  symbol: z.string().trim().min(1).max(32),
  decimals: z.number().int().min(0).max(36).nullable().optional(),
  logoUrl: z.string().url().nullable().optional(),
  metadataUri: z.string().max(512).nullable().optional(),
  origin: z.enum(ASSET_ORIGINS).default("unknown"),
  launchPlatform: z.string().trim().max(64).nullable().optional(),
  mintAuthority: z.string().trim().max(128).nullable().optional(),
  freezeAuthority: z.string().trim().max(128).nullable().optional(),
  verificationStatus: z.enum(VERIFICATION_STATUSES).optional(),
  riskStatus: z.enum(RISK_STATUSES).optional(),
  priceUsd: z.number().finite().nonnegative().nullable().optional(),
  marketCapUsd: z.number().finite().nonnegative().nullable().optional(),
  liquidityUsd: z.number().finite().nonnegative().nullable().optional(),
  volume24hUsd: z.number().finite().nonnegative().nullable().optional(),
  change24hPct: z.number().finite().nullable().optional(),
  bondingCurveProgressPct: z.number().finite().min(0).max(100).nullable().optional(),
  graduated: z.boolean().optional(),
  authoritativeGraduation: z.boolean().optional(),
  primaryPoolAddress: z.string().trim().max(128).nullable().optional(),
  providerSource: z.string().trim().max(64).nullable().optional(),
  tokenCreatedAt: z.date().nullable().optional(),
  observedAt: z.date().nullable().optional(),
  lastCurveAttemptAt: z.date().nullable().optional(),
  curveFailureCount: z.number().int().min(0).optional(),
});

export type UpsertMarketAssetInput = z.infer<typeof upsertMarketAssetSchema>;

export const upsertMarketPoolSchema = z.object({
  network: z.enum(CATALOG_NETWORKS),
  poolAddress: z.string().trim().min(3).max(128),
  baseAssetId: z.string().trim().min(1),
  quoteAssetId: z.string().trim().nullable().optional(),
  quoteSymbol: z.string().trim().min(1).max(32),
  quoteAddress: z.string().trim().min(1).max(128),
  dexId: z.string().trim().min(1).max(64),
  feeTierBps: z.number().int().min(0).max(100_000).nullable().optional(),
  priceUsd: z.number().finite().nonnegative().nullable().optional(),
  marketCapUsd: z.number().finite().nonnegative().nullable().optional(),
  liquidityUsd: z.number().finite().nonnegative().nullable().optional(),
  volume24hUsd: z.number().finite().nonnegative().nullable().optional(),
  poolCreatedAt: z.date().nullable().optional(),
  observedAt: z.date().nullable().optional(),
  providerSource: z.string().trim().min(1).max(64),
});

export type UpsertMarketPoolInput = z.infer<typeof upsertMarketPoolSchema>;

export function validateAndNormalizeCatalogAddress(
  network: CatalogNetwork,
  rawAddress: string,
): { address: string; addressNormalized: string } {
  const trimmed = rawAddress.trim();
  if (network === "solana") {
    const pk = new PublicKey(trimmed);
    const canonical = pk.toBase58();
    return { address: canonical, addressNormalized: canonical };
  }
  if (!isAddress(trimmed)) {
    throw new Error(`Invalid EVM address for ${network}: ${rawAddress}`);
  }
  const checksummed = getAddress(trimmed);
  return {
    address: checksummed,
    addressNormalized: checksummed.toLowerCase(),
  };
}

export function classifyOriginFromDexOrProgram(
  network: CatalogNetwork,
  dexOrProgram?: string | null,
): AssetOrigin {
  const val = (dexOrProgram ?? "").toLowerCase();
  if (network === "robinhood") {
    if (
      val.includes("robinhood") ||
      val.includes("uniswap") ||
      val.includes("pancake") ||
      val.includes("robinswap")
    ) {
      return "robinhood_dex";
    }
    return "unknown";
  }
  if (val.includes("pump") || val === "6ef8rrecthr5dkzon8nwu78hrvfckubj14m5ubewf6p") {
    return "pumpfun";
  }
  if (val.includes("raydium")) return "raydium";
  if (val.includes("meteora")) return "meteora";
  return "unknown";
}

export function isFirstPartyHafnirOrigin(
  origin: string | null | undefined,
): boolean {
  return origin === "hafnir_bonding" || origin === "hafnir_instant_pool";
}

/**
 * Normalizes a Unix timestamp (seconds, milliseconds, ISO string, or Date) into epoch ms.
 * Handles seconds vs milliseconds consistently; returns null for invalid/non-positive values.
 */
export function normalizeUnixTimestampMs(
  ts: number | string | Date | null | undefined,
): number | null {
  if (ts === null || ts === undefined) return null;
  if (ts instanceof Date) {
    const ms = ts.getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  if (typeof ts === "string") {
    const trimmed = ts.trim();
    if (!trimmed) return null;
    const asNum = Number(trimmed);
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum < 100_000_000_000 ? asNum * 1000 : asNum;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  if (typeof ts === "number" && Number.isFinite(ts) && ts > 0) {
    return ts < 100_000_000_000 ? ts * 1000 : ts;
  }
  return null;
}

export function mapCatalogAssetToSpotAsset(row: MarketAssetRow): SpotAsset {
  const resolvedDexId = isFirstPartyHafnirOrigin(row.origin)
    ? (row.providerSource ?? row.origin)
    : (row.launchPlatform ?? row.origin);

  return {
    kind: "spot",
    canonicalId: row.canonicalId,
    network: row.network as ChainNetworkId,
    address: row.address,
    addressNormalized: row.addressNormalized,
    name: row.name,
    symbol: row.symbol,
    decimals: row.decimals ?? (row.network === "solana" ? 6 : 18),
    metadata: {
      logoUrl: row.logoUrl,
      verified: row.verificationStatus === "verified",
    },
    primaryPoolAddress: row.primaryPoolAddress,
    dexId: resolvedDexId,
    origin: row.origin,
    priceUsd: row.priceUsd,
    marketCapUsd: row.marketCapUsd ?? null,
    liquidityUsd: row.liquidityUsd,
    liquidityType:
      row.liquidityUsd === null
        ? null
        : !row.graduated &&
          (row.origin === "pumpfun" ||
            row.origin === "hafnir_bonding" ||
            isBondingCurveDexId(resolvedDexId))
          ? "bonding_curve"
          : "amm_pool",
    volume24hUsd: row.volume24hUsd,
    change24hPct: row.change24hPct,
    graduated: row.graduated,
    bondingCurve:
      row.bondingCurveProgressPct !== null &&
        Number.isFinite(row.bondingCurveProgressPct)
        ? {
          program: "pump-fun",
          progressPct: row.bondingCurveProgressPct,
          virtualSolReserves: "0",
          virtualTokenReserves: "0",
          realSolReserves: null,
          realTokenReserves: null,
          graduated: row.graduated,
          pumpSwapPoolAddress: row.graduated ? row.primaryPoolAddress : null,
          updatedAt: row.updatedAt.getTime(),
        }
        : null,
    provider: row.providerSource ?? "HAFNIR Catalog",
    verificationSummary: {
      verificationStatus: row.verificationStatus,
      tradabilityStatus: row.tradabilityStatus,
      riskStatus: row.riskStatus,
    },
    createdAt: (row.tokenCreatedAt ?? row.firstDiscoveredAt).getTime(),
    updatedAt: (row.lastMarketDataUpdatedAt ?? row.updatedAt).getTime(),
  };
}

/**
 * Checks whether an ingestion eventKey has already completed persistence.
 * Safe read-only pre-flight check; never mutates state on transient failures.
 */
export async function hasIngestionEvent(eventKey: string): Promise<boolean> {
  const db = getDb();
  const ingestionQuery = db.query?.ingestionEvent;
  if (typeof ingestionQuery?.findFirst !== "function") return false;
  const existing = await ingestionQuery.findFirst({
    where: eq(ingestionEvent.eventKey, eventKey),
    columns: { id: true },
  });
  return Boolean(existing);
}

/**
 * Records an ingestion event atomically for replay protection and deduplication.
 * Returns { accepted: false } if the exact eventKey was already processed.
 */
export async function recordIngestionEvent(params: {
  eventKey: string;
  network: CatalogNetwork;
  source: string;
  txSignature?: string | null;
  eventTimestamp?: Date;
}): Promise<{ accepted: boolean }> {
  const db = getDb();
  const inserted = await db
    .insert(ingestionEvent)
    .values({
      id: crypto.randomUUID(),
      eventKey: params.eventKey,
      network: params.network,
      source: params.source,
      txSignature: params.txSignature ?? null,
      eventTimestamp: params.eventTimestamp ?? new Date(),
    })
    .onConflictDoNothing({ target: ingestionEvent.eventKey })
    .returning({ id: ingestionEvent.id });

  return { accepted: inserted.length > 0 };
}

/**
 * Batched variant of `recordIngestionEvent` for high-throughput webhook processing.
 * Returns the set of `eventKey` values newly inserted (not duplicates).
 */
export async function recordIngestionEventsBatch(
  events: Array<{
    eventKey: string;
    network: CatalogNetwork;
    source: string;
    txSignature?: string | null;
    eventTimestamp?: Date;
  }>,
): Promise<Set<string>> {
  if (events.length === 0) return new Set();
  const deduped = new Map<string, (typeof events)[number]>();
  for (const ev of events) {
    if (!deduped.has(ev.eventKey)) {
      deduped.set(ev.eventKey, ev);
    }
  }
  const uniqueEvents = Array.from(deduped.values());
  const db = getDb();
  const inserted = await db
    .insert(ingestionEvent)
    .values(
      uniqueEvents.map((ev) => ({
        id: crypto.randomUUID(),
        eventKey: ev.eventKey,
        network: ev.network,
        source: ev.source,
        txSignature: ev.txSignature ?? null,
        eventTimestamp: ev.eventTimestamp ?? new Date(),
      })),
    )
    .onConflictDoNothing({ target: ingestionEvent.eventKey })
    .returning({ eventKey: ingestionEvent.eventKey });

  return new Set(inserted.map((r) => r.eventKey));
}

/**
 * Upserts a token into the global `market_asset` catalog.
 * Preserves earlier discovery/creation timestamps on out-of-order events and never auto-marks tokens as tradable.
 */
export async function upsertMarketAsset(
  input: UpsertMarketAssetInput,
): Promise<MarketAssetRow> {
  const parsed = upsertMarketAssetSchema.parse(input);
  const { address, addressNormalized } = validateAndNormalizeCatalogAddress(
    parsed.network,
    parsed.address,
  );
  const canonicalId = buildSpotCanonicalId(parsed.network, address);
  const db = getDb();
  const now = new Date();
  const incomingObservedAt = parsed.observedAt ?? null;
  const hasMarketMetrics =
    parsed.priceUsd != null ||
    parsed.marketCapUsd != null ||
    parsed.liquidityUsd != null ||
    parsed.volume24hUsd != null ||
    parsed.change24hPct != null;

  let existing = await db.query.marketAsset.findFirst({
    where: and(
      eq(marketAsset.network, parsed.network),
      eq(marketAsset.addressNormalized, addressNormalized),
    ),
  });

  if (!existing) {
    const [created] = await db
      .insert(marketAsset)
      .values({
        id: crypto.randomUUID(),
        network: parsed.network,
        address,
        addressNormalized,
        canonicalId,
        name: parsed.name,
        symbol: parsed.symbol,
        decimals: parsed.decimals ?? null,
        logoUrl: parsed.logoUrl ?? null,
        metadataUri: parsed.metadataUri ?? null,
        origin: parsed.origin,
        launchPlatform: parsed.launchPlatform ?? null,
        mintAuthority: parsed.mintAuthority ?? null,
        freezeAuthority: parsed.freezeAuthority ?? null,
        verificationStatus: parsed.verificationStatus ?? "discovered",
        riskStatus: parsed.riskStatus ?? "unassessed",
        // Never mark newly discovered tokens tradable automatically
        tradabilityStatus: "unverified",
        priceUsd: parsed.priceUsd ?? null,
        marketCapUsd: parsed.marketCapUsd ?? null,
        liquidityUsd: parsed.liquidityUsd ?? null,
        volume24hUsd: parsed.volume24hUsd ?? null,
        change24hPct: parsed.change24hPct ?? null,
        bondingCurveProgressPct: parsed.bondingCurveProgressPct ?? null,
        graduated:
          parsed.graduated === true && !isBondingCurveDexId(parsed.launchPlatform),
        primaryPoolAddress: parsed.primaryPoolAddress ?? null,
        providerSource: parsed.providerSource ?? null,
        tokenCreatedAt: parsed.tokenCreatedAt ?? null,
        firstDiscoveredAt: now,
        lastMetadataUpdatedAt: now,
        lastMarketDataUpdatedAt: hasMarketMetrics
          ? (incomingObservedAt ?? now)
          : null,
        lastCurveAttemptAt: parsed.lastCurveAttemptAt ?? null,
        curveFailureCount: parsed.curveFailureCount ?? 0,
      })
      .onConflictDoNothing({
        target: [marketAsset.network, marketAsset.addressNormalized],
      })
      .returning();

    if (created) return created;

    // Concurrent worker won the INSERT race; re-fetch the committed row before fallback UPDATE.
    existing = await db.query.marketAsset.findFirst({
      where: and(
        eq(marketAsset.network, parsed.network),
        eq(marketAsset.addressNormalized, addressNormalized),
      ),
    });
  }

  const storedObservedAt = existing?.lastMarketDataUpdatedAt ?? null;
  const canOverwriteMarketMetrics =
    storedObservedAt === null ||
    (incomingObservedAt !== null &&
      incomingObservedAt.getTime() >= storedObservedAt.getTime());

  const resolvedOrigin =
    existing && existing.origin !== "unknown"
      ? existing.origin
      : parsed.origin;

  const earliestCreatedAt =
    existing?.tokenCreatedAt && parsed.tokenCreatedAt
      ? existing.tokenCreatedAt < parsed.tokenCreatedAt
        ? existing.tokenCreatedAt
        : parsed.tokenCreatedAt
      : existing?.tokenCreatedAt ?? parsed.tokenCreatedAt ?? null;

  const isPlaceholderName = (val: string) =>
    val === "Unknown Token" ||
    val.trim() === "" ||
    /^Pump\.fun\s+[1-9A-HJ-NP-Za-km-z]{4,8}$/i.test(val.trim());
  const isPlaceholderSymbol = (val: string, addr: string) =>
    val === "UNKNOWN" ||
    val.trim() === "" ||
    val.trim().toUpperCase() === addr.slice(0, 6).toUpperCase();

  const isCurvePlatform = isBondingCurveDexId(parsed.launchPlatform);
  const isAuthoritativeGraduationPromotion =
    resolvedOrigin !== "hafnir_instant_pool" &&
    Boolean(parsed.authoritativeGraduation) &&
    parsed.graduated === true &&
    !isCurvePlatform;

  const resolvedGraduated = (() => {
    if (resolvedOrigin === "hafnir_instant_pool") {
      return false;
    }
    // An authoritative on-chain graduation event (e.g. Helius migrate/create_pool)
    // must always promote graduated=true even if a provider sync wrote a millisecond-newer
    // lastMarketDataUpdatedAt than Solana's whole-second blockTime.
    if (isAuthoritativeGraduationPromotion) {
      return true;
    }
    if (!canOverwriteMarketMetrics) {
      return existing?.graduated ?? false;
    }
    if (parsed.authoritativeGraduation) {
      return parsed.graduated === true && !isCurvePlatform;
    }
    if (isCurvePlatform && parsed.graduated === false) {
      return false;
    }
    if (parsed.graduated === true && !isCurvePlatform) {
      return true;
    }
    return existing?.graduated ?? false;
  })();

  const incomingIsListedDex = isListedSpotDexId(parsed.launchPlatform);
  const existingIsCurveDex = isBondingCurveDexId(existing?.launchPlatform);
  const lockedLaunchPlatform = isFirstPartyHafnirOrigin(resolvedOrigin)
    ? "hafnir"
    : resolvedGraduated && incomingIsListedDex
      ? parsed.launchPlatform!
      : canOverwriteMarketMetrics
        ? (parsed.launchPlatform ?? existing?.launchPlatform ?? null)
        : existingIsCurveDex && incomingIsListedDex
          ? parsed.launchPlatform!
          : (existing?.launchPlatform ?? parsed.launchPlatform ?? null);

  const [updated] = await db
    .update(marketAsset)
    .set({
      name:
        !isPlaceholderName(parsed.name) || !existing?.name
          ? parsed.name
          : existing.name,
      symbol:
        !isPlaceholderSymbol(parsed.symbol, address) || !existing?.symbol
          ? parsed.symbol
          : existing.symbol,
      decimals: parsed.decimals ?? existing?.decimals ?? null,
      logoUrl: parsed.logoUrl ?? existing?.logoUrl ?? null,
      metadataUri: parsed.metadataUri ?? existing?.metadataUri ?? null,
      origin: resolvedOrigin,
      launchPlatform: lockedLaunchPlatform,
      mintAuthority:
        parsed.mintAuthority !== undefined
          ? parsed.mintAuthority
          : existing?.mintAuthority ?? null,
      freezeAuthority:
        parsed.freezeAuthority !== undefined
          ? parsed.freezeAuthority
          : existing?.freezeAuthority ?? null,
      priceUsd:
        canOverwriteMarketMetrics && parsed.priceUsd != null
          ? parsed.priceUsd
          : existing?.priceUsd ?? parsed.priceUsd ?? null,
      marketCapUsd:
        canOverwriteMarketMetrics && parsed.marketCapUsd != null
          ? parsed.marketCapUsd
          : existing?.marketCapUsd ?? parsed.marketCapUsd ?? null,
      liquidityUsd:
        canOverwriteMarketMetrics && parsed.liquidityUsd != null
          ? parsed.liquidityUsd
          : existing?.liquidityUsd ?? parsed.liquidityUsd ?? null,
      volume24hUsd:
        canOverwriteMarketMetrics && parsed.volume24hUsd != null
          ? parsed.volume24hUsd
          : existing?.volume24hUsd ?? parsed.volume24hUsd ?? null,
      change24hPct:
        canOverwriteMarketMetrics && parsed.change24hPct != null
          ? parsed.change24hPct
          : existing?.change24hPct ?? parsed.change24hPct ?? null,
      bondingCurveProgressPct:
        canOverwriteMarketMetrics && parsed.bondingCurveProgressPct != null
          ? parsed.bondingCurveProgressPct
          : existing?.bondingCurveProgressPct ??
          parsed.bondingCurveProgressPct ??
          null,
      graduated: resolvedGraduated,
      primaryPoolAddress:
        isAuthoritativeGraduationPromotion && !existing?.graduated
          ? (parsed.primaryPoolAddress ?? existing?.primaryPoolAddress ?? null)
          : canOverwriteMarketMetrics
            ? (parsed.primaryPoolAddress ?? existing?.primaryPoolAddress ?? null)
            : (existing?.primaryPoolAddress ?? parsed.primaryPoolAddress ?? null),
      providerSource: parsed.providerSource ?? existing?.providerSource ?? null,
      tokenCreatedAt: earliestCreatedAt,
      lastMetadataUpdatedAt: now,
      lastMarketDataUpdatedAt:
        canOverwriteMarketMetrics && hasMarketMetrics
          ? (incomingObservedAt ?? storedObservedAt ?? now)
          : storedObservedAt,
      lastCurveAttemptAt:
        parsed.lastCurveAttemptAt !== undefined
          ? parsed.lastCurveAttemptAt
          : existing?.lastCurveAttemptAt ?? null,
      curveFailureCount:
        parsed.curveFailureCount !== undefined
          ? parsed.curveFailureCount
          : existing?.curveFailureCount ?? 0,
    })
    .where(
      and(
        eq(marketAsset.network, parsed.network),
        eq(marketAsset.addressNormalized, addressNormalized),
      ),
    )
    .returning();

  return updated!;
}

/**
 * Upserts a liquidity pool into `market_pool` and updates the parent `market_asset` primary pool if appropriate.
 */
export async function upsertMarketPool(
  input: UpsertMarketPoolInput,
): Promise<MarketPoolRow> {
  const parsed = upsertMarketPoolSchema.parse(input);
  const { address: poolAddress, addressNormalized: poolAddressNormalized } =
    validateAndNormalizeCatalogAddress(parsed.network, parsed.poolAddress);
  const normalizedQuoteAddress =
    parsed.network === "robinhood"
      ? validateAndNormalizeCatalogAddress(parsed.network, parsed.quoteAddress).address
      : parsed.quoteAddress.trim();

  const db = getDb();
  const now = new Date();

  const existing = await db.query.marketPool.findFirst({
    where: and(
      eq(marketPool.network, parsed.network),
      eq(marketPool.poolAddressNormalized, poolAddressNormalized),
    ),
  });

  let poolRow: MarketPoolRow;

  if (!existing) {
    const [created] = await db
      .insert(marketPool)
      .values({
        id: crypto.randomUUID(),
        network: parsed.network,
        poolAddress,
        poolAddressNormalized,
        baseAssetId: parsed.baseAssetId,
        quoteAssetId: parsed.quoteAssetId ?? null,
        quoteSymbol: parsed.quoteSymbol,
        quoteAddress: normalizedQuoteAddress,
        dexId: parsed.dexId,
        feeTierBps: parsed.feeTierBps ?? null,
        priceUsd: parsed.priceUsd ?? null,
        liquidityUsd: parsed.liquidityUsd ?? null,
        volume24hUsd: parsed.volume24hUsd ?? null,
        poolCreatedAt: parsed.poolCreatedAt ?? null,
        firstObservedAt: now,
        lastObservedAt: now,
        isActive: true,
        providerSource: parsed.providerSource,
      })
      .onConflictDoNothing({
        target: [marketPool.network, marketPool.poolAddressNormalized],
      })
      .returning();

    if (created) {
      poolRow = created;
    } else {
      const refetch = await db.query.marketPool.findFirst({
        where: and(
          eq(marketPool.network, parsed.network),
          eq(marketPool.poolAddressNormalized, poolAddressNormalized),
        ),
      });
      poolRow = refetch!;
    }
  } else {
    const shouldRepairQuote =
      existing.quoteAddress === "0x0000000000000000000000000000000000000000" ||
      (normalizedQuoteAddress !== "0x0000000000000000000000000000000000000000" &&
        existing.quoteAddress !== normalizedQuoteAddress);

    const [updated] = await db
      .update(marketPool)
      .set({
        dexId: parsed.dexId,
        quoteSymbol: shouldRepairQuote ? parsed.quoteSymbol : existing.quoteSymbol,
        quoteAddress: shouldRepairQuote
          ? normalizedQuoteAddress
          : existing.quoteAddress,
        priceUsd: parsed.priceUsd ?? existing.priceUsd,
        liquidityUsd: parsed.liquidityUsd ?? existing.liquidityUsd,
        volume24hUsd: parsed.volume24hUsd ?? existing.volume24hUsd,
        poolCreatedAt: existing.poolCreatedAt ?? parsed.poolCreatedAt ?? null,
        lastObservedAt: now,
        providerSource: parsed.providerSource,
      })
      .where(eq(marketPool.id, existing.id))
      .returning();
    poolRow = updated!;
  }

  // Promote primary pool on parent asset if missing or higher liquidity
  const parentAsset = await db.query.marketAsset.findFirst({
    where: eq(marketAsset.id, parsed.baseAssetId),
  });
  if (parentAsset) {
    const shouldPromote =
      !parentAsset.primaryPoolAddress ||
      (parsed.liquidityUsd ?? 0) > (parentAsset.liquidityUsd ?? 0);
    if (shouldPromote) {
      const incomingObservedAt = parsed.observedAt ?? null;
      const storedObservedAt = parentAsset.lastMarketDataUpdatedAt ?? null;
      const canPromoteMetrics =
        storedObservedAt === null ||
        (incomingObservedAt !== null &&
          incomingObservedAt.getTime() >= storedObservedAt.getTime());
      const poolConfirmsGraduation =
        !isBondingCurveDexId(parsed.dexId) &&
        isListedSpotDexId(parsed.dexId) &&
        parentAsset.origin !== "hafnir_instant_pool";
      const shouldPromoteLaunchPlatform =
        poolConfirmsGraduation &&
        !isFirstPartyHafnirOrigin(parentAsset.origin) &&
        (parentAsset.launchPlatform == null ||
          isBondingCurveDexId(parentAsset.launchPlatform) ||
          canPromoteMetrics);
      await db
        .update(marketAsset)
        .set({
          primaryPoolAddress: canPromoteMetrics
            ? poolAddress
            : (parentAsset.primaryPoolAddress ?? poolAddress),
          launchPlatform: shouldPromoteLaunchPlatform
            ? parsed.dexId
            : parentAsset.launchPlatform,
          priceUsd: canPromoteMetrics
            ? (parsed.priceUsd ?? parentAsset.priceUsd)
            : parentAsset.priceUsd,
          liquidityUsd: canPromoteMetrics
            ? (parsed.liquidityUsd ?? parentAsset.liquidityUsd)
            : parentAsset.liquidityUsd,
          volume24hUsd: canPromoteMetrics
            ? (parsed.volume24hUsd ?? parentAsset.volume24hUsd)
            : parentAsset.volume24hUsd,
          graduated:
            poolConfirmsGraduation &&
            (canPromoteMetrics || !parentAsset.primaryPoolAddress)
              ? true
              : parentAsset.graduated,
          lastMarketDataUpdatedAt: canPromoteMetrics
            ? (incomingObservedAt ?? storedObservedAt ?? now)
            : storedObservedAt,
        })
        .where(eq(marketAsset.id, parentAsset.id));
    }
  }

  return poolRow;
}

export interface ListCatalogAssetsQuery {
  network?: CatalogNetwork;
  origin?: AssetOrigin;
  firstPartyOnly?: boolean;
  launchPlatform?: string;
  verificationStatus?: VerificationStatus;
  graduated?: boolean;
  search?: string;
  sort?: "newest" | "volume" | "liquidity" | "change" | "stalest";
  page?: number;
  limit?: number;
  includeTotal?: boolean;
}

export async function listCatalogAssets(
  query: ListCatalogAssetsQuery = {},
): Promise<{ items: MarketAssetRow[]; total: number }> {
  const includeTotal = query.includeTotal !== false;
  const page = Math.max(1, query.page ?? 1);
  const maxLimit = query.sort === "stalest" ? 200 : 60;
  const limit = Math.max(1, Math.min(query.limit ?? 24, maxLimit));
  const ttlMs = query.sort === "stalest" ? 0 : query.search?.trim() ? 4_000 : 8_000;
  const cacheKey = `catalog_list:${query.network ?? "all"}:${query.origin ?? "all"}:${Boolean(query.firstPartyOnly)}:${query.launchPlatform ?? ""}:${query.verificationStatus ?? ""}:${query.graduated === undefined ? "any" : String(query.graduated)}:${query.search?.trim().toLowerCase() ?? ""}:${query.sort ?? "newest"}:${page}:${limit}:${includeTotal}`;

  return cachedMarketQuery(cacheKey, ttlMs, async () => {
    const db = getDb();
    const offset = (page - 1) * limit;

  const conditions = [];
  if (query.firstPartyOnly) {
    conditions.push(
      inArray(marketAsset.network, ["solana", "robinhood"]),
      inArray(marketAsset.origin, ["hafnir_bonding", "hafnir_instant_pool"]),
      eq(nativeTokenLaunch.network, marketAsset.network),
      sql`CASE WHEN ${marketAsset.network} IN ('robinhood', 'robinhood-testnet') THEN lower(${nativeTokenLaunch.tokenMintAddress}) = ${marketAsset.addressNormalized} ELSE ${nativeTokenLaunch.tokenMintAddress} = ${marketAsset.addressNormalized} END`,
      inArray(nativeTokenLaunch.launchStatus, ["confirmed", "graduated"]),
    );
  } else {
    conditions.push(eq(marketAsset.isActive, true));
  }
  if (query.network) conditions.push(eq(marketAsset.network, query.network));
  if (query.origin) conditions.push(eq(marketAsset.origin, query.origin));
  if (query.launchPlatform) {
    conditions.push(eq(marketAsset.launchPlatform, query.launchPlatform));
  }
  if (query.verificationStatus) {
    conditions.push(
      eq(marketAsset.verificationStatus, query.verificationStatus),
    );
  }
  if (query.graduated !== undefined) {
    conditions.push(eq(marketAsset.graduated, query.graduated));
  }
  if (query.search?.trim()) {
    const term = `%${query.search.trim()}%`;
    conditions.push(
      or(
        ilike(marketAsset.symbol, term),
        ilike(marketAsset.name, term),
        ilike(marketAsset.address, term),
      )!,
    );
  }

  const whereClause = and(...conditions);

  const useGraduationJoin =
    query.graduated === true &&
    (!query.sort || query.sort === "newest") &&
    !query.firstPartyOnly;

  const orderBy =
    query.sort === "volume"
      ? desc(sql`COALESCE(${marketAsset.volume24hUsd}, -1)`)
      : query.sort === "liquidity"
        ? desc(sql`COALESCE(${marketAsset.liquidityUsd}, -1)`)
        : query.sort === "change"
          ? desc(sql`COALESCE(${marketAsset.change24hPct}, -999999)`)
          : query.sort === "stalest"
            ? sql`${marketAsset.lastMarketDataUpdatedAt} ASC NULLS FIRST`
            : useGraduationJoin
              ? sql`CASE
                  WHEN ${marketAsset.primaryPoolAddress} IS NOT NULL AND ${ingestionEvent.eventTimestamp} IS NOT NULL THEN 0
                  WHEN ${marketAsset.primaryPoolAddress} IS NOT NULL THEN 1
                  ELSE 2
                END ASC,
                COALESCE(${ingestionEvent.eventTimestamp}, ${marketAsset.firstDiscoveredAt}) DESC`
              : desc(marketAsset.firstDiscoveredAt);

  const secondaryOrder =
    query.sort === "stalest"
      ? desc(marketAsset.firstDiscoveredAt)
      : desc(marketAsset.createdAt);

  const rows: MarketAssetRow[] = query.firstPartyOnly
    ? await db
        .select({ asset: marketAsset })
        .from(marketAsset)
        .innerJoin(
          nativeTokenLaunch,
          eq(nativeTokenLaunch.assetId, marketAsset.id),
        )
        .where(whereClause)
        .orderBy(orderBy, secondaryOrder)
        .limit(limit)
        .offset(offset)
        .then((res) => res.map((r) => r.asset))
    : useGraduationJoin
      ? await db
          .select({ asset: marketAsset })
          .from(marketAsset)
          .leftJoin(
            ingestionEvent,
            and(
              eq(ingestionEvent.network, marketAsset.network),
              eq(
                ingestionEvent.eventKey,
                sql`'graduation:' || ${marketAsset.addressNormalized}`,
              ),
            ),
          )
          .where(whereClause)
          .orderBy(orderBy, secondaryOrder)
          .limit(limit)
          .offset(offset)
          .then((res) => res.map((r) => r.asset))
      : await db
          .select()
          .from(marketAsset)
          .where(whereClause)
          .orderBy(orderBy, secondaryOrder)
          .limit(limit)
          .offset(offset);

  const needCountQuery =
    includeTotal && (page > 1 || rows.length === limit);

  const countRows = needCountQuery
    ? query.firstPartyOnly
      ? await db
          .select({ count: sql<number>`count(*)::int` })
          .from(marketAsset)
          .innerJoin(
            nativeTokenLaunch,
            eq(nativeTokenLaunch.assetId, marketAsset.id),
          )
          .where(whereClause)
      : await db
          .select({ count: sql<number>`count(*)::int` })
          .from(marketAsset)
          .where(whereClause)
    : [];

  const stalePlatformRows = rows.filter(
    (r) =>
      r.graduated &&
      Boolean(r.primaryPoolAddress?.trim()) &&
      isBondingCurveDexId(r.launchPlatform),
  );
  if (stalePlatformRows.length > 0) {
    const staleIds = stalePlatformRows.map((r) => r.id);
    const poolRows = await db
      .select({
        baseAssetId: marketPool.baseAssetId,
        dexId: marketPool.dexId,
        liquidityUsd: marketPool.liquidityUsd,
      })
      .from(marketPool)
      .where(
        and(
          inArray(marketPool.baseAssetId, staleIds),
          eq(marketPool.isActive, true),
        ),
      )
      .orderBy(desc(sql`COALESCE(${marketPool.liquidityUsd}, -1)`));

    const bestDexByAssetId = new Map<string, string>();
    for (const p of poolRows) {
      if (
        !bestDexByAssetId.has(p.baseAssetId) &&
        !isBondingCurveDexId(p.dexId) &&
        isListedSpotDexId(p.dexId)
      ) {
        bestDexByAssetId.set(p.baseAssetId, p.dexId);
      }
    }
    if (bestDexByAssetId.size > 0) {
      for (const r of rows) {
        const resolvedDex = bestDexByAssetId.get(r.id);
        if (resolvedDex) {
          r.launchPlatform = resolvedDex;
        }
      }
    }
  }

  return {
    items: rows,
    total: includeTotal
      ? needCountQuery
        ? (countRows[0]?.count ?? 0)
        : rows.length
      : rows.length,
  };
  });
}

export async function getCatalogAssetByNetworkAndAddress(
  network: CatalogNetwork,
  rawAddress: string,
): Promise<{ asset: MarketAssetRow; pools: MarketPoolRow[] } | null> {
  let normalized: string;
  try {
    normalized = validateAndNormalizeCatalogAddress(
      network,
      rawAddress,
    ).addressNormalized;
  } catch {
    return null;
  }

  const db = getDb();
  const asset = await db.query.marketAsset.findFirst({
    where: and(
      eq(marketAsset.network, network),
      eq(marketAsset.addressNormalized, normalized),
    ),
  });

  if (!asset) return null;

  const pools = await db
    .select()
    .from(marketPool)
    .where(
      and(
        eq(marketPool.baseAssetId, asset.id),
        eq(marketPool.isActive, true),
      ),
    )
    .orderBy(desc(sql`COALESCE(${marketPool.liquidityUsd}, -1)`));

  return { asset, pools };
}

/**
 * Fetches separate unenriched (`lastMarketDataUpdatedAt IS NULL`) and enriched
 * (`IS NOT NULL`) ungraduated Pump.fun candidate slices so >120 old unenriched rows
 * can never crowd out stale enriched Bonding tokens.
 */
export async function listPumpFunCurveEnrichmentCandidates(options?: {
  unenrichedLimit?: number;
  enrichedLimit?: number;
}): Promise<MarketAssetRow[]> {
  const db = getDb();
  const unenrichedLimit = Math.max(1, Math.min(options?.unenrichedLimit ?? 60, 200));
  const enrichedLimit = Math.max(1, Math.min(options?.enrichedLimit ?? 60, 200));

  const baseWhere = and(
    eq(marketAsset.isActive, true),
    eq(marketAsset.network, "solana"),
    eq(marketAsset.origin, "pumpfun"),
    eq(marketAsset.graduated, false),
  );

  const [unenrichedRows, enrichedRows] = await Promise.all([
    db
      .select()
      .from(marketAsset)
      .where(
        and(
          baseWhere,
          or(
            isNull(marketAsset.priceUsd),
            isNull(marketAsset.lastMarketDataUpdatedAt),
          )!,
        ),
      )
      .orderBy(
        sql`${marketAsset.lastCurveAttemptAt} ASC NULLS FIRST`,
        desc(marketAsset.firstDiscoveredAt),
      )
      .limit(unenrichedLimit),
    db
      .select()
      .from(marketAsset)
      .where(
        and(
          baseWhere,
          isNotNull(marketAsset.priceUsd),
          isNotNull(marketAsset.lastMarketDataUpdatedAt),
        ),
      )
      .orderBy(
        sql`CASE
          WHEN COALESCE(${marketAsset.bondingCurveProgressPct}, 0) >= 50 THEN 0
          WHEN ${marketAsset.lastMarketDataUpdatedAt} >= NOW() - INTERVAL '24 hours' THEN 1
          ELSE 2
        END ASC`,
        sql`${marketAsset.lastMarketDataUpdatedAt} ASC`,
        desc(marketAsset.firstDiscoveredAt),
      )
      .limit(enrichedLimit),
  ]);

  return [...unenrichedRows, ...enrichedRows];
}

/**
 * Records failed/missing bonding-curve enrichment attempts without modifying
 * `lastMarketDataUpdatedAt`, enabling persistent exponential backoff across instances.
 */
export async function recordPumpFunCurveAttemptFailures(params: {
  addresses: string[];
  attemptedAt?: Date;
}): Promise<void> {
  if (params.addresses.length === 0) return;
  const db = getDb();
  const attemptedAt = params.attemptedAt ?? new Date();
  await db
    .update(marketAsset)
    .set({
      lastCurveAttemptAt: attemptedAt,
      curveFailureCount: sql`${marketAsset.curveFailureCount} + 1`,
    })
    .where(
      and(
        eq(marketAsset.network, "solana"),
        inArray(marketAsset.addressNormalized, params.addresses),
      ),
    );
}

export interface PumpFunCurveEnrichmentUpdate {
  addressNormalized: string;
  priceUsd: number | null;
  marketCapUsd?: number | null;
  liquidityUsd: number | null;
  bondingCurveProgressPct: number;
  graduated: boolean;
  providerSource: string;
  observedAt: Date;
}

/**
 * Atomically updates a batch of Solana Pump.fun assets with decoded bonding-curve
 * metrics in a single PostgreSQL `UPDATE ... FROM (VALUES ...)` statement.
 * Preserves freshness ordering (`observedAt >= lastMarketDataUpdatedAt`),
 * leaves `volume_24h_usd` / `change_24h_pct` untouched,
 * and resets `curve_failure_count` to 0.
 */
export async function batchUpdatePumpFunCurveEnrichment(
  entries: PumpFunCurveEnrichmentUpdate[],
): Promise<number> {
  if (entries.length === 0) return 0;

  const dedupedByAddress = new Map<string, PumpFunCurveEnrichmentUpdate>();
  for (const entry of entries) {
    if (!entry.addressNormalized) continue;
    dedupedByAddress.set(entry.addressNormalized, entry);
  }
  const uniqueEntries = Array.from(dedupedByAddress.values());
  if (uniqueEntries.length === 0) return 0;

  const db = getDb();
  const valuesSql = sql.join(
    uniqueEntries.map(
      (entry) =>
        sql`(${entry.addressNormalized}::text, ${entry.priceUsd}::double precision, ${entry.marketCapUsd ?? null}::double precision, ${entry.liquidityUsd}::double precision, ${entry.bondingCurveProgressPct}::double precision, ${entry.graduated}::boolean, ${entry.providerSource}::text, ${entry.observedAt.toISOString()}::timestamp)`,
    ),
    sql`, `,
  );

  const result = await db.execute(sql`
    UPDATE market_asset AS m
    SET
      price_usd = CASE
        WHEN (m.last_market_data_updated_at IS NULL OR v.observed_at >= m.last_market_data_updated_at)
          AND v.price_usd IS NOT NULL
        THEN v.price_usd
        ELSE m.price_usd
      END,
      market_cap_usd = CASE
        WHEN (m.last_market_data_updated_at IS NULL OR v.observed_at >= m.last_market_data_updated_at)
          AND v.market_cap_usd IS NOT NULL
        THEN v.market_cap_usd
        ELSE m.market_cap_usd
      END,
      liquidity_usd = CASE
        WHEN (m.last_market_data_updated_at IS NULL OR v.observed_at >= m.last_market_data_updated_at)
          AND v.liquidity_usd IS NOT NULL
        THEN v.liquidity_usd
        ELSE m.liquidity_usd
      END,
      bonding_curve_progress_pct = CASE
        WHEN (m.last_market_data_updated_at IS NULL OR v.observed_at >= m.last_market_data_updated_at)
          AND v.bonding_curve_progress_pct IS NOT NULL
        THEN v.bonding_curve_progress_pct
        ELSE m.bonding_curve_progress_pct
      END,
      graduated = CASE
        WHEN (m.last_market_data_updated_at IS NULL OR v.observed_at >= m.last_market_data_updated_at)
        THEN v.graduated
        ELSE m.graduated
      END,
      provider_source = CASE
        WHEN (m.last_market_data_updated_at IS NULL OR v.observed_at >= m.last_market_data_updated_at)
        THEN v.provider_source
        ELSE m.provider_source
      END,
      last_market_data_updated_at = CASE
        WHEN (m.last_market_data_updated_at IS NULL OR v.observed_at >= m.last_market_data_updated_at)
          AND (v.price_usd IS NOT NULL OR v.liquidity_usd IS NOT NULL)
        THEN v.observed_at
        ELSE m.last_market_data_updated_at
      END,
      last_curve_attempt_at = v.observed_at,
      curve_failure_count = 0,
      updated_at = NOW()
    FROM (VALUES ${valuesSql}) AS v(
      address_normalized,
      price_usd,
      market_cap_usd,
      liquidity_usd,
      bonding_curve_progress_pct,
      graduated,
      provider_source,
      observed_at
    )
    WHERE m.network = 'solana'
      AND m.address_normalized = v.address_normalized
  `);

  const rowCount = (result as { rowCount?: number } | null)?.rowCount;
  return typeof rowCount === "number" ? rowCount : uniqueEntries.length;
}

/**
 * Persists an accepted on-chain trade's volume and freshness timestamp into `market_asset`
 * so all serverless instances and `/api/markets/live` observe the update immediately.
 */
export async function recordPersistentTradeMetrics(params: {
  address: string;
  volumeUsd: number | null;
  observedAt: Date;
}): Promise<void> {
  const db = getDb();
  const volDelta =
    params.volumeUsd !== null &&
      Number.isFinite(params.volumeUsd) &&
      params.volumeUsd > 0
      ? params.volumeUsd
      : 0;

  await db.execute(sql`
    UPDATE market_asset
    SET
      volume_24h_usd = CASE
        WHEN ${volDelta}::double precision > 0
        THEN COALESCE(volume_24h_usd, 0) + ${volDelta}::double precision
        ELSE volume_24h_usd
      END,
      last_market_data_updated_at = GREATEST(
        COALESCE(last_market_data_updated_at, ${params.observedAt.toISOString()}::timestamp),
        ${params.observedAt.toISOString()}::timestamp
      ),
      updated_at = NOW()
    WHERE network = 'solana'
      AND address_normalized = ${params.address.trim()}
  `);
}

/**
 * Batched variant of `recordPersistentTradeMetrics` that aggregates volume deltas
 * and latest observation timestamps per mint and updates `market_asset` in one query.
 */
export async function recordPersistentTradeMetricsBatch(
  updates: Array<{
    address: string;
    volumeUsd: number | null;
    observedAt: Date;
  }>,
): Promise<void> {
  if (updates.length === 0) return;

  const aggregated = new Map<
    string,
    { volDelta: number; maxObservedAt: Date }
  >();
  for (const u of updates) {
    const addr = u.address.trim();
    if (!addr) continue;
    const vol =
      u.volumeUsd !== null &&
      Number.isFinite(u.volumeUsd) &&
      u.volumeUsd > 0
        ? u.volumeUsd
        : 0;
    const existing = aggregated.get(addr);
    if (!existing) {
      aggregated.set(addr, { volDelta: vol, maxObservedAt: u.observedAt });
    } else {
      existing.volDelta += vol;
      if (u.observedAt.getTime() > existing.maxObservedAt.getTime()) {
        existing.maxObservedAt = u.observedAt;
      }
    }
  }

  if (aggregated.size === 0) return;

  const db = getDb();
  const valueTuples = Array.from(aggregated.entries()).map(
    ([addr, agg]) =>
      sql`(${addr}, ${agg.volDelta}::double precision, ${agg.maxObservedAt.toISOString()}::timestamp)`,
  );

  await db.execute(sql`
    UPDATE market_asset AS m
    SET
      volume_24h_usd = CASE
        WHEN v.vol_delta > 0
        THEN COALESCE(m.volume_24h_usd, 0) + v.vol_delta
        ELSE m.volume_24h_usd
      END,
      last_market_data_updated_at = GREATEST(
        COALESCE(m.last_market_data_updated_at, v.observed_at),
        v.observed_at
      ),
      updated_at = NOW()
    FROM (VALUES ${sql.join(valueTuples, sql`, `)}) AS v(address_normalized, vol_delta, observed_at)
    WHERE m.network = 'solana'
      AND m.address_normalized = v.address_normalized
  `);
}

/**
 * Atomically records a batch of Helius trade events into `ingestion_event`
 * and updates `market_asset` volume/freshness metrics ONLY for newly inserted,
 * previously unseen events in a single PostgreSQL CTE statement.
 *
 * If the metrics update fails, PostgreSQL rolls back the entire statement
 * including `ingestion_event` inserts so retries never lose metrics or double-count.
 */
export async function persistTradeWebhookBatch(
  trades: Array<{
    eventKey: string;
    mint: string;
    side: "buy" | "sell";
    txSignature: string | null;
    volumeUsd: number | null;
    observedAt: Date;
  }>,
): Promise<Set<string>> {
  if (trades.length === 0) return new Set();

  const deduped = new Map<string, (typeof trades)[number]>();
  for (const t of trades) {
    if (!deduped.has(t.eventKey)) {
      deduped.set(t.eventKey, t);
    }
  }
  const uniqueTrades = Array.from(deduped.values());
  if (uniqueTrades.length === 0) return new Set();

  const db = getDb();
  const insertTuples = uniqueTrades.map((t) => {
    const id = crypto.randomUUID();
    const source = `helius_trade:${t.side}:${t.mint.trim()}`;
    const tsIso = t.observedAt.toISOString();
    return sql`(${id}, ${t.eventKey}, 'solana', ${source}, ${t.txSignature}, ${tsIso}::timestamp)`;
  });

  const metricTuples = uniqueTrades.map((t) => {
    const vol =
      t.volumeUsd !== null &&
      Number.isFinite(t.volumeUsd) &&
      t.volumeUsd > 0
        ? t.volumeUsd
        : 0;
    return sql`(${t.eventKey}, ${t.mint.trim()}, ${vol}::double precision)`;
  });

  const result = await db.execute(sql`
    WITH inserted_events AS (
      INSERT INTO ingestion_event (id, event_key, network, source, tx_signature, event_timestamp)
      VALUES ${sql.join(insertTuples, sql`, `)}
      ON CONFLICT (event_key) DO NOTHING
      RETURNING event_key, event_timestamp
    ),
    aggregated_metrics AS (
      SELECT
        v.mint AS address_normalized,
        SUM(v.vol_usd) AS vol_delta,
        MAX(ie.event_timestamp) AS max_observed_at
      FROM inserted_events ie
      JOIN (VALUES ${sql.join(metricTuples, sql`, `)}) AS v(event_key, mint, vol_usd)
        ON v.event_key = ie.event_key
      GROUP BY v.mint
    ),
    updated_assets AS (
      UPDATE market_asset AS m
      SET
        volume_24h_usd = CASE
          WHEN a.vol_delta > 0
          THEN COALESCE(m.volume_24h_usd, 0) + a.vol_delta
          ELSE m.volume_24h_usd
        END,
        last_market_data_updated_at = GREATEST(
          COALESCE(m.last_market_data_updated_at, a.max_observed_at),
          a.max_observed_at
        ),
        updated_at = NOW()
      FROM aggregated_metrics a
      WHERE m.network = 'solana'
        AND m.address_normalized = a.address_normalized
      RETURNING m.address_normalized
    )
    SELECT event_key FROM inserted_events
  `);

  const rows =
    (result as { rows?: Array<{ event_key?: string }> } | null)?.rows ?? [];
  return new Set(
    rows
      .map((r) => r.event_key)
      .filter((k): k is string => typeof k === "string" && k.length > 0),
  );
}

export interface LiveMarketAssetDelta {
  address: string;
  canonicalId: string;
  name: string;
  symbol: string;
  logoUrl: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  change24hPct: number | null;
  bondingCurveProgressPct: number | null;
  graduated: boolean;
  primaryPoolAddress: string | null;
  buys24h: number | null;
  sells24h: number | null;
  observedAtMs: number;
}

/**
 * Queries PostgreSQL for Solana assets updated after `sinceMs` along with
 * 24-hour buy/sell counts aggregated from `ingestion_event`.
 */
export async function listLiveMarketAssetUpdatesSince(params: {
  sinceMs: number;
  limit?: number;
}): Promise<LiveMarketAssetDelta[]> {
  if (!process.env.DATABASE_URL) return [];
  const limit = Math.max(1, Math.min(params.limit ?? 60, 100));
  const sinceMs = params.sinceMs > 0 ? params.sinceMs : Date.now() - 5 * 60 * 1000;
  // Bucket `sinceMs` to 5s windows so concurrent clients share the same cache/singleflight key.
  const bucketedSinceMs = Math.floor(sinceMs / 5_000) * 5_000;

  return cachedMarketQuery(
    `live_updates:solana:${bucketedSinceMs}:${limit}`,
    5_000,
    async () => {
      const db = getDb();
      const sinceDate = new Date(sinceMs);

      const rows = await db
        .select({
          address: marketAsset.address,
          addressNormalized: marketAsset.addressNormalized,
          canonicalId: marketAsset.canonicalId,
          name: marketAsset.name,
          symbol: marketAsset.symbol,
          logoUrl: marketAsset.logoUrl,
          priceUsd: marketAsset.priceUsd,
          marketCapUsd: marketAsset.marketCapUsd,
          liquidityUsd: marketAsset.liquidityUsd,
          volume24hUsd: marketAsset.volume24hUsd,
          change24hPct: marketAsset.change24hPct,
          bondingCurveProgressPct: marketAsset.bondingCurveProgressPct,
          graduated: marketAsset.graduated,
          primaryPoolAddress: marketAsset.primaryPoolAddress,
          updatedAt: marketAsset.updatedAt,
          lastMarketDataUpdatedAt: marketAsset.lastMarketDataUpdatedAt,
        })
        .from(marketAsset)
        .where(
          and(
            eq(marketAsset.network, "solana"),
            eq(marketAsset.isActive, true),
            or(
              sql`${marketAsset.updatedAt} >= ${sinceDate}`,
              sql`${marketAsset.lastMarketDataUpdatedAt} >= ${sinceDate}`,
            )!,
          ),
        )
        .orderBy(
          desc(marketAsset.graduated),
          desc(
            sql`GREATEST(${marketAsset.updatedAt}, COALESCE(${marketAsset.lastMarketDataUpdatedAt}, ${marketAsset.updatedAt}))`,
          ),
        )
        .limit(limit);

      if (rows.length === 0) return [];

      const tradeCounts = await listRecentTradeCounts24h(
        rows.map((r) => r.addressNormalized),
      );

      return rows.map((r) => {
        const counts = tradeCounts.get(r.addressNormalized);
        const updatedMs = Math.max(
          r.updatedAt.getTime(),
          r.lastMarketDataUpdatedAt?.getTime() ?? 0,
        );
        return {
          address: r.address,
          canonicalId: r.canonicalId,
          name: r.name,
          symbol: r.symbol,
          logoUrl: r.logoUrl ?? null,
          priceUsd: r.priceUsd,
          marketCapUsd: r.marketCapUsd,
          liquidityUsd: r.liquidityUsd,
          volume24hUsd: r.volume24hUsd,
          change24hPct: r.change24hPct,
          bondingCurveProgressPct: r.bondingCurveProgressPct,
          graduated: r.graduated,
          primaryPoolAddress: r.primaryPoolAddress,
          buys24h: counts ? counts.buys : null,
          sells24h: counts ? counts.sells : null,
          observedAtMs: updatedMs,
        };
      });
    },
  );
}

/**
 * Lists active graduated catalog assets with a known primary pool address,
 * ordered stalest-first (`lastMarketDataUpdatedAt ASC NULLS FIRST`) for fair
 * round-robin market-data refresh rotation.
 */
export async function listGraduatedMissingPoolCandidates(options?: {
  network?: CatalogNetwork;
  limit?: number;
}): Promise<MarketAssetRow[]> {
  const db = getDb();
  const network = options?.network ?? "solana";
  const limit = Math.max(1, Math.min(options?.limit ?? 30, 60));

  return db
    .select()
    .from(marketAsset)
    .where(
      and(
        eq(marketAsset.isActive, true),
        eq(marketAsset.network, network),
        eq(marketAsset.graduated, true),
        isNull(marketAsset.primaryPoolAddress),
      ),
    )
    .orderBy(
      sql`${marketAsset.lastCurveAttemptAt} ASC NULLS FIRST`,
      desc(marketAsset.firstDiscoveredAt),
    )
    .limit(limit);
}

/**
 * Lists active graduated assets that already have a primaryPoolAddress but still
 * have placeholder metadata (UNKNOWN/Unknown Token) or null liquidity, ordered
 * stalest-attempt-first so newly webhook-graduated assets are enriched with backoff.
 */
export async function listGraduatedPlaceholderMetadataCandidates(options?: {
  network?: CatalogNetwork;
  limit?: number;
}): Promise<MarketAssetRow[]> {
  const db = getDb();
  const network = options?.network ?? "solana";
  const limit = Math.max(1, Math.min(options?.limit ?? 15, 30));

  return db
    .select()
    .from(marketAsset)
    .where(
      and(
        eq(marketAsset.isActive, true),
        eq(marketAsset.network, network),
        eq(marketAsset.graduated, true),
        isNotNull(marketAsset.primaryPoolAddress),
        or(
          eq(marketAsset.symbol, "UNKNOWN"),
          eq(marketAsset.name, "Unknown Token"),
          isNull(marketAsset.liquidityUsd),
        )!,
      ),
    )
    .orderBy(
      sql`${marketAsset.lastCurveAttemptAt} ASC NULLS FIRST`,
      desc(marketAsset.firstDiscoveredAt),
    )
    .limit(limit);
}

export async function listGraduationTimestampsByMint(
  mints: string[],
  network?: CatalogNetwork,
): Promise<Map<string, Date>> {
  const map = new Map<string, Date>();
  if (!process.env.DATABASE_URL || mints.length === 0) return map;
  try {
    const db = getDb();
    const isEvm = network === "robinhood";
    const keys = mints.map((m) => {
      const normalized = isEvm ? m.trim().toLowerCase() : m.trim();
      return `graduation:${normalized}`;
    });
    const whereClause = network
      ? and(
          eq(ingestionEvent.network, network),
          inArray(ingestionEvent.eventKey, keys),
        )
      : inArray(ingestionEvent.eventKey, keys);
    const rows = await db
      .select({
        eventKey: ingestionEvent.eventKey,
        network: ingestionEvent.network,
        eventTimestamp: ingestionEvent.eventTimestamp,
      })
      .from(ingestionEvent)
      .where(whereClause);
    for (const r of rows) {
      const mint = r.eventKey.replace(/^graduation:/, "");
      if (mint) {
        map.set(mint, r.eventTimestamp);
        if (network) {
          map.set(`${r.network}:${mint}`, r.eventTimestamp);
        }
      }
    }
  } catch {
    // Non-fatal
  }
  return map;
}

export async function listGraduatedRefreshCandidates(options?: {
  network?: CatalogNetwork;
  limit?: number;
}): Promise<MarketAssetRow[]> {
  const db = getDb();
  const network = options?.network ?? "solana";
  const limit = Math.max(1, Math.min(options?.limit ?? 250, 300));
  const recentCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  return db
    .select()
    .from(marketAsset)
    .where(
      and(
        eq(marketAsset.isActive, true),
        eq(marketAsset.network, network),
        eq(marketAsset.graduated, true),
        isNotNull(marketAsset.primaryPoolAddress),
        or(
          sql`${marketAsset.firstDiscoveredAt} >= ${recentCutoff.toISOString()}::timestamp`,
          sql`${marketAsset.volume24hUsd} > 0`,
          sql`${marketAsset.liquidityUsd} >= 5000`,
        ),
      ),
    )
    .orderBy(
      sql`${marketAsset.lastMarketDataUpdatedAt} ASC NULLS FIRST`,
      desc(marketAsset.firstDiscoveredAt),
    )
    .limit(limit);
}

/**
 * Fetches active ungraduated (Bonding) catalog assets with a primaryPoolAddress,
 * ordered stalest-first (`lastMarketDataUpdatedAt ASC NULLS FIRST`) for fair
 * round-robin market-data refresh rotation via CoinGecko/GeckoTerminal `pools/multi`.
 */
export async function listBondingPoolRefreshCandidates(options?: {
  network?: CatalogNetwork;
  limit?: number;
}): Promise<MarketAssetRow[]> {
  const db = getDb();
  const network = options?.network ?? "solana";
  const limit = Math.max(1, Math.min(options?.limit ?? 120, 200));

  return db
    .select()
    .from(marketAsset)
    .where(
      and(
        eq(marketAsset.isActive, true),
        eq(marketAsset.network, network),
        eq(marketAsset.graduated, false),
        isNotNull(marketAsset.primaryPoolAddress),
      ),
    )
    .orderBy(
      sql`${marketAsset.lastMarketDataUpdatedAt} ASC NULLS FIRST`,
      desc(marketAsset.firstDiscoveredAt),
    )
    .limit(limit);
}

/**
 * Fetches active, recently discovered or trading ungraduated (Bonding) Solana assets
 * (avoiding 140k+ dead historical rows) for batched DexScreener activity enrichment.
 */
export async function listBondingActivityCandidates(options?: {
  network?: CatalogNetwork;
  limit?: number;
}): Promise<MarketAssetRow[]> {
  const db = getDb();
  const network = options?.network ?? "solana";
  const limit = Math.max(1, Math.min(options?.limit ?? 120, 200));
  const recentCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);

  return db
    .select()
    .from(marketAsset)
    .where(
      and(
        eq(marketAsset.isActive, true),
        eq(marketAsset.network, network),
        eq(marketAsset.graduated, false),
        or(
          sql`${marketAsset.firstDiscoveredAt} >= ${recentCutoff.toISOString()}::timestamp`,
          isNotNull(marketAsset.volume24hUsd),
        )!,
      ),
    )
    .orderBy(
      sql`CASE WHEN ${marketAsset.volume24hUsd} IS NULL THEN 0 ELSE 1 END ASC`,
      desc(marketAsset.firstDiscoveredAt),
    )
    .limit(limit);
}

export interface GraduatedMarketMetricsUpdate {
  addressNormalized: string;
  name?: string | null;
  symbol?: string | null;
  logoUrl?: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  liquidityUsd: number | null;
  change24hPct: number | null;
  buys24h?: number | null;
  sells24h?: number | null;
  providerSource: string;
  observedAt: Date;
}

/**
 * Atomically updates a batch of graduated assets with fresh market metrics
 * in a single PostgreSQL `UPDATE ... FROM (VALUES ...)` statement.
 * Preserves freshness ordering (`observedAt >= lastMarketDataUpdatedAt`) and
 * never substitutes FDV for marketCapUsd.
 */
export async function upsertDexTransactionSnapshots(
  entries: Array<{
    addressNormalized: string;
    buys24h?: number | null;
    sells24h?: number | null;
    observedAt: Date;
  }>,
): Promise<void> {
  if (!process.env.DATABASE_URL || entries.length === 0) return;
  const deduped = new Map<
    string,
    { addressNormalized: string; buys: number; sells: number; observedAt: Date }
  >();
  for (const e of entries) {
    if (!e.addressNormalized) continue;
    const hasBuys =
      e.buys24h !== null &&
      e.buys24h !== undefined &&
      Number.isFinite(e.buys24h);
    const hasSells =
      e.sells24h !== null &&
      e.sells24h !== undefined &&
      Number.isFinite(e.sells24h);
    if (!hasBuys && !hasSells) continue;
    deduped.set(e.addressNormalized, {
      addressNormalized: e.addressNormalized,
      buys: Math.max(0, Math.trunc(e.buys24h ?? 0)),
      sells: Math.max(0, Math.trunc(e.sells24h ?? 0)),
      observedAt: e.observedAt,
    });
  }
  if (deduped.size === 0) return;

  try {
    const db = getDb();
    const snapValues = sql.join(
      Array.from(deduped.values()).map((e) => {
        const eventId = `dex_txns_24h:solana:${e.addressNormalized}`;
        const source = `dex_txns_24h:${e.addressNormalized}:${e.buys}:${e.sells}`;
        return sql`(${eventId}::text, ${eventId}::text, 'solana'::text, ${source}::text, ${e.observedAt.toISOString()}::timestamp)`;
      }),
      sql`, `,
    );
    await db.execute(sql`
      INSERT INTO ingestion_event (id, event_key, network, source, event_timestamp)
      VALUES ${snapValues}
      ON CONFLICT (event_key) DO UPDATE SET
        source = EXCLUDED.source,
        event_timestamp = EXCLUDED.event_timestamp
    `);
  } catch {
    // Non-fatal: market_asset metrics are preserved
  }
}

export async function batchUpdateGraduatedMarketMetrics(
  network: CatalogNetwork,
  entries: GraduatedMarketMetricsUpdate[],
): Promise<number> {
  if (entries.length === 0) return 0;

  const dedupedByAddress = new Map<string, GraduatedMarketMetricsUpdate>();
  for (const entry of entries) {
    if (!entry.addressNormalized) continue;
    dedupedByAddress.set(entry.addressNormalized, entry);
  }
  const uniqueEntries = Array.from(dedupedByAddress.values());
  if (uniqueEntries.length === 0) return 0;

  const db = getDb();
  const valuesSql = sql.join(
    uniqueEntries.map((entry) => {
      const cleanName =
        entry.name && entry.name.trim() !== "" && entry.name !== "Unknown Token"
          ? entry.name.trim()
          : null;
      const cleanSymbol =
        entry.symbol && entry.symbol.trim() !== "" && entry.symbol !== "UNKNOWN"
          ? entry.symbol.trim()
          : null;
      const cleanLogo =
        entry.logoUrl && entry.logoUrl.trim() !== "" ? entry.logoUrl.trim() : null;
      return sql`(${entry.addressNormalized}::text, ${cleanName}::text, ${cleanSymbol}::text, ${cleanLogo}::text, ${entry.priceUsd}::double precision, ${entry.marketCapUsd}::double precision, ${entry.volume24hUsd}::double precision, ${entry.liquidityUsd}::double precision, ${entry.change24hPct}::double precision, ${entry.providerSource}::text, ${entry.observedAt.toISOString()}::timestamp)`;
    }),
    sql`, `,
  );

  const result = await db.execute(sql`
    UPDATE market_asset AS m
    SET
      name = CASE
        WHEN m.name IN ('Unknown Token', '') AND v.name IS NOT NULL
        THEN v.name
        ELSE m.name
      END,
      symbol = CASE
        WHEN m.symbol IN ('UNKNOWN', '') AND v.symbol IS NOT NULL
        THEN v.symbol
        ELSE m.symbol
      END,
      logo_url = CASE
        WHEN m.logo_url IS NULL AND v.logo_url IS NOT NULL
        THEN v.logo_url
        ELSE m.logo_url
      END,
      price_usd = CASE
        WHEN (m.last_market_data_updated_at IS NULL OR v.observed_at >= m.last_market_data_updated_at)
          AND v.price_usd IS NOT NULL
        THEN v.price_usd
        ELSE m.price_usd
      END,
      market_cap_usd = CASE
        WHEN (m.last_market_data_updated_at IS NULL OR v.observed_at >= m.last_market_data_updated_at)
          AND v.market_cap_usd IS NOT NULL
        THEN v.market_cap_usd
        ELSE m.market_cap_usd
      END,
      volume_24h_usd = CASE
        WHEN (m.last_market_data_updated_at IS NULL OR v.observed_at >= m.last_market_data_updated_at)
          AND v.volume_24h_usd IS NOT NULL
        THEN v.volume_24h_usd
        ELSE m.volume_24h_usd
      END,
      liquidity_usd = CASE
        WHEN (m.last_market_data_updated_at IS NULL OR v.observed_at >= m.last_market_data_updated_at)
          AND v.liquidity_usd IS NOT NULL
        THEN v.liquidity_usd
        ELSE m.liquidity_usd
      END,
      change_24h_pct = CASE
        WHEN (m.last_market_data_updated_at IS NULL OR v.observed_at >= m.last_market_data_updated_at)
          AND v.change_24h_pct IS NOT NULL
        THEN v.change_24h_pct
        ELSE m.change_24h_pct
      END,
      provider_source = CASE
        WHEN (m.last_market_data_updated_at IS NULL OR v.observed_at >= m.last_market_data_updated_at)
        THEN v.provider_source
        ELSE m.provider_source
      END,
      last_market_data_updated_at = CASE
        WHEN (m.last_market_data_updated_at IS NULL OR v.observed_at >= m.last_market_data_updated_at)
          AND (
            v.price_usd IS NOT NULL
            OR v.market_cap_usd IS NOT NULL
            OR v.volume_24h_usd IS NOT NULL
            OR v.liquidity_usd IS NOT NULL
            OR v.change_24h_pct IS NOT NULL
          )
        THEN v.observed_at
        ELSE m.last_market_data_updated_at
      END,
      updated_at = NOW()
    FROM (VALUES ${valuesSql}) AS v(
      address_normalized,
      name,
      symbol,
      logo_url,
      price_usd,
      market_cap_usd,
      volume_24h_usd,
      liquidity_usd,
      change_24h_pct,
      provider_source,
      observed_at
    )
    WHERE m.network = ${network}
      AND m.address_normalized = v.address_normalized
  `);

  const rowCount = (result as { rowCount?: number } | null)?.rowCount;

  if (network === "solana") {
    await upsertDexTransactionSnapshots(uniqueEntries);
  }

  return typeof rowCount === "number" ? rowCount : uniqueEntries.length;
}

/**
 * Queries 24-hour buy and sell counts from `ingestion_event` in PostgreSQL
 * so catalog and discovery endpoints remain accurate across serverless instances.
 */
export async function listRecentTradeCounts24h(
  mints?: string[],
): Promise<Map<string, { buys: number; sells: number }>> {
  const normalizedMints = mints
    ? Array.from(new Set(mints.map((m) => m.trim()).filter(Boolean))).sort()
    : null;
  if (normalizedMints && normalizedMints.length === 0) {
    return new Map();
  }
  if (!process.env.DATABASE_URL) return new Map();

  const cacheKey = normalizedMints
    ? `trade_counts_24h:${normalizedMints.join(",")}`
    : "trade_counts_24h:all";

  return cachedMarketQuery(cacheKey, 20_000, async () => {
    const counts = new Map<string, { buys: number; sells: number }>();
    const db = getDb();
    const cutoff24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    try {
      const mintFilterHelius = normalizedMints
        ? sql`AND split_part(source, ':', 3) = ANY(ARRAY[${sql.join(
            normalizedMints.map((m) => sql`${m}`),
            sql`, `,
          )}]::text[])`
        : sql``;
      const mintFilterDex = normalizedMints
        ? sql`AND split_part(source, ':', 2) = ANY(ARRAY[${sql.join(
            normalizedMints.map((m) => sql`${m}`),
            sql`, `,
          )}]::text[])`
        : sql``;

      const [aggResult, dexSnapResult] = await Promise.all([
        db.execute(sql`
          SELECT
            split_part(source, ':', 3) AS mint,
            split_part(source, ':', 2) AS side,
            COUNT(*)::int AS cnt
          FROM ingestion_event
          WHERE network = 'solana'
            AND source LIKE 'helius_trade:%'
            AND event_timestamp >= ${cutoff24h.toISOString()}::timestamp
            ${mintFilterHelius}
          GROUP BY 1, 2
        `),
        db.execute(sql`
          SELECT
            split_part(source, ':', 2) AS mint,
            split_part(source, ':', 3)::int AS buys,
            split_part(source, ':', 4)::int AS sells
          FROM ingestion_event
          WHERE network = 'solana'
            AND source LIKE 'dex_txns_24h:%'
            AND event_timestamp >= ${cutoff24h.toISOString()}::timestamp
            ${mintFilterDex}
        `),
      ]);
      const dexRows =
        (dexSnapResult as { rows?: Array<{ mint?: string; buys?: number; sells?: number }> })
          ?.rows ?? [];
      for (const r of dexRows) {
        if (!r.mint) continue;
        counts.set(r.mint, {
          buys: Math.max(0, Number(r.buys ?? 0)),
          sells: Math.max(0, Number(r.sells ?? 0)),
        });
      }
      const aggRows =
        (aggResult as { rows?: Array<{ mint?: string; side?: string; cnt?: number }> })
          ?.rows ?? [];
      for (const r of aggRows) {
        if (!r.mint) continue;
        const entry = counts.get(r.mint) ?? { buys: 0, sells: 0 };
        if (r.side === "buy") entry.buys += Number(r.cnt ?? 0);
        if (r.side === "sell") entry.sells += Number(r.cnt ?? 0);
        counts.set(r.mint, entry);
      }
    } catch {
      // Non-fatal
    }
    return counts;
  });
}

export async function enrichCatalogAssetsWithDbTradeCounts(
  assets: SpotAsset[],
): Promise<SpotAsset[]> {
  if (assets.length === 0 || !process.env.DATABASE_URL) return assets;
  const solanaMints = assets
    .filter((a) => a.network === "solana")
    .map((a) => a.addressNormalized);
  if (solanaMints.length === 0) return assets;
  const counts = await listRecentTradeCounts24h(solanaMints);
  if (counts.size === 0) return assets;
  return assets.map((asset) => {
    if (asset.network !== "solana") return asset;
    const c = counts.get(asset.addressNormalized);
    if (!c) return asset;
    return {
      ...asset,
      buys24h: asset.buys24h ?? c.buys,
      sells24h: asset.sells24h ?? c.sells,
    };
  });
}

export interface MarketIntelligenceEvent {
  id: string;
  kind: "launch" | "buy" | "sell" | "milestone_50" | "milestone_80" | "graduation";
  mint: string | null;
  symbol: string | null;
  name: string | null;
  txSignature: string | null;
  source: string;
  timestampMs: number;
}

/**
 * Returns persistent market intelligence events (launches, buys/sells, 50%/80%
 * bonding milestones, and graduations) from `ingestion_event` + `market_asset`.
 */
export async function listRecentMarketIntelligenceFeed(options?: {
  limit?: number;
}): Promise<MarketIntelligenceEvent[]> {
  if (!process.env.DATABASE_URL) return [];
  const limit = Math.max(1, Math.min(options?.limit ?? 20, 50));

  return cachedMarketQuery(`market_intelligence:${limit}`, 8_000, async () => {
  const db = getDb();
  const cutoff7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  try {
    const res = await db.execute(sql`
      SELECT
        e.id,
        e.event_key,
        e.source,
        e.tx_signature,
        e.event_timestamp,
        m.address AS mint,
        m.symbol,
        m.name
      FROM ingestion_event e
      INNER JOIN market_asset m
        ON m.network = 'solana'
        AND m.address_normalized = CASE
          WHEN e.source LIKE 'helius_trade:%' THEN split_part(e.source, ':', 3)
          WHEN e.source LIKE 'bonding_milestone:%' THEN split_part(e.source, ':', 3)
          WHEN e.source LIKE 'graduation:%' THEN split_part(e.source, ':', 2)
          ELSE reverse(split_part(reverse(e.event_key), ':', 1))
        END
      WHERE e.network = 'solana'
        AND e.event_timestamp >= ${cutoff7d.toISOString()}::timestamp
        AND m.symbol IS NOT NULL
        AND m.symbol <> 'UNKNOWN'
        AND (
          e.source LIKE 'helius_trade:%'
          OR e.source LIKE 'bonding_milestone:%'
          OR e.source LIKE 'graduation:%'
          OR e.event_key LIKE '%:token_created:%'
        )
      ORDER BY e.event_timestamp DESC, e.processed_at DESC
      LIMIT ${limit}
    `);

    const rows =
      (
        res as unknown as {
          rows?: Array<{
            id: string;
            event_key: string;
            source: string;
            tx_signature: string | null;
            event_timestamp: Date | string;
            mint: string | null;
            symbol: string | null;
            name: string | null;
          }>;
        }
      )?.rows ?? [];

    return rows.map((r) => {
      let kind: MarketIntelligenceEvent["kind"] = "launch";
      if (r.source.startsWith("helius_trade:buy:")) kind = "buy";
      else if (r.source.startsWith("helius_trade:sell:")) kind = "sell";
      else if (r.source.startsWith("bonding_milestone:50:")) kind = "milestone_50";
      else if (r.source.startsWith("bonding_milestone:80:")) kind = "milestone_80";
      else if (r.source.startsWith("graduation:")) kind = "graduation";

      return {
        id: r.id,
        kind,
        mint: r.mint,
        symbol: r.symbol,
        name: r.name,
        txSignature: r.tx_signature,
        source: r.source,
        timestampMs:
          normalizeUnixTimestampMs(r.event_timestamp) ?? Date.now(),
      };
    });
  } catch {
    return [];
  }
  });
}
