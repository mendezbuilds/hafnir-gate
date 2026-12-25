import {
  type Connection,
  type Keypair,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  resolveDbcFeeClaimerForCluster,
  resolveDbcLeftoverReceiverForCluster,
} from "./dbc-revenue";
import {
  getSolanaLaunchRpcUrl,
  verifyMeteoraDbcConfigOnChain,
} from "./launch-service";
import {
  createMeteoraDbcConfigInstruction,
  HAFNIR_DBC_CREATOR_LOCKED_LP_PCT,
  HAFNIR_DBC_CURVE_SUPPLY_PCT,
  HAFNIR_DBC_FIXED_TOTAL_SUPPLY,
  HAFNIR_DBC_LEGACY_MAINNET_100BPS_CONFIG,
  HAFNIR_DBC_MAINNET_CURVE_PARAMS,
  HAFNIR_DBC_MAINNET_GROSS_FEE_BPS,
  HAFNIR_DBC_MIGRATION_SUPPLY_PCT,
  HAFNIR_DBC_PARTNER_LOCKED_LP_PCT,
  HAFNIR_DBC_TOKEN_DECIMAL,
  METEORA_DBC_POOL_CONFIG_SIZE,
} from "./meteora-dbc-config";
import { METEORA_DBC_PROGRAM_ID } from "./solana-instructions";
import { SOLANA_WSOL_MINT } from "./types";

export const SOLANA_MAINNET_GENESIS_HASH =
  "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const ESTIMATED_CONFIG_INIT_TX_FEE_LAMPORTS = BigInt(10_000);

export interface MainnetDbcInitPrepared {
  cluster: "mainnet-beta";
  programId: string;
  configAddress: string;
  payerAddress: string;
  feeClaimer: string;
  leftoverReceiver: string;
  quoteMint: string;
  rentLamports: string;
  estimatedTxFeeLamports: string;
  requiredLamports: string;
  payerBalanceLamports: string;
  parameters: {
    fixedTotalSupply: number;
    decimals: number;
    tokenType: "SPL";
    curveSupplyPct: number;
    migrationSupplyPct: number;
    migrationTargetSol: number;
    migrationOption: "DAMM v2";
    partnerLockedLpPct: number;
    creatorLockedLpPct: number;
    grossFeeBps: number;
    creatorTradingFeePct: number;
  };
  instruction: TransactionInstruction;
  transaction: VersionedTransaction;
  blockhash: string;
  lastValidBlockHeight: number;
  simulation: {
    ok: boolean;
    error: string | null;
  };
}

export function validateMainnetRpcUrl(rpcUrl: string): {
  ok: true;
  rpcUrl: string;
} | { ok: false; error: string } {
  const trimmed = rpcUrl.trim();
  if (!trimmed) {
    return { ok: false, error: "Mainnet RPC URL is empty." };
  }
  if (/devnet|testnet/i.test(trimmed)) {
    return {
      ok: false,
      error: "Refusing to run Mainnet DBC initializer against a Devnet/Testnet RPC URL.",
    };
  }
  return { ok: true, rpcUrl: trimmed };
}

export async function assertMainnetGenesis(
  connection: Connection,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const genesis = await connection.getGenesisHash();
    if (genesis !== SOLANA_MAINNET_GENESIS_HASH) {
      return {
        ok: false,
        error: `Connected RPC genesis hash (${genesis}) is not Solana Mainnet-Beta (${SOLANA_MAINNET_GENESIS_HASH}).`,
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: `Failed to verify Solana Mainnet-Beta genesis hash: ${
        err instanceof Error ? err.message : "RPC error"
      }`,
    };
  }
}

