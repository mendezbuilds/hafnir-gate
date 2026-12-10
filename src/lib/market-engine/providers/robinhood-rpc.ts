import {
  createPublicClient,
  defineChain,
  erc20Abi,
  fallback,
  formatUnits,
  http,
  isAddress,
} from "viem";
import type { TokenMetadataProvider } from "../interfaces";
import type {
  ChainNetworkId,
  MarketResult,
  SpotTokenMetadata,
} from "../types";

export const ROBINHOOD_CHAIN_ID = 4663;
const DEFAULT_ROBINHOOD_RPC_URL = "https://rpc.mainnet.chain.robinhood.com";
const RPC_TIMEOUT_MS = 6_000;

export const robinhoodChain = defineChain({
  id: ROBINHOOD_CHAIN_ID,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: {
    default: { http: [DEFAULT_ROBINHOOD_RPC_URL] },
  },
  blockExplorers: {
    default: {
      name: "Robinhood Blockscout",
      url: "https://robinhoodchain.blockscout.com",
    },
  },
});

export interface RobinhoodTokenDetails {
  address: `0x${string}`;
  name: string;
  symbol: string;
  decimals: number;
  totalSupplyRaw: string;
  totalSupplyFormatted: string;
}

export interface RobinhoodConnectivityStatus {
  chainId: number;
  blockNumber: string;
  rpcUrlConfigured: boolean;
}

export interface RobinhoodBlockMetadata {
  blockNumber: string;
  blockHash: string | null;
  timestamp: number;
  transactionCount: number;
}

function unavailable<T>(reason: string): MarketResult<T> {
  return {
    status: "unavailable",
    data: null,
    providerName: "Robinhood Chain RPC",
    unavailableReason: reason,
    cached: false,
    fetchedAt: Date.now(),
  };
}

/**
 * Native Robinhood Chain (Chain ID 4663) RPC adapter using viem.
 * Handles connectivity checks, ERC-20 metadata/supply, token balances, and block metadata.
 */
export class RobinhoodRpcAdapter implements TokenMetadataProvider {
  readonly providerId = "robinhood-rpc";
  readonly displayName = "Robinhood Chain RPC";

  supportsNetwork(network: ChainNetworkId): boolean {
    return network === "robinhood";
  }

  private getRpcUrl(): string {
    return process.env.ROBINHOOD_RPC_URL?.trim() || DEFAULT_ROBINHOOD_RPC_URL;
  }

  private getFallbackRpcUrl(): string | null {
    const primary = this.getRpcUrl();
    const secondary = process.env.ROBINHOOD_RPC_FALLBACK_URL?.trim();
    if (!secondary || secondary === primary) {
      return null;
    }
    return secondary;
  }

  private getClient() {
    const primary = http(this.getRpcUrl(), { timeout: RPC_TIMEOUT_MS });
    const secondaryUrl = this.getFallbackRpcUrl();
    const transport = secondaryUrl
      ? fallback([primary, http(secondaryUrl, { timeout: RPC_TIMEOUT_MS })])
      : primary;

    return createPublicClient({
      chain: robinhoodChain,
      transport,
    });
  }

  async checkConnectivity(): Promise<MarketResult<RobinhoodConnectivityStatus>> {
    try {
      const client = this.getClient();
      const [chainId, blockNumber] = await Promise.all([
        client.getChainId(),
        client.getBlockNumber(),
      ]);

      if (chainId !== ROBINHOOD_CHAIN_ID) {
        return unavailable(
          `Unexpected chain ID ${chainId}; expected Robinhood Chain (${ROBINHOOD_CHAIN_ID}).`,
        );
      }

      return {
        status: "live",
        data: {
          chainId,
          blockNumber: blockNumber.toString(),
          rpcUrlConfigured: Boolean(process.env.ROBINHOOD_RPC_URL?.trim()),
        },
        providerName: this.displayName,
        unavailableReason: null,
        cached: false,
        fetchedAt: Date.now(),
      };
    } catch {
      return unavailable("Robinhood Chain RPC connectivity check failed.");
    }
  }

