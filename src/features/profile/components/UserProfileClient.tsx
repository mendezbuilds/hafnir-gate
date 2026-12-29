"use client";

import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowUpRight,
  Award,
  Briefcase,
  Calendar,
  Check,
  Copy,
  ExternalLink,
  Flame,
  Gift,
  Globe,
  Loader2,
  Rocket,
  Settings,
  ShieldCheck,
  TrendingUp,
  Trophy,
  User,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { PageContainer } from "@/components/layout/PageContainer";
import {
  Badge,
  Button,
  EmptyState,
  GlassPanel,
  KpiCard,
} from "@/components/ui";
import type { PublicProfileView } from "@/lib/services/profile-read";
import { cn } from "@/lib/utils";

interface TraderSummaryPayload {
  summary: {
    confirmedTradesCount: number;
    byProductCategory: {
      spot: {
        confirmedTradesCount: number;
        totalVolumeUsd?: string | null;
        totalFeesPaidUsd?: string | null;
      };
      trench: {
        confirmedTradesCount: number;
        totalVolumeUsd?: string | null;
        totalFeesPaidUsd?: string | null;
      };
      perp?: {
        confirmedTradesCount: number;
        totalVolumeUsd?: string | null;
        totalFeesPaidUsd?: string | null;
      };
    };
    byNetwork: {
      solana: {
        confirmedTradesCount: number;
        totalVolumeUsd?: string | null;
      };
      robinhood: {
        confirmedTradesCount: number;
        totalVolumeUsd?: string | null;
      };
    };
  };
  trades: {
    items: Array<{
      id: string;
      network: string;
      productCategory: string;
      direction: string;
      tokenSymbol: string | null;
      tokenAddress: string;
      tradeUsdAmount: string | null;
      confirmedAt: string | null;
    }>;
  };
  activity: {
    items: Array<{
      id: string;
      category: string;
      eventType: string;
      title: string;
      detail: string;
      createdAt: string;
    }>;
  };
}

interface CreatorSummaryPayload {
  summary: {
    confirmedLaunchesCount: number;
    graduatedLaunchesCount: number;
  };
  tokens: {
    items: Array<{
      launchId: string;
      network: string;
      launchMechanism: string;
      launchProvider: string;
      tokenMintAddress: string;
      tokenName: string;
      tokenSymbol: string;
      decimals: number;
      initialSupply: string;
      graduated: boolean;
      txSignature: string | null;
      confirmedAt: string | null;
    }>;
  };
  activity: {
    items: Array<{
      id: string;
      title: string;
      detail: string;
      createdAt: string;
    }>;
  };
}

interface ProfileArenaPayload {
  arena: {
    points: { total: number; daily: number; weekly: number };
    streak: { currentStreak: number; longestStreak: number };
    activeCampaign: { title: string; seasonNumber: number } | null;
    completedQuestsCount: number;
  };
  progression: {
    progression: {
      totalXp: number;
      level: number;
      currentLevelXp: number;
      nextLevelXp: number;
      progressPct: number;
    };
    badges: Array<{
      slug: string;
      title: string;
      description: string;
      category: string;
      rarity: "common" | "rare" | "epic" | "legendary";
      xpReward: number;
      unlocked: boolean;
      unlockedAt: string | null;
    }>;
    unlockedCount: number;
    totalBadgesCount: number;
  };
}

