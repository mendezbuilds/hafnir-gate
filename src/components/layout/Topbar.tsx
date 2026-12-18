"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Bell,
  LogOut,
  Search,
  Settings,
  ShieldAlert,
  User,
} from "lucide-react";
import { Badge, Button, GlassPanel } from "@/components/ui";
import { useWalletModal } from "@/features/wallet/components/WalletProviders";
import { useOptionalUnifiedWallet } from "@/features/wallet/components/UnifiedWalletContext";
import { signOut } from "@/lib/auth/auth-client";
import type { AuthenticatedUser } from "@/lib/auth/session";
import { GlobalChainSwitcher } from "./GlobalChainSwitcher";
import type { SidebarWalletSummary } from "./Sidebar";

interface TopbarProps {
  title: string;
  subtitle?: string;
  user?: AuthenticatedUser;
  wallets?: SidebarWalletSummary[];
}

function shortenAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 5)}…${address.slice(-4)}`;
}

/**
 * Floating liquid-glass topbar with section heading, quick search, wallet CTA,
 * notifications, and account session menu.
 */
export function Topbar({
  title,
  subtitle,
  user,
  wallets = [],
}: TopbarProps) {
  const router = useRouter();
  const { openWalletModal } = useWalletModal();
  const unifiedWallet = useOptionalUnifiedWallet();
  const [menuOpen, setMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [quickQuery, setQuickQuery] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);

  const primaryWallet = wallets[0];
  const connectedAddress =
    unifiedWallet?.solanaAddress ??
    unifiedWallet?.evmAddress ??
    primaryWallet?.address ??
    null;

  useEffect(() => {
    if (!menuOpen && !notifOpen) return;
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
      if (
        notifRef.current &&
        !notifRef.current.contains(event.target as Node)
      ) {
        setNotifOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuOpen(false);
        setNotifOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen, notifOpen]);

  async function handleSignOut() {
    setIsSigningOut(true);
    try {
      await signOut({
        fetchOptions: {
          onSuccess: () => {
            setMenuOpen(false);
            router.push("/login");
            router.refresh();
          },
        },
      });
    } finally {
      setIsSigningOut(false);
    }
  }

  const initials = (user?.username ?? user?.name)
    ? (user?.username ?? user?.name ?? "")
        .split(/[\s_]+/)
        .filter(Boolean)
        .map((part) => part[0])
        .join("")
        .slice(0, 2)
        .toUpperCase()
    : null;

  return (
    <header className="hafnir-glass-shell sticky top-3 z-20 mx-3 mt-3 flex h-16 shrink-0 items-center justify-between rounded-2xl px-4 sm:px-6 lg:mx-0 lg:mt-0">
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="min-w-0">
          <h1 className="truncate text-sm font-semibold tracking-tight text-[#f3f7f9] sm:text-lg">
            {title}
          </h1>
          {subtitle ? (
            <p className="hidden truncate text-xs text-[#93a7b3] sm:block">
              {subtitle}
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex items-center gap-2 sm:gap-2.5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const q = quickQuery.trim();
            router.push(q ? `/assets?q=${encodeURIComponent(q)}` : "/assets");
          }}
          className="hidden items-center gap-2 rounded-xl border border-[rgba(132,251,224,0.15)] bg-[#04070a]/80 px-3 py-1.5 text-xs text-[#96aab6] transition-colors hover:border-[rgba(132,251,224,0.28)] focus-within:border-[#19e6a2]/55 xl:flex"
        >
          <Search className="h-3.5 w-3.5 text-[#5e727e]" />
          <input
            type="search"
            value={quickQuery}
            onChange={(e) => setQuickQuery(e.target.value)}
            placeholder="Search tokens or markets..."
            aria-label="Quick market search"
            className="w-44 bg-transparent text-base md:text-xs text-[#f4f8fa] placeholder:text-[#5e727e] focus:outline-none"
          />
        </form>

        <GlobalChainSwitcher />

        <Button
          variant="glass"
          size="sm"
          className="rounded-xl border-[#19e6a2]/30 text-[#6ff7cb]"
          rightIcon={
            connectedAddress ? undefined : (
              <ArrowRight className="h-3.5 w-3.5 text-[#19e6a2]" />
            )
          }
          onClick={() =>
            openWalletModal({
              mode: "link",
              onSuccess: () => router.refresh(),
            })
          }
        >
          {connectedAddress ? (
            <span className="inline-flex items-center gap-1.5 font-mono text-xs">
              <span className="h-1.5 w-1.5 rounded-full bg-[#19e6a2]" />
              {shortenAddress(connectedAddress)}
            </span>
          ) : (
            <>
              <span className="sm:hidden">Connect</span>
              <span className="hidden sm:inline">Connect Wallet</span>
            </>
          )}
        </Button>

        <div className="relative" ref={notifRef}>
          <button
            type="button"
            onClick={() => {
              setNotifOpen((prev) => !prev);
              setMenuOpen(false);
            }}
            aria-label="Platform notifications"
            aria-expanded={notifOpen}
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-[rgba(132,251,224,0.18)] bg-gradient-to-b from-[#19e6a2]/[0.08] to-white/[0.02] text-[#93a7b3] shadow-[inset_0_1px_0_rgba(168,255,232,0.14)] transition-all hover:border-[#19e6a2]/45 hover:text-[#f3f7f9] cursor-pointer"
          >
            <Bell className="h-4 w-4" />
          </button>

          {notifOpen ? (
            <div className="fixed inset-x-3 top-20 z-50 sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-72">
              <GlassPanel variant="elevated" padding="sm">
                <div className="flex items-center justify-between border-b border-white/[0.08] pb-2.5">
                  <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#84fbe0]">
                    System &amp; Activity
                  </p>
                  <Badge variant="emerald" dot className="text-[10px]">
                    Online
                  </Badge>
                </div>
                <p className="mt-2.5 text-xs leading-relaxed text-[#96aab6]">
                  Wallet verifications, trade confirmations, and security events
                  are logged in real time.
                </p>
                <Link
                  href="/activity"
                  onClick={() => setNotifOpen(false)}
                  className="mt-3 flex w-full items-center justify-between rounded-xl border border-[#19e6a2]/30 bg-[#19e6a2]/10 px-3 py-2 text-xs font-semibold text-[#84fbe0] transition-colors hover:bg-[#19e6a2]/18"
                >
                  <span>Open Activity Feed</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </GlassPanel>
            </div>
          ) : null}
        </div>

        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => {
              setMenuOpen((prev) => !prev);
              setNotifOpen(false);
            }}
            aria-label="Account menu"
            aria-expanded={menuOpen}
            className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-full border border-[rgba(132,251,224,0.26)] bg-gradient-to-b from-[rgba(24,46,44,0.88)] to-[rgba(10,16,20,0.92)] text-xs font-semibold text-[#f3f7f9] shadow-[inset_0_1px_0_rgba(168,255,232,0.22)] transition-colors hover:border-[#19e6a2]/55 cursor-pointer"
          >
            {user?.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={user.image}
                alt={user.username ?? user.name}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            ) : (
              initials ?? <User className="h-4 w-4 text-[#cfdce3]" />
            )}
          </button>

          {menuOpen ? (
            <div className="fixed inset-x-3 top-20 z-50 sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-64">
              <GlassPanel variant="elevated" padding="sm">
                {user ? (
                  <div className="border-b border-white/[0.08] pb-3">
                    <p className="truncate text-sm font-semibold text-[#f4f8fa]">
                      {user.username ? `@${user.username}` : user.name}
                    </p>
                    {user.email ? (
                      <p className="truncate text-xs text-[#96aab6]">
                        {user.email}
                      </p>
                    ) : null}
                    <div className="mt-2">
                      {user.email ? (
                        user.emailVerified ? (
                          <Badge variant="emerald" dot>
                            Email Verified
                          </Badge>
                        ) : (
                          <Link
                            href={`/verify-email?pending=1&email=${encodeURIComponent(user.email)}`}
                            onClick={() => setMenuOpen(false)}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#f6cb78] hover:underline"
                          >
                            <ShieldAlert className="h-3.5 w-3.5" />
                            <span>Verify email address</span>
                          </Link>
                        )
                      ) : (
                        <Badge variant="emerald" dot>
                          Wallet Account
                        </Badge>
                      )}
                    </div>
                  </div>
                ) : null}

                <div className="mt-2 flex flex-col gap-1">
                  <Link
                    href="/profile"
                    onClick={() => setMenuOpen(false)}
                    className="flex items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-medium text-[#cfdce3] transition-colors hover:bg-white/[0.06] hover:text-[#f4f8fa]"
                  >
                    <User className="h-3.5 w-3.5 text-[#19e6a2]" />
                    <span>My Profile</span>
                  </Link>

                  <Link
                    href="/settings"
                    onClick={() => setMenuOpen(false)}
                    className="flex items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-medium text-[#cfdce3] transition-colors hover:bg-white/[0.06] hover:text-[#f4f8fa]"
                  >
                    <Settings className="h-3.5 w-3.5 text-[#96aab6]" />
                    <span>Account Settings</span>
                  </Link>

                  <button
                    type="button"
                    onClick={handleSignOut}
                    disabled={isSigningOut}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-[#ff9fa7] transition-colors hover:bg-[#f25f6b]/12 cursor-pointer disabled:opacity-50"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>{isSigningOut ? "Signing out..." : "Sign out"}</span>
                  </button>
                </div>
              </GlassPanel>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
