import { AsyncLocalStorage } from "node:async_hooks";
import {
  createEmptyCoinGeckoCallStats,
  sanitizeCoinGeckoEndpoint,
  setCoinGeckoCallRecorder,
  type CoinGeckoCallStats,
} from "@/lib/market-engine/providers/coingecko-config";

const meterStorage = new AsyncLocalStorage<CoinGeckoCallStats>();

// Wire the server-only AsyncLocalStorage meter into the browser-safe config module.
setCoinGeckoCallRecorder((params) => {
  const meter = meterStorage.getStore();
  if (!meter) return;

  const label = `${params.provider}:${sanitizeCoinGeckoEndpoint(params.endpoint)}`;
  if (params.provider === "coingecko") {
    meter.coingeckoCalls += 1;
  } else {
    meter.geckoTerminalCalls += 1;
  }
  if (params.isRetry) {
    meter.retryCount += 1;
  }
  if (!params.ok) {
    meter.failedCalls += 1;
  }
  if (params.status === 429) {
    meter.rateLimit429Count += 1;
  }
  meter.byEndpoint[label] = (meter.byEndpoint[label] ?? 0) + 1;
});

/**
 * Runs an async operation inside an isolated CoinGecko call meter so concurrent
 * sync runs and visitor requests never mix API counts.
 */
export async function runWithCoinGeckoMeter<T>(
  fn: (stats: CoinGeckoCallStats) => Promise<T>,
): Promise<{ result: T; stats: CoinGeckoCallStats }> {
  const stats = createEmptyCoinGeckoCallStats();
  const result = await meterStorage.run(stats, () => fn(stats));
  return { result, stats };
}
