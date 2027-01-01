import type { SpotAsset } from "@/lib/market-engine";

export interface SolanaTokenActivitySnapshot {
  address: string;
  name?: string | null;
  symbol?: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  change24hPct: number | null;
  buys24h: number | null;
  sells24h: number | null;
  dexId?: string | null;
  primaryPoolAddress: string | null;
  logoUrl: string | null;
  observedAtMs: number;
}

const DEXSCREENER_BATCH_LIMIT = 30;
const DEXSCREENER_TIMEOUT_MS = 5_000;
const ACTIVITY_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_PROCESSED_TRADE_EVENTS = 10_000;

const activitySnapshotCache = new Map<string, SolanaTokenActivitySnapshot>();
const processedTradeEventIds = new Set<string>();

function parseFiniteNumber(val: unknown): number | null {
  if (typeof val === "number") {
    return Number.isFinite(val) ? val : null;
  }
  if (typeof val === "string" && val.trim().length > 0) {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseNonNegNumber(val: unknown): number | null {
  const n = parseFiniteNumber(val);
  return n !== null && n >= 0 ? n : null;
}

function parsePositiveNumber(val: unknown): number | null {
  const n = parseFiniteNumber(val);
  return n !== null && n > 0 ? n : null;
}

export function resetBondingActivityCacheForTests(): void {
  activitySnapshotCache.clear();
  processedTradeEventIds.clear();
}

export function recordTokenActivitySnapshot(
  canonicalId: string,
  snapshot: SolanaTokenActivitySnapshot,
): void {
  activitySnapshotCache.set(canonicalId, snapshot);
}

/**
 * Records an on-chain buy/sell event idempotently, updating live buys/sells,
 * volume24hUsd, and priceUsd while preventing duplicate event counting and
 * out-of-order stale overwrites.
 */
export function recordOnChainTradeEvent(params: {
  eventId: string;
  address: string;
  side: "buy" | "sell";
  volumeUsd?: number | null;
  priceUsd?: number | null;
  timestampMs?: number;
}): { accepted: boolean; duplicate: boolean; snapshot: SolanaTokenActivitySnapshot | null } {
  const eventId = params.eventId.trim();
  const address = params.address.trim();
  if (!eventId || !address) {
    return { accepted: false, duplicate: false, snapshot: null };
  }

  if (processedTradeEventIds.has(eventId)) {
    return {
      accepted: false,
      duplicate: true,
      snapshot: activitySnapshotCache.get(`spot:solana:${address}`) ?? null,
    };
  }

  if (processedTradeEventIds.size >= MAX_PROCESSED_TRADE_EVENTS) {
    const oldest = processedTradeEventIds.values().next().value;
    if (oldest) processedTradeEventIds.delete(oldest);
  }
  processedTradeEventIds.add(eventId);

  const canonicalId = `spot:solana:${address}`;
  const existing = activitySnapshotCache.get(canonicalId);
  const ts = params.timestampMs ?? Date.now();
  const isNewerOrEqual = !existing || ts >= existing.observedAtMs;

  const addedVol =
    params.volumeUsd !== undefined &&
    params.volumeUsd !== null &&
    Number.isFinite(params.volumeUsd) &&
    params.volumeUsd > 0
      ? params.volumeUsd
      : 0;

  const nextBuys =
    (existing?.buys24h ?? 0) + (params.side === "buy" ? 1 : 0);
  const nextSells =
    (existing?.sells24h ?? 0) + (params.side === "sell" ? 1 : 0);
  const nextVol =
    existing?.volume24hUsd != null
      ? existing.volume24hUsd + addedVol
      : addedVol > 0
        ? addedVol
        : null;
  const nextPrice =
    isNewerOrEqual &&
    params.priceUsd !== undefined &&
    params.priceUsd !== null &&
    Number.isFinite(params.priceUsd) &&
    params.priceUsd > 0
      ? params.priceUsd
      : (existing?.priceUsd ?? null);

  const snapshot: SolanaTokenActivitySnapshot = {
    address,
    priceUsd: nextPrice,
    marketCapUsd: existing?.marketCapUsd ?? null,
    liquidityUsd: existing?.liquidityUsd ?? null,
    volume24hUsd: nextVol,
    change24hPct: existing?.change24hPct ?? null,
    buys24h: nextBuys,
    sells24h: nextSells,
    primaryPoolAddress: existing?.primaryPoolAddress ?? null,
    logoUrl: existing?.logoUrl ?? null,
    observedAtMs: Math.max(ts, existing?.observedAtMs ?? 0),
  };

  activitySnapshotCache.set(canonicalId, snapshot);
  return { accepted: true, duplicate: false, snapshot };
}

export function getLiveActivityUpdatesSince(
  sinceMs: number,
  nowMs: number = Date.now(),
): SolanaTokenActivitySnapshot[] {
  const updates: SolanaTokenActivitySnapshot[] = [];
  for (const [canonicalId, snap] of activitySnapshotCache.entries()) {
    if (nowMs - snap.observedAtMs > ACTIVITY_CACHE_TTL_MS) {
      activitySnapshotCache.delete(canonicalId);
      continue;
    }
    if (snap.observedAtMs > sinceMs) {
      updates.push(snap);
    }
  }
  updates.sort((a, b) => b.observedAtMs - a.observedAtMs);
  return updates.slice(0, 100);
}

export function getCachedTokenActivity(
  canonicalId: string,
  nowMs: number = Date.now(),
): SolanaTokenActivitySnapshot | null {
  const entry = activitySnapshotCache.get(canonicalId);
  if (!entry) return null;
  if (nowMs - entry.observedAtMs > ACTIVITY_CACHE_TTL_MS) {
    activitySnapshotCache.delete(canonicalId);
    return null;
  }
  return entry;
}

export function enrichSpotAssetsWithActivityCache(
  assets: SpotAsset[],
  nowMs: number = Date.now(),
): SpotAsset[] {
  return assets.map((asset) => {
    const cached = getCachedTokenActivity(asset.canonicalId, nowMs);
    if (!cached) return asset;
    return {
      ...asset,
      buys24h: asset.buys24h ?? cached.buys24h,
      sells24h: asset.sells24h ?? cached.sells24h,
      metadata: {
        ...asset.metadata,
        logoUrl: asset.metadata.logoUrl ?? cached.logoUrl,
      },
    };
  });
}

interface DexScreenerPair {
  chainId?: unknown;
  dexId?: unknown;
  pairAddress?: unknown;
  baseToken?: {
    address?: unknown;
    name?: unknown;
    symbol?: unknown;
  };
  priceUsd?: unknown;
  marketCap?: unknown;
  txns?: {
    h24?: {
      buys?: unknown;
      sells?: unknown;
    };
  };
  volume?: {
    h24?: unknown;
  };
  priceChange?: {
    h24?: unknown;
  };
  liquidity?: {
    usd?: unknown;
  };
  info?: {
    imageUrl?: unknown;
  };
}

/**
 * Fetches 24h trading activity (volume, buys, sells, 24h change, verified marketCap)
 * for up to 30 Solana mint addresses in a single batched DexScreener request.
 * Never substitutes FDV for marketCap and fails closed on network/schema errors.
 */
export async function fetchSolanaTokenActivityBatch(
  mintAddresses: string[],
  options?: {
    nowMs?: number;
    fetchImpl?: typeof fetch;
    preferGraduatedDex?: boolean;
  },
): Promise<Map<string, SolanaTokenActivitySnapshot>> {
  const uniqueMints = Array.from(
    new Set(mintAddresses.map((m) => m.trim()).filter(Boolean)),
  ).slice(0, DEXSCREENER_BATCH_LIMIT);

  const result = new Map<string, SolanaTokenActivitySnapshot>();
  if (uniqueMints.length === 0) return result;

  const nowMs = options?.nowMs ?? Date.now();
  const fetchFn = options?.fetchImpl ?? fetch;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEXSCREENER_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetchFn(
        `https://api.dexscreener.com/tokens/v1/solana/${uniqueMints.join(",")}`,
        {
          headers: { Accept: "application/json" },
          signal: controller.signal,
        },
      );
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) return result;
    const payload = (await response.json()) as unknown;
    if (!Array.isArray(payload)) return result;

    // Group Solana pairs by baseToken address, preferring pumpfun/bonding pair or highest 24h volume
    const bestPairByMint = new Map<
      string,
      { pair: DexScreenerPair; score: number }
    >();

    for (const raw of payload) {
      if (!raw || typeof raw !== "object") continue;
      const pair = raw as DexScreenerPair;
      if (pair.chainId !== "solana") continue;
      const baseAddr =
        typeof pair.baseToken?.address === "string"
          ? pair.baseToken.address.trim()
          : "";
      if (!baseAddr) continue;

      const dexId =
        typeof pair.dexId === "string" ? pair.dexId.toLowerCase() : "";
      const vol24h = parseNonNegNumber(pair.volume?.h24) ?? 0;
      const liqUsd = parseNonNegNumber(pair.liquidity?.usd) ?? 0;
      const isPumpPair =
        (dexId.includes("pumpfun") || dexId === "pump-fun") &&
        !dexId.includes("pumpswap");
      if (options?.preferGraduatedDex && isPumpPair) continue;
      const score = options?.preferGraduatedDex
        ? liqUsd + vol24h * 0.5
        : (isPumpPair ? 1_000_000_000 : 0) + vol24h;

      const prev = bestPairByMint.get(baseAddr);
      if (!prev || score > prev.score) {
        bestPairByMint.set(baseAddr, { pair, score });
      }
    }

    for (const [address, { pair }] of bestPairByMint) {
      const buys24h = parseNonNegNumber(pair.txns?.h24?.buys);
      const sells24h = parseNonNegNumber(pair.txns?.h24?.sells);
      const volume24hUsd = parseNonNegNumber(pair.volume?.h24);
      const change24hPct = parseFiniteNumber(pair.priceChange?.h24);
      // Strictly use pair.marketCap; never substitute pair.fdv
      const marketCapUsd = parsePositiveNumber(pair.marketCap);
      const priceUsd = parsePositiveNumber(pair.priceUsd);
      const liquidityUsd = parseNonNegNumber(pair.liquidity?.usd);
      const primaryPoolAddress =
        typeof pair.pairAddress === "string" && pair.pairAddress.trim()
          ? pair.pairAddress.trim()
          : null;
      const logoUrl =
        typeof pair.info?.imageUrl === "string" &&
        pair.info.imageUrl.trim().startsWith("http")
          ? pair.info.imageUrl.trim()
          : null;

      const snapshot: SolanaTokenActivitySnapshot = {
        address,
        name:
          typeof pair.baseToken?.name === "string" && pair.baseToken.name.trim()
            ? pair.baseToken.name.trim()
            : null,
        symbol:
          typeof pair.baseToken?.symbol === "string" && pair.baseToken.symbol.trim()
            ? pair.baseToken.symbol.trim()
            : null,
        priceUsd,
        marketCapUsd,
        liquidityUsd,
        volume24hUsd,
        change24hPct,
        buys24h,
        sells24h,
        dexId:
          typeof pair.dexId === "string" && pair.dexId.trim()
            ? pair.dexId.trim().toLowerCase()
            : null,
        primaryPoolAddress,
        logoUrl,
        observedAtMs: nowMs,
      };
      result.set(address, snapshot);
      recordTokenActivitySnapshot(`spot:solana:${address}`, snapshot);
    }
  } catch (err) {
    console.warn(
      JSON.stringify({
        event: "dexscreener_activity_batch_error",
        mintCount: uniqueMints.length,
        error: err instanceof Error ? err.message : "unknown_error",
      }),
    );
  }

  return result;
}
