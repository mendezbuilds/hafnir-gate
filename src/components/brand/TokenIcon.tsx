import { HafnirLogo } from "@/components/brand/HafnirLogo";
import { cn } from "@/lib/utils";

interface TokenIconProps {
  symbol: string;
  size?: "sm" | "md";
  className?: string;
}

const CONTAINER_SIZES = {
  sm: "h-8 w-8 rounded-lg",
  md: "h-9 w-9 rounded-xl",
} as const;

const ICON_SIZES = {
  sm: "h-4 w-4",
  md: "h-5 w-5",
} as const;

/**
 * Renders crisp vector token emblems inside a glossy obsidian glass badge.
 */
export function TokenIcon({ symbol, size = "md", className }: TokenIconProps) {
  const normalized = symbol.toUpperCase().split("/")[0]?.trim() ?? symbol;

  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center border border-white/[0.14] bg-gradient-to-b from-white/[0.12] to-[#080d11]/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_4px_12px_-4px_rgba(0,0,0,0.75)]",
        CONTAINER_SIZES[size],
        className,
      )}
      aria-hidden="true"
    >
      {normalized === "HAFNIR" ? (
        <HafnirLogo showWordmark={false} size="sm" className="scale-90" />
      ) : normalized === "SOL" ? (
        <svg viewBox="0 0 24 24" className={ICON_SIZES[size]} fill="none">
          <defs>
            <linearGradient id="sol-grad" x1="3" y1="20" x2="21" y2="4" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#9945FF" />
              <stop offset="50%" stopColor="#14F195" />
              <stop offset="100%" stopColor="#00C2FF" />
            </linearGradient>
          </defs>
          <path d="M5.2 15.8L7.1 13.9H19.2L17.3 15.8H5.2Z" fill="url(#sol-grad)" />
          <path d="M5.2 8.2L7.1 6.3H19.2L17.3 8.2H5.2Z" fill="url(#sol-grad)" />
          <path d="M19.2 12L17.3 10.1H5.2L7.1 12H19.2Z" fill="url(#sol-grad)" />
        </svg>
      ) : normalized === "ETH" ? (
        <svg viewBox="0 0 24 24" className={ICON_SIZES[size]} fill="none">
          <path d="M12 3L6.5 12.2L12 15.4L17.5 12.2L12 3Z" fill="#9BB6F7" />
          <path d="M12 3V15.4L17.5 12.2L12 3Z" fill="#627EEA" />
          <path d="M12 16.6L6.5 13.4L12 21L17.5 13.4L12 16.6Z" fill="#9BB6F7" />
          <path d="M12 16.6V21L17.5 13.4L12 16.6Z" fill="#627EEA" />
        </svg>
      ) : normalized === "BTC" ? (
        <svg viewBox="0 0 24 24" className={ICON_SIZES[size]} fill="none">
          <circle cx="12" cy="12" r="9.5" fill="#F7931A" />
          <path
            d="M15.1 10.7C15.3 9.4 14.3 8.7 12.9 8.2L13.3 6.6L12.3 6.3L11.9 7.9C11.6 7.8 11.4 7.8 11.1 7.7L11.5 6.1L10.5 5.9L10.1 7.5L8.2 7L7.9 8L8.6 8.2C9 8.3 9.1 8.6 9 8.8L8 12.9C7.9 13.1 7.7 13.2 7.4 13.1L6.7 12.9L6.3 14L8.2 14.5L7.8 16.1L8.8 16.4L9.2 14.8C9.5 14.9 9.7 14.9 10 15L9.6 16.6L10.6 16.8L11 15.2C12.7 15.5 14 15.4 14.5 13.9C14.9 12.7 14.5 12 13.7 11.6C14.3 11.5 14.9 11.2 15.1 10.7ZM12.9 13.4C12.6 14.5 10.7 13.9 10.1 13.8L10.6 11.8C11.2 12 13.2 12.3 12.9 13.4ZM13.2 10.6C13 11.6 11.4 11.1 10.9 11L11.4 9.2C11.9 9.3 13.5 9.6 13.2 10.6Z"
            fill="#FFFFFF"
          />
        </svg>
      ) : normalized === "ARB" ? (
        <svg viewBox="0 0 24 24" className={ICON_SIZES[size]} fill="none">
          <polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5" fill="#213147" stroke="#28A0F0" strokeWidth="1.2" />
          <path d="M12.8 7.5L16.3 15.8H14.2L12 10.4L9.8 15.8H7.7L11.2 7.5H12.8Z" fill="#28A0F0" />
        </svg>
      ) : (
        <span className="text-xs font-semibold text-[#d4e1e8]">
          {normalized.slice(0, 2)}
        </span>
      )}
    </div>
  );
}
