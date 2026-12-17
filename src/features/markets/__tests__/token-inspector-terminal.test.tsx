// @vitest-environment jsdom
import { PublicKey } from "@solana/web3.js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TokenInspectorTerminal } from "@/features/markets/components/TokenInspectorTerminal";
import { getTrenchesLifecycleInfo } from "@/features/markets/lib/trenches-lifecycle";
import type { SpotAsset } from "@/lib/market-engine";

let mockWalletState = {
  publicKey: null as PublicKey | null,
  connected: false,
  connecting: false,
  signTransaction: undefined as unknown,
  sendTransaction: undefined as unknown,
};

let mockConnection: {
  getBalance?: (pk: PublicKey) => Promise<number>;
  getParsedTokenAccountsByOwner?: (
    pk: PublicKey,
    filter: unknown,
  ) => Promise<{
    value: Array<{
      account: {
        data: { parsed: { info: { mint: string; tokenAmount: { uiAmount: number | null } } } };
      };
    }>;
  }>;
} = {};

vi.mock("@solana/wallet-adapter-react", () => ({
  useWallet: () => mockWalletState,
  useConnection: () => ({ connection: mockConnection }),
}));

vi.mock("@/features/wallet/components/WalletModalContext", () => ({
  useOptionalWalletModal: () => ({
    openWalletModal: vi.fn(),
    closeWalletModal: vi.fn(),
  }),
}));

vi.mock("@/features/markets/components/OhlcCandlestickChart", () => ({
  OhlcCandlestickChart: ({ label }: { label: string }) => (
    <div data-testid="mock-ohlc-chart">{label}</div>
  ),
}));

function makeSpot(
  overrides: Partial<SpotAsset> & { address: string; symbol: string; name: string },
): SpotAsset {
  return {
    kind: "spot",
    canonicalId: `spot:solana:${overrides.address}`,
    network: "solana",
    addressNormalized: overrides.address,
    decimals: 6,
    metadata: { logoUrl: null, verified: false, coingeckoId: null },
    primaryPoolAddress: null,
    quoteAsset: null,
    dexId: "raydium",
    priceUsd: 0.0025,
    marketCapUsd: 2_500_000,
    liquidityUsd: 120_000,
    volume24hUsd: 450_000,
    change24hPct: 14.5,
    graduated: true,
    bondingCurve: null,
    provider: "CoinGecko Onchain",
    updatedAt: Date.now(),
    ...overrides,
  };
}

