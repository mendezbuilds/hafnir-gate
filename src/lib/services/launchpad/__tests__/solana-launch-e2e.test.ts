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
  mockDb,
  mockGetLatestBlockhash,
  mockGetMinimumBalanceForRentExemption,
  mockGetAccountInfo,
  mockGetTransaction,
  mockGetParsedAccountInfo,
} = vi.hoisted(() => ({
  mockGetMarketDataSnapshot: vi.fn(),
  mockRequireTokenCreationCapability: vi.fn(),
  mockRequireOwnedWallet: vi.fn(),
  mockUpsertMarketAsset: vi.fn(),
  mockUpsertMarketPool: vi.fn(),
  mockVerifyAndAssessAsset: vi.fn(),
  mockRecordActivity: vi.fn(),
  mockGetLatestBlockhash: vi.fn(),
  mockGetMinimumBalanceForRentExemption: vi.fn(),
  mockGetAccountInfo: vi.fn(),
  mockGetTransaction: vi.fn(),
  mockGetParsedAccountInfo: vi.fn(),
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
    },
  };
});

import {
  computeOneUsdInSolLamports,
  confirmSolanaTokenLaunch,
  prepareSolanaTokenLaunch,
  resolveSolanaLaunchTreasuryAddress,
  syncSolanaBondingGraduation,
} from "../launch-service";
import {
  findMeteoraDbcAddresses,
  METEORA_DBC_PROGRAM_ID,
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
    mockUpsertMarketAsset.mockResolvedValue({ id: "asset_sol_1" });
    mockUpsertMarketPool.mockResolvedValue({ id: "pool_sol_1" });
    mockVerifyAndAssessAsset.mockResolvedValue({});
    mockRecordActivity.mockResolvedValue({});
  });

  afterEach(() => {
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

  it("prepares Solana Instant Pool (Raydium CPMM) with $1 SOL creation fee transfer", async () => {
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

    expect(res.data.launchProvider).toBe("raydium_cpmm");
    expect(res.data.creationFee?.amountWei).toBe("10000000");
    expect(res.data.creationFee?.treasuryAddress).toBe(
      treasury.publicKey.toBase58(),
    );
    const tx1 = Transaction.from(
      Buffer.from(res.data.serializedTransactions[0], "base64"),
    );
    const hasTreasury = tx1.instructions.some((ix) =>
      ix.keys.some((k) => k.pubkey.toBase58() === treasury.publicKey.toBase58()),
    );
    expect(hasTreasury).toBe(true);
  });

  it("prepares & confirms Solana Bonding Curve (Meteora DBC) with $1 fee, platformFeeLedger, Trenches registration, and graduation", async () => {
    const poolConfigData = Buffer.alloc(64);
    createHash("sha256")
      .update("account:PoolConfig")
      .digest()
      .copy(poolConfigData, 0, 0, 8);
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
