export type NavSectionId =
  | "dashboard"
  | "trade"
  | "trader"
  | "portfolio"
  | "launchpad"
  | "create-token"
  | "assets"
  | "competition"
  | "referrals"
  | "profile"
  | "activity"
  | "settings";

export interface NavItem {
  id: NavSectionId;
  label: string;
  href: string;
  badge?: string;
}
