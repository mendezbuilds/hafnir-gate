import type { SupportedNetwork, ValuationStatus } from "@/lib/services/trader-overview";

export function formatUsdAmount(rawUsd: string | null): string {
  if (rawUsd === null) return "Unavailable";
  const num = Number(rawUsd);
  if (!Number.isFinite(num)) return "Unavailable";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatUsdWithStatus(
  rawUsd: string | null,
  status: ValuationStatus,
): { display: string; badge: string | null } {
  if (status === "zero") {
    return { display: "$0.00", badge: null };
  }
  if (status === "unavailable" || rawUsd === null) {
    return { display: "Unavailable", badge: "Valuation unavailable" };
  }
  if (status === "partial") {
    return { display: formatUsdAmount(rawUsd), badge: "Partial valuation" };
  }
  return { display: formatUsdAmount(rawUsd), badge: null };
}

export function formatBaseUnits(
  raw: string | null,
  decimals: number,
  symbol: string,
): string {
  if (raw === null) return "Unavailable";
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return "Unavailable";

  const value = BigInt(trimmed);
  const divisor = BigInt(10) ** BigInt(decimals);
  const whole = value / divisor;
  const remainder = value % divisor;

  if (remainder === BigInt(0)) {
    return `${whole.toString()} ${symbol}`;
  }

  const fracPadded = remainder.toString().padStart(decimals, "0");
  const maxFrac = decimals > 6 ? 6 : decimals;
  const trimmedFrac = fracPadded.slice(0, maxFrac).replace(/0+$/, "");
  if (!trimmedFrac) {
    return value > BigInt(0) ? `<0.000001 ${symbol}` : `0 ${symbol}`;
  }
  return `${whole.toString()}.${trimmedFrac} ${symbol}`;
}

export function shortenHash(value: string, head = 6, tail = 4): string {
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export function getExplorerTxUrl(
  network: SupportedNetwork,
  txSignature: string | null,
): string | null {
  if (!txSignature) return null;
  if (network === "solana") {
    return `https://solscan.io/tx/${encodeURIComponent(txSignature)}`;
  }
  if (network === "robinhood") {
    return `https://robinhoodchain.blockscout.com/tx/${encodeURIComponent(txSignature)}`;
  }
  return null;
}

export function formatTimestamp(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
