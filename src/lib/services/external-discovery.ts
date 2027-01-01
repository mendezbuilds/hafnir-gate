import crypto from "node:crypto";
import { Connection, PublicKey, clusterApiUrl } from "@solana/web3.js";
import { getAddress, isAddress, parseAbi, zeroAddress } from "viem";
import { z } from "zod";
import {
  batchFetchPumpFunBondingCurves,
  coinGeckoOnchainAdapter,
  computePumpFunBondingCurveLiquidityUsd,
  computePumpFunBondingCurveMarketCapUsd,
  computePumpFunBondingCurvePriceUsd,
  isBondingCurveDexId,
  isConfirmedGraduatedSpotAsset,
  isListedSpotDexId,
  marketDataEngine,
  MAX_POOLS_MULTI_BATCH_SIZE,
  MAX_PUMPFUN_CURVE_BATCH_SIZE,
  PUMP_FUN_PROGRAM_ID,
  ROBINHOOD_WETH9_ADDRESS,
  robinhoodRpcAdapter,
  SOLANA_GRADUATED_DEX_SLUGS,
  SolanaPumpFunAdapter,
  type SpotAsset,
} from "@/lib/market-engine";
import {
  fetchSolanaTokenActivityBatch,
  recordTokenActivitySnapshot,
  resetBondingActivityCacheForTests,
} from "@/lib/services/bonding-activity-engine";
import {
  createEmptyCoinGeckoCallStats,
  estimateMonthlyCoinGeckoCalls,
  getMarketSyncCooldowns,
  type CoinGeckoCallStats,
} from "@/lib/market-engine/providers/coingecko-config";
import { runWithCoinGeckoMeter } from "@/lib/services/coingecko-meter";
import { syncHafnirDbcGraduationsBatch } from "@/lib/services/launchpad/launch-service";
import {
  acquireMarketSyncLease,
  recordLastSuccessfulMarketSync,
  releaseMarketSyncLease,
} from "@/lib/services/market-sync-state";
import {
  checkDistributedRateLimit,
  resetDistributedRateLimitsForTests,
  type RateLimitExecutor,
} from "@/lib/services/rate-limit/distributed";
import {
  batchUpdateGraduatedMarketMetrics,
  batchUpdatePumpFunCurveEnrichment,
  classifyOriginFromDexOrProgram,
  getCatalogAssetByNetworkAndAddress,
  hasIngestionEvent,
  listBondingActivityCandidates,
  listBondingPoolRefreshCandidates,
  listCatalogAssets,
  listGraduatedMissingPoolCandidates,
  listGraduatedPlaceholderMetadataCandidates,
  listGraduatedRefreshCandidates,
  listPumpFunCurveEnrichmentCandidates,
  recordIngestionEvent,
  recordPumpFunCurveAttemptFailures,
  upsertDexTransactionSnapshots,
  upsertMarketAsset,
  upsertMarketPool,
  type AssetOrigin,
  type CatalogNetwork,
  type GraduatedMarketMetricsUpdate,
  type PumpFunCurveEnrichmentUpdate,
} from "./market-catalog";

export const PUMP_SWAP_PROGRAM_ID =
  "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";
export const RAYDIUM_AMM_PROGRAM_ID =
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8";
export const RAYDIUM_CPMM_PROGRAM_ID =
  "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C";
export const METEORA_DLMM_PROGRAM_ID =
  "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
export const METEORA_DAMM_V2_PROGRAM_ID =
  "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG";

const VERIFIED_SOLANA_PROGRAMS = new Map<string, AssetOrigin>([
  [PUMP_FUN_PROGRAM_ID.toBase58(), "pumpfun"],
  [PUMP_SWAP_PROGRAM_ID, "pumpfun"],
  [RAYDIUM_AMM_PROGRAM_ID, "raydium"],
  [RAYDIUM_CPMM_PROGRAM_ID, "raydium"],
  [METEORA_DLMM_PROGRAM_ID, "meteora"],
  [METEORA_DAMM_V2_PROGRAM_ID, "meteora"],
]);

/** Standard EVM DEX factory events prepared for Robinhood Chain log indexing via viem */
export const ROBINHOOD_DEX_FACTORY_EVENTS = parseAbi([
  "event PairCreated(address indexed token0, address indexed token1, address pair, uint256)",
  "event PoolCreated(address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool)",
]);

const CURVE_ENRICHMENT_COOLDOWN_MS = 15_000;
const PRIORITY_CURVE_COOLDOWN_MS = 15_000;
const GRADUATED_REFRESH_COOLDOWN_MS = 30_000;
const MIN_GRADUATED_POOL_LIQUIDITY_USD = 1_000;
const RPC_FALLBACK_COOLDOWN_MS = 60_000;
const SOL_USD_MAX_AGE_MS = 5 * 60 * 1000; // 5 minutes
const NEW_DISCOVERY_PRIORITY_WINDOW_MS = 15 * 60 * 1000;
const MAX_STALE_NULL_SLOTS_RATIO = 0.25;
const MAX_ACTIVITY_BONUS_MS = 60_000;
const BASE_FAILURE_BACKOFF_MS = 2 * 60 * 1000;
const MAX_FAILURE_BACKOFF_MS = 60 * 60 * 1000;

export interface PumpFunCurveCandidate {
  address: string;
  firstDiscoveredAt: Date | string | number;
  lastMarketDataUpdatedAt: Date | string | number | null;
  priceUsd?: number | null;
  lastCurveAttemptAt?: Date | string | number | null;
  curveFailureCount?: number | null;
  volume24hUsd?: number | null;
  liquidityUsd?: number | null;
}

export function computePumpFunCurveBackoffMs(failureCount: number): number {
  if (!Number.isFinite(failureCount) || failureCount <= 0) return 0;
  return Math.min(
    MAX_FAILURE_BACKOFF_MS,
    BASE_FAILURE_BACKOFF_MS * Math.pow(2, Math.min(failureCount - 1, 6)),
  );
}

function isGeckoTerminalEpochFloor(ms: number): boolean {
  return (
    ms >= Date.UTC(2026, 3, 30, 21, 55, 0) &&
    ms <= Date.UTC(2026, 4, 1, 1, 0, 0)
  );
}

function resolveVerifiedPoolCreatedAt(
  createdAtMs: number | null | undefined,
): Date | null {
  if (
    createdAtMs === null ||
    createdAtMs === undefined ||
    !Number.isFinite(createdAtMs) ||
    createdAtMs <= 0 ||
    isGeckoTerminalEpochFloor(createdAtMs)
  ) {
    return null;
  }
  return new Date(createdAtMs);
}

