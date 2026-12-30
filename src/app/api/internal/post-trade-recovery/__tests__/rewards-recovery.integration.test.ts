import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { platformFeeLedger, tradeRewardLedger } from "@/lib/db/schema";

const TEST_SECRET = "cron_rewards_recovery_test_secret_123456";

interface FakeFeeRow {
  id: string;
  network: string;
  solanaExecutionId: string | null;
  evmExecutionId: string | null;
  launchId: string | null;
  direction: string;
  tokenAddress: string;
  feeAssetAddress: string;
  feeAssetSymbol: string;
  feeAssetDecimals: number;
  feeAmountRaw: string;
  reconciliationStatus: string;
  usdValuationStatus: string;
  feeAssetPriceUsd: string | null;
  feeUsdAmount: string | null;
  traderUserId: string;
  creatorUserId: string | null;
  referrerUserId: string | null;
  confirmedAt: Date;
  valuedAt: Date | null;
}

interface FakeRewardRow {
  id: string;
  feeLedgerId: string;
  rewardType: string;
  userId: string;
  network: string;
  tokenAddress: string;
  feeAssetAddress: string;
  feeAssetSymbol: string;
  feeAssetDecimals: number;
  sourceFeeAmountRaw: string;
  shareBps: number;
  rewardAssetAmountRaw: string;
  usdValuationStatus: string;
  feeAssetPriceUsd: string | null;
  rewardUsdAmount: string | null;
  status: string;
  holdReason: string | null;
  confirmedAt: Date;
  valuedAt: Date | null;
  createdAt: Date;
}

const feesStore: FakeFeeRow[] = [];
const rewardsStore: FakeRewardRow[] = [];
let feePageCall = 0;
let pendingPageCall = 0;

vi.mock("@/lib/services/unified-activity", () => ({
  retryPendingTradeEffects: vi.fn(async () => ({
    attempted: 0,
    completed: 0,
    partialFailures: 0,
    leaseBusy: 0,
    errors: [],
  })),
  retryPendingLaunchEffects: vi.fn(async () => ({
    attempted: 0,
    completed: 0,
    partialFailures: 0,
    leaseBusy: 0,
    errors: [],
  })),
  sanitizeErrorMessage: (err: unknown) =>
    err instanceof Error ? err.message : String(err),
}));

