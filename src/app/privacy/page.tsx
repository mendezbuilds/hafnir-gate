import Link from "next/link";
import { GlassPanel } from "@/components/ui";

export default function PrivacyPage() {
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
          <h1 className="text-2xl font-semibold text-[#f4f8fa]">Privacy Policy (Draft)</h1>
          <p className="mt-1 font-mono text-[11px] text-[#6d828e]">
            Data Controller: [Legal Entity Name] · Contact: [Privacy Email] · Effective Date: [Date]
          </p>
        </div>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-[#f4f8fa]">1. Draft Notice</h2>
          <p>
            This is a draft placeholder for legal review. Final retention periods, lawful bases,
            sub-processors, and statutory privacy rights must be inserted by counsel before launch.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-[#f4f8fa]">2. Data Processed by the App</h2>
          <p>
            Depending on how you use HAFNIR, the interface processes account identifiers (such as
            email address, username, and profile details), connected public wallet addresses,
            public on-chain transaction signatures, referral attributions, and security/rate-limit
            records. Public payout certificates hide full wallet addresses and emails.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-[#f4f8fa]">3. Regional Headers &amp; Cookies</h2>
          <p>
            Session cookies are used for authentication, and an optional referral cookie
            (`hafnir_ref`) records referral sign-ups. Request region headers may be checked to
            enforce jurisdictional restrictions.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-[#f4f8fa]">4. Retention &amp; Requests</h2>
          <p>
            Data retention policies, deletion procedures, and contact workflows for access or
            erasure requests will be specified here by counsel: [Retention &amp; Rights Text].
          </p>
        </section>

        <div className="flex flex-wrap gap-4 border-t border-white/[0.08] pt-4 text-xs text-[#84fbe0]">
          <Link href="/terms" className="hover:underline">Terms of Service</Link>
          <Link href="/risk" className="hover:underline">Risk Disclosure</Link>
        </div>
      </GlassPanel>
    </main>
  );
}
