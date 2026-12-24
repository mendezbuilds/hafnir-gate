import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getPublicLaunchTokenProfile } from "@/lib/services/launchpad";

const paramsSchema = z.object({
  network: z.enum(["robinhood", "solana", "solana-devnet"]),
  address: z.string().trim().min(3).max(128),
});

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ network: string; address: string }> },
) {
  const rawParams = await context.params;
  const parsed = paramsSchema.safeParse(rawParams);

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid network or token address" },
      { status: 400 },
    );
  }

  const profile = await getPublicLaunchTokenProfile(
    parsed.data.network,
    parsed.data.address,
  );

  if (!profile) {
    return NextResponse.json(
      { error: "HAFNIR-launched token not found" },
      { status: 404 },
    );
  }

  return NextResponse.json(profile, {
    headers: {
      "Cache-Control": "public, s-maxage=10, stale-while-revalidate=20",
    },
  });
}
