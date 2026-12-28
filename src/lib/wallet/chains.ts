import { PublicKey } from "@solana/web3.js";
import { getAddress, isAddress } from "viem";
import {
  NETWORK_REGISTRY,
  ROBINHOOD_MAINNET_CHAIN_ID,
  ROBINHOOD_TESTNET_CHAIN_ID,
  type ChainFamily,
} from "@/lib/networks/registry";

export type { ChainFamily };

export interface SupportedChain {
  family: ChainFamily;
  chainId: string;
  numericChainId?: number;
  name: string;
}

export const SUPPORTED_EVM_CHAINS: readonly SupportedChain[] = [
  { family: "evm", chainId: "1", numericChainId: 1, name: "Ethereum" },
  { family: "evm", chainId: "42161", numericChainId: 42161, name: "Arbitrum One" },
  { family: "evm", chainId: "8453", numericChainId: 8453, name: "Base" },
  { family: "evm", chainId: "10", numericChainId: 10, name: "Optimism" },
  { family: "evm", chainId: "137", numericChainId: 137, name: "Polygon" },
  {
    family: "evm",
    chainId: NETWORK_REGISTRY.robinhood.walletChainId,
    numericChainId: ROBINHOOD_MAINNET_CHAIN_ID,
    name: NETWORK_REGISTRY.robinhood.displayName,
  },
  {
    family: "evm",
    chainId: NETWORK_REGISTRY["robinhood-testnet"].walletChainId,
    numericChainId: ROBINHOOD_TESTNET_CHAIN_ID,
    name: NETWORK_REGISTRY["robinhood-testnet"].displayName,
  },
] as const;

export const SUPPORTED_SOLANA_CHAIN: SupportedChain = {
  family: "solana",
  chainId: NETWORK_REGISTRY.solana.walletChainId,
  name: NETWORK_REGISTRY.solana.displayName,
};

export function isSupportedChain(
  family: ChainFamily,
  chainId: string,
): boolean {
  if (family === "solana") {
    return (
      chainId === NETWORK_REGISTRY.solana.walletChainId ||
      chainId === NETWORK_REGISTRY["solana-devnet"].walletChainId
    );
  }
  return SUPPORTED_EVM_CHAINS.some((c) => c.chainId === chainId);
}

/**
 * Validates and normalizes an EVM or Solana wallet address.
 */
export function normalizeWalletAddress(
  family: ChainFamily,
  rawAddress: string,
): { address: string; addressNormalized: string } {
  const trimmed = rawAddress.trim();
  if (family === "evm") {
    if (!isAddress(trimmed)) {
      throw new Error("Invalid EVM wallet address");
    }
    const checksummed = getAddress(trimmed);
    return {
      address: checksummed,
      addressNormalized: checksummed.toLowerCase(),
    };
  }

  try {
    const pubkey = new PublicKey(trimmed);
    const canonical = pubkey.toBase58();
    return {
      address: canonical,
      addressNormalized: canonical,
    };
  } catch {
    throw new Error("Invalid Solana wallet address");
  }
}

export function formatShortAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}
