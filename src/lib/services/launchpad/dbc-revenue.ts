import { createHash, randomUUID } from "node:crypto";
import { DynamicBondingCurveClient } from "@meteora-ag/dynamic-bonding-curve-sdk";
import {
  type Connection,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { dbcRevenueClaim } from "@/lib/db/schema";
import {
  HAFNIR_DBC_DEVNET_FEE_CLAIMER,
  HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER,
} from "./meteora-dbc-config";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  findAssociatedTokenAddress,
  findMeteoraDammV2Addresses,
  METEORA_DAMM_V2_POOL_AUTHORITY,
  METEORA_DAMM_V2_PROGRAM_ID,
  METEORA_DBC_PROGRAM_ID,
  SPL_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
} from "./solana-instructions";
import { type SolanaLaunchCluster, SOLANA_WSOL_MINT } from "./types";

export const HAFNIR_DBC_FEE_RECIPIENT = HAFNIR_DBC_DEVNET_FEE_CLAIMER;
export const HAFNIR_DBC_LEFTOVER_RECIPIENT = HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER;

export function resolveDbcFeeClaimerForCluster(
  cluster: SolanaLaunchCluster,
): { ok: true; address: string } | { ok: false; error: string } {
  if (cluster === "devnet") {
    const rawDevnet =
      process.env.HAFNIR_DBC_DEVNET_FEE_CLAIMER?.trim() ||
      HAFNIR_DBC_DEVNET_FEE_CLAIMER;
    try {
      const addr = new PublicKey(rawDevnet).toBase58();
      if (
        addr === SystemProgram.programId.toBase58() ||
        addr === SOLANA_WSOL_MINT
      ) {
        return {
          ok: false,
          error: "Devnet DBC fee claimer cannot be SystemProgram or WSOL.",
        };
      }
      return { ok: true, address: addr };
    } catch {
      return {
        ok: false,
        error: "HAFNIR_DBC_DEVNET_FEE_CLAIMER is not a valid Solana public key.",
      };
    }
  }

  const rawMainnet =
    process.env.HAFNIR_DBC_MAINNET_FEE_CLAIMER?.trim() ||
    process.env.HAFNIR_SOLANA_FEE_RECIPIENT?.trim();
  if (!rawMainnet) {
    return {
      ok: false,
      error:
        "Mainnet DBC fee recipient is not configured (set HAFNIR_DBC_MAINNET_FEE_CLAIMER or HAFNIR_SOLANA_FEE_RECIPIENT).",
    };
  }
  try {
    const addr = new PublicKey(rawMainnet).toBase58();
    if (
      addr === SystemProgram.programId.toBase58() ||
      addr === SOLANA_WSOL_MINT
    ) {
      return {
        ok: false,
        error: "Mainnet DBC fee claimer cannot be SystemProgram or WSOL.",
      };
    }
    if (addr === HAFNIR_DBC_DEVNET_FEE_CLAIMER) {
      return {
        ok: false,
        error:
          "Mainnet DBC fee recipient cannot use the Devnet fee claimer address.",
      };
    }
    return { ok: true, address: addr };
  } catch {
    return {
      ok: false,
      error: "Mainnet DBC fee recipient is not a valid Solana public key.",
    };
  }
}

export function resolveDbcLeftoverReceiverForCluster(
  cluster: SolanaLaunchCluster,
): { ok: true; address: string } | { ok: false; error: string } {
  if (cluster === "devnet") {
    return { ok: true, address: HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER };
  }
  const explicitMainnet =
    process.env.HAFNIR_DBC_MAINNET_LEFTOVER_RECEIVER?.trim();
  if (explicitMainnet) {
    try {
      const addr = new PublicKey(explicitMainnet).toBase58();
      if (
        addr === SystemProgram.programId.toBase58() ||
        addr === SOLANA_WSOL_MINT ||
        addr === HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER
      ) {
        return {
          ok: false,
          error:
            "Mainnet DBC leftover receiver cannot be SystemProgram, WSOL, or the Devnet address.",
        };
      }
      return { ok: true, address: addr };
    } catch {
      return {
        ok: false,
        error:
          "HAFNIR_DBC_MAINNET_LEFTOVER_RECEIVER is not a valid Solana public key.",
      };
    }
  }
  return resolveDbcFeeClaimerForCluster("mainnet-beta");
}

export type DbcRevenueClaimType =
  | "dbc_partner_fee"
  | "damm_v2_position_fee"
  | "dbc_leftover";

export interface DbcPoolRevenueSnapshot {
  poolAddress: string;
  configAddress: string;
  baseMint: string;
  quoteMint: string;
  creator: string;
  isMigrated: boolean;
  quoteReserveLamports: string;
  partnerQuoteFeeRaw: string;
  partnerBaseFeeRaw: string;
  creatorQuoteFeeRaw: string;
  creatorBaseFeeRaw: string;
  protocolQuoteFeeRaw: string;
  protocolBaseFeeRaw: string;
  feeClaimer: string;
  leftoverReceiver: string;
  partnerLockedLpPct: number;
  creatorLockedLpPct: number;
  dammV2PoolAddress: string;
}

