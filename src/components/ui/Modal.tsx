"use client";

import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { GlassPanel } from "./GlassPanel";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  badge?: ReactNode;
  children: ReactNode;
  className?: string;
}

/**
 * Accessible liquid-glass modal dialog with backdrop blur and Escape key dismissal.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  badge,
  children,
  className,
}: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? "hafnir-modal-title" : undefined}
    >
      <div
        className="fixed inset-0 bg-[#030507]/75 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />
      <GlassPanel
        variant="elevated"
        padding="lg"
        className={cn(
          "relative z-10 max-h-[90dvh] w-full max-w-md overflow-x-hidden overflow-y-auto",
          className,
        )}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close dialog"
          className="absolute right-4 top-4 rounded-lg p-1.5 text-[#8fa3ae] transition-colors hover:bg-white/[0.06] hover:text-[#f2f6f8] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>

        {(badge || title || description) && (
          <div className="mb-5 flex flex-col items-center text-center">
            {badge ? <div className="mb-3">{badge}</div> : null}
            {title ? (
              <h2
                id="hafnir-modal-title"
                className="text-xl font-semibold tracking-tight text-[#f2f6f8]"
              >
                {title}
              </h2>
            ) : null}
            {description ? (
              <p className="mt-1.5 text-sm leading-relaxed text-[#8fa3ae]">
                {description}
              </p>
            ) : null}
          </div>
        )}

        {children}
      </GlassPanel>
    </div>
  );
}
