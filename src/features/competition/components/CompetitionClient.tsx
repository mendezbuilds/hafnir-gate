"use client";

import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trophy,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageContainer } from "@/components/layout/PageContainer";
import { Badge, Button, EmptyState, GlassPanel } from "@/components/ui";
import type {
  CompetitionDefinition,
  LeaderboardResponse,
} from "@/lib/services/leaderboard";

function formatUsdVolume(val: string | number): string {
  const num = typeof val === "string" ? Number.parseFloat(val) : val;
  if (!Number.isFinite(num)) return "$0.00";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function CompetitionClient({
  initialCompetitions,
}: {
  initialCompetitions: readonly CompetitionDefinition[];
}) {
  const [selectedId, setSelectedId] = useState<string>(
    initialCompetitions[0]?.id ?? "hafnir-all-markets",
  );
  const [page, setPage] = useState(1);

  const { data, isLoading, isFetching, error, refetch } =
    useQuery<LeaderboardResponse>({
      queryKey: ["competition-leaderboard", selectedId, page],
      queryFn: async () => {
        const res = await fetch(
          `/api/competitions/${encodeURIComponent(selectedId)}/leaderboard?page=${page}&limit=20`,
          { cache: "no-store" },
        );
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(body?.error ?? `HTTP ${res.status}`);
        }
        return (await res.json()) as LeaderboardResponse;
      },
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    });

  const activeCompetition =
    data?.competition ??
    initialCompetitions.find((c) => c.id === selectedId) ??
    initialCompetitions[0];

  const viewer = data?.viewer ?? null;
  const top3 = data?.items.slice(0, 3) ?? [];

  return (
    <PageContainer className="gap-4">
      {/* Arena Stage (8 cols) + Personal Standing Card (4 cols) */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <GlassPanel
          variant="emerald"
          padding="none"
          className="relative flex min-h-[240px] flex-col justify-between overflow-hidden border border-[#19e6a2]/30 p-6 sm:p-7 xl:col-span-8"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 hidden w-full md:block md:w-[62%]"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/hafnir/competition-trophy.jpg"
              alt=""
              className="h-full w-full object-cover object-center opacity-85"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#030709] via-[#030709]/70 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#030709] via-transparent to-[#030709]/35" />
          </div>

          <div className="relative z-10 max-w-lg">
            <div className="flex items-center gap-2">
              <Badge variant="emerald" dot>
                Verified Executions
              </Badge>
              <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#3ef58a]">
                CLIMB • COMPETE • PROVE
              </span>
            </div>
            <h2 className="hafnir-display mt-3 text-3xl font-bold tracking-tight text-[#f4f8fa] sm:text-4xl">
              COMPETITION{" "}
              <span className="font-editorial-serif font-normal italic text-[#84fbe0]">
                Arena.
              </span>
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#a8bdc9] sm:text-sm">
              Rankings are computed from reconciled, on-chain confirmed Spot and
              Trench executions with automated wash-trade screening.
            </p>
          </div>

          {/* Inline Arena Pills */}
          <div className="relative z-10 mt-5 flex flex-wrap items-center gap-1.5">
            {initialCompetitions.map((comp) => {
              const active = comp.id === selectedId;
              return (
                <button
                  key={comp.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(comp.id);
                    setPage(1);
                  }}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                    active
                      ? "border-[#19e6a2]/50 bg-[#19e6a2]/22 text-[#84fbe0] shadow-[0_0_16px_-6px_rgba(25,230,162,0.7)]"
                      : "border-white/[0.1] bg-[#04070a]/75 text-[#96aab6] hover:border-white/[0.2] hover:text-[#f4f8fa]"
                  }`}
                >
                  {comp.name.replace("HAFNIR ", "").replace(" Ranking", "")}
                </button>
              );
            })}
          </div>
        </GlassPanel>

        {/* Personal Standing Panel */}
        <GlassPanel
          padding="md"
          className="flex flex-col justify-between gap-4 xl:col-span-4"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Trophy className="h-4 w-4 text-[#3ef58a]" />
              <span className="text-sm font-semibold text-[#f4f8fa]">
                Your Standing
              </span>
            </div>
            <Button
              size="sm"
              variant="glass"
              onClick={() => void refetch()}
              isLoading={isFetching}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              Refresh
            </Button>
          </div>

          {viewer ? (
            <div className="grid grid-cols-2 gap-3">
              <GlassPanel variant="nested" padding="sm">
                <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
                  Rank
                </p>
                <p className="mt-1 font-mono text-2xl font-bold text-[#3ef58a] tabular-nums">
                  {viewer.rank !== null ? `#${viewer.rank}` : "Unranked"}
                </p>
              </GlassPanel>
              <GlassPanel variant="nested" padding="sm">
                <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
                  Volume
                </p>
                <p className="mt-1 font-mono text-lg font-bold text-[#f4f8fa] tabular-nums">
                  {formatUsdVolume(viewer.qualifyingVolumeUsd)}
                </p>
              </GlassPanel>
              <GlassPanel
                variant="nested"
                padding="sm"
                className="col-span-2 flex items-center justify-between"
              >
                <div className="flex items-center gap-2 text-xs">
                  <ShieldCheck className="h-4 w-4 text-[#19e6a2]" />
                  <span className="text-[#cfdce3]">
                    {viewer.qualifyingTradesCount} qualifying trade
                    {viewer.qualifyingTradesCount === 1 ? "" : "s"}
                  </span>
                </div>
                <Badge
                  variant={
                    viewer.eligibilityStatus === "eligible"
                      ? "emerald"
                      : "neutral"
                  }
                >
                  {viewer.eligibilityStatus === "eligible"
                    ? "Eligible"
                    : "Ineligible"}
                </Badge>
              </GlassPanel>
            </div>
          ) : (
            <GlassPanel variant="nested" padding="md">
              <p className="text-xs text-[#96aab6]">
                Sign in and execute verified Spot or Trench trades to establish
                your rank in{" "}
                <span className="text-[#f4f8fa]">
                  {activeCompetition?.name ?? "this arena"}
                </span>
                .
              </p>
            </GlassPanel>
          )}
        </GlassPanel>
      </section>

      {/* Top 3 Podium Strip (when ranked traders exist) */}
      {top3.length > 0 ? (
        <section
          aria-label="Top 3 leaders"
          className="grid grid-cols-1 gap-4 md:grid-cols-3"
        >
          {top3.map((entry) => (
            <GlassPanel
              key={`podium-${entry.rank}-${entry.traderLabel}`}
              variant={entry.rank === 1 ? "emerald" : "default"}
              padding="md"
              className={`flex items-center justify-between border ${
                entry.rank === 1
                  ? "border-[#3ef58a]/45"
                  : "border-white/[0.1]"
              }`}
            >
              <div className="flex items-center gap-3">
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-xl font-mono text-sm font-bold ${
                    entry.rank === 1
                      ? "bg-[#3ef58a]/20 text-[#3ef58a] border border-[#3ef58a]/40"
                      : entry.rank === 2
                        ? "bg-[#d4e1e8]/15 text-[#d4e1e8] border border-[#d4e1e8]/30"
                        : "bg-[#19e6a2]/12 text-[#84fbe0] border border-[#19e6a2]/25"
                  }`}
                >
                  #{entry.rank}
                </div>
                <div>
                  {entry.username ? (
                    <Link
                      href={`/profile/${encodeURIComponent(entry.username)}`}
                      className="text-sm font-semibold text-[#f4f8fa] hover:text-[#84fbe0] hover:underline"
                    >
                      {entry.traderLabel}
                    </Link>
                  ) : (
                    <p className="text-sm font-semibold text-[#f4f8fa]">
                      {entry.traderLabel}
                    </p>
                  )}
                  <p className="font-mono text-[11px] text-[#96aab6]">
                    {entry.qualifyingTradesCount} trades
                  </p>
                </div>
              </div>
              <div className="text-right font-mono">
                <p className="text-sm font-bold text-[#f4f8fa] tabular-nums">
                  {formatUsdVolume(entry.qualifyingVolumeUsd)}
                </p>
                <p className="text-[10px] text-[#19e6a2]">Verified</p>
              </div>
            </GlassPanel>
          ))}
        </section>
      ) : null}

      {/* Leaderboard Table */}
      <GlassPanel
        padding="none"
        className="overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Trophy className="h-4 w-4 text-[#19e6a2]" />
            <div>
              <h3 className="text-sm font-semibold text-[#f4f8fa]">
                {activeCompetition?.name ?? "Leaderboard"}
              </h3>
              <p className="text-xs text-[#96aab6]">
                {activeCompetition?.economicsStatus === "not_configured"
                  ? "Ranking active · Reward pool economics not yet configured"
                  : "Live competition standings"}
              </p>
            </div>
          </div>
          {data?.pagination ? (
            <span className="font-mono text-xs text-[#5e727e]">
              {data.pagination.total} ranked trader
              {data.pagination.total === 1 ? "" : "s"}
            </span>
          ) : null}
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center gap-2 py-14 text-xs text-[#96aab6]">
            <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
            <span>Computing verified leaderboard standings...</span>
          </div>
        ) : error ? (
          <div className="p-6">
            <EmptyState
              icon={<AlertTriangle className="h-5 w-5 text-[#f0b44c]" />}
              title="Unable to Load Leaderboard"
              description={
                error instanceof Error
                  ? error.message
                  : "Failed to fetch leaderboard rankings."
              }
              action={
                <Button
                  size="sm"
                  variant="glass"
                  onClick={() => void refetch()}
                >
                  Retry
                </Button>
              }
            />
          </div>
        ) : !data || data.items.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Trophy className="h-5 w-5" />}
              title="No Qualifying Executions Yet"
              description="Once traders complete reconciled Spot or Trench trades in this window, verified rankings will appear here automatically."
              action={
                <Link href="/trade">
                  <Button size="sm" variant="primary">
                    Start Trading
                  </Button>
                </Link>
              }
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.07] font-mono text-[10px] uppercase tracking-[0.14em] text-[#5e727e]">
                    <th className="px-5 py-3">Rank</th>
                    <th className="px-5 py-3">Trader</th>
                    <th className="px-5 py-3 text-right">Qualifying Volume</th>
                    <th className="px-5 py-3 text-right">Trades</th>
                    <th className="px-5 py-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {data.items.map((entry) => (
                    <tr
                      key={`${entry.rank}-${entry.traderLabel}`}
                      className={`transition-colors hover:bg-white/[0.025] ${
                        entry.isCurrentUser ? "bg-[#19e6a2]/[0.06]" : ""
                      }`}
                    >
                      <td className="px-5 py-3.5 font-mono font-semibold tabular-nums">
                        <span
                          className={
                            entry.rank === 1
                              ? "text-[#3ef58a]"
                              : entry.rank <= 3
                                ? "text-[#84fbe0]"
                                : "text-[#96aab6]"
                          }
                        >
                          #{entry.rank}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2.5">
                          {entry.username ? (
                            <Link
                              href={`/profile/${encodeURIComponent(entry.username)}`}
                              className="font-medium text-[#f4f8fa] hover:text-[#84fbe0] hover:underline"
                            >
                              {entry.traderLabel}
                            </Link>
                          ) : (
                            <span className="font-medium text-[#f4f8fa]">
                              {entry.traderLabel}
                            </span>
                          )}
                          {entry.isCurrentUser ? (
                            <Badge variant="emerald">You</Badge>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono font-semibold text-[#f4f8fa] tabular-nums">
                        {formatUsdVolume(entry.qualifyingVolumeUsd)}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono text-[#96aab6] tabular-nums">
                        {entry.qualifyingTradesCount}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        {entry.reviewStatus === "clean" ? (
                          <span className="inline-flex items-center gap-1 text-[#19e6a2]">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Clean</span>
                          </span>
                        ) : (
                          <Badge variant="warning">Review</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {data.pagination.totalPages > 1 ? (
              <div className="flex items-center justify-between border-t border-white/[0.07] px-5 py-3 text-xs text-[#96aab6]">
                <span>
                  Page {data.pagination.page} of {data.pagination.totalPages}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="glass"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    size="sm"
                    variant="glass"
                    disabled={!data.pagination.hasMore}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </GlassPanel>
    </PageContainer>
  );
}
