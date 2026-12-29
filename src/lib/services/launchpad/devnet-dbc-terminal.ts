import { createRequire } from "node:module";
import path from "node:path";
import {
  Connection,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { requireServerRpcUrl } from "@/lib/networks/rpc";
import { nativeTokenLaunch } from "@/lib/db/schema";
import { getMarketDataSnapshot } from "@/lib/services/market-data";
import { fetchMeteoraDammV2PoolContext } from "@/lib/services/trading/meteora-damm-v2-execution";
import { syncHafnirDbcGraduationsBatch } from "./launch-service";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMeteoraDbcSwapInstruction,
  findAssociatedTokenAddress,
  SPL_TOKEN_PROGRAM_ID,
} from "./solana-instructions";

const WSOL_MINT_STR = "So11111111111111111111111111111111111111112";
const WSOL_MINT_PK = new PublicKey(WSOL_MINT_STR);
const Q64 = 2 ** 64;
const DEVNET_SNAPSHOT_TTL_MS = 10_000;

export function getSolanaDevnetRpcUrl(): string {
  return requireServerRpcUrl("solana-devnet");
}

export function getSolanaDevnetConnection(): Connection {
  return new Connection(getSolanaDevnetRpcUrl(), "confirmed");
}

function getDbcSdkBindings() {
  // Anchor createRequire to a real filesystem path so Next.js/Turbopack never
  // passes a virtual "[project]/..." module ID into node:module createRequire().
  const rootRequire = createRequire(path.join(process.cwd(), "package.json"));
  const sdkEntryPath = rootRequire.resolve(
    "@meteora-ag/dynamic-bonding-curve-sdk",
  );
  const req = createRequire(sdkEntryPath);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const dbc = req("@meteora-ag/dynamic-bonding-curve-sdk") as {
    DynamicBondingCurveClient: new (
      conn: unknown,
      commitment: string,
    ) => {
      state: {
        getPoolAndConfig: (poolPk: unknown) => Promise<{
          pool: {
            poolState?: Record<string, unknown>;
          } & Record<string, unknown>;
          config: Record<string, unknown>;
        }>;
        getPoolByBaseMint: (mintPk: unknown) => Promise<{
          publicKey: { toBase58(): string };
          account?: Record<string, unknown>;
        } | null>;
      };
      pool: {
        swapQuote: (params: Record<string, unknown>) => {
          actualInputAmount: { toString(): string };
          outputAmount: { toString(): string };
          minimumAmountOut: { toString(): string };
          tradingFee: { toString(): string };
          protocolFee: { toString(): string };
          referralFee: { toString(): string };
          nextSqrtPrice: { toString(): string };
        };
      };
    };
  };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const sdkWeb3 = req("@solana/web3.js") as {
    Connection: new (url: string, commitment: string) => unknown;
    PublicKey: new (val: string) => { toBase58(): string };
  };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const BN = req("bn.js") as new (val: string | number) => unknown;

  const client = new dbc.DynamicBondingCurveClient(
    new sdkWeb3.Connection(getSolanaDevnetRpcUrl(), "confirmed"),
    "confirmed",
  );

  return { client, sdkWeb3, BN };
}

export interface DevnetPoolActivityItem {
  signature: string;
  slot: number;
  blockTimeMs: number | null;
  status: "confirmed" | "failed";
}

export interface DevnetDbcPoolSnapshot {
  network: "solana-devnet";
  mintAddress: string;
  poolAddress: string;
  configAddress: string;
  baseVault: string;
  quoteVault: string;
  decimals: number;
  totalSupplyRaw: string;
  totalSupplyFormatted: string;
  mintAuthorityStatus: "revoked" | "active";
  freezeAuthorityStatus: "revoked" | "active";
  baseReserveRaw: string;
  baseReserveFormatted: string;
  quoteReserveLamports: string;
  quoteReserveSol: number;
  sqrtPrice: string;
  priceSol: number | null;
  priceUsd: number | null;
  marketCapSol: number | null;
  marketCapUsd: number | null;
  liquiditySol: number;
  liquidityUsd: number | null;
  migrationQuoteThresholdSol: number;
  bondingCurveProgressPct: number;
  isMigrated: boolean;
  activeVenue?: "meteora_dbc" | "meteora_damm_v2";
  graduatedPoolAddress?: string | null;
  recentSignatures: DevnetPoolActivityItem[];
  fetchedAt: number;
}

