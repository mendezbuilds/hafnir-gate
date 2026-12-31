import Link from "next/link";
import { Button, GlassPanel } from "@/components/ui";

export default function NotFoundPage() {
  return (
    <main className="mx-auto flex min-h-[70vh] max-w-md items-center justify-center px-6 py-16">
      <GlassPanel padding="lg" className="w-full space-y-4 text-center">
        <p className="font-mono text-xs font-semibold uppercase tracking-[0.22em] text-[#84fbe0]">
          404
        </p>
        <h1 className="text-xl font-semibold text-[#f4f8fa]">Page Not Found</h1>
        <p className="text-xs leading-relaxed text-[#96aab6]">
          The page you requested does not exist or may have moved.
        </p>
        <Link href="/dashboard" className="inline-block pt-1">
          <Button variant="primary" size="sm">
            Back to Dashboard
          </Button>
        </Link>
      </GlassPanel>
    </main>
  );
}
