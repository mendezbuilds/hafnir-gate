"use client";

import { Activity, ExternalLink, Loader2 } from "lucide-react";
import { Badge, GlassPanel } from "@/components/ui";
import { getSolscanTxUrl } from "@/lib/explorer";
import type { TerminalTradeItem } from "@/lib/services/token-terminal";

interface SpotRecentTradesProps {
  symbol: string;
  network: "solana" | "robinhood" | string;
  trades: TerminalTradeItem[];
  tradesStatus: "live" | "unavailable";
  isLoading: boolean;
}

function formatTradePrice(price: number | null): string {
  if (price === null || !Number.isFinite(price)) return "—";
  if (price >= 1) {
    return `$${price.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    })}`;
  }
  return `$${price.toLocaleString("en-US", {
    minimumFractionDigits: 4,
    maximumFractionDigits: 6,
  })}`;
}

function formatTradeAmount(amount: number | null): string {
  if (amount === null || !Number.isFinite(amount)) return "—";
  if (amount >= 1_000_000) return `${(amount / 1_000_000).toFixed(2)}M`;
  if (amount >= 1_000) return `${(amount / 1_000).toFixed(2)}K`;
  return amount.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

function formatTradeTotal(usd: number | null): string {
  if (usd === null || !Number.isFinite(usd)) return "—";
  return `$${usd.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatTradeTime(tsMs: number): string {
  if (!Number.isFinite(tsMs) || tsMs <= 0) return "—";
  return new Date(tsMs).toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function SpotRecentTrades({
  symbol,
  network,
  trades,
  tradesStatus,
  isLoading,
}: SpotRecentTradesProps) {
  return (
    <GlassPanel padding="none" className="overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.07] px-4 py-3">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-[#19e6a2]" />
          <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#f4f8fa]">
            Recent Trades ({symbol})
          </h3>
        </div>
        <Badge variant={tradesStatus === "live" ? "emerald" : "silver"} dot>
          {tradesStatus === "live" ? `${trades.length} Live` : "Unavailable"}
        </Badge>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#96aab6]">
          <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
          <span>Loading live market trades...</span>
        </div>
      ) : tradesStatus !== "live" || trades.length === 0 ? (
        <div className="px-4 py-6 text-center text-xs text-[#8fa3ae]">
          {network === "solana"
            ? "Recent pool trades are currently unavailable for this market."
            : "Live trade tape is currently available for Solana Spot pools."}
        </div>
      ) : (
        <div className="max-h-[300px] overflow-x-auto overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-[#060c10]/95 backdrop-blur-sm">
              <tr className="border-b border-white/[0.07] font-mono text-[10px] uppercase tracking-[0.14em] text-[#5e727e]">
                <th className="px-4 py-2.5">Side</th>
                <th className="px-3 py-2.5 text-right">Price</th>
                <th className="px-3 py-2.5 text-right">Amount ({symbol.split("/")[0]})</th>
                <th className="px-3 py-2.5 text-right">Total</th>
                <th className="px-4 py-2.5 text-right">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
              {trades.slice(0, 25).map((t) => {
                const isBuy = t.side === "buy";
                return (
                  <tr
                    key={t.id}
                    className="transition-colors hover:bg-white/[0.025]"
                  >
                    <td className="px-4 py-2">
                      <span
                        className={`inline-flex rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          isBuy
                            ? "bg-[#19e6a2]/15 text-[#19e6a2]"
                            : "bg-rose-500/15 text-[#f25f6b]"
                        }`}
                      >
                        {isBuy ? "BUY" : "SELL"}
                      </span>
                    </td>
                    <td
                      className={`px-3 py-2 text-right ${
                        isBuy ? "text-[#84fbe0]" : "text-[#f25f6b]"
                      }`}
                    >
                      {formatTradePrice(t.priceUsd)}
                    </td>
                    <td className="px-3 py-2 text-right text-[#d2e2eb]">
                      {formatTradeAmount(t.tokenAmount)}
                    </td>
                    <td className="px-3 py-2 text-right text-[#f4f8fa]">
                      {formatTradeTotal(t.volumeUsd)}
                    </td>
                    <td className="px-4 py-2 text-right text-[#8fa3ae]">
                      {t.txHash && network === "solana" ? (
                        <a
                          href={getSolscanTxUrl(t.txHash, "solana")}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 hover:text-[#84fbe0]"
                        >
                          <span>{formatTradeTime(t.timestampMs)}</span>
                          <ExternalLink className="h-2.5 w-2.5 opacity-70" />
                        </a>
                      ) : (
                        formatTradeTime(t.timestampMs)
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </GlassPanel>
  );
}
