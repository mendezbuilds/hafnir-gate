import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { checkNewActionCountryBlock } from "@/lib/security/country-block";
import {
  prepareLaunchSchema,
  prepareSolanaTokenLaunch,
} from "@/lib/services/launchpad";
import { isLaunchpadEnabled } from "@/lib/services/launchpad/feature-flag";

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  try {
    if (checkNewActionCountryBlock(request).blocked) {
      return NextResponse.json(
        {
          error:
            "Token launches are not available in your region. Confirming or checking existing launches remains available.",
        },
        { status: 451 },
      );
    }

    if (!isLaunchpadEnabled()) {
      return NextResponse.json(
        {
          error:
            "New token launches are currently paused (LAUNCHPAD_ENABLED is off). Existing signed launches can still be confirmed.",
        },
        { status: 403 },
      );
    }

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

    const parsed = prepareLaunchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid launch payload" },
        { status: 400 },
      );
    }

    const appOrigin =
      process.env.NEXT_PUBLIC_APP_URL?.trim() ||
      request.nextUrl.origin ||
      "https://hafnir.app";

    const result = await prepareSolanaTokenLaunch(
      session.user.id,
      parsed.data,
      appOrigin,
    );

    if (!result.ok) {
      const status = result.error.startsWith("Forbidden") ? 403 : 400;
      return NextResponse.json({ error: result.error }, { status });
    }

    return NextResponse.json(result.data, { status: 201 });
  } catch (err) {
    console.error("[API][/api/launchpad/prepare] Unhandled error:", err);
    return NextResponse.json(
      {
        error:
          "Failed to prepare token launch due to an internal server error. Please try again.",
      },
      { status: 500 },
    );
  }
}
