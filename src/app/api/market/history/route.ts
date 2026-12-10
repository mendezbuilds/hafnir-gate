import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getServerSession } from "@/lib/auth/session";
import { getAssetMarketHistory } from "@/lib/services/market-data";

const querySchema = z.object({
  asset: z.enum(["ETH", "SOL", "POL"]).default("SOL"),
  timeframe: z.enum(["24H", "7D", "30D", "90D", "1Y"]).default("24H"),
});

export async function GET(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = querySchema.safeParse({
    asset: request.nextUrl.searchParams.get("asset") ?? undefined,
    timeframe: request.nextUrl.searchParams.get("timeframe") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Unsupported asset or timeframe" },
      { status: 400 },
    );
  }

  const history = await getAssetMarketHistory(
    parsed.data.asset,
    parsed.data.timeframe,
  );

  return NextResponse.json(history);
}
