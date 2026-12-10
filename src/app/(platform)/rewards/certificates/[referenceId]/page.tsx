import Link from "next/link";
import { PageContainer } from "@/components/layout/PageContainer";
import { GlassPanel } from "@/components/ui";
import { PayoutCertificateView } from "@/features/rewards/components/PayoutCertificateView";
import { getPayoutCertificateByReference } from "@/lib/services/rewards";

export default async function PayoutCertificatePage({
  params,
}: {
  params: Promise<{ referenceId: string }>;
}) {
  const { referenceId } = await params;
  const certificate = await getPayoutCertificateByReference(referenceId);

  if (!certificate) {
    return (
      <PageContainer className="gap-4">
        <GlassPanel padding="lg" className="mx-auto max-w-lg text-center">
          <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#f0b44c]">
            CERTIFICATE UNAVAILABLE
          </p>
          <h2 className="mt-2 text-lg font-semibold text-[#f4f8fa]">
            Verified Payout Certificate Not Found
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-[#96aab6]">
            HAFNIR issues official payout certificates only after a payout
            reaches verified on-chain settlement. Pending, processing, or
            failed payouts do not have certificates.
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
