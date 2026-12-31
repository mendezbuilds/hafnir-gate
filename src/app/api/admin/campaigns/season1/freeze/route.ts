import { NextResponse } from "next/server";
import { requireAdminCapability } from "@/lib/auth/authorization";
import { getServerSession } from "@/lib/auth/session";
import { freezeSeason1Campaign } from "@/lib/services/arena/season1";

export async function POST() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const authz = await requireAdminCapability(session.user.id);
  if (!authz.ok) {
    return NextResponse.json({ error: authz.error }, { status: authz.status });
  }

  const res = await freezeSeason1Campaign({
    adminUserId: session.user.id,
  });
  if (!res.ok) {
    return NextResponse.json(
      { error: res.error, blockers: res.blockers ?? [] },
      { status: res.status },
    );
  }

  return NextResponse.json(res);
}