function toTimestampMs(value: Date | string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function computeActivityUsd(candidate: PumpFunCurveCandidate): number {
  const vol =
    typeof candidate.volume24hUsd === "number" &&
    Number.isFinite(candidate.volume24hUsd) &&
    candidate.volume24hUsd > 0
      ? candidate.volume24hUsd
      : 0;
  const liq =
    typeof candidate.liquidityUsd === "number" &&
    Number.isFinite(candidate.liquidityUsd) &&
    candidate.liquidityUsd > 0
      ? candidate.liquidityUsd * 0.1
      : 0;
  return Math.max(vol, liq);
}

/**
 * Selects a fair, deterministic batch (<= 100) of ungraduated Pump.fun assets for
 * bonding-curve RPC enrichment without starving older Bonding tokens or delaying
 * newly discovered launches behind stale/unenrichable rows.
 */
export function selectPumpFunCurveBatch<T extends PumpFunCurveCandidate>(
  candidates: readonly T[],
  options?: { maxBatchSize?: number; nowMs?: number },
): T[] {
  const maxBatchSize = Math.max(
    1,
    Math.min(
      options?.maxBatchSize ?? MAX_PUMPFUN_CURVE_BATCH_SIZE,
      MAX_PUMPFUN_CURVE_BATCH_SIZE,
    ),
  );
  const nowMs = options?.nowMs ?? Date.now();

  const deduped: T[] = [];
  const seen = new Set<string>();
  for (const item of candidates) {
    if (!item?.address || seen.has(item.address)) continue;
    seen.add(item.address);
    deduped.push(item);
  }

  const freshUnenriched: T[] = [];
  const enriched: T[] = [];
  const olderUnenriched: T[] = [];

  for (const item of deduped) {
    const failures = item.curveFailureCount ?? 0;
    const attemptMs = toTimestampMs(item.lastCurveAttemptAt);
    if (
      failures > 0 &&
      attemptMs !== null &&
      nowMs - attemptMs < computePumpFunCurveBackoffMs(failures)
    ) {
      continue;
    }

    const discoveredMs = toTimestampMs(item.firstDiscoveredAt) ?? 0;
    const updatedMs = toTimestampMs(item.lastMarketDataUpdatedAt);
    const isUnenriched = updatedMs === null || item.priceUsd === null;
    if (isUnenriched) {
      if (nowMs - discoveredMs <= NEW_DISCOVERY_PRIORITY_WINDOW_MS) {
        freshUnenriched.push(item);
      } else {
        olderUnenriched.push(item);
      }
    } else {
      enriched.push(item);
    }
  }

  const sortUnenriched = (a: T, b: T) => {
    const aAttempt = toTimestampMs(a.lastCurveAttemptAt);
    const bAttempt = toTimestampMs(b.lastCurveAttemptAt);
    if (aAttempt === null && bAttempt !== null) return -1;
    if (aAttempt !== null && bAttempt === null) return 1;
    if (aAttempt !== null && bAttempt !== null && aAttempt !== bAttempt) {
      return aAttempt - bAttempt;
    }
    const discDiff =
      (toTimestampMs(b.firstDiscoveredAt) ?? 0) -
      (toTimestampMs(a.firstDiscoveredAt) ?? 0);
    if (discDiff !== 0) return discDiff;
    const actDiff = computeActivityUsd(b) - computeActivityUsd(a);
    if (actDiff !== 0) return actDiff;
    return a.address.localeCompare(b.address);
  };

  freshUnenriched.sort(sortUnenriched);
  olderUnenriched.sort(sortUnenriched);

  const enrichedScore = (item: T): number => {
    const updatedMs = toTimestampMs(item.lastMarketDataUpdatedAt) ?? nowMs;
    const stalenessMs = Math.max(0, nowMs - updatedMs);
    const activityUsd = computeActivityUsd(item);
    const activityBonusMs =
      activityUsd > 0
        ? Math.min(MAX_ACTIVITY_BONUS_MS, Math.log10(1 + activityUsd) * 10_000)
        : 0;
    return stalenessMs + activityBonusMs;
  };

  enriched.sort((a, b) => {
    const scoreDiff = enrichedScore(b) - enrichedScore(a);
    if (scoreDiff !== 0) return scoreDiff;
    const discDiff =
      (toTimestampMs(b.firstDiscoveredAt) ?? 0) -
      (toTimestampMs(a.firstDiscoveredAt) ?? 0);
    if (discDiff !== 0) return discDiff;
    return a.address.localeCompare(b.address);
  });

  const selected: T[] = [];
  selected.push(...freshUnenriched.slice(0, maxBatchSize));

  const remaining = maxBatchSize - selected.length;
  if (remaining <= 0) {
    return selected;
  }

  const olderReserved =
    enriched.length > 0
      ? Math.min(
          olderUnenriched.length,
          Math.max(1, Math.floor(maxBatchSize * MAX_STALE_NULL_SLOTS_RATIO)),
          remaining,
        )
      : Math.min(olderUnenriched.length, remaining);

  const enrichedTake = Math.min(enriched.length, remaining - olderReserved);
  selected.push(...enriched.slice(0, enrichedTake));
  selected.push(...olderUnenriched.slice(0, olderReserved));

  if (selected.length < maxBatchSize) {
    const leftoverEnriched = enriched.slice(enrichedTake);
    for (const item of leftoverEnriched) {
      if (selected.length >= maxBatchSize) break;
      selected.push(item);
    }
  }
  if (selected.length < maxBatchSize) {
    const leftoverOlder = olderUnenriched.slice(olderReserved);
    for (const item of leftoverOlder) {
      if (selected.length >= maxBatchSize) break;
      selected.push(item);
    }
  }

  return selected;
}

let cachedSolUsd: { price: number; fetchedAt: number } | null = null;
let inFlightCurveEnrichment: Promise<number> | null = null;
let lastCurveEnrichmentAttemptMs: number | null = null;
let lastPriorityCurveEnrichmentAttemptMs: number | null = null;
let inFlightGraduatedRefresh: Promise<number> | null = null;
let lastGraduatedRefreshAttemptMs: number | null = null;
const graduatedPoolBackoff = new Map<
  string,
  { failures: number; lastAttemptMs: number }
>();
let inFlightBondingPoolRefresh: Promise<number> | null = null;
let lastBondingPoolRefreshAttemptMs: number | null = null;
const bondingPoolBackoff = new Map<
  string,
  { failures: number; lastAttemptMs: number }
>();
let inFlightBondingActivityRefresh: Promise<number> | null = null;
let lastBondingActivityRefreshAttemptMs: number | null = null;
let inFlightMultiDexDiscovery: Promise<{
  syncedAssets: number;
  syncedPools: number;
}> | null = null;
let lastMultiDexDiscoveryAttemptMs: number | null = null;
const activeInProcessSyncNetworks = new Set<CatalogNetwork>();

function logDiscoveryError(step: string, err: unknown, extra?: Record<string, unknown>): void {
  console.error(
    JSON.stringify({
      event: "markets_discovery_error",
      step,
      error: err instanceof Error ? err.message : String(err ?? "unknown_error"),
      ...(extra ?? {}),
    }),
  );
}

export function resetDiscoverySyncCooldownForTests(): void {
  resetDistributedRateLimitsForTests();
  resetBondingActivityCacheForTests();
  cachedSolUsd = null;
  inFlightCurveEnrichment = null;
  lastCurveEnrichmentAttemptMs = null;
  lastPriorityCurveEnrichmentAttemptMs = null;
  inFlightGraduatedRefresh = null;
  lastGraduatedRefreshAttemptMs = null;
  graduatedPoolBackoff.clear();
  inFlightBondingPoolRefresh = null;
  lastBondingPoolRefreshAttemptMs = null;
  bondingPoolBackoff.clear();
  inFlightBondingActivityRefresh = null;
  lastBondingActivityRefreshAttemptMs = null;
  inFlightMultiDexDiscovery = null;
  lastMultiDexDiscoveryAttemptMs = null;
  activeInProcessSyncNetworks.clear();
}

export interface GraduatedRefreshCandidate {
  address: string;
  addressNormalized?: string;
  primaryPoolAddress: string | null;
  launchPlatform?: string | null;
  firstDiscoveredAt: Date | string | number;
  lastMarketDataUpdatedAt: Date | string | number | null;
}

/**
 * Selects a fair, deterministic batch (<= 30) of graduated assets for
 * CoinGecko/GeckoTerminal `pools/multi` market-data refresh.
 * Orders by never-refreshed (`lastMarketDataUpdatedAt === null`) first, then
 * stalest `lastMarketDataUpdatedAt` ascending so every graduated token outside
 * the trending-pools top-40 receives fair rotating refresh coverage.
 */
export function selectGraduatedRefreshBatch<
  T extends GraduatedRefreshCandidate,
>(
  candidates: readonly T[],
  options?: {
    maxBatchSize?: number;
    nowMs?: number;
    failureBackoffByPool?: ReadonlyMap<
      string,
      { failures: number; lastAttemptMs: number }
    >;
    allowBondingCurveDex?: boolean;
  },
): T[] {
  const maxBatchSize = Math.max(
    1,
    Math.min(
      options?.maxBatchSize ?? MAX_POOLS_MULTI_BATCH_SIZE,
      MAX_POOLS_MULTI_BATCH_SIZE,
    ),
  );
  const nowMs = options?.nowMs ?? Date.now();
  const backoffMap = options?.failureBackoffByPool;
  const allowBondingCurveDex = options?.allowBondingCurveDex ?? false;

  const eligible: T[] = [];
  const seenAddresses = new Set<string>();
  const seenPools = new Set<string>();

  for (const item of candidates) {
    const poolAddr = item?.primaryPoolAddress?.trim();
    if (!item?.address || !poolAddr) continue;
    if (!allowBondingCurveDex && isBondingCurveDexId(item.launchPlatform)) {
      continue;
    }
    if (seenAddresses.has(item.address) || seenPools.has(poolAddr)) continue;

    const backoff = backoffMap?.get(poolAddr);
    if (
      backoff &&
      backoff.failures > 0 &&
      nowMs - backoff.lastAttemptMs <
        computePumpFunCurveBackoffMs(backoff.failures)
    ) {
      continue;
    }

    seenAddresses.add(item.address);
    seenPools.add(poolAddr);
    eligible.push(item);
  }

  eligible.sort((a, b) => {
    const aUpdated = toTimestampMs(a.lastMarketDataUpdatedAt);
    const bUpdated = toTimestampMs(b.lastMarketDataUpdatedAt);
    if (aUpdated === null && bUpdated !== null) return -1;
    if (aUpdated !== null && bUpdated === null) return 1;
    if (aUpdated !== null && bUpdated !== null && aUpdated !== bUpdated) {
      return aUpdated - bUpdated;
    }
    const discDiff =
      (toTimestampMs(b.firstDiscoveredAt) ?? 0) -
      (toTimestampMs(a.firstDiscoveredAt) ?? 0);
    if (discDiff !== 0) return discDiff;
    return a.address.localeCompare(b.address);
  });

  return eligible.slice(0, maxBatchSize);
}

async function executePoolsMultiRefresh(params: {
  network: CatalogNetwork;
  scope: "graduated_market_refresh" | "bonding_market_refresh";
  candidates: GraduatedRefreshCandidate[];
  effectiveNowMs: number;
  force: boolean;
  dbOverride?: RateLimitExecutor;
  backoffMap: Map<string, { failures: number; lastAttemptMs: number }>;
  allowBondingCurveDex: boolean;
}): Promise<number> {
  const {
    network,
    scope,
    candidates,
    effectiveNowMs,
    force,
    dbOverride,
    backoffMap,
    allowBondingCurveDex,
  } = params;

  if (!force) {
    const refreshGate = await checkDistributedRateLimit({
      scope,
      identifier: network,
      maxRequests: 1,
      windowMs: GRADUATED_REFRESH_COOLDOWN_MS,
      nowMs: effectiveNowMs,
      dbOverride,
      allowTestFallback: true,
    });
    if (!refreshGate.allowed) {
      return 0;
    }
  }

  if (!candidates || candidates.length === 0) {
    return 0;
  }

  const batch = selectGraduatedRefreshBatch(candidates, {
    maxBatchSize: MAX_POOLS_MULTI_BATCH_SIZE,
    nowMs: effectiveNowMs,
    failureBackoffByPool: backoffMap,
    allowBondingCurveDex,
  });
  if (batch.length === 0) {
    return 0;
  }

  const poolAddresses = batch
    .map((c) => c.primaryPoolAddress?.trim())
    .filter((p): p is string => Boolean(p));
  if (poolAddresses.length === 0) {
    return 0;
  }

  const refreshed = await coinGeckoOnchainAdapter.refreshPoolsBatch(
    network,
    poolAddresses,
  );
  if (refreshed.status !== "live" || !refreshed.data) {
    return 0;
  }

  const byPool = new Map<string, SpotAsset>();
  const byAddress = new Map<string, SpotAsset>();
  for (const spot of refreshed.data) {
    if (spot.primaryPoolAddress) {
      const poolKey =
        network === "solana"
          ? spot.primaryPoolAddress
          : spot.primaryPoolAddress.toLowerCase();
      byPool.set(poolKey, spot);
    }
    const addrKey =
      network === "solana"
        ? spot.addressNormalized
        : spot.addressNormalized.toLowerCase();
    byAddress.set(addrKey, spot);
  }

  const observedAt = new Date(effectiveNowMs);
  const updates: GraduatedMarketMetricsUpdate[] = [];

  for (const candidate of batch) {
    const poolAddr = candidate.primaryPoolAddress!.trim();
    const poolKey = network === "solana" ? poolAddr : poolAddr.toLowerCase();
    const candAddrKey =
      network === "solana"
        ? (candidate.addressNormalized ?? candidate.address)
        : (candidate.addressNormalized ?? candidate.address).toLowerCase();
    const match = byPool.get(poolKey) ?? byAddress.get(candAddrKey);

    if (!match) {
      const prev = backoffMap.get(poolAddr);
      backoffMap.set(poolAddr, {
        failures: (prev?.failures ?? 0) + 1,
        lastAttemptMs: effectiveNowMs,
      });
      continue;
    }

    backoffMap.delete(poolAddr);
    if (
      network === "solana" &&
      (match.buys24h != null ||
        match.sells24h != null ||
        match.volume24hUsd != null)
    ) {
      const addr = candidate.addressNormalized ?? candidate.address;
      recordTokenActivitySnapshot(`spot:solana:${addr}`, {
        address: addr,
        priceUsd: match.priceUsd ?? null,
        marketCapUsd: match.marketCapUsd ?? null,
        liquidityUsd: match.liquidityUsd ?? null,
        volume24hUsd: match.volume24hUsd ?? null,
        change24hPct: match.change24hPct ?? null,
        buys24h: match.buys24h ?? null,
        sells24h: match.sells24h ?? null,
        primaryPoolAddress: match.primaryPoolAddress ?? poolAddr,
        logoUrl: match.metadata?.logoUrl ?? null,
        observedAtMs: effectiveNowMs,
      });
    }
    updates.push({
      addressNormalized: candidate.addressNormalized ?? candidate.address,
      name: match.name,
      symbol: match.symbol,
      logoUrl: match.metadata?.logoUrl ?? null,
      priceUsd: match.priceUsd,
      marketCapUsd: match.marketCapUsd ?? null,
      volume24hUsd: match.volume24hUsd,
      liquidityUsd: match.liquidityUsd,
      change24hPct: match.change24hPct,
      buys24h: match.buys24h ?? null,
      sells24h: match.sells24h ?? null,
      providerSource: refreshed.providerName ?? match.provider,
      observedAt,
    });
  }

  if (updates.length === 0) return 0;

  if (network === "solana" && !allowBondingCurveDex) {
    const missingMcapAddrs = updates
      .filter((u) => u.marketCapUsd === null)
      .map((u) => u.addressNormalized)
      .slice(0, MAX_POOLS_MULTI_BATCH_SIZE);
    if (missingMcapAddrs.length > 0 && typeof fetchSolanaTokenActivityBatch === "function") {
      try {
        const dsActivity = await fetchSolanaTokenActivityBatch(
          missingMcapAddrs,
          { nowMs: effectiveNowMs },
        );
        for (const u of updates) {
          const snap = dsActivity.get(u.addressNormalized);
          if (!snap) continue;
          if (
            u.marketCapUsd === null &&
            snap.marketCapUsd !== null &&
            Number.isFinite(snap.marketCapUsd) &&
            snap.marketCapUsd > 0
          ) {
            u.marketCapUsd = snap.marketCapUsd;
          }
          if (u.buys24h === null && snap.buys24h !== null) {
            u.buys24h = snap.buys24h;
          }
          if (u.sells24h === null && snap.sells24h !== null) {
            u.sells24h = snap.sells24h;
          }
        }
      } catch (err) {
        logDiscoveryError("executePoolsMultiRefresh_dexscreener_enrichment", err, {
          network,
          scope,
        });
      }
    }
  }

  if (typeof batchUpdateGraduatedMarketMetrics !== "function") return 0;

  return await batchUpdateGraduatedMarketMetrics(network, updates);
}

/**
 * Independently refreshes market metrics (price, verified market cap, 24H volume,
 * liquidity, 24H change) for the stalest batch of graduated catalog assets (<= 30 pools)
 * using 1 CoinGecko Onchain / GeckoTerminal `pools/multi` call and 1 batched DB update.
 */
let lastGraduatedPoolResolutionAttemptMs: number | null = null;

export async function resolveGraduatedPumpFunDexPoolsBatch(options?: {
  priorityAddresses?: string[];
  nowMs?: number;
  force?: boolean;
  dbOverride?: RateLimitExecutor;
  fetchImpl?: typeof fetch;
}): Promise<number> {
  const effectiveNowMs = options?.nowMs ?? Date.now();
  const priority = Array.from(
    new Set((options?.priorityAddresses ?? []).map((a) => a.trim()).filter(Boolean)),
  );

  try {
    if (!options?.force && priority.length === 0) {
      if (
        !options?.dbOverride &&
        !process.env.VITEST &&
        lastGraduatedPoolResolutionAttemptMs !== null &&
        effectiveNowMs - lastGraduatedPoolResolutionAttemptMs >= 0 &&
        effectiveNowMs - lastGraduatedPoolResolutionAttemptMs <
          GRADUATED_REFRESH_COOLDOWN_MS
      ) {
        return 0;
      }
      lastGraduatedPoolResolutionAttemptMs = effectiveNowMs;
      const gate = await checkDistributedRateLimit({
        scope: "graduated_pool_resolution",
        identifier: "solana",
        maxRequests: 1,
        windowMs: GRADUATED_REFRESH_COOLDOWN_MS,
        nowMs: effectiveNowMs,
        dbOverride: options?.dbOverride,
        allowTestFallback: true,
      });
      if (!gate.allowed) return 0;
    }

    let targetMints = priority.slice(0, MAX_POOLS_MULTI_BATCH_SIZE);
    const placeholderRowsByMint = new Map<string, string>();
    if (targetMints.length === 0) {
      const [missing, placeholder] = await Promise.all([
        typeof listGraduatedMissingPoolCandidates === "function"
          ? listGraduatedMissingPoolCandidates({
              network: "solana",
              limit: 20,
            })
          : Promise.resolve([]),
        typeof listGraduatedPlaceholderMetadataCandidates === "function"
          ? listGraduatedPlaceholderMetadataCandidates({
              network: "solana",
              limit: 20,
            })
          : Promise.resolve([]),
      ]);
      for (const row of placeholder) {
        if (row.primaryPoolAddress) {
          placeholderRowsByMint.set(row.address, row.primaryPoolAddress);
        }
      }
      targetMints = Array.from(
        new Set([...missing, ...placeholder].map((m) => m.address)),
      ).slice(0, MAX_POOLS_MULTI_BATCH_SIZE);
    }
    if (targetMints.length === 0 || typeof fetchSolanaTokenActivityBatch !== "function") {
      return 0;
    }

    const dexActivity = await fetchSolanaTokenActivityBatch(targetMints, {
      nowMs: effectiveNowMs,
      fetchImpl: options?.fetchImpl,
      preferGraduatedDex: true,
    });

    const observedAt = new Date(effectiveNowMs);
    let resolvedCount = 0;
    const resolvedMints = new Set<string>();

    for (const [address, snap] of dexActivity.entries()) {
      if (
        !snap.primaryPoolAddress ||
        !snap.dexId ||
        isBondingCurveDexId(snap.dexId) ||
        !isListedSpotDexId(snap.dexId)
      ) {
        continue;
      }

      const assetRow = await upsertMarketAsset({
        network: "solana",
        address,
        name: snap.name ?? "Unknown Token",
        symbol: snap.symbol ?? "UNKNOWN",
        logoUrl: snap.logoUrl,
        origin: "pumpfun",
        launchPlatform: snap.dexId,
        priceUsd: snap.priceUsd,
        marketCapUsd: snap.marketCapUsd,
        liquidityUsd: snap.liquidityUsd,
        volume24hUsd: snap.volume24hUsd,
        change24hPct: snap.change24hPct,
        graduated: true,
        authoritativeGraduation: true,
        primaryPoolAddress: snap.primaryPoolAddress,
        providerSource: "DexScreener (Graduated Pool)",
        observedAt,
      });

      await upsertMarketPool({
        network: "solana",
        poolAddress: snap.primaryPoolAddress,
        baseAssetId: assetRow.id,
        quoteSymbol: "SOL",
        quoteAddress: "So11111111111111111111111111111111111111112",
        dexId: snap.dexId,
        priceUsd: snap.priceUsd,
        liquidityUsd: snap.liquidityUsd,
        volume24hUsd: snap.volume24hUsd,
        observedAt,
        providerSource: "DexScreener (Graduated Pool)",
      });

      if (
        (snap.buys24h != null || snap.sells24h != null) &&
        typeof upsertDexTransactionSnapshots === "function"
      ) {
        await upsertDexTransactionSnapshots([
          {
            addressNormalized: address,
            buys24h: snap.buys24h ?? null,
            sells24h: snap.sells24h ?? null,
            observedAt,
          },
        ]);
      }
      recordTokenActivitySnapshot(`spot:solana:${address}`, {
        address,
        priceUsd: snap.priceUsd ?? null,
        marketCapUsd: snap.marketCapUsd ?? null,
        liquidityUsd: snap.liquidityUsd ?? null,
        volume24hUsd: snap.volume24hUsd ?? null,
        change24hPct: snap.change24hPct ?? null,
        buys24h: snap.buys24h ?? null,
        sells24h: snap.sells24h ?? null,
        primaryPoolAddress: snap.primaryPoolAddress ?? null,
        logoUrl: snap.logoUrl ?? null,
        observedAtMs: effectiveNowMs,
      });
      resolvedMints.add(address);
      resolvedCount += 1;
    }

    let unresolvedMints = targetMints.filter((m) => !resolvedMints.has(m));
    if (
      unresolvedMints.length > 0 &&
      typeof coinGeckoOnchainAdapter?.refreshPoolsBatch === "function"
    ) {
      const poolToMint = new Map<string, string>();
      for (const mint of unresolvedMints) {
        const knownPool = placeholderRowsByMint.get(mint);
        if (knownPool) {
          poolToMint.set(knownPool, mint);
          continue;
        }
        if (typeof getCatalogAssetByNetworkAndAddress === "function") {
          const existingAsset = await getCatalogAssetByNetworkAndAddress(
            "solana",
            mint,
          ).catch(() => null);
          if (existingAsset?.asset?.primaryPoolAddress) {
            poolToMint.set(existingAsset.asset.primaryPoolAddress, mint);
          }
        }
      }

      if (poolToMint.size > 0) {
        const cgRes = await coinGeckoOnchainAdapter
          .refreshPoolsBatch("solana", Array.from(poolToMint.keys()))
          .catch(() => null);
        if (cgRes?.status === "live" && cgRes.data && cgRes.data.length > 0) {
          for (const spot of cgRes.data) {
            const matchedMint =
              (spot.primaryPoolAddress
                ? poolToMint.get(spot.primaryPoolAddress)
                : undefined) ??
              (unresolvedMints.includes(spot.address) ? spot.address : undefined);
            if (!matchedMint || !spot.primaryPoolAddress) continue;
            if (isBondingCurveDexId(spot.dexId)) continue;

            const assetRow = await upsertMarketAsset({
              network: "solana",
              address: matchedMint,
              name: spot.name ?? "Unknown Token",
              symbol: spot.symbol ?? "UNKNOWN",
              logoUrl: spot.metadata?.logoUrl ?? null,
              origin: "pumpfun",
              launchPlatform: spot.dexId ?? "pumpswap",
              priceUsd: spot.priceUsd ?? null,
              marketCapUsd: spot.marketCapUsd ?? null,
              liquidityUsd: spot.liquidityUsd ?? null,
              volume24hUsd: spot.volume24hUsd ?? null,
              change24hPct: spot.change24hPct ?? null,
              graduated: true,
              authoritativeGraduation: true,
              primaryPoolAddress: spot.primaryPoolAddress,
              providerSource: cgRes.providerName ?? "CoinGecko Onchain (Pool)",
              observedAt,
            });
            await upsertMarketPool({
              network: "solana",
              poolAddress: spot.primaryPoolAddress,
              baseAssetId: assetRow.id,
              quoteSymbol: "SOL",
              quoteAddress: "So11111111111111111111111111111111111111112",
              dexId: spot.dexId ?? "pumpswap",
              priceUsd: spot.priceUsd ?? null,
              liquidityUsd: spot.liquidityUsd ?? null,
              volume24hUsd: spot.volume24hUsd ?? null,
              observedAt,
              providerSource: cgRes.providerName ?? "CoinGecko Onchain (Pool)",
            });
            if (
              (spot.buys24h != null || spot.sells24h != null) &&
              typeof upsertDexTransactionSnapshots === "function"
            ) {
              await upsertDexTransactionSnapshots([
                {
                  addressNormalized: matchedMint,
                  buys24h: spot.buys24h ?? null,
                  sells24h: spot.sells24h ?? null,
                  observedAt,
                },
              ]);
            }
            recordTokenActivitySnapshot(`spot:solana:${matchedMint}`, {
              address: matchedMint,
              priceUsd: spot.priceUsd ?? null,
              marketCapUsd: spot.marketCapUsd ?? null,
              liquidityUsd: spot.liquidityUsd ?? null,
              volume24hUsd: spot.volume24hUsd ?? null,
              change24hPct: spot.change24hPct ?? null,
              buys24h: spot.buys24h ?? null,
              sells24h: spot.sells24h ?? null,
              primaryPoolAddress: spot.primaryPoolAddress,
              logoUrl: spot.metadata?.logoUrl ?? null,
              observedAtMs: effectiveNowMs,
            });
            resolvedMints.add(matchedMint);
            resolvedCount += 1;
          }
          unresolvedMints = targetMints.filter((m) => !resolvedMints.has(m));
        }
      }
    }
    if (
      unresolvedMints.length > 0 &&
      typeof recordPumpFunCurveAttemptFailures === "function"
    ) {
      await recordPumpFunCurveAttemptFailures({
        addresses: unresolvedMints,
        attemptedAt: observedAt,
      }).catch(() => undefined);
    }

    return resolvedCount;
  } catch (err) {
    logDiscoveryError("resolveGraduatedPumpFunDexPoolsBatch", err);
    return 0;
  }
}

export async function refreshGraduatedMarketsBatch(options?: {
  network?: CatalogNetwork;
  nowMs?: number;
  force?: boolean;
  dbOverride?: RateLimitExecutor;
}): Promise<number> {
  const network = options?.network ?? "solana";
  if (inFlightGraduatedRefresh && !options?.force) {
    return inFlightGraduatedRefresh;
  }

  const effectiveNowMs = options?.nowMs ?? Date.now();
  if (!options?.force) {
    if (
      lastGraduatedRefreshAttemptMs !== null &&
      effectiveNowMs - lastGraduatedRefreshAttemptMs >= 0 &&
      effectiveNowMs - lastGraduatedRefreshAttemptMs <
        GRADUATED_REFRESH_COOLDOWN_MS
    ) {
      return 0;
    }
    lastGraduatedRefreshAttemptMs = effectiveNowMs;
  }

  const run = async (): Promise<number> => {
    try {
      if (typeof listGraduatedRefreshCandidates !== "function") {
        return 0;
      }
      const candidates = await listGraduatedRefreshCandidates({
        network,
        limit: 250,
      });
      return await executePoolsMultiRefresh({
        network,
        scope: "graduated_market_refresh",
        candidates,
        effectiveNowMs,
        force: options?.force ?? false,
        dbOverride: options?.dbOverride,
        backoffMap: graduatedPoolBackoff,
        allowBondingCurveDex: false,
      });
    } catch (err) {
      logDiscoveryError("refreshGraduatedMarketsBatch", err, { network });
      return 0;
    }
  };

  const promise = run().finally(() => {
    if (inFlightGraduatedRefresh === promise) {
      inFlightGraduatedRefresh = null;
    }
  });

  if (!options?.force) {
    inFlightGraduatedRefresh = promise;
  }

  return promise;
}

/**
 * Independently refreshes market metrics (price, verified market cap, 24H volume,
 * liquidity, 24H change) for the stalest batch of active ungraduated (Bonding) assets
 * that have an indexed primaryPoolAddress (<= 30 pools per 60s cooldown).
 */
export async function refreshBondingPoolsBatch(options?: {
  network?: CatalogNetwork;
  nowMs?: number;
  force?: boolean;
  dbOverride?: RateLimitExecutor;
}): Promise<number> {
  const network = options?.network ?? "solana";
  if (inFlightBondingPoolRefresh && !options?.force) {
    return inFlightBondingPoolRefresh;
  }

  const effectiveNowMs = options?.nowMs ?? Date.now();
  if (!options?.force) {
    if (
      lastBondingPoolRefreshAttemptMs !== null &&
      effectiveNowMs - lastBondingPoolRefreshAttemptMs >= 0 &&
      effectiveNowMs - lastBondingPoolRefreshAttemptMs <
        GRADUATED_REFRESH_COOLDOWN_MS
    ) {
      return 0;
    }
    lastBondingPoolRefreshAttemptMs = effectiveNowMs;
  }

  const run = async (): Promise<number> => {
    try {
      if (typeof listBondingPoolRefreshCandidates !== "function") {
        return 0;
      }
      const candidates = await listBondingPoolRefreshCandidates({
        network,
        limit: 120,
      });
      return await executePoolsMultiRefresh({
        network,
        scope: "bonding_market_refresh",
        candidates,
        effectiveNowMs,
        force: options?.force ?? false,
        dbOverride: options?.dbOverride,
        backoffMap: bondingPoolBackoff,
        allowBondingCurveDex: true,
      });
    } catch (err) {
      logDiscoveryError("refreshBondingPoolsBatch", err, { network });
      return 0;
    }
  };

  const promise = run().finally(() => {
    if (inFlightBondingPoolRefresh === promise) {
      inFlightBondingPoolRefresh = null;
    }
  });

  if (!options?.force) {
    inFlightBondingPoolRefresh = promise;
  }

  return promise;
}

/**
 * Retrieves a validated, sufficiently fresh SOL/USD reference price from the
 * existing market snapshot provider. Returns null if unavailable or stale.
 */
export async function getFreshSolUsdPrice(options?: {
  nowMs?: number;
  maxAgeMs?: number;
}): Promise<number | null> {
  const nowMs = options?.nowMs ?? Date.now();
  const maxAgeMs = options?.maxAgeMs ?? SOL_USD_MAX_AGE_MS;

  if (
    cachedSolUsd &&
    nowMs - cachedSolUsd.fetchedAt <= maxAgeMs &&
    Number.isFinite(cachedSolUsd.price) &&
    cachedSolUsd.price > 0
  ) {
    return cachedSolUsd.price;
  }

  try {
    const snapshot = await marketDataEngine.getMarketSnapshot();
    if (snapshot.status !== "live" || !snapshot.data) {
      return null;
    }
    const fetchedAt = snapshot.fetchedAt;
    if (
      typeof fetchedAt !== "number" ||
      !Number.isFinite(fetchedAt) ||
      nowMs - fetchedAt > maxAgeMs ||
      fetchedAt > nowMs + 60_000
    ) {
      return null;
    }

    const nativeSol = snapshot.data.nativePricesUsd?.SOL;
    const price =
      nativeSol !== undefined && nativeSol !== null
        ? nativeSol
        : (snapshot.data.spotAssets.find(
            (a) =>
              a.symbol.toUpperCase() === "SOL" ||
              a.metadata?.coingeckoId?.toLowerCase() === "solana",
          )?.priceUsd ?? null);

    if (
      typeof price === "number" &&
      Number.isFinite(price) &&
      price > 0
    ) {
      cachedSolUsd = { price, fetchedAt };
      return price;
    }
  } catch (err) {
    logDiscoveryError("getFreshSolUsdPrice", err);
  }

  return null;
}

/**
 * Batch-enriches ungraduated Pump.fun catalog assets with decoded on-chain
 * bonding-curve progress, derived USD price, and verified bonding-curve SOL liquidity
 * using 1 batched `getMultipleAccountsInfo` RPC call and 1 batched DB update.
 * Decoupled from `discovery_sync` cooldown with its own 15s distributed guard and
 * in-process singleflight coalescing to prevent concurrent enrichment runs.
 */
export async function enrichUngraduatedPumpFunCurves(options?: {
  connection?: Connection;
  nowMs?: number;
  force?: boolean;
  dbOverride?: RateLimitExecutor;
  priorityAddresses?: string[];
}): Promise<number> {
  const priorityList = Array.from(
    new Set((options?.priorityAddresses ?? []).map((a) => a.trim()).filter(Boolean)),
  );
  const isPriorityRun = priorityList.length > 0;

  if (
    inFlightCurveEnrichment &&
    !options?.force &&
    !options?.connection &&
    !isPriorityRun
  ) {
    return inFlightCurveEnrichment;
  }

  const effectiveNowMs = options?.nowMs ?? Date.now();
  if (!options?.force) {
    if (isPriorityRun) {
      if (
        lastPriorityCurveEnrichmentAttemptMs !== null &&
        effectiveNowMs - lastPriorityCurveEnrichmentAttemptMs >= 0 &&
        effectiveNowMs - lastPriorityCurveEnrichmentAttemptMs <
          PRIORITY_CURVE_COOLDOWN_MS
      ) {
        return 0;
      }
      lastPriorityCurveEnrichmentAttemptMs = effectiveNowMs;
    } else {
      if (
        lastCurveEnrichmentAttemptMs !== null &&
        effectiveNowMs - lastCurveEnrichmentAttemptMs >= 0 &&
        effectiveNowMs - lastCurveEnrichmentAttemptMs < CURVE_ENRICHMENT_COOLDOWN_MS
      ) {
        return 0;
      }
      // Claim the local cooldown window synchronously before any await so concurrent
      // calls in the same runtime cannot bypass the local guard.
      lastCurveEnrichmentAttemptMs = effectiveNowMs;
    }
  }

  const run = async (): Promise<number> => {
    try {
      if (!options?.force) {
        const curveGate = await checkDistributedRateLimit({
          scope: isPriorityRun
            ? "pumpfun_curve_priority"
            : "pumpfun_curve_enrichment",
          identifier: "solana",
          maxRequests: 1,
          windowMs: isPriorityRun
            ? PRIORITY_CURVE_COOLDOWN_MS
            : CURVE_ENRICHMENT_COOLDOWN_MS,
          nowMs: options?.nowMs,
          dbOverride: options?.dbOverride,
          allowTestFallback: true,
        });
        if (!curveGate.allowed) {
          return 0;
        }
      }

      const candidates =
        typeof listPumpFunCurveEnrichmentCandidates === "function"
          ? await listPumpFunCurveEnrichmentCandidates({
              unenrichedLimit: 100,
              enrichedLimit: 100,
            })
          : (
              await listCatalogAssets({
                network: "solana",
                origin: "pumpfun",
                graduated: false,
                sort: "stalest",
                limit: 200,
              })
            ).items;
      if (!candidates || candidates.length === 0) {
        return 0;
      }

      const selected = selectPumpFunCurveBatch(candidates, {
        maxBatchSize: MAX_PUMPFUN_CURVE_BATCH_SIZE,
        nowMs: options?.nowMs,
      });
      const prioritySet = new Set(priorityList);
      const batch =
        prioritySet.size > 0
          ? [
              ...candidates.filter((c) => prioritySet.has(c.address)),
              ...selected.filter((c) => !prioritySet.has(c.address)),
            ].slice(0, MAX_PUMPFUN_CURVE_BATCH_SIZE)
          : selected;
      if (batch.length === 0) {
        return 0;
      }

      const byAddress = new Map(batch.map((item) => [item.address, item]));
      const [decodedCurves, solUsdPrice] = await Promise.all([
        batchFetchPumpFunBondingCurves(
          batch.map((i) => i.address),
          { connection: options?.connection },
        ),
        getFreshSolUsdPrice({ nowMs: options?.nowMs }),
      ]);

      const observedAt = new Date(options?.nowMs ?? Date.now());
      const decodedAddresses = new Set(decodedCurves.map((d) => d.address));
      const failedAddresses = batch
        .map((item) => item.address)
        .filter((addr) => !decodedAddresses.has(addr));

      if (
        failedAddresses.length > 0 &&
        typeof recordPumpFunCurveAttemptFailures === "function"
      ) {
        await recordPumpFunCurveAttemptFailures({
          addresses: failedAddresses,
          attemptedAt: observedAt,
        });
      }

      if (decodedCurves.length === 0) return 0;

      const updates: PumpFunCurveEnrichmentUpdate[] = [];
      for (const entry of decodedCurves) {
        const existing = byAddress.get(entry.address);
        if (!existing) continue;

        const derivedPriceUsd = computePumpFunBondingCurvePriceUsd({
          virtualSolReserves: entry.decoded.virtualSolReserves,
          virtualTokenReserves: entry.decoded.virtualTokenReserves,
          tokenDecimals: existing.decimals ?? 6,
          solUsdPrice,
          complete: entry.decoded.complete,
        });

        const derivedLiquidityUsd = computePumpFunBondingCurveLiquidityUsd({
          realSolReserves: entry.decoded.realSolReserves,
          solUsdPrice,
          complete: entry.decoded.complete,
        });

        const derivedMarketCapUsd = computePumpFunBondingCurveMarketCapUsd({
          priceUsd: derivedPriceUsd,
          tokenTotalSupply: entry.decoded.tokenTotalSupply,
          tokenDecimals: existing.decimals ?? 6,
          complete: entry.decoded.complete,
        });

        updates.push({
          addressNormalized: existing.addressNormalized ?? existing.address,
          priceUsd: derivedPriceUsd,
          marketCapUsd: derivedMarketCapUsd,
          liquidityUsd: derivedLiquidityUsd,
          bondingCurveProgressPct: entry.decoded.progressPct,
          graduated: entry.decoded.complete,
          providerSource: "Solana RPC (Bonding Curve)",
          observedAt,
        });
      }

      if (updates.length === 0) return 0;

      const updatedCount = await batchUpdatePumpFunCurveEnrichment(updates);

      // Persist bonding milestones (50%, 80%) and graduation transitions idempotently
      if (process.env.DATABASE_URL && typeof recordIngestionEvent === "function") {
        for (const u of updates) {
          const milestoneTasks: Array<Promise<unknown>> = [];
          if (u.graduated) {
            milestoneTasks.push(
              recordIngestionEvent({
                eventKey: `graduation:${u.addressNormalized}`,
                network: "solana",
                source: `graduation:${u.addressNormalized}`,
                eventTimestamp: observedAt,
              }).catch(() => undefined),
            );
          } else {
            if (u.bondingCurveProgressPct >= 80) {
              milestoneTasks.push(
                recordIngestionEvent({
                  eventKey: `milestone:${u.addressNormalized}:80`,
                  network: "solana",
                  source: `bonding_milestone:80:${u.addressNormalized}`,
                  eventTimestamp: observedAt,
                }).catch(() => undefined),
              );
            }
            if (u.bondingCurveProgressPct >= 50) {
              milestoneTasks.push(
                recordIngestionEvent({
                  eventKey: `milestone:${u.addressNormalized}:50`,
                  network: "solana",
                  source: `bonding_milestone:50:${u.addressNormalized}`,
                  eventTimestamp: observedAt,
                }).catch(() => undefined),
              );
            }
          }
          if (milestoneTasks.length > 0) {
            await Promise.all(milestoneTasks);
          }
        }
      }

      const newlyGraduatedMints = updates
        .filter((u) => u.graduated)
        .map((u) => u.addressNormalized);
      if (newlyGraduatedMints.length > 0) {
        await resolveGraduatedPumpFunDexPoolsBatch({
          priorityAddresses: newlyGraduatedMints,
          nowMs: effectiveNowMs,
          dbOverride: options?.dbOverride,
        }).catch(() => 0);
      }

      return updatedCount;
    } catch (err) {
      logDiscoveryError("enrichUngraduatedPumpFunCurves", err);
      return 0;
    }
  };

  const promise = run().finally(() => {
    if (inFlightCurveEnrichment === promise) {
      inFlightCurveEnrichment = null;
    }
  });

  if (!options?.force && !options?.connection) {
    inFlightCurveEnrichment = promise;
  }

  return promise;
}

/**
 * Enriches active ungraduated (Bonding) Solana tokens with 24H volume, 24H buys/sells,
 * 24H price change, and verified marketCap using a single batched DexScreener call
 * (<= 30 mints per 60s cooldown), decoupled from on-chain curve-state RPC reads.
 */
export async function refreshBondingActivityBatch(options?: {
  nowMs?: number;
  force?: boolean;
  dbOverride?: RateLimitExecutor;
  fetchImpl?: typeof fetch;
}): Promise<number> {
  if (inFlightBondingActivityRefresh && !options?.force) {
    return inFlightBondingActivityRefresh;
  }

  const effectiveNowMs = options?.nowMs ?? Date.now();
  if (!options?.force) {
    if (
      lastBondingActivityRefreshAttemptMs !== null &&
      effectiveNowMs - lastBondingActivityRefreshAttemptMs >= 0 &&
      effectiveNowMs - lastBondingActivityRefreshAttemptMs <
        GRADUATED_REFRESH_COOLDOWN_MS
    ) {
      return 0;
    }
    lastBondingActivityRefreshAttemptMs = effectiveNowMs;
  }

  const run = async (): Promise<number> => {
    try {
      if (!options?.force) {
        const gate = await checkDistributedRateLimit({
          scope: "bonding_activity_refresh",
          identifier: "solana",
          maxRequests: 1,
          windowMs: GRADUATED_REFRESH_COOLDOWN_MS,
          nowMs: effectiveNowMs,
          dbOverride: options?.dbOverride,
          allowTestFallback: true,
        });
        if (!gate.allowed) {
          return 0;
        }
      }

      if (typeof listBondingActivityCandidates !== "function") {
        return 0;
      }
      const candidates = await listBondingActivityCandidates({
        network: "solana",
        limit: 120,
      });
      if (!candidates || candidates.length === 0) {
        return 0;
      }

      const batch = candidates.slice(0, MAX_POOLS_MULTI_BATCH_SIZE);
      const activityByMint = await fetchSolanaTokenActivityBatch(
        batch.map((c) => c.address),
        { nowMs: effectiveNowMs, fetchImpl: options?.fetchImpl },
      );
      if (activityByMint.size === 0) {
        return 0;
      }

      const observedAt = new Date(effectiveNowMs);
      const updates: GraduatedMarketMetricsUpdate[] = [];
      for (const candidate of batch) {
        const snap = activityByMint.get(candidate.address);
        if (!snap) continue;
        updates.push({
          addressNormalized: candidate.addressNormalized ?? candidate.address,
          priceUsd: snap.priceUsd,
          marketCapUsd: snap.marketCapUsd,
          volume24hUsd: snap.volume24hUsd,
          liquidityUsd: snap.liquidityUsd,
          change24hPct: snap.change24hPct,
          buys24h: snap.buys24h ?? null,
          sells24h: snap.sells24h ?? null,
          providerSource: "DexScreener (Solana)",
          observedAt,
        });
      }

      if (updates.length === 0) return 0;
      if (typeof batchUpdateGraduatedMarketMetrics !== "function") return 0;
      return await batchUpdateGraduatedMarketMetrics("solana", updates);
    } catch (err) {
      logDiscoveryError("refreshBondingActivityBatch", err);
      return 0;
    }
  };

  const promise = run().finally(() => {
    if (inFlightBondingActivityRefresh === promise) {
      inFlightBondingActivityRefresh = null;
    }
  });

  if (!options?.force) {
    inFlightBondingActivityRefresh = promise;
  }

  return promise;
}

export interface SyncExternalMarketsOptions {
  force?: boolean;
  includeSolanaRpcFallback?: boolean;
  dbOverride?: RateLimitExecutor;
  nowMs?: number;
}

function resolveCatalogPoolQuote(
  network: CatalogNetwork,
  spot: SpotAsset,
): { quoteAddress: string; quoteSymbol: string } | null {
  if (network === "solana") {
    const rawAddr = spot.quoteAsset?.address?.trim();
    const rawSym = spot.quoteAsset?.symbol?.trim();
    return {
      quoteAddress:
        rawAddr && rawAddr.length > 0
          ? rawAddr
          : "So11111111111111111111111111111111111111112",
      quoteSymbol: rawSym && rawSym !== "UNKNOWN" ? rawSym : "SOL",
    };
  }

  const rawAddr = spot.quoteAsset?.address?.trim();
  if (!rawAddr || !isAddress(rawAddr)) {
    return null;
  }

  const normalizedAddr = getAddress(rawAddr);
  if (normalizedAddr === zeroAddress) {
    return null;
  }

  const isWeth9 =
    normalizedAddr.toLowerCase() === ROBINHOOD_WETH9_ADDRESS.toLowerCase();
  const rawSym = spot.quoteAsset?.symbol?.trim();
  const quoteSymbol =
    rawSym && rawSym !== "UNKNOWN" ? rawSym : isWeth9 ? "WETH" : "UNKNOWN";

  return {
    quoteAddress: normalizedAddr,
    quoteSymbol,
  };
}

export const normalizedWebhookEventSchema = z.object({
  eventId: z.string().trim().min(4).max(160),
  network: z.enum(["solana", "robinhood"]),
  eventType: z.enum(["token_created", "pool_initialized", "curve_graduated"]),
  txSignature: z.string().trim().min(8).max(160),
  programOrFactoryAddress: z.string().trim().min(3).max(128),
  timestamp: z.number().int().positive(),
  token: z.object({
    address: z.string().trim().min(3).max(128),
    name: z.string().trim().min(1).max(120),
    symbol: z.string().trim().min(1).max(32),
    decimals: z.number().int().min(0).max(36).nullable().optional(),
    logoUrl: z.string().url().nullable().optional(),
    metadataUri: z.string().max(512).nullable().optional(),
    mintAuthority: z.string().nullable().optional(),
    freezeAuthority: z.string().nullable().optional(),
    bondingCurveProgressPct: z.number().min(0).max(100).optional(),
  }),
  pool: z
    .object({
      poolAddress: z.string().trim().min(3).max(128),
      quoteAddress: z.string().trim().min(1).max(128),
      quoteSymbol: z.string().trim().min(1).max(32),
      dexId: z.string().trim().min(1).max(64),
      feeTierBps: z.number().int().min(0).max(100_000).nullable().optional(),
      priceUsd: z.number().finite().nonnegative().nullable().optional(),
      liquidityUsd: z.number().finite().nonnegative().nullable().optional(),
      volume24hUsd: z.number().finite().nonnegative().nullable().optional(),
    })
    .optional(),
});

export type NormalizedWebhookEvent = z.infer<typeof normalizedWebhookEventSchema>;

/**
 * Verifies webhook HMAC-SHA256 signature (requiring timestamp bound into the signed payload)
 * or Bearer authHeader for Helius.
 */
export function verifyWebhookAuthentication(params: {
  rawBody: string;
  signatureHeader: string | null;
  authorizationHeader: string | null;
  timestampHeader: string | null;
  secret: string | undefined;
}): { ok: boolean; reason?: string } {
  const secret = params.secret?.trim();
  if (!secret) {
    return {
      ok: false,
      reason: "Webhook secret is not configured on the server.",
    };
  }

  const trimmedTimestamp = params.timestampHeader?.trim() ?? "";
  if (trimmedTimestamp) {
    if (!/^\d+$/.test(trimmedTimestamp)) {
      return { ok: false, reason: "Invalid webhook timestamp header." };
    }
    const ts = Number(trimmedTimestamp);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(ts) || Math.abs(nowSec - ts) > 300) {
      return { ok: false, reason: "Webhook timestamp outside 5m replay window." };
    }
  }

  if (params.signatureHeader) {
    if (!trimmedTimestamp) {
      return {
        ok: false,
        reason: "Missing required x-hafnir-timestamp header for HMAC verification.",
      };
    }

    const provided = params.signatureHeader.trim().replace(/^sha256=/i, "");
    const signedPayload = `${trimmedTimestamp}.${params.rawBody}`;
    const expected = crypto
      .createHmac("sha256", secret)
      .update(signedPayload)
      .digest("hex");

    const a = Buffer.from(provided, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return { ok: true };
    }
    return { ok: false, reason: "Invalid webhook HMAC signature." };
  }

  if (params.authorizationHeader?.startsWith("Bearer ")) {
    const token = params.authorizationHeader.slice("Bearer ".length).trim();
    const a = Buffer.from(token, "utf8");
    const b = Buffer.from(secret, "utf8");
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return { ok: true };
    }
    return { ok: false, reason: "Invalid webhook bearer token." };
  }

  return { ok: false, reason: "Missing webhook authentication credentials." };
}