vi.mock("@/lib/services/market-data", () => ({
  getMarketDataSnapshot: vi.fn(async () => ({
    status: "live",
    nativePricesUsd: { SOL: 100 }, // ETH intentionally missing to verify unpriceable rows don't block SOL
  })),
}));

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    query: {
      referralAttribution: { findFirst: async () => null },
    },
    select: () => {
      let currentTable: unknown = null;
      let limitVal = 500;
      const runQuery = () => {
        if (currentTable === platformFeeLedger) {
          // Simulate NOT EXISTS (no reward rows for fee_ledger_id) + ordered DESC (newest first)
          const eligible = feesStore
            .filter(
              (f) =>
                f.reconciliationStatus === "reconciled" &&
                f.launchId === null &&
                f.direction !== "creation_fee" &&
                !rewardsStore.some((r) => r.feeLedgerId === f.id),
            )
            .sort((a, b) => b.confirmedAt.getTime() - a.confirmedAt.getTime());
          const start = feePageCall * limitVal;
          feePageCall += 1;
          return eligible.slice(start, start + limitVal);
        }
        if (currentTable === tradeRewardLedger) {
          // Simulate SQL filter by priceable symbols (SOL/WSOL only — ETH unpriced here)
          const eligible = rewardsStore
            .filter(
              (r) =>
                r.usdValuationStatus === "unavailable" &&
                (r.status === "pending" || r.status === "held_review") &&
                (r.feeAssetSymbol === "SOL" || r.feeAssetSymbol === "WSOL"),
            )
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
          const start = pendingPageCall * limitVal;
          pendingPageCall += 1;
          return eligible.slice(start, start + limitVal);
        }
        return [];
      };
      const b = {
        from: (t: unknown) => {
          currentTable = t;
          return b;
        },
        leftJoin: () => b,
        where: () => b,
        orderBy: () => b,
        limit: async (n: number) => {
          limitVal = n;
          if (currentTable === platformFeeLedger || currentTable === tradeRewardLedger) {
            return runQuery();
          }
          // user lookup inside inspectUserRewardHoldStatus -> active
          return [
            {
              id: "u_trader",
              name: "Trader",
              username: "trader",
              image: null,
              isPublicProfile: true,
              accountStatus: "active",
              canTrade: true,
            },
          ];
        },
        then: (onFulfilled: (v: unknown) => unknown) =>
          Promise.resolve(runQuery()).then(onFulfilled),
      };
      return b;
    },
    insert: () => ({
      values: (vals: Record<string, unknown>) => ({
        onConflictDoNothing: () => ({
          returning: async () => {
            const exists = rewardsStore.some(
              (r) =>
                r.feeLedgerId === vals.feeLedgerId &&
                r.rewardType === vals.rewardType,
            );
            if (exists) return [];
            const row: FakeRewardRow = {
              id: String(vals.id),
              feeLedgerId: String(vals.feeLedgerId),
              rewardType: String(vals.rewardType),
              userId: String(vals.userId),
              network: String(vals.network),
              tokenAddress: String(vals.tokenAddress),
              feeAssetAddress: String(vals.feeAssetAddress),
              feeAssetSymbol: String(vals.feeAssetSymbol),
              feeAssetDecimals: Number(vals.feeAssetDecimals),
              sourceFeeAmountRaw: String(vals.sourceFeeAmountRaw),
              shareBps: Number(vals.shareBps),
              rewardAssetAmountRaw: String(vals.rewardAssetAmountRaw),
              usdValuationStatus: String(vals.usdValuationStatus),
              feeAssetPriceUsd: (vals.feeAssetPriceUsd as string | null) ?? null,
              rewardUsdAmount: (vals.rewardUsdAmount as string | null) ?? null,
              status: String(vals.status),
              holdReason: (vals.holdReason as string | null) ?? null,
              confirmedAt: vals.confirmedAt as Date,
              valuedAt: (vals.valuedAt as Date | null) ?? null,
              createdAt: new Date(),
            };
            rewardsStore.push(row);
            return [{ id: row.id }];
          },
        }),
      }),
    }),
    update: () => ({
      set: (vals: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => {
            const target = rewardsStore.find(
              (r) =>
                r.usdValuationStatus === "unavailable" &&
                (r.feeAssetSymbol === "SOL" || r.feeAssetSymbol === "WSOL"),
            );
            if (!target) return [];
            Object.assign(target, vals);
            return [{ id: target.id }];
          },
        }),
      }),
    }),
  }),
}));

import { GET } from "../route";

