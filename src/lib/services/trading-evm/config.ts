import {
  createPublicClient,
  fallback,
  getAddress,
  http,
  isAddress,
  zeroAddress,
  type Address,
  type PublicClient,
} from "viem";
import { robinhoodChain } from "@/lib/market-engine/providers/robinhood-rpc";
import {
  checkDistributedRateLimit,
  type DistributedRateLimitResult,
  type RateLimitExecutor,
  resetDistributedRateLimitsForTests,
} from "@/lib/services/rate-limit/distributed";
import { HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI } from "./abi";
import { NETWORK_REGISTRY } from "@/lib/networks/registry";
import {
  HAFNIR_EVM_FEE_BPS,
  ROBINHOOD_CHAIN_ID,
  ROBINHOOD_UNISWAP_V3_ADDRESSES,
  type EvmTradingFeatureStatus,
} from "./types";

const DEFAULT_ROBINHOOD_RPC_URL = NETWORK_REGISTRY.robinhood.defaultRpcUrl!;
const RPC_TIMEOUT_MS = 8_000;
const ROUTER_VERIFY_CACHE_TTL_MS = 45_000;
const STATUS_RATE_LIMIT_WINDOW_MS = 60_000;
const STATUS_RATE_LIMIT_MAX_REQUESTS = 60;

type RouterVerifyResult =
  | { ok: true; data: VerifiedFeeRouterOnChain }
  | { ok: false; error: string };

const routerVerifyCache = new Map<
  string,
  { result: RouterVerifyResult; expiresAt: number }
>();
const inFlightRouterVerifications = new Map<
  string,
  Promise<RouterVerifyResult>
>();

export function resetRobinhoodStatusCacheForTests(): void {
  routerVerifyCache.clear();
  inFlightRouterVerifications.clear();
  resetDistributedRateLimitsForTests();
}

export async function checkRobinhoodStatusRateLimit(
  clientKey: string,
  options?: { dbOverride?: RateLimitExecutor; nowMs?: number; allowTestFallback?: boolean },
): Promise<DistributedRateLimitResult> {
  return checkDistributedRateLimit({
    scope: "rh_status",
    identifier: clientKey,
    maxRequests: STATUS_RATE_LIMIT_MAX_REQUESTS,
    windowMs: STATUS_RATE_LIMIT_WINDOW_MS,
    nowMs: options?.nowMs,
    dbOverride: options?.dbOverride,
    allowTestFallback: options?.allowTestFallback,
  });
}

/**
 * Explicit feature flag for executable Robinhood Chain trading.
 * Disabled by default for safety until fee router and treasury are deployed.
 */
export function isRobinhoodTradingEnabled(): boolean {
  return process.env.ROBINHOOD_TRADING_ENABLED?.trim().toLowerCase() === "true";
}

export function getRobinhoodTradingRpcUrl(): string {
  return process.env.ROBINHOOD_RPC_URL?.trim() || DEFAULT_ROBINHOOD_RPC_URL;
}

export function getRobinhoodTradingFallbackRpcUrl(): string | null {
  const primary = getRobinhoodTradingRpcUrl();
  const secondary = process.env.ROBINHOOD_RPC_FALLBACK_URL?.trim();
  if (!secondary || secondary === primary) {
    return null;
  }
  return secondary;
}

export function createRobinhoodPublicClient(): PublicClient {
  const primary = http(getRobinhoodTradingRpcUrl(), {
    timeout: RPC_TIMEOUT_MS,
  });
  const secondaryUrl = getRobinhoodTradingFallbackRpcUrl();
  const transport = secondaryUrl
    ? fallback([primary, http(secondaryUrl, { timeout: RPC_TIMEOUT_MS })])
    : primary;

  return createPublicClient({
    chain: robinhoodChain,
    transport,
  });
}

/**
 * Resolves and validates the deployed HafnirUniswapV3FeeRouter address from env.
 * Fails closed if unset, malformed, zero address, or colliding with core Uniswap addresses.
 */
export function resolveRobinhoodFeeRouterAddress():
  | { ok: true; address: Address }
  | { ok: false; error: string } {
  const raw = process.env.HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS?.trim();
  if (!raw) {
    return {
      ok: false,
      error:
        "HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS is not configured. Robinhood Chain trading remains disabled.",
    };
  }

  if (!isAddress(raw)) {
    return {
      ok: false,
      error: "HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS is not a valid EVM address.",
    };
  }

  const checksummed = getAddress(raw);
  if (checksummed === zeroAddress) {
    return {
      ok: false,
      error: "HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS cannot be the zero address.",
    };
  }

  const forbidden = new Set<string>([
    ROBINHOOD_UNISWAP_V3_ADDRESSES.factory.toLowerCase(),
    ROBINHOOD_UNISWAP_V3_ADDRESSES.positionManager.toLowerCase(),
    ROBINHOOD_UNISWAP_V3_ADDRESSES.swapRouter02.toLowerCase(),
    ROBINHOOD_UNISWAP_V3_ADDRESSES.quoterV2.toLowerCase(),
    ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9.toLowerCase(),
  ]);

  if (forbidden.has(checksummed.toLowerCase())) {
    return {
      ok: false,
      error:
        "HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS cannot point to a raw Uniswap v3 or WETH9 contract.",
    };
  }

  return { ok: true, address: checksummed };
}

export interface VerifiedFeeRouterOnChain {
  routerAddress: Address;
  swapRouter: Address;
  weth9: Address;
  feeRecipient: Address;
  feeBps: number;
}

/**
 * Verifies on Chain ID 4663 that the configured fee router has deployed bytecode
 * and its immutable SWAP_ROUTER, WETH9, FEE_RECIPIENT, and FEE_BPS match expectations.
 */
