import { type Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";
import {
  CREATE_CONFIG_DISCRIMINATOR,
  createMeteoraDbcConfigInstruction,
  decodeMeteoraDbcPoolConfigAccount,
  findExistingHafnirDbcDevnetConfigs,
  HAFNIR_DBC_DEVNET_FEE_CLAIMER,
  HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER,
  HAFNIR_DBC_DEVNET_QUOTE_MINT,
  METEORA_DBC_POOL_CONFIG_SIZE,
  poolConfigAccountDiscriminator,
  verifyInitializedDbcDevnetConfig,
} from "../meteora-dbc-config";
import { METEORA_DBC_PROGRAM_ID } from "../solana-instructions";

function makePoolConfigBuffer(params: {
  quoteMint?: string;
  feeClaimer?: string;
  leftoverReceiver?: string;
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
});
