// @vitest-environment node
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/lib/db";
import {
  arenaMissionProgress,
  arenaPointsLedger,
  arenaQuestCompletion,
  arenaStreak,
  evmTradeExecution,
  marketAsset,
  nativeTokenLaunch,
  referralAttribution,
  referralCode,
  referralRewardLedger,
  solanaTradeExecution,
  tradeAttributionSnapshot,
  user,
  userAchievement,
  userProgression,
  userXpLedger,
} from "@/lib/db/schema";
import {
  isLockTimeoutError,
  processConfirmedLaunchEffects,
  processConfirmedTradeEffects,
  retryPendingLaunchEffects,
  retryPendingTradeEffects,
  sanitizeErrorMessage,
} from "@/lib/services/unified-activity";
import { isTradeEligibleForPostTradeEffects } from "@/lib/services/trading/fee-reconciliation";

const SHOULD_RUN = process.env.RUN_PG_INTEGRATION_TESTS === "1";

function assertLocalRehearsalTestDb(): void {
  const raw = process.env.DATABASE_URL ?? "";
  const u = new URL(raw);
  if (
    u.hostname !== "127.0.0.1" ||
    u.port !== "55432" ||
    u.pathname !== "/hafnir_phase1_test"
  ) {
    throw new Error(
      `Refusing to run PG integration tests against non-local target: ${u.hostname}:${u.port}${u.pathname}`,
    );
  }
}

async function seedFixture(params?: {
  withReferrer?: boolean;
  tradeUsd?: string;
  chainFamily?: "solana" | "evm";
}) {
  const db = getDb();
  const suffix = randomUUID().slice(0, 8);
  const traderId = `usr_trader_${suffix}`;
  const referrerId = `usr_ref_${suffix}`;
  const execId = `exec_${suffix}`;
  const tokenAddr =
    params?.chainFamily === "evm"
      ? `0x${suffix.padEnd(40, "a")}`
      : `TokenMint${suffix}1111111111111111111111`;
  const confirmedAt = new Date("2026-12-24T12:00:00.000Z");
  const tradeUsd = params?.tradeUsd ?? "1000.00000000";
  const chainFamily = params?.chainFamily ?? "solana";

  await db.insert(user).values({
    id: traderId,
    name: `Trader ${suffix}`,
    username: `trader_${suffix}`,
    usernameNormalized: `trader_${suffix}`,
    email: `trader_${suffix}@example.test`,
    emailVerified: true,
    createdAt: new Date("2026-12-24T11:30:00.000Z"),
  });

  if (params?.withReferrer ?? true) {
    await db.insert(user).values({
      id: referrerId,
      name: `Referrer ${suffix}`,
      username: `ref_${suffix}`,
      usernameNormalized: `ref_${suffix}`,
      email: `ref_${suffix}@example.test`,
      emailVerified: true,
      createdAt: new Date("2026-12-20T00:00:00.000Z"),
    });
    const codeId = `refcode_${suffix}`;
    const codeStr = `HAF-${suffix.toUpperCase()}`;
    await db.insert(referralCode).values({
      id: codeId,
      userId: referrerId,
      code: codeStr,
      codeNormalized: codeStr,
    });
    await db.insert(referralAttribution).values({
      id: `refattr_${suffix}`,
      referrerUserId: referrerId,
      referredUserId: traderId,
      referralCodeId: codeId,
      referralCodeUsed: codeStr,
      status: "active",
      attributedAt: new Date("2026-12-24T11:45:00.000Z"),
    });
  }

  await db.insert(marketAsset).values({
    id: `asset_${suffix}`,
    network: chainFamily === "evm" ? "robinhood" : "solana",
    address: tokenAddr,
    addressNormalized: tokenAddr.toLowerCase(),
    canonicalId: `spot:${chainFamily === "evm" ? "robinhood" : "solana"}:${tokenAddr.toLowerCase()}`,
    name: `Test Token ${suffix}`,
    symbol: `TST${suffix.slice(0, 3).toUpperCase()}`,
    origin: "raydium",
    graduated: false,
  });

  if (chainFamily === "solana") {
    await db.insert(solanaTradeExecution).values({
      id: execId,
      userId: traderId,
      idempotencyKey: `idem_sol_${suffix}`,
      txSignature: `sig_${suffix}`,
      network: "solana",
      productCategory: "spot",
      venue: "jupiter",
      userWallet: `Wallet${suffix}1111111111111111111111111`,
      tokenMint: tokenAddr,
      direction: "buy",
      inputMint: "So11111111111111111111111111111111111111112",
      outputMint: tokenAddr,
      inputAmount: "5000000000",
      outputAmount: "1000000",
      grossSolAmount: "5000000000",
      hafnirFeeBps: 100,
      hafnirFeeAmount: "50000000",
      feeRecipient: "Treasury11111111111111111111111111111111",
      feeAccount: "FeeAcct111111111111111111111111111111111",
      slippageBps: 100,
      executionStatus: "confirmed",
      confirmationStatus: "confirmed",
      reconciliationStatus: "reconciled",
      usdValuationStatus: "available",
      tradeUsdAmount: tradeUsd,
      valuationSource: "test_oracle",
      valuedAt: confirmedAt,
      confirmedAt,
    });
  } else {
    await db.insert(evmTradeExecution).values({
      id: execId,
      userId: traderId,
      idempotencyKey: `idem_evm_${suffix}`,
      txHash: `0x${suffix.padEnd(64, "b")}`,
      network: "robinhood",
      chainId: 4663,
      productCategory: "spot",
      venue: "uniswap_v3",
      userWallet: `0x${suffix.padEnd(40, "c")}`,
      tokenAddress: tokenAddr,
      feeTier: 3000,
      direction: "buy",
      inputToken: "0x0000000000000000000000000000000000000000",
      outputToken: tokenAddr,
      expectedInputAmount: "500000000000000000",
      expectedOutputAmount: "1000000",
      minOutputAmount: "990000",
      actualInputAmount: "500000000000000000",
      actualOutputAmount: "1000000",
      hafnirFeeBps: 100,
      expectedFeeEth: "5000000000000000",
      onChainFeeEth: "5000000000000000",
      feeRouterAddress: `0x${suffix.padEnd(40, "d")}`,
      feeRecipient: `0x${suffix.padEnd(40, "e")}`,
      slippageBps: 100,
      deadline: Math.floor(confirmedAt.getTime() / 1000) + 300,
      executionStatus: "confirmed",
      confirmationStatus: "confirmed",
      reconciliationStatus: "reconciled",
      usdValuationStatus: "available",
      tradeUsdAmount: tradeUsd,
      valuationSource: "test_oracle",
      valuedAt: confirmedAt,
      confirmedAt,
    });
  }

  return { traderId, referrerId, execId, tokenAddr, confirmedAt, tradeUsd, chainFamily };
}

