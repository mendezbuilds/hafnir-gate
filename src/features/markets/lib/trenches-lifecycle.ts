import {
  isConfirmedGraduatedSpotAsset,
  isExecutionEligibleSpotAsset,
  normalizeDexId,
  type SpotAsset,
} from "@/lib/market-engine";

export type TrenchesStage = "new" | "bonding" | "graduated";
export type MobileTrenchesCategory = TrenchesStage;

export const PUMP_SWAP_POST_GRADUATED_MIN_LIQUIDITY_USD = 25_000;
export const MOBILE_NEW_LAUNCH_WINDOW_MS = 60 * 60 * 1000; // 1 hour
export const MOBILE_BONDING_PROGRESS_THRESHOLD_PCT = 10;
export const BONDING_PENDING_ENRICHMENT_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

export type BondingDataEligibility =
  | "eligible"
  | "pending_enrichment"
  | "insufficient_data";

/**
 * Minimum genuine data eligibility classifier for active Bonding tokens.
 * Prevents empty `— — — —` tokens from cluttering the Bonding board until
 * verified on-chain curve or market metrics are resolved.
 */
export function classifyBondingDataEligibility(
  asset: SpotAsset,
  options?: {
    nowMs?: number;
    discoveredAtMs?: number | null;
    curveFailureCount?: number;
  },
): BondingDataEligibility {
  const validAddress =
    typeof asset.address === "string" && asset.address.trim().length >= 32;
  const validSymbol =
    typeof asset.symbol === "string" &&
    asset.symbol.trim().length > 0 &&
    asset.symbol.trim().toUpperCase() !== "UNKNOWN";
  const validName =
    typeof asset.name === "string" &&
    asset.name.trim().length > 0 &&
    asset.name.trim() !== "Unknown Token";
  const hasMarketOrCurveState =
    (asset.priceUsd !== null && Number.isFinite(asset.priceUsd)) ||
    (asset.liquidityUsd !== null && Number.isFinite(asset.liquidityUsd)) ||
    (asset.marketCapUsd !== null &&
      asset.marketCapUsd !== undefined &&
      Number.isFinite(asset.marketCapUsd));

  if (validAddress && validSymbol && validName && hasMarketOrCurveState) {
    return "eligible";
  }

  const nowMs = options?.nowMs ?? Date.now();
  const discoveredMs = options?.discoveredAtMs ?? asset.updatedAt ?? 0;
  const failures = options?.curveFailureCount ?? 0;
  if (
    failures === 0 &&
    discoveredMs > 0 &&
    nowMs - discoveredMs <= BONDING_PENDING_ENRICHMENT_WINDOW_MS
  ) {
    return "pending_enrichment";
  }

  return "insufficient_data";
}

/**
 * Formats a token discovery timestamp into a compact trading-terminal age
 * string (e.g., "4m", "2h", "3d") or "—" when unavailable.
 */
