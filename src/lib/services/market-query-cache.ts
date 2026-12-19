interface CacheEntry<T> {
  value: T;
  expiresAtMs: number;
}

const DEFAULT_MAX_ENTRIES = 250;

const responseCache = new Map<string, CacheEntry<unknown>>();
const inFlightRequests = new Map<string, Promise<unknown>>();

function pruneExpired(nowMs: number) {
  if (responseCache.size <= DEFAULT_MAX_ENTRIES) return;
  for (const [k, entry] of responseCache.entries()) {
    if (entry.expiresAtMs <= nowMs) {
      responseCache.delete(k);
    }
  }
  while (responseCache.size > DEFAULT_MAX_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey === undefined) break;
    responseCache.delete(oldestKey);
  }
}

/**
 * Coalesces concurrent identical requests (singleflight) and caches the
 * resolved result for `ttlMs` in warm server memory to prevent redundant
 * Neon database queries during high-frequency polling.
 */
export async function cachedMarketQuery<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
  options?: { bypassInTest?: boolean },
): Promise<T> {
  if (options?.bypassInTest !== false && process.env.VITEST) {
    return loader();
  }

  const nowMs = Date.now();
  if (ttlMs > 0) {
    const cached = responseCache.get(key);
    if (cached && cached.expiresAtMs > nowMs) {
      return cached.value as T;
    }
  }

  const existingInFlight = inFlightRequests.get(key);
  if (existingInFlight) {
    return existingInFlight as Promise<T>;
  }

  const promise = (async () => {
    try {
      const value = await loader();
      if (ttlMs > 0) {
        responseCache.set(key, {
          value,
          expiresAtMs: Date.now() + ttlMs,
        });
        pruneExpired(Date.now());
      }
      return value;
    } finally {
      inFlightRequests.delete(key);
    }
  })();

  inFlightRequests.set(key, promise);
  return promise;
}

export function invalidateMarketQueryCache(prefix?: string): void {
  if (!prefix) {
    responseCache.clear();
    return;
  }
  for (const key of responseCache.keys()) {
    if (key.startsWith(prefix)) {
      responseCache.delete(key);
    }
  }
}

export function getMarketQueryCacheStats(): {
  entries: number;
  inFlight: number;
} {
  return {
    entries: responseCache.size,
    inFlight: inFlightRequests.size,
  };
}
