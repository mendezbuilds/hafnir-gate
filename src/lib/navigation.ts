import type { NavItem } from "@/types/navigation";

export const PLATFORM_NAV_ITEMS: readonly NavItem[] = [
  { id: "dashboard", label: "Dashboard", href: "/dashboard" },
  { id: "trade", label: "Trade", href: "/trade" },
  { id: "assets", label: "Spots", href: "/assets" },
  { id: "trenches", label: "Trenches", href: "/trenches" },
  { id: "perps", label: "Perps", href: "/perps", badge: "Soon" },
  { id: "launchpad", label: "Launchpad", href: "/launchpad" },
  { id: "create-token", label: "Create Token", href: "/create-token" },
  { id: "arena", label: "Arena", href: "/arena" },
  { id: "competition", label: "Competition", href: "/competition" },
  { id: "portfolio", label: "Portfolio", href: "/portfolio" },
  { id: "trader", label: "Trader History", href: "/trader" },
  { id: "referrals", label: "Referrals", href: "/referrals" },
  { id: "rewards", label: "Rewards", href: "/rewards" },
  { id: "profile", label: "Profile", href: "/profile" },
  { id: "activity", label: "Activity", href: "/activity" },
  { id: "settings", label: "Settings", href: "/settings" },
] as const;
