import { PublicKey } from "@solana/web3.js";
import {
  buildMarketCacheKey,
  MarketEngineCache,
  type MarketResult,
} from "@/lib/market-engine";
import type { CatalogNetwork } from "@/lib/services/market-catalog";
import { fetchRobinhoodTradeQuote } from "@/lib/services/trading-evm/quoter";
import type {
  QuoteSizeEvaluation,
  QuoteVerificationResult,
} from "./types";

const WSOL_MINT = "So11111111111111111111111111111111111111112";
const JUPITER_LITE_QUOTE_URL = "https://lite-api.jup.ag/swap/v1/quote";
const JUPITER_PRO_QUOTE_URL = "https://api.jup.ag/swap/v1/quote";
const QUOTE_TIMEOUT_MS = 6_000;

const quoteCache = new MarketEngineCache({
  ttlMs: 45_000,
  errorCooldownMs: 15_000,
});

export function resetQuoteCacheForTests(): void {
  quoteCache.clear();
}

export function getConfiguredQuoteTestSizesSol(): number[] {
  const raw = process.env.JUPITER_QUOTE_TEST_SIZES_SOL?.trim();
  if (!raw) return [0.05, 0.5, 2];
  const parsed = raw
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0 && n <= 100);
  return parsed.length > 0 ? parsed.slice(0, 4) : [0.05, 0.5, 2];
}

interface JupiterQuoteApiPayload {
  outAmount?: string;
  priceImpactPct?: string;
  platformFee?: { feeBps?: number } | null;
  routePlan?: Array<{
    swapInfo?: { label?: string };
  }>;
  error?: string;
  errorCode?: string;
}

async function fetchSingleJupiterQuote(
  outputMint: string,
  inputSol: number,
): Promise<QuoteSizeEvaluation> {
  const lamports = Math.round(inputSol * 1_000_000_000).toString();
  const apiKey = process.env.JUPITER_API_KEY?.trim();
  const baseUrl = apiKey ? JUPITER_PRO_QUOTE_URL : JUPITER_LITE_QUOTE_URL;

  const url = `${baseUrl}?inputMint=${WSOL_MINT}&outputMint=${encodeURIComponent(outputMint)}&amount=${lamports}&slippageBps=100`;
  const headers: Record<string, string> = { accept: "application/json" };
  if (apiKey) headers["x-api-key"] = apiKey;

  const attemptOnce = async (): Promise<
    | { ok: true; data: JupiterQuoteApiPayload }
    | { ok: false; transient: boolean; status?: number; reason: string }
  > => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), QUOTE_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        headers,
        signal: controller.signal,
        cache: "no-store",
      });
      const text = await res.text();
      if (!res.ok) {
        let parsedErr: JupiterQuoteApiPayload | null = null;
        try {
          parsedErr = JSON.parse(text) as JupiterQuoteApiPayload;
        } catch {
          // non-json error
        }
        const isNoRoute =
          res.status === 400 &&
          (parsedErr?.errorCode === "COULD_NOT_FIND_ANY_ROUTE" ||
            parsedErr?.error?.toLowerCase().includes("route") ||
            text.toLowerCase().includes("no route"));
        return {
          ok: false,
          status: res.status,
          transient: res.status >= 500 && res.status < 600,
          reason: isNoRoute
            ? "No swap route found"
            : res.status === 429
              ? "Jupiter rate limit exceeded (HTTP 429)"
              : `Jupiter quote HTTP ${res.status}`,
        };
      }
      return { ok: true, data: JSON.parse(text) as JupiterQuoteApiPayload };
    } catch {
      return {
        ok: false,
        transient: true,
        reason: "Jupiter quote request timed out or failed.",
      };
    } finally {
      clearTimeout(timeout);
    }
  };

  let attempt = await attemptOnce();
  if (!attempt.ok && attempt.transient) {
    await new Promise((r) => setTimeout(r, 300));
    attempt = await attemptOnce();
  }

  if (!attempt.ok) {
    const isNoRoute =
      attempt.status === 400 &&
      attempt.reason.toLowerCase().includes("route");
    return {
      inputSol,
      inputAmountLamports: lamports,
      status: isNoRoute ? "no_route" : "unavailable",
      outAmount: null,
      priceImpactPct: null,
      routeLabels: [],
      platformFeeBps: null,
      reason: attempt.reason,
    };
  }

  const d = attempt.data;
  const impact = d.priceImpactPct !== undefined ? Number(d.priceImpactPct) : null;
  const labels = Array.isArray(d.routePlan)
    ? Array.from(
        new Set(
          d.routePlan
            .map((r) => r.swapInfo?.label)
            .filter((s): s is string => Boolean(s)),
        ),
      )
    : [];

  return {
    inputSol,
    inputAmountLamports: lamports,
    status: "available",
    outAmount: d.outAmount ?? null,
    priceImpactPct:
      impact !== null && Number.isFinite(impact) ? impact * 100 : null,
    routeLabels: labels,
    platformFeeBps: d.platformFee?.feeBps ?? null,
    reason: null,
  };
}

