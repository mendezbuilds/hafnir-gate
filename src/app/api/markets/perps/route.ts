import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { marketDataEngine } from "@/lib/market-engine";

const querySchema = z.object({
  search: z.string().trim().max(64).optional(),
  sort: z.enum(["volume", "oi", "funding", "leverage", "price"]).default("volume"),
});

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const parsed = querySchema.safeParse({
    search: sp.get("search") ?? undefined,
    sort: sp.get("sort") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid perpetual market query parameters" },
      { status: 400 },
    );
  }

  const res = await marketDataEngine.discoverPerpMarkets({
    venue: "hyperliquid",
    search: parsed.data.search,
  });

  if (res.status !== "live" || !res.data) {
    return NextResponse.json(
      {
        status: "unavailable",
        providerName: res.providerName,
        unavailableReason: res.unavailableReason,
        markets: [],
        cached: res.cached,
        fetchedAt: res.fetchedAt,
      },
      {
        headers: { "Cache-Control": "no-store" },
      },
    );
  }

  const sorted = [...res.data].sort((a, b) => {
    switch (parsed.data.sort) {
      case "oi":
        return (b.openInterestUsd ?? -1) - (a.openInterestUsd ?? -1);
      case "funding":
        return Math.abs(b.fundingRate ?? 0) - Math.abs(a.fundingRate ?? 0);
      case "leverage":
        return b.maxLeverage - a.maxLeverage;
      case "price":
        return (b.markPrice ?? -1) - (a.markPrice ?? -1);
      case "volume":
      default:
        return (b.volume24hUsd ?? -1) - (a.volume24hUsd ?? -1);
    }
  });

  return NextResponse.json(
    {
      status: "live",
      providerName: res.providerName,
      unavailableReason: null,
      markets: sorted,
      cached: res.cached,
      fetchedAt: res.fetchedAt,
    },
    {
      headers: {
        "Cache-Control": "public, s-maxage=15, stale-while-revalidate=30",
      },
    },
  );
}
