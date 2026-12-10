import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import {
  getReferralListForUser,
  referralListQuerySchema,
} from "@/lib/services/referrals";

export async function GET(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sp = request.nextUrl.searchParams;
  const parsed = referralListQuerySchema.safeParse({
    page: sp.get("page") ?? undefined,
    limit: sp.get("limit") ?? undefined,
    status: sp.get("status") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid referral list query parameters",
        issues: parsed.error.issues,
      },
      { status: 400 },
    );
  }

  try {
    const list = await getReferralListForUser(session.user.id, parsed.data);
    return NextResponse.json(list);
  } catch (err) {
    console.error("[HAFNIR Referral List API] Failed:", err);
    return NextResponse.json(
      { error: "Failed to load referral list" },
      { status: 500 },
    );
  }
}
