/**
 * Formats a token USD price without scientific notation.
 * Preserves significant digits for sub-cent prices and never rounds a nonzero price to "$0.00".
 */
export function formatUsdPrice(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "Unavailable";
  }
  if (value === 0) return "$0.00";
  if (value < 0) return `-${formatUsdPrice(Math.abs(value))}`;
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) {
    return `$${value.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (value >= 1) {
    return `$${value.toFixed(2)}`;
  }

  // Sub-dollar positive price: compute leading zero count and keep 4 significant digits
  const leadingZeros = Math.max(0, Math.floor(-Math.log10(value)));
  const decimals = Math.min(14, leadingZeros + 4);
  const fixed = value.toFixed(decimals);
  // Trim trailing zeros only after at least 2 decimal places
  const [whole, frac = ""] = fixed.split(".");
  const trimmedFrac = frac.replace(/0+$/, "");
  const paddedFrac = trimmedFrac.length >= 2 ? trimmedFrac : frac.slice(0, 2);
  return `$${whole}.${paddedFrac}`;
}

/**
 * Formats USD market cap and liquidity with compact K/M/B suffixes.
 * Returns "$0.00" when genuinely zero and "Unavailable" when null/non-finite.
 */
export function formatUsdCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "Unavailable";
  }
  if (value === 0) return "$0.00";
  if (value < 0) return `-${formatUsdCompact(Math.abs(value))}`;
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(2)}K`;
  if (value >= 0.01) return `$${value.toFixed(2)}`;
  return formatUsdPrice(value);
}
