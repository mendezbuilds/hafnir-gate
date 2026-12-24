import type { SpotAsset } from "./types";

const BONDING_CURVE_DEX_IDS = new Set([
  "pumpfun",
  "pump-fun",
  "meteora-dbc",
  "moonshot",
  "launchlab",
  "raydium-launchlab",
  "boop",
  "believe",
  "bags",
  "bonk-fun",
  "letsbonk",
  "hafnir-launchpad",
]);

const LISTED_SPOT_DEX_EXACT = new Set([
  "pumpswap",
  "pump-swap",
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
  "uniswap",
  "uniswap-v2",
  "uniswap-v3",
  "uniswap-v4",
  "pancakeswap",
  "pancakeswap-v2",
  "pancakeswap-v3",
  "sushiswap",
  "sushiswap-v2",
  "sushiswap-v3",
  "aerodrome",
  "velodrome",
  "camelot",
  "trader-joe",
  "jupiter",
  "lifinity",
  "phoenix",
  "openbook",
  "robinhood-dex",
  "robinswap",
]);

/**
 * Normalizes a DEX or launch-platform identifier for consistent classification.
 * Examples: "pump_fun" -> "pump-fun", "pump.fun" -> "pump-fun", "Meteora DBC" -> "meteora-dbc".
 */
export function normalizeDexId(dexId: string | null | undefined): string {
  return (dexId ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_.]+/g, "-");
}

/**
 * Returns true when a normalized DEX identifier belongs to an early-stage
 * bonding-curve or pre-graduation launchpad venue.
 */
export function isBondingCurveDexId(dexId: string | null | undefined): boolean {
  const norm = normalizeDexId(dexId);
  if (!norm) return false;
  if (BONDING_CURVE_DEX_IDS.has(norm)) return true;
  if (norm.includes("pump-fun") || norm.includes("pumpfun")) return true;
  if (norm.includes("meteora-dbc") || norm.endsWith("-dbc")) return true;
  if (
    norm.includes("bonding") ||
    norm.includes("launchlab") ||
    norm.includes("launchpad") ||
    norm.includes("curve")
  ) {
    return true;
  }
  return false;
}

/**
 * Returns true when a normalized DEX identifier is an explicitly reviewed
 * graduated/listed AMM or orderbook DEX venue.
 */
export function isListedSpotDexId(dexId: string | null | undefined): boolean {
  const norm = normalizeDexId(dexId);
  if (!norm || norm === "unknown" || isBondingCurveDexId(norm)) return false;
  return LISTED_SPOT_DEX_EXACT.has(norm);
}

/**
 * Strict Spots gate: returns true ONLY for confirmed-graduated / listed spot assets.
 * Excludes:
 * - Any asset with `bondingCurve.graduated !== true` when bondingCurve is present
 * - Any asset with explicit `graduated === false`
 * - Any asset from a bonding-curve DEX (Pump.fun, pump-fun, Meteora DBC, LaunchLab, etc.)
 * - Any asset with missing/unknown DEX or unknown graduation status
 */
export function isConfirmedGraduatedSpotAsset(
  asset: Pick<
    SpotAsset,
    "dexId" | "primaryPoolAddress" | "bondingCurve" | "graduated" | "origin"
  >,
): boolean {
  if (asset.origin === "hafnir_instant_pool") {
    return false;
  }

  if (asset.graduated === false) {
    return false;
  }

  if (asset.bondingCurve != null && asset.bondingCurve.graduated !== true) {
    return false;
  }

  const normDex = normalizeDexId(asset.dexId);
  if (!normDex || normDex === "unknown") {
    return false;
  }

  if (isBondingCurveDexId(normDex)) {
    // Allow confirmed-graduated tokens whose launch_platform still says "pumpfun"
    // ONLY when graduated === true, a non-empty primaryPoolAddress is present,
    // and any attached bondingCurve state confirms 100% completion.
    const hasCompletedCurve =
      asset.bondingCurve == null ||
      (asset.bondingCurve.graduated === true &&
        asset.bondingCurve.progressPct >= 100);
    return (
      asset.graduated === true &&
      Boolean(asset.primaryPoolAddress?.trim()) &&
      hasCompletedCurve
    );
  }

  // Confirmed graduated in catalog/metadata on a non-bonding-curve DEX with a verified pool
  if (asset.graduated === true) {
    return Boolean(asset.primaryPoolAddress?.trim());
  }

  // Live DEX pool from a recognized listed AMM with a valid pool address
  return isListedSpotDexId(normDex) && Boolean(asset.primaryPoolAddress?.trim());
}

