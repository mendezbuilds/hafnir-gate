import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { getRewardsOverview } from "@/lib/services/rewards";

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const overview = await getRewardsOverview(session.user.id);
    return NextResponse.json(overview);
  } catch (err) {
    console.error("[HAFNIR Rewards] Overview failed:", err);
    return NextResponse.json(
      { error: "Unable to load rewards overview" },
      { status: 500 },
    );
  }
}
