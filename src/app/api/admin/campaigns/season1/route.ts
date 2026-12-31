import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminCapability } from "@/lib/auth/authorization";
import { getServerSession } from "@/lib/auth/session";
import {
  getAdminSeason1Overview,
  updateSeason1StartDate,
} from "@/lib/services/arena/season1";

const updateStartSchema = z.object({
  startsAt: z.string().datetime({ offset: true }),
});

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
    const overview = await getAdminSeason1Overview();
    if (!overview) {
      return NextResponse.json(
        { error: "Season 1 campaign not initialized." },
        { status: 404 },
      );
    }
    return NextResponse.json(overview);
  } catch (err) {
    console.error("[HAFNIR Admin Campaigns] GET failed:", err);
    return NextResponse.json(
      { error: "Unable to load Season 1 admin overview." },
      { status: 500 },
    );
  }
}

export async function PATCH(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const authz = await requireAdminCapability(session.user.id);
  if (!authz.ok) {
    return NextResponse.json({ error: authz.error }, { status: authz.status });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = updateStartSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Provide a valid ISO UTC timestamp for startsAt." },
      { status: 400 },
    );
  }

  const res = await updateSeason1StartDate({
    startsAtIso: parsed.data.startsAt,
  });
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: res.status });
  }

  return NextResponse.json(res);
}
