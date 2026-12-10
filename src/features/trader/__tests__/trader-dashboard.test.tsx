import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TraderDashboardClient } from "@/features/trader/components/TraderDashboardClient";
import type {
  TraderHistoryResponse,
  TraderOverviewResponse,
} from "@/lib/services/trader-overview";

function makeOverview(
  overrides: Partial<TraderOverviewResponse> = {},
): TraderOverviewResponse {
  return {
    totalQualifyingVolumeUsd: "550.00000000",
    totalVolumeValuationStatus: "available",
    totalConfirmedTradesCount: 2,
    activityBySide: {
      buy: {
        side: "buy",
        confirmedTradesCount: 1,
        volumeUsd: "150.00000000",
        volumeValuationStatus: "available",
        byChain: {
          solana: {
            confirmedTradesCount: 1,
            volumeRaw: "1000000000",
            volumeUsd: "150.00000000",
            volumeValuationStatus: "available",
          },
          robinhood: {
            confirmedTradesCount: 0,
            volumeRaw: "0",
            volumeUsd: "0.00000000",
            volumeValuationStatus: "zero",
          },
        },
      },
      sell: {
        side: "sell",
        confirmedTradesCount: 1,
        volumeUsd: "400.00000000",
        volumeValuationStatus: "available",
        byChain: {
          solana: {
            confirmedTradesCount: 0,
            volumeRaw: "0",
            volumeUsd: "0.00000000",
            volumeValuationStatus: "zero",
          },
          robinhood: {
            confirmedTradesCount: 1,
            volumeRaw: "200000000000000000",
            volumeUsd: "400.00000000",
            volumeValuationStatus: "available",
          },
        },
      },
    },
    byProduct: {
      spots: {
        product: "spot",
        label: "Spots",
        confirmedTradesCount: 1,
        volumeUsd: "150.00000000",
        volumeValuationStatus: "available",
        feesPaidUsd: "1.50000000",
        feesValuationStatus: "available",
      },
      trenches: {
        product: "trench",
        label: "Trenches",
        confirmedTradesCount: 1,
        volumeUsd: "400.00000000",
        volumeValuationStatus: "available",
        feesPaidUsd: "4.00000000",
        feesValuationStatus: "available",
      },
    },
    byChain: {
      solana: {
        network: "solana",
        confirmedTradesCount: 1,
        volumeRaw: "1000000000",
        volumeAssetSymbol: "WSOL",
        volumeAssetDecimals: 9,
        volumeUsd: "150.00000000",
        volumeValuationStatus: "available",
        feesPaidRaw: "10000000",
        feesPaidUsd: "1.50000000",
        feesValuationStatus: "available",
      },
      robinhood: {
        network: "robinhood",
        confirmedTradesCount: 1,
        volumeRaw: "200000000000000000",
        volumeAssetSymbol: "ETH",
        volumeAssetDecimals: 18,
        volumeUsd: "400.00000000",
        volumeValuationStatus: "available",
        feesPaidRaw: "2000000000000000",
        feesPaidUsd: "4.00000000",
        feesValuationStatus: "available",
      },
    },
    fees: {
      totalFeesPaidUsd: "5.50000000",
      valuationStatus: "available",
      byChain: {
        solana: {
          feesPaidRaw: "10000000",
          feesPaidUsd: "1.50000000",
          assetSymbol: "WSOL",
          decimals: 9,
          valuationStatus: "available",
        },
        robinhood: {
          feesPaidRaw: "2000000000000000",
          feesPaidUsd: "4.00000000",
          assetSymbol: "ETH",
          decimals: 18,
          valuationStatus: "available",
        },
      },
    },
    rewards: {
      status: "unavailable",
      reason: "Verified trader reward ledger is not yet implemented.",
      claimableUsd: null,
      totalEarnedUsd: null,
    },
    recentTrades: [
      {
        tradeId: "sol_1",
        network: "solana",
        chainId: null,
        productCategory: "spot",
        venue: "jupiter",
        side: "buy",
        token: {
          address: "MintABC11111111111111111111111111111111111",
          symbol: "ALPHA",
          name: "Alpha Token",
          decimals: 6,
          logoUrl: null,
        },
        txSignature: "5sigConfirmed11111111111111111111111111111",
        executionStatus: "confirmed",
        confirmationStatus: "confirmed",
        reconciliationStatus: "reconciled",
        qualifiesForVolume: true,
        actualVolumeRaw: "1000000000",
        amountAssetSymbol: "WSOL",
        amountAssetDecimals: 9,
        actualNotionalUsd: "150.00000000",
        feesPaidRaw: "10000000",
        feeAssetSymbol: "WSOL",
        feeAssetDecimals: 9,
        feesPaidUsd: "1.50000000",
        errorMessage: null,
        executedAt: "2026-12-01T10:00:00.000Z",
        confirmedAt: "2026-12-01T10:00:00.000Z",
        createdAt: "2026-12-01T09:59:00.000Z",
      },
    ],
    recentActivity: [
      {
        id: "act_1",
        category: "trading",
        eventType: "trade_confirmed",
        title: "Solana Swap Confirmed",
        detail: "Bought ALPHA via Jupiter",
        metadata: null,
        createdAt: "2026-12-01T10:00:00.000Z",
      },
    ],
    ...overrides,
  };
}