/**
 * Ingests a validated webhook event into `market_asset` and `market_pool` with replay protection.
 */
export async function ingestNormalizedEvent(
  rawPayload: unknown,
): Promise<{
  accepted: boolean;
  duplicate: boolean;
  canonicalId: string;
  origin: AssetOrigin;
}> {
  const event = normalizedWebhookEventSchema.parse(rawPayload);

  // Verify program/factory identity for Solana
  let origin: AssetOrigin = "unknown";
  if (event.network === "solana") {
    const verified = VERIFIED_SOLANA_PROGRAMS.get(event.programOrFactoryAddress);
    if (!verified) {
      throw new Error(
        `Unrecognized Solana program ID: ${event.programOrFactoryAddress}`,
      );
    }
    origin = verified;
  } else {
    origin = classifyOriginFromDexOrProgram(
      "robinhood",
      event.pool?.dexId ?? event.programOrFactoryAddress,
    );
  }

  const eventKey = `${event.network}:${event.txSignature}:${event.eventType}:${event.eventId}`;
  const canonicalId = `spot:${event.network}:${event.network === "solana" ? event.token.address : event.token.address.toLowerCase()}`;

  if (await hasIngestionEvent(eventKey)) {
    return {
      accepted: false,
      duplicate: true,
      canonicalId,
      origin,
    };
  }

  const poolDexId = event.pool?.dexId;
  const graduated =
    event.eventType === "curve_graduated" ||
    (event.eventType === "pool_initialized" &&
      Boolean(event.pool) &&
      !isBondingCurveDexId(poolDexId) &&
      isListedSpotDexId(poolDexId));

  const observedAt = new Date(event.timestamp * 1000);
  const assetRow = await upsertMarketAsset({
    network: event.network,
    address: event.token.address,
    name: event.token.name,
    symbol: event.token.symbol,
    decimals: event.token.decimals ?? null,
    logoUrl: event.token.logoUrl ?? null,
    metadataUri: event.token.metadataUri ?? null,
    origin,
    launchPlatform: event.pool?.dexId ?? origin,
    mintAuthority: event.token.mintAuthority ?? null,
    freezeAuthority: event.token.freezeAuthority ?? null,
    priceUsd: event.pool?.priceUsd ?? null,
    liquidityUsd: event.pool?.liquidityUsd ?? null,
    volume24hUsd: event.pool?.volume24hUsd ?? null,
    bondingCurveProgressPct:
      event.token.bondingCurveProgressPct ?? (graduated ? 100 : 0),
    graduated,
    authoritativeGraduation:
      graduated || isBondingCurveDexId(event.pool?.dexId ?? origin),
    primaryPoolAddress: event.pool?.poolAddress ?? null,
    providerSource: "Verified Webhook",
    tokenCreatedAt: observedAt,
    observedAt,
  });

  if (event.pool) {
    await upsertMarketPool({
      network: event.network,
      poolAddress: event.pool.poolAddress,
      baseAssetId: assetRow.id,
      quoteSymbol: event.pool.quoteSymbol,
      quoteAddress: event.pool.quoteAddress,
      dexId: event.pool.dexId,
      feeTierBps: event.pool.feeTierBps ?? null,
      priceUsd: event.pool.priceUsd ?? null,
      liquidityUsd: event.pool.liquidityUsd ?? null,
      volume24hUsd: event.pool.volume24hUsd ?? null,
      poolCreatedAt: observedAt,
      observedAt,
      providerSource: "Verified Webhook",
    });
  }

  // Record completion only after asset and pool persistence succeed so transient failures remain retryable.
  const dedup = await recordIngestionEvent({
    eventKey,
    network: event.network,
    source: "webhook",
    txSignature: event.txSignature,
    eventTimestamp: observedAt,
  });

  if (graduated) {
    await recordIngestionEvent({
      eventKey: `graduation:${assetRow.addressNormalized}`,
      network: event.network,
      source: `graduation:${assetRow.addressNormalized}`,
      txSignature: event.txSignature,
      eventTimestamp: observedAt,
    }).catch(() => undefined);
  }

  if (!dedup.accepted) {
    return {
      accepted: false,
      duplicate: true,
      canonicalId: assetRow.canonicalId,
      origin,
    };
  }

  return {
    accepted: true,
    duplicate: false,
    canonicalId: assetRow.canonicalId,
    origin,
  };
}