describe("TokenInspectorTerminal", () => {
  const originalFlag = process.env.NEXT_PUBLIC_SOLANA_TRADING_ENABLED;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_SOLANA_TRADING_ENABLED = "true";
    mockWalletState = {
      publicKey: new PublicKey("11111111111111111111111111111111"),
      connected: true,
      connecting: false,
      signTransaction: vi.fn(),
      sendTransaction: vi.fn(),
    };
    mockConnection = {
      getBalance: vi.fn().mockResolvedValue(2_000_000_000), // 2.0 SOL
      getParsedTokenAccountsByOwner: vi.fn().mockResolvedValue({
        value: [
          {
            account: {
              data: {
                parsed: {
                  info: {
                    mint: "MintGrad11111111111111111111111111111111111",
                    tokenAmount: { uiAmount: 500 },
                  },
                },
              },
            },
          },
        ],
      }),
    };
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_SOLANA_TRADING_ENABLED = originalFlag;
    vi.restoreAllMocks();
  });

  it("renders full market metrics, SNIPE/DUMP trading, activity tabs, and intelligence for a graduated token", async () => {
    const asset = makeSpot({
      address: "MintGrad11111111111111111111111111111111111",
      symbol: "HAF",
      name: "Hafnir Token",
      primaryPoolAddress: "PoolGrad11111111111111111111111111111111111",
    });

    vi.spyOn(global, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/trade/status")) {
        return new Response(
          JSON.stringify({ enabled: true, reason: null }),
          { status: 200 },
        );
      }
      if (url.includes("/api/markets/terminal/solana/")) {
        return new Response(
          JSON.stringify({
            mintAddress: asset.address,
            poolAddress: asset.primaryPoolAddress,
            trades: [
              {
                id: "t1",
                txHash: "tx1234567890",
                side: "buy",
                priceUsd: 0.0025,
                volumeUsd: 1250,
                tokenAmount: 500000,
                quoteAmount: 5,
                maker: "Maker11111111111111111111111111111111111111",
                timestampMs: Date.now(),
              },
            ],
            tradesStatus: "live",
            topTraders: [
              {
                address: "Maker11111111111111111111111111111111111111",
                buys: 2,
                sells: 0,
                volumeUsd: 1250,
                netUsd: 1250,
                lastTradeMs: Date.now(),
              },
            ],
            holders: {
              status: "live",
              top10Pct: 32.5,
              totalSupplyFormatted: "1,000,000,000",
              topHolders: [
                {
                  address: "Holder1111111111111111111111111111111111111",
                  amount: "100000000",
                  pct: 10,
                },
              ],
              reason: null,
            },
            developer: {
              address: "Dev1111111111111111111111111111111111111111",
              source: "HAFNIR Launchpad",
              authoritiesRevoked: true,
              mintAuthorityStatus: "revoked",
              freezeAuthorityStatus: "revoked",
              tokenProgram: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
              isToken2022: false,
            },
            userPosition: {
              tradeCount: 2,
              totalBuySol: 1.5,
              totalSellSol: 0.25,
              lastTradeAtMs: Date.now(),
            },
            fetchedAt: Date.now(),
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade/quote")) {
        return new Response(
          JSON.stringify({
            quote: {
              inputMint: "So11111111111111111111111111111111111111112",
              outputMint: asset.address,
              inputAmount: "500000000",
              outputAmount: "200000000",
              minOutputAmount: "198000000",
              priceImpactPct: 0.12,
              hafnirFeeAmount: "5000000",
              estimatedNetworkFeeLamports: 15000,
              routeLabels: ["Raydium"],
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={qc}>
        <TokenInspectorTerminal
          asset={asset}
          lifecycle={getTrenchesLifecycleInfo(asset)}
          mintDetail={{
            canonicalId: asset.canonicalId,
            network: "solana",
            address: asset.address,
            primaryPool: {
              network: "solana",
              poolAddress: asset.primaryPoolAddress!,
              dexId: "raydium",
              baseAsset: { address: asset.address, symbol: "HAF", name: "Hafnir Token" },
              quoteAsset: { address: "So111", symbol: "SOL", name: "Solana" },
              reserveBase: null,
              reserveQuote: null,
              liquidityUsd: 120_000,
              volume24hUsd: 450_000,
              priceUsd: 0.0025,
              priceChangePct: { m5: 1.2, h1: 4.5, h6: -2.1, h24: 14.5 },
              createdAt: null,
              provider: "CoinGecko Onchain",
            },
            pools: [],
            bondingCurve: null,
            bondingCurveStatus: null,
            fetchedAt: Date.now(),
          }}
          isAuthenticated={true}
          isWatchlisted={false}
          tradeDirection="buy"
          priority="fast"
          slippagePct="1"
          buyAmountSol="0.5"
          onToggleWatchlist={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const terminal = screen.getByTestId("token-inspector-terminal");
    expect(within(terminal).getByRole("heading", { name: "HAF" })).toBeInTheDocument();
    expect(within(terminal).getByText("Hafnir Token")).toBeInTheDocument();
    expect(within(terminal).getByText("+1.2%")).toBeInTheDocument();
    expect(within(terminal).getByText("+4.5%")).toBeInTheDocument();
    expect(within(terminal).getByText("-2.1%")).toBeInTheDocument();
    expect(within(terminal).getByTestId("mock-ohlc-chart")).toBeInTheDocument();

    // SNIPE / DUMP toggle + Fee display
    expect(within(terminal).getByRole("button", { name: "SNIPE" })).toBeInTheDocument();
    expect(within(terminal).getByRole("button", { name: "DUMP" })).toBeInTheDocument();
    expect(within(terminal).getByText("1.00% HAFNIR Fee")).toBeInTheDocument();

    // Insufficient funds check when preset 5 SOL > 2.0 SOL balance
    fireEvent.click(within(terminal).getByRole("button", { name: "5 SOL" }));
    await waitFor(() => {
      expect(within(terminal).getByText(/Insufficient SOL balance/i)).toBeInTheDocument();
    });

    // Switch back to 0.5 SOL and fetch live quote
    fireEvent.click(within(terminal).getByRole("button", { name: "0.5 SOL" }));
    fireEvent.click(within(terminal).getByRole("button", { name: /Get Live Quote/i }));
    await waitFor(() => {
      expect(within(terminal).getByText(/Jupiter Quote Ready/i)).toBeInTheDocument();
      expect(within(terminal).getByText(/200 HAF/i)).toBeInTheDocument();
    });

    // Switch Activity tabs: Top Traders & Position
    fireEvent.click(within(terminal).getByRole("button", { name: /Top Traders/i }));
    await waitFor(() => {
      expect(within(terminal).getByText("2B")).toBeInTheDocument();
    });

    fireEvent.click(within(terminal).getByRole("button", { name: /Position/i }));
    await waitFor(() => {
      expect(within(terminal).getByText(/1.500 \/ 0.250 SOL/i)).toBeInTheDocument();
    });

    // Expandable Token Intelligence: Holders & Concentration
    fireEvent.click(within(terminal).getByRole("button", { name: /Holders & Concentration/i }));
    await waitFor(() => {
      expect(within(terminal).getByText("32.50%")).toBeInTheDocument();
    });
  });

  it("never renders an executable trade button for pre-graduation bonding-curve tokens", async () => {
    const bondingAsset = makeSpot({
      address: "MintBond11111111111111111111111111111111111",
      symbol: "BONDX",
      name: "Bonding Token",
      dexId: "pump-fun",
      graduated: false,
      bondingCurve: {
        program: "pump-fun",
        progressPct: 64.5,
        virtualSolReserves: "45",
        virtualTokenReserves: "500000",
        realSolReserves: "15",
        realTokenReserves: "250000",
        graduated: false,
        pumpSwapPoolAddress: null,
        updatedAt: Date.now(),
      },
    });

    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ trades: [], topTraders: [], holders: { status: "unavailable", top10Pct: null, totalSupplyFormatted: null, topHolders: [], reason: null }, developer: { address: null, source: null, authoritiesRevoked: null, mintAuthorityStatus: null, freezeAuthorityStatus: null, tokenProgram: null, isToken2022: false }, userPosition: null }), { status: 200 }),
    );

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={qc}>
        <TokenInspectorTerminal
          asset={bondingAsset}
          lifecycle={getTrenchesLifecycleInfo(bondingAsset)}
          mintDetail={null}
          isAuthenticated={true}
          isWatchlisted={false}
          tradeDirection="buy"
          priority="fast"
          slippagePct="1"
          buyAmountSol="0.5"
          onToggleWatchlist={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const terminal = screen.getByTestId("token-inspector-terminal");
    expect(within(terminal).getByText(/Bonding-Curve Execution Unavailable/i)).toBeInTheDocument();
    expect(within(terminal).getAllByText("64.5%").length).toBeGreaterThan(0);
    expect(within(terminal).queryByRole("button", { name: /Get Live Quote/i })).not.toBeInTheDocument();
    expect(within(terminal).queryByRole("button", { name: /Snipe BONDX/i })).not.toBeInTheDocument();
  });
});
