import { createHash } from "node:crypto";
import { type Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockSelectRows, mockInsertValues } = vi.hoisted(() => ({
  mockSelectRows: vi.fn(),
  mockInsertValues: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          limit: mockSelectRows,
          orderBy: () => ({
            limit: mockSelectRows,
          }),
        }),
      }),
    }),
    insert: () => ({
      values: (vals: unknown) => {
        mockInsertValues(vals);
        return { onConflictDoNothing: vi.fn().mockResolvedValue([]) };
      },
    }),
  }),
}));

import {
  buildClaimDammV2PositionFeeTransaction,
  deriveDammV2PositionNftAccountPda,
  deriveDammV2PositionPda,
  discoverHafnirDammV2Positions,
  getHafnirDbcRevenueSummary,
  HAFNIR_DBC_FEE_RECIPIENT,
  inspectDammV2PositionRights,
  recordDbcRevenueClaim,
  resolveDbcFeeClaimerForCluster,
  resolveDbcLeftoverReceiverForCluster,
} from "../dbc-revenue";
import {
  METEORA_DAMM_V2_PROGRAM_ID,
  METEORA_DBC_PROGRAM_ID,
} from "../solana-instructions";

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

  it("enforces environment-aware DBC fee recipients and never falls back to Devnet for Mainnet", async () => {
    const prevMainnetClaimer = process.env.HAFNIR_DBC_MAINNET_FEE_CLAIMER;
    const prevSolanaRecipient = process.env.HAFNIR_SOLANA_FEE_RECIPIENT;
    const prevMainnetLeftover = process.env.HAFNIR_DBC_MAINNET_LEFTOVER_RECEIVER;

    try {
      delete process.env.HAFNIR_DBC_MAINNET_FEE_CLAIMER;
      delete process.env.HAFNIR_SOLANA_FEE_RECIPIENT;
      delete process.env.HAFNIR_DBC_MAINNET_LEFTOVER_RECEIVER;

      const devnetRes = resolveDbcFeeClaimerForCluster("devnet");
      expect(devnetRes.ok).toBe(true);
      if (devnetRes.ok) {
        expect(devnetRes.address).toBe(HAFNIR_DBC_FEE_RECIPIENT);
      }

      const missingMainnet = resolveDbcFeeClaimerForCluster("mainnet-beta");
      expect(missingMainnet.ok).toBe(false);

      // Reject accidental use of Devnet address for Mainnet
      process.env.HAFNIR_DBC_MAINNET_FEE_CLAIMER = HAFNIR_DBC_FEE_RECIPIENT;
      const rejectedDevnetOnMainnet =
        resolveDbcFeeClaimerForCluster("mainnet-beta");
      expect(rejectedDevnetOnMainnet.ok).toBe(false);

      // Accept distinct valid Mainnet recipient
      const mainnetPk = (await Keypair.generate()).publicKey.toBase58();
      process.env.HAFNIR_DBC_MAINNET_FEE_CLAIMER = mainnetPk;
      const validMainnet = resolveDbcFeeClaimerForCluster("mainnet-beta");
      expect(validMainnet).toEqual({ ok: true, address: mainnetPk });

      const validLeftover =
        resolveDbcLeftoverReceiverForCluster("mainnet-beta");
      expect(validLeftover).toEqual({ ok: true, address: mainnetPk });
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

  describe("Claim Verification & Automatic DAMM v2 Position Discovery", () => {
    beforeEach(() => {
      vi.clearAllMocks();
      mockSelectRows.mockResolvedValue([]);
    });

    it("verifies DBC and DAMM v2 program instructions in recordDbcRevenueClaim and rejects spoofed transfers", async () => {
      const poolPk = (await Keypair.generate()).publicKey;
      const mintPk = (await Keypair.generate()).publicKey;
      const recipientPk = new PublicKey(HAFNIR_DBC_FEE_RECIPIENT);

      // 1. Rejects SystemProgram transfer pretending to be a DBC claim
      const spoofedTx = {
        blockTime: 1_700_000_000,
        meta: {
          err: null,
          preBalances: [1_000_000_000, 500_000_000],
          postBalances: [900_000_000, 600_000_000],
          preTokenBalances: [],
          postTokenBalances: [],
        },
        transaction: {
          message: {
            getAccountKeys: () => ({
              length: 3,
              get: (i: number) =>
                [poolPk, recipientPk, SystemProgram.programId][i],
            }),
            compiledInstructions: [
              { programIdIndex: 2, accountKeyIndexes: [0, 1] },
            ],
          },
        },
      };
      const connSpoof = {
        getTransaction: vi.fn().mockResolvedValue(spoofedTx),
      } as unknown as Connection;

      const spoofRes = await recordDbcRevenueClaim({
        connection: connSpoof,
        cluster: "devnet",
        claimType: "dbc_partner_fee",
        poolAddress: poolPk.toBase58(),
        tokenMint: mintPk.toBase58(),
        txSignature: "5".repeat(64),
      });
      expect(spoofRes.ok).toBe(false);
      if (!spoofRes.ok) {
        expect(spoofRes.error).toMatch(/did not invoke Meteora DBC/i);
      }
      expect(mockInsertValues).not.toHaveBeenCalled();

      // 2. Accepts valid DBC claim invoking METEORA_DBC_PROGRAM_ID for poolPk
      const validDbcTx = {
        ...spoofedTx,
        transaction: {
          message: {
            getAccountKeys: () => ({
              length: 3,
              get: (i: number) =>
                [poolPk, recipientPk, METEORA_DBC_PROGRAM_ID][i],
            }),
            compiledInstructions: [
              { programIdIndex: 2, accountKeyIndexes: [0, 1] },
            ],
          },
        },
      };
      const connValid = {
        getTransaction: vi.fn().mockResolvedValue(validDbcTx),
      } as unknown as Connection;

      const okRes = await recordDbcRevenueClaim({
        connection: connValid,
        cluster: "devnet",
        claimType: "dbc_partner_fee",
        poolAddress: poolPk.toBase58(),
        tokenMint: mintPk.toBase58(),
        txSignature: "6".repeat(64),
      });
      expect(okRes).toEqual({
        ok: true,
        duplicate: false,
        quoteAmountRaw: "100000000",
        baseAmountRaw: "0",
      });
      expect(mockInsertValues).toHaveBeenCalledTimes(1);

      // 3. Duplicate txSignature returns duplicate: true without re-inserting
      mockSelectRows.mockResolvedValueOnce([
        { quoteAmountRaw: "100000000", baseAmountRaw: "0" },
      ]);
      const dupRes = await recordDbcRevenueClaim({
        connection: connValid,
        cluster: "devnet",
        claimType: "dbc_partner_fee",
        poolAddress: poolPk.toBase58(),
        tokenMint: mintPk.toBase58(),
        txSignature: "6".repeat(64),
      });
      expect(dupRes).toEqual({
        ok: true,
        duplicate: true,
        quoteAmountRaw: "100000000",
        baseAmountRaw: "0",
      });
      expect(mockInsertValues).toHaveBeenCalledTimes(1);
    });

    it("discovers HAFNIR-owned DAMM v2 positions and aggregates unclaimed LP fees in getHafnirDbcRevenueSummary", async () => {
      const poolPk = (await Keypair.generate()).publicKey;
      const nftMintPk = (await Keypair.generate()).publicKey;
      const invalidNftPk = (await Keypair.generate()).publicKey;
      const posPda = await deriveDammV2PositionPda(nftMintPk);
      const posBuf = makeDammV2PositionBuffer({
        pool: poolPk,
        nftMint: nftMintPk,
        feeAPending: BigInt(45_000),
        feeBPending: BigInt(90_000),
        unlockedLiquidity: BigInt(0),
        vestedLiquidity: BigInt(0),
        permanentLockedLiquidity: BigInt(1_000_000),
      });

      const mockConn = {
        getParsedTokenAccountsByOwner: vi
          .fn()
          .mockImplementation(async (_owner, filter: { programId: PublicKey }) => {
            if (filter.programId.equals(METEORA_DAMM_V2_PROGRAM_ID)) {
              return { value: [] };
            }
            if (
              filter.programId.toBase58() ===
              "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
            ) {
              return {
                value: [
                  {
                    account: {
                      data: {
                        parsed: {
                          info: {
                            mint: nftMintPk.toBase58(),
                            tokenAmount: { amount: "1", decimals: 0 },
                          },
                        },
                      },
                    },
                  },
                  {
                    account: {
                      data: {
                        parsed: {
                          info: {
                            mint: invalidNftPk.toBase58(),
                            tokenAmount: { amount: "1", decimals: 0 },
                          },
                        },
                      },
                    },
                  },
                ],
              };
            }
            return { value: [] };
          }),
        getMultipleAccountsInfo: vi.fn().mockResolvedValue([
          { owner: METEORA_DAMM_V2_PROGRAM_ID, data: posBuf },
          null, // invalid/non-position NFT ignored
        ]),
      } as unknown as Connection;

      const discovered = await discoverHafnirDammV2Positions(
        mockConn,
        "devnet",
      );
      expect(discovered).toHaveLength(1);
      expect(discovered[0]?.positionAddress).toBe(posPda.toBase58());
      expect(discovered[0]?.feeAPendingRaw).toBe("45000");
      expect(discovered[0]?.feeBPendingRaw).toBe("90000");

      mockSelectRows.mockResolvedValueOnce([
        {
          claimType: "dbc_partner_fee",
          quoteAmountRaw: "1000000",
          baseAmountRaw: "0",
        },
        {
          claimType: "damm_v2_position_fee",
          quoteAmountRaw: "250000",
          baseAmountRaw: "5000",
        },
      ]);
      const summary = await getHafnirDbcRevenueSummary({
        connection: mockConn,
        cluster: "devnet",
      });
      expect(summary.dammV2PositionsCount).toBe(1);
      expect(summary.unclaimed.dammV2FeeAPendingTotal).toBe("45000");
      expect(summary.unclaimed.dammV2FeeBPendingTotal).toBe("90000");
      expect(summary.claimed.dbcQuoteLamports).toBe("1000000");
      expect(summary.claimed.dammV2QuoteLamports).toBe("250000");
      expect(summary.claimed.quoteLamports).toBe("1250000");
    });
  });
});
