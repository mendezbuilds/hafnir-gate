import {
  type Blockhash,
  MessageV0,
  PublicKey,
  VersionedTransaction,
} from "@solana/web3.js";
import bs58 from "bs58";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeMessageSha256,
  JUPITER_V6_PROGRAM_ID,
} from "../jupiter-execution";
import { WSOL_MINT } from "../types";

const { mockState, mockGetTransaction, mockGetMarketDataSnapshot } = vi.hoisted(
  () => ({
    mockState: {
      tradeRow: null as Record<string, unknown> | null,
      existingLedger: null as Record<string, unknown> | null,
      existingActivity: null as Record<string, unknown> | null,
      updatedSets: [] as Array<Record<string, unknown>>,
      insertedLedger: [] as Array<Record<string, unknown>>,
    },
    mockGetTransaction: vi.fn(),
    mockGetMarketDataSnapshot: vi.fn(),
  }),
);

vi.mock("@solana/web3.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@solana/web3.js")>();
  return {
    ...actual,
    Connection: class {
      getTransaction = mockGetTransaction;
    },
  };
});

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

vi.mock("@/lib/services/market-data", () => ({
  getMarketDataSnapshot: () => mockGetMarketDataSnapshot(),
}));

vi.mock("@/lib/db", () => {
  const db = {
    query: {
      solanaTradeExecution: {
        findFirst: vi.fn(async () => mockState.tradeRow),
      },
      platformFeeLedger: {
        findFirst: vi.fn(async () => mockState.existingLedger),
      },
      platformActivity: {
        findFirst: vi.fn(async () => mockState.existingActivity),
      },
      nativeTokenLaunch: {
        findFirst: vi.fn(async () => null),
      },
    },
    update: vi.fn(() => ({
      set: vi.fn((vals: Record<string, unknown>) => {
        mockState.updatedSets.push(vals);
        return {
          where: vi.fn(() => ({
            returning: vi.fn(async () => [
              { ...(mockState.tradeRow ?? {}), ...vals },
            ]),
          })),
        };
      }),
    })),
    insert: vi.fn(() => ({
      values: vi.fn((vals: Record<string, unknown>) => {
        mockState.insertedLedger.push(vals);
        return {
          onConflictDoNothing: vi.fn(async () => []),
        };
      }),
    })),
  };
  return { getDb: () => db };
});

import {
  confirmAndReconcileSolanaTrade,
  extractActualSolanaNotional,
  extractOnChainMessageBytes,
  markSolanaTradeFailed,
  verifyJupiterExecutionInstruction,
  verifyJupiterFeeAttribution,
} from "../fee-reconciliation";

const USER_WALLET = "11111111111111111111111111111112";
const TOKEN_MINT = "So11111111111111111111111111111111111111113";
const FEE_ACCOUNT = "FeeAta1111111111111111111111111111111111111";
const FEE_RECIPIENT = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const TOKEN_ATA = "TokenAta11111111111111111111111111111111111";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const SPL_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const WSOL_ATA = "WSATA11111111111111111111111111111111111111";
const EXTERNAL_WALLET = "ExtWa11et1111111111111111111111111111111111";

function makeSplTransferData(amount: bigint): Uint8Array {
  const buf = new Uint8Array(9);
  buf[0] = 3;
  new DataView(buf.buffer).setBigUint64(1, amount, true);
  return buf;
}

function makeSplTransferCheckedData(amount: bigint, decimals = 9): Uint8Array {
  const buf = new Uint8Array(10);
  buf[0] = 12;
  new DataView(buf.buffer).setBigUint64(1, amount, true);
  buf[9] = decimals;
  return buf;
}

function makeToken2022TransferCheckedWithFeeData(
  amount: bigint,
  decimals = 9,
  fee = BigInt(0),
): Uint8Array {
  const buf = new Uint8Array(19);
  buf[0] = 26;
  buf[1] = 1;
  const view = new DataView(buf.buffer);
  view.setBigUint64(2, amount, true);
  buf[10] = decimals;
  view.setBigUint64(11, fee, true);
  return buf;
}

function makeSystemCreateAccountData(lamports: bigint, space = BigInt(165)): Uint8Array {
  const buf = new Uint8Array(52);
  const view = new DataView(buf.buffer);
  view.setUint32(0, 0, true); // SystemInstruction::CreateAccount
  view.setBigUint64(4, lamports, true);
  view.setBigUint64(12, space, true);
  return buf;
}

function makeSystemTransferData(lamports: bigint): Uint8Array {
  const buf = new Uint8Array(12);
  const view = new DataView(buf.buffer);
  view.setUint32(0, 2, true); // SystemInstruction::Transfer
  view.setBigUint64(4, lamports, true);
  return buf;
}

function makeSystemTransferWithSeedData(lamports: bigint): Uint8Array {
  const buf = new Uint8Array(12);
  const view = new DataView(buf.buffer);
  view.setUint32(0, 11, true); // SystemInstruction::TransferWithSeed
  view.setBigUint64(4, lamports, true);
  return buf;
}

function makeCloseAccountData(): Uint8Array {
  return new Uint8Array([9]);
}

function makeBurnData(amount: bigint): Uint8Array {
  const buf = new Uint8Array(9);
  buf[0] = 8;
  new DataView(buf.buffer).setBigUint64(1, amount, true);
  return buf;
}

function buildKeys(extra: string[] = []) {
  return [
    USER_WALLET, // 0 (fee payer)
    TOKEN_MINT, // 1
    FEE_ACCOUNT, // 2
    TOKEN_ATA, // 3
    JUPITER_V6_PROGRAM_ID, // 4
    SYSTEM_PROGRAM, // 5
    SPL_TOKEN_PROGRAM, // 6
    WSOL_ATA, // 7
    EXTERNAL_WALLET, // 8
    ...extra,
  ];
}

function makeAccountKeysAccessor(keys: string[]) {
  return () => ({
    length: keys.length,
    get: (i: number) => new PublicKey(keys[i]!),
  });
}

