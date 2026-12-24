import { createHash } from "node:crypto";
import { PublicKey, VersionedTransaction } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  findMeteoraDammV2Addresses,
  METEORA_DAMM_V2_MAX_SQRT_PRICE,
  METEORA_DAMM_V2_MIN_SQRT_PRICE,
  METEORA_DAMM_V2_PROGRAM_ID,
  METEORA_DBC_PROGRAM_ID,
  SPL_TOKEN_PROGRAM_ID,
} from "@/lib/services/launchpad/solana-instructions";
import { computeMessageSha256 } from "../jupiter-execution";

const USER_WALLET = "Vote111111111111111111111111111111111111111";
const TOKEN_MINT = "3hqLW9kGepaWLxaYw3BaF38TDFKdxG1kfYqeygweuwvi";
const WSOL_MINT = "So11111111111111111111111111111111111111112";
const DBC_POOL = "9nD9SrQtAio1HsiBRJDSKjR7AYpuBB1VGYG5k6ghVdMY";

const {
  mockLaunchFindFirst,
  mockSelectRows,
  mockUpdateSet,
  mockUpdateWhere,
  mockFindFirstTrade,
  mockFindFirstActivity,
  mockInsertValues,
  mockRequireTradingCapability,
  mockRequireOwnedWallet,
  mockCheckDistributedRateLimit,
  mockUpsertMarketPool,
  mockGetAccountInfo,
  mockGetMultipleAccountsInfo,
  mockGetBalance,
  mockGetTokenAccountBalance,
  mockGetLatestBlockhash,
  mockSimulateTransaction,
  mockGetTransaction,
  mockDecodeVirtualPool,
} = vi.hoisted(() => ({
  mockLaunchFindFirst: vi.fn(),
  mockSelectRows: vi.fn(),
  mockUpdateSet: vi.fn(),
  mockUpdateWhere: vi.fn(),
  mockFindFirstTrade: vi.fn(),
  mockFindFirstActivity: vi.fn(),
  mockInsertValues: vi.fn(),
  mockRequireTradingCapability: vi.fn(),
  mockRequireOwnedWallet: vi.fn(),
  mockCheckDistributedRateLimit: vi.fn(),
  mockUpsertMarketPool: vi.fn(),
  mockGetAccountInfo: vi.fn(),
  mockGetMultipleAccountsInfo: vi.fn(),
  mockGetBalance: vi.fn(),
  mockGetTokenAccountBalance: vi.fn(),
  mockGetLatestBlockhash: vi.fn(),
  mockSimulateTransaction: vi.fn(),
  mockGetTransaction: vi.fn(),
  mockDecodeVirtualPool: vi.fn(),
}));

vi.mock("@/lib/auth/authorization", () => ({
  requireTradingCapability: mockRequireTradingCapability,
  requireNotSuspended: mockRequireTradingCapability,
}));

vi.mock("@/lib/wallet/service", () => ({
  requireOwnedWallet: mockRequireOwnedWallet,
}));

vi.mock("@/lib/services/rate-limit/distributed", () => ({
  checkDistributedRateLimit: mockCheckDistributedRateLimit,
  resetDistributedRateLimitsForTests: vi.fn(),
}));

vi.mock("@/lib/services/market-catalog", () => ({
  upsertMarketAsset: vi.fn(),
  upsertMarketPool: mockUpsertMarketPool,
}));

vi.mock("@meteora-ag/dynamic-bonding-curve-sdk", () => ({
  DynamicBondingCurveClient: class {
    program = {
      coder: {
        accounts: {
          decode: mockDecodeVirtualPool,
        },
      },
    };
  },
}));

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          limit: mockSelectRows,
          orderBy: () => ({
            limit: mockSelectRows,
          }),
        }),
      }),
    }),
    query: {
      nativeTokenLaunch: { findFirst: mockLaunchFindFirst },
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
          where: (w: unknown) => {
            mockUpdateWhere(w);
            return {
              returning: async () => [
                {
                  id: "tr_damm_1",
                  userId: "user_devnet_1",
                  network: "solana-devnet",
                  venue: "meteora_damm_v2",
                  userWallet: USER_WALLET,
                  tokenMint: TOKEN_MINT,
                  direction: "buy",
                  inputMint: WSOL_MINT,
                  outputMint: TOKEN_MINT,
                  inputAmount: "100000000",
                  outputAmount: "1990000000000",
                  grossSolAmount: "100000000",
                  hafnirFeeBps: 0,
                  hafnirFeeAmount: "0",
                  feeAsset: "SOL",
                  feeRecipient: "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ",
                  feeAccount: "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ",
                  swapMode: "ExactIn",
                  feeMint: WSOL_MINT,
                  executionStatus: "confirmed",
                  confirmationStatus: "confirmed",
                  reconciliationStatus: "reconciled",
                  onChainFeeDelta: "0",
                  txSignature: "7".repeat(64),
                  confirmedAt: new Date(),
                },
              ],
            };
          },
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
      getAccountInfo = mockGetAccountInfo;
      getMultipleAccountsInfo = mockGetMultipleAccountsInfo;
      getBalance = mockGetBalance;
      getTokenAccountBalance = mockGetTokenAccountBalance;
      getLatestBlockhash = mockGetLatestBlockhash;
      simulateTransaction = mockSimulateTransaction;
      getTransaction = mockGetTransaction;
    },
  };
});

