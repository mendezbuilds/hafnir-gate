"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Award,
  CheckCircle2,
  Flame,
  Lock,
  Rocket,
  Sparkles,
  Target,
  Trophy,
  Zap,
} from "lucide-react";
import { Badge, Button, GlassPanel, KpiCard } from "@/components/ui";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { cn } from "@/lib/utils";

interface MissionItem {
  key: string;
  title: string;
  description: string;
  periodType: "daily" | "weekly";
  progressUsd: string;
  targetUsd: string | null;
  progressCount: number;
  targetCount: number | null;
  progressPct: number;
  points: number;
  pointsAwarded: number;
  completed: boolean;
  completedAt: string | null;
}

interface QuestItem {
  slug: string;
  title: string;
  description: string;
  questType: "token_creation" | "volume";
  marketBucket: string | null;
  progressUsd: string;
  targetUsd: string | null;
  progressCount: number;
  targetCount: number | null;
  progressPct: number;
  completed: boolean;
  completedAt: string | null;
  economicsStatus: "unconfigured" | "configured";
  usdcRewardUsd: string | null;
  fundedPoolActive: boolean;
  claimStatus: string;
}

interface ArenaOverviewPayload {
  arena: {
    dayKey: string;
    weekKey: string;
    maxDailyBasePoints: number;
    maxWeeklyBasePoints: number;
    points: { total: number; daily: number; weekly: number };
    streak: {
      currentStreak: number;
      longestStreak: number;
      lastActiveDay: string | null;
      config: {
        economicsStatus: "unconfigured" | "configured";
        milestones: Array<{
          days: number;
          bonusPoints: number | null;
          label: string;
        }>;
      };
    };
    activeCampaign: {
      id: string;
      slug: string;
      title: string;
      description: string;
      seasonNumber: number;
      status: string;
      economicsStatus: string;
      prizePoolUsd: string | null;
      startsAt: string;
      endsAt: string;
    } | null;
    campaigns: Array<{
      id: string;
      slug: string;
      title: string;
      seasonNumber: number;
      status: string;
      economicsStatus: string;
      prizePoolUsd: string | null;
      startsAt: string;
      endsAt: string;
    }>;
    dailyMissions: MissionItem[];
    weeklyMissions: MissionItem[];
    specialQuests: QuestItem[];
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
  } | null;
}

interface LeaderboardRow {
  rank: number;
  userId: string;
  displayName: string;
  username: string | null;
  isPublicProfile: boolean;
  points: number;
}

type ArenaTab =
  | "missions"
  | "quests"
  | "leaderboards"
  | "campaigns"
  | "achievements";

function parseArenaTab(tab: string | null): ArenaTab {
  if (
    tab === "missions" ||
    tab === "quests" ||
    tab === "leaderboards" ||
    tab === "campaigns" ||
    tab === "achievements"
  ) {
    return tab;
  }
  return "missions";
}

