import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { listFirstPartyLaunchpadTokens } from "@/lib/services/launchpad";

const querySchema = z.object({
  network: z.enum(["robinhood", "solana", "all"]).default("all"),
  category: z.string().trim().max(64).optional(),
  search: z.string().trim().max(128).optional(),
  sort: z
    .enum(["newest", "trending", "liquidity", "market_cap"])
    .default("newest"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(24),
});

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const parsed = querySchema.safeParse({
    network: sp.get("network") ?? undefined,
    category: sp.get("category") ?? undefined,
    search: sp.get("search") ?? undefined,
    sort: sp.get("sort") ?? undefined,
    page: sp.get("page") ?? undefined,
    limit: sp.get("limit") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid Launchpad discovery query parameters" },
      { status: 400 },
    );
  }

  const result = await listFirstPartyLaunchpadTokens(parsed.data);
  return NextResponse.json(
    {
      page: parsed.data.page,
      limit: parsed.data.limit,
      total: result.total,
      stats: result.stats,
      items: result.items,
    },
    {
      headers: {
        "Cache-Control": "public, s-maxage=15, stale-while-revalidate=30",
      },
    },
  );
}