export interface DammV2PositionRightsSnapshot {
  positionAddress: string;
  poolAddress: string;
  nftMint: string;
  positionNftAccount: string;
  nftOwnerWallet: string | null;
  isHafnirOwner: boolean;
  unlockedLiquidity: string;
  vestedLiquidity: string;
  permanentLockedLiquidity: string;
  isPermanentlyLockedOnly: boolean;
  feeAPendingRaw: string;
  feeBPendingRaw: string;
}

function anchorDiscriminator(name: string): Buffer {
  return createHash("sha256")
    .update(`global:${name}`)
    .digest()
    .subarray(0, 8);
}

function accountDiscriminator(name: string): Buffer {
  return createHash("sha256")
    .update(`account:${name}`)
    .digest()
    .subarray(0, 8);
}

function readU128LE(buf: Buffer, offset: number): bigint {
  let out = BigInt(0);
  const shift = BigInt(8);
  for (let i = 15; i >= 0; i -= 1) {
    out = (out << shift) + BigInt(buf[offset + i] ?? 0);
  }
  return out;
}

function asBigIntString(val: unknown): string {
  if (val === null || val === undefined) return "0";
  if (typeof val === "bigint" || typeof val === "number") return String(val);
  if (typeof val === "object" && val !== null && "toString" in val) {
    return (val as { toString: (radix?: number) => string }).toString(10);
  }
  return String(val);
}

function toSdkPublicKey(pk: PublicKey): never {
  return Object.assign(new PublicKey(pk.toBytes()), {
    toBuffer: () => Buffer.from(pk.toBytes()),
  }) as never;
}

export async function deriveDammV2PositionPda(
  positionNftMint: PublicKey,
): Promise<PublicKey> {
  const [pda] = await PublicKey.findProgramAddress(
    [Buffer.from("position"), Buffer.from(positionNftMint.toBytes())],
    METEORA_DAMM_V2_PROGRAM_ID,
  );
  return pda;
}

export async function deriveDammV2PositionNftAccountPda(
  positionNftMint: PublicKey,
): Promise<PublicKey> {
  const [pda] = await PublicKey.findProgramAddress(
    [
      Buffer.from("position_nft_account"),
      Buffer.from(positionNftMint.toBytes()),
    ],
    METEORA_DAMM_V2_PROGRAM_ID,
  );
  return pda;
}

export async function inspectDbcPoolRevenue(
  connection: Connection,
  poolAddress: string,
): Promise<DbcPoolRevenueSnapshot | null> {
  const poolPubkey = new PublicKey(poolAddress);
  const poolInfo = await connection.getAccountInfo(poolPubkey, "confirmed");
  if (!poolInfo || String(poolInfo.owner) !== METEORA_DBC_PROGRAM_ID.toBase58()) {
    return null;
  }

  const client = new DynamicBondingCurveClient(connection as never, "confirmed");
  const vp = client.program.coder.accounts.decode(
    "virtualPool",
    Buffer.from(poolInfo.data),
  ) as {
    poolState: Record<string, unknown>;
  };
  const ps = vp.poolState;
  const configPubkey = new PublicKey(
    (ps.config as PublicKey).toBytes(),
  );
  const cfgInfo = await connection.getAccountInfo(configPubkey, "confirmed");
  if (!cfgInfo) return null;

  const cfg = client.program.coder.accounts.decode(
    "poolConfig",
    Buffer.from(cfgInfo.data),
  ) as Record<string, unknown>;

  const baseMint = new PublicKey((ps.baseMint as PublicKey).toBytes());
  const quoteMint = new PublicKey((cfg.quoteMint as PublicKey).toBytes());
  const dammAddresses = await findMeteoraDammV2Addresses({
    tokenAMint: baseMint,
    tokenBMint: quoteMint,
  });

  return {
    poolAddress: poolPubkey.toBase58(),
    configAddress: configPubkey.toBase58(),
    baseMint: baseMint.toBase58(),
    quoteMint: quoteMint.toBase58(),
    creator: new PublicKey((ps.creator as PublicKey).toBytes()).toBase58(),
    isMigrated: Number(ps.isMigrated ?? 0) === 1,
    quoteReserveLamports: asBigIntString(ps.quoteReserve),
    partnerQuoteFeeRaw: asBigIntString(ps.partnerQuoteFee),
    partnerBaseFeeRaw: asBigIntString(ps.partnerBaseFee),
    creatorQuoteFeeRaw: asBigIntString(ps.creatorQuoteFee),
    creatorBaseFeeRaw: asBigIntString(ps.creatorBaseFee),
    protocolQuoteFeeRaw: asBigIntString(ps.protocolQuoteFee),
    protocolBaseFeeRaw: asBigIntString(ps.protocolBaseFee),
    feeClaimer: new PublicKey((cfg.feeClaimer as PublicKey).toBytes()).toBase58(),
    leftoverReceiver: new PublicKey(
      (cfg.leftoverReceiver as PublicKey).toBytes(),
    ).toBase58(),
    partnerLockedLpPct: Number(
      cfg.partnerPermanentLockedLiquidityPercentage ?? 0,
    ),
    creatorLockedLpPct: Number(
      cfg.creatorPermanentLockedLiquidityPercentage ?? 0,
    ),
    dammV2PoolAddress: dammAddresses.pool.toBase58(),
  };
}