function formatUsdCompact(val: string | null): string {
  if (!val) return "$0.00";
  const num = Number(val);
  if (!Number.isFinite(num)) return "$0.00";
  return `$${num.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

export function ArenaRoomClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const activeTab = parseArenaTab(tabParam);

  function selectTab(nextTab: ArenaTab) {
    router.replace(`/arena?tab=${nextTab}`, { scroll: false });
  }
  const [data, setData] = useState<ArenaOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [lbPeriod, setLbPeriod] = useState<"seasonal" | "weekly" | "daily">(
    "seasonal",
  );
  const [lbRows, setLbRows] = useState<LeaderboardRow[]>([]);
  const [lbLoading, setLbLoading] = useState(false);

  const [claimingSlug, setClaimingSlug] = useState<string | null>(null);
  const [claimMessage, setClaimMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/arena/overview", { cache: "no-store" });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Failed to load Arena");
        if (active) setData(json);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load Arena");
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (activeTab !== "leaderboards") return;
    let active = true;
    async function loadLb() {
      setLbLoading(true);
      try {
        const res = await fetch(
          `/api/arena/leaderboards?period=${lbPeriod}&limit=25`,
          { cache: "no-store" },
        );
        const json = await res.json();
        if (res.ok && active) {
          setLbRows(json.items ?? []);
        }
      } finally {
        if (active) setLbLoading(false);
      }
    }
    void loadLb();
    return () => {
      active = false;
    };
  }, [activeTab, lbPeriod]);

  async function handleClaimQuest(slug: string) {
    setClaimingSlug(slug);
    setClaimMessage(null);
    try {
      const res = await fetch(`/api/arena/quests/${slug}/claim`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) {
        setClaimMessage(json.error ?? "Unable to claim quest reward");
        return;
      }
      setClaimMessage(`Claim recorded for ${slug}.`);
      const refreshed = await fetch("/api/arena/overview", { cache: "no-store" });
      if (refreshed.ok) {
        setData(await refreshed.json());
      }
    } finally {
      setClaimingSlug(null);
    }
  }

  const arena = data?.arena;
  const prog = data?.progression?.progression;

  return (
    <PageContainer className="space-y-6 pb-24 lg:pb-10">
      <PageHeader
        title="Arena Room"
        description="Daily & weekly trading missions, special USDC quests, streaks, seasonal campaigns, and points leaderboards."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/trade">
              <Button variant="primary" size="sm">
                Enter Trading Room
              </Button>
            </Link>
            <Link href="/competition">
              <Button variant="glass" size="sm">
                Volume Competitions
              </Button>
            </Link>
            <Link href="/profile">
              <Button variant="ghost" size="sm">
                My Career & Badges
              </Button>
            </Link>
          </div>
        }
      />

      {/* Top KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Seasonal Arena Points"
          value={arena ? arena.points.total.toLocaleString() : "0"}
          sublabel={
            arena
              ? `Today: ${arena.points.daily}/${arena.maxDailyBasePoints} · Week: ${arena.points.weekly}/${arena.maxWeeklyBasePoints}`
              : "Loading points..."
          }
        />
        <KpiCard
          label="Active Streak (UTC)"
          value={arena ? `${arena.streak.currentStreak}d` : "0d"}
          sublabel={
            arena
              ? `Best: ${arena.streak.longestStreak}d · Bonus schedule ${arena.streak.config.economicsStatus}`
              : "Daily UTC activity"
          }
        />
        <KpiCard
          label="Trader Level & XP"
          value={prog ? `Lv.${prog.level}` : "Lv.1"}
          sublabel={
            prog
              ? `${prog.totalXp.toLocaleString()} XP · ${prog.currentLevelXp}/${prog.nextLevelXp} to next`
              : "Sign in to track XP"
          }
        />
        <KpiCard
          label="Special Quests"
          value={
            arena
              ? `${arena.specialQuests.filter((q) => q.completed).length}/${arena.specialQuests.length}`
              : "0/4"
          }
          sublabel="Individual completion records"
        />
      </div>

      {/* Room Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.08] pb-3">
        {(
          [
            { id: "missions", label: "Missions & Streaks", icon: Target },
            { id: "quests", label: "Special Quests", icon: Sparkles },
            { id: "leaderboards", label: "Points Leaderboards", icon: Trophy },
            { id: "campaigns", label: "Campaigns", icon: Flame },
            { id: "achievements", label: "Achievements", icon: Award },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => selectTab(tab.id)}
              className={cn(
                "inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition-all cursor-pointer",
                active
                  ? "border-[#19e6a2]/45 bg-[#19e6a2]/15 text-[#f4f8fa] shadow-[0_0_18px_-6px_rgba(25,230,162,0.55)]"
                  : "border-white/[0.08] bg-white/[0.02] text-[#96aab6] hover:border-white/[0.16] hover:text-[#f4f8fa]",
              )}
            >
              <Icon className="h-3.5 w-3.5 text-[#3ef58a]" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <GlassPanel className="p-8 text-center text-sm text-[#96aab6]">
          Loading Arena telemetry...
        </GlassPanel>
      ) : error ? (
        <GlassPanel className="p-6 text-sm text-rose-300">{error}</GlassPanel>
      ) : arena ? (
        <>
          {activeTab === "missions" && (
            <div className="space-y-6">
              {/* Daily Missions */}
              <GlassPanel className="space-y-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#f4f8fa]">
                      Daily Missions ({arena.dayKey} UTC)
                    </h3>
                    <p className="text-xs text-[#96aab6]">
                      Fed automatically by verified trades. Max base daily points:{" "}
                      {arena.maxDailyBasePoints} pts.
                    </p>
                  </div>
                  <Badge variant="emerald">
                    {arena.points.daily} / {arena.maxDailyBasePoints} pts
                  </Badge>
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {arena.dailyMissions.map((m) => (
                    <div
                      key={m.key}
                      className="hafnir-glass-nested rounded-xl p-4 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-[#f4f8fa]">
                              {m.title}
                            </span>
                            {m.completed ? (
                              <CheckCircle2 className="h-4 w-4 text-[#3ef58a]" />
                            ) : null}
                          </div>
                          <p className="mt-0.5 text-xs text-[#96aab6]">
                            {m.description}
                          </p>
                        </div>
                        <Badge variant={m.completed ? "emerald" : "neutral"}>
                          +{m.points} pts
                        </Badge>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#19e6a2] to-[#3ef58a] transition-all"
                          style={{ width: `${m.progressPct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono text-[#96aab6]">
                        <span>
                          {m.targetUsd
                            ? `${formatUsdCompact(m.progressUsd)} / ${formatUsdCompact(m.targetUsd)}`
                            : `${m.progressCount} / ${m.targetCount ?? 1} trades`}
                        </span>
                        <span>{m.progressPct}%</span>
                      </div>
                    </div>
                  ))}
                </div>
              </GlassPanel>

              {/* Weekly Missions */}
              <GlassPanel className="space-y-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#f4f8fa]">
                      Weekly Missions ({arena.weekKey} UTC)
                    </h3>
                    <p className="text-xs text-[#96aab6]">
                      Cumulative weekly volume and HAFNIR Launchpad activity. Max base
                      weekly points: {arena.maxWeeklyBasePoints.toLocaleString()} pts.
                    </p>
                  </div>
                  <Badge variant="silver">
                    {arena.points.weekly} / {arena.maxWeeklyBasePoints} pts
                  </Badge>
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {arena.weeklyMissions.map((m) => (
                    <div
                      key={m.key}
                      className="hafnir-glass-nested rounded-xl p-4 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-[#f4f8fa]">
                              {m.title}
                            </span>
                            {m.completed ? (
                              <CheckCircle2 className="h-4 w-4 text-[#3ef58a]" />
                            ) : null}
                          </div>
                          <p className="mt-0.5 text-xs text-[#96aab6]">
                            {m.description}
                          </p>
                        </div>
                        <Badge variant={m.completed ? "emerald" : "neutral"}>
                          +{m.points} pts
                        </Badge>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#84fbe0] to-[#19e6a2] transition-all"
                          style={{ width: `${m.progressPct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono text-[#96aab6]">
                        <span>
                          {m.targetUsd
                            ? `${formatUsdCompact(m.progressUsd)} / ${formatUsdCompact(m.targetUsd)}`
                            : `${m.progressCount} / ${m.targetCount ?? 10} trades`}
                        </span>
                        <span>{m.progressPct}%</span>
                      </div>
                    </div>
                  ))}
                </div>
              </GlassPanel>

              {/* Streak Milestones */}
              <GlassPanel className="space-y-3 p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Zap className="h-4 w-4 text-[#3ef58a]" />
                    <h3 className="text-sm font-semibold text-[#f4f8fa]">
                      Daily Activity Streak
                    </h3>
                  </div>
                  <Badge variant="neutral">
                    Bonus Multipliers:{" "}
                    {arena.streak.config.economicsStatus === "configured"
                      ? "Active"
                      : "Configurable (Pending Approval)"}
                  </Badge>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {arena.streak.config.milestones.map((ms) => {
                    const reached = arena.streak.currentStreak >= ms.days;
                    return (
                      <div
                        key={ms.days}
                        className={cn(
                          "rounded-xl border p-3 text-center",
                          reached
                            ? "border-[#19e6a2]/45 bg-[#19e6a2]/10"
                            : "border-white/[0.07] bg-white/[0.02]",
                        )}
                      >
                        <div className="text-xs font-semibold text-[#f4f8fa]">
                          {ms.label}
                        </div>
                        <div className="mt-1 font-mono text-[11px] text-[#96aab6]">
                          {ms.bonusPoints !== null
                            ? `+${ms.bonusPoints} pts`
                            : "Bonus TBD"}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </GlassPanel>
            </div>
          )}

          {activeTab === "quests" && (
            <GlassPanel className="space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#f4f8fa]">
                    Special Quests (Individual USDC Rewards)
                  </h3>
                  <p className="text-xs text-[#96aab6]">
                    Every eligible participant who completes a funded Special Quest
                    receives an individual completion record and USDC claim.
                  </p>
                </div>
                {claimMessage ? (
                  <Badge variant="silver">{claimMessage}</Badge>
                ) : null}
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {arena.specialQuests.map((q) => (
                  <div
                    key={q.slug}
                    className="hafnir-glass-nested flex flex-col justify-between rounded-xl p-4 space-y-3"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {q.questType === "token_creation" ? (
                            <Rocket className="h-4 w-4 text-[#84fbe0]" />
                          ) : (
                            <Award className="h-4 w-4 text-[#3ef58a]" />
                          )}
                          <h4 className="text-sm font-semibold text-[#f4f8fa]">
                            {q.title}
                          </h4>
                        </div>
                        <Badge
                          variant={
                            q.completed
                              ? "emerald"
                              : q.fundedPoolActive
                                ? "silver"
                                : "neutral"
                          }
                        >
                          {q.fundedPoolActive && q.usdcRewardUsd
                            ? `${formatUsdCompact(q.usdcRewardUsd)} USDC`
                            : "Reward Unconfigured"}
                        </Badge>
                      </div>
                      <p className="text-xs text-[#96aab6]">{q.description}</p>
                    </div>

                    <div className="space-y-2">
                      <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#19e6a2] to-[#84fbe0]"
                          style={{ width: `${q.progressPct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono text-[#96aab6]">
                        <span>
                          {q.targetUsd
                            ? `${formatUsdCompact(q.progressUsd)} / ${formatUsdCompact(q.targetUsd)}`
                            : `${q.progressCount} / ${q.targetCount ?? 1} launch`}
                        </span>
                        <span>{q.completed ? "Completed" : `${q.progressPct}%`}</span>
                      </div>

                      <div className="pt-1">
                        {q.completed && q.fundedPoolActive && q.claimStatus === "eligible" ? (
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={claimingSlug === q.slug}
                            onClick={() => handleClaimQuest(q.slug)}
                            className="w-full"
                          >
                            {claimingSlug === q.slug
                              ? "Submitting Claim..."
                              : "Claim USDC Reward"}
                          </Button>
                        ) : q.completed && !q.fundedPoolActive ? (
                          <div className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-[11px] text-[#96aab6]">
                            <Lock className="h-3.5 w-3.5 text-[#84fbe0]" />
                            <span>
                              Completed · Awaiting funded USDC pool activation
                            </span>
                          </div>
                        ) : (
                          <Link
                            href={
                              q.questType === "token_creation"
                                ? "/create-token"
                                : q.marketBucket === "graduated"
                                  ? "/trenches"
                                  : "/assets"
                            }
                            className="block text-center text-xs font-medium text-[#84fbe0] hover:underline"
                          >
                            Go to{" "}
                            {q.questType === "token_creation"
                              ? "Token Launchpad"
                              : "Trading Room"}{" "}
                            →
                          </Link>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </GlassPanel>
          )}

          {activeTab === "leaderboards" && (
            <GlassPanel className="space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#f4f8fa]">
                    Arena Points Leaderboards
                  </h3>
                  <p className="text-xs text-[#96aab6]">
                    Points rankings across Daily, Weekly, and Seasonal timeframes.
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {(["seasonal", "weekly", "daily"] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setLbPeriod(p)}
                      className={cn(
                        "rounded-lg border px-3 py-1.5 text-xs font-medium capitalize transition-colors cursor-pointer",
                        lbPeriod === p
                          ? "border-[#19e6a2]/45 bg-[#19e6a2]/15 text-[#f4f8fa]"
                          : "border-white/[0.08] bg-white/[0.02] text-[#96aab6] hover:text-[#f4f8fa]",
                      )}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              {lbLoading ? (
                <p className="py-6 text-center text-xs text-[#96aab6]">
                  Loading rankings...
                </p>
              ) : lbRows.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#96aab6]">
                  No Arena points recorded for this period yet. Execute verified
                  trades in the Trading Room to climb the leaderboard.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-white/[0.08] font-mono text-[10px] uppercase text-[#96aab6]">
                      <tr>
                        <th className="py-2 pr-4">Rank</th>
                        <th className="py-2 pr-4">Trader</th>
                        <th className="py-2 text-right">Arena Points</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {lbRows.map((row) => (
                        <tr key={row.userId}>
                          <td className="py-2.5 pr-4 font-mono text-[#84fbe0]">
                            #{row.rank}
                          </td>
                          <td className="py-2.5 pr-4 text-[#f4f8fa]">
                            {row.isPublicProfile && row.username ? (
                              <Link
                                href={`/profile/${row.username}`}
                                className="hover:text-[#3ef58a] hover:underline"
                              >
                                {row.displayName}
                              </Link>
                            ) : (
                              row.displayName
                            )}
                          </td>
                          <td className="py-2.5 text-right font-mono font-semibold text-[#3ef58a]">
                            {row.points.toLocaleString()} pts
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </GlassPanel>
          )}

          {activeTab === "campaigns" && (
            <GlassPanel className="space-y-4 p-5">
              <h3 className="text-sm font-semibold text-[#f4f8fa]">
                Seasonal Campaigns & History
              </h3>
              <div className="space-y-3">
                {arena.campaigns.map((c) => (
                  <div
                    key={c.id}
                    className="hafnir-glass-nested flex flex-wrap items-center justify-between gap-3 rounded-xl p-4"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-[#f4f8fa]">
                          {c.title}
                        </span>
                        <Badge
                          variant={c.status === "active" ? "emerald" : "neutral"}
                        >
                          {c.status}
                        </Badge>
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-[#96aab6]">
                        {new Date(c.startsAt).toLocaleDateString()} –{" "}
                        {new Date(c.endsAt).toLocaleDateString()}
                      </p>
                    </div>
                    <Badge variant="neutral">
                      {c.economicsStatus === "configured" && c.prizePoolUsd
                        ? `Prize Pool: ${formatUsdCompact(c.prizePoolUsd)}`
                        : "Prize Pool Pending Approval"}
                    </Badge>
                  </div>
                ))}
              </div>
            </GlassPanel>
          )}

          {activeTab === "achievements" && (
            <GlassPanel className="space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#f4f8fa]">
                    Arena Achievements & Badges
                  </h3>
                  <p className="text-xs text-[#96aab6]">
                    Unlocked automatically from verified trading volume, launches,
                    Arena points, and daily streaks.
                  </p>
                </div>
                <Badge variant="emerald">
                  {data?.progression?.unlockedCount ?? 0} /{" "}
                  {data?.progression?.totalBadgesCount ?? 0} Unlocked
                </Badge>
              </div>
              {!data?.progression?.badges?.length ? (
                <p className="py-6 text-center text-xs text-[#96aab6]">
                  Sign in to view and unlock achievement badges.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {data.progression.badges.map((b) => (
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
                        <Badge
                          variant={
                            b.rarity === "epic"
                              ? "emerald"
                              : b.rarity === "common"
                                ? "neutral"
                                : "silver"
                          }
                        >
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
          )}
        </>
      ) : null}
    </PageContainer>
  );
}
