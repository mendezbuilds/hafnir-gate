"use client";

import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { Button, GlassPanel } from "@/components/ui";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body className="flex min-h-screen items-center justify-center bg-[#020507] px-6 py-16 text-[#f4f8fa]">
        <GlassPanel padding="lg" className="w-full max-w-md space-y-4 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl border border-rose-500/40 bg-rose-500/10 text-rose-300">
            <AlertCircle className="h-5 w-5" />
          </div>
          <h1 className="text-lg font-semibold">Something went wrong</h1>
          <p className="text-xs leading-relaxed text-[#96aab6]">
            An unexpected error interrupted this page. Your wallet and on-chain
            assets are not affected.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button variant="primary" size="sm" onClick={() => reset()}>
              Try again
            </Button>
            <Link href="/dashboard">
              <Button variant="glass" size="sm">
                Return home
              </Button>
            </Link>
          </div>
        </GlassPanel>
      </body>
    </html>
  );
}
