import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import {
  getLeaderboardData,
  leaderboardQuerySchema,
} from "@/lib/services/leaderboard";

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const parsed = leaderboardQuerySchema.safeParse({
    page: sp.get("page") ?? undefined,
    limit: sp.get("limit") ?? undefined,
    network: sp.get("network") ?? undefined,
    product: sp.get("product") ?? undefined,
    window: sp.get("window") ?? undefined,
    includeFlagged: sp.get("includeFlagged") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid leaderboard query parameters",
        issues: parsed.error.issues,
      },
      { status: 400 },
    );
  }

  try {
    const session = await getServerSession();
    const data = await getLeaderboardData({
      filters: parsed.data,
      viewerUserId: session?.user.id ?? null,
    });
    return NextResponse.json(data);
  } catch (err) {
    console.error("[HAFNIR Leaderboard API] Failed to load leaderboard:", err);
    return NextResponse.json(
      { error: "Failed to load leaderboard" },
      { status: 500 },
    );
  }
}
