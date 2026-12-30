import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PayoutCertificateView } from "@/features/rewards/components/PayoutCertificateView";
import { RewardsClient } from "@/features/rewards/components/RewardsClient";
import type {
  RewardHistoryEntry,
  RewardsOverviewResponse,
} from "@/lib/services/rewards/types";

const VALID_SOLANA = "So11111111111111111111111111111111111111112";

function rewardEntry(
  id: string,
  source: RewardHistoryEntry["source"],
  sourceLabel: string,
  amountUsd: string,
  status: string,
): RewardHistoryEntry {
  return {
    id,
    source,
    sourceLabel,
    status,
    economicsStatus: "configured",
    assetSymbol: "SOL",
    amountUsd,
    rewardAssetAmountRaw: "20000000",
    shareBps: source === "cashback" ? 2000 : source === "creator" ? 2500 : 500,
    network: "solana",
    tokenAddress: VALID_SOLANA,
    holdReason: status === "held_review" ? "Account flagged for review" : null,
    earnedAt: "2026-12-10T08:00:00.000Z",
    approvedAt: status === "available" ? "2026-12-10T08:30:00.000Z" : null,
  };
}

function makeOverview(options?: {
  rewardHistory?: RewardHistoryEntry[];
  payoutHistory?: RewardsOverviewResponse["payoutHistory"];
  isEligibleForPayout?: boolean;
  payoutsEnabled?: boolean;
  summary?: Partial<RewardsOverviewResponse["summary"]>;
}): RewardsOverviewResponse {
  const payoutsEnabled = options?.payoutsEnabled ?? false;
  return {
    summary: {
      totalEarnedUsd: "120.00",
      availableRewardsUsd: "60.00",
      pendingRewardsUsd: "20.00",
      heldRewardsUsd: "15.00",
      reservedRewardsUsd: "0.00",
      totalPaidUsd: "25.00",
      minimumPayoutUsd: "5.00",
      platformFeePct: 0,
      targetPayoutHours: 8,
      isEligibleForPayout: options?.isEligibleForPayout ?? true,
      awaitingEconomicsCount: 0,
      byCategory: {
        trader: { availableUsd: "20.00", pendingUsd: "10.00", heldUsd: "0.00", count: 2 },
        creator: { availableUsd: "30.00", pendingUsd: "10.00", heldUsd: "0.00", count: 2 },
        referral: { availableUsd: "10.00", pendingUsd: "0.00", heldUsd: "15.00", count: 2 },
      },
      ...options?.summary,
    },
    settlementStatus: {
      operational: payoutsEnabled,
      payoutsEnabled,
      reason: payoutsEnabled
        ? "Payouts are open in USDC on Solana within 8 hours."
        : "Payout requests are temporarily paused while final settlement checks are completed.",
    },
    connectedWallets: [
      {
        id: "w_sol",
        chainFamily: "solana",
        networkLabel: "Solana",
        address: VALID_SOLANA,
        walletProvider: "phantom",
      },
    ],
    rewardHistory: options?.rewardHistory ?? [
      rewardEntry("r_1", "cashback", "Trader Rewards", "20.00", "available"),
      rewardEntry("r_2", "creator", "Creator Rewards", "30.00", "available"),
      rewardEntry("r_3", "referrer", "Referral Rewards", "10.00", "available"),
    ],
    payoutHistory: options?.payoutHistory ?? [
      {
        id: "p_paid",
        referenceId: "HAF-PAY-20261210-PAID01",
        network: "solana",
        payoutAsset: "USDC",
        destinationType: "connected",
        destinationAddress: VALID_SOLANA,
        maskedDestinationAddress: "So11…1112",
        amountUsd: "25.00",
        platformFeeUsd: "0.00",
        netAmountUsd: "25.00",
        rewardTypesSummary: "Trader Rewards, Creator Rewards",
        networkFeeNote: "0% HAFNIR platform fee.",
        status: "paid",
        txSignature: "5xVerifiedSig",
        failureReason: null,
        rejectionReason: null,
        certificateReferenceId: "HAF-PAY-20261210-PAID01",
        requestedAt: "2026-12-10T09:00:00.000Z",
        approvedAt: "2026-12-10T09:01:00.000Z",
        processingAt: "2026-12-10T09:01:00.000Z",
        paidAt: "2026-12-10T09:02:00.000Z",
        rejectedAt: null,
        failedAt: null,
      },
      {
        id: "p_req",
        referenceId: "HAF-PAY-20261210-REQ002",
        network: "solana",
        payoutAsset: "USDC",
        destinationType: "external",
        destinationAddress: VALID_SOLANA,
        maskedDestinationAddress: "So11…1112",
        amountUsd: "30.00",
        platformFeeUsd: "0.00",
        netAmountUsd: "30.00",
        rewardTypesSummary: "Referral Rewards",
        networkFeeNote: "0% HAFNIR platform fee.",
        status: "requested",
        txSignature: null,
        failureReason: null,
        rejectionReason: null,
        certificateReferenceId: null,
        requestedAt: "2026-12-10T09:05:00.000Z",
        approvedAt: null,
        processingAt: null,
        paidAt: null,
        rejectedAt: null,
        failedAt: null,
      },
    ],
  };
}