function makeHistory(
  overrides: Partial<TraderHistoryResponse> = {},
): TraderHistoryResponse {
  return {
    items: [
      {
        tradeId: "sol_1",
        network: "solana",
        chainId: null,
        productCategory: "spot",
        venue: "jupiter",
        side: "buy",
        token: {
          address: "MintABC11111111111111111111111111111111111",
          symbol: "ALPHA",
          name: "Alpha Token",
          decimals: 6,
          logoUrl: null,
        },
        txSignature: "5sigConfirmed11111111111111111111111111111",
        executionStatus: "confirmed",
        confirmationStatus: "confirmed",
        reconciliationStatus: "reconciled",
        qualifiesForVolume: true,
        actualVolumeRaw: "1000000000",
        amountAssetSymbol: "WSOL",
        amountAssetDecimals: 9,
        actualNotionalUsd: "150.00000000",
        feesPaidRaw: "10000000",
        feeAssetSymbol: "WSOL",
        feeAssetDecimals: 9,
        feesPaidUsd: "1.50000000",
        errorMessage: null,
        executedAt: "2026-12-01T10:00:00.000Z",
        confirmedAt: "2026-12-01T10:00:00.000Z",
        createdAt: "2026-12-01T09:59:00.000Z",
      },
    ],
    pagination: {
      page: 1,
      limit: 20,
      total: 1,
      totalPages: 1,
      hasMore: false,
    },
    filters: {
      page: 1,
      limit: 20,
      network: "all",
      product: "all",
      side: "all",
      status: "confirmed",
      sort: "newest",
    },
    ...overrides,
  };
}

