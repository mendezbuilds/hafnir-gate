import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeVerifiedTraderFinancials,
  getExcludedCreatorFinancialAggregates,
  type EvmExecutionCandidate,
  type SolanaExecutionCandidate,
} from "@/lib/services/financial-aggregates";

const { mockDbState, mockDb } = vi.hoisted(() => {
  const s = {
    solanaTrade: null as Record<string, unknown> | null,
    evmTrade: null as Record<string, unknown> | null,
    existingLedger: null as Record<string, unknown> | null,
    existingActivity: null as Record<string, unknown> | null,
    ledgerInserts: 0,
    activityInserts: 0,
  };

  const db = {
    query: {
      solanaTradeExecution: {
        findFirst: vi.fn(async () => s.solanaTrade),
      },
      evmTradeExecution: {
        findFirst: vi.fn(async () => s.evmTrade),
      },
      platformFeeLedger: {
        findFirst: vi.fn(async () => s.existingLedger),
      },
      platformActivity: {
        findFirst: vi.fn(async () => s.existingActivity),
      },
      nativeTokenLaunch: {
        findFirst: vi.fn(async () => null),
      },
    },
    insert: vi.fn((tbl: unknown) => ({
      values: vi.fn(() => ({
        onConflictDoNothing: vi.fn(async () => {
          const str = String(tbl);
          if (str.includes("ledger") || s.existingLedger === null) {
            s.ledgerInserts += 1;
          }
          return [];
        }),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(() => ({
          returning: vi.fn(async () => []),
        })),
      })),
    })),
  };

  return { mockDbState: s, mockDb: db };
});

vi.mock("@/lib/db", () => ({
  getDb: () => mockDb,
}));

vi.mock("@/lib/auth/authorization", () => ({
  requireTradingCapability: vi.fn(async (userId: string) => ({
    ok: true,
    capabilities: {
      userId,
      accountStatus: "active",
      platformRole: "user",
      canTrade: true,
      canCreateTokens: true,
    },
  })),
  requireNotSuspended: vi.fn(async (userId: string) => ({
    ok: true,
    capabilities: {
      userId,
      accountStatus: "active",
      platformRole: "user",
      canTrade: true,
      canCreateTokens: true,
    },
  })),
}));

import { confirmAndReconcileSolanaTrade } from "@/lib/services/trading/fee-reconciliation";
import { confirmAndReconcileEvmTrade } from "@/lib/services/trading-evm/reconciliation";

function makeVerifiedSolana(
  overrides: Partial<SolanaExecutionCandidate> = {},
): SolanaExecutionCandidate {
  return {
    id: "sol_verified_1",
    direction: "buy",
    tokenMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    txSignature: "5".repeat(88),
    executionStatus: "confirmed",
    confirmationStatus: "confirmed",
    reconciliationStatus: "reconciled",
    onChainFeeDelta: "20000000",
    usdValuationStatus: "available",
    tradeUsdAmount: "300.00000000",
    confirmedAt: new Date("2026-12-05T10:00:00.000Z"),
    createdAt: new Date("2026-12-05T09:59:00.000Z"),
    ledgerReconciliationStatus: "reconciled",
    ledgerFeeAmountRaw: "20000000",
    ledgerFeeUsdAmount: "3.00000000",
    ledgerUsdValuationStatus: "available",
    ledgerAuditMetadata: JSON.stringify({
      verifiedGrossSolAmount: "2000000000",
    }),
    ...overrides,
  };
}

function makeVerifiedEvm(
  overrides: Partial<EvmExecutionCandidate> = {},
): EvmExecutionCandidate {
  return {
    id: "evm_verified_1",
    direction: "buy",
    tokenAddress: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
    txHash: `0x${"a".repeat(64)}`,
    actualInputAmount: "1000000000000000000",
    actualOutputAmount: "500000000000000000000",
    onChainFeeEth: "10000000000000000",
    executionStatus: "confirmed",
    confirmationStatus: "confirmed",
    reconciliationStatus: "reconciled",
    usdValuationStatus: "available",
    tradeUsdAmount: "2500.00000000",
    confirmedAt: new Date("2026-12-05T11:00:00.000Z"),
    createdAt: new Date("2026-12-05T10:59:00.000Z"),
    ledgerReconciliationStatus: "reconciled",
    ledgerFeeAmountRaw: "10000000000000000",
    ledgerFeeUsdAmount: "25.00000000",
    ledgerUsdValuationStatus: "available",
    ...overrides,
  };
}

