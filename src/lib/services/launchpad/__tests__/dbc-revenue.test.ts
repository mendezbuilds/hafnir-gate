import { createHash } from "node:crypto";
import { type Connection, Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";
import {
  buildClaimDammV2PositionFeeTransaction,
  deriveDammV2PositionNftAccountPda,
  HAFNIR_DBC_FEE_RECIPIENT,
  inspectDammV2PositionRights,
} from "../dbc-revenue";
import { METEORA_DAMM_V2_PROGRAM_ID } from "../solana-instructions";

function makeDammV2PositionBuffer(params: {
  pool: PublicKey;
  nftMint: PublicKey;
  feeAPending: bigint;
  feeBPending: bigint;
  unlockedLiquidity: bigint;
  vestedLiquidity: bigint;
  permanentLockedLiquidity: bigint;
}): Buffer {
  const buf = Buffer.alloc(216);
  const disc = createHash("sha256")
    .update("account:Position")
    .digest()
    .subarray(0, 8);
  disc.copy(buf, 0, 0, 8);
  Buffer.from(params.pool.toBytes()).copy(buf, 8, 0, 32);
  Buffer.from(params.nftMint.toBytes()).copy(buf, 40, 0, 32);
  buf.writeBigUInt64LE(params.feeAPending, 136);
  buf.writeBigUInt64LE(params.feeBPending, 144);

  const writeU128 = (val: bigint, offset: number) => {
    let x = val;
    const mask = BigInt(0xff);
    const shift = BigInt(8);
    for (let i = 0; i < 16; i += 1) {
      buf[offset + i] = Number(x & mask);
      x >>= shift;
    }
  };
  writeU128(params.unlockedLiquidity, 152);
  writeU128(params.vestedLiquidity, 168);
  writeU128(params.permanentLockedLiquidity, 184);
  return buf;
}

describe("Meteora DBC & DAMM v2 Revenue Collection", () => {
  it("verifies permanently locked DAMM v2 LP position rights and HAFNIR ownership", async () => {
    const poolPk = (await Keypair.generate()).publicKey;
    const nftMintPk = (await Keypair.generate()).publicKey;
    const posPk = (await Keypair.generate()).publicKey;

    const posBuf = makeDammV2PositionBuffer({
      pool: poolPk,
      nftMint: nftMintPk,
      feeAPending: BigInt(125_000_000),
      feeBPending: BigInt(50_000_000),
      unlockedLiquidity: BigInt(0),
      vestedLiquidity: BigInt(0),
      permanentLockedLiquidity: BigInt("999999999999999"),
    });

    const mockConn = {
      getAccountInfo: vi.fn().mockResolvedValue({
        owner: METEORA_DAMM_V2_PROGRAM_ID,
        data: posBuf,
      }),
      getParsedAccountInfo: vi.fn().mockResolvedValue({
        value: {
          data: {
            parsed: {
              info: {
                owner: HAFNIR_DBC_FEE_RECIPIENT,
              },
            },
          },
        },
      }),
    } as unknown as Connection;

    const rights = await inspectDammV2PositionRights(
      mockConn,
      posPk.toBase58(),
    );
    expect(rights).not.toBeNull();
    expect(rights?.isHafnirOwner).toBe(true);
    expect(rights?.isPermanentlyLockedOnly).toBe(true);
    expect(rights?.unlockedLiquidity).toBe("0");
    expect(rights?.permanentLockedLiquidity).toBe("999999999999999");
    expect(rights?.feeAPendingRaw).toBe("125000000");
    expect(rights?.feeBPendingRaw).toBe("50000000");
    expect(rights?.positionNftAccount).toBe(
      (await deriveDammV2PositionNftAccountPda(nftMintPk)).toBase58(),
    );
  });

  it("builds DAMM v2 claim_position_fee transaction for HAFNIR locked LP position", async () => {
    const poolPk = (await Keypair.generate()).publicKey;
    const nftMintPk = (await Keypair.generate()).publicKey;
    const posPk = (await Keypair.generate()).publicKey;
    const tokenAMint = (await Keypair.generate()).publicKey;
    const tokenBMint = (await Keypair.generate()).publicKey;
    const payer = (await Keypair.generate()).publicKey;
    const hafnirOwner = new PublicKey(HAFNIR_DBC_FEE_RECIPIENT);

    const posBuf = makeDammV2PositionBuffer({
      pool: poolPk,
      nftMint: nftMintPk,
      feeAPending: BigInt(10_000),
      feeBPending: BigInt(20_000),
      unlockedLiquidity: BigInt(0),
      vestedLiquidity: BigInt(0),
      permanentLockedLiquidity: BigInt(500_000),
    });

    const mockConn = {
      getAccountInfo: vi.fn().mockResolvedValue({
        owner: METEORA_DAMM_V2_PROGRAM_ID,
        data: posBuf,
      }),
      getParsedAccountInfo: vi.fn().mockResolvedValue({
        value: {
          data: {
            parsed: { info: { owner: HAFNIR_DBC_FEE_RECIPIENT } },
          },
        },
      }),
    } as unknown as Connection;

    const res = await buildClaimDammV2PositionFeeTransaction({
      connection: mockConn,
      poolAddress: poolPk.toBase58(),
      positionAddress: posPk.toBase58(),
      tokenAMint,
      tokenBMint,
      owner: hafnirOwner,
      payer,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.transaction.instructions).toHaveLength(3);
      const claimIx = res.transaction.instructions[2];
      expect(claimIx?.programId.equals(METEORA_DAMM_V2_PROGRAM_ID)).toBe(true);
      expect(claimIx?.keys).toHaveLength(15);
      expect(claimIx?.keys[10]?.pubkey.equals(hafnirOwner)).toBe(true);
      expect(claimIx?.keys[10]?.isSigner).toBe(true);
    }
  });
});
