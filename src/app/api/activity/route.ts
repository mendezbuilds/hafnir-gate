import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { getUserPlatformActivity } from "@/lib/services/activity";

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const activities = await getUserPlatformActivity(session.user.id, 30);
  return NextResponse.json({ activities });
}
