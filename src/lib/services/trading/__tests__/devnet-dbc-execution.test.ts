import { NextRequest } from "next/server";
import { PublicKey, SystemProgram, VersionedTransaction } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const USER_WALLET = "Vote111111111111111111111111111111111111111";
const TOKEN_MINT = "3hqLW9kGepaWLxaYw3BaF38TDFKdxG1kfYqeygweuwvi";
const POOL_ADDR = "9nD9SrQtAio1HsiBRJDSKjR7AYpuBB1VGYG5k6ghVdMY";
const DEVNET_CONFIG = "7sNn4Xd8SFxEEKkKPwqg64udEqNHKLw5gA4WBfBb2yfa";
const WRONG_CONFIG = "hkseGcdsG1XwkYrgYcfYPfHcm7Bt5K5PmSMm1PtgpHQ";
const WSOL_MINT = "So11111111111111111111111111111111111111112";

const {
  mockGetSession,
  mockRequireTradingCapability,
  mockRequireOwnedWallet,
  mockCheckTradeRateLimit,
  mockGetPublicLaunchTokenProfile,
  mockListDevnetLaunchedTokens,
  mockFindFirstTrade,
  mockFindFirstActivity,
  mockInsertValues,
  mockUpdateSet,
  mockSwapQuote,
  mockGetPoolByBaseMint,
  mockGetPoolAndConfig,
  mockGetBalance,
  mockGetAccountInfo,
  mockGetTokenAccountBalance,
  mockGetLatestBlockhash,
  mockSimulateTransaction,
  mockGetTransaction,
} = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockRequireTradingCapability: vi.fn(),
  mockRequireOwnedWallet: vi.fn(),
  mockCheckTradeRateLimit: vi.fn(),
  mockGetPublicLaunchTokenProfile: vi.fn(),
  mockListDevnetLaunchedTokens: vi.fn(),
  mockFindFirstTrade: vi.fn(),
  mockFindFirstActivity: vi.fn(),
  mockInsertValues: vi.fn(),
  mockUpdateSet: vi.fn(),
  mockSwapQuote: vi.fn(),
  mockGetPoolByBaseMint: vi.fn(),
  mockGetPoolAndConfig: vi.fn(),
  mockGetBalance: vi.fn(),
  mockGetAccountInfo: vi.fn(),
  mockGetTokenAccountBalance: vi.fn(),
  mockGetLatestBlockhash: vi.fn(),
  mockSimulateTransaction: vi.fn(),
  mockGetTransaction: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({
  getServerSession: mockGetSession,
}));

vi.mock("@/lib/auth/authorization", () => ({
  requireTradingCapability: mockRequireTradingCapability,
  requireNotSuspended: mockRequireTradingCapability,
}));

vi.mock("@/lib/wallet/service", () => ({
  requireOwnedWallet: mockRequireOwnedWallet,
}));

vi.mock("@/lib/services/trading/rate-limit", () => ({
  checkTradeRateLimit: mockCheckTradeRateLimit,
  resetTradeRateLimitsForTests: vi.fn(),
}));

vi.mock("@/lib/services/launchpad/discovery", () => ({
  getPublicLaunchTokenProfile: mockGetPublicLaunchTokenProfile,
}));

