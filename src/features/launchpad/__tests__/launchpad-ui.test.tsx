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

const mockWalletState: {
  connected: boolean;
  publicKey: { toBase58: () => string } | null;
  signTransaction: ReturnType<typeof vi.fn> | undefined;
} = {
  connected: false,
  publicKey: null,
  signTransaction: undefined,
};

vi.mock("@solana/wallet-adapter-react", () => ({
  useWallet: () => mockWalletState,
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

  it("renders Resume Launch, Reconcile Launch, and View Details for pending launches in MyLaunchesPanel", async () => {
    mockWalletState.connected = false;
    mockWalletState.publicKey = null;
    mockWalletState.signTransaction = undefined;

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/launchpad/my-launches")) {
          return new Response(
            JSON.stringify({
              launches: [
                {
                  id: "launch_5d357d6b-b132-4a36-a25c-37d9589b457a",
                  network: "solana-devnet",
                  launchMechanism: "instant_pool",
                  launchProvider: "meteora_damm_v2",
                  tokenName: "gm gm",
                  tokenSymbol: "GMGM",
                  tokenMintAddress:
                    "DrRivHLKCYFRBg4pZpefppn4rcNy4eXpNPo4MiX3xqD9",
                  poolAddress:
                    "A3GYKnF5x5m7mbWnjGXGJjm2KvxfruQN6koHb8t4yLe5",
                  creatorWallet:
                    "GGvDJmAbnksTzfHieZBPq2BevurMgeS9PXUbRGQDMJbf",
                  launchStatus: "awaiting_signature",
                  feeStatus: "paid",
                  creationFeeUsdAmount: "1.00",
                  initialLiquidity: "0.2",
                  initialBuyAmount: "0.1",
                  quoteSymbol: "SOL",
                  setupTxSignature:
                    "izVG2L6sJDLhPW33gvdQy9nCEWzSx6V1ywNPDf8Au6Fc7EBuADBg6ziV2mT9sALtZ5WYTf7xyAoGn2dUPB569Cg",
                  txSignature: null,
                  initialBuyTxSignature: null,
                  createdAt: "2026-12-18T10:00:00.000Z",
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.includes("/api/launchpad/recover")) {
          const body = JSON.parse(String(init?.body ?? "{}"));
          expect(body.launchId).toBe(
            "launch_5d357d6b-b132-4a36-a25c-37d9589b457a",
          );
          return new Response(
            JSON.stringify({
              recovery: {
                launch: {
                  id: "launch_5d357d6b-b132-4a36-a25c-37d9589b457a",
                  network: "solana-devnet",
                  launchMechanism: "instant_pool",
                  launchProvider: "meteora_damm_v2",
                  tokenName: "gm gm",
                  tokenSymbol: "GMGM",
                  tokenMintAddress:
                    "DrRivHLKCYFRBg4pZpefppn4rcNy4eXpNPo4MiX3xqD9",
                  poolAddress:
                    "A3GYKnF5x5m7mbWnjGXGJjm2KvxfruQN6koHb8t4yLe5",
                  creatorWallet:
                    "GGvDJmAbnksTzfHieZBPq2BevurMgeS9PXUbRGQDMJbf",
                  launchStatus: "awaiting_signature",
                  feeStatus: "paid",
                  creationFeeUsdAmount: "1.00",
                  initialLiquidity: "0.2",
                  initialBuyAmount: "0.1",
                  quoteSymbol: "SOL",
                  setupTxSignature:
                    "izVG2L6sJDLhPW33gvdQy9nCEWzSx6V1ywNPDf8Au6Fc7EBuADBg6ziV2mT9sALtZ5WYTf7xyAoGn2dUPB569Cg",
                  txSignature: null,
                  initialBuyTxSignature: null,
                  createdAt: "2026-12-18T10:00:00.000Z",
                },
                nextAction: "resume_pool_init",
                summary:
                  "Step 1 ($1 fee & mint) confirmed. Pool initialization is pending.",
                steps: [
                  {
                    kind: "setup",
                    label: "Step 1: SPL Token Setup & $1 Fee",
                    status: "confirmed",
                    signature:
                      "izVG2L6sJDLhPW33gvdQy9nCEWzSx6V1ywNPDf8Au6Fc7EBuADBg6ziV2mT9sALtZ5WYTf7xyAoGn2dUPB569Cg",
                    detail: "Confirmed on-chain",
                  },
                  {
                    kind: "pool_init",
                    label: "Step 2: Meteora DAMM v2 Pool Initialization",
                    status: "missing",
                    signature: null,
                    detail: "Pool is uninitialized on-chain",
                  },
                  {
                    kind: "initial_buy",
                    label: "Step 3: Creator Initial Buy",
                    status: "missing",
                    signature: null,
                    detail: "Pending pool initialization",
                  },
                ],
                preparedResume: null,
              },
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({}), { status: 404 });
      });

    renderWithQuery(<MyLaunchesPanel />);

    expect(await screen.findByText(/gm gm/i)).toBeTruthy();
    const resumeBtn = await screen.findByRole("button", {
      name: /Resume Launch/i,
    });
    const reconcileBtn = await screen.findByRole("button", {
      name: /Reconcile Launch/i,
    });
    const detailsBtn = await screen.findByRole("button", {
      name: /View Details/i,
    });
    expect(resumeBtn).toBeTruthy();
    expect(reconcileBtn).toBeTruthy();
    expect(detailsBtn).toBeTruthy();

    fireEvent.click(reconcileBtn);

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/launchpad/recover",
        expect.objectContaining({ method: "POST" }),
      );
    });
    expect(
      await screen.findByText(/Pool initialization is pending/i),
    ).toBeTruthy();
  });
});
