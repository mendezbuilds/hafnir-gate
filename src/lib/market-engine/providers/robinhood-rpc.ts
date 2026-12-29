import {
  createPublicClient,
  defineChain,
  erc20Abi,
  fallback,
  formatUnits,
  getAddress,
  http,
  isAddress,
  parseAbi,
  zeroAddress,
  type Address,
} from "viem";
import type { TokenMetadataProvider } from "../interfaces";
import type {
  ChainNetworkId,
  DexPool,
  MarketResult,
  SpotTokenMetadata,
} from "../types";
import {
  NETWORK_REGISTRY,
  ROBINHOOD_MAINNET_CHAIN_ID,
  ROBINHOOD_UNISWAP_V3_ADDRESSES,
} from "@/lib/networks/registry";

export const ROBINHOOD_CHAIN_ID = ROBINHOOD_MAINNET_CHAIN_ID;
const DEFAULT_ROBINHOOD_RPC_URL = NETWORK_REGISTRY.robinhood.defaultRpcUrl!;
const RPC_TIMEOUT_MS = 6_000;

export const ROBINHOOD_UNISWAP_V3_CORE = {
  factory: ROBINHOOD_UNISWAP_V3_ADDRESSES.factory.toLowerCase() as Address,
  weth9: ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9,
  defaultFeeTier: 3000,
} as const;

const UNISWAP_V3_FACTORY_READ_ABI = parseAbi([
  "function getPool(address tokenA, address tokenB, uint24 fee) view returns (address pool)",
]);

const UNISWAP_V3_POOL_READ_ABI = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
  "function liquidity() view returns (uint128)",
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
]);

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
      url: NETWORK_REGISTRY.robinhood.explorerBaseUrl!,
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

export interface RobinhoodUniswapV3PoolState {
  poolAddress: Address;
  tokenAddress: Address;
  wethAddress: Address;
  feeTier: number;
  token0: Address;
  token1: Address;
  sqrtPriceX96: string;
  tick: number;
  liquidity: string;
  tokenDecimals: number;
  tokenSymbol: string;
  tokenName: string;
  totalSupplyFormatted: string;
  tokenBalanceRaw: string;
  tokenBalanceFormatted: string;
  wethBalanceRaw: string;
  wethBalanceFormatted: string;
  priceEth: number | null;
  priceUsd: number | null;
  liquidityUsd: number | null;
  marketCapUsd: number | null;
}