export async function inspectDbcConfigPoolsRevenue(
  connection: Connection,
  configAddress: string,
): Promise<DbcPoolRevenueSnapshot[]> {
  const configPubkey = new PublicKey(configAddress);
  const accounts = await connection.getProgramAccounts(METEORA_DBC_PROGRAM_ID, {
    commitment: "confirmed",
    filters: [
      {
        memcmp: {
          offset: 72,
          bytes: configPubkey.toBase58(),
        },
      },
    ],
  });

  const client = new DynamicBondingCurveClient(connection as never, "confirmed");
  const cfgInfo = await connection.getAccountInfo(configPubkey, "confirmed");
  if (!cfgInfo) return [];
  const cfg = client.program.coder.accounts.decode(
    "poolConfig",
    Buffer.from(cfgInfo.data),
  ) as Record<string, unknown>;

  const quoteMint = new PublicKey((cfg.quoteMint as PublicKey).toBytes());
  const feeClaimer = new PublicKey(
    (cfg.feeClaimer as PublicKey).toBytes(),
  ).toBase58();
  const leftoverReceiver = new PublicKey(
    (cfg.leftoverReceiver as PublicKey).toBytes(),
  ).toBase58();

  const snapshots: DbcPoolRevenueSnapshot[] = [];
  for (const item of accounts) {
    try {
      const vp = client.program.coder.accounts.decode(
        "virtualPool",
        Buffer.from(item.account.data),
      ) as { poolState: Record<string, unknown> };
      const ps = vp.poolState;
      const baseMint = new PublicKey((ps.baseMint as PublicKey).toBytes());
      const dammAddresses = await findMeteoraDammV2Addresses({
        tokenAMint: baseMint,
        tokenBMint: quoteMint,
      });
      snapshots.push({
        poolAddress: item.pubkey.toBase58(),
        configAddress: configPubkey.toBase58(),
        baseMint: baseMint.toBase58(),
        quoteMint: quoteMint.toBase58(),
        creator: new PublicKey((ps.creator as PublicKey).toBytes()).toBase58(),
        isMigrated: Number(ps.isMigrated ?? 0) === 1,
        quoteReserveLamports: asBigIntString(ps.quoteReserve),
        partnerQuoteFeeRaw: asBigIntString(ps.partnerQuoteFee),
        partnerBaseFeeRaw: asBigIntString(ps.partnerBaseFee),
        creatorQuoteFeeRaw: asBigIntString(ps.creatorQuoteFee),
        creatorBaseFeeRaw: asBigIntString(ps.creatorBaseFee),
        protocolQuoteFeeRaw: asBigIntString(ps.protocolQuoteFee),
        protocolBaseFeeRaw: asBigIntString(ps.protocolBaseFee),
        feeClaimer,
        leftoverReceiver,
        partnerLockedLpPct: Number(
          cfg.partnerPermanentLockedLiquidityPercentage ?? 0,
        ),
        creatorLockedLpPct: Number(
          cfg.creatorPermanentLockedLiquidityPercentage ?? 0,
        ),
        dammV2PoolAddress: dammAddresses.pool.toBase58(),
      });
    } catch {
      // Skip non-VirtualPool accounts if any
    }
  }
  return snapshots;
}

/**
 * Inspects a Meteora DAMM v2 `Position` account to verify locked LP principal
 * and pending claimable fees.
 *
 * DAMM v2 `Position` layout (cp_amm):
 *   0..8: discriminator
 *   8..40: pool (Pubkey)
 *   40..72: nftMint (Pubkey)
 *   72..104: feeAPerTokenCheckpoint (u256 / 32 bytes)
 *   104..136: feeBPerTokenCheckpoint (u256 / 32 bytes)
 *   136..144: feeAPending (u64)
 *   144..152: feeBPending (u64)
 *   152..168: unlockedLiquidity (u128)
 *   168..184: vestedLiquidity (u128)
 *   184..200: permanentLockedLiquidity (u128)
 */
