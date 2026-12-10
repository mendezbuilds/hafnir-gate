import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PayoutCertificateView } from "@/features/rewards/components/PayoutCertificateView";
import { RewardsClient } from "@/features/rewards/components/RewardsClient";
import type {
  RewardHistoryEntry,
  RewardsOverviewResponse,
} from "@/lib/services/rewards/types";

const VALID_SOLANA = "So11111111111111111111111111111111111111112";
const VALID_EVM = "0x1111111111111111111111111111111111111111";

function traderEntry(
  id: string,
  amountUsd: string,
  status: "approved" | "pending_review",
): RewardHistoryEntry {
  return {
    id,
    source: "trader" as RewardHistoryEntry["source"],
    sourceLabel: "Trader Volume Reward",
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
}): RewardsOverviewResponse {
  return {
    summary: {
      totalEarnedUsd: "155.00",
      availableRewardsUsd: "60.00",
      pendingRewardsUsd: "40.00",
      reservedRewardsUsd: "0.00",
      totalPaidUsd: "25.00",
      minimumPayoutUsd: "25.00",
      platformFeePct: 0,
      isEligibleForPayout: options?.isEligibleForPayout ?? true,
      awaitingEconomicsCount: 0,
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
      traderEntry("tr_1", "115.00", "approved"),
      traderEntry("tr_2", "40.00", "pending_review"),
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

describe("Unified Rewards Dashboard with Trader-Only Payout Eligibility", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders all 5 categories, excludes pending and other categories from $25 Trader eligibility, and disables Request Payout below $25", () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={qc}>
        <RewardsClient
          initialOverview={makeOverview({
            isEligibleForPayout: true,
            payoutHistory: [],
            rewardHistory: [
              traderEntry("tr_app", "15.00", "approved"),
              traderEntry("tr_pend", "120.00", "pending_review"),
              {
                id: "ref_1",
                source: "referral",
                sourceLabel: "Referral Qualification Reward",
                status: "approved",
                economicsStatus: "configured",
                assetSymbol: "USDC",
                amountUsd: "200.00",
                qualifyingVolumeUsd: "20000.00",
                earnedAt: "2026-12-10T08:00:00.000Z",
                approvedAt: "2026-12-10T08:30:00.000Z",
              },
            ],
          })}
        />
      </QueryClientProvider>,
    );

    // All 5 categories render, with Trader Rewards visually featured
    expect(screen.getByText("Available Trader Rewards")).toBeInTheDocument();
    expect(screen.getByText("Referral Rewards")).toBeInTheDocument();
    expect(screen.getByText("Creator Rewards")).toBeInTheDocument();
    expect(screen.getByText("Competition Rewards")).toBeInTheDocument();
    expect(screen.getByText("Special / Campaign Rewards")).toBeInTheDocument();
    expect(screen.getAllByText("Not Yet Configured").length).toBeGreaterThanOrEqual(3);

    // Only confirmed Trader Rewards ($15.00) count toward $25 minimum; Referral ($200) and Pending ($120) do not
    expect(screen.getAllByText("$15.00").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("$120.00").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("60% of $25.00")).toBeInTheDocument();
    expect(screen.getByText("$10.00")).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", {
        name: "Trader Rewards payout eligibility progress",
      }),
    ).toHaveAttribute("aria-valuenow", "60");

    // Request Payout is visible inside eligibility card and disabled below $25
    const requestBtn = screen.getByRole("button", { name: "Request Payout" });
    expect(requestBtn).toBeVisible();
    expect(requestBtn).toBeDisabled();

    // Category filters in Reward Activity work
    fireEvent.click(screen.getByRole("tab", { name: "Referral" }));
    expect(
      screen.getByText("Referral Qualification Reward"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Trader Volume Reward"),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Campaign" }));
    expect(screen.getByText("No Campaign Rewards Yet")).toBeInTheDocument();
  });

  it("enables Request Payout at >= $25 Trader Rewards, preserves partial payout flow with 0% fee, and shows Certificate link only for paid payouts", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          payout: { referenceId: "HAF-PAY-20261210-NEW003", amountUsd: "25.00" },
        }),
        { status: 201 },
      ),
    );

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={qc}>
        <RewardsClient initialOverview={makeOverview()} />
      </QueryClientProvider>,
    );

    // 115 approved - (25 paid + 30 requested) = $60.00 available Trader Rewards
    expect(screen.getAllByText("$60.00").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Trader Volume Reward")).toHaveLength(2);

    // Certificate link appears only for the paid payout, not requested
    const certLinks = screen.getAllByRole("link", { name: /Certificate/i });
    expect(certLinks).toHaveLength(1);
    expect(certLinks[0]).toHaveAttribute(
      "href",
      "/rewards/certificates/HAF-PAY-20261210-PAID01",
    );

    const requestBtn = screen.getByRole("button", { name: "Request Payout" });
    expect(requestBtn).toBeEnabled();
    fireEvent.click(requestBtn);

    // Partial payout of $25.00 out of $60.00
    fireEvent.change(screen.getByLabelText("Payout amount USD"), {
      target: { value: "25.00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review Payout" }));

    expect(screen.getByText("$0.00 — You receive 100%")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm Payout Request" }),
    );

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/rewards/payouts",
        expect.objectContaining({ method: "POST" }),
      );
    });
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
