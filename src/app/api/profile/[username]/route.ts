import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { resolveProfileForViewer } from "@/lib/services/profile-read";

export async function GET(
  _request: NextRequest,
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

  return NextResponse.json({
    profile: resolved.profile,
  });
}