export async function inspectDammV2PositionRights(
  connection: Connection,
  positionAddress: string,
  cluster: SolanaLaunchCluster = "devnet",
): Promise<DammV2PositionRightsSnapshot | null> {
  const posPubkey = new PublicKey(positionAddress);
  const info = await connection.getAccountInfo(posPubkey, "confirmed");
  if (
    !info ||
    String(info.owner) !== METEORA_DAMM_V2_PROGRAM_ID.toBase58() ||
    info.data.length < 200
  ) {
    return null;
  }

  const buf = Buffer.from(info.data);
  if (!buf.subarray(0, 8).equals(accountDiscriminator("Position"))) {
    return null;
  }

  const poolAddress = new PublicKey(
    new Uint8Array(buf.subarray(8, 40)),
  ).toBase58();
  const nftMint = new PublicKey(new Uint8Array(buf.subarray(40, 72)));
  const feeAPendingRaw = buf.readBigUInt64LE(136).toString();
  const feeBPendingRaw = buf.readBigUInt64LE(144).toString();
  const unlockedLiquidity = readU128LE(buf, 152);
  const vestedLiquidity = readU128LE(buf, 168);
  const permanentLockedLiquidity = readU128LE(buf, 184);

  const positionNftAccount = await deriveDammV2PositionNftAccountPda(nftMint);
  let nftOwnerWallet: string | null = null;
  try {
    const parsedNftAcct = await connection.getParsedAccountInfo(
      positionNftAccount,
      "confirmed",
    );
    const val = parsedNftAcct.value as
      | { data?: { parsed?: { info?: { owner?: string } } } }
      | null;
    nftOwnerWallet = val?.data?.parsed?.info?.owner ?? null;
  } catch {
    nftOwnerWallet = null;
  }

  const feeClaimerRes = resolveDbcFeeClaimerForCluster(cluster);
  const expectedOwner = feeClaimerRes.ok ? feeClaimerRes.address : null;

  return {
    positionAddress: posPubkey.toBase58(),
    poolAddress,
    nftMint: nftMint.toBase58(),
    positionNftAccount: positionNftAccount.toBase58(),
    nftOwnerWallet,
    isHafnirOwner: Boolean(expectedOwner && nftOwnerWallet === expectedOwner),
    unlockedLiquidity: unlockedLiquidity.toString(),
    vestedLiquidity: vestedLiquidity.toString(),
    permanentLockedLiquidity: permanentLockedLiquidity.toString(),
    isPermanentlyLockedOnly:
      permanentLockedLiquidity > BigInt(0) &&
      unlockedLiquidity === BigInt(0) &&
      vestedLiquidity === BigInt(0),
    feeAPendingRaw,
    feeBPendingRaw,
  };
}

export async function buildClaimDbcPartnerFeeTransaction(params: {
  connection: Connection;
  poolAddress: string;
  payer: PublicKey;
  receiver?: PublicKey;
  cluster?: SolanaLaunchCluster;
}): Promise<
  | { ok: true; transaction: Transaction; snapshot: DbcPoolRevenueSnapshot }
  | { ok: false; error: string }
> {
  const cluster = params.cluster ?? "devnet";
  const recipientCfg = resolveDbcFeeClaimerForCluster(cluster);
  if (!recipientCfg.ok) {
    return recipientCfg;
  }

  const snapshot = await inspectDbcPoolRevenue(
    params.connection,
    params.poolAddress,
  );
  if (!snapshot) {
    return {
      ok: false,
      error: `Meteora DBC pool ${params.poolAddress} was not found on-chain.`,
    };
  }
  if (snapshot.feeClaimer !== recipientCfg.address) {
    return {
      ok: false,
      error: `Pool feeClaimer is ${snapshot.feeClaimer}, expected HAFNIR ${cluster} recipient ${recipientCfg.address}.`,
    };
  }

  const partnerQuoteFee = BigInt(snapshot.partnerQuoteFeeRaw);
  const partnerBaseFee = BigInt(snapshot.partnerBaseFeeRaw);
  if (partnerQuoteFee <= BigInt(0) && partnerBaseFee <= BigInt(0)) {
    return {
      ok: false,
      error: "No unclaimed DBC partner trading fees available for this pool.",
    };
  }

  const client = new DynamicBondingCurveClient(
    params.connection as never,
    "confirmed",
  );
  const feeClaimer = new PublicKey(snapshot.feeClaimer);
  const receiver = params.receiver ?? feeClaimer;
  const poolPk = new PublicKey(snapshot.poolAddress);
  const feeMetrics = await client.state.getPoolFeeMetrics(toSdkPublicKey(poolPk));
  const tx = await client.partner.claimPartnerTradingFee({
    feeClaimer: toSdkPublicKey(feeClaimer),
    pool: toSdkPublicKey(poolPk),
    payer: toSdkPublicKey(params.payer),
    receiver: toSdkPublicKey(receiver),
    maxBaseAmount: feeMetrics.current.partnerBaseFee,
    maxQuoteAmount: feeMetrics.current.partnerQuoteFee,
  });

  return { ok: true, transaction: tx as unknown as Transaction, snapshot };
}

export async function buildWithdrawDbcLeftoverTransaction(params: {
  connection: Connection;
  poolAddress: string;
  payer: PublicKey;
  cluster?: SolanaLaunchCluster;
}): Promise<
  | { ok: true; transaction: Transaction; snapshot: DbcPoolRevenueSnapshot }
  | { ok: false; error: string }
> {
  const cluster = params.cluster ?? "devnet";
  const leftoverCfg = resolveDbcLeftoverReceiverForCluster(cluster);
  if (!leftoverCfg.ok) {
    return leftoverCfg;
  }

  const snapshot = await inspectDbcPoolRevenue(
    params.connection,
    params.poolAddress,
  );
  if (!snapshot) {
    return {
      ok: false,
      error: `Meteora DBC pool ${params.poolAddress} was not found on-chain.`,
    };
  }
  if (!snapshot.isMigrated) {
    return {
      ok: false,
      error: "Leftover tokens can only be withdrawn after the DBC pool graduates.",
    };
  }
  if (snapshot.leftoverReceiver !== leftoverCfg.address) {
    return {
      ok: false,
      error: `Pool leftoverReceiver is ${snapshot.leftoverReceiver}, expected ${leftoverCfg.address}.`,
    };
  }

  const client = new DynamicBondingCurveClient(
    params.connection as never,
    "confirmed",
  );
  const tx = await client.migration.withdrawLeftover({
    pool: toSdkPublicKey(new PublicKey(snapshot.poolAddress)),
    payer: toSdkPublicKey(params.payer),
  });

  return { ok: true, transaction: tx as unknown as Transaction, snapshot };
}

