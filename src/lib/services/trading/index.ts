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
  confirmAndReconcileSolanaTrade,
  extractWsolFeeDelta,
  markSolanaTradeFailed,
  reconcilePumpFunSolFeeFlow,
  reconcileSolanaFeeAccountFlow,
  verifyPumpFunExecutionInstruction,
} from "./fee-reconciliation";
export {
  checkTradeRateLimit,
  resetTradeRateLimitsForTests,
  type TradeRateLimitAction,
} from "./rate-limit";

import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { marketAsset } from "@/lib/db/schema";
import { buildSpotCanonicalId, normalizeDexId } from "@/lib/market-engine";
import { fetchJupiterTradeQuote, prepareJupiterTrade } from "./jupiter-execution";
import { fetchPumpFunTradeQuote, preparePumpFunTrade } from "./pumpfun-execution";
import type {
  PreparedSolanaTradeResult,
  PrepareTradeRequest,
  SolanaTradeQuoteResult,
  TradeQuoteRequest,
} from "./types";

async function resolveSolanaExecutionRoute(
  tokenMint: string,
): Promise<"jupiter" | "pumpfun" | "unsupported"> {
  try {
    const db = getDb();
    const canonicalId = buildSpotCanonicalId("solana", tokenMint);
    const row = await db.query?.marketAsset?.findFirst({
      where: eq(marketAsset.canonicalId, canonicalId),
    });
    if (!row) return "jupiter";
    if (row.graduated === false && row.origin !== "hafnir_instant_pool") {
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
  const route = await resolveSolanaExecutionRoute(input.tokenMint);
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
  const route = await resolveSolanaExecutionRoute(input.tokenMint);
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
