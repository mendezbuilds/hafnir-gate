import {
  type Blockhash,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SPL_TOKEN_PROGRAM_ID } from "@/lib/services/launchpad/solana-instructions";

const {
  mockGetParsedAccountInfo,
  mockGetTransaction,
  mockSimulateTransaction,
  mockGetAddressLookupTable,
  mockDb,
  insertedRows,
  updatedRows,
  mockState,
} = vi.hoisted(() => {
  const inserted: Array<Record<string, unknown>> = [];
  const updated: Array<Record<string, unknown>> = [];
  const state = {
    existingByIdem: null as Record<string, unknown> | null,
    catalogAsset: { graduated: true } as Record<string, unknown> | null,
    catalogQueryThrows: false,
    tradeRow: null as Record<string, unknown> | null,
    linkedWallet: { userId: "user_1" } as { userId: string } | null,
    insertConflictOnSecond: false,
    insertCount: 0,
    updateReturnsEmpty: false,
    rereadAfterEmptyUpdate: null as Record<string, unknown> | null,
    ledgerRow: null as Record<string, unknown> | null,
    activityRow: null as Record<string, unknown> | null,
  };

  const db = {
    query: {
      solanaTradeExecution: {
        findFirst: vi.fn(async () => {
          if (state.rereadAfterEmptyUpdate) {
            return state.rereadAfterEmptyUpdate;
          }
          return state.tradeRow ?? state.existingByIdem;
        }),
      },
      marketAsset: {
        findFirst: vi.fn(async () => {
          if (state.catalogQueryThrows) {
            throw new Error("DB connection lost");
          }
          return state.catalogAsset;
        }),
      },
      user: {
        findFirst: vi.fn(async () => ({
          id: "user_1",
          accountStatus: "active",
          platformRole: "user",
          canTrade: true,
          canCreateTokens: true,
        })),
      },
      walletIdentity: {
        findFirst: vi.fn(async () => state.linkedWallet),
      },
      platformFeeLedger: {
        findFirst: vi.fn(async () => state.ledgerRow ?? null),
      },
      platformActivity: {
        findFirst: vi.fn(async () => state.activityRow ?? null),
      },
    },
    insert: vi.fn(() => ({
      values: vi.fn((val: Record<string, unknown>) => ({
        onConflictDoNothing: vi.fn(() => ({
          returning: vi.fn(async () => {
            state.insertCount += 1;
            if (state.insertConflictOnSecond && state.insertCount > 1) {
              return [];
            }
            inserted.push(val);
            return [{ id: val.id }];
          }),
        })),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn((val: Record<string, unknown>) => ({
        where: vi.fn(() => ({
          returning: vi.fn(async () => {
            if (state.updateReturnsEmpty) {
              return [];
            }
            updated.push(val);
            return [{ ...(state.tradeRow ?? {}), ...val }];
          }),
        })),
      })),
    })),
  };

  return {
    mockGetParsedAccountInfo: vi.fn(),
    mockGetTransaction: vi.fn(),
    mockSimulateTransaction: vi.fn(),
    mockGetAddressLookupTable: vi.fn(),
    mockDb: db,
    insertedRows: inserted,
    updatedRows: updated,
    mockState: state,
  };
});

vi.mock("@/lib/db", () => ({
  getDb: () => mockDb,
}));

vi.mock("@solana/web3.js", async () => {
  const actual =
    await vi.importActual<typeof import("@solana/web3.js")>("@solana/web3.js");
  return {
    ...actual,
    Connection: class MockConnection {
      getParsedAccountInfo = mockGetParsedAccountInfo;
      getTransaction = mockGetTransaction;
      simulateTransaction = mockSimulateTransaction;
      getAddressLookupTable = mockGetAddressLookupTable;
    },
  };
});

import {
  extractOnChainMessageBytes,
  verifyJupiterExecutionInstruction,
} from "../fee-reconciliation";
import {
  checkTradeRateLimit,
  computeMessageSha256,
  confirmAndReconcileSolanaTrade,
  extractRawMessageBytesFromTransactionBytes,
  extractWsolFeeDelta,
  fetchJupiterTradeQuote,
  HAFNIR_TRENCHES_FEE_BPS,
  markSolanaTradeFailed,
  prepareJupiterTrade,
  reconcileSolanaFeeAccountFlow,
  resetTradeRateLimitsForTests,
  resolveHafnirFeeConfig,
  verifyFeeAccountOnChain,
  verifySolanaGraduationEligibility,
  WSOL_MINT,
} from "../index";

const TOKEN_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const OTHER_MINT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const FEE_RECIPIENT = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const USER_WALLET = "Vote111111111111111111111111111111111111111";
const WRONG_FEE_DEST = "SysvarRent111111111111111111111111111111111";

function buildSwapVersionedTxBase64(params: {
  signerStr: string;
  feeAccountStr?: string;
  includeFeeIx?: boolean;
}): string {
  const signer = new PublicKey(params.signerStr);
  const instructions: TransactionInstruction[] = [];

  if (params.includeFeeIx && params.feeAccountStr) {
    const feeDest = new PublicKey(params.feeAccountStr);
    const data = Buffer.alloc(9);
    data.writeUInt8(3, 0); // SPL Token Transfer
    data.writeBigUInt64LE(BigInt(1_000_000), 1);

    instructions.push(
      new TransactionInstruction({
        programId: SPL_TOKEN_PROGRAM_ID,
        keys: [
          { pubkey: signer, isSigner: true, isWritable: true },
          { pubkey: feeDest, isSigner: false, isWritable: true },
          { pubkey: signer, isSigner: true, isWritable: false },
        ],
        data,
      }),
    );
  }

  const msg = new TransactionMessage({
    payerKey: signer,
    recentBlockhash: "11111111111111111111111111111111" as never,
    instructions,
  }).compileToV0Message();
  const tx = new VersionedTransaction(msg);
  return Buffer.from(tx.serialize()).toString("base64");
}

function mockValidQuoteAndSwapFetch(txBase64: string) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          inputMint: WSOL_MINT,
          inAmount: "100000000",
          outputMint: TOKEN_MINT,
          outAmount: "15000000",
          otherAmountThreshold: "14850000",
          swapMode: "ExactIn",
          slippageBps: 100,
          platformFee: { amount: "1000000", feeBps: 100 },
        }),
        { status: 200 },
      ),
    )
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          swapTransaction: txBase64,
          lastValidBlockHeight: 300_000_000,
        }),
        { status: 200 },
      ),
    );
}

