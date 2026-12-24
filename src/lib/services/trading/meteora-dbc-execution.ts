import { createRequire } from "node:module";
import path from "node:path";
import {
  type Blockhash,
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { eq } from "drizzle-orm";
import { requireTradingCapability } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import { solanaTradeExecution } from "@/lib/db/schema";
import { syncHafnirDbcGraduationsBatch, getMeteoraDbcConfigPubkey } from "@/lib/services/launchpad/launch-service";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMeteoraDbcSwapInstruction,
  createSyncNativeInstruction,
  findAssociatedTokenAddress,
  METEORA_DBC_PROGRAM_ID,
  SPL_TOKEN_PROGRAM_ID,
} from "@/lib/services/launchpad/solana-instructions";
import { requireOwnedWallet } from "@/lib/wallet/service";
import {
  getSolanaTradingRpcUrl,
  isSolanaTradingEnabled,
  resolveHafnirFeeConfig,
} from "./config";
import { computeMessageSha256 } from "./jupiter-execution";
import {
  HAFNIR_TRENCHES_FEE_BPS,
  PRIORITY_LAMPORTS,
  type PreparedSolanaTradeResult,
  type PrepareTradeRequest,
  type SolanaTradeQuoteResult,
  type TradeQuoteRequest,
  WSOL_MINT,
} from "./types";

const WSOL_MINT_PK = new PublicKey(WSOL_MINT);
const Q64 = 2 ** 64;
const BASE_TX_FEE_LAMPORTS = 5_000;
const ATA_RENT_BUFFER_LAMPORTS = BigInt(2_200_000);
const WSOL_ATA_RENT_LAMPORTS = BigInt(2_039_280);
const COMPUTE_UNIT_LIMIT = 250_000;
const HAFNIR_DBC_TOTAL_FEE_BPS = 125;
const HAFNIR_DBC_PARTNER_FEE_BPS = 100;
const HAFNIR_DBC_METEORA_FEE_BPS = 25;

interface DbcSdkClient {
  state: {
    getPoolAndConfig: (poolPk: unknown) => Promise<{
      pool: { poolState?: Record<string, unknown> } & Record<string, unknown>;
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
}

export interface DbcSdkBindings {
  client: DbcSdkClient;
  sdkWeb3: {
    Connection: new (url: string, commitment: string) => unknown;
    PublicKey: new (val: string) => { toBase58(): string };
  };
  BN: new (val: string | number) => unknown;
}

let testSdkBindingsOverride: DbcSdkBindings | null = null;

export function setDbcSdkBindingsForTests(
  override: DbcSdkBindings | null,
): void {
  testSdkBindingsOverride = override;
}

function getMainnetDbcSdkBindings(rpcUrl = getSolanaTradingRpcUrl()): DbcSdkBindings {
  if (testSdkBindingsOverride) {
    return testSdkBindingsOverride;
  }
  // Anchor createRequire to package.json so Next.js/Turbopack never passes a virtual module ID.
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
    ) => DbcSdkClient;
  };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const sdkWeb3 = req("@solana/web3.js") as {
    Connection: new (url: string, commitment: string) => unknown;
    PublicKey: new (val: string) => { toBase58(): string };
  };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const BN = req("bn.js") as new (val: string | number) => unknown;

  const client = new dbc.DynamicBondingCurveClient(
    new sdkWeb3.Connection(rpcUrl, "confirmed"),
    "confirmed",
  );