describe("Phase 2 Rewards & Payouts UI (Prop-Firm Terminology)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders Trader Rewards, Creator Rewards, Referral Rewards, Request Payout, and 8-hour target without cashback copy", () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={qc}>
        <RewardsClient initialOverview={makeOverview({ payoutsEnabled: false })} />
      </QueryClientProvider>,
    );

    expect(screen.getAllByText("Trader Rewards").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Creator Rewards").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Referral Rewards").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/within 8 hours/i).length).toBeGreaterThanOrEqual(1);
    expect(document.body.textContent?.toLowerCase()).not.toContain("cashback");
    expect(document.body.textContent?.toLowerCase()).not.toContain("trading profit");

    expect(screen.getAllByText("$60.00").length).toBeGreaterThanOrEqual(1);

    // Button is disabled when PAYOUTS_ENABLED is off
    const payoutBtn = screen.getByRole("button", { name: /Request Payout/i });
    expect(payoutBtn).toBeDisabled();

    // Category tabs filter reward history
    fireEvent.click(screen.getByRole("tab", { name: "Creator Rewards" }));
    expect(screen.getAllByText("Creator Rewards").length).toBeGreaterThanOrEqual(2);
  });

  it("shows Certificate link only for paid payouts and enables Request Payout when payoutsEnabled is true", () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={qc}>
        <RewardsClient initialOverview={makeOverview({ payoutsEnabled: true })} />
      </QueryClientProvider>,
    );

    const certLinks = screen.getAllByRole("link", { name: /Certificate/i });
    expect(certLinks).toHaveLength(1);
    expect(certLinks[0]).toHaveAttribute(
      "href",
      "/rewards/certificates/HAF-PAY-20261210-PAID01",
    );

    expect(screen.getByRole("button", { name: /Request Payout/i })).not.toBeDisabled();
  });

  it("renders shareable HAFNIR payout certificate with masked destination, Download image, and Share on X", () => {
    render(
      <PayoutCertificateView
        certificate={{
          referenceId: "HAF-PAY-20261210-PAID01",
          verificationCode: "HAF-CERT-ABCDEF123456",
          recipientDisplayName: "@alex_hf",
          amountUsd: "25.00",
          platformFeeUsd: "0.00",
          netAmountUsd: "25.00",
          rewardCategory: "Trader Rewards & Creator Rewards",
          rewardTypesSummary: "Trader Rewards, Creator Rewards",
          network: "solana",
          maskedDestinationAddress: "So11…1112",
          txSignature: "5xVerifiedSig1234567890ABCDEF",
          issuedAt: "2026-12-10T09:02:00.000Z",
          paidAt: "2026-12-10T09:02:00.000Z",
          verified: true,
        }}
      />,
    );

    expect(screen.getByText("@alex_hf")).toBeInTheDocument();
    expect(screen.getByText("$25.00")).toBeInTheDocument();
    expect(screen.getByText("HAF-CERT-ABCDEF123456")).toBeInTheDocument();
    expect(screen.getByText("So11…1112")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(VALID_SOLANA);
    expect(document.body.textContent?.toLowerCase()).not.toContain("trading profit");
    expect(screen.getByRole("button", { name: /Download image/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Share on X/i })).toBeInTheDocument();
  });
});