describe("Phase D1 & D1.1: Jupiter Post-Graduation Trading & Security", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    resetTradeRateLimitsForTests();
    insertedRows.length = 0;
    updatedRows.length = 0;
    mockState.existingByIdem = null;
    mockState.catalogAsset = { graduated: true };
    mockState.catalogQueryThrows = false;
    mockState.tradeRow = null;
    mockState.linkedWallet = { userId: "user_1" };
    mockState.insertConflictOnSecond = false;
    mockState.insertCount = 0;
    mockState.updateReturnsEmpty = false;
    mockState.rereadAfterEmptyUpdate = null;
    mockSimulateTransaction.mockResolvedValue({ value: { err: null } });
    process.env.SOLANA_TRADING_ENABLED = "true";
    process.env.HAFNIR_SOLANA_FEE_RECIPIENT = FEE_RECIPIENT;
    delete process.env.HAFNIR_SOLANA_WSOL_FEE_ACCOUNT;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("generates a Buy quote (WSOL -> Token) with 100 bps HAFNIR fee", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          inputMint: WSOL_MINT,
          inAmount: "100000000",
          outputMint: TOKEN_MINT,
          outAmount: "15000000",
          otherAmountThreshold: "14850000",
          swapMode: "ExactIn",
          slippageBps: 100,
          priceImpactPct: "0.0025",
          platformFee: { amount: "1000000", feeBps: 100 },
          routePlan: [{ swapInfo: { label: "Raydium" } }],
        }),
        { status: 200 },
      ),
    );

    const res = await fetchJupiterTradeQuote({
      network: "solana",
      tokenMint: TOKEN_MINT,
      direction: "buy",
      amountBaseUnits: "100000000",
      slippageBps: 100,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.hafnirFeeBps).toBe(HAFNIR_TRENCHES_FEE_BPS);
      expect(res.data.hafnirFeeAmount).toBe("1000000");
      expect(res.data.feeAsset).toBe("WSOL");
    }
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain("platformFeeBps=100");
  });

  it("generates a Sell quote (Token -> WSOL) with 100 bps HAFNIR fee", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          inputMint: TOKEN_MINT,
          inAmount: "15000000",
          outputMint: WSOL_MINT,
          outAmount: "99000000",
          otherAmountThreshold: "98010000",
          swapMode: "ExactIn",
          slippageBps: 100,
          priceImpactPct: "0.003",
          platformFee: { amount: "990000", feeBps: 100 },
          routePlan: [{ swapInfo: { label: "Orca" } }],
        }),
        { status: 200 },
      ),
    );

    const res = await fetchJupiterTradeQuote({
      network: "solana",
      tokenMint: TOKEN_MINT,
      direction: "sell",
      amountBaseUnits: "15000000",
      slippageBps: 100,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.direction).toBe("sell");
      expect(res.data.hafnirFeeAmount).toBe("990000");
    }
  });

  it("rejects unsupported routes where Jupiter cannot guarantee the 1% platform fee", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          inputMint: WSOL_MINT,
          inAmount: "100000000",
          outputMint: TOKEN_MINT,
          outAmount: "15000000",
          otherAmountThreshold: "14850000",
          swapMode: "ExactIn",
          slippageBps: 100,
          platformFee: null,
        }),
        { status: 200 },
      ),
    );

    const res = await fetchJupiterTradeQuote({
      network: "solana",
      tokenMint: TOKEN_MINT,
      direction: "buy",
      amountBaseUnits: "100000000",
      slippageBps: 100,
    });

    expect(res.ok).toBe(false);
  });

  // H1: Treasury & WSOL ATA Verification
  it("H1: rejects wrong treasury authority, invalid manual WSOL ATA override, or unexpected delegate/closeAuthority", async () => {
    const { Connection } = await import("@solana/web3.js");
    const conn = new Connection("https://example.com");

    // Wrong owner on token account
    mockGetParsedAccountInfo.mockResolvedValueOnce({
      value: {
        owner: SPL_TOKEN_PROGRAM_ID,
        data: {
          parsed: {
            info: {
              mint: WSOL_MINT,
              owner: USER_WALLET,
              state: "initialized",
            },
          },
        },
      },
    });
    const wrongOwner = await verifyFeeAccountOnChain(
      conn,
      WRONG_FEE_DEST,
      FEE_RECIPIENT,
    );
    expect(wrongOwner.ok).toBe(false);
    if (!wrongOwner.ok) expect(wrongOwner.error).toContain("owner mismatch");

    // Unexpected delegate
    mockGetParsedAccountInfo.mockResolvedValueOnce({
      value: {
        owner: SPL_TOKEN_PROGRAM_ID,
        data: {
          parsed: {
            info: {
              mint: WSOL_MINT,
              owner: FEE_RECIPIENT,
              state: "initialized",
              delegate: USER_WALLET,
            },
          },
        },
      },
    });
    const hasDelegate = await verifyFeeAccountOnChain(
      conn,
      WRONG_FEE_DEST,
      FEE_RECIPIENT,
    );
    expect(hasDelegate.ok).toBe(false);
    if (!hasDelegate.ok) expect(hasDelegate.error).toContain("delegate");

    // Invalid manual WSOL ATA override
    process.env.HAFNIR_SOLANA_WSOL_FEE_ACCOUNT = "invalid-ata";
    const invalidOverride = await resolveHafnirFeeConfig();
    expect(invalidOverride.ok).toBe(false);
  });

  // H4: Cross-user wallet rejection
  it("H4: rejects preparation when wallet is not linked or belongs to another user", async () => {
    mockState.linkedWallet = { userId: "other_user" };

    const res = await prepareJupiterTrade("user_1", {
      network: "solana",
      tokenMint: TOKEN_MINT,
      direction: "buy",
      amountBaseUnits: "100000000",
      slippageBps: 100,
      userWallet: USER_WALLET,
      priority: "fast",
      idempotencyKey: "idem_cross_user_1",
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("Forbidden");
  });

  // H2: Missing platform-fee instruction & incorrect fee destination
  it("H2: rejects prepared transaction missing platform-fee instruction or targeting wrong destination", async () => {
    const feeCfg = await resolveHafnirFeeConfig();
    if (!feeCfg.ok) throw new Error("Expected valid feeCfg");

    mockGetParsedAccountInfo.mockResolvedValue({
      value: {
        owner: SPL_TOKEN_PROGRAM_ID,
        data: {
          parsed: {
            info: {
              mint: WSOL_MINT,
              owner: FEE_RECIPIENT,
              state: "initialized",
            },
          },
        },
      },
    });

    // Missing fee instruction
    const txNoFee = buildSwapVersionedTxBase64({
      signerStr: USER_WALLET,
      includeFeeIx: false,
    });
    mockValidQuoteAndSwapFetch(txNoFee);

    const noFeeRes = await prepareJupiterTrade("user_1", {
      network: "solana",
      tokenMint: TOKEN_MINT,
      direction: "buy",
      amountBaseUnits: "100000000",
      slippageBps: 100,
      userWallet: USER_WALLET,
      priority: "fast",
      idempotencyKey: "idem_no_fee_1",
    });
    expect(noFeeRes.ok).toBe(false);

    // Wrong fee destination
    const txWrongDest = buildSwapVersionedTxBase64({
      signerStr: USER_WALLET,
      feeAccountStr: WRONG_FEE_DEST,
      includeFeeIx: true,
    });
    mockValidQuoteAndSwapFetch(txWrongDest);

    const wrongDestRes = await prepareJupiterTrade("user_1", {
      network: "solana",
      tokenMint: TOKEN_MINT,
      direction: "buy",
      amountBaseUnits: "100000000",
      slippageBps: 100,
      userWallet: USER_WALLET,
      priority: "fast",
      idempotencyKey: "idem_wrong_dest_1",
    });
    expect(wrongDestRes.ok).toBe(false);
    if (!wrongDestRes.ok) expect(wrongDestRes.error).toContain("writable account");
  });

  // H3: Duplicate concurrent preparation requests
  it("H3: handles duplicate concurrent preparation requests without crashing", async () => {
    const feeCfg = await resolveHafnirFeeConfig();
    if (!feeCfg.ok) throw new Error("Expected valid feeCfg");

    mockGetParsedAccountInfo.mockResolvedValue({
      value: {
        owner: SPL_TOKEN_PROGRAM_ID,
        data: {
          parsed: {
            info: {
              mint: WSOL_MINT,
              owner: FEE_RECIPIENT,
              state: "initialized",
            },
          },
        },
      },
    });

    mockState.insertConflictOnSecond = true;
    const txBase64 = buildSwapVersionedTxBase64({
      signerStr: USER_WALLET,
      feeAccountStr: feeCfg.data.feeAccount,
      includeFeeIx: true,
    });

    mockValidQuoteAndSwapFetch(txBase64);
    mockValidQuoteAndSwapFetch(txBase64);

    const [r1, r2] = await Promise.all([
      prepareJupiterTrade("user_1", {
        network: "solana",
        tokenMint: TOKEN_MINT,
        direction: "buy",
        amountBaseUnits: "100000000",
        slippageBps: 100,
        userWallet: USER_WALLET,
        priority: "fast",
        idempotencyKey: "idem_concurrent_1",
      }),
      prepareJupiterTrade("user_1", {
        network: "solana",
        tokenMint: TOKEN_MINT,
        direction: "buy",
        amountBaseUnits: "100000000",
        slippageBps: 100,
        userWallet: USER_WALLET,
        priority: "fast",
        idempotencyKey: "idem_concurrent_1",
      }),
    ]);

    const successes = [r1, r2].filter((r) => r.ok);
    const failures = [r1, r2].filter((r) => !r.ok);
    expect(successes.length).toBe(1);
    expect(failures.length).toBe(1);
  });

  // C1: Non-signer, wrong token mint, and old transaction rejection
  it("C1: rejects non-signer wallet, wrong token mint, and stale transactions during confirmation", async () => {
    const feeCfg = await resolveHafnirFeeConfig();
    if (!feeCfg.ok) throw new Error("Expected valid feeCfg");

    const now = new Date();
    mockState.tradeRow = {
      id: "trade_c1",
      userId: "user_1",
      network: "solana",
      txSignature: null,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      direction: "buy",
      inputMint: WSOL_MINT,
      outputMint: TOKEN_MINT,
      inputAmount: "100000000",
      outputAmount: "15000000",
      grossSolAmount: "100000000",
      hafnirFeeBps: 100,
      hafnirFeeAmount: "1000000",
      feeAsset: "WSOL",
      feeMint: WSOL_MINT,
      swapMode: "ExactIn",
      preparedMessageHash: computeMessageSha256(new Uint8Array([1, 2, 3, 4])),
      feeRecipient: feeCfg.data.feeRecipient,
      feeAccount: feeCfg.data.feeAccount,
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      createdAt: now,
      confirmedAt: null,
    };

    // 1. Old transaction (predates trade by 1 hour)
    mockGetTransaction.mockResolvedValueOnce({
      blockTime: Math.floor(now.getTime() / 1000) - 3600,
      meta: { err: null, preTokenBalances: [], postTokenBalances: [] },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: () => true,
          getAccountKeys: () => ({
            length: 2,
            get: (i: number) =>
              i === 0
                ? new PublicKey(USER_WALLET)
                : new PublicKey(TOKEN_MINT),
          }),
        },
      },
    });
    const oldRes = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_c1",
      txSignature: "1".repeat(88),
    });
    expect(oldRes.ok).toBe(false);
    if (!oldRes.ok) expect(oldRes.error).toContain("predates");

    // 2. Non-signer wallet
    mockGetTransaction.mockResolvedValueOnce({
      blockTime: Math.floor(now.getTime() / 1000) + 5,
      meta: { err: null, preTokenBalances: [], postTokenBalances: [] },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: () => false,
          getAccountKeys: () => ({
            length: 2,
            get: (i: number) =>
              i === 0
                ? new PublicKey(USER_WALLET)
                : new PublicKey(TOKEN_MINT),
          }),
        },
      },
    });
    const nonSignerRes = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_c1",
      txSignature: "2".repeat(88),
    });
    expect(nonSignerRes.ok).toBe(false);
    if (!nonSignerRes.ok) expect(nonSignerRes.error).toContain("not signed");

    // 3. Wrong token mint
    mockGetTransaction.mockResolvedValueOnce({
      blockTime: Math.floor(now.getTime() / 1000) + 5,
      meta: {
        err: null,
        preTokenBalances: [{ accountIndex: 1, mint: OTHER_MINT }],
        postTokenBalances: [{ accountIndex: 1, mint: OTHER_MINT }],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (idx: number) => idx === 0,
          getAccountKeys: () => ({
            length: 2,
            get: (i: number) =>
              i === 0
                ? new PublicKey(USER_WALLET)
                : new PublicKey(OTHER_MINT),
          }),
        },
      },
    });
    const wrongMintRes = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "trade_c1",
      txSignature: "3".repeat(88),
    });
    expect(wrongMintRes.ok).toBe(false);
    if (!wrongMintRes.ok) expect(wrongMintRes.error).toContain("token mint");
  });

  // H3: Concurrent confirmation and failure requests
  it("H3: prevents confirmed trade from being overwritten by concurrent fail request", async () => {
    const feeCfg = await resolveHafnirFeeConfig();
    if (!feeCfg.ok) throw new Error("Expected valid feeCfg");

    const sig = "5".repeat(88);
    mockState.tradeRow = {
      id: "trade_race",
      userId: "user_1",
      network: "solana",
      txSignature: sig,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      direction: "buy",
      inputMint: WSOL_MINT,
      outputMint: TOKEN_MINT,
      inputAmount: "100000000",
      outputAmount: "15000000",
      grossSolAmount: "100000000",
      hafnirFeeBps: 100,
      hafnirFeeAmount: "1000000",
      feeAsset: "WSOL",
      feeMint: WSOL_MINT,
      swapMode: "ExactIn",
      preparedMessageHash: computeMessageSha256(new Uint8Array([1, 2, 3, 4])),
      feeRecipient: feeCfg.data.feeRecipient,
      feeAccount: feeCfg.data.feeAccount,
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      createdAt: new Date(),
    };

    // Simulate concurrent state change where row was already confirmed
    mockGetTransaction.mockResolvedValueOnce({
      blockTime: Math.floor(Date.now() / 1000) + 2,
      meta: {
        err: { InstructionError: [0, { Custom: 6001 }] },
        preTokenBalances: [],
        postTokenBalances: [],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (idx: number) => idx === 0,
          getAccountKeys: () => ({
            length: 2,
            get: (i: number) =>
              i === 0
                ? new PublicKey(USER_WALLET)
                : new PublicKey(TOKEN_MINT),
          }),
        },
      },
    });
    mockState.updateReturnsEmpty = true;
    const failRes = await markSolanaTradeFailed("user_1", {
      tradeId: "trade_race",
      reason: "Late timeout",
    });
    expect(failRes.ok).toBe(false);
    if (!failRes.ok) expect(failRes.error).toContain("already confirmed");
  });

  // Phase 1.1: Hardened markSolanaTradeFailed() security tests
  describe("Phase 1.1: markSolanaTradeFailed on-chain verification", () => {
    const makeBaseTrade = (overrides: Record<string, unknown> = {}) => ({
      id: "trade_fail_1",
      userId: "user_1",
      network: "solana",
      txSignature: null,
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      direction: "buy",
      inputMint: WSOL_MINT,
      outputMint: TOKEN_MINT,
      inputAmount: "100000000",
      outputAmount: "15000000",
      grossSolAmount: "100000000",
      hafnirFeeBps: 100,
      hafnirFeeAmount: "1000000",
      feeAsset: "WSOL",
      feeMint: WSOL_MINT,
      swapMode: "ExactIn",
      preparedMessageHash: computeMessageSha256(new Uint8Array([1, 2, 3, 4])),
      feeRecipient: FEE_RECIPIENT,
      feeAccount: "FeeAta1111111111111111111111111111111111111",
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      createdAt: new Date(),
      ...overrides,
    });

    const makeOnChainTx = (err: unknown) => ({
      blockTime: Math.floor(Date.now() / 1000) + 2,
      meta: {
        err,
        preTokenBalances: [],
        postTokenBalances: [],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (idx: number) => idx === 0,
          getAccountKeys: () => ({
            length: 2,
            get: (i: number) =>
              i === 0
                ? new PublicKey(USER_WALLET)
                : new PublicKey(TOKEN_MINT),
          }),
        },
      },
    });

    it("1. rejects failure report when on-chain transaction confirmed successful", async () => {
      mockState.tradeRow = makeBaseTrade();
      mockGetTransaction.mockResolvedValueOnce(makeOnChainTx(null));

      const res = await markSolanaTradeFailed("user_1", {
        tradeId: "trade_fail_1",
        txSignature: "6".repeat(88),
        reason: "Spoofed client failure",
      });

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toContain("succeeded on-chain");
      }
      expect(updatedRows.length).toBe(0);
    });

    it("2. marks trade failed when on-chain transaction has verified execution failure", async () => {
      const sig = "7".repeat(88);
      mockState.tradeRow = makeBaseTrade();
      mockGetTransaction.mockResolvedValueOnce(
        makeOnChainTx({ InstructionError: [0, { Custom: 6001 }] }),
      );

      const res = await markSolanaTradeFailed("user_1", {
        tradeId: "trade_fail_1",
        txSignature: sig,
        reason: "Client saw revert",
      });

      expect(res.ok).toBe(true);
      expect(updatedRows.length).toBe(1);
      expect(updatedRows[0]?.executionStatus).toBe("failed");
      expect(updatedRows[0]?.txSignature).toBe(sig);
      expect(String(updatedRows[0]?.errorMessage)).toContain("Slippage tolerance exceeded");
    });

    it("3. preserves recoverable state when persisted transaction is still pending on-chain", async () => {
      mockState.tradeRow = makeBaseTrade({
        txSignature: "8".repeat(88),
        executionStatus: "submitted",
      });
      mockGetTransaction.mockResolvedValueOnce(null);

      const res = await markSolanaTradeFailed("user_1", {
        tradeId: "trade_fail_1",
        reason: "Confirmation timeout",
      });

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.retryable).toBe(true);
        expect(res.error).toContain("still pending");
      }
      expect(updatedRows.length).toBe(0);
    });

    it("4. preserves recoverable state when submitted transaction is not found on RPC", async () => {
      mockState.tradeRow = makeBaseTrade();
      mockGetTransaction.mockResolvedValueOnce(null);

      const res = await markSolanaTradeFailed("user_1", {
        tradeId: "trade_fail_1",
        txSignature: "9".repeat(88),
        reason: "Not found yet",
      });

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.retryable).toBe(true);
        expect(res.error).toContain("not yet confirmed");
      }
      expect(updatedRows.length).toBe(0);
    });

    it("5. preserves recoverable state on RPC timeout", async () => {
      mockState.tradeRow = makeBaseTrade();
      mockGetTransaction.mockRejectedValueOnce(new Error("RPC request timeout"));

      const res = await markSolanaTradeFailed("user_1", {
        tradeId: "trade_fail_1",
        txSignature: "4".repeat(88),
        reason: "RPC timeout",
      });

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.retryable).toBe(true);
        expect(res.error).toContain("Unable to verify Solana transaction");
      }
      expect(updatedRows.length).toBe(0);
    });

    it("6. handles duplicate failure requests idempotently", async () => {
      const sig = "3".repeat(88);
      mockState.tradeRow = makeBaseTrade({
        txSignature: sig,
        executionStatus: "failed",
        confirmationStatus: "failed",
        reconciliationStatus: "failed",
      });

      const res = await markSolanaTradeFailed("user_1", {
        tradeId: "trade_fail_1",
        txSignature: sig,
        reason: "Duplicate fail",
      });

      expect(res.ok).toBe(true);
      expect(mockGetTransaction).not.toHaveBeenCalled();
      expect(updatedRows.length).toBe(0);
    });

    it("7. rejects attempt to mark an already confirmed successful trade as failed", async () => {
      mockState.tradeRow = makeBaseTrade({
        txSignature: "2".repeat(88),
        executionStatus: "confirmed",
        confirmationStatus: "confirmed",
        reconciliationStatus: "reconciled",
      });

      const res = await markSolanaTradeFailed("user_1", {
        tradeId: "trade_fail_1",
        reason: "Attempted overwrite",
      });

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toContain("already confirmed");
      }
      expect(updatedRows.length).toBe(0);
    });
  });

  // Phase 1.1: Fail-closed graduation eligibility tests
  describe("Phase 1.1: Solana graduation eligibility", () => {
    it("1. allows catalogued and graduated token", async () => {
      mockState.catalogAsset = { graduated: true, isActive: true, tradabilityStatus: "tradable" };
      const res = await verifySolanaGraduationEligibility(TOKEN_MINT);
      expect(res.ok).toBe(true);
    });

    it("2. rejects catalogued but ungraduated token", async () => {
      mockState.catalogAsset = { graduated: false };
      const prepRes = await prepareJupiterTrade("user_1", {
        network: "solana",
        tokenMint: TOKEN_MINT,
        direction: "buy",
        amountBaseUnits: "100000000",
        slippageBps: 100,
        userWallet: USER_WALLET,
        priority: "fast",
        idempotencyKey: "idem_ungrad_1",
      });
      expect(prepRes.ok).toBe(false);
      if (!prepRes.ok) expect(prepRes.error).toContain("has not graduated");
    });

    it("3. rejects uncatalogued mint (fail-closed)", async () => {
      mockState.catalogAsset = null;
      const prepRes = await prepareJupiterTrade("user_1", {
        network: "solana",
        tokenMint: TOKEN_MINT,
        direction: "buy",
        amountBaseUnits: "100000000",
        slippageBps: 100,
        userWallet: USER_WALLET,
        priority: "fast",
        idempotencyKey: "idem_uncat_1",
      });
      expect(prepRes.ok).toBe(false);
      if (!prepRes.ok) expect(prepRes.error).toContain("not registered in HAFNIR's market catalog");
    });

    it("4. rejects token with missing graduation metadata (fail-closed)", async () => {
      mockState.catalogAsset = { isActive: true };
      const prepRes = await prepareJupiterTrade("user_1", {
        network: "solana",
        tokenMint: TOKEN_MINT,
        direction: "buy",
        amountBaseUnits: "100000000",
        slippageBps: 100,
        userWallet: USER_WALLET,
        priority: "fast",
        idempotencyKey: "idem_missing_grad_1",
      });
      expect(prepRes.ok).toBe(false);
      if (!prepRes.ok) expect(prepRes.error).toContain("graduation metadata is missing");
    });

    it("5. rejects with sanitized error on graduation verification DB failure", async () => {
      mockState.catalogQueryThrows = true;
      const prepRes = await prepareJupiterTrade("user_1", {
        network: "solana",
        tokenMint: TOKEN_MINT,
        direction: "buy",
        amountBaseUnits: "100000000",
        slippageBps: 100,
        userWallet: USER_WALLET,
        priority: "fast",
        idempotencyKey: "idem_db_err_1",
      });
      expect(prepRes.ok).toBe(false);
      if (!prepRes.ok) {
        expect(prepRes.error).toContain("Unable to verify token graduation eligibility");
        expect(prepRes.error).not.toContain("DB connection lost");
      }
    });

    it("6. preserves legitimate post-graduation trading execution", async () => {
      const feeCfg = await resolveHafnirFeeConfig();
      if (!feeCfg.ok) throw new Error("Expected valid feeCfg");

      mockState.catalogAsset = { graduated: true, isActive: true };
      mockGetParsedAccountInfo.mockResolvedValueOnce({
        value: {
          owner: SPL_TOKEN_PROGRAM_ID,
          data: {
            parsed: {
              info: {
                mint: WSOL_MINT,
                owner: FEE_RECIPIENT,
                state: "initialized",
              },
            },
          },
        },
      });
      const txBase64 = buildSwapVersionedTxBase64({
        signerStr: USER_WALLET,
        feeAccountStr: feeCfg.data.feeAccount,
        includeFeeIx: true,
      });
      mockValidQuoteAndSwapFetch(txBase64);

      const prepRes = await prepareJupiterTrade("user_1", {
        network: "solana",
        tokenMint: TOKEN_MINT,
        direction: "buy",
        amountBaseUnits: "100000000",
        slippageBps: 100,
        userWallet: USER_WALLET,
        priority: "fast",
        idempotencyKey: "idem_legit_grad_1",
      });
      expect(prepRes.ok).toBe(true);
      expect(insertedRows.length).toBe(1);
    });
  });

  it("enforces per-user rate limiting on trading actions", async () => {
    for (let i = 0; i < 12; i++) {
      expect((await checkTradeRateLimit("user_rl", "prepare")).allowed).toBe(
        true,
      );
    }
    const blocked = await checkTradeRateLimit("user_rl", "prepare");
    expect(blocked.allowed).toBe(false);
  });

  it("extracts exact WSOL fee delta from token balances", () => {
    const delta = extractWsolFeeDelta({
      accountKeys: ["walletA", "feeAta", "mintX"],
      feeAccount: "feeAta",
      preTokenBalances: [
        { accountIndex: 1, mint: WSOL_MINT, uiTokenAmount: { amount: "100" } },
      ],
      postTokenBalances: [
        { accountIndex: 1, mint: WSOL_MINT, uiTokenAmount: { amount: "1100" } },
      ],
    });
    expect(delta).toBe(BigInt(1000));
  });

  describe("Phase 3.1.3 E3 Blocker Remediation: Prepare, Binding, swapMode & feeMint", () => {
    it("Blocker 1 & 2: prepareJupiterTrade persists preparedMessageHash, swapMode, and feeMint", async () => {
      const feeCfg = await resolveHafnirFeeConfig();
      if (!feeCfg.ok) throw new Error("Expected valid feeCfg");

      mockGetParsedAccountInfo.mockResolvedValue({
        value: {
          owner: SPL_TOKEN_PROGRAM_ID,
          data: {
            parsed: {
              info: {
                mint: WSOL_MINT,
                owner: FEE_RECIPIENT,
                state: "initialized",
                delegate: null,
                closeAuthority: null,
              },
            },
          },
        },
      });
      mockSimulateTransaction.mockResolvedValue({ value: { err: null } });

      const txBase64 = buildSwapVersionedTxBase64({
        signerStr: USER_WALLET,
        feeAccountStr: feeCfg.data.feeAccount,
        includeFeeIx: true,
      });
      const decodedTx = VersionedTransaction.deserialize(
        Buffer.from(txBase64, "base64"),
      );
      const expectedHash = computeMessageSha256(decodedTx.message.serialize());

      const fetchSpy = vi.spyOn(globalThis, "fetch");
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            inputMint: WSOL_MINT,
            inAmount: "100000000",
            outputMint: TOKEN_MINT,
            outAmount: "15000000",
            otherAmountThreshold: "14850000",
            swapMode: "ExactIn",
            slippageBps: 100,
            platformFee: { feeBps: 100, amount: "1000000" },
            routePlan: [{ swapInfo: { label: "Raydium" }, percent: 100 }],
          }),
      } as Response);
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            swapTransaction: txBase64,
            lastValidBlockHeight: 280000000,
          }),
      } as Response);

      const res = await prepareJupiterTrade("user_1", {
        network: "solana",
        tokenMint: TOKEN_MINT,
        direction: "buy",
        amountBaseUnits: "100000000",
        slippageBps: 100,
        userWallet: USER_WALLET,
        priority: "fast",
        idempotencyKey: "idem_e3_b12_1",
      });

      expect(res.ok).toBe(true);
      expect(insertedRows.length).toBe(1);
      expect(insertedRows[0]?.swapMode).toBe("ExactIn");
      expect(insertedRows[0]?.feeMint).toBe(WSOL_MINT);
      expect(insertedRows[0]?.preparedMessageHash).toBe(expectedHash);
      if (res.ok) {
        expect(res.data.preparedMessageHash).toBe(expectedHash);
        expect(res.data.quote.swapMode).toBe("ExactIn");
        expect(res.data.quote.feeMint).toBe(WSOL_MINT);
      }

      // Raw wire bytes extraction matches preparedMessageHash without reconstruction
      const rawWireMessage = extractRawMessageBytesFromTransactionBytes(
        Buffer.from(txBase64, "base64"),
      );
      expect(rawWireMessage).not.toBeNull();
      expect(computeMessageSha256(rawWireMessage!)).toBe(expectedHash);
      const onChainRawBytes = extractOnChainMessageBytes({
        transaction: txBase64,
      } as never);
      expect(onChainRawBytes).not.toBeNull();
      expect(computeMessageSha256(onChainRawBytes!)).toBe(expectedHash);
    });

    it("Blocker 2: resolves non-WSOL configured feeMint and validates feeRecipient ownership", async () => {
      const CUSTOM_FEE_MINT = TOKEN_MINT;
      process.env.HAFNIR_SOLANA_FEE_MINT = CUSTOM_FEE_MINT;
      delete process.env.HAFNIR_SOLANA_FEE_ACCOUNT;
      delete process.env.HAFNIR_SOLANA_WSOL_FEE_ACCOUNT;

      const feeCfg = await resolveHafnirFeeConfig();
      expect(feeCfg.ok).toBe(true);
      if (!feeCfg.ok) return;
      expect(feeCfg.data.feeMint).toBe(CUSTOM_FEE_MINT);

      const { Connection } = await import("@solana/web3.js");
      // Rejects when on-chain fee account owner != feeRecipient
      mockGetParsedAccountInfo.mockResolvedValueOnce({
        value: {
          owner: SPL_TOKEN_PROGRAM_ID,
          data: {
            parsed: {
              info: {
                mint: CUSTOM_FEE_MINT,
                owner: WRONG_FEE_DEST,
                state: "initialized",
                delegate: null,
                closeAuthority: null,
              },
            },
          },
        },
      });
      const ownerMismatch = await verifyFeeAccountOnChain(
        new Connection("https://example.invalid"),
        feeCfg.data.feeAccount,
        feeCfg.data.feeRecipient,
        feeCfg.data.feeMint,
      );
      expect(ownerMismatch.ok).toBe(false);
      if (!ownerMismatch.ok) {
        expect(ownerMismatch.error).toContain("owner mismatch");
      }

      // Resolves actual custom feeMint when on-chain owner & mint match
      mockGetParsedAccountInfo.mockResolvedValueOnce({
        value: {
          owner: SPL_TOKEN_PROGRAM_ID,
          data: {
            parsed: {
              info: {
                mint: CUSTOM_FEE_MINT,
                owner: FEE_RECIPIENT,
                state: "initialized",
                delegate: null,
                closeAuthority: null,
              },
            },
          },
        },
      });
      const validCheck = await verifyFeeAccountOnChain(
        new Connection("https://example.invalid"),
        feeCfg.data.feeAccount,
        feeCfg.data.feeRecipient,
        feeCfg.data.feeMint,
      );
      expect(validCheck.ok).toBe(true);
      if (validCheck.ok) {
        expect(validCheck.mint).toBe(CUSTOM_FEE_MINT);
      }

      // Quote resolves custom feeMint rather than assuming WSOL
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            inputMint: WSOL_MINT,
            inAmount: "100000000",
            outputMint: TOKEN_MINT,
            outAmount: "15000000",
            otherAmountThreshold: "14850000",
            swapMode: "ExactIn",
            slippageBps: 100,
            platformFee: {
              feeBps: 100,
              amount: "500000",
              feeMint: CUSTOM_FEE_MINT,
            },
          }),
      } as Response);
      const customQuote = await fetchJupiterTradeQuote({
        network: "solana",
        tokenMint: TOKEN_MINT,
        direction: "buy",
        amountBaseUnits: "100000000",
        slippageBps: 100,
      });
      expect(customQuote.ok).toBe(true);
      if (customQuote.ok) {
        expect(customQuote.data.feeMint).toBe(CUSTOM_FEE_MINT);
        expect(customQuote.data.feeAsset).toBe(CUSTOM_FEE_MINT);
      }
    });

    it("Blocker 2: rejects unsupported swapMode or unexpected platformFee.feeMint in Jupiter quote", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            inputMint: WSOL_MINT,
            inAmount: "100000000",
            outputMint: TOKEN_MINT,
            outAmount: "15000000",
            otherAmountThreshold: "14850000",
            swapMode: "ExactOut",
            slippageBps: 100,
            platformFee: { feeBps: 100, amount: "1000000" },
          }),
      } as Response);

      const badMode = await fetchJupiterTradeQuote({
        network: "solana",
        tokenMint: TOKEN_MINT,
        direction: "buy",
        amountBaseUnits: "100000000",
        slippageBps: 100,
      });
      expect(badMode.ok).toBe(false);
      if (!badMode.ok) expect(badMode.error).toContain("swapMode");

      fetchSpy.mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            inputMint: TOKEN_MINT,
            inAmount: "15000000",
            outputMint: WSOL_MINT,
            outAmount: "99000000",
            otherAmountThreshold: "98010000",
            swapMode: "ExactIn",
            slippageBps: 100,
            platformFee: {
              feeBps: 100,
              amount: "990000",
              feeMint: TOKEN_MINT,
            },
          }),
      } as Response);

      const badMint = await fetchJupiterTradeQuote({
        network: "solana",
        tokenMint: TOKEN_MINT,
        direction: "sell",
        amountBaseUnits: "15000000",
        slippageBps: 100,
      });
      expect(badMint.ok).toBe(false);
      if (!badMint.ok) expect(badMint.error).toContain("fee mint");

      // BUY quote where Jupiter reports output-token-denominated platformFee (7720 TRUMP)
      // must succeed with WSOL-denominated hafnirFeeAmount = 100,000 (100 bps of 10,000,000 WSOL)
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            inputMint: WSOL_MINT,
            inAmount: "10000000",
            outputMint: TOKEN_MINT,
            outAmount: "764280",
            otherAmountThreshold: "756637",
            swapMode: "ExactIn",
            slippageBps: 100,
            platformFee: {
              feeBps: 100,
              amount: "7720",
              feeMint: TOKEN_MINT,
            },
          }),
      } as Response);

      const buyOutputFeeQuote = await fetchJupiterTradeQuote({
        network: "solana",
        tokenMint: TOKEN_MINT,
        direction: "buy",
        amountBaseUnits: "10000000",
        slippageBps: 100,
      });
      expect(buyOutputFeeQuote.ok).toBe(true);
      if (buyOutputFeeQuote.ok) {
        expect(buyOutputFeeQuote.data.feeMint).toBe(WSOL_MINT);
        expect(buyOutputFeeQuote.data.feeAsset).toBe("WSOL");
        expect(buyOutputFeeQuote.data.hafnirFeeAmount).toBe("100000");
      }

      // Same BUY quote with omitted feeMint also derives 100,000 WSOL lamports
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            inputMint: WSOL_MINT,
            inAmount: "10000000",
            outputMint: TOKEN_MINT,
            outAmount: "764280",
            otherAmountThreshold: "756637",
            swapMode: "ExactIn",
            slippageBps: 100,
            platformFee: {
              feeBps: 100,
              amount: "7720",
            },
          }),
      } as Response);

      const buyOmittedFeeMintQuote = await fetchJupiterTradeQuote({
        network: "solana",
        tokenMint: TOKEN_MINT,
        direction: "buy",
        amountBaseUnits: "10000000",
        slippageBps: 100,
      });
      expect(buyOmittedFeeMintQuote.ok).toBe(true);
      if (buyOmittedFeeMintQuote.ok) {
        expect(buyOmittedFeeMintQuote.data.feeMint).toBe(WSOL_MINT);
        expect(buyOmittedFeeMintQuote.data.hafnirFeeAmount).toBe("100000");
      }

      // Incorrect expectedFeeMint still fails closed on BUY when quote reports TOKEN_MINT
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            inputMint: WSOL_MINT,
            inAmount: "10000000",
            outputMint: TOKEN_MINT,
            outAmount: "764280",
            otherAmountThreshold: "756637",
            swapMode: "ExactIn",
            slippageBps: 100,
            platformFee: {
              feeBps: 100,
              amount: "7720",
              feeMint: TOKEN_MINT,
            },
          }),
      } as Response);

      const badExpectedMint = await fetchJupiterTradeQuote(
        {
          network: "solana",
          tokenMint: TOKEN_MINT,
          direction: "buy",
          amountBaseUnits: "10000000",
          slippageBps: 100,
        },
        { expectedFeeMint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB" },
      );
      expect(badExpectedMint.ok).toBe(false);
      if (!badExpectedMint.ok) expect(badExpectedMint.error).toContain("fee mint");
    });

    it("Blocker 4: rejects prepared transaction containing an unrecognized third-party top-level program", async () => {
      const feeCfg = await resolveHafnirFeeConfig();
      if (!feeCfg.ok) throw new Error("Expected valid feeCfg");

      mockGetParsedAccountInfo.mockResolvedValue({
        value: {
          owner: SPL_TOKEN_PROGRAM_ID,
          data: {
            parsed: {
              info: {
                mint: WSOL_MINT,
                owner: FEE_RECIPIENT,
                state: "initialized",
                delegate: null,
                closeAuthority: null,
              },
            },
          },
        },
      });

      const signer = new PublicKey(USER_WALLET);
      const feeDest = new PublicKey(feeCfg.data.feeAccount);
      const unknownProg = new PublicKey(WRONG_FEE_DEST);
      const data = Buffer.alloc(9);
      data.writeUInt8(3, 0);
      data.writeBigUInt64LE(BigInt(1_000_000), 1);

      const msg = new TransactionMessage({
        payerKey: signer,
        recentBlockhash: "11111111111111111111111111111111" as Blockhash,
        instructions: [
          new TransactionInstruction({
            programId: SPL_TOKEN_PROGRAM_ID,
            keys: [
              { pubkey: signer, isSigner: true, isWritable: true },
              { pubkey: feeDest, isSigner: false, isWritable: true },
            ],
            data,
          }),
          new TransactionInstruction({
            programId: unknownProg,
            keys: [{ pubkey: signer, isSigner: true, isWritable: false }],
            data: Buffer.from([1, 2, 3]),
          }),
        ],
      }).compileToV0Message();
      const txBase64 = Buffer.from(
        new VersionedTransaction(msg).serialize(),
      ).toString("base64");

      const fetchSpy = vi.spyOn(globalThis, "fetch");
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            inputMint: WSOL_MINT,
            inAmount: "100000000",
            outputMint: TOKEN_MINT,
            outAmount: "15000000",
            otherAmountThreshold: "14850000",
            swapMode: "ExactIn",
            slippageBps: 100,
            platformFee: { feeBps: 100, amount: "1000000" },
          }),
      } as Response);
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            swapTransaction: txBase64,
            lastValidBlockHeight: 280000000,
          }),
      } as Response);

      const res = await prepareJupiterTrade("user_1", {
        network: "solana",
        tokenMint: TOKEN_MINT,
        direction: "buy",
        amountBaseUnits: "100000000",
        slippageBps: 100,
        userWallet: USER_WALLET,
        priority: "fast",
        idempotencyKey: "idem_e3_b4_prep",
      });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error).toContain("third-party instruction");
    });

    it("Blocker 3: reconcileSolanaFeeAccountFlow validates Token-2022 TransferChecked inflows and rejects outflows, mismatches, missing evidence, owner mismatch, conflicting mints, and native lamport outflows", () => {
      const TOKEN_2022_PROGRAM_ID =
        "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
      const JUPITER_V6 = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
      const feeAccount = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
      const sourceTokenAcct = "So11111111111111111111111111111111111111112";
      const accountKeys = [
        USER_WALLET,
        sourceTokenAcct,
        feeAccount,
        TOKEN_MINT,
        JUPITER_V6,
        TOKEN_2022_PROGRAM_ID,
      ];

      // Build Token-2022 TransferChecked instruction data: opcode 12 + u64 amount + u8 decimals (6)
      const transferCheckedData = Buffer.alloc(10);
      transferCheckedData.writeUInt8(12, 0);
      transferCheckedData.writeBigUInt64LE(BigInt(1_000_000), 1);
      transferCheckedData.writeUInt8(6, 9);

      const baseValidTx = {
        slot: 100,
        blockTime: 1_700_000_000,
        meta: {
          err: null,
          fee: 5000,
          preBalances: [2_000_000_000, 0, 2_039_280, 0, 0, 0],
          postBalances: [1_999_995_000, 0, 2_039_280, 0, 0, 0],
          preTokenBalances: [
            {
              accountIndex: 2,
              mint: TOKEN_MINT,
              owner: FEE_RECIPIENT,
              uiTokenAmount: { amount: "5000000", decimals: 6 },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 2,
              mint: TOKEN_MINT,
              owner: FEE_RECIPIENT,
              uiTokenAmount: { amount: "6000000", decimals: 6 },
            },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                {
                  programIdIndex: 5,
                  accounts: [1, 3, 2, 0],
                  data: transferCheckedData,
                },
              ],
            },
          ],
        },
        transaction: {
          message: {
            compiledInstructions: [
              {
                programIdIndex: 4,
                accountKeyIndexes: [0, 1, 2],
                data: Buffer.from([1]),
              },
            ],
          },
        },
      };

      const asTx = (v: unknown) =>
        v as Parameters<typeof reconcileSolanaFeeAccountFlow>[0]["onChainTx"];

      // 1. Valid Token-2022 TransferChecked inflow inside Jupiter v6
      const validRes = reconcileSolanaFeeAccountFlow({
        onChainTx: asTx(baseValidTx),
        accountKeys,
        feeAccount,
        feeRecipient: FEE_RECIPIENT,
        feeMint: TOKEN_MINT,
        expectedFeeAmount: BigInt(1_000_000),
      });
      expect(validRes.reason).toBeNull();
      expect(validRes.reconciled).toBe(true);
      expect(validRes.hasBalanceEvidence).toBe(true);
      expect(validRes.feeDelta).toBe(BigInt(1_000_000));
      expect(validRes.reason).toBeNull();

      // 2. Unauthorized outflow from feeAccount inside Jupiter
      const outflowData = Buffer.alloc(9);
      outflowData.writeUInt8(3, 0);
      outflowData.writeBigUInt64LE(BigInt(500_000), 1);
      const outflowRes = reconcileSolanaFeeAccountFlow({
        onChainTx: asTx({
          ...baseValidTx,
          meta: {
            ...baseValidTx.meta,
            postTokenBalances: [
              {
                accountIndex: 2,
                mint: TOKEN_MINT,
                owner: FEE_RECIPIENT,
                uiTokenAmount: { amount: "5500000", decimals: 6 },
              },
            ],
            innerInstructions: [
              {
                index: 0,
                instructions: [
                  {
                    programIdIndex: 5,
                    accounts: [1, 3, 2, 0],
                    data: transferCheckedData,
                  },
                  {
                    programIdIndex: 5,
                    accounts: [2, 1, 0],
                    data: outflowData,
                  },
                ],
              },
            ],
          },
        }),
        accountKeys,
        feeAccount,
        feeRecipient: FEE_RECIPIENT,
        feeMint: TOKEN_MINT,
        expectedFeeAmount: BigInt(1_000_000),
      });
      expect(outflowRes.reconciled).toBe(false);
      expect(outflowRes.reason).toContain("outflow");

      // 3. Unrelated non-Jupiter inflow to feeAccount
      const unrelatedInflowRes = reconcileSolanaFeeAccountFlow({
        onChainTx: asTx({
          ...baseValidTx,
          meta: {
            ...baseValidTx.meta,
            postTokenBalances: [
              {
                accountIndex: 2,
                mint: TOKEN_MINT,
                owner: FEE_RECIPIENT,
                uiTokenAmount: { amount: "7000000", decimals: 6 },
              },
            ],
            innerInstructions: [
              {
                index: 0,
                instructions: [
                  {
                    programIdIndex: 5,
                    accounts: [1, 3, 2, 0],
                    data: transferCheckedData,
                  },
                ],
              },
            ],
          },
          transaction: {
            message: {
              compiledInstructions: [
                {
                  programIdIndex: 4,
                  accountKeyIndexes: [0, 1, 2],
                  data: Buffer.from([1]),
                },
                {
                  programIdIndex: 5,
                  accountKeyIndexes: [1, 3, 2, 0],
                  data: transferCheckedData,
                },
              ],
            },
          },
        }),
        accountKeys,
        feeAccount,
        feeRecipient: FEE_RECIPIENT,
        feeMint: TOKEN_MINT,
        expectedFeeAmount: BigInt(1_000_000),
      });
      expect(unrelatedInflowRes.reconciled).toBe(false);
      expect(unrelatedInflowRes.reason).toContain("non-Jupiter");

      // 4. Fee delta underpayment mismatch
      const underpaidRes = reconcileSolanaFeeAccountFlow({
        onChainTx: asTx(baseValidTx),
        accountKeys,
        feeAccount,
        feeRecipient: FEE_RECIPIENT,
        feeMint: TOKEN_MINT,
        expectedFeeAmount: BigInt(2_000_000),
      });
      expect(underpaidRes.reconciled).toBe(false);
      expect(underpaidRes.hasBalanceEvidence).toBe(true);
      expect(underpaidRes.reason).toContain("less than expected");

      // 4b. ±1 lamport tolerance boundaries: 999_999 and 1_000_001 pass; 999_998 and 1_000_002 fail
      const minusOneRes = reconcileSolanaFeeAccountFlow({
        onChainTx: asTx(baseValidTx),
        accountKeys,
        feeAccount,
        feeRecipient: FEE_RECIPIENT,
        feeMint: TOKEN_MINT,
        expectedFeeAmount: BigInt(1_000_001),
      });
      expect(minusOneRes.reconciled).toBe(true);

      const plusOneRes = reconcileSolanaFeeAccountFlow({
        onChainTx: asTx(baseValidTx),
        accountKeys,
        feeAccount,
        feeRecipient: FEE_RECIPIENT,
        feeMint: TOKEN_MINT,
        expectedFeeAmount: BigInt(999_999),
      });
      expect(plusOneRes.reconciled).toBe(true);

      const overpaidRes = reconcileSolanaFeeAccountFlow({
        onChainTx: asTx(baseValidTx),
        accountKeys,
        feeAccount,
        feeRecipient: FEE_RECIPIENT,
        feeMint: TOKEN_MINT,
        expectedFeeAmount: BigInt(999_998),
      });
      expect(overpaidRes.reconciled).toBe(false);
      expect(overpaidRes.reason).toContain("exceeds expected fee");

      // 5. Missing balance evidence (null pre/postTokenBalances or missing feeAccount entry)
      const missingArraysRes = reconcileSolanaFeeAccountFlow({
        onChainTx: asTx({
          ...baseValidTx,
          meta: {
            ...baseValidTx.meta,
            preTokenBalances: undefined,
            postTokenBalances: undefined,
          },
        }),
        accountKeys,
        feeAccount,
        feeRecipient: FEE_RECIPIENT,
        feeMint: TOKEN_MINT,
        expectedFeeAmount: BigInt(1_000_000),
      });
      expect(missingArraysRes.reconciled).toBe(false);
      expect(missingArraysRes.hasBalanceEvidence).toBe(false);
      expect(missingArraysRes.reason).toContain(
        "missing preTokenBalances or postTokenBalances",
      );

      const missingEntryRes = reconcileSolanaFeeAccountFlow({
        onChainTx: asTx({
          ...baseValidTx,
          meta: {
            ...baseValidTx.meta,
            postTokenBalances: [],
          },
        }),
        accountKeys,
        feeAccount,
        feeRecipient: FEE_RECIPIENT,
        feeMint: TOKEN_MINT,
        expectedFeeAmount: BigInt(1_000_000),
      });
      expect(missingEntryRes.reconciled).toBe(false);
      expect(missingEntryRes.hasBalanceEvidence).toBe(false);
      expect(missingEntryRes.reason).toContain(
        "postTokenBalances is missing feeAccount entry",
      );

      // 6. Fee account owner mismatch
      const ownerMismatchRes = reconcileSolanaFeeAccountFlow({
        onChainTx: asTx({
          ...baseValidTx,
          meta: {
            ...baseValidTx.meta,
            postTokenBalances: [
              {
                accountIndex: 2,
                mint: TOKEN_MINT,
                owner: USER_WALLET,
                uiTokenAmount: { amount: "6000000", decimals: 6 },
              },
            ],
          },
        }),
        accountKeys,
        feeAccount,
        feeRecipient: FEE_RECIPIENT,
        feeMint: TOKEN_MINT,
        expectedFeeAmount: BigInt(1_000_000),
      });
      expect(ownerMismatchRes.reconciled).toBe(false);
      expect(ownerMismatchRes.reason).toContain("owner");

      // 7. Conflicting mint entry on feeAccountIdx
      const conflictingMintRes = reconcileSolanaFeeAccountFlow({
        onChainTx: asTx({
          ...baseValidTx,
          meta: {
            ...baseValidTx.meta,
            postTokenBalances: [
              ...baseValidTx.meta.postTokenBalances,
              {
                accountIndex: 2,
                mint: OTHER_MINT,
                owner: FEE_RECIPIENT,
                uiTokenAmount: { amount: "100", decimals: 6 },
              },
            ],
          },
        }),
        accountKeys,
        feeAccount,
        feeRecipient: FEE_RECIPIENT,
        feeMint: TOKEN_MINT,
        expectedFeeAmount: BigInt(1_000_000),
      });
      expect(conflictingMintRes.reconciled).toBe(false);
      expect(conflictingMintRes.reason).toContain("Ambiguous token balance mint");

      // 8. Unexplained native SOL lamport outflow on feeAccountIdx
      const lamportOutflowRes = reconcileSolanaFeeAccountFlow({
        onChainTx: asTx({
          ...baseValidTx,
          meta: {
            ...baseValidTx.meta,
            postBalances: [1_999_995_000, 0, 1_500_000, 0, 0, 0],
          },
        }),
        accountKeys,
        feeAccount,
        feeRecipient: FEE_RECIPIENT,
        feeMint: TOKEN_MINT,
        expectedFeeAmount: BigInt(1_000_000),
      });
      expect(lamportOutflowRes.reconciled).toBe(false);
      expect(lamportOutflowRes.reason).toContain("native SOL lamport outflow");
    });

    it("Blocker 3: confirmAndReconcileSolanaTrade enforces full fee-account reconciliation and preserves duplicate confirmation idempotency", async () => {
      const feeCfg = await resolveHafnirFeeConfig();
      if (!feeCfg.ok) throw new Error("Expected valid feeCfg");

      const JUPITER_V6 = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
      const rawMessage = new Uint8Array([10, 20, 30, 40]);
      const now = new Date();
      const sigValid = "6".repeat(88);
      const sigMismatch = "7".repeat(88);

      mockState.tradeRow = {
        id: "trade_e3_b3_1",
        userId: "user_1",
        userWallet: USER_WALLET,
        network: "solana",
        direction: "buy",
        tokenMint: TOKEN_MINT,
        inputMint: WSOL_MINT,
        outputMint: TOKEN_MINT,
        inputAmount: "100000000",
        outputAmount: "15000000",
        grossSolAmount: "100000000",
        hafnirFeeBps: 100,
        hafnirFeeAmount: "1000000",
        feeAsset: "WSOL",
        feeMint: WSOL_MINT,
        swapMode: "ExactIn",
        preparedMessageHash: computeMessageSha256(rawMessage),
        feeRecipient: feeCfg.data.feeRecipient,
        feeAccount: feeCfg.data.feeAccount,
        executionStatus: "prepared",
        confirmationStatus: "unconfirmed",
        reconciliationStatus: "pending",
        createdAt: now,
        confirmedAt: null,
      };
      mockState.ledgerRow = null;
      mockState.activityRow = null;

      const transferData = Buffer.alloc(9);
      transferData.writeUInt8(3, 0);
      transferData.writeBigUInt64LE(BigInt(1_000_000), 1);

      const accountKeys = [
        new PublicKey(USER_WALLET),
        new PublicKey(TOKEN_MINT),
        new PublicKey(feeCfg.data.feeAccount),
        new PublicKey(JUPITER_V6),
        SPL_TOKEN_PROGRAM_ID,
      ];

      // 1. Mismatch: missing balance evidence on-chain -> marks mismatch, no ledger
      mockGetTransaction.mockResolvedValueOnce({
        slot: 200,
        blockTime: Math.floor(now.getTime() / 1000) + 5,
        meta: {
          err: null,
          fee: 5000,
          preBalances: [2_000_000_000, 0, 2_039_280, 0, 0],
          postBalances: [1_999_995_000, 0, 2_039_280, 0, 0],
          preTokenBalances: [
            {
              accountIndex: 1,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "0", decimals: 6 },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 1,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "15000000", decimals: 6 },
            },
          ],
        },
        transaction: {
          message: {
            serialize: () => rawMessage,
            isAccountSigner: (idx: number) => idx === 0,
            compiledInstructions: [
              {
                programIdIndex: 3,
                accountKeyIndexes: [0, 1, 2],
                data: Buffer.from([1]),
              },
            ],
            getAccountKeys: () => ({
              length: accountKeys.length,
              get: (i: number) => accountKeys[i],
            }),
          },
        },
      });

      const mismatchRes = await confirmAndReconcileSolanaTrade("user_1", {
        tradeId: "trade_e3_b3_1",
        txSignature: sigMismatch,
      });
      expect(mismatchRes.ok).toBe(true);
      if (mismatchRes.ok) {
        expect(mismatchRes.data.reconciliationStatus).toBe("mismatch");
        expect(mismatchRes.data.onChainFeeDelta).toBe("0");
      }

      // 2. Valid confirmation + reconciliation
      mockState.tradeRow.executionStatus = "prepared";
      mockState.tradeRow.confirmationStatus = "unconfirmed";
      mockState.tradeRow.reconciliationStatus = "pending";
      mockGetTransaction.mockResolvedValueOnce({
        slot: 201,
        blockTime: Math.floor(now.getTime() / 1000) + 10,
        meta: {
          err: null,
          fee: 5000,
          preBalances: [2_000_000_000, 0, 2_039_280, 0, 0],
          postBalances: [1_999_995_000, 0, 2_039_280, 0, 0],
          preTokenBalances: [
            {
              accountIndex: 1,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "0", decimals: 6 },
            },
            {
              accountIndex: 2,
              mint: WSOL_MINT,
              owner: feeCfg.data.feeRecipient,
              uiTokenAmount: { amount: "1000000", decimals: 9 },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 1,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "15000000", decimals: 6 },
            },
            {
              accountIndex: 2,
              mint: WSOL_MINT,
              owner: feeCfg.data.feeRecipient,
              uiTokenAmount: { amount: "2000000", decimals: 9 },
            },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                {
                  programIdIndex: 4,
                  accounts: [0, 2, 0],
                  data: transferData,
                },
              ],
            },
          ],
        },
        transaction: {
          message: {
            serialize: () => rawMessage,
            isAccountSigner: (idx: number) => idx === 0,
            compiledInstructions: [
              {
                programIdIndex: 3,
                accountKeyIndexes: [0, 1, 2],
                data: Buffer.from([1]),
              },
            ],
            getAccountKeys: () => ({
              length: accountKeys.length,
              get: (i: number) => accountKeys[i],
            }),
          },
        },
      });

      const okRes = await confirmAndReconcileSolanaTrade("user_1", {
        tradeId: "trade_e3_b3_1",
        txSignature: sigValid,
      });
      expect(okRes.ok).toBe(true);
      if (okRes.ok) {
        expect(okRes.data.reconciliationStatus).toBe("reconciled");
        expect(okRes.data.onChainFeeDelta).toBe("1000000");
        expect(okRes.data.confirmationStatus).toBe("confirmed");
      }

      // 3. Duplicate reconciliation / replay when already confirmed + ledger + activity exist
      const insertsBeforeReplay = insertedRows.length;
      mockState.tradeRow = {
        ...mockState.tradeRow,
        executionStatus: "confirmed",
        confirmationStatus: "confirmed",
        reconciliationStatus: "reconciled",
        onChainFeeDelta: "1000000",
        txSignature: sigValid,
      };
      mockState.ledgerRow = { id: "ledger_existing" };
      mockState.activityRow = { id: "activity_existing" };

      const replayRes = await confirmAndReconcileSolanaTrade("user_1", {
        tradeId: "trade_e3_b3_1",
        txSignature: sigValid,
      });
      expect(replayRes.ok).toBe(true);
      if (replayRes.ok) {
        expect(replayRes.data.reconciliationStatus).toBe("reconciled");
        expect(replayRes.data.onChainFeeDelta).toBe("1000000");
      }
      expect(insertedRows.length).toBe(insertsBeforeReplay);
    });

    it("Blocker 4: confirmAndReconcileSolanaTrade & verifyJupiterExecutionInstruction reject unexpected top-level third-party programs, handle missing/ambiguous evidence, and preserve downstream AMM CPIs", async () => {
      const feeCfg = await resolveHafnirFeeConfig();
      if (!feeCfg.ok) throw new Error("Expected valid feeCfg");

      const JUPITER_V6 = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
      const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
      const DOWNSTREAM_AMM = "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8";
      const UNKNOWN_PROG = WRONG_FEE_DEST;

      const keyStrings = [
        USER_WALLET, // 0
        TOKEN_MINT, // 1
        feeCfg.data.feeAccount, // 2
        COMPUTE_BUDGET, // 3
        JUPITER_V6, // 4
        SPL_TOKEN_PROGRAM_ID.toBase58(), // 5
        DOWNSTREAM_AMM, // 6
        UNKNOWN_PROG, // 7
      ];

      const asVerifiableTx = (v: unknown) =>
        v as Parameters<typeof verifyJupiterExecutionInstruction>[0]["onChainTx"];

      // 1. Valid ComputeBudget + Jupiter v6 top-level with legitimate downstream AMM CPI inside jupGroup
      expect(
        verifyJupiterExecutionInstruction({
          onChainTx: asVerifiableTx({
            meta: {
              innerInstructions: [
                {
                  index: 1,
                  instructions: [
                    { programIdIndex: 6, accounts: [0, 1], data: Buffer.from([1]) },
                    { programIdIndex: 5, accounts: [0, 2, 0], data: Buffer.from([3]) },
                  ],
                },
              ],
            },
            transaction: {
              message: {
                compiledInstructions: [
                  { programIdIndex: 3, accountKeyIndexes: [], data: Buffer.from([2]) },
                  { programIdIndex: 4, accountKeyIndexes: [0, 1, 2], data: Buffer.from([1]) },
                ],
              },
            },
          }),
          accountKeys: keyStrings,
        }),
      ).toBe(true);

      // 2. Unrecognized third-party top-level program alongside valid Jupiter v6 -> rejected
      expect(
        verifyJupiterExecutionInstruction({
          onChainTx: asVerifiableTx({
            meta: {
              innerInstructions: [{ index: 0, instructions: [] }],
            },
            transaction: {
              message: {
                compiledInstructions: [
                  { programIdIndex: 4, accountKeyIndexes: [0, 1, 2], data: Buffer.from([1]) },
                  { programIdIndex: 7, accountKeyIndexes: [0], data: Buffer.from([1]) },
                ],
              },
            },
          }),
          accountKeys: keyStrings,
        }),
      ).toBe(false);

      // 3. Missing or ambiguous instruction evidence -> fail closed
      expect(
        verifyJupiterExecutionInstruction({
          onChainTx: asVerifiableTx({
            meta: { innerInstructions: [] },
            transaction: { message: { compiledInstructions: [] } },
          }),
          accountKeys: keyStrings,
        }),
      ).toBe(false);

      expect(
        verifyJupiterExecutionInstruction({
          onChainTx: asVerifiableTx({
            meta: { innerInstructions: [{ index: 0, instructions: [] }] },
            transaction: {
              message: {
                compiledInstructions: [
                  { programIdIndex: 4, accountKeyIndexes: [0, 1, 2], data: Buffer.from([1]) },
                  { programIdIndex: 99, accountKeyIndexes: [], data: Buffer.from([1]) },
                ],
              },
            },
          }),
          accountKeys: keyStrings,
        }),
      ).toBe(false);

      expect(
        verifyJupiterExecutionInstruction({
          onChainTx: asVerifiableTx({
            meta: {
              innerInstructions: [
                { index: 0, instructions: [] },
                { index: 0, instructions: [] },
              ],
            },
            transaction: {
              message: {
                compiledInstructions: [
                  { programIdIndex: 4, accountKeyIndexes: [0, 1, 2], data: Buffer.from([1]) },
                ],
              },
            },
          }),
          accountKeys: keyStrings,
        }),
      ).toBe(false);

      // 4. End-to-end confirmAndReconcileSolanaTrade rejects unexpected third-party top-level program
      //    even when preparedMessageHash and fee transfer match, and accepts downstream AMM CPI.
      const rawMessage = new Uint8Array([41, 42, 43, 44]);
      const now = new Date();
      const accountKeys = [
        new PublicKey(USER_WALLET),
        new PublicKey(TOKEN_MINT),
        new PublicKey(feeCfg.data.feeAccount),
        new PublicKey(COMPUTE_BUDGET),
        new PublicKey(JUPITER_V6),
        SPL_TOKEN_PROGRAM_ID,
        new PublicKey(DOWNSTREAM_AMM),
        new PublicKey(UNKNOWN_PROG),
      ];
      const transferData = Buffer.alloc(9);
      transferData.writeUInt8(3, 0);
      transferData.writeBigUInt64LE(BigInt(1_000_000), 1);

      mockState.tradeRow = {
        id: "trade_e3_b4_1",
        userId: "user_1",
        userWallet: USER_WALLET,
        network: "solana",
        direction: "buy",
        tokenMint: TOKEN_MINT,
        inputMint: WSOL_MINT,
        outputMint: TOKEN_MINT,
        inputAmount: "100000000",
        outputAmount: "15000000",
        grossSolAmount: "100000000",
        hafnirFeeBps: 100,
        hafnirFeeAmount: "1000000",
        feeAsset: "WSOL",
        feeMint: WSOL_MINT,
        swapMode: "ExactIn",
        preparedMessageHash: computeMessageSha256(rawMessage),
        feeRecipient: feeCfg.data.feeRecipient,
        feeAccount: feeCfg.data.feeAccount,
        executionStatus: "prepared",
        confirmationStatus: "unconfirmed",
        reconciliationStatus: "pending",
        createdAt: now,
        confirmedAt: null,
      };
      mockState.ledgerRow = null;
      mockState.activityRow = null;

      mockGetTransaction.mockResolvedValueOnce({
        slot: 300,
        blockTime: Math.floor(now.getTime() / 1000) + 5,
        meta: {
          err: null,
          fee: 5000,
          preBalances: [2_000_000_000, 0, 2_039_280, 0, 0, 0, 0, 0],
          postBalances: [1_999_995_000, 0, 2_039_280, 0, 0, 0, 0, 0],
          preTokenBalances: [
            {
              accountIndex: 1,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "0", decimals: 6 },
            },
            {
              accountIndex: 2,
              mint: WSOL_MINT,
              owner: feeCfg.data.feeRecipient,
              uiTokenAmount: { amount: "1000000", decimals: 9 },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 1,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "15000000", decimals: 6 },
            },
            {
              accountIndex: 2,
              mint: WSOL_MINT,
              owner: feeCfg.data.feeRecipient,
              uiTokenAmount: { amount: "2000000", decimals: 9 },
            },
          ],
          innerInstructions: [
            {
              index: 0,
              instructions: [
                { programIdIndex: 5, accounts: [0, 2, 0], data: transferData },
              ],
            },
          ],
        },
        transaction: {
          message: {
            serialize: () => rawMessage,
            isAccountSigner: (idx: number) => idx === 0,
            compiledInstructions: [
              { programIdIndex: 4, accountKeyIndexes: [0, 1, 2], data: Buffer.from([1]) },
              { programIdIndex: 7, accountKeyIndexes: [0], data: Buffer.from([9]) },
            ],
            getAccountKeys: () => ({
              length: accountKeys.length,
              get: (i: number) => accountKeys[i],
            }),
          },
        },
      });

      const rejectedConfirm = await confirmAndReconcileSolanaTrade("user_1", {
        tradeId: "trade_e3_b4_1",
        txSignature: "8".repeat(88),
      });
      expect(rejectedConfirm.ok).toBe(false);
      if (!rejectedConfirm.ok) {
        expect(rejectedConfirm.error).toContain("verified Jupiter swap instruction");
      }

      // Now confirm valid ComputeBudget + Jupiter v6 + downstream AMM CPI
      mockGetTransaction.mockResolvedValueOnce({
        slot: 301,
        blockTime: Math.floor(now.getTime() / 1000) + 10,
        meta: {
          err: null,
          fee: 5000,
          preBalances: [2_000_000_000, 0, 2_039_280, 0, 0, 0, 0, 0],
          postBalances: [1_999_995_000, 0, 2_039_280, 0, 0, 0, 0, 0],
          preTokenBalances: [
            {
              accountIndex: 1,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "0", decimals: 6 },
            },
            {
              accountIndex: 2,
              mint: WSOL_MINT,
              owner: feeCfg.data.feeRecipient,
              uiTokenAmount: { amount: "1000000", decimals: 9 },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 1,
              mint: TOKEN_MINT,
              owner: USER_WALLET,
              uiTokenAmount: { amount: "15000000", decimals: 6 },
            },
            {
              accountIndex: 2,
              mint: WSOL_MINT,
              owner: feeCfg.data.feeRecipient,
              uiTokenAmount: { amount: "2000000", decimals: 9 },
            },
          ],
          innerInstructions: [
            {
              index: 1,
              instructions: [
                { programIdIndex: 6, accounts: [0, 1], data: Buffer.from([1]) },
                { programIdIndex: 5, accounts: [0, 2, 0], data: transferData },
              ],
            },
          ],
        },
        transaction: {
          message: {
            serialize: () => rawMessage,
            isAccountSigner: (idx: number) => idx === 0,
            compiledInstructions: [
              { programIdIndex: 3, accountKeyIndexes: [], data: Buffer.from([2]) },
              { programIdIndex: 4, accountKeyIndexes: [0, 1, 2], data: Buffer.from([1]) },
            ],
            getAccountKeys: () => ({
              length: accountKeys.length,
              get: (i: number) => accountKeys[i],
            }),
          },
        },
      });

      const validConfirm = await confirmAndReconcileSolanaTrade("user_1", {
        tradeId: "trade_e3_b4_1",
        txSignature: "9".repeat(88),
      });
      expect(validConfirm.ok).toBe(true);
      if (validConfirm.ok) {
        expect(validConfirm.data.reconciliationStatus).toBe("reconciled");
        expect(validConfirm.data.onChainFeeDelta).toBe("1000000");
      }
    });
  });
});
