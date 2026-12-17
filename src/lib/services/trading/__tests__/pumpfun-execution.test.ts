import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import {
  buildPumpFunBuyInstruction,
  buildPumpFunSellInstruction,
  computePumpFunBuyQuote,
  computePumpFunSellQuote,
  PUMP_FUN_BUY_DISCRIMINATOR,
  PUMP_FUN_PROGRAM_ID,
  PUMP_FUN_SELL_DISCRIMINATOR,
} from "../pumpfun-execution";
import {
  reconcilePumpFunSolFeeFlow,
  verifyPumpFunExecutionInstruction,
} from "../fee-reconciliation";

describe("Pump.fun Bonding-Curve Execution Engine", () => {
  const virtualSolReserves = BigInt(30_000_000_000); // 30 SOL
  const virtualTokenReserves = BigInt(1_073_000_000_000_000); // 1.073B tokens (6 dec)
  const realTokenReserves = BigInt(793_100_000_000_000);

  it("computes accurate constant-product buy quote with 1% HAFNIR fee and slippage", () => {
    const grossSolLamports = BigInt(1_000_000_000); // 1 SOL
    const res = computePumpFunBuyQuote({
      grossSolLamports,
      virtualSolReserves,
      virtualTokenReserves,
      realTokenReserves,
      pumpFeeBps: BigInt(100),
      slippageBps: 200, // 2%
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // 1% of 1 SOL = 10,000,000 lamports
    expect(res.hafnirFeeLamports).toBe(BigInt(10_000_000));
    expect(res.netSolAfterHafnir).toBe(BigInt(990_000_000));
    expect(res.tokensOut > BigInt(0)).toBe(true);
    expect(res.minTokensOut).toBe((res.tokensOut * BigInt(9800)) / BigInt(10000));
    expect(res.maxSolCost).toBe((res.netSolAfterHafnir * BigInt(10200)) / BigInt(10000));
  });

  it("computes accurate constant-product sell quote with 1% HAFNIR fee and slippage", () => {
    const tokenAmountIn = BigInt(10_000_000_000_000); // 10M tokens
    const res = computePumpFunSellQuote({
      tokenAmountIn,
      virtualSolReserves,
      virtualTokenReserves,
      pumpFeeBps: BigInt(100),
      slippageBps: 100, // 1%
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.solOutBeforeHafnir > BigInt(0)).toBe(true);
    expect(res.hafnirFeeLamports).toBe(
      (res.solOutBeforeHafnir * BigInt(100)) / BigInt(10000),
    );
    expect(res.netSolOut).toBe(res.solOutBeforeHafnir - res.hafnirFeeLamports);
    expect(res.minSolOutForCurve).toBe(
      (res.solOutBeforeHafnir * BigInt(9900)) / BigInt(10000),
    );
  });

  it("builds valid Pump.fun buy and sell instructions with Anchor discriminators and 12 account keys", async () => {
    const user = (await Keypair.generate()).publicKey;
    const mint = (await Keypair.generate()).publicKey;
    const feeRecipient = (await Keypair.generate()).publicKey;
    const bondingCurve = (await Keypair.generate()).publicKey;
    const associatedBondingCurve = (await Keypair.generate()).publicKey;
    const associatedUser = (await Keypair.generate()).publicKey;
    const creatorVault = (await Keypair.generate()).publicKey;
    const tokenProgram = new PublicKey(
      "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    );

    const buyIx = buildPumpFunBuyInstruction({
      feeRecipient,
      mint,
      bondingCurve,
      associatedBondingCurve,
      associatedUser,
      user,
      tokenProgram,
      creatorVault,
      amount: BigInt(500_000_000),
      maxSolCost: BigInt(1_010_000_000),
    });

    expect(buyIx.programId.equals(PUMP_FUN_PROGRAM_ID)).toBe(true);
    expect(buyIx.keys).toHaveLength(12);
    const buyData = Buffer.from(buyIx.data);
    expect(buyData.subarray(0, 8).equals(PUMP_FUN_BUY_DISCRIMINATOR)).toBe(true);
    expect(buyData.readBigUInt64LE(8)).toBe(BigInt(500_000_000));
    expect(buyData.readBigUInt64LE(16)).toBe(BigInt(1_010_000_000));

    const sellIx = buildPumpFunSellInstruction({
      feeRecipient,
      mint,
      bondingCurve,
      associatedBondingCurve,
      associatedUser,
      user,
      tokenProgram,
      creatorVault,
      amount: BigInt(250_000_000),
      minSolOutput: BigInt(400_000_000),
    });

    expect(sellIx.programId.equals(PUMP_FUN_PROGRAM_ID)).toBe(true);
    expect(sellIx.keys).toHaveLength(12);
    const sellData = Buffer.from(sellIx.data);
    expect(sellData.subarray(0, 8).equals(PUMP_FUN_SELL_DISCRIMINATOR)).toBe(true);
    expect(sellData.readBigUInt64LE(8)).toBe(BigInt(250_000_000));
    expect(sellData.readBigUInt64LE(16)).toBe(BigInt(400_000_000));
  });

  it("verifies Pump.fun execution instruction and reconciles native SOL 1% fee delta", async () => {
    const feeRecipient = (await Keypair.generate()).publicKey.toBase58();
    const accountKeys = [
      "11111111111111111111111111111111", // 0: SystemProgram
      PUMP_FUN_PROGRAM_ID.toBase58(), // 1: Pump.fun
      feeRecipient, // 2: feeRecipient
    ];

    const onChainTx = {
      slot: 1,
      transaction: {
        message: {
          instructions: [
            { programIdIndex: 0, accounts: [0, 2], data: "" },
            { programIdIndex: 1, accounts: [0, 1, 2], data: "" },
          ],
        },
      },
      meta: {
        err: null,
        preBalances: [5_000_000_000, 1_000_000, 100_000_000],
        postBalances: [4_990_000_000, 1_000_000, 110_000_000],
      },
    } as unknown as Parameters<typeof verifyPumpFunExecutionInstruction>[0]["onChainTx"];

    expect(verifyPumpFunExecutionInstruction({ onChainTx, accountKeys })).toBe(true);
    const feeRes = reconcilePumpFunSolFeeFlow({
      onChainTx,
      accountKeys,
      feeRecipient,
      expectedFeeAmount: BigInt(10_000_000),
    });
    expect(feeRes.reconciled).toBe(true);
    expect(feeRes.feeDelta).toBe(BigInt(10_000_000));

    // Rejects underpaid fee
    const underpaid = reconcilePumpFunSolFeeFlow({
      onChainTx,
      accountKeys,
      feeRecipient,
      expectedFeeAmount: BigInt(20_000_000),
    });
    expect(underpaid.reconciled).toBe(false);
  });
});
