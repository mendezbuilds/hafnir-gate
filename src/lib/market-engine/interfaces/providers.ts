import type {
  BondingCurveState,
  ChainNetworkId,
  DexPool,
  EngineTimeframe,
  MarketResult,
  OhlcCandle,
  OrderBook,
  PerpMarket,
  PerpVenueId,
  SpotAsset,
  SpotTokenMetadata,
} from "../types";

export interface ProviderDescriptor {
  readonly providerId: string;
  readonly displayName: string;
}

export interface TokenDiscoveryQuery {
  network?: ChainNetworkId;
  query?: string;
  limit?: number;
  mode?: "trending" | "new";
}

export interface TokenDiscoveryProvider extends ProviderDescriptor {
  supportsNetwork?(network: ChainNetworkId): boolean;
  discoverTokens(
    query: TokenDiscoveryQuery,
  ): Promise<MarketResult<SpotAsset[]>>;
}

export interface TokenMetadataProvider extends ProviderDescriptor {
  supportsNetwork?(network: ChainNetworkId): boolean;
  getTokenMetadata(
    network: ChainNetworkId,
    address: string,
  ): Promise<MarketResult<SpotTokenMetadata>>;
}

export interface PoolDiscoveryQuery {
  network: ChainNetworkId;
  tokenAddress?: string;
  dexId?: string;
  limit?: number;
}

export interface PoolDiscoveryProvider extends ProviderDescriptor {
  supportsNetwork?(network: ChainNetworkId): boolean;
  discoverPools(query: PoolDiscoveryQuery): Promise<MarketResult<DexPool[]>>;
}

export interface MarketSnapshotQuery {
  symbols?: string[];
}

export interface MarketSnapshotPayload {
  volume24hUsd: number | null;
  marketCapUsd: number | null;
  spotAssets: SpotAsset[];
  nativePricesUsd: Record<string, number>;
}

export interface MarketSnapshotProvider extends ProviderDescriptor {
  getMarketSnapshot(
    query?: MarketSnapshotQuery,
  ): Promise<MarketResult<MarketSnapshotPayload>>;
}

export interface HistoricalOhlcQuery {
  instrumentKind: "spot" | "perp";
  networkOrVenue: ChainNetworkId | PerpVenueId;
  assetOrPool: string;
  timeframe: EngineTimeframe;
}

export interface HistoricalOhlcProvider extends ProviderDescriptor {
  supportsOhlcQuery?(query: HistoricalOhlcQuery): boolean;
  getHistoricalOhlc(
    query: HistoricalOhlcQuery,
  ): Promise<MarketResult<OhlcCandle[]>>;
}

export interface PerpMarketDiscoveryQuery {
  venue: PerpVenueId;
  search?: string;
}

export interface PerpMarketDiscoveryProvider extends ProviderDescriptor {
  discoverPerpMarkets(
    query: PerpMarketDiscoveryQuery,
  ): Promise<MarketResult<PerpMarket[]>>;
}

export interface OrderBookQuery {
  venue: PerpVenueId;
  symbol: string;
  depth?: number;
}

export interface OrderBookProvider extends ProviderDescriptor {
  getOrderBook(query: OrderBookQuery): Promise<MarketResult<OrderBook>>;
}

export interface BondingCurveProvider extends ProviderDescriptor {
  getBondingCurveState(
    network: Extract<ChainNetworkId, "solana">,
    mintAddress: string,
  ): Promise<MarketResult<BondingCurveState>>;
}
