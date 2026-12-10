"use client";

import { ChevronLeft, ChevronRight, ExternalLink, Filter } from "lucide-react";
import { Badge, Button, GlassPanel } from "@/components/ui";
import type {
  TraderHistoryItem,
  TraderHistoryQuery,
  TraderHistoryResponse,
} from "@/lib/services/trader-overview";
import {
  formatBaseUnits,
  formatTimestamp,
  formatUsdAmount,
  getExplorerTxUrl,
  shortenHash,
} from "../format";

interface TraderHistorySectionProps {
  history: TraderHistoryResponse | null;
  filters: TraderHistoryQuery;
  loading: boolean;
  error: string | null;
  onChangeFilters: (next: Partial<TraderHistoryQuery>) => void;
  onRetry: () => void;
}

const SELECT_CLASS =
  "rounded-xl border border-white/[0.12] bg-[#0a1318] px-3 py-2 text-base md:text-xs text-[#f3f7f9] outline-none transition-colors focus:border-[#19e6a2]/50";

function TokenAvatar({ item }: { item: TraderHistoryItem }) {
  const label = item.token.symbol ?? item.token.name ?? item.token.address;
  const initial = label.slice(0, 2).toUpperCase();

  if (item.token.logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={item.token.logoUrl}
        alt={item.token.symbol ?? item.token.address}
        className="h-8 w-8 shrink-0 rounded-full border border-white/[0.12] object-cover"
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/[0.12] bg-white/[0.05] font-mono text-[11px] font-semibold text-[#c8d6de]"
    >
      {initial}
    </div>
  );
}

function StatusBadges({ item }: { item: TraderHistoryItem }) {
  if (item.qualifiesForVolume) {
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="positive" dot>
          Confirmed
        </Badge>
        <Badge variant="emerald">Reconciled</Badge>
      </div>
    );
  }

  const variant =
    item.executionStatus === "failed" ? "negative" : "warning";
  const label =
    item.executionStatus === "failed"
      ? "Failed"
      : item.executionStatus === "submitted"
        ? "Submitted"
        : "Prepared";

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge variant={variant}>{label}</Badge>
      <Badge variant="neutral">Not in volume</Badge>
    </div>
  );
}