import { syncHafnirDbcGraduationsBatch } from "@/lib/services/launchpad/launch-service";
import {
  fetchSolanaTradeQuote,
  prepareSolanaTrade,
  resolveSolanaExecutionRoute,
} from "../index";
import {
  computeDammV2ClmmSwapQuote,
  fetchMeteoraDammV2PoolContext,
  METEORA_DAMM_V2_POOL_ACCOUNT_MIN_SIZE,
} from "../meteora-damm-v2-execution";
import { confirmAndReconcileSolanaTrade } from "../fee-reconciliation";

function writeU128LE(buf: Buffer, val: bigint, offset: number): void {
  let x = val;
  const mask = BigInt(0xff);
  const shift = BigInt(8);
  for (let i = 0; i < 16; i += 1) {
    buf[offset + i] = Number(x & mask);
    x >>= shift;
  }
}

async function makeDammV2PoolBuffer(params?: {
  cliffFeeNumerator?: bigint;
  liquidity?: bigint;
  sqrtMinPrice?: bigint;
  sqrtMaxPrice?: bigint;
  sqrtPrice?: bigint;
  tokenAMint?: string;
  tokenBMint?: string;
}): Promise<Buffer> {
  const addrs = await findMeteoraDammV2Addresses({
    tokenAMint: new PublicKey(params?.tokenAMint ?? TOKEN_MINT),
    tokenBMint: new PublicKey(params?.tokenBMint ?? WSOL_MINT),
  });
  const buf = Buffer.alloc(METEORA_DAMM_V2_POOL_ACCOUNT_MIN_SIZE);
  createHash("sha256")
    .update("account:Pool")
    .digest()
    .subarray(0, 8)
    .copy(buf, 0, 0, 8);
  buf.writeBigUInt64LE(
    params?.cliffFeeNumerator ?? BigInt("2500000"), // 25 bps
    8,
  );
  Buffer.from(
    new PublicKey(params?.tokenAMint ?? TOKEN_MINT).toBytes(),
  ).copy(buf, 168, 0, 32);
  Buffer.from(
    new PublicKey(params?.tokenBMint ?? WSOL_MINT).toBytes(),
  ).copy(buf, 200, 0, 32);
  Buffer.from(addrs.tokenAVault.toBytes()).copy(buf, 232, 0, 32);
  Buffer.from(addrs.tokenBVault.toBytes()).copy(buf, 264, 0, 32);
  writeU128LE(
    buf,
    params?.liquidity ?? BigInt("3206881651005116541896085947590635"),
    360,
  );
  writeU128LE(
    buf,
    params?.sqrtMinPrice ?? METEORA_DAMM_V2_MIN_SQRT_PRICE,
    424,
  );
  writeU128LE(
    buf,
    params?.sqrtMaxPrice ?? METEORA_DAMM_V2_MAX_SQRT_PRICE,
    440,
  );
  writeU128LE(buf, params?.sqrtPrice ?? BigInt("12025805833348501"), 456);
  return buf;
}