const snapshotCache = new Map<
  string,
  { value: DevnetDbcPoolSnapshot; expiresAt: number }
>();

function formatUnits(rawStr: string, decimals: number): string {
  try {
    const val = BigInt(rawStr);
    const divisor = BigInt(10) ** BigInt(decimals);
    const whole = val / divisor;
    const rem = val % divisor;
    if (rem === BigInt(0)) return whole.toLocaleString("en-US");
    const frac = rem.toString().padStart(decimals, "0").slice(0, 4).replace(/0+$/, "");
    return frac ? `${whole.toLocaleString("en-US")}.${frac}` : whole.toLocaleString("en-US");
  } catch {
    return rawStr;
  }
}

export async function getDevnetDbcPoolSnapshot(params: {
  mintAddress: string;
  poolAddress?: string | null;
  bypassCache?: boolean;
}): Promise<DevnetDbcPoolSnapshot | null> {
  const cacheKey = `${params.mintAddress}:${params.poolAddress ?? ""}`;
  const now = Date.now();
  if (!params.bypassCache) {
    const cached = snapshotCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }
  }

  const { client, sdkWeb3 } = getDbcSdkBindings();
  let resolvedPoolAddress = params.poolAddress?.trim() || null;

  if (!resolvedPoolAddress) {
    const byMint = await client.state
      .getPoolByBaseMint(new sdkWeb3.PublicKey(params.mintAddress))
      .catch(() => null);
    if (!byMint) return null;
    resolvedPoolAddress = byMint.publicKey.toBase58();
  }

  const conn = getSolanaDevnetConnection();
  const poolPk = new PublicKey(resolvedPoolAddress);
  const mintPk = new PublicKey(params.mintAddress);

  const [{ pool, config }, mintInfo, sigs, marketSnap] = await Promise.all([
    client.state.getPoolAndConfig(new sdkWeb3.PublicKey(resolvedPoolAddress)),
    conn.getParsedAccountInfo(mintPk, "confirmed").catch(() => null),
    conn
      .getSignaturesForAddress(poolPk, { limit: 20 }, "confirmed")
      .catch(() => []),
    getMarketDataSnapshot().catch(() => null),
  ]);

  const poolState = (pool.poolState ?? pool) as Record<string, unknown>;
  const baseReserveRaw = String(
    (poolState.baseReserve as { toString(): string } | undefined)?.toString() ??
      "0",
  );
  const quoteReserveLamports = String(
    (poolState.quoteReserve as { toString(): string } | undefined)?.toString() ??
      "0",
  );
  const sqrtPrice = String(
    (poolState.sqrtPrice as { toString(): string } | undefined)?.toString() ??
      "0",
  );
  const configAddress =
    (poolState.config as { toBase58(): string } | undefined)?.toBase58() ?? "";
  const baseVault =
    (poolState.baseVault as { toBase58(): string } | undefined)?.toBase58() ??
    "";
  const quoteVault =
    (poolState.quoteVault as { toBase58(): string } | undefined)?.toBase58() ??
    "";
  const isMigrated = Number(poolState.isMigrated ?? 0) !== 0;

  const parsedMint =
    mintInfo?.value?.data &&
    typeof mintInfo.value.data === "object" &&
    "parsed" in mintInfo.value.data
      ? (mintInfo.value.data as {
          parsed?: {
            info?: {
              decimals?: number;
              supply?: string;
              mintAuthority?: string | null;
              freezeAuthority?: string | null;
            };
          };
        }).parsed?.info
      : undefined;

  const decimals = parsedMint?.decimals ?? Number(config.tokenDecimal ?? 9);
  const totalSupplyRaw = parsedMint?.supply ?? "1000000000000000000";
  const mintAuthorityStatus: "revoked" | "active" = parsedMint?.mintAuthority
    ? "active"
    : "revoked";
  const freezeAuthorityStatus: "revoked" | "active" =
    parsedMint?.freezeAuthority ? "active" : "revoked";

  const sqrtNum = Number(sqrtPrice);
  const rawPriceRatio =
    Number.isFinite(sqrtNum) && sqrtNum > 0 ? (sqrtNum / Q64) ** 2 : null;
  // Adjust for decimal difference relative to WSOL (9 decimals)
  const decimalScale = 10 ** (decimals - 9);
  const priceSol =
    rawPriceRatio !== null ? rawPriceRatio * decimalScale : null;

  const solUsd =
    marketSnap?.status === "live" &&
    typeof marketSnap.nativePricesUsd?.SOL === "number" &&
    marketSnap.nativePricesUsd.SOL > 0
      ? marketSnap.nativePricesUsd.SOL
      : null;

  const totalSupplyTokens = Number(BigInt(totalSupplyRaw)) / 10 ** decimals;
  const migrationThresholdLamports = Number(
    (
      config.migrationQuoteThreshold as { toString(): string } | undefined
    )?.toString() ?? "85000000000",
  );
  const migrationQuoteThresholdSol =
    migrationThresholdLamports > 0 ? migrationThresholdLamports / 1e9 : 85;

  let effectivePoolAddress = resolvedPoolAddress;
  let effectiveBaseVault = baseVault;
  let effectiveQuoteVault = quoteVault;
  let effectiveBaseReserveRaw = baseReserveRaw;
  let effectiveQuoteReserveLamports = quoteReserveLamports;
  let effectiveSqrtPrice = sqrtPrice;
  let effectivePriceSol = priceSol;
  let effectiveQuoteReserveSol = Number(quoteReserveLamports) / 1e9;
  let activeVenue: "meteora_dbc" | "meteora_damm_v2" = "meteora_dbc";
  let graduatedPoolAddress: string | null = null;
  let bondingCurveProgressPct = Math.min(
    100,
    Math.max(0, (effectiveQuoteReserveSol / migrationQuoteThresholdSol) * 100),
  );

  if (isMigrated) {
    // Non-blocking cooldown-gated graduation sync for Devnet
    void syncHafnirDbcGraduationsBatch({ network: "solana-devnet" }).catch(
      () => null,
    );
    activeVenue = "meteora_damm_v2";
    bondingCurveProgressPct = 100;

    const dammCtx = await fetchMeteoraDammV2PoolContext({
      tokenMint: params.mintAddress,
      network: "solana-devnet",
    }).catch(() => null);

    if (dammCtx?.ok) {
      graduatedPoolAddress = dammCtx.data.poolAddress;
      effectivePoolAddress = dammCtx.data.poolAddress;
      effectiveBaseVault = dammCtx.data.tokenAVault;
      effectiveQuoteVault = dammCtx.data.tokenBVault;
      effectiveBaseReserveRaw = dammCtx.data.baseReserve.toString();
      effectiveQuoteReserveLamports = dammCtx.data.quoteReserve.toString();
      effectiveSqrtPrice = dammCtx.data.sqrtPrice.toString();
      effectivePriceSol = dammCtx.data.priceSol;
      effectiveQuoteReserveSol = Number(dammCtx.data.quoteReserve) / 1e9;
    } else {
      // Do not display drained DBC reserves as live liquidity when DAMM v2 pool is unavailable
      effectiveBaseReserveRaw = "0";
      effectiveQuoteReserveLamports = "0";
      effectiveQuoteReserveSol = 0;
      effectivePriceSol = null;
    }
  }

  const priceUsd =
    effectivePriceSol !== null && solUsd !== null
      ? effectivePriceSol * solUsd
      : null;
  const marketCapSol =
    effectivePriceSol !== null && Number.isFinite(totalSupplyTokens)
      ? effectivePriceSol * totalSupplyTokens
      : null;
  const marketCapUsd =
    marketCapSol !== null && solUsd !== null ? marketCapSol * solUsd : null;
  const liquiditySol =
    isMigrated && !graduatedPoolAddress ? 0 : effectiveQuoteReserveSol * 2;
  const liquidityUsd =
    isMigrated && !graduatedPoolAddress
      ? null
      : solUsd !== null
        ? liquiditySol * solUsd
        : null;

  const snapshot: DevnetDbcPoolSnapshot = {
    network: "solana-devnet",
    mintAddress: params.mintAddress,
    poolAddress: effectivePoolAddress,
    configAddress,
    baseVault: effectiveBaseVault,
    quoteVault: effectiveQuoteVault,
    decimals,
    totalSupplyRaw,
    totalSupplyFormatted: formatUnits(totalSupplyRaw, decimals),
    mintAuthorityStatus,
    freezeAuthorityStatus,
    baseReserveRaw: effectiveBaseReserveRaw,
    baseReserveFormatted: formatUnits(effectiveBaseReserveRaw, decimals),
    quoteReserveLamports: effectiveQuoteReserveLamports,
    quoteReserveSol: effectiveQuoteReserveSol,
    sqrtPrice: effectiveSqrtPrice,
    priceSol: effectivePriceSol,
    priceUsd,
    marketCapSol,
    marketCapUsd,
    liquiditySol,
    liquidityUsd,
    migrationQuoteThresholdSol,
    bondingCurveProgressPct,
    isMigrated,
    activeVenue,
    graduatedPoolAddress,
    recentSignatures: sigs.map((s) => ({
      signature: s.signature,
      slot: Number(s.slot),
      blockTimeMs: typeof s.blockTime === "number" ? s.blockTime * 1000 : null,
      status: s.err ? "failed" : "confirmed",
    })),
    fetchedAt: now,
  };

  snapshotCache.set(cacheKey, {
    value: snapshot,
    expiresAt: now + DEVNET_SNAPSHOT_TTL_MS,
  });

  return snapshot;
}

