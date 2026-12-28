import { buildMarketCacheKey, MarketEngineCache, sharedMarketCache } from "../cache";
import type {
  BondingCurveProvider,
  HistoricalOhlcProvider,
  HistoricalOhlcQuery,
  MarketSnapshotPayload,
  MarketSnapshotProvider,
  OrderBookProvider,
  OrderBookQuery,
  PerpMarketDiscoveryProvider,
  PerpMarketDiscoveryQuery,
  PoolDiscoveryProvider,
  PoolDiscoveryQuery,
  TokenDiscoveryProvider,
  TokenDiscoveryQuery,
  TokenMetadataProvider,
} from "../interfaces";
import {
  coinGeckoLegacyAdapter,
  coinGeckoOnchainAdapter,
  hyperliquidAdapter,
  robinhoodRpcAdapter,
  SolanaPumpFunAdapter,
} from "../providers";
import { getEcosystemDefinition, supportsCapability } from "../registry";
import type {
  BondingCurveState,
  ChainNetworkId,
  DexPool,
  EcosystemId,
  MarketInstrument,
  MarketResult,
  OhlcCandle,
  OrderBook,
  PerpMarket,
  SpotAsset,
  SpotTokenMetadata,
} from "../types";

export interface MarketDataEngineConfig {
  cache?: MarketEngineCache;
  tokenDiscoveryProviders?: TokenDiscoveryProvider[];
  tokenMetadataProviders?: TokenMetadataProvider[];
  poolDiscoveryProviders?: PoolDiscoveryProvider[];
  marketSnapshotProvider?: MarketSnapshotProvider;
  historicalOhlcProviders?: HistoricalOhlcProvider[];
  perpDiscoveryProviders?: PerpMarketDiscoveryProvider[];
  orderBookProviders?: OrderBookProvider[];
  bondingCurveProviders?: BondingCurveProvider[];
}

function unavailableResult<T>(
  reason: string,
  providerName: string | null = null,
): MarketResult<T> {
  return {
    status: "unavailable",
    data: null,
    providerName,
    unavailableReason: reason,
    cached: false,
    fetchedAt: Date.now(),
  };
}

/**
 * Provider-agnostic Market Data Engine coordinating ecosystem registry checks,
 * shared TTL caching + deduplication, and independent provider adapters.
 */
export class MarketDataEngine {
  private readonly cache: MarketEngineCache;
  private readonly tokenDiscoveryProviders: TokenDiscoveryProvider[];
  private readonly tokenMetadataProviders: TokenMetadataProvider[];
  private readonly poolDiscoveryProviders: PoolDiscoveryProvider[];
  private readonly marketSnapshotProvider?: MarketSnapshotProvider;
  private readonly historicalOhlcProviders: HistoricalOhlcProvider[];
  private readonly perpDiscoveryProviders: PerpMarketDiscoveryProvider[];
  private readonly orderBookProviders: OrderBookProvider[];
  private readonly bondingCurveProviders: BondingCurveProvider[];

  constructor(config: MarketDataEngineConfig = {}) {
    this.cache = config.cache ?? sharedMarketCache;
    this.tokenDiscoveryProviders = config.tokenDiscoveryProviders ?? [];
    this.tokenMetadataProviders = config.tokenMetadataProviders ?? [];
    this.poolDiscoveryProviders = config.poolDiscoveryProviders ?? [];
    this.marketSnapshotProvider = config.marketSnapshotProvider;
    this.historicalOhlcProviders = config.historicalOhlcProviders ?? [];
    this.perpDiscoveryProviders = config.perpDiscoveryProviders ?? [];
    this.orderBookProviders = config.orderBookProviders ?? [];
    this.bondingCurveProviders = config.bondingCurveProviders ?? [];
  }

  async getMarketSnapshot(): Promise<MarketResult<MarketSnapshotPayload>> {
    const provider = this.marketSnapshotProvider;
    if (!provider) {
      return unavailableResult("No market snapshot provider configured.");
    }

    const key = buildMarketCacheKey({
      network: "global",
      asset: "snapshot",
      provider: provider.providerId,
    });

    return this.cache.getOrLoad(key, () => provider.getMarketSnapshot());
  }

