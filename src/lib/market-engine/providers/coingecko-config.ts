export type CoinGeckoPlan = "demo" | "pro";

export interface CoinGeckoConfig {
  plan: CoinGeckoPlan;
  apiKey: string | null;
  baseUrl: string;
  onchainBaseUrl: string;
  authHeaderName: "x-cg-demo-api-key" | "x-cg-pro-api-key";
}

export interface CoinGeckoCallStats {
  coingeckoCalls: number;
  geckoTerminalCalls: number;
  rateLimit429Count: number;
  failedCalls: number;
  retryCount: number;
  byEndpoint: Record<string, number>;
}

export interface CoinGeckoCallRecord {
  provider: "coingecko" | "geckoterminal";
  endpoint: string;
  status?: number;
  ok: boolean;
  isRetry?: boolean;
  reason?: string;
}

type CoinGeckoCallRecorder = (params: CoinGeckoCallRecord) => void;

const PAID_PLAN_VALUES = new Set(["pro", "basic", "analyst", "lite", "paid"]);

let activeCallRecorder: CoinGeckoCallRecorder | null = null;

/**
 * Registers a server-side call recorder (backed by AsyncLocalStorage in
 * `src/lib/services/coingecko-meter.ts`) without importing `node:async_hooks`
 * into modules reachable from browser bundles.
 */
export function setCoinGeckoCallRecorder(
  recorder: CoinGeckoCallRecorder | null,
): void {
  activeCallRecorder = recorder;
}

/**
 * Resolves CoinGecko API host, header, and plan from environment variables.
 * - `COINGECKO_API_PLAN` unset or `"demo"` -> `api.coingecko.com` + `x-cg-demo-api-key`
 * - `COINGECKO_API_PLAN` in `{"pro", "basic", "analyst", "lite", "paid"}` -> `pro-api.coingecko.com` + `x-cg-pro-api-key`
 * Never logs or exposes `COINGECKO_API_KEY`.
 */
export function resolveCoinGeckoConfig(
  rawEnv: NodeJS.ProcessEnv = process.env,
): CoinGeckoConfig {
  const apiKey = rawEnv.COINGECKO_API_KEY?.trim() || null;
  const planRaw = rawEnv.COINGECKO_API_PLAN?.trim().toLowerCase() ?? "demo";
  const plan: CoinGeckoPlan = PAID_PLAN_VALUES.has(planRaw) ? "pro" : "demo";

  const baseUrl =
    plan === "pro"
      ? "https://pro-api.coingecko.com/api/v3"
      : "https://api.coingecko.com/api/v3";

  return {
    plan,
    apiKey,
    baseUrl,
    onchainBaseUrl: `${baseUrl}/onchain`,
    authHeaderName:
      plan === "pro" ? "x-cg-pro-api-key" : "x-cg-demo-api-key",
  };
}

export function createEmptyCoinGeckoCallStats(): CoinGeckoCallStats {
  return {
    coingeckoCalls: 0,
    geckoTerminalCalls: 0,
    rateLimit429Count: 0,
    failedCalls: 0,
    retryCount: 0,
    byEndpoint: {},
  };
}

export function sanitizeCoinGeckoEndpoint(rawPath: string): string {
  const pathOnly = rawPath.split("?")[0] ?? rawPath;
  return pathOnly
    .replace(/\/pools\/multi\/[^/]+/, "/pools/multi/:batch")
    .replace(/\/tokens\/[^/]+/, "/tokens/:addr")
    .replace(/\/coins\/[^/]+\//, "/coins/:id/");
}

export function recordCoinGeckoCall(params: CoinGeckoCallRecord): void {
  if (activeCallRecorder) {
    activeCallRecorder(params);
  }

  if (params.status === 429) {
    console.warn(
      JSON.stringify({
        event: "coingecko_rate_limited",
        provider: params.provider,
        endpoint: sanitizeCoinGeckoEndpoint(params.endpoint),
        status: 429,
        isRetry: Boolean(params.isRetry),
      }),
    );
  }
}

/**
 * Returns cooldowns tuned to the configured CoinGecko plan so Demo stays
 * safely under 10,000 calls/month even when visitors browse `/trenches`.
 */
export function getMarketSyncCooldowns(rawEnv: NodeJS.ProcessEnv = process.env): {
  syncCooldownMs: number;
  multiDexDiscoveryCooldownMs: number;
} {
  const { plan } = resolveCoinGeckoConfig(rawEnv);
  if (plan === "pro") {
    return {
      syncCooldownMs: 4 * 60_000, // 4 min
      multiDexDiscoveryCooldownMs: 30 * 60_000, // 30 min
    };
  }
  // Free Demo plan: hourly background cadence + 3h multi-DEX rotation keeps total < 10,000/mo.
  return {
    syncCooldownMs: 55 * 60_000, // 55 min
    multiDexDiscoveryCooldownMs: 3 * 60 * 60_000, // 3 hours
  };
}

/**
 * Conservative monthly CoinGecko API budget estimate for an hourly schedule
 * (744 runs in a 31-day month).
 * - Demo plan limit: 10,000 calls/month (3h multi-DEX rotation, capped visitor calls).
 * - Basic/Pro plan limit: 100,000 calls/month (30m multi-DEX rotation).
 */
export function estimateMonthlyCoinGeckoCalls(params?: {
  plan?: CoinGeckoPlan;
  cronCallsPerRun?: number;
  multiDexCallsPerWindow?: number;
  solUsdCallsPerRun?: number;
  estimatedVisitorCallsPerMonth?: number;
}): {
  plan: CoinGeckoPlan;
  runsPerMonth: number;
  cronCoreCallsPerMonth: number;
  multiDexCallsPerMonth: number;
  solUsdCallsPerMonth: number;
  visitorCallsPerMonth: number;
  totalEstimatedMonthlyCalls: number;
  budgetLimit: number;
  withinBudget: boolean;
} {
  const plan = params?.plan ?? resolveCoinGeckoConfig().plan;
  const runsPerMonth = 24 * 31; // 744 hourly runs in a 31-day month
  const multiDexWindowsPerMonth =
    plan === "pro" ? 2 * 24 * 31 : Math.floor((24 * 31) / 3); // 1,488 (30m) vs 248 (3h)
  const cronCoreCallsPerMonth = (params?.cronCallsPerRun ?? 4) * runsPerMonth;
  const multiDexCallsPerMonth =
    (params?.multiDexCallsPerWindow ?? 5) * multiDexWindowsPerMonth;
  const solUsdCallsPerMonth = (params?.solUsdCallsPerRun ?? 1) * runsPerMonth;
  const defaultVisitorEstimate = plan === "pro" ? 15_000 : 3_500;
  const visitorCallsPerMonth =
    params?.estimatedVisitorCallsPerMonth ?? defaultVisitorEstimate;
  const totalEstimatedMonthlyCalls =
    cronCoreCallsPerMonth +
    multiDexCallsPerMonth +
    solUsdCallsPerMonth +
    visitorCallsPerMonth;
  const budgetLimit = plan === "pro" ? 100_000 : 10_000;

  return {
    plan,
    runsPerMonth,
    cronCoreCallsPerMonth,
    multiDexCallsPerMonth,
    solUsdCallsPerMonth,
    visitorCallsPerMonth,
    totalEstimatedMonthlyCalls,
    budgetLimit,
    withinBudget: totalEstimatedMonthlyCalls < budgetLimit,
  };
}
