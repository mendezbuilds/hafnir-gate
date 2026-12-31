import Link from "next/link";
import { GlassPanel } from "@/components/ui";

export default function RiskPage() {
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
          <h1 className="text-2xl font-semibold text-[#f4f8fa]">Risk Disclosure (Draft)</h1>
          <p className="mt-1 font-mono text-[11px] text-[#6d828e]">
            Operator: [Legal Entity Name] · Contact: [Contact Email] · Effective Date: [Date]
          </p>
        </div>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-[#f4f8fa]">1. Loss of Value</h2>
          <p>
            Digital assets and newly launched tokens are highly volatile and may lose all value.
            Do not trade funds you cannot afford to lose. Nothing on HAFNIR is financial, legal,
            or tax advice.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-[#f4f8fa]">2. On-Chain &amp; Smart Contract Risks</h2>
          <p>
            Transactions executed on public blockchains are irreversible. Third-party protocols,
            liquidity pools, bonding curves, RPC providers, and wallets carry technical risks,
            slippage, and potential outages.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-[#f4f8fa]">3. Token Launchpad Risks</h2>
          <p>
            Any user may launch tokens through supported protocols. Token listings and discovery
            feeds do not represent endorsement, audit, or verification of token value or team
            integrity.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-[#f4f8fa]">4. Wallet Responsibility</h2>
          <p>
            Because HAFNIR is non-custodial, loss of wallet seed phrases, compromised devices, or
            signing malicious transactions cannot be reversed by HAFNIR.
          </p>
        </section>

        <div className="flex flex-wrap gap-4 border-t border-white/[0.08] pt-4 text-xs text-[#84fbe0]">
          <Link href="/terms" className="hover:underline">Terms of Service</Link>
          <Link href="/privacy" className="hover:underline">Privacy Policy</Link>
        </div>
      </GlassPanel>
    </main>
  );
}
