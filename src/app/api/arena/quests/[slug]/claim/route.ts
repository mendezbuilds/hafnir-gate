import { NextResponse } from "next/server";

/**
 * Special USDC quests are not launching. Keep this endpoint permanently disabled (410 Gone).
 */
export async function POST() {
  return NextResponse.json(
    { error: "Special quests are not available." },
    { status: 410 },
  );
}
