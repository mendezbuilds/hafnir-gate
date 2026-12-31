import { connection, NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { getArenaOverviewForUser } from "@/lib/services/arena/service";
import { getUserProgressionAndBadges } from "@/lib/services/progression/service";

export async function GET() {
  await connection();
  try {
    const session = await getServerSession();
    const userId = session?.user.id ?? null;

    const [arena, progression] = await Promise.all([
      getArenaOverviewForUser(userId),
      userId ? getUserProgressionAndBadges(userId) : Promise.resolve(null),
    ]);

    return NextResponse.json({
      arena,
      progression,
    });
  } catch (err) {
    console.error("[API][/api/arena/overview] Error:", err);
    return NextResponse.json(
      { error: "Failed to load Arena overview" },
      { status: 500 },
    );
  }
}