/**
 * Discovers recent on-chain Pump.fun token creations directly from Solana RPC
 * so pre-graduation tokens enter `market_asset` without waiting for CoinGecko/GeckoTerminal.
 */
async function discoverRecentPumpFunMints(limit = 4): Promise<number> {
  const rpcUrl = process.env.SOLANA_RPC_URL?.trim() || clusterApiUrl("mainnet-beta");
  const connection = new Connection(rpcUrl, "confirmed");
  const pumpClassifier = new SolanaPumpFunAdapter(coinGeckoOnchainAdapter);
  let ingestedCount = 0;

  try {
    const signatures = await connection.getSignaturesForAddress(
      PUMP_FUN_PROGRAM_ID,
      { limit: Math.min(limit * 2, 10) },
    );

    for (const sigInfo of signatures) {
      if (sigInfo.err || ingestedCount >= limit) continue;

      const dedupKey = `solana:${sigInfo.signature}:pumpfun_scan`;
      if (await hasIngestionEvent(dedupKey)) continue;

      const tx = await connection.getParsedTransaction(sigInfo.signature, {
        maxSupportedTransactionVersion: 0,
      });
      if (!tx) continue;

      const postBalances = tx.meta?.postTokenBalances ?? [];
      const candidateMint = postBalances.find(
        (b) =>
          b.mint &&
          b.mint !== "So11111111111111111111111111111111111111112",
      )?.mint;
      if (!candidateMint) continue;

      const originRes = await pumpClassifier.classifySolanaMint(candidateMint);
      if (originRes.classification !== "pumpfun" || !originRes.bondingCurve) {
        continue;
      }

      // Inspect SPL mint authorities directly from parsed account info
      let mintAuthority: string | null = null;
      let freezeAuthority: string | null = null;
      let decimals = 6;
      try {
        const parsedMint = await connection.getParsedAccountInfo(
          new PublicKey(candidateMint),
        );
        const info = (
          parsedMint.value?.data as {
            parsed?: {
              info?: {
                decimals?: number;
                mintAuthority?: string | null;
                freezeAuthority?: string | null;
              };
            };
          } | null
        )?.parsed?.info;
        if (info) {
          decimals = info.decimals ?? 6;
          mintAuthority = info.mintAuthority ?? null;
          freezeAuthority = info.freezeAuthority ?? null;
        }
      } catch {
        // non-fatal authority enrichment failure
      }

      const blockObservedAt = sigInfo.blockTime
        ? new Date(Number(sigInfo.blockTime) * 1000)
        : null;
      await upsertMarketAsset({
        network: "solana",
        address: candidateMint,
        name: `Pump.fun ${candidateMint.slice(0, 6)}`,
        symbol: candidateMint.slice(0, 6).toUpperCase(),
        decimals,
        origin: "pumpfun",
        launchPlatform: originRes.bondingCurve.graduated ? "pumpswap" : "pumpfun",
        mintAuthority,
        freezeAuthority,
        bondingCurveProgressPct: originRes.bondingCurve.progressPct,
        graduated: originRes.bondingCurve.graduated,
        authoritativeGraduation: true,
        primaryPoolAddress: originRes.bondingCurve.pumpSwapPoolAddress,
        providerSource: "Solana RPC (Pump.fun)",
        tokenCreatedAt: blockObservedAt ?? new Date(),
        observedAt: blockObservedAt,
      });

      const recorded = await recordIngestionEvent({
        eventKey: dedupKey,
        network: "solana",
        source: "solana_rpc",
        txSignature: sigInfo.signature,
        eventTimestamp: sigInfo.blockTime
          ? new Date(Number(sigInfo.blockTime) * 1000)
          : new Date(),
      });

      if (recorded.accepted) {
        ingestedCount += 1;
      }
    }
  } catch (err) {
    logDiscoveryError("discoverRecentPumpFunMints", err);
  }

  return ingestedCount;
}

