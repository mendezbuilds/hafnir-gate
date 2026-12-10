import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  evmTradeExecution,
  marketAsset,
  platformActivity,
  solanaTradeExecution,
} from "@/lib/db/schema";
import {
  collectVerifiedExecutions,
  computeTraderOverviewSummary,
  getTraderHistoryForUser,
  getTraderOverviewForUser,
  type EvmRowWithProduct,
  type SolanaRowWithProduct,
} from "@/lib/services/trader-overview";

const {
  mockSolanaVerifiedRows,
  mockEvmVerifiedRows,
  mockSolanaUnconfirmedRows,
  mockEvmUnconfirmedRows,
  mockMarketAssetRows,
  mockActivityRows,
  recordedWhereUserIds,
} = vi.hoisted(() => ({
  mockSolanaVerifiedRows: [] as Array<SolanaRowWithProduct & { userId: string }>,
  mockEvmVerifiedRows: [] as Array<EvmRowWithProduct & { userId: string }>,
  mockSolanaUnconfirmedRows: [] as Array<{
    id: string;
    userId: string;
    productCategory: string;
    venue: string;
    direction: string;
    tokenMint: string;
    txSignature: string | null;
    executionStatus: string;
    confirmationStatus: string;
    reconciliationStatus: string;
    errorMessage: string | null;
    confirmedAt: Date | null;
    createdAt: Date;
  }>,
  mockEvmUnconfirmedRows: [] as Array<{
    id: string;
    userId: string;
    chainId: number;
    productCategory: string;
    venue: string;
    direction: string;
    tokenAddress: string;
    txHash: string | null;
    executionStatus: string;
    confirmationStatus: string;
    reconciliationStatus: string;
    errorMessage: string | null;
    confirmedAt: Date | null;
    createdAt: Date;
  }>,
  mockMarketAssetRows: [] as Array<{
    network: string;
    address: string;
    addressNormalized: string;
    symbol: string;
    name: string;
    decimals: number;
    logoUrl: string | null;
  }>,
  mockActivityRows: [] as Array<{
    id: string;
    userId: string;
    category: string;
    eventType: string;
    title: string;
    detail: string | null;
    metadata: string | null;
    createdAt: Date;
  }>,
  recordedWhereUserIds: [] as string[],
}));

function extractUserIdFromWhere(whereObj: unknown): string | null {
  const seen = new WeakSet<object>();
  const stack: unknown[] = [whereObj];
  while (stack.length > 0) {
    const curr = stack.pop();
    if (typeof curr === "string") {
      if (/^user_(alpha|beta)$/.test(curr)) return curr;
      continue;
    }
    if (curr && typeof curr === "object") {
      if (seen.has(curr)) continue;
      seen.add(curr);
      if (Array.isArray(curr)) {
        for (const item of curr) stack.push(item);
      } else {
        for (const val of Object.values(curr)) stack.push(val);
      }
    }
  }
  return null;
}

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    select: (fields?: Record<string, unknown>) => ({
      from: (table: unknown) => {
        const makeResult = (rows: unknown[]) => {
          const p = Promise.resolve(rows) as Promise<unknown[]> & {
            orderBy: () => typeof p;
            limit: (n: number) => typeof p;
          };
          p.orderBy = () => p;
          p.limit = (n: number) => makeResult(rows.slice(0, n));
          return p;
        };

        return {
          innerJoin: () => ({
            where: (whereObj: unknown) => {
              const uid = extractUserIdFromWhere(whereObj);
              if (uid) recordedWhereUserIds.push(uid);
              if (table === solanaTradeExecution) {
                return makeResult(
                  uid
                    ? mockSolanaVerifiedRows.filter((r) => r.userId === uid)
                    : mockSolanaVerifiedRows,
                );
              }
              if (table === evmTradeExecution) {
                return makeResult(
                  uid
                    ? mockEvmVerifiedRows.filter((r) => r.userId === uid)
                    : mockEvmVerifiedRows,
                );
              }
              return makeResult([]);
            },
          }),
          where: (whereObj: unknown) => {
            const uid = extractUserIdFromWhere(whereObj);
            if (uid) recordedWhereUserIds.push(uid);
            if (table === solanaTradeExecution) {
              return makeResult(
                uid
                  ? mockSolanaUnconfirmedRows.filter((r) => r.userId === uid)
                  : mockSolanaUnconfirmedRows,
              );
            }
            if (table === evmTradeExecution) {
              return makeResult(
                uid
                  ? mockEvmUnconfirmedRows.filter((r) => r.userId === uid)
                  : mockEvmUnconfirmedRows,
              );
            }
            if (table === marketAsset) {
              return makeResult(mockMarketAssetRows);
            }
            if (table === platformActivity) {
              return makeResult(
                uid
                  ? mockActivityRows.filter((r) => r.userId === uid)
                  : mockActivityRows,
              );
            }
            return makeResult(fields ? [] : []);
          },
        };
      },
    }),
  }),
}));