/**
 * Execution-eligibility gate: separates bonding-curve graduation from
 * instant-pool tradability.
 * - Instant-pool HAFNIR launches (`origin === "hafnir_instant_pool"`) are
 *   execution-eligible once their pool is verified (`verificationStatus === "verified"`),
 *   marked `"tradable"`, and backed by a listed spot DEX pool — without being
 *   falsely marked `graduated = true`.
 * - All other assets require `isConfirmedGraduatedSpotAsset(asset)` (and, when
 *   verificationSummary is present, `tradabilityStatus === "tradable"`).
 */
export function isPumpFunBondingAsset(
  asset: Pick<
    SpotAsset,
    "dexId" | "bondingCurve" | "graduated" | "origin"
  >,
): boolean {
  if (asset.graduated === true || asset.origin === "hafnir_instant_pool") {
    return false;
  }
  if (asset.bondingCurve != null && asset.bondingCurve.graduated === true) {
    return false;
  }
  const normDex = normalizeDexId(asset.dexId);
  return (
    asset.origin === "pumpfun" ||
    normDex.includes("pumpfun") ||
    normDex.includes("pump-fun") ||
    asset.bondingCurve?.program === "pump-fun"
  );
}

export function isHafnirDbcBondingAsset(
  asset: Pick<
    SpotAsset,
    "dexId" | "primaryPoolAddress" | "bondingCurve" | "graduated" | "origin"
  >,
): boolean {
  if (asset.origin !== "hafnir_bonding" || asset.graduated === true) {
    return false;
  }
  if (asset.bondingCurve != null && asset.bondingCurve.graduated === true) {
    return false;
  }
  const hasPoolAddress =
    typeof asset.primaryPoolAddress === "string" &&
    asset.primaryPoolAddress.trim().length >= 32;
  const hasVerifiedCurveState =
    asset.bondingCurve != null &&
    asset.bondingCurve.graduated === false &&
    Number.isFinite(asset.bondingCurve.progressPct) &&
    asset.bondingCurve.progressPct >= 0 &&
    asset.bondingCurve.progressPct < 100;

  if (!hasPoolAddress && !hasVerifiedCurveState) {
    return false;
  }

  if (asset.dexId) {
    const normDex = normalizeDexId(asset.dexId);
    if (
      normDex !== "hafnir" &&
      normDex !== "meteora_dbc" &&
      normDex !== "meteora-dbc" &&
      !normDex.includes("meteora")
    ) {
      return false;
    }
  }

  return true;
}

export function isExecutionEligibleSpotAsset(
  asset: Pick<
    SpotAsset,
    | "dexId"
    | "primaryPoolAddress"
    | "bondingCurve"
    | "graduated"
    | "origin"
    | "verificationSummary"
  >,
): boolean {
  if (asset.origin === "hafnir_instant_pool") {
    if (
      !asset.verificationSummary ||
      asset.verificationSummary.verificationStatus !== "verified" ||
      asset.verificationSummary.tradabilityStatus !== "tradable"
    ) {
      return false;
    }
    const normDex = normalizeDexId(asset.dexId);
    return (
      Boolean(asset.primaryPoolAddress?.trim()) &&
      !isBondingCurveDexId(normDex) &&
      isListedSpotDexId(normDex)
    );
  }

  if (isConfirmedGraduatedSpotAsset(asset)) {
    return true;
  }

  return isPumpFunBondingAsset(asset) || isHafnirDbcBondingAsset(asset);
}

/**
 * Resolves the canonical destination route for a discovered SpotAsset in Launchpad.
 * Unknown or ungraduated assets always route to `/trenches`, never `/assets`.
 */
export function resolveLaunchpadAssetDestination(
  asset: Pick<
    SpotAsset,
    "address" | "dexId" | "primaryPoolAddress" | "bondingCurve" | "graduated"
  >,
): { href: string; label: "Spots" | "Trenches" } {
  if (isConfirmedGraduatedSpotAsset(asset)) {
    return {
      href: `/assets?q=${encodeURIComponent(asset.address)}`,
      label: "Spots",
    };
  }
  return {
    href: "/trenches",
    label: "Trenches",
  };
}
