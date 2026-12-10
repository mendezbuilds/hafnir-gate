import { describe, expect, it } from "vitest";
import {
  computeLeaderboardRankings,
  detectSuspiciousPatternsForUser,
  getCompetitionById,
  type LeaderboardEvmCandidate,
  type LeaderboardQuery,
  type LeaderboardSolanaCandidate,
  type LeaderboardUserRecord,
  type QualifyingTrade,
} from "@/lib/services/leaderboard";

const BASE_NOW_MS = new Date("2026-12-08T12:00:00.000Z").getTime();

const DEFAULT_FILTERS: LeaderboardQuery = {
  page: 1,
  limit: 20,
  network: "all",
  product: "all",
  window: "all",
  includeFlagged: true,
};

function makeUser(
  id: string,
  overrides: Partial<LeaderboardUserRecord> = {},
): LeaderboardUserRecord {
  return {
    id,
    name: `User ${id}`,
    username: `trader_${id}`,
    image: null,
    isPublicProfile: true,
    accountStatus: "active",
    canTrade: true,
    ...overrides,
  };
}

function makeSolTrade(
  overrides: Partial<LeaderboardSolanaCandidate> = {},
): LeaderboardSolanaCandidate {
  return {
    id: "sol_1",
    userId: "u1",
    idempotencyKey: "idem_sol_1",
    productCategory: "spot",
    direction: "buy",
    tokenMint: "MintABC11111111111111111111111111111111111",
    txSignature: "5sig1111111111111111111111111111111111111111",
    executionStatus: "confirmed",
    confirmationStatus: "confirmed",
    reconciliationStatus: "reconciled",
    onChainFeeDelta: "10000000",
    usdValuationStatus: "available",
    tradeUsdAmount: "500.00000000",
    confirmedAt: new Date(BASE_NOW_MS - 60 * 60 * 1000),
    createdAt: new Date(BASE_NOW_MS - 61 * 60 * 1000),
    ledgerReconciliationStatus: "reconciled",
    ledgerFeeAmountRaw: "10000000",
    ledgerFeeUsdAmount: "5.00000000",
    ledgerUsdValuationStatus: "available",
    ledgerAuditMetadata: JSON.stringify({
      verifiedGrossSolAmount: "2000000000",
    }),
    ledgerCreatorUserId: null,
    ...overrides,
  };
}

function makeEvmTrade(
  overrides: Partial<LeaderboardEvmCandidate> = {},
): LeaderboardEvmCandidate {
  return {
    id: "evm_1",
    userId: "u2",
    idempotencyKey: "idem_evm_1",
    productCategory: "trench",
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
    tradeUsdAmount: "300.00000000",
    confirmedAt: new Date(BASE_NOW_MS - 2 * 60 * 60 * 1000),
    createdAt: new Date(BASE_NOW_MS - 121 * 60 * 1000),
    ledgerReconciliationStatus: "reconciled",
    ledgerFeeAmountRaw: "2000000000000000",
    ledgerFeeUsdAmount: "3.00000000",
    ledgerUsdValuationStatus: "available",
    ledgerCreatorUserId: null,
    ...overrides,
  };
}