function makeSolanaVerified(
  overrides: Partial<SolanaRowWithProduct & { userId: string }> = {},
): SolanaRowWithProduct & { userId: string } {
  return {
    userId: "user_alpha",
    id: "sol_1",
    productCategory: "spot",
    venue: "jupiter",
    direction: "buy",
    tokenMint: "MintABC11111111111111111111111111111111111",
    txSignature: "5sig1111111111111111111111111111111111111111",
    executionStatus: "confirmed",
    confirmationStatus: "confirmed",
    reconciliationStatus: "reconciled",
    onChainFeeDelta: "10000000",
    usdValuationStatus: "available",
    tradeUsdAmount: "150.00000000",
    errorMessage: null,
    confirmedAt: new Date("2026-12-01T10:00:00.000Z"),
    createdAt: new Date("2026-12-01T09:59:00.000Z"),
    ledgerReconciliationStatus: "reconciled",
    ledgerFeeAmountRaw: "10000000",
    ledgerFeeUsdAmount: "1.50000000",
    ledgerUsdValuationStatus: "available",
    ledgerAuditMetadata: JSON.stringify({
      verifiedGrossSolAmount: "1000000000",
    }),
    ...overrides,
  };
}

function makeEvmVerified(
  overrides: Partial<EvmRowWithProduct & { userId: string }> = {},
): EvmRowWithProduct & { userId: string } {
  return {
    userId: "user_alpha",
    id: "evm_1",
    chainId: 4663,
    productCategory: "trench",
    venue: "uniswap_v3",
    direction: "sell",
    tokenAddress: "0xAbCdEf0000000000000000000000000000000001",
    txHash: "0xHash1111111111111111111111111111111111111",
    actualInputAmount: "500000000000000000",
    actualOutputAmount: "198000000000000000",
    onChainFeeEth: "2000000000000000",
    executionStatus: "confirmed",
    confirmationStatus: "confirmed",
    reconciliationStatus: "reconciled",
    usdValuationStatus: "available",
    tradeUsdAmount: "400.00000000",
    errorMessage: null,
    confirmedAt: new Date("2026-12-02T12:00:00.000Z"),
    createdAt: new Date("2026-12-02T11:59:00.000Z"),
    ledgerReconciliationStatus: "reconciled",
    ledgerFeeAmountRaw: "2000000000000000",
    ledgerFeeUsdAmount: "4.00000000",
    ledgerUsdValuationStatus: "available",
    ...overrides,
  };
}

