import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildRateLimitBucketId,
  checkDistributedRateLimit,
  type RateLimitExecutor,
} from "@/lib/services/rate-limit/distributed";
import { checkTradeRateLimit } from "@/lib/services/trading/rate-limit";
import { checkRobinhoodStatusRateLimit } from "@/lib/services/trading-evm/config";

const { mockGetMarketDataSnapshot } = vi.hoisted(() => ({
  mockGetMarketDataSnapshot: vi.fn(),
}));

vi.mock("@/lib/services/market-data", () => ({
  getMarketDataSnapshot: () => mockGetMarketDataSnapshot(),
}));

import {
  computeAssetUsdFixedPoint,
  parseDecimalPriceToScaledBigInt,
  resolveTradeNotionalUsdValuation,
} from "@/lib/services/fee-ledger";

function flattenSqlChunks(
  chunks: unknown[],
  strings: string[],
  params: unknown[],
): void {
  for (const c of chunks) {
    if (typeof c === "object" && c !== null && "queryChunks" in c && Array.isArray((c as { queryChunks: unknown[] }).queryChunks)) {
      flattenSqlChunks((c as { queryChunks: unknown[] }).queryChunks, strings, params);
    } else if (typeof c === "object" && c !== null && "value" in c) {
      strings.push(String((c as { value: unknown }).value));
    } else {
      params.push(c);
    }
  }
}

/**
 * Simulates an atomic PostgreSQL `rate_limit` table across multiple independent
 * application instances for `INSERT ... ON CONFLICT DO UPDATE ... RETURNING`.
 */
function createSharedPostgresRateLimitSimulator(): RateLimitExecutor {
  const rows = new Map<string, { count: number; last_request: number }>();

  return {
    async execute(query: unknown) {
      const chunks = (query as { queryChunks?: unknown[] }).queryChunks ?? [];
      const strings: string[] = [];
      const params: unknown[] = [];
      flattenSqlChunks(chunks, strings, params);
      const text = strings.join("");

      if (text.includes("DELETE FROM")) {
        return { rows: [] };
      }

      const bucketId = String(params[0]);
      const nowMs = Number(params[2]);
      const windowMs = Number(params[4]);
      const capPlusOne = Number(params[5]);

      const existing = rows.get(bucketId);
      if (!existing || nowMs - existing.last_request >= windowMs) {
        const next = { count: 1, last_request: nowMs };
        rows.set(bucketId, next);
        return { rows: [next] };
      }

      const nextCount = Math.min(existing.count + 1, capPlusOne);
      const next = { count: nextCount, last_request: existing.last_request };
      rows.set(bucketId, next);
      return { rows: [next] };
    },
  };
}

