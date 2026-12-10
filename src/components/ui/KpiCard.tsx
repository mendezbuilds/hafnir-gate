import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { GlassPanel } from "./GlassPanel";

export interface KpiCardProps {
  label: string;
  value: string;
  delta?: string;
  deltaTone?: "positive" | "negative" | "neutral";
  sublabel?: string;
  icon?: ReactNode;
  trailing?: ReactNode;
  className?: string;
}

const DELTA_TONE_CLASSES = {
  positive: "text-[#3ef58a]",
  negative: "text-[#f25f6b]",
  neutral: "text-[#93a7b3]",
} as const;

/**
 * Financial KPI summary card with tabular numerals, inner specular highlight, and optional icon/trailing slot.
 */
export function KpiCard({
  label,
  value,
  delta,
  deltaTone = "neutral",
  sublabel,
  icon,
  trailing,
  className,
}: KpiCardProps) {
  return (
    <GlassPanel
      interactive
      className={cn("flex items-end justify-between gap-4", className)}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {icon ? (
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-[#19e6a2]/20 bg-[#19e6a2]/10 text-[#84fbe0]">
              {icon}
            </span>
          ) : null}
          <p className="text-xs font-medium tracking-wide text-[#93a7b3]">{label}</p>
        </div>
        <div className="mt-2.5 flex items-baseline gap-2.5">
          <span className="text-2xl font-semibold tracking-tight text-[#f3f7f9] tabular-nums">
            {value}
          </span>
          {delta ? (
            <span
              className={cn(
                "text-xs font-medium tabular-nums",
                DELTA_TONE_CLASSES[deltaTone],
              )}
            >
              {delta}
            </span>
          ) : null}
        </div>
        {sublabel ? (
          <p className="mt-1.5 text-xs text-[#5d707b]">{sublabel}</p>
        ) : null}
      </div>
      {trailing ? <div className="shrink-0">{trailing}</div> : null}
    </GlassPanel>
  );
}
