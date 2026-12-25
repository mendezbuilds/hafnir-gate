import { Keypair, PublicKey } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockSelectRows,
  mockUpdateSet,
  mockUpdateWhere,
  mockGetTransaction,
  mockGetParsedAccountInfo,
  mockGetAccountInfo,
  mockGetMultipleAccountsInfo,
  mockDecodeAccount,
  mockCheckDistributedRateLimit,
  mockUpsertMarketAsset,
  mockUpsertMarketPool,
} = vi.hoisted(() => ({
  mockSelectRows: vi.fn(),
  mockUpdateSet: vi.fn(),
  mockUpdateWhere: vi.fn(),
  mockGetTransaction: vi.fn(),
  mockGetParsedAccountInfo: vi.fn(),
  mockGetAccountInfo: vi.fn(),
  mockGetMultipleAccountsInfo: vi.fn(),
  mockDecodeAccount: vi.fn(),
  mockCheckDistributedRateLimit: vi.fn(),
  mockUpsertMarketAsset: vi.fn(),
  mockUpsertMarketPool: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: () => {
          const chain = {
            limit: mockSelectRows,
            orderBy: () => ({
              limit: mockSelectRows,
            }),
          };
          return chain;
        },
      }),
    }),
    update: () => ({
      set: (vals: unknown) => {
        mockUpdateSet(vals);
        return {
          where: (w: unknown) => {
            mockUpdateWhere(w);
            return {
              returning: () =>
                Promise.resolve([
                  {
                    id: "launch_1",
                    creatorUserId: "user_1",
                    creatorWallet: vals && typeof vals === "object" ? "creator" : "creator",
                    network: "solana",
                    launchMechanism: "bonding_curve",
                    launchProvider: "meteora_damm_v2",
                    tokenMintAddress: "mint",
                    tokenName: "Test",
                    tokenSymbol: "TST",
                    decimals: 9,
                    initialSupply: "1000000000",
                    launchStatus: "confirmed",
                    authoritiesRevoked: true,
                    graduated: false,
                    createdAt: new Date(),
                    updatedAt: new Date(),
                  },
                ]),
            };
          },
        };
      },
    }),
    insert: () => ({
      values: () => ({
        onConflictDoNothing: vi.fn().mockResolvedValue([]),
      }),
    }),
  }),
}));

vi.mock("@/lib/auth/authorization", () => ({
  requireTokenCreationCapability: vi.fn().mockResolvedValue({ ok: true }),
}));

vi.mock("@/lib/services/activity", () => ({
  PLATFORM_ACTIVITY_EVENTS: {
    TOKEN_LAUNCH_CONFIRMED: "token_launch_confirmed",
  },
  recordIdempotentPlatformActivity: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/services/market-catalog", () => ({
  upsertMarketAsset: mockUpsertMarketAsset,
  upsertMarketPool: mockUpsertMarketPool,
}));

vi.mock("@/lib/services/verification", () => ({
  verifyAndAssessAsset: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/services/rate-limit/distributed", () => ({
  checkDistributedRateLimit: mockCheckDistributedRateLimit,
}));

vi.mock("@meteora-ag/dynamic-bonding-curve-sdk", () => ({
  DynamicBondingCurveClient: class {
    program = {
      coder: {
        accounts: {
          decode: mockDecodeAccount,
        },
      },
    };
  },
}));

vi.mock("@solana/web3.js", async () => {
  const actual = await vi.importActual<typeof import("@solana/web3.js")>(
    "@solana/web3.js",
  );
  return {
    ...actual,
    Connection: class {
      getTransaction = mockGetTransaction;
      getParsedAccountInfo = mockGetParsedAccountInfo;
      getAccountInfo = mockGetAccountInfo;
      getMultipleAccountsInfo = mockGetMultipleAccountsInfo;
    },
  };
});

import {
  confirmSolanaTokenLaunch,
  syncHafnirDbcGraduationsBatch,
  verifyMeteoraDbcConfigOnChain,
} from "../launch-service";
import {
  HAFNIR_DBC_DEVNET_CURVE_PARAMS,
  HAFNIR_DBC_DEVNET_FEE_CLAIMER,
  HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER,
  HAFNIR_DBC_MAINNET_CURVE_PARAMS,
  HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW,
  poolConfigAccountDiscriminator,
} from "../meteora-dbc-config";
import {
  METEORA_DAMM_V2_PROGRAM_ID,
  METEORA_DBC_PROGRAM_ID,
} from "../solana-instructions";
import { SOLANA_WSOL_MINT } from "../types";

