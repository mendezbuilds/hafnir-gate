import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getPrizeCertificateByReference } from "@/lib/services/arena/season1";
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

  const payoutCert = await getPayoutCertificateByReference(cleaned);
  if (payoutCert) {
    return NextResponse.json({ certificate: payoutCert });
  }

  const prizeCert = await getPrizeCertificateByReference(cleaned);
  if (prizeCert) {
    return NextResponse.json({
      certificate: {
        referenceId: prizeCert.referenceId,
        verificationCode: prizeCert.verificationCode,
        recipientDisplayName: prizeCert.recipientDisplayName,
        amountUsd: prizeCert.amountUsd,
        platformFeeUsd: "0.00",
        netAmountUsd: prizeCert.netAmountUsd,
        title: prizeCert.title,
        subtitle: prizeCert.subtitle,
        breakdown: [],
        shareText: prizeCert.shareText,
        rank: prizeCert.rank,
        tokenName: prizeCert.tokenName,
        rewardCategory: prizeCert.title,
        rewardTypesSummary: prizeCert.subtitle ?? prizeCert.title,
        network: prizeCert.network,
        maskedDestinationAddress: prizeCert.maskedDestinationAddress,
        txSignature: prizeCert.txSignature,
        issuedAt: prizeCert.issuedAt,
        paidAt: prizeCert.paidAt,
        verified: true,
      },
    });
  }

  return NextResponse.json(
    { error: "Verified certificate not found" },
    { status: 404 },
  );
}