vi.mock("@/lib/services/launchpad/devnet-dbc-terminal", () => ({
  listDevnetLaunchedTokens: mockListDevnetLaunchedTokens,
  getDevnetDbcPoolSnapshot: vi.fn(async () => null),
}));

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    query: {
      marketAsset: { findFirst: vi.fn(async () => null) },
      solanaTradeExecution: { findFirst: mockFindFirstTrade },
      platformFeeLedger: { findFirst: vi.fn(async () => null) },
      platformActivity: { findFirst: mockFindFirstActivity },
    },
    insert: (table: unknown) => ({
      values: (vals: unknown) => {
        const res = mockInsertValues(table, vals);
        if (res instanceof Promise) return res;
        return { onConflictDoNothing: vi.fn().mockResolvedValue([]) };
      },
    }),
    update: () => ({
      set: (vals: unknown) => {
        mockUpdateSet(vals);
        return {
          where: () => ({
            returning: async () => [
              {
                id: "tr_devnet_1",
                userId: "user_devnet_1",
                network: "solana-devnet",
                venue: "meteora_dbc",
                userWallet: USER_WALLET,
                tokenMint: TOKEN_MINT,
                direction: "buy",
                inputMint: WSOL_MINT,
                outputMint: TOKEN_MINT,
                inputAmount: "100000000",
                outputAmount: "4500000000000",
                grossSolAmount: "100000000",
                hafnirFeeBps: 100,
                hafnirFeeAmount: "1000000",
                feeAsset: "SOL",
                feeRecipient: "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ",
                feeAccount: "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ",
                swapMode: "ExactIn",
                feeMint: WSOL_MINT,
                executionStatus: "confirmed",
                confirmationStatus: "confirmed",
                reconciliationStatus: "reconciled",
                onChainFeeDelta: (vals as { onChainFeeDelta?: string })?.onChainFeeDelta ?? "1000000",
                txSignature: (vals as { txSignature?: string })?.txSignature ?? "5".repeat(64),
                confirmedAt: new Date(),
              },
            ],
          }),
        };
      },
    }),
  }),
}));

