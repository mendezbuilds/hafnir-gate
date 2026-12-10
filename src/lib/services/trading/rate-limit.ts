import {
  checkDistributedRateLimit,
  type DistributedRateLimitResult,
  type RateLimitExecutor,
  resetDistributedRateLimitsForTests,
} from "@/lib/services/rate-limit/distributed";

export type TradeRateLimitAction = "quote" | "prepare" | "confirm" | "fail";

const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW: Record<TradeRateLimitAction, number> = {
  quote: 30,
  prepare: 12,
  confirm: 20,
  fail: 20,
};

export function resetTradeRateLimitsForTests(): void {
  resetDistributedRateLimitsForTests();
}

/**
 * Per-user distributed PostgreSQL rate limiter for trading endpoints.
 * Fails closed if the shared database store is unavailable.
 */
export async function checkTradeRateLimit(
  userId: string,
  action: TradeRateLimitAction,
  options?: { dbOverride?: RateLimitExecutor; nowMs?: number; allowTestFallback?: boolean },
): Promise<DistributedRateLimitResult> {
  return checkDistributedRateLimit({
    scope: `trade:${action}`,
    identifier: userId,
    maxRequests: MAX_REQUESTS_PER_WINDOW[action],
    windowMs: WINDOW_MS,
    nowMs: options?.nowMs,
    dbOverride: options?.dbOverride,
    allowTestFallback: options?.allowTestFallback,
  });
}