describe("Phase 3.1 Task A: Display-Grade Financial Integrity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDbState.solanaTrade = null;
    mockDbState.evmTrade = null;
    mockDbState.existingLedger = null;
    mockDbState.existingActivity = null;
    mockDbState.ledgerInserts = 0;
    mockDbState.activityInserts = 0;
  });

  it("includes verified/reconciled Solana and independently verified EVM records accurately", () => {
    const result = computeVerifiedTraderFinancials({
      solanaCandidates: [makeVerifiedSolana()],
      evmCandidates: [
        makeVerifiedEvm(),
        makeVerifiedEvm({
          id: "evm_verified_sell",
          direction: "sell",
          actualInputAmount: "1000000000000000000000",
          actualOutputAmount: "1980000000000000000",
          onChainFeeEth: "20000000000000000",
          ledgerFeeAmountRaw: "20000000000000000",
          tradeUsdAmount: "5000.00000000",
          ledgerFeeUsdAmount: "50.00000000",
        }),
      ],
    });

    expect(result.summary.confirmedTradesCount).toBe(3);
    expect(result.summary.byNetwork.solana).toMatchObject({
      confirmedTradesCount: 1,
      volumeRaw: "2000000000",
      feesPaidRaw: "20000000",
      feesPaidUsd: "3.00000000",
      volumeUsd: "300.00000000",
      valuationStatus: "available",
    });
    expect(result.summary.byNetwork.robinhood).toMatchObject({
      confirmedTradesCount: 2,
      // buy: 1e18 + sell: (1.98e18 + 0.02e18 = 2e18) = 3e18
      volumeRaw: "3000000000000000000",
      feesPaidRaw: "30000000000000000",
      feesPaidUsd: "75.00000000",
      volumeUsd: "7500.00000000",
      valuationStatus: "available",
    });
    expect(result.summary.byProductCategory.spot).toMatchObject({
      confirmedTradesCount: 3,
      volumeUsd: "7800.00000000",
      valuationStatus: "available",
    });
    expect(result.verifiedTrades).toHaveLength(3);
  });

  it("excludes unverified, rejected, legacy, and mismatched records completely", () => {
    const result = computeVerifiedTraderFinancials({
      solanaCandidates: [
        // Unverified (prepared / pending)
        makeVerifiedSolana({
          id: "sol_pending",
          executionStatus: "prepared",
          confirmationStatus: "unconfirmed",
          reconciliationStatus: "pending",
        }),
        // Rejected (failed)
        makeVerifiedSolana({
          id: "sol_failed",
          executionStatus: "failed",
          confirmationStatus: "failed",
          reconciliationStatus: "failed",
        }),
        // Mismatched
        makeVerifiedSolana({
          id: "sol_mismatch",
          reconciliationStatus: "mismatch",
          ledgerReconciliationStatus: "mismatch",
        }),
        // Legacy / confirmed without reconciled ledger
        makeVerifiedSolana({
          id: "sol_legacy_no_ledger",
          ledgerReconciliationStatus: null,
          ledgerFeeAmountRaw: null,
        }),
        // Confirmed without confirmationStatus = confirmed
        makeVerifiedSolana({
          id: "sol_unconfirmed_status",
          confirmationStatus: "unconfirmed",
        }),
      ],
      evmCandidates: [
        makeVerifiedEvm({
          id: "evm_pending",
          executionStatus: "submitted",
          confirmationStatus: "unconfirmed",
          reconciliationStatus: "pending",
        }),
        makeVerifiedEvm({
          id: "evm_failed",
          executionStatus: "failed",
          confirmationStatus: "reverted",
          reconciliationStatus: "failed",
        }),
        makeVerifiedEvm({
          id: "evm_mismatch",
          reconciliationStatus: "mismatch",
        }),
        makeVerifiedEvm({
          id: "evm_no_ledger",
          ledgerReconciliationStatus: null,
          ledgerFeeAmountRaw: null,
        }),
      ],
    });

    expect(result.summary.confirmedTradesCount).toBe(0);
    expect(result.summary.byNetwork.solana).toMatchObject({
      confirmedTradesCount: 0,
      volumeRaw: "0",
      feesPaidRaw: "0",
      valuationStatus: "zero",
    });
    expect(result.summary.byNetwork.robinhood).toMatchObject({
      confirmedTradesCount: 0,
      volumeRaw: "0",
      feesPaidRaw: "0",
      valuationStatus: "zero",
    });
    expect(result.verifiedTrades).toHaveLength(0);
  });

  it("never falls back to quoted values when actual Solana notional is unavailable", () => {
    const result = computeVerifiedTraderFinancials({
      solanaCandidates: [
        makeVerifiedSolana({
          id: "sol_no_actual_notional",
          usdValuationStatus: "unavailable",
          tradeUsdAmount: null,
          ledgerAuditMetadata: JSON.stringify({
            quotedGrossSolAmount: "9999999999",
            verifiedGrossSolAmount: null,
          }),
        }),
      ],
      evmCandidates: [],
    });

    expect(result.summary.confirmedTradesCount).toBe(1);
    expect(result.summary.byNetwork.solana.volumeRaw).toBeNull();
    expect(result.summary.byNetwork.solana.volumeUsd).toBeNull();
    expect(result.summary.byNetwork.solana.valuationStatus).toBe("unavailable");
    expect(result.summary.byNetwork.solana.feesPaidRaw).toBe("20000000");
    expect(result.verifiedTrades[0]?.amountRaw).toBeNull();
  });

  it("excludes EVM records unless independently verified with actual execution amounts", () => {
    const result = computeVerifiedTraderFinancials({
      solanaCandidates: [makeVerifiedSolana()],
      evmCandidates: [
        // Missing actualInputAmount
        makeVerifiedEvm({
          id: "evm_missing_input",
          actualInputAmount: null,
        }),
        // Missing actualOutputAmount
        makeVerifiedEvm({
          id: "evm_missing_output",
          actualOutputAmount: null,
        }),
        // Missing onChainFeeEth
        makeVerifiedEvm({
          id: "evm_missing_fee",
          onChainFeeEth: null,
        }),
      ],
    });

    // Solana verification does NOT validate EVM records
    expect(result.summary.confirmedTradesCount).toBe(1);
    expect(result.summary.byNetwork.solana.confirmedTradesCount).toBe(1);
    expect(result.summary.byNetwork.robinhood.confirmedTradesCount).toBe(0);
    expect(result.summary.byNetwork.robinhood.valuationStatus).toBe("zero");
  });

  it("keeps creator financial aggregates excluded until creator attribution audit passes", () => {
    const creatorFees = getExcludedCreatorFinancialAggregates();
    expect(creatorFees).toEqual({
      totalAttributedTradesCount: 0,
      status: "excluded",
      byNetwork: {
        solana: {
          network: "solana",
          attributedTradesCount: 0,
          feesEarnedRaw: null,
          feeAssetSymbol: "WSOL",
          feeAssetDecimals: 9,
          feesEarnedUsd: null,
          valuationStatus: "unavailable",
        },
        robinhood: {
          network: "robinhood",
          attributedTradesCount: 0,
          feesEarnedRaw: null,
          feeAssetSymbol: "ETH",
          feeAssetDecimals: 18,
          feesEarnedUsd: null,
          valuationStatus: "unavailable",
        },
      },
    });
  });

  it("prevents Solana and EVM replay from making an ineligible or quote-fallback record eligible", async () => {
    // 1. Solana replay on confirmed row with unverified/pending reconciliationStatus
    mockDbState.solanaTrade = {
      id: "sol_ineligible_replay",
      userId: "user_1",
      txSignature: "5".repeat(88),
      executionStatus: "confirmed",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      hafnirFeeAmount: "1000000",
      onChainFeeDelta: null,
    };

    const solReplay = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "sol_ineligible_replay",
      txSignature: "5".repeat(88),
    });
    expect(solReplay.ok).toBe(false);
    expect(mockDbState.ledgerInserts).toBe(0);

    // 2. EVM replay on reconciled row missing actualInputAmount (must not fall back to expectedInputAmount)
    mockDbState.evmTrade = {
      id: "evm_ineligible_replay",
      userId: "user_1",
      txHash: `0x${"a".repeat(64)}`,
      direction: "buy",
      expectedInputAmount: "1000000000000000000",
      actualInputAmount: null,
      actualOutputAmount: "5000000",
      onChainFeeEth: "10000000000000000",
      executionStatus: "confirmed",
      confirmationStatus: "confirmed",
      reconciliationStatus: "reconciled",
    };

    const evmReplay = await confirmAndReconcileEvmTrade("user_1", {
      network: "robinhood",
      tradeId: "evm_ineligible_replay",
      txHash: `0x${"a".repeat(64)}`,
    });
    expect(evmReplay.ok).toBe(false);
    expect(mockDbState.ledgerInserts).toBe(0);
  });

  it("static safeguard: financial aggregate modules and routes never reference raw quote or expected-fee fields", () => {
    const repoRoot = process.cwd();
    const guardedFiles = [
      "src/lib/services/financial-aggregates.ts",
      "src/lib/services/profile-read.ts",
      "src/lib/services/dashboard.ts",
      "src/lib/services/portfolio.ts",
      "src/lib/services/activity.ts",
      "src/app/api/profile/[username]/trader/route.ts",
      "src/app/api/profile/[username]/creator/route.ts",
    ];

    const forbiddenQuoteFields = [
      "grossSolAmount",
      "hafnirFeeAmount",
      "expectedInputAmount",
      "expectedOutputAmount",
      "expectedFeeEth",
    ];

    for (const relPath of guardedFiles) {
      const content = fs.readFileSync(path.join(repoRoot, relPath), "utf8");
      for (const field of forbiddenQuoteFields) {
        expect(
          content.includes(field),
          `${relPath} must not reference quote/expected-fee field '${field}'`,
        ).toBe(false);
      }
    }

    // Verify profile-read delegates to the authoritative financial-aggregates module
    const profileReadContent = fs.readFileSync(
      path.join(repoRoot, "src/lib/services/profile-read.ts"),
      "utf8",
    );
    expect(profileReadContent).toContain("@/lib/services/financial-aggregates");
    expect(profileReadContent).toContain("getAuthoritativeTraderFinancials");
    expect(profileReadContent).toContain(
      "getExcludedCreatorFinancialAggregates",
    );
  });
});