vi.mock("@solana/web3.js", async () => {
  const actual = await vi.importActual<typeof import("@solana/web3.js")>(
    "@solana/web3.js",
  );
  return {
    ...actual,
    Connection: class MockConnection {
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
  getSolanaTradingRpcUrl,
  isSolanaTradingEnabled,
} from "../config";
import {
  prepareMeteoraDbcTrade,
  setDbcSdkBindingsForTests,
} from "../meteora-dbc-execution";
import { computeMessageSha256 } from "../jupiter-execution";
import {
  confirmAndReconcileSolanaTrade,
  markSolanaTradeFailed,
} from "../fee-reconciliation";
import {
  METEORA_DBC_POOL_CONFIG_SIZE,
  poolConfigAccountDiscriminator,
} from "@/lib/services/launchpad/meteora-dbc-config";
import { POST as postDevnetQuote } from "@/app/api/trade/devnet-dbc/quote/route";
import { POST as postDevnetPrepare } from "@/app/api/trade/devnet-dbc/prepare/route";
import { GET as getDevnetTokens } from "@/app/api/trade/devnet-dbc/tokens/route";

describe("P0 Shared Devnet DBC Trading Backend", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.SOLANA_TRADING_ENABLED;
    delete process.env.SOLANA_DEVNET_TRADING_ENABLED;
    process.env.SOLANA_RPC_URL = "https://mainnet.example-rpc.com";
    process.env.SOLANA_DEVNET_RPC_URL = "https://devnet.example-rpc.com";
    process.env.METEORA_DBC_CONFIG_DEVNET = DEVNET_CONFIG;
    process.env.HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT =
      "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ";
    process.env.HAFNIR_SOLANA_FEE_RECIPIENT =
      "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ";

    mockGetSession.mockResolvedValue({
      user: { id: "user_devnet_1", email: "devnet@example.com" },
    });
    mockRequireTradingCapability.mockResolvedValue({
      ok: true,
      capabilities: {
        userId: "user_devnet_1",
        accountStatus: "active",
        platformRole: "user",
        canTrade: true,
        canCreateTokens: true,
      },
    });
    mockRequireOwnedWallet.mockResolvedValue({ ok: true });
    mockCheckTradeRateLimit.mockResolvedValue({ allowed: true });
    mockGetPublicLaunchTokenProfile.mockResolvedValue({
      launch: {
        id: "launch_devnet_1",
        network: "solana-devnet",
        tokenMintAddress: TOKEN_MINT,
        poolAddress: POOL_ADDR,
      },
    });
    mockListDevnetLaunchedTokens.mockResolvedValue([
      {
        launchId: "launch_devnet_1",
        network: "solana-devnet",
        tokenMintAddress: TOKEN_MINT,
        poolAddress: POOL_ADDR,
      },
    ]);
    mockFindFirstTrade.mockResolvedValue(null);
    mockFindFirstActivity.mockResolvedValue(null);
    mockInsertValues.mockReset();
    mockUpdateSet.mockReset();
    mockGetTransaction.mockReset();

    mockGetBalance.mockResolvedValue(2_000_000_000); // 2 SOL
    mockGetAccountInfo.mockResolvedValue({ data: Buffer.alloc(165) });
    mockGetTokenAccountBalance.mockResolvedValue({
      value: { amount: "500000000000" },
    });
    mockGetLatestBlockhash.mockResolvedValue({
      blockhash: "11111111111111111111111111111111",
      lastValidBlockHeight: BigInt(1000),
    });
    mockSimulateTransaction.mockResolvedValue({ value: { err: null } });

    mockGetPoolByBaseMint.mockResolvedValue({
      publicKey: new PublicKey(POOL_ADDR),
    });
    mockGetPoolAndConfig.mockResolvedValue({
      pool: {
        poolState: {
          config: new PublicKey(DEVNET_CONFIG),
          sqrtPrice: { toString: () => "3006451726777632" },
          isMigrated: 0,
        },
      },
      config: {
        quoteMint: new PublicKey(WSOL_MINT),
      },
    });
    mockSwapQuote.mockReturnValue({
      actualInputAmount: { toString: () => "100000000" },
      outputAmount: { toString: () => "4500000000000" },
      minimumAmountOut: { toString: () => "4455000000000" },
      tradingFee: { toString: () => "1000000" },
      protocolFee: { toString: () => "250000" },
      referralFee: { toString: () => "0" },
      nextSqrtPrice: { toString: () => "3100000000000000" },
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
          private readonly val: string;
          constructor(v: string) {
            this.val = v;
          }
          toBase58() {
            return this.val;
          }
        },
      },
      BN: class {
        constructor(public readonly v: string | number) {}
      },
    });
  });

  it("enforces strict network isolation between Devnet and Mainnet RPC/flags", () => {
    expect(getSolanaTradingRpcUrl("solana-devnet")).toBe(
      "https://devnet.example-rpc.com",
    );
    expect(getSolanaTradingRpcUrl("solana")).toBe(
      "https://mainnet.example-rpc.com",
    );
    expect(isSolanaTradingEnabled("solana")).toBe(false);
    expect(isSolanaTradingEnabled("solana-devnet")).toBe(true);

    delete process.env.SOLANA_DEVNET_RPC_URL;
    expect(getSolanaTradingRpcUrl("solana-devnet")).toBe(
      "https://api.devnet.solana.com",
    );
  });

  it("returns 401 for unauthenticated Devnet quote and prepare requests", async () => {
    mockGetSession.mockResolvedValue(null);

    const qRes = await postDevnetQuote(
      new NextRequest("http://localhost:3006/api/trade/devnet-dbc/quote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mintAddress: TOKEN_MINT,
          direction: "buy",
          amountInRaw: "100000000",
        }),
      }),
    );
    expect(qRes.status).toBe(401);

    const pRes = await postDevnetPrepare(
      new NextRequest("http://localhost:3006/api/trade/devnet-dbc/prepare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          payerAddress: USER_WALLET,
          mintAddress: TOKEN_MINT,
          direction: "buy",
          amountInRaw: "100000000",
        }),
      }),
    );
    expect(pRes.status).toBe(401);
  });

  it("returns 403 when user lacks trading capability or wallet ownership", async () => {
    mockRequireTradingCapability.mockResolvedValueOnce({
      ok: false,
      status: 403,
      code: "TRADING_DISABLED",
      error: "Forbidden: Trading is disabled for this account.",
    });

    const capRes = await postDevnetQuote(
      new NextRequest("http://localhost:3006/api/trade/devnet-dbc/quote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mintAddress: TOKEN_MINT,
          direction: "buy",
          amountInRaw: "100000000",
        }),
      }),
    );
    expect(capRes.status).toBe(403);

    mockRequireOwnedWallet.mockResolvedValueOnce({
      ok: false,
      error: "Forbidden: Wallet does not belong to authenticated user.",
    });

    const ownRes = await postDevnetPrepare(
      new NextRequest("http://localhost:3006/api/trade/devnet-dbc/prepare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          payerAddress: USER_WALLET,
          mintAddress: TOKEN_MINT,
          direction: "buy",
          amountInRaw: "100000000",
        }),
      }),
    );
    expect(ownRes.status).toBe(403);
  });

  it("enforces rate limiting on Devnet quote and prepare endpoints", async () => {
    mockCheckTradeRateLimit.mockResolvedValueOnce({
      allowed: false,
      retryAfterSec: 12,
    });

    const res = await postDevnetPrepare(
      new NextRequest("http://localhost:3006/api/trade/devnet-dbc/prepare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          payerAddress: USER_WALLET,
          mintAddress: TOKEN_MINT,
          direction: "buy",
          amountInRaw: "100000000",
        }),
      }),
    );
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("12");
  });

  it("rejects Devnet buy on insufficient SOL and Devnet sell on insufficient SPL tokens or rent", async () => {
    mockGetBalance.mockResolvedValueOnce(50_000_000); // 0.05 SOL < 0.1 SOL + fees/rent
    const buyFail = await prepareMeteoraDbcTrade("user_devnet_1", {
      network: "solana-devnet",
      tokenMint: TOKEN_MINT,
      direction: "buy",
      amountBaseUnits: "100000000",
      slippageBps: 100,
      userWallet: USER_WALLET,
      priority: "fast",
      idempotencyKey: "devnet_buy_low_sol",
    });
    expect(buyFail.ok).toBe(false);
    if (!buyFail.ok) expect(buyFail.error).toMatch(/Insufficient SOL/i);

    mockGetTokenAccountBalance.mockResolvedValueOnce({
      value: { amount: "100" },
    });
    const sellTokenFail = await prepareMeteoraDbcTrade("user_devnet_1", {
      network: "solana-devnet",
      tokenMint: TOKEN_MINT,
      direction: "sell",
      amountBaseUnits: "5000",
      slippageBps: 100,
      userWallet: USER_WALLET,
      priority: "fast",
      idempotencyKey: "devnet_sell_low_tok",
    });
    expect(sellTokenFail.ok).toBe(false);
    if (!sellTokenFail.ok) {
      expect(sellTokenFail.error).toMatch(/Insufficient token balance/i);
    }

    mockGetAccountInfo.mockResolvedValueOnce(null); // WSOL ATA does not exist
    mockGetBalance.mockResolvedValueOnce(500_000); // < 2,039,280 WSOL rent + tx fee
    const sellRentFail = await prepareMeteoraDbcTrade("user_devnet_1", {
      network: "solana-devnet",
      tokenMint: TOKEN_MINT,
      direction: "sell",
      amountBaseUnits: "5000",
      slippageBps: 100,
      userWallet: USER_WALLET,
      priority: "fast",
      idempotencyKey: "devnet_sell_low_rent",
    });
    expect(sellRentFail.ok).toBe(false);
    if (!sellRentFail.ok) {
      expect(sellRentFail.error).toMatch(/WSOL account rent/i);
    }
  });

  it("fails closed with HTTP 400 when Devnet simulation fails and never returns a signable transaction", async () => {
    mockSimulateTransaction.mockResolvedValueOnce({
      value: { err: { InstructionError: [2, { Custom: 6001 }] } },
    });

    const res = await postDevnetPrepare(
      new NextRequest("http://localhost:3006/api/trade/devnet-dbc/prepare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          payerAddress: USER_WALLET,
          mintAddress: TOKEN_MINT,
          direction: "buy",
          amountInRaw: "100000000",
        }),
      }),
    );
    expect(res.status).toBe(400);
    const json = (await res.json()) as {
      error?: string;
      transactionBase64?: string;
      serializedTransaction?: string;
    };
    expect(json.error).toMatch(/simulation failed/i);
    expect(json.transactionBase64).toBeUndefined();
    expect(json.serializedTransaction).toBeUndefined();
  });

  it("rejects mismatched Devnet PoolConfig when METEORA_DBC_CONFIG_DEVNET is configured", async () => {
    mockGetPoolAndConfig.mockResolvedValueOnce({
      pool: {
        poolState: {
          config: new PublicKey(WRONG_CONFIG),
          sqrtPrice: { toString: () => "3006451726777632" },
          isMigrated: 0,
        },
      },
      config: { quoteMint: new PublicKey(WSOL_MINT) },
    });

    const res = await prepareMeteoraDbcTrade("user_devnet_1", {
      network: "solana-devnet",
      tokenMint: TOKEN_MINT,
      direction: "buy",
      amountBaseUnits: "100000000",
      slippageBps: 100,
      userWallet: USER_WALLET,
      priority: "fast",
      idempotencyKey: "devnet_wrong_cfg",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toMatch(/does not match configured HAFNIR Devnet PoolConfig/i);
    }
  });

  it("prepares valid Devnet buy/sell without extra 1% platform fee transfer or DB persistence", async () => {
    const res = await postDevnetPrepare(
      new NextRequest("http://localhost:3006/api/trade/devnet-dbc/prepare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          payerAddress: USER_WALLET,
          mintAddress: TOKEN_MINT,
          direction: "buy",
          amountInRaw: "100000000",
        }),
      }),
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      network: string;
      transactionBase64: string;
      quote: {
        tradingFeeRaw: string;
        protocolFeeRaw: string;
        dbcTotalFeeBps: number;
        dbcHafnirFeeBps: number;
        dbcMeteoraFeeBps: number;
        additionalPlatformFeeBps: number;
      };
      simulation: { ok: boolean };
    };
    expect(json.network).toBe("solana-devnet");
    expect(json.simulation.ok).toBe(true);
    expect(json.quote.tradingFeeRaw).toBe("1000000");
    expect(json.quote.protocolFeeRaw).toBe("250000");
    expect(json.quote.dbcTotalFeeBps).toBe(125);
    expect(json.quote.dbcHafnirFeeBps).toBe(100);
    expect(json.quote.dbcMeteoraFeeBps).toBe(25);
    expect(json.quote.additionalPlatformFeeBps).toBe(0);

    const vtx = VersionedTransaction.deserialize(
      Buffer.from(json.transactionBase64, "base64"),
    );
    const keys = vtx.message.staticAccountKeys.map((k) => k.toBase58());
    // Must NOT include an extra transfer to HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT
    expect(keys).not.toContain("4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ");
    expect(mockInsertValues).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        network: "solana-devnet",
        venue: "meteora_dbc",
        executionStatus: "prepared",
        confirmationStatus: "unconfirmed",
        reconciliationStatus: "pending",
      }),
    );

    // Verify Devnet SELL also targets 125 bps with no extra 1% transfer
    mockSwapQuote.mockReturnValueOnce({
      actualInputAmount: { toString: () => "500000000000" },
      outputAmount: { toString: () => "98750000" },
      minimumAmountOut: { toString: () => "97762500" },
      tradingFee: { toString: () => "1000000" },
      protocolFee: { toString: () => "250000" },
      referralFee: { toString: () => "0" },
      nextSqrtPrice: { toString: () => "3006451726777632" },
    });
    const sellRes = await postDevnetPrepare(
      new NextRequest("http://localhost:3006/api/trade/devnet-dbc/prepare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          payerAddress: USER_WALLET,
          mintAddress: TOKEN_MINT,
          direction: "sell",
          amountInRaw: "500000000000",
        }),
      }),
    );
    expect(sellRes.status).toBe(200);
    const sellJson = (await sellRes.json()) as {
      transactionBase64: string;
      quote: {
        dbcTotalFeeBps: number;
        dbcHafnirFeeBps: number;
        dbcMeteoraFeeBps: number;
        additionalPlatformFeeBps: number;
      };
    };
    expect(sellJson.quote.dbcTotalFeeBps).toBe(125);
    expect(sellJson.quote.dbcHafnirFeeBps).toBe(100);
    expect(sellJson.quote.dbcMeteoraFeeBps).toBe(25);
    expect(sellJson.quote.additionalPlatformFeeBps).toBe(0);
    const sellVtx = VersionedTransaction.deserialize(
      Buffer.from(sellJson.transactionBase64, "base64"),
    );
    expect(
      sellVtx.message.staticAccountKeys.map((k) => k.toBase58()),
    ).not.toContain("4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ");
  });

  it("preserves Mainnet regression protection and public Devnet discovery", async () => {
    // Mainnet trading remains disabled by default
    const mainnetRes = await prepareMeteoraDbcTrade("user_devnet_1", {
      network: "solana",
      tokenMint: TOKEN_MINT,
      direction: "buy",
      amountBaseUnits: "100000000",
      slippageBps: 100,
      userWallet: USER_WALLET,
      priority: "fast",
      idempotencyKey: "mainnet_disabled_chk",
    });
    expect(mainnetRes.ok).toBe(false);
    if (!mainnetRes.ok) {
      expect(mainnetRes.error).toMatch(/SOLANA_TRADING_ENABLED/i);
    }

    // Public Devnet discovery remains accessible without session
    mockGetSession.mockResolvedValueOnce(null);
    const tokensRes = await getDevnetTokens(
      new NextRequest("http://localhost:3006/api/trade/devnet-dbc/tokens"),
    );
    expect(tokensRes.status).toBe(200);
    void SystemProgram;
  });

  describe("P1 Devnet Persistence, Confirmation, Failure & PoolConfig Reconciliation", () => {
    function makeDevnetDbcBuyTx(params: {
      cliffFeeNumerator?: bigint;
      signer?: string;
      err?: unknown;
    }) {
      const signer = params.signer ?? USER_WALLET;
      const dbcProg = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
      const accountKeys = [
        new PublicKey(signer),
        new PublicKey(DEVNET_CONFIG),
        new PublicKey(POOL_ADDR),
        new PublicKey(dbcProg),
        new PublicKey(TOKEN_MINT),
      ];
      return {
        blockTime: Math.floor(Date.now() / 1000) - 5,
        meta: {
          err: params.err ?? null,
          fee: 5_000,
          preBalances: [2_000_000_000, 0, 0, 0, 0],
          postBalances: [1_899_995_000, 0, 0, 0, 0], // 100_000_000 spent + 5_000 gas
          preTokenBalances: [
            {
              accountIndex: 1,
              mint: TOKEN_MINT,
              owner: signer,
              uiTokenAmount: { amount: "0", decimals: 9 },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 1,
              mint: TOKEN_MINT,
              owner: signer,
              uiTokenAmount: { amount: "4500000000000", decimals: 9 },
            },
          ],
        },
        transaction: {
          message: {
            header: { numRequiredSignatures: 1 },
            getAccountKeys: () => ({
              length: accountKeys.length,
              get: (i: number) => accountKeys[i],
            }),
            isAccountSigner: (i: number) => i === 0,
            serialize: () => Buffer.from("mock_devnet_message"),
            compiledInstructions: [
              {
                programIdIndex: 3,
                accountKeyIndexes: [0, 1, 2],
              },
            ],
          },
        },
      };
    }

    function makePoolConfigData(cliffFeeNumerator: bigint): Buffer {
      const buf = Buffer.alloc(METEORA_DBC_POOL_CONFIG_SIZE);
      poolConfigAccountDiscriminator().copy(buf, 0, 0, 8);
      buf.writeBigUInt64LE(cliffFeeNumerator, 104);
      return buf;
    }

    const preparedDevnetTrade = {
      id: "tr_devnet_1",
      userId: "user_devnet_1",
      idempotencyKey: "user_devnet_1:solana-devnet:Vote111111111111111111111111111111111111111:key_1",
      txSignature: null,
      network: "solana-devnet",
      productCategory: "trench",
      venue: "meteora_dbc",
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      direction: "buy",
      inputMint: WSOL_MINT,
      outputMint: TOKEN_MINT,
      inputAmount: "100000000",
      outputAmount: "4500000000000",
      grossSolAmount: "100000000",
      hafnirFeeBps: 100,
      hafnirFeeAmount: "1000000",
      feeAsset: "SOL",
      feeRecipient: "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ",
      feeAccount: "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ",
      swapMode: "ExactIn",
      feeMint: WSOL_MINT,
      preparedMessageHash: computeMessageSha256(
        Buffer.from("mock_devnet_message"),
      ),
      slippageBps: 100,
      priceImpactPct: "0.5",
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      onChainFeeDelta: null,
      createdAt: new Date(Date.now() - 5_000),
    };

    it("fails closed if Devnet trade persistence throws and blocks duplicate idempotency keys", async () => {
      mockInsertValues.mockImplementationOnce(() => {
        throw new Error("DB write error");
      });

      const failRes = await prepareMeteoraDbcTrade("user_devnet_1", {
        network: "solana-devnet",
        tokenMint: TOKEN_MINT,
        direction: "buy",
        amountBaseUnits: "100000000",
        slippageBps: 100,
        userWallet: USER_WALLET,
        priority: "fast",
        idempotencyKey: "db_fail_key",
      });
      expect(failRes.ok).toBe(false);
      if (!failRes.ok) {
        expect(failRes.error).toMatch(/Failed to persist/i);
      }

      mockFindFirstTrade.mockResolvedValueOnce({
        id: "tr_existing",
        executionStatus: "prepared",
      });
      const dupRes = await prepareMeteoraDbcTrade("user_devnet_1", {
        network: "solana-devnet",
        tokenMint: TOKEN_MINT,
        direction: "buy",
        amountBaseUnits: "100000000",
        slippageBps: 100,
        userWallet: USER_WALLET,
        priority: "fast",
        idempotencyKey: "dup_key",
      });
      expect(dupRes.ok).toBe(false);
      if (!dupRes.ok) {
        expect(dupRes.error).toMatch(/Duplicate trade submission blocked/i);
      }
    });

    it("confirms Devnet trade, verifies actual 100 bps legacy PoolConfig vs 125 bps PoolConfig, and skips Mainnet platformFeeLedger", async () => {
      // 1. Legacy 100 bps Devnet PoolConfig -> records 80 bps partner fee (800_000 on 0.1 SOL), NOT 125 bps
      mockFindFirstTrade.mockResolvedValueOnce(preparedDevnetTrade);
      mockGetTransaction.mockResolvedValueOnce(makeDevnetDbcBuyTx({}));
      mockGetAccountInfo.mockResolvedValueOnce({
        data: makePoolConfigData(BigInt("10000000")),
      });

      const legacyRes = await confirmAndReconcileSolanaTrade("user_devnet_1", {
        network: "solana-devnet",
        tradeId: "tr_devnet_1",
        txSignature: "5".repeat(64),
      });
      expect(legacyRes).toEqual({ ok: true, data: expect.anything() });
      expect(mockUpdateSet).toHaveBeenCalledWith(
        expect.objectContaining({
          executionStatus: "confirmed",
          reconciliationStatus: "reconciled",
          onChainFeeDelta: "800000",
        }),
      );
      // Only platformActivity is inserted, NOT platformFeeLedger
      expect(mockInsertValues).toHaveBeenCalledTimes(1);
      expect(mockInsertValues).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          eventType: "solana_swap_confirmed",
          metadata: expect.stringContaining('"dbcTotalFeeBps":100'),
        }),
      );

      // 2. Target 125 bps PoolConfig -> records 100 bps partner fee (1_000_000 on 0.1 SOL)
      vi.clearAllMocks();
      mockFindFirstTrade.mockResolvedValueOnce(preparedDevnetTrade);
      mockGetTransaction.mockResolvedValueOnce(makeDevnetDbcBuyTx({}));
      mockGetAccountInfo.mockResolvedValueOnce({
        data: makePoolConfigData(BigInt("12500000")),
      });

      const targetRes = await confirmAndReconcileSolanaTrade("user_devnet_1", {
        network: "solana-devnet",
        tradeId: "tr_devnet_1",
        txSignature: "6".repeat(64),
      });
      expect(targetRes.ok).toBe(true);
      expect(mockUpdateSet).toHaveBeenCalledWith(
        expect.objectContaining({
          onChainFeeDelta: "1000000",
        }),
      );
    });

    it("rejects cross-user confirmation, Mainnet/Devnet mismatch, pending tx, RPC errors, and duplicate replays", async () => {
      // Cross-user
      mockFindFirstTrade.mockResolvedValueOnce(preparedDevnetTrade);
      const crossUser = await confirmAndReconcileSolanaTrade("other_user", {
        network: "solana-devnet",
        tradeId: "tr_devnet_1",
        txSignature: "5".repeat(64),
      });
      expect(crossUser.ok).toBe(false);
      if (!crossUser.ok) expect(crossUser.error).toMatch(/Forbidden/i);

      // Network mismatch
      mockFindFirstTrade.mockResolvedValueOnce(preparedDevnetTrade);
      const netMismatch = await confirmAndReconcileSolanaTrade("user_devnet_1", {
        network: "solana",
        tradeId: "tr_devnet_1",
        txSignature: "5".repeat(64),
      });
      expect(netMismatch.ok).toBe(false);
      if (!netMismatch.ok) expect(netMismatch.error).toMatch(/Network mismatch/i);

      // Pending tx (getTransaction returns null) -> retryable
      mockFindFirstTrade.mockResolvedValueOnce(preparedDevnetTrade);
      mockGetTransaction.mockResolvedValueOnce(null);
      const pending = await confirmAndReconcileSolanaTrade("user_devnet_1", {
        network: "solana-devnet",
        tradeId: "tr_devnet_1",
        txSignature: "5".repeat(64),
      });
      expect(pending).toMatchObject({ ok: false, retryable: true });

      // RPC unavailable -> retryable
      mockFindFirstTrade.mockResolvedValueOnce(preparedDevnetTrade);
      mockGetTransaction.mockRejectedValueOnce(new Error("429 Too Many Requests"));
      const rpcErr = await confirmAndReconcileSolanaTrade("user_devnet_1", {
        network: "solana-devnet",
        tradeId: "tr_devnet_1",
        txSignature: "5".repeat(64),
      });
      expect(rpcErr).toMatchObject({ ok: false, retryable: true });

      // Duplicate confirmation replay -> idempotent ok without duplicate writes
      vi.clearAllMocks();
      mockFindFirstTrade.mockResolvedValueOnce({
        ...preparedDevnetTrade,
        executionStatus: "confirmed",
        confirmationStatus: "confirmed",
        reconciliationStatus: "reconciled",
        txSignature: "5".repeat(64),
      });
      mockFindFirstActivity.mockResolvedValueOnce({ id: "activity_trade_tr_devnet_1" });
      const replay = await confirmAndReconcileSolanaTrade("user_devnet_1", {
        network: "solana-devnet",
        tradeId: "tr_devnet_1",
        txSignature: "5".repeat(64),
      });
      expect(replay.ok).toBe(true);
      expect(mockInsertValues).not.toHaveBeenCalled();
    });

    it("handles Devnet failure lifecycle: wallet rejection, pending preservation, duplicate failure, and confirmed protection", async () => {
      // 1. Wallet rejection (no txSignature) -> marks failed
      mockFindFirstTrade.mockResolvedValueOnce(preparedDevnetTrade);
      const rejectRes = await markSolanaTradeFailed("user_devnet_1", {
        network: "solana-devnet",
        tradeId: "tr_devnet_1",
        reason: "User rejected the request.",
      });
      expect(rejectRes).toEqual({ ok: true });
      expect(mockUpdateSet).toHaveBeenCalledWith(
        expect.objectContaining({ executionStatus: "failed" }),
      );

      // 2. Pending tx (txSignature present, getTransaction returns null) -> retryable, NOT marked failed
      vi.clearAllMocks();
      mockFindFirstTrade.mockResolvedValueOnce(preparedDevnetTrade);
      mockGetTransaction.mockResolvedValueOnce(null);
      const pendingFail = await markSolanaTradeFailed("user_devnet_1", {
        network: "solana-devnet",
        tradeId: "tr_devnet_1",
        txSignature: "5".repeat(64),
        reason: "Confirmation timeout",
      });
      expect(pendingFail).toMatchObject({ ok: false, retryable: true });
      expect(mockUpdateSet).not.toHaveBeenCalled();

      // 3. Failure after successful confirmation -> rejected
      mockFindFirstTrade.mockResolvedValueOnce({
        ...preparedDevnetTrade,
        executionStatus: "confirmed",
      });
      const afterConfirm = await markSolanaTradeFailed("user_devnet_1", {
        network: "solana-devnet",
        tradeId: "tr_devnet_1",
        reason: "Late error",
      });
      expect(afterConfirm.ok).toBe(false);

      // 4. Duplicate failure request -> idempotent ok
      mockFindFirstTrade.mockResolvedValueOnce({
        ...preparedDevnetTrade,
        executionStatus: "failed",
      });
      const dupFail = await markSolanaTradeFailed("user_devnet_1", {
        network: "solana-devnet",
        tradeId: "tr_devnet_1",
        reason: "Duplicate fail",
      });
      expect(dupFail).toEqual({ ok: true });
    });
  });
});
