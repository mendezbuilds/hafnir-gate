import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DashboardClient } from "@/features/dashboard/components/DashboardClient";
import type { DashboardOverviewData } from "@/lib/services/dashboard";

vi.mock("@/features/wallet/components/WalletProviders", () => ({
  useWalletModal: () => ({
    openWalletModal: vi.fn(),
    closeWalletModal: vi.fn(),
  }),
}));

function renderWithQuery(data: DashboardOverviewData) {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <DashboardClient initialData={data} />
    </QueryClientProvider>,
  );
}

describe("DashboardClient", () => {
  it("renders authenticated wallet-first user without email, real wallets, and real activity", () => {
    renderWithQuery({
      user: {
        id: "u1",
        name: "HAFNIR Trader",
        username: "satoshi_hf",
        email: null,
        emailVerified: false,
        image: null,
      },
      portfolio: {
        walletCount: 2,
        totalUsdValue: null,
        priceStatus: "unavailable",
        wallets: [
          {
            walletId: "w1",
            chainFamily: "evm",
            chainId: "1",
            chainName: "Ethereum",
            walletProvider: "metamask",
            address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
            nativeSymbol: "ETH",
            balanceFormatted: "1.5000",
            balanceNumeric: 1.5,
            usdValue: null,
            priceStatus: "unavailable",
            rpcStatus: "ok",
            rpcError: null,
          },
          {
            walletId: "w2",
            chainFamily: "solana",
            chainId: "solana:mainnet",
            chainName: "Solana",
            walletProvider: "phantom",
            address: "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T",
            nativeSymbol: "SOL",
            balanceFormatted: "4.2000",
            balanceNumeric: 4.2,
            usdValue: null,
            priceStatus: "unavailable",
            rpcStatus: "ok",
            rpcError: null,
          },
        ],
      },
      marketData: {
        status: "unavailable",
        providerName: null,
        unavailableReason: "COINGECKO_API_KEY is not configured.",
        volume24hUsd: null,
        marketCapUsd: null,
        trendingAssets: [],
        nativePricesUsd: {},
      },
      activities: [
        {
          id: "a1",
          category: "wallet",
          eventType: "wallet_linked",
          title: "External wallet linked",
          detail: "Linked metamask (EVM)",
          metadata: null,
          createdAt: new Date().toISOString(),
        },
      ],
    });

    expect(screen.getByText("Good morning, @satoshi_hf")).toBeInTheDocument();
    expect(screen.getByText("1.5000 ETH")).toBeInTheDocument();
    expect(screen.getByText("4.2000 SOL")).toBeInTheDocument();
    expect(screen.getByText("External wallet linked")).toBeInTheDocument();
    expect(screen.getByText("Market Feed Unavailable")).toBeInTheDocument();

    // Chain filter via Zustand store
    fireEvent.click(screen.getByRole("button", { name: "solana" }));
    expect(screen.queryByText("1.5000 ETH")).not.toBeInTheDocument();
    expect(screen.getByText("4.2000 SOL")).toBeInTheDocument();
  });
});
