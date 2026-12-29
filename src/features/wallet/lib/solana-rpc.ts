import { requireBrowserRpcUrl } from "@/lib/networks/browser-rpc";

export type SolanaBrowserCluster = "mainnet-beta" | "devnet";

/**
 * Resolves the browser-facing Solana RPC endpoint for the requested cluster.
 * Reads only NEXT_PUBLIC_* variables via `resolveBrowserRpcUrl` so private server
 * credentials (SOLANA_RPC_URL) are never bundled or exposed to the client.
 */
export function getSolanaBrowserRpcUrl(
  cluster: SolanaBrowserCluster = "mainnet-beta",
): string {
  return requireBrowserRpcUrl(
    cluster === "devnet" ? "solana-devnet" : "solana",
  );
}
