import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeTradeRewardAllocations,
  type FeeLedgerRowForRewards,
} from "@/lib/services/rewards/ledger";
import {
  SOLANA_MAINNET_USDC_MINT,
  usdScaled8ToUsdcRaw,
  verifySolanaUsdcPayoutOnChain,
} from "@/lib/services/rewards/solana-usdc-verifier";
import { maskWalletAddress } from "@/lib/services/rewards/types";

const VALID_SOLANA = "So11111111111111111111111111111111111111112";
const OTHER_SOLANA = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const VALID_SIG =
  "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW";

function makeTradeFeeRow(
  overrides: Partial<FeeLedgerRowForRewards> = {},
): FeeLedgerRowForRewards {
  return {
    id: "fee_trade_1",
    network: "solana",
    solanaExecutionId: "exec_sol_1",
    evmExecutionId: null,
    launchId: null,
    direction: "buy",
    tokenAddress: "MintHafnir11111111111111111111111111111111",
    feeAssetAddress: VALID_SOLANA,
    feeAssetSymbol: "SOL",
    feeAssetDecimals: 9,
    feeAmountRaw: "1000000000", // 1.0 SOL actually received by HAFNIR (100 bps, Meteora 25 bps excluded)
    reconciliationStatus: "reconciled",
    usdValuationStatus: "available",
    feeAssetPriceUsd: "100.00000000",
    feeUsdAmount: "100.00000000",
    traderUserId: "u_trader",
    creatorUserId: "u_creator",
    referrerUserId: "u_referrer",
    confirmedAt: new Date("2026-12-25T10:00:00.000Z"),
    valuedAt: new Date("2026-12-25T10:00:00.000Z"),
    ...overrides,
  };
}