export function formatDiscoveryAge(
  discoveredAtMs?: number | null,
  referenceNowMs: number = Date.now(),
): string {
  if (
    discoveredAtMs === null ||
    discoveredAtMs === undefined ||
    !Number.isFinite(discoveredAtMs) ||
    discoveredAtMs <= 0
  ) {
    return "—";
  }
  const diffSec = Math.max(0, Math.floor((referenceNowMs - discoveredAtMs) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d`;
}

export interface TrenchesLifecycleInfo {
  stage: TrenchesStage;
  label: string;
  badgeVariant: "silver" | "emerald" | "positive";
  venueLabel: string;
  liquidityLabel: string;
  routeLabel: string;
  executionSupported: boolean;
}

/**
 * Canonical Trenches lifecycle classifier shared across desktop and mobile:
 * - `graduated`: verified graduated markets (`isConfirmedGraduatedSpotAsset`).
 * - `new`: HAFNIR-originated launches (`hafnir_bonding` pre-graduation or `hafnir_instant_pool`).
 * - `bonding`: supported external active bonding markets (Pump.fun, Meteora, etc.).
 */
export function classifyTrenchesLifecycleStage(
  asset: SpotAsset,
): TrenchesStage {
  if (isConfirmedGraduatedSpotAsset(asset)) {
    return "graduated";
  }
  if (
    asset.origin === "hafnir_bonding" ||
    asset.origin === "hafnir_instant_pool"
  ) {
    return "new";
  }
  return "bonding";
}

/**
 * Classifies a Solana SpotAsset into a single canonical Trenches lifecycle stage
 * (`new`, `bonding`, or `graduated`) with UI labels and execution support.
 */
export function getTrenchesLifecycleInfo(
  asset: SpotAsset,
): TrenchesLifecycleInfo {
  const stage = classifyTrenchesLifecycleStage(asset);
  const normDex = normalizeDexId(asset.dexId);
  const isPumpSwap = normDex === "pumpswap" || normDex === "pump-swap";
  const executionSupported = isExecutionEligibleSpotAsset(asset);

  if (stage === "graduated") {
    const venue = isPumpSwap ? "PumpSwap" : (asset.dexId ?? "Migrated DEX");
    return {
      stage: "graduated",
      label: isPumpSwap ? "Graduated · PumpSwap" : "Graduated",
      badgeVariant: "positive",
      venueLabel: venue,
      liquidityLabel: "Migrated Pool Liquidity",
      routeLabel: executionSupported
        ? "Jupiter Aggregator · Migrated Pool"
        : "Pool Verification Pending",
      executionSupported,
    };
  }

  if (stage === "new") {
    const isInstant = asset.origin === "hafnir_instant_pool";
    return {
      stage: "new",
      label: isInstant ? "HAFNIR · Instant Pool" : "HAFNIR · Bonding",
      badgeVariant: executionSupported ? "emerald" : "silver",
      venueLabel: isInstant
        ? (asset.dexId ?? "Raydium CPMM")
        : "Meteora DBC",
      liquidityLabel: isInstant
        ? "Instant Pool Liquidity"
        : "Bonding-Curve Liquidity",
      routeLabel: isInstant
        ? executionSupported
          ? "Jupiter Aggregator · Verified Pool"
          : "Pool Verification Pending"
        : executionSupported
          ? "Meteora DBC Bonding Curve"
          : "Bonding Curve (Execution Unsupported)",
      executionSupported,
    };
  }

  return {
    stage: "bonding",
    label: "Bonding Curve",
    badgeVariant: executionSupported ? "emerald" : "silver",
    venueLabel: asset.bondingCurve?.program
      ? `${asset.bondingCurve.program} Curve`
      : (asset.dexId ?? "Pump.fun Bonding Curve"),
    liquidityLabel: "Bonding-Curve Liquidity",
    routeLabel: executionSupported
      ? "Pump.fun Bonding Curve"
      : "Bonding Curve (Execution Unsupported)",
    executionSupported,
  };
}

export interface TrenchesStageBuckets {
  new: SpotAsset[];
  bonding: SpotAsset[];
  graduated: SpotAsset[];
}

export interface PartitionTrenchesParams {
  discoverAssets: SpotAsset[];
  catalogNewAssets?: SpotAsset[];
  catalogGraduatedAssets?: SpotAsset[];
  catalogDiscoveredAtByCanonical?: ReadonlyMap<string, number>;
  catalogGraduatedAtByCanonical?: ReadonlyMap<string, number>;
  watchlistByCanonical?: ReadonlyMap<string, string>;
  onlyWatchlist?: boolean;
}

function mergeSpotPair(existing: SpotAsset, incoming: SpotAsset): SpotAsset {
  const incomingIsNewer = (incoming.updatedAt ?? 0) >= (existing.updatedAt ?? 0);
  const primary = incomingIsNewer ? incoming : existing;
  const secondary = incomingIsNewer ? existing : incoming;

  const resolvedCreatedAt =
    existing.createdAt &&
    Number.isFinite(existing.createdAt) &&
    existing.createdAt > 0 &&
    incoming.createdAt &&
    Number.isFinite(incoming.createdAt) &&
    incoming.createdAt > 0
      ? Math.min(existing.createdAt, incoming.createdAt)
      : existing.createdAt &&
          Number.isFinite(existing.createdAt) &&
          existing.createdAt > 0
        ? existing.createdAt
        : incoming.createdAt &&
            Number.isFinite(incoming.createdAt) &&
            incoming.createdAt > 0
          ? incoming.createdAt
          : undefined;

  return {
    ...secondary,
    ...primary,
    createdAt: resolvedCreatedAt,
    name:
      primary.name && primary.name !== "Unknown Token"
        ? primary.name
        : secondary.name,
    symbol:
      primary.symbol && primary.symbol !== "UNKNOWN"
        ? primary.symbol
        : secondary.symbol,
    origin:
      existing.origin && existing.origin !== "unknown"
        ? existing.origin
        : incoming.origin,
    primaryPoolAddress:
      primary.primaryPoolAddress ?? secondary.primaryPoolAddress,
    priceUsd: primary.priceUsd ?? secondary.priceUsd,
    marketCapUsd: primary.marketCapUsd ?? secondary.marketCapUsd ?? null,
    liquidityUsd: primary.liquidityUsd ?? secondary.liquidityUsd,
    volume24hUsd: primary.volume24hUsd ?? secondary.volume24hUsd,
    change24hPct: primary.change24hPct ?? secondary.change24hPct,
    buys24h: primary.buys24h ?? secondary.buys24h ?? null,
    sells24h: primary.sells24h ?? secondary.sells24h ?? null,
    metadata: {
      ...secondary.metadata,
      ...primary.metadata,
      logoUrl: primary.metadata.logoUrl ?? secondary.metadata.logoUrl,
    },
    bondingCurve: primary.bondingCurve ?? secondary.bondingCurve ?? null,
    verificationSummary:
      primary.verificationSummary ?? secondary.verificationSummary ?? null,
  };
}

function mergeCatalogAndDiscoverAssets(
  catalogNewAssets: SpotAsset[],
  catalogGraduatedAssets: SpotAsset[],
  discoverAssets: SpotAsset[],
  applyWatchlist: (asset: SpotAsset) => boolean,
): SpotAsset[] {
  const mergedByCanonical = new Map<string, SpotAsset>();
  for (const asset of [
    ...catalogNewAssets,
    ...catalogGraduatedAssets,
    ...discoverAssets,
  ]) {
    if (!applyWatchlist(asset)) continue;
    const existing = mergedByCanonical.get(asset.canonicalId);
    if (!existing) {
      mergedByCanonical.set(asset.canonicalId, asset);
      continue;
    }
    mergedByCanonical.set(asset.canonicalId, mergeSpotPair(existing, asset));
  }
  return Array.from(mergedByCanonical.values());
}

/**
 * Partitions Trenches assets into three mutually exclusive stage buckets
 * (`new`, `bonding`, `graduated`) using the canonical classifier.
 */
export function partitionTrenchesStageBuckets({
  discoverAssets,
  catalogNewAssets = [],
  catalogGraduatedAssets = [],
  catalogDiscoveredAtByCanonical,
  catalogGraduatedAtByCanonical,
  watchlistByCanonical,
  onlyWatchlist = false,
}: PartitionTrenchesParams): TrenchesStageBuckets {
  const applyWatchlist = (asset: SpotAsset) =>
    !onlyWatchlist || Boolean(watchlistByCanonical?.has(asset.canonicalId));

  const merged = mergeCatalogAndDiscoverAssets(
    catalogNewAssets,
    catalogGraduatedAssets,
    discoverAssets,
    applyWatchlist,
  );

  const getRecencyMs = (asset: SpotAsset): number => {
    const catalogTs = catalogDiscoveredAtByCanonical?.get(asset.canonicalId);
    if (catalogTs !== undefined && Number.isFinite(catalogTs)) {
      return catalogTs;
    }
    return asset.updatedAt ?? 0;
  };

  const newest: SpotAsset[] = [];
  const bonding: SpotAsset[] = [];
  const graduated: SpotAsset[] = [];

  for (const asset of merged) {
    const stage = classifyTrenchesLifecycleStage(asset);
    if (stage === "graduated") {
      graduated.push(asset);
    } else if (stage === "new") {
      newest.push(asset);
    } else if (asset.graduated === true || asset.bondingCurve?.graduated === true) {
      // Completed bonding curve awaiting verified DEX pool migration — do not
      // pollute active Bonding with 100% progress and null curve metrics.
      continue;
    } else if (
      classifyBondingDataEligibility(asset, {
        discoveredAtMs: getRecencyMs(asset),
      }) === "eligible"
    ) {
      bonding.push(asset);
    }
  }

  const getGraduatedRecencyMs = (asset: SpotAsset): number => {
    const gradTs = catalogGraduatedAtByCanonical?.get(asset.canonicalId);
    if (gradTs !== undefined && Number.isFinite(gradTs)) {
      return gradTs;
    }
    return getRecencyMs(asset);
  };

  newest.sort((a, b) => getRecencyMs(b) - getRecencyMs(a));
  bonding.sort((a, b) => {
    const recencyDiff = getRecencyMs(b) - getRecencyMs(a);
    if (recencyDiff !== 0) return recencyDiff;
    return (
      (b.bondingCurve?.progressPct ?? -1) - (a.bondingCurve?.progressPct ?? -1)
    );
  });
  graduated.sort((a, b) => {
    const aHasVerifiedGrad =
      catalogGraduatedAtByCanonical?.has(a.canonicalId) ?? false;
    const bHasVerifiedGrad =
      catalogGraduatedAtByCanonical?.has(b.canonicalId) ?? false;
    if (aHasVerifiedGrad !== bHasVerifiedGrad) {
      return bHasVerifiedGrad ? 1 : -1;
    }
    const recencyDiff = getGraduatedRecencyMs(b) - getGraduatedRecencyMs(a);
    if (recencyDiff !== 0) return recencyDiff;
    return (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0);
  });

  return {
    new: newest,
    bonding,
    graduated,
  };
}

export type MobileTrenchesBuckets = TrenchesStageBuckets;

export interface MobileCategoryOptions {
  catalogDiscoveredAtByCanonical?: ReadonlyMap<string, number>;
  referenceNowMs?: number;
}

/**
 * Mobile lifecycle classifier — delegates to the exact same canonical
 * `classifyTrenchesLifecycleStage` so desktop and mobile are 100% consistent.
 */
export function getMobileTrenchesCategory(
  asset: SpotAsset,
  options?: MobileCategoryOptions,
): MobileTrenchesCategory {
  void options;
  return classifyTrenchesLifecycleStage(asset);
}

/**
 * Partitions Trenches assets into three mutually exclusive mobile categories
 * (`new`, `bonding`, `graduated`) using the canonical classifier.
 */
export function partitionMobileTrenchesBuckets(
  params: PartitionTrenchesParams & { referenceNowMs?: number },
): MobileTrenchesBuckets {
  return partitionTrenchesStageBuckets(params);
}
