import {
  getNetworkDefinition,
  requireNetworkDefinition,
  type NetworkId,
} from "./registry";

/**
 * Server-side RPC resolution backed by `NETWORK_REGISTRY`.
 * Never import this module from client components — it reads private server env vars.
 */
export function resolveServerRpcUrl(
  networkId: string | null | undefined,
): string | null {
  const def = getNetworkDefinition(networkId);
  if (!def) return null;
  const configured = process.env[def.rpcEnvVar]?.trim();
  if (configured) return configured;
  return def.defaultRpcUrl;
}

export function requireServerRpcUrl(
  networkId: string | null | undefined,
): string {
  const def = requireNetworkDefinition(networkId);
  const url = resolveServerRpcUrl(def.id);
  if (!url) {
    throw new Error(
      `Server RPC URL is not configured for ${def.displayName}. Set ${def.rpcEnvVar}.`,
    );
  }
  return url;
}

export function resolveServerFallbackRpcUrl(
  networkId: string | null | undefined,
): string | null {
  const def = getNetworkDefinition(networkId);
  if (!def || !def.fallbackRpcEnvVar) return null;
  const primary = resolveServerRpcUrl(def.id);
  const secondary = process.env[def.fallbackRpcEnvVar]?.trim();
  if (!secondary || secondary === primary) return null;
  return secondary;
}

/**
 * Returns ordered unique RPC endpoints for a registered network (primary + optional fallback).
 * For Solana Mainnet without a custom `SOLANA_RPC_URL`, includes the public fallback endpoint.
 * Never returns another network's RPC URL or falls back across chains.
 */
export function resolveServerRpcEndpoints(
  networkId: NetworkId,
): string[] {
  const def = requireNetworkDefinition(networkId);
  const primary = resolveServerRpcUrl(def.id);
  const endpoints: string[] = [];

  if (primary) {
    endpoints.push(primary);
  }

  const fallback = resolveServerFallbackRpcUrl(def.id);
  if (fallback && !endpoints.includes(fallback)) {
    endpoints.push(fallback);
  }

  // Only when SOLANA_RPC_URL is unset on mainnet, allow public mainnet secondary endpoint.
  if (
    def.id === "solana" &&
    !process.env[def.rpcEnvVar]?.trim() &&
    !endpoints.includes("https://solana-rpc.publicnode.com")
  ) {
    endpoints.unshift("https://solana-rpc.publicnode.com");
  }

  return endpoints;
}
