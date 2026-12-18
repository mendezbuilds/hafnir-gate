import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  encodeAbiParameters,
  encodeDeployData,
  encodeEventTopics,
  getAddress,
  getContractAddress,
  zeroAddress,
  type PublicClient,
} from "viem";
import {
  FIXED_SUPPLY_ERC20_ABI,
  FIXED_SUPPLY_ERC20_BYTECODE,
  FIXED_SUPPLY_ERC20_RUNTIME_BYTECODE,
} from "../erc20-artifact";
import { HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI } from "@/lib/services/trading-evm/abi";

const {
  mockGetMarketDataSnapshot,
  mockRequireTokenCreationCapability,
  mockRequireOwnedWallet,
  mockUpsertMarketAsset,
  mockUpsertMarketPool,
  mockVerifyAndAssessAsset,
  mockRecordActivity,
  mockDb,
  mockGetUniswapV3PoolState,
} = vi.hoisted(() => ({
  mockGetMarketDataSnapshot: vi.fn(),
  mockRequireTokenCreationCapability: vi.fn(),
  mockRequireOwnedWallet: vi.fn(),
  mockUpsertMarketAsset: vi.fn(),
  mockUpsertMarketPool: vi.fn(),
  mockVerifyAndAssessAsset: vi.fn(),
  mockRecordActivity: vi.fn(),
  mockGetUniswapV3PoolState: vi.fn(),
  mockDb: {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
  },
}));

vi.mock("@/lib/services/market-data", () => ({
  getMarketDataSnapshot: mockGetMarketDataSnapshot,
}));

vi.mock("@/lib/auth/authorization", () => ({
  requireTokenCreationCapability: mockRequireTokenCreationCapability,
}));

vi.mock("@/lib/wallet/service", () => ({
  requireOwnedWallet: mockRequireOwnedWallet,
}));

vi.mock("@/lib/services/market-catalog", () => ({
  upsertMarketAsset: mockUpsertMarketAsset,
  upsertMarketPool: mockUpsertMarketPool,
}));

vi.mock("@/lib/services/verification", () => ({
  verifyAndAssessAsset: mockVerifyAndAssessAsset,
}));

vi.mock("@/lib/services/activity", () => ({
  PLATFORM_ACTIVITY_EVENTS: {
    TOKEN_LAUNCH_PREPARED: "token_launch_prepared",
    TOKEN_LAUNCH_CONFIRMED: "token_launch_confirmed",
    TOKEN_LAUNCH_FAILED: "token_launch_failed",
  },
  recordIdempotentPlatformActivity: mockRecordActivity,
}));

vi.mock("@/lib/db", () => ({
  getDb: () => mockDb,
}));

vi.mock("@/lib/market-engine", async () => {
  const actual = await vi.importActual<typeof import("@/lib/market-engine")>(
    "@/lib/market-engine",
  );
  return {
    ...actual,
    robinhoodRpcAdapter: {
      ...actual.robinhoodRpcAdapter,
      getUniswapV3PoolState: mockGetUniswapV3PoolState,
    },
  };
});

import {
  applySlippageMinOut,
  computeOneUsdInEthWei,
  confirmRobinhoodTokenLaunch,
  prepareRobinhoodTokenLaunch,
  resolveRobinhoodTreasuryAddress,
  ROBINHOOD_CHAIN_ID,
  ROBINHOOD_UNISWAP_V3,
} from "../robinhood-launchpad";
import { ROBINHOOD_UNISWAP_V3_ADDRESSES } from "@/lib/services/trading-evm/types";

const CREATOR = getAddress("0x1111111111111111111111111111111111111111");
const TREASURY = getAddress("0x2222222222222222222222222222222222222222");
const ROUTER = getAddress("0x3333333333333333333333333333333333333333");
const POOL = getAddress("0x4444444444444444444444444444444444444444");

const serializeMock = (row: Record<string, unknown>) => row as never;

