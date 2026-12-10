import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import {
  attributeReferralBodySchema,
  attributeReferralToUser,
} from "@/lib/services/referrals";

const REFERRAL_COOKIE_NAME = "hafnir_ref";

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
