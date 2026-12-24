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
export const HAFNIR_DBC_FIXED_TOTAL_SUPPLY = 1_000_000_000;
export const HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW = BigInt("1000000000000000000");
export const HAFNIR_DBC_CURVE_SUPPLY_PCT = 80;
export const HAFNIR_DBC_MIGRATION_SUPPLY_PCT = 20;
export const HAFNIR_DBC_PARTNER_LOCKED_LP_PCT = 50;
export const HAFNIR_DBC_CREATOR_LOCKED_LP_PCT = 50;
export const HAFNIR_DBC_DEVNET_GROSS_FEE_BPS = 125;
export const HAFNIR_DBC_DEVNET_CLIFF_FEE_NUMERATOR = BigInt("12500000"); // 1.25% gross (100 bps HAFNIR / 25 bps Meteora)
export const HAFNIR_DBC_MAINNET_GROSS_FEE_BPS = 125;
export const HAFNIR_DBC_MAINNET_CLIFF_FEE_NUMERATOR = BigInt("12500000"); // 1.25% gross (100 bps HAFNIR / 25 bps Meteora)
/** @deprecated Use HAFNIR_DBC_DEVNET_GROSS_FEE_BPS or HAFNIR_DBC_MAINNET_GROSS_FEE_BPS */
export const HAFNIR_DBC_GROSS_FEE_BPS = HAFNIR_DBC_DEVNET_GROSS_FEE_BPS;
export const HAFNIR_DBC_LEGACY_MAINNET_100BPS_CONFIG =
  "hkseGcdsG1XwkYrgYcfYPfHcm7Bt5K5PmSMm1PtgpHQ";
export const METEORA_DBC_POOL_CONFIG_SIZE = 1048;

export type HafnirDbcCluster = "devnet" | "mainnet-beta";

export function getHafnirDbcFeeConfigForCluster(cluster: HafnirDbcCluster): {
  grossFeeBps: number;
  cliffFeeNumerator: bigint;
} {
  if (cluster === "mainnet-beta") {
    return {
      grossFeeBps: HAFNIR_DBC_MAINNET_GROSS_FEE_BPS,
      cliffFeeNumerator: HAFNIR_DBC_MAINNET_CLIFF_FEE_NUMERATOR,
    };
  }
  return {
    grossFeeBps: HAFNIR_DBC_DEVNET_GROSS_FEE_BPS,
    cliffFeeNumerator: HAFNIR_DBC_DEVNET_CLIFF_FEE_NUMERATOR,
  };
}

export const CREATE_CONFIG_DISCRIMINATOR = Buffer.from([
  201, 207, 243, 114, 75, 111, 47, 189,
]);

/**
 * Fixed 1B-supply (9 decimals), 80% curve / 20% DAMM v2 migration parameters
 * derived from `@meteora-ag/dynamic-bonding-curve-sdk` `buildCurve`.
 */
export const HAFNIR_DBC_DEVNET_CURVE_PARAMS = {
  migrationQuoteThresholdLamports: BigInt("85000000000"),
  sqrtStartPrice: BigInt("3006451726777632"),
  curveEndSqrtPrice: BigInt("12025805833348501"),
  curveLiquidityQ64: BigInt("3206881651005116541896085947590635"),
  cliffFeeNumerator: HAFNIR_DBC_DEVNET_CLIFF_FEE_NUMERATOR, // 1.25% gross base fee (100 bps HAFNIR / 25 bps Meteora)
  preMigrationTokenSupply: HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW,
  postMigrationTokenSupply: HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW,
} as const;