export async function verifyFeeRouterOnChain(
  client: PublicClient,
  routerAddress: Address,
): Promise<
  | { ok: true; data: VerifiedFeeRouterOnChain }
  | { ok: false; error: string }
> {
  try {
    const chainId = await client.getChainId();
    if (chainId !== ROBINHOOD_CHAIN_ID) {
      return {
        ok: false,
        error: `Unexpected EVM chain ID ${chainId}; expected Robinhood Chain (${ROBINHOOD_CHAIN_ID}).`,
      };
    }

    const bytecode = await client.getBytecode({ address: routerAddress });
    if (!bytecode || bytecode === "0x") {
      return {
        ok: false,
        error: `HAFNIR fee router (${routerAddress}) has no deployed bytecode on Robinhood Chain.`,
      };
    }

    const [swapRouter, weth9, feeRecipient, feeBps] = await Promise.all([
      client.readContract({
        address: routerAddress,
        abi: HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI,
        functionName: "SWAP_ROUTER",
      }),
      client.readContract({
        address: routerAddress,
        abi: HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI,
        functionName: "WETH9",
      }),
      client.readContract({
        address: routerAddress,
        abi: HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI,
        functionName: "FEE_RECIPIENT",
      }),
      client.readContract({
        address: routerAddress,
        abi: HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI,
        functionName: "FEE_BPS",
      }),
    ]);

    const normalizedSwapRouter = getAddress(swapRouter);
    const normalizedWeth9 = getAddress(weth9);
    const normalizedRecipient = getAddress(feeRecipient);

    if (normalizedSwapRouter !== ROBINHOOD_UNISWAP_V3_ADDRESSES.swapRouter02) {
      return {
        ok: false,
        error: `Fee router SWAP_ROUTER mismatch: expected ${ROBINHOOD_UNISWAP_V3_ADDRESSES.swapRouter02}, got ${normalizedSwapRouter}.`,
      };
    }

    if (normalizedWeth9 !== ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9) {
      return {
        ok: false,
        error: `Fee router WETH9 mismatch: expected ${ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9}, got ${normalizedWeth9}.`,
      };
    }

    if (normalizedRecipient === zeroAddress) {
      return {
        ok: false,
        error: "Fee router FEE_RECIPIENT is the zero address.",
      };
    }

    if (feeBps !== BigInt(HAFNIR_EVM_FEE_BPS)) {
      return {
        ok: false,
        error: `Fee router FEE_BPS mismatch: expected ${HAFNIR_EVM_FEE_BPS}, got ${feeBps.toString()}.`,
      };
    }

    return {
      ok: true,
      data: {
        routerAddress,
        swapRouter: normalizedSwapRouter,
        weth9: normalizedWeth9,
        feeRecipient: normalizedRecipient,
        feeBps: Number(feeBps),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: `Unable to verify HAFNIR fee router on Robinhood Chain: ${
        err instanceof Error ? err.message : "RPC error"
      }`,
    };
  }
}

export async function getRobinhoodTradingFeatureStatus(
  clientOverride?: PublicClient,
): Promise<EvmTradingFeatureStatus> {
  const enabled = isRobinhoodTradingEnabled();
  const routerCfg = resolveRobinhoodFeeRouterAddress();

  if (!enabled) {
    return {
      enabled: false,
      network: "robinhood",
      chainId: ROBINHOOD_CHAIN_ID,
      feeBps: HAFNIR_EVM_FEE_BPS,
      feeConfigured: routerCfg.ok,
      feeRouterAddress: routerCfg.ok ? routerCfg.address : null,
      feeRecipient: null,
      reason:
        "Live Robinhood Chain swap execution is disabled by ROBINHOOD_TRADING_ENABLED feature flag.",
    };
  }

  if (!routerCfg.ok) {
    return {
      enabled: false,
      network: "robinhood",
      chainId: ROBINHOOD_CHAIN_ID,
      feeBps: HAFNIR_EVM_FEE_BPS,
      feeConfigured: false,
      feeRouterAddress: null,
      feeRecipient: null,
      reason: routerCfg.error,
    };
  }

  const cacheKey = `${ROBINHOOD_CHAIN_ID}:${routerCfg.address.toLowerCase()}`;
  const now = Date.now();
  const cached = routerVerifyCache.get(cacheKey);
  let onChain: RouterVerifyResult;

  if (cached && cached.expiresAt > now) {
    onChain = cached.result;
  } else {
    let pending = inFlightRouterVerifications.get(cacheKey);
    if (!pending) {
      const client = clientOverride ?? createRobinhoodPublicClient();
      pending = verifyFeeRouterOnChain(client, routerCfg.address)
        .then((res) => {
          routerVerifyCache.set(cacheKey, {
            result: res,
            expiresAt: Date.now() + ROUTER_VERIFY_CACHE_TTL_MS,
          });
          return res;
        })
        .finally(() => {
          inFlightRouterVerifications.delete(cacheKey);
        });
      inFlightRouterVerifications.set(cacheKey, pending);
    }
    onChain = await pending;
  }

  if (!onChain.ok) {
    return {
      enabled: false,
      network: "robinhood",
      chainId: ROBINHOOD_CHAIN_ID,
      feeBps: HAFNIR_EVM_FEE_BPS,
      feeConfigured: false,
      feeRouterAddress: routerCfg.address,
      feeRecipient: null,
      reason: onChain.error,
    };
  }

  return {
    enabled: true,
    network: "robinhood",
    chainId: ROBINHOOD_CHAIN_ID,
    feeBps: HAFNIR_EVM_FEE_BPS,
    feeConfigured: true,
    feeRouterAddress: onChain.data.routerAddress,
    feeRecipient: onChain.data.feeRecipient,
    reason: null,
  };
}