  async discoverTokens(
    query: TokenDiscoveryQuery,
  ): Promise<MarketResult<SpotAsset[]>> {
    const provider = query.network
      ? this.tokenDiscoveryProviders.find(
          (p) => !p.supportsNetwork || p.supportsNetwork(query.network!),
        )
      : this.tokenDiscoveryProviders[0];
    if (!provider) {
      return unavailableResult(
        query.network
          ? `No token discovery provider supports network "${query.network}".`
          : "No token discovery provider configured for this ecosystem.",
      );
    }

    const key = buildMarketCacheKey({
      network: query.network ?? "all",
      asset: query.query ?? "all",
      provider: provider.providerId,
      scope: `limit:${query.limit ?? "default"}:mode:${query.mode ?? "trending"}`,
    });

    return this.cache.getOrLoad(key, () => provider.discoverTokens(query));
  }

  async getTokenMetadata(
    network: ChainNetworkId,
    address: string,
  ): Promise<MarketResult<SpotTokenMetadata>> {
    const provider = this.tokenMetadataProviders.find(
      (p) => !p.supportsNetwork || p.supportsNetwork(network),
    );
    if (!provider) {
      return unavailableResult(
        `No token metadata provider supports network "${network}".`,
      );
    }

    const key = buildMarketCacheKey({
      network,
      asset: address,
      provider: provider.providerId,
      scope: "metadata",
    });

    return this.cache.getOrLoad(key, () =>
      provider.getTokenMetadata(network, address),
    );
  }

  async discoverPools(
    query: PoolDiscoveryQuery,
  ): Promise<MarketResult<DexPool[]>> {
    const provider = this.poolDiscoveryProviders.find(
      (p) => !p.supportsNetwork || p.supportsNetwork(query.network),
    );
    if (!provider) {
      return unavailableResult(
        `No pool discovery provider supports network "${query.network}".`,
      );
    }

    const key = buildMarketCacheKey({
      network: query.network,
      asset: query.tokenAddress ?? "all",
      provider: provider.providerId,
      scope: query.dexId ?? "pools",
    });

    return this.cache.getOrLoad(key, () => provider.discoverPools(query));
  }

  async getHistoricalOhlc(
    query: HistoricalOhlcQuery,
  ): Promise<MarketResult<OhlcCandle[]>> {
    const provider = this.historicalOhlcProviders.find(
      (p) => !p.supportsOhlcQuery || p.supportsOhlcQuery(query),
    );
    if (!provider) {
      return unavailableResult(
        `No historical OHLC provider supports "${query.networkOrVenue}" (${query.instrumentKind}).`,
      );
    }

    const key = buildMarketCacheKey({
      network: query.networkOrVenue,
      asset: query.assetOrPool,
      provider: provider.providerId,
      timeframe: query.timeframe,
      scope: query.instrumentKind,
    });

    return this.cache.getOrLoad(key, () => provider.getHistoricalOhlc(query));
  }

  async discoverPerpMarkets(
    query: PerpMarketDiscoveryQuery,
  ): Promise<MarketResult<PerpMarket[]>> {
    const provider = this.perpDiscoveryProviders[0];
    if (!provider) {
      return unavailableResult(
        "No perpetual market discovery provider configured.",
      );
    }

    const key = buildMarketCacheKey({
      network: query.venue,
      asset: query.search ?? "all",
      provider: provider.providerId,
      scope: "perps",
    });

    return this.cache.getOrLoad(key, () => provider.discoverPerpMarkets(query));
  }

  async getOrderBook(query: OrderBookQuery): Promise<MarketResult<OrderBook>> {
    const provider = this.orderBookProviders[0];
    if (!provider) {
      return unavailableResult("No order book provider configured.");
    }

    const key = buildMarketCacheKey({
      network: query.venue,
      asset: query.symbol,
      provider: provider.providerId,
      scope: `book:${query.depth ?? 20}`,
    });

    return this.cache.getOrLoad(key, () => provider.getOrderBook(query), {
      ttlMs: 5_000,
    });
  }

