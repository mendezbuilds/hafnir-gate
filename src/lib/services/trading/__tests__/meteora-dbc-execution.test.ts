import { Keypair, PublicKey, VersionedTransaction } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockFindFirstAsset,
  mockFindFirstTrade,
  mockFindFirstLedger,
  mockFindFirstActivity,
  mockInsertValues,
  mockUpdateSet,
  mockSwapQuote,
  mockGetPoolByBaseMint,
  mockGetPoolAndConfig,
  mockRequireTradingCapability,
  mockRequireOwnedWallet,
  mockResolveHafnirFeeConfig,
  mockGetBalance,
  mockGetAccountInfo,
  mockGetTokenAccountBalance,
  mockGetLatestBlockhash,
  mockSimulateTransaction,
  mockGetTransaction,
} = vi.hoisted(() => ({
  mockFindFirstAsset: vi.fn(),
  mockFindFirstTrade: vi.fn(),
  mockFindFirstLedger: vi.fn(),
  mockFindFirstActivity: vi.fn(),
  mockInsertValues: vi.fn(),
  mockUpdateSet: vi.fn(),
  mockSwapQuote: vi.fn(),
  mockGetPoolByBaseMint: vi.fn(),
  mockGetPoolAndConfig: vi.fn(),
  mockRequireTradingCapability: vi.fn(),
  mockRequireOwnedWallet: vi.fn(),
  mockResolveHafnirFeeConfig: vi.fn(),
  mockGetBalance: vi.fn(),
  mockGetAccountInfo: vi.fn(),
  mockGetTokenAccountBalance: vi.fn(),
  mockGetLatestBlockhash: vi.fn(),
  mockSimulateTransaction: vi.fn(),
  mockGetTransaction: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    query: {
      marketAsset: { findFirst: mockFindFirstAsset },
      solanaTradeExecution: { findFirst: mockFindFirstTrade },
      platformFeeLedger: { findFirst: mockFindFirstLedger },
      platformActivity: { findFirst: mockFindFirstActivity },
    },
    insert: (table: unknown) => ({
      values: (vals: unknown) => {
        mockInsertValues(table, vals);
        return {
          onConflictDoNothing: vi.fn().mockResolvedValue([]),
        };
      },
    }),
    update: () => ({
      set: (vals: unknown) => {
        mockUpdateSet(vals);
        return {
          where: () => ({
            returning: () =>
              Promise.resolve([
                {
                  id: "tr_dbc_1",
                  userId: "user_1",
                  network: "solana",
                  productCategory: "trench",
                  venue: "meteora_dbc",
                  userWallet: "wallet",
                  tokenMint: "mint",
                  direction: "buy",
                  inputMint: "in",
                  outputMint: "out",
                  inputAmount: "1000000000",
                  outputAmount: "5000000000000",
                  grossSolAmount: "1000000000",
                  hafnirFeeBps: 100,
                  hafnirFeeAmount: "10000000",
                  feeAsset: "SOL",
                  feeRecipient: "fee",
                  feeAccount: "fee",
                  txSignature: "sig",
                  executionStatus: "confirmed",
                  confirmationStatus: "confirmed",
                  reconciliationStatus: "reconciled",
                  onChainFeeDelta: "10000000",
                  createdAt: new Date(),
                  confirmedAt: new Date(),
                },
              ]),
          }),
        };
      },
    }),
  }),
}));

vi.mock("@/lib/auth/authorization", () => ({
  requireTradingCapability: mockRequireTradingCapability,
  requireNotSuspended: vi.fn().mockResolvedValue({ ok: true }),
}));

vi.mock("@/lib/wallet/service", () => ({
  requireOwnedWallet: mockRequireOwnedWallet,
}));

