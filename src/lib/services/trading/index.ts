export * from "./types";
export {
  getJupiterSwapBaseUrl,
  getSolanaTradingRpcUrl,
  getTradingFeatureStatus,
  isSolanaTradingEnabled,
  resolveHafnirFeeConfig,
  verifyFeeAccountOnChain,
} from "./config";
export {
  computeMessageSha256,
  extractRawMessageBytesFromTransactionBytes,
  fetchJupiterTradeQuote,
  JUPITER_V6_PROGRAM_ID,
  prepareJupiterTrade,
  stripRawQuote,
  verifyPreparedSwapTransaction,
  verifySolanaGraduationEligibility,
} from "./jupiter-execution";
export {
  buildPumpFunBuyInstruction,
  buildPumpFunSellInstruction,
  computePumpFunBuyQuote,
  computePumpFunSellQuote,
  fetchPumpFunTradeQuote,
  preparePumpFunTrade,
  PUMP_FUN_EVENT_AUTHORITY_PDA,
  PUMP_FUN_GLOBAL_PDA,
  PUMP_FUN_PROGRAM_ID,
  resetPumpFunGlobalCacheForTests,
} from "./pumpfun-execution";
export {
  fetchMeteoraDbcPoolContext,
  fetchMeteoraDbcTradeQuote,
  prepareMeteoraDbcTrade,
} from "./meteora-dbc-execution";
export {
  fetchMeteoraDammV2PoolContext,
  fetchMeteoraDammV2TradeQuote,
  prepareMeteoraDammV2Trade,
} from "./meteora-damm-v2-execution";
export {
  confirmAndReconcileSolanaTrade,
  extractMeteoraDbcNotional,
  extractWsolFeeDelta,
  markSolanaTradeFailed,
  reconcilePumpFunSolFeeFlow,
  reconcileSolanaFeeAccountFlow,
  verifyMeteoraDbcExecutionInstruction,
  verifyPumpFunExecutionInstruction,
} from "./fee-reconciliation";
export {
  checkTradeRateLimit,
  resetTradeRateLimitsForTests,
  type TradeRateLimitAction,
} from "./rate-limit";

import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { marketAsset, nativeTokenLaunch } from "@/lib/db/schema";
import { buildSpotCanonicalId, normalizeDexId } from "@/lib/market-engine";
import { fetchJupiterTradeQuote, prepareJupiterTrade } from "./jupiter-execution";
import {
  fetchMeteoraDammV2TradeQuote,
  prepareMeteoraDammV2Trade,
} from "./meteora-damm-v2-execution";
import {
  fetchMeteoraDbcTradeQuote,
  prepareMeteoraDbcTrade,
} from "./meteora-dbc-execution";
import { fetchPumpFunTradeQuote, preparePumpFunTrade } from "./pumpfun-execution";
import type {
  PreparedSolanaTradeResult,
  PrepareTradeRequest,
  SolanaTradeQuoteResult,
  TradeQuoteRequest,
} from "./types";

export async function resolveSolanaExecutionRoute(
  tokenMint: string,
  network: "solana" | "solana-devnet" = "solana",
): Promise<"jupiter" | "pumpfun" | "meteora_dbc" | "meteora_damm_v2" | "unsupported"> {
  if (network === "solana-devnet") {
    try {
      const db = getDb();
      const launch = await db.query?.nativeTokenLaunch?.findFirst?.({
        where: and(
          eq(nativeTokenLaunch.network, "solana-devnet"),
          eq(nativeTokenLaunch.tokenMintAddress, tokenMint),
          inArray(nativeTokenLaunch.launchStatus, ["confirmed", "graduated"]),
        ),
        columns: { graduated: true },
      });
      if (launch?.graduated === true) {
        return "meteora_damm_v2";
      }
    } catch {
      // Fall back to DBC when launch lookup is unavailable
    }
    return "meteora_dbc";
  }
  try {
    const db = getDb();
    const canonicalId = buildSpotCanonicalId("solana", tokenMint);
    const row = await db.query?.marketAsset?.findFirst({
      where: eq(marketAsset.canonicalId, canonicalId),
    });
    if (!row) return "jupiter";
    if (row.graduated === false && row.origin !== "hafnir_instant_pool") {
      if (row.origin === "hafnir_bonding") {
        return "meteora_dbc";
      }
      const normDex = normalizeDexId(row.launchPlatform);
      if (
        row.origin === "pumpfun" ||
        normDex.includes("pumpfun") ||
        normDex.includes("pump-fun")
      ) {
        return "pumpfun";
      }
      return "unsupported";
    }
    return "jupiter";
  } catch {
    return "jupiter";
  }
}

export async function fetchSolanaTradeQuote(
  input: TradeQuoteRequest,
): Promise<
  { ok: true; data: SolanaTradeQuoteResult } | { ok: false; error: string }
> {
  const route = await resolveSolanaExecutionRoute(
    input.tokenMint,
    input.network ?? "solana",
  );
  if (route === "meteora_damm_v2") {
    return fetchMeteoraDammV2TradeQuote(input);
  }
  if (route === "meteora_dbc") {
    return fetchMeteoraDbcTradeQuote(input);
  }
  if (route === "pumpfun") {
    return fetchPumpFunTradeQuote(input);
  }
  if (route === "unsupported") {
    return {
      ok: false,
      error: "Bonding-curve execution is unsupported for this launchpad venue.",
    };
  }
  return fetchJupiterTradeQuote(input);
}

export async function prepareSolanaTrade(
  userId: string,
  input: PrepareTradeRequest,
): Promise<
  { ok: true; data: PreparedSolanaTradeResult } | { ok: false; error: string }
> {
  const route = await resolveSolanaExecutionRoute(
    input.tokenMint,
    input.network ?? "solana",
  );
  if (route === "meteora_damm_v2") {
    return prepareMeteoraDammV2Trade(userId, input);
  }
  if (route === "meteora_dbc") {
    return prepareMeteoraDbcTrade(userId, input);
  }
  if (route === "pumpfun") {
    return preparePumpFunTrade(userId, input);
  }
  if (route === "unsupported") {
    return {
      ok: false,
      error: "Bonding-curve execution is unsupported for this launchpad venue.",
    };
  }
  return prepareJupiterTrade(userId, input);
}
