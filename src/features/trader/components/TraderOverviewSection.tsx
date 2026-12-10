"use client";

import Link from "next/link";
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  Coins,
  ExternalLink,
  Layers,
  ShieldCheck,
} from "lucide-react";
import { Badge, GlassPanel, KpiCard } from "@/components/ui";
import type { TraderOverviewResponse } from "@/lib/services/trader-overview";
import {
  formatBaseUnits,
  formatTimestamp,
  formatUsdAmount,
  formatUsdWithStatus,
  getExplorerTxUrl,
  shortenHash,
} from "../format";

interface TraderOverviewSectionProps {
  overview: TraderOverviewResponse | null;
  loading: boolean;
}

function StatusPill({ status }: { status: string }) {
  if (status === "zero") return null;
  if (status === "unavailable") {
    return <Badge variant="warning">Unavailable</Badge>;
  }
  if (status === "partial") {
    return <Badge variant="warning">Partial</Badge>;
  }
  return <Badge variant="positive">Verified</Badge>;
}

export function TraderOverviewSection({
  overview,
  loading,
}: TraderOverviewSectionProps) {
  if (loading && !overview) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading trader overview">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((idx) => (
            <GlassPanel key={idx} className="h-28 animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <GlassPanel className="h-44 animate-pulse" />
          <GlassPanel className="h-44 animate-pulse" />
        </div>
      </div>
    );
  }

  if (!overview) return null;

  const totalVol = formatUsdWithStatus(
    overview.totalQualifyingVolumeUsd,
    overview.totalVolumeValuationStatus,
  );
  const totalFees = formatUsdWithStatus(
    overview.fees.totalFeesPaidUsd,
    overview.fees.valuationStatus,
  );
  const buyVol = formatUsdWithStatus(
    overview.activityBySide.buy.volumeUsd,
    overview.activityBySide.buy.volumeValuationStatus,
  );
  const sellVol = formatUsdWithStatus(
    overview.activityBySide.sell.volumeUsd,
    overview.activityBySide.sell.volumeValuationStatus,
  );
  const spotsVol = formatUsdWithStatus(
    overview.byProduct.spots.volumeUsd,
    overview.byProduct.spots.volumeValuationStatus,
  );
  const trenchesVol = formatUsdWithStatus(
    overview.byProduct.trenches.volumeUsd,
    overview.byProduct.trenches.volumeValuationStatus,
  );
  const solVol = formatUsdWithStatus(
    overview.byChain.solana.volumeUsd,
    overview.byChain.solana.volumeValuationStatus,
  );
  const evmVol = formatUsdWithStatus(
    overview.byChain.robinhood.volumeUsd,
    overview.byChain.robinhood.volumeValuationStatus,
  );

  return (
    <div className="space-y-5">
      {/* Top KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Qualifying Trading Volume"
          value={totalVol.display}
          sublabel={
            totalVol.badge ??
            "Confirmed & reconciled Spot + Trench executions"
          }
          trailing={<StatusPill status={overview.totalVolumeValuationStatus} />}
        />
        <KpiCard
          label="Confirmed Trades"
          value={String(overview.totalConfirmedTradesCount)}
          sublabel={`${overview.activityBySide.buy.confirmedTradesCount} BUY · ${overview.activityBySide.sell.confirmedTradesCount} SELL`}
          trailing={
            <Badge variant="emerald" dot>
              Reconciled
            </Badge>
          }
        />
        <KpiCard
          label="Trading Fees Paid"
          value={totalFees.display}
          sublabel={
            totalFees.badge ??
            `SOL: ${formatBaseUnits(overview.fees.byChain.solana.feesPaidRaw, 9, "WSOL")} · RH: ${formatBaseUnits(overview.fees.byChain.robinhood.feesPaidRaw, 18, "ETH")}`
          }
          trailing={<StatusPill status={overview.fees.valuationStatus} />}
        />
        <KpiCard
          label="Verified Rewards"
          value="Unavailable"
          sublabel={overview.rewards.reason}
          trailing={<Badge variant="neutral">Phase 3.5</Badge>}
        />
      </div>

      {/* BUY/SELL + Product + Chain Breakdowns */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* BUY / SELL Activity */}
        <GlassPanel className="space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#f3f7f9]">
              BUY / SELL Activity
            </h2>
            <Badge variant="silver">By Side</Badge>
          </div>
          <div className="space-y-2.5">
            <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5">
              <div className="flex items-center gap-2.5">
                <ArrowDownLeft className="h-4 w-4 text-[#19e6a2]" />
                <div>
                  <p className="text-xs font-semibold text-[#f3f7f9]">BUY</p>
                  <p className="text-[11px] text-[#93a7b3] tabular-nums">
                    {overview.activityBySide.buy.confirmedTradesCount} trades
                  </p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-sm font-semibold text-[#f3f7f9] tabular-nums">
                  {buyVol.display}
                </p>
                {buyVol.badge ? (
                  <p className="text-[11px] text-[#f6cb78]">{buyVol.badge}</p>
                ) : null}
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5">
              <div className="flex items-center gap-2.5">
                <ArrowUpRight className="h-4 w-4 text-[#f25f6b]" />
                <div>
                  <p className="text-xs font-semibold text-[#f3f7f9]">SELL</p>
                  <p className="text-[11px] text-[#93a7b3] tabular-nums">
                    {overview.activityBySide.sell.confirmedTradesCount} trades
                  </p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-sm font-semibold text-[#f3f7f9] tabular-nums">
                  {sellVol.display}
                </p>
                {sellVol.badge ? (
                  <p className="text-[11px] text-[#f6cb78]">{sellVol.badge}</p>
                ) : null}
              </div>
            </div>
          </div>
        </GlassPanel>

        {/* Product Breakdown: Spots & Trenches */}
        <GlassPanel className="space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#f3f7f9]">
              Volume by Product
            </h2>
            <Layers className="h-4 w-4 text-[#93a7b3]" />
          </div>
          <div className="space-y-2.5">
            <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5">
              <div>
                <p className="text-xs font-semibold text-[#f3f7f9]">Spots</p>
                <p className="text-[11px] text-[#93a7b3] tabular-nums">
                  {overview.byProduct.spots.confirmedTradesCount} confirmed
                </p>
              </div>
              <div className="text-right">
                <p className="text-sm font-semibold text-[#f3f7f9] tabular-nums">
                  {spotsVol.display}
                </p>
                {spotsVol.badge ? (
                  <p className="text-[11px] text-[#f6cb78]">{spotsVol.badge}</p>
                ) : null}
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5">
              <div>
                <p className="text-xs font-semibold text-[#f3f7f9]">Trenches</p>
                <p className="text-[11px] text-[#93a7b3] tabular-nums">
                  {overview.byProduct.trenches.confirmedTradesCount} confirmed
                </p>
              </div>
              <div className="text-right">
                <p className="text-sm font-semibold text-[#f3f7f9] tabular-nums">
                  {trenchesVol.display}
                </p>
                {trenchesVol.badge ? (
                  <p className="text-[11px] text-[#f6cb78]">
                    {trenchesVol.badge}
                  </p>
                ) : null}
              </div>
            </div>
          </div>
        </GlassPanel>

        {/* Chain Breakdown: Solana & Robinhood */}
        <GlassPanel className="space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#f3f7f9]">
              Volume by Chain
            </h2>
            <Coins className="h-4 w-4 text-[#93a7b3]" />
          </div>
          <div className="space-y-2.5">
            <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5">
              <div>
                <p className="text-xs font-semibold text-[#f3f7f9]">Solana</p>
                <p className="text-[11px] text-[#93a7b3] tabular-nums">
                  {overview.byChain.solana.confirmedTradesCount} trades ·{" "}
                  {formatBaseUnits(overview.byChain.solana.volumeRaw, 9, "WSOL")}
                </p>
              </div>
              <div className="text-right">
                <p className="text-sm font-semibold text-[#f3f7f9] tabular-nums">
                  {solVol.display}
                </p>
                {solVol.badge ? (
                  <p className="text-[11px] text-[#f6cb78]">{solVol.badge}</p>
                ) : null}
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5">
              <div>
                <p className="text-xs font-semibold text-[#f3f7f9]">
                  Robinhood Chain
                </p>
                <p className="text-[11px] text-[#93a7b3] tabular-nums">
                  {overview.byChain.robinhood.confirmedTradesCount} trades ·{" "}
                  {formatBaseUnits(overview.byChain.robinhood.volumeRaw, 18, "ETH")}
                </p>
              </div>
              <div className="text-right">
                <p className="text-sm font-semibold text-[#f3f7f9] tabular-nums">
                  {evmVol.display}
                </p>
                {evmVol.badge ? (
                  <p className="text-[11px] text-[#f6cb78]">{evmVol.badge}</p>
                ) : null}
              </div>
            </div>
          </div>
        </GlassPanel>
      </div>

      {/* Recent Trades + Recent Trading Activity */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <GlassPanel padding="none" className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#19e6a2]" />
              <h2 className="text-sm font-semibold text-[#f3f7f9]">
                Recent Verified Trades
              </h2>
            </div>
            <Badge variant="silver">{overview.recentTrades.length}</Badge>
          </div>
          {overview.recentTrades.length === 0 ? (
            <div className="p-5 text-xs text-[#93a7b3]">
              No confirmed trades yet. Executed swaps on Solana or Robinhood
              Chain will appear here once reconciled.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {overview.recentTrades.slice(0, 5).map((t) => {
                const explorerUrl = getExplorerTxUrl(t.network, t.txSignature);
                return (
                  <div
                    key={`${t.network}:${t.tradeId}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-5 py-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Badge
                        variant={t.side === "buy" ? "positive" : "negative"}
                        className="uppercase text-[10px]"
                      >
                        {t.side}
                      </Badge>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-[#f3f7f9]">
                          {t.token.symbol ?? shortenHash(t.token.address)}
                          <span className="ml-1.5 font-normal text-[#93a7b3]">
                            {t.network === "solana" ? "Solana" : "Robinhood"} ·{" "}
                            {t.productCategory === "trench" ? "Trenches" : "Spots"}
                          </span>
                        </p>
                        <p className="text-[11px] text-[#5d707b]">
                          {formatTimestamp(t.executedAt)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="text-right">
                        <p className="text-xs font-semibold text-[#f3f7f9] tabular-nums">
                          {formatUsdAmount(t.actualNotionalUsd)}
                        </p>
                        <p className="text-[11px] text-[#93a7b3] tabular-nums">
                          Fee:{" "}
                          {formatBaseUnits(
                            t.feesPaidRaw,
                            t.feeAssetDecimals,
                            t.feeAssetSymbol,
                          )}
                        </p>
                      </div>
                      {explorerUrl && t.txSignature ? (
                        <a
                          href={explorerUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`View transaction ${t.txSignature}`}
                          className="rounded-lg p-1.5 text-[#93a7b3] transition-colors hover:bg-white/[0.06] hover:text-[#19e6a2]"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </GlassPanel>

        <GlassPanel padding="none" className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#19e6a2]" />
              <h2 className="text-sm font-semibold text-[#f3f7f9]">
                Recent Trading Activity
              </h2>
            </div>
            <Link
              href="/activity"
              className="text-xs font-medium text-[#19e6a2] hover:underline"
            >
              View all
            </Link>
          </div>
          {overview.recentActivity.length === 0 ? (
            <div className="p-5 text-xs text-[#93a7b3]">
              No trading activity events recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {overview.recentActivity.slice(0, 5).map((act) => (
                <div
                  key={act.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-5 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-[#f3f7f9]">
                      {act.title}
                    </p>
                    {act.detail ? (
                      <p className="mt-0.5 truncate text-[11px] text-[#93a7b3]">
                        {act.detail}
                      </p>
                    ) : null}
                  </div>
                  <span className="font-mono text-[11px] text-[#5d707b]">
                    {formatTimestamp(act.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassPanel>
      </div>
    </div>
  );
}
