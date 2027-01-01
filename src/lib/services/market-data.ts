import {
  recordCoinGeckoCall,
  resolveCoinGeckoConfig,
} from "@/lib/market-engine/providers/coingecko-config";

export interface MarketAssetSnapshot {
  id: string;
  symbol: string;
  name: string;
  network: string;
  priceUsd: number;
  change24hPct: number;
  volume24hUsd: number;
  marketCapUsd: number;
}

export interface MarketDataSnapshot {
  status: "live" | "unavailable";
  providerName: string | null;
  unavailableReason: string | null;
  volume24hUsd: number | null;
  marketCapUsd: number | null;
  trendingAssets: MarketAssetSnapshot[];
  nativePricesUsd: Record<string, number>;
  fetchedAt?: number | null;
}

const LIVE_CACHE_TTL_MS = 60_000;
const ERROR_COOLDOWN_MS = 15_000;

const NETWORK_BY_SYMBOL: Record<string, string> = {
  BTC: "Bitcoin",
  ETH: "Ethereum",
  SOL: "Solana",
  ARB: "Arbitrum",
  MATIC: "Polygon",
  POL: "Polygon",
};

export type SupportedChartAsset = "ETH" | "SOL" | "POL";
export type ChartTimeframe = "24H" | "7D" | "30D" | "90D" | "1Y";

export const CHART_ASSET_META: Record<
  SupportedChartAsset,
  { symbol: SupportedChartAsset; name: string; coinGeckoId: string }
> = {
  ETH: { symbol: "ETH", name: "Ethereum", coinGeckoId: "ethereum" },
  SOL: { symbol: "SOL", name: "Solana", coinGeckoId: "solana" },
  POL: {
    symbol: "POL",
    name: "Polygon",
    coinGeckoId: "polygon-ecosystem-token",
  },
};

const TIMEFRAME_META: Record<ChartTimeframe, { days: number; intervalLabel: string }> = {
  "24H": { days: 1, intervalLabel: "30m" },
  "7D": { days: 7, intervalLabel: "4h" },
  "30D": { days: 30, intervalLabel: "4h" },
  "90D": { days: 90, intervalLabel: "4d" },
  "1Y": { days: 365, intervalLabel: "4d" },
};

export interface OhlcCandle {
  /** Unix timestamp in seconds (UTCTimestamp for Lightweight Charts) */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface MarketHistorySnapshot {
  status: "live" | "unavailable";
  providerName: string | null;
  unavailableReason: string | null;
  asset: SupportedChartAsset;
  assetName: string;
  timeframe: ChartTimeframe;
  intervalLabel: string;
  seriesType: "candlestick";
  candles: OhlcCandle[];
  currentPriceUsd: number | null;
  changePct: number | null;
  highUsd: number | null;
  lowUsd: number | null;
  cached: boolean;
}

interface CoinGeckoMarketRow {
  id: string;
  symbol: string;
  name: string;
  current_price: number | null;
  market_cap: number | null;
  total_volume: number | null;
  price_change_percentage_24h: number | null;
}

let cachedSnapshot: MarketDataSnapshot | null = null;
let cacheExpiresAt = 0;
let inFlightRequest: Promise<MarketDataSnapshot> | null = null;

interface RawHistoryCacheEntry {
  expiresAt: number;
  status: "live" | "unavailable";
  unavailableReason: string | null;
  candles: OhlcCandle[];
}

const historyCache = new Map<string, RawHistoryCacheEntry>();
const historyInFlight = new Map<string, Promise<RawHistoryCacheEntry>>();

export function resetMarketDataCacheForTests(): void {
  cachedSnapshot = null;
  cacheExpiresAt = 0;
  inFlightRequest = null;
  historyCache.clear();
  historyInFlight.clear();
}

async function fetchCoinGeckoMarkets(apiKey: string): Promise<MarketDataSnapshot> {
  const cg = resolveCoinGeckoConfig();
  const endpoint = "/coins/markets";
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);

    const url =
      `${cg.baseUrl}${endpoint}?vs_currency=usd&ids=bitcoin,ethereum,solana,arbitrum,polygon-ecosystem-token&order=market_cap_desc&sparkline=false&price_change_percentage=24h`;

    const res = await fetch(url, {
      headers: {
        accept: "application/json",
        [cg.authHeaderName]: apiKey,
      },
      signal: controller.signal,
      cache: "no-store",
    });

    clearTimeout(timeout);
    recordCoinGeckoCall({
      provider: "coingecko",
      endpoint,
      status: res.status,
      ok: res.ok,
    });