export async function buildMigrateDbcToDammV2Transaction(params: {
  connection: Connection;
  poolAddress: string;
  payer: PublicKey;
}): Promise<
  | {
      ok: true;
      transaction: Transaction;
      firstPositionNftMint: string;
      secondPositionNftMint: string;
    }
  | { ok: false; error: string }
> {
  const snapshot = await inspectDbcPoolRevenue(
    params.connection,
    params.poolAddress,
  );
  if (!snapshot) {
    return {
      ok: false,
      error: `Meteora DBC pool ${params.poolAddress} was not found on-chain.`,
    };
  }
  if (snapshot.isMigrated) {
    return {
      ok: false,
      error: "This Meteora DBC pool has already migrated to DAMM v2.",
    };
  }

  const client = new DynamicBondingCurveClient(
    params.connection as never,
    "confirmed",
  );
  const res = await client.migration.migrateToDammV2({
    pool: toSdkPublicKey(new PublicKey(snapshot.poolAddress)),
    payer: toSdkPublicKey(params.payer),
  });
  const tx = res.transaction as unknown as Transaction;
  tx.partialSign(
    res.firstPositionNftKeypair as never,
    res.secondPositionNftKeypair as never,
  );

  return {
    ok: true,
    transaction: tx,
    firstPositionNftMint: res.firstPositionNftKeypair.publicKey.toBase58(),
    secondPositionNftMint: res.secondPositionNftKeypair.publicKey.toBase58(),
  };
}

/**
 * Builds a Meteora DAMM v2 `claim_position_fee` transaction for a locked LP
 * position NFT owned by `owner` (typically HAFNIR `3qssW5ztUsks9Po21CSgyAGr5bo7Afp5pdWvC9jXD3EF`).
 */
export async function buildClaimDammV2PositionFeeTransaction(params: {
  connection: Connection;
  poolAddress: string;
  positionAddress: string;
  tokenAMint: PublicKey;
  tokenBMint: PublicKey;
  owner: PublicKey;
  payer: PublicKey;
  cluster?: SolanaLaunchCluster;
}): Promise<
  | {
      ok: true;
      transaction: Transaction;
      rights: DammV2PositionRightsSnapshot;
    }
  | { ok: false; error: string }
> {
  const rights = await inspectDammV2PositionRights(
    params.connection,
    params.positionAddress,
    params.cluster ?? "devnet",
  );
  if (!rights) {
    return {
      ok: false,
      error: `DAMM v2 Position ${params.positionAddress} not found on-chain.`,
    };
  }
  if (rights.poolAddress !== params.poolAddress) {
    return {
      ok: false,
      error: `Position ${params.positionAddress} belongs to pool ${rights.poolAddress}, expected ${params.poolAddress}.`,
    };
  }
  if (rights.nftOwnerWallet && rights.nftOwnerWallet !== params.owner.toBase58()) {
    return {
      ok: false,
      error: `Position NFT is owned by ${rights.nftOwnerWallet}, not ${params.owner.toBase58()}.`,
    };
  }
  if (
    BigInt(rights.feeAPendingRaw) <= BigInt(0) &&
    BigInt(rights.feeBPendingRaw) <= BigInt(0)
  ) {
    return {
      ok: false,
      error: "No pending DAMM v2 trading fees on this position.",
    };
  }

  const addrs = await findMeteoraDammV2Addresses({
    tokenAMint: params.tokenAMint,
    tokenBMint: params.tokenBMint,
  });

  const tokenAAccount = await findAssociatedTokenAddress(
    params.owner,
    params.tokenAMint,
    SPL_TOKEN_PROGRAM_ID,
  );
  const tokenBAccount = await findAssociatedTokenAddress(
    params.owner,
    params.tokenBMint,
    SPL_TOKEN_PROGRAM_ID,
  );

  const tx = new Transaction();
  tx.feePayer = params.payer;
  tx.add(
    createAssociatedTokenAccountIdempotentInstruction({
      payer: params.payer,
      ata: tokenAAccount,
      owner: params.owner,
      mint: params.tokenAMint,
      tokenProgramId: SPL_TOKEN_PROGRAM_ID,
    }),
    createAssociatedTokenAccountIdempotentInstruction({
      payer: params.payer,
      ata: tokenBAccount,
      owner: params.owner,
      mint: params.tokenBMint,
      tokenProgramId: SPL_TOKEN_PROGRAM_ID,
    }),
    new TransactionInstruction({
      programId: METEORA_DAMM_V2_PROGRAM_ID,
      keys: [
        {
          pubkey: METEORA_DAMM_V2_POOL_AUTHORITY,
          isSigner: false,
          isWritable: false,
        },
        { pubkey: addrs.pool, isSigner: false, isWritable: true },
        {
          pubkey: new PublicKey(params.positionAddress),
          isSigner: false,
          isWritable: true,
        },
        { pubkey: tokenAAccount, isSigner: false, isWritable: true },
        { pubkey: tokenBAccount, isSigner: false, isWritable: true },
        { pubkey: addrs.tokenAVault, isSigner: false, isWritable: true },
        { pubkey: addrs.tokenBVault, isSigner: false, isWritable: true },
        { pubkey: params.tokenAMint, isSigner: false, isWritable: false },
        { pubkey: params.tokenBMint, isSigner: false, isWritable: false },
        {
          pubkey: new PublicKey(rights.positionNftAccount),
          isSigner: false,
          isWritable: false,
        },
        { pubkey: params.owner, isSigner: true, isWritable: false },
        { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: addrs.eventAuthority, isSigner: false, isWritable: false },
        {
          pubkey: METEORA_DAMM_V2_PROGRAM_ID,
          isSigner: false,
          isWritable: false,
        },
      ],
      data: anchorDiscriminator("claim_position_fee"),
    }),
  );

  return { ok: true, transaction: tx, rights };
}

