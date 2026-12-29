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
const VALID_EVM = "0x1111111111111111111111111111111111111111";

function referralEntry(
  id: string,
  amountUsd: string,
  status: "approved" | "pending_review",
): RewardHistoryEntry {
  return {
    id,
    source: "referral",
    sourceLabel: "Referral Qualification Reward",
    status,
    economicsStatus: "configured",
    assetSymbol: "USDC",
    amountUsd,
    qualifyingVolumeUsd: "10000.00",
    earnedAt: "2026-12-10T08:00:00.000Z",
    approvedAt: status === "approved" ? "2026-12-10T08:30:00.000Z" : null,
  };
}

function makeOverview(options?: {
  rewardHistory?: RewardHistoryEntry[];
  payoutHistory?: RewardsOverviewResponse["payoutHistory"];
  isEligibleForPayout?: boolean;
  summary?: Partial<RewardsOverviewResponse["summary"]>;
}): RewardsOverviewResponse {
  return {
    summary: {
      totalEarnedUsd: "155.00",
      availableRewardsUsd: "60.00",
      pendingRewardsUsd: "40.00",
      reservedRewardsUsd: "0.00",
      totalPaidUsd: "25.00",
      minimumPayoutUsd: "5.00",
      platformFeePct: 0,
      isEligibleForPayout: options?.isEligibleForPayout ?? true,
      awaitingEconomicsCount: 0,
      ...options?.summary,
    },
    settlementStatus: {
      operational: false,
      reason:
        "Automated treasury disbursement is not yet activated. Valid payout requests are recorded, balance-reserved, and audited in `requested` state until treasury settlement is authorized.",
    },
    connectedWallets: [
      {
        id: "w_sol",
        chainFamily: "solana",
        networkLabel: "Solana",
        address: VALID_SOLANA,
        walletProvider: "phantom",
      },
      {
        id: "w_evm",
        chainFamily: "evm",
        networkLabel: "Robinhood Chain (EVM)",
        address: VALID_EVM,
        walletProvider: "metamask",
      },
    ],
    rewardHistory: options?.rewardHistory ?? [
      referralEntry("ref_1", "115.00", "approved"),
      referralEntry("ref_2", "40.00", "pending_review"),
    ],
    payoutHistory: options?.payoutHistory ?? [
      {
        id: "p_paid",
        referenceId: "HAF-PAY-20261210-PAID01",
        network: "solana",
        destinationType: "connected",
        destinationAddress: VALID_SOLANA,
        amountUsd: "25.00",
        platformFeeUsd: "0.00",
        netAmountUsd: "25.00",
        networkFeeNote: "0% HAFNIR platform fee.",
        status: "paid",
        txSignature: "5xVerifiedSig",
        failureReason: null,
        certificateReferenceId: "HAF-PAY-20261210-PAID01",
        requestedAt: "2026-12-10T09:00:00.000Z",
        processingAt: "2026-12-10T09:01:00.000Z",
        paidAt: "2026-12-10T09:02:00.000Z",
        failedAt: null,
      },
      {
        id: "p_req",
        referenceId: "HAF-PAY-20261210-REQ002",
        network: "robinhood",
        destinationType: "external",
        destinationAddress: VALID_EVM,
        amountUsd: "30.00",
        platformFeeUsd: "0.00",
        netAmountUsd: "30.00",
        networkFeeNote: "0% HAFNIR platform fee.",
        status: "requested",
        txSignature: null,
        failureReason: null,
        certificateReferenceId: null,
        requestedAt: "2026-12-10T09:05:00.000Z",
        processingAt: null,
        paidAt: null,
        failedAt: null,
      },
    ],
  };
}

describe("Unified Rewards Dashboard (Phase 1 Referral Balances & Disabled Payouts)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders authoritative Referral Rewards balances, marks Trader Cashback Coming Soon, and keeps payouts disabled", () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={qc}>
        <RewardsClient
          initialOverview={makeOverview({
            isEligibleForPayout: true,
            payoutHistory: [],
            summary: {
              totalEarnedUsd: "200.00",
              availableRewardsUsd: "150.00",
              pendingRewardsUsd: "50.00",
              minimumPayoutUsd: "5.00",
            },
            rewardHistory: [
              referralEntry("ref_1", "150.00", "approved"),
              referralEntry("ref_2", "50.00", "pending_review"),
            ],
          })}
        />
      </QueryClientProvider>,
    );

    expect(
      screen.getAllByText("Available Referral Rewards").length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Trader Cashback")).toBeInTheDocument();
    expect(screen.getByText("Coming Soon")).toBeInTheDocument();
    expect(screen.getByText("Creator Rewards")).toBeInTheDocument();
    expect(screen.getByText("Competition Rewards")).toBeInTheDocument();
    expect(screen.getByText("Special / Campaign Rewards")).toBeInTheDocument();

    expect(screen.getAllByText("$150.00").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("$50.00").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("100% of $5.00")).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", {
        name: "Referral Rewards payout eligibility progress",
      }),
    ).toHaveAttribute("aria-valuenow", "100");

    // Payout button remains disabled until Phase 2
    const payoutBtn = screen.getByRole("button", {
      name: "Payouts Coming in Phase 2",
    });
    expect(payoutBtn).toBeVisible();
    expect(payoutBtn).toBeDisabled();

    // Category filters exclude nonexistent "Trader" tab and keep valid tabs working
    expect(
      screen.queryByRole("tab", { name: "Trader" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Referral" }));
    expect(
      screen.getAllByText("Referral Qualification Reward"),
    ).toHaveLength(2);

    fireEvent.click(screen.getByRole("tab", { name: "Campaign" }));
    expect(screen.getByText("No Campaign Rewards Yet")).toBeInTheDocument();
  });

  it("shows Certificate link only for paid payouts and never enables payout submission in Phase 1", () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={qc}>
        <RewardsClient initialOverview={makeOverview()} />
      </QueryClientProvider>,
    );

    expect(screen.getAllByText("$60.00").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Referral Qualification Reward")).toHaveLength(2);

    // Certificate link appears only for the paid payout, not requested
    const certLinks = screen.getAllByRole("link", { name: /Certificate/i });
    expect(certLinks).toHaveLength(1);
    expect(certLinks[0]).toHaveAttribute(
      "href",
      "/rewards/certificates/HAF-PAY-20261210-PAID01",
    );

    expect(
      screen.getByRole("button", { name: "Payouts Coming in Phase 2" }),
    ).toBeDisabled();
  });

  it("renders official HAFNIR payout certificate details", () => {
    render(
      <PayoutCertificateView
        certificate={{
          referenceId: "HAF-PAY-20261210-PAID01",
          verificationCode: "HAF-CERT-ABCDEF123456",
          recipientDisplayName: "@alex_hf",
          amountUsd: "25.00",
          platformFeeUsd: "0.00",
          netAmountUsd: "25.00",
          rewardCategory: "Referral & Ecosystem Rewards",
          network: "solana",
          destinationAddress: VALID_SOLANA,
          txSignature: "5xVerifiedSig",
          issuedAt: "2026-12-10T09:02:00.000Z",
          paidAt: "2026-12-10T09:02:00.000Z",
          verified: true,
        }}
      />,
    );

    expect(screen.getByText("@alex_hf")).toBeInTheDocument();
    expect(screen.getByText("$25.00")).toBeInTheDocument();
    expect(screen.getByText("HAF-CERT-ABCDEF123456")).toBeInTheDocument();
    expect(screen.getByText("5xVerifiedSig")).toBeInTheDocument();
  });
});
