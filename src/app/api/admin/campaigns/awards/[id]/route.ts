import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminCapability } from "@/lib/auth/authorization";
import { getServerSession } from "@/lib/auth/session";
import {
  reviewCampaignPrizeAward,
  verifyAndPayCampaignPrizeAward,
} from "@/lib/services/arena/season1";

// Note: `mark_paid` intentionally rejects/ignores any user-supplied destination address.
// Prizes can ONLY be verified against the winner's own verified Solana wallet on their account.
const adminAwardActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve") }),
  z.object({
    action: z.literal("disqualify"),
    reason: z.string().trim().min(2).max(300).optional(),
  }),
  z.object({
    action: z.literal("mark_paid"),
    txSignature: z.string().trim().min(32).max(128),
  }),
]);

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const authz = await requireAdminCapability(session.user.id);
  if (!authz.ok) {
    return NextResponse.json({ error: authz.error }, { status: authz.status });
  }

  const { id } = await context.params;
  if (!id?.trim()) {
    return NextResponse.json({ error: "Missing award ID." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  // Explicitly refuse any attempt to override the recipient destination address.
  if (
    body &&
    typeof body === "object" &&
    "destinationAddress" in body &&
    (body as Record<string, unknown>).destinationAddress !== undefined
  ) {
    return NextResponse.json(
      {
        error:
          "Destination wallet cannot be overridden. Prizes are paid only to the winner's verified linked Solana wallet.",
      },
      { status: 400 },
    );
  }

  const parsed = adminAwardActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid action payload." },
      { status: 400 },
    );
  }

  if (parsed.data.action === "approve" || parsed.data.action === "disqualify") {
    const res = await reviewCampaignPrizeAward({
      awardId: id,
      adminUserId: session.user.id,
      decision: parsed.data.action,
      reason:
        parsed.data.action === "disqualify" ? parsed.data.reason : undefined,
    });
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: res.status });
    }
    return NextResponse.json(res);
  }

  const res = await verifyAndPayCampaignPrizeAward({
    awardId: id,
    adminUserId: session.user.id,
    txSignature: parsed.data.txSignature,
  });
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: res.status });
  }
  return NextResponse.json(res);
}