describe("Milestone 3.1.1: Solana Actual Notional & Jupiter Verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.tradeRow = null;
    mockState.existingLedger = null;
    mockState.existingActivity = null;
    mockState.updatedSets = [];
    mockState.insertedLedger = [];

    mockGetMarketDataSnapshot.mockResolvedValue({
      status: "live",
      providerName: "CoinGecko",
      nativePricesUsd: { SOL: 150, ETH: 2500 },
      fetchedAt: Date.now(),
    });
  });

  it("rejects an unrelated WSOL transfer that lacks a Jupiter v6 instruction", async () => {
    const now = new Date();
    mockState.tradeRow = {
      id: "trade_no_jup",
      userId: "user_1",
      network: "solana",
      txSignature: null,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      direction: "buy",
      inputMint: WSOL_MINT,
      outputMint: TOKEN_MINT,
      inputAmount: "1000000000",
      outputAmount: "5000000",
      grossSolAmount: "1000000000",
      hafnirFeeBps: 100,
      hafnirFeeAmount: "10000000",
      feeAsset: "WSOL",
      feeMint: WSOL_MINT,
      swapMode: "ExactIn",
      preparedMessageHash: computeMessageSha256(new Uint8Array([1, 2, 3, 4])),
      feeRecipient: FEE_RECIPIENT,
      feeAccount: FEE_ACCOUNT,
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      createdAt: now,
    };

    const keys = buildKeys();
    mockGetTransaction.mockResolvedValueOnce({
      blockTime: Math.floor(now.getTime() / 1000) + 1,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [5_000_000_000, 0, 2_039_280, 0, 1, 1],
        postBalances: [4_000_000_000, 0, 2_039_280, 0, 1, 1],
        preTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "0" } },
        ],
        postTokenBalances: [
          {
            accountIndex: 2,
            mint: WSOL_MINT,
            uiTokenAmount: { amount: "10000000" },
          },
        ],
        innerInstructions: [],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: makeAccountKeysAccessor(keys),
          compiledInstructions: [{ programIdIndex: 5 }], // SystemProgram only, NO Jupiter
        },
      },
    });

    const res = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_no_jup",
      txSignature: "9".repeat(88),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("Jupiter swap instruction");
    }
    expect(mockState.updatedSets.length).toBe(0);
  });

  it("verifies top-level Jupiter v6 and derives exact Buy WSOL notional excluding tx fee and ATA rent", async () => {
    const now = new Date();
    mockState.tradeRow = {
      id: "trade_buy_1",
      userId: "user_1",
      network: "solana",
      txSignature: null,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      direction: "buy",
      inputMint: WSOL_MINT,
      outputMint: TOKEN_MINT,
      inputAmount: "1000000000", // 1.0 SOL quote
      outputAmount: "5000000",
      grossSolAmount: "1000000000",
      hafnirFeeBps: 100,
      hafnirFeeAmount: "10000000",
      feeAsset: "WSOL",
      feeMint: WSOL_MINT,
      swapMode: "ExactIn",
      preparedMessageHash: computeMessageSha256(new Uint8Array([1, 2, 3, 4])),
      feeRecipient: FEE_RECIPIENT,
      feeAccount: FEE_ACCOUNT,
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      createdAt: now,
    };

    const keys = buildKeys();
    // User spends 1_000_000_000 swap + 5_000 tx fee + 2_039_280 ATA rent = 1_002_044_280 lamports total
    mockGetTransaction.mockResolvedValueOnce({
      blockTime: Math.floor(now.getTime() / 1000) + 1,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [5_000_000_000, 0, 2_039_280, 0, 1, 1],
        postBalances: [3_997_955_720, 0, 2_039_280, 2_039_280, 1, 1],
        preTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "0" } },
        ],
        postTokenBalances: [
          {
            accountIndex: 2,
            mint: WSOL_MINT,
            uiTokenAmount: { amount: "10000000" },
          },
          {
            accountIndex: 3,
            mint: TOKEN_MINT,
            owner: USER_WALLET,
            uiTokenAmount: { amount: "5000000" },
          },
        ],
        innerInstructions: [
          {
            index: 0,
            instructions: [
              {
                programIdIndex: 6,
                accounts: [7, 2, 0],
                data: makeSplTransferData(BigInt(10_000_000)),
              },
            ],
          },
        ],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: makeAccountKeysAccessor(keys),
          compiledInstructions: [{ programIdIndex: 4 }],
        },
      },
    });

    const res = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_buy_1",
      txSignature: "a".repeat(88),
    });

    expect(res.ok).toBe(true);
    expect(mockState.updatedSets[0]?.grossSolAmount).toBe("1000000000");
    expect(mockState.updatedSets[0]?.usdValuationStatus).toBe("available");
    expect(mockState.updatedSets[0]?.tradeUsdAmount).toBe("150.00000000");
  });

  it("derives actual Sell WSOL notional under slippage instead of trusting the higher preparation quote", async () => {
    const now = new Date();
    mockState.tradeRow = {
      id: "trade_sell_slip",
      userId: "user_1",
      network: "solana",
      txSignature: null,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      direction: "sell",
      inputMint: TOKEN_MINT,
      outputMint: WSOL_MINT,
      inputAmount: "5000000",
      outputAmount: "2000000000", // Quote was 2.0 SOL
      grossSolAmount: "2000000000",
      hafnirFeeBps: 100,
      hafnirFeeAmount: "19600000", // 1% of 1.96 SOL
      feeAsset: "WSOL",
      feeMint: WSOL_MINT,
      swapMode: "ExactIn",
      preparedMessageHash: computeMessageSha256(new Uint8Array([1, 2, 3, 4])),
      feeRecipient: FEE_RECIPIENT,
      feeAccount: FEE_ACCOUNT,
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      createdAt: now,
    };

    const keys = buildKeys();
    // Actual swap produced 1.96 SOL gross: 1_940_400_000 net to user + 19_600_000 fee to feeAccount.
    // User also paid 5_000 tx fee -> net native lamports change = +1_940_395_000
    mockGetTransaction.mockResolvedValueOnce({
      blockTime: Math.floor(now.getTime() / 1000) + 1,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [1_000_000_000, 0, 2_039_280, 2_039_280, 1, 1],
        postBalances: [2_940_395_000, 0, 2_039_280, 2_039_280, 1, 1],
        preTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "0" } },
          {
            accountIndex: 3,
            mint: TOKEN_MINT,
            owner: USER_WALLET,
            uiTokenAmount: { amount: "5000000" },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 2,
            mint: WSOL_MINT,
            uiTokenAmount: { amount: "19600000" },
          },
          {
            accountIndex: 3,
            mint: TOKEN_MINT,
            owner: USER_WALLET,
            uiTokenAmount: { amount: "0" },
          },
        ],
        innerInstructions: [
          {
            index: 0,
            instructions: [
              {
                programIdIndex: 6,
                accounts: [7, 2, 0],
                data: makeSplTransferData(BigInt(19_600_000)),
              },
            ],
          },
        ],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: makeAccountKeysAccessor(keys),
          compiledInstructions: [{ programIdIndex: 4 }], // Jupiter top-level
        },
      },
    });

    const res = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_sell_slip",
      txSignature: "b".repeat(88),
    });

    expect(res.ok).toBe(true);
    // Actual gross = 1_960_000_000 (1.96 SOL * $150 = $294.00000000), NOT 2.0 SOL ($300)
    expect(mockState.updatedSets[0]?.grossSolAmount).toBe("1960000000");
    expect(mockState.updatedSets[0]?.usdValuationStatus).toBe("available");
    expect(mockState.updatedSets[0]?.tradeUsdAmount).toBe("294.00000000");
  });

  it("marks USD valuation unavailable when on-chain balance data is missing or ambiguous rather than trusting quote", async () => {
    const now = new Date();
    mockState.tradeRow = {
      id: "trade_missing_bal",
      userId: "user_1",
      network: "solana",
      txSignature: null,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      direction: "buy",
      inputMint: WSOL_MINT,
      outputMint: TOKEN_MINT,
      inputAmount: "1000000000",
      outputAmount: "5000000",
      grossSolAmount: "1000000000",
      hafnirFeeBps: 100,
      hafnirFeeAmount: "10000000",
      feeAsset: "WSOL",
      feeMint: WSOL_MINT,
      swapMode: "ExactIn",
      preparedMessageHash: computeMessageSha256(new Uint8Array([1, 2, 3, 4])),
      feeRecipient: FEE_RECIPIENT,
      feeAccount: FEE_ACCOUNT,
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      createdAt: now,
    };

    const keys = buildKeys();
    mockGetTransaction.mockResolvedValueOnce({
      blockTime: Math.floor(now.getTime() / 1000) + 1,
      meta: {
        err: null,
        // preBalances / postBalances omitted!
        preTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "0" } },
        ],
        postTokenBalances: [
          {
            accountIndex: 2,
            mint: WSOL_MINT,
            uiTokenAmount: { amount: "10000000" },
          },
          {
            accountIndex: 3,
            mint: TOKEN_MINT,
            owner: USER_WALLET,
            uiTokenAmount: { amount: "5000000" },
          },
        ],
        innerInstructions: [
          {
            index: 0,
            instructions: [
              {
                programIdIndex: 6,
                accounts: [7, 2, 0],
                data: makeSplTransferData(BigInt(10_000_000)),
              },
            ],
          },
        ],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: makeAccountKeysAccessor(keys),
          compiledInstructions: [{ programIdIndex: 4 }],
        },
      },
    });

    const res = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_missing_bal",
      txSignature: "c".repeat(88),
    });

    expect(res.ok).toBe(true);
    expect(mockState.updatedSets[0]?.usdValuationStatus).toBe("unavailable");
    expect(mockState.updatedSets[0]?.tradeUsdAmount).toBeNull();
  });

  it("preserves existing valid USD snapshot during idempotent replay recovery", async () => {
    const sig = "d".repeat(88);
    mockState.tradeRow = {
      id: "trade_replay_1",
      userId: "user_1",
      network: "solana",
      txSignature: sig,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      direction: "buy",
      inputMint: WSOL_MINT,
      outputMint: TOKEN_MINT,
      inputAmount: "2000000000",
      outputAmount: "5000000",
      grossSolAmount: "2000000000",
      hafnirFeeBps: 100,
      hafnirFeeAmount: "20000000",
      onChainFeeDelta: "20000000",
      feeAsset: "WSOL",
      feeMint: WSOL_MINT,
      swapMode: "ExactIn",
      preparedMessageHash: computeMessageSha256(new Uint8Array([1, 2, 3, 4])),
      feeRecipient: FEE_RECIPIENT,
      feeAccount: FEE_ACCOUNT,
      executionStatus: "confirmed",
      confirmationStatus: "confirmed",
      reconciliationStatus: "reconciled",
      usdValuationStatus: "available",
      tradeUsdAmount: "300.00000000",
      valuationSource: "CoinGecko:confirmation_spot",
      valuedAt: new Date("2026-12-01T00:00:00.000Z"),
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      confirmedAt: new Date("2026-12-01T00:00:05.000Z"),
    };
    mockState.existingLedger = null; // trigger recovery of missing fee ledger row
    mockState.existingActivity = { id: "activity_trade_trade_replay_1" };

    const res = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_replay_1",
      txSignature: sig,
    });

    expect(res.ok).toBe(true);
    // Execution row must NOT be updated/overwritten during recovery
    expect(mockState.updatedSets.length).toBe(0);
    // Missing fee ledger row was recovered
    expect(mockState.insertedLedger.length).toBe(1);
  });

  it("exposes helper functions that validate Jupiter instruction and reject wrong-direction token deltas", () => {
    const keys = buildKeys();
    expect(
      verifyJupiterExecutionInstruction({
        onChainTx: {
          meta: { innerInstructions: [] },
          transaction: {
            message: { compiledInstructions: [{ programIdIndex: 5 }] },
          },
        } as unknown as Parameters<typeof verifyJupiterExecutionInstruction>[0]["onChainTx"],
        accountKeys: keys,
      }),
    ).toBe(false);

    const wrongDir = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          preBalances: [5_000_000_000, 0, 0, 2_039_280],
          postBalances: [4_000_000_000, 0, 0, 2_039_280],
          preTokenBalances: [
            {
              accountIndex: 3,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "5000000" },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 3,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "1000000" }, // decreased on a BUY!
            },
          ],
        },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(wrongDir.ok).toBe(false);
  });

  it("Milestone 3.1.2 regression: closing a funded WSOL ATA does NOT double-count WSOL principal as rent", () => {
    const keys = buildKeys();
    // Pre: WSOL_ATA (idx 7) has 1.0 WSOL (1_000_000_000) + 2_039_280 rent = 1_002_039_280 lamports
    // User spends that 1.0 WSOL in Buy and closes WSOL_ATA (rent refunded to USER_WALLET idx 0, minus 5_000 tx fee)
    const res = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          fee: 5000,
          preBalances: [500_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 1_002_039_280, 0],
          postBalances: [502_034_280, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0],
          preTokenBalances: [
            {
              accountIndex: 7,
              mint: WSOL_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "1000000000" },
            },
            {
              accountIndex: 3,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "0" },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 3,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "5000000" },
            },
          ],
          innerInstructions: [],
        },
        transaction: {
          message: {
            compiledInstructions: [{ programIdIndex: 4 }],
          },
        },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });

    expect(res).toEqual({
      ok: true,
      grossSolAmount: "1000000000",
      withheldFeeAmount: "0",
    });
  });

  it("Milestone 3.1.2: newly created WSOL ATA left open with remaining balance excludes remaining WSOL from rent", () => {
    const keys = buildKeys();
    // User starts with 5 SOL native, wraps 1.2 SOL into new WSOL_ATA (rent 2_039_280), swaps 1.0 SOL, leaves 0.2 WSOL in WSOL_ATA
    // Native SOL post = 5_000_000_000 - 1_200_000_000 - 2_039_280 - 5_000 = 3_797_955_720
    const res = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0],
          postBalances: [3_797_955_720, 0, 2_039_280, 2_039_280, 1, 1, 1, 202_039_280, 0],
          preTokenBalances: [
            {
              accountIndex: 3,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "0" },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 7,
              mint: WSOL_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "200000000" },
            },
            {
              accountIndex: 3,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "5000000" },
            },
          ],
          innerInstructions: [],
        },
        transaction: {
          message: {
            compiledInstructions: [{ programIdIndex: 4 }],
          },
        },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });

    expect(res).toEqual({
      ok: true,
      grossSolAmount: "1000000000",
      withheldFeeAmount: "0",
    });
  });

  it("Milestone 3.1.2: rejects bundled unrelated SystemProgram SOL transfer and marks USD unavailable", async () => {
    const now = new Date();
    mockState.tradeRow = {
      id: "trade_sys_transfer",
      userId: "user_1",
      network: "solana",
      txSignature: null,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      direction: "buy",
      inputMint: WSOL_MINT,
      outputMint: TOKEN_MINT,
      inputAmount: "1000000000",
      outputAmount: "5000000",
      grossSolAmount: "1000000000",
      hafnirFeeBps: 100,
      hafnirFeeAmount: "10000000",
      feeAsset: "WSOL",
      feeMint: WSOL_MINT,
      swapMode: "ExactIn",
      preparedMessageHash: computeMessageSha256(new Uint8Array([1, 2, 3, 4])),
      feeRecipient: FEE_RECIPIENT,
      feeAccount: FEE_ACCOUNT,
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      createdAt: now,
    };

    const keys = buildKeys();
    // Bundles a 50 SOL SystemProgram.transfer from USER_WALLET (idx 0) to EXTERNAL_WALLET (idx 8)
    mockGetTransaction.mockResolvedValueOnce({
      blockTime: Math.floor(now.getTime() / 1000) + 1,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [60_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0],
        postBalances: [8_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 50_000_000_000],
        preTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "0" } },
        ],
        postTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "10000000" } },
          {
            accountIndex: 3,
            mint: TOKEN_MINT,
            owner: USER_WALLET,
            uiTokenAmount: { amount: "5000000" },
          },
        ],
        innerInstructions: [
          {
            index: 0,
            instructions: [
              {
                programIdIndex: 6,
                accounts: [7, 2, 0],
                data: makeSplTransferData(BigInt(10_000_000)),
              },
            ],
          },
        ],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: makeAccountKeysAccessor(keys),
          compiledInstructions: [
            { programIdIndex: 4 },
            {
              programIdIndex: 5, // SystemProgram
              accountKeyIndexes: [0, 8],
              data: makeSystemTransferData(BigInt(50_000_000_000)),
            },
          ],
        },
      },
    });

    const res = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_sys_transfer",
      txSignature: "e".repeat(88),
    });

    expect(res.ok).toBe(true);
    expect(mockState.updatedSets[0]?.usdValuationStatus).toBe("unavailable");
    expect(mockState.updatedSets[0]?.tradeUsdAmount).toBeNull();
  });

  it("Milestone 3.1.2: rejects unrelated SPL WSOL transfer outside Jupiter", () => {
    const keys = buildKeys();
    const res = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 22_039_280, 0],
          postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 2_039_280, 20_000_000_000],
          preTokenBalances: [
            {
              accountIndex: 7,
              mint: WSOL_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "20000000000" },
            },
            {
              accountIndex: 3,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "0" },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 7,
              mint: WSOL_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "0" },
            },
            {
              accountIndex: 3,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "5000000" },
            },
          ],
          innerInstructions: [],
        },
        transaction: {
          message: {
            compiledInstructions: [
              { programIdIndex: 4 },
              {
                programIdIndex: 6, // SPL Token Transfer outside Jupiter
                accountKeyIndexes: [7, 8, 0],
                data: makeSplTransferData(BigInt(20_000_000_000)),
              },
            ],
          },
        },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toContain("unrelated WSOL transfer");
  });

  it("Milestone 3.1.2: rejects direct transfer to HAFNIR feeAccount outside Jupiter (no fee ledger row)", async () => {
    const now = new Date();
    mockState.tradeRow = {
      id: "trade_spoof_fee",
      userId: "user_1",
      network: "solana",
      txSignature: null,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      direction: "buy",
      inputMint: WSOL_MINT,
      outputMint: TOKEN_MINT,
      inputAmount: "1000000000",
      outputAmount: "5000000",
      grossSolAmount: "1000000000",
      hafnirFeeBps: 100,
      hafnirFeeAmount: "10000000",
      feeAsset: "WSOL",
      feeMint: WSOL_MINT,
      swapMode: "ExactIn",
      preparedMessageHash: computeMessageSha256(new Uint8Array([1, 2, 3, 4])),
      feeRecipient: FEE_RECIPIENT,
      feeAccount: FEE_ACCOUNT,
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      createdAt: now,
    };

    const keys = buildKeys();
    // Fee account delta is 10_000_000, but 9_000_000 came from a direct top-level transfer and only 1_000_000 from Jupiter
    mockGetTransaction.mockResolvedValueOnce({
      blockTime: Math.floor(now.getTime() / 1000) + 1,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0],
        postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0],
        preTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "0" } },
        ],
        postTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "10000000" } },
          {
            accountIndex: 3,
            mint: TOKEN_MINT,
            owner: USER_WALLET,
            uiTokenAmount: { amount: "5000000" },
          },
        ],
        innerInstructions: [
          {
            index: 0,
            instructions: [
              {
                programIdIndex: 6,
                accounts: [7, 2, 0],
                data: makeSplTransferData(BigInt(1_000_000)),
              },
            ],
          },
        ],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: makeAccountKeysAccessor(keys),
          compiledInstructions: [
            { programIdIndex: 4 },
            {
              programIdIndex: 6, // Direct transfer to feeAccount outside Jupiter
              accountKeyIndexes: [7, 2, 0],
              data: makeSplTransferData(BigInt(9_000_000)),
            },
          ],
        },
      },
    });

    const res = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_spoof_fee",
      txSignature: "f".repeat(88),
    });

    expect(res.ok).toBe(true);
    expect(mockState.updatedSets[0]?.reconciliationStatus).toBe("mismatch");
    expect(mockState.updatedSets[0]?.usdValuationStatus).toBe("unavailable");
    // Only activity row inserted; fee ledger MUST NOT record an unattributed fee
    expect(mockState.insertedLedger.length).toBe(1);
    expect(mockState.insertedLedger[0]?.category).toBe("trading");
  });

  it("Milestone 3.1.2: handles separate transaction fee payer without misattributing txFee or ATA rent", () => {
    const RELAYER = EXTERNAL_WALLET;
    // Relayer at index 0 pays tx fee + ATA rent; USER_WALLET at index 1 spends 1.0 SOL in Buy
    const keys = [
      RELAYER, // 0 (fee payer)
      USER_WALLET, // 1
      TOKEN_MINT, // 2
      FEE_ACCOUNT, // 3
      TOKEN_ATA, // 4
      JUPITER_V6_PROGRAM_ID, // 5
      SYSTEM_PROGRAM, // 6
      SPL_TOKEN_PROGRAM, // 7
    ];

    const res = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          fee: 5000,
          preBalances: [1_000_000_000, 5_000_000_000, 0, 2_039_280, 0, 1, 1, 1],
          postBalances: [997_955_720, 4_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1],
          preTokenBalances: [
            {
              accountIndex: 4,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "0" },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 4,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "5000000" },
            },
          ],
          innerInstructions: [],
        },
        transaction: {
          message: {
            compiledInstructions: [{ programIdIndex: 5 }],
          },
        },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });

    expect(res).toEqual({
      ok: true,
      grossSolAmount: "1000000000",
      withheldFeeAmount: "0",
    });
  });

  it("Milestone 3.1.2: fails fee attribution when innerInstructions data is missing", async () => {
    const now = new Date();
    mockState.tradeRow = {
      id: "trade_missing_inner",
      userId: "user_1",
      network: "solana",
      txSignature: null,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      direction: "buy",
      inputMint: WSOL_MINT,
      outputMint: TOKEN_MINT,
      inputAmount: "1000000000",
      outputAmount: "5000000",
      grossSolAmount: "1000000000",
      hafnirFeeBps: 100,
      hafnirFeeAmount: "10000000",
      feeAsset: "WSOL",
      feeMint: WSOL_MINT,
      swapMode: "ExactIn",
      preparedMessageHash: computeMessageSha256(new Uint8Array([1, 2, 3, 4])),
      feeRecipient: FEE_RECIPIENT,
      feeAccount: FEE_ACCOUNT,
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      createdAt: now,
    };

    const keys = buildKeys();
    mockGetTransaction.mockResolvedValueOnce({
      blockTime: Math.floor(now.getTime() / 1000) + 1,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0],
        postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0],
        preTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "0" } },
        ],
        postTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "10000000" } },
          {
            accountIndex: 3,
            mint: TOKEN_MINT,
            owner: USER_WALLET,
            uiTokenAmount: { amount: "5000000" },
          },
        ],
        // innerInstructions omitted
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: makeAccountKeysAccessor(keys),
          compiledInstructions: [{ programIdIndex: 4 }],
        },
      },
    });

    const res = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_missing_inner",
      txSignature: "g".repeat(88),
    });

    expect(res.ok).toBe(true);
    expect(mockState.updatedSets[0]?.reconciliationStatus).toBe("mismatch");
    expect(mockState.updatedSets[0]?.usdValuationStatus).toBe("unavailable");
  });
});