export function resolveMainnetDbcInitRecipients(
  quoteMintAddress = SOLANA_WSOL_MINT,
):
  | {
      ok: true;
      feeClaimer: string;
      leftoverReceiver: string;
      quoteMint: string;
    }
  | { ok: false; error: string } {
  if (quoteMintAddress.trim() !== SOLANA_WSOL_MINT) {
    return {
      ok: false,
      error: `Unsupported quote mint (${quoteMintAddress}). HAFNIR Mainnet DBC requires WSOL (${SOLANA_WSOL_MINT}).`,
    };
  }

  const feeClaimerRes = resolveDbcFeeClaimerForCluster("mainnet-beta");
  if (!feeClaimerRes.ok) {
    return feeClaimerRes;
  }

  const leftoverRes = resolveDbcLeftoverReceiverForCluster("mainnet-beta");
  if (!leftoverRes.ok) {
    return leftoverRes;
  }

  return {
    ok: true,
    feeClaimer: feeClaimerRes.address,
    leftoverReceiver: leftoverRes.address,
    quoteMint: SOLANA_WSOL_MINT,
  };
}

/**
 * Prepares and simulates (without signing or broadcasting) a Solana Mainnet
 * Meteora DBC PoolConfig initialization transaction using HAFNIR's approved
 * 1B fixed-supply parameters and cluster-isolated Mainnet recipients.
 */
export async function prepareMainnetDbcConfigInit(params: {
  connection: Connection;
  rpcUrl?: string;
  payerPubkey: PublicKey;
  configPubkey: PublicKey;
  quoteMintAddress?: string;
}): Promise<
  { ok: true; data: MainnetDbcInitPrepared } | { ok: false; error: string }
