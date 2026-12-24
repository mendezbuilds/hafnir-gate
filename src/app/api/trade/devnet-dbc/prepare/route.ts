import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTradingCapability } from "@/lib/auth/authorization";
import { getServerSession } from "@/lib/auth/session";
import { getPublicLaunchTokenProfile } from "@/lib/services/launchpad/discovery";
import {
  checkTradeRateLimit,
  prepareSolanaTrade,
} from "@/lib/services/trading";

const prepareSchema = z.object({
  payerAddress: z.string().trim().min(32).max(64),
  mintAddress: z.string().trim().min(32).max(64),
  poolAddress: z.string().trim().min(32).max(64).optional().nullable(),
  direction: z.enum(["buy", "sell"]),
  amountInRaw: z.string().trim().regex(/^[1-9]\d*$/),
  slippageBps: z.number().int().min(10).max(5000).default(100),
  priority: z.enum(["standard", "fast", "turbo"]).default("fast"),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export async function POST(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const authz = await requireTradingCapability(session.user.id);
  if (!authz.ok) {
    return NextResponse.json({ error: authz.error }, { status: authz.status });
  }

  const rl = await checkTradeRateLimit(session.user.id, "prepare");
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error: rl.unavailable
          ? "Rate limiter unavailable. Please try again shortly."
          : "Trade preparation rate limit exceeded. Try again shortly.",
      },
      {
        status: rl.unavailable ? 503 : 429,
        headers: { "Retry-After": String(rl.retryAfterSec) },
      },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = prepareSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid prepare parameters", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  const profile = await getPublicLaunchTokenProfile(
    "solana-devnet",
    parsed.data.mintAddress,
  );
  if (!profile) {
    return NextResponse.json(
      { error: "Token is not a registered Solana Devnet HAFNIR launch." },
      { status: 404 },
    );
  }

  const prepRes = await prepareSolanaTrade(session.user.id, {
    network: "solana-devnet",
    tokenMint: profile.launch.tokenMintAddress,
    direction: parsed.data.direction,
    amountBaseUnits: parsed.data.amountInRaw,
    slippageBps: parsed.data.slippageBps,
    userWallet: parsed.data.payerAddress,
    priority: parsed.data.priority,
    idempotencyKey: parsed.data.idempotencyKey ?? `devnet_${randomUUID()}`,
  });

  if (!prepRes.ok) {
    const status = prepRes.error.startsWith("Forbidden") ? 403 : 400;
    return NextResponse.json({ error: prepRes.error }, { status });
  }

  const prep = prepRes.data;
  const q = prep.quote;

  return NextResponse.json({
    network: "solana-devnet",
    venue: q.venue,
    tradeId: prep.tradeId,
    transactionBase64: prep.serializedTransaction,
    serializedTransaction: prep.serializedTransaction,
    preparedMessageHash: prep.preparedMessageHash,
    blockhash: prep.blockhash ?? "",
    lastValidBlockHeight: prep.lastValidBlockHeight,
    quote: {
      network: "solana-devnet",
      venue: q.venue,
      poolAddress: q.poolAddress ?? profile.launch.poolAddress ?? "",
      configAddress: q.configAddress ?? "",
      baseMint: profile.launch.tokenMintAddress,
      quoteMint: "So11111111111111111111111111111111111111112",
      direction: q.direction,
      inputAmountRaw: q.inputAmount,
      outputAmountRaw: q.outputAmount,
      minimumAmountOutRaw: q.minOutputAmount,
      tradingFeeRaw: q.dbcTradingFeeRaw ?? q.dammV2PoolFeeRaw ?? "0",
      protocolFeeRaw: q.dbcProtocolFeeRaw ?? "0",
      referralFeeRaw: "0",
      dbcTotalFeeBps: q.dbcTotalFeeBps ?? q.dammV2PoolFeeBps ?? 125,
      dbcHafnirFeeBps: q.dbcHafnirFeeBps ?? 0,
      dbcMeteoraFeeBps: q.dbcMeteoraFeeBps ?? q.dammV2PoolFeeBps ?? 25,
      additionalPlatformFeeBps: q.additionalPlatformFeeBps ?? 0,
      slippageBps: q.slippageBps,
      priceImpactPct: q.priceImpactPct,
    },
    simulation: {
      ok: true,
      error: null,
    },
  });
}
