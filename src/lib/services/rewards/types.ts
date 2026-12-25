import { PublicKey } from "@solana/web3.js";
import { isAddress } from "viem";
import { z } from "zod";

export const USD_SCALE = BigInt(100_000_000); // 1e8
export const MINIMUM_PAYOUT_USD_SCALED = BigInt(25) * USD_SCALE; // $25.00 (general / non-referral)
export const MINIMUM_PAYOUT_USD = "25.00";
export const REFERRAL_MINIMUM_PAYOUT_USD_SCALED = BigInt(5) * USD_SCALE; // $5.00 (referral-specific)
export const REFERRAL_MINIMUM_PAYOUT_USD = "5.00";
export const PLATFORM_PAYOUT_FEE_PCT = 0;

export const PAYOUT_SOURCES = ["referral", "campaign", "general"] as const;
export type PayoutSource = (typeof PAYOUT_SOURCES)[number];

export const PAYOUT_NETWORKS = ["solana", "robinhood"] as const;
export type PayoutNetwork = (typeof PAYOUT_NETWORKS)[number];

export const PAYOUT_DESTINATION_TYPES = ["connected", "external"] as const;
export type PayoutDestinationType = (typeof PAYOUT_DESTINATION_TYPES)[number];

export const PAYOUT_STATUSES = [
  "requested",
  "processing",
  "paid",
  "failed",
] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

export const createPayoutRequestSchema = z.object({
  network: z.enum(PAYOUT_NETWORKS),
  payoutSource: z.enum(PAYOUT_SOURCES).default("referral"),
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
  source: "referral" | "competition" | "creator";
  sourceLabel: string;
  status: string;
  economicsStatus: string;
  assetSymbol: string | null;
  amountUsd: string | null;
  qualifyingVolumeUsd: string;
  earnedAt: string;
  approvedAt: string | null;
}

export interface PayoutHistoryEntry {
  id: string;
  referenceId: string;
  network: PayoutNetwork;
  destinationType: PayoutDestinationType;
  destinationAddress: string;
  amountUsd: string;
  platformFeeUsd: string;
  netAmountUsd: string;
  networkFeeNote: string;
  status: PayoutStatus;
  txSignature: string | null;
  failureReason: string | null;
  certificateReferenceId: string | null;
  requestedAt: string;
  processingAt: string | null;
  paidAt: string | null;
  failedAt: string | null;
}

export interface ConnectedPayoutWallet {
  id: string;
  chainFamily: "solana" | "evm";
  networkLabel: string;
  address: string;
  walletProvider: string;
}

export interface RewardsOverviewResponse {
  summary: {
    totalEarnedUsd: string;
    availableRewardsUsd: string;
    pendingRewardsUsd: string;
    reservedRewardsUsd: string;
    totalPaidUsd: string;
    minimumPayoutUsd: string;
    platformFeePct: number;
    isEligibleForPayout: boolean;
    awaitingEconomicsCount: number;
  };
  settlementStatus: {
    operational: boolean;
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
  rewardCategory: string;
  network: PayoutNetwork;
  destinationAddress: string;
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
 * Formats a 1e8-scaled BigInt USD value as a 2-decimal display string (or up to 8 if fractional).
 */
export function formatScaledUsd2(scaled: bigint): string {
  const negative = scaled < BigInt(0);
  const abs = negative ? -scaled : scaled;
  const whole = abs / USD_SCALE;
  const frac = abs % USD_SCALE;
  // Round/truncate to 2 decimals for display, preserving exact cents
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

  // Robinhood Chain (EVM, Chain ID 4663)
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
