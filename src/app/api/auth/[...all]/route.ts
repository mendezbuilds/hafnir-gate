import { toNextJsHandler } from "better-auth/next-js";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth/auth";
import { runWithOtpDeliveryTracking } from "@/lib/auth/otp-delivery";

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
  const { result: response, deliveryError } = await runWithOtpDeliveryTracking(
    () => handler.POST(request),
  );
  if (deliveryError && response.ok) {
    return NextResponse.json(
      {
        code: "EMAIL_DELIVERY_FAILED",
        message:
          "Unable to send verification email right now. Please try again.",
      },
      { status: 502 },
    );
  }
  return response;
}
