import { createHash } from "node:crypto";
import {
  type Connection,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
} from "@solana/web3.js";
import { METEORA_DBC_PROGRAM_ID } from "./solana-instructions";
import { SOLANA_WSOL_MINT } from "./types";

export const HAFNIR_DBC_DEVNET_FEE_CLAIMER =
  "3qssW5ztUsks9Po21CSgyAGr5bo7Afp5pdWvC9jXD3EF";
export const HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER =
  "3qssW5ztUsks9Po21CSgyAGr5bo7Afp5pdWvC9jXD3EF";
export const HAFNIR_DBC_DEVNET_QUOTE_MINT = SOLANA_WSOL_MINT;
export const HAFNIR_DBC_TOKEN_TYPE_SPL = 0;
export const HAFNIR_DBC_TOKEN_DECIMAL = 9;
export const HAFNIR_DBC_MIGRATION_DAMM_V2 = 1;
export const METEORA_DBC_POOL_CONFIG_SIZE = 1048;

export const CREATE_CONFIG_DISCRIMINATOR = Buffer.from([
  201, 207, 243, 114, 75, 111, 47, 189,
]);

export const HAFNIR_DBC_DEVNET_CURVE_PARAMS = {
  migrationQuoteThresholdLamports: BigInt("85000000000"),
  sqrtStartPrice: BigInt("204963823041217242"),
  curveEndSqrtPrice: BigInt("1844674407370955161"),
  curveLiquidityQ64: BigInt("207525870829232455986562500000000000"),
  cliffFeeNumerator: BigInt("10000000"), // 1% base fee
} as const;

function u8(v: number): Buffer {
  return Buffer.from([v & 0xff]);
}

function u16(v: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(v, 0);
  return b;
}

function u32(v: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v, 0);
  return b;
}

function u64(v: bigint): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(v, 0);
  return b;
}

function u128(v: bigint): Buffer {
  let x = v;
  const b = Buffer.alloc(16);
  const mask = BigInt(0xff);
  const shift = BigInt(8);
  for (let i = 0; i < 16; i += 1) {
    b[i] = Number(x & mask);
    x >>= shift;
  }
  return b;
}

function readU128LE(b: Buffer, offset: number): bigint {
  let x = BigInt(0);
  const shift = BigInt(8);
  for (let i = 15; i >= 0; i -= 1) {
    x = (x << shift) + BigInt(b[offset + i]);
  }
  return x;
}

export function poolConfigAccountDiscriminator(): Buffer {
  return createHash("sha256")
    .update("account:PoolConfig")
    .digest()
    .subarray(0, 8);
}

/**
 * Serializes Anchor `create_config` instruction data matching the on-chain
 * Meteora DBC IDL (`dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN`).
 */
export function buildHafnirDevnetDbcConfigData(): Buffer {
  return Buffer.concat([
    CREATE_CONFIG_DISCRIMINATOR,
    // pool_fees.base_fee: cliff_fee_numerator, first_factor, second_factor, third_factor, base_fee_mode
    u64(HAFNIR_DBC_DEVNET_CURVE_PARAMS.cliffFeeNumerator),
    u16(0),
    u64(BigInt(0)),
    u64(BigInt(0)),
    u8(0),
    // pool_fees.dynamic_fee: Option::None
    u8(0),
    // collect_fee_mode (0 = QuoteToken), migration_option (1 = DAMM v2), activation_type (1 = Timestamp)
    u8(0),
    u8(HAFNIR_DBC_MIGRATION_DAMM_V2),
    u8(1),
    // token_type (0 = SPL), token_decimal (9)
    u8(HAFNIR_DBC_TOKEN_TYPE_SPL),
    u8(HAFNIR_DBC_TOKEN_DECIMAL),
    // partner/creator post-migration liquidity percentages (50% partner locked / 50% creator locked)
    u8(0),
    u8(50),
    u8(0),
    u8(50),
    // migration_quote_threshold, sqrt_start_price
    u64(HAFNIR_DBC_DEVNET_CURVE_PARAMS.migrationQuoteThresholdLamports),
    u128(HAFNIR_DBC_DEVNET_CURVE_PARAMS.sqrtStartPrice),
    // locked_vesting (5 * u64 = 40 zero bytes)
    u64(BigInt(0)),
    u64(BigInt(0)),
    u64(BigInt(0)),
    u64(BigInt(0)),
    u64(BigInt(0)),
    // migration_fee_option (0), token_supply (None), creator_trading_fee_percentage (0), token_update_authority (0)
    u8(0),
    u8(0),
    u8(0),
    u8(0),
    // migration_fee (fee_percentage, creator_fee_percentage)
    u8(0),
    u8(0),
    // migrated_pool_fee (collect_fee_mode, dynamic_fee, pool_fee_bps)
    u8(0),
    u8(0),
    u16(0),
    // pool_creation_fee
    u64(BigInt(0)),
    // partner_liquidity_vesting_info (13 bytes)
    u8(0),
    u16(0),
    u16(0),
    u32(0),
    u32(0),
    // creator_liquidity_vesting_info (13 bytes)
    u8(0),
    u16(0),
    u16(0),
    u32(0),
    u32(0),
    // migrated_pool_base_fee_mode
    u8(0),
    // migrated_pool_market_cap_fee_scheduler_params (16 bytes)
    u16(0),
    u16(0),
    u32(0),
    u64(BigInt(0)),
    // enable_first_swap_with_min_fee (false), compounding_fee_bps (0), padding ([0, 0])
    u8(0),
    u16(0),
    Buffer.from([0, 0]),
    // curve: Vec<LiquidityDistributionParameters> (len = 1)
    u32(1),
    u128(HAFNIR_DBC_DEVNET_CURVE_PARAMS.curveEndSqrtPrice),
    u128(HAFNIR_DBC_DEVNET_CURVE_PARAMS.curveLiquidityQ64),
  ]);
}

