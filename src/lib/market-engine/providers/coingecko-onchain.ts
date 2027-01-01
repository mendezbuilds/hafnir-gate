import type {
  HistoricalOhlcProvider,
  HistoricalOhlcQuery,
  PoolDiscoveryProvider,
  PoolDiscoveryQuery,
  TokenDiscoveryProvider,
  TokenDiscoveryQuery,
  TokenMetadataProvider,
} from "../interfaces";
import { getAddress, isAddress } from "viem";
import {
  buildSpotCanonicalId,
  type ChainNetworkId,
  type DexPool,
  type EngineTimeframe,
  type MarketResult,
  type OhlcCandle,
  type SpotAsset,
  type SpotTokenMetadata,
} from "../types";

import {
  recordCoinGeckoCall,
  resolveCoinGeckoConfig,
} from "./coingecko-config";

const GECKOTERMINAL_BASE_URL = "https://api.geckoterminal.com/api/v2";
const REQUEST_TIMEOUT_MS = 8_000;
const RETRY_DELAY_MS = 350;
export const MAX_POOLS_MULTI_BATCH_SIZE = 30;
export const SOLANA_GRADUATED_DEX_SLUGS = [
  "raydium",
  "raydium-clmm",
  "meteora",
  "orca",
  "pumpswap",
] as const;

const SUPPORTED_ONCHAIN_NETWORKS: Partial<Record<ChainNetworkId, string>> = {
  robinhood: "robinhood",
  solana: "solana",
};

export const ROBINHOOD_WETH9_ADDRESS =
  "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";

function normalizeProviderAddress(
  network: ChainNetworkId,
  raw: string | null | undefined,
): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (network === "solana") return trimmed;
  if (!isAddress(trimmed)) return null;
  return getAddress(trimmed);
}

const PREFERRED_QUOTE_SYMBOLS = new Set(["SOL", "WSOL", "USDC", "USDT", "WETH", "ETH"]);

const ONCHAIN_OHLCV_MAP: Partial<
  Record<
    EngineTimeframe,
    { path: "minute" | "hour" | "day"; aggregate: number; limit: number }
  >
> = {
  "1m": { path: "minute", aggregate: 1, limit: 120 },
  "5m": { path: "minute", aggregate: 5, limit: 120 },
  "15m": { path: "minute", aggregate: 15, limit: 96 },
  "1h": { path: "hour", aggregate: 1, limit: 168 },
  "4h": { path: "hour", aggregate: 4, limit: 180 },
  "1d": { path: "day", aggregate: 1, limit: 180 },
  "1w": { path: "day", aggregate: 1, limit: 365 },
  "24H": { path: "minute", aggregate: 15, limit: 96 },
  "7D": { path: "hour", aggregate: 1, limit: 168 },
  "30D": { path: "hour", aggregate: 4, limit: 180 },
  "90D": { path: "day", aggregate: 1, limit: 90 },
  "1Y": { path: "day", aggregate: 1, limit: 365 },
};

interface OnchainResource {
  id: string;
  type: string;
  attributes?: Record<string, unknown>;
  relationships?: Record<
    string,
    { data?: { id?: string; type?: string } | null }
  >;
}

interface OnchainApiResponse<T> {
  data?: T;
  included?: OnchainResource[];
}