describe("Phase 2: Unified Rewards Math & Rules", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("splits HAFNIR token and outside token accurately with and without referrer (20% / 25% / 5%)", () => {
    // 1. HAFNIR token WITH referrer -> 20% + 25% + 5% = 50% (50% stays with HAFNIR)
    const hafnirWithRef = computeTradeRewardAllocations(makeTradeFeeRow(), {
      isHafnirLaunchToken: true,
      hasActiveReferrer: true,
      activeReferrerUserId: "u_referrer",
    });
    expect(hafnirWithRef).toHaveLength(3);
    expect(hafnirWithRef.find((r) => r.rewardType === "cashback")).toMatchObject({
      userId: "u_trader",
      shareBps: 2000,
      rewardAssetAmountRaw: "200000000",
      rewardUsdAmount: "20.00000000",
    });
    expect(hafnirWithRef.find((r) => r.rewardType === "creator")).toMatchObject({
      userId: "u_creator",
      shareBps: 2500,
      rewardAssetAmountRaw: "250000000",
      rewardUsdAmount: "25.00000000",
    });
    expect(hafnirWithRef.find((r) => r.rewardType === "referrer")).toMatchObject({
      userId: "u_referrer",
      shareBps: 500,
      rewardAssetAmountRaw: "50000000",
      rewardUsdAmount: "5.00000000",
    });

    // 2. HAFNIR token WITHOUT referrer -> 20% + 25% (55% stays with HAFNIR)
    const hafnirNoRef = computeTradeRewardAllocations(
      makeTradeFeeRow({ referrerUserId: null }),
      { isHafnirLaunchToken: true, hasActiveReferrer: false },
    );
    expect(hafnirNoRef.map((r) => r.rewardType).sort()).toEqual([
      "cashback",
      "creator",
    ]);

    // 3. Outside token WITH referrer -> 20% + 5% (no creator share; 75% stays with HAFNIR)
    const outsideWithRef = computeTradeRewardAllocations(
      makeTradeFeeRow({ creatorUserId: null }),
      {
        isHafnirLaunchToken: false,
        hasActiveReferrer: true,
        activeReferrerUserId: "u_referrer",
      },
    );
    expect(outsideWithRef.map((r) => r.rewardType).sort()).toEqual([
      "cashback",
      "referrer",
    ]);

    // 4. Outside token WITHOUT referrer -> 20% only (80% stays with HAFNIR)
    const outsideNoRef = computeTradeRewardAllocations(
      makeTradeFeeRow({ creatorUserId: null, referrerUserId: null }),
      { isHafnirLaunchToken: false, hasActiveReferrer: false },
    );
    expect(outsideNoRef).toHaveLength(1);
    expect(outsideNoRef[0]?.rewardType).toBe("cashback");
    expect(outsideNoRef[0]?.rewardUsdAmount).toBe("20.00000000");
  });

  it("uses exact BigInt floor division (remainder stays with HAFNIR) and gives zero on zero-fee venues", () => {
    const oddFee = computeTradeRewardAllocations(
      makeTradeFeeRow({
        feeAmountRaw: "3", // 3 lamports
        usdValuationStatus: "unavailable",
        feeAssetPriceUsd: null,
        feeUsdAmount: null,
        creatorUserId: null,
        referrerUserId: null,
      }),
      { isHafnirLaunchToken: false, hasActiveReferrer: false },
    );
    // floor(3 * 2000 / 10000) = 0 -> skipped (remainder stays with HAFNIR)
    expect(oddFee).toEqual([]);

    const zeroFeeVenue = computeTradeRewardAllocations(
      makeTradeFeeRow({ feeAmountRaw: "0", feeUsdAmount: "0.00000000" }),
      { isHafnirLaunchToken: true, hasActiveReferrer: true, activeReferrerUserId: "u_referrer" },
    );
    expect(zeroFeeVenue).toEqual([]);
  });

  it("Item 1: launch/creation/setup fees and devnet/testnet NEVER create reward rows", () => {
    // Creation fee by launchId
    expect(
      computeTradeRewardAllocations(
        makeTradeFeeRow({ launchId: "launch_123", solanaExecutionId: null }),
        { isHafnirLaunchToken: true, hasActiveReferrer: true, activeReferrerUserId: "u_referrer" },
      ),
    ).toEqual([]);

    // Creation fee by direction
    expect(
      computeTradeRewardAllocations(
        makeTradeFeeRow({ direction: "creation_fee" }),
        { isHafnirLaunchToken: true, hasActiveReferrer: true, activeReferrerUserId: "u_referrer" },
      ),
    ).toEqual([]);

    // Devnet & testnet earn zero
    for (const network of ["solana-devnet", "robinhood-testnet"]) {
      expect(
        computeTradeRewardAllocations(makeTradeFeeRow({ network }), {
          isHafnirLaunchToken: true,
          hasActiveReferrer: true,
          activeReferrerUserId: "u_referrer",
        }),
      ).toEqual([]);
    }

    // Unreconciled fee earns zero
    expect(
      computeTradeRewardAllocations(
        makeTradeFeeRow({ reconciliationStatus: "pending" }),
        { isHafnirLaunchToken: true, hasActiveReferrer: true, activeReferrerUserId: "u_referrer" },
      ),
    ).toEqual([]);
  });

  it("preserves missing-USD trades as pending and backfills them in recovery (never dropped)", async () => {
    const rewardStore: Array<Record<string, unknown>> = [];
    const feeRow = makeTradeFeeRow({
      usdValuationStatus: "unavailable",
      feeAssetPriceUsd: null,
      feeUsdAmount: null,
      creatorUserId: null,
      referrerUserId: null,
    });

    let selectCall = 0;
    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        query: {
          nativeTokenLaunch: { findFirst: async () => null },
          referralAttribution: { findFirst: async () => null },
        },
        select: () => {
          const call = ++selectCall;
          const b = {
            from: () => b,
            leftJoin: () => b,
            where: () => b,
            orderBy: () => b,
            limit: async () => {
              // 1: tradeFees, 2: user active, 3-4: wash-trade sol/evm, 5: pendingRows
              if (call === 1) return [feeRow];
              if (call === 2) return [{ id: "u_trader", accountStatus: "active", canTrade: true }];
              if (call === 3 || call === 4) return [];
              return rewardStore.filter((r) => r.usdValuationStatus === "unavailable");
            },
            then: (onFulfilled: (v: unknown) => unknown) =>
              Promise.resolve([]).then(onFulfilled),
          };
          return b;
        },
        insert: () => ({
          values: (vals: Record<string, unknown>) => ({
            onConflictDoNothing: () => ({
              returning: async () => {
                rewardStore.push({ ...vals });
                return [{ id: vals.id }];
              },
            }),
          }),
        }),
        update: () => ({
          set: (vals: Record<string, unknown>) => ({
            where: () => ({
              returning: async () => {
                if (rewardStore.length === 0) return [];
                Object.assign(rewardStore[0], vals);
                return [{ id: rewardStore[0].id }];
              },
            }),
          }),
        }),
      }),
    }));

    const { recoverMissingAndPendingTradeRewards } = await import(
      "@/lib/services/rewards/ledger"
    );

    const res = await recoverMissingAndPendingTradeRewards({
      priceOverridesUsd: { SOL: "150.00000000" },
    });
    expect(res.insertedRewards).toBe(1);
    expect(res.valuedPendingRewards).toBe(1);
    expect(rewardStore[0]?.status).toBe("available");
    expect(rewardStore[0]?.usdValuationStatus).toBe("available");
    // 20% of 1 SOL = 0.2 SOL * $150 = $30.00000000
    expect(rewardStore[0]?.rewardUsdAmount).toBe("30.00000000");
  });

  it("Item 3: reward DB failure never throws in recordTradeRewardsSafely", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        query: {
          platformFeeLedger: {
            findFirst: async () => {
              throw new Error("Transient Postgres outage");
            },
          },
        },
      }),
    }));

    const { recordTradeRewardsSafely } = await import(
      "@/lib/services/rewards/ledger"
    );
    await expect(
      recordTradeRewardsSafely({ chainFamily: "solana", executionId: "exec_1" }),
    ).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalled();
  });

  it("Item 6: holds rewards for suspended or flagged referrer too (and trader/creator), and allows admin release/reject", async () => {
    const inserted: Array<Record<string, unknown>> = [];
    const feeRow = makeTradeFeeRow({ creatorUserId: null });

    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        query: {
          nativeTokenLaunch: { findFirst: async () => null },
          referralAttribution: {
            findFirst: async () => ({
              id: "attr_1",
              referrerUserId: "u_referrer",
              referredUserId: "u_trader",
              status: "active",
              attributedAt: new Date("2026-12-01T00:00:00.000Z"),
            }),
          },
          tradeRewardLedger: {
            findFirst: async () => ({
              id: "rew_held_1",
              status: "held_review",
              usdValuationStatus: "available",
            }),
          },
        },
        select: () => {
          const b = {
            from: () => b,
            leftJoin: () => b,
            where: () => b,
            limit: async () => [
              { id: "u_referrer", accountStatus: "suspended", canTrade: false },
            ],
            then: (onFulfilled: (v: unknown) => unknown) =>
              Promise.resolve([]).then(onFulfilled),
          };
          return b;
        },
        insert: () => ({
          values: (vals: Record<string, unknown>) => ({
            onConflictDoNothing: () => ({
              returning: async () => {
                inserted.push({ ...vals });
                return [{ id: vals.id }];
              },
            }),
          }),
        }),
        update: () => ({
          set: (vals: Record<string, unknown>) => ({
            where: () => ({
              returning: async () => [{ status: vals.status }],
            }),
          }),
        }),
      }),
    }));

    const { recordTradeRewardsForFeeLedgerRow, reviewHeldTradeReward } =
      await import("@/lib/services/rewards/ledger");

    const res = await recordTradeRewardsForFeeLedgerRow(feeRow);
    expect(res.inserted).toBe(2);
    const refRow = inserted.find((r) => r.rewardType === "referrer");
    expect(refRow?.status).toBe("held_review");
    expect(refRow?.holdReason).toBeTruthy();

    const releaseRes = await reviewHeldTradeReward({
      rewardId: "rew_held_1",
      adminUserId: "admin_1",
      decision: "release",
    });
    expect(releaseRes).toEqual({ ok: true, status: "available" });
  });
});