function makePoolConfigAccountBuffer(params: {
  feeClaimer: string;
  leftoverReceiver: string;
  cluster?: "devnet" | "mainnet-beta";
}): Buffer {
  const buf = Buffer.alloc(460);
  poolConfigAccountDiscriminator().copy(buf, 0, 0, 8);
  Buffer.from(new PublicKey(SOLANA_WSOL_MINT).toBytes()).copy(buf, 8, 0, 32);
  Buffer.from(new PublicKey(params.feeClaimer).toBytes()).copy(buf, 40, 0, 32);
  Buffer.from(new PublicKey(params.leftoverReceiver).toBytes()).copy(
    buf,
    72,
    0,
    32,
  );
  const feeNumerator =
    params.cluster === "mainnet-beta"
      ? HAFNIR_DBC_MAINNET_CURVE_PARAMS.cliffFeeNumerator
      : HAFNIR_DBC_DEVNET_CURVE_PARAMS.cliffFeeNumerator;
  buf.writeBigUInt64LE(feeNumerator, 104);
  buf[232] = 0; // collectFeeMode
  buf[233] = 1; // migrationOption = DAMM v2
  buf[235] = 9; // tokenDecimal
  buf[237] = 0; // tokenType = SPL
  buf[239] = 50; // partnerPermanentLockedLiquidityPercentage
  buf[241] = 50; // creatorPermanentLockedLiquidityPercentage
  buf[243] = 0; // migrationFeeOption
  buf[244] = 1; // fixedTokenSupplyFlag
  buf[245] = 0; // creatorTradingFeePercentage
  buf.writeBigUInt64LE(
    HAFNIR_DBC_DEVNET_CURVE_PARAMS.migrationQuoteThresholdLamports,
    264,
  );
  buf.writeBigUInt64LE(HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW, 344);
  buf.writeBigUInt64LE(HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW, 352);
  return buf;
}

