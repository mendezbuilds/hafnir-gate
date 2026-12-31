import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { requireNotSuspended } from "@/lib/auth/authorization";
import { getServerSession } from "@/lib/auth/session";
import { checkNewActionCountryBlock } from "@/lib/security/country-block";
import { checkDistributedRateLimit } from "@/lib/services/rate-limit/distributed";
import {
  createPayoutRequest,
  isPayoutsEnabled,
} from "@/lib/services/rewards";

export async function POST(request: NextRequest) {
  if (checkNewActionCountryBlock(request).blocked) {
    return NextResponse.json(
      {
        error: "Payout requests are not available in your region.",
      },
      { status: 451 },
    );
  }

  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const authz = await requireNotSuspended(session.user.id);
  if (!authz.ok) {
    return NextResponse.json({ error: authz.error }, { status: authz.status });
  }

  if (!isPayoutsEnabled()) {
    return NextResponse.json(
      {
        error:
          "Payout requests are currently disabled (PAYOUTS_ENABLED is off).",
      },
      { status: 403 },
    );
  }

  const rl = await checkDistributedRateLimit({
    scope: "rewards:payout",
    identifier: session.user.id,
    maxRequests: 5,
    windowMs: 60_000,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many payout requests. Please wait a minute and try again." },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const res = await createPayoutRequest({
    userId: session.user.id,
    input: body,
  });

  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: res.status });
  }

  return NextResponse.json(
    { payout: res.payout, duplicate: res.duplicate },
    { status: res.duplicate ? 200 : 201 },
  );
}
