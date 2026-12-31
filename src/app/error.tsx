"use client";

import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { Button, GlassPanel } from "@/components/ui";

export default function RootError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="mx-auto flex min-h-[70vh] max-w-md items-center justify-center px-6 py-16">
      <GlassPanel padding="lg" className="w-full space-y-4 text-center">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl border border-rose-500/40 bg-rose-500/10 text-rose-300">
          <AlertCircle className="h-5 w-5" />
        </div>
        <h1 className="text-lg font-semibold text-[#f4f8fa]">Unable to load page</h1>
        <p className="text-xs leading-relaxed text-[#96aab6]">
          Something went wrong while loading this screen. Please try again.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button variant="primary" size="sm" onClick={() => reset()}>
            Retry
          </Button>
          <Link href="/dashboard">
            <Button variant="glass" size="sm">
              Go to Dashboard
            </Button>
          </Link>
        </div>
      </GlassPanel>
    </main>
  );
}