describe("Milestone 3.1: Direct Trade USD Notional Valuation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMarketDataSnapshot.mockResolvedValue({
      status: "live",
      providerName: "CoinGecko",
      nativePricesUsd: { SOL: 150, ETH: 2500 },
      fetchedAt: Date.now(),
    });
  });

  it("computes exact BigInt fixed-point gross notional for Solana (9 decimals) and Robinhood (18 decimals)", () => {
    const sol = computeAssetUsdFixedPoint({
      amountRaw: "1500000000", // 1.5 WSOL
      assetDecimals: 9,
      priceUsd: 150,
    });
    expect(sol?.usdAmount).toBe("225.00000000");

    const eth = computeAssetUsdFixedPoint({
      amountRaw: "2500000000000000000", // 2.5 ETH
      assetDecimals: 18,
      priceUsd: 2500,
    });
    expect(eth?.usdAmount).toBe("6250.00000000");

    // Odd wei amount without JS floating-point drift:
    // 1.234567890123456789 ETH * $2000 = 2469.135780246913578 -> truncated to 8 decimals = 2469.13578024
    const oddEth = computeAssetUsdFixedPoint({
      amountRaw: "1234567890123456789",
      assetDecimals: 18,
      priceUsd: 2000,
    });
    expect(oddEth?.usdAmount).toBe("2469.13578024");
  });

  it("returns unavailable with null USD amount when price is missing, unavailable, or invalid", async () => {
    mockGetMarketDataSnapshot.mockResolvedValueOnce({
      status: "unavailable",
      providerName: null,
      nativePricesUsd: null,
    });

    const now = new Date("2026-12-05T12:00:00.000Z");
    const res1 = await resolveTradeNotionalUsdValuation({
      assetSymbol: "WSOL",
      amountRaw: "1000000000",
      assetDecimals: 9,
      executedAt: now,
      now,
    });
    expect(res1).toEqual({
      usdValuationStatus: "unavailable",
      tradeUsdAmount: null,
      valuationSource: null,
      valuedAt: null,
    });

    mockGetMarketDataSnapshot.mockResolvedValueOnce({
      status: "live",
      providerName: "CoinGecko",
      nativePricesUsd: { SOL: 0, ETH: -5 },
    });

    const res2 = await resolveTradeNotionalUsdValuation({
      assetSymbol: "ETH",
      amountRaw: "1000000000000000000",
      assetDecimals: 18,
      executedAt: now,
      now,
    });
    expect(res2.usdValuationStatus).toBe("unavailable");
    expect(res2.tradeUsdAmount).toBeNull();
  });

  it("never uses current market price to backfill historical executions older than the 2-minute live window", async () => {
    const now = new Date("2026-12-05T12:00:00.000Z");
    const fiveMinutesAgo = new Date(now.getTime() - 5 * 60 * 1000);

    const historical = await resolveTradeNotionalUsdValuation({
      assetSymbol: "WSOL",
      amountRaw: "1000000000",
      assetDecimals: 9,
      executedAt: fiveMinutesAgo,
      now,
    });

    expect(historical).toEqual({
      usdValuationStatus: "unavailable",
      tradeUsdAmount: null,
      valuationSource: null,
      valuedAt: null,
    });
    expect(mockGetMarketDataSnapshot).not.toHaveBeenCalled();
  });

  it("enforces snapshot fetchedAt timestamp alignment and uses exact decimal-string BigInt parsing", async () => {
    // Exact decimal-string parsing without float multiplication
    expect(parseDecimalPriceToScaledBigInt("150.12345678")).toBe(
      BigInt("15012345678"),
    );
    expect(parseDecimalPriceToScaledBigInt(2500.5)).toBe(
      BigInt("250050000000"),
    );

    const executedAt = new Date("2026-12-05T12:00:00.000Z");
    const now = new Date("2026-12-05T12:01:00.000Z");

    // 1. Missing fetchedAt -> unavailable
    mockGetMarketDataSnapshot.mockResolvedValueOnce({
      status: "live",
      providerName: "CoinGecko",
      nativePricesUsd: { SOL: 150 },
      fetchedAt: null,
    });
    const missingTs = await resolveTradeNotionalUsdValuation({
      assetSymbol: "WSOL",
      amountRaw: "1000000000",
      assetDecimals: 9,
      executedAt,
      now,
    });
    expect(missingTs.usdValuationStatus).toBe("unavailable");
    expect(missingTs.tradeUsdAmount).toBeNull();

    // 2. Stale fetchedAt (> 2 min drift from executedAt) -> unavailable
    mockGetMarketDataSnapshot.mockResolvedValueOnce({
      status: "live",
      providerName: "CoinGecko",
      nativePricesUsd: { SOL: 150 },
      fetchedAt: executedAt.getTime() - 180_000, // 3 minutes before execution
    });
    const staleTs = await resolveTradeNotionalUsdValuation({
      assetSymbol: "WSOL",
      amountRaw: "1000000000",
      assetDecimals: 9,
      executedAt,
      now,
    });
    expect(staleTs.usdValuationStatus).toBe("unavailable");
    expect(staleTs.tradeUsdAmount).toBeNull();

    // 3. Valid fetchedAt within 2 minutes -> available with confirmation_spot source & snapshot timestamp
    const snapTs = executedAt.getTime() + 30_000;
    mockGetMarketDataSnapshot.mockResolvedValueOnce({
      status: "live",
      providerName: "CoinGecko",
      nativePricesUsd: { SOL: 150 },
      fetchedAt: snapTs,
    });
    const valid = await resolveTradeNotionalUsdValuation({
      assetSymbol: "WSOL",
      amountRaw: "1000000000",
      assetDecimals: 9,
      executedAt,
      now,
    });
    expect(valid).toEqual({
      usdValuationStatus: "available",
      tradeUsdAmount: "150.00000000",
      valuationSource: "CoinGecko:confirmation_spot",
      valuedAt: new Date(snapTs),
    });
  });
});

