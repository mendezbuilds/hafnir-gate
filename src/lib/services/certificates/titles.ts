export interface RewardBreakdownItem {
  type: "cashback" | "creator" | "referrer" | string;
  label: string;
  amountUsd?: string | null;
}

export type CanonicalCertificateKind =
  | "trader_rewards"
  | "creator_rewards"
  | "referral_rewards"
  | "combined_rewards"
  | "season_trader_prize"
  | "season_creator_campaign";

export interface ResolvedCertificateHeading {
  kind: CanonicalCertificateKind;
  title: string;
  subtitle: string | null;
  breakdown: RewardBreakdownItem[];
}

function normalizeRewardLabel(raw: string): {
  type: string;
  label: string;
} {
  const lower = raw.trim().toLowerCase();
  if (lower.includes("trader") || lower.includes("cashback")) {
    return { type: "cashback", label: "Trader Rewards" };
  }
  if (lower.includes("creator")) {
    return { type: "creator", label: "Creator Rewards" };
  }
  if (lower.includes("referral") || lower.includes("referrer")) {
    return { type: "referrer", label: "Referral Rewards" };
  }
  return { type: lower || "rewards", label: raw.trim() || "Rewards" };
}

/**
 * Parses `reward_breakdown_json` safely; returns [] on missing/malformed legacy records.
 */
export function parseRewardBreakdownJson(
  raw: string | null | undefined,
): RewardBreakdownItem[] {
  if (!raw?.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: RewardBreakdownItem[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const rawLabel = typeof rec.label === "string" ? rec.label : "";
      const rawType = typeof rec.type === "string" ? rec.type : rawLabel;
      const norm = normalizeRewardLabel(rawLabel || rawType);
      const amountUsd =
        typeof rec.amountUsd === "string" && rec.amountUsd.trim()
          ? rec.amountUsd.trim()
          : null;
      out.push({ type: norm.type, label: norm.label, amountUsd });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Derives the exact canonical certificate title strictly from the payment record.
 * Used identically on the PNG image, public verification page, and X share text.
 * Never reads titles from user input.
 */
export function resolvePayoutCertificateHeading(params: {
  rewardTypesSummary?: string | null;
  rewardBreakdownJson?: string | null;
  rewardCategory?: string | null;
}): ResolvedCertificateHeading {
  let items = parseRewardBreakdownJson(params.rewardBreakdownJson);

  if (items.length === 0) {
    const sourceText =
      params.rewardTypesSummary?.trim() || params.rewardCategory?.trim() || "";
    const parts = sourceText
      .split(/,|&|\band\b/i)
      .map((s) => s.trim())
      .filter(Boolean);

    const seen = new Set<string>();
    const inferred: RewardBreakdownItem[] = [];
    for (const p of parts) {
      const lower = p.toLowerCase();
      if (lower === "hafnir rewards payout" || lower === "ecosystem rewards") {
        continue;
      }
      const norm = normalizeRewardLabel(p);
      if (seen.has(norm.type)) continue;
      seen.add(norm.type);
      inferred.push({ type: norm.type, label: norm.label, amountUsd: null });
    }
    items = inferred;
  }

  // Deduplicate by type while preserving order
  const uniqueItems: RewardBreakdownItem[] = [];
  const seenTypes = new Set<string>();
  for (const item of items) {
    if (seenTypes.has(item.type)) continue;
    seenTypes.add(item.type);
    uniqueItems.push(item);
  }

  if (uniqueItems.length === 1) {
    const only = uniqueItems[0];
    if (only.type === "cashback") {
      return {
        kind: "trader_rewards",
        title: "Trader Rewards Payout",
        subtitle: null,
        breakdown: uniqueItems,
      };
    }
    if (only.type === "creator") {
      return {
        kind: "creator_rewards",
        title: "Creator Rewards Payout",
        subtitle: null,
        breakdown: uniqueItems,
      };
    }
    if (only.type === "referrer") {
      return {
        kind: "referral_rewards",
        title: "Referral Rewards Payout",
        subtitle: null,
        breakdown: uniqueItems,
      };
    }
  }

  if (uniqueItems.length > 1) {
    return {
      kind: "combined_rewards",
      title: "Rewards Payout",
      subtitle: uniqueItems
        .map((i) => (i.amountUsd ? `${i.label} ($${i.amountUsd})` : i.label))
        .join(" · "),
      breakdown: uniqueItems,
    };
  }

  return {
    kind: "combined_rewards",
    title: "Rewards Payout",
    subtitle: null,
    breakdown: [],
  };
}

/**
 * Derives the exact canonical certificate heading for a frozen campaign prize record.
 */
export function resolvePrizeCertificateHeading(params: {
  awardType: "trader_prize" | "creator_campaign";
  seasonNumber?: number;
  rank: number;
  tokenName?: string | null;
}): ResolvedCertificateHeading {
  const season = params.seasonNumber ?? 1;
  if (params.awardType === "creator_campaign") {
    const tokenPart = params.tokenName?.trim()
      ? ` · ${params.tokenName.trim()}`
      : "";
    return {
      kind: "season_creator_campaign",
      title: `Season ${season} Creator Campaign`,
      subtitle: `Rank #${params.rank}${tokenPart}`,
      breakdown: [],
    };
  }

  return {
    kind: "season_trader_prize",
    title: `Season ${season} Trader Prize`,
    subtitle: `Rank #${params.rank}`,
    breakdown: [],
  };
}

/**
 * Builds canonical X share text using the exact certificate title.
 */
export function buildCertificateShareText(params: {
  title: string;
  subtitle?: string | null;
  amountUsd: string;
  referenceId: string;
}): string {
  const detail = params.subtitle?.trim() ? ` (${params.subtitle.trim()})` : "";
  return `Verified HAFNIR ${params.title}${detail} — $${params.amountUsd} USDC on Solana · Ref ${params.referenceId}.`;
}
