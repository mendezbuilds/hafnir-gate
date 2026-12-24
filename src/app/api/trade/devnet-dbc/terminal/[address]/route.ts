import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDevnetDbcPoolSnapshot } from "@/lib/services/launchpad/devnet-dbc-terminal";
import { getPublicLaunchTokenProfile } from "@/lib/services/launchpad/discovery";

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
      { error: "Invalid Solana Devnet mint address" },
      { status: 400 },
    );
  }

  const bypassCache = request.nextUrl.searchParams.get("fresh") === "1";

  try {
    const profile = await getPublicLaunchTokenProfile(
      "solana-devnet",
      parsed.data.address,
    );
    if (!profile) {
      return NextResponse.json(
        { error: "Solana Devnet token not found" },
        { status: 404 },
      );
    }

    const snapshot = await getDevnetDbcPoolSnapshot({
      mintAddress: profile.launch.tokenMintAddress,
      poolAddress: profile.launch.poolAddress,
      bypassCache,
    });

    return NextResponse.json({
      network: "solana-devnet",
      launch: profile.launch,
      snapshot,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load Solana Devnet terminal data",
      },
      { status: 500 },
    );
  }
}
