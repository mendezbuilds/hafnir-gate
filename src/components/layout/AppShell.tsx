"use client";

import { Suspense, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import type { AuthenticatedUser } from "@/lib/auth/session";
import { GlobalNetworkProvider } from "@/features/network/NetworkContext";
import { PLATFORM_NAV_ITEMS } from "@/lib/navigation";
import { MobileDock } from "./MobileDock";
import { MobileMoreSheet } from "./MobileMoreSheet";
import { Sidebar, type SidebarWalletSummary } from "./Sidebar";
import { Topbar } from "./Topbar";

interface AppShellProps {
  children: ReactNode;
  user?: AuthenticatedUser;
  wallets?: SidebarWalletSummary[];
}

const SECTION_SUBTITLES: Record<string, string> = {
  dashboard: "The Digital Civilization · Trade. Launch. Compete.",
  trade: "Multi-chain spot & perpetuals market terminal",
  trader: "Verified trading overview and execution history",
  portfolio: "Personal financial command center & multi-chain holdings",
  launchpad: "Token discovery, bonding curves, and My Launches",
  "create-token": "Launch a new fixed-supply token on Solana or Robinhood Chain",
  assets: "Multi-chain spot market discovery",
  trenches: "Solana Trenches token discovery & bonding curves",
  perps: "Perpetual futures — coming soon",
  competition: "Verified trading rankings & competitive arena",
  referrals: "Invite traders and track qualifying volume attribution",
  profile: "Public identity, trader metrics, and creator launches",
  activity: "Account and on-chain activity",
  settings: "Account security and connected wallets",
};

/**
 * Primary authenticated platform shell with fixed desktop sidebar,
 * floating Liquid Glass topbar, and mobile bottom dock + bottom-up More sheet.
 */
export function AppShell({ children, user, wallets = [] }: AppShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const activeTab = searchParams.get("tab");

  const currentSection = PLATFORM_NAV_ITEMS.find((item) => {
    if (item.id === "assets") {
      return pathname === "/assets" && activeTab !== "trenches" && activeTab !== "perps";
    }
    if (item.id === "trenches") {
      return pathname === "/assets" && activeTab === "trenches";
    }
    if (item.id === "perps") {
      return pathname === "/perps" || (pathname === "/assets" && activeTab === "perps");
    }
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  });

  const title = currentSection?.label ?? "HAFNIR";
  const subtitle = currentSection
    ? SECTION_SUBTITLES[currentSection.id]
    : undefined;

  return (
    <GlobalNetworkProvider
      initialNetwork={user?.preferredMarketChain ?? "all"}
      isAuthenticated={Boolean(user)}
    >
      <div className="relative flex min-h-screen w-full overflow-x-hidden lg:gap-4 lg:p-3">
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 overflow-hidden"
        >
          <div className="absolute -right-24 -top-24 h-96 w-96 rounded-full bg-[#19e6a2]/[0.07] blur-[110px]" />
          <div className="absolute -left-24 bottom-12 h-80 w-80 rounded-full bg-[#6ff7cb]/[0.04] blur-[100px]" />
        </div>

        <Sidebar
          mobileOpen={false}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
          onCloseMobile={() => setMobileOpen(false)}
          wallets={wallets}
        />

        <div
          className={
            sidebarCollapsed
              ? "relative z-10 flex min-w-0 flex-1 flex-col lg:gap-4 lg:pl-[92px]"
              : "relative z-10 flex min-w-0 flex-1 flex-col lg:gap-4 lg:pl-[272px]"
          }
        >
          <Topbar
            title={title}
            subtitle={subtitle}
            user={user}
            wallets={wallets}
          />
          <main className="flex-1 px-3 pb-28 pt-4 sm:px-5 lg:px-0 lg:py-0">
            <div className="mx-auto w-full max-w-[1480px]">{children}</div>
          </main>
        </div>

        <Suspense fallback={null}>
          <MobileDock onOpenMenu={() => setMobileOpen(true)} />
        </Suspense>

        <MobileMoreSheet
          open={mobileOpen}
          onClose={() => setMobileOpen(false)}
          wallets={wallets}
        />
      </div>
    </GlobalNetworkProvider>
  );
}