async function persistDiscoveredSpotAssets(
  network: CatalogNetwork,
  spots: SpotAsset[],
  providerName: string | null,
): Promise<{ syncedAssets: number; syncedPools: number }> {
  let syncedAssets = 0;
  let syncedPools = 0;

  for (const spot of spots) {
    let decimals = spot.decimals;
    let name = spot.name;
    let symbol = spot.symbol;

    // Enrich missing Robinhood Chain ERC-20 metadata via viem RPC
    if (network === "robinhood" && (!spot.decimals || spot.symbol === "UNKNOWN")) {
      const rpc = await robinhoodRpcAdapter.getTokenContractDetails(spot.address);
      if (rpc.status === "live" && rpc.data) {
        decimals = rpc.data.decimals;
        name = rpc.data.name;
        symbol = rpc.data.symbol;
      }
    }

    const origin = classifyOriginFromDexOrProgram(network, spot.dexId);
    const authoritativeGraduated = isConfirmedGraduatedSpotAsset(spot);
    const isCurveDex = isBondingCurveDexId(spot.dexId);
    const spotObservedAt = spot.updatedAt ? new Date(spot.updatedAt) : null;
    const resolvedProvider = providerName ?? spot.provider;

    const assetRow = await upsertMarketAsset({
      network,
      address: spot.address,
      name,
      symbol,
      decimals,
      logoUrl: spot.metadata.logoUrl,
      origin,
      launchPlatform: spot.dexId,
      priceUsd: spot.priceUsd,
      marketCapUsd: spot.marketCapUsd ?? null,
      liquidityUsd: spot.liquidityUsd,
      volume24hUsd: spot.volume24hUsd,
      change24hPct: spot.change24hPct,
      graduated: authoritativeGraduated,
      authoritativeGraduation: authoritativeGraduated || isCurveDex,
      primaryPoolAddress: spot.primaryPoolAddress,
      providerSource: resolvedProvider,
      tokenCreatedAt: resolveVerifiedPoolCreatedAt(spot.createdAt),
      observedAt: spotObservedAt,
    });
    if (
      network === "solana" &&
      (spot.buys24h != null || spot.sells24h != null) &&
      typeof upsertDexTransactionSnapshots === "function"
    ) {
      await upsertDexTransactionSnapshots([
        {
          addressNormalized: spot.address,
          buys24h: spot.buys24h ?? null,
          sells24h: spot.sells24h ?? null,
          observedAt: spotObservedAt ?? new Date(),
        },
      ]);
    }
    syncedAssets += 1;

    if (spot.primaryPoolAddress) {
      const poolQuote = resolveCatalogPoolQuote(network, spot);
      if (poolQuote) {
        await upsertMarketPool({
          network,
          poolAddress: spot.primaryPoolAddress,
          baseAssetId: assetRow.id,
          quoteSymbol: poolQuote.quoteSymbol,
          quoteAddress: poolQuote.quoteAddress,
          dexId: spot.dexId ?? "unknown",
          priceUsd: spot.priceUsd,
          liquidityUsd: spot.liquidityUsd,
          volume24hUsd: spot.volume24hUsd,
          observedAt: spotObservedAt,
          providerSource: resolvedProvider,
        });
        syncedPools += 1;
      }
    }
  }

  return { syncedAssets, syncedPools };
}

