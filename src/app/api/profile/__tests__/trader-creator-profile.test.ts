import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  evmTradeExecution,
  nativeTokenLaunch,
  platformActivity,
  solanaTradeExecution,
} from "@/lib/db/schema";

const { mockGetServerSession, mockDb, state } = vi.hoisted(() => {
  const s = {
    sessionUserId: null as string | null,
    targetUser: null as Record<string, unknown> | null,
    solTrades: [] as Array<Record<string, unknown>>,
    evmTrades: [] as Array<Record<string, unknown>>,
    tradingActivity: [] as Array<Record<string, unknown>>,
    launchCountAgg: [{ total: 0, graduated: 0 }],
    launchRows: [] as Array<{
      launch: Record<string, unknown>;
      asset: Record<string, unknown> | null;
    }>,
    launchpadActivity: [] as Array<Record<string, unknown>>,
    capturedLimit: null as number | null,
    capturedOffset: null as number | null,
  };

  function makeSelectChain(shape: Record<string, unknown>) {
    let fromTable: unknown = null;
    let hasLeftJoin = false;
    let limitVal: number | null = null;
    let offsetVal: number | null = null;

    const resolve = () => {
      if (fromTable === solanaTradeExecution) {
        return s.solTrades;
      }
      if (fromTable === evmTradeExecution) {
        return s.evmTrades;
      }
      if (fromTable === nativeTokenLaunch) {
        if ("total" in shape) return s.launchCountAgg;
        if (hasLeftJoin || "launch" in shape) {
          const start = offsetVal ?? 0;
          const end = limitVal !== null ? start + limitVal : undefined;
          return s.launchRows.slice(start, end);
        }
        return [];
      }
      if (fromTable === platformActivity) {
        const source =
          s.launchpadActivity.length > 0 && s.tradingActivity.length === 0
            ? s.launchpadActivity
            : s.tradingActivity;
        if ("count" in shape) return [{ count: source.length }];
        const start = offsetVal ?? 0;
        const end = limitVal !== null ? start + limitVal : undefined;
        return source.slice(start, end);
      }
      return [];
    };

    const chain = {
      from: vi.fn((tbl: unknown) => {
        fromTable = tbl;
        return chain;
      }),
      innerJoin: vi.fn(() => chain),
      leftJoin: vi.fn(() => {
        hasLeftJoin = true;
        return chain;
      }),
      where: vi.fn(() => chain),
      groupBy: vi.fn(() => chain),
      orderBy: vi.fn(() => chain),
      limit: vi.fn((n: number) => {
        limitVal = n;
        s.capturedLimit = n;
        return chain;
      }),
      offset: vi.fn((n: number) => {
        offsetVal = n;
        s.capturedOffset = n;
        return chain;
      }),
      then: (res: (v: unknown) => void, rej?: (e: unknown) => void) =>
        Promise.resolve(resolve()).then(res, rej),
    };
    return chain;
  }

  const db = {
    query: {
      user: {
        findFirst: vi.fn(async () => s.targetUser),
      },
    },
    select: vi.fn((shape?: Record<string, unknown>) =>
      makeSelectChain(shape ?? {}),
    ),
  };

  return {
    mockGetServerSession: vi.fn(async () =>
      s.sessionUserId ? { user: { id: s.sessionUserId } } : null,
    ),
    mockDb: db,
    state: s,
  };
});

vi.mock("@/lib/auth/session", () => ({
  getServerSession: mockGetServerSession,
}));

vi.mock("@/lib/db", () => ({
  getDb: () => mockDb,
}));

import { GET as getPublicProfile } from "../[username]/route";
import { GET as getTraderProfile } from "../[username]/trader/route";
import { GET as getCreatorProfile } from "../[username]/creator/route";

function makeGetReq(url: string): NextRequest {
  return new NextRequest(url, { method: "GET" });
}