describe("Mainnet Launch Lifecycle: Initial Buy Verification & DBC Graduation Detection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckDistributedRateLimit.mockResolvedValue({ allowed: true });
    mockUpsertMarketAsset.mockResolvedValue({ id: "asset_1" });
    mockUpsertMarketPool.mockResolvedValue(undefined);
  });

  it("rejects confirmSolanaTokenLaunch when initialBuyAmount > 0 but initialBuyTxSignature is missing or failed", async () => {
    const creator = (await Keypair.generate()).publicKey.toBase58();
    const mint = (await Keypair.generate()).publicKey.toBase58();
    const pool = (await Keypair.generate()).publicKey.toBase58();
    const launchSig = "5".repeat(64);

    mockSelectRows.mockResolvedValue([
      {
        id: "launch_ib_1",
        creatorUserId: "user_1",
        creatorWallet: creator,
        network: "solana",
        launchMechanism: "instant_pool",
        launchProvider: "meteora_damm_v2",
        tokenMintAddress: mint,
        poolAddress: pool,
        tokenName: "Test",
        tokenSymbol: "TST",
        decimals: 9,
        initialSupply: "1000000",
        initialBuyAmount: "0.25",
        initialBuyTxSignature: null,
        launchStatus: "awaiting_signature",
        metadataUri: "https://hafnir.app/api/launchpad/metadata/launch_ib_1",
      },
    ]);

    mockGetTransaction.mockResolvedValueOnce({
      blockTime: 1700000000,
      meta: { err: null },
      transaction: {
        message: {
          header: { numRequiredSignatures: 1 },
          isAccountSigner: (i: number) => i === 0,
          getAccountKeys: () => ({
            length: 4,
            get: (i: number) =>
              [
                new PublicKey(creator),
                new PublicKey(mint),
                new PublicKey(pool),
                METEORA_DAMM_V2_PROGRAM_ID,
              ][i],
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
    mockGetAccountInfo.mockResolvedValue({
      owner: METEORA_DAMM_V2_PROGRAM_ID,
      data: Buffer.alloc(64),
    });

    const missingSigRes = await confirmSolanaTokenLaunch("user_1", {
      launchId: "launch_ib_1",
      txSignature: launchSig,
    });
    expect(missingSigRes.ok).toBe(false);
    if (!missingSigRes.ok) {
      expect(missingSigRes.error).toContain("initialBuyTxSignature");
    }

    // Re-mock launch tx, then fail the initial buy tx on-chain
    mockGetTransaction
      .mockResolvedValueOnce({
        blockTime: 1700000000,
        meta: { err: null },
        transaction: {
          message: {
            header: { numRequiredSignatures: 1 },
            isAccountSigner: (i: number) => i === 0,
            getAccountKeys: () => ({
              length: 4,
              get: (i: number) =>
                [
                  new PublicKey(creator),
                  new PublicKey(mint),
                  new PublicKey(pool),
                  METEORA_DAMM_V2_PROGRAM_ID,
                ][i],
            }),
          },
        },
      })
      .mockResolvedValueOnce({
        blockTime: 1700000001,
        meta: { err: { InstructionError: [0, "Custom"] } },
        transaction: {
          message: {
            header: { numRequiredSignatures: 1 },
            getAccountKeys: () => ({ length: 0, get: () => undefined }),
          },
        },
      });

    const failedBuyRes = await confirmSolanaTokenLaunch("user_1", {
      launchId: "launch_ib_1",
      txSignature: launchSig,
      initialBuyTxSignature: "6".repeat(64),
    });
    expect(failedBuyRes.ok).toBe(false);
    if (!failedBuyRes.ok) {
      expect(failedBuyRes.error).toContain("failed on-chain");
    }
  });

  it("verifies valid initialBuyTxSignature delivery before confirming launch", async () => {
    const creator = (await Keypair.generate()).publicKey.toBase58();
    const mint = (await Keypair.generate()).publicKey.toBase58();
    const pool = (await Keypair.generate()).publicKey.toBase58();
    const launchSig = "5".repeat(64);
    const buySig = "7".repeat(64);

    mockSelectRows.mockResolvedValue([
      {
        id: "launch_ib_2",
        creatorUserId: "user_1",
        creatorWallet: creator,
        network: "solana",
        launchMechanism: "instant_pool",
        launchProvider: "meteora_damm_v2",
        tokenMintAddress: mint,
        poolAddress: pool,
        tokenName: "Test",
        tokenSymbol: "TST",
        decimals: 9,
        initialSupply: "1000000",
        initialBuyAmount: "0.25",
        initialBuyTxSignature: null,
        launchStatus: "awaiting_signature",
        metadataUri: "https://hafnir.app/api/launchpad/metadata/launch_ib_2",
      },
    ]);

    mockGetTransaction
      .mockResolvedValueOnce({
        blockTime: 1700000000,
        meta: { err: null },
        transaction: {
          message: {
            header: { numRequiredSignatures: 1 },
            isAccountSigner: (i: number) => i === 0,
            getAccountKeys: () => ({
              length: 4,
              get: (i: number) =>
                [
                  new PublicKey(creator),
                  new PublicKey(mint),
                  new PublicKey(pool),
                  METEORA_DAMM_V2_PROGRAM_ID,
                ][i],
            }),
          },
        },
      })
      .mockResolvedValueOnce({
        blockTime: 1700000002,
        meta: {
          err: null,
          preTokenBalances: [
            {
              accountIndex: 2,
              owner: creator,
              mint,
              uiTokenAmount: { amount: "0" },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 2,
              owner: creator,
              mint,
              uiTokenAmount: { amount: "5000000000" },
            },
          ],
        },
        transaction: {
          message: {
            header: { numRequiredSignatures: 1 },
            isAccountSigner: (i: number) => i === 0,
            getAccountKeys: () => ({
              length: 3,
              get: (i: number) =>
                [
                  new PublicKey(creator),
                  new PublicKey(mint),
                  METEORA_DAMM_V2_PROGRAM_ID,
                ][i],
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
    mockGetAccountInfo.mockResolvedValue({
      owner: METEORA_DAMM_V2_PROGRAM_ID,
      data: Buffer.alloc(64),
    });

    const okRes = await confirmSolanaTokenLaunch("user_1", {
      launchId: "launch_ib_2",
      txSignature: launchSig,
      initialBuyTxSignature: buySig,
    });
    expect(okRes.ok).toBe(true);
  });

  it("detects migrated DBC pools in syncHafnirDbcGraduationsBatch, respects cooldown, and avoids duplicate updates", async () => {
    // 1. Cooldown skips RPC calls
    mockCheckDistributedRateLimit.mockResolvedValueOnce({ allowed: false });
    const skipped = await syncHafnirDbcGraduationsBatch();
    expect(skipped).toEqual({ checked: 0, graduated: 0, skippedCooldown: true });
    expect(mockGetMultipleAccountsInfo).not.toHaveBeenCalled();

    // 2. Detects migrated pool and verifies DAMM v2 pool on-chain
    const mint = (await Keypair.generate()).publicKey.toBase58();
    const dbcPool = (await Keypair.generate()).publicKey.toBase58();
    const candidateRow = {
      id: "launch_grad_1",
      assetId: "asset_grad_1",
      network: "solana",
      launchPlatform: "hafnir",
      launchMechanism: "bonding_curve",
      launchStatus: "confirmed",
      graduated: false,
      graduatedPoolAddress: null,
      tokenMintAddress: mint,
      quoteMintAddress: SOLANA_WSOL_MINT,
      quoteSymbol: "SOL",
      curveAddress: dbcPool,
      poolAddress: dbcPool,
    };

    // First select: candidates; Second select: inside syncSolanaBondingGraduation
    mockSelectRows
      .mockResolvedValueOnce([candidateRow])
      .mockResolvedValueOnce([candidateRow]);

    mockGetMultipleAccountsInfo
      .mockResolvedValueOnce([
        { owner: METEORA_DBC_PROGRAM_ID, data: Buffer.alloc(128) },
      ])
      .mockResolvedValueOnce([
        { owner: METEORA_DAMM_V2_PROGRAM_ID, data: Buffer.alloc(128) },
      ]);

    mockDecodeAccount.mockReturnValue({
      poolState: { isMigrated: 1 },
    });

    const gradRes = await syncHafnirDbcGraduationsBatch({ force: true });
    expect(gradRes).toEqual({
      checked: 1,
      graduated: 1,
      skippedCooldown: false,
    });
    expect(mockUpdateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        graduated: true,
        launchStatus: "graduated",
      }),
    );
    expect(mockUpsertMarketPool).toHaveBeenCalledTimes(1);
  });

  it("validates DBC PoolConfig cluster-specifically for Devnet and Mainnet and fails closed on misconfiguration", async () => {
    const configPk = (await Keypair.generate()).publicKey;
    const mainnetFeeClaimer = (await Keypair.generate()).publicKey.toBase58();
    const wrongLeftover = (await Keypair.generate()).publicKey.toBase58();

    const prevMainnetClaimer = process.env.HAFNIR_DBC_MAINNET_FEE_CLAIMER;
    const prevSolanaRecipient = process.env.HAFNIR_SOLANA_FEE_RECIPIENT;
    const prevMainnetLeftover = process.env.HAFNIR_DBC_MAINNET_LEFTOVER_RECEIVER;

    const mockConn = {
      getAccountInfo: mockGetAccountInfo,
    } as unknown as import("@solana/web3.js").Connection;

    try {
      // 1. Devnet accepts its configured Devnet fee claimer
      mockGetAccountInfo.mockResolvedValueOnce({
        owner: METEORA_DBC_PROGRAM_ID,
        data: makePoolConfigAccountBuffer({
          feeClaimer: HAFNIR_DBC_DEVNET_FEE_CLAIMER,
          leftoverReceiver: HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER,
        }),
      });
      const devnetOk = await verifyMeteoraDbcConfigOnChain(
        mockConn,
        configPk,
        "devnet",
      );
      expect(devnetOk).toEqual({ ok: true });

      // 2. Missing Mainnet configuration fails closed
      delete process.env.HAFNIR_DBC_MAINNET_FEE_CLAIMER;
      delete process.env.HAFNIR_SOLANA_FEE_RECIPIENT;
      delete process.env.HAFNIR_DBC_MAINNET_LEFTOVER_RECEIVER;
      mockGetAccountInfo.mockResolvedValueOnce({
        owner: METEORA_DBC_PROGRAM_ID,
        data: makePoolConfigAccountBuffer({
          feeClaimer: mainnetFeeClaimer,
          leftoverReceiver: mainnetFeeClaimer,
        }),
      });
      const missingMainnet = await verifyMeteoraDbcConfigOnChain(
        mockConn,
        configPk,
        "mainnet-beta",
      );
      expect(missingMainnet.ok).toBe(false);

      // 3. Mainnet accepts its configured Mainnet fee claimer & leftover receiver (125 bps)
      process.env.HAFNIR_DBC_MAINNET_FEE_CLAIMER = mainnetFeeClaimer;
      mockGetAccountInfo.mockResolvedValueOnce({
        owner: METEORA_DBC_PROGRAM_ID,
        data: makePoolConfigAccountBuffer({
          feeClaimer: mainnetFeeClaimer,
          leftoverReceiver: mainnetFeeClaimer,
          cluster: "mainnet-beta",
        }),
      });
      const mainnetOk = await verifyMeteoraDbcConfigOnChain(
        mockConn,
        configPk,
        "mainnet-beta",
      );
      expect(mainnetOk).toEqual({ ok: true });

      // 3b. Mainnet rejects legacy 100 bps PoolConfig for new 125 bps launches
      const legacy100BpsBuf = makePoolConfigAccountBuffer({
        feeClaimer: mainnetFeeClaimer,
        leftoverReceiver: mainnetFeeClaimer,
        cluster: "devnet",
      });
      legacy100BpsBuf.writeBigUInt64LE(BigInt("10000000"), 104);
      mockGetAccountInfo.mockResolvedValueOnce({
        owner: METEORA_DBC_PROGRAM_ID,
        data: legacy100BpsBuf,
      });
      const mainnetRejectsLegacy100Bps = await verifyMeteoraDbcConfigOnChain(
        mockConn,
        configPk,
        "mainnet-beta",
      );
      expect(mainnetRejectsLegacy100Bps.ok).toBe(false);
      if (!mainnetRejectsLegacy100Bps.ok) {
        expect(mainnetRejectsLegacy100Bps.error).toMatch(/legacy 100 bps/i);
      }

      // 4. Mainnet rejects Devnet fee claimer on-chain
      mockGetAccountInfo.mockResolvedValueOnce({
        owner: METEORA_DBC_PROGRAM_ID,
        data: makePoolConfigAccountBuffer({
          feeClaimer: HAFNIR_DBC_DEVNET_FEE_CLAIMER,
          leftoverReceiver: HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER,
        }),
      });
      const mainnetRejectsDevnet = await verifyMeteoraDbcConfigOnChain(
        mockConn,
        configPk,
        "mainnet-beta",
      );
      expect(mainnetRejectsDevnet.ok).toBe(false);

      // 5. Mainnet rejects incorrect leftover receiver
      mockGetAccountInfo.mockResolvedValueOnce({
        owner: METEORA_DBC_PROGRAM_ID,
        data: makePoolConfigAccountBuffer({
          feeClaimer: mainnetFeeClaimer,
          leftoverReceiver: wrongLeftover,
        }),
      });
      const mainnetRejectsLeftover = await verifyMeteoraDbcConfigOnChain(
        mockConn,
        configPk,
        "mainnet-beta",
      );
      expect(mainnetRejectsLeftover.ok).toBe(false);
    } finally {
      if (prevMainnetClaimer !== undefined) {
        process.env.HAFNIR_DBC_MAINNET_FEE_CLAIMER = prevMainnetClaimer;
      } else {
        delete process.env.HAFNIR_DBC_MAINNET_FEE_CLAIMER;
      }
      if (prevSolanaRecipient !== undefined) {
        process.env.HAFNIR_SOLANA_FEE_RECIPIENT = prevSolanaRecipient;
      } else {
        delete process.env.HAFNIR_SOLANA_FEE_RECIPIENT;
      }
      if (prevMainnetLeftover !== undefined) {
        process.env.HAFNIR_DBC_MAINNET_LEFTOVER_RECEIVER = prevMainnetLeftover;
      } else {
        delete process.env.HAFNIR_DBC_MAINNET_LEFTOVER_RECEIVER;
      }
    }
  });
});