async function readUserState(traderId: string) {
  const db = getDb();
  const [
    refRows,
    missionRows,
    pointRows,
    questRows,
    streakRows,
    xpRows,
    progRows,
    achRows,
    snapRows,
  ] = await Promise.all([
    db
      .select()
      .from(referralRewardLedger)
      .where(eq(referralRewardLedger.referredUserId, traderId)),
    db
      .select()
      .from(arenaMissionProgress)
      .where(eq(arenaMissionProgress.userId, traderId)),
    db
      .select()
      .from(arenaPointsLedger)
      .where(eq(arenaPointsLedger.userId, traderId)),
    db
      .select()
      .from(arenaQuestCompletion)
      .where(eq(arenaQuestCompletion.userId, traderId)),
    db.select().from(arenaStreak).where(eq(arenaStreak.userId, traderId)),
    db.select().from(userXpLedger).where(eq(userXpLedger.userId, traderId)),
    db
      .select()
      .from(userProgression)
      .where(eq(userProgression.userId, traderId)),
    db
      .select()
      .from(userAchievement)
      .where(eq(userAchievement.userId, traderId)),
    db
      .select()
      .from(tradeAttributionSnapshot)
      .where(eq(tradeAttributionSnapshot.userId, traderId)),
  ]);

  const totalXpLedger = xpRows.reduce((sum, r) => sum + r.xpAmount, 0);
  const totalPoints = pointRows.reduce((sum, r) => sum + r.points, 0);
  return {
    refRows,
    missionRows,
    pointRows,
    questRows,
    streakRows,
    xpRows,
    totalXpLedger,
    totalPoints,
    progRows,
    achRows,
    snapRows,
  };
}

