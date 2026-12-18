import { createHash } from "node:crypto";
import {
  PublicKey,
  SystemProgram,
  TransactionInstruction,
} from "@solana/web3.js";
import type { SolanaLaunchCluster } from "./types";

export const SPL_TOKEN_PROGRAM_ID = new PublicKey(
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
);
export const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey(
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
);
export const METAPLEX_TOKEN_METADATA_PROGRAM_ID = new PublicKey(
  "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s",
);
export const SYSVAR_RENT_PUBKEY = new PublicKey(
  "SysvarRent111111111111111111111111111111111",
);

export const RAYDIUM_CPMM_PROGRAM_IDS: Record<SolanaLaunchCluster, PublicKey> =
  {
    "mainnet-beta": new PublicKey(
      "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C",
    ),
    devnet: new PublicKey("CPMDWBwJDtYax9qW7AyRuVC19Cc4L4Vcy4n2BHAbHkCW"),
  };

export const RAYDIUM_CPMM_FEE_ACCOUNTS: Record<SolanaLaunchCluster, PublicKey> =
  {
    "mainnet-beta": new PublicKey(
      "DNXgeM9EiiaAbaWvwjHj9fQQLAX5ZsfHyvmYUNRAdNC8",
    ),
    devnet: new PublicKey("G11FKBRaAkHAKuLCgLM6K6NUc9rTjPAznRCjZifrTQe2"),
  };

/**
 * Canonical Raydium CPMM AmmConfig[0].create_pool_fee in lamports:
 * - devnet: 1_000_000_000 lamports (1.0 SOL) in AmmConfig 9zSzfkYy6awexsHvmggeH36pfVUdDGyCcwmjT3AQPBj6
 * - mainnet-beta: 150_000_000 lamports (0.15 SOL)
 */
export const RAYDIUM_CPMM_CREATE_POOL_FEE_LAMPORTS: Record<
  SolanaLaunchCluster,
  bigint
> = {
  "mainnet-beta": BigInt(150_000_000),
  devnet: BigInt(1_000_000_000),
};

export const METEORA_DBC_PROGRAM_ID = new PublicKey(
  "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN",
);
export const METEORA_DBC_POOL_AUTHORITY = new PublicKey(
  "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM",
);

// ---------------------------------------------------------------------------
// Meteora DAMM v2 (cp_amm) Constants
// ---------------------------------------------------------------------------
export const METEORA_DAMM_V2_PROGRAM_ID = new PublicKey(
  "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG",
);
export const METEORA_DAMM_V2_POOL_AUTHORITY = new PublicKey(
  "HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC",
);
export const TOKEN_2022_PROGRAM_ID = new PublicKey(
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
);
export const METEORA_DAMM_V2_MIN_SQRT_PRICE = BigInt("4295048016");
export const METEORA_DAMM_V2_MAX_SQRT_PRICE = BigInt(
  "79226673521066979257578248091",
);

export const MINT_ACCOUNT_SIZE = 82;

function anchorDiscriminator(instructionSnakeName: string): Buffer {
  return createHash("sha256")
    .update(`global:${instructionSnakeName}`)
    .digest()
    .subarray(0, 8);
}

function encodeBorshString(value: string): Buffer {
  const utf8 = Buffer.from(value, "utf8");
  const len = Buffer.alloc(4);
  len.writeUInt32LE(utf8.length, 0);
  return Buffer.concat([len, utf8]);
}

function encodeU64LE(value: bigint): Buffer {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(value, 0);
  return buf;
}

function encodeU128LE(value: bigint): Buffer {
  const buf = Buffer.alloc(16);
  const mask64 = BigInt("0xffffffffffffffff");
  buf.writeBigUInt64LE(value & mask64, 0);
  buf.writeBigUInt64LE((value >> BigInt(64)) & mask64, 8);
  return buf;
}

function bigIntSqrt(n: bigint): bigint {
  if (n < BigInt(0)) {
    throw new Error("Square root of negative number");
  }
  if (n < BigInt(2)) return n;
  let x = n;
  let y = (x + BigInt(1)) >> BigInt(1);
  while (y < x) {
    x = y;
    y = (x + n / x) >> BigInt(1);
  }
  return x;
}

export async function findAssociatedTokenAddress(
  owner: PublicKey,
  mint: PublicKey,
  tokenProgramId: PublicKey = SPL_TOKEN_PROGRAM_ID,
): Promise<PublicKey> {
  const [ata] = await PublicKey.findProgramAddress(
    [owner.toBytes(), tokenProgramId.toBytes(), mint.toBytes()],
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );
  return ata;
}

export async function findMetaplexMetadataPda(
  mint: PublicKey,
): Promise<PublicKey> {
  const [pda] = await PublicKey.findProgramAddress(
    [
      Buffer.from("metadata"),
      METAPLEX_TOKEN_METADATA_PROGRAM_ID.toBytes(),
      mint.toBytes(),
    ],
    METAPLEX_TOKEN_METADATA_PROGRAM_ID,
  );
  return pda;
}