export const HAFNIR_DBC_MAINNET_CURVE_PARAMS = {
  ...HAFNIR_DBC_DEVNET_CURVE_PARAMS,
  cliffFeeNumerator: HAFNIR_DBC_MAINNET_CLIFF_FEE_NUMERATOR, // 1.25% gross base fee (100 bps HAFNIR / 25 bps Meteora)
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
export function buildHafnirDbcConfigData(
  cluster: HafnirDbcCluster = "devnet",
): Buffer {
  const { cliffFeeNumerator } = getHafnirDbcFeeConfigForCluster(cluster);
  return Buffer.concat([
    CREATE_CONFIG_DISCRIMINATOR,
    // pool_fees.base_fee: cliff_fee_numerator, first_factor, second_factor, third_factor, base_fee_mode
    u64(cliffFeeNumerator),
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
    // migration_fee_option (0 = FixedBps25), token_supply (Some: 1B pre & post), creator_trading_fee_percentage (0), token_update_authority (0)
    u8(0),
    u8(1),
    u64(HAFNIR_DBC_DEVNET_CURVE_PARAMS.preMigrationTokenSupply),
    u64(HAFNIR_DBC_DEVNET_CURVE_PARAMS.postMigrationTokenSupply),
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

export function buildHafnirDevnetDbcConfigData(): Buffer {
  return buildHafnirDbcConfigData("devnet");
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
  cluster?: HafnirDbcCluster;
}): Promise<TransactionInstruction> {
  const cluster = params.cluster ?? "devnet";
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
    data: buildHafnirDbcConfigData(cluster),
  });
}

export interface DecodedDbcPoolConfig {
  discriminatorOk: boolean;
  quoteMint: string;
  feeClaimer: string;
  leftoverReceiver: string;
  cliffFeeNumerator: string;
  collectFeeMode: number;
  migrationOption: number;
  tokenDecimal: number;
  tokenType: number;
  partnerPermanentLockedLiquidityPercentage: number;
  partnerLiquidityPercentage: number;
  creatorPermanentLockedLiquidityPercentage: number;
  creatorLiquidityPercentage: number;
  migrationFeeOption: number;
  fixedTokenSupplyFlag: number;
  creatorTradingFeePercentage: number;
  migrationQuoteThreshold: string;
  preMigrationTokenSupply: string;
  postMigrationTokenSupply: string;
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
    cliffFeeNumerator: buf.readBigUInt64LE(104).toString(),
    collectFeeMode: buf[232] ?? 0,
    migrationOption: buf[233] ?? 0,
    tokenDecimal: buf[235] ?? 0,
    tokenType: buf[237] ?? 0,
    partnerPermanentLockedLiquidityPercentage: buf[239] ?? 0,
    partnerLiquidityPercentage: buf[240] ?? 0,
    creatorPermanentLockedLiquidityPercentage: buf[241] ?? 0,
    creatorLiquidityPercentage: buf[242] ?? 0,
    migrationFeeOption: buf[243] ?? 0,
    fixedTokenSupplyFlag: buf[244] ?? 0,
    creatorTradingFeePercentage: buf[245] ?? 0,
    migrationQuoteThreshold: buf.readBigUInt64LE(264).toString(),
    preMigrationTokenSupply: buf.readBigUInt64LE(344).toString(),
    postMigrationTokenSupply: buf.readBigUInt64LE(352).toString(),
    sqrtStartPrice: readU128LE(buf, 392).toString(),
    curveFirstSqrtPrice: readU128LE(buf, 408).toString(),
    curveFirstLiquidity: readU128LE(buf, 424).toString(),
  };
}

export interface ExpectedDbcPoolConfigRecipients {
  feeClaimer: string;
  leftoverReceiver: string;
  cluster?: HafnirDbcCluster;
}

