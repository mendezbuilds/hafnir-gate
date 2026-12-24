import {
  Connection,
  Keypair,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminSession } from "@/lib/auth/session";
import { getSolanaLaunchRpcUrl } from "@/lib/services/launchpad/launch-service";
import {
  createMeteoraDbcConfigInstruction,
  findExistingHafnirDbcDevnetConfigs,
  HAFNIR_DBC_DEVNET_FEE_CLAIMER,
  HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER,
  HAFNIR_DBC_DEVNET_QUOTE_MINT,
  HAFNIR_DBC_MIGRATION_DAMM_V2,
  HAFNIR_DBC_TOKEN_DECIMAL,
  HAFNIR_DBC_TOKEN_TYPE_SPL,
  METEORA_DBC_POOL_CONFIG_SIZE,
  verifyInitializedDbcDevnetConfig,
} from "@/lib/services/launchpad/meteora-dbc-config";

const prepareSchema = z.object({
  action: z.literal("prepare"),
  payerWallet: z.string().trim().min(32).max(64),
});

const verifySchema = z.object({
  action: z.literal("verify"),
  configPubkey: z.string().trim().min(32).max(64),
  txSignature: z.string().trim().min(32).max(128),
});

const postSchema = z.discriminatedUnion("action", [
  prepareSchema,
  verifySchema,
]);

export async function GET() {
  const adminAuth = await requireAdminSession();
  if (!adminAuth.ok) {
    return NextResponse.json(
      { error: adminAuth.error },
      { status: adminAuth.status },
    );
  }

  const connection = new Connection(
    getSolanaLaunchRpcUrl("devnet"),
    "confirmed",
  );
  const configuredEnv = process.env.METEORA_DBC_CONFIG_DEVNET?.trim() || null;

  const [inspection, rentLamports] = await Promise.all([
    findExistingHafnirDbcDevnetConfigs(connection),
    connection.getMinimumBalanceForRentExemption(METEORA_DBC_POOL_CONFIG_SIZE),
  ]);

  let configuredVerification: { ok: boolean; error?: string } | null = null;
  if (configuredEnv) {
    try {
      const res = await verifyInitializedDbcDevnetConfig(
        connection,
        new PublicKey(configuredEnv),
      );
      configuredVerification = res.ok
        ? { ok: true }
        : { ok: false, error: res.error };
    } catch (err) {
      configuredVerification = {
        ok: false,
        error: err instanceof Error ? err.message : "Invalid public key",
      };
    }
  }

  return NextResponse.json({
    cluster: "devnet",
    configuredEnv,
    configuredVerification,
    existingMatchingConfig: inspection.matchingConfig,
    conflictingConfigs: inspection.conflictingConfigs,
    rentLamports: Number(rentLamports),
    targetParameters: {
      feeClaimer: HAFNIR_DBC_DEVNET_FEE_CLAIMER,
      leftoverReceiver: HAFNIR_DBC_DEVNET_LEFTOVER_RECEIVER,
      quoteMint: HAFNIR_DBC_DEVNET_QUOTE_MINT,
      tokenType: HAFNIR_DBC_TOKEN_TYPE_SPL,
      tokenDecimal: HAFNIR_DBC_TOKEN_DECIMAL,
      migrationOption: HAFNIR_DBC_MIGRATION_DAMM_V2,
    },
  });
}

export async function POST(request: NextRequest) {
  const adminAuth = await requireAdminSession();
  if (!adminAuth.ok) {
    return NextResponse.json(
      { error: adminAuth.error },
      { status: adminAuth.status },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = postSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid payload" },
      { status: 400 },
    );
  }

  const connection = new Connection(
    getSolanaLaunchRpcUrl("devnet"),
    "confirmed",
  );

  if (parsed.data.action === "prepare") {
    let payerPubkey: PublicKey;
    try {
      payerPubkey = new PublicKey(parsed.data.payerWallet);
    } catch {
      return NextResponse.json(
        { error: "Invalid payerWallet public key" },
        { status: 400 },
      );
    }

    const existing = await findExistingHafnirDbcDevnetConfigs(connection);
    if (existing.matchingConfig) {
      return NextResponse.json(
        {
          error: `A matching HAFNIR Devnet DBC PoolConfig already exists (${existing.matchingConfig.pubkey}). Set METEORA_DBC_CONFIG_DEVNET=${existing.matchingConfig.pubkey} instead of creating a duplicate.`,
          existingMatchingConfig: existing.matchingConfig,
        },
        { status: 409 },
      );
    }

    const configKeypair = await Keypair.generate();
    const ix = await createMeteoraDbcConfigInstruction({
      config: configKeypair.publicKey,
      payer: payerPubkey,
    });

    const [{ blockhash, lastValidBlockHeight }, rentLamports] =
      await Promise.all([
        connection.getLatestBlockhash("confirmed"),
        connection.getMinimumBalanceForRentExemption(
          METEORA_DBC_POOL_CONFIG_SIZE,
        ),
      ]);

    const messageV0 = new TransactionMessage({
      payerKey: payerPubkey,
      recentBlockhash: blockhash,
      instructions: [ix],
    }).compileToV0Message();

    const tx = new VersionedTransaction(messageV0);
    await tx.sign([configKeypair]);

    return NextResponse.json({
      cluster: "devnet",
      configPubkey: configKeypair.publicKey.toBase58(),
      serializedTransaction: Buffer.from(tx.serialize()).toString("base64"),
      blockhash,
      lastValidBlockHeight: Number(lastValidBlockHeight),
      rentLamports: Number(rentLamports),
      conflictingConfigs: existing.conflictingConfigs,
    });
  }

  // action === "verify"
  let configPubkey: PublicKey;
  try {
    configPubkey = new PublicKey(parsed.data.configPubkey);
  } catch {
    return NextResponse.json(
      { error: "Invalid configPubkey" },
      { status: 400 },
    );
  }

  const verified = await verifyInitializedDbcDevnetConfig(
    connection,
    configPubkey,
    parsed.data.txSignature,
  );
  if (!verified.ok) {
    return NextResponse.json({ error: verified.error }, { status: 400 });
  }

  return NextResponse.json({
    ok: true,
    cluster: "devnet",
    configPubkey: configPubkey.toBase58(),
    txSignature: parsed.data.txSignature,
    decoded: verified.decoded,
    envLine: `METEORA_DBC_CONFIG_DEVNET=${configPubkey.toBase58()}`,
  });
}
