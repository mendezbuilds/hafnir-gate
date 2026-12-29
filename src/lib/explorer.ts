import {
  getConfiguredExplorerBaseUrl,
  getNetworkDefinition,
  NETWORK_REGISTRY,
} from "@/lib/networks/registry";

export type SolanaCluster = "mainnet-beta" | "devnet";

const SOLSCAN_BASE_URL = NETWORK_REGISTRY.solana.explorerBaseUrl!;

/**
 * Strictly resolves the Solana cluster for explorer URLs.
 * Missing, empty, or unknown clusters throw instead of defaulting to Mainnet.
 */
export function resolveSolanaCluster(network?: string | null): SolanaCluster {
  const normalized = typeof network === "string" ? network.trim() : "";
  if (normalized === "solana" || normalized === "mainnet-beta") {
    return "mainnet-beta";
  }
  if (normalized === "solana-devnet" || normalized === "devnet") {
    return "devnet";
  }
  throw new Error(
    `Unsupported or missing Solana cluster for explorer URL: "${normalized}".`,
  );
}

function withClusterQuery(url: string, cluster: SolanaCluster): string {
  return cluster === "devnet" ? `${url}?cluster=devnet` : url;
}

/**
 * Builds a network-aware Solscan transaction URL.
 */
export function getSolscanTxUrl(
  signature: string,
  network?: string | null,
): string {
  const cluster = resolveSolanaCluster(network);
  return withClusterQuery(
    `${SOLSCAN_BASE_URL}/tx/${encodeURIComponent(signature)}`,
    cluster,
  );
}

/**
 * Builds a network-aware Solscan token/mint URL.
 */
export function getSolscanTokenUrl(
  mint: string,
  network?: string | null,
): string {
  const cluster = resolveSolanaCluster(network);
  return withClusterQuery(
    `${SOLSCAN_BASE_URL}/token/${encodeURIComponent(mint)}`,
    cluster,
  );
}

/**
 * Builds a network-aware Solscan account, wallet, or program URL.
 */
export function getSolscanAccountUrl(
  address: string,
  network?: string | null,
): string {
  const cluster = resolveSolanaCluster(network);
  return withClusterQuery(
    `${SOLSCAN_BASE_URL}/account/${encodeURIComponent(address)}`,
    cluster,
  );
}

function resolveExplorerUrl(
  network: string,
  kind: "tx" | "address" | "token",
  identifier: string,
): string {
  const def = getNetworkDefinition(network);
  if (!def) {
    throw new Error(
      `Unsupported network "${network}" for explorer URL generation.`,
    );
  }
  if (def.chainFamily === "evm") {
    const baseUrl = getConfiguredExplorerBaseUrl(def.id);
    if (!baseUrl) {
      throw new Error(
        `Explorer URL is not configured for ${def.displayName}. Set ${def.explorerEnvVar ?? "explorer config"}.`,
      );
    }
    return `${baseUrl}/${kind}/${encodeURIComponent(identifier)}`;
  }
  if (kind === "tx") return getSolscanTxUrl(identifier, def.id);
  if (kind === "token") return getSolscanTokenUrl(identifier, def.id);
  return getSolscanAccountUrl(identifier, def.id);
}

/**
 * Builds a network-aware transaction URL across HAFNIR's registered networks.
 * Throws safely on unknown networks or unconfigured Testnet explorer URLs.
 */
export function getExplorerTxUrl(network: string, txHash: string): string {
  return resolveExplorerUrl(network, "tx", txHash);
}

/**
 * Builds a network-aware address/wallet/account explorer URL.
 */
export function getExplorerAddressUrl(
  network: string,
  address: string,
): string {
  return resolveExplorerUrl(network, "address", address);
}

/**
 * Builds a network-aware token/mint explorer URL.
 */
export function getExplorerTokenUrl(
  network: string,
  tokenAddress: string,
): string {
  return resolveExplorerUrl(network, "token", tokenAddress);
}
