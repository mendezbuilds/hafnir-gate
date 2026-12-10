import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { listUserLaunches } from "@/lib/services/launchpad";

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const launches = await listUserLaunches(session.user.id);
  return NextResponse.json({ launches });
}
