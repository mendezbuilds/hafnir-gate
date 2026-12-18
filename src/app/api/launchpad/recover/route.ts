import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import {
  inspectAndPrepareLaunchRecovery,
  recoverLaunchSchema,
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

  const parsed = recoverLaunchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid recovery payload",
      },
      { status: 400 },
    );
  }

  const appOrigin =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    request.nextUrl.origin ||
    "https://hafnir.app";

  try {
    const result = await inspectAndPrepareLaunchRecovery(
      session.user.id,
      parsed.data,
      appOrigin,
    );
    if (!result.ok) {
      const status = result.error.startsWith("Forbidden") ? 403 : 400;
      return NextResponse.json({ error: result.error }, { status });
    }
    return NextResponse.json({ recovery: result.data });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unexpected recovery error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
