import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { checkDistributedRateLimit } from "@/lib/services/rate-limit/distributed";
import {
  attributeReferralBodySchema,
  attributeReferralToUser,
} from "@/lib/services/referrals";

const REFERRAL_COOKIE_NAME = "hafnir_ref";
const REFERRAL_ATTR_RATE_LIMIT_MAX = 10;
const REFERRAL_ATTR_RATE_LIMIT_WINDOW_MS = 60_000;

function withClearedReferralCookie(response: NextResponse): NextResponse {
  response.cookies.set(REFERRAL_COOKIE_NAME, "", {
    path: "/",
    maxAge: 0,
    sameSite: "lax",
  });
  return response;
}

export async function POST(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rl = await checkDistributedRateLimit({
    scope: "referral:attribute",
    identifier: session.user.id,
    maxRequests: REFERRAL_ATTR_RATE_LIMIT_MAX,
    windowMs: REFERRAL_ATTR_RATE_LIMIT_WINDOW_MS,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error: rl.unavailable
          ? "Rate limiter unavailable. Please try again shortly."
          : "Referral attribution rate limit exceeded. Try again shortly.",
      },
      {
        status: rl.unavailable ? 503 : 429,
        headers: { "Retry-After": String(rl.retryAfterSec) },
      },
    );
  }

  let rawCode: string | undefined;
  const rawText = await request.text().catch(() => "");

  if (rawText.trim().length > 0) {
    let body: unknown;
    try {
      body = JSON.parse(rawText);
    } catch {
      return withClearedReferralCookie(
        NextResponse.json({ error: "Invalid JSON body" }, { status: 400 }),
      );
    }

    const parsed = attributeReferralBodySchema.safeParse(body);
    if (!parsed.success) {
      return withClearedReferralCookie(
        NextResponse.json(
          {
            error:
              parsed.error.issues[0]?.message ?? "Invalid referral payload",
          },
          { status: 400 },
        ),
      );
    }
    rawCode = parsed.data.code;
  } else {
    const cookieVal = request.cookies.get(REFERRAL_COOKIE_NAME)?.value;
    if (!cookieVal) {
      return NextResponse.json(
        { error: "Referral code is required" },
        { status: 400 },
      );
    }
    const parsed = attributeReferralBodySchema.safeParse({ code: cookieVal });
    if (!parsed.success) {
      return withClearedReferralCookie(
        NextResponse.json(
          {
            error:
              parsed.error.issues[0]?.message ?? "Invalid referral payload",
          },
          { status: 400 },
        ),
      );
    }
    rawCode = parsed.data.code;
  }

  try {
    const result = await attributeReferralToUser({
      referredUserId: session.user.id,
      code: rawCode,
    });
    if (!result.ok) {
      return withClearedReferralCookie(
        NextResponse.json(
          { error: result.error },
          { status: result.status },
        ),
      );
    }
    return withClearedReferralCookie(
      NextResponse.json(
        { attributed: true, attribution: result.attribution },
        { status: 201 },
      ),
    );
  } catch (err) {
    console.error("[HAFNIR Referral Attribute API] Failed:", err);
    return NextResponse.json(
      { error: "Failed to record referral attribution" },
      { status: 500 },
    );
  }
}
