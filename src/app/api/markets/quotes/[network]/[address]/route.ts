import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  CATALOG_NETWORKS,
  validateAndNormalizeCatalogAddress,
} from "@/lib/services/market-catalog";
import { verifyQuoteRoutes } from "@/lib/services/verification";

const paramsSchema = z.object({
  network: z.enum(CATALOG_NETWORKS),
  address: z.string().trim().min(3).max(128),
});

const QUOTE_WINDOW_MS = 60_000;
const QUOTE_MAX_PER_MIN = 20;
const quoteBucket = new Map<string, { count: number; windowStart: number }>();

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ network: string; address: string }> },
) {
  const rawParams = await context.params;
  const parsed = paramsSchema.safeParse(rawParams);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Unsupported network or invalid address" },
      { status: 400 },
    );
  }

  try {
    validateAndNormalizeCatalogAddress(
      parsed.data.network,
      parsed.data.address,
    );
  } catch {
    return NextResponse.json(
      { error: "Invalid token mint or contract address" },
      { status: 400 },
    );
  }

  const clientIp =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const now = Date.now();
  const bucket = quoteBucket.get(clientIp);
  if (bucket && now - bucket.windowStart < QUOTE_WINDOW_MS) {
    if (bucket.count >= QUOTE_MAX_PER_MIN) {
      return NextResponse.json(
        { error: "Quote verification rate limit exceeded." },
        { status: 429 },
      );
    }
    bucket.count += 1;
  } else {
    quoteBucket.set(clientIp, { count: 1, windowStart: now });
  }

  const quote = await verifyQuoteRoutes(
    parsed.data.network,
    parsed.data.address,
  );
  return NextResponse.json(quote);
}