function extractTopLevelIxProgramAndAccounts(tx: NonNullable<Awaited<ReturnType<Connection["getTransaction"]>>>) {
  const msg = tx.transaction.message as unknown as {
    getAccountKeys: (opts?: { accountKeysFromLookups?: unknown }) => {
      length: number;
      get: (i: number) => PublicKey | undefined;
    };
    compiledInstructions?: Array<{
      programIdIndex: number;
      accountKeyIndexes?: number[];
      accounts?: number[];
    }>;
    instructions?: Array<{
      programIdIndex: number;
      accountKeyIndexes?: number[];
      accounts?: number[];
    }>;
  };
  const resolved = msg.getAccountKeys({
    accountKeysFromLookups: tx.meta?.loadedAddresses,
  });
  const accountKeys: string[] = [];
  for (let i = 0; i < resolved.length; i += 1) {
    const k = resolved.get(i);
    accountKeys.push(k ? k.toBase58() : "");
  }
  const rawIxs = msg.compiledInstructions ?? msg.instructions ?? [];
  const instructions = rawIxs.map((ix) => {
    const idxs = ix.accountKeyIndexes ?? ix.accounts ?? [];
    return {
      programId: accountKeys[ix.programIdIndex] ?? "",
      accounts: idxs.map((idx) => accountKeys[idx] ?? "").filter(Boolean),
    };
  });
  return { accountKeys, instructions };
}

/**
 * Verifies a confirmed claim transaction on-chain (program ID, expected pool/position,
 * recipient balance delta) and records it idempotently in `dbc_revenue_claim`.
 */
export async function recordDbcRevenueClaim(params: {
  connection: Connection;
  cluster: SolanaLaunchCluster;
  claimType: DbcRevenueClaimType;
  poolAddress: string;
  positionAddress?: string | null;
  tokenMint: string;
  txSignature: string;
}): Promise<
  | {
      ok: true;
      duplicate: boolean;
      quoteAmountRaw: string;
      baseAmountRaw: string;
    }
  | { ok: false; error: string }
