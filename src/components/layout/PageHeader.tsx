import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: ReactNode;
  navigation?: ReactNode;
  className?: string;
}

/**
 * Consistent page-level identity, actions, and optional section navigation bar.
 * Replaces ad-hoc per-page headers so every HAFNIR route shares one predictable rhythm.
 */
export function PageHeader({
  title,
  description,
  actions,
  navigation,
  className,
}: PageHeaderProps) {
  return (
    <div
      className={cn(
        "flex flex-col gap-3 border-b border-white/[0.07] pb-4",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight text-[#f4f8fa] sm:text-lg">
            {title}
          </h2>
          {description ? (
            <p className="mt-0.5 text-xs text-[#96aab6]">{description}</p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        ) : null}
      </div>
      {navigation ? <div>{navigation}</div> : null}
    </div>
  );
}
