import { Connection, PublicKey } from "@solana/web3.js";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminSession } from "@/lib/auth/session";
import {
  buildClaimDammV2PositionFeeTransaction,
  buildClaimDbcPartnerFeeTransaction,
  buildMigrateDbcToDammV2Transaction,
  buildWithdrawDbcLeftoverTransaction,
  getHafnirDbcRevenueSummary,
  recordDbcRevenueClaim,
  resolveDbcFeeClaimerForCluster,
} from "@/lib/services/launchpad/dbc-revenue";
import {
  getMeteoraDbcConfigPubkey,
  getSolanaLaunchRpcUrl,
} from "@/lib/services/launchpad/launch-service";
import type { SolanaLaunchCluster } from "@/lib/services/launchpad/types";

const clusterSchema = z.enum(["devnet", "mainnet-beta"]).default("devnet");

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("prepare_claim_dbc"),
    cluster: clusterSchema,
    poolAddress: z.string().trim().min(32).max(64),
    payerWallet: z.string().trim().min(32).max(64),
  }),
  z.object({
    action: z.literal("prepare_claim_damm_v2"),
    cluster: clusterSchema,
    poolAddress: z.string().trim().min(32).max(64),
    positionAddress: z.string().trim().min(32).max(64),
    tokenAMint: z.string().trim().min(32).max(64),
    tokenBMint: z.string().trim().min(32).max(64),
    payerWallet: z.string().trim().min(32).max(64),
  }),
  z.object({
    action: z.literal("prepare_withdraw_leftover"),
    cluster: clusterSchema,
    poolAddress: z.string().trim().min(32).max(64),
    payerWallet: z.string().trim().min(32).max(64),
  }),
  z.object({
    action: z.literal("prepare_migrate"),
    cluster: clusterSchema,
    poolAddress: z.string().trim().min(32).max(64),
    payerWallet: z.string().trim().min(32).max(64),
  }),
  z.object({
    action: z.literal("record_claim"),
    cluster: clusterSchema,
    claimType: z.enum([
      "dbc_partner_fee",
      "damm_v2_position_fee",
      "dbc_leftover",
    ]),
    poolAddress: z.string().trim().min(32).max(64),
    positionAddress: z.string().trim().min(32).max(64).optional(),
    tokenMint: z.string().trim().min(32).max(64),
    txSignature: z.string().trim().min(32).max(128),
  }),
]);

function resolveClusterFromQuery(req: NextRequest): SolanaLaunchCluster {
  const raw = req.nextUrl.searchParams.get("cluster");
  return raw === "mainnet-beta" ? "mainnet-beta" : "devnet";
}

export async function GET(req: NextRequest) {
  const adminAuth = await requireAdminSession();
  if (!adminAuth.ok) {
    return NextResponse.json(
      { error: adminAuth.error },
      { status: adminAuth.status },
    );
  }

  const cluster = resolveClusterFromQuery(req);
  const connection = new Connection(
    getSolanaLaunchRpcUrl(cluster),
    "confirmed",
  );
  const configPubkey = getMeteoraDbcConfigPubkey(cluster);
  const summary = await getHafnirDbcRevenueSummary({
    connection,
    cluster,
    configAddress: configPubkey?.toBase58() ?? null,
  });

  return NextResponse.json(summary);
}

export async function POST(req: NextRequest) {
  const adminAuth = await requireAdminSession();
  if (!adminAuth.ok) {
    return NextResponse.json(
      { error: adminAuth.error },
      { status: adminAuth.status },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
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

  const data = parsed.data;
  const connection = new Connection(
    getSolanaLaunchRpcUrl(data.cluster),
    "confirmed",
  );

  if (data.action === "record_claim") {
    const res = await recordDbcRevenueClaim({
      connection,
      cluster: data.cluster,
      claimType: data.claimType,
      poolAddress: data.poolAddress,
      positionAddress: data.positionAddress,
      tokenMint: data.tokenMint,
      txSignature: data.txSignature,
    });
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: 400 });
    }
    return NextResponse.json(res);
  }

  const payer = new PublicKey(data.payerWallet);
  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");

  if (data.action === "prepare_claim_dbc") {
    const res = await buildClaimDbcPartnerFeeTransaction({
      connection,
      poolAddress: data.poolAddress,
      payer,
      cluster: data.cluster,
    });
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: 400 });
    }
    res.transaction.recentBlockhash = blockhash;
    res.transaction.lastValidBlockHeight = lastValidBlockHeight;
    res.transaction.feePayer = payer;
    const serialized = await res.transaction.serialize({
      requireAllSignatures: false,
      verifySignatures: false,
    });
    return NextResponse.json({
      serializedTransaction: Buffer.from(serialized).toString("base64"),
      snapshot: res.snapshot,
    });
  }

  if (data.action === "prepare_claim_damm_v2") {
    const ownerCfg = resolveDbcFeeClaimerForCluster(data.cluster);
    if (!ownerCfg.ok) {
      return NextResponse.json({ error: ownerCfg.error }, { status: 400 });
    }
    const res = await buildClaimDammV2PositionFeeTransaction({
      connection,
      poolAddress: data.poolAddress,
      positionAddress: data.positionAddress,
      tokenAMint: new PublicKey(data.tokenAMint),
      tokenBMint: new PublicKey(data.tokenBMint),
      owner: new PublicKey(ownerCfg.address),
      payer,
      cluster: data.cluster,
    });
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: 400 });
    }
    res.transaction.recentBlockhash = blockhash;
    res.transaction.lastValidBlockHeight = lastValidBlockHeight;
    res.transaction.feePayer = payer;
    const serialized = await res.transaction.serialize({
      requireAllSignatures: false,
      verifySignatures: false,
    });
    return NextResponse.json({
      serializedTransaction: Buffer.from(serialized).toString("base64"),
      rights: res.rights,
    });
  }

  if (data.action === "prepare_withdraw_leftover") {
    const res = await buildWithdrawDbcLeftoverTransaction({
      connection,
      poolAddress: data.poolAddress,
      payer,
      cluster: data.cluster,
    });
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: 400 });
    }
    res.transaction.recentBlockhash = blockhash;
    res.transaction.lastValidBlockHeight = lastValidBlockHeight;
    res.transaction.feePayer = payer;
    const serialized = await res.transaction.serialize({
      requireAllSignatures: false,
      verifySignatures: false,
    });
    return NextResponse.json({
      serializedTransaction: Buffer.from(serialized).toString("base64"),
      snapshot: res.snapshot,
    });
  }

  // prepare_migrate
  const res = await buildMigrateDbcToDammV2Transaction({
    connection,
    poolAddress: data.poolAddress,
    payer,
  });
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: 400 });
  }
  res.transaction.recentBlockhash = blockhash;
  res.transaction.lastValidBlockHeight = lastValidBlockHeight;
  res.transaction.feePayer = payer;
  const serialized = await res.transaction.serialize({
    requireAllSignatures: false,
    verifySignatures: false,
  });
  return NextResponse.json({
    serializedTransaction: Buffer.from(serialized).toString("base64"),
    firstPositionNftMint: res.firstPositionNftMint,
    secondPositionNftMint: res.secondPositionNftMint,
  });
}
