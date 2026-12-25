import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { getArenaOverviewForUser } from "@/lib/services/arena/service";
import { resolveProfileForViewer } from "@/lib/services/profile-read";
import { getUserProgressionAndBadges } from "@/lib/services/progression/service";

export async function GET(
  _request: Request,
  context: { params: Promise<{ username: string }> },
) {
  const { username } = await context.params;
  const session = await getServerSession();
  const resolved = await resolveProfileForViewer(
    username,
    session?.user.id ?? null,
  );

  if (!resolved.ok) {
    return NextResponse.json(
      { error: resolved.error },
      { status: resolved.status },
    );
  }

  const targetUserId = resolved.userId;
  const [arena, progression] = await Promise.all([
    getArenaOverviewForUser(targetUserId),
    getUserProgressionAndBadges(targetUserId),
  ]);

  return NextResponse.json({
    arena: {
      points: arena.points,
      streak: {
        currentStreak: arena.streak.currentStreak,
        longestStreak: arena.streak.longestStreak,
      },
      activeCampaign: arena.activeCampaign,
      completedQuestsCount: arena.specialQuests.filter((q) => q.completed).length,
    },
    progression,
  });
}
