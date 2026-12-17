/**
 * Canonical, provider-agnostic data models for the HAFNIR Multi-Chain Market Data Engine.
 * Spot instruments and perpetual instruments are strictly separated at the type level.
 */

export type EcosystemId = "all" | "robinhood" | "solana" | "hyperliquid";

export type ChainNetworkId =
  | "ethereum"
  | "arbitrum"
  | "base"
  | "optimism"
  | "polygon"
  | "robinhood"
  | "solana";

export type PerpVenueId = "hyperliquid";

export type InstrumentKind = "spot" | "perp";

export type EngineTimeframe =
  | "1m"
  | "5m"
  | "15m"
  | "1h"
  | "4h"
  | "1d"
  | "1w"
  | "24H"
  | "7D"
  | "30D"
  | "90D"
  | "1Y";

export interface SpotTokenMetadata {
  logoUrl: string | null;
  description?: string | null;
  websiteUrl?: string | null;
  verified?: boolean;
  coingeckoId?: string | null;
}

export interface BondingCurveState {
  program: "pump-fun";
  progressPct: number;
  virtualSolReserves: string;
  virtualTokenReserves: string;
  realSolReserves: string | null;
  realTokenReserves: string | null;
  graduated: boolean;
  pumpSwapPoolAddress: string | null;
  updatedAt: number;
}

export interface SpotAsset {
  kind: "spot";
  /** Canonical key: `spot:${network}:${addressNormalized}` */
  canonicalId: string;
  network: ChainNetworkId;
  address: string;
  addressNormalized: string;
  name: string;
  symbol: string;
  decimals: number;
  metadata: SpotTokenMetadata;
  primaryPoolAddress: string | null;
  quoteAsset?: DexPoolAssetRef | null;
  dexId: string | null;
  priceUsd: number | null;
  marketCapUsd?: number | null;
  liquidityUsd: number | null;
  /** Distinguishes Pump.fun bonding-curve real SOL liquidity from AMM pool liquidity. */
  liquidityType?: "bonding_curve" | "amm_pool" | null;
  volume24hUsd: number | null;
  change24hPct: number | null;
  buys24h?: number | null;
  sells24h?: number | null;
  graduated?: boolean | null;
  origin?: string | null;
  bondingCurve?: BondingCurveState | null;
  verificationSummary?: {
    verificationStatus: string;
    tradabilityStatus: string;
    riskStatus: string;
  } | null;
  provider: string;
  createdAt?: number | null;
  updatedAt: number;
}

export interface DexPoolAssetRef {
  address: string;
  symbol: string;
  name: string;
  decimals?: number;
}

export interface DexPool {
  network: ChainNetworkId;
  poolAddress: string;
  dexId: string;
  baseAsset: DexPoolAssetRef;
  quoteAsset: DexPoolAssetRef;
  reserveBase: number | null;
  reserveQuote: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  priceUsd: number | null;
  priceChangePct?: {
    m5: number | null;
    h1: number | null;
    h6: number | null;
    h24: number | null;
  } | null;
  createdAt: number | null;
  provider: string;
}

export interface PerpMarket {
  kind: "perp";
  /** Canonical key: `perp:${venue}:${symbol}` */
  canonicalId: string;
  venue: PerpVenueId;
  symbol: string;
  markPrice: number | null;
  oraclePrice: number | null;
  midPrice: number | null;
  fundingRate: number | null;
  openInterestUsd: number | null;
  volume24hUsd: number | null;
  maxLeverage: number;
  szDecimals: number;
  isActive: boolean;
  provider: string;
  createdAt?: number | null;
  updatedAt: number;
}

export type MarketInstrument = SpotAsset | PerpMarket;

export interface OhlcCandle {
  /** Unix timestamp in seconds */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}

export interface OrderBookLevel {
  price: number;
  quantity: number;
}

export interface OrderBook {
  venue: PerpVenueId;
  symbol: string;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  timestamp: number;
  provider: string;
}

export type MarketDataStatus = "live" | "unavailable";

export interface MarketResult<T> {
  status: MarketDataStatus;
  data: T | null;
  providerName: string | null;
  unavailableReason: string | null;
  cached: boolean;
  fetchedAt: number;
}

export function isSpotAsset(
  instrument: MarketInstrument,
): instrument is SpotAsset {
  return instrument.kind === "spot";
}

export function isPerpMarket(
  instrument: MarketInstrument,
): instrument is PerpMarket {
  return instrument.kind === "perp";
}

export function buildSpotCanonicalId(
  network: ChainNetworkId,
  address: string,
): string {
  const normalized =
    network === "solana" ? address.trim() : address.trim().toLowerCase();
  return `spot:${network}:${normalized}`;
}

export function buildPerpCanonicalId(
  venue: PerpVenueId,
  symbol: string,
): string {
  return `perp:${venue}:${symbol.trim().toUpperCase()}`;
}
