import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getTradingFeatureStatus } from "@/lib/services/trading";
import {
  checkRobinhoodStatusRateLimit,
  getRobinhoodTradingFeatureStatus,
} from "@/lib/services/trading-evm";

function sanitizeStatusReason(reason: string | null): string | null {
  if (!reason) return null;
  if (/https?:\/\/|rpc error|econnrefused|timeout|fetch failed/i.test(reason)) {
    return "Robinhood Chain RPC or fee router verification is currently unavailable.";
  }
  return reason;
}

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
    const status = await getTradingFeatureStatus();
    return NextResponse.json(status);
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
      reason: sanitizeStatusReason(status.reason),
    });
  }

  return NextResponse.json(
    { error: "Unsupported network. Expected 'solana' or 'robinhood'." },
    { status: 400 },
  );
}
