import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type BadgeVariant =
  | "emerald"
  | "silver"
  | "positive"
  | "negative"
  | "warning"
  | "neutral";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  dot?: boolean;
}

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  emerald:
    "bg-[#19e6a2]/12 text-[#6ff7cb] border-[#19e6a2]/30",
  silver:
    "bg-[#c8d6de]/10 text-[#c8d6de] border-[#c8d6de]/20",
  positive:
    "bg-[#19e6a2]/10 text-[#19e6a2] border-[#19e6a2]/25",
  negative:
    "bg-[#f25f6b]/12 text-[#ff8a93] border-[#f25f6b]/25",
  warning:
    "bg-[#f0b44c]/12 text-[#f6cb78] border-[#f0b44c]/25",
  neutral:
    "bg-white/[0.05] text-[#8fa3ae] border-white/[0.08]",
};

const DOT_CLASSES: Record<BadgeVariant, string> = {
  emerald: "bg-[#19e6a2]",
  silver: "bg-[#c8d6de]",
  positive: "bg-[#19e6a2]",
  negative: "bg-[#f25f6b]",
  warning: "bg-[#f0b44c]",
  neutral: "bg-[#8fa3ae]",
};

/**
 * Compact status or metric pill badge.
 */
export function Badge({
  variant = "neutral",
  dot = false,
  className,
  children,
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-wide",
        VARIANT_CLASSES[variant],
        className,
      )}
      {...props}
    >
      {dot ? (
        <span className={cn("h-1.5 w-1.5 rounded-full", DOT_CLASSES[variant])} aria-hidden="true" />
      ) : null}
      {children}
    </span>
  );
}
