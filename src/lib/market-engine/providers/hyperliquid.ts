import type {
  HistoricalOhlcProvider,
  HistoricalOhlcQuery,
  OrderBookProvider,
  OrderBookQuery,
  PerpMarketDiscoveryProvider,
  PerpMarketDiscoveryQuery,
} from "../interfaces";
import {
  buildPerpCanonicalId,
  type EngineTimeframe,
  type MarketResult,
  type OhlcCandle,
  type OrderBook,
  type OrderBookLevel,
  type PerpMarket,
} from "../types";

const DEFAULT_HYPERLIQUID_API_URL = "https://api.hyperliquid.xyz/info";
const REQUEST_TIMEOUT_MS = 6_000;

interface HyperliquidUniverseAsset {
  name?: string;
  szDecimals?: number;
  maxLeverage?: number;
  isDelisted?: boolean;
}

interface HyperliquidAssetContext {
  funding?: string | null;
  openInterest?: string | null;
  dayNtlVlm?: string | null;
  oraclePx?: string | null;
  markPx?: string | null;
  midPx?: string | null;
}

interface HyperliquidL2Level {
  px?: string;
  sz?: string;
}

interface HyperliquidL2BookResponse {
  coin?: string;
  time?: number;
  levels?: [HyperliquidL2Level[], HyperliquidL2Level[]];
}

interface HyperliquidCandleRow {
  t?: number;
  o?: string;
  h?: string;
  l?: string;
  c?: string;
  v?: string;
}

const HYPERLIQUID_INTERVAL_MAP: Partial<
  Record<EngineTimeframe, { interval: string; lookbackMs: number }>
> = {
  "1m": { interval: "1m", lookbackMs: 2 * 3600_000 },
  "5m": { interval: "5m", lookbackMs: 8 * 3600_000 },
  "15m": { interval: "15m", lookbackMs: 24 * 3600_000 },
  "1h": { interval: "1h", lookbackMs: 7 * 24 * 3600_000 },
  "4h": { interval: "4h", lookbackMs: 30 * 24 * 3600_000 },
  "1d": { interval: "1d", lookbackMs: 180 * 24 * 3600_000 },
  "1w": { interval: "1w", lookbackMs: 365 * 24 * 3600_000 },
  "24H": { interval: "30m", lookbackMs: 24 * 3600_000 },
  "7D": { interval: "4h", lookbackMs: 7 * 24 * 3600_000 },
  "30D": { interval: "4h", lookbackMs: 30 * 24 * 3600_000 },
  "90D": { interval: "1d", lookbackMs: 90 * 24 * 3600_000 },
  "1Y": { interval: "1d", lookbackMs: 365 * 24 * 3600_000 },
};