describe("Phase 2: Balance Rules, Payout Gates, Admin Security & On-Chain USDC Verification", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("Item 4: deducts requested/approved/processing/paid, returns rejected/failed, and blocks rejecting/failing once txSignature exists", async () => {
    const { computeRewardBalancesFromRows } = await import(
      "@/lib/services/rewards/service"
    );

    const balances = computeRewardBalancesFromRows({
      tradeRewardRows: [
        {
          rewardType: "cashback",
          status: "available",
          usdValuationStatus: "available",
          rewardUsdAmount: "100.00000000",
        },
      ],
      payoutRows: [
        { status: "requested", amountUsd: "10.00000000" },
        { status: "approved", amountUsd: "15.00000000" },
        { status: "processing", amountUsd: "5.00000000" },
        { status: "paid", amountUsd: "20.00000000" },
        { status: "rejected", amountUsd: "40.00000000" }, // returned to balance
        { status: "failed", amountUsd: "30.00000000" }, // returned to balance
      ],
    });
    // 100 - (10 + 15 + 5) - 20 = 50.00
    expect(balances.availableScaled).toBe(BigInt(50) * BigInt(100_000_000));
    expect(balances.reservedScaled).toBe(BigInt(30) * BigInt(100_000_000));
    expect(balances.totalPaidScaled).toBe(BigInt(20) * BigInt(100_000_000));

    // Cannot reject or fail once txSignature is already recorded
    vi.resetModules();
    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        query: {
          rewardPayoutRequest: {
            findFirst: async () => ({
              id: "pay_sent",
              status: "approved",
              txSignature: VALID_SIG,
            }),
          },
        },
      }),
    }));
    const { recordPayoutStateTransition: transitionWithMock } = await import(
      "@/lib/services/rewards/service"
    );

    const rejRes = await transitionWithMock({
      payoutRequestId: "pay_sent",
      toStatus: "rejected",
      actorType: "admin",
      actorId: "admin_1",
    });
    expect(rejRes.ok).toBe(false);
    if (!rejRes.ok) expect(rejRes.error).toMatch(/transaction signature/i);

    const failRes = await transitionWithMock({
      payoutRequestId: "pay_sent",
      toStatus: "failed",
      actorType: "admin",
      actorId: "admin_1",
    });
    expect(failRes.ok).toBe(false);
    if (!failRes.ok) expect(failRes.error).toMatch(/transaction signature/i);
  });

  it("enforces PAYOUTS_ENABLED off by default (403) and rejects payouts under $5.00", async () => {
    delete process.env.PAYOUTS_ENABLED;
    const { createPayoutRequest } = await import("@/lib/services/rewards/service");

    const disabledRes = await createPayoutRequest({
      userId: "u_1",
      input: {
        network: "solana",
        payoutSource: "combined",
        destinationType: "external",
        destinationAddress: VALID_SOLANA,
        amountUsd: "10.00",
      },
    });
    expect(disabledRes.ok).toBe(false);
    if (!disabledRes.ok) expect(disabledRes.status).toBe(403);

    process.env.PAYOUTS_ENABLED = "true";
    const underMinRes = await createPayoutRequest({
      userId: "u_1",
      input: {
        network: "solana",
        payoutSource: "combined",
        destinationType: "external",
        destinationAddress: VALID_SOLANA,
        amountUsd: "4.99",
      },
    });
    expect(underMinRes.ok).toBe(false);
    if (!underMinRes.ok) {
      expect(underMinRes.status).toBe(400);
      expect(underMinRes.error).toContain("$5.00");
    }
  });

  it("rejects unauthorized and non-admin callers on all admin payout & held-reward routes", async () => {
    const getSession = vi.fn();
    const requireAdmin = vi.fn();
    vi.doMock("@/lib/auth/session", () => ({ getServerSession: getSession }));
    vi.doMock("@/lib/auth/authorization", () => ({
      requireAdminCapability: requireAdmin,
    }));

    const { GET: adminListGet } = await import("@/app/api/admin/payouts/route");
    const { PATCH: adminPayoutPatch } = await import(
      "@/app/api/admin/payouts/[id]/route"
    );
    const { PATCH: adminRewardPatch } = await import(
      "@/app/api/admin/rewards/[id]/route"
    );

    // Unauthenticated -> 401
    getSession.mockResolvedValue(null);
    expect((await adminListGet()).status).toBe(401);
    expect(
      (
        await adminPayoutPatch(
          new NextRequest("http://localhost:3000/api/admin/payouts/p1", {
            method: "PATCH",
            body: JSON.stringify({ action: "approve" }),
          }),
          { params: Promise.resolve({ id: "p1" }) },
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await adminRewardPatch(
          new NextRequest("http://localhost:3000/api/admin/rewards/r1", {
            method: "PATCH",
            body: JSON.stringify({ decision: "release" }),
          }),
          { params: Promise.resolve({ id: "r1" }) },
        )
      ).status,
    ).toBe(401);

    // Non-admin -> 403
    getSession.mockResolvedValue({ user: { id: "u_regular" } });
    requireAdmin.mockResolvedValue({ ok: false, status: 403, error: "Forbidden" });
    expect((await adminListGet()).status).toBe(403);
    expect(
      (
        await adminPayoutPatch(
          new NextRequest("http://localhost:3000/api/admin/payouts/p1", {
            method: "PATCH",
            body: JSON.stringify({ action: "approve" }),
          }),
          { params: Promise.resolve({ id: "p1" }) },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await adminRewardPatch(
          new NextRequest("http://localhost:3000/api/admin/rewards/r1", {
            method: "PATCH",
            body: JSON.stringify({ decision: "release" }),
          }),
          { params: Promise.resolve({ id: "r1" }) },
        )
      ).status,
    ).toBe(403);
  });

  it("verifies exact Solana mainnet USDC payout on-chain and rejects wrong mint, recipient, amount, or failed tx", async () => {
    expect(usdScaled8ToUsdcRaw(BigInt(5_25000000))).toBe(BigInt(5_250000));

    // Correct tx passes
    const goodRes = await verifySolanaUsdcPayoutOnChain({
      txSignature: VALID_SIG,
      expectedRecipient: VALID_SOLANA,
      expectedUsdcRaw: BigInt(5_000000),
      connectionOverride: {
        getTransaction: async () => ({
          blockTime: 1766650000,
          meta: {
            err: null,
            preTokenBalances: [
              {
                accountIndex: 1,
                mint: SOLANA_MAINNET_USDC_MINT,
                owner: VALID_SOLANA,
                uiTokenAmount: { amount: "1000000", decimals: 6, uiAmount: 1, uiAmountString: "1" },
              },
            ],
            postTokenBalances: [
              {
                accountIndex: 1,
                mint: SOLANA_MAINNET_USDC_MINT,
                owner: VALID_SOLANA,
                uiTokenAmount: { amount: "6000000", decimals: 6, uiAmount: 6, uiAmountString: "6" },
              },
            ],
          },
        }),
      } as never,
    });
    expect(goodRes.ok).toBe(true);

    // Wrong mint rejected
    const wrongMint = await verifySolanaUsdcPayoutOnChain({
      txSignature: VALID_SIG,
      expectedRecipient: VALID_SOLANA,
      expectedUsdcRaw: BigInt(5_000000),
      connectionOverride: {
        getTransaction: async () => ({
          meta: {
            err: null,
            preTokenBalances: [],
            postTokenBalances: [
              {
                accountIndex: 1,
                mint: OTHER_SOLANA,
                owner: VALID_SOLANA,
                uiTokenAmount: { amount: "5000000", decimals: 6, uiAmount: 5, uiAmountString: "5" },
              },
            ],
          },
        }),
      } as never,
    });
    expect(wrongMint.ok).toBe(false);

    // Wrong recipient rejected
    const wrongRecipient = await verifySolanaUsdcPayoutOnChain({
      txSignature: VALID_SIG,
      expectedRecipient: VALID_SOLANA,
      expectedUsdcRaw: BigInt(5_000000),
      connectionOverride: {
        getTransaction: async () => ({
          meta: {
            err: null,
            preTokenBalances: [],
            postTokenBalances: [
              {
                accountIndex: 1,
                mint: SOLANA_MAINNET_USDC_MINT,
                owner: OTHER_SOLANA,
                uiTokenAmount: { amount: "5000000", decimals: 6, uiAmount: 5, uiAmountString: "5" },
              },
            ],
          },
        }),
      } as never,
    });
    expect(wrongRecipient.ok).toBe(false);

    // Short amount rejected
    const shortAmount = await verifySolanaUsdcPayoutOnChain({
      txSignature: VALID_SIG,
      expectedRecipient: VALID_SOLANA,
      expectedUsdcRaw: BigInt(5_000000),
      connectionOverride: {
        getTransaction: async () => ({
          meta: {
            err: null,
            preTokenBalances: [],
            postTokenBalances: [
              {
                accountIndex: 1,
                mint: SOLANA_MAINNET_USDC_MINT,
                owner: VALID_SOLANA,
                uiTokenAmount: { amount: "4999999", decimals: 6, uiAmount: 4.999999, uiAmountString: "4.999999" },
              },
            ],
          },
        }),
      } as never,
    });
    expect(shortAmount.ok).toBe(false);

    // Failed tx rejected
    const failedTx = await verifySolanaUsdcPayoutOnChain({
      txSignature: VALID_SIG,
      expectedRecipient: VALID_SOLANA,
      expectedUsdcRaw: BigInt(5_000000),
      connectionOverride: {
        getTransaction: async () => ({
          meta: { err: { InstructionError: [0, "Custom"] }, postTokenBalances: [] },
        }),
      } as never,
    });
    expect(failedTx.ok).toBe(false);

    // Missing blockTime rejected
    const noBlockTime = await verifySolanaUsdcPayoutOnChain({
      txSignature: VALID_SIG,
      expectedRecipient: VALID_SOLANA,
      expectedUsdcRaw: BigInt(5_000000),
      requestedAt: new Date(1766650000 * 1000),
      connectionOverride: {
        getTransaction: async () => ({
          blockTime: null,
          meta: {
            err: null,
            preTokenBalances: [],
            postTokenBalances: [
              {
                accountIndex: 1,
                mint: SOLANA_MAINNET_USDC_MINT,
                owner: VALID_SOLANA,
                uiTokenAmount: { amount: "5000000", decimals: 6, uiAmount: 5, uiAmountString: "5" },
              },
            ],
          },
        }),
      } as never,
    });
    expect(noBlockTime.ok).toBe(false);
    if (!noBlockTime.ok) {
      expect(noBlockTime.error).toMatch(/block time/i);
    }

    // Older payment signature sent before withdrawal request rejected
    const olderTx = await verifySolanaUsdcPayoutOnChain({
      txSignature: VALID_SIG,
      expectedRecipient: VALID_SOLANA,
      expectedUsdcRaw: BigInt(5_000000),
      requestedAt: new Date(1766650100 * 1000),
      connectionOverride: {
        getTransaction: async () => ({
          blockTime: 1766650000, // 100s BEFORE requestedAt
          meta: {
            err: null,
            preTokenBalances: [],
            postTokenBalances: [
              {
                accountIndex: 1,
                mint: SOLANA_MAINNET_USDC_MINT,
                owner: VALID_SOLANA,
                uiTokenAmount: { amount: "5000000", decimals: 6, uiAmount: 5, uiAmountString: "5" },
              },
            ],
          },
        }),
      } as never,
    });
    expect(olderTx.ok).toBe(false);
    if (!olderTx.ok) {
      expect(olderTx.error).toMatch(/before this withdrawal request/i);
    }

    // Duplicate txSignature reuse rejected in adminConfirmAndMarkPayoutPaid
    vi.resetModules();
    let findFirstCall = 0;
    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        query: {
          rewardPayoutRequest: {
            findFirst: async () => {
              findFirstCall += 1;
              if (findFirstCall === 1) {
                return {
                  id: "pay_2",
                  network: "solana",
                  status: "approved",
                  destinationAddress: VALID_SOLANA,
                  netAmountUsd: "5.00000000",
                  payoutAmountRaw: "5000000",
                  requestedAt: new Date(1766650100 * 1000),
                };
              }
              return { id: "pay_1" }; // already used by another payout
            },
          },
        },
      }),
    }));
    const { adminConfirmAndMarkPayoutPaid } = await import(
      "@/lib/services/rewards/service"
    );
    const dupRes = await adminConfirmAndMarkPayoutPaid({
      payoutRequestId: "pay_2",
      adminUserId: "admin_1",
      txSignature: VALID_SIG,
    });
    expect(dupRes.ok).toBe(false);
    if (!dupRes.ok) {
      expect(dupRes.status).toBe(409);
      expect(dupRes.error).toMatch(/already been used/i);
    }

    // End-to-end: adminConfirmAndMarkPayoutPaid rejects an older tx signature against payout.requestedAt
    vi.resetModules();
    let olderCall = 0;
    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        query: {
          rewardPayoutRequest: {
            findFirst: async () => {
              olderCall += 1;
              if (olderCall === 1) {
                return {
                  id: "pay_3",
                  network: "solana",
                  status: "approved",
                  destinationAddress: VALID_SOLANA,
                  netAmountUsd: "5.00000000",
                  payoutAmountRaw: "5000000",
                  requestedAt: new Date(1766650100 * 1000),
                };
              }
              return null;
            },
          },
        },
      }),
    }));
    const { adminConfirmAndMarkPayoutPaid: confirmOlder } = await import(
      "@/lib/services/rewards/service"
    );
    const olderConfirmRes = await confirmOlder({
      payoutRequestId: "pay_3",
      adminUserId: "admin_1",
      txSignature: VALID_SIG,
      connectionOverride: {
        getTransaction: async () => ({
          blockTime: 1766650099, // 1s before requestedAt
          meta: {
            err: null,
            preTokenBalances: [],
            postTokenBalances: [
              {
                accountIndex: 1,
                mint: SOLANA_MAINNET_USDC_MINT,
                owner: VALID_SOLANA,
                uiTokenAmount: { amount: "5000000", decimals: 6, uiAmount: 5, uiAmountString: "5" },
              },
            ],
          },
        }),
      } as never,
    });
    expect(olderConfirmRes.ok).toBe(false);
    if (!olderConfirmRes.ok) {
      expect(olderConfirmRes.status).toBe(400);
      expect(olderConfirmRes.error).toMatch(/before this withdrawal request/i);
    }
  });

  it("Item 14: certificate only exists after verified paid status, masks wallet, and hides email", async () => {
    expect(maskWalletAddress(VALID_SOLANA)).toBe("So11…1112");

    // Payout not paid -> null certificate
    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        query: {
          rewardPayoutCertificate: {
            findFirst: async () => ({
              id: "cert_1",
              payoutRequestId: "pay_1",
              referenceId: "HAF-PAY-1",
              verificationCode: "HAF-CERT-ABC",
              recipientDisplayName: "private@example.com",
              amountUsd: "25.00000000",
              rewardCategory: "Trader Rewards",
              rewardTypesSummary: "Trader Rewards",
              network: "solana",
              destinationAddress: VALID_SOLANA,
              txSignature: VALID_SIG,
              issuedAt: new Date("2026-12-25T12:00:00.000Z"),
            }),
          },
          rewardPayoutRequest: {
            findFirst: async () => null, // not status = 'paid' with txSignature
          },
        },
      }),
    }));
    const { getPayoutCertificateByReference: getUnpaid } = await import(
      "@/lib/services/rewards/service"
    );
    expect(await getUnpaid("HAF-PAY-1")).toBeNull();

    // Paid payout -> returns masked address and sanitized display name (no email)
    vi.resetModules();
    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        query: {
          rewardPayoutCertificate: {
            findFirst: async () => ({
              id: "cert_1",
              payoutRequestId: "pay_1",
              referenceId: "HAF-PAY-1",
              verificationCode: "HAF-CERT-ABC",
              recipientDisplayName: "private@example.com",
              amountUsd: "25.00000000",
              rewardCategory: "Trader Rewards",
              rewardTypesSummary: "Trader Rewards",
              network: "solana",
              destinationAddress: VALID_SOLANA,
              txSignature: VALID_SIG,
              issuedAt: new Date("2026-12-25T12:00:00.000Z"),
            }),
          },
          rewardPayoutRequest: {
            findFirst: async () => ({
              id: "pay_1",
              status: "paid",
              txSignature: VALID_SIG,
              paidAt: new Date("2026-12-25T12:00:00.000Z"),
              rewardTypesSummary: "Trader Rewards",
              destinationAddress: VALID_SOLANA,
            }),
          },
        },
      }),
    }));
    const { getPayoutCertificateByReference: getPaid } = await import(
      "@/lib/services/rewards/service"
    );
    const cert = await getPaid("HAF-PAY-1");
    expect(cert).not.toBeNull();
    expect(cert?.maskedDestinationAddress).toBe("So11…1112");
    expect(JSON.stringify(cert)).not.toContain(VALID_SOLANA);
    expect(JSON.stringify(cert)).not.toContain("private@example.com");
  });
});
