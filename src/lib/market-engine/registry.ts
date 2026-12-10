import type {
  ChainNetworkId,
  EcosystemId,
  InstrumentKind,
  PerpVenueId,
} from "./types";

export type EcosystemType = "aggregator" | "evm-l2" | "solana" | "perp-dex";

export type MarketCapability =
  | "token_discovery"
  | "token_metadata"
  | "pool_discovery"
  | "market_snapshot"
  | "historical_ohlcv"
  | "perp_discovery"
  | "order_book"
  | "bonding_curve"
  | "trenches"
  | "token_creation"
  | "instant_pool"
  | "trading_integration"
  | "portfolio_balances";

export interface EcosystemDefinition {
  id: EcosystemId;
  displayName: string;
  shortLabel: string;
  ecosystemType: EcosystemType;
  networkIds: readonly ChainNetworkId[];
  venueIds: readonly PerpVenueId[];
  supportedInstruments: readonly InstrumentKind[];
  capabilities: readonly MarketCapability[];
  enabled: boolean;
}

/**
 * Declarative registry of HAFNIR market ecosystems.
 * Adding a new ecosystem here automatically exposes it to registry consumers without UI rewrites.
 */
export const MARKET_ECOSYSTEMS: Record<EcosystemId, EcosystemDefinition> = {
  all: {
    id: "all",
    displayName: "All Markets",
    shortLabel: "All",
    ecosystemType: "aggregator",
    networkIds: ["robinhood", "solana"],
    venueIds: ["hyperliquid"],
    supportedInstruments: ["spot", "perp"],
    capabilities: [
      "token_discovery",
      "token_metadata",
      "pool_discovery",
      "market_snapshot",
      "historical_ohlcv",
      "perp_discovery",
      "order_book",
      "bonding_curve",
      "trenches",
      "token_creation",
      "instant_pool",
      "trading_integration",
      "portfolio_balances",
    ],
    enabled: true,
  },
  robinhood: {
    id: "robinhood",
    displayName: "Robinhood Chain",
    shortLabel: "Robinhood",
    ecosystemType: "evm-l2",
    networkIds: ["robinhood"],
    venueIds: [],
    supportedInstruments: ["spot"],
    capabilities: [
      "token_discovery",
      "token_metadata",
      "pool_discovery",
      "market_snapshot",
      "historical_ohlcv",
      "token_creation",
      "instant_pool",
      "trading_integration",
      "portfolio_balances",
    ],
    enabled: true,
  },
  solana: {
    id: "solana",
    displayName: "Solana",
    shortLabel: "Solana",
    ecosystemType: "solana",
    networkIds: ["solana"],
    venueIds: [],
    supportedInstruments: ["spot"],
    capabilities: [
      "token_discovery",
      "token_metadata",
      "pool_discovery",
      "market_snapshot",
      "historical_ohlcv",
      "bonding_curve",
      "trenches",
      "token_creation",
      "instant_pool",
      "trading_integration",
      "portfolio_balances",
    ],
    enabled: true,
  },
  hyperliquid: {
    id: "hyperliquid",
    displayName: "Hyperliquid",
    shortLabel: "Hyperliquid",
    ecosystemType: "perp-dex",
    networkIds: [],
    venueIds: ["hyperliquid"],
    supportedInstruments: ["perp"],
    capabilities: [
      "market_snapshot",
      "historical_ohlcv",
      "perp_discovery",
      "order_book",
    ],
    enabled: true,
  },
} as const;

export function listEcosystems(): EcosystemDefinition[] {
  return Object.values(MARKET_ECOSYSTEMS);
}

export function listEnabledEcosystems(): EcosystemDefinition[] {
  return listEcosystems().filter((eco) => eco.enabled);
}

export function getEcosystemDefinition(
  id: string,
): EcosystemDefinition | null {
  if (id in MARKET_ECOSYSTEMS) {
    return MARKET_ECOSYSTEMS[id as EcosystemId];
  }
  return null;
}

export function isEcosystemSupported(id: string): id is EcosystemId {
  const def = getEcosystemDefinition(id);
  return def !== null && def.enabled;
}

export function supportsCapability(
  id: EcosystemId,
  capability: MarketCapability,
): boolean {
  const def = MARKET_ECOSYSTEMS[id];
  return def.enabled && def.capabilities.includes(capability);
}

export function getCapabilityUnavailableReason(
  id: EcosystemId,
  capability: MarketCapability,
): string {
  const def = MARKET_ECOSYSTEMS[id];
  switch (capability) {
    case "trenches":
      return `Trenches launch-feed discovery is not available on ${def.displayName}. Switch to Solana or All Markets.`;
    case "bonding_curve":
      return id === "robinhood"
        ? "Bonding Curve launches are unavailable on Robinhood Chain: no verified open-ABI bonding curve protocol is deployed (Pons V2 contracts lack verified public ABI, and custom factory deployment requires approval). Use Instant Pool (Uniswap v3) or switch to Solana."
        : `Bonding Curve launches are not operational on ${def.displayName}. Switch to Solana.`;
    case "token_creation":
    case "instant_pool":
      return `Native token creation and instant pool launches are not operational on ${def.displayName}. Switch to Solana or Robinhood Chain.`;
    case "perp_discovery":
    case "order_book":
      return `Perpetual markets and order books are served on Hyperliquid. Switch to Hyperliquid or All Markets.`;
    case "token_discovery":
    case "pool_discovery":
      return `Spot token discovery is not available on ${def.displayName}. Switch to Solana or Robinhood Chain.`;
    case "portfolio_balances":
      return `Spot wallet balances are not tracked on ${def.displayName}. Switch to Solana, Robinhood Chain, or All Markets.`;
    default:
      return `This capability is currently unavailable on ${def.displayName}.`;
  }
}