describe("Milestone 3.1.2.1: Solana Accounting Defect Remediation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.tradeRow = null;
    mockState.existingLedger = null;
    mockState.existingActivity = null;
    mockState.updatedSets = [];
    mockState.insertedLedger = [];

    mockGetMarketDataSnapshot.mockResolvedValue({
      status: "live",
      providerName: "CoinGecko",
      nativePricesUsd: { SOL: 150, ETH: 2500 },
      fetchedAt: Date.now(),
    });
  });

  function makePreparedTrade(overrides: Record<string, unknown> = {}) {
    const now = new Date();
    return {
      id: "trade_remed_1",
      userId: "user_1",
      network: "solana",
      txSignature: null,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      direction: "buy",
      inputMint: WSOL_MINT,
      outputMint: TOKEN_MINT,
      inputAmount: "1000000000",
      outputAmount: "5000000",
      grossSolAmount: "1000000000",
      hafnirFeeBps: 100,
      hafnirFeeAmount: "10000000",
      feeAsset: "WSOL",
      feeMint: WSOL_MINT,
      swapMode: "ExactIn",
      preparedMessageHash: computeMessageSha256(new Uint8Array([1, 2, 3, 4])),
      feeRecipient: FEE_RECIPIENT,
      feeAccount: FEE_ACCOUNT,
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      createdAt: now,
      ...overrides,
    };
  }

  it("rejects wrapper CPI containing Jupiter plus sibling fee-account transfer", async () => {
    const trade = makePreparedTrade({ id: "trade_wrapper_fee" });
    mockState.tradeRow = trade;
    const keys = buildKeys([TOKEN_2022_PROGRAM]);
    const nowSec = Math.floor((trade.createdAt as Date).getTime() / 1000) + 1;

    mockGetTransaction.mockResolvedValueOnce({
      blockTime: nowSec,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
        postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
        preTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "0" } },
        ],
        postTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "10000000" } },
          {
            accountIndex: 3,
            mint: TOKEN_MINT,
            owner: USER_WALLET,
            uiTokenAmount: { amount: "5000000" },
          },
        ],
        innerInstructions: [
          {
            index: 0,
            instructions: [
              { programIdIndex: 4 }, // Jupiter CPI inside wrapper
              {
                programIdIndex: 6,
                accounts: [7, 2, 0],
                data: makeSplTransferData(BigInt(10_000_000)),
              },
            ],
          },
        ],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: makeAccountKeysAccessor(keys),
          compiledInstructions: [{ programIdIndex: 8 }], // Non-Jupiter wrapper
        },
      },
    });

    const res = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_wrapper_fee",
      txSignature: "1".repeat(88),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("Jupiter swap instruction");
    expect(mockState.updatedSets.length).toBe(0);
  });

  it("rejects wrapper CPI containing Jupiter plus unrelated SOL/WSOL transfers in notional extraction", () => {
    const keys = buildKeys();
    const res = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          fee: 5000,
          preBalances: [10_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0],
          postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 5_000_000_000],
          preTokenBalances: [],
          postTokenBalances: [
            {
              accountIndex: 3,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "5000000" },
            },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                { programIdIndex: 4 },
                {
                  programIdIndex: 5,
                  accounts: [0, 8],
                  data: makeSystemTransferData(BigInt(5_000_000_000)),
                },
              ],
            },
          ],
        },
        transaction: {
          message: {
            compiledInstructions: [{ programIdIndex: 8 }], // Non-Jupiter wrapper
          },
        },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toContain("top-level Jupiter");
  });

  it("rejects multiple top-level Jupiter invocations", async () => {
    const trade = makePreparedTrade({ id: "trade_multi_jup" });
    mockState.tradeRow = trade;
    const keys = buildKeys();
    const nowSec = Math.floor((trade.createdAt as Date).getTime() / 1000) + 1;

    mockGetTransaction.mockResolvedValueOnce({
      blockTime: nowSec,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0],
        postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0],
        preTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "0" } },
        ],
        postTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "10000000" } },
          {
            accountIndex: 3,
            mint: TOKEN_MINT,
            owner: USER_WALLET,
            uiTokenAmount: { amount: "5000000" },
          },
        ],
        innerInstructions: [
          {
            index: 0,
            instructions: [
              {
                programIdIndex: 6,
                accounts: [7, 2, 0],
                data: makeSplTransferData(BigInt(10_000_000)),
              },
            ],
          },
        ],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: makeAccountKeysAccessor(keys),
          compiledInstructions: [{ programIdIndex: 4 }, { programIdIndex: 4 }],
        },
      },
    });

    const res = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_multi_jup",
      txSignature: "2".repeat(88),
    });

    expect(res.ok).toBe(false);
    expect(mockState.updatedSets.length).toBe(0);
  });

  it("rejects invalid and out-of-range inner-instruction group indices", () => {
    const keys = buildKeys();
    const ok = verifyJupiterExecutionInstruction({
      onChainTx: {
        meta: {
          innerInstructions: [{ index: 99, instructions: [] }],
        },
        transaction: {
          message: {
            compiledInstructions: [{ programIdIndex: 4 }],
          },
        },
      } as unknown as Parameters<typeof verifyJupiterExecutionInstruction>[0]["onChainTx"],
      accountKeys: keys,
    });
    expect(ok).toBe(false);
  });

  it("attributes user-funded ATA rent when a separate fee payer is at index 0", () => {
    const RELAYER = EXTERNAL_WALLET;
    const keys = [
      RELAYER, // 0 (fee payer)
      USER_WALLET, // 1
      TOKEN_MINT, // 2
      FEE_ACCOUNT, // 3
      TOKEN_ATA, // 4
      JUPITER_V6_PROGRAM_ID, // 5
      SYSTEM_PROGRAM, // 6
      SPL_TOKEN_PROGRAM, // 7
    ];

    // Relayer pays 5_000 tx fee; USER_WALLET funds 2_039_280 ATA rent via SystemProgram.CreateAccount + spends 1_000_000_000 in swap
    const res = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          fee: 5000,
          preBalances: [1_000_000_000, 5_000_000_000, 0, 2_039_280, 0, 1, 1, 1],
          postBalances: [999_995_000, 3_997_960_720, 0, 2_039_280, 2_039_280, 1, 1, 1],
          preTokenBalances: [],
          postTokenBalances: [
            {
              accountIndex: 4,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "5000000" },
            },
          ],
          innerInstructions: [],
        },
        transaction: {
          message: {
            compiledInstructions: [
              {
                programIdIndex: 6, // SystemProgram.CreateAccount from USER_WALLET (1) -> TOKEN_ATA (4)
                accountKeyIndexes: [1, 4],
                data: makeSystemCreateAccountData(BigInt(2_039_280)),
              },
              { programIdIndex: 5 }, // Jupiter
            ],
          },
        },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });

    expect(res).toEqual({
      ok: true,
      grossSolAmount: "1000000000",
      withheldFeeAmount: "0",
    });
  });

  it("handles relayer-funded ATA rent even when USER_WALLET is at index 0", () => {
    const keys = buildKeys(); // USER_WALLET is idx 0, EXTERNAL_WALLET (relayer) is idx 8
    // EXTERNAL_WALLET funds TOKEN_ATA (idx 3) with 2_039_280 via CreateAccount; USER_WALLET only pays 1_000_000_000 swap + 5_000 tx fee
    const res = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 0, 1, 1, 1, 0, 100_000_000],
          postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 97_960_720],
          preTokenBalances: [],
          postTokenBalances: [
            {
              accountIndex: 3,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "5000000" },
            },
          ],
          innerInstructions: [],
        },
        transaction: {
          message: {
            compiledInstructions: [
              {
                programIdIndex: 5, // SystemProgram.CreateAccount from EXTERNAL_WALLET (8) -> TOKEN_ATA (3)
                accountKeyIndexes: [8, 3],
                data: makeSystemCreateAccountData(BigInt(2_039_280)),
              },
              { programIdIndex: 4 }, // Jupiter
            ],
          },
        },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });

    expect(res).toEqual({
      ok: true,
      grossSolAmount: "1000000000",
      withheldFeeAmount: "0",
    });
  });

  it("attributes user-received CloseAccount rent refund with separate fee payer, and rejects third-party CloseAccount destination", () => {
    const RELAYER = EXTERNAL_WALLET;
    const THIRD_PARTY = "3rdParty11111111111111111111111111111111111";
    const keys = [
      RELAYER, // 0
      USER_WALLET, // 1
      TOKEN_MINT, // 2
      FEE_ACCOUNT, // 3
      TOKEN_ATA, // 4
      JUPITER_V6_PROGRAM_ID, // 5
      SYSTEM_PROGRAM, // 6
      SPL_TOKEN_PROGRAM, // 7
      WSOL_ATA, // 8
      THIRD_PARTY, // 9
    ];

    // User closes WSOL_ATA (1.0 WSOL + 2_039_280 rent) with destination = USER_WALLET (idx 1)
    const userRefund = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          fee: 5000,
          preBalances: [1_000_000_000, 500_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 1_002_039_280, 0],
          postBalances: [999_995_000, 502_039_280, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0],
          preTokenBalances: [
            {
              accountIndex: 8,
              mint: WSOL_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "1000000000" },
            },
            {
              accountIndex: 4,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "0" },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 4,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "5000000" },
            },
          ],
          innerInstructions: [],
        },
        transaction: {
          message: {
            compiledInstructions: [
              { programIdIndex: 5 }, // Jupiter
              {
                programIdIndex: 7, // CloseAccount(WSOL_ATA -> USER_WALLET)
                accountKeyIndexes: [8, 1, 1],
                data: makeCloseAccountData(),
              },
            ],
          },
        },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(userRefund).toEqual({
      ok: true,
      grossSolAmount: "1000000000",
      withheldFeeAmount: "0",
    });

    // Third-party CloseAccount destination outside Jupiter -> rejected
    const thirdPartyClose = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          fee: 5000,
          preBalances: [1_000_000_000, 500_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 1_002_039_280, 0],
          postBalances: [999_995_000, 500_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 2_039_280],
          preTokenBalances: [
            {
              accountIndex: 8,
              mint: WSOL_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "1000000000" },
            },
            {
              accountIndex: 4,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "0" },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 4,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "5000000" },
            },
          ],
          innerInstructions: [],
        },
        transaction: {
          message: {
            compiledInstructions: [
              { programIdIndex: 5 },
              {
                programIdIndex: 7, // CloseAccount(WSOL_ATA -> THIRD_PARTY)
                accountKeyIndexes: [8, 9, 1],
                data: makeCloseAccountData(),
              },
            ],
          },
        },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(thirdPartyClose.ok).toBe(false);
    if (!thirdPartyClose.ok) expect(thirdPartyClose.reason).toContain("CloseAccount");
  });

  it("rejects System CreateAccount (unrelated), TransferWithSeed, and SPL Burn involving user SOL/WSOL", () => {
    const keys = buildKeys();
    const baseMeta = {
      fee: 5000,
      preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 2_039_280, 0],
      postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 2_039_280, 0],
      preTokenBalances: [
        { accountIndex: 7, mint: WSOL_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "0" } },
      ],
      postTokenBalances: [
        { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000" } },
      ],
      innerInstructions: [],
    };

    const createAccRes = extractActualSolanaNotional({
      onChainTx: {
        meta: baseMeta,
        transaction: {
          message: {
            compiledInstructions: [
              { programIdIndex: 4 },
              {
                programIdIndex: 5,
                accountKeyIndexes: [0, 8],
                data: makeSystemCreateAccountData(BigInt(1_000_000_000)),
              },
            ],
          },
        },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(createAccRes.ok).toBe(false);

    const seedRes = extractActualSolanaNotional({
      onChainTx: {
        meta: baseMeta,
        transaction: {
          message: {
            compiledInstructions: [
              { programIdIndex: 4 },
              {
                programIdIndex: 5,
                accountKeyIndexes: [0, 0, 8],
                data: makeSystemTransferWithSeedData(BigInt(1_000_000_000)),
              },
            ],
          },
        },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(seedRes.ok).toBe(false);

    const burnRes = extractActualSolanaNotional({
      onChainTx: {
        meta: baseMeta,
        transaction: {
          message: {
            compiledInstructions: [
              { programIdIndex: 4 },
              {
                programIdIndex: 6,
                accountKeyIndexes: [7, 1, 0],
                data: makeBurnData(BigInt(100_000)),
              },
            ],
          },
        },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(burnRes.ok).toBe(false);
  });

  it("supports Token-2022 TransferChecked with valid WSOL mint and decimals=9, and rejects wrong decimals or TransferCheckedWithFee", async () => {
    const trade = makePreparedTrade({ id: "trade_t22_ok" });
    mockState.tradeRow = trade;
    const keys = buildKeys([WSOL_MINT, TOKEN_2022_PROGRAM]); // 9: WSOL_MINT, 10: TOKEN_2022_PROGRAM
    const nowSec = Math.floor((trade.createdAt as Date).getTime() / 1000) + 1;

    // 1) Valid Token-2022 TransferChecked (decimals=9, mint=WSOL_MINT)
    mockGetTransaction.mockResolvedValueOnce({
      blockTime: nowSec,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1, 1],
        postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1, 1],
        preTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "0" } },
        ],
        postTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "10000000" } },
          { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000" } },
        ],
        innerInstructions: [
          {
            index: 0,
            instructions: [
              {
                programIdIndex: 10, // Token-2022
                accounts: [7, 9, 2, 0], // [source, WSOL_MINT, feeAccount, authority]
                data: makeSplTransferCheckedData(BigInt(10_000_000), 9),
              },
            ],
          },
        ],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: makeAccountKeysAccessor(keys),
          compiledInstructions: [{ programIdIndex: 4 }],
        },
      },
    });

    const okRes = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_t22_ok",
      txSignature: "3".repeat(88),
    });
    expect(okRes.ok).toBe(true);
    expect(mockState.updatedSets[0]?.reconciliationStatus).toBe("reconciled");
    expect(mockState.updatedSets[0]?.tradeUsdAmount).toBe("150.00000000");

    // 2) Incorrect TransferChecked decimals (6 instead of 9) -> mismatch + unavailable
    mockState.updatedSets = [];
    mockState.tradeRow = makePreparedTrade({ id: "trade_t22_bad_dec" });
    mockGetTransaction.mockResolvedValueOnce({
      blockTime: nowSec,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1, 1],
        postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1, 1],
        preTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "0" } },
        ],
        postTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "10000000" } },
          { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000" } },
        ],
        innerInstructions: [
          {
            index: 0,
            instructions: [
              {
                programIdIndex: 10,
                accounts: [7, 9, 2, 0],
                data: makeSplTransferCheckedData(BigInt(10_000_000), 6),
              },
            ],
          },
        ],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: makeAccountKeysAccessor(keys),
          compiledInstructions: [{ programIdIndex: 4 }],
        },
      },
    });

    const badDecRes = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_t22_bad_dec",
      txSignature: "4".repeat(88),
    });
    expect(badDecRes.ok).toBe(true);
    expect(mockState.updatedSets[0]?.reconciliationStatus).toBe("mismatch");
    expect(mockState.updatedSets[0]?.usdValuationStatus).toBe("unavailable");

    // 3) Token-2022 TransferCheckedWithFee (opcode 26) -> mismatch + unavailable
    mockState.updatedSets = [];
    mockState.tradeRow = makePreparedTrade({ id: "trade_t22_with_fee" });
    mockGetTransaction.mockResolvedValueOnce({
      blockTime: nowSec,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1, 1],
        postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1, 1],
        preTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "0" } },
        ],
        postTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "10000000" } },
          { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000" } },
        ],
        innerInstructions: [
          {
            index: 0,
            instructions: [
              {
                programIdIndex: 10,
                accounts: [7, 9, 2, 0],
                data: makeToken2022TransferCheckedWithFeeData(BigInt(10_000_000), 9, BigInt(0)),
              },
            ],
          },
        ],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: makeAccountKeysAccessor(keys),
          compiledInstructions: [{ programIdIndex: 4 }],
        },
      },
    });

    const feeExtRes = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_t22_with_fee",
      txSignature: "5".repeat(88),
    });
    expect(feeExtRes.ok).toBe(true);
    expect(mockState.updatedSets[0]?.reconciliationStatus).toBe("mismatch");
    expect(mockState.updatedSets[0]?.usdValuationStatus).toBe("unavailable");
  });

  it("rejects invalid authority indices and malformed instruction data", async () => {
    const trade = makePreparedTrade({ id: "trade_malformed_ix" });
    mockState.tradeRow = trade;
    const keys = buildKeys();
    const nowSec = Math.floor((trade.createdAt as Date).getTime() / 1000) + 1;

    mockGetTransaction.mockResolvedValueOnce({
      blockTime: nowSec,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0],
        postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0],
        preTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "0" } },
        ],
        postTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "10000000" } },
          { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000" } },
        ],
        innerInstructions: [
          {
            index: 0,
            instructions: [
              {
                programIdIndex: 6,
                accounts: [7, 2, 999], // out-of-bounds authority index
                data: makeSplTransferData(BigInt(10_000_000)),
              },
              {
                programIdIndex: 6,
                accounts: [7, 2, 0],
                data: new Uint8Array([3, 1, 2]), // truncated instruction data
              },
            ],
          },
        ],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: makeAccountKeysAccessor(keys),
          compiledInstructions: [{ programIdIndex: 4 }],
        },
      },
    });

    const res = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_malformed_ix",
      txSignature: "6".repeat(88),
    });

    expect(res.ok).toBe(true);
    expect(mockState.updatedSets[0]?.reconciliationStatus).toBe("mismatch");
    expect(mockState.updatedSets[0]?.usdValuationStatus).toBe("unavailable");
  });

  it("fails closed when WSOL owner metadata is missing", () => {
    const keys = buildKeys();
    const res = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 1_002_039_280, 0],
          postBalances: [5_002_034_280, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0],
          preTokenBalances: [
            {
              accountIndex: 7,
              mint: WSOL_MINT,
              // owner omitted!
              uiTokenAmount: { amount: "1000000000" },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 3,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "5000000" },
            },
          ],
          innerInstructions: [],
        },
        transaction: {
          message: { compiledInstructions: [{ programIdIndex: 4 }] },
        },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toContain("WSOL token balance owner metadata");
  });

  it("fails closed with structured error when loadedAddresses is missing on a v0 transaction with ALT references", async () => {
    const trade = makePreparedTrade({ id: "trade_missing_alt" });
    mockState.tradeRow = trade;
    const nowSec = Math.floor((trade.createdAt as Date).getTime() / 1000) + 1;

    mockGetTransaction.mockResolvedValueOnce({
      blockTime: nowSec,
      meta: {
        err: null,
        // loadedAddresses omitted!
      },
      transaction: {
        message: {
          addressTableLookups: [{ accountKey: new PublicKey(EXTERNAL_WALLET), writableIndexes: [0], readonlyIndexes: [] }],
          isAccountSigner: () => true,
          getAccountKeys: () => {
            throw new Error("address table lookups were not resolved");
          },
          compiledInstructions: [{ programIdIndex: 4 }],
        },
      },
    });

    const res = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_missing_alt",
      txSignature: "7".repeat(88),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("address lookup tables");
  });
});