export interface DevnetDbcSwapQuote {
  network: "solana-devnet";
  poolAddress: string;
  configAddress: string;
  baseMint: string;
  quoteMint: string;
  direction: "buy" | "sell";
  inputAmountRaw: string;
  outputAmountRaw: string;
  minimumAmountOutRaw: string;
  tradingFeeRaw: string;
  protocolFeeRaw: string;
  referralFeeRaw: string;
  slippageBps: number;
  priceImpactPct: number | null;
}

export async function quoteDevnetDbcSwap(params: {
  mintAddress: string;
  poolAddress?: string | null;
  direction: "buy" | "sell";
  amountInRaw: string;
  slippageBps: number;
}): Promise<DevnetDbcSwapQuote> {
  if (!/^\d+$/.test(params.amountInRaw) || BigInt(params.amountInRaw) <= BigInt(0)) {
    throw new Error("Input amount must be a positive integer in base units.");
  }

  const { client, sdkWeb3, BN } = getDbcSdkBindings();
  let resolvedPoolAddress = params.poolAddress?.trim() || null;
  if (!resolvedPoolAddress) {
    const byMint = await client.state
      .getPoolByBaseMint(new sdkWeb3.PublicKey(params.mintAddress))
      .catch(() => null);
    if (!byMint) {
      throw new Error("Meteora DBC Devnet pool not found for this mint.");
    }
    resolvedPoolAddress = byMint.publicKey.toBase58();
  }

  const { pool, config } = await client.state.getPoolAndConfig(
    new sdkWeb3.PublicKey(resolvedPoolAddress),
  );
  const poolState = (pool.poolState ?? pool) as Record<string, unknown>;
  if (Number(poolState.isMigrated ?? 0) !== 0) {
    throw new Error(
      "This pool has already graduated from the bonding curve to DAMM v2.",
    );
  }

  const configAddress =
    (poolState.config as { toBase58(): string } | undefined)?.toBase58() ?? "";
  const currentSqrtStr = String(
    (poolState.sqrtPrice as { toString(): string } | undefined)?.toString() ??
      "0",
  );

  const q = client.pool.swapQuote({
    virtualPool: pool,
    config,
    swapBaseForQuote: params.direction === "sell",
    amountIn: new BN(params.amountInRaw),
    slippageBps: params.slippageBps,
    hasReferral: false,
    currentPoint: new BN(Math.floor(Date.now() / 1000)),
  });

  const curSqrt = Number(currentSqrtStr);
  const nextSqrt = Number(q.nextSqrtPrice.toString());
  let priceImpactPct: number | null = null;
  if (curSqrt > 0 && nextSqrt > 0) {
    const curPrice = (curSqrt / Q64) ** 2;
    const nextPrice = (nextSqrt / Q64) ** 2;
    priceImpactPct = Math.abs((nextPrice - curPrice) / curPrice) * 100;
  }

  return {
    network: "solana-devnet",
    poolAddress: resolvedPoolAddress,
    configAddress,
    baseMint: params.mintAddress,
    quoteMint: WSOL_MINT_STR,
    direction: params.direction,
    inputAmountRaw: params.amountInRaw,
    outputAmountRaw: q.outputAmount.toString(),
    minimumAmountOutRaw: q.minimumAmountOut.toString(),
    tradingFeeRaw: q.tradingFee.toString(),
    protocolFeeRaw: q.protocolFee.toString(),
    referralFeeRaw: q.referralFee.toString(),
    slippageBps: params.slippageBps,
    priceImpactPct,
  };
}

