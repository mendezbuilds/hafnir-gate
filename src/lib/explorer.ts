export type SolanaCluster = "mainnet-beta" | "devnet";

const SOLSCAN_BASE_URL = "https://solscan.io";
const ROBINHOOD_BLOCKSCOUT_BASE_URL = "https://robinhoodchain.blockscout.com";

/**
 * Resolves the Solana cluster for explorer URLs.
 * Mainnet ("solana", "mainnet", "mainnet-beta", or omitted) never inherits `?cluster=devnet`.
 */
export function resolveSolanaCluster(network?: string | null): SolanaCluster {
  if (network === "solana-devnet" || network === "devnet") {
    return "devnet";
  }
  return "mainnet-beta";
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

/**
 * Builds a network-aware transaction URL across HAFNIR's supported networks
 * (Solscan for Solana/Devnet, Blockscout for Robinhood Chain).
 */
export function getExplorerTxUrl(network: string, txHash: string): string {
  if (network === "robinhood") {
    return `${ROBINHOOD_BLOCKSCOUT_BASE_URL}/tx/${encodeURIComponent(txHash)}`;
  }
  return getSolscanTxUrl(txHash, network);
}

/**
 * Builds a network-aware address/wallet/account explorer URL.
 */
export function getExplorerAddressUrl(
  network: string,
  address: string,
): string {
  if (network === "robinhood") {
    return `${ROBINHOOD_BLOCKSCOUT_BASE_URL}/address/${encodeURIComponent(address)}`;
  }
  return getSolscanAccountUrl(address, network);
}

/**
 * Builds a network-aware token/mint explorer URL.
 */
export function getExplorerTokenUrl(
  network: string,
  tokenAddress: string,
): string {
  if (network === "robinhood") {
    return `${ROBINHOOD_BLOCKSCOUT_BASE_URL}/token/${encodeURIComponent(tokenAddress)}`;
  }
  return getSolscanTokenUrl(tokenAddress, network);
}