describe("Milestone 2.4: Unified Trader & Creator Profile Read APIs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.sessionUserId = null;
    state.targetUser = {
      id: "user_1",
      name: "Alex Mercer",
      username: "alex_hf",
      image: null,
      bio: "Solana & Robinhood builder",
      websiteUrl: "https://hafnir.io/",
      xHandle: "alex_hf",
      isPublicProfile: true,
      accountStatus: "active",
      platformRole: "user",
      canTrade: true,
      canCreateTokens: true,
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
    };
    state.solTrades = [];
    state.evmTrades = [];
    state.tradingActivity = [];
    state.launchCountAgg = [{ total: 0, graduated: 0 }];
    state.launchRows = [];
    state.launchpadActivity = [];
    state.capturedLimit = null;
    state.capturedOffset = null;
  });

  it("enforces public/private profile boundaries and never leaks private fields to public viewers", async () => {
    // 1. Public profile: accessible unauthenticated, no capabilities/email/id leaked
    const pubRes = await getPublicProfile(
      makeGetReq("http://localhost:3000/api/profile/Alex_HF"),
      { params: Promise.resolve({ username: "Alex_HF" }) },
    );
    expect(pubRes.status).toBe(200);
    const pubBody = (await pubRes.json()) as { profile: Record<string, unknown> };
    expect(pubBody.profile).toMatchObject({
      username: "alex_hf",
      name: "Alex Mercer",
      isPublicProfile: true,
      isOwner: false,
    });
    expect(pubBody.profile.id).toBeUndefined();
    expect(pubBody.profile.email).toBeUndefined();
    expect(pubBody.profile.capabilities).toBeUndefined();

    // 2. Private profile: blocked for unauthenticated & cross-user viewers (403)
    state.targetUser = { ...state.targetUser, isPublicProfile: false };

    const anonPrivate = await getPublicProfile(
      makeGetReq("http://localhost:3000/api/profile/alex_hf"),
      { params: Promise.resolve({ username: "alex_hf" }) },
    );
    expect(anonPrivate.status).toBe(403);

    state.sessionUserId = "other_user_99";
    const crossUserPrivate = await getTraderProfile(
      makeGetReq("http://localhost:3000/api/profile/alex_hf/trader"),
      { params: Promise.resolve({ username: "alex_hf" }) },
    );
    expect(crossUserPrivate.status).toBe(403);

    // 3. Owner can read their own private profile and receives capabilities
    state.sessionUserId = "user_1";
    const ownerRes = await getPublicProfile(
      makeGetReq("http://localhost:3000/api/profile/alex_hf"),
      { params: Promise.resolve({ username: "alex_hf" }) },
    );
    expect(ownerRes.status).toBe(200);
    const ownerBody = (await ownerRes.json()) as {
      profile: { isOwner: boolean; capabilities?: Record<string, unknown> };
    };
    expect(ownerBody.profile.isOwner).toBe(true);
    expect(ownerBody.profile.capabilities).toEqual({
      accountStatus: "active",
      platformRole: "user",
      canTrade: true,
      canCreateTokens: true,
    });
  });

  it("returns 400 for invalid username and 404 for unknown username", async () => {
    const badRes = await getPublicProfile(
      makeGetReq("http://localhost:3000/api/profile/!!"),
      { params: Promise.resolve({ username: "!!" }) },
    );
    expect(badRes.status).toBe(400);

    state.targetUser = null;
    const missingRes = await getPublicProfile(
      makeGetReq("http://localhost:3000/api/profile/missing_user"),
      { params: Promise.resolve({ username: "missing_user" }) },
    );
    expect(missingRes.status).toBe(404);
  });

  it("distinguishes genuine zero values from unavailable product/market data on ordinary accounts", async () => {
    const traderRes = await getTraderProfile(
      makeGetReq("http://localhost:3000/api/profile/alex_hf/trader"),
      { params: Promise.resolve({ username: "alex_hf" }) },
    );
    expect(traderRes.status).toBe(200);
    const traderBody = (await traderRes.json()) as {
      summary: {
        confirmedTradesCount: number;
        byProductCategory: Record<
          string,
          { confirmedTradesCount: number; volumeUsd: string | null; valuationStatus: string }
        >;
      };
    };
    expect(traderBody.summary.confirmedTradesCount).toBe(0);
    expect(traderBody.summary.byProductCategory.spot).toMatchObject({
      confirmedTradesCount: 0,
      volumeUsd: "0.00000000",
      valuationStatus: "zero",
    });
    expect(traderBody.summary.byProductCategory.trench).toMatchObject({
      confirmedTradesCount: 0,
      volumeUsd: null,
      valuationStatus: "unavailable",
    });
    expect(traderBody.summary.byProductCategory.perp).toMatchObject({
      confirmedTradesCount: 0,
      volumeUsd: null,
      valuationStatus: "unavailable",
    });
  });

  it("aggregates confirmed Solana & Robinhood trading volume and supports pagination and filtering", async () => {
    state.solTrades = [
      {
        id: "sol_1",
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
      },
    ];
    state.evmTrades = [
      {
        id: "evm_1",
        direction: "buy",
        tokenAddress: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
        txHash: `0x${"a".repeat(64)}`,
        actualInputAmount: "1000000000000000000",
        actualOutputAmount: "5000000",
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
      },
    ];

    const res = await getTraderProfile(
      makeGetReq(
        "http://localhost:3000/api/profile/alex_hf/trader?page=1&limit=1&sort=newest",
      ),
      { params: Promise.resolve({ username: "alex_hf" }) },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      summary: {
        confirmedTradesCount: number;
        byProductCategory: { spot: { volumeUsd: string; valuationStatus: string } };
        byNetwork: {
          solana: { volumeRaw: string; feesPaidUsd: string };
          robinhood: { volumeRaw: string; feesPaidUsd: string };
        };
      };
      trades: { items: Array<{ tradeId: string }>; total: number; hasMore: boolean };
    };

    expect(body.summary.confirmedTradesCount).toBe(2);
    expect(body.summary.byProductCategory.spot.volumeUsd).toBe("2800.00000000");
    expect(body.summary.byProductCategory.spot.valuationStatus).toBe("available");
    expect(body.summary.byNetwork.solana.feesPaidUsd).toBe("3.00000000");
    expect(body.summary.byNetwork.robinhood.feesPaidUsd).toBe("25.00000000");
    expect(body.trades.total).toBe(2);
    expect(body.trades.hasMore).toBe(true);
    expect(body.trades.items).toHaveLength(1);
    expect(body.trades.items[0]?.tradeId).toBe("evm_1"); // newest first

    // Invalid query params return 400
    const badQuery = await getTraderProfile(
      makeGetReq("http://localhost:3000/api/profile/alex_hf/trader?limit=500"),
      { params: Promise.resolve({ username: "alex_hf" }) },
    );
    expect(badQuery.status).toBe(400);
  });

  it("returns creator launches, excludes creator fee aggregates until audited, and shows honest performance", async () => {
    state.launchCountAgg = [{ total: 2, graduated: 1 }];
    state.launchRows = [
      {
        launch: {
          id: "launch_sol_1",
          network: "solana",
          launchMechanism: "bonding_curve",
          launchProvider: "meteora_dbc",
          tokenMintAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
          tokenName: "Hafnir Alpha",
          tokenSymbol: "HALP",
          decimals: 9,
          initialSupply: "1000000000",
          graduated: true,
          txSignature: "5".repeat(88),
          confirmedAt: new Date("2026-12-04T12:00:00.000Z"),
        },
        asset: {
          priceUsd: 0.015,
          liquidityUsd: 45000,
          volume24hUsd: 120000,
          change24hPct: 12.5,
          bondingCurveProgressPct: 100,
          verificationStatus: "verified",
          riskStatus: "low",
          tradabilityStatus: "tradable",
          lastMarketDataUpdatedAt: new Date("2026-12-05T11:00:00.000Z"),
        },
      },
      {
        launch: {
          id: "launch_rh_1",
          network: "robinhood",
          launchMechanism: "instant_pool",
          launchProvider: "uniswap_v3",
          tokenMintAddress: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
          tokenName: "RH Beta",
          tokenSymbol: "RHB",
          decimals: 18,
          initialSupply: "1000000",
          graduated: false,
          txSignature: `0x${"b".repeat(64)}`,
          confirmedAt: new Date("2026-12-05T08:00:00.000Z"),
        },
        asset: null, // unavailable market performance
      },
    ];
    state.launchpadActivity = [
      {
        id: "activity_launch_launch_sol_1_confirmed",
        category: "launchpad",
        eventType: "token_launch_confirmed",
        title: "Launched HALP",
        detail: "Confirmed Hafnir Alpha",
        metadata: JSON.stringify({ network: "solana", status: "confirmed", isFeeGenerating: false }),
        createdAt: new Date("2026-12-04T12:00:00.000Z"),
      },
    ];

    const res = await getCreatorProfile(
      makeGetReq("http://localhost:3000/api/profile/alex_hf/creator?page=1&limit=10"),
      { params: Promise.resolve({ username: "alex_hf" }) },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      summary: {
        confirmedLaunchesCount: number;
        graduatedLaunchesCount: number;
        attributedFees: {
          totalAttributedTradesCount: number;
          status: string;
          byNetwork: {
            solana: { feesEarnedRaw: string | null; feesEarnedUsd: string | null; valuationStatus: string };
            robinhood: { feesEarnedRaw: string | null; feesEarnedUsd: string | null; valuationStatus: string };
          };
        };
      };
      tokens: { items: Array<{ launchId: string; performance: { status: string; priceUsd: number | null } }> };
      activity: { items: Array<{ eventType: string }> };
    };

    expect(body.summary.confirmedLaunchesCount).toBe(2);
    expect(body.summary.graduatedLaunchesCount).toBe(1);
    expect(body.summary.attributedFees.totalAttributedTradesCount).toBe(0);
    expect(body.summary.attributedFees.status).toBe("excluded");
    expect(body.summary.attributedFees.byNetwork.solana).toMatchObject({
      feesEarnedRaw: null,
      feesEarnedUsd: null,
      valuationStatus: "unavailable",
    });
    expect(body.summary.attributedFees.byNetwork.robinhood).toMatchObject({
      feesEarnedRaw: null,
      feesEarnedUsd: null,
      valuationStatus: "unavailable",
    });
    expect(body.tokens.items[0]?.performance.status).toBe("available");
    expect(body.tokens.items[0]?.performance.priceUsd).toBe(0.015);
    expect(body.tokens.items[1]?.performance.status).toBe("unavailable");
    expect(body.tokens.items[1]?.performance.priceUsd).toBeNull();
    expect(body.activity.items[0]?.eventType).toBe("token_launch_confirmed");
  });

  it("derives trader USD volume from execution-level snapshots independently of fees and handles partial/unavailable states", async () => {
    // Solana: 2 verified trades, only 1 has an execution-level USD snapshot -> partial
    // Robinhood: 1 verified trade, 0 USD snapshots -> unavailable (null)
    state.solTrades = [
      {
        id: "sol_1",
        direction: "buy",
        tokenMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        txSignature: "5".repeat(88),
        executionStatus: "confirmed",
        confirmationStatus: "confirmed",
        reconciliationStatus: "reconciled",
        onChainFeeDelta: "15000000",
        usdValuationStatus: "available",
        tradeUsdAmount: "450.00000000",
        confirmedAt: new Date("2026-12-05T10:00:00.000Z"),
        createdAt: new Date("2026-12-05T09:59:00.000Z"),
        ledgerReconciliationStatus: "reconciled",
        ledgerFeeAmountRaw: "15000000",
        ledgerFeeUsdAmount: null,
        ledgerUsdValuationStatus: "unavailable",
        ledgerAuditMetadata: JSON.stringify({
          verifiedGrossSolAmount: "1500000000",
        }),
      },
      {
        id: "sol_2",
        direction: "buy",
        tokenMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        txSignature: "6".repeat(88),
        executionStatus: "confirmed",
        confirmationStatus: "confirmed",
        reconciliationStatus: "reconciled",
        onChainFeeDelta: "15000000",
        usdValuationStatus: "unavailable",
        tradeUsdAmount: null,
        confirmedAt: new Date("2026-12-05T10:05:00.000Z"),
        createdAt: new Date("2026-12-05T10:04:00.000Z"),
        ledgerReconciliationStatus: "reconciled",
        ledgerFeeAmountRaw: "15000000",
        ledgerFeeUsdAmount: null,
        ledgerUsdValuationStatus: "unavailable",
        ledgerAuditMetadata: JSON.stringify({
          verifiedGrossSolAmount: "1500000000",
        }),
      },
    ];
    state.evmTrades = [
      {
        id: "evm_1",
        direction: "buy",
        tokenAddress: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
        txHash: `0x${"c".repeat(64)}`,
        actualInputAmount: "1000000000000000000",
        actualOutputAmount: "5000000",
        onChainFeeEth: "10000000000000000",
        executionStatus: "confirmed",
        confirmationStatus: "confirmed",
        reconciliationStatus: "reconciled",
        usdValuationStatus: "unavailable",
        tradeUsdAmount: null,
        confirmedAt: new Date("2026-12-05T11:00:00.000Z"),
        createdAt: new Date("2026-12-05T10:59:00.000Z"),
        ledgerReconciliationStatus: "reconciled",
        ledgerFeeAmountRaw: "10000000000000000",
        ledgerFeeUsdAmount: null,
        ledgerUsdValuationStatus: "unavailable",
      },
    ];

    const res = await getTraderProfile(
      makeGetReq("http://localhost:3000/api/profile/alex_hf/trader"),
      { params: Promise.resolve({ username: "alex_hf" }) },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      summary: {
        confirmedTradesCount: number;
        byProductCategory: {
          spot: { volumeUsd: string | null; valuationStatus: string };
        };
        byNetwork: {
          solana: {
            volumeUsd: string | null;
            feesPaidUsd: string | null;
            valuationStatus: string;
          };
          robinhood: {
            volumeUsd: string | null;
            feesPaidUsd: string | null;
            valuationStatus: string;
          };
        };
      };
    };

    expect(body.summary.confirmedTradesCount).toBe(3);
    expect(body.summary.byNetwork.solana).toMatchObject({
      volumeUsd: "450.00000000",
      feesPaidUsd: null,
      valuationStatus: "partial",
    });
    expect(body.summary.byNetwork.robinhood).toMatchObject({
      volumeUsd: null,
      feesPaidUsd: null,
      valuationStatus: "unavailable",
    });
    expect(body.summary.byProductCategory.spot).toMatchObject({
      volumeUsd: "450.00000000",
      valuationStatus: "partial",
    });
  });
});
