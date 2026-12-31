import { createHash } from "node:crypto";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction } from "@solana/web3.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SOLANA_WSOL_MINT } from "../types";

const {
  mockGetMarketDataSnapshot,
  mockRequireTokenCreationCapability,
  mockRequireOwnedWallet,
  mockUpsertMarketAsset,
  mockUpsertMarketPool,
  mockVerifyAndAssessAsset,
  mockRecordActivity,
  mockFetchMeteoraDammV2PoolContext,
  mockDb,
  mockGetLatestBlockhash,
  mockGetMinimumBalanceForRentExemption,
  mockGetAccountInfo,
  mockGetTransaction,
  mockGetParsedAccountInfo,
  mockGetSignaturesForAddress,
} = vi.hoisted(() => ({
  mockGetMarketDataSnapshot: vi.fn(),
  mockRequireTokenCreationCapability: vi.fn(),
  mockRequireOwnedWallet: vi.fn(),
  mockUpsertMarketAsset: vi.fn(),
  mockUpsertMarketPool: vi.fn(),
  mockVerifyAndAssessAsset: vi.fn(),
  mockRecordActivity: vi.fn(),
  mockFetchMeteoraDammV2PoolContext: vi.fn(),
  mockGetLatestBlockhash: vi.fn(),
  mockGetMinimumBalanceForRentExemption: vi.fn(),
  mockGetAccountInfo: vi.fn(),
  mockGetTransaction: vi.fn(),
  mockGetParsedAccountInfo: vi.fn(),
  mockGetSignaturesForAddress: vi.fn(),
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

vi.mock("@solana/web3.js", async () => {
  const actual = await vi.importActual<typeof import("@solana/web3.js")>(
    "@solana/web3.js",
  );
  return {
    ...actual,
    Connection: class MockConnection {
      getLatestBlockhash = mockGetLatestBlockhash;
      getMinimumBalanceForRentExemption = mockGetMinimumBalanceForRentExemption;
      getAccountInfo = mockGetAccountInfo;
      getTransaction = mockGetTransaction;
      getParsedAccountInfo = mockGetParsedAccountInfo;
      getSignaturesForAddress = mockGetSignaturesForAddress;
    },
  };
});

vi.mock("@/lib/services/trading/meteora-damm-v2-execution", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/lib/services/trading/meteora-damm-v2-execution")
    >();
  return {
    ...actual,
    fetchMeteoraDammV2PoolContext: mockFetchMeteoraDammV2PoolContext,
  };
});

import {
  computeOneUsdInSolLamports,
  confirmSolanaTokenLaunch,
  inspectAndPrepareLaunchRecovery,
  prepareSolanaTokenLaunch,
  reconcileSolanaLaunch,
  resolveSolanaLaunchTreasuryAddress,
  setLaunchDbcSdkBindingsForTests,
  syncSolanaBondingGraduation,
} from "../launch-service";
import {
  computeMeteoraDammV2FullRangePoolParams,
  createMeteoraDammV2SwapInstruction,
  findAssociatedTokenAddress,
  findMeteoraDammV2Addresses,
  findMeteoraDbcAddresses,
  METEORA_DAMM_V2_PROGRAM_ID,
  METEORA_DBC_PROGRAM_ID,
  RAYDIUM_CPMM_PROGRAM_IDS,
  SPL_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  verifyMeteoraDammV2PoolAndVaults,
} from "../solana-instructions";

describe("Solana Launchpad E2E ($1 Fee, Instant Pool, Bonding Curve, Graduation)", () => {
  const origTreasury = process.env.HAFNIR_SOLANA_FEE_RECIPIENT;
  const origDbc = process.env.METEORA_DBC_CONFIG_MAINNET;

  let creator: Keypair;
  let treasury: Keypair;
  let dbcConfig: Keypair;

  beforeEach(async () => {
    vi.clearAllMocks();
    creator = await Keypair.generate();
    treasury = await Keypair.generate();
    dbcConfig = await Keypair.generate();

    process.env.LAUNCHPAD_ENABLED = "true";
    process.env.HAFNIR_SOLANA_FEE_RECIPIENT = treasury.publicKey.toBase58();
    process.env.METEORA_DBC_CONFIG_MAINNET = dbcConfig.publicKey.toBase58();

    mockRequireTokenCreationCapability.mockResolvedValue({ ok: true });
    mockRequireOwnedWallet.mockResolvedValue({ ok: true });
    mockGetMarketDataSnapshot.mockResolvedValue({
      status: "live",
      providerName: "CoinGecko",
      nativePricesUsd: { SOL: 100 },
      fetchedAt: Date.now(),
    });
    mockGetLatestBlockhash.mockResolvedValue({
      blockhash: "11111111111111111111111111111111",
      lastValidBlockHeight: BigInt(999999),
    });
    mockGetMinimumBalanceForRentExemption.mockResolvedValue(1_461_600);
    mockGetSignaturesForAddress.mockResolvedValue([]);
    mockUpsertMarketAsset.mockResolvedValue({ id: "asset_sol_1" });
    mockUpsertMarketPool.mockResolvedValue({ id: "pool_sol_1" });
    mockVerifyAndAssessAsset.mockResolvedValue({});
    mockRecordActivity.mockResolvedValue({});
    const defaultDammParams = computeMeteoraDammV2FullRangePoolParams({
      tokenAAmount: BigInt("800000000000000000"),
      tokenBAmount: BigInt("1000000000"),
    });
    mockFetchMeteoraDammV2PoolContext.mockResolvedValue({
      ok: true,
      data: {
        ...defaultDammParams,
        cliffFeeNumerator: BigInt(25) * BigInt(100_000),
      },
    });
    setLaunchDbcSdkBindingsForTests({
      client: {
        state: {
          getPoolAndConfig: vi.fn().mockResolvedValue({
            pool: { poolState: {} },
            config: { sqrtStartPrice: "1000000000000" },
          }),
          getPoolConfig: vi.fn().mockResolvedValue({
            sqrtStartPrice: "1000000000000",
          }),
        },
        pool: {
          swapQuote: vi.fn().mockReturnValue({
            outputAmount: { toString: () => "500000000000" },
            minimumAmountOut: { toString: () => "495000000000" },
          }),
        },
      },
      sdkWeb3: {
        Connection: class {},
        PublicKey: class {
          constructor(private v: string) {}
          toBase58() {
            return this.v;
          }
        },
      },
      BN: class {
        constructor(public v: string | number) {}
      },
    });
  });

  afterEach(() => {
    setLaunchDbcSdkBindingsForTests(null);
    if (origTreasury === undefined)
      delete process.env.HAFNIR_SOLANA_FEE_RECIPIENT;
    else process.env.HAFNIR_SOLANA_FEE_RECIPIENT = origTreasury;
    if (origDbc === undefined) delete process.env.METEORA_DBC_CONFIG_MAINNET;
    else process.env.METEORA_DBC_CONFIG_MAINNET = origDbc;
  });

  it("computes $1.00 creation fee in SOL lamports and validates HAFNIR_SOLANA_FEE_RECIPIENT", async () => {
    expect(resolveSolanaLaunchTreasuryAddress().ok).toBe(true);
    const quote = await computeOneUsdInSolLamports(Date.now());
    expect(quote.ok).toBe(true);
    if (quote.ok) {
      // At $100/SOL, $1 = 0.01 SOL = 10_000_000 lamports
      expect(quote.data.feeLamports).toBe(BigInt(10_000_000));
    }
  });

  it("prepares Solana Instant Pool (Meteora DAMM v2) with $1 SOL creation fee transfer and 0 SOL protocol fee", async () => {
    mockDb.insert.mockReturnValue({
      values: vi.fn().mockResolvedValue(undefined),
    });

    const res = await prepareSolanaTokenLaunch(
      "user_1",
      {
        network: "solana",
        creatorWallet: creator.publicKey.toBase58(),
        launchMechanism: "instant_pool",
        category: "community_meme",
        name: "Hafnir Sol Instant",
        symbol: "HSOLI",
        decimals: 9,
        initialSupply: "1000000000",
        description: "",
        imageUrl: "",
        websiteUrl: "",
        xUrl: "",
        telegramUrl: "",
        discordUrl: "",
        quoteSymbol: "SOL",
        initialQuoteLiquidity: "0.5",
        initialBaseLiquidityPct: 80,
        initialBuyAmount: "",
      },
      "https://hafnir.app",
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.data.launchProvider).toBe("meteora_damm_v2");
    expect(res.data.creationFee?.amountWei).toBe("10000000");
    expect(res.data.creationFee?.treasuryAddress).toBe(
      treasury.publicKey.toBase58(),
    );
    expect(res.data.positionNftMintAddress).toBeTruthy();
    expect(res.data.costBreakdown?.protocolPoolFee).toBeNull();
    const tx1 = Transaction.from(
      Buffer.from(res.data.serializedTransactions[0], "base64"),
    );
    const hasTreasury = tx1.instructions.some((ix) =>
      ix.keys.some((k) => k.pubkey.toBase58() === treasury.publicKey.toBase58()),
    );
    expect(hasTreasury).toBe(true);
  });

  it("prepares & confirms Solana Bonding Curve (Meteora DBC) with $1 fee, platformFeeLedger, Trenches registration, and graduation", async () => {
    const poolConfigData = Buffer.alloc(1048);
    createHash("sha256")
      .update("account:PoolConfig")
      .digest()
      .copy(poolConfigData, 0, 0, 8);
    const mainnetDbcFeeClaimer = (await Keypair.generate()).publicKey.toBase58();
    process.env.HAFNIR_DBC_MAINNET_FEE_CLAIMER = mainnetDbcFeeClaimer;
    Buffer.from(new PublicKey(SOLANA_WSOL_MINT).toBytes()).copy(poolConfigData, 8, 0, 32);
    Buffer.from(new PublicKey(mainnetDbcFeeClaimer).toBytes()).copy(poolConfigData, 40, 0, 32);
    Buffer.from(new PublicKey(mainnetDbcFeeClaimer).toBytes()).copy(poolConfigData, 72, 0, 32);
    poolConfigData.writeBigUInt64LE(BigInt("12500000"), 104);
    poolConfigData[233] = 1;
    poolConfigData[235] = 9;
    poolConfigData[239] = 50;
    poolConfigData[241] = 50;
    poolConfigData[244] = 1;
    poolConfigData.writeBigUInt64LE(BigInt("1000000000000000000"), 344);
    poolConfigData.writeBigUInt64LE(BigInt("1000000000000000000"), 352);
    mockGetAccountInfo.mockResolvedValue({
      owner: METEORA_DBC_PROGRAM_ID,
      data: poolConfigData,
    });
    mockDb.insert.mockReturnValue({
      values: vi.fn().mockReturnValue({
        onConflictDoNothing: vi.fn().mockResolvedValue(undefined),
      }),
    });

    const prep = await prepareSolanaTokenLaunch(
      "user_1",
      {
        network: "solana",
        creatorWallet: creator.publicKey.toBase58(),
        launchMechanism: "bonding_curve",
        category: "community_meme",
        name: "Hafnir Sol Curve",
        symbol: "HSOLC",
        decimals: 9,
        initialSupply: "1000000000",
        description: "",
        imageUrl: "",
        websiteUrl: "",
        xUrl: "",
        telegramUrl: "",
        discordUrl: "",
        quoteSymbol: "SOL",
        initialBaseLiquidityPct: 80,
        initialBuyAmount: "",
      },
      "https://hafnir.app",
    );

    expect(prep.ok).toBe(true);
    if (!prep.ok) return;
    expect(prep.data.launchProvider).toBe("meteora_dbc");
    expect(prep.data.creationFee?.amountWei).toBe("10000000");

    const mintPk = new PublicKey(prep.data.tokenMintAddress);
    const expectedDbc = await findMeteoraDbcAddresses({
      config: dbcConfig.publicKey,
      baseMint: mintPk,
      quoteMint: new PublicKey(SOLANA_WSOL_MINT),
    });

    const launchRow = {
      id: prep.data.launchId,
      creatorUserId: "user_1",
      creatorWallet: creator.publicKey.toBase58(),
      network: "solana",
      launchMechanism: "bonding_curve",
      launchPlatform: "hafnir",
      launchProvider: "meteora_dbc",
      tokenMintAddress: prep.data.tokenMintAddress,
      tokenName: "Hafnir Sol Curve",
      tokenSymbol: "HSOLC",
      decimals: 9,
      metadataUri: prep.data.metadataUri,
      initialSupply: "1000000000",
      quoteMintAddress: SOLANA_WSOL_MINT,
      quoteSymbol: "SOL",
      poolAddress: expectedDbc.pool.toBase58(),
      curveAddress: expectedDbc.pool.toBase58(),
      creationFeeAmountWei: "10000000",
      creationFeeEthPriceUsd: "100.00",
      creationFeeUsdAmount: "1.00",
      creationFeeRecipient: treasury.publicKey.toBase58(),
      launchStatus: "awaiting_signature",
    };

    mockDb.select.mockReturnValue({
      from: () => ({
        where: () => ({
          limit: async () => [launchRow],
        }),
      }),
    });

    const keys = [
      creator.publicKey,
      treasury.publicKey,
      mintPk,
      expectedDbc.pool,
      METEORA_DBC_PROGRAM_ID,
    ];
    mockGetTransaction.mockResolvedValue({
      blockTime: Math.floor(Date.now() / 1000),
      meta: {
        err: null,
        preBalances: [2 * LAMPORTS_PER_SOL, 0, 0, 0, 0],
        postBalances: [1 * LAMPORTS_PER_SOL, 10_000_000, 0, 0, 0],
      },
      transaction: {
        message: {
          header: { numRequiredSignatures: 1 },
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: () => ({
            length: keys.length,
            get: (i: number) => keys[i],
          }),
        },
      },
    });
    mockGetParsedAccountInfo.mockResolvedValue({
      value: {
        data: {
          parsed: {
            info: { mintAuthority: null, freezeAuthority: null },
          },
        },
      },
    });

    const ledgerInsertSpy = vi.fn().mockReturnValue({
      onConflictDoNothing: vi.fn().mockResolvedValue(undefined),
    });
    mockDb.insert.mockReturnValue({ values: ledgerInsertSpy });
    mockDb.update.mockReturnValue({
      set: () => ({
        where: () => ({
          returning: async () => [
            {
              ...launchRow,
              assetId: "asset_sol_1",
              launchStatus: "confirmed",
              txSignature: "5".repeat(88),
              confirmedAt: new Date(),
              createdAt: new Date(),
              updatedAt: new Date(),
            },
          ],
        }),
      }),
    });

    const conf = await confirmSolanaTokenLaunch("user_1", {
      launchId: prep.data.launchId,
      txSignature: "5".repeat(88),
    });

    expect(conf.ok).toBe(true);
    expect(mockUpsertMarketAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        network: "solana",
        origin: "hafnir_bonding",
        launchPlatform: "hafnir",
        graduated: false,
      }),
    );
    expect(ledgerInsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        launchId: prep.data.launchId,
        network: "solana",
        feeAssetSymbol: "SOL",
        feeAmountRaw: "10000000",
      }),
    );

    // Graduation sync
    mockDb.select.mockReturnValue({
      from: () => ({
        where: () => ({
          limit: async () => [{ ...launchRow, assetId: "asset_sol_1" }],
        }),
      }),
    });
    const gradUpdateSpy = vi.fn().mockReturnValue({
      where: vi.fn().mockResolvedValue(undefined),
    });
    mockDb.update.mockReturnValue({ set: gradUpdateSpy });

    const gradPool = (await Keypair.generate()).publicKey.toBase58();
    const gradRes = await syncSolanaBondingGraduation(
      prep.data.tokenMintAddress,
      gradPool,
    );
    expect(gradRes).toEqual({ ok: true, updated: true });
    expect(gradUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        graduated: true,
        graduatedPoolAddress: gradPool,
        launchStatus: "graduated",
      }),
    );
  });
});

