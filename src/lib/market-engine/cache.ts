import type { MarketResult } from "./types";
import { normalizeAssetAddressForNetwork } from "@/lib/networks/registry";

export const DEFAULT_CACHE_TTL_MS = 60_000;
export const DEFAULT_ERROR_COOLDOWN_MS = 15_000;

export interface MarketCacheKeyParts {
  network: string;
  asset: string;
  provider: string;
  timeframe?: string | null;
  scope?: string | null;
}

export interface CacheEntry<T> {
  result: MarketResult<T>;
  expiresAt: number;
}

export interface CacheExecutionOptions {
  ttlMs?: number;
  errorCooldownMs?: number;
  now?: () => number;
}

/**
 * Builds deterministic cache keys across network, asset, provider, and timeframe dimensions.
 * Normalizes EVM addresses to lowercase while preserving Solana base58 case sensitivity.
 */
export function buildMarketCacheKey(parts: MarketCacheKeyParts): string {
  const network = parts.network.trim().toLowerCase();
  const asset = normalizeAssetAddressForNetwork(network, parts.asset);
  const provider = parts.provider.trim().toLowerCase();
  const timeframe = parts.timeframe?.trim() ?? "-";
  const scope = parts.scope?.trim().toLowerCase() ?? "-";
  return `${provider}:${network}:${asset}:${timeframe}:${scope}`;
}

/**
 * Shared TTL cache with in-flight request deduplication and error cooldown.
 * Prevents duplicate upstream requests under concurrent load and preserves explicit unavailable states.
 */
export class MarketEngineCache {
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private readonly inFlight = new Map<string, Promise<MarketResult<unknown>>>();
  private readonly defaultTtlMs: number;
  private readonly defaultErrorCooldownMs: number;
  private readonly now: () => number;

  constructor(options?: CacheExecutionOptions) {
    this.defaultTtlMs = options?.ttlMs ?? DEFAULT_CACHE_TTL_MS;
    this.defaultErrorCooldownMs =
      options?.errorCooldownMs ?? DEFAULT_ERROR_COOLDOWN_MS;
    this.now = options?.now ?? (() => Date.now());
  }

  getSize(): number {
    return this.store.size;
  }

  getInFlightCount(): number {
    return this.inFlight.size;
  }

  clear(): void {
    this.store.clear();
    this.inFlight.clear();
  }

  delete(key: string): void {
    this.store.delete(key);
    this.inFlight.delete(key);
  }

  async getOrLoad<T>(
    key: string,
    loader: () => Promise<MarketResult<T>>,
    options?: Omit<CacheExecutionOptions, "now">,
  ): Promise<MarketResult<T>> {
    const currentTime = this.now();
    const existing = this.store.get(key) as CacheEntry<T> | undefined;

    if (existing && currentTime < existing.expiresAt) {
      return {
        ...existing.result,
        cached: true,
      };
    }

    const pending = this.inFlight.get(key) as
      | Promise<MarketResult<T>>
      | undefined;
    if (pending) {
      const shared = await pending;
      return {
        ...shared,
        cached: true,
      };
    }

    const ttlMs = options?.ttlMs ?? this.defaultTtlMs;
    const errorCooldownMs =
      options?.errorCooldownMs ?? this.defaultErrorCooldownMs;

    const task = loader()
      .then((result): MarketResult<T> => {
        const completedAt = this.now();
        const normalized: MarketResult<T> = {
          ...result,
          cached: false,
          fetchedAt: result.fetchedAt || completedAt,
        };
        const duration =
          normalized.status === "live" ? ttlMs : errorCooldownMs;

        this.store.set(key, {
          result: normalized,
          expiresAt: completedAt + duration,
        });

        return normalized;
      })
      .catch((error: unknown): MarketResult<T> => {
        const completedAt = this.now();
        const reason =
          error instanceof Error
            ? error.message
            : "Market data provider request failed.";
        const fallback: MarketResult<T> = {
          status: "unavailable",
          data: null,
          providerName: null,
          unavailableReason: reason,
          cached: false,
          fetchedAt: completedAt,
        };

        this.store.set(key, {
          result: fallback,
          expiresAt: completedAt + errorCooldownMs,
        });

        return fallback;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });

    this.inFlight.set(key, task as Promise<MarketResult<unknown>>);
    return task;
  }
}

export const sharedMarketCache = new MarketEngineCache();