function parseFinite(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function unavailable<T>(reason: string): MarketResult<T> {
  return {
    status: "unavailable",
    data: null,
    providerName: "Hyperliquid",
    unavailableReason: reason,
    cached: false,
    fetchedAt: Date.now(),
  };
}

/**
 * Concrete Hyperliquid adapter using the public POST /info endpoint.
 * Normalizes perpetual markets, L2 order books, and historical candles.
 */
export class HyperliquidAdapter
  implements
    PerpMarketDiscoveryProvider,
    OrderBookProvider,
    HistoricalOhlcProvider
{
  readonly providerId = "hyperliquid";
  readonly displayName = "Hyperliquid";

  private get endpoint(): string {
    return (
      process.env.HYPERLIQUID_API_URL?.trim() || DEFAULT_HYPERLIQUID_API_URL
    );
  }

  supportsOhlcQuery(query: HistoricalOhlcQuery): boolean {
    return (
      query.instrumentKind === "perp" && query.networkOrVenue === "hyperliquid"
    );
  }

  private async postInfo<T>(payload: Record<string, unknown>): Promise<
    | { ok: true; data: T }
    | { ok: false; reason: string }
  > {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const res = await fetch(this.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
        cache: "no-store",
      });

      if (!res.ok) {
        return {
          ok: false,
          reason:
            res.status === 429
              ? "Hyperliquid API rate limit exceeded (HTTP 429)."
              : `Hyperliquid API returned HTTP ${res.status}.`,
        };
      }

      const data = (await res.json()) as T;
      return { ok: true, data };
    } catch {
      return {
        ok: false,
        reason: "Hyperliquid API request timed out or failed.",
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  async discoverPerpMarkets(
    query: PerpMarketDiscoveryQuery,
  ): Promise<MarketResult<PerpMarket[]>> {
    if (query.venue !== "hyperliquid") {
      return unavailable(`Unsupported perpetual venue: ${query.venue}`);
    }

    const res = await this.postInfo<unknown>({ type: "metaAndAssetCtxs" });
    if (!res.ok) {
      return unavailable(res.reason);
    }

    if (
      !Array.isArray(res.data) ||
      res.data.length < 2 ||
      !Array.isArray((res.data[0] as { universe?: unknown })?.universe) ||
      !Array.isArray(res.data[1])
    ) {
      return unavailable("Malformed Hyperliquid metaAndAssetCtxs response.");
    }

    const universe = (res.data[0] as { universe: HyperliquidUniverseAsset[] })
      .universe;
    const contexts = res.data[1] as HyperliquidAssetContext[];
    const now = Date.now();
    const search = query.search?.trim().toUpperCase() ?? "";

    const markets: PerpMarket[] = [];
    for (let i = 0; i < universe.length; i++) {
      const asset = universe[i];
      const ctx = contexts[i] ?? {};
      const symbol = asset?.name?.trim().toUpperCase();
      if (!symbol) continue;
      if (search && !symbol.includes(search)) continue;

      const markPrice = parseFinite(ctx.markPx);
      const openInterestBase = parseFinite(ctx.openInterest);
      const openInterestUsd =
        openInterestBase !== null && markPrice !== null
          ? openInterestBase * markPrice
          : null;

      markets.push({
        kind: "perp",
        canonicalId: buildPerpCanonicalId("hyperliquid", symbol),
        venue: "hyperliquid",
        symbol,
        markPrice,
        oraclePrice: parseFinite(ctx.oraclePx),
        midPrice: parseFinite(ctx.midPx),
        fundingRate: parseFinite(ctx.funding),
        openInterestUsd,
        volume24hUsd: parseFinite(ctx.dayNtlVlm),
        maxLeverage:
          typeof asset.maxLeverage === "number" &&
          Number.isFinite(asset.maxLeverage)
            ? asset.maxLeverage
            : 1,
        szDecimals:
          typeof asset.szDecimals === "number" &&
          Number.isFinite(asset.szDecimals)
            ? asset.szDecimals
            : 0,
        isActive: asset.isDelisted !== true,
        provider: this.displayName,
        updatedAt: now,
      });
    }

    if (markets.length === 0) {
      return unavailable("No matching Hyperliquid perpetual markets found.");
    }

    return {
      status: "live",
      data: markets,
      providerName: this.displayName,
      unavailableReason: null,
      cached: false,
      fetchedAt: now,
    };
  }

  async getOrderBook(query: OrderBookQuery): Promise<MarketResult<OrderBook>> {
    if (query.venue !== "hyperliquid") {
      return unavailable(`Unsupported order book venue: ${query.venue}`);
    }

    const symbol = query.symbol.trim().toUpperCase();
    const depth = Math.max(1, Math.min(query.depth ?? 20, 20));
    const res = await this.postInfo<HyperliquidL2BookResponse | null>({
      type: "l2Book",
      coin: symbol,
    });

    if (!res.ok) {
      return unavailable(res.reason);
    }

    const levels = res.data?.levels;
    if (!res.data || !Array.isArray(levels) || levels.length < 2) {
      return unavailable(`Hyperliquid order book unavailable for ${symbol}.`);
    }

    const parseSide = (rows: HyperliquidL2Level[]): OrderBookLevel[] =>
      rows
        .slice(0, depth)
        .map((row) => ({
          price: parseFinite(row.px),
          quantity: parseFinite(row.sz),
        }))
        .filter(
          (row): row is OrderBookLevel =>
            row.price !== null && row.quantity !== null,
        );

    const bids = Array.isArray(levels[0]) ? parseSide(levels[0]) : [];
    const asks = Array.isArray(levels[1]) ? parseSide(levels[1]) : [];

    if (bids.length === 0 && asks.length === 0) {
      return unavailable(`Empty Hyperliquid order book for ${symbol}.`);
    }

    return {
      status: "live",
      data: {
        venue: "hyperliquid",
        symbol,
        bids,
        asks,
        timestamp:
          typeof res.data.time === "number" && Number.isFinite(res.data.time)
            ? res.data.time
            : Date.now(),
        provider: this.displayName,
      },
      providerName: this.displayName,
      unavailableReason: null,
      cached: false,
      fetchedAt: Date.now(),
    };
  }

  async getHistoricalOhlc(
    query: HistoricalOhlcQuery,
  ): Promise<MarketResult<OhlcCandle[]>> {
    if (!this.supportsOhlcQuery(query)) {
      return unavailable(
        `Hyperliquid OHLC supports perp markets only (got ${query.instrumentKind}:${query.networkOrVenue}).`,
      );
    }

    const mapping = HYPERLIQUID_INTERVAL_MAP[query.timeframe];
    if (!mapping) {
      return unavailable(
        `Unsupported Hyperliquid candle timeframe: ${query.timeframe}`,
      );
    }

    const coin = query.assetOrPool.trim().toUpperCase();
    const endTime = Date.now();
    const startTime = endTime - mapping.lookbackMs;

    const res = await this.postInfo<HyperliquidCandleRow[]>({
      type: "candleSnapshot",
      req: {
        coin,
        interval: mapping.interval,
        startTime,
        endTime,
      },
    });

    if (!res.ok) {
      return unavailable(res.reason);
    }

    if (!Array.isArray(res.data) || res.data.length === 0) {
      return unavailable(`No Hyperliquid candles returned for ${coin}.`);
    }

    const deduped = new Map<number, OhlcCandle>();
    for (const row of res.data) {
      const tMs = typeof row.t === "number" && Number.isFinite(row.t) ? row.t : null;
      const open = parseFinite(row.o);
      const high = parseFinite(row.h);
      const low = parseFinite(row.l);
      const close = parseFinite(row.c);
      const volume = parseFinite(row.v);

      if (
        tMs !== null &&
        open !== null &&
        high !== null &&
        low !== null &&
        close !== null
      ) {
        const time = Math.floor(tMs / 1000);
        deduped.set(time, { time, open, high, low, close, volume });
      }
    }

    const candles = Array.from(deduped.values()).sort((a, b) => a.time - b.time);
    if (candles.length === 0) {
      return unavailable(`No valid Hyperliquid candles parsed for ${coin}.`);
    }

    return {
      status: "live",
      data: candles,
      providerName: this.displayName,
      unavailableReason: null,
      cached: false,
      fetchedAt: Date.now(),
    };
  }
}

export const hyperliquidAdapter = new HyperliquidAdapter();
