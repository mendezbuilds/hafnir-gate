"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Activity,
  ArrowLeftRight,
  Briefcase,
  Coins,
  Compass,
  Flame,
  Gift,
  History,
  LayoutDashboard,
  PlusCircle,
  Rocket,
  Search,
  Settings,
  Swords,
  TrendingUp,
  Trophy,
  UserCircle2,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { Badge, Button, GlassPanel } from "@/components/ui";
import { useWalletModal } from "@/features/wallet/components/WalletProviders";
import { PLATFORM_NAV_ITEMS } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import type { NavSectionId } from "@/types/navigation";
import type { SidebarWalletSummary } from "./Sidebar";

const SHEET_ICONS: Record<NavSectionId, typeof LayoutDashboard> = {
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

function shortenAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 5)}…${address.slice(-4)}`;
}

interface MobileMoreSheetProps {
  open: boolean;
  onClose: () => void;
  wallets?: SidebarWalletSummary[];
}

/**
 * Bottom-up HAFNIR navigation sheet for mobile viewports with circular icon tiles,
 * quick market search, and wallet status summary.
 */
export function MobileMoreSheet({
  open,
  onClose,
  wallets = [],
}: MobileMoreSheetProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { openWalletModal } = useWalletModal();
  const [searchValue, setSearchValue] = useState("");

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const primaryWallet = wallets[0];

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = searchValue.trim();
    onClose();
    if (q) {
      router.push(`/assets?q=${encodeURIComponent(q)}`);
    } else {
      router.push("/assets");
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center lg:hidden"
      role="dialog"
      aria-modal="true"
      aria-label="HAFNIR navigation menu"
    >
      <div
        className="hafnir-glass-overlay fixed inset-0"
        onClick={onClose}
      />

      <div className="hafnir-glass-elevated relative z-10 w-full max-w-lg rounded-t-3xl border-b-0 px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3">
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />

        <div className="mb-3 flex items-center justify-between">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-widest text-[#84fbe0]">
              HAFNIR Navigation
            </p>
            <h2 className="text-base font-semibold text-[#f4f8fa]">
              All Destinations
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close navigation menu"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.1] bg-white/[0.04] text-[#96aab6] hover:text-[#f4f8fa] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Quick Market Search */}
        <form onSubmit={handleSearch} className="mb-4 flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6b7f8b]" />
            <input
              type="search"
              value={searchValue}
              onChange={(e) => setSearchValue(e.target.value)}
              placeholder="Search tokens, spots, trenches..."
              aria-label="Mobile market search"
              className="h-9 w-full rounded-xl border border-white/[0.1] bg-white/[0.04] pl-9 pr-3 text-xs text-[#f4f8fa] placeholder:text-[#6b7f8b] focus:border-[#19e6a2]/45 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="h-9 rounded-xl border border-[#19e6a2]/35 bg-[#19e6a2]/15 px-3 text-xs font-medium text-[#84fbe0] hover:bg-[#19e6a2]/25 cursor-pointer"
          >
            Go
          </button>
        </form>

        {/* Circular Icon Grid */}
        <nav
          aria-label="All platform routes"
          className="grid max-h-[48vh] grid-cols-3 gap-2.5 overflow-y-auto py-1 sm:grid-cols-4"
        >
          {PLATFORM_NAV_ITEMS.map((item) => {
            const Icon = SHEET_ICONS[item.id];
            const isActive =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            const displayLabel =
              item.id === "competition"
                ? "Colosseum"
                : item.id === "trade"
                  ? "Swap"
                  : item.label;

            return (
              <Link
                key={item.id}
                href={item.href}
                onClick={onClose}
                className={cn(
                  "flex flex-col items-center gap-1.5 rounded-2xl border px-2 py-2.5 text-center transition-all",
                  isActive
                    ? "border-[#19e6a2]/40 bg-[#19e6a2]/12 text-[#f4f8fa]"
                    : "border-white/[0.06] bg-white/[0.02] text-[#96aab6] hover:border-white/[0.14] hover:text-[#f4f8fa]",
                )}
              >
                <span
                  className={cn(
                    "flex h-10 w-10 items-center justify-center rounded-full border transition-all",
                    isActive
                      ? "border-[#3ef58a]/60 bg-gradient-to-b from-[#3ef58a]/25 to-[#19e6a2]/10 text-[#3ef58a] shadow-[0_0_16px_-4px_rgba(62,245,138,0.65)]"
                      : "border-white/[0.1] bg-[#04070a]/80 text-[#cfdce3]",
                  )}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span className="line-clamp-1 text-[11px] font-medium">
                  {displayLabel}
                </span>
              </Link>
            );
          })}

          {/* Predictions (Coming Soon — no duplicate route) */}
          <div
            aria-label="Predictions coming soon"
            className="flex flex-col items-center gap-1.5 rounded-2xl border border-white/[0.05] bg-white/[0.015] px-2 py-2.5 text-center opacity-70"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/[0.08] bg-[#04070a]/70 text-[#8fa3ae]">
              <Compass className="h-4 w-4" />
            </span>
            <span className="line-clamp-1 text-[11px] font-medium text-[#96aab6]">
              Predictions
            </span>
            <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[9px] uppercase text-[#84fbe0]">
              Soon
            </span>
          </div>
        </nav>

        {/* Wallet Status Strip */}
        <GlassPanel variant="emerald" padding="sm" className="mt-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#19e6a2]/35 bg-[#19e6a2]/15 text-[#84fbe0]">
                <Wallet className="h-4 w-4" />
              </span>
              {primaryWallet ? (
                <div className="min-w-0">
                  <Badge variant="emerald" dot className="font-mono text-[10px]">
                    Connected
                  </Badge>
                  <p className="mt-0.5 truncate font-mono text-xs text-[#f4f8fa]">
                    {shortenAddress(primaryWallet.address)}
                  </p>
                </div>
              ) : (
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#f4f8fa]">
                    No wallet connected
                  </p>
                  <p className="text-[11px] text-[#96aab6]">
                    Link Solana or EVM wallet
                  </p>
                </div>
              )}
            </div>
            <Button
              variant={primaryWallet ? "glass" : "primary"}
              size="sm"
              onClick={() => {
                onClose();
                openWalletModal({
                  mode: "link",
                  onSuccess: () => router.refresh(),
                });
              }}
            >
              {primaryWallet ? "Add Wallet" : "Connect"}
            </Button>
          </div>
        </GlassPanel>
      </div>
    </div>
  );
}
