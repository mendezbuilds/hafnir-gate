import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { HafnirLogo } from "@/components/brand/HafnirLogo";

interface AuthBackdropProps {
  children: ReactNode;
  showHeader?: boolean;
  backHref?: string;
  backLabel?: string;
}

/**
 * Obsidian and emerald-ice light-beam stage matching the HAFNIR authentication reference.
 */
export function AuthBackdrop({
  children,
  showHeader = false,
  backHref = "/login",
  backLabel = "Back to sign in",
}: AuthBackdropProps) {
  return (
    <div className="relative flex min-h-screen w-full flex-col overflow-hidden bg-[#020406]">
      {/* Architectural diagonal emerald-ice light shafts & obsidian depth */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        {/* Top-right emerald-ice diffusion */}
        <div className="absolute right-[-6%] top-[-14%] h-[520px] w-[520px] rounded-full bg-[radial-gradient(circle,rgba(25,230,162,0.22)_0%,rgba(16,120,90,0.08)_45%,transparent_72%)] blur-[90px]" />

        {/* Bottom-left cool emerald-silver mist */}
        <div className="absolute bottom-[-18%] left-[-8%] h-[440px] w-[440px] rounded-full bg-[radial-gradient(circle,rgba(111,247,203,0.1)_0%,rgba(20,60,55,0.06)_50%,transparent_75%)] blur-[100px]" />

        {/* Diagonal crystalline light beam 1 */}
        <div className="absolute left-[18%] top-[-20%] h-[140%] w-48 rotate-[26deg] bg-gradient-to-b from-transparent via-[#19e6a2]/[0.06] to-transparent blur-2xl" />

        {/* Diagonal crystalline light beam 2 */}
        <div className="absolute right-[16%] top-[-15%] h-[135%] w-64 -rotate-[22deg] bg-gradient-to-b from-transparent via-[#84fbe0]/[0.055] to-transparent blur-3xl" />
      </div>

      {showHeader ? (
        <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between px-6 pt-6 sm:px-10 sm:pt-8">
          <Link href="/login" aria-label="HAFNIR Home">
            <HafnirLogo size="md" />
          </Link>
          <Link
            href={backHref}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.03] px-3.5 py-1.5 text-xs font-medium text-[#96aab6] backdrop-blur-md transition-colors hover:border-white/[0.2] hover:text-[#f4f8fa]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{backLabel}</span>
          </Link>
        </header>
      ) : null}

      <main className="relative z-10 flex flex-1 items-center justify-center px-4 py-8 sm:px-8">
        {children}
      </main>
    </div>
  );
}