  return { client, sdkWeb3, BN };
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

export interface MeteoraDbcPoolContext {
  poolAddress: string;
  configAddress: string;
  baseMint: string;
  quoteMint: string;
  sqrtPrice: string;
  isMigrated: boolean;
  pool: Record<string, unknown>;
  config: Record<string, unknown>;
}

/**
 * Fetches and validates the on-chain Meteora DBC virtual pool & config for a
 * HAFNIR Solana Mainnet bonding-curve token. Fails closed if the pool is missing,
 * uses an unsupported quote mint, or has already graduated.
 */
export async function fetchMeteoraDbcPoolContext(
  tokenMint: string,
  rpcUrl?: string,
  network: "solana" | "solana-devnet" = "solana",
): Promise<
  { ok: true; data: MeteoraDbcPoolContext } | { ok: false; error: string }
> {
  const resolvedRpcUrl = rpcUrl ?? getSolanaTradingRpcUrl(network);
  const { client, sdkWeb3 } = getMainnetDbcSdkBindings(resolvedRpcUrl);
  const networkLabel = network === "solana-devnet" ? "Solana Devnet" : "Solana Mainnet";

  let poolAddress: string | null = null;
  try {
    const byMint = await client.state.getPoolByBaseMint(
      new sdkWeb3.PublicKey(tokenMint),
    );
    poolAddress = byMint?.publicKey.toBase58() ?? null;
  } catch {
    return {
      ok: false,
      error: `Failed to query Meteora DBC pool from ${networkLabel} RPC.`,
    };
  }

  if (!poolAddress) {
    return {
      ok: false,
      error: "Meteora DBC bonding-curve pool not found on-chain for this token.",
    };
  }

  try {
    const { pool, config } = await client.state.getPoolAndConfig(
      new sdkWeb3.PublicKey(poolAddress),
    );
    const poolState = (pool.poolState ?? pool) as Record<string, unknown>;
    const isMigrated = Number(poolState.isMigrated ?? 0) !== 0;

    if (isMigrated) {
      if (network === "solana") {
        void syncHafnirDbcGraduationsBatch().catch(() => null);
      }
      return {
        ok: false,
        error:
          network === "solana-devnet"
            ? "This Devnet pool has already graduated from the bonding curve to DAMM v2."
            : "Token has already graduated from the Meteora DBC bonding curve; trade via Jupiter.",
      };
    }

    const configAddress =
      (poolState.config as { toBase58(): string } | undefined)?.toBase58() ??
      "";
    const quoteMint =
      (config.quoteMint as { toBase58(): string } | undefined)?.toBase58() ??
      WSOL_MINT;
    if (!configAddress) {
      return {
        ok: false,
        error: "Meteora DBC pool config address is missing on-chain.",
      };
    }
    if (network === "solana-devnet") {
      const expectedDevnetConfig = getMeteoraDbcConfigPubkey("devnet");
      if (
        expectedDevnetConfig &&
        configAddress !== expectedDevnetConfig.toBase58()
      ) {
        return {
          ok: false,
          error: `Pool config (${configAddress}) does not match configured HAFNIR Devnet PoolConfig (${expectedDevnetConfig.toBase58()}).`,
        };
      }
    }
    if (quoteMint !== WSOL_MINT) {
      return {
        ok: false,
        error: `Unsupported Meteora DBC quote mint (${quoteMint}). Only WSOL pools are supported.`,
      };
    }

    const sqrtPrice = String(
      (poolState.sqrtPrice as { toString(): string } | undefined)?.toString() ??
        "0",
    );

    return {
      ok: true,
      data: {
        poolAddress,
        configAddress,
        baseMint: tokenMint,
        quoteMint,
        sqrtPrice,
        isMigrated,
        pool,
        config,
      },
    };
  } catch {
    return {
      ok: false,
      error: `Failed to load Meteora DBC pool state from ${networkLabel} RPC.`,
    };
  }
}

function computePriceImpactPct(
  currentSqrtStr: string,
  nextSqrtStr: string,
): number | null {
  const curSqrt = Number(currentSqrtStr);
  const nextSqrt = Number(nextSqrtStr);
  if (
    !Number.isFinite(curSqrt) ||
    !Number.isFinite(nextSqrt) ||
    curSqrt <= 0 ||
    nextSqrt <= 0
  ) {
    return null;
  }
  const curPrice = (curSqrt / Q64) ** 2;
  const nextPrice = (nextSqrt / Q64) ** 2;
  if (curPrice <= 0) return null;
  return Math.round(Math.abs((nextPrice - curPrice) / curPrice) * 10_000) / 100;
}

/**
 * Computes a live Mainnet Meteora DBC buy/sell quote from on-chain pool reserves,
 * accounting for HAFNIR's 1% Trenches platform fee (100 bps).
 */
export async function fetchMeteoraDbcTradeQuote(
  input: TradeQuoteRequest,
): Promise<
  { ok: true; data: SolanaTradeQuoteResult } | { ok: false; error: string }
> {
  let tokenPubkey: PublicKey;
  try {
    tokenPubkey = new PublicKey(input.tokenMint.trim());
  } catch {
    return { ok: false, error: "Invalid Solana token mint address." };
  }

  const network = input.network ?? "solana";
  const tokenMint = tokenPubkey.toBase58();
  const rpcUrl = getSolanaTradingRpcUrl(network);
  const ctxRes = await fetchMeteoraDbcPoolContext(tokenMint, rpcUrl, network);
  if (!ctxRes.ok) return ctxRes;

  const ctx = ctxRes.data;
  const { client, BN } = getMainnetDbcSdkBindings(rpcUrl);
  const amountBig = BigInt(input.amountBaseUnits);
  const currentPoint = Math.floor(Date.now() / 1000);

  if (input.direction === "buy") {
    // Pass 100% of user's intended SOL input to Meteora DBC swapQuote (single 1.25% DBC fee: 1.00% HAFNIR / 0.25% Meteora)
    let q: ReturnType<DbcSdkClient["pool"]["swapQuote"]>;
    try {
      q = client.pool.swapQuote({
        virtualPool: ctx.pool,
        config: ctx.config,
        swapBaseForQuote: false,
        amountIn: new BN(amountBig.toString()),
        slippageBps: input.slippageBps,
        hasReferral: false,
        currentPoint: new BN(currentPoint),
      });
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Failed to compute Meteora DBC buy quote.",
      };
    }

    const outAmount = BigInt(q.outputAmount.toString());
    const minOutAmount = BigInt(q.minimumAmountOut.toString());
    if (outAmount <= BigInt(0)) {
      return {
        ok: false,
        error: "Meteora DBC buy quote returned zero output tokens.",
      };
    }

    const dbcTradingFeeRaw = q.tradingFee.toString();
    const dbcProtocolFeeRaw = q.protocolFee.toString();

    return {
      ok: true,
      data: {
        network,
        venue: "meteora_dbc",
        direction: "buy",
        tokenMint,
        inputMint: WSOL_MINT,
        outputMint: tokenMint,
        inputAmount: amountBig.toString(),
        outputAmount: outAmount.toString(),
        minOutputAmount: minOutAmount.toString(),
        grossSolAmount: amountBig.toString(),
        slippageBps: input.slippageBps,
        priceImpactPct: computePriceImpactPct(
          ctx.sqrtPrice,
          q.nextSqrtPrice.toString(),
        ),
        hafnirFeeBps: HAFNIR_DBC_PARTNER_FEE_BPS,
        hafnirFeeAmount: dbcTradingFeeRaw,
        feeAsset: "SOL",
        feeMint: WSOL_MINT,
        swapMode: "ExactIn",
        estimatedNetworkFeeLamports:
          BASE_TX_FEE_LAMPORTS + PRIORITY_LAMPORTS.fast,
        routeLabels: ["Meteora Dynamic Bonding Curve"],
        dbcTotalFeeBps: HAFNIR_DBC_TOTAL_FEE_BPS,
        dbcHafnirFeeBps: HAFNIR_DBC_PARTNER_FEE_BPS,
        dbcMeteoraFeeBps: HAFNIR_DBC_METEORA_FEE_BPS,
        additionalPlatformFeeBps: 0,
        dbcTradingFeeRaw,
        dbcProtocolFeeRaw,
        poolAddress: ctx.poolAddress,
        configAddress: ctx.configAddress,
        rawQuote: null,
        quotedAt: Date.now(),
      },
    };
  }

