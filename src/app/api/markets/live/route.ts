import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getLiveActivityUpdatesSince } from "@/lib/services/bonding-activity-engine";

const querySchema = z.object({
  network: z.literal("solana").default("solana"),
  since: z.coerce.number().int().nonnegative().default(0),
});

/**
 * Lightweight incremental live-delta endpoint for Trenches.
 * Returns only recent activity/trade snapshots updated since `since` without
 * triggering RPC calls or full-catalog database queries.
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const parsed = querySchema.safeParse({
    network: sp.get("network") ?? undefined,
    since: sp.get("since") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid live query parameters" },
      { status: 400 },
    );
  }

  const nowMs = Date.now();
  const updates = getLiveActivityUpdatesSince(parsed.data.since, nowMs);

  return NextResponse.json({
    network: parsed.data.network,
    updates,
    serverTimeMs: nowMs,
  });
}
