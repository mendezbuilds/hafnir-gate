import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import {
  getCompetitionById,
  getViewerEligibilityForUser,
  leaderboardQuerySchema,
} from "@/lib/services/leaderboard";

export async function GET(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sp = request.nextUrl.searchParams;
  const competitionId = sp.get("competitionId");
  const competition = competitionId
    ? getCompetitionById(competitionId)
    : null;
  if (competitionId && !competition) {
    return NextResponse.json(
      { error: "Competition not found" },
      { status: 404 },
    );
  }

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
          "Invalid eligibility query parameters",
        issues: parsed.error.issues,
      },
      { status: 400 },
    );
  }

  try {
    const eligibility = await getViewerEligibilityForUser({
      userId: session.user.id,
      filters: parsed.data,
      competition,
    });
    return NextResponse.json({ eligibility, competition });
  } catch (err) {
    console.error(
      "[HAFNIR Leaderboard Me API] Failed to compute eligibility:",
      err,
    );
    return NextResponse.json(
      { error: "Failed to compute user leaderboard eligibility" },
      { status: 500 },
    );
  }
}