describe("/api/internal/post-trade-recovery (real rewards recovery)", () => {
  const originalSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    process.env.CRON_SECRET = TEST_SECRET;
    feesStore.length = 0;
    rewardsStore.length = 0;
    feePageCall = 0;
    pendingPageCall = 0;
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = originalSecret;
  });

  it("creates missing rewards, skips zero-reward dust rows, values pending SOL rewards, and adds nothing on a second run", async () => {
    const logSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      // Newer dust fee row (4 lamports on outside token -> floor(4 * 2000 / 10000) = 0 -> no reward)
      feesStore.push({
        id: "fee_dust_4",
        network: "solana",
        solanaExecutionId: "exec_dust",
        evmExecutionId: null,
        launchId: null,
        direction: "buy",
        tokenAddress: "MintOutside11111111111111111111111111111111",
        feeAssetAddress: "So11111111111111111111111111111111111111112",
        feeAssetSymbol: "SOL",
        feeAssetDecimals: 9,
        feeAmountRaw: "4",
        reconciliationStatus: "reconciled",
        usdValuationStatus: "unavailable",
        feeAssetPriceUsd: null,
        feeUsdAmount: null,
        traderUserId: "u_trader",
        creatorUserId: null,
        referrerUserId: null,
        confirmedAt: new Date("2026-12-29T12:05:00.000Z"),
        valuedAt: null,
      });

      // Older valid trade fee missing its reward row (1 SOL fee @ $100 -> $20 Trader Rewards)
      feesStore.push({
        id: "fee_missing_1",
        network: "solana",
        solanaExecutionId: "exec_valid",
        evmExecutionId: null,
        launchId: null,
        direction: "buy",
        tokenAddress: "MintOutside11111111111111111111111111111111",
        feeAssetAddress: "So11111111111111111111111111111111111111112",
        feeAssetSymbol: "SOL",
        feeAssetDecimals: 9,
        feeAmountRaw: "1000000000",
        reconciliationStatus: "reconciled",
        usdValuationStatus: "available",
        feeAssetPriceUsd: "100.00000000",
        feeUsdAmount: "100.00000000",
        traderUserId: "u_trader",
        creatorUserId: null,
        referrerUserId: null,
        confirmedAt: new Date("2026-12-29T12:00:00.000Z"),
        valuedAt: new Date("2026-12-29T12:00:00.000Z"),
      });

      // Pre-existing unpriced ETH reward (cannot be priced yet — must not block SOL)
      rewardsStore.push({
        id: "trw_pending_eth",
        feeLedgerId: "fee_eth_old",
        rewardType: "cashback",
        userId: "u_trader",
        network: "robinhood",
        tokenAddress: "0x1111111111111111111111111111111111111111",
        feeAssetAddress: "0x0000000000000000000000000000000000000000",
        feeAssetSymbol: "ETH",
        feeAssetDecimals: 18,
        sourceFeeAmountRaw: "1000000000000000000",
        shareBps: 2000,
        rewardAssetAmountRaw: "200000000000000000",
        usdValuationStatus: "unavailable",
        feeAssetPriceUsd: null,
        rewardUsdAmount: null,
        status: "pending",
        holdReason: null,
        confirmedAt: new Date("2026-12-29T11:55:00.000Z"),
        valuedAt: null,
        createdAt: new Date("2026-12-29T12:06:00.000Z"),
      });

      // Pre-existing pending SOL reward awaiting USD valuation
      rewardsStore.push({
        id: "trw_pending_sol",
        feeLedgerId: "fee_sol_pending",
        rewardType: "cashback",
        userId: "u_trader",
        network: "solana",
        tokenAddress: "MintOutside11111111111111111111111111111111",
        feeAssetAddress: "So11111111111111111111111111111111111111112",
        feeAssetSymbol: "SOL",
        feeAssetDecimals: 9,
        sourceFeeAmountRaw: "500000000",
        shareBps: 2000,
        rewardAssetAmountRaw: "100000000", // 0.1 SOL @ $100 = $10.00
        usdValuationStatus: "unavailable",
        feeAssetPriceUsd: null,
        rewardUsdAmount: null,
        status: "pending",
        holdReason: null,
        confirmedAt: new Date("2026-12-29T11:50:00.000Z"),
        valuedAt: null,
        createdAt: new Date("2026-12-29T11:50:00.000Z"),
      });

      // Run 1 with limit=1: dust fee row sorted newer must NOT block fee_missing_1
      const res1 = await GET(
        new NextRequest(
          "http://localhost:3000/api/internal/post-trade-recovery?limit=1",
          { headers: { authorization: `Bearer ${TEST_SECRET}` } },
        ),
      );
      expect(res1.status).toBe(200);
      const body1 = await res1.json();
      expect(body1.ok).toBe(true);
      expect(body1.rewards).toEqual({
        ok: true,
        checkedFees: 2,
        insertedRewards: 1,
        skippedNoRewardFees: 1,
        valuedPendingRewards: 1,
        skippedUnpricedRows: 0,
      });

      const created = rewardsStore.find((r) => r.feeLedgerId === "fee_missing_1");
      expect(created).toBeDefined();
      expect(created?.status).toBe("available");
      expect(created?.rewardUsdAmount).toBe("20.00000000");

      const valuedSol = rewardsStore.find((r) => r.id === "trw_pending_sol");
      expect(valuedSol?.status).toBe("available");
      expect(valuedSol?.usdValuationStatus).toBe("available");
      expect(valuedSol?.rewardUsdAmount).toBe("10.00000000");

      const untouchedEth = rewardsStore.find((r) => r.id === "trw_pending_eth");
      expect(untouchedEth?.status).toBe("pending");
      expect(untouchedEth?.usdValuationStatus).toBe("unavailable");

      // Run 2: running the route again adds nothing and values nothing
      feePageCall = 0;
      pendingPageCall = 0;
      const res2 = await GET(
        new NextRequest(
          "http://localhost:3000/api/internal/post-trade-recovery?limit=1",
          { headers: { authorization: `Bearer ${TEST_SECRET}` } },
        ),
      );
      expect(res2.status).toBe(200);
      const body2 = await res2.json();
      expect(body2.ok).toBe(true);
      expect(body2.rewards.insertedRewards).toBe(0);
      expect(body2.rewards.valuedPendingRewards).toBe(0);
      expect(rewardsStore).toHaveLength(3); // eth pending + sol valued + newly created fee_missing_1
    } finally {
      logSpy.mockRestore();
    }
  });
});
