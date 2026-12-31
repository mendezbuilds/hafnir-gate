import { PublicKey } from "@solana/web3.js";
import { isAddress } from "viem";
import { z } from "zod";

export const USD_SCALE = BigInt(100_000_000); // 1e8
export const MINIMUM_PAYOUT_USD_SCALED = BigInt(5) * USD_SCALE; // $5.00 combined available balance
export const MINIMUM_PAYOUT_USD = "5.00";
export const REFERRAL_MINIMUM_PAYOUT_USD_SCALED = MINIMUM_PAYOUT_USD_SCALED;
export const REFERRAL_MINIMUM_PAYOUT_USD = MINIMUM_PAYOUT_USD;
export const PLATFORM_PAYOUT_FEE_PCT = 0;
export const PAYOUT_TARGET_HOURS = 8;
export const SOLANA_USDC_MAINNET_MINT =
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export const PAYOUT_SOURCES = [
  "combined",
  "referral",
  "campaign",
  "general",
] as const;
export type PayoutSource = (typeof PAYOUT_SOURCES)[number];

export const PAYOUT_NETWORKS = ["solana", "robinhood"] as const;
export type PayoutNetwork = (typeof PAYOUT_NETWORKS)[number];

export const PAYOUT_DESTINATION_TYPES = ["connected", "external"] as const;
export type PayoutDestinationType = (typeof PAYOUT_DESTINATION_TYPES)[number];

export const PAYOUT_STATUSES = [
  "requested",
  "approved",
  "processing",
  "paid",
  "rejected",
  "failed",
] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

export function isPayoutsEnabled(): boolean {
  return process.env.PAYOUTS_ENABLED?.trim().toLowerCase() === "true";
}

export function maskWalletAddress(address: string | null | undefined): string {
  const trimmed = address?.trim() ?? "";
  if (!trimmed) return "••••";
  if (trimmed.length <= 10) return `${trimmed.slice(0, 2)}•••${trimmed.slice(-2)}`;
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
}

export const createPayoutRequestSchema = z.object({
  network: z.literal("solana").default("solana"),
  payoutSource: z.enum(PAYOUT_SOURCES).default("combined"),
  destinationType: z.enum(PAYOUT_DESTINATION_TYPES),
  destinationAddress: z.string().trim().min(10).max(128),
  amountUsd: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,8})?$/, "Enter a valid USD amount (up to 8 decimals)"),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export type CreatePayoutRequestInput = z.infer<typeof createPayoutRequestSchema>;

export interface RewardHistoryEntry {
  id: string;
  source: "cashback" | "creator" | "referrer" | "referral" | "competition";
  sourceLabel: string; // Always prop-firm style: "Trader Rewards" | "Creator Rewards" | "Referral Rewards"
  status: string;
  economicsStatus: string;
  assetSymbol: string | null;
  amountUsd: string | null;
  rewardAssetAmountRaw: string | null;
  shareBps: number | null;
  network: string | null;
  tokenAddress: string | null;
  holdReason: string | null;
  earnedAt: string;
  approvedAt: string | null;
}

export interface PayoutHistoryEntry {
  id: string;
  referenceId: string;
  network: PayoutNetwork;
  payoutAsset: string;
  destinationType: PayoutDestinationType;
  destinationAddress: string;
  maskedDestinationAddress: string;
  amountUsd: string;
  platformFeeUsd: string;
  netAmountUsd: string;
  rewardTypesSummary: string | null;
  networkFeeNote: string;
  status: PayoutStatus;
  txSignature: string | null;
  failureReason: string | null;
  rejectionReason: string | null;
  certificateReferenceId: string | null;
  requestedAt: string;
  approvedAt: string | null;
  processingAt: string | null;
  paidAt: string | null;
  rejectedAt: string | null;
  failedAt: string | null;
}

export interface ConnectedPayoutWallet {
  id: string;
  chainFamily: "solana" | "evm";
  networkLabel: string;
  address: string;
  walletProvider: string;
}

export interface RewardsCategorySummary {
  availableUsd: string;
  pendingUsd: string;
  heldUsd: string;
  count: number;
}

