import { NextResponse } from "next/server";
import { HAFNIR_COMPETITIONS } from "@/lib/services/leaderboard";

export async function GET() {
  return NextResponse.json({
    competitions: HAFNIR_COMPETITIONS,
  });
}
