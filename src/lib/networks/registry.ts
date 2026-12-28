import { getAddress, isAddress, type Address } from "viem";

export type ChainFamily = "solana" | "evm";

export type NetworkId =
  | "solana"
  | "solana-devnet"
  | "robinhood"
  | "robinhood-testnet";

export type NetworkEnvironment = "production" | "development";

export type NetworkCapability =
  | "wallet_auth"
  | "spot_trading"
  | "bonding_curve_trading"
  | "token_discovery"
  | "trenches"
  | "launchpad_instant_pool"
  | "launchpad_bonding_curve"
  | "portfolio_balances"
  | "production_rewards"
  | "production_fee_ledger";

export interface NetworkDefinition {
  id: NetworkId;
  displayName: string;
  shortLabel: string;
  chainFamily: ChainFamily;
  /** Canonical human/protocol chain identifier (e.g. "mainnet-beta", "devnet", "4663", "46630"). */
  chainIdentifier: string;
  /** Numeric EVM chain ID; null for non-EVM chains. */
  numericChainId: number | null;
  /** Wallet/SIWS/SIWE chain identifier string. */
  walletChainId: string;
  environment: NetworkEnvironment;
  nativeSymbol: "SOL" | "ETH";
  nativeDecimals: 9 | 18;
  /** Base explorer URL when known/verified; null when configuration is required. */
  explorerBaseUrl: string | null;
  explorerClusterQuery: string | null;
  explorerEnvVar: string | null;
  /** Default public RPC URL when officially known; null when env configuration is required. */
  defaultRpcUrl: string | null;
  rpcEnvVar: string;
  fallbackRpcEnvVar: string | null;
  publicRpcEnvVar: string;
  enabledEnvVar: string;
  publicEnabledEnvVar: string | null;
  /** True ONLY for production networks eligible for real fee ledger & revenue attribution. */
  productionFeeLedgerEligible: boolean;
  /** True ONLY for production networks eligible for real Arena, XP, achievement & referral rewards. */
  productionRewardsEligible: boolean;
  capabilities: readonly NetworkCapability[];
}

export const ROBINHOOD_MAINNET_CHAIN_ID = 4663;
export const ROBINHOOD_TESTNET_CHAIN_ID = 46630;

/**
 * Verified Uniswap v3 infrastructure on Robinhood Chain Mainnet (Chain ID 4663).
 * Single source of truth consumed by market-engine, trading-evm, and launchpad.
 */
export const ROBINHOOD_UNISWAP_V3_ADDRESSES = {
  factory: "0x1f7d7550B1b028f7571E69A784071F0205FD2EfA" as Address,
  positionManager: "0x73991a25C818Bf1f1128dEAaB1492D45638DE0D3" as Address,
  swapRouter02: "0xCaf681a66D020601342297493863E78C959E5cb2" as Address,
  quoterV2: "0x33e885eD0Ec9bF04EcfB19341582aADCb4c8A9E7" as Address,
  weth9: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73" as Address,
} as const;

/**
 * Authoritative HAFNIR Network Registry.
 * Every supported production and development network must be explicitly declared here.
 * Unknown or missing network values MUST fail closed — never default to a production network.
 */