describe("Robinhood Launchpad hardening, $1 fee & Instant Pool", () => {
  const origTreasury = process.env.HAFNIR_ROBINHOOD_TREASURY;
  const origRouter = process.env.HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.HAFNIR_ROBINHOOD_TREASURY = TREASURY;
    process.env.HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS = ROUTER;

    mockRequireTokenCreationCapability.mockResolvedValue({ ok: true });
    mockRequireOwnedWallet.mockResolvedValue({ ok: true });
    mockGetMarketDataSnapshot.mockResolvedValue({
      status: "live",
      providerName: "CoinGecko",
      nativePricesUsd: { ETH: 2500 },
      fetchedAt: Date.now(),
    });
    mockGetUniswapV3PoolState.mockResolvedValue({ status: "unavailable", data: null });
    mockUpsertMarketAsset.mockResolvedValue({ id: "asset_1" });
    mockUpsertMarketPool.mockResolvedValue({ id: "pool_1" });
    mockVerifyAndAssessAsset.mockResolvedValue({});
    mockRecordActivity.mockResolvedValue({});
  });

  afterEach(() => {
    if (origTreasury === undefined) delete process.env.HAFNIR_ROBINHOOD_TREASURY;
    else process.env.HAFNIR_ROBINHOOD_TREASURY = origTreasury;
    if (origRouter === undefined) delete process.env.HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS;
    else process.env.HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS = origRouter;
  });

  it("fails closed when HAFNIR_ROBINHOOD_TREASURY is missing or zero address", () => {
    delete process.env.HAFNIR_ROBINHOOD_TREASURY;
    expect(resolveRobinhoodTreasuryAddress().ok).toBe(false);

    process.env.HAFNIR_ROBINHOOD_TREASURY = zeroAddress;
    expect(resolveRobinhoodTreasuryAddress().ok).toBe(false);

    process.env.HAFNIR_ROBINHOOD_TREASURY = TREASURY;
    const res = resolveRobinhoodTreasuryAddress();
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.address).toBe(TREASURY);
  });

  it("computes $1.00 in ETH wei accurately and rejects stale ETH/USD feeds", async () => {
    const res = await computeOneUsdInEthWei(Date.now());
    expect(res.ok).toBe(true);
    if (res.ok) {
      // At $2500/ETH, $1 = 0.0004 ETH = 400000000000000 wei
      expect(res.data.feeWei).toBe(BigInt("400000000000000"));
      expect(res.data.ethPriceUsd).toBe("2500.00");
    }

    mockGetMarketDataSnapshot.mockResolvedValueOnce({
      status: "live",
      providerName: "CoinGecko",
      nativePricesUsd: { ETH: 2500 },
      fetchedAt: Date.now() - 10 * 60 * 1000, // 10 mins old -> stale
    });
    const stale = await computeOneUsdInEthWei(Date.now());
    expect(stale.ok).toBe(false);
  });

  it("enforces non-zero slippage protection", () => {
    expect(applySlippageMinOut(BigInt(1000), 500)).toBe(BigInt(950));
    expect(applySlippageMinOut(BigInt(1), 500)).toBe(BigInt(1));
  });

  it("prepares $1 fee step, nonce+1 ERC-20 deploy, pool init, and fee-router initial buy", async () => {
    mockDb.select.mockReturnValue({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: async () => [],
          }),
        }),
      }),
    });
    mockDb.insert.mockReturnValue({
      values: vi.fn().mockResolvedValue(undefined),
    });

    const mockClient = {
      getChainId: vi.fn().mockResolvedValue(ROBINHOOD_CHAIN_ID),
      getBytecode: vi.fn().mockResolvedValue("0x60806040"),
      getTransactionCount: vi.fn().mockResolvedValue(7),
      readContract: vi.fn().mockImplementation(({ functionName }) => {
        if (functionName === "SWAP_ROUTER") return ROBINHOOD_UNISWAP_V3_ADDRESSES.swapRouter02;
        if (functionName === "WETH9") return ROBINHOOD_UNISWAP_V3_ADDRESSES.weth9;
        if (functionName === "FEE_RECIPIENT") return TREASURY;
        if (functionName === "FEE_BPS") return BigInt(100);
        return null;
      }),
    } as unknown as PublicClient;

    const res = await prepareRobinhoodTokenLaunch(
      "user_1",
      {
        network: "robinhood",
        creatorWallet: CREATOR,
        launchMechanism: "instant_pool",
        category: "community_meme",
        name: "Hafnir Doge",
        symbol: "HDOGE",
        decimals: 18,
        initialSupply: "1000000",
        description: "First-party meme",
        imageUrl: "",
        websiteUrl: "",
        xUrl: "",
        telegramUrl: "",
        discordUrl: "",
        quoteSymbol: "ETH",
        initialQuoteLiquidity: "0.05",
        initialBaseLiquidityPct: 80,
        initialBuyAmount: "0.01",
        slippageBps: 500,
      },
      "https://hafnir.app",
      serializeMock,
      mockClient,
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const expectedToken = getContractAddress({ from: CREATOR, nonce: BigInt(8) });
    expect(res.data.tokenMintAddress).toBe(expectedToken);
    expect(res.data.evmTransactions).toHaveLength(5);
    expect(res.data.evmTransactions?.map((t) => t.stepKind)).toEqual([
      "creation_fee",
      "deploy_erc20",
      "approve_erc20",
      "init_pool",
      "initial_buy",
    ]);
    expect(res.data.evmTransactions?.[0].to).toBe(TREASURY);
    expect(res.data.evmTransactions?.[0].value).toBe("400000000000000");
    expect(res.data.evmTransactions?.[4].to).toBe(ROUTER);
  });

  it("blocks duplicate rapid launch preparation for the same creator and symbol", async () => {
    mockDb.select.mockReturnValue({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: async () => [{ id: "launch_existing", tokenSymbol: "HDOGE" }],
          }),
        }),
      }),
    });

    const mockClient = {
      getTransactionCount: vi.fn().mockResolvedValue(1),
    } as unknown as PublicClient;

    const res = await prepareRobinhoodTokenLaunch(
      "user_1",
      {
        network: "robinhood",
        creatorWallet: CREATOR,
        launchMechanism: "instant_pool",
        category: "community_meme",
        name: "Hafnir Doge",
        symbol: "HDOGE",
        decimals: 18,
        initialSupply: "1000000",
        description: "",
        imageUrl: "",
        websiteUrl: "",
        xUrl: "",
        telegramUrl: "",
        discordUrl: "",
        quoteSymbol: "ETH",
        initialQuoteLiquidity: "0.05",
        initialBaseLiquidityPct: 80,
        initialBuyAmount: "",
        slippageBps: 500,
      },
      "https://hafnir.app",
      serializeMock,
      mockClient,
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("already pending signature");
    }
  });

  it("confirms launch, verifies $1 fee, derives deployed contract from receipt, and records platformFeeLedger", async () => {
    const deployedToken = getContractAddress({ from: CREATOR, nonce: BigInt(12) });
    const feeHash = ("0x" + "1".repeat(64)) as `0x${string}`;
    const deployHash = ("0x" + "2".repeat(64)) as `0x${string}`;
    const poolHash = ("0x" + "3".repeat(64)) as `0x${string}`;
    const buyHash = ("0x" + "4".repeat(64)) as `0x${string}`;

    const expectedDeployInput = encodeDeployData({
      abi: FIXED_SUPPLY_ERC20_ABI,
      bytecode: FIXED_SUPPLY_ERC20_BYTECODE,
      args: ["Hafnir Cat", "HCAT", 18, BigInt("1000000000000000000000000")],
    });

    const swapTopic = encodeEventTopics({
      abi: HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI,
      eventName: "HafnirSwapExecuted",
      args: {
        trader: CREATOR,
        recipient: CREATOR,
        token: deployedToken,
      },
    });
    const swapData = encodeAbiParameters(
      [
        { type: "bool" },
        { type: "uint24" },
        { type: "uint256" },
        { type: "uint256" },
        { type: "uint256" },
      ],
      [true, 3000, BigInt("10000000000000000"), BigInt("5000000000000000000"), BigInt("100000000000000")],
    );

    const mockClient = {
      getTransactionReceipt: vi.fn().mockImplementation(async ({ hash }) => {
        if (hash === feeHash) {
          return { status: "success", from: CREATOR, to: TREASURY, logs: [] };
        }
        if (hash === deployHash) {
          return {
            status: "success",
            from: CREATOR,
            to: null,
            contractAddress: deployedToken,
            logs: [],
          };
        }
        if (hash === poolHash) {
          return {
            status: "success",
            from: CREATOR,
            to: ROBINHOOD_UNISWAP_V3.positionManager,
            logs: [],
          };
        }
        if (hash === buyHash) {
          return {
            status: "success",
            from: CREATOR,
            to: ROUTER,
            logs: [
              {
                address: ROUTER,
                topics: swapTopic,
                data: swapData,
              },
            ],
          };
        }
        return null;
      }),
      getTransaction: vi.fn().mockImplementation(async ({ hash }) => {
        if (hash === feeHash) {
          return { value: BigInt("400000000000000"), input: "0x" };
        }
        if (hash === deployHash) {
          return { value: BigInt(0), input: expectedDeployInput };
        }
        return null;
      }),
      getBytecode: vi.fn().mockResolvedValue(FIXED_SUPPLY_ERC20_RUNTIME_BYTECODE),
      readContract: vi.fn().mockImplementation(async ({ address, functionName }) => {
        if (address === deployedToken) {
          if (functionName === "name") return "Hafnir Cat";
          if (functionName === "symbol") return "HCAT";
          if (functionName === "decimals") return 18;
          if (functionName === "totalSupply") return BigInt("1000000000000000000000000");
        }
        if (address === ROBINHOOD_UNISWAP_V3.factory && functionName === "getPool") {
          return POOL;
        }
        if (address === POOL) {
          if (functionName === "token0") return deployedToken;
          if (functionName === "token1") return ROBINHOOD_UNISWAP_V3.weth9;
          if (functionName === "fee") return 3000;
          if (functionName === "slot0") return [BigInt("79228162514264337593543950336"), 0, 0, 1, 1, 0, true];
          if (functionName === "liquidity") return BigInt("1000000000000");
        }
        return null;
      }),
    } as unknown as PublicClient;

    mockDb.select.mockReturnValue({
      from: () => ({
        where: () => ({
          limit: async () => [],
        }),
      }),
    });

    const insertValuesSpy = vi.fn().mockReturnValue({
      onConflictDoNothing: vi.fn().mockResolvedValue(undefined),
    });
    mockDb.insert.mockReturnValue({
      values: insertValuesSpy,
    });

    const updatedLaunch = {
      id: "launch_1",
      creatorUserId: "user_1",
      creatorWallet: CREATOR,
      network: "robinhood",
      launchMechanism: "instant_pool",
      tokenMintAddress: deployedToken,
      tokenName: "Hafnir Cat",
      tokenSymbol: "HCAT",
      decimals: 18,
      imageUrl: null,
      metadataUri: "https://hafnir.app/api/launchpad/metadata/launch_1",
      initialSupply: "1000000",
      initialLiquidity: "0.05",
      initialBuyAmount: "0.01",
      launchStatus: "confirmed",
      poolAddress: POOL,
      txSignature: poolHash,
    };

    mockDb.update.mockReturnValue({
      set: () => ({
        where: () => ({
          returning: async () => [updatedLaunch],
        }),
      }),
    });

    const launchRow = {
      id: "launch_1",
      creatorUserId: "user_1",
      creatorWallet: CREATOR,
      network: "robinhood",
      launchMechanism: "instant_pool",
      launchPlatform: "hafnir",
      launchProvider: "uniswap_v3",
      tokenMintAddress: getAddress("0x9999999999999999999999999999999999999999"), // different predicted addr -> overridden by receipt!
      tokenName: "Hafnir Cat",
      tokenSymbol: "HCAT",
      decimals: 18,
      imageUrl: null,
      metadataUri: "https://hafnir.app/api/launchpad/metadata/launch_1",
      initialSupply: "1000000",
      initialLiquidity: "0.05",
      initialBuyAmount: "0.01",
      creationFeeAmountWei: "400000000000000",
      creationFeeEthPriceUsd: "2500.00",
      creationFeeUsdAmount: "1.00",
      launchStatus: "awaiting_signature",
    } as never;

    const res = await confirmRobinhoodTokenLaunch(
      launchRow,
      {
        launchId: "launch_1",
        creationFeeTxHash: feeHash,
        setupTxSignature: deployHash,
        txSignature: poolHash,
        initialBuyTxSignature: buyHash,
      },
      serializeMock,
      mockClient,
    );

    expect(res.ok).toBe(true);
    expect(mockUpsertMarketAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        network: "robinhood",
        address: deployedToken,
        primaryPoolAddress: POOL,
      }),
    );
    expect(insertValuesSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        launchId: "launch_1",
        productCategory: "launchpad",
        feeRecipient: TREASURY,
        feeAmountRaw: "400000000000000",
        direction: "creation_fee",
      }),
    );
  });
});