> {
  const rpcCheck = validateMainnetRpcUrl(
    params.rpcUrl ?? getSolanaLaunchRpcUrl("mainnet-beta"),
  );
  if (!rpcCheck.ok) {
    return rpcCheck;
  }

  const genesisCheck = await assertMainnetGenesis(params.connection);
  if (!genesisCheck.ok) {
    return genesisCheck;
  }

  const recipients = resolveMainnetDbcInitRecipients(params.quoteMintAddress);
  if (!recipients.ok) {
    return recipients;
  }

  if (params.configPubkey.toBase58() === HAFNIR_DBC_LEGACY_MAINNET_100BPS_CONFIG) {
    return {
      ok: false,
      error: `PoolConfig ${HAFNIR_DBC_LEGACY_MAINNET_100BPS_CONFIG} is the legacy 100 bps Mainnet configuration. Provide a new persistent 125 bps PoolConfig keypair.`,
    };
  }

  const existingConfig = await params.connection
    .getAccountInfo(params.configPubkey, "confirmed")
    .catch(() => null);
  if (existingConfig !== null) {
    return {
      ok: false,
      error: `PoolConfig account ${params.configPubkey.toBase58()} is already initialized on-chain. Refusing to recreate.`,
    };
  }

  const [rentRaw, payerBalRaw, latestBh] = await Promise.all([
    params.connection.getMinimumBalanceForRentExemption(
      METEORA_DBC_POOL_CONFIG_SIZE,
    ),
    params.connection.getBalance(params.payerPubkey, "confirmed"),
    params.connection.getLatestBlockhash("confirmed"),
  ]);

  const rentLamports = BigInt(rentRaw);
  const payerBalanceLamports = BigInt(payerBalRaw);
  const requiredLamports = rentLamports + ESTIMATED_CONFIG_INIT_TX_FEE_LAMPORTS;

  if (payerBalanceLamports < requiredLamports) {
    return {
      ok: false,
      error: `Insufficient payer SOL balance on Mainnet: have ${(
        Number(payerBalanceLamports) / 1e9
      ).toFixed(6)} SOL, need at least ${(Number(requiredLamports) / 1e9).toFixed(
        6,
      )} SOL (rent + tx fee).`,
    };
  }

  const instruction = await createMeteoraDbcConfigInstruction({
    config: params.configPubkey,
    payer: params.payerPubkey,
    feeClaimer: new PublicKey(recipients.feeClaimer),
    leftoverReceiver: new PublicKey(recipients.leftoverReceiver),
    quoteMint: new PublicKey(recipients.quoteMint),
    cluster: "mainnet-beta",
  });

  const messageV0 = new TransactionMessage({
    payerKey: params.payerPubkey,
    recentBlockhash: latestBh.blockhash,
    instructions: [instruction],
  }).compileToV0Message();

  const transaction = new VersionedTransaction(messageV0);

  let simulationOk = false;
  let simulationError: string | null = null;
  try {
    const sim = await params.connection.simulateTransaction(transaction, {
      sigVerify: false,
      replaceRecentBlockhash: true,
    });
    if (sim.value.err) {
      simulationError = JSON.stringify(sim.value.err);
    } else {
      simulationOk = true;
    }
  } catch (simErr) {
    simulationError =
      simErr instanceof Error ? simErr.message : "Simulation unavailable";
  }

  return {
    ok: true,
    data: {
      cluster: "mainnet-beta",
      programId: METEORA_DBC_PROGRAM_ID.toBase58(),
      configAddress: params.configPubkey.toBase58(),
      payerAddress: params.payerPubkey.toBase58(),
      feeClaimer: recipients.feeClaimer,
      leftoverReceiver: recipients.leftoverReceiver,
      quoteMint: recipients.quoteMint,
      rentLamports: rentLamports.toString(),
      estimatedTxFeeLamports: ESTIMATED_CONFIG_INIT_TX_FEE_LAMPORTS.toString(),
      requiredLamports: requiredLamports.toString(),
      payerBalanceLamports: payerBalanceLamports.toString(),
      parameters: {
        fixedTotalSupply: HAFNIR_DBC_FIXED_TOTAL_SUPPLY,
        decimals: HAFNIR_DBC_TOKEN_DECIMAL,
        tokenType: "SPL",
        curveSupplyPct: HAFNIR_DBC_CURVE_SUPPLY_PCT,
        migrationSupplyPct: HAFNIR_DBC_MIGRATION_SUPPLY_PCT,
        migrationTargetSol:
          Number(
            HAFNIR_DBC_MAINNET_CURVE_PARAMS.migrationQuoteThresholdLamports,
          ) / 1e9,
        migrationOption: "DAMM v2",
        partnerLockedLpPct: HAFNIR_DBC_PARTNER_LOCKED_LP_PCT,
        creatorLockedLpPct: HAFNIR_DBC_CREATOR_LOCKED_LP_PCT,
        grossFeeBps: HAFNIR_DBC_MAINNET_GROSS_FEE_BPS,
        creatorTradingFeePct: 0,
      },
      instruction,
      transaction,
      blockhash: latestBh.blockhash,
      lastValidBlockHeight: Number(latestBh.lastValidBlockHeight),
      simulation: {
        ok: simulationOk,
        error: simulationError,
      },
    },
  };
}

/**
 * Post-initialization verification routine for Solana Mainnet DBC PoolConfig.
 */
