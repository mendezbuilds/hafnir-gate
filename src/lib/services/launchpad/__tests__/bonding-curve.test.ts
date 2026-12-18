import fs from "node:fs";
import path from "node:path";
import solc from "solc";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  encodeAbiParameters,
  encodeEventTopics,
  getAddress,
  zeroAddress,
  type PublicClient,
} from "viem";
import { HAFNIR_BONDING_FACTORY_ABI } from "../bonding-curve-artifact";
import { ROBINHOOD_UNISWAP_V3 } from "../robinhood-launchpad";

const {
  mockGetMarketDataSnapshot,
  mockRequireTokenCreationCapability,
  mockRequireOwnedWallet,
  mockUpsertMarketAsset,
  mockUpsertMarketPool,
  mockVerifyAndAssessAsset,
  mockRecordActivity,
  mockDb,
} = vi.hoisted(() => ({
  mockGetMarketDataSnapshot: vi.fn(),
  mockRequireTokenCreationCapability: vi.fn(),
  mockRequireOwnedWallet: vi.fn(),
  mockUpsertMarketAsset: vi.fn(),
  mockUpsertMarketPool: vi.fn(),
  mockVerifyAndAssessAsset: vi.fn(),
  mockRecordActivity: vi.fn(),
  mockDb: {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    query: {
      nativeTokenLaunch: {
        findFirst: vi.fn(),
      },
    },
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

import {
  computeBondingCurveBuyQuote,
  computeBondingCurveSellQuote,
  confirmRobinhoodBondingLaunch,
  prepareRobinhoodBondingLaunch,
  resolveRobinhoodBondingFactoryAddress,
  syncRobinhoodBondingGraduation,
} from "../robinhood-bonding";

const CREATOR = getAddress("0x1111111111111111111111111111111111111111");
const TREASURY = getAddress("0x2222222222222222222222222222222222222222");
const FACTORY = getAddress("0x3333333333333333333333333333333333333333");
const CURVE_POOL = getAddress("0x4444444444444444444444444444444444444444");
const TOKEN = getAddress("0x5555555555555555555555555555555555555555");
const UNI_POOL = getAddress("0x6666666666666666666666666666666666666666");

describe("Robinhood Chain Native Bonding Curve & Graduation", () => {
  const origTreasury = process.env.HAFNIR_ROBINHOOD_TREASURY;
  const origFactory = process.env.HAFNIR_ROBINHOOD_BONDING_FACTORY_ADDRESS;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.HAFNIR_ROBINHOOD_TREASURY = TREASURY;
    process.env.HAFNIR_ROBINHOOD_BONDING_FACTORY_ADDRESS = FACTORY;

    mockRequireTokenCreationCapability.mockResolvedValue({ ok: true });
    mockRequireOwnedWallet.mockResolvedValue({ ok: true });
    mockGetMarketDataSnapshot.mockResolvedValue({
      status: "live",
      providerName: "CoinGecko",
      nativePricesUsd: { ETH: 2000 },
      fetchedAt: Date.now(),
    });
    mockUpsertMarketAsset.mockResolvedValue({ id: "asset_rh_1" });
    mockUpsertMarketPool.mockResolvedValue({ id: "pool_rh_1" });
    mockVerifyAndAssessAsset.mockResolvedValue({});
    mockRecordActivity.mockResolvedValue({});
  });

  afterEach(() => {
    if (origTreasury === undefined) delete process.env.HAFNIR_ROBINHOOD_TREASURY;
    else process.env.HAFNIR_ROBINHOOD_TREASURY = origTreasury;
    if (origFactory === undefined)
      delete process.env.HAFNIR_ROBINHOOD_BONDING_FACTORY_ADDRESS;
    else process.env.HAFNIR_ROBINHOOD_BONDING_FACTORY_ADDRESS = origFactory;
  });

  it("compiles HafnirBondingCurve.sol cleanly with zero errors and no admin/mint functions on HafnirCurveToken", () => {
    const solPath = path.resolve(
      process.cwd(),
      "src/lib/services/launchpad/HafnirBondingCurve.sol",
    );
    const source = fs.readFileSync(solPath, "utf8");
    const output = JSON.parse(
      solc.compile(
        JSON.stringify({
          language: "Solidity",
          sources: { "HafnirBondingCurve.sol": { content: source } },
          settings: {
            evmVersion: "paris",
            optimizer: { enabled: true, runs: 200 },
            outputSelection: { "*": { "*": ["abi"] } },
          },
        }),
      ),
    ) as {
      errors?: Array<{ severity: string; formattedMessage: string }>;
      contracts: Record<string, Record<string, { abi: Array<{ name?: string }> }>>;
    };

    const errors = (output.errors ?? []).filter((e) => e.severity === "error");
    expect(errors).toHaveLength(0);

    const tokenAbi =
      output.contracts["HafnirBondingCurve.sol"]["HafnirCurveToken"].abi;
    const fnNames = tokenAbi.map((i) => i.name).filter(Boolean);
    expect(fnNames).not.toContain("mint");
    expect(fnNames).not.toContain("pause");
    expect(fnNames).not.toContain("owner");
  });

  it("computes constant-product bonding curve buy & sell quotes with 1% ETH fee", () => {
    const virtualEth = BigInt("1500000000000000000"); // 1.5 ETH
    const curveTokens = BigInt("800000000000000000000000000"); // 800M tokens
    const grossEthIn = BigInt("100000000000000000"); // 0.1 ETH

    const buy = computeBondingCurveBuyQuote({
      virtualEthReserve: virtualEth,
      virtualTokenReserve: curveTokens,
      curveTokenReserve: curveTokens,
      grossEthIn,
    });
    expect(buy.feeEth).toBe(BigInt("1000000000000000")); // 0.001 ETH (1%)
    expect(buy.netEthIn).toBe(BigInt("99000000000000000"));
    expect(buy.tokensOut).toBeGreaterThan(BigInt(0));

    const sell = computeBondingCurveSellQuote({
      virtualEthReserve: virtualEth + buy.netEthIn,
      virtualTokenReserve: curveTokens - buy.tokensOut,
      realEthReserve: buy.netEthIn,
      tokenAmountIn: buy.tokensOut,
    });
    expect(sell.feeEth).toBeGreaterThan(BigInt(0));
    expect(sell.netEthOut).toBeLessThan(buy.netEthIn);
  });

  it("fails closed when HAFNIR_ROBINHOOD_BONDING_FACTORY_ADDRESS is missing or zero", () => {
    delete process.env.HAFNIR_ROBINHOOD_BONDING_FACTORY_ADDRESS;
    expect(resolveRobinhoodBondingFactoryAddress().ok).toBe(false);
    process.env.HAFNIR_ROBINHOOD_BONDING_FACTORY_ADDRESS = zeroAddress;
    expect(resolveRobinhoodBondingFactoryAddress().ok).toBe(false);
  });

  it("prepares Robinhood Bonding Curve launch with $1 fee + createTokenAndCurve (no separate DEX liquidity required)", async () => {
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
      getChainId: vi.fn().mockResolvedValue(4663),
      getBytecode: vi.fn().mockResolvedValue("0x60806040"),
      readContract: vi.fn().mockImplementation(async ({ functionName }) => {
        if (functionName === "POSITION_MANAGER")
          return ROBINHOOD_UNISWAP_V3.positionManager;
        if (functionName === "WETH9") return ROBINHOOD_UNISWAP_V3.weth9;
        if (functionName === "FEE_RECIPIENT") return TREASURY;
        if (functionName === "DEFAULT_VIRTUAL_ETH_RESERVE")
          return BigInt("1500000000000000000");
        if (functionName === "DEFAULT_GRADUATION_ETH_TARGET")
          return BigInt("4000000000000000000");
        return null;
      }),
    } as unknown as PublicClient;

    const res = await prepareRobinhoodBondingLaunch(
      "user_1",
      {
        network: "robinhood",
        creatorWallet: CREATOR,
        launchMechanism: "bonding_curve",
        category: "community_meme",
        name: "Hafnir Curve RH",
        symbol: "HCRV",
        decimals: 18,
        initialSupply: "1000000000",
        description: "Bonding curve on Robinhood",
        imageUrl: "",
        websiteUrl: "",
        xUrl: "",
        telegramUrl: "",
        discordUrl: "",
        quoteSymbol: "ETH",
        initialBaseLiquidityPct: 80,
        initialBuyAmount: "0.05",
      },
      "https://hafnir.app",
      mockClient,
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.data.launchMechanism).toBe("bonding_curve");
    expect(res.data.launchProvider).toBe("hafnir_bonding_v1");
    expect(res.data.evmTransactions).toHaveLength(2);
    expect(res.data.evmTransactions?.[0].stepKind).toBe("creation_fee");
    expect(res.data.evmTransactions?.[0].value).toBe("500000000000000"); // $1 @ $2000/ETH
    expect(res.data.evmTransactions?.[1].to).toBe(FACTORY);
    expect(res.data.evmTransactions?.[1].value).toBe("50000000000000000"); // 0.05 ETH atomic initial buy
    expect(res.data.reviewSummary.graduationTarget).toBe("4 ETH");
  });

  it("confirms Robinhood Bonding Curve launch, decodes HafnirCurveCreated, and syncs graduation to Uniswap v3", async () => {
    const feeHash = ("0x" + "1".repeat(64)) as `0x${string}`;
    const curveHash = ("0x" + "2".repeat(64)) as `0x${string}`;

    const topics = encodeEventTopics({
      abi: HAFNIR_BONDING_FACTORY_ABI,
      eventName: "HafnirCurveCreated",
      args: {
        creator: CREATOR,
        token: TOKEN,
        pool: CURVE_POOL,
      },
    });
    const data = encodeAbiParameters(
      [{ type: "string" }, { type: "string" }, { type: "uint256" }, { type: "uint256" }],
      ["Hafnir Curve RH", "HCRV", BigInt("1000000000000000000000000000"), BigInt("4000000000000000000")],
    );

    const mockClient = {
      getTransactionReceipt: vi.fn().mockImplementation(async ({ hash }) => {
        if (hash === feeHash) {
          return { status: "success", from: CREATOR, to: TREASURY, logs: [] };
        }
        if (hash === curveHash) {
          return {
            status: "success",
            from: CREATOR,
            to: FACTORY,
            logs: [{ address: FACTORY, topics, data }],
          };
        }
        return null;
      }),
      getTransaction: vi.fn().mockResolvedValue({
        value: BigInt("500000000000000"),
        input: "0x",
      }),
      readContract: vi.fn().mockImplementation(async ({ functionName }) => {
        if (functionName === "graduated") return false;
        if (functionName === "getProgressBps") return BigInt(125); // 1.25%
        if (functionName === "uniswapPool") return zeroAddress;
        return null;
      }),
    } as unknown as PublicClient;

    mockDb.insert.mockReturnValue({
      values: vi.fn().mockReturnValue({
        onConflictDoNothing: vi.fn().mockResolvedValue(undefined),
      }),
    });
    mockDb.update.mockReturnValue({
      set: () => ({
        where: () => ({
          returning: async () => [
            {
              id: "launch_curve_1",
              creatorUserId: "user_1",
              creatorWallet: CREATOR,
              network: "robinhood",
              launchMechanism: "bonding_curve",
              launchProvider: "hafnir_bonding_v1",
              tokenMintAddress: TOKEN,
              poolAddress: CURVE_POOL,
              curveAddress: CURVE_POOL,
              creationFeeEthPriceUsd: "2000.00",
              launchStatus: "confirmed",
            },
          ],
        }),
      }),
    });

    const res = await confirmRobinhoodBondingLaunch(
      {
        id: "launch_curve_1",
        creatorUserId: "user_1",
        creatorWallet: CREATOR,
        network: "robinhood",
        launchMechanism: "bonding_curve",
        launchProvider: "hafnir_bonding_v1",
        tokenName: "Hafnir Curve RH",
        tokenSymbol: "HCRV",
        decimals: 18,
        metadataUri: "https://hafnir.app/api/launchpad/metadata/launch_curve_1",
        initialSupply: "1000000000",
        creationFeeAmountWei: "500000000000000",
        creationFeeEthPriceUsd: "2000.00",
        launchStatus: "awaiting_signature",
      } as never,
      {
        launchId: "launch_curve_1",
        creationFeeTxHash: feeHash,
        txSignature: curveHash,
      },
      (r) => r as never,
      mockClient,
    );

    expect(res.ok).toBe(true);
    expect(mockUpsertMarketAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        network: "robinhood",
        address: TOKEN,
        origin: "hafnir_bonding",
        graduated: false,
        bondingCurveProgressPct: 1.25,
      }),
    );

    // Now simulate graduation sync
    const gradClient = {
      readContract: vi.fn().mockImplementation(async ({ functionName }) => {
        if (functionName === "graduated") return true;
        if (functionName === "uniswapPool") return UNI_POOL;
        if (functionName === "getProgressBps") return BigInt(10000);
        return null;
      }),
    } as unknown as PublicClient;

    mockDb.query.nativeTokenLaunch.findFirst.mockResolvedValue({
      id: "launch_curve_1",
      assetId: "asset_rh_1",
      launchStatus: "confirmed",
    });
    const updateSetSpy = vi.fn().mockReturnValue({
      where: vi.fn().mockResolvedValue(undefined),
    });
    mockDb.update.mockReturnValue({ set: updateSetSpy });

    const gradRes = await syncRobinhoodBondingGraduation(CURVE_POOL, gradClient);
    expect(gradRes).toEqual({
      ok: true,
      graduated: true,
      uniswapPool: UNI_POOL,
    });
    expect(updateSetSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        graduated: true,
        graduatedPoolAddress: UNI_POOL,
        launchStatus: "graduated",
      }),
    );
  });
});
