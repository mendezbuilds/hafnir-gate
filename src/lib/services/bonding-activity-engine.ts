import type { SpotAsset } from "@/lib/market-engine";

export interface SolanaTokenActivitySnapshot {
  address: string;
  priceUsd: number | null;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  change24hPct: number | null;
  buys24h: number | null;
  sells24h: number | null;
  primaryPoolAddress: string | null;
  logoUrl: string | null;
  observedAtMs: number;
}

const DEXSCREENER_BATCH_LIMIT = 30;
const DEXSCREENER_TIMEOUT_MS = 5_000;
const ACTIVITY_CACHE_TTL_MS = 10 * 60 * 1000;

const activitySnapshotCache = new Map<string, SolanaTokenActivitySnapshot>();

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
}

export function recordTokenActivitySnapshot(
  canonicalId: string,
  snapshot: SolanaTokenActivitySnapshot,
): void {
  activitySnapshotCache.set(canonicalId, snapshot);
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
  options?: { nowMs?: number; fetchImpl?: typeof fetch },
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
      const isPumpPair = dexId.includes("pumpfun") || dexId === "pump-fun";
      const score = (isPumpPair ? 1_000_000_000 : 0) + vol24h;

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
        priceUsd,
        marketCapUsd,
        liquidityUsd,
        volume24hUsd,
        change24hPct,
        buys24h,
        sells24h,
        primaryPoolAddress,
        logoUrl,
        observedAtMs: nowMs,
      };
      result.set(address, snapshot);
      recordTokenActivitySnapshot(`spot:solana:${address}`, snapshot);
    }
  } catch {
    // Non-fatal: fail closed and preserve honest nulls
  }

  return result;
}