vi.mock("@/lib/services/fee-ledger", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/services/fee-ledger")
  >("@/lib/services/fee-ledger");
  return {
    ...actual,
    resolveFeeUsdValuation: vi.fn().mockResolvedValue({
      usdValuationStatus: "available",
      feeAssetPriceUsd: "200.00000000",
      feeUsdAmount: "2.00000000",
      valuationSource: "CoinGecko:test",
      valuedAt: new Date(),
    }),
    resolveTradeNotionalUsdValuation: vi.fn().mockResolvedValue({
      usdValuationStatus: "available",
      tradeUsdAmount: "200.00000000",
      valuationSource: "CoinGecko:test",
      valuedAt: new Date(),
    }),
    resolveTrustedFeeAttribution: vi.fn().mockResolvedValue({
      traderUserId: "user_1",
      traderWallet: "wallet",
      creatorUserId: "creator_1",
      creatorWallet: "creator_wallet",
      referrerUserId: null,
      attributionStatus: "complete",
    }),
    buildConditionalLedgerInsertQuery: vi
      .fn()
      .mockImplementation((_db, values) => {
        mockInsertValues("platformFeeLedger", values);
        return Promise.resolve([]);
      }),
    buildConditionalActivityInsertQuery: vi
      .fn()
      .mockImplementation((_db, values) => {
        mockInsertValues("platformActivity", values);
        return Promise.resolve([]);
      }),
  };
});

vi.mock("../config", async () => {
  const actual = await vi.importActual<typeof import("../config")>("../config");
  return {
    ...actual,
    isSolanaTradingEnabled: () => true,
    getSolanaTradingRpcUrl: () => "https://api.mainnet-beta.solana.com",
    resolveHafnirFeeConfig: mockResolveHafnirFeeConfig,
  };
});

vi.mock("@solana/web3.js", async () => {
  const actual = await vi.importActual<typeof import("@solana/web3.js")>(
    "@solana/web3.js",
  );
  return {
    ...actual,
    Connection: class {
      getBalance = mockGetBalance;
      getAccountInfo = mockGetAccountInfo;
      getTokenAccountBalance = mockGetTokenAccountBalance;
      getLatestBlockhash = mockGetLatestBlockhash;
      simulateTransaction = mockSimulateTransaction;
      getTransaction = mockGetTransaction;
    },
  };
});

import {
  computeMessageSha256,
  confirmAndReconcileSolanaTrade,
  extractMeteoraDbcNotional,
  reconcilePumpFunSolFeeFlow,
  resolveSolanaExecutionRoute,
  verifyMeteoraDbcExecutionInstruction,
} from "../index";
import {
  fetchMeteoraDbcTradeQuote,
  prepareMeteoraDbcTrade,
  setDbcSdkBindingsForTests,
} from "../meteora-dbc-execution";
import { WSOL_MINT } from "../types";

const WSOL_PK = new PublicKey(WSOL_MINT);
const METEORA_DBC_PROGRAM_STR = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
const SYSTEM_PROGRAM_STR = "11111111111111111111111111111111";

async function genPk(): Promise<PublicKey> {
  return (await Keypair.generate()).publicKey;
}

function setupMockPool(poolPk: PublicKey, configPk: PublicKey, isMigrated = 0) {
  mockGetPoolByBaseMint.mockResolvedValue({ publicKey: poolPk });
  mockGetPoolAndConfig.mockResolvedValue({
    pool: {
      poolState: {
        config: configPk,
        sqrtPrice: { toString: () => "3006451726777632" },
        isMigrated,
      },
    },
    config: { quoteMint: WSOL_PK },
  });
}