describe("Phase 3.2: Trader Overview & History Service", () => {
  beforeEach(() => {
    mockSolanaVerifiedRows.length = 0;
    mockEvmVerifiedRows.length = 0;
    mockSolanaUnconfirmedRows.length = 0;
    mockEvmUnconfirmedRows.length = 0;
    mockMarketAssetRows.length = 0;
    mockActivityRows.length = 0;
    recordedWhereUserIds.length = 0;
  });

  it("excludes prepared, failed, unconfirmed, mismatch, and perp records", () => {
    const solValid = makeSolanaVerified({ id: "sol_ok" });
    const solPrepared = makeSolanaVerified({
      id: "sol_prep",
      txSignature: "5sigPrep",
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
    });
    const solFailed = makeSolanaVerified({
      id: "sol_fail",
      txSignature: "5sigFail",
      executionStatus: "failed",
      confirmationStatus: "failed",
      reconciliationStatus: "failed",
    });
    const solMismatch = makeSolanaVerified({
      id: "sol_mismatch",
      txSignature: "5sigMis",
      reconciliationStatus: "mismatch",
    });
    const solPerp = makeSolanaVerified({
      id: "sol_perp",
      txSignature: "5sigPerp",
      productCategory: "perp",
    });
    const evmFailed = makeEvmVerified({
      id: "evm_fail",
      txHash: "0xFail",
      executionStatus: "failed",
    });

    const verified = collectVerifiedExecutions({
      solanaRows: [solValid, solPrepared, solFailed, solMismatch, solPerp],
      evmRows: [evmFailed],
    });

    expect(verified).toHaveLength(1);
    expect(verified[0]?.tradeId).toBe("sol_ok");
  });

  it("prevents duplicate counting by tradeId and txReference across chains", () => {
    const s1 = makeSolanaVerified({ id: "sol_dup", txSignature: "5sigSame" });
    const s2 = makeSolanaVerified({ id: "sol_dup", txSignature: "5sigOther" });
    const s3 = makeSolanaVerified({ id: "sol_other", txSignature: "5sigSame" });

    const e1 = makeEvmVerified({
      id: "evm_dup",
      txHash: "0xABCDEF",
    });
    const e2 = makeEvmVerified({
      id: "evm_other",
      txHash: "0xabcdef",
    });

    const verified = collectVerifiedExecutions({
      solanaRows: [s1, s2, s3],
      evmRows: [e1, e2],
    });

    expect(verified).toHaveLength(2);
    expect(verified.map((v) => v.tradeId)).toEqual(["sol_dup", "evm_dup"]);
  });

  it("aggregates BUY/SELL, Spots/Trenches, chains, and fees accurately", () => {
    const verified = collectVerifiedExecutions({
      solanaRows: [
        makeSolanaVerified({
          id: "sol_buy_spot",
          productCategory: "spot",
          direction: "buy",
          tradeUsdAmount: "150.00000000",
          ledgerFeeAmountRaw: "10000000",
          ledgerFeeUsdAmount: "1.50000000",
        }),
      ],
      evmRows: [
        makeEvmVerified({
          id: "evm_sell_trench",
          productCategory: "trench",
          direction: "sell",
          tradeUsdAmount: "400.00000000",
          ledgerFeeAmountRaw: "2000000000000000",
          ledgerFeeUsdAmount: "4.00000000",
        }),
      ],
    });

    const overview = computeTraderOverviewSummary({ verified });

    expect(overview.totalConfirmedTradesCount).toBe(2);
    expect(overview.totalQualifyingVolumeUsd).toBe("550.00000000");
    expect(overview.totalVolumeValuationStatus).toBe("available");

    expect(overview.activityBySide.buy.confirmedTradesCount).toBe(1);
    expect(overview.activityBySide.buy.volumeUsd).toBe("150.00000000");
    expect(overview.activityBySide.sell.confirmedTradesCount).toBe(1);
    expect(overview.activityBySide.sell.volumeUsd).toBe("400.00000000");

    expect(overview.byProduct.spots.confirmedTradesCount).toBe(1);
    expect(overview.byProduct.spots.volumeUsd).toBe("150.00000000");
    expect(overview.byProduct.trenches.confirmedTradesCount).toBe(1);
    expect(overview.byProduct.trenches.volumeUsd).toBe("400.00000000");

    expect(overview.byChain.solana.confirmedTradesCount).toBe(1);
    expect(overview.byChain.solana.volumeRaw).toBe("1000000000");
    expect(overview.byChain.robinhood.confirmedTradesCount).toBe(1);
    expect(overview.byChain.robinhood.volumeRaw).toBe("200000000000000000");

    expect(overview.fees.totalFeesPaidUsd).toBe("5.50000000");
    expect(overview.fees.byChain.solana.feesPaidRaw).toBe("10000000");
    expect(overview.fees.byChain.robinhood.feesPaidRaw).toBe(
      "2000000000000000",
    );
    expect(overview.rewards.status).toBe("unavailable");
  });

  it("distinguishes unavailable USD valuation from zero values", () => {
    const emptyOverview = computeTraderOverviewSummary({ verified: [] });
    expect(emptyOverview.totalConfirmedTradesCount).toBe(0);
    expect(emptyOverview.totalQualifyingVolumeUsd).toBe("0.00000000");
    expect(emptyOverview.totalVolumeValuationStatus).toBe("zero");
    expect(emptyOverview.fees.totalFeesPaidUsd).toBe("0.00000000");
    expect(emptyOverview.fees.valuationStatus).toBe("zero");

    const unvalued = collectVerifiedExecutions({
      solanaRows: [
        makeSolanaVerified({
          usdValuationStatus: "unavailable",
          tradeUsdAmount: null,
          ledgerUsdValuationStatus: "unavailable",
          ledgerFeeUsdAmount: null,
        }),
      ],
      evmRows: [],
    });

    const unvaluedOverview = computeTraderOverviewSummary({
      verified: unvalued,
    });
    expect(unvaluedOverview.totalConfirmedTradesCount).toBe(1);
    expect(unvaluedOverview.totalQualifyingVolumeUsd).toBeNull();
    expect(unvaluedOverview.totalVolumeValuationStatus).toBe("unavailable");
    expect(unvaluedOverview.fees.totalFeesPaidUsd).toBeNull();
    expect(unvaluedOverview.fees.valuationStatus).toBe("unavailable");
  });

  it("enforces user isolation and enriches paginated history with token metadata", async () => {
    mockSolanaVerifiedRows.push(
      makeSolanaVerified({
        userId: "user_alpha",
        id: "sol_a1",
        txSignature: "5sigA1",
      }),
      makeSolanaVerified({
        userId: "user_beta",
        id: "sol_b1",
        txSignature: "5sigB1",
      }),
    );
    mockEvmVerifiedRows.push(
      makeEvmVerified({
        userId: "user_alpha",
        id: "evm_a1",
        txHash: "0xEvmA1",
      }),
    );
    mockSolanaUnconfirmedRows.push({
      id: "sol_failed_a",
      userId: "user_alpha",
      productCategory: "spot",
      venue: "jupiter",
      direction: "buy",
      tokenMint: "MintABC11111111111111111111111111111111111",
      txSignature: null,
      executionStatus: "failed",
      confirmationStatus: "failed",
      reconciliationStatus: "failed",
      errorMessage: "Slippage exceeded",
      confirmedAt: null,
      createdAt: new Date("2026-12-03T10:00:00.000Z"),
    });
    mockMarketAssetRows.push({
      network: "solana",
      address: "MintABC11111111111111111111111111111111111",
      addressNormalized: "MintABC11111111111111111111111111111111111",
      symbol: "ALPHA",
      name: "Alpha Token",
      decimals: 6,
      logoUrl: null,
    });

    const overview = await getTraderOverviewForUser("user_alpha");
    expect(overview.totalConfirmedTradesCount).toBe(2);
    expect(overview.totalQualifyingVolumeUsd).toBe("550.00000000");

    const confirmedPage1 = await getTraderHistoryForUser("user_alpha", {
      page: 1,
      limit: 1,
      network: "all",
      product: "all",
      side: "all",
      status: "confirmed",
      sort: "newest",
    });
    expect(confirmedPage1.pagination).toEqual({
      page: 1,
      limit: 1,
      total: 2,
      totalPages: 2,
      hasMore: true,
    });
    expect(confirmedPage1.items[0]?.tradeId).toBe("evm_a1");
    expect(confirmedPage1.items[0]?.qualifiesForVolume).toBe(true);

    const confirmedPage2 = await getTraderHistoryForUser("user_alpha", {
      page: 2,
      limit: 1,
      network: "all",
      product: "all",
      side: "all",
      status: "confirmed",
      sort: "newest",
    });
    expect(confirmedPage2.items[0]?.tradeId).toBe("sol_a1");
    expect(confirmedPage2.items[0]?.token.symbol).toBe("ALPHA");
    expect(confirmedPage2.pagination.hasMore).toBe(false);

    const allWithFailed = await getTraderHistoryForUser("user_alpha", {
      page: 1,
      limit: 10,
      network: "all",
      product: "all",
      side: "all",
      status: "all",
      sort: "newest",
    });
    expect(allWithFailed.pagination.total).toBe(3);
    const failedItem = allWithFailed.items.find(
      (i) => i.tradeId === "sol_failed_a",
    );
    expect(failedItem?.qualifiesForVolume).toBe(false);
    expect(failedItem?.actualVolumeRaw).toBeNull();
    expect(failedItem?.feesPaidRaw).toBeNull();

    const betaOverview = await getTraderOverviewForUser("user_beta");
    expect(betaOverview.totalConfirmedTradesCount).toBe(1);
    expect(betaOverview.totalQualifyingVolumeUsd).toBe("150.00000000");
  });
});
