import { cn } from "@/lib/utils";

interface HafnirLogoProps {
  showWordmark?: boolean;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const ICON_SIZES = {
  sm: "h-6 w-6",
  md: "h-7 w-7",
  lg: "h-9 w-9",
} as const;

const TEXT_SIZES = {
  sm: "text-sm tracking-[0.22em]",
  md: "text-base tracking-[0.24em]",
  lg: "text-xl tracking-[0.26em]",
} as const;

/**
 * HAFNIR geometric emblem and optional wordmark in emerald-ice and metallic silver.
 */
export function HafnirLogo({
  showWordmark = true,
  size = "md",
  className,
}: HafnirLogoProps) {
  return (
    <div className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      <svg
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={cn(ICON_SIZES[size], "shrink-0 drop-shadow-[0_0_12px_rgba(25,230,162,0.35)]")}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="hafnir-emerald" x1="4" y1="4" x2="32" y2="32" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#6ff7cb" />
            <stop offset="50%" stopColor="#19e6a2" />
            <stop offset="100%" stopColor="#0eb880" />
          </linearGradient>
          <linearGradient id="hafnir-silver" x1="18" y1="6" x2="30" y2="30" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#e8f1f5" />
            <stop offset="100%" stopColor="#7b93a0" />
          </linearGradient>
        </defs>
        <path
          d="M7 6.5L13.5 4V32L7 29.5V6.5Z"
          fill="url(#hafnir-emerald)"
        />
        <path
          d="M29 6.5L22.5 4V32L29 29.5V6.5Z"
          fill="url(#hafnir-silver)"
          fillOpacity="0.92"
        />
        <path
          d="M13.5 15.2L22.5 13.5V20.8L13.5 22.5V15.2Z"
          fill="url(#hafnir-emerald)"
        />
      </svg>
      {showWordmark ? (
        <span
          className={cn(
            "font-semibold uppercase text-[#f2f6f8]",
            TEXT_SIZES[size],
          )}
        >
          HAFNIR
        </span>
      ) : null}
    </div>
  );
}