describe("Phase 3.1.3: E3 Execution Blocker Remediation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.tradeRow = null;
    mockState.existingLedger = null;
    mockState.existingActivity = null;
    mockState.updatedSets = [];
    mockState.insertedLedger = [];
    mockGetMarketDataSnapshot.mockResolvedValue({
      status: "live",
      providerName: "CoinGecko",
      nativePricesUsd: { SOL: 150, ETH: 2500 },
      fetchedAt: Date.now(),
    });
  });

  function makeE3Trade(overrides: Record<string, unknown> = {}) {
    const now = new Date();
    return {
      id: "trade_e3_1",
      userId: "user_1",
      network: "solana",
      txSignature: null,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      direction: "buy",
      inputMint: WSOL_MINT,
      outputMint: TOKEN_MINT,
      inputAmount: "1000000000",
      outputAmount: "5000000",
      grossSolAmount: "1000000000",
      hafnirFeeBps: 100,
      hafnirFeeAmount: "10000000",
      feeAsset: "WSOL",
      feeMint: WSOL_MINT,
      swapMode: "ExactIn",
      preparedMessageHash: computeMessageSha256(new Uint8Array([1, 2, 3, 4])),
      feeRecipient: FEE_RECIPIENT,
      feeAccount: FEE_ACCOUNT,
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      createdAt: now,
      ...overrides,
    };
  }

  it("Blocker 1: rejects substituted or mutated transaction message before any DB state transition (including failed tx)", async () => {
    const trade = makeE3Trade({ id: "trade_b1_subst" });
    mockState.tradeRow = trade;
    const keys = buildKeys();
    const nowSec = Math.floor((trade.createdAt as Date).getTime() / 1000) + 1;

    // Even if on-chain tx failed (meta.err != null), substituted message must be rejected BEFORE marking failed
    mockGetTransaction.mockResolvedValueOnce({
      blockTime: nowSec,
      meta: {
        err: { InstructionError: [0, { Custom: 6001 }] },
        fee: 5000,
        preBalances: [5_000_000_000, 0, 2_039_280, 0, 1, 1],
        postBalances: [4_999_995_000, 0, 2_039_280, 0, 1, 1],
        preTokenBalances: [],
        postTokenBalances: [],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([9, 9, 9, 9]), // mutated message!
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: makeAccountKeysAccessor(keys),
          compiledInstructions: [{ programIdIndex: 4 }],
        },
      },
    });

    const res = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_b1_subst",
      txSignature: "1".repeat(88),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("does not match the prepared transaction message");
    expect(mockState.updatedSets.length).toBe(0);
    expect(mockState.insertedLedger.length).toBe(0);
  });

  it("Blocker 1: extracts canonical message bytes from plain JSON-RPC MessageV0 and raw serialized VersionedTransaction", () => {
    const v0Msg = new MessageV0({
      header: {
        numRequiredSignatures: 1,
        numReadonlySignedAccounts: 0,
        numReadonlyUnsignedAccounts: 1,
      },
      staticAccountKeys: [new PublicKey(USER_WALLET), new PublicKey(TOKEN_MINT)],
      recentBlockhash: "11111111111111111111111111111111" as Blockhash,
      compiledInstructions: [
        { programIdIndex: 1, accountKeyIndexes: [0], data: new Uint8Array([7]) },
      ],
      addressTableLookups: [],
    });
    const expectedBytes = v0Msg.serialize();

    // Plain JSON-RPC object without .serialize()
    const plainJsonTx = {
      transaction: {
        message: {
          header: v0Msg.header,
          staticAccountKeys: [USER_WALLET, TOKEN_MINT],
          recentBlockhash: "11111111111111111111111111111111" as Blockhash,
          compiledInstructions: [
            { programIdIndex: 1, accountKeyIndexes: [0], data: new Uint8Array([7]) },
          ],
          addressTableLookups: [],
        },
      },
    } as unknown as Parameters<typeof extractOnChainMessageBytes>[0];

    expect(extractOnChainMessageBytes(plainJsonTx)).toEqual(expectedBytes);

    // Raw base64 serialized VersionedTransaction
    const rawTx = new VersionedTransaction(v0Msg);
    rawTx.signatures = [new Uint8Array(64).fill(1)];
    const rawBase64 = Buffer.from(rawTx.serialize()).toString("base64");
    expect(
      extractOnChainMessageBytes({ transaction: rawBase64 } as unknown as Parameters<
        typeof extractOnChainMessageBytes
      >[0]),
    ).toEqual(expectedBytes);
  });

  it("Blocker 2: rejects historical/incomplete trade missing swapMode, feeMint, or preparedMessageHash at confirmation", async () => {
    mockState.tradeRow = makeE3Trade({ id: "trade_b2_null", swapMode: null });
    const res1 = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_b2_null",
      txSignature: "2".repeat(88),
    });
    expect(res1.ok).toBe(false);
    if (!res1.ok) expect(res1.error).toContain("swapMode");

    mockState.tradeRow = makeE3Trade({ id: "trade_b2_mint", feeMint: null });
    const res2 = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_b2_mint",
      txSignature: "2".repeat(88),
    });
    expect(res2.ok).toBe(false);
    if (!res2.ok) expect(res2.error).toContain("feeMint");
  });

  it("Blocker 3: rejects feeAccount outflow inside Jupiter even when external inflow offsets it, and rejects SyncNative on feeAccount", () => {
    const keys = buildKeys();
    const syncNativeIx = {
      programIdIndex: 6, // SPL Token
      accounts: [2], // FEE_ACCOUNT
      data: new Uint8Array([17]), // SyncNative
    };

    const syncRes = verifyJupiterFeeAttribution({
      onChainTx: {
        meta: {
          innerInstructions: [
            {
              index: 0,
              instructions: [
                {
                  programIdIndex: 6,
                  accounts: [7, 2, 0],
                  data: makeSplTransferData(BigInt(10_000_000)),
                },
                syncNativeIx,
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof verifyJupiterFeeAttribution>[0]["onChainTx"],
      accountKeys: keys,
      feeAccount: FEE_ACCOUNT,
      feeDelta: BigInt(10_000_000),
      preTokenBalances: [{ accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "0" } }],
      postTokenBalances: [{ accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "10000000" } }],
    });
    expect(syncRes.ok).toBe(false);
    if (!syncRes.ok) expect(syncRes.reason).toContain("SyncNative");

    // Outflow from feeAccount inside Jupiter + compensating external inflow
    const outflowRes = verifyJupiterFeeAttribution({
      onChainTx: {
        meta: {
          innerInstructions: [
            {
              index: 0,
              instructions: [
                {
                  programIdIndex: 6,
                  accounts: [7, 2, 0],
                  data: makeSplTransferData(BigInt(15_000_000)),
                },
                {
                  programIdIndex: 6,
                  accounts: [2, 8, 0], // outflow from feeAccount to EXTERNAL_WALLET
                  data: makeSplTransferData(BigInt(5_000_000)),
                },
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof verifyJupiterFeeAttribution>[0]["onChainTx"],
      accountKeys: keys,
      feeAccount: FEE_ACCOUNT,
      feeDelta: BigInt(10_000_000),
      preTokenBalances: [{ accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "0" } }],
      postTokenBalances: [{ accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "10000000" } }],
    });
    expect(outflowRes.ok).toBe(false);
    if (!outflowRes.ok) expect(outflowRes.reason).toContain("outflow");
  });

  it("Blocker 4: allows legitimate Jupiter downstream AMM CPI inside jupGroup while rejecting unknown top-level third-party program", () => {
    const DOWNSTREAM_AMM_PROGRAM = "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8";
    const UNKNOWN_THIRD_PARTY = "Memo111111111111111111111111111111111111112";
    const keys = buildKeys([DOWNSTREAM_AMM_PROGRAM, UNKNOWN_THIRD_PARTY]);

    // 1) Downstream AMM inside jupGroup (index 0) -> allowed!
    const ammAllowed = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1, 1],
          postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1, 1],
          preTokenBalances: [],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000" } },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [{ programIdIndex: 9, accounts: [0, 3], data: new Uint8Array([1]) }],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(ammAllowed.ok).toBe(true);

    // 2) Unknown third-party program at top-level (index 1) -> rejected!
    const topLevelRejected = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1, 1],
          postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1, 1],
          preTokenBalances: [],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000" } },
          ],
          innerInstructions: [{ index: 0, instructions: [] }],
        },
        transaction: {
          message: {
            compiledInstructions: [{ programIdIndex: 4 }, { programIdIndex: 10 }],
          },
        },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(topLevelRejected.ok).toBe(false);
    if (!topLevelRejected.ok) {
      expect(topLevelRejected.reason).toContain("third-party instruction");
    }
  });

  it("Blocker 5: decodes Token-2022 withheld transfer fees on tokenMint, rejects 100%-withheld trap, and audits withheldFeeAmount", () => {
    const keys = buildKeys([TOKEN_2022_PROGRAM]); // index 9

    // 1) Valid Token-2022 TransferCheckedWithFee (500_000 withheld out of 5_000_000)
    const okRes = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          preTokenBalances: [],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "4500000" } },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                {
                  programIdIndex: 9,
                  accounts: [8, 1, 3, 0], // [source, TOKEN_MINT, TOKEN_ATA, authority]
                  data: makeToken2022TransferCheckedWithFeeData(BigInt(5_000_000), 6, BigInt(500_000)),
                },
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(okRes).toEqual({
      ok: true,
      grossSolAmount: "1000000000",
      withheldFeeAmount: "500000",
    });

    // 2) 100%-withheld trap -> rejected
    const trapRes = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          preTokenBalances: [],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000" } },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                {
                  programIdIndex: 9,
                  accounts: [8, 1, 3, 0],
                  data: makeToken2022TransferCheckedWithFeeData(BigInt(5_000_000), 6, BigInt(5_000_000)),
                },
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(trapRes.ok).toBe(false);
    if (!trapRes.ok) expect(trapRes.reason).toContain("withheld 100%");
  });

  it("Blocker 6: allows sponsored ATA closure back to original feePayer rent payer, and rejects unauthorized rent diversion", () => {
    const RENT = BigInt(2_039_280);
    // Index 0 = EXTERNAL_WALLET (feePayer), Index 8 = USER_WALLET (non-fee-payer)
    const keys = [
      EXTERNAL_WALLET, // 0: feePayer
      TOKEN_MINT, // 1
      FEE_ACCOUNT, // 2
      TOKEN_ATA, // 3
      JUPITER_V6_PROGRAM_ID, // 4
      SYSTEM_PROGRAM, // 5
      SPL_TOKEN_PROGRAM, // 6
      WSOL_ATA, // 7
      USER_WALLET, // 8
    ];

    // 1) Sponsored WSOL ATA: feePayer (0) creates WSOL_ATA (7) and closes it back to feePayer (0)
    const sponsoredOk = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 3_000_000_000],
          postBalances: [4_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 2_000_000_000],
          preTokenBalances: [],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000" } },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                { programIdIndex: 5, accounts: [0, 7], data: makeSystemCreateAccountData(RENT) },
                { programIdIndex: 6, accounts: [7, 0, 8], data: makeCloseAccountData() },
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(sponsoredOk).toEqual({
      ok: true,
      grossSolAmount: "1000000000",
      withheldFeeAmount: "0",
    });

    // 2) Existing user-funded WSOL ATA (preBalance = RENT) closed to feePayer (0) without feePayer funding it -> unauthorized rent diversion!
    const diversionRejected = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, Number(RENT), 3_000_000_000],
          postBalances: [5_002_034_280, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 2_000_000_000],
          preTokenBalances: [
            { accountIndex: 7, mint: WSOL_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "0" } },
          ],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000" } },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                { programIdIndex: 6, accounts: [7, 0, 8], data: makeCloseAccountData() },
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(diversionRejected.ok).toBe(false);
    if (!diversionRejected.ok) {
      expect(diversionRejected.reason).toContain("rent diversion");
    }
  });

  it("Evidence Gap 1 (MessageV0 reconstruction): reconstructs plain JSON-RPC MessageV0 with non-empty addressTableLookups and base58 instruction data to identical bytes and SHA-256 digest", () => {
    const altKey = new PublicKey(EXTERNAL_WALLET);
    const ixBytes = new Uint8Array([3, 64, 66, 15, 0, 0, 0, 0, 0]);
    const v0Msg = new MessageV0({
      header: {
        numRequiredSignatures: 1,
        numReadonlySignedAccounts: 0,
        numReadonlyUnsignedAccounts: 1,
      },
      staticAccountKeys: [new PublicKey(USER_WALLET), new PublicKey(TOKEN_MINT)],
      recentBlockhash: "11111111111111111111111111111111" as Blockhash,
      compiledInstructions: [
        {
          programIdIndex: 1,
          accountKeyIndexes: [0, 2, 3],
          data: ixBytes,
        },
      ],
      addressTableLookups: [
        {
          accountKey: altKey,
          writableIndexes: [0, 2],
          readonlyIndexes: [1],
        },
      ],
    });
    const expectedBytes = v0Msg.serialize();
    const expectedHash = computeMessageSha256(expectedBytes);

    const plainJsonRpcTx = {
      transaction: {
        message: {
          header: v0Msg.header,
          staticAccountKeys: [USER_WALLET, TOKEN_MINT],
          recentBlockhash: "11111111111111111111111111111111",
          compiledInstructions: [
            {
              programIdIndex: 1,
              accountKeyIndexes: [0, 2, 3],
              data: bs58.encode(ixBytes),
            },
          ],
          addressTableLookups: [
            {
              accountKey: EXTERNAL_WALLET,
              writableIndexes: [0, 2],
              readonlyIndexes: [1],
            },
          ],
        },
      },
    } as unknown as Parameters<typeof extractOnChainMessageBytes>[0];

    const reconstructed = extractOnChainMessageBytes(plainJsonRpcTx);
    expect(reconstructed).not.toBeNull();
    expect(reconstructed).toEqual(expectedBytes);
    expect(computeMessageSha256(reconstructed!)).toBe(expectedHash);
  });

  it("Evidence Gap 2 (Instruction classification): rejects unknown inner instruction under a non-Jupiter top-level instruction while preserving Jupiter downstream AMM CPI", () => {
    const DOWNSTREAM_AMM_PROGRAM = "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8";
    const UNKNOWN_INNER_PROGRAM = "Memo111111111111111111111111111111111111112";
    const ASSOCIATED_TOKEN_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
    const keys = buildKeys([
      DOWNSTREAM_AMM_PROGRAM, // 9
      UNKNOWN_INNER_PROGRAM, // 10
      ASSOCIATED_TOKEN_PROGRAM, // 11
    ]);

    const res = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1, 1, 1],
          postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1, 1, 1],
          preTokenBalances: [],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000" } },
          ],
          innerInstructions: [
            // index 0 = Jupiter v6 -> legitimate downstream AMM CPI
            {
              index: 0,
              instructions: [
                { programIdIndex: 9, accounts: [0, 3], data: new Uint8Array([1]) },
              ],
            },
            // index 1 = AssociatedTokenProgram (allowlisted top-level) -> unknown inner CPI
            {
              index: 1,
              instructions: [
                { programIdIndex: 10, accounts: [0, 3], data: new Uint8Array([9]) },
              ],
            },
          ],
        },
        transaction: {
          message: {
            compiledInstructions: [
              { programIdIndex: 4 }, // index 0: Jupiter v6
              { programIdIndex: 11, accounts: [0, 3, 0, 1], data: new Uint8Array([1]) }, // index 1: ATA CreateIdempotent
            ],
          },
        },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toContain("third-party instruction");
      expect(res.reason).toContain(UNKNOWN_INNER_PROGRAM);
    }
  });

  it("Evidence Gap 3 (Fee-account reconciliation): rejects non-Jupiter SPL transfer out of feeAccount, CloseAccount, and SetAuthority targeting feeAccount", () => {
    const keys = buildKeys();
    const basePre = [{ accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "0" } }];
    const basePost = [{ accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "10000000" } }];
    const validJupInner = [
      {
        index: 0,
        instructions: [
          {
            programIdIndex: 6,
            accounts: [7, 2, 0],
            data: makeSplTransferData(BigInt(10_000_000)),
          },
        ],
      },
    ];

    // 1) Non-Jupiter SPL Transfer out of feeAccount (index 2 -> index 8)
    const nonJupOutflow = verifyJupiterFeeAttribution({
      onChainTx: {
        meta: { innerInstructions: validJupInner },
        transaction: {
          message: {
            compiledInstructions: [
              { programIdIndex: 4 },
              { programIdIndex: 6, accounts: [2, 8, 0], data: makeSplTransferData(BigInt(1_000_000)) },
            ],
          },
        },
      } as unknown as Parameters<typeof verifyJupiterFeeAttribution>[0]["onChainTx"],
      accountKeys: keys,
      feeAccount: FEE_ACCOUNT,
      feeDelta: BigInt(10_000_000),
      preTokenBalances: basePre,
      postTokenBalances: basePost,
    });
    expect(nonJupOutflow.ok).toBe(false);
    if (!nonJupOutflow.ok) expect(nonJupOutflow.reason).toContain("outflow");

    // 2) CloseAccount targeting feeAccount
    const closeFeeAcct = verifyJupiterFeeAttribution({
      onChainTx: {
        meta: { innerInstructions: validJupInner },
        transaction: {
          message: {
            compiledInstructions: [
              { programIdIndex: 4 },
              { programIdIndex: 6, accounts: [2, 8, 0], data: makeCloseAccountData() },
            ],
          },
        },
      } as unknown as Parameters<typeof verifyJupiterFeeAttribution>[0]["onChainTx"],
      accountKeys: keys,
      feeAccount: FEE_ACCOUNT,
      feeDelta: BigInt(10_000_000),
      preTokenBalances: basePre,
      postTokenBalances: basePost,
    });
    expect(closeFeeAcct.ok).toBe(false);
    if (!closeFeeAcct.ok) expect(closeFeeAcct.reason).toContain("CloseAccount");

    // 3) SetAuthority (opcode 6) targeting feeAccount inside jupGroup
    const setAuthData = new Uint8Array(3);
    setAuthData[0] = 6; // SetAuthority
    const setAuthFeeAcct = verifyJupiterFeeAttribution({
      onChainTx: {
        meta: {
          innerInstructions: [
            {
              index: 0,
              instructions: [
                ...validJupInner[0]!.instructions,
                { programIdIndex: 6, accounts: [2, 0], data: setAuthData },
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof verifyJupiterFeeAttribution>[0]["onChainTx"],
      accountKeys: keys,
      feeAccount: FEE_ACCOUNT,
      feeDelta: BigInt(10_000_000),
      preTokenBalances: basePre,
      postTokenBalances: basePost,
    });
    expect(setAuthFeeAcct.ok).toBe(false);
    if (!setAuthFeeAcct.ok) expect(setAuthFeeAcct.reason).toContain("authority");
  });

  it("Evidence Gap 4 (Token-2022 withheld fees): confirmAndReconcileSolanaTrade persists token2022WithheldFeeAmount in auditMetadata and rejects WithdrawWithheldTokensFromAccounts / HarvestWithheldTokensToMint", async () => {
    const trade = makeE3Trade({ id: "trade_e3_t22_audit" });
    mockState.tradeRow = trade;
    const keys = buildKeys([TOKEN_2022_PROGRAM]); // index 9
    const nowSec = Math.floor((trade.createdAt as Date).getTime() / 1000) + 1;

    // 1) End-to-end confirmAndReconcileSolanaTrade persists token2022WithheldFeeAmount
    mockGetTransaction.mockResolvedValueOnce({
      blockTime: nowSec,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
        postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
        preTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "0" } },
        ],
        postTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "10000000" } },
          { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "4500000" } },
        ],
        innerInstructions: [
          {
            index: 0,
            instructions: [
              {
                programIdIndex: 6,
                accounts: [7, 2, 0],
                data: makeSplTransferData(BigInt(10_000_000)),
              },
              {
                programIdIndex: 9,
                accounts: [8, 1, 3, 0],
                data: makeToken2022TransferCheckedWithFeeData(BigInt(5_000_000), 6, BigInt(500_000)),
              },
            ],
          },
        ],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: makeAccountKeysAccessor(keys),
          compiledInstructions: [{ programIdIndex: 4 }],
        },
      },
    });

    const confirmRes = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_e3_t22_audit",
      txSignature: "9".repeat(88),
    });
    expect(confirmRes.ok).toBe(true);
    const ledgerRow = mockState.insertedLedger.find(
      (r) => r.solanaExecutionId === "trade_e3_t22_audit",
    );
    expect(ledgerRow).toBeDefined();
    const parsedAudit = JSON.parse(String(ledgerRow?.auditMetadata)) as Record<
      string,
      unknown
    >;
    expect(parsedAudit.token2022WithheldFeeAmount).toBe("500000");

    // 2) Reject WithdrawWithheldTokensFromAccounts (opcode 26, sub-opcode 3) targeting userTokenAccounts
    const withdrawWithheld = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          preTokenBalances: [],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "4500000" } },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                {
                  programIdIndex: 9,
                  accounts: [1, 8, 0, 3], // [mint, dest, authority, userTokenAccount]
                  data: new Uint8Array([26, 3]), // WithdrawWithheldTokensFromAccounts
                },
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(withdrawWithheld.ok).toBe(false);
    if (!withdrawWithheld.ok) expect(withdrawWithheld.reason).toContain("withheld-fee harvest/withdraw");

    // 3) Reject HarvestWithheldTokensToMint (opcode 26, sub-opcode 4) targeting feeAccount
    const harvestToMint = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          preTokenBalances: [],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "4500000" } },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                {
                  programIdIndex: 9,
                  accounts: [1, 2], // [mint, feeAccount]
                  data: new Uint8Array([26, 4]), // HarvestWithheldTokensToMint
                },
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(harvestToMint.ok).toBe(false);
    if (!harvestToMint.ok) expect(harvestToMint.reason).toContain("withheld-fee harvest/withdraw");
  });

  it("Blocker 5 regression: handles Token-2022 sell withheld fees and rejects malformed, decimals-mismatched, over-withheld, balance-inconsistent, and outside-Jupiter TransferCheckedWithFee", () => {
    const keys = buildKeys([TOKEN_2022_PROGRAM]); // index 9

    // 1) Valid Token-2022 sell with withheld transfer fee (500_000 withheld out of 5_000_000 sold)
    const sellOk = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          postBalances: [5_989_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          preTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000", decimals: 6 } },
          ],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "0", decimals: 6 } },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                {
                  programIdIndex: 9,
                  accounts: [3, 1, 8, 0], // [userTokenAta, TOKEN_MINT, poolVault, authority]
                  data: makeToken2022TransferCheckedWithFeeData(BigInt(5_000_000), 6, BigInt(500_000)),
                },
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "sell",
      feeDelta: BigInt(10_000_000),
    });
    expect(sellOk).toEqual({
      ok: true,
      grossSolAmount: "1000000000",
      withheldFeeAmount: "500000",
    });

    // 2) Malformed TransferCheckedWithFee (truncated bytes) inside Jupiter -> rejected
    const malformedRes = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          preTokenBalances: [],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "4500000", decimals: 6 } },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                {
                  programIdIndex: 9,
                  accounts: [8, 1, 3, 0],
                  data: new Uint8Array([26, 1, 1, 2, 3]), // truncated TransferCheckedWithFee
                },
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(malformedRes.ok).toBe(false);
    if (!malformedRes.ok) expect(malformedRes.reason).toContain("Malformed Token-2022");

    // 3) withheldFee > amount -> rejected
    const overWithheldRes = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          preTokenBalances: [],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "4500000", decimals: 6 } },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                {
                  programIdIndex: 9,
                  accounts: [8, 1, 3, 0],
                  data: makeToken2022TransferCheckedWithFeeData(BigInt(5_000_000), 6, BigInt(5_000_001)),
                },
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(overWithheldRes.ok).toBe(false);
    if (!overWithheldRes.ok) expect(overWithheldRes.reason).toContain("withheld fee exceeds transfer amount");

    // 4) Decimals mismatch on TransferCheckedWithFee -> rejected
    const decimalsMismatchRes = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          preTokenBalances: [],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "4500000", decimals: 6 } },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                {
                  programIdIndex: 9,
                  accounts: [8, 1, 3, 0],
                  data: makeToken2022TransferCheckedWithFeeData(BigInt(5_000_000), 9, BigInt(500_000)),
                },
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(decimalsMismatchRes.ok).toBe(false);
    if (!decimalsMismatchRes.ok) expect(decimalsMismatchRes.reason).toContain("decimals (9) do not match tokenMint decimals (6)");

    // 5) Inconsistent token balance delta vs TransferCheckedWithFee net delivered amount -> rejected
    const inconsistentBalRes = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          preTokenBalances: [],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000", decimals: 6 } },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                {
                  programIdIndex: 9,
                  accounts: [8, 1, 3, 0],
                  data: makeToken2022TransferCheckedWithFeeData(BigInt(5_000_000), 6, BigInt(500_000)),
                },
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(inconsistentBalRes.ok).toBe(false);
    if (!inconsistentBalRes.ok) expect(inconsistentBalRes.reason).toContain("does not match on-chain balance delta");

    // 6) Unauthorized TransferCheckedWithFee outside Jupiter with authority = userWallet -> rejected
    const outsideJupRes = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          preTokenBalances: [],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "4500000", decimals: 6 } },
          ],
          innerInstructions: [{ index: 0, instructions: [] }],
        },
        transaction: {
          message: {
            compiledInstructions: [
              { programIdIndex: 4 },
              {
                programIdIndex: 9,
                accounts: [8, 1, 8, 0], // external accounts, but authority is USER_WALLET (0)
                data: makeToken2022TransferCheckedWithFeeData(BigInt(1_000_000), 6, BigInt(100_000)),
              },
            ],
          },
        },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(outsideJupRes.ok).toBe(false);
    if (!outsideJupRes.ok) expect(outsideJupRes.reason).toContain("outside Jupiter");

    // 7) 100%-withheld trap on sell -> rejected
    const sellTrapRes = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          postBalances: [5_989_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0, 1],
          preTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000", decimals: 6 } },
          ],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "0", decimals: 6 } },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                {
                  programIdIndex: 9,
                  accounts: [3, 1, 8, 0],
                  data: makeToken2022TransferCheckedWithFeeData(BigInt(5_000_000), 6, BigInt(5_000_000)),
                },
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "sell",
      feeDelta: BigInt(10_000_000),
    });
    expect(sellTrapRes.ok).toBe(false);
    if (!sellTrapRes.ok) expect(sellTrapRes.reason).toContain("withheld 100%");
  });

  it("Blocker 6 regression: enforces sponsored ATA closure rent returns to original feePayer across single/multiple closures, Token-2022, malformed/ambiguous evidence, and confirmAndReconcileSolanaTrade", async () => {
    const RENT = BigInt(2_039_280);
    const SECOND_USER_ATA = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
    const THIRD_PARTY = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";
    const keys = [
      EXTERNAL_WALLET, // 0: feePayer
      TOKEN_MINT, // 1
      FEE_ACCOUNT, // 2
      TOKEN_ATA, // 3
      JUPITER_V6_PROGRAM_ID, // 4
      SYSTEM_PROGRAM, // 5
      SPL_TOKEN_PROGRAM, // 6
      WSOL_ATA, // 7
      USER_WALLET, // 8
      SECOND_USER_ATA, // 9
      THIRD_PARTY, // 10
      TOKEN_2022_PROGRAM, // 11
    ];

    // 1) Rejection when sponsored same-tx created+closed ATA redirects rent to USER_WALLET
    const redirectToUser = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 3_000_000_000, 0, 0, 1],
          postBalances: [4_997_955_720, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 2_002_039_280, 0, 0, 1],
          preTokenBalances: [],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000" } },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                { programIdIndex: 5, accounts: [0, 7], data: makeSystemCreateAccountData(RENT) },
                { programIdIndex: 6, accounts: [7, 8, 8], data: makeCloseAccountData() }, // dest = USER_WALLET (8)
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(redirectToUser.ok).toBe(false);
    if (!redirectToUser.ok) expect(redirectToUser.reason).toContain("original feePayer");

    // 2) Rejection when sponsored ATA redirects rent to a third-party account
    const redirectToThirdParty = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 3_000_000_000, 0, 0, 1],
          postBalances: [4_997_955_720, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 2_000_000_000, 0, Number(RENT), 1],
          preTokenBalances: [],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000" } },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                { programIdIndex: 5, accounts: [0, 7], data: makeSystemCreateAccountData(RENT) },
                { programIdIndex: 6, accounts: [7, 10, 8], data: makeCloseAccountData() }, // dest = THIRD_PARTY (10)
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(redirectToThirdParty.ok).toBe(false);
    if (!redirectToThirdParty.ok) expect(redirectToThirdParty.reason).toContain("original feePayer");

    // 3) Multiple ATA closures: sponsored WSOL_ATA (7) -> feePayer (0), existing SECOND_USER_ATA (9) -> USER_WALLET (8), with Token-2022 TransferCheckedWithFee
    const multiCloseOk = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [
            5_000_000_000,
            0,
            2_039_280,
            2_039_280,
            1,
            1,
            1,
            0,
            3_000_000_000,
            Number(RENT),
            0,
            1,
          ],
          postBalances: [
            4_999_995_000, // feePayer paid 5000 tx fee; sponsored rent created+closed net 0
            0,
            2_039_280,
            2_039_280,
            1,
            1,
            1,
            0,
            2_000_000_000 + Number(RENT), // USER_WALLET spent 1 SOL + received own SECOND_USER_ATA rent
            0,
            0,
            1,
          ],
          preTokenBalances: [
            { accountIndex: 9, mint: WSOL_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "0", decimals: 9 } },
          ],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "4500000", decimals: 6 } },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                { programIdIndex: 5, accounts: [0, 7], data: makeSystemCreateAccountData(RENT) },
                { programIdIndex: 6, accounts: [7, 0, 8], data: makeCloseAccountData() }, // sponsored -> feePayer (0)
                { programIdIndex: 6, accounts: [9, 8, 8], data: makeCloseAccountData() }, // user-owned -> USER_WALLET (8)
                {
                  programIdIndex: 11,
                  accounts: [10, 1, 3, 0],
                  data: makeToken2022TransferCheckedWithFeeData(BigInt(5_000_000), 6, BigInt(500_000)),
                },
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(multiCloseOk).toEqual({
      ok: true,
      grossSolAmount: "1000000000",
      withheldFeeAmount: "500000",
    });

    // 4) Missing feePayer evidence (empty accountKeys[0]) -> rejected
    const missingFeePayerKeys = [...keys];
    missingFeePayerKeys[0] = "";
    const missingFeePayer = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 3_000_000_000, 0, 0, 1],
          postBalances: [4_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 2_000_000_000, 0, 0, 1],
          preTokenBalances: [],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000" } },
          ],
          innerInstructions: [{ index: 0, instructions: [] }],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: missingFeePayerKeys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(missingFeePayer.ok).toBe(false);
    if (!missingFeePayer.ok) expect(missingFeePayer.reason).toContain("feePayer is missing");

    // 5) Malformed CloseAccount instruction (extra byte) -> rejected
    const malformedClose = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 3_000_000_000, 0, 0, 1],
          postBalances: [4_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 2_000_000_000, 0, 0, 1],
          preTokenBalances: [],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000" } },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                { programIdIndex: 6, accounts: [7, 0, 8], data: new Uint8Array([9, 1]) },
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(malformedClose.ok).toBe(false);
    if (!malformedClose.ok) expect(malformedClose.reason).toContain("Malformed SPL Token CloseAccount");

    // 6) Ambiguous multiple payers for created ATA rent -> rejected
    const ambiguousPayers = extractActualSolanaNotional({
      onChainTx: {
        meta: {
          err: null,
          fee: 5000,
          preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 3_000_000_000, 0, 0, 1],
          postBalances: [4_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 2_000_000_000, 0, 0, 1],
          preTokenBalances: [],
          postTokenBalances: [
            { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000" } },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                { programIdIndex: 5, accounts: [0, 7], data: makeSystemCreateAccountData(RENT) },
                { programIdIndex: 5, accounts: [10, 7], data: makeSystemCreateAccountData(RENT) },
                { programIdIndex: 6, accounts: [7, 0, 8], data: makeCloseAccountData() },
              ],
            },
          ],
        },
        transaction: { message: { compiledInstructions: [{ programIdIndex: 4 }] } },
      } as unknown as Parameters<typeof extractActualSolanaNotional>[0]["onChainTx"],
      accountKeys: keys,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      feeAccount: FEE_ACCOUNT,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(ambiguousPayers.ok).toBe(false);
    if (!ambiguousPayers.ok) expect(ambiguousPayers.reason).toContain("Ambiguous multiple payers");

    // 7) End-to-end confirmAndReconcileSolanaTrade with sponsored ATA closure to feePayer -> succeeds & reconciles
    const trade = makeE3Trade({ id: "trade_e3_b6_sponsored" });
    mockState.tradeRow = trade;
    mockState.updatedSets = [];
    const nowSec = Math.floor((trade.createdAt as Date).getTime() / 1000) + 1;

    mockGetTransaction.mockResolvedValueOnce({
      blockTime: nowSec,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 3_000_000_000, 0, 0, 1],
        postBalances: [4_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 2_000_000_000, 0, 0, 1],
        preTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "0" } },
        ],
        postTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, uiTokenAmount: { amount: "10000000" } },
          { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000" } },
        ],
        innerInstructions: [
          {
            index: 0,
            instructions: [
              { programIdIndex: 5, accounts: [0, 7], data: makeSystemCreateAccountData(RENT) },
              { programIdIndex: 6, accounts: [7, 0, 8], data: makeCloseAccountData() },
              { programIdIndex: 6, accounts: [7, 2, 0], data: makeSplTransferData(BigInt(10_000_000)) },
            ],
          },
        ],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (i: number) => i === 8,
          getAccountKeys: makeAccountKeysAccessor(keys),
          compiledInstructions: [{ programIdIndex: 4 }],
        },
      },
    });

    const confirmRes = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_e3_b6_sponsored",
      txSignature: "a".repeat(88),
    });
    expect(confirmRes.ok).toBe(true);
    expect(mockState.updatedSets[0]?.reconciliationStatus).toBe("reconciled");
    expect(mockState.updatedSets[0]?.grossSolAmount).toBe("1000000000");
  });

  it("E3 Consolidated Cross-Blocker: verifies Blockers 1-6 together end-to-end (preparedMessageHash + Jupiter/AMM CPI + WSOL wrap + Token-2022 withheld fee + sponsored ATA create/close + replay ledger recovery)", async () => {
    const RENT = BigInt(2_039_280);
    const DOWNSTREAM_AMM_PROGRAM = "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8";
    const ASSOCIATED_TOKEN_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
    const POOL_VAULT = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";
    const keys = [
      EXTERNAL_WALLET, // 0: feePayer (relayer)
      TOKEN_MINT, // 1
      FEE_ACCOUNT, // 2
      TOKEN_ATA, // 3
      JUPITER_V6_PROGRAM_ID, // 4
      SYSTEM_PROGRAM, // 5
      SPL_TOKEN_PROGRAM, // 6
      WSOL_ATA, // 7
      USER_WALLET, // 8: user signer
      TOKEN_2022_PROGRAM, // 9
      DOWNSTREAM_AMM_PROGRAM, // 10
      ASSOCIATED_TOKEN_PROGRAM, // 11
      POOL_VAULT, // 12
    ];

    const trade = makeE3Trade({ id: "trade_e3_consolidated_all6" });
    mockState.tradeRow = trade;
    mockState.updatedSets = [];
    mockState.insertedLedger = [];
    mockState.existingLedger = null;
    mockState.existingActivity = null;
    const nowSec = Math.floor((trade.createdAt as Date).getTime() / 1000) + 1;

    // Build SyncNative (opcode 17) data
    const syncNativeData = new Uint8Array([17]);
    // Build SystemProgram.Transfer (opcode 2, u64 lamports = 1_000_000_000)
    const sysTransferData = Buffer.alloc(12);
    sysTransferData.writeUInt32LE(2, 0);
    sysTransferData.writeBigUInt64LE(BigInt(1_000_000_000), 4);

    const onChainTx = {
      blockTime: nowSec,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 3_000_000_000, 1, 1, 1, 0],
        postBalances: [4_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 2_000_000_000, 1, 1, 1, 0],
        preTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, owner: FEE_RECIPIENT, uiTokenAmount: { amount: "0", decimals: 9 } },
          { accountIndex: 7, mint: WSOL_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "0", decimals: 9 } },
        ],
        postTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, owner: FEE_RECIPIENT, uiTokenAmount: { amount: "10000000", decimals: 9 } },
          { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "4500000", decimals: 6 } },
        ],
        innerInstructions: [
          {
            // index 0: ATA CreateIdempotent by feePayer (0) -> System CreateAccount
            index: 0,
            instructions: [
              { programIdIndex: 5, accounts: [0, 7], data: makeSystemCreateAccountData(RENT) },
            ],
          },
          {
            // index 2: Jupiter v6 -> WSOL fee transfer, downstream AMM CPI, Token-2022 TransferCheckedWithFee, sponsored CloseAccount to feePayer (0)
            index: 2,
            instructions: [
              { programIdIndex: 6, accounts: [7, 2, 8], data: makeSplTransferData(BigInt(10_000_000)) },
              { programIdIndex: 10, accounts: [7, 12], data: new Uint8Array([1]) },
              {
                programIdIndex: 9,
                accounts: [12, 1, 3, 0],
                data: makeToken2022TransferCheckedWithFeeData(BigInt(5_000_000), 6, BigInt(500_000)),
              },
              { programIdIndex: 6, accounts: [7, 0, 8], data: makeCloseAccountData() },
            ],
          },
        ],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]), // matches preparedMessageHash
          isAccountSigner: (i: number) => i === 0 || i === 8,
          getAccountKeys: makeAccountKeysAccessor(keys),
          compiledInstructions: [
            { programIdIndex: 11, accounts: [0, 7, 8, 1], data: new Uint8Array([1]) }, // index 0: ATA CreateIdempotent
            { programIdIndex: 5, accounts: [8, 7], data: sysTransferData }, // index 1: User wraps 1 SOL into WSOL_ATA
            { programIdIndex: 4 }, // index 2: Jupiter v6
            { programIdIndex: 6, accounts: [7], data: syncNativeData }, // index 3: SyncNative on WSOL_ATA
          ],
        },
      },
    };

    mockGetTransaction.mockResolvedValueOnce(onChainTx);

    const confirmRes = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_e3_consolidated_all6",
      txSignature: "b".repeat(88),
    });
    expect(confirmRes.ok).toBe(true);
    expect(mockState.updatedSets[0]?.reconciliationStatus).toBe("reconciled");
    expect(mockState.updatedSets[0]?.grossSolAmount).toBe("1000000000");

    const ledgerRow = mockState.insertedLedger.find(
      (r) => r.solanaExecutionId === "trade_e3_consolidated_all6",
    );
    expect(ledgerRow).toBeDefined();
    const audit = JSON.parse(String(ledgerRow?.auditMetadata)) as Record<string, unknown>;
    expect(audit.notionalVerificationReason).toBeNull();
    expect(audit.verifiedGrossSolAmount).toBe("1000000000");
    expect(audit.token2022WithheldFeeAmount).toBe("500000");

    // Replay recovery using identical transaction evidence when ledger row was missing & onChainFeeDelta null
    mockState.tradeRow = {
      ...trade,
      executionStatus: "confirmed",
      confirmationStatus: "confirmed",
      reconciliationStatus: "reconciled",
      txSignature: "b".repeat(88),
      onChainFeeDelta: null,
    };
    mockState.insertedLedger = [];
    mockState.existingLedger = null;
    mockState.existingActivity = { id: "activity_trade_trade_e3_consolidated_all6" };
    mockGetTransaction.mockResolvedValueOnce(onChainTx);

    const replayRes = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_e3_consolidated_all6",
      txSignature: "b".repeat(88),
    });
    expect(replayRes.ok).toBe(true);
    expect(mockState.insertedLedger).toHaveLength(1);
    expect(mockState.insertedLedger[0]?.feeAmountRaw).toBe("10000000");
  });

  it("Solana Transaction Version Alignment: passes maxSupportedTransactionVersion: 1 and commitment: 'confirmed' for primary confirmation, replay ledger recovery, and markSolanaTradeFailed", async () => {
    const keys = buildKeys();
    const trade = makeE3Trade({ id: "trade_tx_ver_1" });
    const nowSec = Math.floor((trade.createdAt as Date).getTime() / 1000) + 1;
    const sigPrimary = "c".repeat(88);
    const sigFailed = "d".repeat(88);

    const validTx = {
      blockTime: nowSec,
      meta: {
        err: null,
        fee: 5000,
        preBalances: [5_000_000_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0],
        postBalances: [3_999_995_000, 0, 2_039_280, 2_039_280, 1, 1, 1, 0, 0],
        preTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, owner: FEE_RECIPIENT, uiTokenAmount: { amount: "0", decimals: 9 } },
        ],
        postTokenBalances: [
          { accountIndex: 2, mint: WSOL_MINT, owner: FEE_RECIPIENT, uiTokenAmount: { amount: "10000000", decimals: 9 } },
          { accountIndex: 3, mint: TOKEN_MINT, owner: USER_WALLET, uiTokenAmount: { amount: "5000000", decimals: 6 } },
        ],
        innerInstructions: [
          {
            index: 0,
            instructions: [
              { programIdIndex: 6, accounts: [7, 2, 0], data: makeSplTransferData(BigInt(10_000_000)) },
            ],
          },
        ],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: makeAccountKeysAccessor(keys),
          compiledInstructions: [{ programIdIndex: 4 }],
        },
      },
    };

    // a) Primary confirmation and reconciliation
    mockGetTransaction.mockClear();
    mockState.tradeRow = trade;
    mockState.updatedSets = [];
    mockState.insertedLedger = [];
    mockState.existingLedger = null;
    mockState.existingActivity = null;
    mockGetTransaction.mockResolvedValueOnce(validTx);

    const primaryRes = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_tx_ver_1",
      txSignature: sigPrimary,
    });
    expect(primaryRes.ok).toBe(true);
    expect(mockGetTransaction).toHaveBeenCalledWith(sigPrimary, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 1,
    });

    // b) Replay ledger recovery
    mockGetTransaction.mockClear();
    mockState.tradeRow = {
      ...trade,
      executionStatus: "confirmed",
      confirmationStatus: "confirmed",
      reconciliationStatus: "reconciled",
      txSignature: sigPrimary,
      onChainFeeDelta: null,
    };
    mockState.existingLedger = null;
    mockState.existingActivity = { id: "activity_trade_trade_tx_ver_1" };
    mockGetTransaction.mockResolvedValueOnce(validTx);

    const replayRes = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_tx_ver_1",
      txSignature: sigPrimary,
    });
    expect(replayRes.ok).toBe(true);
    expect(mockGetTransaction).toHaveBeenCalledWith(sigPrimary, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 1,
    });

    // c) markSolanaTradeFailed
    mockGetTransaction.mockClear();
    mockState.tradeRow = makeE3Trade({ id: "trade_tx_ver_1_fail" });
    mockGetTransaction.mockResolvedValueOnce({
      ...validTx,
      meta: {
        ...validTx.meta,
        err: { InstructionError: [0, { Custom: 6001 }] },
      },
    });

    const failRes = await markSolanaTradeFailed("user_1", {
      tradeId: "trade_tx_ver_1_fail",
      txSignature: sigFailed,
      reason: "Slippage exceeded",
    });
    expect(failRes.ok).toBe(true);
    expect(mockGetTransaction).toHaveBeenCalledWith(sigFailed, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 1,
    });
  });
});
