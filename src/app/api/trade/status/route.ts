import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { checkDistributedRateLimit } from "@/lib/services/rate-limit/distributed";
import { getTradingFeatureStatus } from "@/lib/services/trading";
import { sanitizeTradeApiError } from "@/lib/services/trading/error-sanitizer";
import {
  checkRobinhoodStatusRateLimit,
  getRobinhoodTradingFeatureStatus,
} from "@/lib/services/trading-evm";

const SOLANA_STATUS_RATE_LIMIT_WINDOW_MS = 60_000;
const SOLANA_STATUS_RATE_LIMIT_MAX_REQUESTS = 60;

function getStatusClientKey(request?: NextRequest): string {
  const fwd = request?.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const realIp = request?.headers.get("x-real-ip")?.trim();
  return fwd || realIp || "anonymous";
}

export async function GET(request?: NextRequest) {
  const network =
    request?.nextUrl?.searchParams.get("network")?.trim().toLowerCase() ??
    "solana";

  if (network === "solana") {
    const rl = await checkDistributedRateLimit({
      scope: "sol_status",
      identifier: getStatusClientKey(request),
      maxRequests: SOLANA_STATUS_RATE_LIMIT_MAX_REQUESTS,
      windowMs: SOLANA_STATUS_RATE_LIMIT_WINDOW_MS,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        {
          error: rl.unavailable
            ? "Rate limiter unavailable. Please try again shortly."
            : "Status check rate limit exceeded. Try again shortly.",
        },
        {
          status: rl.unavailable ? 503 : 429,
          headers: { "Retry-After": String(rl.retryAfterSec) },
        },
      );
    }

    const status = await getTradingFeatureStatus();
    return NextResponse.json({
      enabled: status.enabled,
      network: status.network,
      feeBps: status.feeBps,
      feeConfigured: status.feeConfigured,
      reason: status.reason
        ? sanitizeTradeApiError(
            status.reason,
            "Solana trading status verification is currently unavailable.",
          )
        : null,
    });
  }

  if (network === "robinhood") {
    const rl = await checkRobinhoodStatusRateLimit(getStatusClientKey(request));
    if (!rl.allowed) {
      return NextResponse.json(
        {
          error: rl.unavailable
            ? "Rate limiter unavailable. Please try again shortly."
            : "Status check rate limit exceeded. Try again shortly.",
        },
        {
          status: rl.unavailable ? 503 : 429,
          headers: { "Retry-After": String(rl.retryAfterSec) },
        },
      );
    }

    const status = await getRobinhoodTradingFeatureStatus();
    return NextResponse.json({
      enabled: status.enabled,
      network: status.network,
      chainId: status.chainId,
      feeBps: status.feeBps,
      feeConfigured: status.feeConfigured,
      feeRouterAddress: status.feeRouterAddress,
      reason: status.reason
        ? sanitizeTradeApiError(
            status.reason,
            "Robinhood Chain RPC or fee router verification is currently unavailable.",
          )
        : null,
    });
  }

  return NextResponse.json(
    { error: "Unsupported network. Expected 'solana' or 'robinhood'." },
    { status: 400 },
  );
}