export async function findMeteoraDbcEventAuthority(): Promise<PublicKey> {
  const [eventAuthority] = await PublicKey.findProgramAddress(
    [Buffer.from("__event_authority")],
    METEORA_DBC_PROGRAM_ID,
  );
  return eventAuthority;
}

export async function createMeteoraDbcConfigInstruction(params: {
  config: PublicKey;
  payer: PublicKey;
  feeClaimer?: PublicKey;
  leftoverReceiver?: PublicKey;
  quoteMint?: PublicKey;
}): Promise<TransactionInstruction> {
  const feeClaimer =
    params.feeClaimer ?? new PublicKey(HAFNIR_DBC_DEVNET_FEE_CLAIMER);
  const leftoverReceiver =
    params.leftoverReceiver ??
    new PublicKey(HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER);
  const quoteMint =
    params.quoteMint ?? new PublicKey(HAFNIR_DBC_DEVNET_QUOTE_MINT);
  const eventAuthority = await findMeteoraDbcEventAuthority();

  return new TransactionInstruction({
    programId: METEORA_DBC_PROGRAM_ID,
    keys: [
      { pubkey: params.config, isSigner: true, isWritable: true },
      { pubkey: feeClaimer, isSigner: false, isWritable: false },
      { pubkey: leftoverReceiver, isSigner: false, isWritable: false },
      { pubkey: quoteMint, isSigner: false, isWritable: false },
      { pubkey: params.payer, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: eventAuthority, isSigner: false, isWritable: false },
      { pubkey: METEORA_DBC_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: buildHafnirDevnetDbcConfigData(),
  });
}

export interface DecodedDbcPoolConfig {
  discriminatorOk: boolean;
  quoteMint: string;
  feeClaimer: string;
  leftoverReceiver: string;
  sqrtStartPrice: string;
  curveFirstSqrtPrice: string;
  curveFirstLiquidity: string;
}

export function decodeMeteoraDbcPoolConfigAccount(
  data: Buffer | Uint8Array,
): DecodedDbcPoolConfig | null {
  const buf = Buffer.from(data);
  if (buf.length < 440) return null;
  const discOk = buf.subarray(0, 8).equals(poolConfigAccountDiscriminator());
  return {
    discriminatorOk: discOk,
    quoteMint: new PublicKey(new Uint8Array(buf.subarray(8, 40))).toBase58(),
    feeClaimer: new PublicKey(new Uint8Array(buf.subarray(40, 72))).toBase58(),
    leftoverReceiver: new PublicKey(
      new Uint8Array(buf.subarray(72, 104)),
    ).toBase58(),
    sqrtStartPrice: readU128LE(buf, 392).toString(),
    curveFirstSqrtPrice: readU128LE(buf, 408).toString(),
    curveFirstLiquidity: readU128LE(buf, 424).toString(),
  };
}

export interface ExistingDbcConfigInspection {
  matchingConfig: { pubkey: string; decoded: DecodedDbcPoolConfig } | null;
  conflictingConfigs: Array<{
    pubkey: string;
    reason: string;
    decoded: DecodedDbcPoolConfig;
  }>;
}

export async function findExistingHafnirDbcDevnetConfigs(
  connection: Connection,
  feeClaimerAddress = HAFNIR_DBC_DEVNET_FEE_CLAIMER,
): Promise<ExistingDbcConfigInspection> {
  const disc = poolConfigAccountDiscriminator();
  const feeClaimer = new PublicKey(feeClaimerAddress);
  const accounts = await connection.getProgramAccounts(METEORA_DBC_PROGRAM_ID, {
    commitment: "confirmed",
    filters: [
      {
        memcmp: {
          offset: 0,
          bytes: disc.toString("base64"),
          encoding: "base64",
        },
      },
      {
        memcmp: {
          offset: 40,
          bytes: feeClaimer.toBase58(),
          encoding: "base58",
        },
      },
    ],
  });

  let matchingConfig: { pubkey: string; decoded: DecodedDbcPoolConfig } | null =
    null;
  const conflictingConfigs: ExistingDbcConfigInspection["conflictingConfigs"] =
    [];

  for (const item of accounts) {
    const decoded = decodeMeteoraDbcPoolConfigAccount(item.account.data);
    if (!decoded || !decoded.discriminatorOk) continue;

    const conflicts: string[] = [];
    if (decoded.quoteMint !== HAFNIR_DBC_DEVNET_QUOTE_MINT) {
      conflicts.push(
        `quoteMint is ${decoded.quoteMint} (expected ${HAFNIR_DBC_DEVNET_QUOTE_MINT})`,
      );
    }
    if (decoded.leftoverReceiver !== HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER) {
      conflicts.push(
        `leftoverReceiver is ${decoded.leftoverReceiver} (expected ${HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER})`,
      );
    }
    if (conflicts.length === 0 && !matchingConfig) {
      matchingConfig = { pubkey: item.pubkey.toBase58(), decoded };
    } else if (conflicts.length > 0) {
      conflictingConfigs.push({
        pubkey: item.pubkey.toBase58(),
        reason: conflicts.join("; "),
        decoded,
      });
    }
  }

  return { matchingConfig, conflictingConfigs };
}

export async function verifyInitializedDbcDevnetConfig(
  connection: Connection,
  configPubkey: PublicKey,
  txSignature?: string,
): Promise<
  | { ok: true; decoded: DecodedDbcPoolConfig; txVerified: boolean }
  | { ok: false; error: string }
> {
  let txVerified = false;
  if (txSignature) {
    const tx = await connection.getTransaction(txSignature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    if (!tx) {
      return {
        ok: false,
        error: `Initialization transaction ${txSignature} was not found on Solana Devnet.`,
      };
    }
    if (tx.meta?.err) {
      return {
        ok: false,
        error: `Initialization transaction failed on-chain: ${JSON.stringify(tx.meta.err)}`,
      };
    }
    txVerified = true;
  }

  const info = await connection.getAccountInfo(configPubkey, "confirmed");
  if (!info) {
    return {
      ok: false,
      error: `PoolConfig account ${configPubkey.toBase58()} does not exist on Solana Devnet.`,
    };
  }
  if (String(info.owner) !== METEORA_DBC_PROGRAM_ID.toBase58()) {
    return {
      ok: false,
      error: `PoolConfig account ${configPubkey.toBase58()} is owned by ${String(info.owner)}, expected ${METEORA_DBC_PROGRAM_ID.toBase58()}.`,
    };
  }

  const decoded = decodeMeteoraDbcPoolConfigAccount(info.data);
  if (!decoded || !decoded.discriminatorOk) {
    return {
      ok: false,
      error: `PoolConfig account ${configPubkey.toBase58()} failed Account:PoolConfig discriminator check.`,
    };
  }
  if (decoded.quoteMint !== HAFNIR_DBC_DEVNET_QUOTE_MINT) {
    return {
      ok: false,
      error: `PoolConfig quoteMint is ${decoded.quoteMint}, expected ${HAFNIR_DBC_DEVNET_QUOTE_MINT}.`,
    };
  }
  if (decoded.feeClaimer !== HAFNIR_DBC_DEVNET_FEE_CLAIMER) {
    return {
      ok: false,
      error: `PoolConfig feeClaimer is ${decoded.feeClaimer}, expected ${HAFNIR_DBC_DEVNET_FEE_CLAIMER}.`,
    };
  }
  if (decoded.leftoverReceiver !== HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER) {
    return {
      ok: false,
      error: `PoolConfig leftoverReceiver is ${decoded.leftoverReceiver}, expected ${HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER}.`,
    };
  }

  return { ok: true, decoded, txVerified };
}