function createSyncNativeInstruction(account: PublicKey): TransactionInstruction {
  return new TransactionInstruction({
    programId: SPL_TOKEN_PROGRAM_ID,
    keys: [{ pubkey: account, isSigner: false, isWritable: true }],
    data: Buffer.from([17]), // SPL Token SyncNative
  });
}

function createCloseTokenAccountInstruction(params: {
  account: PublicKey;
  destination: PublicKey;
  owner: PublicKey;
}): TransactionInstruction {
  return new TransactionInstruction({
    programId: SPL_TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: params.account, isSigner: false, isWritable: true },
      { pubkey: params.destination, isSigner: false, isWritable: true },
      { pubkey: params.owner, isSigner: true, isWritable: false },
    ],
    data: Buffer.from([9]), // SPL Token CloseAccount
  });
}

export async function buildDevnetDbcSwapTransaction(params: {
  payerAddress: string;
  poolAddress?: string | null;
  baseMintAddress: string;
  direction: "buy" | "sell";
  amountInRaw: string;
  slippageBps: number;
}): Promise<{
  transactionBase64: string;
  blockhash: string;
  lastValidBlockHeight: number;
  quote: DevnetDbcSwapQuote;
}> {
  const quote = await quoteDevnetDbcSwap({
    mintAddress: params.baseMintAddress,
    poolAddress: params.poolAddress,
    direction: params.direction,
    amountInRaw: params.amountInRaw,
    slippageBps: params.slippageBps,
  });

  const payerPk = new PublicKey(params.payerAddress);
  const configPk = new PublicKey(quote.configAddress);
  const baseMintPk = new PublicKey(params.baseMintAddress);
  const amountIn = BigInt(params.amountInRaw);
  const minimumAmountOut = BigInt(quote.minimumAmountOutRaw);

  const wsolAta = await findAssociatedTokenAddress(
    payerPk,
    WSOL_MINT_PK,
    SPL_TOKEN_PROGRAM_ID,
  );
  const baseAta = await findAssociatedTokenAddress(
    payerPk,
    baseMintPk,
    SPL_TOKEN_PROGRAM_ID,
  );

  const tx = new Transaction();

  // Ensure WSOL ATA and Base Token ATA exist idempotently
  tx.add(
    createAssociatedTokenAccountIdempotentInstruction({
      payer: payerPk,
      ata: wsolAta,
      owner: payerPk,
      mint: WSOL_MINT_PK,
      tokenProgramId: SPL_TOKEN_PROGRAM_ID,
    }),
  );
  tx.add(
    createAssociatedTokenAccountIdempotentInstruction({
      payer: payerPk,
      ata: baseAta,
      owner: payerPk,
      mint: baseMintPk,
      tokenProgramId: SPL_TOKEN_PROGRAM_ID,
    }),
  );

  if (params.direction === "buy") {
    // Wrap SOL into WSOL ATA before swapping WSOL -> Base Token
    if (amountIn > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error("SOL amount exceeds supported transfer precision.");
    }
    tx.add(
      SystemProgram.transfer({
        fromPubkey: payerPk,
        toPubkey: wsolAta,
        lamports: Number(amountIn),
      }),
    );
    tx.add(createSyncNativeInstruction(wsolAta));
  }

  tx.add(
    await createMeteoraDbcSwapInstruction({
      config: configPk,
      baseMint: baseMintPk,
      quoteMint: WSOL_MINT_PK,
      inputMint: params.direction === "buy" ? WSOL_MINT_PK : baseMintPk,
      outputMint: params.direction === "buy" ? baseMintPk : WSOL_MINT_PK,
      payer: payerPk,
      amountIn,
      minimumAmountOut,
    }),
  );

  // Unwrap WSOL ATA back to native SOL after swap (both buy dust/unused or sell proceeds)
  tx.add(
    createCloseTokenAccountInstruction({
      account: wsolAta,
      destination: payerPk,
      owner: payerPk,
    }),
  );

  const conn = getSolanaDevnetConnection();
  const { blockhash, lastValidBlockHeight } =
    await conn.getLatestBlockhash("confirmed");
  tx.feePayer = payerPk;
  tx.recentBlockhash = blockhash;

  const serialized = await tx.serialize({
    requireAllSignatures: false,
    verifySignatures: false,
  });

  return {
    transactionBase64: Buffer.from(serialized).toString("base64"),
    blockhash,
    lastValidBlockHeight: Number(lastValidBlockHeight),
    quote,
  };
}

