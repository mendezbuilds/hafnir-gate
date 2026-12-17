export function formatCompactUsd(v: number | null | undefined): string {
  const safe = v === null || v === undefined || !Number.isFinite(v) ? 0 : v;
  if (safe === 0) return "$0.00";
  const sign = safe < 0 ? "-" : "";
  const abs = Math.abs(safe);
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  if (abs >= 1) return `${sign}$${abs.toFixed(2)}`;
  if (abs >= 0.01) return `${sign}$${abs.toFixed(4)}`;
  return `${sign}$${abs.toFixed(6)}`;
}

export function formatDetailUsd(
  v: number | null | undefined,
  maxFrac = 4,
): string {
  const safe = v === null || v === undefined || !Number.isFinite(v) ? 0 : v;
  if (safe === 0) return "$0.00";
  const sign = safe < 0 ? "-" : "";
  const abs = Math.abs(safe);
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) {
    return `${sign}$${abs.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  }
  return `${sign}$${abs.toLocaleString("en-US", {
    minimumFractionDigits: abs < 1 ? 4 : 2,
    maximumFractionDigits: abs < 0.01 ? 6 : maxFrac,
  })}`;
}

export function formatSignedPct(v: number | null | undefined): string {
  const safe = v === null || v === undefined || !Number.isFinite(v) ? 0 : v;
  return `${safe >= 0 ? "+" : ""}${safe.toFixed(1)}%`;
}

export function formatCount(v: number | null | undefined): string {
  const safe = v === null || v === undefined || !Number.isFinite(v) ? 0 : v;
  return safe.toLocaleString("en-US");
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

/**
 * Resolves a clean display identity for Trenches token cards so unenriched
 * tokens never render as `Unknown TokenUNKNOWN`.
 */
export function formatTrenchesTokenIdentity(asset: {
  name?: string | null;
  symbol?: string | null;
  address: string;
}): {
  displayName: string;
  displaySymbol: string | null;
  isPendingMetadata: boolean;
} {
  const rawName = asset.name?.trim() ?? "";
  const rawSymbol = asset.symbol?.trim() ?? "";
  const isMissingName =
    !rawName || rawName.toLowerCase() === "unknown token";
  const isMissingSymbol =
    !rawSymbol || rawSymbol.toUpperCase() === "UNKNOWN";

  if (isMissingName && isMissingSymbol) {
    return {
      displayName: abbreviateContractAddress(asset.address),
      displaySymbol: "Pending",
      isPendingMetadata: true,
    };
  }

  return {
    displayName: isMissingName
      ? abbreviateContractAddress(asset.address)
      : rawName,
    displaySymbol: isMissingSymbol ? null : rawSymbol,
    isPendingMetadata: isMissingName || isMissingSymbol,
  };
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
