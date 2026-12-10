import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { getDashboardOverview } from "@/lib/services/dashboard";

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const overview = await getDashboardOverview(session.user);
    return NextResponse.json(overview);
  } catch (err) {
    console.error("[HAFNIR Dashboard API] Failed to load overview:", err);
    return NextResponse.json(
      { error: "Failed to load dashboard overview" },
      { status: 500 },
    );
  }
}
