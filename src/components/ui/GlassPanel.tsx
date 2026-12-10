import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type GlassPanelVariant =
  | "default"
  | "elevated"
  | "emerald"
  | "nested"
  | "subtle";
export type GlassPanelPadding = "none" | "sm" | "md" | "lg";

export interface GlassPanelProps extends HTMLAttributes<HTMLDivElement> {
  variant?: GlassPanelVariant;
  padding?: GlassPanelPadding;
  interactive?: boolean;
}

const VARIANT_CLASSES: Record<GlassPanelVariant, string> = {
  default: "hafnir-glass",
  elevated: "hafnir-glass-elevated",
  emerald: "hafnir-glass-emerald",
  nested: "hafnir-glass-nested",
  subtle:
    "bg-[rgba(10,18,22,0.5)] backdrop-blur-md border border-[rgba(111,247,203,0.16)] shadow-[inset_0_1px_0_0_rgba(168,255,232,0.12)]",
};

const PADDING_CLASSES: Record<GlassPanelPadding, string> = {
  none: "",
  sm: "p-3.5",
  md: "p-5",
  lg: "p-6 sm:p-7",
};

/**
 * Layered liquid-glass surface container with specular edge highlights and curved reflections.
 */
export function GlassPanel({
  variant = "default",
  padding = "md",
  interactive = false,
  className,
  children,
  ...props
}: GlassPanelProps) {
  return (
    <div
      className={cn(
        "rounded-2xl transition-all duration-200",
        VARIANT_CLASSES[variant],
        PADDING_CLASSES[padding],
        interactive &&
          "hover:-translate-y-[1px] hover:shadow-[inset_0_1px_0_0_rgba(180,255,236,0.28),0_24px_52px_-18px_rgba(0,0,0,0.92),0_0_24px_-12px_rgba(25,230,162,0.18)]",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
