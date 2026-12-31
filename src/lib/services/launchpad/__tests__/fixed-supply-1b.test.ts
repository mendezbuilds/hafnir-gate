import { createHash } from "node:crypto";
import { Keypair, PublicKey } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  HAFNIR_DBC_DEVNET_CURVE_PARAMS,
  HAFNIR_DBC_DEVNET_FEE_CLAIMER,
  HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER,
  HAFNIR_DBC_DEVNET_QUOTE_MINT,
  HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW,
  METEORA_DBC_POOL_CONFIG_SIZE,
} from "../meteora-dbc-config";
import { METEORA_DBC_PROGRAM_ID } from "../solana-instructions";
import { prepareLaunchSchema } from "../types";

const mockGetAccountInfo = vi.fn();
const mockGetParsedTransaction = vi.fn();
const mockGetParsedAccountInfo = vi.fn();

const mockDb = {
  query: {
    nativeTokenLaunch: {
      findFirst: vi.fn(),
    },
  },
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
};

vi.mock("@/lib/db", () => ({
  getDb: () => mockDb,
}));

vi.mock("@/lib/auth/authorization", () => ({
  requireTokenCreationCapability: vi.fn(async () => ({ ok: true })),
}));

vi.mock("@/lib/wallet/service", () => ({
  requireOwnedWallet: vi.fn(async () => ({ ok: true })),
}));

vi.mock("@/lib/services/market-data", () => ({
  getMarketDataSnapshot: vi.fn(async () => ({
    solPriceUsd: 100,
    ethPriceUsd: 2000,
  })),
}));

vi.mock("@solana/web3.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@solana/web3.js")>();
  class MockConnection {
    getAccountInfo = mockGetAccountInfo;
    getTransaction = mockGetParsedTransaction;
    getParsedTransaction = mockGetParsedTransaction;
    getParsedAccountInfo = mockGetParsedAccountInfo;
    getLatestBlockhash = vi.fn(async () => ({
      blockhash: "11111111111111111111111111111111",
      lastValidBlockHeight: 100,
    }));
    getMinimumBalanceForRentExemption = vi.fn(async () => 1461600);
  }
  return {
    ...actual,
    Connection: MockConnection,
  };
});

vi.mock("@/features/wallet/lib/solana-rpc", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/wallet/lib/solana-rpc")>();
  return {
    ...actual,
    createSolanaConnection: () => ({
      getAccountInfo: mockGetAccountInfo,
      getParsedTransaction: mockGetParsedTransaction,
      getParsedAccountInfo: mockGetParsedAccountInfo,
      getLatestBlockhash: vi.fn(async () => ({
        blockhash: "11111111111111111111111111111111",
        lastValidBlockHeight: 100,
      })),
    }),
  };
});

function buildPoolConfigBuffer(overrides?: {
  fixedTokenSupplyFlag?: number;
  preMigrationTokenSupply?: bigint;
  postMigrationTokenSupply?: bigint;
  tokenDecimal?: number;
}): Buffer {
  const buf = Buffer.alloc(METEORA_DBC_POOL_CONFIG_SIZE);
  createHash("sha256")
    .update("account:PoolConfig")
    .digest()
    .copy(buf, 0, 0, 8);
  Buffer.from(new PublicKey(HAFNIR_DBC_DEVNET_QUOTE_MINT).toBytes()).copy(
    buf,
    8,
    0,
    32,
  );
  Buffer.from(new PublicKey(HAFNIR_DBC_DEVNET_FEE_CLAIMER).toBytes()).copy(
    buf,
    40,
    0,
    32,
  );
  Buffer.from(new PublicKey(HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER).toBytes()).copy(
    buf,
    72,
    0,
    32,
  );
  buf.writeBigUInt64LE(HAFNIR_DBC_DEVNET_CURVE_PARAMS.cliffFeeNumerator, 104);
  buf[233] = 1;
  buf[235] = overrides?.tokenDecimal ?? 9;
  buf[239] = 50;
  buf[241] = 50;
  buf[244] = overrides?.fixedTokenSupplyFlag ?? 1;
  buf.writeBigUInt64LE(
    overrides?.preMigrationTokenSupply ?? HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW,
    344,
  );
  buf.writeBigUInt64LE(
    overrides?.postMigrationTokenSupply ?? HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW,
    352,
  );
  return buf;
}

