import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type ButtonVariant = "primary" | "light" | "glass" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  isLoading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-[linear-gradient(180deg,rgba(255,255,255,0.4)_0%,rgba(255,255,255,0.06)_48%,transparent_52%),linear-gradient(135deg,#52ff9b_0%,#19e6a2_52%,#0cb67f_100%)] text-[#02140d] font-semibold border border-[#9afbe0]/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.75),0_12px_30px_-10px_rgba(25,230,162,0.65)] hover:brightness-105 hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.85),0_16px_36px_-8px_rgba(62,245,138,0.75)]",
  light:
    "bg-[linear-gradient(180deg,#ffffff_0%,#eef4f7_52%,#dde7ec_100%)] text-[#05080a] font-semibold border border-white/90 shadow-[inset_0_1px_0_#ffffff,0_10px_26px_-10px_rgba(255,255,255,0.45)] hover:brightness-[1.03]",
  glass:
    "bg-[linear-gradient(135deg,rgba(18,30,38,0.9)_0%,rgba(9,16,21,0.92)_55%,rgba(5,10,14,0.94)_100%)] text-[#f4f8fa] font-medium border border-[rgba(132,251,224,0.22)] backdrop-blur-xl backdrop-saturate-150 shadow-[inset_0_1px_0_rgba(180,255,236,0.18),inset_0_-1px_0_rgba(25,230,162,0.06),0_10px_24px_-12px_rgba(0,0,0,0.9)] hover:border-[rgba(132,251,224,0.42)] hover:shadow-[inset_0_1px_0_rgba(180,255,236,0.26),0_12px_28px_-12px_rgba(25,230,162,0.2)]",
  ghost:
    "bg-transparent text-[#96aab6] font-medium border border-transparent hover:text-[#f4f8fa] hover:bg-white/[0.06] hover:border-white/[0.1] hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]",
  danger:
    "bg-[linear-gradient(180deg,rgba(242,95,107,0.28)_0%,rgba(242,95,107,0.14)_100%)] text-[#ff9fa7] font-medium border border-[#f25f6b]/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] hover:brightness-110",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-8 px-3.5 text-xs rounded-xl gap-1.5",
  md: "h-10 px-4 text-sm rounded-xl gap-2",
  lg: "h-11 px-5 text-sm rounded-xl gap-2.5",
};

/**
 * HAFNIR glossy action button with upper-face specular sheen and metallic edge highlights.
 */
export function Button({
  variant = "primary",
  size = "md",
  isLoading = false,
  leftIcon,
  rightIcon,
  disabled,
  className,
  children,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || isLoading}
      className={cn(
        "inline-flex items-center justify-center whitespace-nowrap transition-all duration-150 cursor-pointer active:translate-y-[0.5px]",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#19e6a2]/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#020406]",
        "disabled:opacity-55 disabled:pointer-events-none",
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className,
      )}
      {...props}
    >
      {isLoading ? (
        <span
          className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
          aria-hidden="true"
        />
      ) : (
        leftIcon
      )}
      <span className="inline-flex items-center gap-1.5">{children}</span>
      {!isLoading ? rightIcon : null}
    </button>
  );
}
