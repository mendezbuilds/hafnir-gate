import {
  NETWORK_REGISTRY,
  requireNetworkDefinition,
  type NetworkId,
} from "./registry";

/**
 * Client-safe browser RPC resolution backed by `NETWORK_REGISTRY`.
 * Uses explicit `process.env.NEXT_PUBLIC_*` literal accesses so Next.js
 * statically inlines only public browser values and never leaks server secrets.
 */
export function resolveBrowserRpcUrl(networkId: NetworkId): string | null {
  switch (networkId) {
    case "solana":
      return (
        process.env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim() ||
        NETWORK_REGISTRY.solana.defaultRpcUrl
      );
    case "solana-devnet":
      return (
        process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL?.trim() ||
        NETWORK_REGISTRY["solana-devnet"].defaultRpcUrl
      );
    case "robinhood":
      return (
        process.env.NEXT_PUBLIC_ROBINHOOD_RPC_URL?.trim() ||
        NETWORK_REGISTRY.robinhood.defaultRpcUrl
      );
    case "robinhood-testnet":
      return (
        process.env.NEXT_PUBLIC_ROBINHOOD_TESTNET_RPC_URL?.trim() ||
        NETWORK_REGISTRY["robinhood-testnet"].defaultRpcUrl
      );
    default: {
      requireNetworkDefinition(networkId as string);
      return null;
    }
  }
}

export function requireBrowserRpcUrl(networkId: NetworkId): string {
  const url = resolveBrowserRpcUrl(networkId);
  if (!url) {
    const def = requireNetworkDefinition(networkId);
    throw new Error(
      `Browser RPC URL is not configured for ${def.displayName}. Set ${def.publicRpcEnvVar}.`,
    );
  }
  return url;
}