  async getTokenContractDetails(
    address: string,
  ): Promise<MarketResult<RobinhoodTokenDetails>> {
    if (!isAddress(address.trim())) {
      return unavailable(`Invalid EVM contract address: ${address}`);
    }

    const contractAddress = address.trim() as `0x${string}`;
    const client = this.getClient();

    try {
      const [name, symbol, decimals, totalSupply] = await Promise.all([
        client.readContract({
          address: contractAddress,
          abi: erc20Abi,
          functionName: "name",
        }),
        client.readContract({
          address: contractAddress,
          abi: erc20Abi,
          functionName: "symbol",
        }),
        client.readContract({
          address: contractAddress,
          abi: erc20Abi,
          functionName: "decimals",
        }),
        client.readContract({
          address: contractAddress,
          abi: erc20Abi,
          functionName: "totalSupply",
        }),
      ]);

      const dec = Number(decimals);
      return {
        status: "live",
        data: {
          address: contractAddress,
          name,
          symbol,
          decimals: dec,
          totalSupplyRaw: totalSupply.toString(),
          totalSupplyFormatted: formatUnits(totalSupply, dec),
        },
        providerName: this.displayName,
        unavailableReason: null,
        cached: false,
        fetchedAt: Date.now(),
      };
    } catch {
      return unavailable(
        `Failed to read ERC-20 metadata for ${contractAddress} on Robinhood Chain.`,
      );
    }
  }

  async getTokenMetadata(
    network: ChainNetworkId,
    address: string,
  ): Promise<MarketResult<SpotTokenMetadata>> {
    if (network !== "robinhood") {
      return unavailable(
        `RobinhoodRpcAdapter only supports robinhood network (got ${network}).`,
      );
    }

    const details = await this.getTokenContractDetails(address);
    if (details.status !== "live" || !details.data) {
      return unavailable(
        details.unavailableReason ?? "Token metadata unavailable.",
      );
    }

    return {
      status: "live",
      data: {
        logoUrl: null,
        description: `${details.data.name} (${details.data.symbol}) · Supply ${details.data.totalSupplyFormatted}`,
      },
      providerName: this.displayName,
      unavailableReason: null,
      cached: false,
      fetchedAt: Date.now(),
    };
  }

  async getTokenBalance(
    tokenAddress: string,
    holderAddress: string,
  ): Promise<MarketResult<{ raw: string; formatted: string; decimals: number }>> {
    if (!isAddress(tokenAddress.trim()) || !isAddress(holderAddress.trim())) {
      return unavailable("Invalid token or holder address for balance read.");
    }

    const client = this.getClient();
    const token = tokenAddress.trim() as `0x${string}`;
    const holder = holderAddress.trim() as `0x${string}`;

    try {
      const [rawBalance, decimals] = await Promise.all([
        client.readContract({
          address: token,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [holder],
        }),
        client.readContract({
          address: token,
          abi: erc20Abi,
          functionName: "decimals",
        }),
      ]);

      const dec = Number(decimals);
      return {
        status: "live",
        data: {
          raw: rawBalance.toString(),
          formatted: formatUnits(rawBalance, dec),
          decimals: dec,
        },
        providerName: this.displayName,
        unavailableReason: null,
        cached: false,
        fetchedAt: Date.now(),
      };
    } catch {
      return unavailable(
        `Failed to read ERC-20 balance for ${holder} on Robinhood Chain.`,
      );
    }
  }

  async getLatestBlockMetadata(): Promise<MarketResult<RobinhoodBlockMetadata>> {
    try {
      const client = this.getClient();
      const block = await client.getBlock({ blockTag: "latest" });
      return {
        status: "live",
        data: {
          blockNumber: block.number.toString(),
          blockHash: block.hash,
          timestamp: Number(block.timestamp),
          transactionCount: block.transactions.length,
        },
        providerName: this.displayName,
        unavailableReason: null,
        cached: false,
        fetchedAt: Date.now(),
      };
    } catch {
      return unavailable(
        "Failed to retrieve latest block metadata from Robinhood Chain RPC.",
      );
    }
  }
}

export const robinhoodRpcAdapter = new RobinhoodRpcAdapter();
