import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getServerSession } from "@/lib/auth/session";
import { validateAndNormalizeCatalogAddress } from "@/lib/services/market-catalog";
import { getSolanaTokenTerminalData } from "@/lib/services/token-terminal";

const paramsSchema = z.object({
  address: z.string().trim().min(32).max(64),
});

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ address: string }> },
) {
  const rawParams = await context.params;
  const parsed = paramsSchema.safeParse(rawParams);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid Solana token mint address" },
      { status: 400 },
    );
  }

  let normalizedMint: string;
  try {
    normalizedMint = validateAndNormalizeCatalogAddress(
      "solana",
      parsed.data.address,
    ).address;
  } catch {
    return NextResponse.json(
      { error: "Invalid Solana token mint address" },
      { status: 400 },
    );
  }

  const rawPool = request.nextUrl.searchParams.get("poolAddress")?.trim() || null;
  let poolAddress: string | null = null;
  if (rawPool) {
    try {
      poolAddress = validateAndNormalizeCatalogAddress("solana", rawPool).address;
    } catch {
      poolAddress = null;
    }
  }

  const session = await getServerSession();
  const data = await getSolanaTokenTerminalData({
    mintAddress: normalizedMint,
    poolAddress,
    userId: session?.user?.id ?? null,
  });

  return NextResponse.json(data, {
    headers: {
      "Cache-Control": "private, max-age=10",
    },
  });
}
