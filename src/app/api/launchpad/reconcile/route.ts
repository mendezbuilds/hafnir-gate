import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import {
  reconcileLaunchSchema,
  reconcileSolanaLaunch,
} from "@/lib/services/launchpad";

export async function POST(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = reconcileLaunchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid reconciliation payload",
      },
      { status: 400 },
    );
  }

  try {
    const result = await reconcileSolanaLaunch(session.user.id, parsed.data);
    if (!result.ok) {
      const status = result.error.startsWith("Forbidden") ? 403 : 400;
      return NextResponse.json({ error: result.error }, { status });
    }
    return NextResponse.json({ launch: result.data });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unexpected reconciliation error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