describe("Phase 3.4: Anti-Abuse & Leaderboard Engine", () => {
  it("prevents duplicate execution counting by tradeId, txReference, and idempotencyKey", () => {
    const users = [makeUser("u1")];
    const res = computeLeaderboardRankings({
      users,
      solanaCandidates: [
        makeSolTrade({
          id: "sol_1",
          txSignature: "5sigA",
          idempotencyKey: "idemA",
          tradeUsdAmount: "100.00000000",
        }),
        makeSolTrade({
          id: "sol_1",
          txSignature: "5sigB",
          idempotencyKey: "idemB",
          tradeUsdAmount: "100.00000000",
        }),
        makeSolTrade({
          id: "sol_2",
          txSignature: "5sigA",
          idempotencyKey: "idemC",
          tradeUsdAmount: "100.00000000",
        }),
        makeSolTrade({
          id: "sol_3",
          txSignature: "5sigC",
          idempotencyKey: "idemA",
          tradeUsdAmount: "100.00000000",
        }),
      ],
      evmCandidates: [],
      filters: DEFAULT_FILTERS,
      viewerUserId: "u1",
      nowMs: BASE_NOW_MS,
    });

    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.qualifyingTradesCount).toBe(1);
    expect(res.items[0]?.qualifyingVolumeUsd).toBe("100.00000000");
    expect(res.viewer?.exclusionReasons.duplicate_execution).toBe(3);
  });

  it("excludes unreconciled, failed, reversed, prepared, and perp trades with transparent reasons", () => {
    const users = [makeUser("u1")];
    const res = computeLeaderboardRankings({
      users,
      solanaCandidates: [
        makeSolTrade({ id: "sol_ok", tradeUsdAmount: "200.00000000" }),
        makeSolTrade({
          id: "sol_prep",
          txSignature: "5sigPrep",
          idempotencyKey: "kPrep",
          executionStatus: "prepared",
          confirmationStatus: "unconfirmed",
          reconciliationStatus: "pending",
        }),
        makeSolTrade({
          id: "sol_fail",
          txSignature: "5sigFail",
          idempotencyKey: "kFail",
          executionStatus: "failed",
          confirmationStatus: "failed",
          reconciliationStatus: "failed",
        }),
        makeSolTrade({
          id: "sol_rev",
          txSignature: "5sigRev",
          idempotencyKey: "kRev",
          executionStatus: "reversed",
          reconciliationStatus: "reversed",
        }),
        makeSolTrade({
          id: "sol_mismatch",
          txSignature: "5sigMis",
          idempotencyKey: "kMis",
          reconciliationStatus: "mismatch",
        }),
        makeSolTrade({
          id: "sol_no_ledger",
          txSignature: "5sigNoLed",
          idempotencyKey: "kNoLed",
          ledgerReconciliationStatus: null,
        }),
        makeSolTrade({
          id: "sol_perp",
          txSignature: "5sigPerp",
          idempotencyKey: "kPerp",
          productCategory: "perp",
        }),
      ],
      evmCandidates: [],
      filters: DEFAULT_FILTERS,
      viewerUserId: "u1",
      nowMs: BASE_NOW_MS,
    });

    expect(res.items[0]?.qualifyingTradesCount).toBe(1);
    expect(res.items[0]?.qualifyingVolumeUsd).toBe("200.00000000");
    expect(res.viewer?.exclusionReasons).toEqual({
      unconfirmed_execution: 1,
      failed_or_reversed_execution: 2,
      unreconciled_execution: 1,
      missing_or_unreconciled_fee_ledger: 1,
      unsupported_product_category: 1,
    });
  });

  it("handles reversals and corrections deterministically on re-evaluation", () => {
    const users = [makeUser("u1"), makeUser("u2")];
    const initial = computeLeaderboardRankings({
      users,
      solanaCandidates: [
        makeSolTrade({
          id: "sol_1",
          userId: "u1",
          tradeUsdAmount: "500.00000000",
        }),
      ],
      evmCandidates: [
        makeEvmTrade({
          id: "evm_1",
          userId: "u2",
          tradeUsdAmount: "300.00000000",
        }),
      ],
      filters: DEFAULT_FILTERS,
      nowMs: BASE_NOW_MS,
    });
    expect(initial.items[0]?.username).toBe("trader_u1");

    // Reversal of sol_1 + upward correction of evm_1
    const afterCorrection = computeLeaderboardRankings({
      users,
      solanaCandidates: [
        makeSolTrade({
          id: "sol_1",
          userId: "u1",
          executionStatus: "reversed",
          reconciliationStatus: "reversed",
          tradeUsdAmount: "500.00000000",
        }),
      ],
      evmCandidates: [
        makeEvmTrade({
          id: "evm_1",
          userId: "u2",
          tradeUsdAmount: "350.00000000",
        }),
      ],
      filters: DEFAULT_FILTERS,
      viewerUserId: "u1",
      nowMs: BASE_NOW_MS,
    });

    expect(afterCorrection.items).toHaveLength(1);
    expect(afterCorrection.items[0]?.username).toBe("trader_u2");
    expect(afterCorrection.items[0]?.qualifyingVolumeUsd).toBe("350.00000000");
    expect(afterCorrection.viewer?.eligibilityStatus).toBe("ineligible");
    expect(
      afterCorrection.viewer?.exclusionReasons.failed_or_reversed_execution,
    ).toBe(1);
  });

  it("detects self-trading, rapid round-trip wash trading, high frequency, and volume spikes and flags for review", () => {
    const baseTrade = (
      idx: number,
      overrides: Partial<QualifyingTrade> = {},
    ): QualifyingTrade => ({
      tradeId: `t_${idx}`,
      userId: "u_sus",
      network: "solana",
      productCategory: "spot",
      direction: idx % 2 === 0 ? "buy" : "sell",
      tokenAddress: "MintWash",
      txReference: `sig_${idx}`,
      tradeUsdScaled: BigInt(100) * BigInt(100_000_000),
      tradeUsdAmount: "100.00000000",
      confirmedAtMs: BASE_NOW_MS - (20 - idx) * 10_000,
      confirmedAtIso: new Date(
        BASE_NOW_MS - (20 - idx) * 10_000,
      ).toISOString(),
      creatorUserId: null,
      ...overrides,
    });

    const trades: QualifyingTrade[] = [
      ...Array.from({ length: 10 }, (_, i) =>
        baseTrade(i, {
          creatorUserId: i === 0 ? "u_sus" : null,
        }),
      ),
      baseTrade(10, {
        tradeUsdScaled: BigInt(2000) * BigInt(100_000_000),
        tradeUsdAmount: "2000.00000000",
      }),
    ];

    const flags = detectSuspiciousPatternsForUser("u_sus", trades);
    const codes = flags.map((f) => f.code);
    expect(codes).toContain("self_trade_creator_token");
    expect(codes).toContain("rapid_round_trip_wash");
    expect(codes).toContain("high_frequency_repeat_pattern");
    expect(codes).toContain("abnormal_volume_spike");

    const users = [makeUser("u_sus"), makeUser("u_clean")];
    const rankedWithFlagged = computeLeaderboardRankings({
      users,
      solanaCandidates: [
        makeSolTrade({
          id: "s1",
          userId: "u_sus",
          txSignature: "5sig1",
          idempotencyKey: "k1",
          direction: "buy",
          tradeUsdAmount: "500.00000000",
          ledgerCreatorUserId: "u_sus",
        }),
        makeSolTrade({
          id: "s2",
          userId: "u_clean",
          txSignature: "5sig2",
          idempotencyKey: "k2",
          direction: "buy",
          tradeUsdAmount: "200.00000000",
        }),
      ],
      evmCandidates: [],
      filters: { ...DEFAULT_FILTERS, includeFlagged: true },
      nowMs: BASE_NOW_MS,
    });
    expect(rankedWithFlagged.items[0]?.reviewStatus).toBe("flagged_for_review");
    expect(rankedWithFlagged.items[0]?.suspiciousFlagsCount).toBe(1);

    const rankedCleanOnly = computeLeaderboardRankings({
      users,
      solanaCandidates: [
        makeSolTrade({
          id: "s1",
          userId: "u_sus",
          txSignature: "5sig1",
          idempotencyKey: "k1",
          direction: "buy",
          tradeUsdAmount: "500.00000000",
          ledgerCreatorUserId: "u_sus",
        }),
        makeSolTrade({
          id: "s2",
          userId: "u_clean",
          txSignature: "5sig2",
          idempotencyKey: "k2",
          direction: "buy",
          tradeUsdAmount: "200.00000000",
        }),
      ],
      evmCandidates: [],
      filters: { ...DEFAULT_FILTERS, includeFlagged: false },
      nowMs: BASE_NOW_MS,
    });
    expect(rankedCleanOnly.items).toHaveLength(1);
    expect(rankedCleanOnly.items[0]?.username).toBe("trader_u_clean");
  });

  it("enforces privacy, deterministic tie-breaking, pagination, time windows, and competition eligibility", () => {
    const users = [
      makeUser("u_b", { isPublicProfile: false }),
      makeUser("u_a", { isPublicProfile: true }),
      makeUser("u_restricted", { accountStatus: "restricted", canTrade: false }),
    ];

    const res = computeLeaderboardRankings({
      users,
      solanaCandidates: [
        makeSolTrade({
          id: "s_a",
          userId: "u_a",
          txSignature: "5sigA",
          idempotencyKey: "kA",
          tradeUsdAmount: "300.00000000",
          confirmedAt: new Date(BASE_NOW_MS - 3 * 60 * 60 * 1000),
        }),
        makeSolTrade({
          id: "s_b",
          userId: "u_b",
          txSignature: "5sigB",
          idempotencyKey: "kB",
          tradeUsdAmount: "300.00000000",
          confirmedAt: new Date(BASE_NOW_MS - 1 * 60 * 60 * 1000),
        }),
        makeSolTrade({
          id: "s_r",
          userId: "u_restricted",
          txSignature: "5sigR",
          idempotencyKey: "kR",
          tradeUsdAmount: "9999.00000000",
        }),
        makeSolTrade({
          id: "s_old",
          userId: "u_a",
          txSignature: "5sigOld",
          idempotencyKey: "kOld",
          tradeUsdAmount: "1000.00000000",
          confirmedAt: new Date(BASE_NOW_MS - 10 * 24 * 60 * 60 * 1000),
        }),
      ],
      evmCandidates: [],
      filters: { ...DEFAULT_FILTERS, window: "24h", page: 1, limit: 1 },
      competition: getCompetitionById("hafnir-solana-open"),
      viewerUserId: "u_restricted",
      nowMs: BASE_NOW_MS,
    });

    expect(res.pagination).toEqual({
      page: 1,
      limit: 1,
      total: 2,
      totalPages: 2,
      hasMore: true,
    });
    // Tie broken by earlier lastConfirmedAt (u_a beat u_b)
    expect(res.items[0]?.rank).toBe(1);
    expect(res.items[0]?.username).toBe("trader_u_a");

    // Page 2 shows u_b anonymized since isPublicProfile = false
    const page2 = computeLeaderboardRankings({
      users,
      solanaCandidates: [
        makeSolTrade({
          id: "s_a",
          userId: "u_a",
          txSignature: "5sigA",
          idempotencyKey: "kA",
          tradeUsdAmount: "300.00000000",
          confirmedAt: new Date(BASE_NOW_MS - 3 * 60 * 60 * 1000),
        }),
        makeSolTrade({
          id: "s_b",
          userId: "u_b",
          txSignature: "5sigB",
          idempotencyKey: "kB",
          tradeUsdAmount: "300.00000000",
          confirmedAt: new Date(BASE_NOW_MS - 1 * 60 * 60 * 1000),
        }),
      ],
      evmCandidates: [],
      filters: { ...DEFAULT_FILTERS, window: "24h", page: 2, limit: 1 },
      competition: getCompetitionById("hafnir-solana-open"),
      viewerUserId: "u_a",
      nowMs: BASE_NOW_MS,
    });
    expect(page2.items[0]?.rank).toBe(2);
    expect(page2.items[0]?.username).toBeNull();
    expect(page2.items[0]?.traderLabel).toBe("Trader #u_b");

    // Restricted user excluded from rankings and informed of reason
    expect(res.viewer?.eligibilityStatus).toBe("ineligible");
    expect(res.viewer?.rank).toBeNull();
    expect(res.competition?.economicsStatus).toBe("not_configured");
    expect(res.competition?.entryFee).toBeNull();
    expect(res.competition?.rewardPool).toBeNull();
  });
});
