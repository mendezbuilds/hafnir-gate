import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getPayoutCertificateByReference } from "@/lib/services/rewards";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ referenceId: string }> },
) {
  const { referenceId } = await context.params;
  const cleaned = referenceId?.trim();
  if (!cleaned || cleaned.length > 64) {
    return NextResponse.json(
      { error: "Invalid certificate reference ID" },
      { status: 400 },
    );
  }

  const certificate = await getPayoutCertificateByReference(cleaned);
  if (!certificate) {
    return NextResponse.json(
      { error: "Verified payout certificate not found" },
      { status: 404 },
    );
  }

  return NextResponse.json({ certificate });
}
