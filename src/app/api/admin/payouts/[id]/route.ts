import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminCapability } from "@/lib/auth/authorization";
import { getServerSession } from "@/lib/auth/session";
import {
  adminConfirmAndMarkPayoutPaid,
  recordPayoutStateTransition,
} from "@/lib/services/rewards";

const adminPayoutActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve") }),
  z.object({
    action: z.literal("reject"),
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
    return NextResponse.json({ error: "Missing payout ID." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = adminPayoutActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid action payload." },
      { status: 400 },
    );
  }

  if (parsed.data.action === "approve") {
    const res = await recordPayoutStateTransition({
      payoutRequestId: id,
      toStatus: "approved",
      actorType: "admin",
      actorId: session.user.id,
      note: "Approved by administrator.",
    });
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: 409 });
    }
    return NextResponse.json({ ok: true, status: res.status });
  }

  if (parsed.data.action === "reject") {
    const res = await recordPayoutStateTransition({
      payoutRequestId: id,
      toStatus: "rejected",
      actorType: "admin",
      actorId: session.user.id,
      rejectionReason: parsed.data.reason ?? "Rejected by administrator.",
    });
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: 409 });
    }
    return NextResponse.json({ ok: true, status: res.status });
  }

  // mark_paid: verifies Solana mainnet USDC transfer on-chain before marking paid & issuing certificate
  const res = await adminConfirmAndMarkPayoutPaid({
    payoutRequestId: id,
    adminUserId: session.user.id,
    txSignature: parsed.data.txSignature,
  });
  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: res.status });
  }

  return NextResponse.json({
    ok: true,
    status: res.status,
    certificateReferenceId: res.certificateReferenceId,
  });
}