export async function listDevnetLaunchedTokens() {
  const db = getDb();
  const rows = await db
    .select()
    .from(nativeTokenLaunch)
    .where(
      and(
        eq(nativeTokenLaunch.network, "solana-devnet"),
        eq(nativeTokenLaunch.launchPlatform, "hafnir"),
        inArray(nativeTokenLaunch.launchStatus, ["confirmed", "graduated"]),
      ),
    )
    .orderBy(desc(nativeTokenLaunch.confirmedAt), desc(nativeTokenLaunch.createdAt))
    .limit(50);

  return rows.map((row) => ({
    launchId: row.id,
    network: "solana-devnet" as const,
    tokenMintAddress: row.tokenMintAddress,
    tokenName: row.tokenName,
    tokenSymbol: row.tokenSymbol,
    decimals: row.decimals,
    imageUrl: row.imageUrl?.startsWith("data:image/")
      ? row.metadataUri.replace("/metadata/", "/image/")
      : (row.imageUrl ?? null),
    poolAddress: row.poolAddress ?? null,
    graduated: row.graduated,
    graduatedPoolAddress: row.graduatedPoolAddress ?? null,
    initialSupply: row.initialSupply,
    creatorWallet: row.creatorWallet,
    launchProvider: row.launchProvider,
    txSignature: row.txSignature ?? null,
    confirmedAt: row.confirmedAt ? row.confirmedAt.toISOString() : null,
  }));
}