export const NETWORK_REGISTRY: Readonly<Record<NetworkId, NetworkDefinition>> = {
  solana: {
    id: "solana",
    displayName: "Solana",
    shortLabel: "Solana",
    chainFamily: "solana",
    chainIdentifier: "mainnet-beta",
    numericChainId: null,
    walletChainId: "solana:mainnet",
    environment: "production",
    nativeSymbol: "SOL",
    nativeDecimals: 9,
    explorerBaseUrl: "https://solscan.io",
    explorerClusterQuery: null,
    explorerEnvVar: null,
    defaultRpcUrl: "https://api.mainnet-beta.solana.com",
    rpcEnvVar: "SOLANA_RPC_URL",
    fallbackRpcEnvVar: null,
    publicRpcEnvVar: "NEXT_PUBLIC_SOLANA_RPC_URL",
    enabledEnvVar: "SOLANA_TRADING_ENABLED",
    publicEnabledEnvVar: "NEXT_PUBLIC_SOLANA_TRADING_ENABLED",
    productionFeeLedgerEligible: true,
    productionRewardsEligible: true,
    capabilities: [
      "wallet_auth",
      "spot_trading",
      "bonding_curve_trading",
      "token_discovery",
      "trenches",
      "launchpad_instant_pool",
      "launchpad_bonding_curve",
      "portfolio_balances",
      "production_rewards",
      "production_fee_ledger",
    ],
  },
  "solana-devnet": {
    id: "solana-devnet",
    displayName: "Solana Devnet",
    shortLabel: "Solana Devnet",
    chainFamily: "solana",
    chainIdentifier: "devnet",
    numericChainId: null,
    walletChainId: "solana:devnet",
    environment: "development",
    nativeSymbol: "SOL",
    nativeDecimals: 9,
    explorerBaseUrl: "https://solscan.io",
    explorerClusterQuery: "devnet",
    explorerEnvVar: null,
    defaultRpcUrl: "https://api.devnet.solana.com",
    rpcEnvVar: "SOLANA_DEVNET_RPC_URL",
    fallbackRpcEnvVar: null,
    publicRpcEnvVar: "NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL",
    enabledEnvVar: "SOLANA_DEVNET_TRADING_ENABLED",
    publicEnabledEnvVar: null,
    productionFeeLedgerEligible: false,
    productionRewardsEligible: false,
    capabilities: [
      "wallet_auth",
      "spot_trading",
      "bonding_curve_trading",
      "launchpad_instant_pool",
      "launchpad_bonding_curve",
      "portfolio_balances",
    ],
  },
  robinhood: {
    id: "robinhood",
    displayName: "Robinhood Chain",
    shortLabel: "Robinhood",
    chainFamily: "evm",
    chainIdentifier: String(ROBINHOOD_MAINNET_CHAIN_ID),
    numericChainId: ROBINHOOD_MAINNET_CHAIN_ID,
    walletChainId: String(ROBINHOOD_MAINNET_CHAIN_ID),
    environment: "production",
    nativeSymbol: "ETH",
    nativeDecimals: 18,
    explorerBaseUrl: "https://robinhoodchain.blockscout.com",
    explorerClusterQuery: null,
    explorerEnvVar: null,
    defaultRpcUrl: "https://rpc.mainnet.chain.robinhood.com",
    rpcEnvVar: "ROBINHOOD_RPC_URL",
    fallbackRpcEnvVar: "ROBINHOOD_RPC_FALLBACK_URL",
    publicRpcEnvVar: "NEXT_PUBLIC_ROBINHOOD_RPC_URL",
    enabledEnvVar: "ROBINHOOD_TRADING_ENABLED",
    publicEnabledEnvVar: "NEXT_PUBLIC_ROBINHOOD_TRADING_ENABLED",
    productionFeeLedgerEligible: true,
    productionRewardsEligible: true,
    capabilities: [
      "wallet_auth",
      "spot_trading",
      "token_discovery",
      "launchpad_instant_pool",
      "portfolio_balances",
      "production_rewards",
      "production_fee_ledger",
    ],
  },
  "robinhood-testnet": {
    id: "robinhood-testnet",
    displayName: "Robinhood Chain Testnet",
    shortLabel: "RH Testnet",
    chainFamily: "evm",
    chainIdentifier: String(ROBINHOOD_TESTNET_CHAIN_ID),
    numericChainId: ROBINHOOD_TESTNET_CHAIN_ID,
    walletChainId: String(ROBINHOOD_TESTNET_CHAIN_ID),
    environment: "development",
    nativeSymbol: "ETH",
    nativeDecimals: 18,
    // Intentionally unset until verified Testnet explorer/RPC URLs are provided via env.
    explorerBaseUrl: null,
    explorerClusterQuery: null,
    explorerEnvVar: "NEXT_PUBLIC_ROBINHOOD_TESTNET_EXPLORER_URL",
    defaultRpcUrl: null,
    rpcEnvVar: "ROBINHOOD_TESTNET_RPC_URL",
    fallbackRpcEnvVar: "ROBINHOOD_TESTNET_RPC_FALLBACK_URL",
    publicRpcEnvVar: "NEXT_PUBLIC_ROBINHOOD_TESTNET_RPC_URL",
    enabledEnvVar: "ROBINHOOD_TESTNET_TRADING_ENABLED",
    publicEnabledEnvVar: "NEXT_PUBLIC_ROBINHOOD_TESTNET_TRADING_ENABLED",
    productionFeeLedgerEligible: false,
    productionRewardsEligible: false,
    capabilities: ["wallet_auth"],
  },
} as const;

export const NETWORK_IDS = Object.keys(NETWORK_REGISTRY) as NetworkId[];

export const PRODUCTION_NETWORK_IDS: readonly NetworkId[] = NETWORK_IDS.filter(
  (id) => NETWORK_REGISTRY[id].environment === "production",
);

export const DEVELOPMENT_NETWORK_IDS: readonly NetworkId[] = NETWORK_IDS.filter(
  (id) => NETWORK_REGISTRY[id].environment === "development",
);

export const PRODUCTION_REWARD_NETWORK_IDS: readonly NetworkId[] =
  NETWORK_IDS.filter((id) => NETWORK_REGISTRY[id].productionRewardsEligible);

export const PRODUCTION_FEE_LEDGER_NETWORK_IDS: readonly NetworkId[] =
  NETWORK_IDS.filter((id) => NETWORK_REGISTRY[id].productionFeeLedgerEligible);