  async getBondingCurveState(
    mintAddress: string,
  ): Promise<MarketResult<BondingCurveState>> {
    const provider = this.bondingCurveProviders[0];
    if (!provider) {
      return unavailableResult("No bonding curve provider configured.");
    }

    const key = buildMarketCacheKey({
      network: "solana",
      asset: mintAddress,
      provider: provider.providerId,
      scope: "bonding-curve",
    });

    return this.cache.getOrLoad(key, () =>
      provider.getBondingCurveState("solana", mintAddress),
    );
  }

  /**
   * Combines spot assets and perpetual markets for an ecosystem without duplicating canonical IDs.
   */
  async discoverEcosystemInstruments(
    ecosystemId: EcosystemId,
    search?: string,
  ): Promise<MarketResult<MarketInstrument[]>> {
    const ecosystem = getEcosystemDefinition(ecosystemId);
    if (!ecosystem || !ecosystem.enabled) {
      return unavailableResult(`Ecosystem "${ecosystemId}" is not available.`);
    }

    const deduped = new Map<string, MarketInstrument>();
    const providersUsed: string[] = [];

    if (
      ecosystem.supportedInstruments.includes("spot") &&
      supportsCapability(ecosystemId, "token_discovery") &&
      this.tokenDiscoveryProviders.length > 0
    ) {
      for (const network of ecosystem.networkIds) {
        const spotRes = await this.discoverTokens({ network, query: search });
        if (spotRes.status === "live" && spotRes.data) {
          if (spotRes.providerName) providersUsed.push(spotRes.providerName);
          for (const asset of spotRes.data) {
            deduped.set(asset.canonicalId, asset);
          }
        }
      }
    }

    if (
      ecosystem.supportedInstruments.includes("perp") &&
      supportsCapability(ecosystemId, "perp_discovery") &&
      this.perpDiscoveryProviders.length > 0
    ) {
      for (const venue of ecosystem.venueIds) {
        const perpRes = await this.discoverPerpMarkets({ venue, search });
        if (perpRes.status === "live" && perpRes.data) {
          if (perpRes.providerName) providersUsed.push(perpRes.providerName);
          for (const market of perpRes.data) {
            deduped.set(market.canonicalId, market);
          }
        }
      }
    }

    if (deduped.size === 0) {
      return unavailableResult(
        `No live instruments available for ${ecosystem.displayName}.`,
      );
    }

    return {
      status: "live",
      data: Array.from(deduped.values()),
      providerName: Array.from(new Set(providersUsed)).join(", ") || null,
      unavailableReason: null,
      cached: false,
      fetchedAt: Date.now(),
    };
  }
}

/**
 * Creates a MarketDataEngine pre-wired with all Phase 2 ecosystem providers
 * (Hyperliquid, CoinGecko Onchain, Robinhood Chain RPC, Solana Pump.fun, and Legacy CoinGecko).
 */
export function createDefaultMarketDataEngine(
  cache: MarketEngineCache = sharedMarketCache,
): MarketDataEngine {
  return new MarketDataEngine({
    cache,
    tokenDiscoveryProviders: [coinGeckoOnchainAdapter],
    tokenMetadataProviders: [robinhoodRpcAdapter, coinGeckoOnchainAdapter],
    poolDiscoveryProviders: [coinGeckoOnchainAdapter],
    marketSnapshotProvider: coinGeckoLegacyAdapter,
    historicalOhlcProviders: [
      hyperliquidAdapter,
      coinGeckoOnchainAdapter,
      coinGeckoLegacyAdapter,
    ],
    perpDiscoveryProviders: [hyperliquidAdapter],
    orderBookProviders: [hyperliquidAdapter],
    bondingCurveProviders: [new SolanaPumpFunAdapter(coinGeckoOnchainAdapter)],
  });
}

export const marketDataEngine = createDefaultMarketDataEngine();
