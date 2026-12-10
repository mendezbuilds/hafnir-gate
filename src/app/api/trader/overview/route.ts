import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { getTraderOverviewForUser } from "@/lib/services/trader-overview";

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const overview = await getTraderOverviewForUser(session.user.id);
    return NextResponse.json(overview);
  } catch (err) {
    console.error("[HAFNIR Trader Overview API] Failed to load overview:", err);
    return NextResponse.json(
      { error: "Failed to load trader overview" },
      { status: 500 },
    );
  }
}
