import { toNextJsHandler } from "better-auth/next-js";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth/auth";

function handleUnconfiguredDb() {
  return NextResponse.json(
    {
      error: "DATABASE_URL is not configured",
      message:
        "Authentication backend requires Neon DATABASE_URL and BETTER_AUTH_SECRET in .env.local.",
    },
    { status: 503 },
  );
}

export async function GET(request: NextRequest) {
  if (!process.env.DATABASE_URL) {
    return handleUnconfiguredDb();
  }
  const handler = toNextJsHandler(getAuth());
  return handler.GET(request);
}

export async function POST(request: NextRequest) {
  if (!process.env.DATABASE_URL) {
    return handleUnconfiguredDb();
  }
  const handler = toNextJsHandler(getAuth());
  return handler.POST(request);
}
