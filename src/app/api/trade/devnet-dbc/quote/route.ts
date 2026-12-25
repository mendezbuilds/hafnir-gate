import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTradingCapability } from "@/lib/auth/authorization";
import { getServerSession } from "@/lib/auth/session";
import { getPublicLaunchTokenProfile } from "@/lib/services/launchpad/discovery";
import {
  checkTradeRateLimit,
  fetchSolanaTradeQuote,
} from "@/lib/services/trading";

const quoteSchema = z.object({
  mintAddress: z.string().trim().min(32).max(64),
  poolAddress: z.string().trim().min(32).max(64).optional().nullable(),
  direction: z.enum(["buy", "sell"]),
  amountInRaw: z.string().trim().regex(/^[1-9]\d*$/),
  slippageBps: z.number().int().min(10).max(5000).default(100),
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

  const rl = await checkTradeRateLimit(session.user.id, "quote");
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error: rl.unavailable
          ? "Rate limiter unavailable. Please try again shortly."
          : "Trade quote rate limit exceeded. Try again shortly.",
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

  const parsed = quoteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid quote parameters", issues: parsed.error.issues },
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

  const quoteRes = await fetchSolanaTradeQuote({
    network: "solana-devnet",
    tokenMint: profile.launch.tokenMintAddress,
    direction: parsed.data.direction,
    amountBaseUnits: parsed.data.amountInRaw,
    slippageBps: parsed.data.slippageBps,
  });

  if (!quoteRes.ok) {
    return NextResponse.json({ error: quoteRes.error }, { status: 400 });
  }

  const q = quoteRes.data;
  return NextResponse.json({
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
  });
}
