"use client";

import { AlertTriangle, Clock } from "lucide-react";
import { useEffect, useState } from "react";

export const DEFAULT_MARKET_STALE_THRESHOLD_MS = 90 * 60 * 1000;

function formatRelativeAge(ageMs: number): string {
  const sec = Math.max(0, Math.floor(ageMs / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function formatThresholdLabel(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min % 60 === 0 && min >= 60) {
    return `${min / 60}h`;
  }
  return `${min}m`;
}

interface MarketDataFreshnessBarProps {
  lastUpdatedAtMs: number | null | undefined;
  isStaleOverride?: boolean;
  staleThresholdMs?: number;
  className?: string;
}

/**
 * Displays canonical "Last updated" time from the latest full successful sync,
 * a configurable stale warning badge (default >90m), and required CoinGecko attribution.
 */
export function MarketDataFreshnessBar({
  lastUpdatedAtMs,
  isStaleOverride,
  staleThresholdMs = DEFAULT_MARKET_STALE_THRESHOLD_MS,
  className = "",
}: MarketDataFreshnessBarProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const validTs =
    typeof lastUpdatedAtMs === "number" &&
    Number.isFinite(lastUpdatedAtMs) &&
    lastUpdatedAtMs > 0
      ? lastUpdatedAtMs
      : null;

  const thresholdMs =
    typeof staleThresholdMs === "number" &&
    Number.isFinite(staleThresholdMs) &&
    staleThresholdMs > 0
      ? staleThresholdMs
      : DEFAULT_MARKET_STALE_THRESHOLD_MS;

  const ageMs = validTs !== null ? Math.max(0, nowMs - validTs) : null;
  const isStale =
    isStaleOverride === true || (ageMs !== null && ageMs > thresholdMs);

  return (
    <div
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-[#8fa3ae] ${className}`}
      data-testid="market-freshness-bar"
    >
      <span
        className="inline-flex items-center gap-1"
        title={validTs ? new Date(validTs).toISOString() : undefined}
      >
        <Clock className="h-3 w-3 text-[#5e727e]" />
        {validTs !== null && ageMs !== null ? (
          <span>Last updated {formatRelativeAge(ageMs)}</span>
        ) : (
          <span>Last updated unavailable</span>
        )}
      </span>

      {isStale ? (
        <span
          className="inline-flex items-center gap-1 rounded-full border border-[#f0b44c]/35 bg-[#f0b44c]/12 px-2 py-0.5 text-[10px] font-semibold text-[#f6cb78]"
          data-testid="market-stale-warning"
        >
          <AlertTriangle className="h-3 w-3" />
          <span>Data may be stale (&gt;{formatThresholdLabel(thresholdMs)})</span>
        </span>
      ) : null}

      <span className="text-[#5e727e]">
        Data provided by{" "}
        <a
          href="https://www.coingecko.com/"
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#8fa3ae] underline decoration-white/20 underline-offset-2 transition-colors hover:text-[#84fbe0]"
        >
          CoinGecko
        </a>
      </span>
    </div>
  );
}
