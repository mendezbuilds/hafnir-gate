export type NavSectionId =
  | "dashboard"
  | "trade"
  | "trader"
  | "portfolio"
  | "launchpad"
  | "create-token"
  | "assets"
  | "trenches"
  | "perps"
  | "arena"
  | "competition"
  | "referrals"
  | "rewards"
  | "profile"
  | "activity"
  | "settings";

export interface NavItem {
  id: NavSectionId;
  label: string;
  href: string;
  badge?: string;
}
