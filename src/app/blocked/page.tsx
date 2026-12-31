import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { GlassPanel } from "@/components/ui";

export default function BlockedRegionPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl items-center justify-center px-6 py-16">
      <GlassPanel padding="lg" className="w-full space-y-4 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-500/35 bg-amber-500/10 text-amber-300">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h1 className="text-xl font-semibold text-[#f4f8fa]">
          Not Available in Your Region
        </h1>
        <p className="text-sm leading-relaxed text-[#96aab6]">
          HAFNIR is not currently available in your jurisdiction. If you already
          submitted an on-chain transaction, it can still be confirmed on the
          blockchain directly using your wallet.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-4 pt-2 text-xs text-[#84fbe0]">
          <Link href="/terms" className="hover:underline">
            Terms of Service
          </Link>
          <Link href="/privacy" className="hover:underline">
            Privacy Policy
          </Link>
          <Link href="/risk" className="hover:underline">
            Risk Disclosure
          </Link>
        </div>
      </GlassPanel>
    </main>
  );
}
