"use client";

import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { PageContainer } from "@/components/layout/PageContainer";
import { Button, GlassPanel } from "@/components/ui";

export default function PlatformError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <PageContainer className="py-12">
      <GlassPanel padding="lg" className="mx-auto max-w-md space-y-4 text-center">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl border border-rose-500/40 bg-rose-500/10 text-rose-300">
          <AlertCircle className="h-5 w-5" />
        </div>
        <h2 className="text-lg font-semibold text-[#f4f8fa]">
          Unable to load this section
        </h2>
        <p className="text-xs leading-relaxed text-[#96aab6]">
          A temporary error occurred while fetching data. Your wallet and
          on-chain transactions are safe.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button variant="primary" size="sm" onClick={() => reset()}>
            Retry
          </Button>
          <Link href="/dashboard">
            <Button variant="glass" size="sm">
              Dashboard
            </Button>
          </Link>
        </div>
      </GlassPanel>
    </PageContainer>
  );
}
