import { type Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";
import {
  CREATE_CONFIG_DISCRIMINATOR,
  createMeteoraDbcConfigInstruction,
  decodeMeteoraDbcPoolConfigAccount,
  findExistingHafnirDbcDevnetConfigs,
  HAFNIR_DBC_CREATOR_LOCKED_LP_PCT,
  HAFNIR_DBC_DEVNET_CURVE_PARAMS,
  HAFNIR_DBC_DEVNET_FEE_CLAIMER,
  HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER,
  HAFNIR_DBC_DEVNET_QUOTE_MINT,
  HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW,
  HAFNIR_DBC_MAINNET_CLIFF_FEE_NUMERATOR,
  HAFNIR_DBC_MAINNET_CURVE_PARAMS,
  HAFNIR_DBC_MAINNET_GROSS_FEE_BPS,
  HAFNIR_DBC_MIGRATION_DAMM_V2,
  HAFNIR_DBC_PARTNER_LOCKED_LP_PCT,
  HAFNIR_DBC_TOKEN_DECIMAL,
  METEORA_DBC_POOL_CONFIG_SIZE,
  poolConfigAccountDiscriminator,
  validateHafnirDbcPoolConfigRules,
  verifyInitializedDbcDevnetConfig,
} from "../meteora-dbc-config";
import { METEORA_DBC_PROGRAM_ID } from "../solana-instructions";

function makePoolConfigBuffer(params: {
  quoteMint?: string;
  feeClaimer?: string;
  leftoverReceiver?: string;
  fixedTokenSupplyFlag?: number;
  preMigrationTokenSupply?: bigint;
}): Buffer {
  const buf = Buffer.alloc(METEORA_DBC_POOL_CONFIG_SIZE);
  poolConfigAccountDiscriminator().copy(buf, 0, 0, 8);
  Buffer.from(
    new PublicKey(params.quoteMint ?? HAFNIR_DBC_DEVNET_QUOTE_MINT).toBytes(),
  ).copy(buf, 8, 0, 32);
  Buffer.from(
    new PublicKey(params.feeClaimer ?? HAFNIR_DBC_DEVNET_FEE_CLAIMER).toBytes(),
  ).copy(buf, 40, 0, 32);
  Buffer.from(
    new PublicKey(
      params.leftoverReceiver ?? HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER,
    ).toBytes(),
  ).copy(buf, 72, 0, 32);
  buf.writeBigUInt64LE(
    HAFNIR_DBC_DEVNET_CURVE_PARAMS.cliffFeeNumerator,
    104,
  );
  buf[233] = HAFNIR_DBC_MIGRATION_DAMM_V2;
  buf[235] = HAFNIR_DBC_TOKEN_DECIMAL;
  buf[239] = HAFNIR_DBC_PARTNER_LOCKED_LP_PCT;
  buf[241] = HAFNIR_DBC_CREATOR_LOCKED_LP_PCT;
  buf[244] = params.fixedTokenSupplyFlag ?? 1;
  buf.writeBigUInt64LE(
    HAFNIR_DBC_DEVNET_CURVE_PARAMS.migrationQuoteThresholdLamports,
    264,
  );
  buf.writeBigUInt64LE(
    params.preMigrationTokenSupply ?? HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW,
    344,
  );
  buf.writeBigUInt64LE(HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW, 352);
  return buf;
}

describe("Meteora DBC Devnet PoolConfig Initializer", () => {
  it("builds create_config instruction with exact Anchor discriminator, account order, and HAFNIR Devnet parameters", async () => {
    const configKp = await Keypair.generate();
    const payerKp = await Keypair.generate();
    const ix = await createMeteoraDbcConfigInstruction({
      config: configKp.publicKey,
      payer: payerKp.publicKey,
    });

    expect(ix.programId.equals(METEORA_DBC_PROGRAM_ID)).toBe(true);
    expect(Buffer.from(ix.data).subarray(0, 8).equals(CREATE_CONFIG_DISCRIMINATOR)).toBe(
      true,
    );
    expect(ix.keys).toHaveLength(8);
    expect(ix.keys[0]).toEqual({
      pubkey: configKp.publicKey,
      isSigner: true,
      isWritable: true,
    });
    expect(ix.keys[1]?.pubkey.toBase58()).toBe(HAFNIR_DBC_DEVNET_FEE_CLAIMER);
    expect(ix.keys[2]?.pubkey.toBase58()).toBe(
      HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER,
    );
    expect(ix.keys[3]?.pubkey.toBase58()).toBe(HAFNIR_DBC_DEVNET_QUOTE_MINT);
    expect(ix.keys[4]).toEqual({
      pubkey: payerKp.publicKey,
      isSigner: true,
      isWritable: true,
    });
    expect(ix.keys[5]?.pubkey.equals(SystemProgram.programId)).toBe(true);
    expect(ix.keys[7]?.pubkey.equals(METEORA_DBC_PROGRAM_ID)).toBe(true);
  });

  it("detects existing matching and conflicting PoolConfig accounts to prevent duplicate initialization", async () => {
    const matchingPk = (await Keypair.generate()).publicKey;
    const conflictPk = (await Keypair.generate()).publicKey;
    const wrongQuote = (await Keypair.generate()).publicKey.toBase58();

    const mockConn = {
      getProgramAccounts: vi.fn().mockResolvedValue([
        {
          pubkey: conflictPk,
          account: { data: makePoolConfigBuffer({ quoteMint: wrongQuote }) },
        },
        {
          pubkey: matchingPk,
          account: { data: makePoolConfigBuffer({}) },
        },
      ]),
    } as unknown as Connection;

    const inspection = await findExistingHafnirDbcDevnetConfigs(mockConn);
    expect(inspection.matchingConfig?.pubkey).toBe(matchingPk.toBase58());
    expect(inspection.conflictingConfigs).toHaveLength(1);
    expect(inspection.conflictingConfigs[0]?.pubkey).toBe(
      conflictPk.toBase58(),
    );
    expect(inspection.conflictingConfigs[0]?.reason).toMatch(/quoteMint/i);
  });

  it("verifies initialized PoolConfig account owner, discriminator, and parameters on Devnet", async () => {
    const configPk = (await Keypair.generate()).publicKey;
    const validData = makePoolConfigBuffer({});
    const decoded = decodeMeteoraDbcPoolConfigAccount(validData);
    expect(decoded?.discriminatorOk).toBe(true);
    expect(decoded?.quoteMint).toBe(HAFNIR_DBC_DEVNET_QUOTE_MINT);

    const mockConn = {
      getTransaction: vi.fn().mockResolvedValue({ meta: { err: null } }),
      getAccountInfo: vi.fn().mockResolvedValue({
        owner: METEORA_DBC_PROGRAM_ID,
        data: validData,
      }),
    } as unknown as Connection;

    const ok = await verifyInitializedDbcDevnetConfig(
      mockConn,
      configPk,
      "5".repeat(88),
    );
    expect(ok.ok).toBe(true);

    const unfixedFail = await verifyInitializedDbcDevnetConfig(
      {
        getAccountInfo: vi.fn().mockResolvedValue({
          owner: METEORA_DBC_PROGRAM_ID,
          data: makePoolConfigBuffer({ fixedTokenSupplyFlag: 0 }),
        }),
      } as unknown as Connection,
      configPk,
    );
    expect(unfixedFail.ok).toBe(false);
    if (!unfixedFail.ok) {
      expect(unfixedFail.error).toMatch(/fixedTokenSupplyFlag/i);
    }

    const wrongOwnerConn = {
      getAccountInfo: vi.fn().mockResolvedValue({
        owner: SystemProgram.programId,
        data: validData,
      }),
    } as unknown as Connection;
    const fail = await verifyInitializedDbcDevnetConfig(
      wrongOwnerConn,
      configPk,
    );
    expect(fail.ok).toBe(false);
    if (!fail.ok) {
      expect(fail.error).toMatch(/owned by/i);
    }
  });

  it("targets 125 bps (12,500,000) on both Mainnet and Devnet and flags legacy 100 bps", async () => {
    const configKp = await Keypair.generate();
    const payerKp = await Keypair.generate();
    const mainnetIx = await createMeteoraDbcConfigInstruction({
      config: configKp.publicKey,
      payer: payerKp.publicKey,
      cluster: "mainnet-beta",
    });

    expect(HAFNIR_DBC_MAINNET_GROSS_FEE_BPS).toBe(125);
    expect(HAFNIR_DBC_MAINNET_CLIFF_FEE_NUMERATOR).toBe(BigInt("12500000"));
    expect(Buffer.from(mainnetIx.data).readBigUInt64LE(8)).toBe(
      HAFNIR_DBC_MAINNET_CURVE_PARAMS.cliffFeeNumerator,
    );

    const target125BpsDecoded = decodeMeteoraDbcPoolConfigAccount(
      makePoolConfigBuffer({}),
    )!;
    expect(
      validateHafnirDbcPoolConfigRules(target125BpsDecoded, {
        feeClaimer: HAFNIR_DBC_DEVNET_FEE_CLAIMER,
        leftoverReceiver: HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER,
        cluster: "devnet",
      }),
    ).toEqual([]);

    const legacyBuf = makePoolConfigBuffer({});
    legacyBuf.writeBigUInt64LE(BigInt("10000000"), 104);
    const legacy100BpsDecoded = decodeMeteoraDbcPoolConfigAccount(legacyBuf)!;

    const mainnetConflicts = validateHafnirDbcPoolConfigRules(
      legacy100BpsDecoded,
      {
        feeClaimer: HAFNIR_DBC_DEVNET_FEE_CLAIMER,
        leftoverReceiver: HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER,
        cluster: "mainnet-beta",
      },
    );
    expect(mainnetConflicts.some((c) => /legacy 100 bps/i.test(c))).toBe(true);
  });
});