describe("Solana Devnet Fee Accounting, Raydium Protocol Fee & LP Mint", () => {
  const origDevnetTreasury = process.env.HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT;
  let creator: Keypair;
  let devnetTreasury: Keypair;

  beforeEach(async () => {
    vi.clearAllMocks();
    creator = await Keypair.generate();
    devnetTreasury = await Keypair.generate();
    process.env.LAUNCHPAD_ENABLED = "true";
    process.env.HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT =
      devnetTreasury.publicKey.toBase58();

    mockRequireTokenCreationCapability.mockResolvedValue({ ok: true });
    mockRequireOwnedWallet.mockResolvedValue({ ok: true });
    mockGetMarketDataSnapshot.mockResolvedValue({
      status: "live",
      providerName: "CoinGecko",
      nativePricesUsd: { SOL: 100 },
      fetchedAt: Date.now(),
    });
    mockGetLatestBlockhash.mockResolvedValue({
      blockhash: "11111111111111111111111111111111",
      lastValidBlockHeight: BigInt(999999),
    });
    mockGetMinimumBalanceForRentExemption.mockResolvedValue(1_461_600);
    mockUpsertMarketAsset.mockResolvedValue({ id: "asset_dev_1" });
    mockUpsertMarketPool.mockResolvedValue({ id: "pool_dev_1" });
    mockVerifyAndAssessAsset.mockResolvedValue({});
    mockRecordActivity.mockResolvedValue({});
    const defaultDammParams = computeMeteoraDammV2FullRangePoolParams({
      tokenAAmount: BigInt("800000000000000000"),
      tokenBAmount: BigInt("1000000000"),
    });
    mockFetchMeteoraDammV2PoolContext.mockResolvedValue({
      ok: true,
      data: {
        ...defaultDammParams,
        cliffFeeNumerator: BigInt(25) * BigInt(100_000),
      },
    });
    setLaunchDbcSdkBindingsForTests({
      client: {
        state: {
          getPoolAndConfig: vi.fn().mockResolvedValue({
            pool: { poolState: {} },
            config: { sqrtStartPrice: "1000000000000" },
          }),
          getPoolConfig: vi.fn().mockResolvedValue({
            sqrtStartPrice: "1000000000000",
          }),
        },
        pool: {
          swapQuote: vi.fn().mockReturnValue({
            outputAmount: { toString: () => "500000000000" },
            minimumAmountOut: { toString: () => "495000000000" },
          }),
        },
      },
      sdkWeb3: {
        Connection: class {},
        PublicKey: class {
          constructor(private v: string) {}
          toBase58() {
            return this.v;
          }
        },
      },
      BN: class {
        constructor(public v: string | number) {}
      },
    });
  });

  afterEach(() => {
    setLaunchDbcSdkBindingsForTests(null);
    if (origDevnetTreasury === undefined) {
      delete process.env.HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT;
    } else {
      process.env.HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT = origDevnetTreasury;
    }
  });

  const baseDevnetInput = () => ({
    network: "solana-devnet" as const,
    creatorWallet: creator.publicKey.toBase58(),
    launchMechanism: "instant_pool" as const,
    category: "community_meme" as const,
    name: "Hafnir Test Token",
    symbol: "HTT",
    decimals: 9,
    initialSupply: "1000000000",
    description: "",
    imageUrl: "",
    websiteUrl: "",
    xUrl: "",
    telegramUrl: "",
    discordUrl: "",
    quoteSymbol: "SOL" as const,
    initialQuoteLiquidity: "0.25",
    initialBaseLiquidityPct: 80,
    initialBuyAmount: "0.5",
  });

  it("fails closed on Devnet when HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT is missing", async () => {
    delete process.env.HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT;
    const res = await prepareSolanaTokenLaunch(
      "user_1",
      baseDevnetInput(),
      "https://hafnir.app",
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT");
    }
  });

  it("fails closed on Devnet when SOL/USD fee quote is unavailable or stale", async () => {
    mockGetMarketDataSnapshot.mockResolvedValueOnce({
      status: "unavailable",
      unavailableReason: "Price feed offline",
    });
    const unavailableRes = await prepareSolanaTokenLaunch(
      "user_1",
      baseDevnetInput(),
      "https://hafnir.app",
    );
    expect(unavailableRes.ok).toBe(false);
    if (!unavailableRes.ok) {
      expect(unavailableRes.error).toContain("Price feed offline");
    }

    mockGetMarketDataSnapshot.mockResolvedValueOnce({
      status: "live",
      providerName: "CoinGecko",
      nativePricesUsd: { SOL: 100 },
      fetchedAt: Date.now() - 10 * 60 * 1000, // 10 minutes stale
    });
    const staleRes = await prepareSolanaTokenLaunch(
      "user_1",
      baseDevnetInput(),
      "https://hafnir.app",
    );
    expect(staleRes.ok).toBe(false);
    if (!staleRes.ok) {
      expect(staleRes.error).toMatch(/stale/i);
    }
  });

  it("attaches exactly one HAFNIR creation fee to tx1 only, uses Meteora DAMM v2 (0 SOL protocol fee), Position NFT, and cost breakdown", async () => {
    mockDb.insert.mockReturnValue({
      values: vi.fn().mockResolvedValue(undefined),
    });

    const res = await prepareSolanaTokenLaunch(
      "user_1",
      baseDevnetInput(),
      "https://hafnir.app",
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.data.launchProvider).toBe("meteora_damm_v2");
    expect(res.data.serializedTransactions).toHaveLength(3);
    expect(res.data.creationFee?.treasuryAddress).toBe(
      devnetTreasury.publicKey.toBase58(),
    );
    expect(res.data.creationFee?.amountWei).toBe("10000000");

    // Verify treasury is ONLY in tx1, never in tx2 or tx3
    const treasuryAddr = devnetTreasury.publicKey.toBase58();
    const txHasTreasury = res.data.serializedTransactions.map((b64) => {
      const tx = Transaction.from(Buffer.from(b64, "base64"));
      return tx.instructions.some((ix) =>
        ix.keys.some((k) => k.pubkey.toBase58() === treasuryAddr),
      );
    });
    expect(txHasTreasury).toEqual([true, false, false]);

    // Verify tx2 invokes Meteora DAMM v2 initialize_customizable_pool (107 bytes, 19 keys) with positionNft partial signature
    const tx2 = Transaction.from(
      Buffer.from(res.data.serializedTransactions[1], "base64"),
    );
    const dammInitIx = tx2.instructions.find(
      (ix) =>
        ix.programId.toBase58() === METEORA_DAMM_V2_PROGRAM_ID.toBase58(),
    );
    expect(dammInitIx).toBeDefined();
    expect(dammInitIx!.data.length).toBe(107);
    expect(dammInitIx!.keys.length).toBe(19);
    expect(tx2.signatures.length).toBe(2);
    expect(tx2.signatures[1].signature).not.toBeNull();

    // Verify tx3 invokes Meteora DAMM v2 swap (24 bytes, 14 keys)
    const tx3 = Transaction.from(
      Buffer.from(res.data.serializedTransactions[2], "base64"),
    );
    const dammSwapIx = tx3.instructions.find(
      (ix) =>
        ix.programId.toBase58() === METEORA_DAMM_V2_PROGRAM_ID.toBase58(),
    );
    expect(dammSwapIx).toBeDefined();
    expect(dammSwapIx!.data.length).toBe(24);
    expect(dammSwapIx!.keys.length).toBe(14);

    // Verify 0 SOL protocol pool fee & Position NFT mint
    expect(res.data.costBreakdown?.protocolPoolFee).toBeNull();
    expect(res.data.costBreakdown?.hafnirCreationFee).toEqual(
      expect.objectContaining({
        usd: "1.00",
        treasuryAddress: treasuryAddr,
      }),
    );
    expect(res.data.costBreakdown?.liquidityDeposit?.amount).toBe("0.25");
    expect(res.data.costBreakdown?.creatorInitialBuy?.amount).toBe("0.5");
    expect(res.data.costBreakdown?.estimatedAccountRent.recoverable).toBe(true);

    const expectedDamm = await findMeteoraDammV2Addresses({
      tokenAMint: new PublicKey(res.data.tokenMintAddress),
      tokenBMint: new PublicKey(SOLANA_WSOL_MINT),
      positionNftMint: new PublicKey(res.data.positionNftMintAddress!),
    });
    expect(res.data.poolAddress).toBe(expectedDamm.pool.toBase58());
    expect(res.data.positionNftMintAddress).toBeTruthy();
  });

  it("rejects confirmation and skips fee ledger when on-chain fee transfer is missing or insufficient, and records Devnet ledger when verified", async () => {
    const mintPk = (await Keypair.generate()).publicKey;
    const poolPk = (await Keypair.generate()).publicKey;
    const launchRow = {
      id: "launch_dev_fee_check",
      creatorUserId: "user_1",
      creatorWallet: creator.publicKey.toBase58(),
      network: "solana-devnet",
      launchMechanism: "instant_pool",
      launchPlatform: "hafnir",
      launchProvider: "raydium_cpmm",
      tokenMintAddress: mintPk.toBase58(),
      tokenName: "Hafnir Test Token",
      tokenSymbol: "HTT",
      decimals: 9,
      metadataUri: "https://hafnir.app/api/launchpad/metadata/launch_dev_fee_check",
      initialSupply: "1000000000",
      quoteMintAddress: SOLANA_WSOL_MINT,
      quoteSymbol: "SOL",
      poolAddress: poolPk.toBase58(),
      curveAddress: null,
      creationFeeAmountWei: "10000000",
      creationFeeEthPriceUsd: "100.00",
      creationFeeUsdAmount: "1.00",
      creationFeeRecipient: devnetTreasury.publicKey.toBase58(),
      launchStatus: "awaiting_signature",
    };

    mockDb.select.mockReturnValue({
      from: () => ({
        where: () => ({
          limit: async () => [launchRow],
        }),
      }),
    });

    const poolKeys = [
      creator.publicKey,
      mintPk,
      poolPk,
      RAYDIUM_CPMM_PROGRAM_IDS.devnet,
    ];
    const setupKeysNoTreasury = [creator.publicKey, mintPk];
    mockGetTransaction
      // First call: pool tx (txSignature)
      .mockResolvedValueOnce({
        blockTime: Math.floor(Date.now() / 1000),
        meta: {
          err: null,
          preBalances: [2 * LAMPORTS_PER_SOL, 0, 0, 0],
          postBalances: [1 * LAMPORTS_PER_SOL, 0, 0, 0],
        },
        transaction: {
          message: {
            header: { numRequiredSignatures: 1 },
            isAccountSigner: (i: number) => i === 0,
            getAccountKeys: () => ({
              length: poolKeys.length,
              get: (i: number) => poolKeys[i],
            }),
          },
        },
      })
      // Second call: setup tx (setupTxSignature) WITHOUT treasury credit
      .mockResolvedValueOnce({
        blockTime: Math.floor(Date.now() / 1000),
        meta: {
          err: null,
          preBalances: [2 * LAMPORTS_PER_SOL, 0],
          postBalances: [2 * LAMPORTS_PER_SOL - 10_000, 0],
        },
        transaction: {
          message: {
            header: { numRequiredSignatures: 1 },
            isAccountSigner: (i: number) => i === 0,
            getAccountKeys: () => ({
              length: setupKeysNoTreasury.length,
              get: (i: number) => setupKeysNoTreasury[i],
            }),
          },
        },
      });
    mockGetParsedAccountInfo.mockResolvedValue({
      value: {
        data: { parsed: { info: { mintAuthority: null, freezeAuthority: null } } },
      },
    });
    mockGetAccountInfo.mockResolvedValue({
      owner: RAYDIUM_CPMM_PROGRAM_IDS.devnet,
      data: Buffer.alloc(637),
    });

    const ledgerInsertSpy = vi.fn().mockReturnValue({
      onConflictDoNothing: vi.fn().mockResolvedValue(undefined),
    });
    mockDb.insert.mockReturnValue({ values: ledgerInsertSpy });

    const failedConf = await confirmSolanaTokenLaunch("user_1", {
      launchId: launchRow.id,
      txSignature: "8".repeat(88),
      setupTxSignature: "9".repeat(88),
    });
    expect(failedConf.ok).toBe(false);
    expect(ledgerInsertSpy).not.toHaveBeenCalled();

    // Now test successful Devnet fee verification & ledger recording
    const setupKeysWithTreasury = [
      creator.publicKey,
      devnetTreasury.publicKey,
      mintPk,
    ];
    mockGetTransaction
      .mockResolvedValueOnce({
        blockTime: Math.floor(Date.now() / 1000),
        meta: {
          err: null,
          preBalances: [2 * LAMPORTS_PER_SOL, 0, 0, 0],
          postBalances: [1 * LAMPORTS_PER_SOL, 0, 0, 0],
        },
        transaction: {
          message: {
            header: { numRequiredSignatures: 1 },
            isAccountSigner: (i: number) => i === 0,
            getAccountKeys: () => ({
              length: poolKeys.length,
              get: (i: number) => poolKeys[i],
            }),
          },
        },
      })
      .mockResolvedValueOnce({
        blockTime: Math.floor(Date.now() / 1000),
        meta: {
          err: null,
          preBalances: [2 * LAMPORTS_PER_SOL, 0, 0],
          postBalances: [2 * LAMPORTS_PER_SOL - 10_010_000, 10_000_000, 0],
        },
        transaction: {
          message: {
            header: { numRequiredSignatures: 1 },
            isAccountSigner: (i: number) => i === 0,
            getAccountKeys: () => ({
              length: setupKeysWithTreasury.length,
              get: (i: number) => setupKeysWithTreasury[i],
            }),
          },
        },
      });
    mockDb.update.mockReturnValue({
      set: () => ({
        where: () => ({
          returning: async () => [
            {
              ...launchRow,
              launchStatus: "confirmed",
              txSignature: "8".repeat(88),
              setupTxSignature: "9".repeat(88),
              confirmedAt: new Date(),
              createdAt: new Date(),
              updatedAt: new Date(),
            },
          ],
        }),
      }),
    });

    const okConf = await confirmSolanaTokenLaunch("user_1", {
      launchId: launchRow.id,
      txSignature: "8".repeat(88),
      setupTxSignature: "9".repeat(88),
    });
    expect(okConf.ok).toBe(true);
    if (okConf.ok) {
      expect(okConf.data.launchStatus).toBe("confirmed");
      expect(okConf.data.creationFeeAmountWei).toBe("10000000");
    }
    // Devnet launches verify the fee on-chain without polluting the mainnet-only platform_fee_ledger
    expect(ledgerInsertSpy).not.toHaveBeenCalled();
  });

  it("verifies Meteora DAMM v2 pool ownership during confirmSolanaTokenLaunch", async () => {
    const mintPk = (await Keypair.generate()).publicKey;
    const poolPk = (await Keypair.generate()).publicKey;
    const launchRow = {
      id: "launch_damm_v2_confirm",
      creatorUserId: "user_1",
      creatorWallet: creator.publicKey.toBase58(),
      network: "solana-devnet",
      launchMechanism: "instant_pool",
      launchPlatform: "hafnir",
      launchProvider: "meteora_damm_v2",
      tokenMintAddress: mintPk.toBase58(),
      tokenName: "DAMM v2 Token",
      tokenSymbol: "DAMM2",
      decimals: 9,
      metadataUri: "https://hafnir.app/api/launchpad/metadata/launch_damm_v2_confirm",
      initialSupply: "1000000000",
      quoteMintAddress: SOLANA_WSOL_MINT,
      quoteSymbol: "SOL",
      poolAddress: poolPk.toBase58(),
      curveAddress: null,
      creationFeeAmountWei: "10000000",
      creationFeeEthPriceUsd: "100.00",
      creationFeeUsdAmount: "1.00",
      creationFeeRecipient: devnetTreasury.publicKey.toBase58(),
      launchStatus: "awaiting_signature",
    };

    mockDb.select.mockReturnValue({
      from: () => ({
        where: () => ({
          limit: async () => [launchRow],
        }),
      }),
    });

    const poolKeys = [
      creator.publicKey,
      mintPk,
      poolPk,
      METEORA_DAMM_V2_PROGRAM_ID,
    ];
    const setupKeys = [creator.publicKey, devnetTreasury.publicKey, mintPk];
    mockGetTransaction
      .mockResolvedValueOnce({
        blockTime: Math.floor(Date.now() / 1000),
        meta: {
          err: null,
          preBalances: [2 * LAMPORTS_PER_SOL, 0, 0, 0],
          postBalances: [1985_000_000, 0, 0, 0],
        },
        transaction: {
          message: {
            header: { numRequiredSignatures: 1 },
            isAccountSigner: (i: number) => i === 0,
            getAccountKeys: () => ({
              length: poolKeys.length,
              get: (i: number) => poolKeys[i],
            }),
          },
        },
      })
      .mockResolvedValueOnce({
        blockTime: Math.floor(Date.now() / 1000),
        meta: {
          err: null,
          preBalances: [2 * LAMPORTS_PER_SOL, 0, 0],
          postBalances: [2 * LAMPORTS_PER_SOL - 10_010_000, 10_000_000, 0],
        },
        transaction: {
          message: {
            header: { numRequiredSignatures: 1 },
            isAccountSigner: (i: number) => i === 0,
            getAccountKeys: () => ({
              length: setupKeys.length,
              get: (i: number) => setupKeys[i],
            }),
          },
        },
      });
    mockGetParsedAccountInfo.mockResolvedValue({
      value: {
        data: { parsed: { info: { mintAuthority: null, freezeAuthority: null } } },
      },
    });
    mockGetAccountInfo.mockResolvedValue({
      owner: METEORA_DAMM_V2_PROGRAM_ID,
      data: Buffer.alloc(1112),
    });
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
              ...launchRow,
              launchStatus: "confirmed",
              txSignature: "6".repeat(88),
              setupTxSignature: "7".repeat(88),
              confirmedAt: new Date(),
              createdAt: new Date(),
              updatedAt: new Date(),
            },
          ],
        }),
      }),
    });

    const conf = await confirmSolanaTokenLaunch("user_1", {
      launchId: launchRow.id,
      txSignature: "6".repeat(88),
      setupTxSignature: "7".repeat(88),
    });
    expect(conf.ok).toBe(true);
    if (conf.ok) {
      expect(conf.data.launchProvider).toBe("meteora_damm_v2");
      expect(conf.data.poolAddress).toBe(poolPk.toBase58());
    }
  });

  it("enforces server-side idempotency per launch intent, handles concurrent 23505 race, and allows distinct intents with the same name/ticker", async () => {
    const storedRows = new Map<string, Record<string, unknown>>();
    mockDb.select.mockImplementation(() => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            // Return the first stored row if any matches
            const first = Array.from(storedRows.values())[0];
            return first ? [first] : [];
          },
        }),
      }),
    }));
    mockDb.insert.mockImplementation(() => ({
      values: vi.fn(async (val: Record<string, unknown>) => {
        if (storedRows.has(String(val.idempotencyKey))) {
          const err = new Error("duplicate key value violates unique constraint");
          (err as { code?: string }).code = "23505";
          throw err;
        }
        storedRows.set(String(val.idempotencyKey), {
          ...val,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      }),
    }));

    const intentA = "intent_same_a_123456";
    const first = await prepareSolanaTokenLaunch(
      "user_1",
      { ...baseDevnetInput(), idempotencyKey: intentA },
      "https://hafnir.app",
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    // Duplicate retry with same idempotencyKey returns identical launchId & mint
    const dup = await prepareSolanaTokenLaunch(
      "user_1",
      { ...baseDevnetInput(), idempotencyKey: intentA },
      "https://hafnir.app",
    );
    expect(dup.ok).toBe(true);
    if (dup.ok) {
      expect(dup.data.launchId).toBe(first.data.launchId);
      expect(dup.data.tokenMintAddress).toBe(first.data.tokenMintAddress);
    }

    // Separate intent with exact same name/ticker creates a distinct launch
    storedRows.clear();
    const intentB = "intent_same_b_654321";
    const second = await prepareSolanaTokenLaunch(
      "user_1",
      { ...baseDevnetInput(), idempotencyKey: intentB },
      "https://hafnir.app",
    );
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.data.launchId).not.toBe(first.data.launchId);
      expect(second.data.tokenMintAddress).not.toBe(first.data.tokenMintAddress);
    }
  });

  it("reconciles Step 1 fee payment, marks recovery_required on Step 2 failure, and resumes without charging a second $1 fee", async () => {
    const mintPk = (await Keypair.generate()).publicKey;
    const launchRow: Record<string, unknown> = {
      id: "launch_resume_1",
      creatorUserId: "user_1",
      creatorWallet: creator.publicKey.toBase58(),
      network: "solana-devnet",
      launchMechanism: "instant_pool",
      launchPlatform: "hafnir",
      launchProvider: "meteora_damm_v2",
      tokenMintAddress: mintPk.toBase58(),
      tokenName: "Resume Token",
      tokenSymbol: "RSM",
      decimals: 9,
      metadataUri: "https://hafnir.app/api/launchpad/metadata/launch_resume_1",
      initialSupply: "1000000000",
      quoteMintAddress: SOLANA_WSOL_MINT,
      quoteSymbol: "SOL",
      poolAddress: null,
      curveAddress: null,
      creationFeeAmountWei: "10000000",
      creationFeeEthPriceUsd: "100.00",
      creationFeeUsdAmount: "1.00",
      creationFeeRecipient: devnetTreasury.publicKey.toBase58(),
      idempotencyKey: "user_1:intent_resume_1",
      feeStatus: "awaiting_signature",
      launchStatus: "awaiting_signature",
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    mockDb.select.mockImplementation(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [launchRow],
        }),
      }),
    }));

    const setupKeys = [creator.publicKey, devnetTreasury.publicKey, mintPk];
    mockGetTransaction.mockResolvedValueOnce({
      blockTime: Math.floor(Date.now() / 1000),
      meta: {
        err: null,
        preBalances: [2 * LAMPORTS_PER_SOL, 0, 0],
        postBalances: [2 * LAMPORTS_PER_SOL - 10_010_000, 10_000_000, 0],
      },
      transaction: {
        message: {
          header: { numRequiredSignatures: 1 },
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: () => ({
            length: setupKeys.length,
            get: (i: number) => setupKeys[i],
          }),
        },
      },
    });

    mockDb.update.mockImplementation(() => ({
      set: (patch: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => {
            Object.assign(launchRow, patch);
            return [launchRow];
          },
        }),
      }),
    }));

    const recFee = await reconcileSolanaLaunch("user_1", {
      action: "record_setup_fee",
      launchId: "launch_resume_1",
      setupTxSignature: "4".repeat(88),
    });
    expect(recFee.ok).toBe(true);
    expect(launchRow.feeStatus).toBe("paid");

    // Step 2 fails -> feeStatus becomes recovery_required (never unpaid/expired)
    const recFail = await reconcileSolanaLaunch("user_1", {
      action: "mark_failed",
      launchId: "launch_resume_1",
      reason: "Pool init RPC timeout",
      expired: false,
    });
    expect(recFail.ok).toBe(true);
    expect(launchRow.feeStatus).toBe("recovery_required");

    // Resume via prepareSolanaTokenLaunch with same idempotencyKey -> NO Step 1 fee tx!
    const resumed = await prepareSolanaTokenLaunch(
      "user_1",
      {
        ...baseDevnetInput(),
        idempotencyKey: "intent_resume_1",
        forceRefresh: true,
      },
      "https://hafnir.app",
    );
    expect(resumed.ok).toBe(true);
    if (!resumed.ok) return;
    expect(resumed.data.resumedFromFeePaid).toBe(true);
    expect(resumed.data.creationFee).toBeUndefined();
    expect(resumed.data.launchId).toBe("launch_resume_1");
    expect(resumed.data.tokenMintAddress).toBe(mintPk.toBase58());
    // Only Step 2 (pool init) + Step 3 (initial buy), NO Step 1 treasury transfer
    expect(resumed.data.serializedTransactions).toHaveLength(2);
    const treasuryAddr = devnetTreasury.publicKey.toBase58();
    for (const b64 of resumed.data.serializedTransactions) {
      const tx = Transaction.from(Buffer.from(b64, "base64"));
      expect(
        tx.instructions.some((ix) =>
          ix.keys.some((k) => k.pubkey.toBase58() === treasuryAddr),
        ),
      ).toBe(false);
    }
  });

  it("still returns ok when post-confirmation activity recording fails after DB confirmation", async () => {
    const mintPk = (await Keypair.generate()).publicKey;
    const poolPk = (await Keypair.generate()).publicKey;
    const launchRow = {
      id: "launch_post_err",
      creatorUserId: "user_1",
      creatorWallet: creator.publicKey.toBase58(),
      network: "solana-devnet",
      launchMechanism: "instant_pool",
      launchPlatform: "hafnir",
      launchProvider: "meteora_damm_v2",
      tokenMintAddress: mintPk.toBase58(),
      tokenName: "Post Error Token",
      tokenSymbol: "POST",
      decimals: 9,
      metadataUri: "https://hafnir.app/api/launchpad/metadata/launch_post_err",
      initialSupply: "1000000000",
      quoteMintAddress: SOLANA_WSOL_MINT,
      quoteSymbol: "SOL",
      poolAddress: poolPk.toBase58(),
      curveAddress: null,
      creationFeeAmountWei: "10000000",
      creationFeeEthPriceUsd: "100.00",
      creationFeeUsdAmount: "1.00",
      creationFeeRecipient: devnetTreasury.publicKey.toBase58(),
      feeStatus: "awaiting_signature",
      launchStatus: "awaiting_signature",
    };
    mockDb.select.mockReturnValue({
      from: () => ({
        where: () => ({
          limit: async () => [launchRow],
        }),
      }),
    });
    const poolKeys = [
      creator.publicKey,
      mintPk,
      poolPk,
      METEORA_DAMM_V2_PROGRAM_ID,
    ];
    const setupKeys = [creator.publicKey, devnetTreasury.publicKey, mintPk];
    mockGetTransaction
      .mockResolvedValueOnce({
        blockTime: Math.floor(Date.now() / 1000),
        meta: {
          err: null,
          preBalances: [2 * LAMPORTS_PER_SOL, 0, 0, 0],
          postBalances: [1985_000_000, 0, 0, 0],
        },
        transaction: {
          message: {
            header: { numRequiredSignatures: 1 },
            isAccountSigner: (i: number) => i === 0,
            getAccountKeys: () => ({
              length: poolKeys.length,
              get: (i: number) => poolKeys[i],
            }),
          },
        },
      })
      .mockResolvedValueOnce({
        blockTime: Math.floor(Date.now() / 1000),
        meta: {
          err: null,
          preBalances: [2 * LAMPORTS_PER_SOL, 0, 0],
          postBalances: [2 * LAMPORTS_PER_SOL - 10_010_000, 10_000_000, 0],
        },
        transaction: {
          message: {
            header: { numRequiredSignatures: 1 },
            isAccountSigner: (i: number) => i === 0,
            getAccountKeys: () => ({
              length: setupKeys.length,
              get: (i: number) => setupKeys[i],
            }),
          },
        },
      });
    mockGetParsedAccountInfo.mockResolvedValue({
      value: {
        data: { parsed: { info: { mintAuthority: null, freezeAuthority: null } } },
      },
    });
    mockGetAccountInfo.mockResolvedValue({
      owner: METEORA_DAMM_V2_PROGRAM_ID,
      data: Buffer.alloc(1112),
    });
    mockDb.update.mockReturnValue({
      set: () => ({
        where: () => ({
          returning: async () => [
            {
              ...launchRow,
              launchStatus: "confirmed",
              feeStatus: "paid",
              txSignature: "6".repeat(88),
              confirmedAt: new Date(),
              createdAt: new Date(),
              updatedAt: new Date(),
            },
          ],
        }),
      }),
    });
    mockRecordActivity.mockRejectedValueOnce(new Error("Activity service down"));

    const conf = await confirmSolanaTokenLaunch("user_1", {
      launchId: launchRow.id,
      txSignature: "6".repeat(88),
      setupTxSignature: "7".repeat(88),
    });
    expect(conf.ok).toBe(true);
    if (conf.ok) {
      expect(conf.data.launchStatus).toBe("confirmed");
    }
  });

  it("derives Meteora DAMM v2 swap ATAs and program keys for both Tokenkeg and Token-2022, and validates pool/vault ownership", async () => {
    const tokenAMint = (await Keypair.generate()).publicKey;
    const tokenBMint = new PublicKey(SOLANA_WSOL_MINT);

    const token2022SwapIx = await createMeteoraDammV2SwapInstruction({
      payer: creator.publicKey,
      tokenAMint,
      tokenBMint,
      inputMint: tokenBMint,
      outputMint: tokenAMint,
      amountIn: BigInt(100_000_000),
      minimumAmountOut: BigInt(1),
      tokenAProgram: TOKEN_2022_PROGRAM_ID,
      tokenBProgram: SPL_TOKEN_PROGRAM_ID,
    });

    const expectedInputAta = await findAssociatedTokenAddress(
      creator.publicKey,
      tokenBMint,
      SPL_TOKEN_PROGRAM_ID,
    );
    const expectedOutputAta = await findAssociatedTokenAddress(
      creator.publicKey,
      tokenAMint,
      TOKEN_2022_PROGRAM_ID,
    );
    expect(token2022SwapIx.keys[2].pubkey.toBase58()).toBe(
      expectedInputAta.toBase58(),
    );
    expect(token2022SwapIx.keys[3].pubkey.toBase58()).toBe(
      expectedOutputAta.toBase58(),
    );
    expect(token2022SwapIx.keys[9].pubkey.toBase58()).toBe(
      TOKEN_2022_PROGRAM_ID.toBase58(),
    );
    expect(token2022SwapIx.keys[10].pubkey.toBase58()).toBe(
      SPL_TOKEN_PROGRAM_ID.toBase58(),
    );

    const dammAddrs = await findMeteoraDammV2Addresses({
      tokenAMint,
      tokenBMint,
    });

    const validCheck = await verifyMeteoraDammV2PoolAndVaults(
      {
        getAccountInfo: async (pk) => {
          if (pk.equals(dammAddrs.pool)) {
            return { owner: METEORA_DAMM_V2_PROGRAM_ID };
          }
          if (pk.equals(dammAddrs.tokenAVault)) {
            return { owner: TOKEN_2022_PROGRAM_ID };
          }
          return { owner: SPL_TOKEN_PROGRAM_ID };
        },
      },
      {
        pool: dammAddrs.pool,
        tokenAVault: dammAddrs.tokenAVault,
        tokenBVault: dammAddrs.tokenBVault,
        tokenAProgram: TOKEN_2022_PROGRAM_ID,
        tokenBProgram: SPL_TOKEN_PROGRAM_ID,
      },
    );
    expect(validCheck).toEqual({ ok: true });

    const wrongPoolOwner = await verifyMeteoraDammV2PoolAndVaults(
      {
        getAccountInfo: async (pk) => {
          if (pk.equals(dammAddrs.pool)) {
            return {
              owner: new PublicKey("11111111111111111111111111111111"),
            };
          }
          return { owner: SPL_TOKEN_PROGRAM_ID };
        },
      },
      {
        pool: dammAddrs.pool,
        tokenAVault: dammAddrs.tokenAVault,
        tokenBVault: dammAddrs.tokenBVault,
      },
    );
    expect(wrongPoolOwner.ok).toBe(false);
    if (!wrongPoolOwner.ok) {
      expect(wrongPoolOwner.error).toContain(dammAddrs.pool.toBase58());
      expect(wrongPoolOwner.error).toContain(
        METEORA_DAMM_V2_PROGRAM_ID.toBase58(),
      );
    }
  });

  it("skips Step 1 and Step 2 when resuming a fee-paid launch whose pool is already initialized on-chain", async () => {
    const mintPk = (await Keypair.generate()).publicKey;
    const dammAddrs = await findMeteoraDammV2Addresses({
      tokenAMint: mintPk,
      tokenBMint: new PublicKey(SOLANA_WSOL_MINT),
    });
    const launchRow: Record<string, unknown> = {
      id: "launch_pool_exists_resume",
      creatorUserId: "user_1",
      creatorWallet: creator.publicKey.toBase58(),
      network: "solana-devnet",
      launchMechanism: "instant_pool",
      launchPlatform: "hafnir",
      launchProvider: "meteora_damm_v2",
      tokenMintAddress: mintPk.toBase58(),
      tokenName: "Pool Exists Token",
      tokenSymbol: "PEX",
      decimals: 9,
      metadataUri:
        "https://hafnir.app/api/launchpad/metadata/launch_pool_exists_resume",
      initialSupply: "1000000000",
      quoteMintAddress: SOLANA_WSOL_MINT,
      quoteSymbol: "SOL",
      poolAddress: dammAddrs.pool.toBase58(),
      curveAddress: null,
      creationFeeAmountWei: "10000000",
      creationFeeEthPriceUsd: "100.00",
      creationFeeUsdAmount: "1.00",
      creationFeeRecipient: devnetTreasury.publicKey.toBase58(),
      idempotencyKey: "user_1:intent_pool_exists",
      feeStatus: "paid",
      launchStatus: "failed",
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    mockDb.select.mockImplementation(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [launchRow],
        }),
      }),
    }));
    mockDb.update.mockImplementation(() => ({
      set: () => ({
        where: async () => undefined,
      }),
    }));
    mockGetAccountInfo.mockResolvedValue({
      owner: METEORA_DAMM_V2_PROGRAM_ID,
      data: Buffer.alloc(1112),
    });

    const resumed = await prepareSolanaTokenLaunch(
      "user_1",
      {
        ...baseDevnetInput(),
        idempotencyKey: "intent_pool_exists",
        forceRefresh: true,
      },
      "https://hafnir.app",
    );
    expect(resumed.ok).toBe(true);
    if (!resumed.ok) return;
    expect(resumed.data.resumedFromFeePaid).toBe(true);
    expect(resumed.data.transactionStepKinds).toEqual(["initial_buy"]);
    expect(resumed.data.serializedTransactions).toHaveLength(1);
    expect(resumed.data.creationFee).toBeUndefined();
  });

  it("inspectAndPrepareLaunchRecovery: resumes pool_init after fee+mint without duplicate $1 fee (gm gm scenario)", async () => {
    const mintPk = (await Keypair.generate()).publicKey;
    const dammAddrs = await findMeteoraDammV2Addresses({
      tokenAMint: mintPk,
      tokenBMint: new PublicKey(SOLANA_WSOL_MINT),
    });
    const launchRow: Record<string, unknown> = {
      id: "launch_gmgm_recover",
      creatorUserId: "user_1",
      creatorWallet: creator.publicKey.toBase58(),
      network: "solana-devnet",
      launchMechanism: "instant_pool",
      launchPlatform: "hafnir",
      launchProvider: "meteora_damm_v2",
      tokenMintAddress: mintPk.toBase58(),
      tokenName: "gm gm",
      tokenSymbol: "GMGM",
      decimals: 9,
      metadataUri:
        "https://hafnir.app/api/launchpad/metadata/launch_gmgm_recover",
      initialSupply: "1000000000",
      initialLiquidity: "0.2",
      initialBuyAmount: "0.1",
      quoteMintAddress: SOLANA_WSOL_MINT,
      quoteSymbol: "SOL",
      poolAddress: dammAddrs.pool.toBase58(),
      curveAddress: null,
      creationFeeAmountWei: "10000000",
      creationFeeEthPriceUsd: "100.00",
      creationFeeUsdAmount: "1.00",
      creationFeeRecipient: devnetTreasury.publicKey.toBase58(),
      setupTxSignature: "2".repeat(88),
      txSignature: null,
      initialBuyTxSignature: null,
      idempotencyKey: null, // legacy row backfill check
      feeStatus: "paid",
      launchStatus: "awaiting_signature",
      preparedPayloadJson: JSON.stringify({
        launchMechanism: "instant_pool",
        launchProvider: "meteora_damm_v2",
        authoritiesRevoked: true,
        decimals: 9,
        initialSupply: "1000000000",
        initialLiquiditySol: "0.2",
        initialBuySol: "0.1",
      }),
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    mockDb.select.mockImplementation(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [launchRow],
        }),
      }),
    }));
    mockDb.update.mockImplementation(() => ({
      set: (patch: Record<string, unknown>) => ({
        where: async () => {
          Object.assign(launchRow, patch);
          return undefined;
        },
      }),
    }));

    const setupKeys = [creator.publicKey, devnetTreasury.publicKey, mintPk];
    mockGetTransaction.mockResolvedValue({
      blockTime: Math.floor(Date.now() / 1000),
      meta: {
        err: null,
        preBalances: [2 * LAMPORTS_PER_SOL, 0, 0],
        postBalances: [2 * LAMPORTS_PER_SOL - 10_010_000, 10_000_000, 0],
      },
      transaction: {
        message: {
          header: { numRequiredSignatures: 1 },
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: () => ({
            length: setupKeys.length,
            get: (i: number) => setupKeys[i],
          }),
        },
      },
    });

    // Mint exists on-chain, pool is uninitialized
    mockGetParsedAccountInfo.mockImplementation(async (pk: PublicKey) => {
      if (pk.equals(mintPk)) {
        return {
          value: {
            owner: SPL_TOKEN_PROGRAM_ID,
            data: { parsed: { info: { decimals: 9 } } },
          },
        };
      }
      return { value: null };
    });
    mockGetAccountInfo.mockImplementation(async (pk: PublicKey) => {
      if (pk.equals(mintPk)) {
        return {
          owner: SPL_TOKEN_PROGRAM_ID,
          data: Buffer.alloc(82),
        };
      }
      return null;
    });

    const res = await inspectAndPrepareLaunchRecovery(
      "user_1",
      { launchId: "launch_gmgm_recover", prepareTransactions: true },
      "https://hafnir.app",
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.nextAction).toBe("resume_pool_init");
    expect(res.data.launch.idempotencyKey).toBe(
      "user_1:recover_launch_gmgm_recover",
    );
    expect(res.data.steps.find((s) => s.kind === "setup")?.status).toBe(
      "confirmed",
    );
    expect(res.data.steps.find((s) => s.kind === "pool_init")?.status).toBe(
      "missing",
    );
    expect(res.data.steps.find((s) => s.kind === "initial_buy")?.status).toBe(
      "missing",
    );
    expect(res.data.preparedResume).toBeTruthy();
    expect(res.data.preparedResume?.launchId).toBe("launch_gmgm_recover");
    expect(res.data.preparedResume?.resumedFromFeePaid).toBe(true);
    expect(res.data.preparedResume?.creationFee).toBeUndefined();
    expect(res.data.preparedResume?.transactionStepKinds).toEqual([
      "pool_init",
      "initial_buy",
    ]);
  });

  it("inspectAndPrepareLaunchRecovery: resumes ONLY initial_buy when pool_init succeeded on-chain", async () => {
    const mintPk = (await Keypair.generate()).publicKey;
    const dammAddrs = await findMeteoraDammV2Addresses({
      tokenAMint: mintPk,
      tokenBMint: new PublicKey(SOLANA_WSOL_MINT),
    });
    const launchRow: Record<string, unknown> = {
      id: "launch_step3_recover",
      creatorUserId: "user_1",
      creatorWallet: creator.publicKey.toBase58(),
      network: "solana-devnet",
      launchMechanism: "instant_pool",
      launchPlatform: "hafnir",
      launchProvider: "meteora_damm_v2",
      tokenMintAddress: mintPk.toBase58(),
      tokenName: "Step3 Recover",
      tokenSymbol: "S3R",
      decimals: 9,
      metadataUri:
        "https://hafnir.app/api/launchpad/metadata/launch_step3_recover",
      initialSupply: "1000000000",
      initialLiquidity: "0.2",
      initialBuyAmount: "0.1",
      quoteMintAddress: SOLANA_WSOL_MINT,
      quoteSymbol: "SOL",
      poolAddress: dammAddrs.pool.toBase58(),
      curveAddress: null,
      creationFeeAmountWei: "10000000",
      creationFeeEthPriceUsd: "100.00",
      creationFeeUsdAmount: "1.00",
      creationFeeRecipient: devnetTreasury.publicKey.toBase58(),
      setupTxSignature: "2".repeat(88),
      txSignature: "3".repeat(88),
      initialBuyTxSignature: null,
      idempotencyKey: "user_1:intent_step3_recover",
      feeStatus: "paid",
      launchStatus: "failed",
      preparedPayloadJson: JSON.stringify({
        launchMechanism: "instant_pool",
        launchProvider: "meteora_damm_v2",
        authoritiesRevoked: true,
        decimals: 9,
        initialSupply: "1000000000",
        initialLiquiditySol: "0.2",
        initialBuySol: "0.1",
      }),
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    mockDb.select.mockImplementation(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [launchRow],
        }),
      }),
    }));
    mockDb.update.mockImplementation(() => ({
      set: (patch: Record<string, unknown>) => ({
        where: async () => {
          Object.assign(launchRow, patch);
          return undefined;
        },
      }),
    }));

    const setupKeys = [creator.publicKey, devnetTreasury.publicKey, mintPk];
    mockGetTransaction.mockImplementation(async (sig: string) => {
      if (sig === "2".repeat(88)) {
        return {
          blockTime: Math.floor(Date.now() / 1000),
          meta: {
            err: null,
            preBalances: [2 * LAMPORTS_PER_SOL, 0, 0],
            postBalances: [2 * LAMPORTS_PER_SOL - 10_010_000, 10_000_000, 0],
          },
          transaction: {
            message: {
              header: { numRequiredSignatures: 1 },
              isAccountSigner: (i: number) => i === 0,
              getAccountKeys: () => ({
                length: setupKeys.length,
                get: (i: number) => setupKeys[i],
              }),
            },
          },
        };
      }
      return {
        blockTime: Math.floor(Date.now() / 1000),
        meta: { err: null },
        transaction: {
          message: {
            header: { numRequiredSignatures: 1 },
            isAccountSigner: (i: number) => i === 0,
            getAccountKeys: () => ({
              length: setupKeys.length,
              get: (i: number) => setupKeys[i],
            }),
          },
        },
      };
    });

    mockGetParsedAccountInfo.mockImplementation(async (pk: PublicKey) => {
      if (pk.equals(mintPk)) {
        return {
          value: {
            owner: SPL_TOKEN_PROGRAM_ID,
            data: { parsed: { info: { decimals: 9 } } },
          },
        };
      }
      return { value: null };
    });
    mockGetAccountInfo.mockImplementation(async (pk: PublicKey) => {
      if (pk.equals(mintPk)) {
        return { owner: SPL_TOKEN_PROGRAM_ID, data: Buffer.alloc(82) };
      }
      if (pk.equals(dammAddrs.pool)) {
        return { owner: METEORA_DAMM_V2_PROGRAM_ID, data: Buffer.alloc(1112) };
      }
      return null;
    });

    const res = await inspectAndPrepareLaunchRecovery(
      "user_1",
      { launchId: "launch_step3_recover", prepareTransactions: true },
      "https://hafnir.app",
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.nextAction).toBe("resume_initial_buy");
    expect(res.data.steps.find((s) => s.kind === "setup")?.status).toBe(
      "confirmed",
    );
    expect(res.data.steps.find((s) => s.kind === "pool_init")?.status).toBe(
      "confirmed",
    );
    expect(res.data.steps.find((s) => s.kind === "initial_buy")?.status).toBe(
      "missing",
    );
    expect(res.data.preparedResume?.transactionStepKinds).toEqual([
      "initial_buy",
    ]);
    expect(res.data.preparedResume?.creationFee).toBeUndefined();
  });

  it("inspectAndPrepareLaunchRecovery: reconciles & marks confirmed when all on-chain steps succeeded despite missing DB confirmation", async () => {
    const mintPk = (await Keypair.generate()).publicKey;
    const dammAddrs = await findMeteoraDammV2Addresses({
      tokenAMint: mintPk,
      tokenBMint: new PublicKey(SOLANA_WSOL_MINT),
    });
    const launchRow: Record<string, unknown> = {
      id: "launch_timeout_reconcile",
      creatorUserId: "user_1",
      creatorWallet: creator.publicKey.toBase58(),
      network: "solana-devnet",
      launchMechanism: "instant_pool",
      launchPlatform: "hafnir",
      launchProvider: "meteora_damm_v2",
      tokenMintAddress: mintPk.toBase58(),
      tokenName: "Timeout Token",
      tokenSymbol: "TOT",
      decimals: 9,
      metadataUri:
        "https://hafnir.app/api/launchpad/metadata/launch_timeout_reconcile",
      initialSupply: "1000000000",
      initialLiquidity: "0.2",
      initialBuyAmount: null,
      quoteMintAddress: SOLANA_WSOL_MINT,
      quoteSymbol: "SOL",
      poolAddress: dammAddrs.pool.toBase58(),
      curveAddress: null,
      creationFeeAmountWei: "10000000",
      creationFeeEthPriceUsd: "100.00",
      creationFeeUsdAmount: "1.00",
      creationFeeRecipient: devnetTreasury.publicKey.toBase58(),
      setupTxSignature: null, // unrecorded! Should be recovered via getSignaturesForAddress
      txSignature: null, // unrecorded! Should be recovered via getSignaturesForAddress
      initialBuyTxSignature: null,
      idempotencyKey: "user_1:intent_timeout",
      feeStatus: "awaiting_signature",
      launchStatus: "awaiting_signature",
      preparedPayloadJson: JSON.stringify({
        launchMechanism: "instant_pool",
        launchProvider: "meteora_damm_v2",
        authoritiesRevoked: true,
        decimals: 9,
        initialSupply: "1000000000",
        initialLiquiditySol: "0.2",
      }),
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    mockDb.select.mockImplementation(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [launchRow],
        }),
      }),
    }));
    mockDb.update.mockImplementation(() => ({
      set: (patch: Record<string, unknown>) => ({
        where: () => {
          Object.assign(launchRow, patch);
          return {
            returning: async () => [launchRow],
          };
        },
      }),
    }));

    const recoveredSetupSig = "5".repeat(88);
    const recoveredPoolSig = "6".repeat(88);
    mockGetSignaturesForAddress.mockImplementation(async (pk: PublicKey) => {
      if (pk.equals(mintPk)) {
        return [{ signature: recoveredSetupSig, err: null }];
      }
      if (pk.equals(dammAddrs.pool)) {
        return [{ signature: recoveredPoolSig, err: null }];
      }
      return [];
    });

    const setupKeys = [creator.publicKey, devnetTreasury.publicKey, mintPk];
    const poolKeys = [
      creator.publicKey,
      dammAddrs.pool,
      mintPk,
      METEORA_DAMM_V2_PROGRAM_ID,
    ];
    mockGetTransaction.mockImplementation(async (sig: string) => {
      if (sig === recoveredSetupSig) {
        return {
          blockTime: Math.floor(Date.now() / 1000),
          meta: {
            err: null,
            preBalances: [2 * LAMPORTS_PER_SOL, 0, 0],
            postBalances: [2 * LAMPORTS_PER_SOL - 10_010_000, 10_000_000, 0],
          },
          transaction: {
            message: {
              header: { numRequiredSignatures: 1 },
              isAccountSigner: (i: number) => i === 0,
              getAccountKeys: () => ({
                length: setupKeys.length,
                get: (i: number) => setupKeys[i],
              }),
            },
          },
        };
      }
      return {
        blockTime: Math.floor(Date.now() / 1000),
        meta: { err: null },
        transaction: {
          message: {
            header: { numRequiredSignatures: 1 },
            isAccountSigner: (i: number) => i === 0,
            getAccountKeys: () => ({
              length: poolKeys.length,
              get: (i: number) => poolKeys[i],
            }),
          },
        },
      };
    });

    mockGetParsedAccountInfo.mockImplementation(async (pk: PublicKey) => {
      if (pk.equals(mintPk)) {
        return {
          value: {
            owner: SPL_TOKEN_PROGRAM_ID,
            data: { parsed: { info: { decimals: 9 } } },
          },
        };
      }
      return { value: null };
    });
    mockGetAccountInfo.mockImplementation(async (pk: PublicKey) => {
      if (pk.equals(mintPk)) {
        return { owner: SPL_TOKEN_PROGRAM_ID, data: Buffer.alloc(82) };
      }
      if (pk.equals(dammAddrs.pool)) {
        return { owner: METEORA_DAMM_V2_PROGRAM_ID, data: Buffer.alloc(1112) };
      }
      return null;
    });

    const res = await inspectAndPrepareLaunchRecovery(
      "user_1",
      { launchId: "launch_timeout_reconcile", prepareTransactions: false },
      "https://hafnir.app",
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.nextAction).toBe("reconcile_complete");
    expect(res.data.launch.launchStatus).toBe("confirmed");
    expect(res.data.launch.feeStatus).toBe("paid");
    expect(res.data.steps.find((s) => s.kind === "setup")?.signature).toBe(
      recoveredSetupSig,
    );
    expect(res.data.steps.find((s) => s.kind === "pool_init")?.signature).toBe(
      recoveredPoolSig,
    );
    expect(res.data.preparedResume).toBeNull();
  });

  it("inspectAndPrepareLaunchRecovery: returns recovery_blocked when RPC verification fails", async () => {
    const mintPk = (await Keypair.generate()).publicKey;
    const launchRow: Record<string, unknown> = {
      id: "launch_rpc_down",
      creatorUserId: "user_1",
      creatorWallet: creator.publicKey.toBase58(),
      network: "solana-devnet",
      launchMechanism: "instant_pool",
      launchPlatform: "hafnir",
      launchProvider: "meteora_damm_v2",
      tokenMintAddress: mintPk.toBase58(),
      tokenName: "RPC Down",
      tokenSymbol: "RPCD",
      decimals: 9,
      metadataUri:
        "https://hafnir.app/api/launchpad/metadata/launch_rpc_down",
      initialSupply: "1000000000",
      initialLiquidity: "0.2",
      initialBuyAmount: null,
      quoteMintAddress: SOLANA_WSOL_MINT,
      quoteSymbol: "SOL",
      poolAddress: null,
      curveAddress: null,
      creationFeeAmountWei: "10000000",
      creationFeeEthPriceUsd: "100.00",
      creationFeeUsdAmount: "1.00",
      creationFeeRecipient: devnetTreasury.publicKey.toBase58(),
      setupTxSignature: null,
      txSignature: null,
      initialBuyTxSignature: null,
      idempotencyKey: "user_1:intent_rpc_down",
      feeStatus: "awaiting_signature",
      launchStatus: "awaiting_signature",
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    mockDb.select.mockImplementation(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [launchRow],
        }),
      }),
    }));
    mockGetParsedAccountInfo.mockRejectedValue(new Error("RPC 503 unavailable"));
    mockGetAccountInfo.mockRejectedValue(new Error("RPC 503 unavailable"));

    const res = await inspectAndPrepareLaunchRecovery(
      "user_1",
      { launchId: "launch_rpc_down", prepareTransactions: true },
      "https://hafnir.app",
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.nextAction).toBe("recovery_blocked");
    expect(res.data.preparedResume).toBeNull();
  });

  it("inspectAndPrepareLaunchRecovery: independently verifies confirmed Gateio ($GIO) launch on-chain instead of blindly trusting DB", async () => {
    const mintPk = (await Keypair.generate()).publicKey;
    const dammAddrs = await findMeteoraDammV2Addresses({
      tokenAMint: mintPk,
      tokenBMint: new PublicKey(SOLANA_WSOL_MINT),
    });
    const setupSig = "U".repeat(88);
    const poolSig = "3".repeat(88);
    const buySig = "5".repeat(88);
    const launchRow: Record<string, unknown> = {
      id: "launch_510843c1-1f7c-4eb3-a0cd-c7c701c73f3f",
      creatorUserId: "user_1",
      creatorWallet: creator.publicKey.toBase58(),
      network: "solana-devnet",
      launchMechanism: "instant_pool",
      launchPlatform: "hafnir",
      launchProvider: "meteora_damm_v2",
      tokenMintAddress: mintPk.toBase58(),
      tokenName: "Gateio",
      tokenSymbol: "GIO",
      decimals: 9,
      metadataUri:
        "https://hafnir.app/api/launchpad/metadata/launch_510843c1-1f7c-4eb3-a0cd-c7c701c73f3f",
      initialSupply: "1000000000",
      initialLiquidity: "0.01",
      initialBuyAmount: "0.1",
      quoteMintAddress: SOLANA_WSOL_MINT,
      quoteSymbol: "SOL",
      poolAddress: dammAddrs.pool.toBase58(),
      curveAddress: null,
      creationFeeAmountWei: "10000000",
      creationFeeEthPriceUsd: "100.00",
      creationFeeUsdAmount: "1.00",
      creationFeeRecipient: devnetTreasury.publicKey.toBase58(),
      setupTxSignature: setupSig,
      creationFeeTxHash: setupSig,
      txSignature: poolSig,
      initialBuyTxSignature: buySig,
      idempotencyKey: "user_1:intent_gateio",
      feeStatus: "paid",
      launchStatus: "confirmed",
      errorMessage: null,
      confirmedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    mockDb.select.mockImplementation(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [launchRow],
        }),
      }),
    }));
    mockGetParsedAccountInfo.mockResolvedValue({
      value: {
        owner: SPL_TOKEN_PROGRAM_ID,
        data: { parsed: { info: { decimals: 9 } } },
      },
    });
    mockGetAccountInfo.mockImplementation(async (pk: PublicKey) => {
      if (pk.equals(dammAddrs.pool)) {
        return { owner: METEORA_DAMM_V2_PROGRAM_ID, data: Buffer.alloc(1112) };
      }
      return null;
    });
    const setupKeys = [creator.publicKey, devnetTreasury.publicKey, mintPk];
    mockGetTransaction.mockImplementation(async (sig: string) => {
      if (sig === setupSig) {
        return {
          blockTime: Math.floor(Date.now() / 1000),
          meta: {
            err: null,
            preBalances: [2 * LAMPORTS_PER_SOL, 0, 0],
            postBalances: [2 * LAMPORTS_PER_SOL - 10_010_000, 10_000_000, 0],
          },
          transaction: {
            message: {
              header: { numRequiredSignatures: 1 },
              isAccountSigner: (i: number) => i === 0,
              getAccountKeys: () => ({
                length: setupKeys.length,
                get: (i: number) => setupKeys[i],
              }),
            },
          },
        };
      }
      return {
        blockTime: Math.floor(Date.now() / 1000),
        meta: { err: null },
      };
    });

    const res = await inspectAndPrepareLaunchRecovery(
      "user_1",
      {
        launchId: "launch_510843c1-1f7c-4eb3-a0cd-c7c701c73f3f",
        prepareTransactions: false,
      },
      "https://hafnir.app",
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.nextAction).toBe("none_confirmed");
    expect(res.data.steps).toHaveLength(3);
    expect(res.data.steps.every((s) => s.status === "confirmed")).toBe(true);
  });

  it("inspectAndPrepareLaunchRecovery: marks submitted but unindexed signatures as pending rather than claiming Step 1 has not landed", async () => {
    const mintPk = (await Keypair.generate()).publicKey;
    const launchRow: Record<string, unknown> = {
      id: "launch_pending_rpc_index",
      creatorUserId: "user_1",
      creatorWallet: creator.publicKey.toBase58(),
      network: "solana-devnet",
      launchMechanism: "instant_pool",
      launchPlatform: "hafnir",
      launchProvider: "meteora_damm_v2",
      tokenMintAddress: mintPk.toBase58(),
      tokenName: "Pending Index",
      tokenSymbol: "PIND",
      decimals: 9,
      metadataUri:
        "https://hafnir.app/api/launchpad/metadata/launch_pending_rpc_index",
      initialSupply: "1000000000",
      initialLiquidity: "0.01",
      initialBuyAmount: null,
      quoteMintAddress: SOLANA_WSOL_MINT,
      quoteSymbol: "SOL",
      poolAddress: null,
      curveAddress: null,
      creationFeeAmountWei: "10000000",
      creationFeeEthPriceUsd: "100.00",
      creationFeeUsdAmount: "1.00",
      creationFeeRecipient: devnetTreasury.publicKey.toBase58(),
      setupTxSignature: "9".repeat(88),
      txSignature: null,
      initialBuyTxSignature: null,
      idempotencyKey: "user_1:intent_pending_index",
      feeStatus: "awaiting_signature",
      launchStatus: "awaiting_signature",
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    mockDb.select.mockImplementation(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [launchRow],
        }),
      }),
    }));
    mockGetParsedAccountInfo.mockResolvedValue({ value: null });
    mockGetTransaction.mockResolvedValue(null);

    const res = await inspectAndPrepareLaunchRecovery(
      "user_1",
      { launchId: "launch_pending_rpc_index", prepareTransactions: false },
      "https://hafnir.app",
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.nextAction).toBe("recovery_blocked");
    expect(res.data.steps[0]?.status).toBe("pending");
    expect(res.data.summary).toMatch(/awaiting Solana RPC confirmation/i);
  });

  it("fails closed on Devnet Bonding Curve when METEORA_DBC_CONFIG_DEVNET is missing or invalid on-chain, without inserting launch or charging fee", async () => {
    const prevDevnetDbc = process.env.METEORA_DBC_CONFIG_DEVNET;
    try {
      delete process.env.METEORA_DBC_CONFIG_DEVNET;
      const missingRes = await prepareSolanaTokenLaunch(
        "user_1",
        {
          ...baseDevnetInput(),
          launchMechanism: "bonding_curve",
          initialQuoteLiquidity: "0",
          initialBuyAmount: "",
          idempotencyKey: "intent_dbc_devnet_missing",
        },
        "https://hafnir.app",
      );
      expect(missingRes.ok).toBe(false);
      if (!missingRes.ok) {
        expect(missingRes.error).toMatch(/METEORA_DBC_CONFIG_DEVNET/i);
      }
      expect(mockDb.insert).not.toHaveBeenCalled();

      // Now set a non-WSOL PoolConfig on Devnet -> must fail quoteMint check
      const devnetDbc = await Keypair.generate();
      process.env.METEORA_DBC_CONFIG_DEVNET = devnetDbc.publicKey.toBase58();
      const badQuoteConfig = Buffer.alloc(72);
      createHash("sha256")
        .update("account:PoolConfig")
        .digest()
        .copy(badQuoteConfig, 0, 0, 8);
      const randomQuote = (await Keypair.generate()).publicKey;
      Buffer.from(randomQuote.toBytes()).copy(badQuoteConfig, 8, 0, 32);
      mockGetAccountInfo.mockResolvedValueOnce({
        owner: METEORA_DBC_PROGRAM_ID,
        data: badQuoteConfig,
      });

      const badQuoteRes = await prepareSolanaTokenLaunch(
        "user_1",
        {
          ...baseDevnetInput(),
          launchMechanism: "bonding_curve",
          initialQuoteLiquidity: "0",
          initialBuyAmount: "",
          idempotencyKey: "intent_dbc_devnet_bad_quote",
        },
        "https://hafnir.app",
      );
      expect(badQuoteRes.ok).toBe(false);
      if (!badQuoteRes.ok) {
        expect(badQuoteRes.error).toMatch(/incompatible quote mint/i);
      }
      expect(mockDb.insert).not.toHaveBeenCalled();

      // Valid WSOL PoolConfig on Devnet -> prepares 1-step DBC launch cleanly without Creator Buy
      const validConfig = Buffer.alloc(1048);
      createHash("sha256")
        .update("account:PoolConfig")
        .digest()
        .copy(validConfig, 0, 0, 8);
      Buffer.from(new PublicKey(SOLANA_WSOL_MINT).toBytes()).copy(
        validConfig,
        8,
        0,
        32,
      );
      Buffer.from(new PublicKey("3qssW5ztUsks9Po21CSgyAGr5bo7Afp5pdWvC9jXD3EF").toBytes()).copy(validConfig, 40, 0, 32);
      Buffer.from(new PublicKey("3qssW5ztUsks9Po21CSgyAGr5bo7Afp5pdWvC9jXD3EF").toBytes()).copy(validConfig, 72, 0, 32);
      validConfig.writeBigUInt64LE(BigInt("12500000"), 104);
      validConfig[233] = 1;
      validConfig[235] = 9;
      validConfig[239] = 50;
      validConfig[241] = 50;
      validConfig[244] = 1;
      validConfig.writeBigUInt64LE(BigInt("1000000000000000000"), 344);
      validConfig.writeBigUInt64LE(BigInt("1000000000000000000"), 352);
      mockGetAccountInfo.mockResolvedValueOnce({
        owner: METEORA_DBC_PROGRAM_ID,
        data: validConfig,
      });
      mockDb.insert.mockReturnValue({
        values: vi.fn().mockReturnValue({
          onConflictDoNothing: vi.fn().mockResolvedValue(undefined),
        }),
      });
      const okRes = await prepareSolanaTokenLaunch(
        "user_1",
        {
          ...baseDevnetInput(),
          launchMechanism: "bonding_curve",
          initialQuoteLiquidity: "0",
          initialBuyAmount: "",
          idempotencyKey: "intent_dbc_devnet_valid",
        },
        "https://hafnir.app",
      );
      expect(okRes.ok).toBe(true);
      if (okRes.ok) {
        expect(okRes.data.launchProvider).toBe("meteora_dbc");
        expect(okRes.data.cluster).toBe("devnet");
        expect(okRes.data.transactionStepKinds).toEqual(["pool_init"]);
        expect(okRes.data.costBreakdown?.liquidityDeposit).toBeNull();
        expect(okRes.data.costBreakdown?.creatorInitialBuy).toBeNull();
      }

      // Explicit DBC Creator Buy prepares 2-step launch (pool_init + initial_buy swap),
      // keeping Creator Buy separate from initial liquidity
      mockGetAccountInfo.mockResolvedValueOnce({
        owner: METEORA_DBC_PROGRAM_ID,
        data: validConfig,
      });
      mockDb.insert.mockClear();
      const explicitBuyRes = await prepareSolanaTokenLaunch(
        "user_1",
        {
          ...baseDevnetInput(),
          launchMechanism: "bonding_curve",
          initialQuoteLiquidity: "0",
          initialBuyAmount: "0.1",
          idempotencyKey: "intent_dbc_devnet_explicit_buy",
        },
        "https://hafnir.app",
      );
      expect(explicitBuyRes.ok).toBe(true);
      if (explicitBuyRes.ok) {
        expect(explicitBuyRes.data.transactionStepKinds).toEqual([
          "pool_init",
          "initial_buy",
        ]);
        expect(explicitBuyRes.data.serializedTransactions).toHaveLength(2);
        expect(explicitBuyRes.data.costBreakdown?.liquidityDeposit).toBeNull();
        expect(explicitBuyRes.data.costBreakdown?.creatorInitialBuy).toEqual(
          expect.objectContaining({
            amount: "0.1",
            symbol: "SOL",
          }),
        );
      }

      // Retries/recovery when initialBuyTxSignature is already recorded must NEVER emit initial_buy twice
      mockGetAccountInfo
        .mockResolvedValueOnce({
          owner: METEORA_DBC_PROGRAM_ID,
          data: validConfig,
        })
        .mockResolvedValueOnce({
          owner: METEORA_DBC_PROGRAM_ID,
          data: Buffer.alloc(128),
        });
      const noDupRow = {
        id: "launch_dbc_no_dup_buy",
        creatorUserId: "user_1",
        creatorWallet: baseDevnetInput().creatorWallet,
        network: "solana-devnet",
        launchMechanism: "bonding_curve",
        launchPlatform: "hafnir",
        launchProvider: "meteora_dbc",
        tokenMintAddress: (await Keypair.generate()).publicKey.toBase58(),
        tokenName: "Hafnir Devnet",
        tokenSymbol: "HDVN",
        decimals: 9,
        metadataUri:
          "https://hafnir.app/api/launchpad/metadata/launch_dbc_no_dup_buy",
        initialSupply: "1000000000",
        initialLiquidity: null,
        initialBuyAmount: "0.1",
        quoteMintAddress: SOLANA_WSOL_MINT,
        quoteSymbol: "SOL",
        poolAddress: (await Keypair.generate()).publicKey.toBase58(),
        curveAddress: (await Keypair.generate()).publicKey.toBase58(),
        feeStatus: "paid",
        creationFeeTxHash: "sig_fee_paid_1",
        setupTxSignature: "sig_fee_paid_1",
        txSignature: "sig_fee_paid_1",
        initialBuyTxSignature: "sig_buy_already_done",
        launchStatus: "awaiting_signature",
        idempotencyKey: "user_1:intent_dbc_devnet_no_dup",
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockDb.select.mockImplementation(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [noDupRow],
          }),
        }),
      }));
      mockDb.update = vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue(undefined),
        }),
      });
      const noDupRes = await prepareSolanaTokenLaunch(
        "user_1",
        {
          ...baseDevnetInput(),
          launchMechanism: "bonding_curve",
          initialQuoteLiquidity: "0",
          initialBuyAmount: "0.1",
          idempotencyKey: "intent_dbc_devnet_no_dup",
          forceRefresh: true,
        },
        "https://hafnir.app",
      );
      expect(noDupRes.ok).toBe(true);
      if (noDupRes.ok) {
        expect(noDupRes.data.transactionStepKinds).toEqual([]);
        expect(noDupRes.data.serializedTransactions).toHaveLength(0);
      }

      // Resuming a fee-paid DBC launch whose pool does NOT yet exist on-chain must still emit pool_init
      // (without re-charging the $1 fee), never an empty transaction list
      const dbcResumePendingPoolRow = {
        ...noDupRow,
        id: "launch_dbc_resume_pool",
        txSignature: null,
        initialBuyTxSignature: null,
      };
      mockDb.select.mockImplementation(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [dbcResumePendingPoolRow],
          }),
        }),
      }));
      mockGetAccountInfo
        .mockResolvedValueOnce({
          owner: METEORA_DBC_PROGRAM_ID,
          data: validConfig,
        })
        .mockResolvedValueOnce(null); // DBC pool does not exist on-chain yet

      const dbcResumeRes = await prepareSolanaTokenLaunch(
        "user_1",
        {
          ...baseDevnetInput(),
          launchMechanism: "bonding_curve",
          initialQuoteLiquidity: "0",
          initialBuyAmount: "",
          idempotencyKey: "intent_dbc_devnet_no_dup",
          forceRefresh: true,
        },
        "https://hafnir.app",
      );
      expect(dbcResumeRes.ok).toBe(true);
      if (dbcResumeRes.ok) {
        expect(dbcResumeRes.data.resumedFromFeePaid).toBe(true);
        expect(dbcResumeRes.data.transactionStepKinds).toEqual(["pool_init"]);
        expect(dbcResumeRes.data.serializedTransactions).toHaveLength(1);
        expect(dbcResumeRes.data.creationFee).toBeUndefined();
      }

      // Switching launchMechanism on a fee-paid idempotencyKey must fail closed instead of
      // producing a 0-tx payload or mixing Instant Pool mint with Bonding Curve
      const instantFeePaidRow = {
        ...noDupRow,
        id: "launch_instant_fee_paid_mismatch",
        launchMechanism: "instant_pool",
        launchProvider: "meteora_damm_v2",
        txSignature: null,
        initialBuyTxSignature: null,
      };
      mockDb.select.mockImplementation(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [instantFeePaidRow],
          }),
        }),
      }));
      const mismatchRes = await prepareSolanaTokenLaunch(
        "user_1",
        {
          ...baseDevnetInput(),
          launchMechanism: "bonding_curve",
          initialQuoteLiquidity: "0",
          initialBuyAmount: "",
          idempotencyKey: "intent_instant_mismatch",
        },
        "https://hafnir.app",
      );
      expect(mismatchRes.ok).toBe(false);
      if (!mismatchRes.ok) {
        expect(mismatchRes.error).toMatch(/already paid its \$1\.00 creation fee/i);
      }
    } finally {
      if (prevDevnetDbc === undefined) {
        delete process.env.METEORA_DBC_CONFIG_DEVNET;
      } else {
        process.env.METEORA_DBC_CONFIG_DEVNET = prevDevnetDbc;
      }
    }
  });

  it("never emits creator mintTo for Meteora DBC launches, keeps Creator Buy ASAP separate, and updates unpaid mechanism switches", async () => {
    const prevDevnetDbc = process.env.METEORA_DBC_CONFIG_DEVNET;
    const devnetDbc = await Keypair.generate();
    process.env.METEORA_DBC_CONFIG_DEVNET = devnetDbc.publicKey.toBase58();

    const validConfig = Buffer.alloc(1048);
    createHash("sha256")
      .update("account:PoolConfig")
      .digest()
      .copy(validConfig, 0, 0, 8);
    new PublicKey(SOLANA_WSOL_MINT).toBytes().forEach((b, i) => {
      validConfig[8 + i] = b;
    });
    Buffer.from(new PublicKey("3qssW5ztUsks9Po21CSgyAGr5bo7Afp5pdWvC9jXD3EF").toBytes()).copy(validConfig, 40, 0, 32);
    Buffer.from(new PublicKey("3qssW5ztUsks9Po21CSgyAGr5bo7Afp5pdWvC9jXD3EF").toBytes()).copy(validConfig, 72, 0, 32);
    validConfig.writeBigUInt64LE(BigInt("12500000"), 104);
    validConfig[233] = 1;
    validConfig[235] = 9;
    validConfig[239] = 50;
    validConfig[241] = 50;
    validConfig[244] = 1;
    validConfig.writeBigUInt64LE(BigInt("1000000000000000000"), 344);
    validConfig.writeBigUInt64LE(BigInt("1000000000000000000"), 352);

    try {
      mockDb.select.mockImplementation(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [],
          }),
        }),
      }));
      mockDb.insert.mockReturnValue({
        values: vi.fn().mockReturnValue({
          onConflictDoNothing: vi.fn().mockResolvedValue(undefined),
        }),
      });
      mockGetAccountInfo.mockResolvedValue({
        owner: METEORA_DBC_PROGRAM_ID,
        data: validConfig,
      });

      // 1. Normal Meteora DBC launch (no Creator Buy): only $1 fee transfer + initialize_virtual_pool_with_spl_token
      const normalRes = await prepareSolanaTokenLaunch(
        "user_1",
        {
          ...baseDevnetInput(),
          launchMechanism: "bonding_curve",
          initialQuoteLiquidity: "0",
          initialBuyAmount: "",
          idempotencyKey: "intent_dbc_no_creator_mint",
        },
        "https://hafnir.app",
      );
      expect(normalRes.ok).toBe(true);
      if (!normalRes.ok) return;

      expect(normalRes.data.launchProvider).toBe("meteora_dbc");
      expect(normalRes.data.transactionStepKinds).toEqual(["pool_init"]);
      expect(normalRes.data.serializedTransactions).toHaveLength(1);

      const tx1 = Transaction.from(
        Buffer.from(normalRes.data.serializedTransactions[0], "base64"),
      );
      const tokenProgramId = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
      const ataProgramId = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
      const programIds = tx1.instructions.map((ix) => ix.programId.toBase58());
      expect(programIds).toEqual([
        "11111111111111111111111111111111", // $1 HAFNIR creation fee
        METEORA_DBC_PROGRAM_ID.toBase58(), // initialize_virtual_pool_with_spl_token
      ]);
      expect(programIds).not.toContain(tokenProgramId);
      expect(programIds).not.toContain(ataProgramId);

      // Verify initialize_virtual_pool_with_spl_token accounts include Pool Authority & Base Vault
      const dbcIx = tx1.instructions[1];
      const expectedDbc = await findMeteoraDbcAddresses({
        config: devnetDbc.publicKey,
        baseMint: new PublicKey(normalRes.data.tokenMintAddress),
        quoteMint: new PublicKey(SOLANA_WSOL_MINT),
      });
      expect(dbcIx.keys[1]?.pubkey.toBase58()).toBe(
        "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM",
      );
      expect(dbcIx.keys[6]?.pubkey.toBase58()).toBe(
        expectedDbc.baseVault.toBase58(),
      );

      // 2. Optional Creator Buy ASAP on Meteora DBC is a separate swap tx (not mintTo)
      const buyRes = await prepareSolanaTokenLaunch(
        "user_1",
        {
          ...baseDevnetInput(),
          launchMechanism: "bonding_curve",
          initialQuoteLiquidity: "0",
          initialBuyAmount: "0.05",
          idempotencyKey: "intent_dbc_with_creator_buy",
        },
        "https://hafnir.app",
      );
      expect(buyRes.ok).toBe(true);
      if (!buyRes.ok) return;

      expect(buyRes.data.transactionStepKinds).toEqual([
        "pool_init",
        "initial_buy",
      ]);
      expect(buyRes.data.serializedTransactions).toHaveLength(2);
      const buyTx1 = Transaction.from(
        Buffer.from(buyRes.data.serializedTransactions[0], "base64"),
      );
      expect(buyTx1.instructions.map((ix) => ix.programId.toBase58())).toEqual([
        "11111111111111111111111111111111",
        METEORA_DBC_PROGRAM_ID.toBase58(),
      ]);
      const buyTx2 = Transaction.from(
        Buffer.from(buyRes.data.serializedTransactions[1], "base64"),
      );
      expect(
        buyTx2.instructions.some(
          (ix) => ix.programId.toBase58() === METEORA_DBC_PROGRAM_ID.toBase58(),
        ),
      ).toBe(true);

      // 3. Unpaid mechanism switch (instant_pool -> bonding_curve) updates DB launchMechanism & launchProvider
      const unpaidInstantRow = {
        id: "launch_unpaid_instant",
        creatorUserId: "user_1",
        creatorWallet: creator.publicKey.toBase58(),
        network: "solana-devnet",
        launchMechanism: "instant_pool",
        launchPlatform: "hafnir",
        launchProvider: "meteora_damm_v2",
        tokenMintAddress: (await Keypair.generate()).publicKey.toBase58(),
        tokenName: "Hafnir Devnet",
        tokenSymbol: "HDVN",
        decimals: 9,
        metadataUri: "https://hafnir.app/api/launchpad/metadata/launch_unpaid_instant",
        initialSupply: "1000000000",
        feeStatus: "awaiting_signature",
        creationFeeTxHash: null,
        launchStatus: "awaiting_signature",
        updatedAt: new Date(Date.now() - 60_000),
        createdAt: new Date(Date.now() - 60_000),
      };
      mockDb.select.mockImplementation(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [unpaidInstantRow],
          }),
        }),
      }));
      const updateSetSpy = vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue(undefined),
      });
      mockDb.update.mockReturnValue({ set: updateSetSpy });

      const switchedRes = await prepareSolanaTokenLaunch(
        "user_1",
        {
          ...baseDevnetInput(),
          launchMechanism: "bonding_curve",
          initialQuoteLiquidity: "0",
          initialBuyAmount: "",
          idempotencyKey: "intent_unpaid_switch",
          forceRefresh: true,
        },
        "https://hafnir.app",
      );
      expect(switchedRes.ok).toBe(true);
      if (switchedRes.ok) {
        expect(switchedRes.data.launchProvider).toBe("meteora_dbc");
        expect(updateSetSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            launchMechanism: "bonding_curve",
            launchProvider: "meteora_dbc",
          }),
        );
      }
    } finally {
      if (prevDevnetDbc === undefined) {
        delete process.env.METEORA_DBC_CONFIG_DEVNET;
      } else {
        process.env.METEORA_DBC_CONFIG_DEVNET = prevDevnetDbc;
      }
    }
  });
});