export function isRegisteredNetworkId(value: unknown): value is NetworkId {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(NETWORK_REGISTRY, value)
  );
}

/**
 * Looks up an explicit network definition. Returns `null` for unknown/missing values
 * and never silently defaults to a production network.
 */
export function getNetworkDefinition(
  networkId: string | null | undefined,
): NetworkDefinition | null {
  if (!networkId) return null;
  const trimmed = networkId.trim();
  return isRegisteredNetworkId(trimmed) ? NETWORK_REGISTRY[trimmed] : null;
}

/**
 * Returns an explicit network definition or throws a clear error when unsupported.
 */
export function requireNetworkDefinition(
  networkId: string | null | undefined,
): NetworkDefinition {
  const def = getNetworkDefinition(networkId);
  if (!def) {
    throw new Error(
      `Unsupported or missing network identifier: "${String(networkId ?? "")}".`,
    );
  }
  return def;
}

export function getChainFamilyForNetwork(
  networkId: string | null | undefined,
): ChainFamily | null {
  return getNetworkDefinition(networkId)?.chainFamily ?? null;
}

export function isProductionNetwork(
  networkId: string | null | undefined,
): boolean {
  return getNetworkDefinition(networkId)?.environment === "production";
}

export function isDevelopmentNetwork(
  networkId: string | null | undefined,
): boolean {
  return getNetworkDefinition(networkId)?.environment === "development";
}

/**
 * Fail-closed guard for production Arena, XP, achievement, and referral rewards.
 * Returns `false` for development networks (`solana-devnet`, `robinhood-testnet`),
 * missing values, and unknown network identifiers.
 */
export function isProductionRewardsEligibleNetwork(
  networkId: string | null | undefined,
): boolean {
  return getNetworkDefinition(networkId)?.productionRewardsEligible === true;
}

/**
 * Fail-closed guard for production fee ledger & revenue attribution.
 */
export function isProductionFeeLedgerEligibleNetwork(
  networkId: string | null | undefined,
): boolean {
  return getNetworkDefinition(networkId)?.productionFeeLedgerEligible === true;
}

export function networkSupportsCapability(
  networkId: string | null | undefined,
  capability: NetworkCapability,
): boolean {
  const def = getNetworkDefinition(networkId);
  return def ? def.capabilities.includes(capability) : false;
}

/**
 * Resolves a registered HAFNIR network explicitly from wallet `(chainFamily, chainId)`.
 * Never infers networks from addresses or RPC URLs.
 */
export function resolveNetworkByWalletChainId(
  chainFamily: ChainFamily,
  chainId: string | number | null | undefined,
): NetworkDefinition | null {
  if (chainId === null || chainId === undefined) return null;
  const normalized = String(chainId).trim();
  if (!normalized) return null;
  for (const id of NETWORK_IDS) {
    const def = NETWORK_REGISTRY[id];
    if (def.chainFamily !== chainFamily) continue;
    if (
      def.walletChainId === normalized ||
      def.chainIdentifier === normalized
    ) {
      return def;
    }
  }
  return null;
}

/**
 * Normalizes a token/contract/wallet address according to its EXPLICIT network family:
 * - EVM (`robinhood`, `robinhood-testnet`): lowercases for lookup keys, optionally returns checksummed form.
 * - Solana (`solana`, `solana-devnet`): preserves exact base58 casing.
 * - Unknown/non-chain scope: trims without corrupting case.
 */
export function normalizeAssetAddressForNetwork(
  networkId: string | null | undefined,
  rawAddress: string,
): string {
  const trimmed = rawAddress.trim();
  if (!trimmed) return "";
  const family = getChainFamilyForNetwork(networkId);
  if (family === "evm") {
    return trimmed.toLowerCase();
  }
  return trimmed;
}

/**
 * Formats an EVM address to EIP-55 checksum for display/external calls while preserving Solana base58.
 */
export function formatDisplayAddressForNetwork(
  networkId: string | null | undefined,
  rawAddress: string,
): string {
  const trimmed = rawAddress.trim();
  if (!trimmed) return "";
  const family = getChainFamilyForNetwork(networkId);
  if (family === "evm" && isAddress(trimmed)) {
    return getAddress(trimmed);
  }
  return trimmed;
}

/**
 * Resolves the configured explorer base URL for a registered network without
 * falling back to another chain or fabricating an unverified URL.
 */
export function getConfiguredExplorerBaseUrl(
  networkId: string | null | undefined,
): string | null {
  const def = getNetworkDefinition(networkId);
  if (!def) return null;
  if (def.explorerBaseUrl) return def.explorerBaseUrl;
  if (def.explorerEnvVar) {
    const configured = process.env[def.explorerEnvVar]?.trim();
    if (configured) {
      return configured.replace(/\/+$/, "");
    }
  }
  return null;
}