describe.skipIf(!SHOULD_RUN)(
  "Post-Trade Processing Reliability (Real PostgreSQL 17)",
  () => {
    beforeAll(() => {
      assertLocalRehearsalTestDb();
    });

    beforeEach(async () => {
      assertLocalRehearsalTestDb();
    });

    it("1. processes a first-time confirmed trade atomically across all four stages", async () => {
      const f = await seedFixture({ tradeUsd: "1000.00000000" });
      const res = await processConfirmedTradeEffects({
        chainFamily: f.chainFamily,
        executionId: f.execId,
        userId: f.traderId,
        network: "solana",
        tokenAddress: f.tokenAddr,
        productCategory: "spot",
        tradeUsdAmount: f.tradeUsd,
        confirmedAt: f.confirmedAt,
      });

      expect(res.completed).toBe(true);
      expect(res.status).toBe("completed");
      expect(res.duplicate).toBe(false);
      expect(res.failedStages).toHaveLength(0);
      expect(res.completedStages).toEqual([
        "referral",
        "arena",
        "xp",
        "achievements",
      ]);

      const state = await readUserState(f.traderId);
      expect(state.snapRows).toHaveLength(1);
      expect(state.snapRows[0]!.processingStatus).toBe("completed");
      expect(state.snapRows[0]!.referralCompletedAt).not.toBeNull();
      expect(state.snapRows[0]!.arenaCompletedAt).not.toBeNull();
      expect(state.snapRows[0]!.xpCompletedAt).not.toBeNull();
      expect(state.snapRows[0]!.achievementsCompletedAt).not.toBeNull();
      expect(state.snapRows[0]!.lastError).toBeNull();

      // Referral: $1,000 * 0.05% = $0.50
      expect(state.refRows).toHaveLength(1);
      expect(state.refRows[0]!.qualifyingVolumeUsd).toBe("1000.00000000");
      expect(state.refRows[0]!.rewardAmount).toBe("0.50000000");
      expect(state.refRows[0]!.rewardStatus).toBe("approved");

      // Arena: daily_spots_500 completed (100 pts) + weekly_spots_4000 (1000/4000)
      const daily = state.missionRows.find(
        (m) => m.missionKey === "daily_spots_500",
      );
      expect(daily?.progressUsd).toBe("1000.00000000");
      expect(daily?.progressCount).toBe(1);
      expect(daily?.pointsAwarded).toBe(100);
      expect(state.totalPoints).toBe(100);
      expect(state.streakRows[0]?.currentStreak).toBe(1);

      // XP: 100 (daily mission) + 35 (25 base + 10 volume) + 50 (first_verified_trade) = 185
      expect(state.totalXpLedger).toBe(185);
      expect(state.progRows[0]?.totalXp).toBe(185);
      expect(state.achRows.map((a) => a.achievementId)).toEqual([
        "ach_first_verified_trade",
      ]);
    });

    it("2 & 10. duplicate processing does not duplicate financial or progression entries", async () => {
      const f = await seedFixture({ tradeUsd: "1000.00000000" });
      const input = {
        chainFamily: f.chainFamily,
        executionId: f.execId,
        userId: f.traderId,
        network: "solana",
        tokenAddress: f.tokenAddr,
        productCategory: "spot",
        tradeUsdAmount: f.tradeUsd,
        confirmedAt: f.confirmedAt,
      };

      const first = await processConfirmedTradeEffects(input);
      expect(first.completed).toBe(true);
      const before = await readUserState(f.traderId);

      const second = await processConfirmedTradeEffects(input);
      const third = await processConfirmedTradeEffects(input);
      expect(second.duplicate).toBe(true);
      expect(second.completed).toBe(true);
      expect(second.completedStages).toHaveLength(0);
      expect(third.duplicate).toBe(true);

      const after = await readUserState(f.traderId);
      expect(after.refRows[0]!.qualifyingVolumeUsd).toBe(
        before.refRows[0]!.qualifyingVolumeUsd,
      );
      expect(after.refRows[0]!.rewardAmount).toBe(
        before.refRows[0]!.rewardAmount,
      );
      expect(after.pointRows).toHaveLength(before.pointRows.length);
      expect(after.totalPoints).toBe(before.totalPoints);
      expect(after.xpRows).toHaveLength(before.xpRows.length);
      expect(after.totalXpLedger).toBe(before.totalXpLedger);
      expect(after.progRows[0]!.totalXp).toBe(before.progRows[0]!.totalXp);
      expect(after.achRows).toHaveLength(before.achRows.length);
      expect(
        after.missionRows.find((m) => m.missionKey === "daily_spots_500")
          ?.progressUsd,
      ).toBe("1000.00000000");
      expect(
        after.missionRows.find((m) => m.missionKey === "daily_spots_500")
          ?.progressCount,
      ).toBe(1);
    });

    it("3. recovers cleanly when failure happens immediately after snapshot creation", async () => {
      const f = await seedFixture({ tradeUsd: "1000.00000000" });
      const input = {
        chainFamily: f.chainFamily,
        executionId: f.execId,
        userId: f.traderId,
        network: "solana",
        tokenAddress: f.tokenAddr,
        productCategory: "spot",
        tradeUsdAmount: f.tradeUsd,
        confirmedAt: f.confirmedAt,
      };

      await expect(
        processConfirmedTradeEffects(input, {
          afterSnapshotCreated: () => {
            throw new Error("Simulated crash right after snapshot insert");
          },
        }),
      ).rejects.toThrow("Simulated crash right after snapshot insert");

      const mid = await readUserState(f.traderId);
      expect(mid.snapRows).toHaveLength(1);
      // Phase 2 releases the lease cleanly and records 'failed' when crashing
      // inside afterSnapshotCreated instead of leaving the row stuck in 'processing'.
      expect(mid.snapRows[0]!.processingStatus).toBe("failed");
      expect(mid.snapRows[0]!.processingOwner).toBeNull();
      expect(mid.snapRows[0]!.leaseExpiresAt).toBeNull();
      expect(mid.snapRows[0]!.lastError).toContain("Simulated crash");
      expect(mid.snapRows[0]!.referralCompletedAt).toBeNull();
      expect(mid.refRows).toHaveLength(0);
      expect(mid.xpRows).toHaveLength(0);

      // Recovery worker finishes all four stages without skipping due to existing snapshot
      const retry = await retryPendingTradeEffects({
        executionKey: `solana:${f.execId}`,
      });
      expect(retry.attempted).toBe(1);
      expect(retry.completed).toBe(1);
      expect(retry.partialFailures).toBe(0);

      const final = await readUserState(f.traderId);
      expect(final.snapRows[0]!.processingStatus).toBe("completed");
      expect(final.refRows[0]!.rewardAmount).toBe("0.50000000");
      expect(final.totalPoints).toBe(100);
      expect(final.totalXpLedger).toBe(185);
      expect(final.progRows[0]!.totalXp).toBe(185);
      expect(final.achRows).toHaveLength(1);
    });

    it("4 & 8. rolls back referral write on failure and retries without duplicating other stages", async () => {
      const f = await seedFixture({ tradeUsd: "1000.00000000" });
      const input = {
        chainFamily: f.chainFamily,
        executionId: f.execId,
        userId: f.traderId,
        network: "solana",
        tokenAddress: f.tokenAddr,
        productCategory: "spot",
        tradeUsdAmount: f.tradeUsd,
        confirmedAt: f.confirmedAt,
      };

      const failRun = await processConfirmedTradeEffects(input, {
        afterStageWrites: (stage) => {
          if (stage === "referral") throw new Error("Simulated referral failure");
        },
      });
      expect(failRun.completed).toBe(false);
      expect(failRun.status).toBe("partial_failure");
      expect(failRun.failedStages.map((s) => s.stage)).toEqual(["referral"]);

      const mid = await readUserState(f.traderId);
      // Referral rolled back atomically
      expect(mid.refRows).toHaveLength(0);
      expect(mid.snapRows[0]!.processingStatus).toBe("failed");
      expect(mid.snapRows[0]!.referralCompletedAt).toBeNull();
      expect(mid.snapRows[0]!.lastError).toContain("Simulated referral failure");
      // Independent stages already completed
      expect(mid.snapRows[0]!.arenaCompletedAt).not.toBeNull();
      expect(mid.snapRows[0]!.xpCompletedAt).not.toBeNull();
      expect(mid.snapRows[0]!.achievementsCompletedAt).not.toBeNull();

      const retry = await retryPendingTradeEffects({
        executionKey: `solana:${f.execId}`,
      });
      expect(retry.completed).toBe(1);

      const final = await readUserState(f.traderId);
      expect(final.snapRows[0]!.processingStatus).toBe("completed");
      expect(final.snapRows[0]!.lastError).toBeNull();
      expect(final.refRows).toHaveLength(1);
      expect(final.refRows[0]!.qualifyingVolumeUsd).toBe("1000.00000000");
      expect(final.refRows[0]!.rewardAmount).toBe("0.50000000");
      // Completed stages were NOT duplicated
      expect(final.totalPoints).toBe(100);
      expect(final.totalXpLedger).toBe(185);
      expect(final.progRows[0]!.totalXp).toBe(185);
    });

    it("5 & 8. rolls back Arena writes on failure, defers achievements, and retries cleanly", async () => {
      const f = await seedFixture({ tradeUsd: "1000.00000000" });
      const input = {
        chainFamily: f.chainFamily,
        executionId: f.execId,
        userId: f.traderId,
        network: "solana",
        tokenAddress: f.tokenAddr,
        productCategory: "spot",
        tradeUsdAmount: f.tradeUsd,
        confirmedAt: f.confirmedAt,
      };

      const failRun = await processConfirmedTradeEffects(input, {
        afterStageWrites: (stage) => {
          if (stage === "arena") throw new Error("Simulated Arena failure");
        },
      });
      expect(failRun.completed).toBe(false);
      expect(failRun.failedStages.map((s) => s.stage)).toEqual([
        "arena",
        "achievements",
      ]);

      const mid = await readUserState(f.traderId);
      expect(mid.missionRows).toHaveLength(0);
      expect(mid.pointRows).toHaveLength(0);
      expect(mid.questRows).toHaveLength(0);
      expect(mid.streakRows).toHaveLength(0);
      expect(mid.snapRows[0]!.arenaCompletedAt).toBeNull();
      expect(mid.snapRows[0]!.achievementsCompletedAt).toBeNull();
      // Referral & trade XP already committed once
      expect(mid.refRows[0]!.rewardAmount).toBe("0.50000000");
      expect(mid.progRows[0]!.totalXp).toBe(35);

      const retry = await processConfirmedTradeEffects(input);
      expect(retry.completed).toBe(true);
      expect(retry.skippedStages).toEqual(["referral", "xp"]);
      expect(retry.completedStages).toEqual(["arena", "achievements"]);

      const final = await readUserState(f.traderId);
      expect(final.refRows[0]!.qualifyingVolumeUsd).toBe("1000.00000000");
      expect(final.totalPoints).toBe(100);
      expect(final.totalXpLedger).toBe(185);
      expect(final.progRows[0]!.totalXp).toBe(185);
      expect(
        final.missionRows.find((m) => m.missionKey === "daily_spots_500")
          ?.progressCount,
      ).toBe(1);
    });

    it("6 & 8. rolls back XP write on failure and retries cleanly", async () => {
      const f = await seedFixture({ tradeUsd: "1000.00000000" });
      const input = {
        chainFamily: f.chainFamily,
        executionId: f.execId,
        userId: f.traderId,
        network: "solana",
        tokenAddress: f.tokenAddr,
        productCategory: "spot",
        tradeUsdAmount: f.tradeUsd,
        confirmedAt: f.confirmedAt,
      };

      const failRun = await processConfirmedTradeEffects(input, {
        afterStageWrites: (stage) => {
          if (stage === "xp") throw new Error("Simulated XP failure");
        },
      });
      expect(failRun.completed).toBe(false);
      expect(failRun.failedStages.map((s) => s.stage)).toEqual(["xp"]);

      const mid = await readUserState(f.traderId);
      expect(mid.snapRows[0]!.xpCompletedAt).toBeNull();
      expect(mid.xpRows.some((r) => r.sourceType === "trade")).toBe(false);
      expect(mid.totalXpLedger).toBe(150); // 100 mission + 50 achievement

      const retry = await processConfirmedTradeEffects(input);
      expect(retry.completed).toBe(true);
      expect(retry.completedStages).toEqual(["xp"]);

      const final = await readUserState(f.traderId);
      expect(final.totalXpLedger).toBe(185);
      expect(final.progRows[0]!.totalXp).toBe(185);
      expect(final.refRows[0]!.rewardAmount).toBe("0.50000000");
    });

    it("7 & 8. rolls back achievement unlock & badge XP on failure and retries cleanly", async () => {
      const f = await seedFixture({ tradeUsd: "1000.00000000" });
      const input = {
        chainFamily: f.chainFamily,
        executionId: f.execId,
        userId: f.traderId,
        network: "solana",
        tokenAddress: f.tokenAddr,
        productCategory: "spot",
        tradeUsdAmount: f.tradeUsd,
        confirmedAt: f.confirmedAt,
      };

      const failRun = await processConfirmedTradeEffects(input, {
        afterStageWrites: (stage) => {
          if (stage === "achievements") {
            throw new Error("Simulated achievements failure");
          }
        },
      });
      expect(failRun.completed).toBe(false);
      expect(failRun.failedStages.map((s) => s.stage)).toEqual([
        "achievements",
      ]);

      const mid = await readUserState(f.traderId);
      expect(mid.achRows).toHaveLength(0);
      expect(mid.xpRows.some((r) => r.sourceType === "achievement")).toBe(false);
      expect(mid.snapRows[0]!.achievementsCompletedAt).toBeNull();
      expect(mid.progRows[0]!.totalXp).toBe(135); // 100 mission + 35 trade

      const retry = await processConfirmedTradeEffects(input);
      expect(retry.completed).toBe(true);
      expect(retry.completedStages).toEqual(["achievements"]);

      const final = await readUserState(f.traderId);
      expect(final.achRows).toHaveLength(1);
      expect(final.totalXpLedger).toBe(185);
      expect(final.progRows[0]!.totalXp).toBe(185);
    });

    it("9. handles concurrent processing of the same trade AND two trades for the same user without duplicates or lost updates", async () => {
      const f1 = await seedFixture({ tradeUsd: "1000.00000000" });
      const input1 = {
        chainFamily: f1.chainFamily,
        executionId: f1.execId,
        userId: f1.traderId,
        network: "solana",
        tokenAddress: f1.tokenAddr,
        productCategory: "spot",
        tradeUsdAmount: f1.tradeUsd,
        confirmedAt: f1.confirmedAt,
      };

      // 5 concurrent invocations for the exact same trade
      const results = await Promise.all([
        processConfirmedTradeEffects(input1),
        processConfirmedTradeEffects(input1),
        processConfirmedTradeEffects(input1),
        processConfirmedTradeEffects(input1),
        processConfirmedTradeEffects(input1),
      ]);

      // Under Phase 2 lease protection, exactly one worker completes the trade
      // while concurrent duplicates exit cleanly with status 'lease_busy'.
      expect(results.some((r) => r.completed)).toBe(true);
      expect(
        results.every((r) => r.completed || r.status === "lease_busy"),
      ).toBe(true);
      const afterSame = await readUserState(f1.traderId);
      expect(afterSame.snapRows).toHaveLength(1);
      expect(afterSame.refRows[0]!.qualifyingVolumeUsd).toBe("1000.00000000");
      expect(afterSame.refRows[0]!.rewardAmount).toBe("0.50000000");
      expect(afterSame.totalPoints).toBe(100);
      expect(afterSame.totalXpLedger).toBe(185);
      expect(afterSame.progRows[0]!.totalXp).toBe(185);
      expect(afterSame.achRows).toHaveLength(1);

      // Add a second distinct trade for the same user and run concurrently with duplicate of trade 1
      const db = getDb();
      const exec2 = `exec2_${randomUUID().slice(0, 8)}`;
      await db.insert(solanaTradeExecution).values({
        id: exec2,
        userId: f1.traderId,
        idempotencyKey: `idem_${exec2}`,
        txSignature: `sig_${exec2}`,
        network: "solana",
        productCategory: "spot",
        venue: "jupiter",
        userWallet: "WalletSecond111111111111111111111111111",
        tokenMint: f1.tokenAddr,
        direction: "buy",
        inputMint: "So11111111111111111111111111111111111111112",
        outputMint: f1.tokenAddr,
        inputAmount: "2000000000",
        outputAmount: "500000",
        grossSolAmount: "2000000000",
        hafnirFeeBps: 100,
        hafnirFeeAmount: "20000000",
        feeRecipient: "Treasury11111111111111111111111111111111",
        feeAccount: "FeeAcct111111111111111111111111111111111",
        slippageBps: 100,
        executionStatus: "confirmed",
        confirmationStatus: "confirmed",
        reconciliationStatus: "reconciled",
        usdValuationStatus: "available",
        tradeUsdAmount: "500.00000000",
        valuationSource: "test_oracle",
        valuedAt: f1.confirmedAt,
        confirmedAt: f1.confirmedAt,
      });

      const input2 = {
        ...input1,
        executionId: exec2,
        tradeUsdAmount: "500.00000000",
      };
      const results2 = await Promise.all([
        processConfirmedTradeEffects(input1),
        processConfirmedTradeEffects(input2),
        processConfirmedTradeEffects(input2),
      ]);
      expect(results2.some((r) => r.completed)).toBe(true);
      expect(
        results2.every((r) => r.completed || r.status === "lease_busy"),
      ).toBe(true);

      const final = await readUserState(f1.traderId);
      expect(final.snapRows).toHaveLength(2);
      // $1,000 + $500 = $1,500 -> $0.75 referral reward
      expect(final.refRows[0]!.qualifyingVolumeUsd).toBe("1500.00000000");
      expect(final.refRows[0]!.rewardAmount).toBe("0.75000000");
      expect(
        final.missionRows.find((m) => m.missionKey === "daily_spots_500")
          ?.progressUsd,
      ).toBe("1500.00000000");
      expect(
        final.missionRows.find((m) => m.missionKey === "daily_spots_500")
          ?.progressCount,
      ).toBe(2);
      expect(final.totalPoints).toBe(100); // daily mission already awarded
      // 185 + (25 base + 5 volume) = 215
      expect(final.totalXpLedger).toBe(215);
      expect(final.progRows[0]!.totalXp).toBe(215);
    });

    it("backfills a confirmed/reconciled trade that has no attribution snapshot row (crash recovery)", async () => {
      const f = await seedFixture({
        chainFamily: "evm",
        tradeUsd: "2000.00000000",
      });
      // Confirm no snapshot exists yet
      const before = await readUserState(f.traderId);
      expect(before.snapRows).toHaveLength(0);

      const recovery = await retryPendingTradeEffects({
        limit: 50,
        backfillMissing: true,
      });
      expect(recovery.completed).toBeGreaterThanOrEqual(1);
      expect(recovery.partialFailures).toBe(0);

      const after = await readUserState(f.traderId);
      expect(after.snapRows).toHaveLength(1);
      expect(after.snapRows[0]!.processingStatus).toBe("completed");
      expect(after.refRows[0]!.qualifyingVolumeUsd).toBe("2000.00000000");
      expect(after.refRows[0]!.rewardAmount).toBe("1.00000000");
    });

    it("F1. excludes Solana trades with reconciliationStatus='mismatch' from downstream effects and backfill", async () => {
      expect(
        isTradeEligibleForPostTradeEffects({
          network: "solana",
          confirmationStatus: "confirmed",
          reconciliationStatus: "mismatch",
        }),
      ).toBe(false);
      expect(
        isTradeEligibleForPostTradeEffects({
          network: "solana",
          confirmationStatus: "unconfirmed",
          reconciliationStatus: "reconciled",
        }),
      ).toBe(false);
      expect(
        isTradeEligibleForPostTradeEffects({
          network: "solana-devnet",
          confirmationStatus: "confirmed",
          reconciliationStatus: "reconciled",
        }),
      ).toBe(false);
      expect(
        isTradeEligibleForPostTradeEffects({
          network: "robinhood-testnet",
          confirmationStatus: "confirmed",
          reconciliationStatus: "reconciled",
        }),
      ).toBe(false);
      expect(
        isTradeEligibleForPostTradeEffects({
          confirmationStatus: "confirmed",
          reconciliationStatus: "reconciled",
        }),
      ).toBe(false);
      expect(
        isTradeEligibleForPostTradeEffects({
          network: "solana",
          confirmationStatus: "confirmed",
          reconciliationStatus: "reconciled",
        }),
      ).toBe(true);
      expect(
        isTradeEligibleForPostTradeEffects({
          network: "robinhood",
          confirmationStatus: "confirmed",
          reconciliationStatus: "reconciled",
        }),
      ).toBe(true);

      const f = await seedFixture({ tradeUsd: "1000.00000000" });
      const db = getDb();
      await db
        .update(solanaTradeExecution)
        .set({ reconciliationStatus: "mismatch" })
        .where(eq(solanaTradeExecution.id, f.execId));

      await retryPendingTradeEffects({ limit: 50, backfillMissing: true });

      const state = await readUserState(f.traderId);
      expect(state.snapRows).toHaveLength(0);
      expect(state.refRows).toHaveLength(0);
      expect(state.missionRows).toHaveLength(0);
      expect(state.pointRows).toHaveLength(0);
      expect(state.xpRows).toHaveLength(0);
      expect(state.achRows).toHaveLength(0);
    });

    it("F2a. poison-pill incomplete snapshots cannot starve newer eligible snapshots", async () => {
      const db = getDb();
      const fPoisonOld = await seedFixture({ tradeUsd: "100.00000000" });
      const fPoisonCapped = await seedFixture({ tradeUsd: "100.00000000" });
      const fFresh = await seedFixture({ tradeUsd: "1000.00000000" });

      const poisonOldId = `snap_poison_old_${randomUUID().slice(0, 8)}`;
      const poisonCappedId = `snap_poison_cap_${randomUUID().slice(0, 8)}`;
      const freshSnapId = `snap_fresh_${randomUUID().slice(0, 8)}`;

      try {
        // Poison pill 1: missing both execution IDs, attempted previously (older lastAttemptAt)
        await db.insert(tradeAttributionSnapshot).values({
          id: poisonOldId,
          executionKey: `solana:poison_old_${poisonOldId}`,
          solanaExecutionId: null,
          evmExecutionId: null,
          userId: fPoisonOld.traderId,
          network: "solana",
          tokenAddress: fPoisonOld.tokenAddr,
          marketBucket: "spots",
          isHafnirLaunchpad: false,
          isCreatorToken: false,
          tradeUsdAmount: "100.00000000",
          confirmedAt: new Date("2020-01-01T00:00:00.000Z"),
          processingStatus: "failed",
          processingAttempts: 1,
          lastAttemptAt: new Date("2020-01-02T00:00:00.000Z"),
        });

        // Poison pill 2: never-attempted NULL lastAttemptAt BUT reached maxAttempts
        await db.insert(tradeAttributionSnapshot).values({
          id: poisonCappedId,
          executionKey: `solana:poison_cap_${poisonCappedId}`,
          solanaExecutionId: null,
          evmExecutionId: null,
          userId: fPoisonCapped.traderId,
          network: "solana",
          tokenAddress: fPoisonCapped.tokenAddr,
          marketBucket: "spots",
          isHafnirLaunchpad: false,
          isCreatorToken: false,
          tradeUsdAmount: "100.00000000",
          confirmedAt: new Date("2020-01-01T00:00:00.000Z"),
          processingStatus: "failed",
          processingAttempts: 3,
          lastAttemptAt: null,
        });

        // Fresh eligible snapshot: newer confirmedAt, lastAttemptAt = NULL (must run FIRST!)
        await db.insert(tradeAttributionSnapshot).values({
          id: freshSnapId,
          executionKey: `solana:${fFresh.execId}`,
          solanaExecutionId: fFresh.execId,
          evmExecutionId: null,
          userId: fFresh.traderId,
          network: "solana",
          tokenAddress: fFresh.tokenAddr,
          marketBucket: "spots",
          isHafnirLaunchpad: false,
          isCreatorToken: false,
          tradeUsdAmount: "1000.00000000",
          confirmedAt: new Date("2026-12-24T12:00:00.000Z"),
          processingStatus: "pending",
          processingAttempts: 0,
          lastAttemptAt: null,
        });

        // Budget of 1 retry must pick the fresh NULL-lastAttemptAt snapshot, skipping capped poison pill
        const run = await retryPendingTradeEffects({
          limit: 1,
          backfillMissing: false,
          maxAttempts: 3,
          retryCooldownMs: 60_000,
        });
        expect(run.attempted).toBe(1);
        expect(run.completed).toBe(1);
        expect(run.partialFailures).toBe(0);

        const freshState = await readUserState(fFresh.traderId);
        expect(freshState.snapRows[0]!.processingStatus).toBe("completed");
        expect(freshState.refRows[0]!.rewardAmount).toBe("0.50000000");

        const cappedSnap = await db
          .select()
          .from(tradeAttributionSnapshot)
          .where(eq(tradeAttributionSnapshot.id, poisonCappedId));
        expect(cappedSnap[0]!.processingAttempts).toBe(3);
      } finally {
        await db
          .delete(tradeAttributionSnapshot)
          .where(eq(tradeAttributionSnapshot.id, poisonOldId));
        await db
          .delete(tradeAttributionSnapshot)
          .where(eq(tradeAttributionSnapshot.id, poisonCappedId));
      }
    });

    it("F2b. reserves backfill budget and merges Solana + EVM missing snapshots fairly by confirmedAt", async () => {
      const db = getDb();
      const fPoison1 = await seedFixture({ tradeUsd: "100.00000000" });
      const fPoison2 = await seedFixture({ tradeUsd: "100.00000000" });
      const fOldEvm = await seedFixture({
        chainFamily: "evm",
        tradeUsd: "2000.00000000",
      });
      const fNewSol = await seedFixture({
        chainFamily: "solana",
        tradeUsd: "1000.00000000",
      });

      const p1 = `snap_res_p1_${randomUUID().slice(0, 8)}`;
      const p2 = `snap_res_p2_${randomUUID().slice(0, 8)}`;

      try {
        // Place two eligible failing snapshots at oldest lastAttemptAt so they fill retry slots
        await db.insert(tradeAttributionSnapshot).values([
          {
            id: p1,
            executionKey: `solana:${p1}`,
            solanaExecutionId: null,
            evmExecutionId: null,
            userId: fPoison1.traderId,
            network: "solana",
            tokenAddress: fPoison1.tokenAddr,
            marketBucket: "spots",
            isHafnirLaunchpad: false,
            isCreatorToken: false,
            tradeUsdAmount: "100.00000000",
            confirmedAt: new Date("2019-01-01T00:00:00.000Z"),
            processingStatus: "failed",
            processingAttempts: 0,
            lastAttemptAt: null,
          },
          {
            id: p2,
            executionKey: `solana:${p2}`,
            solanaExecutionId: null,
            evmExecutionId: null,
            userId: fPoison2.traderId,
            network: "solana",
            tokenAddress: fPoison2.tokenAddr,
            marketBucket: "spots",
            isHafnirLaunchpad: false,
            isCreatorToken: false,
            tradeUsdAmount: "100.00000000",
            confirmedAt: new Date("2019-01-02T00:00:00.000Z"),
            processingStatus: "failed",
            processingAttempts: 0,
            lastAttemptAt: null,
          },
        ]);

        // Set EVM trade strictly OLDER than ALL other trades in the DB, Solana trade slightly newer
        // (and shift referral attribution earlier so the backfilled trade is post-attribution).
        await db
          .update(referralAttribution)
          .set({ attributedAt: new Date("2017-01-01T00:00:00.000Z") })
          .where(eq(referralAttribution.referredUserId, fOldEvm.traderId));
        await db
          .update(evmTradeExecution)
          .set({ confirmedAt: new Date("2018-01-01T00:00:00.000Z") })
          .where(eq(evmTradeExecution.id, fOldEvm.execId));
        await db
          .update(solanaTradeExecution)
          .set({ confirmedAt: new Date("2018-01-02T00:00:00.000Z") })
          .where(eq(solanaTradeExecution.id, fNewSol.execId));

        // limit=3, reserve=0.4 -> retryLimit=2, reservedBackfill=1.
        // Even though p1 and p2 fail and consume both retry slots, the reserved slot
        // must pick up fOldEvm (chronologically oldest missing snapshot across Solana + EVM).
        const run = await retryPendingTradeEffects({
          limit: 3,
          backfillMissing: true,
          backfillReservePct: 0.4,
          maxAttempts: 10,
          retryCooldownMs: 0,
        });
        expect(run.attempted).toBe(3);
        expect(run.completed).toBe(1);
        expect(run.partialFailures).toBe(2);

        const evmState = await readUserState(fOldEvm.traderId);
        expect(evmState.snapRows).toHaveLength(1);
        expect(evmState.snapRows[0]!.processingStatus).toBe("completed");
        expect(evmState.refRows[0]!.rewardAmount).toBe("1.00000000");

        const solState = await readUserState(fNewSol.traderId);
        expect(solState.snapRows).toHaveLength(0);
      } finally {
        await db
          .delete(tradeAttributionSnapshot)
          .where(eq(tradeAttributionSnapshot.id, p1));
        await db
          .delete(tradeAttributionSnapshot)
          .where(eq(tradeAttributionSnapshot.id, p2));
        await db
          .delete(solanaTradeExecution)
          .where(eq(solanaTradeExecution.id, fNewSol.execId));
      }
    });

    it("F3. recovers a snapshot marked 'completed' that still has a NULL stage timestamp", async () => {
      const f = await seedFixture({ tradeUsd: "1000.00000000" });
      const db = getDb();
      const input = {
        chainFamily: f.chainFamily,
        executionId: f.execId,
        userId: f.traderId,
        network: "solana",
        tokenAddress: f.tokenAddr,
        productCategory: "spot",
        tradeUsdAmount: f.tradeUsd,
        confirmedAt: f.confirmedAt,
      };

      // Run referral, arena, xp normally, then simulate an inconsistent DB state
      // where processing_status was marked 'completed' while achievements_completed_at is NULL.
      await processConfirmedTradeEffects(input, {
        afterStageWrites: (stage) => {
          if (stage === "achievements") {
            throw new Error("Simulated incomplete achievements");
          }
        },
      });
      await db
        .update(tradeAttributionSnapshot)
        .set({ processingStatus: "completed", lastAttemptAt: null })
        .where(eq(tradeAttributionSnapshot.executionKey, `solana:${f.execId}`));

      const before = await readUserState(f.traderId);
      expect(before.snapRows[0]!.processingStatus).toBe("completed");
      expect(before.snapRows[0]!.achievementsCompletedAt).toBeNull();
      expect(before.achRows).toHaveLength(0);

      const recovery = await retryPendingTradeEffects({
        limit: 50,
        backfillMissing: false,
      });
      expect(recovery.completed).toBeGreaterThanOrEqual(1);

      const after = await readUserState(f.traderId);
      expect(after.snapRows[0]!.processingStatus).toBe("completed");
      expect(after.snapRows[0]!.achievementsCompletedAt).not.toBeNull();
      expect(after.achRows).toHaveLength(1);
      // Prior stages must NOT have been duplicated
      expect(after.refRows[0]!.qualifyingVolumeUsd).toBe("1000.00000000");
      expect(after.refRows[0]!.rewardAmount).toBe("0.50000000");
      expect(after.totalPoints).toBe(100);
      expect(after.totalXpLedger).toBe(185);
      expect(after.progRows[0]!.totalXp).toBe(185);
    });

    it("F4. sanitizes PostgreSQL URIs, bearer tokens, and secret key-value strings", () => {
      const dirty = new Error(
        `DB failed at postgresql://admin:supersecret@db.example.com:5432/prod and postgres://u:p@127.0.0.1/x; header Bearer eyJhbGciOiJIUzI1NiJ9.abc.def; password="my secret pw" api_key=sk_live_123456 secret: topsecretvalue token='tok_999'   \n  extra context`,
      );
      const clean = sanitizeErrorMessage(dirty);

      expect(clean).not.toContain("supersecret");
      expect(clean).not.toContain("u:p@127.0.0.1");
      expect(clean).not.toContain("eyJhbGciOiJIUzI1NiJ9");
      expect(clean).not.toContain("my secret pw");
      expect(clean).not.toContain("sk_live_123456");
      expect(clean).not.toContain("topsecretvalue");
      expect(clean).not.toContain("tok_999");
      expect(clean).toContain("postgresql://[REDACTED]");
      expect(clean).toContain("Bearer [REDACTED]");
      expect(clean).toContain("DB failed at");
      expect(clean).toContain("extra context");
      expect(clean).not.toContain("\n");

      const huge = "x".repeat(1200);
      expect(sanitizeErrorMessage(huge).length).toBe(500);
    });

    it("P2.1 protects active unexpired leases and recovers stale expired leases", async () => {
      const f = await seedFixture({ tradeUsd: "1000.00000000" });
      const db = getDb();
      const input = {
        chainFamily: f.chainFamily,
        executionId: f.execId,
        userId: f.traderId,
        network: "solana",
        tokenAddress: f.tokenAddr,
        productCategory: "spot",
        tradeUsdAmount: f.tradeUsd,
        confirmedAt: f.confirmedAt,
      };

      // Seed a snapshot with an ACTIVE lease held by another worker
      await db.insert(tradeAttributionSnapshot).values({
        id: randomUUID(),
        executionKey: `solana:${f.execId}`,
        solanaExecutionId: f.execId,
        evmExecutionId: null,
        userId: f.traderId,
        network: "solana",
        tokenAddress: f.tokenAddr,
        marketBucket: "spots",
        isHafnirLaunchpad: false,
        isCreatorToken: false,
        tradeUsdAmount: f.tradeUsd,
        confirmedAt: f.confirmedAt,
        processingStatus: "processing",
        processingOwner: "active_worker_1",
        leaseExpiresAt: new Date(Date.now() + 60_000),
        processingAttempts: 1,
        lastAttemptAt: new Date(),
      });

      const busy = await processConfirmedTradeEffects(input);
      expect(busy.status).toBe("lease_busy");
      expect(busy.completed).toBe(false);

      // Scheduled retry must NOT steal the active lease
      const retryWhileActive = await retryPendingTradeEffects({
        executionKey: `solana:${f.execId}`,
        backfillMissing: false,
      });
      expect(retryWhileActive.attempted).toBe(0);

      // Now expire the lease to simulate a crashed worker
      await db
        .update(tradeAttributionSnapshot)
        .set({
          leaseExpiresAt: new Date(Date.now() - 10_000),
          lastAttemptAt: new Date(Date.now() - 10_000),
        })
        .where(eq(tradeAttributionSnapshot.executionKey, `solana:${f.execId}`));

      const retryStale = await retryPendingTradeEffects({
        executionKey: `solana:${f.execId}`,
        backfillMissing: false,
        retryCooldownMs: 600_000, // Even with a long cooldown, expired lease is reclaimed
      });
      expect(retryStale.attempted).toBe(1);
      expect(retryStale.completed).toBe(1);

      const state = await readUserState(f.traderId);
      expect(state.snapRows[0]!.processingStatus).toBe("completed");
      expect(state.snapRows[0]!.processingOwner).toBeNull();
      expect(state.snapRows[0]!.leaseExpiresAt).toBeNull();
      expect(state.refRows[0]!.rewardAmount).toBe("0.50000000");
      expect(state.totalXpLedger).toBe(185);
    });

    it("P2.2 respects SET LOCAL lock_timeout (55P03) and recovers after lock release", async () => {
      const f = await seedFixture({ tradeUsd: "1000.00000000" });
      const db = getDb();
      const input = {
        chainFamily: f.chainFamily,
        executionId: f.execId,
        userId: f.traderId,
        network: "solana",
        tokenAddress: f.tokenAddr,
        productCategory: "spot",
        tradeUsdAmount: f.tradeUsd,
        confirmedAt: f.confirmedAt,
      };

      // Seed the snapshot first so we specifically test lock_timeout inside runAtomicStage
      await db.insert(tradeAttributionSnapshot).values({
        id: randomUUID(),
        executionKey: `solana:${f.execId}`,
        solanaExecutionId: f.execId,
        userId: f.traderId,
        network: "solana",
        tokenAddress: f.tokenAddr,
        marketBucket: "spots",
        tradeUsdAmount: f.tradeUsd,
        confirmedAt: f.confirmedAt,
        processingStatus: "pending",
        processingAttempts: 0,
      });

      const { Pool } = await import("pg");
      const holderPool = new Pool({
        connectionString: process.env.DATABASE_URL,
        max: 1,
      });
      const holder = await holderPool.connect();
      try {
        await holder.query("BEGIN");
        // Hold row lock on trader's user row to induce PostgreSQL 55P03 lock timeout
        await holder.query('SELECT id FROM "user" WHERE id = $1 FOR UPDATE', [
          f.traderId,
        ]);

        const timedOut = await processConfirmedTradeEffects(input, {
          lockTimeoutMs: 300,
        });
        expect(timedOut.completed).toBe(false);
        expect(timedOut.status).toBe("failed");
        expect(
          timedOut.failedStages.some((s) =>
            s.error.toLowerCase().includes("lock timeout"),
          ),
        ).toBe(true);
        expect(isLockTimeoutError({ code: "55P03" })).toBe(true);

        await holder.query("ROLLBACK");
      } finally {
        holder.release();
        await holderPool.end();
      }

      // Snapshot must remain eligible for recovery and complete cleanly after lock release
      const afterTimeout = await readUserState(f.traderId);
      expect(afterTimeout.snapRows[0]!.processingStatus).toBe("failed");
      expect(afterTimeout.snapRows[0]!.processingOwner).toBeNull();
      expect(afterTimeout.refRows).toHaveLength(0);

      const recovered = await retryPendingTradeEffects({
        executionKey: `solana:${f.execId}`,
        backfillMissing: false,
      });
      expect(recovered.completed).toBe(1);

      const finalState = await readUserState(f.traderId);
      expect(finalState.snapRows[0]!.processingStatus).toBe("completed");
      expect(finalState.refRows[0]!.rewardAmount).toBe("0.50000000");
      expect(finalState.totalXpLedger).toBe(185);
      expect(finalState.achRows).toHaveLength(1);
    });

    it("P2.3 skips snapshots that exhausted maxAttempts or are inside retryCooldownMs", async () => {
      const fExhausted = await seedFixture({ tradeUsd: "200.00000000" });
      const fCooling = await seedFixture({ tradeUsd: "200.00000000" });
      const db = getDb();

      await db.insert(tradeAttributionSnapshot).values([
        {
          id: randomUUID(),
          executionKey: `solana:${fExhausted.execId}`,
          solanaExecutionId: fExhausted.execId,
          userId: fExhausted.traderId,
          network: "solana",
          tokenAddress: fExhausted.tokenAddr,
          marketBucket: "spots",
          tradeUsdAmount: fExhausted.tradeUsd,
          confirmedAt: new Date("2020-01-01T00:00:00.000Z"),
          processingStatus: "failed",
          processingAttempts: 10,
          lastAttemptAt: new Date("2020-01-02T00:00:00.000Z"),
        },
        {
          id: randomUUID(),
          executionKey: `solana:${fCooling.execId}`,
          solanaExecutionId: fCooling.execId,
          userId: fCooling.traderId,
          network: "solana",
          tokenAddress: fCooling.tokenAddr,
          marketBucket: "spots",
          tradeUsdAmount: fCooling.tradeUsd,
          confirmedAt: new Date("2020-01-03T00:00:00.000Z"),
          processingStatus: "failed",
          processingAttempts: 1,
          lastAttemptAt: new Date(),
        },
      ]);

      await retryPendingTradeEffects({
        limit: 50,
        backfillMissing: false,
        maxAttempts: 10,
        retryCooldownMs: 60_000,
      });

      const exhaustedState = await readUserState(fExhausted.traderId);
      const coolingState = await readUserState(fCooling.traderId);
      expect(exhaustedState.snapRows[0]!.processingAttempts).toBe(10);
      expect(exhaustedState.snapRows[0]!.processingStatus).toBe("failed");
      expect(coolingState.snapRows[0]!.processingAttempts).toBe(1);
      expect(coolingState.snapRows[0]!.processingStatus).toBe("failed");

      // Clean up so other tests don't see lingering rows
      await db
        .delete(tradeAttributionSnapshot)
        .where(eq(tradeAttributionSnapshot.userId, fExhausted.traderId));
      await db
        .delete(tradeAttributionSnapshot)
        .where(eq(tradeAttributionSnapshot.userId, fCooling.traderId));
    });

    it("P2.4 handles concurrent retryPendingTradeEffects safely without double-credits", async () => {
      const f = await seedFixture({ tradeUsd: "1000.00000000" });
      const db = getDb();

      await db.insert(tradeAttributionSnapshot).values({
        id: randomUUID(),
        executionKey: `solana:${f.execId}`,
        solanaExecutionId: f.execId,
        userId: f.traderId,
        network: "solana",
        tokenAddress: f.tokenAddr,
        marketBucket: "spots",
        tradeUsdAmount: f.tradeUsd,
        confirmedAt: f.confirmedAt,
        processingStatus: "failed",
        processingAttempts: 1,
        lastAttemptAt: new Date("2025-01-01T00:00:00.000Z"),
      });

      const results = await Promise.all([
        retryPendingTradeEffects({
          executionKey: `solana:${f.execId}`,
          backfillMissing: false,
        }),
        retryPendingTradeEffects({
          executionKey: `solana:${f.execId}`,
          backfillMissing: false,
        }),
        retryPendingTradeEffects({
          executionKey: `solana:${f.execId}`,
          backfillMissing: false,
        }),
      ]);

      const completedCount = results.reduce((s, r) => s + r.completed, 0);
      expect(completedCount).toBeGreaterThanOrEqual(1);

      const state = await readUserState(f.traderId);
      expect(state.snapRows[0]!.processingStatus).toBe("completed");
      expect(state.refRows).toHaveLength(1);
      expect(state.refRows[0]!.rewardAmount).toBe("0.50000000");
      expect(state.totalPoints).toBe(100);
      expect(state.totalXpLedger).toBe(185);
      expect(state.achRows).toHaveLength(1);
    });

    it("P2.5 gates unconfirmed launches and recovers failed launch stages idempotently", async () => {
      const f = await seedFixture({ withReferrer: false, tradeUsd: "0.00000000" });
      const db = getDb();
      const draftLaunchId = `launch_draft_${randomUUID().slice(0, 8)}`;
      const confirmedLaunchId = `launch_conf_${randomUUID().slice(0, 8)}`;
      const now = new Date("2026-12-25T10:00:00.000Z");

      await db.insert(nativeTokenLaunch).values([
        {
          id: draftLaunchId,
          creatorUserId: f.traderId,
          creatorWallet: `Wallet${randomUUID().slice(0, 8)}`,
          network: "solana",
          launchMechanism: "bonding_curve",
          launchProvider: "meteora_dbc",
          tokenMintAddress: `MintDraft${randomUUID().slice(0, 8)}`,
          tokenName: "Draft Token",
          tokenSymbol: "DRFT",
          metadataUri: "https://example.test/draft.json",
          initialSupply: "1000000000",
          launchStatus: "prepared",
        },
        {
          id: confirmedLaunchId,
          creatorUserId: f.traderId,
          creatorWallet: `Wallet${randomUUID().slice(0, 8)}`,
          network: "solana",
          launchMechanism: "bonding_curve",
          launchProvider: "meteora_dbc",
          tokenMintAddress: `MintConf${randomUUID().slice(0, 8)}`,
          tokenName: "Confirmed Token",
          tokenSymbol: "CONF",
          metadataUri: "https://example.test/conf.json",
          initialSupply: "1000000000",
          launchStatus: "confirmed",
          confirmedAt: now,
        },
      ]);

      try {
        // 1. Unconfirmed launch must be refused
        const draftRes = await processConfirmedLaunchEffects({
          launchId: draftLaunchId,
          userId: f.traderId,
          confirmedAt: now,
        });
        expect(draftRes.status).toBe("skipped_unconfirmed");
        expect(draftRes.completed).toBe(false);

        // 2. Simulate failure inside 'xp' stage on confirmed launch; 'quest' commits atomically
        const partial = await processConfirmedLaunchEffects(
          {
            launchId: confirmedLaunchId,
            userId: f.traderId,
            confirmedAt: now,
          },
          {
            afterStageWrites: (stage) => {
              if (stage === "xp") throw new Error("Simulated XP outage");
            },
          },
        );
        expect(partial.status).toBe("partial_failure");
        expect(partial.completedStages).toContain("quest");
        expect(partial.completedStages).toContain("achievements");
        expect(partial.failedStages[0]?.stage).toBe("xp");

        const midXp = await db
          .select()
          .from(userXpLedger)
          .where(eq(userXpLedger.userId, f.traderId));
        expect(midXp.some((x) => x.sourceType === "launch")).toBe(false);

        // 3. Recovery completes only the missing 'xp' stage without duplicating quest/achievements
        const recovery = await retryPendingLaunchEffects({
          launchId: confirmedLaunchId,
        });
        expect(recovery.completed).toBe(1);

        const [launchAfter] = await db
          .select()
          .from(nativeTokenLaunch)
          .where(eq(nativeTokenLaunch.id, confirmedLaunchId));
        expect(launchAfter!.effectsStatus).toBe("completed");
        expect(launchAfter!.questCompletedAt).not.toBeNull();
        expect(launchAfter!.xpCompletedAt).not.toBeNull();
        expect(launchAfter!.achievementsCompletedAt).not.toBeNull();
        expect(launchAfter!.effectsProcessingOwner).toBeNull();
        expect(launchAfter!.effectsLeaseExpiresAt).toBeNull();

        // 4. Duplicate invocation is a safe no-op
        const dup = await processConfirmedLaunchEffects({
          launchId: confirmedLaunchId,
          userId: f.traderId,
          confirmedAt: now,
        });
        expect(dup.duplicate).toBe(true);
        expect(dup.completed).toBe(true);

        const finalXp = await db
          .select()
          .from(userXpLedger)
          .where(eq(userXpLedger.userId, f.traderId));
        expect(finalXp.filter((x) => x.sourceType === "launch")).toHaveLength(1);
      } finally {
        await db
          .delete(nativeTokenLaunch)
          .where(eq(nativeTokenLaunch.id, draftLaunchId));
        await db
          .delete(nativeTokenLaunch)
          .where(eq(nativeTokenLaunch.id, confirmedLaunchId));
      }
    });
  },
);
