import Link from "next/link";
import { GlassPanel } from "@/components/ui";

export default function TermsPage() {
  return (
    <main className="mx-auto max-w-3xl space-y-6 px-6 py-12">
      <div className="flex items-center justify-between gap-4">
        <Link href="/dashboard" className="font-mono text-xs text-[#84fbe0] hover:underline">
          ← Back to HAFNIR
        </Link>
        <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-amber-200">
          Draft — Pending Legal Review
        </span>
      </div>

      <GlassPanel padding="lg" className="space-y-5 text-sm leading-relaxed text-[#b9ccd6]">
        <div>
          <h1 className="text-2xl font-semibold text-[#f4f8fa]">Terms of Service (Draft)</h1>
          <p className="mt-1 font-mono text-[11px] text-[#6d828e]">
            Operator: [Legal Entity Name] · Contact: [Contact Email] · Effective Date: [Date]
          </p>
        </div>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-[#f4f8fa]">1. Overview</h2>
          <p>
            This draft summarizes key terms for using the HAFNIR web interface. It has not yet
            been finalized by legal counsel and must be reviewed and completed before public launch.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-[#f4f8fa]">2. Non-Custodial Interface</h2>
          <p>
            HAFNIR does not take custody of user wallets, private keys, or digital assets. You
            review and sign blockchain transactions directly in your own wallet.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-[#f4f8fa]">3. Eligibility &amp; Restricted Regions</h2>
          <p>
            Access to new actions may be restricted in certain jurisdictions as configured by
            [Legal Entity Name] and applicable law. Users are responsible for complying with laws
            in their jurisdiction.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-[#f4f8fa]">4. Rewards, Campaigns &amp; Disqualification</h2>
          <p>
            Rewards, referrals, and seasonal campaign prizes are subject to verification,
            anti-abuse checks, and manual payout review. Wash trading, self-trading, or suspended
            accounts may be held or disqualified.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-[#f4f8fa]">5. Governing Law &amp; Changes</h2>
          <p>
            Governing law, dispute resolution, limitation of liability, and update procedures will
            be defined here by counsel: [Jurisdiction / Legal Counsel Text].
          </p>
        </section>

        <div className="flex flex-wrap gap-4 border-t border-white/[0.08] pt-4 text-xs text-[#84fbe0]">
          <Link href="/privacy" className="hover:underline">Privacy Policy</Link>
          <Link href="/risk" className="hover:underline">Risk Disclosure</Link>
        </div>
      </GlassPanel>
    </main>
  );
}
