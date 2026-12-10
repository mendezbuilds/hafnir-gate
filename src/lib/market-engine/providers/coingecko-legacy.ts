import {
  getAssetMarketHistory,
  getMarketDataSnapshot,
  type ChartTimeframe,
  type SupportedChartAsset,
} from "@/lib/services/market-data";
import type {
  HistoricalOhlcProvider,
  HistoricalOhlcQuery,
  MarketSnapshotPayload,
  MarketSnapshotProvider,
} from "../interfaces";
import {
  buildSpotCanonicalId,
  type ChainNetworkId,
  type MarketResult,
  type OhlcCandle,
  type SpotAsset,
} from "../types";

const NETWORK_MAP: Record<string, ChainNetworkId> = {
  ethereum: "ethereum",
  solana: "solana",
  arbitrum: "arbitrum",
  polygon: "polygon",
};

const SUPPORTED_CHART_ASSETS = new Set<SupportedChartAsset>([
  "ETH",
  "SOL",
  "POL",
]);

const SUPPORTED_CHART_TIMEFRAMES = new Set<ChartTimeframe>([
  "24H",
  "7D",
  "30D",
  "90D",
  "1Y",
]);

/**
 * Compatibility adapter wrapping existing `src/lib/services/market-data.ts`
 * so the new Market Engine can reuse CoinGecko Demo snapshots and OHLC series
 * without altering existing endpoints or dashboard services.
 */
export class CoinGeckoLegacyAdapter
  implements MarketSnapshotProvider, HistoricalOhlcProvider
{
  readonly providerId = "coingecko-legacy";
  readonly displayName = "CoinGecko";

  async getMarketSnapshot(): Promise<MarketResult<MarketSnapshotPayload>> {
    const snapshot = await getMarketDataSnapshot();
    const now = Date.now();

    if (snapshot.status !== "live") {
      return {
        status: "unavailable",
        data: null,
        providerName: snapshot.providerName,
        unavailableReason: snapshot.unavailableReason,
        cached: false,
        fetchedAt: now,
      };
    }

    const spotAssets: SpotAsset[] = snapshot.trendingAssets.map((row) => {
      const network = NETWORK_MAP[row.network.toLowerCase()] ?? "ethereum";
      const address = row.id;
      return {
        kind: "spot",
        canonicalId: buildSpotCanonicalId(network, address),
        network,
        address,
        addressNormalized: address.toLowerCase(),
        name: row.name,
        symbol: row.symbol,
        decimals: network === "solana" ? 9 : 18,
        metadata: {
          logoUrl: null,
          coingeckoId: row.id,
        },
        primaryPoolAddress: null,
        dexId: null,
        priceUsd: row.priceUsd,
        liquidityUsd: null,
        volume24hUsd: row.volume24hUsd,
        change24hPct: row.change24hPct,
        provider: this.displayName,
        updatedAt: now,
      };
    });

    return {
      status: "live",
      data: {
        volume24hUsd: snapshot.volume24hUsd,
        marketCapUsd: snapshot.marketCapUsd,
        spotAssets,
        nativePricesUsd: snapshot.nativePricesUsd,
      },
      providerName: snapshot.providerName,
      unavailableReason: null,
      cached: false,
      fetchedAt: now,
    };
  }

  async getHistoricalOhlc(
    query: HistoricalOhlcQuery,
  ): Promise<MarketResult<OhlcCandle[]>> {
    const now = Date.now();
    const asset = query.assetOrPool.toUpperCase() as SupportedChartAsset;
    const timeframe = query.timeframe as ChartTimeframe;

    if (
      query.instrumentKind !== "spot" ||
      !SUPPORTED_CHART_ASSETS.has(asset) ||
      !SUPPORTED_CHART_TIMEFRAMES.has(timeframe)
    ) {
      return {
        status: "unavailable",
        data: null,
        providerName: this.displayName,
        unavailableReason: `Legacy CoinGecko OHLC adapter does not support ${query.assetOrPool} (${query.timeframe}).`,
        cached: false,
        fetchedAt: now,
      };
    }

    const history = await getAssetMarketHistory(asset, timeframe);
    if (history.status !== "live") {
      return {
        status: "unavailable",
        data: null,
        providerName: history.providerName,
        unavailableReason: history.unavailableReason,
        cached: history.cached,
        fetchedAt: now,
      };
    }

    return {
      status: "live",
      data: history.candles.map((c) => ({
        time: c.time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: null,
      })),
      providerName: history.providerName,
      unavailableReason: null,
      cached: history.cached,
      fetchedAt: now,
    };
  }
}

export const coinGeckoLegacyAdapter = new CoinGeckoLegacyAdapter();
