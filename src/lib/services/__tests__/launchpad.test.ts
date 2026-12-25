// @vitest-environment node
import { createHash } from "node:crypto";
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeSqrtPriceX96,
  confirmLaunchSchema,
  createMetadataAccountV3Instruction,
  createMeteoraDbcInitializeVirtualPoolInstruction,
  createRaydiumCpmmInitializeInstruction,
  createRaydiumCpmmSwapBaseInputInstruction,
  decimalStringToBaseUnits,
  findMeteoraDbcAddresses,
  findRaydiumCpmmAddresses,
  getMeteoraDbcConfigPubkey,
  integerSqrt,
  METEORA_DBC_PROGRAM_ID,
  prepareLaunchSchema,
  RAYDIUM_CPMM_PROGRAM_IDS,
  SOLANA_WSOL_MINT,
  sortTokenMints,
  verifyMeteoraDbcConfigOnChain,
} from "../launchpad";
import { FIXED_SUPPLY_ERC20_BYTECODE } from "../launchpad/erc20-artifact";

describe("Phase C Solana Launchpad builders & validation", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("converts decimal token amounts to exact bigint base units", () => {
    expect(decimalStringToBaseUnits("1000000000", 9)).toBe(
      BigInt("1000000000000000000"),
    );
    expect(decimalStringToBaseUnits("0.25", 9)).toBe(BigInt("250000000"));
    expect(decimalStringToBaseUnits("12.5", 6)).toBe(BigInt("12500000"));
  });

  it("sorts token mints deterministically for Raydium CPMM", async () => {
    const mintA = (await Keypair.generate()).publicKey;
    const mintB = new PublicKey(SOLANA_WSOL_MINT);
    const sorted = sortTokenMints(mintA, mintB);

    expect(
      Buffer.compare(
        Buffer.from(sorted.token0Mint.toBytes()),
        Buffer.from(sorted.token1Mint.toBytes()),
      ),
    ).toBeLessThan(0);
  });

  it("derives Raydium CPMM PDAs and builds 20-account initialize instruction", async () => {
    const creator = (await Keypair.generate()).publicKey;
    const baseMint = (await Keypair.generate()).publicKey;
    const quoteMint = new PublicKey(SOLANA_WSOL_MINT);
    const { token0Mint, token1Mint } = sortTokenMints(baseMint, quoteMint);

    const addrs = await findRaydiumCpmmAddresses({
      cluster: "devnet",
      token0Mint,
      token1Mint,
    });
    expect(addrs.programId.toBase58()).toBe(
      RAYDIUM_CPMM_PROGRAM_IDS.devnet.toBase58(),
    );

    const { instruction, poolState } =
      await createRaydiumCpmmInitializeInstruction({
        cluster: "devnet",
        creator,
        token0Mint,
        token1Mint,
        initAmount0: BigInt(1_000_000),
        initAmount1: BigInt(2_000_000),
      });

    expect(poolState.toBase58()).toBe(addrs.poolState.toBase58());
    expect(instruction.keys).toHaveLength(20);
    expect(instruction.data.length).toBe(8 + 8 + 8 + 8);
  });

  it("derives Meteora DBC PDAs and builds 16-account virtual pool instruction", async () => {
    const config = (await Keypair.generate()).publicKey;
    const creator = (await Keypair.generate()).publicKey;
    const baseMint = (await Keypair.generate()).publicKey;
    const quoteMint = new PublicKey(SOLANA_WSOL_MINT);

    const addrs = await findMeteoraDbcAddresses({
      config,
      baseMint,
      quoteMint,
    });
    const { instruction, pool } =
      await createMeteoraDbcInitializeVirtualPoolInstruction({
        config,
        creator,
        baseMint,
        quoteMint,
        payer: creator,
        name: "Hafnir Test",
        symbol: "HTST",
        uri: "https://hafnir.app/api/launchpad/metadata/launch_1",
      });

    expect(pool.toBase58()).toBe(addrs.pool.toBase58());
    expect(instruction.programId.toBase58()).toBe(
      METEORA_DBC_PROGRAM_ID.toBase58(),
    );
    expect(instruction.keys).toHaveLength(16);
    expect(instruction.data.length).toBeGreaterThan(20);

    // Verify pool PDA matches sorted-mint derivation regardless of whether baseMint < quoteMint or baseMint > quoteMint
    const {
      deriveDbcPoolAddress,
      deriveDbcTokenVaultAddress,
    } = await import("@meteora-ag/dynamic-bonding-curve-sdk");
    const sdkShim = (pk: PublicKey) =>
      ({
        toBuffer: () => Buffer.from(pk.toBytes()),
        toBytes: () => pk.toBytes(),
        toBase58: () => pk.toBase58(),
      }) as unknown as Parameters<typeof deriveDbcPoolAddress>[0];

    const lowMint = new PublicKey("11111111111111111111111111111112");
    const highMint = new PublicKey("Zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz".slice(0, 44).replace(/z/g, "z"));
    for (const candidateBase of [lowMint, highMint]) {
      const derived = await findMeteoraDbcAddresses({
        config,
        baseMint: candidateBase,
        quoteMint,
      });
      const expectedPool = deriveDbcPoolAddress(
        sdkShim(quoteMint),
        sdkShim(candidateBase),
        sdkShim(config),
      );
      expect(derived.pool.toBase58()).toBe(expectedPool.toBase58());
      expect(derived.baseVault.toBase58()).toBe(
        deriveDbcTokenVaultAddress(expectedPool, sdkShim(candidateBase)).toBase58(),
      );
      expect(derived.quoteVault.toBase58()).toBe(
        deriveDbcTokenVaultAddress(expectedPool, sdkShim(quoteMint)).toBase58(),
      );
    }
  });

  it("serializes Metaplex CreateMetadataAccountV3 with discriminator 33", async () => {
    const mint = (await Keypair.generate()).publicKey;
    const authority = (await Keypair.generate()).publicKey;
    const ix = await createMetadataAccountV3Instruction({
      mint,
      mintAuthority: authority,
      payer: authority,
      updateAuthority: authority,
      name: "Hafnir",
      symbol: "HFNR",
      uri: "https://hafnir.app/meta.json",
    });

    expect(ix.data[0]).toBe(33);
    expect(ix.keys).toHaveLength(7);

    const tx = new Transaction({
      feePayer: authority,
      blockhash: "11111111111111111111111111111111" as never,
      lastValidBlockHeight: 100,
    }).add(ix);
    expect(tx.instructions).toHaveLength(1);
  });

  it("validates prepare and confirm launch schemas", async () => {
    const wallet = (await Keypair.generate()).publicKey.toBase58();
    const valid = prepareLaunchSchema.safeParse({
      network: "solana-devnet",
      creatorWallet: wallet,
      launchMechanism: "instant_pool",
      name: "Hafnir Token",
      symbol: "hfnr",
      decimals: 9,
      initialSupply: "1000000000",
      quoteSymbol: "SOL",
      initialQuoteLiquidity: "0.25",
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.symbol).toBe("HFNR");
    }

    const badImg = prepareLaunchSchema.safeParse({
      network: "solana-devnet",
      creatorWallet: wallet,
      launchMechanism: "instant_pool",
      name: "Hafnir Token",
      symbol: "HFNR",
      initialSupply: "1000",
      imageUrl: "javascript:alert(1)",
    });
    expect(badImg.success).toBe(false);

    const confirmOk = confirmLaunchSchema.safeParse({
      launchId: "launch_123",
      txSignature: "5".repeat(64),
    });
    expect(confirmOk.success).toBe(true);
  });

  it("builds Raydium CPMM swap_base_input instruction for Solana creator initial buy", async () => {
    const payer = (await Keypair.generate()).publicKey;
    const outputMint = (await Keypair.generate()).publicKey;
    const inputMint = new PublicKey(SOLANA_WSOL_MINT);

    const ix = await createRaydiumCpmmSwapBaseInputInstruction({
      cluster: "devnet",
      payer,
      inputMint,
      outputMint,
      amountIn: BigInt(100_000_000),
      minimumAmountOut: BigInt(1),
    });

    expect(ix.keys).toHaveLength(13);
    expect(ix.data.length).toBe(24);
  });

  it("computes exact Uniswap v3 sqrtPriceX96 and includes compiled immutable ERC-20 bytecode", () => {
    expect(integerSqrt(BigInt(16))).toBe(BigInt(4));
    const sqrt = computeSqrtPriceX96(BigInt(1_000_000), BigInt(1_000_000));
    expect(sqrt).toBe(BigInt(1) << BigInt(96));
    expect(FIXED_SUPPLY_ERC20_BYTECODE.startsWith("0x60")).toBe(true);
    expect(FIXED_SUPPLY_ERC20_BYTECODE.length).toBeGreaterThan(2000);
  });

  it("enforces cluster-isolated Meteora DBC config and verifies ownership on-chain", async () => {
    const devnetKey = (await Keypair.generate()).publicKey.toBase58();
    process.env.METEORA_DBC_CONFIG_DEVNET = devnetKey;
    delete process.env.METEORA_DBC_CONFIG_MAINNET;

    expect(getMeteoraDbcConfigPubkey("devnet")?.toBase58()).toBe(devnetKey);
    expect(getMeteoraDbcConfigPubkey("mainnet-beta")).toBeNull();

    const cfgPubkey = (await Keypair.generate()).publicKey;
    const missingRes = await verifyMeteoraDbcConfigOnChain(
      { getAccountInfo: async () => null } as never,
      cfgPubkey,
      "mainnet-beta",
    );
    expect(missingRes.ok).toBe(false);

    const wrongOwnerRes = await verifyMeteoraDbcConfigOnChain(
      {
        getAccountInfo: async () => ({
          owner: (await Keypair.generate()).publicKey,
          data: Buffer.alloc(64),
        }),
      } as never,
      cfgPubkey,
      "mainnet-beta",
    );
    expect(wrongOwnerRes.ok).toBe(false);

    const {
      HAFNIR_DBC_DEVNET_FEE_CLAIMER,
      HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER,
      HAFNIR_DBC_DEVNET_QUOTE_MINT,
      HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW,
      HAFNIR_DBC_MAINNET_CURVE_PARAMS,
      METEORA_DBC_POOL_CONFIG_SIZE,
    } = await import("../launchpad/meteora-dbc-config");
    const mainnetFeeClaimer = (await Keypair.generate()).publicKey.toBase58();
    process.env.HAFNIR_DBC_MAINNET_FEE_CLAIMER = mainnetFeeClaimer;
    const validConfigData = Buffer.alloc(METEORA_DBC_POOL_CONFIG_SIZE);
    createHash("sha256")
      .update("account:PoolConfig")
      .digest()
      .copy(validConfigData, 0, 0, 8);
    Buffer.from(new PublicKey(HAFNIR_DBC_DEVNET_QUOTE_MINT).toBytes()).copy(validConfigData, 8, 0, 32);
    Buffer.from(new PublicKey(mainnetFeeClaimer).toBytes()).copy(validConfigData, 40, 0, 32);
    Buffer.from(new PublicKey(mainnetFeeClaimer).toBytes()).copy(validConfigData, 72, 0, 32);
    validConfigData.writeBigUInt64LE(HAFNIR_DBC_MAINNET_CURVE_PARAMS.cliffFeeNumerator, 104);
    validConfigData[233] = 1;
    validConfigData[235] = 9;
    validConfigData[239] = 50;
    validConfigData[241] = 50;
    validConfigData[244] = 1;
    validConfigData.writeBigUInt64LE(HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW, 344);
    validConfigData.writeBigUInt64LE(HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW, 352);
    const validRes = await verifyMeteoraDbcConfigOnChain(
      {
        getAccountInfo: async () => ({
          owner: METEORA_DBC_PROGRAM_ID,
          data: validConfigData,
        }),
      } as never,
      cfgPubkey,
      "mainnet-beta",
    );
    expect(validRes.ok).toBe(true);

    delete process.env.HAFNIR_DBC_MAINNET_FEE_CLAIMER;
    delete process.env.METEORA_DBC_CONFIG_DEVNET;
  });
});