export function computeUniswapV3PriceEthFromSqrtPriceX96(params: {
  sqrtPriceX96: bigint;
  tokenAddress: Address;
  wethAddress: Address;
  token0: Address;
  tokenDecimals: number;
}): number | null {
  if (params.sqrtPriceX96 <= BigInt(0)) return null;
  const q96 = 2 ** 96;
  const sqrtRatio = Number(params.sqrtPriceX96) / q96;
  if (!Number.isFinite(sqrtRatio) || sqrtRatio <= 0) return null;

  const rawPrice1Per0 = sqrtRatio * sqrtRatio;
  const tokenIs0 =
    params.token0.toLowerCase() === params.tokenAddress.toLowerCase();
  const dec0 = tokenIs0 ? params.tokenDecimals : 18;
  const dec1 = tokenIs0 ? 18 : params.tokenDecimals;
  const adjusted1Per0 = rawPrice1Per0 * 10 ** (dec0 - dec1);

  if (!Number.isFinite(adjusted1Per0) || adjusted1Per0 <= 0) return null;
  const priceEth = tokenIs0 ? adjusted1Per0 : 1 / adjusted1Per0;
  return Number.isFinite(priceEth) && priceEth > 0 ? priceEth : null;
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

  /**
   * Reads live Uniswap v3 pool state directly from Robinhood Chain (4663) RPC:
   * factory.getPool, slot0, liquidity, and token/WETH9 balances.
   */
  async getUniswapV3PoolState(
    tokenAddress: string,
    options?: {
      poolAddress?: string;
      feeTier?: number;
      ethPriceUsd?: number | null;
    },
  ): Promise<MarketResult<RobinhoodUniswapV3PoolState>> {
    if (!isAddress(tokenAddress.trim())) {
      return unavailable(`Invalid EVM token address: ${tokenAddress}`);
    }

    const token = getAddress(tokenAddress.trim());
    const weth = ROBINHOOD_UNISWAP_V3_CORE.weth9;
    const feeTier = options?.feeTier ?? ROBINHOOD_UNISWAP_V3_CORE.defaultFeeTier;
    const client = this.getClient();

    try {
      let resolvedPool: Address;
      if (options?.poolAddress && isAddress(options.poolAddress.trim())) {
        resolvedPool = getAddress(options.poolAddress.trim());
      } else {
        const fetchedPool = await client.readContract({
          address: ROBINHOOD_UNISWAP_V3_CORE.factory,
          abi: UNISWAP_V3_FACTORY_READ_ABI,
          functionName: "getPool",
          args: [token, weth, feeTier],
        });
        if (!fetchedPool || fetchedPool === zeroAddress) {
          return unavailable(
            `No Uniswap v3 pool found on Robinhood Chain for ${token} (fee ${feeTier}).`,
          );
        }
        resolvedPool = getAddress(fetchedPool);
      }

      const [
        token0,
        token1,
        poolFee,
        slot0,
        liquidity,
        tokenName,
        tokenSymbol,
        tokenDecimalsRaw,
        totalSupply,
        tokenBalance,
        wethBalance,
      ] = await Promise.all([
        client.readContract({
          address: resolvedPool,
          abi: UNISWAP_V3_POOL_READ_ABI,
          functionName: "token0",
        }),
        client.readContract({
          address: resolvedPool,
          abi: UNISWAP_V3_POOL_READ_ABI,
          functionName: "token1",
        }),
        client.readContract({
          address: resolvedPool,
          abi: UNISWAP_V3_POOL_READ_ABI,
          functionName: "fee",
        }),
        client.readContract({
          address: resolvedPool,
          abi: UNISWAP_V3_POOL_READ_ABI,
          functionName: "slot0",
        }),
        client.readContract({
          address: resolvedPool,
          abi: UNISWAP_V3_POOL_READ_ABI,
          functionName: "liquidity",
        }),
        client.readContract({
          address: token,
          abi: erc20Abi,
          functionName: "name",
        }),
        client.readContract({
          address: token,
          abi: erc20Abi,
          functionName: "symbol",
        }),
        client.readContract({
          address: token,
          abi: erc20Abi,
          functionName: "decimals",
        }),
        client.readContract({
          address: token,
          abi: erc20Abi,
          functionName: "totalSupply",
        }),
        client.readContract({
          address: token,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [resolvedPool],
        }),
        client.readContract({
          address: weth,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [resolvedPool],
        }),
      ]);

      const tokenDecimals = Number(tokenDecimalsRaw);
      const sqrtPriceX96 = slot0[0];
      const tick = Number(slot0[1]);
      const priceEth = computeUniswapV3PriceEthFromSqrtPriceX96({
        sqrtPriceX96,
        tokenAddress: token,
        wethAddress: weth,
        token0: getAddress(token0),
        tokenDecimals,
      });

      const ethPriceUsd =
        typeof options?.ethPriceUsd === "number" &&
        Number.isFinite(options.ethPriceUsd) &&
        options.ethPriceUsd > 0
          ? options.ethPriceUsd
          : null;

      const priceUsd =
        priceEth !== null && ethPriceUsd !== null ? priceEth * ethPriceUsd : null;

      const tokenBalanceFormatted = formatUnits(tokenBalance, tokenDecimals);
      const wethBalanceFormatted = formatUnits(wethBalance, 18);
      const totalSupplyFormatted = formatUnits(totalSupply, tokenDecimals);

      let liquidityUsd: number | null = null;
      if (ethPriceUsd !== null) {
        const wethValUsd = Number(wethBalanceFormatted) * ethPriceUsd;
        const tokenValUsd =
          priceUsd !== null ? Number(tokenBalanceFormatted) * priceUsd : 0;
        const totalUsd = wethValUsd + tokenValUsd;
        if (Number.isFinite(totalUsd) && totalUsd >= 0) {
          liquidityUsd = totalUsd;
        }
      }

      const marketCapUsd =
        priceUsd !== null
          ? Number(totalSupplyFormatted) * priceUsd
          : null;

      return {
        status: "live",
        data: {
          poolAddress: resolvedPool,
          tokenAddress: token,
          wethAddress: weth,
          feeTier: Number(poolFee),
          token0: getAddress(token0),
          token1: getAddress(token1),
          sqrtPriceX96: sqrtPriceX96.toString(),
          tick,
          liquidity: liquidity.toString(),
          tokenDecimals,
          tokenSymbol,
          tokenName,
          totalSupplyFormatted,
          tokenBalanceRaw: tokenBalance.toString(),
          tokenBalanceFormatted,
          wethBalanceRaw: wethBalance.toString(),
          wethBalanceFormatted,
          priceEth,
          priceUsd,
          liquidityUsd,
          marketCapUsd:
            marketCapUsd !== null && Number.isFinite(marketCapUsd)
              ? marketCapUsd
              : null,
        },
        providerName: this.displayName,
        unavailableReason: null,
        cached: false,
        fetchedAt: Date.now(),
      };
    } catch {
      return unavailable(
        `Failed to read Uniswap v3 pool state for ${token} on Robinhood Chain.`,
      );
    }
  }

  /**
   * Discovers on-chain Uniswap v3 pools for a Robinhood Chain token directly via Factory + RPC,
   * enabling newly created HAFNIR pools to be verified before CoinGecko Onchain indexes them.
   */
  async discoverOnChainPools(
    tokenAddress: string,
    options?: { ethPriceUsd?: number | null },
  ): Promise<MarketResult<DexPool[]>> {
    const feeTiers = [3000, 10000, 500];
    const results = await Promise.all(
      feeTiers.map((feeTier) =>
        this.getUniswapV3PoolState(tokenAddress, {
          feeTier,
          ethPriceUsd: options?.ethPriceUsd,
        }),
      ),
    );

    const pools: DexPool[] = [];
    for (const res of results) {
      if (res.status === "live" && res.data && BigInt(res.data.liquidity) > BigInt(0)) {
        const state = res.data;
        pools.push({
          network: "robinhood",
          poolAddress: state.poolAddress,
          dexId: "uniswap_v3",
          baseAsset: {
            address: state.tokenAddress,
            name: state.tokenName,
            symbol: state.tokenSymbol,
            decimals: state.tokenDecimals,
          },
          quoteAsset: {
            address: state.wethAddress,
            name: "Wrapped Ether",
            symbol: "WETH",
            decimals: 18,
          },
          priceUsd: state.priceUsd,
          liquidityUsd: state.liquidityUsd,
          volume24hUsd: null,
          priceChangePct: null,
          reserveBase: Number(state.tokenBalanceFormatted),
          reserveQuote: Number(state.wethBalanceFormatted),
          createdAt: null,
          provider: "Robinhood Chain RPC (Uniswap v3)",
        });
      }
    }

    if (pools.length === 0) {
      return unavailable(
        `No active Uniswap v3 pools found on-chain for ${tokenAddress}.`,
      );
    }

    return {
      status: "live",
      data: pools,
      providerName: this.displayName,
      unavailableReason: null,
      cached: false,
      fetchedAt: Date.now(),
    };
  }
}

export const robinhoodRpcAdapter = new RobinhoodRpcAdapter();
