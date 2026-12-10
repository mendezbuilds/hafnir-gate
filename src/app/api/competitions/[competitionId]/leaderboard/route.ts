import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import {
  getCompetitionById,
  getLeaderboardData,
  leaderboardQuerySchema,
} from "@/lib/services/leaderboard";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ competitionId: string }> },
) {
  const { competitionId } = await context.params;
  const competition = getCompetitionById(competitionId);
  if (!competition) {
    return NextResponse.json(
      { error: "Competition not found" },
      { status: 404 },
    );
  }

  const sp = request.nextUrl.searchParams;
  const parsed = leaderboardQuerySchema.safeParse({
    page: sp.get("page") ?? undefined,
    limit: sp.get("limit") ?? undefined,
    includeFlagged: sp.get("includeFlagged") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid competition leaderboard query parameters",
        issues: parsed.error.issues,
      },
      { status: 400 },
    );
  }

  try {
    const session = await getServerSession();
    const data = await getLeaderboardData({
      filters: parsed.data,
      competition,
      viewerUserId: session?.user.id ?? null,
    });
    return NextResponse.json(data);
  } catch (err) {
    console.error(
      "[HAFNIR Competition Leaderboard API] Failed to load leaderboard:",
      err,
    );
    return NextResponse.json(
      { error: "Failed to load competition leaderboard" },
      { status: 500 },
    );
  }
}