  // Sell: Token -> WSOL (single 1.25% DBC fee applied by Meteora DBC: 1.00% HAFNIR / 0.25% Meteora)
  let q: ReturnType<DbcSdkClient["pool"]["swapQuote"]>;
  try {
    q = client.pool.swapQuote({
      virtualPool: ctx.pool,
      config: ctx.config,
      swapBaseForQuote: true,
      amountIn: new BN(amountBig.toString()),
      slippageBps: input.slippageBps,
      hasReferral: false,
      currentPoint: new BN(currentPoint),
    });
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : "Failed to compute Meteora DBC sell quote.",
    };
  }

  const netSolOut = BigInt(q.outputAmount.toString());
  const minNetSolOut = BigInt(q.minimumAmountOut.toString());
  if (netSolOut <= BigInt(0)) {
    return {
      ok: false,
      error: "Sell amount produces zero SOL output on the Meteora DBC curve.",
    };
  }

  const dbcTradingFeeRaw = q.tradingFee.toString();
  const dbcProtocolFeeRaw = q.protocolFee.toString();
  const grossSolBeforeDbcFee =
    netSolOut + BigInt(dbcTradingFeeRaw) + BigInt(dbcProtocolFeeRaw);

  return {
    ok: true,
    data: {
      network,
      venue: "meteora_dbc",
      direction: "sell",
      tokenMint,
      inputMint: tokenMint,
      outputMint: WSOL_MINT,
      inputAmount: amountBig.toString(),
      outputAmount: netSolOut.toString(),
      minOutputAmount: minNetSolOut.toString(),
      grossSolAmount: grossSolBeforeDbcFee.toString(),
      slippageBps: input.slippageBps,
      priceImpactPct: computePriceImpactPct(
        ctx.sqrtPrice,
        q.nextSqrtPrice.toString(),
      ),
      hafnirFeeBps: HAFNIR_DBC_PARTNER_FEE_BPS,
      hafnirFeeAmount: dbcTradingFeeRaw,
      feeAsset: "SOL",
      feeMint: WSOL_MINT,
      swapMode: "ExactIn",
      estimatedNetworkFeeLamports:
        BASE_TX_FEE_LAMPORTS + PRIORITY_LAMPORTS.fast,
      routeLabels: ["Meteora Dynamic Bonding Curve"],
      dbcTotalFeeBps: HAFNIR_DBC_TOTAL_FEE_BPS,
      dbcHafnirFeeBps: HAFNIR_DBC_PARTNER_FEE_BPS,
      dbcMeteoraFeeBps: HAFNIR_DBC_METEORA_FEE_BPS,
      additionalPlatformFeeBps: 0,
      dbcTradingFeeRaw,
      dbcProtocolFeeRaw,
      poolAddress: ctx.poolAddress,
      configAddress: ctx.configAddress,
      rawQuote: null,
      quotedAt: Date.now(),
    },
  };
}

