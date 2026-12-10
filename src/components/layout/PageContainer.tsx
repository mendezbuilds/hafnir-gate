import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface PageContainerProps {
  children: ReactNode;
  className?: string;
}

/**
 * Unified page wrapper enforcing consistent vertical rhythm and max-width across all HAFNIR views.
 */
export function PageContainer({ children, className }: PageContainerProps) {
  return (
    <div className={cn("flex w-full flex-col gap-5", className)}>
      {children}
    </div>
  );
}
