import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { marketDataEngine } from "@/lib/market-engine";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ symbol: string }> },
) {
  const { symbol } = await context.params;
  const normalized = symbol.trim().toUpperCase();
  if (!normalized || normalized.length > 24) {
    return NextResponse.json(
      { error: "Invalid perpetual market symbol" },
      { status: 400 },
    );
  }

  const [marketsRes, bookRes] = await Promise.all([
    marketDataEngine.discoverPerpMarkets({ venue: "hyperliquid" }),
    marketDataEngine.getOrderBook({
      venue: "hyperliquid",
      symbol: normalized,
      depth: 20,
    }),
  ]);

  const market =
    marketsRes.status === "live" && marketsRes.data
      ? marketsRes.data.find((m) => m.symbol === normalized) ?? null
      : null;

  if (!market && marketsRes.status === "live") {
    return NextResponse.json(
      { error: `Perpetual market ${normalized} not found on Hyperliquid` },
      { status: 404 },
    );
  }

  return NextResponse.json({
    symbol: normalized,
    market,
    orderBook: bookRes.status === "live" ? bookRes.data : null,
    orderBookStatus: {
      status: bookRes.status,
      reason: bookRes.unavailableReason,
    },
    marketStatus: {
      status: marketsRes.status,
      reason: marketsRes.unavailableReason,
    },
    fetchedAt: Date.now(),
  });
}