describe("P2 Devnet Graduation Synchronization & Meteora DAMM v2 Trading", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SOLANA_DEVNET_RPC_URL = "https://devnet.example-rpc.com";
    process.env.HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT =
      "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ";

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
    mockCheckDistributedRateLimit.mockResolvedValue({ allowed: true });
    mockLaunchFindFirst.mockResolvedValue({ graduated: true });
    mockFindFirstTrade.mockResolvedValue(null);
    mockFindFirstActivity.mockResolvedValue(null);
    mockGetBalance.mockResolvedValue(2_000_000_000);
    mockGetLatestBlockhash.mockResolvedValue({
      blockhash: "11111111111111111111111111111111",
      lastValidBlockHeight: BigInt(1000),
    });
    mockSimulateTransaction.mockResolvedValue({ value: { err: null } });

    mockGetAccountInfo.mockImplementation(async (pk: PublicKey) => {
      const addrs = await findMeteoraDammV2Addresses({
        tokenAMint: new PublicKey(TOKEN_MINT),
        tokenBMint: new PublicKey(WSOL_MINT),
      });
      const addr = pk.toBase58();
      if (addr === addrs.pool.toBase58()) {
        return {
          owner: METEORA_DAMM_V2_PROGRAM_ID,
          data: await makeDammV2PoolBuffer(),
        };
      }
      if (
        addr === addrs.tokenAVault.toBase58() ||
        addr === addrs.tokenBVault.toBase58()
      ) {
        return { owner: SPL_TOKEN_PROGRAM_ID, data: Buffer.alloc(165) };
      }
      return null;
    });

    mockGetTokenAccountBalance.mockImplementation(async (pk: PublicKey) => {
      const addrs = await findMeteoraDammV2Addresses({
        tokenAMint: new PublicKey(TOKEN_MINT),
        tokenBMint: new PublicKey(WSOL_MINT),
      });
      const addr = pk.toBase58();
      if (addr === addrs.tokenAVault.toBase58()) {
        return { value: { amount: "200000000000000" } }; // 200k tokens
      }
      if (addr === addrs.tokenBVault.toBase58()) {
        return { value: { amount: "85000000000" } }; // 85 SOL
      }
      return { value: { amount: "5000000000000" } }; // user token balance
    });
  });

  it("detects Devnet DBC graduation on-chain, verifies DAMM v2 pool & vaults, and persists idempotently", async () => {
    const dammAddrs = await findMeteoraDammV2Addresses({
      tokenAMint: new PublicKey(TOKEN_MINT),
      tokenBMint: new PublicKey(WSOL_MINT),
    });

    // Candidate list, then syncSolanaBondingGraduation lookup
    mockSelectRows
      .mockResolvedValueOnce([
        {
          id: "launch_dev_1",
          network: "solana-devnet",
          launchPlatform: "hafnir",
          launchMechanism: "bonding_curve",
          launchStatus: "confirmed",
          graduated: false,
          tokenMintAddress: TOKEN_MINT,
          quoteMintAddress: WSOL_MINT,
          curveAddress: DBC_POOL,
          poolAddress: DBC_POOL,
        },
      ])
      .mockResolvedValueOnce([
        {
          id: "launch_dev_1",
          launchMechanism: "bonding_curve",
          graduated: false,
          graduatedPoolAddress: null,
          assetId: null,
        },
      ]);

    mockGetMultipleAccountsInfo
      .mockResolvedValueOnce([
        { owner: METEORA_DBC_PROGRAM_ID, data: Buffer.alloc(128) },
      ])
      .mockResolvedValueOnce([
        { owner: METEORA_DAMM_V2_PROGRAM_ID, data: Buffer.alloc(128) },
      ]);
    mockDecodeVirtualPool.mockReturnValueOnce({
      poolState: {
        isMigrated: 1,
        baseMint: new PublicKey(TOKEN_MINT),
      },
    });

    const res = await syncHafnirDbcGraduationsBatch({
      network: "solana-devnet",
      force: true,
    });

    expect(res).toEqual({ checked: 1, graduated: 1, skippedCooldown: false });
    expect(mockUpdateSet).toHaveBeenCalledWith({
      graduated: true,
      graduatedPoolAddress: dammAddrs.pool.toBase58(),
      launchStatus: "graduated",
    });
    expect(mockUpsertMarketPool).not.toHaveBeenCalled();
  });

  it("rejects graduation when DAMM v2 pool or vaults are missing or owned by wrong program", async () => {
    mockSelectRows.mockResolvedValueOnce([
      {
        id: "launch_dev_2",
        network: "solana-devnet",
        launchPlatform: "hafnir",
        launchMechanism: "bonding_curve",
        launchStatus: "confirmed",
        graduated: false,
        tokenMintAddress: TOKEN_MINT,
        quoteMintAddress: WSOL_MINT,
        curveAddress: DBC_POOL,
        poolAddress: DBC_POOL,
      },
    ]);
    mockGetMultipleAccountsInfo
      .mockResolvedValueOnce([
        { owner: METEORA_DBC_PROGRAM_ID, data: Buffer.alloc(128) },
      ])
      .mockResolvedValueOnce([null]);
    mockDecodeVirtualPool.mockReturnValueOnce({
      poolState: { isMigrated: 1, baseMint: new PublicKey(TOKEN_MINT) },
    });
    mockGetAccountInfo.mockResolvedValue(null); // Missing DAMM v2 pool

    const res = await syncHafnirDbcGraduationsBatch({
      network: "solana-devnet",
      force: true,
    });
    expect(res).toEqual({ checked: 1, graduated: 0, skippedCooldown: false });
    expect(mockUpdateSet).not.toHaveBeenCalled();
  });

  it("discovers and validates DAMM v2 pool and rejects wrong owner or zero reserves", async () => {
    const okCtx = await fetchMeteoraDammV2PoolContext({
      tokenMint: TOKEN_MINT,
      network: "solana-devnet",
    });
    expect(okCtx.ok).toBe(true);
    if (okCtx.ok) {
      expect(okCtx.data.baseReserve).toBe(BigInt("200000000000000"));
      expect(okCtx.data.quoteReserve).toBe(BigInt("85000000000"));
      expect(okCtx.data.poolFeeBps).toBe(25);
    }

    // Wrong pool owner
    mockGetAccountInfo.mockResolvedValueOnce({
      owner: METEORA_DBC_PROGRAM_ID,
      data: Buffer.alloc(128),
    });
    const wrongOwner = await fetchMeteoraDammV2PoolContext({
      tokenMint: TOKEN_MINT,
      network: "solana-devnet",
    });
    expect(wrongOwner.ok).toBe(false);

    // Zero vault reserves
    mockGetTokenAccountBalance.mockResolvedValueOnce({
      value: { amount: "0" },
    });
    const zeroRes = await fetchMeteoraDammV2PoolContext({
      tokenMint: TOKEN_MINT,
      network: "solana-devnet",
    });
    expect(zeroRes.ok).toBe(false);
  });

  it("routes graduated Devnet tokens to meteora_damm_v2 and prepares BUY/SELL without extra 1% transfer", async () => {
    const route = await resolveSolanaExecutionRoute(TOKEN_MINT, "solana-devnet");
    expect(route).toBe("meteora_damm_v2");

    const buyQuote = await fetchSolanaTradeQuote({
      network: "solana-devnet",
      tokenMint: TOKEN_MINT,
      direction: "buy",
      amountBaseUnits: "1000000000", // 1 SOL
      slippageBps: 100,
    });
    expect(buyQuote.ok).toBe(true);
    if (buyQuote.ok) {
      expect(buyQuote.data.venue).toBe("meteora_damm_v2");
      expect(buyQuote.data.dammV2PoolFeeBps).toBe(25);
      expect(buyQuote.data.hafnirFeeBps).toBe(0);
      expect(buyQuote.data.hafnirFeeAmount).toBe("0");
      expect(buyQuote.data.additionalPlatformFeeBps).toBe(0);
    }

    const prepBuy = await prepareSolanaTrade("user_devnet_1", {
      network: "solana-devnet",
      tokenMint: TOKEN_MINT,
      direction: "buy",
      amountBaseUnits: "1000000000",
      slippageBps: 100,
      userWallet: USER_WALLET,
      priority: "fast",
      idempotencyKey: "damm_buy_1",
    });
    expect(prepBuy.ok).toBe(true);
    if (prepBuy.ok) {
      const vtx = VersionedTransaction.deserialize(
        Buffer.from(prepBuy.data.serializedTransaction, "base64"),
      );
      const keys = vtx.message.staticAccountKeys.map((k) => k.toBase58());
      expect(keys).toContain(METEORA_DAMM_V2_PROGRAM_ID.toBase58());
      expect(keys).not.toContain("4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ");
      expect(mockInsertValues).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          network: "solana-devnet",
          venue: "meteora_damm_v2",
          executionStatus: "prepared",
        }),
      );
    }

    const prepSell = await prepareSolanaTrade("user_devnet_1", {
      network: "solana-devnet",
      tokenMint: TOKEN_MINT,
      direction: "sell",
      amountBaseUnits: "1000000000000",
      slippageBps: 100,
      userWallet: USER_WALLET,
      priority: "fast",
      idempotencyKey: "damm_sell_1",
    });
    expect(prepSell.ok).toBe(true);
  });

  it("reconciles confirmed Devnet DAMM v2 trades on-chain and skips Mainnet platformFeeLedger", async () => {
    const dammAddrs = await findMeteoraDammV2Addresses({
      tokenAMint: new PublicKey(TOKEN_MINT),
      tokenBMint: new PublicKey(WSOL_MINT),
    });
    const msgBytes = Buffer.from("mock_damm_v2_msg");
    const accountKeys = [
      new PublicKey(USER_WALLET),
      dammAddrs.pool,
      METEORA_DAMM_V2_PROGRAM_ID,
      new PublicKey(TOKEN_MINT),
    ];

    mockFindFirstTrade.mockResolvedValueOnce({
      id: "tr_damm_1",
      userId: "user_devnet_1",
      network: "solana-devnet",
      productCategory: "trench",
      venue: "meteora_damm_v2",
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      direction: "buy",
      inputMint: WSOL_MINT,
      outputMint: TOKEN_MINT,
      inputAmount: "100000000",
      outputAmount: "1990000000000",
      grossSolAmount: "100000000",
      hafnirFeeBps: 0,
      hafnirFeeAmount: "0",
      feeAsset: "SOL",
      feeRecipient: "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ",
      feeAccount: "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ",
      swapMode: "ExactIn",
      feeMint: WSOL_MINT,
      preparedMessageHash: computeMessageSha256(msgBytes),
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      txSignature: null,
      createdAt: new Date(Date.now() - 5_000),
    });

    mockGetTransaction.mockResolvedValueOnce({
      blockTime: Math.floor(Date.now() / 1000) - 5,
      meta: {
        err: null,
        fee: 5_000,
        preBalances: [2_000_000_000, 0, 0, 0],
        postBalances: [1_899_995_000, 0, 0, 0],
        preTokenBalances: [
          {
            accountIndex: 3,
            mint: TOKEN_MINT,
            owner: USER_WALLET,
            uiTokenAmount: { amount: "0", decimals: 9 },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 3,
            mint: TOKEN_MINT,
            owner: USER_WALLET,
            uiTokenAmount: { amount: "1990000000000", decimals: 9 },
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
          serialize: () => msgBytes,
          compiledInstructions: [
            {
              programIdIndex: 2,
              accountKeyIndexes: [0, 1],
            },
          ],
        },
      },
    });

    const conf = await confirmAndReconcileSolanaTrade("user_devnet_1", {
      network: "solana-devnet",
      tradeId: "tr_damm_1",
      txSignature: "7".repeat(64),
    });
    expect(conf.ok).toBe(true);
    expect(mockUpdateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        executionStatus: "confirmed",
        reconciliationStatus: "reconciled",
        grossSolAmount: "100000000",
      }),
    );
    expect(mockInsertValues).toHaveBeenCalledTimes(1);
    expect(mockInsertValues).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventType: "solana_swap_confirmed",
        metadata: expect.stringContaining('"venue":"meteora_damm_v2"'),
      }),
    );
  });

  it("computes exact Q64.64 concentrated-liquidity quotes, respects dynamic pool fees, and rejects range exhaustion or wrong-pool reconciliation", async () => {
    // 1. Dynamic pool fee (e.g., 100 bps = 10_000_000 vs 25 bps = 2_500_000)
    const sqrtPrice = BigInt("12025805833348501");
    const liquidity = BigInt("3206881651005116541896085947590635");
    const q25 = computeDammV2ClmmSwapQuote({
      sqrtPrice,
      sqrtMinPrice: METEORA_DAMM_V2_MIN_SQRT_PRICE,
      sqrtMaxPrice: METEORA_DAMM_V2_MAX_SQRT_PRICE,
      liquidity,
      cliffFeeNumerator: BigInt("2500000"),
      direction: "buy",
      amountIn: BigInt("1000000000"),
      slippageBps: 100,
    });
    const q100 = computeDammV2ClmmSwapQuote({
      sqrtPrice,
      sqrtMinPrice: METEORA_DAMM_V2_MIN_SQRT_PRICE,
      sqrtMaxPrice: METEORA_DAMM_V2_MAX_SQRT_PRICE,
      liquidity,
      cliffFeeNumerator: BigInt("10000000"),
      direction: "buy",
      amountIn: BigInt("1000000000"),
      slippageBps: 100,
    });
    expect(q25.ok).toBe(true);
    expect(q100.ok).toBe(true);
    if (q25.ok && q100.ok) {
      expect(q25.poolFeeBps).toBe(25);
      expect(q25.feeAmount).toBe(BigInt("2500000"));
      expect(q100.poolFeeBps).toBe(100);
      expect(q100.feeAmount).toBe(BigInt("10000000"));
      expect(q25.outputAmount > q100.outputAmount).toBe(true);
      expect(q25.nextSqrtPrice > sqrtPrice).toBe(true);
    }

    // 2. Concentrated non-full-range liquidity exhaustion
    const narrowRangeFail = computeDammV2ClmmSwapQuote({
      sqrtPrice,
      sqrtMinPrice: sqrtPrice - BigInt(1000),
      sqrtMaxPrice: sqrtPrice + BigInt(1000),
      liquidity: BigInt("1000000000000000000000"),
      cliffFeeNumerator: BigInt("2500000"),
      direction: "buy",
      amountIn: BigInt("1000000000000"),
      slippageBps: 100,
    });
    expect(narrowRangeFail.ok).toBe(false);
    if (!narrowRangeFail.ok) {
      expect(narrowRangeFail.error).toMatch(/Insufficient DAMM v2 liquidity/i);
    }

    // 3. SELL quote moves sqrtPrice downward and enforces slippage
    const sellQ = computeDammV2ClmmSwapQuote({
      sqrtPrice,
      sqrtMinPrice: METEORA_DAMM_V2_MIN_SQRT_PRICE,
      sqrtMaxPrice: METEORA_DAMM_V2_MAX_SQRT_PRICE,
      liquidity,
      cliffFeeNumerator: BigInt("2500000"),
      direction: "sell",
      amountIn: BigInt("1000000000000"),
      slippageBps: 150,
    });
    expect(sellQ.ok).toBe(true);
    if (sellQ.ok) {
      expect(sellQ.nextSqrtPrice < sqrtPrice).toBe(true);
      expect(sellQ.minimumAmountOut).toBe(
        (sellQ.outputAmount * BigInt(9850)) / BigInt(10_000),
      );
    }

    // 4. Wrong DAMM v2 pool rejected during reconciliation
    const msgBytes = Buffer.from("mock_wrong_pool_msg");
    const wrongPool = new PublicKey(DBC_POOL);
    const wrongKeys = [
      new PublicKey(USER_WALLET),
      wrongPool,
      METEORA_DAMM_V2_PROGRAM_ID,
      new PublicKey(TOKEN_MINT),
    ];
    mockFindFirstTrade.mockResolvedValueOnce({
      id: "tr_damm_wrong",
      userId: "user_devnet_1",
      network: "solana-devnet",
      productCategory: "trench",
      venue: "meteora_damm_v2",
      userWallet: USER_WALLET,
      tokenMint: TOKEN_MINT,
      direction: "buy",
      inputMint: WSOL_MINT,
      outputMint: TOKEN_MINT,
      inputAmount: "100000000",
      outputAmount: "1990000000000",
      grossSolAmount: "100000000",
      hafnirFeeBps: 0,
      hafnirFeeAmount: "0",
      feeAsset: "SOL",
      feeRecipient: "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ",
      feeAccount: "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ",
      swapMode: "ExactIn",
      feeMint: WSOL_MINT,
      preparedMessageHash: computeMessageSha256(msgBytes),
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      txSignature: null,
      createdAt: new Date(Date.now() - 5_000),
    });
    mockGetTransaction.mockResolvedValueOnce({
      blockTime: Math.floor(Date.now() / 1000) - 5,
      meta: {
        err: null,
        fee: 5_000,
        preBalances: [2_000_000_000, 0, 0, 0],
        postBalances: [1_899_995_000, 0, 0, 0],
        preTokenBalances: [],
        postTokenBalances: [
          {
            accountIndex: 3,
            mint: TOKEN_MINT,
            owner: USER_WALLET,
            uiTokenAmount: { amount: "1990000000000", decimals: 9 },
          },
        ],
      },
      transaction: {
        message: {
          header: { numRequiredSignatures: 1 },
          getAccountKeys: () => ({
            length: wrongKeys.length,
            get: (i: number) => wrongKeys[i],
          }),
          isAccountSigner: (i: number) => i === 0,
          serialize: () => msgBytes,
          compiledInstructions: [
            { programIdIndex: 2, accountKeyIndexes: [0, 1] },
          ],
        },
      },
    });
    const wrongPoolRes = await confirmAndReconcileSolanaTrade("user_devnet_1", {
      network: "solana-devnet",
      tradeId: "tr_damm_wrong",
      txSignature: "8".repeat(64),
    });
    expect(wrongPoolRes.ok).toBe(false);
    if (!wrongPoolRes.ok) {
      expect(wrongPoolRes.error).toMatch(/does not match expected graduated pool/i);
    }
  });
});