describe("Milestone 3.1: Distributed PostgreSQL Rate Limiting", () => {
  it("shares state across independent limiter calls and enforces concurrent bursts atomically", async () => {
    const sharedStore = createSharedPostgresRateLimitSimulator();
    const nowMs = 1_700_000_000_000;

    // Simulate 20 concurrent "prepare" requests across multiple instances (limit = 12)
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        checkTradeRateLimit("user_concurrent_1", "prepare", {
          dbOverride: sharedStore,
          nowMs,
        }),
      ),
    );

    const allowedCount = results.filter((r) => r.allowed).length;
    const blocked = results.filter((r) => !r.allowed);
    expect(allowedCount).toBe(12);
    expect(blocked.length).toBe(8);
    expect(blocked[0]?.retryAfterSec).toBeGreaterThanOrEqual(1);
  });

  it("resets expired windows correctly and keeps Robinhood status limits isolated", async () => {
    const sharedStore = createSharedPostgresRateLimitSimulator();
    const t0 = 1_700_000_000_000;

    for (let i = 0; i < 60; i++) {
      const res = await checkRobinhoodStatusRateLimit("203.0.113.5", {
        dbOverride: sharedStore,
        nowMs: t0,
      });
      expect(res.allowed).toBe(true);
    }

    const blocked = await checkRobinhoodStatusRateLimit("203.0.113.5", {
      dbOverride: sharedStore,
      nowMs: t0 + 1000,
    });
    expect(blocked.allowed).toBe(false);

    // After 60s window expires, counter resets
    const afterExpiry = await checkRobinhoodStatusRateLimit("203.0.113.5", {
      dbOverride: sharedStore,
      nowMs: t0 + 60_001,
    });
    expect(afterExpiry.allowed).toBe(true);
  });

  it("fails closed when the shared database store errors or is unavailable in non-fallback mode", async () => {
    const failingStore: RateLimitExecutor = {
      async execute() {
        throw new Error("connection refused");
      },
    };

    const errRes = await checkTradeRateLimit("user_fail_closed", "confirm", {
      dbOverride: failingStore,
    });
    expect(errRes.allowed).toBe(false);
    if (!errRes.allowed) {
      expect(errRes.unavailable).toBe(true);
      expect(errRes.retryAfterSec).toBeGreaterThanOrEqual(1);
    }

    const prevDb = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      const noDbRes = await checkDistributedRateLimit({
        scope: "trade:prepare",
        identifier: "user_no_db",
        maxRequests: 12,
        windowMs: 60_000,
        allowTestFallback: false,
      });
      expect(noDbRes.allowed).toBe(false);
      if (!noDbRes.allowed) {
        expect(noDbRes.unavailable).toBe(true);
      }
    } finally {
      if (prevDb !== undefined) process.env.DATABASE_URL = prevDb;
    }
  });

  it("hashes identifiers in bucket IDs so raw user IDs and IPs are never stored", () => {
    const id = buildRateLimitBucketId("trade:prepare", "user_secret_123");
    expect(id.startsWith("rl:trade:prepare:")).toBe(true);
    expect(id).not.toContain("user_secret_123");
  });
});