> {
  const recipientCfg = resolveDbcFeeClaimerForCluster(params.cluster);
  if (!recipientCfg.ok) {
    return recipientCfg;
  }
  const expectedRecipient = recipientCfg.address;

  const db = getDb();
  const existing = await db
    .select()
    .from(dbcRevenueClaim)
    .where(eq(dbcRevenueClaim.txSignature, params.txSignature))
    .limit(1);
  if (existing[0]) {
    return {
      ok: true,
      duplicate: true,
      quoteAmountRaw: existing[0].quoteAmountRaw,
      baseAmountRaw: existing[0].baseAmountRaw,
    };
  }

  if (params.claimType === "damm_v2_position_fee" && !params.positionAddress) {
    return {
      ok: false,
      error: "positionAddress is required for DAMM v2 position fee claims.",
    };
  }

  const tx = await params.connection.getTransaction(params.txSignature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });
  if (!tx) {
    return {
      ok: false,
      error: `Claim transaction ${params.txSignature} was not found on Solana ${params.cluster}.`,
    };
  }
  if (tx.meta?.err) {
    return {
      ok: false,
      error: `Claim transaction ${params.txSignature} failed on-chain: ${JSON.stringify(tx.meta.err)}`,
    };
  }

  const { accountKeys, instructions } = extractTopLevelIxProgramAndAccounts(tx);
  const expectedProgramId =
    params.claimType === "damm_v2_position_fee"
      ? METEORA_DAMM_V2_PROGRAM_ID.toBase58()
      : METEORA_DBC_PROGRAM_ID.toBase58();

  const matchingIx = instructions.find((ix) => {
    if (ix.programId !== expectedProgramId) return false;
    if (!ix.accounts.includes(params.poolAddress)) return false;
    if (
      params.claimType === "damm_v2_position_fee" &&
      params.positionAddress &&
      !ix.accounts.includes(params.positionAddress)
    ) {
      return false;
    }
    return true;
  });

  if (!matchingIx) {
    return {
      ok: false,
      error:
        params.claimType === "damm_v2_position_fee"
          ? `Claim transaction ${params.txSignature} did not invoke Meteora DAMM v2 for pool ${params.poolAddress} and position ${params.positionAddress}.`
          : `Claim transaction ${params.txSignature} did not invoke Meteora DBC for pool ${params.poolAddress}.`,
    };
  }

  if (params.claimType === "damm_v2_position_fee" && params.positionAddress) {
    const rights = await inspectDammV2PositionRights(
      params.connection,
      params.positionAddress,
      params.cluster,
    ).catch(() => null);
    if (!rights || !rights.isHafnirOwner || rights.poolAddress !== params.poolAddress) {
      return {
        ok: false,
        error: `DAMM v2 position ${params.positionAddress} is not owned by HAFNIR ${params.cluster} fee claimer for pool ${params.poolAddress}.`,
      };
    }
  }

  let quoteDelta = BigInt(0);
  if (tx.meta?.preBalances && tx.meta?.postBalances) {
    for (let i = 0; i < accountKeys.length; i += 1) {
      if (accountKeys[i] === expectedRecipient) {
        const diff =
          BigInt(tx.meta.postBalances[i]) - BigInt(tx.meta.preBalances[i]);
        if (diff > BigInt(0)) quoteDelta += diff;
      }
    }
  }

  let baseDelta = BigInt(0);
  const preTokens = tx.meta?.preTokenBalances ?? [];
  const postTokens = tx.meta?.postTokenBalances ?? [];
  const preByIdx = new Map(
    preTokens.map((t) => [t.accountIndex, BigInt(t.uiTokenAmount.amount)]),
  );
  for (const post of postTokens) {
    if (post.owner !== expectedRecipient) continue;
    const preAmt = preByIdx.get(post.accountIndex) ?? BigInt(0);
    const diff = BigInt(post.uiTokenAmount.amount) - preAmt;
    if (diff <= BigInt(0)) continue;
    if (post.mint === SOLANA_WSOL_MINT) {
      quoteDelta += diff;
    } else if (post.mint === params.tokenMint) {
      baseDelta += diff;
    }
  }

  if (quoteDelta <= BigInt(0) && baseDelta <= BigInt(0)) {
    return {
      ok: false,
      error: `Claim transaction ${params.txSignature} did not credit HAFNIR ${params.cluster} recipient ${expectedRecipient}.`,
    };
  }

  const confirmedAt = tx.blockTime
    ? new Date(Number(tx.blockTime) * 1000)
    : new Date();

  await db
    .insert(dbcRevenueClaim)
    .values({
      id: `dbc_claim_${randomUUID()}`,
      idempotencyKey: `dbc_claim:${params.cluster}:${params.txSignature}`,
      claimType: params.claimType,
      cluster: params.cluster,
      poolAddress: params.poolAddress,
      positionAddress: params.positionAddress ?? null,
      tokenMint: params.tokenMint,
      recipientWallet: expectedRecipient,
      quoteAmountRaw: quoteDelta.toString(),
      baseAmountRaw: baseDelta.toString(),
      txSignature: params.txSignature,
      status: "confirmed",
      confirmedAt,
    })
    .onConflictDoNothing({ target: dbcRevenueClaim.txSignature });

  return {
    ok: true,
    duplicate: false,
    quoteAmountRaw: quoteDelta.toString(),
    baseAmountRaw: baseDelta.toString(),
  };
}

export async function discoverHafnirDammV2Positions(
  connection: Connection,
  cluster: SolanaLaunchCluster = "devnet",
): Promise<DammV2PositionRightsSnapshot[]> {
  const recipientCfg = resolveDbcFeeClaimerForCluster(cluster);
  if (!recipientCfg.ok) return [];

  const ownerAddress = recipientCfg.address;
  const ownerPk = new PublicKey(ownerAddress);

  const [splAccounts, token2022Accounts] = await Promise.all([
    connection
      .getParsedTokenAccountsByOwner(
        ownerPk,
        { programId: SPL_TOKEN_PROGRAM_ID },
        "confirmed",
      )
      .catch(() => ({ value: [] })),
    connection
      .getParsedTokenAccountsByOwner(
        ownerPk,
        { programId: TOKEN_2022_PROGRAM_ID },
        "confirmed",
      )
      .catch(() => ({ value: [] })),
  ]);

  const nftMints: PublicKey[] = [];
  const seenMints = new Set<string>();
  for (const item of [...splAccounts.value, ...token2022Accounts.value]) {
    const info = (
      item.account?.data as {
        parsed?: {
          info?: {
            mint?: string;
            tokenAmount?: { amount?: string; decimals?: number };
          };
        };
      } | null
    )?.parsed?.info;
    if (
      !info?.mint ||
      info.tokenAmount?.amount !== "1" ||
      info.tokenAmount?.decimals !== 0
    ) {
      continue;
    }
    if (seenMints.has(info.mint)) continue;
    try {
      const pk = new PublicKey(info.mint);
      seenMints.add(info.mint);
      nftMints.push(pk);
    } catch {
      // Skip invalid mint
    }
  }

  if (nftMints.length === 0) return [];

  const positionPdas = await Promise.all(
    nftMints.map((m) => deriveDammV2PositionPda(m)),
  );
  const posInfos = await connection
    .getMultipleAccountsInfo(positionPdas, "confirmed")
    .catch(() => []);

  const posDisc = accountDiscriminator("Position");
  const dammProgramStr = METEORA_DAMM_V2_PROGRAM_ID.toBase58();
  const discovered: DammV2PositionRightsSnapshot[] = [];

  for (let i = 0; i < positionPdas.length; i += 1) {
    const info = posInfos[i];
    if (!info || String(info.owner) !== dammProgramStr || info.data.length < 200) {
      continue;
    }
    const buf = Buffer.from(info.data);
    if (!buf.subarray(0, 8).equals(posDisc)) continue;

    const poolAddress = new PublicKey(
      new Uint8Array(buf.subarray(8, 40)),
    ).toBase58();
    const nftMint = new PublicKey(new Uint8Array(buf.subarray(40, 72)));
    const feeAPendingRaw = buf.readBigUInt64LE(136).toString();
    const feeBPendingRaw = buf.readBigUInt64LE(144).toString();
    const unlockedLiquidity = readU128LE(buf, 152);
    const vestedLiquidity = readU128LE(buf, 168);
    const permanentLockedLiquidity = readU128LE(buf, 184);
    const positionNftAccount = await deriveDammV2PositionNftAccountPda(nftMint);

    discovered.push({
      positionAddress: positionPdas[i]!.toBase58(),
      poolAddress,
      nftMint: nftMint.toBase58(),
      positionNftAccount: positionNftAccount.toBase58(),
      nftOwnerWallet: ownerAddress,
      isHafnirOwner: true,
      unlockedLiquidity: unlockedLiquidity.toString(),
      vestedLiquidity: vestedLiquidity.toString(),
      permanentLockedLiquidity: permanentLockedLiquidity.toString(),
      isPermanentlyLockedOnly:
        permanentLockedLiquidity > BigInt(0) &&
        unlockedLiquidity === BigInt(0) &&
        vestedLiquidity === BigInt(0),
      feeAPendingRaw,
      feeBPendingRaw,
    });
  }

  return discovered;
}

