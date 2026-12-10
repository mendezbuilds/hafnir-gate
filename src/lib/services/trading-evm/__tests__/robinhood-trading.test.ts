import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  encodeAbiParameters,
  encodeEventTopics,
  getAddress,
  zeroAddress,
  type Address,
  type PublicClient,
} from "viem";
import {
  HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI,
  ROBINHOOD_CHAIN_ID,
  ROBINHOOD_UNISWAP_V3_ADDRESSES,
  computeUniswapV3PriceImpactPct,
  confirmAndReconcileEvmTrade,
  fetchRobinhoodTradeQuote,
  getRobinhoodTradingFeatureStatus,
  markEvmTradeFailed,
  prepareRobinhoodTrade,
  resetRobinhoodStatusCacheForTests,
} from "../index";

const mockDb = {
  query: {
    user: {
      findFirst: vi.fn(async () => ({
        id: "user_rh_1",
        accountStatus: "active",
        platformRole: "user",
        canTrade: true,
        canCreateTokens: true,
      })),
    },
    marketAsset: { findFirst: vi.fn() },
    marketPool: { findMany: vi.fn() },
    walletIdentity: { findFirst: vi.fn() },
    evmTradeExecution: { findFirst: vi.fn() },
    platformFeeLedger: { findFirst: vi.fn() },
    platformActivity: { findFirst: vi.fn() },
  },
  insert: vi.fn(),
  update: vi.fn(),
};

vi.mock("@/lib/db", () => ({
  getDb: () => mockDb,
}));

const TEST_USER_ID = "user_rh_1";
const OTHER_USER_ID = "user_rh_2";
const TEST_WALLET = getAddress("0xA11CE00000000000000000000000000000000001");
const TEST_TOKEN = getAddress("0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168");
const TEST_ROUTER = getAddress("0x9999999999999999999999999999999999999999");
const TEST_TREASURY = getAddress("0xFEE1000000000000000000000000000000000001");
const POOL_3000 = getAddress("0x3000000000000000000000000000000000000001");
const POOL_500 = getAddress("0x0500000000000000000000000000000000000001");
const TEST_TX_HASH =
  "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;

const Q96 = BigInt(1) << BigInt(96);

function makeSwapExecutedLog(params: {
  address?: Address;
  trader?: Address;
  recipient?: Address;
  token?: Address;
  isBuy: boolean;
  feeTier: number;
  grossAmountIn: bigint;
  netAmountOut: bigint;
  feeAmountEth: bigint;
}) {
  const topics = encodeEventTopics({
    abi: HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI,
    eventName: "HafnirSwapExecuted",
    args: {
      trader: params.trader ?? TEST_WALLET,
      recipient: params.recipient ?? TEST_WALLET,
      token: params.token ?? TEST_TOKEN,
    },
  });

  const data = encodeAbiParameters(
    [
      { name: "isBuy", type: "bool" },
      { name: "feeTier", type: "uint24" },
      { name: "grossAmountIn", type: "uint256" },
      { name: "netAmountOut", type: "uint256" },
      { name: "feeAmountEth", type: "uint256" },
    ],
    [
      params.isBuy,
      params.feeTier,
      params.grossAmountIn,
      params.netAmountOut,
      params.feeAmountEth,
    ],
  );

  return {
    address: params.address ?? TEST_ROUTER,
    blockHash:
      "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as const,
    blockNumber: BigInt(12345),
    data,
    logIndex: 0,
    removed: false,
    topics: topics as [`0x${string}`, ...`0x${string}`[]],
    transactionHash: TEST_TX_HASH,
    transactionIndex: 0,
  };
}

function createMockClient(overrides?: Partial<Record<string, unknown>>): PublicClient {
  const base = {
    getChainId: vi.fn().mockResolvedValue(ROBINHOOD_CHAIN_ID),
    getBytecode: vi.fn().mockResolvedValue("0x60806040"),
    getGasPrice: vi.fn().mockResolvedValue(BigInt(100_000_000)),
    readContract: vi.fn(),
    simulateContract: vi.fn().mockResolvedValue({ result: undefined }),
    getTransactionReceipt: vi.fn(),
    getBlock: vi.fn().mockResolvedValue({
      timestamp: BigInt(Math.floor(Date.now() / 1000)),
    }),
    ...overrides,
  };
  return base as unknown as PublicClient;
}