export async function verifyMainnetDbcConfigPostInit(params: {
  connection: Connection;
  configAddress: string;
  txSignature?: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const genesisCheck = await assertMainnetGenesis(params.connection);
  if (!genesisCheck.ok) {
    return genesisCheck;
  }

  let configPubkey: PublicKey;
  try {
    configPubkey = new PublicKey(params.configAddress.trim());
  } catch {
    return { ok: false, error: "Invalid Mainnet PoolConfig public key." };
  }

  if (params.txSignature) {
    const tx = await params.connection
      .getTransaction(params.txSignature.trim(), {
        commitment: "confirmed",
        maxSupportedTransactionVersion: 0,
      })
      .catch(() => null);
    if (!tx) {
      return {
        ok: false,
        error: `Initialization transaction ${params.txSignature} was not found on Mainnet-Beta.`,
      };
    }
    if (tx.meta?.err) {
      return {
        ok: false,
        error: `Initialization transaction failed on-chain: ${JSON.stringify(
          tx.meta.err,
        )}`,
      };
    }
  }

  return verifyMeteoraDbcConfigOnChain(
    params.connection,
    configPubkey,
    "mainnet-beta",
    new PublicKey(SOLANA_WSOL_MINT),
  );
}

/**
 * Executes Mainnet PoolConfig initialization ONLY when `dryRun` is explicitly `false`.
 * In dry-run mode (default), never signs or broadcasts any transaction.
 */
export async function runMainnetDbcConfigInit(params: {
  connection: Connection;
  rpcUrl?: string;
  payerPubkey: PublicKey;
  configPubkey: PublicKey;
  payerKeypair?: Keypair;
  configKeypair?: Keypair;
  dryRun?: boolean;
}): Promise<
  | {
      ok: true;
      mode: "dry_run" | "executed";
      prepared: MainnetDbcInitPrepared;
      txSignature?: string;
    }
  | { ok: false; error: string }
> {
  const dryRun = params.dryRun !== false;
  const prepRes = await prepareMainnetDbcConfigInit({
    connection: params.connection,
    rpcUrl: params.rpcUrl,
    payerPubkey: params.payerPubkey,
    configPubkey: params.configPubkey,
  });
  if (!prepRes.ok) {
    return prepRes;
  }

  if (dryRun) {
    return {
      ok: true,
      mode: "dry_run",
      prepared: prepRes.data,
    };
  }

  if (!params.payerKeypair || !params.configKeypair) {
    return {
      ok: false,
      error:
        "Both payerKeypair and configKeypair are required to execute Mainnet PoolConfig initialization.",
    };
  }
  if (!params.payerKeypair.publicKey.equals(params.payerPubkey)) {
    return {
      ok: false,
      error: `Payer keypair (${params.payerKeypair.publicKey.toBase58()}) does not match expected payerPubkey (${params.payerPubkey.toBase58()}).`,
    };
  }
  if (!params.configKeypair.publicKey.equals(params.configPubkey)) {
    return {
      ok: false,
      error: `Config keypair (${params.configKeypair.publicKey.toBase58()}) does not match expected configPubkey (${params.configPubkey.toBase58()}).`,
    };
  }
  if (!prepRes.data.simulation.ok) {
    return {
      ok: false,
      error: `Refusing to broadcast: Mainnet simulation failed (${prepRes.data.simulation.error ?? "unknown error"}).`,
    };
  }

  const tx = prepRes.data.transaction;
  await tx.sign([params.payerKeypair as never, params.configKeypair as never]);
  const allSignaturesPresent =
    tx.signatures.length >= 2 &&
    tx.signatures.every((sig) => sig.some((b) => b !== 0));
  if (!allSignaturesPresent) {
    return {
      ok: false,
      error: "Transaction signing failed: one or more required signatures are empty.",
    };
  }

  const rawTx = tx.serialize();
  let txSignature: string;
  try {
    txSignature = await params.connection.sendRawTransaction(rawTx, {
      skipPreflight: false,
      preflightCommitment: "confirmed",
    });
  } catch (err) {
    return {
      ok: false,
      error: `Mainnet transaction submission failed: ${
        err instanceof Error ? err.message : "RPC error"
      }`,
    };
  }

  try {
    const conf = await params.connection.confirmTransaction(
      {
        signature: txSignature,
        blockhash: prepRes.data.blockhash as never,
        lastValidBlockHeight: prepRes.data.lastValidBlockHeight,
      },
      "confirmed",
    );
    if (conf?.value?.err) {
      return {
        ok: false,
        error: `Mainnet transaction failed during confirmation: ${JSON.stringify(
          conf.value.err,
        )}`,
      };
    }
  } catch (err) {
    return {
      ok: false,
      error: `Mainnet transaction confirmation timed out or failed: ${
        err instanceof Error ? err.message : "Confirmation error"
      }`,
    };
  }

  const verifyRes = await verifyMainnetDbcConfigPostInit({
    connection: params.connection,
    configAddress: params.configPubkey.toBase58(),
    txSignature,
  });
  if (!verifyRes.ok) {
    return verifyRes;
  }

  return {
    ok: true,
    mode: "executed",
    prepared: prepRes.data,
    txSignature,
  };
}
