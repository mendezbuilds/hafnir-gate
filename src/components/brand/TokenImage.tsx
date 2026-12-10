"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

export interface TokenImageProps {
  src?: string | null;
  alt: string;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}

const SIZE_CLASSES = {
  xs: "h-5 w-5",
  sm: "h-7 w-7",
  md: "h-9 w-9",
  lg: "h-11 w-11",
} as const;

function normalizeTokenImageUrl(src?: string | null): string | null {
  if (!src) return null;
  const trimmed = src.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("data:image/")
  ) {
    return trimmed;
  }
  return null;
}

/**
 * Shared token image renderer enforcing HAFNIR's global token-image rule:
 * - Valid URL -> renders the token's actual image.
 * - Missing or failed URL -> renders nothing (no placeholder avatars or generic icons).
 */
export function TokenImage({
  src,
  alt,
  size = "sm",
  className,
}: TokenImageProps) {
  const validSrc = normalizeTokenImageUrl(src);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (!validSrc || failedSrc === validSrc) {
    return null;
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={validSrc}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailedSrc(validSrc)}
      className={cn(
        "shrink-0 rounded-full border border-white/[0.12] bg-[#060b0f] object-cover",
        SIZE_CLASSES[size],
        className,
      )}
    />
  );
}