/**
 * Verifies Solana swap route availability across configurable SOL trade sizes via Jupiter Quote v1.
 * Read-only quote verification only — never builds or submits swap transactions.
 */
export async function verifyQuoteRoutes(
  network: CatalogNetwork,
  tokenAddress: string,
): Promise<QuoteVerificationResult> {
  const now = Date.now();
  if (network === "robinhood") {
    try {
      const evmQuote = await fetchRobinhoodTradeQuote({
        network: "robinhood",
        tokenAddress: tokenAddress as `0x${string}`,
        direction: "buy",
        amountBaseUnits: "1000000000000000",
        slippageBps: 100,
      });
      if (!evmQuote.ok) {
        const isNoRoute = /no .*pool|not deployed|liquidity/i.test(
          evmQuote.error,
        );
        return {
          network,
          status: isNoRoute ? "no_route" : "unavailable",
          provider: "Uniswap v3 QuoterV2",
          quotesBySize: [],
          bestPriceImpactPct: null,
          routeLabels: [],
          reason: evmQuote.error,
          cached: false,
          verifiedAt: now,
        };
      }
      const routeLabel = `Uniswap v3 (${evmQuote.data.feeTier / 10000}%)`;
      return {
        network,
        status: "available",
        provider: "Uniswap v3 QuoterV2",
        quotesBySize: [],
        bestPriceImpactPct: evmQuote.data.priceImpactPct,
        routeLabels: [routeLabel],
        reason: null,
        cached: false,
        verifiedAt: now,
      };
    } catch (err) {
      return {
        network,
        status: "unavailable",
        provider: "Uniswap v3 QuoterV2",
        quotesBySize: [],
        bestPriceImpactPct: null,
        routeLabels: [],
        reason:
          err instanceof Error
            ? err.message
            : "Robinhood Chain QuoterV2 unavailable",
        cached: false,
        verifiedAt: now,
      };
    }
  }

  try {
    new PublicKey(tokenAddress.trim());
  } catch {
    return {
      network: "solana",
      status: "unavailable",
      provider: "Jupiter v1",
      quotesBySize: [],
      bestPriceImpactPct: null,
      routeLabels: [],
      reason: "Invalid Solana output mint address.",
      cached: false,
      verifiedAt: now,
    };
  }

  if (tokenAddress.trim() === WSOL_MINT) {
    return {
      network: "solana",
      status: "available",
      provider: "Native SOL",
      quotesBySize: [],
      bestPriceImpactPct: 0,
      routeLabels: ["Wrapped SOL"],
      reason: null,
      cached: false,
      verifiedAt: now,
    };
  }

  const key = buildMarketCacheKey({
    network: "solana",
    asset: tokenAddress.trim(),
    provider: "jupiter-quote",
    scope: "multi-size",
  });

  const cachedRes = await quoteCache.getOrLoad<QuoteVerificationResult>(
    key,
    async (): Promise<MarketResult<QuoteVerificationResult>> => {
      const sizes = getConfiguredQuoteTestSizesSol();
      const quotes = await Promise.all(
        sizes.map((s) => fetchSingleJupiterQuote(tokenAddress.trim(), s)),
      );

      const availableQuotes = quotes.filter((q) => q.status === "available");
      const anyNoRoute = quotes.some((q) => q.status === "no_route");

      const status: QuoteVerificationResult["status"] =
        availableQuotes.length > 0
          ? "available"
          : anyNoRoute
            ? "no_route"
            : "unavailable";

      const routeLabels = Array.from(
        new Set(availableQuotes.flatMap((q) => q.routeLabels)),
      );
      const bestImpact =
        availableQuotes[0]?.priceImpactPct ?? null;

      const payload: QuoteVerificationResult = {
        network: "solana",
        status,
        provider: process.env.JUPITER_API_KEY?.trim()
          ? "Jupiter Swap v1"
          : "Jupiter Lite v1",
        quotesBySize: quotes,
        bestPriceImpactPct: bestImpact,
        routeLabels,
        reason:
          status === "available"
            ? null
            : quotes.find((q) => q.reason)?.reason ??
              "No Jupiter swap route available.",
        cached: false,
        verifiedAt: Date.now(),
      };

      return {
        status: status === "unavailable" ? "unavailable" : "live",
        data: payload,
        providerName: payload.provider,
        unavailableReason: payload.reason,
        cached: false,
        fetchedAt: payload.verifiedAt,
      };
    },
  );

  if (cachedRes.data) {
    return { ...cachedRes.data, cached: cachedRes.cached };
  }

  return {
    network: "solana",
    status: "unavailable",
    provider: "Jupiter v1",
    quotesBySize: [],
    bestPriceImpactPct: null,
    routeLabels: [],
    reason: cachedRes.unavailableReason ?? "Jupiter quote verification unavailable.",
    cached: cachedRes.cached,
    verifiedAt: cachedRes.fetchedAt,
  };
}
