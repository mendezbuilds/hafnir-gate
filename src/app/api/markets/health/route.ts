import { NextResponse } from "next/server";
import { MARKET_ECOSYSTEMS } from "@/lib/market-engine/registry";

export interface ProviderHealthStatus {
  status: "live" | "unavailable";
  providerName: string | null;
  reason: string | null;
}

/**
 * Lightweight market provider health endpoint for GlobalNetworkProvider.
 * Reports ecosystem availability from the declarative registry without running
 * token discovery, pool fetching, trade-count aggregations, or catalog sync.
 */
export async function GET() {
  const robinhood: ProviderHealthStatus = MARKET_ECOSYSTEMS.robinhood.enabled
    ? { status: "live", providerName: "CoinGecko Onchain", reason: null }
    : {
        status: "unavailable",
        providerName: "CoinGecko Onchain",
        reason: "Robinhood Chain market feed is disabled.",
      };

  const solana: ProviderHealthStatus = MARKET_ECOSYSTEMS.solana.enabled
    ? { status: "live", providerName: "CoinGecko Onchain", reason: null }
    : {
        status: "unavailable",
        providerName: "CoinGecko Onchain",
        reason: "Solana market feed is disabled.",
      };

  const hyperliquid: ProviderHealthStatus = MARKET_ECOSYSTEMS.hyperliquid.enabled
    ? { status: "live", providerName: "Hyperliquid", reason: null }
    : {
        status: "unavailable",
        providerName: "Hyperliquid",
        reason: "Hyperliquid market feed is disabled.",
      };

  const allLive =
    robinhood.status === "live" &&
    solana.status === "live" &&
    hyperliquid.status === "live";

  return NextResponse.json(
    {
      providerStatus: {
        robinhood,
        solana,
        hyperliquid,
      },
      fetchedAt: Date.now(),
    },
    {
      headers: {
        "Cache-Control": allLive
          ? "public, s-maxage=30, stale-while-revalidate=60"
          : "no-store",
      },
    },
  );
}
