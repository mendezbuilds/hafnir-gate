import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { marketDataEngine, type EngineTimeframe } from "@/lib/market-engine";

const TIMEFRAMES: readonly EngineTimeframe[] = [
  "1m",
  "5m",
  "15m",
  "1h",
  "4h",
  "1d",
  "1w",
  "24H",
  "7D",
  "30D",
  "90D",
  "1Y",
] as const;

const querySchema = z.object({
  kind: z.enum(["spot", "perp"]),
  networkOrVenue: z.enum(["robinhood", "solana", "hyperliquid"]),
  assetOrPool: z.string().trim().min(1).max(128),
  fallbackPools: z.string().trim().max(512).optional(),
  timeframe: z
    .enum(TIMEFRAMES as [EngineTimeframe, ...EngineTimeframe[]])
    .default("1h"),
});

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const parsed = querySchema.safeParse({
    kind: sp.get("kind") ?? undefined,
    networkOrVenue: sp.get("networkOrVenue") ?? undefined,
    assetOrPool: sp.get("assetOrPool") ?? undefined,
    fallbackPools: sp.get("fallbackPools") ?? undefined,
    timeframe: sp.get("timeframe") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid OHLCV query parameters" },
      { status: 400 },
    );
  }

  const candidates = [
    parsed.data.assetOrPool,
    ...(parsed.data.fallbackPools
      ? parsed.data.fallbackPools
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s.length > 0 && s !== parsed.data.assetOrPool)
          .slice(0, 3)
      : []),
  ];

  let lastRes = await marketDataEngine.getHistoricalOhlc({
    instrumentKind: parsed.data.kind,
    networkOrVenue: parsed.data.networkOrVenue,
    assetOrPool: candidates[0],
    timeframe: parsed.data.timeframe,
  });
  let activePool = candidates[0];

  if (
    (lastRes.status !== "live" || !lastRes.data || lastRes.data.length === 0) &&
    candidates.length > 1
  ) {
    for (const fallbackCandidate of candidates.slice(1)) {
      const attempt = await marketDataEngine.getHistoricalOhlc({
        instrumentKind: parsed.data.kind,
        networkOrVenue: parsed.data.networkOrVenue,
        assetOrPool: fallbackCandidate,
        timeframe: parsed.data.timeframe,
      });
      if (attempt.status === "live" && attempt.data && attempt.data.length > 0) {
        lastRes = attempt;
        activePool = fallbackCandidate;
        break;
      }
      lastRes = attempt;
    }
  }

  const isLive =
    lastRes.status === "live" &&
    Boolean(lastRes.data) &&
    (lastRes.data?.length ?? 0) > 0;

  return NextResponse.json(
    {
      status: lastRes.status,
      providerName: lastRes.providerName,
      unavailableReason: lastRes.unavailableReason,
      activePool,
      candles: isLive && lastRes.data ? lastRes.data : [],
      cached: lastRes.cached,
      fetchedAt: lastRes.fetchedAt,
    },
    {
      headers: {
        "Cache-Control": isLive
          ? "public, s-maxage=15, stale-while-revalidate=30"
          : "no-store",
      },
    },
  );
}