/**
 * Prepares, simulates, and persists a non-custodial Solana Mainnet Meteora DBC
 * bonding-curve swap transaction in `solanaTradeExecution`.
 */
export async function prepareMeteoraDbcTrade(
  userId: string,
  input: PrepareTradeRequest,
): Promise<
  { ok: true; data: PreparedSolanaTradeResult } | { ok: false; error: string }
> {
  const network = input.network ?? "solana";
  const isDevnet = network === "solana-devnet";

  if (!isSolanaTradingEnabled(network)) {
    return {
      ok: false,
      error: isDevnet
        ? "Solana Devnet trading is disabled (SOLANA_DEVNET_TRADING_ENABLED=false)."
        : "Live Solana trading is disabled (SOLANA_TRADING_ENABLED is not enabled).",
    };
  }

  let userWalletPubkey: PublicKey;
  let tokenPubkey: PublicKey;
  try {
    userWalletPubkey = new PublicKey(input.userWallet.trim());
    tokenPubkey = new PublicKey(input.tokenMint.trim());
  } catch {
    return { ok: false, error: "Invalid Solana address." };
  }

  const userWallet = userWalletPubkey.toBase58();
  const tokenMint = tokenPubkey.toBase58();
  const db = getDb();

  const authz = await requireTradingCapability(userId);
  if (!authz.ok) return { ok: false, error: authz.error };

  const ownedWallet = await requireOwnedWallet({
    userId,
    chainFamily: "solana",
    address: userWallet,
  });
  if (!ownedWallet.ok) return { ok: false, error: ownedWallet.error };

  const feeCfg = await resolveHafnirFeeConfig(undefined, network);
  if (!feeCfg.ok) return { ok: false, error: feeCfg.error };

  const scopedIdempotencyKey = isDevnet
    ? `${userId}:${network}:${userWallet}:${input.idempotencyKey}`
    : input.idempotencyKey;

  const existingByKey = await db.query.solanaTradeExecution.findFirst({
    where: eq(solanaTradeExecution.idempotencyKey, scopedIdempotencyKey),
  });
  if (existingByKey) {
    return {
      ok: false,
      error: `Duplicate trade submission blocked (idempotency key already used with status: ${existingByKey.executionStatus}).`,
    };
  }

  const rpcUrl = getSolanaTradingRpcUrl(network);
  const connection = new Connection(rpcUrl, "confirmed");
  const ctxRes = await fetchMeteoraDbcPoolContext(tokenMint, rpcUrl, network);
  if (!ctxRes.ok) return ctxRes;
  const ctx = ctxRes.data;

  const quoteRes = await fetchMeteoraDbcTradeQuote({
    network,
    tokenMint,
    direction: input.direction,
    amountBaseUnits: input.amountBaseUnits,
    slippageBps: input.slippageBps,
  });
  if (!quoteRes.ok) return quoteRes;
  const quote = quoteRes.data;

  const amountBig = BigInt(input.amountBaseUnits);
  const priorityLamports = PRIORITY_LAMPORTS[input.priority];
  const configPubkey = new PublicKey(ctx.configAddress);

  const wsolAta = await findAssociatedTokenAddress(
    userWalletPubkey,
    WSOL_MINT_PK,
    SPL_TOKEN_PROGRAM_ID,
  );
  const baseAta = await findAssociatedTokenAddress(
    userWalletPubkey,
    tokenPubkey,
    SPL_TOKEN_PROGRAM_ID,
  );

  let solBalanceLamports: bigint;
  let wsolAtaExists = true;
  try {
    const [userBal, wsolAtaInfo] = await Promise.all([
      connection.getBalance(userWalletPubkey),
      input.direction === "sell"
        ? connection.getAccountInfo(wsolAta, "confirmed")
        : Promise.resolve(null),
    ]);
    solBalanceLamports = BigInt(userBal);
    if (input.direction === "sell") {
      wsolAtaExists = wsolAtaInfo !== null;
    }
  } catch {
    return {
      ok: false,
      error: "Failed to verify wallet SOL balance on-chain.",
    };
  }

  const instructions: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_UNIT_LIMIT }),
    ComputeBudgetProgram.setComputeUnitPrice({
      microLamports: Math.max(
        1,
        Math.floor((priorityLamports * 1_000_000) / COMPUTE_UNIT_LIMIT),
      ),
    }),
    createAssociatedTokenAccountIdempotentInstruction({
      payer: userWalletPubkey,
      ata: wsolAta,
      owner: userWalletPubkey,
      mint: WSOL_MINT_PK,
      tokenProgramId: SPL_TOKEN_PROGRAM_ID,
    }),
    createAssociatedTokenAccountIdempotentInstruction({
      payer: userWalletPubkey,
      ata: baseAta,
      owner: userWalletPubkey,
      mint: tokenPubkey,
      tokenProgramId: SPL_TOKEN_PROGRAM_ID,
    }),
  ];

  if (input.direction === "buy") {
    const requiredLamports =
      amountBig + BigInt(priorityLamports) + ATA_RENT_BUFFER_LAMPORTS;
    if (solBalanceLamports < requiredLamports) {
      return {
        ok: false,
        error: `Insufficient SOL balance (need ${(Number(requiredLamports) / 1e9).toFixed(4)} SOL incl. fees & rent).`,
      };
    }

    if (amountBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      return {
        ok: false,
        error: "SOL amount exceeds supported transfer precision.",
      };
    }

    // Meteora DBC collects the single 1.25% pool fee (1.00% HAFNIR / 0.25% Meteora) on-chain; no extra transfer
    instructions.push(
      SystemProgram.transfer({
        fromPubkey: userWalletPubkey,
        toPubkey: wsolAta,
        lamports: Number(amountBig),
      }),
      createSyncNativeInstruction(wsolAta),
      await createMeteoraDbcSwapInstruction({
        config: configPubkey,
        baseMint: tokenPubkey,
        quoteMint: WSOL_MINT_PK,
        inputMint: WSOL_MINT_PK,
        outputMint: tokenPubkey,
        payer: userWalletPubkey,
        amountIn: amountBig,
        minimumAmountOut: BigInt(quote.minOutputAmount),
      }),
      createCloseTokenAccountInstruction({
        account: wsolAta,
        destination: userWalletPubkey,
        owner: userWalletPubkey,
      }),
    );
  } else {
    let userTokenBal = BigInt(0);
    try {
      const tokenAccInfo = await connection.getTokenAccountBalance(baseAta);
      userTokenBal = BigInt(tokenAccInfo.value.amount);
    } catch {
      return {
        ok: false,
        error: "Wallet does not hold a token account for this Meteora DBC token.",
      };
    }

    if (userTokenBal < amountBig) {
      return {
        ok: false,
        error: "Insufficient token balance for this Meteora DBC sell.",
      };
    }

    const requiredSellLamports =
      BigInt(BASE_TX_FEE_LAMPORTS + priorityLamports) +
      (wsolAtaExists ? BigInt(0) : WSOL_ATA_RENT_LAMPORTS);

    if (solBalanceLamports < requiredSellLamports) {
      return {
        ok: false,
        error: wsolAtaExists
          ? "Insufficient SOL balance for network transaction fees."
          : `Insufficient SOL balance for temporary WSOL account rent and network fees (need ${(Number(requiredSellLamports) / 1e9).toFixed(4)} SOL; rent is refunded when WSOL closes).`,
      };
    }

    instructions.push(
      await createMeteoraDbcSwapInstruction({
        config: configPubkey,
        baseMint: tokenPubkey,
        quoteMint: WSOL_MINT_PK,
        inputMint: tokenPubkey,
        outputMint: WSOL_MINT_PK,
        payer: userWalletPubkey,
        amountIn: amountBig,
        minimumAmountOut: BigInt(quote.minOutputAmount),
      }),
      createCloseTokenAccountInstruction({
        account: wsolAta,
        destination: userWalletPubkey,
        owner: userWalletPubkey,
      }),
    );
  }

  let latestBlockhash: { blockhash: Blockhash; lastValidBlockHeight: bigint };
  try {
    latestBlockhash = await connection.getLatestBlockhash("confirmed");
  } catch {
    return {
      ok: false,
      error: "Failed to fetch recent blockhash from Solana RPC.",
    };
  }

  const messageV0 = new TransactionMessage({
    payerKey: userWalletPubkey,
    recentBlockhash: latestBlockhash.blockhash,
    instructions,
  }).compileToV0Message();

  const tx = new VersionedTransaction(messageV0);
  const rawTxBytes = tx.serialize();
  const serializedTransaction = Buffer.from(rawTxBytes).toString("base64");
  const preparedMessageHash = computeMessageSha256(tx.message.serialize());

  try {
    const sim = await connection.simulateTransaction(tx, {
      sigVerify: false,
      replaceRecentBlockhash: true,
    });
    if (sim.value.err) {
      return {
        ok: false,
        error: `Meteora DBC transaction simulation failed: ${JSON.stringify(sim.value.err)}`,
      };
    }
  } catch {
    return {
      ok: false,
      error: "Failed to simulate Meteora DBC bonding-curve transaction.",
    };
  }

  const tradeId = `tr_${crypto.randomUUID()}`;
  const cleanQuote: Omit<SolanaTradeQuoteResult, "rawQuote"> = {
    network: quote.network,
    venue: "meteora_dbc",
    direction: quote.direction,
    tokenMint: quote.tokenMint,
    inputMint: quote.inputMint,
    outputMint: quote.outputMint,
    inputAmount: quote.inputAmount,
    outputAmount: quote.outputAmount,
    minOutputAmount: quote.minOutputAmount,
    grossSolAmount: quote.grossSolAmount,
    slippageBps: quote.slippageBps,
    priceImpactPct: quote.priceImpactPct,
    hafnirFeeBps: quote.hafnirFeeBps,
    hafnirFeeAmount: quote.hafnirFeeAmount,
    feeAsset: quote.feeAsset,
    feeMint: quote.feeMint,
    swapMode: quote.swapMode,
    estimatedNetworkFeeLamports: BASE_TX_FEE_LAMPORTS + priorityLamports,
    routeLabels: quote.routeLabels,
    dbcTotalFeeBps: quote.dbcTotalFeeBps,
    dbcHafnirFeeBps: quote.dbcHafnirFeeBps,
    dbcMeteoraFeeBps: quote.dbcMeteoraFeeBps,
    additionalPlatformFeeBps: quote.additionalPlatformFeeBps,
    dbcTradingFeeRaw: quote.dbcTradingFeeRaw,
    dbcProtocolFeeRaw: quote.dbcProtocolFeeRaw,
    poolAddress: quote.poolAddress,
    configAddress: quote.configAddress,
    quotedAt: quote.quotedAt,
  };

  try {
    await db.insert(solanaTradeExecution).values({
      id: tradeId,
      userId,
      idempotencyKey: scopedIdempotencyKey,
      network,
      productCategory: "trench",
      venue: "meteora_dbc",
      userWallet,
      tokenMint,
      direction: input.direction,
      inputMint: cleanQuote.inputMint,
      outputMint: cleanQuote.outputMint,
      inputAmount: cleanQuote.inputAmount,
      outputAmount: cleanQuote.outputAmount,
      grossSolAmount: cleanQuote.grossSolAmount,
      hafnirFeeBps: cleanQuote.hafnirFeeBps,
      hafnirFeeAmount: cleanQuote.hafnirFeeAmount,
      feeAsset: "SOL",
      feeRecipient: feeCfg.data.feeRecipient,
      feeAccount: feeCfg.data.feeRecipient,
      swapMode: "ExactIn",
      feeMint: WSOL_MINT,
      preparedMessageHash,
      slippageBps: input.slippageBps,
      priceImpactPct: String(cleanQuote.priceImpactPct ?? 0),
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
    });
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === "23505") {
      return {
        ok: false,
        error:
          "Duplicate trade submission blocked (idempotency key already used).",
      };
    }
    return {
      ok: false,
      error: "Failed to persist prepared trade execution.",
    };
  }

  void METEORA_DBC_PROGRAM_ID;

  return {
    ok: true,
    data: {
      tradeId,
      network,
      direction: input.direction,
      tokenMint,
      userWallet,
      serializedTransaction,
      preparedMessageHash,
      blockhash: latestBlockhash.blockhash,
      lastValidBlockHeight: Number(latestBlockhash.lastValidBlockHeight),
      feeRecipient: feeCfg.data.feeRecipient,
      feeAccount: feeCfg.data.feeRecipient,
      quote: cleanQuote,
    },
  };
}
