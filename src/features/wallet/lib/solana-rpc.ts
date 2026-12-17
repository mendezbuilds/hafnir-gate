import { clusterApiUrl } from "@solana/web3.js";

export type SolanaBrowserCluster = "mainnet-beta" | "devnet";

/**
 * Resolves the browser-facing Solana RPC endpoint for the requested cluster.
 * Reads only NEXT_PUBLIC_* variables so private server credentials (SOLANA_RPC_URL)
 * are never bundled or exposed to the client.
 */
export function getSolanaBrowserRpcUrl(
  cluster: SolanaBrowserCluster = "mainnet-beta",
): string {
  if (cluster === "devnet") {
    return (
      process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL?.trim() ||
      clusterApiUrl("devnet")
    );
  }
  return (
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim() ||
    clusterApiUrl("mainnet-beta")
  );
}