function parseFinite(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function parseIsoTimestamp(value: unknown): number | null {
  const s = asString(value);
  if (!s) return null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

function extractAddressFromTokenId(
  tokenId: string | undefined,
  networkSlug: string,
): string | null {
  if (!tokenId) return null;
  const prefix = `${networkSlug}_`;
  return tokenId.startsWith(prefix) ? tokenId.slice(prefix.length) : tokenId;
}

function addressesEqual(
  network: ChainNetworkId,
  a: string,
  b: string,
): boolean {
  if (network === "solana") return a.trim() === b.trim();
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Ranks discovered DEX pools so the requested token mint is the actual base token,
 * prioritizing SOL/USDC/USDT quote pairs, then liquidity and 24h volume.
 * Preserves all pools without discarding any discovered entry.
 */
export function rankPoolsForToken(
  pools: DexPool[],
  tokenAddress?: string,
): DexPool[] {
  return [...pools].sort((a, b) => {
    if (tokenAddress) {
      const aIsBase = addressesEqual(a.network, a.baseAsset.address, tokenAddress);
      const bIsBase = addressesEqual(b.network, b.baseAsset.address, tokenAddress);
      if (aIsBase !== bIsBase) return aIsBase ? -1 : 1;
    }

    const aPrefQuote = PREFERRED_QUOTE_SYMBOLS.has(
      a.quoteAsset.symbol.toUpperCase(),
    );
    const bPrefQuote = PREFERRED_QUOTE_SYMBOLS.has(
      b.quoteAsset.symbol.toUpperCase(),
    );
    if (aPrefQuote !== bPrefQuote) return aPrefQuote ? -1 : 1;

    const liqDiff = (b.liquidityUsd ?? -1) - (a.liquidityUsd ?? -1);
    if (Math.abs(liqDiff) > 1) return liqDiff;

    return (b.volume24hUsd ?? -1) - (a.volume24hUsd ?? -1);
  });
}

function unavailable<T>(
  reason: string,
  providerName: string | null = "CoinGecko Onchain",
): MarketResult<T> {
  return {
    status: "unavailable",
    data: null,
    providerName,
    unavailableReason: reason,
    cached: false,
    fetchedAt: Date.now(),
  };
}

/**
 * CoinGecko Onchain API adapter with automatic zero-cost GeckoTerminal v2 fallback.
 * - 8s primary timeout with 1 bounded retry for transient abort/5xx errors (never retries 400/404 or 429).
 * - Immediately falls back to GeckoTerminal Public API v2 on timeout, 429, 5xx, missing key, or invalid data.
 */
export class CoinGeckoOnchainAdapter
  implements
    TokenDiscoveryProvider,
    TokenMetadataProvider,
    PoolDiscoveryProvider,
    HistoricalOhlcProvider
{
  readonly providerId = "coingecko-onchain";
  readonly displayName = "CoinGecko Onchain";

  supportsNetwork(network: ChainNetworkId): boolean {
    return network in SUPPORTED_ONCHAIN_NETWORKS;
  }

  supportsOhlcQuery(query: HistoricalOhlcQuery): boolean {
    return (
      query.instrumentKind === "spot" &&
      (query.networkOrVenue as ChainNetworkId) in SUPPORTED_ONCHAIN_NETWORKS
    );
  }

  private getApiKey(): string | null {
    return process.env.COINGECKO_API_KEY?.trim() || null;
  }

  private async fetchSingle(
    url: string,
    headers: Record<string, string>,
    timeoutMs: number,
    meta?: {
      provider: "coingecko" | "geckoterminal";
      endpoint: string;
      isRetry?: boolean;
    },
  ): Promise<
    | { ok: true; data: unknown }
    | { ok: false; status?: number; transient: boolean; reason: string }
  > {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, {
        headers,
        signal: controller.signal,
        cache: "no-store",
      });

      if (meta) {
        recordCoinGeckoCall({
          provider: meta.provider,
          endpoint: meta.endpoint,
          status: res.status,
          ok: res.ok,
          isRetry: meta.isRetry,
        });
      }

      if (!res.ok) {
        const is5xx = res.status >= 500 && res.status < 600;
        const is429 = res.status === 429;
        return {
          ok: false,
          status: res.status,
          transient: is5xx,
          reason: is429
            ? "Rate limit exceeded (HTTP 429)."
            : `HTTP ${res.status}`,
        };
      }

      const json = (await res.json()) as unknown;
      return { ok: true, data: json };
    } catch {
      if (meta) {
        recordCoinGeckoCall({
          provider: meta.provider,
          endpoint: meta.endpoint,
          ok: false,
          isRetry: meta.isRetry,
          reason: "timeout_or_network_error",
        });
      }
      return {
        ok: false,
        transient: true,
        reason: "Request timed out or failed.",
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  private async fetchOnchainWithFallback<T>(
    pathWithQuery: string,
    validate?: (payload: OnchainApiResponse<T>) => boolean,
  ): Promise<
    | { ok: true; data: OnchainApiResponse<T>; providerName: string }
    | { ok: false; reason: string; providerName: string }
  > {
    const cgConfig = resolveCoinGeckoConfig();
    const apiKey = cgConfig.apiKey;
    let primaryFailure =
      "CoinGecko Onchain API requires COINGECKO_API_KEY in environment configuration.";
    let shouldFallback = true;

    if (apiKey) {
      const cgUrl = `${cgConfig.onchainBaseUrl}${pathWithQuery}`;
      const cgHeaders: Record<string, string> = {
        accept: "application/json",
        [cgConfig.authHeaderName]: apiKey,
      };

      let attempt = await this.fetchSingle(cgUrl, cgHeaders, REQUEST_TIMEOUT_MS, {
        provider: "coingecko",
        endpoint: pathWithQuery,
      });

      // One bounded retry for transient network aborts / 5xx (never retry 400/404/429)
      if (!attempt.ok && attempt.transient) {
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
        attempt = await this.fetchSingle(cgUrl, cgHeaders, REQUEST_TIMEOUT_MS, {
          provider: "coingecko",
          endpoint: pathWithQuery,
          isRetry: true,
        });
      }

      if (attempt.ok) {
        const payload = attempt.data as OnchainApiResponse<T>;
        if (!validate || validate(payload)) {
          return {
            ok: true,
            data: payload,
            providerName: this.displayName,
          };
        }
        primaryFailure = "CoinGecko Onchain returned empty or invalid data.";
      } else {
        primaryFailure = `CoinGecko Onchain ${attempt.reason}`;
        // Never fall back or retry permanent 400/404 client errors unless 404 could differ; 400 is invalid params
        if (attempt.status === 400) {
          shouldFallback = false;
        }
      }
    }

    if (!shouldFallback) {
      return { ok: false, reason: primaryFailure, providerName: this.displayName };
    }

    // Zero-cost fallback: GeckoTerminal Public API v2
    const gtUrl = `${GECKOTERMINAL_BASE_URL}${pathWithQuery}`;
    const gtAttempt = await this.fetchSingle(
      gtUrl,
      { accept: "application/json;version=20230302" },
      REQUEST_TIMEOUT_MS,
      {
        provider: "geckoterminal",
        endpoint: pathWithQuery,
      },
    );

    if (gtAttempt.ok) {
      const payload = gtAttempt.data as OnchainApiResponse<T>;
      if (!validate || validate(payload)) {
        return {
          ok: true,
          data: payload,
          providerName: "GeckoTerminal (Fallback)",
        };
      }
    }

    const fallbackReason = gtAttempt.ok
      ? "Fallback returned empty or invalid data."
      : `GeckoTerminal fallback ${gtAttempt.reason}`;

    return {
      ok: false,
      reason: `${primaryFailure} · ${fallbackReason}`,
      providerName: this.displayName,
    };
  }

  private buildIncludedMap(
    included?: OnchainResource[],
  ): Map<string, OnchainResource> {
    const map = new Map<string, OnchainResource>();
    if (!Array.isArray(included)) return map;
    for (const item of included) {
      if (item?.id) map.set(item.id, item);
    }
    return map;
  }

  private normalizePool(
    network: ChainNetworkId,
    networkSlug: string,
    pool: OnchainResource,
    includedMap: Map<string, OnchainResource>,
    providerName: string,
  ): DexPool | null {
    const attrs = pool.attributes ?? {};
    const poolAddress =
      asString(attrs.address) ??
      extractAddressFromTokenId(pool.id, networkSlug);
    if (!poolAddress) return null;

    const baseRelId = pool.relationships?.base_token?.data?.id;
    const quoteRelId = pool.relationships?.quote_token?.data?.id;
    const dexRelId = pool.relationships?.dex?.data?.id;

    const baseResource = baseRelId ? includedMap.get(baseRelId) : undefined;
    const quoteResource = quoteRelId ? includedMap.get(quoteRelId) : undefined;
    const poolName = asString(attrs.name) ?? "";
    const [fallbackBaseSym, fallbackQuoteSym] = poolName
      .split("/")
      .map((s) => s.trim());

    const rawBaseAddress =
      asString(baseResource?.attributes?.address) ??
      extractAddressFromTokenId(baseRelId, networkSlug) ??
      "";
    const rawQuoteAddress =
      asString(quoteResource?.attributes?.address) ??
      extractAddressFromTokenId(quoteRelId, networkSlug) ??
      "";

    const baseAddress =
      normalizeProviderAddress(network, rawBaseAddress) ?? rawBaseAddress;
    const quoteAddress =
      normalizeProviderAddress(network, rawQuoteAddress) ?? "";
    const isRobinhoodWeth9 =
      network === "robinhood" &&
      quoteAddress.toLowerCase() === ROBINHOOD_WETH9_ADDRESS.toLowerCase();
    const resolvedQuoteSymbol =
      asString(quoteResource?.attributes?.symbol) ??
      fallbackQuoteSym ??
      (isRobinhoodWeth9 ? "WETH" : network === "solana" ? "USD" : "UNKNOWN");
    const resolvedQuoteName =
      asString(quoteResource?.attributes?.name) ??
      fallbackQuoteSym ??
      (isRobinhoodWeth9 ? "Wrapped Ether" : "Quote Asset");

    const volObj = attrs.volume_usd as Record<string, unknown> | undefined;
    const changeObj = attrs.price_change_percentage as
      | Record<string, unknown>
      | undefined;

    return {
      network,
      poolAddress:
        normalizeProviderAddress(network, poolAddress) ?? poolAddress,
      dexId: dexRelId ?? "unknown",
      baseAsset: {
        address: baseAddress,
        symbol:
          asString(baseResource?.attributes?.symbol) ??
          fallbackBaseSym ??
          "UNKNOWN",
        name:
          asString(baseResource?.attributes?.name) ??
          fallbackBaseSym ??
          "Unknown Token",
        decimals: parseFinite(baseResource?.attributes?.decimals) ?? undefined,
      },
      quoteAsset: {
        address: quoteAddress,
        symbol: resolvedQuoteSymbol,
        name: resolvedQuoteName,
        decimals:
          parseFinite(quoteResource?.attributes?.decimals) ??
          (isRobinhoodWeth9 ? 18 : undefined),
      },
      reserveBase: null,
      reserveQuote: null,
      liquidityUsd: parseFinite(attrs.reserve_in_usd),
      volume24hUsd: parseFinite(volObj?.h24),
      priceUsd: parseFinite(attrs.base_token_price_usd),
      priceChangePct: changeObj
        ? {
            m5: parseFinite(changeObj.m5),
            h1: parseFinite(changeObj.h1),
            h6: parseFinite(changeObj.h6),
            h24: parseFinite(changeObj.h24),
          }
        : null,
      createdAt: parseIsoTimestamp(attrs.pool_created_at),
      provider: providerName,
    };
  }

  private normalizeSpotFromPool(
    network: ChainNetworkId,
    networkSlug: string,
    pool: OnchainResource,
    includedMap: Map<string, OnchainResource>,
    now: number,
    providerName: string,
  ): SpotAsset | null {
    const normalizedPool = this.normalizePool(
      network,
      networkSlug,
      pool,
      includedMap,
      providerName,
    );
    if (!normalizedPool || !normalizedPool.baseAsset.address) return null;

    const attrs = pool.attributes ?? {};
    const baseRelId = pool.relationships?.base_token?.data?.id;
    const baseResource = baseRelId ? includedMap.get(baseRelId) : undefined;
    const changeObj = attrs.price_change_percentage as
      | Record<string, unknown>
      | undefined;
    const txObj = attrs.transactions as Record<string, unknown> | undefined;
    const tx24h = txObj?.h24 as Record<string, unknown> | undefined;

    const address = normalizedPool.baseAsset.address;
    const addressNormalized =
      network === "solana" ? address : address.toLowerCase();

    return {
      kind: "spot",
      canonicalId: buildSpotCanonicalId(network, address),
      network,
      address,
      addressNormalized,
      name: normalizedPool.baseAsset.name,
      symbol: normalizedPool.baseAsset.symbol,
      decimals:
        normalizedPool.baseAsset.decimals ?? (network === "solana" ? 6 : 18),
      metadata: {
        logoUrl: asString(baseResource?.attributes?.image_url),
        coingeckoId: asString(baseResource?.attributes?.coingecko_coin_id),
      },
      primaryPoolAddress: normalizedPool.poolAddress,
      quoteAsset: normalizedPool.quoteAsset,
      dexId: normalizedPool.dexId,
      priceUsd: normalizedPool.priceUsd,
      // Strictly extract market_cap_usd when provided; never substitute fdv_usd as market cap.
      marketCapUsd:
        parseFinite(attrs.market_cap_usd) ??
        parseFinite(baseResource?.attributes?.market_cap_usd),
      liquidityUsd: normalizedPool.liquidityUsd,
      volume24hUsd: normalizedPool.volume24hUsd,
      change24hPct: parseFinite(changeObj?.h24),
      buys24h: parseFinite(tx24h?.buys),
      sells24h: parseFinite(tx24h?.sells),
      provider: providerName,
      createdAt:
        normalizedPool.createdAt !== null
          ? normalizedPool.createdAt * 1000
          : null,
      updatedAt:
        (parseIsoTimestamp(attrs.updated_at) ??
          parseIsoTimestamp(attrs.last_updated_at)) !== null
          ? (parseIsoTimestamp(attrs.updated_at) ??
              parseIsoTimestamp(attrs.last_updated_at))! * 1000
          : now,
    };
  }

  async discoverTokens(
    query: TokenDiscoveryQuery,
  ): Promise<MarketResult<SpotAsset[]>> {
    const network = query.network ?? "solana";
    const networkSlug = SUPPORTED_ONCHAIN_NETWORKS[network];
    if (!networkSlug) {
      return unavailable(
        `CoinGecko Onchain does not support network: ${network}`,
      );
    }

    const search = query.query?.trim();
    const limit = Math.max(1, Math.min(query.limit ?? 20, 40));
    const page = 1;
    const poolEndpoint = query.mode === "new" ? "new_pools" : "trending_pools";
    const path = search
      ? `/search/pools?query=${encodeURIComponent(search)}&network=${encodeURIComponent(networkSlug)}&include=base_token,quote_token,dex&page=${page}`
      : `/networks/${encodeURIComponent(networkSlug)}/${poolEndpoint}?include=base_token,quote_token,dex&page=${page}`;

    const res = await this.fetchOnchainWithFallback<OnchainResource[]>(
      path,
      (payload) => Array.isArray(payload.data),
    );
    if (!res.ok) {
      return unavailable(res.reason, res.providerName);
    }

    const rows = Array.isArray(res.data.data) ? res.data.data : [];
    const includedMap = this.buildIncludedMap(res.data.included);
    const now = Date.now();

    const byCanonical = new Map<string, SpotAsset>();
    for (const row of rows) {
      const spot = this.normalizeSpotFromPool(
        network,
        networkSlug,
        row,
        includedMap,
        now,
        res.providerName,
      );
      if (!spot) continue;
      // Prevent base/quote mismatch if user searched by exact address
      if (
        search &&
        search.length > 20 &&
        !addressesEqual(network, spot.address, search)
      ) {
        continue;
      }
      const existing = byCanonical.get(spot.canonicalId);
      if (
        !existing ||
        (spot.liquidityUsd ?? 0) > (existing.liquidityUsd ?? 0)
      ) {
        byCanonical.set(spot.canonicalId, spot);
      }
      if (byCanonical.size >= limit) break;
    }

    const assets = Array.from(byCanonical.values());
    if (assets.length === 0) {
      return unavailable(`No ${network} tokens discovered.`, res.providerName);
    }

    return {
      status: "live",
      data: assets,
      providerName: res.providerName,
      unavailableReason: null,
      cached: false,
      fetchedAt: now,
    };
  }

  /**
   * Discovers active pools across specific DEX venues (e.g. Raydium, Meteora, Orca, PumpSwap)
   * on GeckoTerminal / CoinGecko Onchain, returning all normalized pool candidates
   * (including multiple pools per token for multi-venue persistence).
   */
  async discoverPoolsByDex(
    network: ChainNetworkId,
    dexSlugs: readonly string[] = SOLANA_GRADUATED_DEX_SLUGS,
    options?: { limitPerDex?: number },
  ): Promise<MarketResult<SpotAsset[]>> {
    const networkSlug = SUPPORTED_ONCHAIN_NETWORKS[network];
    if (!networkSlug) {
      return unavailable(
        `CoinGecko Onchain does not support network: ${network}`,
      );
    }

    const uniqueDexes = Array.from(
      new Set(dexSlugs.map((d) => d.trim()).filter(Boolean)),
    );
    if (uniqueDexes.length === 0) {
      return unavailable("No DEX slugs specified.");
    }

    const limitPerDex = Math.max(1, Math.min(options?.limitPerDex ?? 20, 40));
    const settled = await Promise.allSettled(
      uniqueDexes.map((dexSlug) =>
        this.fetchOnchainWithFallback<OnchainResource[]>(
          `/networks/${encodeURIComponent(networkSlug)}/dexes/${encodeURIComponent(dexSlug)}/pools?include=base_token,quote_token,dex&page=1`,
          (payload) => Array.isArray(payload.data),
        ),
      ),
    );

    const now = Date.now();
    const allPools: SpotAsset[] = [];
    const seenPoolKeys = new Set<string>();
    let providerName = "CoinGecko Onchain";
    let lastErrorReason: string | null = null;

    for (const outcome of settled) {
      if (outcome.status !== "fulfilled") continue;
      const res = outcome.value;
      if (!res.ok) {
        lastErrorReason = res.reason;
        continue;
      }
      providerName = res.providerName;
      const rows = Array.isArray(res.data.data) ? res.data.data : [];
      const includedMap = this.buildIncludedMap(res.data.included);

      let dexCount = 0;
      for (const row of rows) {
        const spot = this.normalizeSpotFromPool(
          network,
          networkSlug,
          row,
          includedMap,
          now,
          res.providerName,
        );
        if (!spot || !spot.primaryPoolAddress) continue;
        const poolKey =
          network === "solana"
            ? spot.primaryPoolAddress
            : spot.primaryPoolAddress.toLowerCase();
        if (seenPoolKeys.has(poolKey)) continue;
        seenPoolKeys.add(poolKey);
        allPools.push(spot);
        dexCount += 1;
        if (dexCount >= limitPerDex) break;
      }
    }

    if (allPools.length === 0) {
      return unavailable(
        lastErrorReason ?? `No ${network} multi-DEX pools discovered.`,
        providerName,
      );
    }

    return {
      status: "live",
      data: allPools,
      providerName,
      unavailableReason: null,
      cached: false,
      fetchedAt: now,
    };
  }

  /**
   * Batch-refreshes market metrics (price, verified market cap, 24h volume, liquidity,
   * 24h change) for up to 30 pool addresses in a single CoinGecko Onchain / GeckoTerminal request.
   */
  async refreshPoolsBatch(
    network: ChainNetworkId,
    poolAddresses: string[],
  ): Promise<MarketResult<SpotAsset[]>> {
    const networkSlug = SUPPORTED_ONCHAIN_NETWORKS[network];
    if (!networkSlug) {
      return unavailable(
        `CoinGecko Onchain does not support network: ${network}`,
      );
    }

    const deduped: string[] = [];
    const seen = new Set<string>();
    for (const raw of poolAddresses) {
      const normalized = normalizeProviderAddress(network, raw);
      if (!normalized) continue;
      const key = network === "solana" ? normalized : normalized.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(normalized);
      if (deduped.length >= MAX_POOLS_MULTI_BATCH_SIZE) break;
    }

    if (deduped.length === 0) {
      return unavailable("No valid pool addresses provided for batch refresh.");
    }

    const encodedAddresses = deduped.map((a) => encodeURIComponent(a)).join(",");
    const path = `/networks/${encodeURIComponent(networkSlug)}/pools/multi/${encodedAddresses}?include=base_token,quote_token,dex`;

    const res = await this.fetchOnchainWithFallback<OnchainResource[]>(
      path,
      (payload) => Array.isArray(payload.data),
    );
    if (!res.ok) {
      return unavailable(res.reason, res.providerName);
    }

    const rows = Array.isArray(res.data.data) ? res.data.data : [];
    const includedMap = this.buildIncludedMap(res.data.included);
    const now = Date.now();

    const assets: SpotAsset[] = [];
    for (const row of rows) {
      const spot = this.normalizeSpotFromPool(
        network,
        networkSlug,
        row,
        includedMap,
        now,
        res.providerName,
      );
      if (!spot) continue;
      assets.push(spot);
    }

    if (assets.length === 0) {
      return unavailable(
        `No pool metrics returned for ${network} batch refresh.`,
        res.providerName,
      );
    }

    return {
      status: "live",
      data: assets,
      providerName: res.providerName,
      unavailableReason: null,
      cached: false,
      fetchedAt: now,
    };
  }

  async getTokenMetadata(
    network: ChainNetworkId,
    address: string,
  ): Promise<MarketResult<SpotTokenMetadata>> {
    const networkSlug = SUPPORTED_ONCHAIN_NETWORKS[network];
    if (!networkSlug) {
      return unavailable(
        `CoinGecko Onchain does not support network: ${network}`,
      );
    }

    const res = await this.fetchOnchainWithFallback<OnchainResource>(
      `/networks/${encodeURIComponent(networkSlug)}/tokens/${encodeURIComponent(address.trim())}`,
      (payload) => Boolean(payload.data?.attributes),
    );

    if (!res.ok) {
      return unavailable(res.reason, res.providerName);
    }

    const attrs = res.data.data?.attributes;
    if (!attrs) {
      return unavailable(
        `Token metadata not found for ${address}.`,
        res.providerName,
      );
    }

    return {
      status: "live",
      data: {
        logoUrl: asString(attrs.image_url),
        coingeckoId: asString(attrs.coingecko_coin_id),
      },
      providerName: res.providerName,
      unavailableReason: null,
      cached: false,
      fetchedAt: Date.now(),
    };
  }

  async discoverPools(
    query: PoolDiscoveryQuery,
  ): Promise<MarketResult<DexPool[]>> {
    const networkSlug = SUPPORTED_ONCHAIN_NETWORKS[query.network];
    if (!networkSlug) {
      return unavailable(
        `CoinGecko Onchain does not support network: ${query.network}`,
      );
    }

    const limit = Math.max(1, Math.min(query.limit ?? 20, 40));
    const path = query.tokenAddress
      ? `/networks/${encodeURIComponent(networkSlug)}/tokens/${encodeURIComponent(query.tokenAddress.trim())}/pools?include=base_token,quote_token,dex&page=1`
      : query.dexId
        ? `/networks/${encodeURIComponent(networkSlug)}/dexes/${encodeURIComponent(query.dexId.trim())}/pools?include=base_token,quote_token,dex&page=1`
        : `/networks/${encodeURIComponent(networkSlug)}/pools?include=base_token,quote_token,dex&page=1`;

    const res = await this.fetchOnchainWithFallback<OnchainResource[]>(
      path,
      (payload) => Array.isArray(payload.data),
    );
    if (!res.ok) {
      return unavailable(res.reason, res.providerName);
    }

    const rows = Array.isArray(res.data.data) ? res.data.data : [];
    const includedMap = this.buildIncludedMap(res.data.included);

    const rawPools: DexPool[] = [];
    for (const row of rows) {
      const normalized = this.normalizePool(
        query.network,
        networkSlug,
        row,
        includedMap,
        res.providerName,
      );
      if (!normalized) continue;
      if (query.dexId && normalized.dexId !== query.dexId) continue;
      rawPools.push(normalized);
    }

    const ranked = rankPoolsForToken(rawPools, query.tokenAddress).slice(
      0,
      limit,
    );

    if (ranked.length === 0) {
      return unavailable(
        `No pools found on ${query.network}.`,
        res.providerName,
      );
    }

    return {
      status: "live",
      data: ranked,
      providerName: res.providerName,
      unavailableReason: null,
      cached: false,
      fetchedAt: Date.now(),
    };
  }

  async getHistoricalOhlc(
    query: HistoricalOhlcQuery,
  ): Promise<MarketResult<OhlcCandle[]>> {
    if (!this.supportsOhlcQuery(query)) {
      return unavailable(
        `CoinGecko Onchain OHLC does not support ${query.instrumentKind}:${query.networkOrVenue}`,
      );
    }

    const networkSlug =
      SUPPORTED_ONCHAIN_NETWORKS[query.networkOrVenue as ChainNetworkId]!;
    const spec = ONCHAIN_OHLCV_MAP[query.timeframe];
    if (!spec) {
      return unavailable(`Unsupported OHLCV timeframe: ${query.timeframe}`);
    }

    const path = `/networks/${encodeURIComponent(networkSlug)}/pools/${encodeURIComponent(query.assetOrPool.trim())}/ohlcv/${spec.path}?aggregate=${spec.aggregate}&limit=${spec.limit}`;
    const res = await this.fetchOnchainWithFallback<{
      attributes?: { ohlcv_list?: unknown[] };
    }>(path, (payload) => {
      const list = payload.data?.attributes?.ohlcv_list;
      return Array.isArray(list) && list.length > 0;
    });

    if (!res.ok) {
      return unavailable(res.reason, res.providerName);
    }

    const rawList = res.data.data?.attributes?.ohlcv_list;
    if (!Array.isArray(rawList) || rawList.length === 0) {
      return unavailable(
        `No OHLCV candles returned for pool ${query.assetOrPool}.`,
        res.providerName,
      );
    }

    const deduped = new Map<number, OhlcCandle>();
    for (const row of rawList) {
      if (!Array.isArray(row) || row.length < 5) continue;
      const time = parseFinite(row[0]);
      const open = parseFinite(row[1]);
      const high = parseFinite(row[2]);
      const low = parseFinite(row[3]);
      const close = parseFinite(row[4]);
      const volume = row.length >= 6 ? parseFinite(row[5]) : null;

      if (
        time !== null &&
        open !== null &&
        high !== null &&
        low !== null &&
        close !== null
      ) {
        const timeSec =
          time > 1e12 ? Math.floor(time / 1000) : Math.floor(time);
        deduped.set(timeSec, { time: timeSec, open, high, low, close, volume });
      }
    }

    const candles = Array.from(deduped.values()).sort((a, b) => a.time - b.time);
    if (candles.length === 0) {
      return unavailable(
        `No valid OHLCV candles parsed for pool ${query.assetOrPool}.`,
        res.providerName,
      );
    }

    return {
      status: "live",
      data: candles,
      providerName: res.providerName,
      unavailableReason: null,
      cached: false,
      fetchedAt: Date.now(),
    };
  }
}

export const coinGeckoOnchainAdapter = new CoinGeckoOnchainAdapter();
