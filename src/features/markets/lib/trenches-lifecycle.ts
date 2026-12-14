import {
  isConfirmedGraduatedSpotAsset,
  normalizeDexId,
  type SpotAsset,
} from "@/lib/market-engine";

export type TrenchesStage = "new" | "post_graduated" | "graduated";

export const PUMP_SWAP_POST_GRADUATED_MIN_LIQUIDITY_USD = 25_000;

const POST_GRADUATED_AMM_DEX_IDS = new Set([
  "raydium",
  "raydium-cpmm",
  "raydium-clmm",
  "raydium-amm",
  "orca",
  "orca-whirlpool",
  "whirlpool",
  "meteora",
  "meteora-dlmm",
  "meteora-damm",
  "meteora-damm-v2",
]);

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
 * Classifies a Solana SpotAsset into a single canonical Trenches lifecycle stage:
 * - `post_graduated`: confirmed-graduated on Raydium/Orca/Meteora AMMs or PumpSwap with >= $25k liquidity.
 * - `graduated`: confirmed-graduated on PumpSwap (< $25k liquidity) or another listed DEX.
 * - `new`: ungraduated / bonding-curve launch.
 */
export function getTrenchesLifecycleInfo(
  asset: SpotAsset,
): TrenchesLifecycleInfo {
  const isGraduated = isConfirmedGraduatedSpotAsset(asset);
  const normDex = normalizeDexId(asset.dexId);
  const isPumpSwap = normDex === "pumpswap" || normDex === "pump-swap";
  const isPostGraduated =
    isGraduated &&
    (POST_GRADUATED_AMM_DEX_IDS.has(normDex) ||
      (isPumpSwap &&
        (asset.liquidityUsd ?? 0) >= PUMP_SWAP_POST_GRADUATED_MIN_LIQUIDITY_USD));

  if (isPostGraduated) {
    const venue = isPumpSwap
      ? "Graduated · PumpSwap"
      : (asset.dexId ?? "Solana AMM");
    return {
      stage: "post_graduated",
      label: "Post-Graduated",
      badgeVariant: "emerald",
      venueLabel: venue,
      liquidityLabel: "Post-Graduation Pool Liquidity",
      routeLabel: "Jupiter Aggregator · Migrated Pool",
      executionSupported: true,
    };
  }

  if (isGraduated) {
    const venue = isPumpSwap ? "PumpSwap" : (asset.dexId ?? "Migrated DEX");
    return {
      stage: "graduated",
      label: isPumpSwap ? "Graduated · PumpSwap" : "Graduated",
      badgeVariant: "positive",
      venueLabel: venue,
      liquidityLabel: "Migrated Pool Liquidity",
      routeLabel: "Jupiter Aggregator · Migrated Pool",
      executionSupported: true,
    };
  }

  return {
    stage: "new",
    label: "New · Bonding Curve",
    badgeVariant: "silver",
    venueLabel: asset.bondingCurve?.program
      ? `${asset.bondingCurve.program} Curve`
      : (asset.dexId ?? "Pump.fun Bonding Curve"),
    liquidityLabel: "Bonding-Curve Liquidity",
    routeLabel: "Bonding Curve (Execution Unsupported)",
    executionSupported: false,
  };
}

export interface TrenchesStageBuckets {
  new: SpotAsset[];
  post_graduated: SpotAsset[];
  graduated: SpotAsset[];
}

export interface PartitionTrenchesParams {
  discoverAssets: SpotAsset[];
  catalogNewAssets?: SpotAsset[];
  catalogDiscoveredAtByCanonical?: ReadonlyMap<string, number>;
  watchlistByCanonical?: ReadonlyMap<string, string>;
  onlyWatchlist?: boolean;
}

/**
 * Partitions Trenches assets into three mutually exclusive stage buckets
 * (`new`, `post_graduated`, `graduated`) using `getTrenchesLifecycleInfo`.
 * Ungraduated launches from the persistent catalog are merged into `new`
 * and ordered by genuine discovery/launch recency.
 */
export function partitionTrenchesStageBuckets({
  discoverAssets,
  catalogNewAssets = [],
  catalogDiscoveredAtByCanonical,
  watchlistByCanonical,
  onlyWatchlist = false,
}: PartitionTrenchesParams): TrenchesStageBuckets {
  const applyWatchlist = (asset: SpotAsset) =>
    !onlyWatchlist || Boolean(watchlistByCanonical?.has(asset.canonicalId));

  const postGraduated: SpotAsset[] = [];
  const graduated: SpotAsset[] = [];
  const newByCanonical = new Map<string, SpotAsset>();

  for (const asset of catalogNewAssets) {
    if (!applyWatchlist(asset)) continue;
    if (getTrenchesLifecycleInfo(asset).stage === "new") {
      newByCanonical.set(asset.canonicalId, asset);
    }
  }

  for (const asset of discoverAssets) {
    if (!applyWatchlist(asset)) continue;
    const { stage } = getTrenchesLifecycleInfo(asset);
    if (stage === "post_graduated") {
      postGraduated.push(asset);
    } else if (stage === "graduated") {
      graduated.push(asset);
    } else if (!newByCanonical.has(asset.canonicalId)) {
      newByCanonical.set(asset.canonicalId, asset);
    }
  }

  const getNewRecencyMs = (asset: SpotAsset): number => {
    const catalogTs = catalogDiscoveredAtByCanonical?.get(asset.canonicalId);
    if (catalogTs !== undefined && Number.isFinite(catalogTs)) {
      return catalogTs;
    }
    return asset.updatedAt ?? 0;
  };

  const newest = Array.from(newByCanonical.values()).sort(
    (a, b) => getNewRecencyMs(b) - getNewRecencyMs(a),
  );

  return {
    new: newest,
    post_graduated: postGraduated,
    graduated,
  };
}