describe("Phase D2.3.1 Phase 2: Robinhood EVM Trading Services", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    resetRobinhoodStatusCacheForTests();
    process.env.ROBINHOOD_TRADING_ENABLED = "true";
    process.env.HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS = TEST_ROUTER;

    mockDb.query.marketAsset.findFirst.mockResolvedValue(null);
    mockDb.query.marketPool.findMany.mockResolvedValue([]);
    mockDb.query.walletIdentity.findFirst.mockResolvedValue({
      id: "wi_1",
      userId: TEST_USER_ID,
      chainFamily: "evm",
      addressNormalized: TEST_WALLET.toLowerCase(),
    });
    mockDb.query.evmTradeExecution.findFirst.mockResolvedValue(null);

    mockDb.insert.mockReturnValue({
      values: vi.fn().mockReturnValue({
        onConflictDoNothing: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([{ id: "evm_trade_1" }]),
        }),
      }),
    });

    mockDb.update.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([]),
        }),
      }),
    });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe("Quote service & 1% fee arithmetic", () => {
    it("computes buy quote with exact 1% ETH fee deducted before QuoterV2", async () => {
      const grossEth = BigInt("1000000000000000000"); // 1.0 ETH
      const expectedFee = BigInt("10000000000000000"); // 0.01 ETH
      const expectedNetEth = BigInt("990000000000000000"); // 0.99 ETH
      const quotedTokens = BigInt("500000000000000000000"); // 500 tokens

      const client = createMockClient({
        readContract: vi.fn().mockImplementation(async ({ functionName, args }) => {
          if (functionName === "getPool") {
            return args[2] === 3000 ? POOL_3000 : zeroAddress;
          }
          if (functionName === "slot0") return [Q96, 0, 0, 1, 1, 0, true];
          if (functionName === "liquidity") return BigInt(1_000_000);
          if (functionName === "token0") return ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9;
          return zeroAddress;
        }),
        simulateContract: vi.fn().mockImplementation(async ({ args }) => {
          expect(args[0].tokenIn).toBe(ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9);
          expect(args[0].tokenOut).toBe(TEST_TOKEN);
          expect(args[0].amountIn).toBe(expectedNetEth);
          return { result: [quotedTokens, Q96, 1, BigInt(120_000)] };
        }),
      });

      const res = await fetchRobinhoodTradeQuote(
        {
          network: "robinhood",
          tokenAddress: TEST_TOKEN,
          direction: "buy",
          amountBaseUnits: grossEth.toString(),
          slippageBps: 100,
        },
        client,
      );

      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.data.feeTier).toBe(3000);
      expect(res.data.poolAddress).toBe(POOL_3000);
      expect(res.data.hafnirFeeAmountEth).toBe(expectedFee.toString());
      expect(res.data.netSwapInputAmount).toBe(expectedNetEth.toString());
      expect(res.data.expectedOutputAmount).toBe(quotedTokens.toString());
      expect(res.data.minOutputAmount).toBe(
        ((quotedTokens * BigInt(9900)) / BigInt(10000)).toString(),
      );
      expect(res.data.estimatedGasUnits).toBe("185000");
    });

    it("computes sell quote with exact 1% ETH fee deducted from QuoterV2 WETH output", async () => {
      const tokenInAmt = BigInt("200000000000000000000"); // 200 tokens
      const grossWethOut = BigInt("1000000000000000000"); // 1.0 WETH
      const expectedFee = BigInt("10000000000000000"); // 0.01 ETH
      const expectedNetEth = BigInt("990000000000000000"); // 0.99 ETH

      const client = createMockClient({
        readContract: vi.fn().mockImplementation(async ({ functionName, args }) => {
          if (functionName === "getPool") {
            return args[2] === 500 ? POOL_500 : zeroAddress;
          }
          if (functionName === "slot0") return [Q96, 0, 0, 1, 1, 0, true];
          if (functionName === "liquidity") return BigInt(5_000_000);
          if (functionName === "token0") return ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9;
          return zeroAddress;
        }),
        simulateContract: vi.fn().mockResolvedValue({
          result: [grossWethOut, Q96, 0, BigInt(110_000)],
        }),
      });

      const res = await fetchRobinhoodTradeQuote(
        {
          network: "robinhood",
          tokenAddress: TEST_TOKEN,
          direction: "sell",
          amountBaseUnits: tokenInAmt.toString(),
          slippageBps: 150,
        },
        client,
      );

      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.data.feeTier).toBe(500);
      expect(res.data.hafnirFeeAmountEth).toBe(expectedFee.toString());
      expect(res.data.expectedOutputAmount).toBe(expectedNetEth.toString());
      expect(res.data.minOutputAmount).toBe(
        ((expectedNetEth * BigInt(9850)) / BigInt(10000)).toString(),
      );
    });

    it("selects the best executable pool across multiple fee tiers", async () => {
      const client = createMockClient({
        readContract: vi.fn().mockImplementation(async ({ functionName, args }) => {
          if (functionName === "getPool") {
            if (args[2] === 3000) return POOL_3000;
            if (args[2] === 500) return POOL_500;
            return zeroAddress;
          }
          if (functionName === "slot0") return [Q96, 0, 0, 1, 1, 0, true];
          if (functionName === "liquidity") return BigInt(500_000);
          if (functionName === "token0") return ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9;
          return zeroAddress;
        }),
        simulateContract: vi.fn().mockImplementation(async ({ args }) => {
          // 500 bps tier yields more tokens than 3000 bps tier
          const out =
            args[0].fee === 500
              ? BigInt("900000000000000000000")
              : BigInt("850000000000000000000");
          return { result: [out, Q96, 0, BigInt(100_000)] };
        }),
      });

      const res = await fetchRobinhoodTradeQuote(
        {
          network: "robinhood",
          tokenAddress: TEST_TOKEN,
          direction: "buy",
          amountBaseUnits: "100000000000000000",
          slippageBps: 100,
        },
        client,
      );

      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.data.feeTier).toBe(500);
      expect(res.data.poolAddress).toBe(POOL_500);
    });

    it("rejects WETH9, non-contract tokens, wrong chain ID, and missing pools", async () => {
      const wethRes = await fetchRobinhoodTradeQuote(
        {
          network: "robinhood",
          tokenAddress: ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9,
          direction: "buy",
          amountBaseUnits: "100000000000000000",
          slippageBps: 100,
        },
        createMockClient(),
      );
      expect(wethRes.ok).toBe(false);

      const wrongChainRes = await fetchRobinhoodTradeQuote(
        {
          network: "robinhood",
          tokenAddress: TEST_TOKEN,
          direction: "buy",
          amountBaseUnits: "100000000000000000",
          slippageBps: 100,
        },
        createMockClient({ getChainId: vi.fn().mockResolvedValue(1) }),
      );
      expect(wrongChainRes.ok).toBe(false);
      if (!wrongChainRes.ok) expect(wrongChainRes.error).toContain("4663");

      const noCodeRes = await fetchRobinhoodTradeQuote(
        {
          network: "robinhood",
          tokenAddress: TEST_TOKEN,
          direction: "buy",
          amountBaseUnits: "100000000000000000",
          slippageBps: 100,
        },
        createMockClient({ getBytecode: vi.fn().mockResolvedValue("0x") }),
      );
      expect(noCodeRes.ok).toBe(false);

      const noPoolRes = await fetchRobinhoodTradeQuote(
        {
          network: "robinhood",
          tokenAddress: TEST_TOKEN,
          direction: "buy",
          amountBaseUnits: "100000000000000000",
          slippageBps: 100,
        },
        createMockClient({
          readContract: vi.fn().mockResolvedValue(zeroAddress),
        }),
      );
      expect(noPoolRes.ok).toBe(false);
    });

    it("computes price impact accurately from sqrtPriceX96", () => {
      const impact = computeUniswapV3PriceImpactPct({
        sqrtPriceX96Before: Q96,
        tokenIn: ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9,
        token0: ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9,
        netAmountIn: BigInt(10_000),
        amountOut: BigInt(9_750),
      });
      expect(impact).toBe(2.5);
    });
  });

  describe("Router config & Execution preparation", () => {
    function createPrepareClient(allowance = BigInt(0)) {
      return createMockClient({
        readContract: vi.fn().mockImplementation(async ({ functionName, args }) => {
          if (functionName === "SWAP_ROUTER") {
            return ROBINHOOD_UNISWAP_V3_ADDRESSES.swapRouter02;
          }
          if (functionName === "WETH9") {
            return ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9;
          }
          if (functionName === "FEE_RECIPIENT") return TEST_TREASURY;
          if (functionName === "FEE_BPS") return BigInt(100);
          if (functionName === "getPool") {
            return args[2] === 3000 ? POOL_3000 : zeroAddress;
          }
          if (functionName === "slot0") return [Q96, 0, 0, 1, 1, 0, true];
          if (functionName === "liquidity") return BigInt(1_000_000);
          if (functionName === "token0") return ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9;
          if (functionName === "allowance") return allowance;
          return zeroAddress;
        }),
        simulateContract: vi.fn().mockImplementation(async ({ functionName }) => {
          if (functionName === "quoteExactInputSingle") {
            return {
              result: [
                BigInt("500000000000000000"),
                Q96,
                0,
                BigInt(120_000),
              ],
            };
          }
          return { result: BigInt(1) };
        }),
      });
    }

    it("fails closed when feature flag is disabled or router config mismatches", async () => {
      process.env.ROBINHOOD_TRADING_ENABLED = "false";
      const disabledStatus = await getRobinhoodTradingFeatureStatus(
        createPrepareClient(),
      );
      expect(disabledStatus.enabled).toBe(false);

      process.env.ROBINHOOD_TRADING_ENABLED = "true";
      const badRouterClient = createMockClient({
        readContract: vi.fn().mockImplementation(async ({ functionName }) => {
          if (functionName === "SWAP_ROUTER") return TEST_WALLET; // mismatch
          if (functionName === "WETH9") return ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9;
          if (functionName === "FEE_RECIPIENT") return TEST_TREASURY;
          if (functionName === "FEE_BPS") return BigInt(100);
          return zeroAddress;
        }),
      });

      const badStatus = await getRobinhoodTradingFeatureStatus(badRouterClient);
      expect(badStatus.enabled).toBe(false);
      expect(badStatus.reason).toContain("SWAP_ROUTER mismatch");
    });

    it("caches router readiness within TTL and deduplicates concurrent cache misses", async () => {
      const client = createPrepareClient();
      const [r1, r2] = await Promise.all([
        getRobinhoodTradingFeatureStatus(client),
        getRobinhoodTradingFeatureStatus(client),
      ]);
      expect(r1.enabled).toBe(true);
      expect(r2.enabled).toBe(true);
      expect(client.getChainId).toHaveBeenCalledTimes(1);

      // Subsequent call within TTL uses cache without calling RPC
      const r3 = await getRobinhoodTradingFeatureStatus(client);
      expect(r3.enabled).toBe(true);
      expect(client.getChainId).toHaveBeenCalledTimes(1);
    });

    it("blocks unlinked EVM wallets", async () => {
      mockDb.query.walletIdentity.findFirst.mockResolvedValueOnce({
        id: "wi_other",
        userId: OTHER_USER_ID,
        chainFamily: "evm",
        addressNormalized: TEST_WALLET.toLowerCase(),
      });

      const res = await prepareRobinhoodTrade(
        TEST_USER_ID,
        {
          network: "robinhood",
          tokenAddress: TEST_TOKEN,
          direction: "buy",
          amountBaseUnits: "100000000000000000",
          slippageBps: 100,
          userWallet: TEST_WALLET,
          idempotencyKey: "idem_key_123456",
        },
        createPrepareClient(),
      );

      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error).toContain("Forbidden");
    });

    it("blocks duplicate idempotency keys before RPC operations", async () => {
      mockDb.query.evmTradeExecution.findFirst.mockResolvedValueOnce({
        id: "existing_1",
        executionStatus: "prepared",
      });

      const client = createPrepareClient();
      const res = await prepareRobinhoodTrade(
        TEST_USER_ID,
        {
          network: "robinhood",
          tokenAddress: TEST_TOKEN,
          direction: "buy",
          amountBaseUnits: "100000000000000000",
          slippageBps: 100,
          userWallet: TEST_WALLET,
          idempotencyKey: "idem_dup_123456",
        },
        client,
      );

      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error).toContain("Duplicate trade submission");
      expect(client.getChainId).not.toHaveBeenCalled();
    });

    it("prepares exact-amount approvalTx when sell allowance is insufficient", async () => {
      const sellAmount = "1000000000000000000";
      const res = await prepareRobinhoodTrade(
        TEST_USER_ID,
        {
          network: "robinhood",
          tokenAddress: TEST_TOKEN,
          direction: "sell",
          amountBaseUnits: sellAmount,
          slippageBps: 100,
          userWallet: TEST_WALLET,
          idempotencyKey: "idem_sell_approve_123",
        },
        createPrepareClient(BigInt(0)),
      );

      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.data.approvalTx).not.toBeNull();
      expect(res.data.approvalTx?.to).toBe(TEST_TOKEN);
      expect(res.data.approvalTx?.chainId).toBe(ROBINHOOD_CHAIN_ID);
      expect(res.data.swapTx.to).toBe(TEST_ROUTER);
      expect(res.data.swapTx.value).toBe("0");
    });

    it("omits approvalTx when sell allowance is already sufficient", async () => {
      const sellAmount = "1000000000000000000";
      const res = await prepareRobinhoodTrade(
        TEST_USER_ID,
        {
          network: "robinhood",
          tokenAddress: TEST_TOKEN,
          direction: "sell",
          amountBaseUnits: sellAmount,
          slippageBps: 100,
          userWallet: TEST_WALLET,
          idempotencyKey: "idem_sell_no_approve_123",
        },
        createPrepareClient(BigInt(sellAmount)),
      );

      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.data.approvalTx).toBeNull();
      expect(res.data.swapTx.to).toBe(TEST_ROUTER);
    });
  });

  describe("Reconciliation & failure handling", () => {
    const baseTradeRow = {
      id: "evm_trade_1",
      userId: TEST_USER_ID,
      idempotencyKey: "idem_123",
      txHash: null,
      approvalTxHash: null,
      network: "robinhood",
      chainId: ROBINHOOD_CHAIN_ID,
      venue: "uniswap_v3",
      userWallet: TEST_WALLET,
      tokenAddress: TEST_TOKEN,
      poolAddress: POOL_3000,
      feeTier: 3000,
      direction: "buy",
      inputToken: "ETH",
      outputToken: TEST_TOKEN,
      expectedInputAmount: "1000000000000000000",
      expectedOutputAmount: "500000000000000000000",
      minOutputAmount: "495000000000000000000",
      actualInputAmount: null,
      actualOutputAmount: null,
      hafnirFeeBps: 100,
      expectedFeeEth: "10000000000000000",
      onChainFeeEth: null,
      feeAsset: "ETH",
      feeRouterAddress: TEST_ROUTER,
      feeRecipient: TEST_TREASURY,
      slippageBps: 100,
      priceImpactPct: "0.2500",
      deadline: Math.floor(Date.now() / 1000) + 300,
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      blockNumber: null,
      errorMessage: null,
      createdAt: new Date(),
      submittedAt: null,
      confirmedAt: null,
      updatedAt: new Date(),
    };

    it("reconciles valid buy HafnirSwapExecuted event and handles idempotent replay", async () => {
      mockDb.query.evmTradeExecution.findFirst.mockResolvedValueOnce(
        baseTradeRow,
      );

      const confirmedRow = {
        ...baseTradeRow,
        txHash: TEST_TX_HASH,
        actualInputAmount: "1000000000000000000",
        actualOutputAmount: "500000000000000000000",
        onChainFeeEth: "10000000000000000",
        executionStatus: "confirmed",
        confirmationStatus: "confirmed",
        reconciliationStatus: "reconciled",
        blockNumber: "12345",
        confirmedAt: new Date(),
      };

      mockDb.update.mockReturnValueOnce({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([confirmedRow]),
          }),
        }),
      });

      const client = createMockClient({
        getTransactionReceipt: vi.fn().mockResolvedValue({
          status: "success",
          from: TEST_WALLET,
          to: TEST_ROUTER,
          blockNumber: BigInt(12345),
          logs: [
            makeSwapExecutedLog({
              isBuy: true,
              feeTier: 3000,
              grossAmountIn: BigInt("1000000000000000000"),
              netAmountOut: BigInt("500000000000000000000"),
              feeAmountEth: BigInt("10000000000000000"),
            }),
          ],
        }),
      });

      const res = await confirmAndReconcileEvmTrade(
        TEST_USER_ID,
        {
          network: "robinhood",
          tradeId: "evm_trade_1",
          txHash: TEST_TX_HASH,
        },
        client,
      );

      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.data.reconciliationStatus).toBe("reconciled");
      expect(res.data.onChainFeeEth).toBe("10000000000000000");

      // Repeated confirmation is idempotent without touching RPC
      mockDb.query.evmTradeExecution.findFirst.mockResolvedValueOnce(
        confirmedRow,
      );
      mockDb.query.platformFeeLedger.findFirst.mockResolvedValueOnce({
        id: "fee_1",
      });
      mockDb.query.platformActivity.findFirst.mockResolvedValueOnce({
        id: "activity_trade_evm_trade_1",
      });
      const replayClient = createMockClient();
      const replay = await confirmAndReconcileEvmTrade(
        TEST_USER_ID,
        {
          network: "robinhood",
          tradeId: "evm_trade_1",
          txHash: TEST_TX_HASH,
        },
        replayClient,
      );
      expect(replay.ok).toBe(true);
      expect(replayClient.getTransactionReceipt).not.toHaveBeenCalled();
    });

    it("rejects mismatched HafnirSwapExecuted events and reverted receipts", async () => {
      mockDb.query.evmTradeExecution.findFirst.mockResolvedValueOnce(
        baseTradeRow,
      );

      const mismatchedClient = createMockClient({
        getTransactionReceipt: vi.fn().mockResolvedValue({
          status: "success",
          from: TEST_WALLET,
          to: TEST_ROUTER,
          blockNumber: BigInt(12345),
          logs: [
            makeSwapExecutedLog({
              isBuy: true,
              feeTier: 3000,
              grossAmountIn: BigInt("1000000000000000000"),
              netAmountOut: BigInt("500000000000000000000"),
              feeAmountEth: BigInt("1000"), // forged/wrong fee
            }),
          ],
        }),
      });

      const mismatchRes = await confirmAndReconcileEvmTrade(
        TEST_USER_ID,
        {
          network: "robinhood",
          tradeId: "evm_trade_1",
          txHash: TEST_TX_HASH,
        },
        mismatchedClient,
      );
      expect(mismatchRes.ok).toBe(false);
      if (!mismatchRes.ok) {
        expect(mismatchRes.error).toContain("1% fee arithmetic");
      }

      // Reverted receipt
      mockDb.query.evmTradeExecution.findFirst.mockResolvedValueOnce(
        baseTradeRow,
      );
      const revertedClient = createMockClient({
        getTransactionReceipt: vi.fn().mockResolvedValue({
          status: "reverted",
          from: TEST_WALLET,
          to: TEST_ROUTER,
          blockNumber: BigInt(12345),
          logs: [],
        }),
      });
      const revertedRes = await confirmAndReconcileEvmTrade(
        TEST_USER_ID,
        {
          network: "robinhood",
          tradeId: "evm_trade_1",
          txHash: TEST_TX_HASH,
        },
        revertedClient,
      );
      expect(revertedRes.ok).toBe(false);
      if (!revertedRes.ok) expect(revertedRes.error).toContain("reverted");
    });

    it("prevents marking a pending or successful broadcast tx as failed, but allows reverted or pre-broadcast rejection", async () => {
      // Broadcast tx succeeded on-chain -> must reject markEvmTradeFailed
      mockDb.query.evmTradeExecution.findFirst.mockResolvedValueOnce(
        baseTradeRow,
      );
      const successClient = createMockClient({
        getTransactionReceipt: vi.fn().mockResolvedValue({
          status: "success",
          blockNumber: BigInt(12345),
        }),
      });
      const failSuccessRes = await markEvmTradeFailed(
        TEST_USER_ID,
        {
          network: "robinhood",
          tradeId: "evm_trade_1",
          txHash: TEST_TX_HASH,
          reason: "Client claimed failure",
        },
        successClient,
      );
      expect(failSuccessRes.ok).toBe(false);
      if (!failSuccessRes.ok) {
        expect(failSuccessRes.error).toContain("succeeded on-chain");
      }

      // Pre-broadcast rejection (no txHash) -> allowed
      mockDb.query.evmTradeExecution.findFirst.mockResolvedValueOnce(
        baseTradeRow,
      );
      mockDb.update.mockReturnValueOnce({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ id: "evm_trade_1" }]),
          }),
        }),
      });
      const rejectedRes = await markEvmTradeFailed(TEST_USER_ID, {
        network: "robinhood",
        tradeId: "evm_trade_1",
        reason: "User rejected signature in wallet",
      });
      expect(rejectedRes.ok).toBe(true);
    });
  });
});
