import { NextResponse } from "next/server";
import { validateNetworkEnvironment } from "@/lib/env";
import { MARKET_ECOSYSTEMS } from "@/lib/market-engine/registry";
import type { NetworkId } from "@/lib/networks/registry";

export interface ProviderHealthStatus {
  status: "live" | "unavailable";
  providerName: string | null;
  reason: string | null;
}

export interface NetworkConfigDiagnostic {
  enabled: boolean;
  ok: boolean;
  issueCount: number;
}

/**
 * Lightweight market provider health endpoint for GlobalNetworkProvider.
 * Reports ecosystem availability from the declarative registry plus non-secret
 * per-network env configuration diagnostics (never exposes URLs, values, or secrets).
 */
export async function GET() {
  const envCheck = validateNetworkEnvironment();
  const networkConfig: Record<NetworkId, NetworkConfigDiagnostic> = {
    solana: {
      enabled: envCheck.networks.solana.enabled,
      ok: envCheck.networks.solana.ok,
      issueCount: envCheck.networks.solana.errors.length,
    },
    "solana-devnet": {
      enabled: envCheck.networks["solana-devnet"].enabled,
      ok: envCheck.networks["solana-devnet"].ok,
      issueCount: envCheck.networks["solana-devnet"].errors.length,
    },
    robinhood: {
      enabled: envCheck.networks.robinhood.enabled,
      ok: envCheck.networks.robinhood.ok,
      issueCount: envCheck.networks.robinhood.errors.length,
    },
    "robinhood-testnet": {
      enabled: envCheck.networks["robinhood-testnet"].enabled,
      ok: envCheck.networks["robinhood-testnet"].ok,
      issueCount: envCheck.networks["robinhood-testnet"].errors.length,
    },
  };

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
    hyperliquid.status === "live" &&
    envCheck.ok;

  return NextResponse.json(
    {
      providerStatus: {
        robinhood,
        solana,
        hyperliquid,
      },
      networkConfig: {
        ok: envCheck.ok,
        networks: networkConfig,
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
