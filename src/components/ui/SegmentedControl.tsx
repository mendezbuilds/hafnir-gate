"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  badge?: ReactNode;
  disabled?: boolean;
}

export interface SegmentedControlProps<T extends string> {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
  size?: "sm" | "md";
  tone?: "default" | "trade";
  className?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel = "Options",
  size = "sm",
  tone = "default",
  className,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex items-center gap-1 rounded-xl border border-white/[0.08] bg-[#04070a]/85 p-1",
        className,
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        const tradeBuy = tone === "trade" && opt.value === "buy";
        const tradeSell = tone === "trade" && opt.value === "sell";

        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={opt.disabled}
            onClick={() => onChange(opt.value)}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-all duration-150 cursor-pointer",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#19e6a2]/60",
              "disabled:opacity-45 disabled:pointer-events-none",
              size === "sm" ? "min-h-[32px] px-3 text-xs" : "min-h-[38px] px-4 text-sm",
              active
                ? tradeBuy
                  ? "bg-[#19e6a2]/18 text-[#3ef58a] border border-[#19e6a2]/45 shadow-[inset_0_1px_0_rgba(132,251,224,0.2)]"
                  : tradeSell
                    ? "bg-[#f25f6b]/18 text-[#ff8791] border border-[#f25f6b]/45 shadow-[inset_0_1px_0_rgba(255,159,167,0.2)]"
                    : "bg-[#19e6a2]/14 text-[#f4f8fa] border border-[#19e6a2]/35 shadow-[inset_0_1px_0_rgba(132,251,224,0.18)]"
                : "border border-transparent text-[#8fa3ae] hover:text-[#f4f8fa] hover:bg-white/[0.04]",
            )}
          >
            <span>{opt.label}</span>
            {opt.badge}
          </button>
        );
      })}
    </div>
  );
}