    if (!res.ok) {
      return {
        status: "unavailable",
        providerName: "CoinGecko",
        unavailableReason: `Market data provider returned HTTP ${res.status}.`,
        volume24hUsd: null,
        marketCapUsd: null,
        trendingAssets: [],
        nativePricesUsd: {},
        fetchedAt: null,
      };
    }

    const rows = (await res.json()) as CoinGeckoMarketRow[];
    const trendingAssets: MarketAssetSnapshot[] = [];
    const nativePricesUsd: Record<string, number> = {};
    let totalVolume = 0;
    let totalCap = 0;

    for (const row of rows) {
      const symbol = row.symbol.toUpperCase();
      const priceUsd = row.current_price ?? 0;
      const change24hPct = row.price_change_percentage_24h ?? 0;
      const volume24hUsd = row.total_volume ?? 0;
      const marketCapUsd = row.market_cap ?? 0;

      if (priceUsd > 0) {
        nativePricesUsd[symbol] = priceUsd;
        if (symbol === "MATIC") {
          nativePricesUsd["POL"] = priceUsd;
        }
      }

      totalVolume += volume24hUsd;
      totalCap += marketCapUsd;

      trendingAssets.push({
        id: row.id,
        symbol,
        name: row.name,
        network: NETWORK_BY_SYMBOL[symbol] ?? "Multi-Chain",
        priceUsd,
        change24hPct,
        volume24hUsd,
        marketCapUsd,
      });
    }

    return {
      status: "live",
      providerName: "CoinGecko",
      unavailableReason: null,
      volume24hUsd: totalVolume > 0 ? totalVolume : null,
      marketCapUsd: totalCap > 0 ? totalCap : null,
      trendingAssets: trendingAssets.slice(0, 4),
      nativePricesUsd,
      fetchedAt: Date.now(),
    };
  } catch {
    recordCoinGeckoCall({
      provider: "coingecko",
      endpoint,
      ok: false,
      reason: "timeout_or_network_error",
    });
    return {
      status: "unavailable",
      providerName: "CoinGecko",
      unavailableReason: "Market data provider request timed out or failed.",
      volume24hUsd: null,
      marketCapUsd: null,
      trendingAssets: [],
      nativePricesUsd: {},
      fetchedAt: null,
    };
  }
}

/**
 * Modular server-side market-data service with 60s TTL caching and request deduplication.
 * Returns live data only when COINGECKO_API_KEY is configured; never fabricates prices or metrics.
 */
export async function getMarketDataSnapshot(): Promise<MarketDataSnapshot> {
  const apiKey = process.env.COINGECKO_API_KEY?.trim();

  if (!apiKey) {
    return {
      status: "unavailable",
      providerName: null,
      unavailableReason:
        "Live market feed requires COINGECKO_API_KEY in environment configuration.",
      volume24hUsd: null,
      marketCapUsd: null,
      trendingAssets: [],
      nativePricesUsd: {},
      fetchedAt: null,
    };
  }

  const now = Date.now();
  if (cachedSnapshot && now < cacheExpiresAt) {
    return cachedSnapshot;
  }

  if (inFlightRequest) {
    return inFlightRequest;
  }

  inFlightRequest = fetchCoinGeckoMarkets(apiKey)
    .then((snapshot) => {
      cachedSnapshot = snapshot;
      cacheExpiresAt =
        Date.now() +
        (snapshot.status === "live" ? LIVE_CACHE_TTL_MS : ERROR_COOLDOWN_MS);
      return snapshot;
    })
    .finally(() => {
      inFlightRequest = null;
    });

  return inFlightRequest;
}

