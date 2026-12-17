// @vitest-environment jsdom
import { PublicKey } from "@solana/web3.js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MobileTokenDetailSheet } from "@/features/markets/components/MobileTokenDetailSheet";
import { TokenInspectorTerminal } from "@/features/markets/components/TokenInspectorTerminal";
import { getTrenchesLifecycleInfo } from "@/features/markets/lib/trenches-lifecycle";
import { isExecutionEligibleSpotAsset, type SpotAsset } from "@/lib/market-engine";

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

const emptyTerminalResponse = {
  trades: [],
  tradesStatus: "unavailable",
  topTraders: [],
  holders: {
    status: "unavailable",
    top10Pct: null,
    totalSupplyFormatted: null,
    topHolders: [],
    reason: null,
  },
  developer: {
    address: null,
    source: null,
    authoritiesRevoked: null,
    mintAuthorityStatus: null,
    freezeAuthorityStatus: null,
    tokenProgram: null,
    isToken2022: false,
  },
  userPosition: null,
  fetchedAt: Date.now(),
};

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

  it("renders SNIPE and DUMP controls with inputs, quick presets, percentage shortcuts, balances, fee breakdown, and quotes", async () => {
    const asset = makeSpot({
      address: "MintGrad11111111111111111111111111111111111",
      symbol: "HAF",
      name: "Hafnir Token",
      primaryPoolAddress: "PoolGrad11111111111111111111111111111111111",
    });

    vi.spyOn(global, "fetch").mockImplementation(async (input, init) => {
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
            ...emptyTerminalResponse,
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
            userPosition: {
              tradeCount: 2,
              totalBuySol: 1.5,
              totalSellSol: 0.25,
              lastTradeAtMs: Date.now(),
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade/quote")) {
        const body = JSON.parse(
          (typeof init?.body === "string" ? init.body : undefined) ?? "{}",
        ) as { direction?: string };
        return new Response(
          JSON.stringify({
            quote: {
              inputMint:
                body.direction === "sell"
                  ? asset.address
                  : "So11111111111111111111111111111111111111112",
              outputMint:
                body.direction === "sell"
                  ? "So11111111111111111111111111111111111111112"
                  : asset.address,
              inputAmount: body.direction === "sell" ? "250000000" : "500000000",
              outputAmount:
                body.direction === "sell" ? "625000000" : "200000000",
              minOutputAmount:
                body.direction === "sell" ? "618750000" : "198000000",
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
    expect(within(terminal).getByText("+1.2%")).toBeInTheDocument();
    expect(within(terminal).getByTestId("mock-ohlc-chart")).toBeInTheDocument();

    // SNIPE controls visible immediately
    expect(within(terminal).getByRole("button", { name: "SNIPE" })).toBeInTheDocument();
    expect(within(terminal).getByRole("button", { name: "DUMP" })).toBeInTheDocument();
    expect(within(terminal).getByText("1.00% HAFNIR Fee")).toBeInTheDocument();
    expect(within(terminal).getByRole("button", { name: "0.1 SOL" })).toBeInTheDocument();
    expect(within(terminal).getByRole("button", { name: "0.5 SOL" })).toBeInTheDocument();
    expect(within(terminal).getByRole("button", { name: "1 SOL" })).toBeInTheDocument();
    expect(within(terminal).getByRole("button", { name: "5 SOL" })).toBeInTheDocument();
    expect(within(terminal).getByRole("button", { name: "SNIPE HAF" })).toBeInTheDocument();

    await waitFor(() => {
      expect(within(terminal).getByText(/2 SOL/i)).toBeInTheDocument();
    });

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

    // Switch to DUMP mode and verify 25/50/75/100% shortcuts + token balance + DUMP button + quote
    fireEvent.click(within(terminal).getByRole("button", { name: "DUMP" }));
    await waitFor(() => {
      expect(within(terminal).getByText(/500 HAF/i)).toBeInTheDocument();
    });
    expect(within(terminal).getByRole("button", { name: "25%" })).toBeInTheDocument();
    expect(within(terminal).getByRole("button", { name: "50%" })).toBeInTheDocument();
    expect(within(terminal).getByRole("button", { name: "75%" })).toBeInTheDocument();
    expect(within(terminal).getByRole("button", { name: "100%" })).toBeInTheDocument();
    expect(within(terminal).getByRole("button", { name: "DUMP HAF" })).toBeInTheDocument();

    fireEvent.click(within(terminal).getByRole("button", { name: "50%" }));
    const amountInput = within(terminal).getByPlaceholderText("1000") as HTMLInputElement;
    expect(amountInput.value).toBe("250");

    fireEvent.click(within(terminal).getByRole("button", { name: /Get Live Quote/i }));
    await waitFor(() => {
      expect(within(terminal).getByText(/0\.625 SOL/i)).toBeInTheDocument();
    });
  });

  it("recognizes Graduated PumpSwap tokens (including pending verification) as execution-eligible across desktop and mobile", async () => {
    const pumpSwapGraduatedPending = makeSpot({
      address: "MintPumpSwapGrad111111111111111111111111111",
      symbol: "PSWAP",
      name: "Graduated PumpSwap Token",
      origin: "pumpfun",
      dexId: "pumpswap",
      primaryPoolAddress: "PoolPumpSwap1111111111111111111111111111111",
      graduated: true,
      bondingCurve: null,
      verificationSummary: {
        verificationStatus: "discovered",
        tradabilityStatus: "unverified",
        riskStatus: "unassessed",
      },
    });

    expect(isExecutionEligibleSpotAsset(pumpSwapGraduatedPending)).toBe(true);
    const lifecycle = getTrenchesLifecycleInfo(pumpSwapGraduatedPending);
    expect(lifecycle.stage).toBe("graduated");
    expect(lifecycle.label).toBe("Graduated · PumpSwap");
    expect(lifecycle.executionSupported).toBe(true);

    vi.spyOn(global, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/trade/status")) {
        return new Response(JSON.stringify({ enabled: true, reason: null }), {
          status: 200,
        });
      }
      if (url.includes("/api/trade/quote")) {
        return new Response(
          JSON.stringify({ error: "No graduated Jupiter swap route found for this token." }),
          { status: 404 },
        );
      }
      return new Response(JSON.stringify(emptyTerminalResponse), { status: 200 });
    });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    // Desktop TokenInspectorTerminal
    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <TokenInspectorTerminal
          asset={pumpSwapGraduatedPending}
          lifecycle={lifecycle}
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
    expect(
      within(terminal).queryByText(/Bonding-Curve Execution Unavailable/i),
    ).not.toBeInTheDocument();
    expect(within(terminal).getByRole("button", { name: "SNIPE" })).toBeInTheDocument();
    expect(within(terminal).getByRole("button", { name: "DUMP" })).toBeInTheDocument();

    // When Jupiter cannot produce a quote, show "Swap route temporarily unavailable"
    fireEvent.click(within(terminal).getByRole("button", { name: /Get Live Quote/i }));
    await waitFor(() => {
      expect(
        within(terminal).getByText("Swap route temporarily unavailable"),
      ).toBeInTheDocument();
    });

    unmount();

    // MobileTokenDetailSheet uses the exact same lifecycle & execution eligibility
    render(
      <QueryClientProvider client={qc}>
        <MobileTokenDetailSheet
          asset={pumpSwapGraduatedPending}
          initialDirection="buy"
          defaultPriority="fast"
          defaultSlippagePct="1"
          defaultBuyAmountSol="0.5"
          isAuthenticated={true}
          isWatchlisted={false}
          onToggleWatchlist={vi.fn()}
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const mobileSheet = screen.getByTestId("mobile-token-detail-sheet");
    expect(
      within(mobileSheet).queryByText(/Bonding-Curve Execution Unavailable/i),
    ).not.toBeInTheDocument();
    expect(within(mobileSheet).getByRole("button", { name: "SNIPE" })).toBeInTheDocument();
    expect(within(mobileSheet).getByRole("button", { name: "DUMP" })).toBeInTheDocument();
  });

  it("enables SNIPE and DUMP for active Pump.fun bonding-curve tokens and restricts unsupported launchpad curves", async () => {
    const pumpFunBondingAsset = makeSpot({
      address: "MintBond11111111111111111111111111111111111",
      symbol: "BONDX",
      name: "Pump.fun Bonding Token",
      origin: "pumpfun",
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

    expect(isExecutionEligibleSpotAsset(pumpFunBondingAsset)).toBe(true);
    const pumpLifecycle = getTrenchesLifecycleInfo(pumpFunBondingAsset);
    expect(pumpLifecycle.executionSupported).toBe(true);
    expect(pumpLifecycle.routeLabel).toBe("Pump.fun Bonding Curve");

    vi.spyOn(global, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/trade/status")) {
        return new Response(JSON.stringify({ enabled: true, reason: null }), {
          status: 200,
        });
      }
      if (url.includes("/api/trade/quote")) {
        return new Response(
          JSON.stringify({
            quote: {
              network: "solana",
              venue: "pumpfun",
              direction: "buy",
              tokenMint: pumpFunBondingAsset.address,
              inputMint: "So11111111111111111111111111111111111111112",
              outputMint: pumpFunBondingAsset.address,
              inputAmount: "500000000",
              outputAmount: "125000000000",
              minOutputAmount: "123750000000",
              grossSolAmount: "500000000",
              slippageBps: 100,
              priceImpactPct: 1.4,
              hafnirFeeBps: 100,
              hafnirFeeAmount: "5000000",
              feeAsset: "SOL",
              feeMint: "So11111111111111111111111111111111111111112",
              swapMode: "ExactIn",
              estimatedNetworkFeeLamports: 205000,
              routeLabels: ["Pump.fun Bonding Curve"],
              quotedAt: Date.now(),
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify(emptyTerminalResponse), { status: 200 });
    });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <TokenInspectorTerminal
          asset={pumpFunBondingAsset}
          lifecycle={pumpLifecycle}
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
    expect(within(terminal).getAllByText("64.5%").length).toBeGreaterThan(0);
    expect(within(terminal).getByRole("button", { name: "SNIPE" })).toBeInTheDocument();
    expect(within(terminal).getByRole("button", { name: "DUMP" })).toBeInTheDocument();

    fireEvent.click(within(terminal).getByRole("button", { name: /Get Live Quote/i }));
    await waitFor(() => {
      expect(within(terminal).getByText(/Pump\.fun Quote Ready/i)).toBeInTheDocument();
    });

    unmount();

    // Unsupported Meteora DBC curve remains restricted
    const unsupportedCurve = makeSpot({
      address: "MintMeteora11111111111111111111111111111111",
      symbol: "MDBC",
      name: "Unsupported Curve",
      origin: "hafnir_bonding",
      dexId: "meteora_dbc",
      graduated: false,
    });
    expect(isExecutionEligibleSpotAsset(unsupportedCurve)).toBe(false);

    render(
      <QueryClientProvider client={qc}>
        <TokenInspectorTerminal
          asset={unsupportedCurve}
          lifecycle={getTrenchesLifecycleInfo(unsupportedCurve)}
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

    expect(screen.getByText(/Bonding-Curve Execution Unavailable/i)).toBeInTheDocument();
  });
});
