"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  ArrowLeftRight,
  Coins,
  Flame,
  LayoutDashboard,
  MoreHorizontal,
  TrendingUp,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface MobileDockProps {
  onOpenMenu: () => void;
}

/**
 * Floating HAFNIR bottom dock for tablet and mobile viewports (< lg)
 * with circular icon treatments, emerald illuminated lower edge, and safe-area spacing.
 */
export function MobileDock({ onOpenMenu }: MobileDockProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const activeTab = searchParams.get("tab");

  const items = [
    {
      id: "dashboard",
      label: "Home",
      href: "/dashboard",
      icon: LayoutDashboard,
      active: pathname === "/dashboard",
    },
    {
      id: "assets",
      label: "Spots",
      href: "/assets",
      icon: Coins,
      active:
        pathname === "/assets" &&
        activeTab !== "trenches" &&
        activeTab !== "perps",
    },
    {
      id: "trenches",
      label: "Trenches",
      href: "/assets?tab=trenches",
      icon: Flame,
      active: pathname === "/assets" && activeTab === "trenches",
    },
    {
      id: "perps",
      label: "Perps",
      href: "/perps",
      icon: TrendingUp,
      active:
        pathname === "/perps" ||
        (pathname === "/assets" && activeTab === "perps"),
    },
    {
      id: "trade",
      label: "Trade",
      href: "/trade",
      icon: ArrowLeftRight,
      active: pathname === "/trade",
    },
  ] as const;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden">
      <nav
        aria-label="Mobile dock navigation"
        className="pointer-events-auto relative flex w-full max-w-lg items-center justify-around overflow-hidden rounded-full border border-[rgba(132,251,224,0.22)] bg-[#04080b]/[0.92] px-2 py-1.5 backdrop-blur-2xl shadow-[inset_0_1px_0_rgba(168,255,232,0.18),0_16px_40px_-8px_rgba(0,0,0,0.88),0_0_24px_-12px_rgba(25,230,162,0.18)]"
      >
        {/* Distinctive emerald/green illuminated lower edge */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-8 bottom-0 h-[2px] rounded-full bg-gradient-to-r from-transparent via-[#3ef58a] to-transparent opacity-90 shadow-[0_0_14px_#3ef58a]"
        />

        {items.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.id}
              href={item.href}
              className={cn(
                "group flex min-w-0 flex-1 flex-col items-center gap-1 py-1 text-[10px] font-medium transition-all duration-200",
                item.active ? "text-[#84fbe0]" : "text-[#96aab6] hover:text-[#f4f8fa]",
              )}
            >
              <span
                className={cn(
                  "flex h-8 w-8 items-center justify-center rounded-full border transition-all duration-200",
                  item.active
                    ? "border-[#3ef58a]/65 bg-gradient-to-b from-[#3ef58a]/25 to-[#19e6a2]/10 text-[#3ef58a] shadow-[0_0_16px_-3px_rgba(62,245,138,0.7)]"
                    : "border-white/[0.08] bg-white/[0.03] text-[#92a7b3] group-hover:border-white/[0.18] group-hover:text-[#f4f8fa]",
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
              </span>
              <span className="leading-none">{item.label}</span>
            </Link>
          );
        })}

        <button
          type="button"
          onClick={onOpenMenu}
          aria-label="More navigation"
          className="group flex min-w-0 flex-1 flex-col items-center gap-1 py-1 text-[10px] font-medium text-[#96aab6] transition-all duration-200 hover:text-[#f4f8fa] cursor-pointer"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.03] text-[#92a7b3] transition-all duration-200 group-hover:border-[#19e6a2]/35 group-hover:text-[#84fbe0]">
            <MoreHorizontal className="h-3.5 w-3.5 shrink-0" />
          </span>
          <span className="leading-none">More</span>
        </button>
      </nav>
    </div>
  );
}
