import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { GlassPanel } from "./GlassPanel";

export interface HeroBannerProps {
  eyebrow?: string;
  title: ReactNode;
  description: string;
  imageSrc?: string;
  imageAlt?: string;
  actions?: ReactNode;
  aside?: ReactNode;
  className?: string;
}

/**
 * Cinematic obsidian & emerald HAFNIR hero banner with masked right-side artwork
 * and subtle architectural grid overlay. Preserves high text contrast on the left.
 */
export function HeroBanner({
  eyebrow,
  title,
  description,
  imageSrc,
  imageAlt = "",
  actions,
  aside,
  className,
}: HeroBannerProps) {
  return (
    <GlassPanel
      variant="emerald"
      padding="none"
      className={cn(
        "relative min-h-[210px] overflow-hidden border border-[#19e6a2]/25",
        className,
      )}
    >
      {/* Subtle architectural grid */}
      <div
        aria-hidden="true"
        className="hafnir-grid-overlay pointer-events-none absolute inset-0 opacity-45"
      />

      {/* Masked atmospheric artwork on the right */}
      {imageSrc ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 hidden w-full md:block md:w-[68%] lg:w-[62%]"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageSrc}
            alt={imageAlt}
            className="h-full w-full object-cover object-center opacity-80"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#04090c] via-[#04090c]/65 to-transparent" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#030709] via-transparent to-[#030709]/40" />
        </div>
      ) : null}

      <div className="relative z-10 flex flex-col justify-between gap-6 p-6 sm:p-8 lg:flex-row lg:items-center">
        <div className="max-w-xl">
          {eyebrow ? (
            <p className="mb-2 inline-flex items-center gap-2 font-mono text-[10px] font-medium uppercase tracking-[0.22em] text-[#84fbe0]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#3ef58a] shadow-[0_0_8px_#3ef58a]" />
              {eyebrow}
            </p>
          ) : null}

          <h2 className="hafnir-display text-2xl font-bold tracking-tight text-[#f4f8fa] sm:text-3xl lg:text-4xl">
            {title}
          </h2>

          <p className="mt-2.5 max-w-md text-sm leading-relaxed text-[#a8bdc9]">
            {description}
          </p>

          {actions ? (
            <div className="mt-6 flex flex-wrap items-center gap-3">{actions}</div>
          ) : null}
        </div>

        {aside ? <div className="relative z-10 shrink-0">{aside}</div> : null}
      </div>
    </GlassPanel>
  );
}