/**
 * Verifies a Solana multi-DEX pool candidate before listing it as Graduated:
 * - Solana network with valid base58 mint and pool addresses
 * - Listed non-bonding-curve DEX venue (Raydium, Meteora, Orca, PumpSwap, etc.)
 * - Active & tradable: positive price, >= $1,000 liquidity, and positive activity or >= $5,000 liquidity
 */
export function isVerifiedGraduatedDexPool(spot: SpotAsset): boolean {
  if (spot.network !== "solana") return false;
  const poolAddr = spot.primaryPoolAddress?.trim();
  if (!poolAddr || !spot.address?.trim()) return false;

  try {
    new PublicKey(spot.address.trim());
    new PublicKey(poolAddr);
  } catch {
    return false;
  }

  if (isBondingCurveDexId(spot.dexId) || !isListedSpotDexId(spot.dexId)) {
    return false;
  }

  if (
    spot.priceUsd === null ||
    !Number.isFinite(spot.priceUsd) ||
    spot.priceUsd <= 0
  ) {
    return false;
  }

  if (
    spot.liquidityUsd === null ||
    !Number.isFinite(spot.liquidityUsd) ||
    spot.liquidityUsd < MIN_GRADUATED_POOL_LIQUIDITY_USD
  ) {
    return false;
  }

  const vol = spot.volume24hUsd ?? 0;
  return vol > 0 || spot.liquidityUsd >= 5_000;
}