describe("Phase 3.3: TraderDashboardClient", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders loading state and then populates overview metrics and history", async () => {
    let resolveOverview!: (v: Response) => void;
    let resolveHistory!: (v: Response) => void;

    fetchMock
      .mockImplementationOnce(
        () =>
          new Promise<Response>((r) => {
            resolveOverview = r;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((r) => {
            resolveHistory = r;
          }),
      );

    render(<TraderDashboardClient />);

    expect(screen.getByLabelText("Loading trader overview")).toBeInTheDocument();
    expect(
      screen.getByLabelText("Loading transaction history"),
    ).toBeInTheDocument();

    resolveOverview(
      new Response(JSON.stringify(makeOverview()), { status: 200 }),
    );
    resolveHistory(
      new Response(JSON.stringify(makeHistory()), { status: 200 }),
    );

    await waitFor(() => {
      expect(screen.getByText("$550.00")).toBeInTheDocument();
    });

    expect(screen.getByText("$5.50")).toBeInTheDocument();
    expect(screen.getByText("Solana Swap Confirmed")).toBeInTheDocument();
    expect(screen.getAllByText("ALPHA").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Spots").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Trenches").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Confirmed").length).toBeGreaterThanOrEqual(1);
  });

  it("renders unavailable valuations honestly without substituting zeroes", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/trader/overview")) {
        return new Response(
          JSON.stringify(
            makeOverview({
              totalQualifyingVolumeUsd: null,
              totalVolumeValuationStatus: "unavailable",
              fees: {
                totalFeesPaidUsd: null,
                valuationStatus: "unavailable",
                byChain: {
                  solana: {
                    feesPaidRaw: "10000000",
                    feesPaidUsd: null,
                    assetSymbol: "WSOL",
                    decimals: 9,
                    valuationStatus: "unavailable",
                  },
                  robinhood: {
                    feesPaidRaw: "0",
                    feesPaidUsd: "0.00000000",
                    assetSymbol: "ETH",
                    decimals: 18,
                    valuationStatus: "zero",
                  },
                },
              },
            }),
          ),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify(makeHistory({ items: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0, hasMore: false } })), { status: 200 });
    });

    render(<TraderDashboardClient />);

    await waitFor(() => {
      expect(
        screen.getAllByText("Valuation unavailable").length,
      ).toBeGreaterThanOrEqual(2);
    });
    expect(screen.getByText("No matching trade executions")).toBeInTheDocument();
  });

  it("handles API errors and allows retrying", async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "Overview unavailable" }), {
          status: 500,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "History unavailable" }), {
          status: 500,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(makeOverview()), { status: 200 }),
      );

    render(<TraderDashboardClient />);

    await waitFor(() => {
      expect(screen.getByText("Overview unavailable")).toBeInTheDocument();
      expect(screen.getByText("History unavailable")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Retry Overview" }));

    await waitFor(() => {
      expect(screen.getByText("$550.00")).toBeInTheDocument();
    });
  });

  it("applies filters, pagination, and distinguishes unconfirmed trades from volume", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/trader/overview")) {
        return new Response(JSON.stringify(makeOverview()), { status: 200 });
      }
      if (url.includes("page=2")) {
        return new Response(
          JSON.stringify(
            makeHistory({
              items: [
                {
                  tradeId: "sol_failed_1",
                  network: "solana",
                  chainId: null,
                  productCategory: "spot",
                  venue: "jupiter",
                  side: "buy",
                  token: {
                    address: "MintFail11111111111111111111111111111111111",
                    symbol: "FAILT",
                    name: "Fail Token",
                    decimals: 6,
                    logoUrl: null,
                  },
                  txSignature: null,
                  executionStatus: "failed",
                  confirmationStatus: "failed",
                  reconciliationStatus: "failed",
                  qualifiesForVolume: false,
                  actualVolumeRaw: null,
                  amountAssetSymbol: "WSOL",
                  amountAssetDecimals: 9,
                  actualNotionalUsd: null,
                  feesPaidRaw: null,
                  feeAssetSymbol: "WSOL",
                  feeAssetDecimals: 9,
                  feesPaidUsd: null,
                  errorMessage: "Slippage exceeded",
                  executedAt: "2026-12-01T08:00:00.000Z",
                  confirmedAt: null,
                  createdAt: "2026-12-01T08:00:00.000Z",
                },
              ],
              pagination: {
                page: 2,
                limit: 20,
                total: 21,
                totalPages: 2,
                hasMore: false,
              },
            }),
          ),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify(
          makeHistory({
            pagination: {
              page: 1,
              limit: 20,
              total: 21,
              totalPages: 2,
              hasMore: true,
            },
          }),
        ),
        { status: 200 },
      );
    });

    render(<TraderDashboardClient />);

    await waitFor(() => {
      expect(screen.getByText("Page 1 of 2 (21 records)")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("Filter by network"), {
      target: { value: "solana" },
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("network=solana"),
        expect.any(Object),
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    await waitFor(() => {
      expect(screen.getByText("Page 2 of 2 (21 records)")).toBeInTheDocument();
    });
    expect(screen.getAllByText("Not in volume").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Not submitted").length).toBeGreaterThanOrEqual(1);
  });
});
