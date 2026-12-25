import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { listRecentMarketIntelligenceFeed } from "@/lib/services/market-catalog";

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(15),
});

/**
 * Persistent Market Intelligence feed endpoint backed by PostgreSQL `ingestion_event`
 * and `market_asset` (launches, buys/sells, bonding milestones, and graduations).
 */
export async function GET(request: NextRequest) {
  const parsed = querySchema.safeParse({
    limit: request.nextUrl.searchParams.get("limit") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid intelligence query parameters" },
      { status: 400 },
    );
  }

  const events = await listRecentMarketIntelligenceFeed({
    limit: parsed.data.limit,
  });

  return NextResponse.json(
    {
      events,
      serverTimeMs: Date.now(),
    },
    {
      headers: {
        "Cache-Control": "public, s-maxage=10, stale-while-revalidate=20",
      },
    },
  );
}
