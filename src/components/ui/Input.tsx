import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
  leftAddon?: ReactNode;
  rightAddon?: ReactNode;
}

/**
 * Polished recessed glass input well with inner depth, lower catchlight, and emerald-ice focus halo.
 */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, hint, error, leftAddon, rightAddon, id, className, ...props },
  ref,
) {
  const inputId = id ?? props.name;

  return (
    <div className="flex flex-col gap-1.5">
      {label ? (
        <label
          htmlFor={inputId}
          className="text-xs font-medium tracking-wide text-[#d4e1e8]"
        >
          {label}
        </label>
      ) : null}
      <div
        className={cn(
          "flex h-10 items-center gap-2 rounded-xl border px-3.5 backdrop-blur-xl backdrop-saturate-150 transition-all duration-150",
          "bg-[linear-gradient(180deg,rgba(3,6,9,0.92)_0%,rgba(7,12,17,0.9)_100%)]",
          "shadow-[inset_0_1px_4px_rgba(0,0,0,0.72),inset_0_-1px_0_rgba(255,255,255,0.08),0_1px_0_rgba(255,255,255,0.08)]",
          error
            ? "border-[#f25f6b]/65 focus-within:border-[#f25f6b] focus-within:shadow-[inset_0_1px_4px_rgba(0,0,0,0.72),0_0_0_3px_rgba(242,95,107,0.16)]"
            : "border-[rgba(132,251,224,0.16)] hover:border-[rgba(132,251,224,0.28)] focus-within:border-[#19e6a2]/65 focus-within:shadow-[inset_0_1px_4px_rgba(0,0,0,0.72),0_0_0_3px_rgba(25,230,162,0.14)]",
        )}
      >
        {leftAddon ? (
          <span className="shrink-0 text-[#96aab6]">{leftAddon}</span>
        ) : null}
        <input
          ref={ref}
          id={inputId}
          className={cn(
            "w-full bg-transparent text-base md:text-sm text-[#f4f8fa] placeholder:text-[#5e727e] focus:outline-none",
            className,
          )}
          {...props}
        />
        {rightAddon ? (
          <span className="shrink-0 text-[#96aab6]">{rightAddon}</span>
        ) : null}
      </div>
      {error ? (
        <p className="text-xs text-[#ff9fa7]">{error}</p>
      ) : hint ? (
        <p className="text-xs text-[#5e727e]">{hint}</p>
      ) : null}
    </div>
  );
});
