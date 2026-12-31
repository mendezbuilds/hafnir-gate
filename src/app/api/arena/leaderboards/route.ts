import { connection, NextResponse } from "next/server";
import { z } from "zod";
import { getArenaPointsLeaderboard } from "@/lib/services/arena/service";

const querySchema = z.object({
  period: z.enum(["daily", "weekly", "seasonal"]).default("seasonal"),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export async function GET(request: Request) {
  await connection();
  try {
    const { searchParams } = new URL(request.url);
    const parsed = querySchema.safeParse({
      period: searchParams.get("period") ?? undefined,
      limit: searchParams.get("limit") ?? undefined,
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid leaderboard query parameters" },
        { status: 400 },
      );
    }

    const data = await getArenaPointsLeaderboard(parsed.data);
    return NextResponse.json(data);
  } catch (err) {
    console.error("[API][/api/arena/leaderboards] Error:", err);
    return NextResponse.json(
      { error: "Failed to load Arena leaderboard" },
      { status: 500 },
    );
  }
}