export function createInitializeMint2Instruction(params: {
  mint: PublicKey;
  decimals: number;
  mintAuthority: PublicKey;
  freezeAuthority: PublicKey | null;
}): TransactionInstruction {
  const hasFreeze = params.freezeAuthority !== null;
  const data = Buffer.alloc(hasFreeze ? 67 : 35);
  data.writeUInt8(20, 0); // SPL Token InitializeMint2
  data.writeUInt8(params.decimals, 1);
  Buffer.from(params.mintAuthority.toBytes()).copy(data, 2);
  data.writeUInt8(hasFreeze ? 1 : 0, 34);
  if (params.freezeAuthority) {
    Buffer.from(params.freezeAuthority.toBytes()).copy(data, 35);
  }

  return new TransactionInstruction({
    programId: SPL_TOKEN_PROGRAM_ID,
    keys: [{ pubkey: params.mint, isSigner: false, isWritable: true }],
    data,
  });
}

export function createAssociatedTokenAccountIdempotentInstruction(params: {
  payer: PublicKey;
  ata: PublicKey;
  owner: PublicKey;
  mint: PublicKey;
  tokenProgramId?: PublicKey;
}): TransactionInstruction {
  return new TransactionInstruction({
    programId: ASSOCIATED_TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: params.payer, isSigner: true, isWritable: true },
      { pubkey: params.ata, isSigner: false, isWritable: true },
      { pubkey: params.owner, isSigner: false, isWritable: false },
      { pubkey: params.mint, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      {
        pubkey: params.tokenProgramId ?? SPL_TOKEN_PROGRAM_ID,
        isSigner: false,
        isWritable: false,
      },
    ],
    data: Buffer.from([1]), // CreateIdempotent
  });
}

export function createMintToInstruction(params: {
  mint: PublicKey;
  destination: PublicKey;
  authority: PublicKey;
  amount: bigint;
}): TransactionInstruction {
  const data = Buffer.concat([Buffer.from([7]), encodeU64LE(params.amount)]);
  return new TransactionInstruction({
    programId: SPL_TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: params.mint, isSigner: false, isWritable: true },
      { pubkey: params.destination, isSigner: false, isWritable: true },
      { pubkey: params.authority, isSigner: true, isWritable: false },
    ],
    data,
  });
}

export function createRevokeAuthorityInstruction(params: {
  mint: PublicKey;
  currentAuthority: PublicKey;
  authorityType: "mint" | "freeze";
}): TransactionInstruction {
  const typeByte = params.authorityType === "mint" ? 0 : 1;
  const data = Buffer.from([6, typeByte, 0]); // SetAuthority -> None
  return new TransactionInstruction({
    programId: SPL_TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: params.mint, isSigner: false, isWritable: true },
      { pubkey: params.currentAuthority, isSigner: true, isWritable: false },
    ],
    data,
  });
}

export function createSyncNativeInstruction(
  account: PublicKey,
): TransactionInstruction {
  return new TransactionInstruction({
    programId: SPL_TOKEN_PROGRAM_ID,
    keys: [{ pubkey: account, isSigner: false, isWritable: true }],
    data: Buffer.from([17]), // SyncNative
  });
}