export function TraderHistorySection({
  history,
  filters,
  loading,
  error,
  onChangeFilters,
  onRetry,
}: TraderHistorySectionProps) {
  const items = history?.items ?? [];
  const pagination = history?.pagination;

  return (
    <GlassPanel padding="none" className="overflow-hidden">
      {/* Header & Filter Bar */}
      <div className="flex flex-col gap-3 border-b border-white/[0.06] px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-2">
          <Filter className="h-4 w-4 text-[#19e6a2]" />
          <h2 className="text-base font-semibold text-[#f3f7f9]">
            Transaction History
          </h2>
          {pagination ? (
            <Badge variant="silver">{pagination.total} total</Badge>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <select
            aria-label="Filter by network"
            className={SELECT_CLASS}
            value={filters.network}
            onChange={(e) =>
              onChangeFilters({
                network: e.target.value as TraderHistoryQuery["network"],
                page: 1,
              })
            }
          >
            <option value="all">All Chains</option>
            <option value="solana">Solana</option>
            <option value="robinhood">Robinhood Chain</option>
          </select>

          <select
            aria-label="Filter by product"
            className={SELECT_CLASS}
            value={filters.product}
            onChange={(e) =>
              onChangeFilters({
                product: e.target.value as TraderHistoryQuery["product"],
                page: 1,
              })
            }
          >
            <option value="all">All Products</option>
            <option value="spot">Spots</option>
            <option value="trench">Trenches</option>
          </select>

          <select
            aria-label="Filter by side"
            className={SELECT_CLASS}
            value={filters.side}
            onChange={(e) =>
              onChangeFilters({
                side: e.target.value as TraderHistoryQuery["side"],
                page: 1,
              })
            }
          >
            <option value="all">All Sides</option>
            <option value="buy">BUY</option>
            <option value="sell">SELL</option>
          </select>

          <select
            aria-label="Filter by status"
            className={SELECT_CLASS}
            value={filters.status}
            onChange={(e) =>
              onChangeFilters({
                status: e.target.value as TraderHistoryQuery["status"],
                page: 1,
              })
            }
          >
            <option value="confirmed">Confirmed Only</option>
            <option value="all">All Statuses</option>
            <option value="prepared">Prepared</option>
            <option value="failed">Failed</option>
          </select>

          <select
            aria-label="Sort order"
            className={SELECT_CLASS}
            value={filters.sort}
            onChange={(e) =>
              onChangeFilters({
                sort: e.target.value as TraderHistoryQuery["sort"],
                page: 1,
              })
            }
          >
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
          </select>
        </div>
      </div>

      {/* Error State */}
      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-[#f25f6b]/10 px-5 py-4 text-xs text-[#ff8a93]">
          <span>{error}</span>
          <Button size="sm" variant="glass" onClick={onRetry}>
            Retry
          </Button>
        </div>
      ) : null}

      {/* Loading State */}
      {loading ? (
        <div
          className="space-y-2 p-5"
          aria-busy="true"
          aria-label="Loading transaction history"
        >
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-12 animate-pulse rounded-xl bg-white/[0.04]"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="p-8 text-center">
          <p className="text-sm font-medium text-[#f3f7f9]">
            No matching trade executions
          </p>
          <p className="mt-1 text-xs text-[#93a7b3]">
            Adjust your filters or execute a swap on Solana or Robinhood Chain
            to see verified history here.
          </p>
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-wider text-[#93a7b3]">
                  <th className="px-5 py-3 font-medium">Side</th>
                  <th className="px-4 py-3 font-medium">Token</th>
                  <th className="px-4 py-3 font-medium">Product / Chain</th>
                  <th className="px-4 py-3 font-medium">Notional / Volume</th>
                  <th className="px-4 py-3 font-medium">Fees Paid</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Transaction</th>
                  <th className="px-5 py-3 text-right font-medium">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {items.map((item) => {
                  const explorerUrl = getExplorerTxUrl(
                    item.network,
                    item.txSignature,
                  );
                  return (
                    <tr
                      key={`${item.network}:${item.tradeId}`}
                      className="transition-colors hover:bg-white/[0.02]"
                    >
                      <td className="px-5 py-3.5">
                        <Badge
                          variant={item.side === "buy" ? "positive" : "negative"}
                          className="uppercase text-[10px]"
                        >
                          {item.side}
                        </Badge>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2.5">
                          <TokenAvatar item={item} />
                          <div className="min-w-0">
                            <p className="font-semibold text-[#f3f7f9]">
                              {item.token.symbol ??
                                shortenHash(item.token.address)}
                            </p>
                            <p className="truncate text-[11px] text-[#93a7b3]">
                              {item.token.name ??
                                shortenHash(item.token.address, 5, 4)}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <p className="font-medium text-[#f3f7f9]">
                          {item.productCategory === "trench"
                            ? "Trenches"
                            : "Spots"}
                        </p>
                        <p className="text-[11px] text-[#93a7b3]">
                          {item.network === "solana"
                            ? "Solana"
                            : "Robinhood Chain"}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 tabular-nums">
                        {item.qualifiesForVolume ? (
                          <>
                            <p className="font-semibold text-[#f3f7f9]">
                              {formatUsdAmount(item.actualNotionalUsd)}
                            </p>
                            <p className="text-[11px] text-[#93a7b3]">
                              {formatBaseUnits(
                                item.actualVolumeRaw,
                                item.amountAssetDecimals,
                                item.amountAssetSymbol,
                              )}
                            </p>
                          </>
                        ) : (
                          <span className="text-[#5d707b]">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 tabular-nums">
                        {item.qualifiesForVolume ? (
                          <>
                            <p className="font-medium text-[#f3f7f9]">
                              {formatBaseUnits(
                                item.feesPaidRaw,
                                item.feeAssetDecimals,
                                item.feeAssetSymbol,
                              )}
                            </p>
                            <p className="text-[11px] text-[#93a7b3]">
                              {formatUsdAmount(item.feesPaidUsd)}
                            </p>
                          </>
                        ) : (
                          <span className="text-[#5d707b]">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <StatusBadges item={item} />
                      </td>
                      <td className="px-4 py-3.5 font-mono">
                        {item.txSignature && explorerUrl ? (
                          <a
                            href={explorerUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#19e6a2] hover:underline"
                          >
                            <span>{shortenHash(item.txSignature)}</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-[#5d707b]">Not submitted</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono text-[11px] text-[#93a7b3]">
                        {formatTimestamp(item.executedAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Card List */}
          <div className="divide-y divide-white/[0.06] md:hidden">
            {items.map((item) => {
              const explorerUrl = getExplorerTxUrl(
                item.network,
                item.txSignature,
              );
              return (
                <div
                  key={`${item.network}:${item.tradeId}`}
                  className="space-y-3 px-4 py-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <TokenAvatar item={item} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <Badge
                            variant={
                              item.side === "buy" ? "positive" : "negative"
                            }
                            className="uppercase text-[10px]"
                          >
                            {item.side}
                          </Badge>
                          <p className="truncate text-xs font-semibold text-[#f3f7f9]">
                            {item.token.symbol ??
                              shortenHash(item.token.address)}
                          </p>
                        </div>
                        <p className="mt-0.5 text-[11px] text-[#93a7b3]">
                          {item.productCategory === "trench"
                            ? "Trenches"
                            : "Spots"}{" "}
                          ·{" "}
                          {item.network === "solana"
                            ? "Solana"
                            : "Robinhood Chain"}
                        </p>
                      </div>
                    </div>
                    <StatusBadges item={item} />
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3 text-xs tabular-nums">
                    <div>
                      <p className="text-[10px] uppercase text-[#93a7b3]">
                        Notional
                      </p>
                      <p className="mt-0.5 font-semibold text-[#f3f7f9]">
                        {item.qualifiesForVolume
                          ? formatUsdAmount(item.actualNotionalUsd)
                          : "—"}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase text-[#93a7b3]">
                        Fees Paid
                      </p>
                      <p className="mt-0.5 font-medium text-[#f3f7f9]">
                        {item.qualifiesForVolume
                          ? formatBaseUnits(
                              item.feesPaidRaw,
                              item.feeAssetDecimals,
                              item.feeAssetSymbol,
                            )
                          : "—"}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-mono text-[#5d707b]">
                      {formatTimestamp(item.executedAt)}
                    </span>
                    {item.txSignature && explorerUrl ? (
                      <a
                        href={explorerUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[#19e6a2] hover:underline"
                      >
                        <span>{shortenHash(item.txSignature)}</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : (
                      <span className="font-mono text-[#5d707b]">
                        Not submitted
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Pagination Footer */}
      {pagination && pagination.total > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] px-5 py-3.5 text-xs text-[#93a7b3]">
          <span className="tabular-nums">
            Page {pagination.page} of {pagination.totalPages} ({pagination.total}{" "}
            records)
          </span>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="glass"
              disabled={pagination.page <= 1 || loading}
              onClick={() => onChangeFilters({ page: pagination.page - 1 })}
              leftIcon={<ChevronLeft className="h-3.5 w-3.5" />}
            >
              Previous
            </Button>
            <Button
              size="sm"
              variant="glass"
              disabled={!pagination.hasMore || loading}
              onClick={() => onChangeFilters({ page: pagination.page + 1 })}
              rightIcon={<ChevronRight className="h-3.5 w-3.5" />}
            >
              Next
            </Button>
          </div>
        </div>
      ) : null}
    </GlassPanel>
  );
}