export async function getHafnirDbcRevenueSummary(params: {
  connection: Connection;
  cluster: SolanaLaunchCluster;
  configAddress?: string | null;
}) {
  const [pools, dammV2Positions] = await Promise.all([
    params.configAddress
      ? inspectDbcConfigPoolsRevenue(params.connection, params.configAddress)
      : Promise.resolve([]),
    discoverHafnirDammV2Positions(params.connection, params.cluster).catch(
      () => [],
    ),
  ]);

  let unclaimedPartnerQuoteLamports = BigInt(0);
  let unclaimedPartnerBaseRaw = BigInt(0);
  for (const p of pools) {
    unclaimedPartnerQuoteLamports += BigInt(p.partnerQuoteFeeRaw);
    unclaimedPartnerBaseRaw += BigInt(p.partnerBaseFeeRaw);
  }

  let dammV2FeeAPendingTotal = BigInt(0);
  let dammV2FeeBPendingTotal = BigInt(0);
  for (const pos of dammV2Positions) {
    dammV2FeeAPendingTotal += BigInt(pos.feeAPendingRaw);
    dammV2FeeBPendingTotal += BigInt(pos.feeBPendingRaw);
  }

  const db = getDb();
  const claims = await db
    .select()
    .from(dbcRevenueClaim)
    .where(eq(dbcRevenueClaim.cluster, params.cluster))
    .orderBy(desc(dbcRevenueClaim.confirmedAt))
    .limit(100);

  let claimedQuoteLamports = BigInt(0);
  let claimedBaseRaw = BigInt(0);
  let claimedDbcQuoteLamports = BigInt(0);
  let claimedDbcBaseRaw = BigInt(0);
  let claimedDammV2QuoteLamports = BigInt(0);
  let claimedDammV2BaseRaw = BigInt(0);

  for (const c of claims) {
    const q = BigInt(c.quoteAmountRaw);
    const b = BigInt(c.baseAmountRaw);
    claimedQuoteLamports += q;
    claimedBaseRaw += b;
    if (c.claimType === "damm_v2_position_fee") {
      claimedDammV2QuoteLamports += q;
      claimedDammV2BaseRaw += b;
    } else {
      claimedDbcQuoteLamports += q;
      claimedDbcBaseRaw += b;
    }
  }

  const recipientCfg = resolveDbcFeeClaimerForCluster(params.cluster);

  return {
    cluster: params.cluster,
    recipientWallet: recipientCfg.ok ? recipientCfg.address : null,
    recipientConfigError: recipientCfg.ok ? null : recipientCfg.error,
    configAddress: params.configAddress ?? null,
    poolsCount: pools.length,
    dammV2PositionsCount: dammV2Positions.length,
    unclaimed: {
      partnerQuoteLamports: unclaimedPartnerQuoteLamports.toString(),
      partnerBaseRaw: unclaimedPartnerBaseRaw.toString(),
      dammV2FeeAPendingTotal: dammV2FeeAPendingTotal.toString(),
      dammV2FeeBPendingTotal: dammV2FeeBPendingTotal.toString(),
    },
    claimed: {
      quoteLamports: claimedQuoteLamports.toString(),
      baseRaw: claimedBaseRaw.toString(),
      dbcQuoteLamports: claimedDbcQuoteLamports.toString(),
      dbcBaseRaw: claimedDbcBaseRaw.toString(),
      dammV2QuoteLamports: claimedDammV2QuoteLamports.toString(),
      dammV2BaseRaw: claimedDammV2BaseRaw.toString(),
      claimsCount: claims.length,
    },
    pools,
    dammV2Positions,
    recentClaims: claims,
  };
}
