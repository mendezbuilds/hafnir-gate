import crypto from "node:crypto";
import { Connection, PublicKey, clusterApiUrl } from "@solana/web3.js";
import { getAddress, isAddress, parseAbi, zeroAddress } from "viem";
import { z } from "zod";
import {
  batchFetchPumpFunBondingCurves,
  coinGeckoOnchainAdapter,
  computePumpFunBondingCurveLiquidityUsd,
  computePumpFunBondingCurvePriceUsd,
  isBondingCurveDexId,
  isConfirmedGraduatedSpotAsset,
  isListedSpotDexId,
  marketDataEngine,
  MAX_PUMPFUN_CURVE_BATCH_SIZE,
  PUMP_FUN_PROGRAM_ID,
  ROBINHOOD_WETH9_ADDRESS,
  robinhoodRpcAdapter,
  SolanaPumpFunAdapter,
  type SpotAsset,
} from "@/lib/market-engine";
import {
  checkDistributedRateLimit,
  resetDistributedRateLimitsForTests,
  type RateLimitExecutor,
} from "@/lib/services/rate-limit/distributed";
import {
  batchUpdatePumpFunCurveEnrichment,
  classifyOriginFromDexOrProgram,
  hasIngestionEvent,
  listCatalogAssets,
  listPumpFunCurveEnrichmentCandidates,
  recordIngestionEvent,
  recordPumpFunCurveAttemptFailures,
  upsertMarketAsset,
  upsertMarketPool,
  type AssetOrigin,
  type CatalogNetwork,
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

const VERIFIED_SOLANA_PROGRAMS = new Map<string, AssetOrigin>([
  [PUMP_FUN_PROGRAM_ID.toBase58(), "pumpfun"],
  [PUMP_SWAP_PROGRAM_ID, "pumpfun"],
  [RAYDIUM_AMM_PROGRAM_ID, "raydium"],
  [RAYDIUM_CPMM_PROGRAM_ID, "raydium"],
  [METEORA_DLMM_PROGRAM_ID, "meteora"],
]);

/** Standard EVM DEX factory events prepared for Robinhood Chain log indexing via viem */
export const ROBINHOOD_DEX_FACTORY_EVENTS = parseAbi([
  "event PairCreated(address indexed token0, address indexed token1, address pair, uint256)",
  "event PoolCreated(address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool)",
]);

const SYNC_COOLDOWN_MS = 60_000;
const CURVE_ENRICHMENT_COOLDOWN_MS = 15_000;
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

export function resetDiscoverySyncCooldownForTests(): void {
  resetDistributedRateLimitsForTests();
  cachedSolUsd = null;
  inFlightCurveEnrichment = null;
  lastCurveEnrichmentAttemptMs = null;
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
  } catch {
    // Non-fatal: return null so callers preserve null priceUsd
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
}): Promise<number> {
  if (inFlightCurveEnrichment && !options?.force && !options?.connection) {
    return inFlightCurveEnrichment;
  }

  const effectiveNowMs = options?.nowMs ?? Date.now();
  if (!options?.force) {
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

  const run = async (): Promise<number> => {
    try {
      if (!options?.force) {
        const curveGate = await checkDistributedRateLimit({
          scope: "pumpfun_curve_enrichment",
          identifier: "solana",
          maxRequests: 1,
          windowMs: CURVE_ENRICHMENT_COOLDOWN_MS,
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

      const batch = selectPumpFunCurveBatch(candidates, {
        maxBatchSize: MAX_PUMPFUN_CURVE_BATCH_SIZE,
        nowMs: options?.nowMs,
      });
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

        updates.push({
          addressNormalized: existing.addressNormalized ?? existing.address,
          priceUsd: derivedPriceUsd,
          liquidityUsd: derivedLiquidityUsd,
          bondingCurveProgressPct: entry.decoded.progressPct,
          graduated: entry.decoded.complete,
          providerSource: "Solana RPC (Bonding Curve)",
          observedAt,
        });
      }

      if (updates.length === 0) return 0;

      return await batchUpdatePumpFunCurveEnrichment(updates);
    } catch {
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
 * Verifies webhook HMAC-SHA256 signature (or Bearer authHeader for Helius) and optional timestamp window.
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

  if (params.timestampHeader) {
    const ts = Number(params.timestampHeader);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > 300) {
      return { ok: false, reason: "Webhook timestamp outside 5m replay window." };
    }
  }

  if (params.signatureHeader) {
    const provided = params.signatureHeader.trim().replace(/^sha256=/i, "");
    const expected = crypto
      .createHmac("sha256", secret)
      .update(params.rawBody)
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
    eventTimestamp: new Date(event.timestamp * 1000),
  });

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
  } catch {
    // Public Solana RPC may rate-limit; fail gracefully without crashing catalog reads
  }

  return ingestedCount;
}

/**
 * Syncs external tokens and pools from CoinGecko Onchain / GeckoTerminal (and optional Solana RPC fallback)
 * into the persistent PostgreSQL `market_asset` + `market_pool` catalog, respecting a shared PostgreSQL cooldown.
 */
export async function syncExternalMarketsToCatalog(
  network: CatalogNetwork,
  forceOrOptions: boolean | SyncExternalMarketsOptions = false,
): Promise<{ syncedAssets: number; syncedPools: number; skippedCooldown: boolean }> {
  const options: SyncExternalMarketsOptions =
    typeof forceOrOptions === "boolean"
      ? { force: forceOrOptions }
      : forceOrOptions;
  const force = options.force ?? false;
  const includeSolanaRpcFallback = options.includeSolanaRpcFallback ?? force;

  if (!force) {
    const syncGate = await checkDistributedRateLimit({
      scope: "discovery_sync",
      identifier: network,
      maxRequests: 1,
      windowMs: SYNC_COOLDOWN_MS,
      nowMs: options.nowMs,
      dbOverride: options.dbOverride,
      allowTestFallback: true,
    });
    if (!syncGate.allowed) {
      return { syncedAssets: 0, syncedPools: 0, skippedCooldown: true };
    }
  }

  let syncedAssets = 0;
  let syncedPools = 0;

  // Keep limit=40 aligned with /api/markets/discover so both paths share the same
  // MarketDataEngine cache key and in-flight /trending_pools deduplication.
  const discovered = await marketDataEngine.discoverTokens({
    network,
    limit: 40,
  });

  if (discovered.status === "live" && discovered.data) {
    for (const spot of discovered.data) {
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
        providerSource: discovered.providerName ?? spot.provider,
        observedAt: spotObservedAt,
      });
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
            providerSource: discovered.providerName ?? spot.provider,
          });
          syncedPools += 1;
        }
      }
    }
  }

  if (network === "solana") {
    syncedAssets += await enrichUngraduatedPumpFunCurves({
      nowMs: options.nowMs,
      force: options.force,
      dbOverride: options.dbOverride,
    });
  }

  if (network === "solana" && includeSolanaRpcFallback) {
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
      if (!rpcGate.allowed) {
        return { syncedAssets, syncedPools, skippedCooldown: false };
      }
    }
    syncedAssets += await discoverRecentPumpFunMints(3);
  }

  return { syncedAssets, syncedPools, skippedCooldown: false };
}