describe("Meteora DBC Fixed 1B Supply Enforcement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.LAUNCHPAD_ENABLED = "true";
  });

  it("rejects legacy PoolConfig (fixedTokenSupplyFlag=0, pre/post=0)", async () => {
    const { verifyMeteoraDbcConfigOnChain } = await import("../launch-service");
    const cfgKey = (await Keypair.generate()).publicKey;
    mockGetAccountInfo.mockResolvedValueOnce({
      owner: METEORA_DBC_PROGRAM_ID,
      data: buildPoolConfigBuffer({
        fixedTokenSupplyFlag: 0,
        preMigrationTokenSupply: BigInt(0),
        postMigrationTokenSupply: BigInt(0),
      }),
    });

    const res = await verifyMeteoraDbcConfigOnChain(
      { getAccountInfo: mockGetAccountInfo } as never,
      cfgKey,
      "devnet",
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toMatch(/fixedTokenSupplyFlag is 0/i);
    }
  });

  it("accepts valid 1B fixed-supply PoolConfig", async () => {
    const { verifyMeteoraDbcConfigOnChain } = await import("../launch-service");
    const cfgKey = (await Keypair.generate()).publicKey;
    mockGetAccountInfo.mockResolvedValueOnce({
      owner: METEORA_DBC_PROGRAM_ID,
      data: buildPoolConfigBuffer(),
    });

    const res = await verifyMeteoraDbcConfigOnChain(
      { getAccountInfo: mockGetAccountInfo } as never,
      cfgKey,
      "devnet",
    );
    expect(res.ok).toBe(true);
  });

  it("rejects incorrect tokenDecimal in PoolConfig", async () => {
    const { verifyMeteoraDbcConfigOnChain } = await import("../launch-service");
    const cfgKey = (await Keypair.generate()).publicKey;
    mockGetAccountInfo.mockResolvedValueOnce({
      owner: METEORA_DBC_PROGRAM_ID,
      data: buildPoolConfigBuffer({ tokenDecimal: 6 }),
    });

    const res = await verifyMeteoraDbcConfigOnChain(
      { getAccountInfo: mockGetAccountInfo } as never,
      cfgKey,
      "devnet",
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toMatch(/tokenDecimal is 6/i);
    }
  });

  it("rejects incorrect preMigrationTokenSupply and postMigrationTokenSupply", async () => {
    const { verifyMeteoraDbcConfigOnChain } = await import("../launch-service");
    const cfgKey = (await Keypair.generate()).publicKey;
    mockGetAccountInfo.mockResolvedValueOnce({
      owner: METEORA_DBC_PROGRAM_ID,
      data: buildPoolConfigBuffer({
        preMigrationTokenSupply: BigInt("500000000000000000"),
        postMigrationTokenSupply: BigInt("500000000000000000"),
      }),
    });

    const res = await verifyMeteoraDbcConfigOnChain(
      { getAccountInfo: mockGetAccountInfo } as never,
      cfgKey,
      "devnet",
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toMatch(/preMigrationTokenSupply/i);
      expect(res.error).toMatch(/postMigrationTokenSupply/i);
    }
  });

  it("rejects creator-supplied custom supply and decimals in schema and prepareSolanaTokenLaunch", async () => {
    const creator = (await Keypair.generate()).publicKey.toBase58();
    const badSupplySchema = prepareLaunchSchema.safeParse({
      network: "solana-devnet",
      creatorWallet: creator,
      launchMechanism: "bonding_curve",
      name: "Custom",
      symbol: "CUST",
      decimals: 9,
      initialSupply: "500000000",
    });
    expect(badSupplySchema.success).toBe(false);

    const badDecimalsSchema = prepareLaunchSchema.safeParse({
      network: "solana-devnet",
      creatorWallet: creator,
      launchMechanism: "bonding_curve",
      name: "Custom",
      symbol: "CUST",
      decimals: 6,
      initialSupply: "1000000000",
    });
    expect(badDecimalsSchema.success).toBe(false);

    const prevCfg = process.env.METEORA_DBC_CONFIG_DEVNET;
    const prevFee = process.env.HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT;
    process.env.METEORA_DBC_CONFIG_DEVNET = (
      await Keypair.generate()
    ).publicKey.toBase58();
    process.env.HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT = creator;
    try {
      const { prepareSolanaTokenLaunch } = await import("../launch-service");
      const prepRes = await prepareSolanaTokenLaunch(
        "user_1",
        {
          network: "solana-devnet",
          creatorWallet: creator,
          launchMechanism: "bonding_curve",
          category: "community_meme",
          name: "Custom",
          symbol: "CUST",
          decimals: 9,
          initialSupply: "500000000",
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
      expect(prepRes.ok).toBe(false);
      if (!prepRes.ok) {
        expect(prepRes.error).toMatch(/1,000,000,000/i);
      }
    } finally {
      if (prevCfg === undefined) delete process.env.METEORA_DBC_CONFIG_DEVNET;
      else process.env.METEORA_DBC_CONFIG_DEVNET = prevCfg;
      if (prevFee === undefined) delete process.env.HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT;
      else process.env.HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT = prevFee;
    }
  });

  it("validates PoolConfig during both prepareSolanaTokenLaunch and confirmSolanaTokenLaunch", async () => {
    const creator = (await Keypair.generate()).publicKey.toBase58();
    const cfgPubkey = (await Keypair.generate()).publicKey;
    const mintPubkey = (await Keypair.generate()).publicKey;
    const prevCfg = process.env.METEORA_DBC_CONFIG_DEVNET;
    const prevFee = process.env.HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT;
    process.env.METEORA_DBC_CONFIG_DEVNET = cfgPubkey.toBase58();
    process.env.HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT = creator;

    try {
      const { prepareSolanaTokenLaunch, confirmSolanaTokenLaunch } =
        await import("../launch-service");

      // Preparation fails on legacy PoolConfig
      mockGetAccountInfo.mockResolvedValue({
        owner: METEORA_DBC_PROGRAM_ID,
        data: buildPoolConfigBuffer({
          fixedTokenSupplyFlag: 0,
          preMigrationTokenSupply: BigInt(0),
          postMigrationTokenSupply: BigInt(0),
        }),
      });
      const prepFail = await prepareSolanaTokenLaunch(
        "user_1",
        {
          network: "solana-devnet",
          creatorWallet: creator,
          launchMechanism: "bonding_curve",
          category: "community_meme",
          name: "Legacy",
          symbol: "LEG",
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
      expect(prepFail.ok).toBe(false);
      if (!prepFail.ok) {
        expect(prepFail.error).toMatch(/fixedTokenSupplyFlag is 0/i);
      }

      // Confirmation also fails if PoolConfig is legacy/invalid
      mockDb.select.mockReturnValueOnce({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                id: "launch_confirm_1",
                creatorUserId: "user_1",
                creatorWallet: creator,
                network: "solana-devnet",
                launchMechanism: "bonding_curve",
                launchProvider: "meteora_dbc",
                tokenMintAddress: mintPubkey.toBase58(),
                tokenName: "Legacy",
                tokenSymbol: "LEG",
                decimals: 9,
                initialSupply: "1000000000",
                launchStatus: "awaiting_signature",
                feeStatus: "awaiting_signature",
                metadataUri:
                  "https://hafnir.app/api/launchpad/metadata/launch_confirm_1",
              },
            ],
          }),
        }),
      });
      mockGetParsedTransaction.mockResolvedValueOnce({
        meta: { err: null },
        transaction: {
          message: {
            staticAccountKeys: [new PublicKey(creator), mintPubkey],
            getAccountKeys: () => {
              const keys = [new PublicKey(creator), mintPubkey];
              return {
                length: keys.length,
                get: (i: number) => keys[i],
                staticAccountKeys: keys,
                keySegments: () => [keys],
              };
            },
            isAccountSigner: (idx: number) => idx === 0,
            compiledInstructions: [],
          },
        },
      });
      mockGetParsedAccountInfo.mockResolvedValueOnce({
        value: {
          data: {
            parsed: {
              info: {
                decimals: 9,
                mintAuthority: null,
                freezeAuthority: null,
                supply: "1547604781301012",
              },
            },
          },
        },
      });
      mockGetAccountInfo.mockResolvedValueOnce({
        owner: METEORA_DBC_PROGRAM_ID,
        data: buildPoolConfigBuffer({
          fixedTokenSupplyFlag: 0,
          preMigrationTokenSupply: BigInt(0),
          postMigrationTokenSupply: BigInt(0),
        }),
      });

      const confirmFail = await confirmSolanaTokenLaunch("user_1", {
        launchId: "launch_confirm_1",
        txSignature: "5xConfirmLegacyFail123",
      });
      expect(confirmFail.ok).toBe(false);
      if (!confirmFail.ok) {
        expect(confirmFail.error).toMatch(/fixedTokenSupplyFlag is 0/i);
      }
    } finally {
      if (prevCfg === undefined) delete process.env.METEORA_DBC_CONFIG_DEVNET;
      else process.env.METEORA_DBC_CONFIG_DEVNET = prevCfg;
      if (prevFee === undefined) delete process.env.HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT;
      else process.env.HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT = prevFee;
    }
  });
});