/**
 * Selects the single best verified pool for a token's primary `market_asset` display,
 * scoring by liquidity + 24h trading activity.
 */
export function selectPrimaryGraduatedPool(
  pools: readonly SpotAsset[],
): SpotAsset | null {
  let best: SpotAsset | null = null;
  let bestScore = -1;
  for (const pool of pools) {
    if (!isVerifiedGraduatedDexPool(pool)) continue;
    const score = (pool.liquidityUsd ?? 0) + (pool.volume24hUsd ?? 0) * 0.5;
    if (!best || score > bestScore) {
      best = pool;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Discovers active Solana pools across Raydium, Meteora, Orca, and PumpSwap via
 * GeckoTerminal / CoinGecko Onchain, deduplicates assets by canonical mint address,
 * preserves all verified pools in `market_pool`, and selects the best primary pool.
 */
export async function discoverMultiDexGraduatedPoolsBatch(options?: {
  nowMs?: number;
  force?: boolean;
  dbOverride?: RateLimitExecutor;
}): Promise<{ syncedAssets: number; syncedPools: number }> {
  if (inFlightMultiDexDiscovery && !options?.force) {
    return inFlightMultiDexDiscovery;
  }

  const effectiveNowMs = options?.nowMs ?? Date.now();
  const { multiDexDiscoveryCooldownMs } = getMarketSyncCooldowns();
  if (!options?.force) {
    if (
      lastMultiDexDiscoveryAttemptMs !== null &&
      effectiveNowMs - lastMultiDexDiscoveryAttemptMs >= 0 &&
      effectiveNowMs - lastMultiDexDiscoveryAttemptMs <
        multiDexDiscoveryCooldownMs
    ) {
      return { syncedAssets: 0, syncedPools: 0 };
    }
    lastMultiDexDiscoveryAttemptMs = effectiveNowMs;
  }

  const run = async (): Promise<{
    syncedAssets: number;
    syncedPools: number;
  }> => {
    try {
      if (!options?.force) {
        const gate = await checkDistributedRateLimit({
          scope: "multidex_graduated_discovery",
          identifier: "solana",
          maxRequests: 1,
          windowMs: multiDexDiscoveryCooldownMs,
          nowMs: effectiveNowMs,
          dbOverride: options?.dbOverride,
          allowTestFallback: true,
        });
        if (!gate.allowed) {
          return { syncedAssets: 0, syncedPools: 0 };
        }
      }

      if (typeof coinGeckoOnchainAdapter.discoverPoolsByDex !== "function") {
        return { syncedAssets: 0, syncedPools: 0 };
      }

      const res = await coinGeckoOnchainAdapter.discoverPoolsByDex(
        "solana",
        SOLANA_GRADUATED_DEX_SLUGS,
        { limitPerDex: 15 },
      );
      if (res.status !== "live" || !res.data || res.data.length === 0) {
        return { syncedAssets: 0, syncedPools: 0 };
      }

      const poolsByCanonical = new Map<string, SpotAsset[]>();
      for (const pool of res.data) {
        if (!isVerifiedGraduatedDexPool(pool)) continue;
        const list = poolsByCanonical.get(pool.canonicalId) ?? [];
        list.push(pool);
        poolsByCanonical.set(pool.canonicalId, list);
      }

      let syncedAssets = 0;
      let syncedPools = 0;
      const providerName = res.providerName ?? "CoinGecko Onchain";

      for (const pools of poolsByCanonical.values()) {
        const primary = selectPrimaryGraduatedPool(pools);
        if (!primary) continue;

        const observedAt = primary.updatedAt
          ? new Date(primary.updatedAt)
          : new Date(effectiveNowMs);
        const assetRow = await upsertMarketAsset({
          network: "solana",
          address: primary.address,
          name: primary.name,
          symbol: primary.symbol,
          decimals: primary.decimals,
          logoUrl: primary.metadata.logoUrl,
          origin: classifyOriginFromDexOrProgram("solana", primary.dexId),
          launchPlatform: primary.dexId,
          priceUsd: primary.priceUsd,
          marketCapUsd: primary.marketCapUsd ?? null,
          liquidityUsd: primary.liquidityUsd,
          volume24hUsd: primary.volume24hUsd,
          change24hPct: primary.change24hPct,
          graduated: true,
          authoritativeGraduation: true,
          primaryPoolAddress: primary.primaryPoolAddress,
          providerSource: providerName,
          tokenCreatedAt: resolveVerifiedPoolCreatedAt(primary.createdAt),
          observedAt,
        });
        if (
          (primary.buys24h != null || primary.sells24h != null) &&
          typeof upsertDexTransactionSnapshots === "function"
        ) {
          await upsertDexTransactionSnapshots([
            {
              addressNormalized: primary.address,
              buys24h: primary.buys24h ?? null,
              sells24h: primary.sells24h ?? null,
              observedAt,
            },
          ]);
        }
        if (
          primary.buys24h != null ||
          primary.sells24h != null ||
          primary.volume24hUsd != null
        ) {
          recordTokenActivitySnapshot(primary.canonicalId, {
            address: primary.address,
            priceUsd: primary.priceUsd ?? null,
            marketCapUsd: primary.marketCapUsd ?? null,
            liquidityUsd: primary.liquidityUsd ?? null,
            volume24hUsd: primary.volume24hUsd ?? null,
            change24hPct: primary.change24hPct ?? null,
            buys24h: primary.buys24h ?? null,
            sells24h: primary.sells24h ?? null,
            primaryPoolAddress: primary.primaryPoolAddress ?? null,
            logoUrl: primary.metadata?.logoUrl ?? null,
            observedAtMs: observedAt.getTime(),
          });
        }
        syncedAssets += 1;

        for (const pool of pools) {
          if (!pool.primaryPoolAddress) continue;
          const poolQuote = resolveCatalogPoolQuote("solana", pool);
          if (!poolQuote) continue;
          await upsertMarketPool({
            network: "solana",
            poolAddress: pool.primaryPoolAddress,
            baseAssetId: assetRow.id,
            quoteSymbol: poolQuote.quoteSymbol,
            quoteAddress: poolQuote.quoteAddress,
            dexId: pool.dexId ?? "unknown",
            priceUsd: pool.priceUsd,
            liquidityUsd: pool.liquidityUsd,
            volume24hUsd: pool.volume24hUsd,
            observedAt: pool.updatedAt ? new Date(pool.updatedAt) : observedAt,
            providerSource: providerName,
          });
          syncedPools += 1;
        }
      }

      return { syncedAssets, syncedPools };
      return { syncedAssets, syncedPools };
    } catch (err) {
      logDiscoveryError("discoverMultiDexGraduatedPoolsBatch", err);
      return { syncedAssets: 0, syncedPools: 0 };
    }
  };

  const promise = run().finally(() => {
    if (inFlightMultiDexDiscovery === promise) {
      inFlightMultiDexDiscovery = null;
    }
  });

  if (!options?.force) {
    inFlightMultiDexDiscovery = promise;
  }

  return promise;
}

export interface SyncExternalMarketsResult {
  syncedAssets: number;
  syncedPools: number;
  skippedCooldown: boolean;
  skippedOverlap?: boolean;
  ok?: boolean;
  partial?: boolean;
  errors?: Array<{ step: string; reason: string }>;
  callStats?: CoinGeckoCallStats;
  lastSuccessfulSyncAt?: string | null;
}

/**
 * Syncs external tokens and pools from CoinGecko Onchain / GeckoTerminal (and optional Solana RPC fallback)
 * into the persistent PostgreSQL `market_asset` + `market_pool` catalog.
 * - Acquires a cross-instance PostgreSQL lease so overlapping syncs never run concurrently.
 * - Respects a shared PostgreSQL cooldown.
 * - Tracks per-sync CoinGecko / GeckoTerminal call counts and 429s via AsyncLocalStorage.
 * - Only advances the canonical "last updated" marker when the full sync succeeds cleanly (not failed/partial).
 */
export async function syncExternalMarketsToCatalog(
  network: CatalogNetwork,
  forceOrOptions: boolean | SyncExternalMarketsOptions = false,
): Promise<SyncExternalMarketsResult> {
  const options: SyncExternalMarketsOptions =
    typeof forceOrOptions === "boolean"
      ? { force: forceOrOptions }
      : forceOrOptions;
  const force = options.force ?? false;
  const includeSolanaRpcFallback = options.includeSolanaRpcFallback ?? force;
  const startedAtMs = Date.now();
  const errors: Array<{ step: string; reason: string }> = [];

  // Enforce cooldown gate BEFORE lease acquisition when `!force` so bursts
  // during cooldown short-circuit cleanly with `skippedCooldown: true`.
  if (!force) {
    const { syncCooldownMs } = getMarketSyncCooldowns();
    const syncGate = await checkDistributedRateLimit({
      scope: "discovery_sync",
      identifier: network,
      maxRequests: 1,
      windowMs: syncCooldownMs,
      nowMs: options.nowMs,
      dbOverride: options.dbOverride,
      allowTestFallback: true,
    });
    if (!syncGate.allowed) {
      return {
        syncedAssets: 0,
        syncedPools: 0,
        skippedCooldown: true,
        skippedOverlap: false,
        ok: true,
        partial: false,
        errors: [],
        callStats: createEmptyCoinGeckoCallStats(),
      };
    }
  }

  // In-process overlap guard prevents duplicate concurrent work even before DB round-trip.
  if (activeInProcessSyncNetworks.has(network)) {
    return {
      syncedAssets: 0,
      syncedPools: 0,
      skippedCooldown: false,
      skippedOverlap: true,
      ok: true,
      partial: false,
      errors: [],
      callStats: createEmptyCoinGeckoCallStats(),
    };
  }
  activeInProcessSyncNetworks.add(network);

  let leaseOwnerKey: string | null = null;
  let leaseAcquired = false;

  try {
    const lease = await acquireMarketSyncLease(network, {
      nowMs: options.nowMs,
      dbOverride: options.dbOverride,
    });
    if (!lease.acquired) {
      return {
        syncedAssets: 0,
        syncedPools: 0,
        skippedCooldown: false,
        skippedOverlap: true,
        ok: true,
        partial: false,
        errors: [],
        callStats: createEmptyCoinGeckoCallStats(),
      };
    }
    leaseAcquired = true;
    leaseOwnerKey = lease.ownerKey;

    const { result, stats } = await runWithCoinGeckoMeter(async () => {
      let syncedAssets = 0;
      let syncedPools = 0;

      // Keep limit=40 aligned with /api/markets/discover so both paths share the same
      // MarketDataEngine cache key and in-flight /trending_pools deduplication.
      const [discovered, discoveredNewPools] = await Promise.all([
        marketDataEngine.discoverTokens({
          network,
          limit: 40,
        }),
        network === "solana"
          ? marketDataEngine.discoverTokens({
              network,
              limit: 40,
              mode: "new",
            })
          : Promise.resolve(null),
      ]);

      if (discovered.status !== "live") {
        errors.push({
          step: "trending_pools",
          reason: discovered.unavailableReason ?? "Provider returned unavailable.",
        });
      }
      if (network === "solana" && discoveredNewPools && discoveredNewPools.status !== "live") {
        errors.push({
          step: "new_pools",
          reason:
            discoveredNewPools.unavailableReason ?? "Provider returned unavailable.",
        });
      }

      const combinedByCanonical = new Map<string, SpotAsset>();
      const addSpots = (spots: SpotAsset[]) => {
        for (const spot of spots) {
          const existing = combinedByCanonical.get(spot.canonicalId);
          if (
            !existing ||
            (spot.liquidityUsd ?? 0) > (existing.liquidityUsd ?? 0)
          ) {
            combinedByCanonical.set(spot.canonicalId, spot);
          }
        }
      };

      if (discovered.status === "live" && discovered.data) {
        addSpots(discovered.data);
      }
      if (discoveredNewPools?.status === "live" && discoveredNewPools.data) {
        addSpots(discoveredNewPools.data);
      }

      if (combinedByCanonical.size > 0) {
        const persisted = await persistDiscoveredSpotAssets(
          network,
          Array.from(combinedByCanonical.values()),
          discovered.providerName ?? discoveredNewPools?.providerName ?? null,
        );
        syncedAssets += persisted.syncedAssets;
        syncedPools += persisted.syncedPools;
      }

      if (network === "solana") {
        const runSubTask = async <T>(
          step: string,
          fn: () => Promise<T>,
          fallback: T,
        ): Promise<T> => {
          try {
            return await fn();
          } catch (err) {
            const reason =
              err instanceof Error ? err.message : String(err ?? "unknown_error");
            errors.push({ step, reason });
            logDiscoveryError(step, err, { network });
            return fallback;
          }
        };

        const [
          curveEnriched,
          bondingPoolRefreshed,
          bondingActivityRefreshed,
          multiDexDiscovered,
          graduatedPoolsResolved,
          hafnirDbcGraduations,
          graduatedRefreshed,
        ] = await Promise.all([
          runSubTask(
            "enrich_pumpfun_curves",
            () =>
              enrichUngraduatedPumpFunCurves({
                nowMs: options.nowMs,
                force: options.force,
                dbOverride: options.dbOverride,
              }),
            0,
          ),
          runSubTask(
            "refresh_bonding_pools",
            () =>
              refreshBondingPoolsBatch({
                network: "solana",
                nowMs: options.nowMs,
                force: options.force,
                dbOverride: options.dbOverride,
              }),
            0,
          ),
          runSubTask(
            "refresh_bonding_activity",
            () =>
              refreshBondingActivityBatch({
                nowMs: options.nowMs,
                force: options.force,
                dbOverride: options.dbOverride,
              }),
            0,
          ),
          runSubTask(
            "multidex_graduated_discovery",
            () =>
              discoverMultiDexGraduatedPoolsBatch({
                nowMs: options.nowMs,
                force: options.force,
                dbOverride: options.dbOverride,
              }),
            { syncedAssets: 0, syncedPools: 0 },
          ),
          runSubTask(
            "resolve_graduated_pools",
            () =>
              resolveGraduatedPumpFunDexPoolsBatch({
                nowMs: options.nowMs,
                force: options.force,
                dbOverride: options.dbOverride,
              }),
            0,
          ),
          runSubTask(
            "sync_hafnir_dbc_graduations",
            () =>
              syncHafnirDbcGraduationsBatch({
                nowMs: options.nowMs,
                force: options.force,
                dbOverride: options.dbOverride,
              }),
            { checked: 0, graduated: 0, skippedCooldown: false },
          ),
          runSubTask(
            "refresh_graduated_markets",
            () =>
              refreshGraduatedMarketsBatch({
                network: "solana",
                nowMs: options.nowMs,
                force: options.force,
                dbOverride: options.dbOverride,
              }),
            0,
          ),
        ]);

        syncedAssets +=
          curveEnriched +
          bondingPoolRefreshed +
          bondingActivityRefreshed +
          multiDexDiscovered.syncedAssets +
          graduatedPoolsResolved +
          hafnirDbcGraduations.graduated +
          graduatedRefreshed;
        syncedPools += multiDexDiscovered.syncedPools;
      }

      if (network === "solana" && includeSolanaRpcFallback) {
        let allowRpc = true;
        if (!force) {
          const rpcGate = await checkDistributedRateLimit({
            scope: "discovery_rpc_fallback",
            identifier: "solana",
            maxRequests: 1,
            windowMs: RPC_FALLBACK_COOLDOWN_MS,
            nowMs: options.nowMs,
            dbOverride: options.dbOverride,
            allowTestFallback: true,
          });
          allowRpc = rpcGate.allowed;
        }
        if (allowRpc) {
          syncedAssets += await discoverRecentPumpFunMints(3);
        }
      }

      return { syncedAssets, syncedPools };
    });

    const hasUpstreamFailure = stats.failedCalls > 0;
    const isPartial =
      errors.length > 0 || (hasUpstreamFailure && result.syncedAssets > 0);
    const isOk = errors.length === 0 && !isPartial;
    const completedAtMs = options.nowMs ?? Date.now();
    let lastSuccessfulSyncAt: string | null = null;

    // Only advance the canonical "last updated" timestamp on a FULL, clean success.
    if (isOk && result.syncedAssets > 0) {
      await recordLastSuccessfulMarketSync(network, completedAtMs, {
        dbOverride: options.dbOverride,
      });
      lastSuccessfulSyncAt = new Date(completedAtMs).toISOString();
    }

    const budget = estimateMonthlyCoinGeckoCalls();
    console.info(
      JSON.stringify({
        event: "markets_sync_completed",
        network,
        ok: isOk,
        partial: isPartial,
        syncedAssets: result.syncedAssets,
        syncedPools: result.syncedPools,
        coingeckoCalls: stats.coingeckoCalls,
        geckoTerminalCalls: stats.geckoTerminalCalls,
        rateLimit429Count: stats.rateLimit429Count,
        failedCalls: stats.failedCalls,
        retryCount: stats.retryCount,
        errorCount: errors.length,
        errors,
        estimatedMonthlyCalls: budget.totalEstimatedMonthlyCalls,
        durationMs: Date.now() - startedAtMs,
        lastSuccessfulSyncAt,
      }),
    );

    return {
      syncedAssets: result.syncedAssets,
      syncedPools: result.syncedPools,
      skippedCooldown: false,
      skippedOverlap: false,
      ok: isOk,
      partial: isPartial,
      errors,
      callStats: stats,
      lastSuccessfulSyncAt,
    };
  } finally {
    if (leaseAcquired) {
      await releaseMarketSyncLease(network, leaseOwnerKey, {
        dbOverride: options.dbOverride,
      });
    }
    activeInProcessSyncNetworks.delete(network);
  }
}
