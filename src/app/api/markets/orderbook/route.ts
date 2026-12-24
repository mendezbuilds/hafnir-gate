import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { marketDataEngine } from "@/lib/market-engine";

const querySchema = z.object({
  venue: z.enum(["hyperliquid"]).default("hyperliquid"),
  symbol: z.string().trim().min(1).max(24),
  depth: z.coerce.number().int().min(1).max(20).default(15),
});

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const parsed = querySchema.safeParse({
    venue: sp.get("venue") ?? undefined,
    symbol: sp.get("symbol") ?? undefined,
    depth: sp.get("depth") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid order book query parameters" },
      { status: 400 },
    );
  }

  const res = await marketDataEngine.getOrderBook(parsed.data);
  const isLive = res.status === "live" && Boolean(res.data);
  return NextResponse.json(
    {
      status: res.status,
      providerName: res.providerName,
      unavailableReason: res.unavailableReason,
      orderBook: isLive ? res.data : null,
      cached: res.cached,
      fetchedAt: res.fetchedAt,
    },
    {
      headers: {
        "Cache-Control": isLive
          ? "public, s-maxage=3, stale-while-revalidate=5"
          : "no-store",
      },
    },
  );
}