function formatUsd(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return "$0.00";
  const num = typeof val === "string" ? Number.parseFloat(val) : val;
  if (!Number.isFinite(num)) return "$0.00";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

const RARITY_BADGE_VARIANT: Record<
  "common" | "rare" | "epic" | "legendary",
  "neutral" | "emerald" | "silver"
> = {
  common: "neutral",
  rare: "silver",
  epic: "emerald",
  legendary: "silver",
};

type ProfileTab = "overview" | "arena" | "creator" | "activity";

function parseProfileTab(tab: string | null): ProfileTab {
  if (tab === "arena" || tab === "badges") return "arena";
  if (tab === "creator") return "creator";
  if (tab === "activity") return "activity";
  return "overview";
}

export function UserProfileClient({
  profile,
}: {
  profile: PublicProfileView;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const activeTab = parseProfileTab(searchParams.get("tab"));
  const [copiedLink, setCopiedLink] = useState(false);

  function setActiveTab(nextTab: ProfileTab) {
    router.replace(`${pathname}?tab=${nextTab}`, { scroll: false });
  }

  const { data: traderData, isLoading: loadingTrader } =
    useQuery<TraderSummaryPayload>({
      queryKey: ["profile-trader", profile.username],
      queryFn: async () => {
        const res = await fetch(
          `/api/profile/${encodeURIComponent(profile.username)}/trader?limit=10`,
          { cache: "no-store" },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as TraderSummaryPayload;
      },
      staleTime: 30_000,
    });

  const { data: creatorData, isLoading: loadingCreator } =
    useQuery<CreatorSummaryPayload>({
      queryKey: ["profile-creator", profile.username],
      queryFn: async () => {
        const res = await fetch(
          `/api/profile/${encodeURIComponent(profile.username)}/creator?limit=10`,
          { cache: "no-store" },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as CreatorSummaryPayload;
      },
      staleTime: 30_000,
    });

  const { data: arenaData, isLoading: loadingArena } =
    useQuery<ProfileArenaPayload>({
      queryKey: ["profile-arena", profile.username],
      queryFn: async () => {
        const res = await fetch(
          `/api/profile/${encodeURIComponent(profile.username)}/arena`,
          { cache: "no-store" },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as ProfileArenaPayload;
      },
      staleTime: 30_000,
    });

  async function handleCopyShareLink() {
    const url = `${window.location.origin}/profile/${profile.username}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  }

  const prog = arenaData?.progression?.progression;
  const arena = arenaData?.arena;

  return (
    <PageContainer className="gap-4 pb-24 lg:pb-10">
      {/* Profile Identity Card */}
      <GlassPanel
        variant="emerald"
        padding="lg"
        className="relative overflow-hidden border border-[#19e6a2]/25"
      >
        <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
          <div className="flex items-start gap-4">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-[#19e6a2]/40 bg-gradient-to-br from-[#19e6a2]/20 to-[#06100e] text-xl font-bold text-[#84fbe0]">
              {profile.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={profile.image}
                  alt={profile.username}
                  className="h-full w-full object-cover"
                />
              ) : (
                <User className="h-7 w-7" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold tracking-tight text-[#f4f8fa]">
                  {profile.name}
                </h1>
                <Badge variant="emerald">@{profile.username}</Badge>
                <Badge variant="silver">
                  Lv.{prog?.level ?? 1}
                </Badge>
                {profile.isPublicProfile ? (
                  <Badge variant="silver">Public</Badge>
                ) : (
                  <Badge variant="neutral">Private</Badge>
                )}
              </div>
              {profile.bio ? (
                <p className="mt-1.5 max-w-xl text-sm text-[#a8bdc9]">
                  {profile.bio}
                </p>
              ) : (
                <p className="mt-1.5 text-xs text-[#5e727e]">
                  No bio added yet.
                </p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-[#96aab6]">
                <span className="inline-flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5 text-[#19e6a2]" />
                  Joined {new Date(profile.memberSince).toLocaleDateString()}
                </span>
                {profile.websiteUrl ? (
                  <a
                    href={profile.websiteUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[#84fbe0] hover:underline"
                  >
                    <Globe className="h-3.5 w-3.5" />
                    <span>Website</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                ) : null}
                {profile.xHandle ? (
                  <span className="font-mono text-[#cfdce3]">
                    @{profile.xHandle.replace(/^@/, "")}
                  </span>
                ) : null}
              </div>

              {/* XP Bar */}
              {prog ? (
                <div className="mt-3 max-w-md space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-mono text-[#96aab6]">
                    <span>
                      Level {prog.level} · {prog.totalXp.toLocaleString()} XP
                    </span>
                    <span>
                      {prog.currentLevelXp}/{prog.nextLevelXp} XP
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#19e6a2] to-[#84fbe0]"
                      style={{ width: `${prog.progressPct}%` }}
                    />
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:items-end">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="glass"
                size="sm"
                onClick={handleCopyShareLink}
              >
                {copiedLink ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#3ef58a]" />
                    <span>Copied Identity Link</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Share Profile</span>
                  </>
                )}
              </Button>
              <Link href="/arena">
                <Button variant="primary" size="sm">
                  <Trophy className="h-3.5 w-3.5" />
                  <span>Enter Arena</span>
                </Button>
              </Link>
              {profile.isOwner ? (
                <Link href="/settings">
                  <Button variant="ghost" size="sm">
                    <Settings className="h-3.5 w-3.5" />
                    <span>Settings</span>
                  </Button>
                </Link>
              ) : null}
            </div>

            {profile.capabilities ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                <Badge variant="emerald">
                  {profile.capabilities.accountStatus}
                </Badge>
                {profile.capabilities.canTrade ? (
                  <Badge variant="silver">Trading</Badge>
                ) : null}
                {profile.capabilities.canCreateTokens ? (
                  <Badge variant="silver">Creator</Badge>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </GlassPanel>

      {/* Owner Quick Room Links */}
      {profile.isOwner ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Link href="/portfolio">
            <GlassPanel className="flex items-center justify-between p-3.5 hover:border-[#19e6a2]/35 transition-colors">
              <div className="flex items-center gap-2.5">
                <Briefcase className="h-4 w-4 text-[#84fbe0]" />
                <span className="text-xs font-medium text-[#f4f8fa]">
                  Portfolio Vault
                </span>
              </div>
              <ArrowUpRight className="h-3.5 w-3.5 text-[#96aab6]" />
            </GlassPanel>
          </Link>
          <Link href="/referrals">
            <GlassPanel className="flex items-center justify-between p-3.5 hover:border-[#19e6a2]/35 transition-colors">
              <div className="flex items-center gap-2.5">
                <Users className="h-4 w-4 text-[#3ef58a]" />
                <span className="text-xs font-medium text-[#f4f8fa]">
                  Referral Dashboard
                </span>
              </div>
              <ArrowUpRight className="h-3.5 w-3.5 text-[#96aab6]" />
            </GlassPanel>
          </Link>
          <Link href="/rewards">
            <GlassPanel className="flex items-center justify-between p-3.5 hover:border-[#19e6a2]/35 transition-colors">
              <div className="flex items-center gap-2.5">
                <Gift className="h-4 w-4 text-[#84fbe0]" />
                <span className="text-xs font-medium text-[#f4f8fa]">
                  Rewards & Payouts
                </span>
              </div>
              <ArrowUpRight className="h-3.5 w-3.5 text-[#96aab6]" />
            </GlassPanel>
          </Link>
          <Link href="/trade">
            <GlassPanel className="flex items-center justify-between p-3.5 hover:border-[#19e6a2]/35 transition-colors">
              <div className="flex items-center gap-2.5">
                <TrendingUp className="h-4 w-4 text-[#3ef58a]" />
                <span className="text-xs font-medium text-[#f4f8fa]">
                  Trading Room
                </span>
              </div>
              <ArrowUpRight className="h-3.5 w-3.5 text-[#96aab6]" />
            </GlassPanel>
          </Link>
        </div>
      ) : null}

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Verified Trading Volume"
          icon={<TrendingUp className="h-3.5 w-3.5" />}
          value={
            loadingTrader
              ? "Loading..."
              : formatUsd(traderData?.summary?.byProductCategory?.spot?.totalVolumeUsd)
          }
          sublabel={
            traderData?.summary
              ? `${traderData.summary.confirmedTradesCount} reconciled trades`
              : "Cross-chain Spot & Trench volume"
          }
        />
        <KpiCard
          label="Arena Points"
          icon={<Trophy className="h-3.5 w-3.5" />}
          value={
            loadingArena
              ? "Loading..."
              : (arena?.points.total ?? 0).toLocaleString()
          }
          sublabel={
            arena
              ? `${arena.streak.currentStreak}d streak · ${arena.completedQuestsCount} quests`
              : "Seasonal Arena career"
          }
        />
        <KpiCard
          label="Creator Launches"
          icon={<Rocket className="h-3.5 w-3.5" />}
          value={
            loadingCreator
              ? "Loading..."
              : String(creatorData?.summary?.confirmedLaunchesCount ?? 0)
          }
          sublabel={`${creatorData?.summary?.graduatedLaunchesCount ?? 0} graduated`}
        />
        <KpiCard
          label="Badges & Fees"
          icon={<Award className="h-3.5 w-3.5" />}
          value={
            loadingArena
              ? "Loading..."
              : `${arenaData?.progression?.unlockedCount ?? 0}/${arenaData?.progression?.totalBadgesCount ?? 0}`
          }
          sublabel={`Fees paid: ${formatUsd(traderData?.summary?.byProductCategory?.spot?.totalFeesPaidUsd)}`}
        />
      </div>

      {/* Tab Switcher */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.08] pb-3">
        {(
          [
            { id: "overview", label: "Trading & Performance", icon: TrendingUp },
            { id: "arena", label: "Arena Career & Badges", icon: Trophy },
            { id: "creator", label: "Launchpad History", icon: Rocket },
            { id: "activity", label: "Activity History", icon: Activity },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                "inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition-all cursor-pointer",
                activeTab === tab.id
                  ? "border-[#19e6a2]/45 bg-[#19e6a2]/15 text-[#f4f8fa]"
                  : "border-white/[0.08] bg-white/[0.02] text-[#96aab6] hover:text-[#f4f8fa]",
              )}
            >
              <Icon className="h-3.5 w-3.5 text-[#3ef58a]" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === "overview" && (
        <GlassPanel variant="default" padding="md">
          {loadingTrader ? (
            <div className="flex items-center justify-center py-12 text-xs text-[#96aab6]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#19e6a2]" />
              Loading verified trades...
            </div>
          ) : !traderData?.trades?.items?.length ? (
            <EmptyState
              title="No verified trades yet"
              description="Reconciled swaps on Solana and Robinhood Chain appear here."
              action={
                <Link href="/trade">
                  <Button variant="primary" size="sm">
                    Open Trade Terminal
                  </Button>
                </Link>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] font-mono text-[10px] uppercase tracking-wider text-[#7e94a1]">
                    <th className="py-2.5 px-3">Network</th>
                    <th className="py-2.5 px-3">Category</th>
                    <th className="py-2.5 px-3">Side</th>
                    <th className="py-2.5 px-3">Token</th>
                    <th className="py-2.5 px-3 text-right">USD Volume</th>
                    <th className="py-2.5 px-3 text-right">Confirmed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {traderData.trades.items.map((t) => (
                    <tr key={t.id} className="hover:bg-white/[0.02]">
                      <td className="py-2.5 px-3 font-mono uppercase text-[#cfdce3]">
                        {t.network}
                      </td>
                      <td className="py-2.5 px-3 text-[#96aab6]">
                        {t.productCategory}
                      </td>
                      <td className="py-2.5 px-3">
                        <Badge
                          variant={
                            t.direction === "buy" ? "emerald" : "silver"
                          }
                        >
                          {t.direction}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-3 font-medium text-[#f4f8fa]">
                        {t.tokenSymbol || `${t.tokenAddress.slice(0, 6)}…`}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-[#f4f8fa]">
                        {formatUsd(t.tradeUsdAmount)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-[#7e94a1]">
                        {t.confirmedAt
                          ? new Date(t.confirmedAt).toLocaleDateString()
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </GlassPanel>
      )}

      {activeTab === "arena" && (
        <div className="space-y-4">
          <GlassPanel padding="md" className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Flame className="h-4 w-4 text-[#3ef58a]" />
                <h3 className="text-sm font-semibold text-[#f4f8fa]">
                  Achievements & Badges
                </h3>
              </div>
              <Link href="/arena" className="text-xs text-[#84fbe0] hover:underline">
                View Arena Missions →
              </Link>
            </div>
            {loadingArena ? (
              <p className="py-6 text-center text-xs text-[#96aab6]">
                Loading badges...
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {(arenaData?.progression?.badges ?? []).map((b) => (
                  <div
                    key={b.slug}
                    className={cn(
                      "rounded-xl border p-3.5 transition-all",
                      b.unlocked
                        ? "border-[#19e6a2]/40 bg-[#19e6a2]/10"
                        : "border-white/[0.07] bg-white/[0.02] opacity-65",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#f4f8fa]">
                        {b.title}
                      </span>
                      <Badge variant={RARITY_BADGE_VARIANT[b.rarity]}>
                        {b.rarity}
                      </Badge>
                    </div>
                    <p className="mt-1 text-[11px] text-[#96aab6]">
                      {b.description}
                    </p>
                    <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-[#84fbe0]">
                      <span>+{b.xpReward} XP</span>
                      <span>
                        {b.unlocked && b.unlockedAt
                          ? `Unlocked ${new Date(b.unlockedAt).toLocaleDateString()}`
                          : "Locked"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </GlassPanel>
        </div>
      )}

      {activeTab === "creator" && (
        <GlassPanel variant="default" padding="md">
          {loadingCreator ? (
            <div className="flex items-center justify-center py-12 text-xs text-[#96aab6]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#19e6a2]" />
              Loading launched tokens...
            </div>
          ) : !creatorData?.tokens?.items?.length ? (
            <EmptyState
              title="No token launches yet"
              description="Fixed-supply tokens deployed via the HAFNIR Launchpad appear here."
              action={
                <Link href="/create-token">
                  <Button variant="primary" size="sm">
                    Launch a Token
                  </Button>
                </Link>
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {creatorData.tokens.items.map((l) => (
                <div
                  key={l.launchId}
                  className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-white/[0.02] p-3.5"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[#f4f8fa]">
                        {l.tokenName}
                      </span>
                      <Badge variant="emerald">{l.tokenSymbol}</Badge>
                      {l.graduated ? (
                        <Badge variant="silver">Graduated</Badge>
                      ) : null}
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-[#7e94a1]">
                      {l.network} ·{" "}
                      {l.tokenMintAddress
                        ? `${l.tokenMintAddress.slice(0, 8)}…`
                        : "Pending mint"}
                      {l.confirmedAt
                        ? ` · ${new Date(l.confirmedAt).toLocaleDateString()}`
                        : ""}
                    </p>
                  </div>
                  <Link
                    href={`/launchpad/tokens/${l.network}/${l.tokenMintAddress}`}
                    className="inline-flex items-center gap-1 text-xs text-[#84fbe0] hover:underline"
                  >
                    <span>Inspect</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              ))}
            </div>
          )}
        </GlassPanel>
      )}

      {activeTab === "activity" && (
        <GlassPanel variant="default" padding="md">
          {!traderData?.activity?.items?.length ? (
            <EmptyState
              title="No recent activity"
              description="Verified trading and ecosystem events appear here."
            />
          ) : (
            <div className="divide-y divide-white/[0.05]">
              {traderData.activity.items.map((act) => (
                <div
                  key={act.id}
                  className="flex items-center justify-between gap-4 py-3"
                >
                  <div>
                    <p className="text-xs font-medium text-[#f4f8fa]">
                      {act.title}
                    </p>
                    <p className="text-[11px] text-[#96aab6]">{act.detail}</p>
                  </div>
                  <span className="font-mono text-[10px] text-[#7e94a1]">
                    {new Date(act.createdAt).toLocaleDateString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassPanel>
      )}
    </PageContainer>
  );
}
