import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireNotSuspended } from "@/lib/auth/authorization";
import { getServerSession } from "@/lib/auth/session";
import {
  addPerpToWatchlist,
  addSpotToWatchlist,
  listUserWatchlist,
  removeFromWatchlist,
  trackPerpMarket,
  trackPerpMarketSchema,
  trackSpotAsset,
  trackSpotAssetSchema,
} from "@/lib/services/market-persistence";

const addWatchlistSchema = z.discriminatedUnion("kind", [
  trackSpotAssetSchema.extend({ kind: z.literal("spot") }),
  trackPerpMarketSchema.extend({ kind: z.literal("perp") }),
]);

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const res = await listUserWatchlist(session.user.id);
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: 500 });
  }

  return NextResponse.json({ entries: res.data });
}

export async function POST(request: NextRequest) {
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

  const parsed = addWatchlistSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid watchlist payload" },
      { status: 400 },
    );
  }

  if (parsed.data.kind === "spot") {
    const tracked = await trackSpotAsset(session.user.id, parsed.data);
    if (!tracked.ok) {
      return NextResponse.json({ error: tracked.error }, { status: 400 });
    }
    const added = await addSpotToWatchlist(
      session.user.id,
      tracked.data.asset.id,
    );
    if (!added.ok) {
      return NextResponse.json({ error: added.error }, { status: 400 });
    }
    return NextResponse.json(
      { id: added.data.id, created: added.data.created },
      { status: added.data.created ? 201 : 200 },
    );
  }

  const trackedPerp = await trackPerpMarket(session.user.id, parsed.data);
  if (!trackedPerp.ok) {
    return NextResponse.json({ error: trackedPerp.error }, { status: 400 });
  }
  const addedPerp = await addPerpToWatchlist(
    session.user.id,
    trackedPerp.data.market.id,
  );
  if (!addedPerp.ok) {
    return NextResponse.json({ error: addedPerp.error }, { status: 400 });
  }

  return NextResponse.json(
    { id: addedPerp.data.id, created: addedPerp.data.created },
    { status: addedPerp.data.created ? 201 : 200 },
  );
}

export async function DELETE(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const authz = await requireNotSuspended(session.user.id);
  if (!authz.ok) {
    return NextResponse.json({ error: authz.error }, { status: authz.status });
  }

  const id = request.nextUrl.searchParams.get("id")?.trim();
  if (!id) {
    return NextResponse.json(
      { error: "Watchlist entry id is required" },
      { status: 400 },
    );
  }

  const removed = await removeFromWatchlist(session.user.id, id);
  if (!removed.ok) {
    return NextResponse.json({ error: removed.error }, { status: 500 });
  }

  return NextResponse.json({ removed: removed.data.removed });
}
