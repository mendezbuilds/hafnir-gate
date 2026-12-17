export function formatCompactUsd(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  if (v >= 1_000_000_000) return `$${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `$${(v / 1_000).toFixed(1)}K`;
  if (v >= 1) return `$${v.toFixed(2)}`;
  if (v >= 0.01) return `$${v.toFixed(4)}`;
  return `$${v.toFixed(6)}`;
}

export function formatSignedPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
}

export function formatDiscoveryAge(
  discoveredAtMs: number | null | undefined,
  nowMs: number = Date.now(),
): string {
  if (
    discoveredAtMs === null ||
    discoveredAtMs === undefined ||
    !Number.isFinite(discoveredAtMs) ||
    discoveredAtMs <= 0
  ) {
    return "—";
  }
  const diffMs = nowMs - discoveredAtMs;
  if (diffMs < 0) return "—";
  const sec = Math.floor(diffMs / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  const days = Math.floor(hr / 24);
  return `${days}d`;
}

export function abbreviateContractAddress(address: string): string {
  const trimmed = address.trim();
  if (trimmed.length <= 10) return trimmed;
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
}

export const STALE_MARKET_DATA_THRESHOLD_MS = 5 * 60 * 1000;

export function formatMarketDataFreshness(
  updatedAtMs: number | null | undefined,
  nowMs: number = Date.now(),
): { label: string; isStale: boolean } {
  if (
    updatedAtMs === null ||
    updatedAtMs === undefined ||
    !Number.isFinite(updatedAtMs) ||
    updatedAtMs <= 0
  ) {
    return { label: "Updated —", isStale: true };
  }
  const diffMs = Math.max(0, nowMs - updatedAtMs);
  const ageText = formatDiscoveryAge(updatedAtMs, nowMs);
  const isStale = diffMs > STALE_MARKET_DATA_THRESHOLD_MS;
  return {
    label: isStale ? `Stale · ${ageText}` : `Updated ${ageText}`,
    isStale,
  };
}