describe("Mainnet Meteora DBC Execution & Routing", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mockGetBalance.mockReset();
    mockGetAccountInfo.mockReset();
    mockRequireTradingCapability.mockResolvedValue({ ok: true });
    mockRequireOwnedWallet.mockResolvedValue({ ok: true });
    mockFindFirstTrade.mockResolvedValue(null);
    mockFindFirstLedger.mockResolvedValue(null);
    mockFindFirstActivity.mockResolvedValue(null);
    mockInsertValues.mockResolvedValue([]);
    mockResolveHafnirFeeConfig.mockResolvedValue({
      ok: true,
      data: {
        feeRecipient: (await genPk()).toBase58(),
        feeAccount: (await genPk()).toBase58(),
        feeMint: WSOL_MINT,
      },
    });
    mockGetLatestBlockhash.mockResolvedValue({
      blockhash: "11111111111111111111111111111111",
      lastValidBlockHeight: BigInt(250_000_000),
    });
    mockSimulateTransaction.mockResolvedValue({
      value: { err: null },
    });
    setDbcSdkBindingsForTests({
      client: {
        state: {
          getPoolByBaseMint: mockGetPoolByBaseMint,
          getPoolAndConfig: mockGetPoolAndConfig,
        },
        pool: {
          swapQuote: mockSwapQuote,
        },
      },
      sdkWeb3: {
        Connection: class {},
        PublicKey: class {
          private val: string;
          constructor(v: string) {
            this.val = v;
          }
          toBase58() {
            return this.val;
          }
        },
      },
      BN: class {
        private val: string | number;
        constructor(v: string | number) {
          this.val = v;
        }
        toString() {
          return String(this.val);
        }
      },
    });
  });

  it("routes ungraduated hafnir_bonding to meteora_dbc, pumpfun to pumpfun, unsupported to unsupported, and graduated to jupiter", async () => {
    const mint = (await genPk()).toBase58();

    mockFindFirstAsset.mockResolvedValueOnce({
      origin: "hafnir_bonding",
      launchPlatform: "hafnir",
      graduated: false,
    });
    expect(await resolveSolanaExecutionRoute(mint)).toBe("meteora_dbc");

    mockFindFirstAsset.mockResolvedValueOnce({
      origin: "pumpfun",
      launchPlatform: "pumpfun",
      graduated: false,
    });
    expect(await resolveSolanaExecutionRoute(mint)).toBe("pumpfun");

    mockFindFirstAsset.mockResolvedValueOnce({
      origin: "raydium_launchlab",
      launchPlatform: "raydium",
      graduated: false,
    });
    expect(await resolveSolanaExecutionRoute(mint)).toBe("unsupported");

    mockFindFirstAsset.mockResolvedValueOnce({
      origin: "hafnir_bonding",
      launchPlatform: "hafnir",
      graduated: true,
    });
    expect(await resolveSolanaExecutionRoute(mint)).toBe("jupiter");
  });

  it("computes Mainnet DBC buy and sell quotes with single 1.25% DBC fee (1.00% HAFNIR / 0.25% Meteora) and no extra 1% deduction", async () => {
    const mint = (await genPk()).toBase58();
    setupMockPool(await genPk(), await genPk(), 0);

    mockSwapQuote.mockReturnValueOnce({
      actualInputAmount: { toString: () => "1000000000" },
      outputAmount: { toString: () => "5000000000000" },
      minimumAmountOut: { toString: () => "4950000000000" },
      tradingFee: { toString: () => "10000000" },
      protocolFee: { toString: () => "2500000" },
      referralFee: { toString: () => "0" },
      nextSqrtPrice: { toString: () => "3100000000000000" },
    });

    const buyQuote = await fetchMeteoraDbcTradeQuote({
      network: "solana",
      tokenMint: mint,
      direction: "buy",
      amountBaseUnits: "1000000000",
      slippageBps: 100,
    });

    expect(buyQuote.ok).toBe(true);
    if (buyQuote.ok) {
      expect(buyQuote.data.venue).toBe("meteora_dbc");
      expect(buyQuote.data.hafnirFeeBps).toBe(100);
      expect(buyQuote.data.hafnirFeeAmount).toBe("10000000");
      expect(buyQuote.data.dbcTotalFeeBps).toBe(125);
      expect(buyQuote.data.dbcHafnirFeeBps).toBe(100);
      expect(buyQuote.data.dbcMeteoraFeeBps).toBe(25);
      expect(buyQuote.data.additionalPlatformFeeBps).toBe(0);
      expect(buyQuote.data.dbcProtocolFeeRaw).toBe("2500000");
      expect(buyQuote.data.outputAmount).toBe("5000000000000");
      expect(buyQuote.data.minOutputAmount).toBe("4950000000000");
    }

    mockSwapQuote.mockReturnValueOnce({
      actualInputAmount: { toString: () => "5000000000000" },
      outputAmount: { toString: () => "987500000" },
      minimumAmountOut: { toString: () => "977625000" },
      tradingFee: { toString: () => "10000000" },
      protocolFee: { toString: () => "2500000" },
      referralFee: { toString: () => "0" },
      nextSqrtPrice: { toString: () => "3006451726777632" },
    });

    const sellQuote = await fetchMeteoraDbcTradeQuote({
      network: "solana",
      tokenMint: mint,
      direction: "sell",
      amountBaseUnits: "5000000000000",
      slippageBps: 100,
    });

    expect(sellQuote.ok).toBe(true);
    if (sellQuote.ok) {
      expect(sellQuote.data.venue).toBe("meteora_dbc");
      expect(sellQuote.data.grossSolAmount).toBe("1000000000");
      expect(sellQuote.data.hafnirFeeBps).toBe(100);
      expect(sellQuote.data.hafnirFeeAmount).toBe("10000000");
      expect(sellQuote.data.dbcTotalFeeBps).toBe(125);
      expect(sellQuote.data.additionalPlatformFeeBps).toBe(0);
      expect(sellQuote.data.outputAmount).toBe("987500000");
    }
  });

  it("rejects migrated DBC pools", async () => {
    const mint = (await genPk()).toBase58();
    setupMockPool(await genPk(), await genPk(), 1);

    const migratedRes = await fetchMeteoraDbcTradeQuote({
      network: "solana",
      tokenMint: mint,
      direction: "buy",
      amountBaseUnits: "1000000000",
      slippageBps: 100,
    });
    expect(migratedRes.ok).toBe(false);
    if (!migratedRes.ok) {
      expect(migratedRes.error).toContain("already graduated");
    }
  });

  it("prepares full BUY transaction, verifies instruction order, preparedMessageHash, and persists solanaTradeExecution", async () => {
    const userWallet = (await genPk()).toBase58();
    const mint = (await genPk()).toBase58();
    setupMockPool(await genPk(), await genPk(), 0);
    mockSwapQuote.mockReturnValue({
      actualInputAmount: { toString: () => "990000000" },
      outputAmount: { toString: () => "5000000000000" },
      minimumAmountOut: { toString: () => "4950000000000" },
      tradingFee: { toString: () => "9900000" },
      protocolFee: { toString: () => "0" },
      referralFee: { toString: () => "0" },
      nextSqrtPrice: { toString: () => "3100000000000000" },
    });
    mockGetBalance.mockResolvedValueOnce(2_000_000_000);

    const res = await prepareMeteoraDbcTrade("user_1", {
      network: "solana",
      tokenMint: mint,
      direction: "buy",
      amountBaseUnits: "1000000000",
      slippageBps: 100,
      userWallet,
      priority: "fast",
      idempotencyKey: "dbc_buy_ok_1234",
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      const tx = VersionedTransaction.deserialize(
        Buffer.from(res.data.serializedTransaction, "base64"),
      );
      expect(res.data.preparedMessageHash).toBe(
        computeMessageSha256(tx.message.serialize()),
      );
      // 2 ComputeBudget + 2 ATA create + 1 SystemTransfer (wsol wrap) + SyncNative + DBC Swap + Close WSOL = 8 (no duplicate 1% transfer)
      expect(tx.message.compiledInstructions.length).toBe(8);
      const accountKeyStrings = tx.message.staticAccountKeys.map((k) =>
        k.toBase58(),
      );
      expect(accountKeyStrings).not.toContain(
        "5TaQehv6hyYBWJtJi2qpjsogVynVGcXSGt4fwX35UHB1",
      );
      const programIds = tx.message.compiledInstructions.map((ix) =>
        tx.message.staticAccountKeys[ix.programIdIndex]?.toBase58(),
      );
      expect(programIds).toContain(METEORA_DBC_PROGRAM_STR);
      expect(programIds).toContain(SYSTEM_PROGRAM_STR);
      expect(mockInsertValues).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          venue: "meteora_dbc",
          productCategory: "trench",
          preparedMessageHash: res.data.preparedMessageHash,
          executionStatus: "prepared",
        }),
      );
    }
  });

  it("handles SELL WSOL ATA rent preflight (existing ATA vs missing ATA with sufficient/insufficient rent)", async () => {
    const userWallet = (await genPk()).toBase58();
    const mint = (await genPk()).toBase58();
    setupMockPool(await genPk(), await genPk(), 0);
    mockSwapQuote.mockReturnValue({
      actualInputAmount: { toString: () => "5000000000000" },
      outputAmount: { toString: () => "1000000000" },
      minimumAmountOut: { toString: () => "990000000" },
      tradingFee: { toString: () => "10000000" },
      protocolFee: { toString: () => "0" },
      referralFee: { toString: () => "0" },
      nextSqrtPrice: { toString: () => "3006451726777632" },
    });
    mockGetTokenAccountBalance.mockResolvedValue({
      value: { amount: "5000000000000" },
    });

    // 1. Existing WSOL ATA with 0.0005 SOL succeeds (no extra rent required)
    mockGetBalance.mockResolvedValueOnce(500_000);
    mockGetAccountInfo.mockResolvedValueOnce({ data: Buffer.alloc(165) });
    const sellExistingAta = await prepareMeteoraDbcTrade("user_1", {
      network: "solana",
      tokenMint: mint,
      direction: "sell",
      amountBaseUnits: "5000000000000",
      slippageBps: 100,
      userWallet,
      priority: "fast",
      idempotencyKey: "dbc_sell_existing_ata",
    });
    expect(sellExistingAta.ok).toBe(true);

    // 2. Missing WSOL ATA with 0.0005 SOL fails rent preflight before simulation
    mockGetBalance.mockResolvedValueOnce(500_000);
    mockGetAccountInfo.mockResolvedValueOnce(null);
    const sellMissingAtaLowSol = await prepareMeteoraDbcTrade("user_1", {
      network: "solana",
      tokenMint: mint,
      direction: "sell",
      amountBaseUnits: "5000000000000",
      slippageBps: 100,
      userWallet,
      priority: "fast",
      idempotencyKey: "dbc_sell_missing_ata_low",
    });
    expect(sellMissingAtaLowSol.ok).toBe(false);
    if (!sellMissingAtaLowSol.ok) {
      expect(sellMissingAtaLowSol.error).toContain("WSOL account rent");
    }
    expect(mockSimulateTransaction).not.toHaveBeenCalledTimes(2);

    // 3. Missing WSOL ATA with 0.005 SOL succeeds
    mockGetBalance.mockResolvedValueOnce(5_000_000);
    mockGetAccountInfo.mockResolvedValueOnce(null);
    const sellMissingAtaOk = await prepareMeteoraDbcTrade("user_1", {
      network: "solana",
      tokenMint: mint,
      direction: "sell",
      amountBaseUnits: "5000000000000",
      slippageBps: 100,
      userWallet,
      priority: "fast",
      idempotencyKey: "dbc_sell_missing_ata_ok",
    });
    expect(sellMissingAtaOk.ok).toBe(true);
  });

  it("blocks persistence on insufficient SOL and on simulation failure without requiring treasury transfer rent", async () => {
    const userWallet = (await genPk()).toBase58();
    const mint = (await genPk()).toBase58();
    setupMockPool(await genPk(), await genPk(), 0);
    mockSwapQuote.mockReturnValue({
      actualInputAmount: { toString: () => "10000000" },
      outputAmount: { toString: () => "50000000" },
      minimumAmountOut: { toString: () => "49500000" },
      tradingFee: { toString: () => "100000" },
      protocolFee: { toString: () => "25000" },
      referralFee: { toString: () => "0" },
      nextSqrtPrice: { toString: () => "3100000000000000" },
    });

    // Insufficient SOL balance prevents preparation & persistence
    mockGetBalance.mockResolvedValueOnce(1_000_000);
    const lowSolRes = await prepareMeteoraDbcTrade("user_1", {
      network: "solana",
      tokenMint: mint,
      direction: "buy",
      amountBaseUnits: "10000000",
      slippageBps: 100,
      userWallet,
      priority: "fast",
      idempotencyKey: "dbc_low_sol",
    });
    expect(lowSolRes.ok).toBe(false);
    if (!lowSolRes.ok) {
      expect(lowSolRes.error).toContain("Insufficient SOL");
    }
    expect(mockInsertValues).not.toHaveBeenCalled();

    // Simulation failure also prevents persistence
    mockGetBalance.mockResolvedValueOnce(2_000_000_000);
    mockSimulateTransaction.mockResolvedValueOnce({
      value: { err: { InstructionError: [0, "Custom"] } },
    });
    const simFailRes = await prepareMeteoraDbcTrade("user_1", {
      network: "solana",
      tokenMint: mint,
      direction: "buy",
      amountBaseUnits: "10000000",
      slippageBps: 100,
      userWallet,
      priority: "fast",
      idempotencyKey: "dbc_sim_fail",
    });
    expect(simFailRes.ok).toBe(false);
    expect(mockInsertValues).not.toHaveBeenCalled();
  });

  it("extracts Meteora DBC buy & sell notional and reconciles confirmed, failed, duplicate, and replay-recovery trades", async () => {
    const userWallet = (await genPk()).toBase58();
    const mint = (await genPk()).toBase58();
    const feeRecipient = (await genPk()).toBase58();
    const baseAta = (await genPk()).toBase58();

    const accountKeys = [
      userWallet,
      SYSTEM_PROGRAM_STR,
      METEORA_DBC_PROGRAM_STR,
      feeRecipient,
      baseAta,
      mint,
    ];

    const rawMsgBytes = new Uint8Array([1, 2, 3, 4, 5]);
    const preparedMessageHash = computeMessageSha256(rawMsgBytes);

    const buyTx = {
      slot: 1,
      blockTime: Math.floor(Date.now() / 1000),
      meta: {
        err: null,
        fee: 5_000,
        preBalances: [2_000_000_000, 0, 0, 0, 0, 0],
        postBalances: [997_955_720, 0, 0, 10_000_000, 2_039_280, 0], // 1 SOL spent + 2_039_280 ATA rent + 5000 tx fee
        preTokenBalances: [
          {
            accountIndex: 4,
            owner: userWallet,
            mint,
            uiTokenAmount: { amount: "0", decimals: 9 },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 4,
            owner: userWallet,
            mint,
            uiTokenAmount: { amount: "5000000000000", decimals: 9 },
          },
        ],
      },
      transaction: {
        message: {
          header: { numRequiredSignatures: 1 },
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: () => ({
            length: accountKeys.length,
            get: (i: number) => new PublicKey(accountKeys[i]!),
          }),
          serialize: () => rawMsgBytes,
          compiledInstructions: [
            { programIdIndex: 1, accountKeyIndexes: [0, 3], data: new Uint8Array() },
            { programIdIndex: 2, accountKeyIndexes: [0], data: new Uint8Array() },
          ],
        },
      },
    };

    expect(
      verifyMeteoraDbcExecutionInstruction({
        onChainTx: buyTx as never,
        accountKeys,
      }),
    ).toBe(true);

    const buyFlow = reconcilePumpFunSolFeeFlow({
      onChainTx: buyTx as never,
      accountKeys,
      feeRecipient,
      expectedFeeAmount: BigInt(10_000_000),
    });
    expect(buyFlow.reconciled).toBe(true);

    const notionalBuy = extractMeteoraDbcNotional({
      onChainTx: buyTx as never,
      accountKeys,
      userWallet,
      tokenMint: mint,
      direction: "buy",
      feeDelta: BigInt(10_000_000),
    });
    expect(notionalBuy).toEqual({
      ok: true,
      grossSolAmount: "1000000000",
      withheldFeeAmount: "0",
    });

    // Sell notional extraction
    const sellTx = {
      ...buyTx,
      meta: {
        err: null,
        fee: 5_000,
        preBalances: [1_000_000_000, 0, 0, 10_000_000, 2_039_280, 0],
        postBalances: [1_989_995_000, 0, 0, 20_000_000, 2_039_280, 0], // +0.99 SOL net - 5000 tx fee; +0.01 SOL fee
        preTokenBalances: [
          {
            accountIndex: 4,
            owner: userWallet,
            mint,
            uiTokenAmount: { amount: "5000000000000", decimals: 9 },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 4,
            owner: userWallet,
            mint,
            uiTokenAmount: { amount: "0", decimals: 9 },
          },
        ],
      },
    };
    const notionalSell = extractMeteoraDbcNotional({
      onChainTx: sellTx as never,
      accountKeys,
      userWallet,
      tokenMint: mint,
      direction: "sell",
      feeDelta: BigInt(10_000_000),
    });
    expect(notionalSell).toEqual({
      ok: true,
      grossSolAmount: "1000000000",
      withheldFeeAmount: "0",
    });

    // 1. Live confirmation & platformFeeLedger attribution
    const baseTradeRecord = {
      id: "tr_dbc_1",
      userId: "user_1",
      network: "solana",
      productCategory: "trench",
      venue: "meteora_dbc",
      userWallet,
      tokenMint: mint,
      direction: "buy",
      inputMint: WSOL_MINT,
      outputMint: mint,
      inputAmount: "1000000000",
      outputAmount: "5000000000000",
      grossSolAmount: "1000000000",
      hafnirFeeBps: 100,
      hafnirFeeAmount: "10000000",
      feeAsset: "SOL",
      feeRecipient,
      feeAccount: feeRecipient,
      swapMode: "ExactIn",
      feeMint: WSOL_MINT,
      preparedMessageHash,
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      txSignature: null,
      createdAt: new Date(Date.now() - 5_000),
    };
    mockFindFirstTrade.mockResolvedValueOnce(baseTradeRecord);
    mockGetTransaction.mockResolvedValueOnce(buyTx);

    const confRes = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "tr_dbc_1",
      txSignature: "5".repeat(64),
    });
    expect(confRes).toEqual({ ok: true, data: expect.anything() });
    expect(mockInsertValues).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        venue: "meteora_dbc",
        productCategory: "trench",
        eventName: "MeteoraDbcPartnerFeeAccrual",
        feeAmountRaw: "10000000",
        reconciliationStatus: "reconciled",
      }),
    );

    // 2. Failed on-chain tx rejected and never writes platformFeeLedger
    vi.clearAllMocks();
    mockGetBalance.mockReset();
    mockGetAccountInfo.mockReset();
    mockFindFirstTrade.mockResolvedValueOnce(baseTradeRecord);
    mockGetTransaction.mockResolvedValueOnce({
      ...buyTx,
      meta: { ...buyTx.meta, err: { InstructionError: [0, "Custom"] } },
    });
    const failedRes = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "tr_dbc_1",
      txSignature: "6".repeat(64),
    });
    expect(failedRes.ok).toBe(false);
    expect(mockInsertValues).not.toHaveBeenCalled();

    // 3. Duplicate confirmation & replay recovery (confirmed trade missing ledger row)
    vi.clearAllMocks();
    mockGetBalance.mockReset();
    mockGetAccountInfo.mockReset();
    mockFindFirstTrade.mockResolvedValueOnce({
      ...baseTradeRecord,
      executionStatus: "confirmed",
      confirmationStatus: "confirmed",
      reconciliationStatus: "reconciled",
      txSignature: "5".repeat(64),
      onChainFeeDelta: "10000000",
      confirmedAt: new Date(),
    });
    mockFindFirstLedger.mockResolvedValueOnce(null);
    mockFindFirstActivity.mockResolvedValueOnce({ id: "activity_trade_tr_dbc_1" });
    const replayRes = await confirmAndReconcileSolanaTrade("user_1", {
      tradeId: "tr_dbc_1",
      txSignature: "5".repeat(64),
    });
    expect(replayRes.ok).toBe(true);
    expect(mockInsertValues).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        venue: "meteora_dbc",
        productCategory: "trench",
        eventName: "MeteoraDbcPlatformFee",
      }),
    );
  });
});
