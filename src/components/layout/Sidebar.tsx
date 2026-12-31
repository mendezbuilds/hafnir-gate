"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  ArrowLeftRight,
  Briefcase,
  Coins,
  Flame,
  Gift,
  History,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  PlusCircle,
  Rocket,
  Settings,
  Swords,
  TrendingUp,
  Trophy,
  UserCircle2,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { HafnirLogo } from "@/components/brand/HafnirLogo";
import { Badge, Button, GlassPanel } from "@/components/ui";
import { useWalletModal } from "@/features/wallet/components/WalletProviders";
import { useOptionalUnifiedWallet } from "@/features/wallet/components/UnifiedWalletContext";
import { PLATFORM_NAV_ITEMS } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import type { NavSectionId } from "@/types/navigation";

const NAV_ICONS: Record<NavSectionId, typeof LayoutDashboard> = {
  dashboard: LayoutDashboard,
  trade: ArrowLeftRight,
  trader: History,
  portfolio: Briefcase,
  launchpad: Rocket,
  "create-token": PlusCircle,
  assets: Coins,
  trenches: Flame,
  perps: TrendingUp,
  arena: Swords,
  competition: Trophy,
  referrals: Users,
  rewards: Gift,
  profile: UserCircle2,
  activity: Activity,
  settings: Settings,
};

export interface SidebarWalletSummary {
  id: string;
  chainFamily: string;
  address: string;
  walletProvider: string;
}

interface SidebarProps {
  mobileOpen: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onCloseMobile: () => void;
  wallets?: SidebarWalletSummary[];
}

function shortenAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 5)}…${address.slice(-4)}`;
}

/**
 * Floating liquid-glass navigation rail with HAFNIR ecosystem links and wallet status card.
 */
export function Sidebar({
  mobileOpen,
  collapsed = false,
  onToggleCollapse,
  onCloseMobile,
  wallets = [],
}: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { openWalletModal } = useWalletModal();
  const unifiedWallet = useOptionalUnifiedWallet();
  const primaryWallet = wallets[0];
  const activeBrowserWallet = unifiedWallet?.solanaAddress
    ? {
        address: unifiedWallet.solanaAddress,
        walletProvider: unifiedWallet.solanaWalletName ?? "Solana",
        chainFamily: "solana",
      }
    : unifiedWallet?.evmAddress
      ? {
          address: unifiedWallet.evmAddress,
          walletProvider: "EVM",
          chainFamily: "evm",
        }
      : null;
  const displayWallet = activeBrowserWallet ?? primaryWallet ?? null;

  const renderPanel = (isMobileDrawer: boolean) => {
    const isCompact = !isMobileDrawer && collapsed;
    return (
      <aside
        className={cn(
          "hafnir-glass-shell flex flex-col justify-between overflow-y-auto py-5 transition-all duration-200",
          isMobileDrawer
            ? "h-full w-64 rounded-r-2xl px-4"
            : isCompact
              ? "h-full w-[76px] rounded-2xl px-2.5"
              : "h-full w-64 rounded-2xl px-4",
        )}
      >
        <div>
          <div
            className={cn(
              "mb-7 flex items-center",
              isCompact ? "justify-center" : "justify-between px-2",
            )}
          >
            {!isCompact ? (
              <Link href="/dashboard" aria-label="HAFNIR Dashboard">
                <HafnirLogo size="md" />
              </Link>
            ) : null}
            {isMobileDrawer ? (
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Close navigation"
                className="rounded-lg p-1.5 text-[#93a7b3] transition-colors hover:bg-white/[0.06] hover:text-[#f3f7f9] lg:hidden cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            ) : onToggleCollapse ? (
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label={isCompact ? "Expand sidebar" : "Collapse sidebar"}
                className="hidden rounded-lg p-1.5 text-[#93a7b3] transition-colors hover:bg-white/[0.06] hover:text-[#f3f7f9] lg:inline-flex cursor-pointer"
              >
                {isCompact ? (
                  <PanelLeftOpen className="h-4 w-4" />
                ) : (
                  <PanelLeftClose className="h-4 w-4" />
                )}
              </button>
            ) : null}
          </div>

          <nav aria-label="Primary navigation" className="flex flex-col gap-1.5">
            {PLATFORM_NAV_ITEMS.map((item) => {
              const Icon = NAV_ICONS[item.id];
              const isActive =
                pathname === item.href || pathname.startsWith(`${item.href}/`);

              return (
                <Link
                  key={item.id}
                  href={item.href}
                  onClick={onCloseMobile}
                  title={isCompact ? item.label : undefined}
                  aria-label={item.label}
                  className={cn(
                    "group relative flex items-center rounded-xl py-2 text-[13px] font-medium transition-all duration-150",
                    isCompact ? "justify-center px-2" : "gap-3 px-3",
                    isActive
                      ? "bg-gradient-to-r from-[#19e6a2]/22 via-[#19e6a2]/10 to-transparent text-[#f4f8fa] border border-[#19e6a2]/38 shadow-[inset_0_1px_0_rgba(132,251,224,0.22),0_8px_22px_-10px_rgba(25,230,162,0.5)]"
                      : "text-[#93a7b3] border border-transparent hover:bg-white/[0.045] hover:border-white/[0.07] hover:text-[#f3f7f9]",
                  )}
                >
                  {isActive && !isCompact ? (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-[#3ef58a] shadow-[0_0_10px_#3ef58a]"
                    />
                  ) : null}
                  <Icon
                    className={cn(
                      "h-4 w-4 shrink-0 transition-colors",
                      isActive
                        ? "text-[#3ef58a]"
                        : "text-[#5d707b] group-hover:text-[#cfdce3]",
                    )}
                  />
                  {!isCompact ? (
                    <span className="flex flex-1 items-center justify-between gap-2">
                      <span>{item.label}</span>
                      {item.badge ? (
                        <span className="rounded-md border border-white/[0.12] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-[#96aab6]">
                          {item.badge}
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </nav>
        </div>

        {!isCompact ? (
          <div className="mt-4 flex flex-col gap-3 pt-2">
            <GlassPanel variant="emerald" padding="sm">
              {displayWallet ? (
                <>
                  <div>
                    <Badge
                      variant="emerald"
                      dot
                      className="mb-1.5 font-mono text-[10px] uppercase"
                    >
                      Connected
                    </Badge>
                    <p className="font-mono text-xs font-semibold text-[#f3f7f9]">
                      {shortenAddress(displayWallet.address)}
                    </p>
                    <p className="mt-0.5 text-[11px] capitalize text-[#93a7b3]">
                      {displayWallet.walletProvider} ·{" "}
                      {displayWallet.chainFamily.toUpperCase()}
                      {wallets.length > 1 ? ` (+${wallets.length - 1})` : ""}
                    </p>
                  </div>
                  <Button
                    variant="glass"
                    size="sm"
                    className="mt-2.5 w-full"
                    onClick={() =>
                      openWalletModal({
                        mode: "link",
                        onSuccess: () => router.refresh(),
                      })
                    }
                  >
                    Link Another Wallet
                  </Button>
                </>
              ) : (
                <>
                  <div>
                    <p className="text-xs font-semibold text-[#f3f7f9]">
                      Connect your wallet
                    </p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-[#93a7b3]">
                      Unlock on-chain balances and multi-chain assets.
                    </p>
                  </div>
                  <Button
                    variant="primary"
                    size="sm"
                    className="mt-2.5 w-full"
                    onClick={() =>
                      openWalletModal({
                        mode: "link",
                        onSuccess: () => router.refresh(),
                      })
                    }
                  >
                    Connect Wallet
                  </Button>
                </>
              )}
            </GlassPanel>

            <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 px-2 pt-1 text-[10px] text-[#6d828e]">
              <Link href="/terms" className="hover:text-[#84fbe0] hover:underline">
                Terms
              </Link>
              <Link href="/privacy" className="hover:text-[#84fbe0] hover:underline">
                Privacy
              </Link>
              <Link href="/risk" className="hover:text-[#84fbe0] hover:underline">
                Risk
              </Link>
            </div>
          </div>
        ) : (
          <button
            type="button"
            title={displayWallet ? shortenAddress(displayWallet.address) : "Connect Wallet"}
            onClick={() =>
              openWalletModal({
                mode: "link",
                onSuccess: () => router.refresh(),
              })
            }
            aria-label="Wallet"
            className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl border border-[#19e6a2]/30 bg-[#19e6a2]/10 text-[#84fbe0] hover:bg-[#19e6a2]/18 cursor-pointer"
          >
            <Wallet className="h-4 w-4" />
          </button>
        )}
      </aside>
    );
  };

  return (
    <>
      <div className="hidden lg:fixed lg:bottom-3 lg:left-3 lg:top-3 lg:z-30 lg:block">
        {renderPanel(false)}
      </div>

      {mobileOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="hafnir-glass-overlay fixed inset-0"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{renderPanel(true)}</div>
        </div>
      ) : null}
    </>
  );
}
