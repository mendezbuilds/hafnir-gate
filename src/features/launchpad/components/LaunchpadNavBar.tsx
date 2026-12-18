"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Compass, PlusCircle, Rocket } from "lucide-react";
import { cn } from "@/lib/utils";

interface LaunchpadNavBarProps {
  activeOverride?: "discover" | "create" | "my_launches";
  onSelectTab?: (tab: "discover" | "my_launches") => void;
}

export function LaunchpadNavBar({
  activeOverride,
  onSelectTab,
}: LaunchpadNavBarProps) {
  const pathname = usePathname();

  const active =
    activeOverride ??
    (pathname?.startsWith("/create-token")
      ? "create"
      : pathname?.startsWith("/launchpad/my-launches")
        ? "my_launches"
        : "discover");

  const linkClass = (isActive: boolean) =>
    cn(
      "inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-all",
      isActive
        ? "border border-[#19e6a2]/40 bg-[#19e6a2]/12 text-[#19e6a2] shadow-[0_0_20px_rgba(25,230,162,0.12)]"
        : "border border-white/[0.08] bg-white/[0.02] text-[#9eb1bd] hover:border-white/[0.16] hover:text-[#f4f8fa]",
    );

  return (
    <nav
      aria-label="Launchpad navigation"
      className="flex flex-wrap items-center gap-2"
    >
      {onSelectTab ? (
        <button
          type="button"
          onClick={() => onSelectTab("discover")}
          className={linkClass(active === "discover")}
        >
          <Compass className="h-3.5 w-3.5" />
          Discover
        </button>
      ) : (
        <Link href="/launchpad" className={linkClass(active === "discover")}>
          <Compass className="h-3.5 w-3.5" />
          Discover
        </Link>
      )}

      <Link href="/create-token" className={linkClass(active === "create")}>
        <PlusCircle className="h-3.5 w-3.5" />
        Create Token
      </Link>

      {onSelectTab ? (
        <button
          type="button"
          onClick={() => onSelectTab("my_launches")}
          className={linkClass(active === "my_launches")}
        >
          <Rocket className="h-3.5 w-3.5" />
          My Launches
        </button>
      ) : (
        <Link
          href="/launchpad/my-launches"
          className={linkClass(active === "my_launches")}
        >
          <Rocket className="h-3.5 w-3.5" />
          My Launches
        </Link>
      )}
    </nav>
  );
}