export function validateHafnirDbcPoolConfigRules(
  decoded: DecodedDbcPoolConfig,
  expectedRecipients?: ExpectedDbcPoolConfigRecipients,
): string[] {
  const cluster = expectedRecipients?.cluster ?? "devnet";
  const expectedFeeClaimer =
    expectedRecipients?.feeClaimer ?? HAFNIR_DBC_DEVNET_FEE_CLAIMER;
  const expectedLeftoverReceiver =
    expectedRecipients?.leftoverReceiver ?? HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER;
  const { cliffFeeNumerator: expectedCliffFeeNumerator, grossFeeBps } =
    getHafnirDbcFeeConfigForCluster(cluster);

  const conflicts: string[] = [];
  if (decoded.quoteMint !== HAFNIR_DBC_DEVNET_QUOTE_MINT) {
    conflicts.push(
      `quoteMint is ${decoded.quoteMint} (expected ${HAFNIR_DBC_DEVNET_QUOTE_MINT})`,
    );
  }
  if (decoded.feeClaimer !== expectedFeeClaimer) {
    conflicts.push(
      `feeClaimer is ${decoded.feeClaimer} (expected ${expectedFeeClaimer})`,
    );
  }
  if (decoded.leftoverReceiver !== expectedLeftoverReceiver) {
    conflicts.push(
      `leftoverReceiver is ${decoded.leftoverReceiver} (expected ${expectedLeftoverReceiver})`,
    );
  }
  if (decoded.fixedTokenSupplyFlag !== 1) {
    conflicts.push(
      `fixedTokenSupplyFlag is ${decoded.fixedTokenSupplyFlag} (expected 1 for fixed 1B supply)`,
    );
  }
  const expectedSupply = HAFNIR_DBC_FIXED_TOTAL_SUPPLY_RAW.toString();
  if (decoded.preMigrationTokenSupply !== expectedSupply) {
    conflicts.push(
      `preMigrationTokenSupply is ${decoded.preMigrationTokenSupply} (expected ${expectedSupply})`,
    );
  }
  if (decoded.postMigrationTokenSupply !== expectedSupply) {
    conflicts.push(
      `postMigrationTokenSupply is ${decoded.postMigrationTokenSupply} (expected ${expectedSupply})`,
    );
  }
  if (decoded.tokenDecimal !== HAFNIR_DBC_TOKEN_DECIMAL) {
    conflicts.push(
      `tokenDecimal is ${decoded.tokenDecimal} (expected ${HAFNIR_DBC_TOKEN_DECIMAL})`,
    );
  }
  if (decoded.cliffFeeNumerator !== expectedCliffFeeNumerator.toString()) {
    const legacyNote =
      cluster === "mainnet-beta" &&
      decoded.cliffFeeNumerator === "10000000"
        ? "; legacy 100 bps PoolConfig is not valid for new 125 bps Mainnet launches"
        : "";
    conflicts.push(
      `cliffFeeNumerator is ${decoded.cliffFeeNumerator} (expected ${expectedCliffFeeNumerator.toString()} for ${cluster} ${grossFeeBps} bps${legacyNote})`,
    );
  }
  if (decoded.creatorTradingFeePercentage !== 0) {
    conflicts.push(
      `creatorTradingFeePercentage is ${decoded.creatorTradingFeePercentage} (expected 0)`,
    );
  }
  if (decoded.migrationOption !== HAFNIR_DBC_MIGRATION_DAMM_V2) {
    conflicts.push(
      `migrationOption is ${decoded.migrationOption} (expected ${HAFNIR_DBC_MIGRATION_DAMM_V2} DAMM v2)`,
    );
  }
  if (
    decoded.partnerPermanentLockedLiquidityPercentage !==
      HAFNIR_DBC_PARTNER_LOCKED_LP_PCT ||
    decoded.creatorPermanentLockedLiquidityPercentage !==
      HAFNIR_DBC_CREATOR_LOCKED_LP_PCT
  ) {
    conflicts.push(
      `locked LP split is ${decoded.partnerPermanentLockedLiquidityPercentage}/${decoded.creatorPermanentLockedLiquidityPercentage} (expected 50/50)`,
    );
  }
  return conflicts;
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

    const conflicts = validateHafnirDbcPoolConfigRules(decoded);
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
  const conflicts = validateHafnirDbcPoolConfigRules(decoded);
  if (conflicts.length > 0) {
    return {
      ok: false,
      error: `PoolConfig ${configPubkey.toBase58()} failed HAFNIR 1B fixed-supply checks: ${conflicts.join("; ")}.`,
    };
  }

  return { ok: true, decoded, txVerified };
}