async function fetchCoinGeckoOhlc(
  apiKey: string,
  coinGeckoId: string,
  days: number,
): Promise<RawHistoryCacheEntry> {
  const cg = resolveCoinGeckoConfig();
  const endpoint = `/coins/${coinGeckoId}/ohlc`;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    const url = `${cg.baseUrl}${endpoint}?vs_currency=usd&days=${days}`;
    const res = await fetch(url, {
      headers: {
        accept: "application/json",
        [cg.authHeaderName]: apiKey,
      },
      signal: controller.signal,
      cache: "no-store",
    });

    clearTimeout(timeout);
    recordCoinGeckoCall({
      provider: "coingecko",
      endpoint,
      status: res.status,
      ok: res.ok,
    });

    if (!res.ok) {
      return {
        expiresAt: Date.now() + ERROR_COOLDOWN_MS,
        status: "unavailable",
        unavailableReason: `CoinGecko OHLC endpoint returned HTTP ${res.status}.`,
        candles: [],
      };
    }

    const body = (await res.json()) as unknown;
    const rawRows = Array.isArray(body) ? body : [];
    const deduped = new Map<number, OhlcCandle>();

    for (const row of rawRows) {
      if (
        Array.isArray(row) &&
        row.length >= 5 &&
        typeof row[0] === "number" &&
        typeof row[1] === "number" &&
        typeof row[2] === "number" &&
        typeof row[3] === "number" &&
        typeof row[4] === "number" &&
        Number.isFinite(row[0]) &&
        Number.isFinite(row[1]) &&
        Number.isFinite(row[2]) &&
        Number.isFinite(row[3]) &&
        Number.isFinite(row[4])
      ) {
        const time = Math.floor(row[0] / 1000);
        deduped.set(time, {
          time,
          open: row[1],
          high: row[2],
          low: row[3],
          close: row[4],
        });
      }
    }

    const candles = Array.from(deduped.values()).sort((a, b) => a.time - b.time);

    if (candles.length === 0) {
      return {
        expiresAt: Date.now() + ERROR_COOLDOWN_MS,
        status: "unavailable",
        unavailableReason: "No OHLC candles returned by CoinGecko.",
        candles: [],
      };
    }

    return {
      expiresAt: Date.now() + LIVE_CACHE_TTL_MS,
      status: "live",
      unavailableReason: null,
      candles,
    };
  } catch {
    recordCoinGeckoCall({
      provider: "coingecko",
      endpoint,
      ok: false,
      reason: "timeout_or_network_error",
    });
    return {
      expiresAt: Date.now() + ERROR_COOLDOWN_MS,
      status: "unavailable",
      unavailableReason: "OHLC market data request timed out or failed.",
      candles: [],
    };
  }
}

/**
 * Retrieves genuine CoinGecko OHLC candlestick data for ETH, SOL, or POL.
 * Uses timeframe-aware caching and request deduplication.
 * Never fabricates OHLC candles from single price points.
 */
export async function getAssetMarketHistory(
  asset: SupportedChartAsset,
  timeframe: ChartTimeframe,
): Promise<MarketHistorySnapshot> {
  const meta = CHART_ASSET_META[asset];
  const { days, intervalLabel } = TIMEFRAME_META[timeframe];
  const apiKey = process.env.COINGECKO_API_KEY?.trim();

  if (!apiKey) {
    return {
      status: "unavailable",
      providerName: null,
      unavailableReason:
        "Historical candlestick charts require COINGECKO_API_KEY in environment configuration.",
      asset,
      assetName: meta.name,
      timeframe,
      intervalLabel,
      seriesType: "candlestick",
      candles: [],
      currentPriceUsd: null,
      changePct: null,
      highUsd: null,
      lowUsd: null,
      cached: false,
    };
  }

  const cacheKey = `${meta.coinGeckoId}:ohlc:${days}`;
  const now = Date.now();

  let entry = historyCache.get(cacheKey);
  let wasCached = false;

  if (entry && now < entry.expiresAt) {
    wasCached = true;
  } else {
    let pending = historyInFlight.get(cacheKey);
    if (!pending) {
      pending = fetchCoinGeckoOhlc(apiKey, meta.coinGeckoId, days)
        .then((result) => {
          historyCache.set(cacheKey, result);
          return result;
        })
        .finally(() => {
          historyInFlight.delete(cacheKey);
        });
      historyInFlight.set(cacheKey, pending);
    }
    entry = await pending;
  }

  if (entry.status !== "live" || entry.candles.length === 0) {
    return {
      status: "unavailable",
      providerName: "CoinGecko",
      unavailableReason:
        entry.unavailableReason ?? "OHLC candlestick data is unavailable.",
      asset,
      assetName: meta.name,
      timeframe,
      intervalLabel,
      seriesType: "candlestick",
      candles: [],
      currentPriceUsd: null,
      changePct: null,
      highUsd: null,
      lowUsd: null,
      cached: wasCached,
    };
  }

  const candles = entry.candles;
  const first = candles[0];
  const last = candles[candles.length - 1];
  const changePct =
    first.open > 0 ? ((last.close - first.open) / first.open) * 100 : null;
  let highUsd = candles[0].high;
  let lowUsd = candles[0].low;
  for (const c of candles) {
    if (c.high > highUsd) highUsd = c.high;
    if (c.low < lowUsd) lowUsd = c.low;
  }

  return {
    status: "live",
    providerName: "CoinGecko",
    unavailableReason: null,
    asset,
    assetName: meta.name,
    timeframe,
    intervalLabel,
    seriesType: "candlestick",
    candles,
    currentPriceUsd: last.close,
    changePct,
    highUsd,
    lowUsd,
    cached: wasCached,
  };
}