export async function createMetadataAccountV3Instruction(params: {
  mint: PublicKey;
  mintAuthority: PublicKey;
  payer: PublicKey;
  updateAuthority: PublicKey;
  name: string;
  symbol: string;
  uri: string;
  isMutable?: boolean;
}): Promise<TransactionInstruction> {
  const metadataPda = await findMetaplexMetadataPda(params.mint);

  const data = Buffer.concat([
    Buffer.from([33]), // CreateMetadataAccountV3
    encodeBorshString(params.name.slice(0, 32)),
    encodeBorshString(params.symbol.slice(0, 10)),
    encodeBorshString(params.uri.slice(0, 200)),
    Buffer.from([0, 0]), // sellerFeeBasisPoints = 0 (u16 LE)
    Buffer.from([0]), // creators: None
    Buffer.from([0]), // collection: None
    Buffer.from([0]), // uses: None
    Buffer.from([params.isMutable ? 1 : 0]), // isMutable
    Buffer.from([0]), // collectionDetails: None
  ]);

  return new TransactionInstruction({
    programId: METAPLEX_TOKEN_METADATA_PROGRAM_ID,
    keys: [
      { pubkey: metadataPda, isSigner: false, isWritable: true },
      { pubkey: params.mint, isSigner: false, isWritable: false },
      { pubkey: params.mintAuthority, isSigner: true, isWritable: false },
      { pubkey: params.payer, isSigner: true, isWritable: true },
      { pubkey: params.updateAuthority, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
    ],
    data,
  });
}

// ---------------------------------------------------------------------------
// Raydium CPMM (Constant Product AMM) Instruction & PDA Builders
// ---------------------------------------------------------------------------

export function sortTokenMints(
  mintA: PublicKey,
  mintB: PublicKey,
): { token0Mint: PublicKey; token1Mint: PublicKey; aIsToken0: boolean } {
  const cmp = Buffer.compare(
    Buffer.from(mintA.toBytes()),
    Buffer.from(mintB.toBytes()),
  );
  if (cmp < 0) {
    return { token0Mint: mintA, token1Mint: mintB, aIsToken0: true };
  }
  return { token0Mint: mintB, token1Mint: mintA, aIsToken0: false };
}

export async function findRaydiumCpmmAddresses(params: {
  cluster: SolanaLaunchCluster;
  token0Mint: PublicKey;
  token1Mint: PublicKey;
  ammConfigIndex?: number;
}) {
  const programId = RAYDIUM_CPMM_PROGRAM_IDS[params.cluster];
  const createPoolFee = RAYDIUM_CPMM_FEE_ACCOUNTS[params.cluster];
  const idxBuf = Buffer.alloc(2);
  idxBuf.writeUInt16BE(params.ammConfigIndex ?? 0, 0);

  const [ammConfig] = await PublicKey.findProgramAddress(
    [Buffer.from("amm_config"), idxBuf],
    programId,
  );
  const [authority] = await PublicKey.findProgramAddress(
    [Buffer.from("vault_and_lp_mint_auth_seed")],
    programId,
  );
  const [poolState] = await PublicKey.findProgramAddress(
    [
      Buffer.from("pool"),
      ammConfig.toBytes(),
      params.token0Mint.toBytes(),
      params.token1Mint.toBytes(),
    ],
    programId,
  );
  const [lpMint] = await PublicKey.findProgramAddress(
    [Buffer.from("pool_lp_mint"), poolState.toBytes()],
    programId,
  );
  const [token0Vault] = await PublicKey.findProgramAddress(
    [Buffer.from("pool_vault"), poolState.toBytes(), params.token0Mint.toBytes()],
    programId,
  );
  const [token1Vault] = await PublicKey.findProgramAddress(
    [Buffer.from("pool_vault"), poolState.toBytes(), params.token1Mint.toBytes()],
    programId,
  );
  const [observationState] = await PublicKey.findProgramAddress(
    [Buffer.from("observation"), poolState.toBytes()],
    programId,
  );

  return {
    programId,
    createPoolFee,
    ammConfig,
    authority,
    poolState,
    lpMint,
    token0Vault,
    token1Vault,
    observationState,
  };
}

export async function createRaydiumCpmmInitializeInstruction(params: {
  cluster: SolanaLaunchCluster;
  creator: PublicKey;
  token0Mint: PublicKey;
  token1Mint: PublicKey;
  initAmount0: bigint;
  initAmount1: bigint;
  openTime?: bigint;
  ammConfigIndex?: number;
}): Promise<{
  instruction: TransactionInstruction;
  poolState: PublicKey;
  lpMint: PublicKey;
}> {
  const addrs = await findRaydiumCpmmAddresses({
    cluster: params.cluster,
    token0Mint: params.token0Mint,
    token1Mint: params.token1Mint,
    ammConfigIndex: params.ammConfigIndex,
  });

  const creatorToken0 = await findAssociatedTokenAddress(
    params.creator,
    params.token0Mint,
  );
  const creatorToken1 = await findAssociatedTokenAddress(
    params.creator,
    params.token1Mint,
  );
  const creatorLpToken = await findAssociatedTokenAddress(
    params.creator,
    addrs.lpMint,
  );

  const data = Buffer.concat([
    anchorDiscriminator("initialize"),
    encodeU64LE(params.initAmount0),
    encodeU64LE(params.initAmount1),
    encodeU64LE(params.openTime ?? BigInt(0)),
  ]);

  const instruction = new TransactionInstruction({
    programId: addrs.programId,
    keys: [
      { pubkey: params.creator, isSigner: true, isWritable: true },
      { pubkey: addrs.ammConfig, isSigner: false, isWritable: false },
      { pubkey: addrs.authority, isSigner: false, isWritable: false },
      { pubkey: addrs.poolState, isSigner: false, isWritable: true },
      { pubkey: params.token0Mint, isSigner: false, isWritable: false },
      { pubkey: params.token1Mint, isSigner: false, isWritable: false },
      { pubkey: addrs.lpMint, isSigner: false, isWritable: true },
      { pubkey: creatorToken0, isSigner: false, isWritable: true },
      { pubkey: creatorToken1, isSigner: false, isWritable: true },
      { pubkey: creatorLpToken, isSigner: false, isWritable: true },
      { pubkey: addrs.token0Vault, isSigner: false, isWritable: true },
      { pubkey: addrs.token1Vault, isSigner: false, isWritable: true },
      { pubkey: addrs.createPoolFee, isSigner: false, isWritable: true },
      { pubkey: addrs.observationState, isSigner: false, isWritable: true },
      { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      {
        pubkey: ASSOCIATED_TOKEN_PROGRAM_ID,
        isSigner: false,
        isWritable: false,
      },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
    ],
    data,
  });

  return {
    instruction,
    poolState: addrs.poolState,
    lpMint: addrs.lpMint,
  };
}

export async function createRaydiumCpmmSwapBaseInputInstruction(params: {
  cluster: SolanaLaunchCluster;
  payer: PublicKey;
  inputMint: PublicKey;
  outputMint: PublicKey;
  amountIn: bigint;
  minimumAmountOut: bigint;
  ammConfigIndex?: number;
}): Promise<TransactionInstruction> {
  const cmp = Buffer.compare(
    Buffer.from(params.inputMint.toBytes()),
    Buffer.from(params.outputMint.toBytes()),
  );
  const token0Mint = cmp < 0 ? params.inputMint : params.outputMint;
  const token1Mint = cmp < 0 ? params.outputMint : params.inputMint;

  const addrs = await findRaydiumCpmmAddresses({
    cluster: params.cluster,
    token0Mint,
    token1Mint,
    ammConfigIndex: params.ammConfigIndex,
  });

  const inputTokenAccount = await findAssociatedTokenAddress(
    params.payer,
    params.inputMint,
  );
  const outputTokenAccount = await findAssociatedTokenAddress(
    params.payer,
    params.outputMint,
  );

  const inputVault =
    params.inputMint.toBase58() === token0Mint.toBase58()
      ? addrs.token0Vault
      : addrs.token1Vault;
  const outputVault =
    params.outputMint.toBase58() === token0Mint.toBase58()
      ? addrs.token0Vault
      : addrs.token1Vault;

  const data = Buffer.concat([
    anchorDiscriminator("swap_base_input"),
    encodeU64LE(params.amountIn),
    encodeU64LE(params.minimumAmountOut),
  ]);

  return new TransactionInstruction({
    programId: addrs.programId,
    keys: [
      { pubkey: params.payer, isSigner: true, isWritable: false },
      { pubkey: addrs.authority, isSigner: false, isWritable: false },
      { pubkey: addrs.ammConfig, isSigner: false, isWritable: false },
      { pubkey: addrs.poolState, isSigner: false, isWritable: true },
      { pubkey: inputTokenAccount, isSigner: false, isWritable: true },
      { pubkey: outputTokenAccount, isSigner: false, isWritable: true },
      { pubkey: inputVault, isSigner: false, isWritable: true },
      { pubkey: outputVault, isSigner: false, isWritable: true },
      { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: params.inputMint, isSigner: false, isWritable: false },
      { pubkey: params.outputMint, isSigner: false, isWritable: false },
      { pubkey: addrs.observationState, isSigner: false, isWritable: true },
    ],
    data,
  });
}

// ---------------------------------------------------------------------------
// Meteora Dynamic Bonding Curve (DBC) Instruction & PDA Builders
// ---------------------------------------------------------------------------

export async function findMeteoraDbcAddresses(params: {
  config: PublicKey;
  baseMint: PublicKey;
  quoteMint: PublicKey;
}) {
  // Matches @meteora-ag/dynamic-bonding-curve-sdk deriveDbcPoolAddress:
  // getFirstKey(quoteMint, baseMint) puts the byte-wise greater pubkey first.
  const quoteBuf = Buffer.from(params.quoteMint.toBytes());
  const baseBuf = Buffer.from(params.baseMint.toBytes());
  const cmp = Buffer.compare(quoteBuf, baseBuf);
  const firstKey = cmp === 1 ? quoteBuf : baseBuf;
  const secondKey = cmp === 1 ? baseBuf : quoteBuf;

  const [pool] = await PublicKey.findProgramAddress(
    [Buffer.from("pool"), params.config.toBytes(), firstKey, secondKey],
    METEORA_DBC_PROGRAM_ID,
  );
  const [baseVault] = await PublicKey.findProgramAddress(
    [Buffer.from("token_vault"), baseBuf, pool.toBytes()],
    METEORA_DBC_PROGRAM_ID,
  );
  const [quoteVault] = await PublicKey.findProgramAddress(
    [Buffer.from("token_vault"), quoteBuf, pool.toBytes()],
    METEORA_DBC_PROGRAM_ID,
  );
  const [eventAuthority] = await PublicKey.findProgramAddress(
    [Buffer.from("__event_authority")],
    METEORA_DBC_PROGRAM_ID,
  );
  const mintMetadata = await findMetaplexMetadataPda(params.baseMint);

  return {
    pool,
    baseVault,
    quoteVault,
    eventAuthority,
    mintMetadata,
  };
}

export async function createMeteoraDbcInitializeVirtualPoolInstruction(params: {
  config: PublicKey;
  creator: PublicKey;
  baseMint: PublicKey;
  quoteMint: PublicKey;
  payer: PublicKey;
  name: string;
  symbol: string;
  uri: string;
}): Promise<{
  instruction: TransactionInstruction;
  pool: PublicKey;
  baseVault: PublicKey;
  quoteVault: PublicKey;
}> {
  const addrs = await findMeteoraDbcAddresses({
    config: params.config,
    baseMint: params.baseMint,
    quoteMint: params.quoteMint,
  });

  const data = Buffer.concat([
    anchorDiscriminator("initialize_virtual_pool_with_spl_token"),
    encodeBorshString(params.name.slice(0, 32)),
    encodeBorshString(params.symbol.slice(0, 10)),
    encodeBorshString(params.uri.slice(0, 200)),
  ]);

  const instruction = new TransactionInstruction({
    programId: METEORA_DBC_PROGRAM_ID,
    keys: [
      { pubkey: params.config, isSigner: false, isWritable: false },
      { pubkey: METEORA_DBC_POOL_AUTHORITY, isSigner: false, isWritable: false },
      { pubkey: params.creator, isSigner: true, isWritable: false },
      { pubkey: params.baseMint, isSigner: true, isWritable: true },
      { pubkey: params.quoteMint, isSigner: false, isWritable: false },
      { pubkey: addrs.pool, isSigner: false, isWritable: true },
      { pubkey: addrs.baseVault, isSigner: false, isWritable: true },
      { pubkey: addrs.quoteVault, isSigner: false, isWritable: true },
      { pubkey: addrs.mintMetadata, isSigner: false, isWritable: true },
      {
        pubkey: METAPLEX_TOKEN_METADATA_PROGRAM_ID,
        isSigner: false,
        isWritable: false,
      },
      { pubkey: params.payer, isSigner: true, isWritable: true },
      { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: addrs.eventAuthority, isSigner: false, isWritable: false },
      { pubkey: METEORA_DBC_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data,
  });

  return {
    instruction,
    pool: addrs.pool,
    baseVault: addrs.baseVault,
    quoteVault: addrs.quoteVault,
  };
}

/**
 * Builds a Meteora Dynamic Bonding Curve `swap` instruction matching the
 * on-chain Anchor IDL (`dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN`).
 */
export async function createMeteoraDbcSwapInstruction(params: {
  config: PublicKey;
  baseMint: PublicKey;
  quoteMint: PublicKey;
  inputMint: PublicKey;
  outputMint: PublicKey;
  payer: PublicKey;
  amountIn: bigint;
  minimumAmountOut: bigint;
}): Promise<TransactionInstruction> {
  const isQuoteToBase =
    params.inputMint.toBase58() === params.quoteMint.toBase58() &&
    params.outputMint.toBase58() === params.baseMint.toBase58();
  const isBaseToQuote =
    params.inputMint.toBase58() === params.baseMint.toBase58() &&
    params.outputMint.toBase58() === params.quoteMint.toBase58();

  if (!isQuoteToBase && !isBaseToQuote) {
    throw new Error(
      "Invalid Meteora DBC swap mints: inputMint and outputMint must be distinct pool mints (baseMint and quoteMint).",
    );
  }

  const addrs = await findMeteoraDbcAddresses({
    config: params.config,
    baseMint: params.baseMint,
    quoteMint: params.quoteMint,
  });

  const inputTokenAccount = await findAssociatedTokenAddress(
    params.payer,
    params.inputMint,
    SPL_TOKEN_PROGRAM_ID,
  );
  const outputTokenAccount = await findAssociatedTokenAddress(
    params.payer,
    params.outputMint,
    SPL_TOKEN_PROGRAM_ID,
  );

  const data = Buffer.concat([
    anchorDiscriminator("swap"),
    encodeU64LE(params.amountIn),
    encodeU64LE(params.minimumAmountOut),
  ]);

  return new TransactionInstruction({
    programId: METEORA_DBC_PROGRAM_ID,
    keys: [
      { pubkey: METEORA_DBC_POOL_AUTHORITY, isSigner: false, isWritable: false },
      { pubkey: params.config, isSigner: false, isWritable: false },
      { pubkey: addrs.pool, isSigner: false, isWritable: true },
      { pubkey: inputTokenAccount, isSigner: false, isWritable: true },
      { pubkey: outputTokenAccount, isSigner: false, isWritable: true },
      { pubkey: addrs.baseVault, isSigner: false, isWritable: true },
      { pubkey: addrs.quoteVault, isSigner: false, isWritable: true },
      { pubkey: params.baseMint, isSigner: false, isWritable: false },
      { pubkey: params.quoteMint, isSigner: false, isWritable: false },
      { pubkey: params.payer, isSigner: true, isWritable: false },
      { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      // Optional referral_token_account omitted using programId
      { pubkey: METEORA_DBC_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: addrs.eventAuthority, isSigner: false, isWritable: false },
      { pubkey: METEORA_DBC_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data,
  });
}

// ---------------------------------------------------------------------------
// Meteora DAMM v2 (cp_amm) Instruction & PDA Builders
// ---------------------------------------------------------------------------

export async function findMeteoraDammV2Addresses(params: {
  tokenAMint: PublicKey;
  tokenBMint: PublicKey;
  positionNftMint?: PublicKey;
}) {
  const bufA = Buffer.from(params.tokenAMint.toBytes());
  const bufB = Buffer.from(params.tokenBMint.toBytes());
  const cmp = Buffer.compare(bufA, bufB);
  const firstKey = cmp === 1 ? bufA : bufB;
  const secondKey = cmp === 1 ? bufB : bufA;

  const [pool] = await PublicKey.findProgramAddress(
    [Buffer.from("cpool"), firstKey, secondKey],
    METEORA_DAMM_V2_PROGRAM_ID,
  );
  const [tokenAVault] = await PublicKey.findProgramAddress(
    [Buffer.from("token_vault"), bufA, pool.toBytes()],
    METEORA_DAMM_V2_PROGRAM_ID,
  );
  const [tokenBVault] = await PublicKey.findProgramAddress(
    [Buffer.from("token_vault"), bufB, pool.toBytes()],
    METEORA_DAMM_V2_PROGRAM_ID,
  );
  const [eventAuthority] = await PublicKey.findProgramAddress(
    [Buffer.from("__event_authority")],
    METEORA_DAMM_V2_PROGRAM_ID,
  );

  let position: PublicKey | null = null;
  let positionNftAccount: PublicKey | null = null;
  if (params.positionNftMint) {
    const [pos] = await PublicKey.findProgramAddress(
      [Buffer.from("position"), params.positionNftMint.toBytes()],
      METEORA_DAMM_V2_PROGRAM_ID,
    );
    const [posNftAcc] = await PublicKey.findProgramAddress(
      [
        Buffer.from("position_nft_account"),
        params.positionNftMint.toBytes(),
      ],
      METEORA_DAMM_V2_PROGRAM_ID,
    );
    position = pos;
    positionNftAccount = posNftAcc;
  }

  return {
    pool,
    tokenAVault,
    tokenBVault,
    position,
    positionNftAccount,
    eventAuthority,
  };
}

export function computeMeteoraDammV2FullRangePoolParams(params: {
  tokenAAmount: bigint;
  tokenBAmount: bigint;
}): {
  sqrtMinPrice: bigint;
  sqrtMaxPrice: bigint;
  sqrtPrice: bigint;
  liquidity: bigint;
} {
  if (params.tokenAAmount <= BigInt(0) || params.tokenBAmount <= BigInt(0)) {
    throw new Error(
      "Both tokenA and tokenB amounts must be greater than 0 for Meteora DAMM v2 pool initialization.",
    );
  }
  const sqrtMinPrice = METEORA_DAMM_V2_MIN_SQRT_PRICE;
  const sqrtMaxPrice = METEORA_DAMM_V2_MAX_SQRT_PRICE;

  // Q64.64 sqrt(tokenB / tokenA) = isqrt((tokenBAmount << 128) / tokenAAmount)
  const ratioQ128 = (params.tokenBAmount << BigInt(128)) / params.tokenAAmount;
  let sqrtPrice = bigIntSqrt(ratioQ128);
  if (sqrtPrice <= sqrtMinPrice) sqrtPrice = sqrtMinPrice + BigInt(1);
  if (sqrtPrice >= sqrtMaxPrice) sqrtPrice = sqrtMaxPrice - BigInt(1);

  const liqFromA =
    (params.tokenAAmount * sqrtPrice * sqrtMaxPrice) /
    (sqrtMaxPrice - sqrtPrice);
  const liqFromB =
    (params.tokenBAmount << BigInt(128)) / (sqrtPrice - sqrtMinPrice);
  const liquidity = liqFromA < liqFromB ? liqFromA : liqFromB;
  if (liquidity <= BigInt(0)) {
    throw new Error("Calculated Meteora DAMM v2 liquidity must be greater than 0.");
  }

  return {
    sqrtMinPrice,
    sqrtMaxPrice,
    sqrtPrice,
    liquidity,
  };
}

function encodeMeteoraDammV2PoolFeeParameters(tradeFeeBps = 25): Buffer {
  // BaseFeeParameters: 27-byte BorshFeeTimeScheduler
  // cliff_fee_numerator (u64) = bps * 100_000 (FEE_DENOMINATOR = 1e9)
  const cliffFeeNumerator = BigInt(tradeFeeBps) * BigInt(100_000);
  const baseFeeData = Buffer.alloc(27);
  baseFeeData.writeBigUInt64LE(cliffFeeNumerator, 0);
  // number_of_period (u16 = 0), period_frequency (u64 = 0), reduction_factor (u64 = 0), base_fee_mode (u8 = 0)

  const compoundingFeeBps = Buffer.alloc(2); // 0 (u16 LE)
  const padding = Buffer.from([0]); // u8
  const dynamicFeeNone = Buffer.from([0]); // Option::None

  return Buffer.concat([
    baseFeeData,
    compoundingFeeBps,
    padding,
    dynamicFeeNone,
  ]);
}

export async function createMeteoraDammV2InitializeCustomizablePoolInstruction(params: {
  creator: PublicKey;
  payer: PublicKey;
  positionNftMint: PublicKey;
  tokenAMint: PublicKey;
  tokenBMint: PublicKey;
  tokenAAmount: bigint;
  tokenBAmount: bigint;
  tradeFeeBps?: number;
}): Promise<{
  instruction: TransactionInstruction;
  pool: PublicKey;
  position: PublicKey;
  positionNftAccount: PublicKey;
  tokenAVault: PublicKey;
  tokenBVault: PublicKey;
}> {
  const addrs = await findMeteoraDammV2Addresses({
    tokenAMint: params.tokenAMint,
    tokenBMint: params.tokenBMint,
    positionNftMint: params.positionNftMint,
  });

  const payerTokenA = await findAssociatedTokenAddress(
    params.payer,
    params.tokenAMint,
  );
  const payerTokenB = await findAssociatedTokenAddress(
    params.payer,
    params.tokenBMint,
  );

  const poolParams = computeMeteoraDammV2FullRangePoolParams({
    tokenAAmount: params.tokenAAmount,
    tokenBAmount: params.tokenBAmount,
  });

  const data = Buffer.concat([
    Buffer.from([20, 161, 241, 24, 189, 221, 180, 2]), // initialize_customizable_pool
    encodeMeteoraDammV2PoolFeeParameters(params.tradeFeeBps ?? 25),
    encodeU128LE(poolParams.sqrtMinPrice),
    encodeU128LE(poolParams.sqrtMaxPrice),
    Buffer.from([0]), // has_alpha_vault = false
    encodeU128LE(poolParams.liquidity),
    encodeU128LE(poolParams.sqrtPrice),
    Buffer.from([0]), // activation_type = Slot (0)
    Buffer.from([0]), // collect_fee_mode = BothToken (0)
    Buffer.from([0]), // activation_point = None
  ]);

  const instruction = new TransactionInstruction({
    programId: METEORA_DAMM_V2_PROGRAM_ID,
    keys: [
      { pubkey: params.creator, isSigner: false, isWritable: false },
      { pubkey: params.positionNftMint, isSigner: true, isWritable: true },
      {
        pubkey: addrs.positionNftAccount!,
        isSigner: false,
        isWritable: true,
      },
      { pubkey: params.payer, isSigner: true, isWritable: true },
      {
        pubkey: METEORA_DAMM_V2_POOL_AUTHORITY,
        isSigner: false,
        isWritable: false,
      },
      { pubkey: addrs.pool, isSigner: false, isWritable: true },
      { pubkey: addrs.position!, isSigner: false, isWritable: true },
      { pubkey: params.tokenAMint, isSigner: false, isWritable: false },
      { pubkey: params.tokenBMint, isSigner: false, isWritable: false },
      { pubkey: addrs.tokenAVault, isSigner: false, isWritable: true },
      { pubkey: addrs.tokenBVault, isSigner: false, isWritable: true },
      { pubkey: payerTokenA, isSigner: false, isWritable: true },
      { pubkey: payerTokenB, isSigner: false, isWritable: true },
      { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: addrs.eventAuthority, isSigner: false, isWritable: false },
      { pubkey: METEORA_DAMM_V2_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data,
  });

  return {
    instruction,
    pool: addrs.pool,
    position: addrs.position!,
    positionNftAccount: addrs.positionNftAccount!,
    tokenAVault: addrs.tokenAVault,
    tokenBVault: addrs.tokenBVault,
  };
}

export async function verifyMeteoraDammV2PoolAndVaults(
  connection: {
    getAccountInfo: (
      pubkey: PublicKey,
      commitment?: "confirmed" | "finalized" | "processed",
    ) => Promise<{ owner: PublicKey | string } | null>;
  },
  params: {
    pool: PublicKey;
    tokenAVault: PublicKey;
    tokenBVault: PublicKey;
    tokenAProgram?: PublicKey;
    tokenBProgram?: PublicKey;
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const expectedAProgram = (
    params.tokenAProgram ?? SPL_TOKEN_PROGRAM_ID
  ).toBase58();
  const expectedBProgram = (
    params.tokenBProgram ?? SPL_TOKEN_PROGRAM_ID
  ).toBase58();
  const expectedPoolOwner = METEORA_DAMM_V2_PROGRAM_ID.toBase58();

  const [poolInfo, vaultAInfo, vaultBInfo] = await Promise.all([
    connection.getAccountInfo(params.pool, "confirmed"),
    connection.getAccountInfo(params.tokenAVault, "confirmed"),
    connection.getAccountInfo(params.tokenBVault, "confirmed"),
  ]);

  if (!poolInfo) {
    return {
      ok: false,
      error: `Meteora DAMM v2 pool ${params.pool.toBase58()} does not exist on-chain yet.`,
    };
  }
  const actualPoolOwner = String(poolInfo.owner);
  if (actualPoolOwner !== expectedPoolOwner) {
    return {
      ok: false,
      error: `Meteora DAMM v2 pool ${params.pool.toBase58()} is owned by ${actualPoolOwner}, expected ${expectedPoolOwner}.`,
    };
  }
  if (!vaultAInfo || String(vaultAInfo.owner) !== expectedAProgram) {
    return {
      ok: false,
      error: `Meteora DAMM v2 tokenA vault ${params.tokenAVault.toBase58()} is owned by ${vaultAInfo ? String(vaultAInfo.owner) : "uninitialized"}, expected ${expectedAProgram}.`,
    };
  }
  if (!vaultBInfo || String(vaultBInfo.owner) !== expectedBProgram) {
    return {
      ok: false,
      error: `Meteora DAMM v2 tokenB vault ${params.tokenBVault.toBase58()} is owned by ${vaultBInfo ? String(vaultBInfo.owner) : "uninitialized"}, expected ${expectedBProgram}.`,
    };
  }
  return { ok: true };
}

export async function createMeteoraDammV2SwapInstruction(params: {
  payer: PublicKey;
  tokenAMint: PublicKey;
  tokenBMint: PublicKey;
  inputMint: PublicKey;
  outputMint: PublicKey;
  amountIn: bigint;
  minimumAmountOut: bigint;
  tokenAProgram?: PublicKey;
  tokenBProgram?: PublicKey;
}): Promise<TransactionInstruction> {
  const tokenAProgram = params.tokenAProgram ?? SPL_TOKEN_PROGRAM_ID;
  const tokenBProgram = params.tokenBProgram ?? SPL_TOKEN_PROGRAM_ID;

  const isInputA = params.inputMint.toBase58() === params.tokenAMint.toBase58();
  const isOutputA =
    params.outputMint.toBase58() === params.tokenAMint.toBase58();
  if (
    (!isInputA &&
      params.inputMint.toBase58() !== params.tokenBMint.toBase58()) ||
    (!isOutputA &&
      params.outputMint.toBase58() !== params.tokenBMint.toBase58()) ||
    params.inputMint.toBase58() === params.outputMint.toBase58()
  ) {
    throw new Error(
      "Invalid swap mints: inputMint and outputMint must be distinct pool mints (tokenAMint and tokenBMint).",
    );
  }

  const inputTokenProgram = isInputA ? tokenAProgram : tokenBProgram;
  const outputTokenProgram = isOutputA ? tokenAProgram : tokenBProgram;

  const addrs = await findMeteoraDammV2Addresses({
    tokenAMint: params.tokenAMint,
    tokenBMint: params.tokenBMint,
  });

  const inputTokenAccount = await findAssociatedTokenAddress(
    params.payer,
    params.inputMint,
    inputTokenProgram,
  );
  const outputTokenAccount = await findAssociatedTokenAddress(
    params.payer,
    params.outputMint,
    outputTokenProgram,
  );

  const data = Buffer.concat([
    Buffer.from([248, 198, 158, 145, 225, 117, 135, 200]), // swap
    encodeU64LE(params.amountIn),
    encodeU64LE(params.minimumAmountOut),
  ]);

  return new TransactionInstruction({
    programId: METEORA_DAMM_V2_PROGRAM_ID,
    keys: [
      {
        pubkey: METEORA_DAMM_V2_POOL_AUTHORITY,
        isSigner: false,
        isWritable: false,
      },
      { pubkey: addrs.pool, isSigner: false, isWritable: true },
      { pubkey: inputTokenAccount, isSigner: false, isWritable: true },
      { pubkey: outputTokenAccount, isSigner: false, isWritable: true },
      { pubkey: addrs.tokenAVault, isSigner: false, isWritable: true },
      { pubkey: addrs.tokenBVault, isSigner: false, isWritable: true },
      { pubkey: params.tokenAMint, isSigner: false, isWritable: false },
      { pubkey: params.tokenBMint, isSigner: false, isWritable: false },
      { pubkey: params.payer, isSigner: true, isWritable: false },
      { pubkey: tokenAProgram, isSigner: false, isWritable: false },
      { pubkey: tokenBProgram, isSigner: false, isWritable: false },
      // Optional referral_token_account omitted using programId
      { pubkey: METEORA_DAMM_V2_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: addrs.eventAuthority, isSigner: false, isWritable: false },
      { pubkey: METEORA_DAMM_V2_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data,
  });
}