export interface RewardsOverviewResponse {
  summary: {
    totalEarnedUsd: string;
    availableRewardsUsd: string;
    pendingRewardsUsd: string;
    heldRewardsUsd: string;
    reservedRewardsUsd: string; // requested + approved + processing
    totalPaidUsd: string;
    minimumPayoutUsd: string;
    platformFeePct: number;
    targetPayoutHours: number;
    isEligibleForPayout: boolean;
    awaitingEconomicsCount: number;
    byCategory: {
      trader: RewardsCategorySummary;
      creator: RewardsCategorySummary;
      referral: RewardsCategorySummary;
    };
  };
  settlementStatus: {
    operational: boolean;
    payoutsEnabled: boolean;
    reason: string;
  };
  connectedWallets: ConnectedPayoutWallet[];
  rewardHistory: RewardHistoryEntry[];
  payoutHistory: PayoutHistoryEntry[];
}

export interface PayoutCertificateRecord {
  referenceId: string;
  verificationCode: string;
  recipientDisplayName: string;
  amountUsd: string;
  platformFeeUsd: string;
  netAmountUsd: string;
  /** Canonical title computed strictly from the payment record (never user input). */
  title?: string;
  subtitle?: string | null;
  breakdown?: Array<{ type: string; label: string; amountUsd?: string | null }>;
  shareText?: string;
  rank?: number | null;
  tokenName?: string | null;
  rewardCategory: string;
  rewardTypesSummary: string;
  network: PayoutNetwork;
  maskedDestinationAddress: string;
  txSignature: string;
  issuedAt: string;
  paidAt: string;
  verified: boolean;
}

/**
 * Parses a positive decimal USD string into 1e8-scaled BigInt without floating-point loss.
 */
export function parseUsdToScaled(raw: string | null | undefined): bigint {
  if (!raw) return BigInt(0);
  const trimmed = raw.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return BigInt(0);
  const [wholePart, fracPart = ""] = trimmed.split(".");
  const paddedFrac = (fracPart + "00000000").slice(0, 8);
  return BigInt(wholePart) * USD_SCALE + BigInt(paddedFrac);
}

/**
 * Formats a 1e8-scaled BigInt USD value as a 2-decimal display string (truncates fractions cleanly).
 */
export function formatScaledUsd2(scaled: bigint): string {
  const negative = scaled < BigInt(0);
  const abs = negative ? -scaled : scaled;
  const whole = abs / USD_SCALE;
  const frac = abs % USD_SCALE;
  const cents = (frac / BigInt(1_000_000)).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${cents}`;
}

export function formatScaledUsd8(scaled: bigint): string {
  const negative = scaled < BigInt(0);
  const abs = negative ? -scaled : scaled;
  const whole = abs / USD_SCALE;
  const frac = (abs % USD_SCALE).toString().padStart(8, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${frac}`;
}

/**
 * Validates a payout destination address strictly against the selected network.
 * Solana addresses are never accepted for Robinhood Chain and vice versa.
 */
export function validatePayoutDestinationAddress(
  network: PayoutNetwork,
  rawAddress: string,
): { ok: true; address: string; normalized: string } | { ok: false; error: string } {
  const trimmed = rawAddress.trim();
  if (!trimmed) {
    return { ok: false, error: "Destination wallet address is required." };
  }

  if (network === "solana") {
    if (trimmed.startsWith("0x")) {
      return {
        ok: false,
        error: "EVM (0x...) addresses are not valid for Solana payouts.",
      };
    }
    try {
      const pubkey = new PublicKey(trimmed);
      const canonical = pubkey.toBase58();
      if (canonical !== trimmed) {
        return { ok: false, error: "Invalid Solana base58 address." };
      }
      return { ok: true, address: canonical, normalized: canonical };
    } catch {
      return { ok: false, error: "Invalid Solana wallet address." };
    }
  }

  // Robinhood Chain (EVM, Chain ID 4663) — legacy validation helper
  if (!trimmed.startsWith("0x")) {
    return {
      ok: false,
      error: "Robinhood Chain payouts require a valid EVM (0x...) address.",
    };
  }
  if (!isAddress(trimmed)) {
    return { ok: false, error: "Invalid Robinhood Chain EVM address." };
  }
  return {
    ok: true,
    address: trimmed,
    normalized: trimmed.toLowerCase(),
  };
}
