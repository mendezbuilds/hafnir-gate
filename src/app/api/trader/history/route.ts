import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import {
  getTraderHistoryForUser,
  traderHistoryQuerySchema,
} from "@/lib/services/trader-overview";

export async function GET(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sp = request.nextUrl.searchParams;
  const parsedQuery = traderHistoryQuerySchema.safeParse({
    page: sp.get("page") ?? undefined,
    limit: sp.get("limit") ?? undefined,
    network: sp.get("network") ?? undefined,
    product: sp.get("product") ?? undefined,
    side: sp.get("side") ?? undefined,
    status: sp.get("status") ?? undefined,
    sort: sp.get("sort") ?? undefined,
  });

  if (!parsedQuery.success) {
    return NextResponse.json(
      {
        error:
          parsedQuery.error.issues[0]?.message ??
          "Invalid trader history query parameters",
        issues: parsedQuery.error.issues,
      },
      { status: 400 },
    );
  }

  try {
    const history = await getTraderHistoryForUser(
      session.user.id,
      parsedQuery.data,
    );
    return NextResponse.json(history);
  } catch (err) {
    console.error("[HAFNIR Trader History API] Failed to load history:", err);
    return NextResponse.json(
      { error: "Failed to load trader history" },
      { status: 500 },
    );
  }
}
