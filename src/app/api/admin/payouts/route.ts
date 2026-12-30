import { NextResponse } from "next/server";
import { requireAdminCapability } from "@/lib/auth/authorization";
import { getServerSession } from "@/lib/auth/session";
import { listPayoutsAndHeldRewardsForAdmin } from "@/lib/services/rewards";

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const authz = await requireAdminCapability(session.user.id);
  if (!authz.ok) {
    return NextResponse.json({ error: authz.error }, { status: authz.status });
  }

  try {
    const data = await listPayoutsAndHeldRewardsForAdmin();
    return NextResponse.json(data);
  } catch (err) {
    console.error("[HAFNIR Admin Payouts] GET failed:", err);
    return NextResponse.json(
      { error: "Unable to load admin payouts queue." },
      { status: 500 },
    );
  }
}
