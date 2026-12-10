import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { requireNotSuspended } from "@/lib/auth/authorization";
import { getServerSession } from "@/lib/auth/session";
import {
  getUserMarketPreference,
  preferredChainSchema,
  updateUserMarketPreference,
} from "@/lib/services/market-persistence";

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({
      preferredMarketChain: "all",
      isAuthenticated: false,
    });
  }

  const res = await getUserMarketPreference(session.user.id);
  if (!res.ok) {
    return NextResponse.json({
      preferredMarketChain: "all",
      isAuthenticated: true,
    });
  }

  return NextResponse.json({
    preferredMarketChain: res.data.preferredMarketChain,
    isAuthenticated: true,
  });
}

export async function PATCH(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const authz = await requireNotSuspended(session.user.id);
  if (!authz.ok) {
    return NextResponse.json({ error: authz.error }, { status: authz.status });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = preferredChainSchema.safeParse(
    (body as { preferredMarketChain?: unknown } | null)?.preferredMarketChain,
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Unsupported preferredMarketChain value" },
      { status: 400 },
    );
  }

  const updated = await updateUserMarketPreference(session.user.id, parsed.data);
  if (!updated.ok) {
    return NextResponse.json({ error: updated.error }, { status: 500 });
  }

  return NextResponse.json({
    preferredMarketChain: updated.data.preferredMarketChain,
    isAuthenticated: true,
  });
}
