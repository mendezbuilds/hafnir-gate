import Link from "next/link";
import { PageContainer } from "@/components/layout/PageContainer";
import { GlassPanel } from "@/components/ui";
import { PayoutCertificateView } from "@/features/rewards/components/PayoutCertificateView";
import { getPrizeCertificateByReference } from "@/lib/services/arena/season1";
import { getPayoutCertificateByReference } from "@/lib/services/rewards";
import type { PayoutCertificateRecord } from "@/lib/services/rewards/types";

export default async function PayoutCertificatePage({
  params,
}: {
  params: Promise<{ referenceId: string }>;
}) {
  const { referenceId } = await params;

  let certificate: PayoutCertificateRecord | null =
    await getPayoutCertificateByReference(referenceId);

  if (!certificate) {
    const prizeCert = await getPrizeCertificateByReference(referenceId);
    if (prizeCert) {
      certificate = {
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
      };
    }
  }

  if (!certificate) {
    return (
      <PageContainer className="gap-4">
        <GlassPanel padding="lg" className="mx-auto max-w-lg text-center">
          <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#f0b44c]">
            CERTIFICATE UNAVAILABLE
          </p>
          <h2 className="mt-2 text-lg font-semibold text-[#f4f8fa]">
            Verified Certificate Not Found
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-[#96aab6]">
            HAFNIR issues official certificates only after a payout or campaign
            prize reaches verified on-chain settlement. Pending, processing,
            disqualified, or failed payments do not have certificates.
          </p>
          <Link
            href="/rewards"
            className="mt-4 inline-flex items-center rounded-xl border border-[#19e6a2]/35 bg-[#19e6a2]/14 px-4 py-2 text-xs font-semibold text-[#84fbe0]"
          >
            Return to Rewards &amp; Payouts
          </Link>
        </GlassPanel>
      </PageContainer>
    );
  }

  return (
    <PageContainer className="gap-4">
      <PayoutCertificateView certificate={certificate} />
    </PageContainer>
  );
}
