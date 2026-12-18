// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SolanaLaunchpadClient } from "../components/SolanaLaunchpadClient";
import { MyLaunchesPanel } from "../components/MyLaunchesPanel";
import { TokenProfileClient } from "../components/TokenProfileClient";

vi.mock("next/navigation", () => ({
  usePathname: () => "/launchpad",
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/features/network/NetworkContext", () => ({
  useGlobalNetwork: () => ({ activeNetwork: "all" }),
}));

vi.mock("@/features/markets/components/OhlcCandlestickChart", () => ({
  OhlcCandlestickChart: ({ tokenSymbol }: { tokenSymbol: string }) => (
    <div data-testid="mock-ohlc-chart">Chart for {tokenSymbol}</div>
  ),
}));

function renderWithQuery(ui: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

describe("Launchpad Frontend Redesign (Discovery, My Launches, Token Profile)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders first-party HAFNIR discovery and routes 0x inspector queries to robinhood", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/launchpad/discover")) {
          return new Response(
            JSON.stringify({
              page: 1,
              limit: 24,
              total: 1,
              stats: {
                totalLaunches: 1,
                robinhoodLaunches: 1,
                totalLiquidityUsd: 4200,
              },
              items: [
                {
                  launchId: "launch_1",
                  assetId: "asset_1",
                  network: "robinhood",
                  tokenMintAddress: "0x1111111111111111111111111111111111111111",
                  tokenName: "Hafnir Nova",
                  tokenSymbol: "HNOVA",
                  decimals: 18,
                  description: "First-party Robinhood meme token",
                  imageUrl: null,
                  category: "community_meme",
                  creatorWallet: "0x2222222222222222222222222222222222222222",
                  launchMechanism: "instant_pool",
                  launchProvider: "uniswap_v3",
                  authoritiesRevoked: true,
                  initialSupply: "1000000000",
                  initialLiquidity: "0.05",
                  initialBuyAmount: null,
                  quoteSymbol: "ETH",
                  poolAddress: "0x3333333333333333333333333333333333333333",
                  txSignature: "0x4444",
                  websiteUrl: null,
                  xUrl: null,
                  telegramUrl: null,
                  discordUrl: null,
                  priceUsd: 0.001,
                  marketCapUsd: 100000,
                  liquidityUsd: 4200,
                  volume24hUsd: 500,
                  change24hPct: null,
                  verificationStatus: "verified",
                  riskStatus: "low",
                  tradabilityStatus: "unavailable",
                  graduated: false,
                  confirmedAt: "2026-12-18T00:00:00.000Z",
                  createdAt: "2026-12-18T00:00:00.000Z",
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            network: "robinhood",
            address: "0x1111111111111111111111111111111111111111",
            pools: [],
            primaryPool: null,
            rpcDetails: {
              name: "Hafnir Nova",
              symbol: "HNOVA",
              decimals: 18,
              totalSupplyFormatted: "1000000000",
            },
          }),
          { status: 200 },
        );
      });

    renderWithQuery(<SolanaLaunchpadClient />);

    expect(await screen.findAllByText("Hafnir Nova")).not.toHaveLength(0);

    fireEvent.change(
      screen.getByPlaceholderText(/Paste Robinhood Chain 0x contract/i),
      { target: { value: "0x1111111111111111111111111111111111111111" } },
    );
    fireEvent.click(screen.getByRole("button", { name: /Inspect Token/i }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/markets/assets/robinhood/0x1111111111111111111111111111111111111111",
      );
    });
  });

  it("renders MyLaunchesPanel empty state when wallet has no launches", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ launches: [] }), { status: 200 }),
    );

    renderWithQuery(<MyLaunchesPanel />);
    expect(await screen.findByText(/No HAFNIR launches yet/i)).toBeTruthy();
  });

  it("renders TokenProfileClient with immutable verification and pending trading notice", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          launch: {
            id: "launch_1",
            network: "robinhood",
            creatorWallet: "0x2222222222222222222222222222222222222222",
            launchMechanism: "instant_pool",
            launchProvider: "uniswap_v3",
            launchStatus: "confirmed",
            category: "community_meme",
            tokenMintAddress: "0x1111111111111111111111111111111111111111",
            tokenName: "Hafnir Nova",
            tokenSymbol: "HNOVA",
            decimals: 18,
            description: "First-party meme",
            imageUrl: null,
            metadataUri: "https://hafnir.app/meta",
            websiteUrl: "https://hafnir.app",
            xUrl: null,
            telegramUrl: null,
            discordUrl: null,
            initialSupply: "1000000000",
            initialLiquidity: "0.05",
            initialBuyAmount: "0.01",
            quoteSymbol: "ETH",
            authoritiesRevoked: true,
            poolAddress: "0x3333333333333333333333333333333333333333",
            txSignature: "0xpool",
            setupTxSignature: "0xdeploy",
            initialBuyTxSignature: "0xbuy",
            creationFeeTxHash: "0xfee",
            creationFeeUsdAmount: "1.00",
            confirmedAt: "2026-12-18T00:00:00.000Z",
            createdAt: "2026-12-18T00:00:00.000Z",
          },
          market: {
            priceUsd: null,
            priceEth: 0.00000005,
            marketCapUsd: null,
            liquidityUsd: null,
            volume24hUsd: null,
            change24hPct: null,
            verificationStatus: "verified",
            riskStatus: "low",
            tradabilityStatus: "unavailable",
            publicTradingEnabled: false,
          },
          pool: {
            poolAddress: "0x3333333333333333333333333333333333333333",
            dexId: "uniswap_v3",
            feeTierBps: 30,
            quoteSymbol: "ETH",
            wethBalanceFormatted: "0.05",
            tokenBalanceFormatted: "800000000",
            sqrtPriceX96: "12345",
            tick: 0,
            liquidity: "1000",
          },
          verification: null,
        }),
        { status: 200 },
      ),
    );

    renderWithQuery(
      <TokenProfileClient
        network="robinhood"
        address="0x1111111111111111111111111111111111111111"
      />,
    );

    expect(await screen.findByText("Hafnir Nova")).toBeTruthy();
    expect(
      await screen.findByText(/Public Trading Pending Activation/i),
    ).toBeTruthy();
    expect(
      await screen.findByText(/Immutable Fixed Supply/i),
    ).toBeTruthy();
  });
});