export type MobileTrenchesCategory = "new" | "bonding" | "graduated";

export const MOBILE_NEW_LAUNCH_WINDOW_MS = 60 * 60 * 1000; // 1 hour
export const MOBILE_BONDING_PROGRESS_THRESHOLD_PCT = 10;

export interface MobileTrenchesBuckets {
  new: SpotAsset[];
  bonding: SpotAsset[];
  graduated: SpotAsset[];
}

export interface MobileCategoryOptions {
  catalogDiscoveredAtByCanonical?: ReadonlyMap<string, number>;
  referenceNowMs?: number;
}

/**
 * Classifies a Solana SpotAsset into one of three mutually exclusive
 * mobile Trenches categories:
 * - `graduated`: confirmed-graduated with a live trading venue (`isConfirmedGraduatedSpotAsset`).
 * - `bonding`: ungraduated token actively progressing on its bonding curve (>= 10% progress or past the initial 1h discovery window).
 * - `new`: freshly discovered ungraduated launch (< 10% progress and within the 1h discovery window).
 */
export function getMobileTrenchesCategory(
  asset: SpotAsset,
  options?: MobileCategoryOptions,
): MobileTrenchesCategory {
  if (isConfirmedGraduatedSpotAsset(asset)) {
    return "graduated";
  }

  const progressPct = asset.bondingCurve?.progressPct ?? null;
  if (
    progressPct !== null &&
    Number.isFinite(progressPct) &&
    progressPct >= MOBILE_BONDING_PROGRESS_THRESHOLD_PCT
  ) {
    return "bonding";
  }

  const discoveredAtMs =
    options?.catalogDiscoveredAtByCanonical?.get(asset.canonicalId) ??
    asset.updatedAt ??
    0;
  const referenceNowMs = options?.referenceNowMs ?? Date.now();
  const ageMs = Math.max(0, referenceNowMs - discoveredAtMs);

  if (ageMs > MOBILE_NEW_LAUNCH_WINDOW_MS) {
    return "bonding";
  }

  return "new";
}

/**
 * Partitions Trenches assets into three mutually exclusive mobile categories
 * (`new`, `bonding`, `graduated`).
 */
export function partitionMobileTrenchesBuckets({
  discoverAssets,
  catalogNewAssets = [],
  catalogDiscoveredAtByCanonical,
  watchlistByCanonical,
  onlyWatchlist = false,
  referenceNowMs,
}: PartitionTrenchesParams & { referenceNowMs?: number }): MobileTrenchesBuckets {
  const applyWatchlist = (asset: SpotAsset) =>
    !onlyWatchlist || Boolean(watchlistByCanonical?.has(asset.canonicalId));

  const mergedByCanonical = new Map<string, SpotAsset>();
  for (const asset of catalogNewAssets) {
    if (!applyWatchlist(asset)) continue;
    mergedByCanonical.set(asset.canonicalId, asset);
  }
  for (const asset of discoverAssets) {
    if (!applyWatchlist(asset)) continue;
    // Prefer live discover payload when available for richer pool/curve metrics
    mergedByCanonical.set(asset.canonicalId, asset);
  }

  const getRecencyMs = (asset: SpotAsset): number => {
    const catalogTs = catalogDiscoveredAtByCanonical?.get(asset.canonicalId);
    if (catalogTs !== undefined && Number.isFinite(catalogTs)) {
      return catalogTs;
    }
    return asset.updatedAt ?? 0;
  };

  let effectiveNowMs = referenceNowMs ?? 0;
  if (effectiveNowMs <= 0) {
    for (const asset of mergedByCanonical.values()) {
      if (!isConfirmedGraduatedSpotAsset(asset)) {
        const ts = getRecencyMs(asset);
        if (ts > effectiveNowMs) effectiveNowMs = ts;
      }
    }
    if (effectiveNowMs <= 0) effectiveNowMs = Date.now();
  }

  const newest: SpotAsset[] = [];
  const bonding: SpotAsset[] = [];
  const graduated: SpotAsset[] = [];

  for (const asset of mergedByCanonical.values()) {
    const category = getMobileTrenchesCategory(asset, {
      catalogDiscoveredAtByCanonical,
      referenceNowMs: effectiveNowMs,
    });
    if (category === "graduated") {
      graduated.push(asset);
    } else if (category === "bonding") {
      bonding.push(asset);
    } else {
      newest.push(asset);
    }
  }

  newest.sort((a, b) => getRecencyMs(b) - getRecencyMs(a));
  bonding.sort((a, b) => {
    const progDiff =
      (b.bondingCurve?.progressPct ?? -1) - (a.bondingCurve?.progressPct ?? -1);
    if (progDiff !== 0) return progDiff;
    return getRecencyMs(b) - getRecencyMs(a);
  });
  graduated.sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0));

  return {
    new: newest,
    bonding,
    graduated,
  };
}
