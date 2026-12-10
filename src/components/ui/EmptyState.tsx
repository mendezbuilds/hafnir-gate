import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { GlassPanel } from "./GlassPanel";

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

/**
 * Consistent obsidian recessed empty state for tables, lists, and unconfigured feeds.
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <GlassPanel
      variant="nested"
      padding="lg"
      className={cn(
        "flex flex-col items-center justify-center text-center",
        className,
      )}
    >
      {icon ? (
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-[#19e6a2]/25 bg-[#19e6a2]/10 text-[#84fbe0]">
          {icon}
        </div>
      ) : null}
      <p className="text-sm font-semibold text-[#f4f8fa]">{title}</p>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-[#96aab6]">
        {description}
      </p>
      {action ? <div className="mt-4">{action}</div> : null}
    </GlassPanel>
  );
}
