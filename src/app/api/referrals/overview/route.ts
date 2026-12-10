import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { getReferralOverviewForUser } from "@/lib/services/referrals";

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const overview = await getReferralOverviewForUser(session.user.id);
    return NextResponse.json(overview);
  } catch (err) {
    console.error("[HAFNIR Referral Overview API] Failed:", err);
    return NextResponse.json(
      { error: "Failed to load referral overview" },
      { status: 500 },
    );
  }
}
