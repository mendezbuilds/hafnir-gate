import { NextRequest, NextResponse } from "next/server";
import {
  issueCallbackState,
  readSessionFromRequest,
  verifyCsrfHeader,
  verifySameOrigin,
} from "@/lib/services/treasury-ata/auth";

export async function POST(request: NextRequest) {
  if (!verifySameOrigin(request, { requireOriginOrReferer: true })) {
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }
  const session = readSessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!verifyCsrfHeader(request, session)) {
    return NextResponse.json({ error: "Invalid CSRF token" }, { status: 403 });
  }

  const issued = await issueCallbackState(session);
  return NextResponse.json({
    ok: true,
    state: issued.state,
    stateExpiresAt: issued.exp,
  });
}
