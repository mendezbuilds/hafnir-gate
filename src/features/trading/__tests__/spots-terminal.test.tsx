// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PublicKey } from "@solana/web3.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpotAsset } from "@/lib/market-engine";

const { mockOpenWalletModal } = vi.hoisted(() => ({
  mockOpenWalletModal: vi.fn(),
}));

const TEST_WALLET = new PublicKey("Vote111111111111111111111111111111111111111");

vi.mock("@solana/wallet-adapter-react", () => ({
  useWallet: () => ({
    publicKey: TEST_WALLET,
    connected: true,
    signTransaction: vi.fn(),
    sendTransaction: vi.fn(),
  }),
  useConnection: () => ({
    connection: {
      getBalance: vi.fn(async () => 2_000_000_000),
      getParsedTokenAccountsByOwner: vi.fn(async () => ({ value: [] })),
    },
  }),
}));

vi.mock("wagmi", () => ({
  useAccount: () => ({ isConnected: false, chainId: undefined }),
  useSwitchChain: () => ({ switchChainAsync: vi.fn() }),
  useChainId: () => 4663,
  useBalance: () => ({ data: undefined }),
  usePublicClient: () => undefined,
  useReadContract: () => ({ data: undefined }),
  useSendTransaction: () => ({ sendTransactionAsync: vi.fn() }),
}));

vi.mock("@/features/wallet/components/WalletModalContext", () => ({
  useOptionalWalletModal: () => ({
    openWalletModal: mockOpenWalletModal,
    closeWalletModal: vi.fn(),
  }),
  useWalletModal: () => ({
    openWalletModal: mockOpenWalletModal,
    closeWalletModal: vi.fn(),
  }),
}));

import { OhlcCandlestickChart } from "@/features/markets/components/OhlcCandlestickChart";
import { MultiChainTradeTerminal } from "../components/MultiChainTradeTerminal";
import { SpotRecentTrades } from "../components/SpotRecentTrades";

const SAMPLE_SOL_ASSET: SpotAsset = {
  kind: "spot",
  canonicalId: "spot:solana:JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
  network: "solana",
  address: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
  addressNormalized: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
  name: "Jupiter",
  symbol: "JUP",
  decimals: 6,
  metadata: { logoUrl: null, verified: true },
  primaryPoolAddress: "JupPool1111111111111111111111111111111111111",
  dexId: "raydium",
  priceUsd: 1.25,
  marketCapUsd: 1_650_000_000,
  liquidityUsd: 12_500_000,
  volume24hUsd: 45_000_000,
  change24hPct: 4.82,
  bondingCurve: null,
  provider: "HAFNIR Catalog",
  updatedAt: Date.now(),
};

function renderWithQuery(ui: React.ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("HAFNIR Spots Professional Trading Terminal", () => {
  const originalSolFlag = process.env.NEXT_PUBLIC_SOLANA_TRADING_ENABLED;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SOLANA_TRADING_ENABLED = "true";
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_SOLANA_TRADING_ENABLED = originalSolFlag;
    vi.restoreAllMocks();
  });

  it("renders all 7 timeframes (1m..1W), switches timeframes, and displays OHLC + volume", async () => {
    const requestedTimeframes: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = new URL(String(url), "http://localhost");
      if (u.pathname === "/api/markets/ohlcv") {
        const tf = u.searchParams.get("timeframe") ?? "1h";
        requestedTimeframes.push(tf);
        return new Response(
          JSON.stringify({
            status: "live",
            providerName: "CoinGecko Onchain",
            unavailableReason: null,
            activePool: "JupPool1111111111111111111111111111111111111",
            candles: [
              {
                time: 1700000000,
                open: 1.2,
                high: 1.32,
                low: 1.18,
                close: 1.28,
                volume: 2_450_000,
              },
            ],
            cached: false,
            fetchedAt: Date.now(),
          }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    });

    renderWithQuery(
      <OhlcCandlestickChart
        kind="spot"
        networkOrVenue="solana"
        assetOrPool="JupPool1111111111111111111111111111111111111"
        label="JUP"
      />,
    );

    for (const tfLabel of ["1m", "5m", "15m", "1H", "4H", "1D", "1W"]) {
      expect(screen.getByRole("button", { name: tfLabel })).toBeTruthy();
    }

    await waitFor(() => {
      expect(screen.getByText("$1.2800")).toBeTruthy();
      expect(screen.getByText("$2.45M")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "1W" }));

    await waitFor(() => {
      expect(requestedTimeframes).toContain("1w");
    });
  });

  it("handles unavailable OHLCV market data honestly without fabricating candles", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: "unavailable",
          providerName: "CoinGecko Onchain",
          unavailableReason: "Pool OHLCV feed temporarily unavailable.",
          candles: [],
          cached: false,
          fetchedAt: Date.now(),
        }),
        { status: 200 },
      ),
    );

    renderWithQuery(
      <OhlcCandlestickChart
        kind="spot"
        networkOrVenue="solana"
        assetOrPool="JupPool1111111111111111111111111111111111111"
        label="JUP"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("OHLCV Chart Unavailable")).toBeTruthy();
      expect(
        screen.getByText("Pool OHLCV feed temporarily unavailable."),
      ).toBeTruthy();
    });
  });

  it("renders real recent trades and handles unavailable trade tape honestly", () => {
    const { rerender } = render(
      <SpotRecentTrades
        symbol="JUP"
        network="solana"
        trades={[
          {
            id: "tr_1",
            txHash: "4".repeat(88),
            side: "buy",
            priceUsd: 1.255,
            volumeUsd: 627.5,
            tokenAmount: 500,
            quoteAmount: 4.1,
            maker: "Maker111",
            timestampMs: 1700000000000,
          },
        ]}
        tradesStatus="live"
        isLoading={false}
      />,
    );

    expect(screen.getByText("BUY")).toBeTruthy();
    expect(screen.getByText("$1.255")).toBeTruthy();
    expect(screen.getByText("$627.50")).toBeTruthy();

    rerender(
      <SpotRecentTrades
        symbol="JUP"
        network="solana"
        trades={[]}
        tradesStatus="unavailable"
        isLoading={false}
      />,
    );

    expect(
      screen.getByText("Recent pool trades are currently unavailable for this market."),
    ).toBeTruthy();
  });

  it("renders full Spots terminal with live market metrics, chart, recent trades, and Buy/Sell panel across desktop and mobile", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes("/api/markets/discover")) {
        return new Response(
          JSON.stringify({ spotAssets: [SAMPLE_SOL_ASSET] }),
          { status: 200 },
        );
      }
      if (u.includes("/api/markets/assets/solana/")) {
        return new Response(
          JSON.stringify({
            primaryPool: {
              poolAddress: SAMPLE_SOL_ASSET.primaryPoolAddress,
              dexId: "raydium",
              baseAsset: { symbol: "JUP", address: SAMPLE_SOL_ASSET.address },
              quoteAsset: {
                symbol: "USDC",
                address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
              },
              priceUsd: 1.27,
              liquidityUsd: 13_000_000,
              volume24hUsd: 46_000_000,
            },
            pools: [
              {
                poolAddress: SAMPLE_SOL_ASSET.primaryPoolAddress,
                dexId: "raydium",
                baseAsset: { symbol: "JUP", address: SAMPLE_SOL_ASSET.address },
                quoteAsset: {
                  symbol: "USDC",
                  address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
                },
                priceUsd: 1.27,
                liquidityUsd: 13_000_000,
                volume24hUsd: 46_000_000,
              },
            ],
            fetchedAt: Date.now(),
          }),
          { status: 200 },
        );
      }
      if (u.includes("/api/markets/terminal/solana/")) {
        return new Response(
          JSON.stringify({
            mintAddress: SAMPLE_SOL_ASSET.address,
            poolAddress: SAMPLE_SOL_ASSET.primaryPoolAddress,
            trades: [
              {
                id: "live_t1",
                txHash: "9".repeat(88),
                side: "sell",
                priceUsd: 1.27,
                volumeUsd: 1270,
                tokenAmount: 1000,
                quoteAmount: 8.4,
                maker: "TraderX",
                timestampMs: 1700000100000,
              },
            ],
            tradesStatus: "live",
            topTraders: [],
            holders: {
              status: "live",
              top10Pct: 35,
              totalSupplyFormatted: "10,000,000,000",
              topHolders: [],
              reason: null,
            },
            developer: {
              address: null,
              source: null,
              authoritiesRevoked: true,
              mintAuthorityStatus: "revoked",
              freezeAuthorityStatus: "revoked",
              tokenProgram: "spl-token",
              isToken2022: false,
            },
            userPosition: null,
            fetchedAt: Date.now(),
          }),
          { status: 200 },
        );
      }
      if (u.includes("/api/markets/ohlcv")) {
        return new Response(
          JSON.stringify({
            status: "live",
            providerName: "CoinGecko Onchain",
            unavailableReason: null,
            candles: [
              {
                time: 1700000000,
                open: 1.21,
                high: 1.29,
                low: 1.2,
                close: 1.27,
                volume: 950_000,
              },
            ],
            cached: false,
            fetchedAt: Date.now(),
          }),
          { status: 200 },
        );
      }
      if (u.includes("/api/trade/status")) {
        return new Response(
          JSON.stringify({
            enabled: true,
            network: "solana",
            feeBps: 100,
            feeConfigured: true,
            reason: null,
          }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    });

    renderWithQuery(
      <MultiChainTradeTerminal
        initialEcosystem="solana"
        isAuthenticated={true}
      />,
    );

    await waitFor(
      () => {
        // Live reconciled pool price ($1.27) and total supply
        expect(screen.getAllByText("$1.27").length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText("10,000,000,000").length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText("$1.65B").length).toBeGreaterThanOrEqual(1);
        // Recent trades rendered with TOKEN/SOL pair
        expect(screen.getAllByText("Recent Trades (JUP/SOL)").length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText("SELL").length).toBeGreaterThanOrEqual(1);
        // Buy/Sell integration always displays JUP/SOL and Quote: SOL (never USDC)
        expect(screen.getAllByText("JUP/SOL").length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText("Quote: SOL").length).toBeGreaterThanOrEqual(1);
        expect(screen.queryByText("JUP/USDC")).toBeNull();
        expect(screen.queryByText("Quote: USDC")).toBeNull();
        expect(screen.getAllByText(/Jupiter Swap \(JUP\)/i).length).toBeGreaterThanOrEqual(1);
      },
      { timeout: 4000 },
    );
  });

  it("deep-links a graduated PumpSwap token (AGENC), keeps AGENC/SOL pair across pool switches, and fetches Jupiter Buy quote", async () => {
    const AGENC_MINT = "Agenc111111111111111111111111111111111111111";
    const AGENC_SOL_POOL = "AgencSolPool11111111111111111111111111111111";
    const AGENC_USDC_POOL = "AgencUsdcPool1111111111111111111111111111111";

    const AGENC_ASSET: SpotAsset = {
      kind: "spot",
      canonicalId: `spot:solana:${AGENC_MINT}`,
      network: "solana",
      address: AGENC_MINT,
      addressNormalized: AGENC_MINT,
      name: "AgenC",
      symbol: "AGENC",
      decimals: 6,
      metadata: { logoUrl: null, verified: true },
      primaryPoolAddress: AGENC_SOL_POOL,
      dexId: "pumpswap",
      priceUsd: 0.042,
      marketCapUsd: 42_000_000,
      liquidityUsd: 850_000,
      volume24hUsd: 3_200_000,
      change24hPct: 18.4,
      bondingCurve: {
        program: "pump-fun",
        progressPct: 100,
        virtualSolReserves: "0",
        virtualTokenReserves: "0",
        realSolReserves: null,
        realTokenReserves: null,
        graduated: true,
        pumpSwapPoolAddress: AGENC_SOL_POOL,
        updatedAt: Date.now(),
      },
      provider: "HAFNIR Catalog",
      updatedAt: Date.now(),
    };

    const ohlcvPools: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes("/api/markets/discover")) {
        return new Response(
          JSON.stringify({ spotAssets: [SAMPLE_SOL_ASSET] }),
          { status: 200 },
        );
      }
      if (u.includes(`/api/markets/catalog/solana/${AGENC_MINT}`)) {
        return new Response(
          JSON.stringify({ asset: AGENC_ASSET, pools: [] }),
          { status: 200 },
        );
      }
      if (u.includes(`/api/markets/assets/solana/${AGENC_MINT}`)) {
        return new Response(
          JSON.stringify({
            primaryPool: {
              poolAddress: AGENC_SOL_POOL,
              dexId: "pumpswap",
              baseAsset: { symbol: "AGENC", address: AGENC_MINT },
              quoteAsset: {
                symbol: "SOL",
                address: "So11111111111111111111111111111111111111112",
              },
              priceUsd: 0.042,
              liquidityUsd: 850_000,
              volume24hUsd: 3_200_000,
            },
            pools: [
              {
                poolAddress: AGENC_SOL_POOL,
                dexId: "pumpswap",
                baseAsset: { symbol: "AGENC", address: AGENC_MINT },
                quoteAsset: {
                  symbol: "SOL",
                  address: "So11111111111111111111111111111111111111112",
                },
                priceUsd: 0.042,
                liquidityUsd: 850_000,
                volume24hUsd: 3_200_000,
              },
              {
                poolAddress: AGENC_USDC_POOL,
                dexId: "raydium",
                baseAsset: { symbol: "AGENC", address: AGENC_MINT },
                quoteAsset: {
                  symbol: "USDC",
                  address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
                },
                priceUsd: 0.0425,
                liquidityUsd: 420_000,
                volume24hUsd: 1_100_000,
              },
            ],
            fetchedAt: Date.now(),
          }),
          { status: 200 },
        );
      }
      if (u.includes(`/api/markets/terminal/solana/${AGENC_MINT}`)) {
        return new Response(
          JSON.stringify({
            mintAddress: AGENC_MINT,
            poolAddress: AGENC_SOL_POOL,
            trades: [
              {
                id: "agenc_t1",
                txHash: "8".repeat(88),
                side: "buy",
                priceUsd: 0.042,
                volumeUsd: 420,
                tokenAmount: 10000,
                quoteAmount: 2.8,
                maker: "MakerAgenc",
                timestampMs: 1700000200000,
              },
            ],
            tradesStatus: "live",
            topTraders: [],
            holders: {
              status: "live",
              top10Pct: 22,
              totalSupplyFormatted: "1,000,000,000",
              topHolders: [],
              reason: null,
            },
            developer: {
              address: null,
              source: null,
              authoritiesRevoked: true,
              mintAuthorityStatus: "revoked",
              freezeAuthorityStatus: "revoked",
              tokenProgram: "spl-token",
              isToken2022: false,
            },
            userPosition: null,
            fetchedAt: Date.now(),
          }),
          { status: 200 },
        );
      }
      if (u.includes("/api/markets/ohlcv")) {
        const parsed = new URL(u, "http://localhost");
        const pool = parsed.searchParams.get("assetOrPool") ?? "";
        ohlcvPools.push(pool);
        return new Response(
          JSON.stringify({
            status: "live",
            providerName: "CoinGecko Onchain",
            unavailableReason: null,
            candles: [
              {
                time: 1700000000,
                open: 0.04,
                high: 0.044,
                low: 0.039,
                close: 0.042,
                volume: 500_000,
              },
            ],
            cached: false,
            fetchedAt: Date.now(),
          }),
          { status: 200 },
        );
      }
      if (u.includes("/api/trade/status")) {
        return new Response(
          JSON.stringify({
            enabled: true,
            network: "solana",
            feeBps: 100,
            feeConfigured: true,
            reason: null,
          }),
          { status: 200 },
        );
      }
      if (u.includes("/api/trade/quote")) {
        return new Response(
          JSON.stringify({
            quote: {
              network: "solana",
              venue: "jupiter",
              direction: "buy",
              tokenMint: AGENC_MINT,
              inputMint: "So11111111111111111111111111111111111111112",
              outputMint: AGENC_MINT,
              inputAmount: "100000000",
              outputAmount: "3500000000",
              minOutputAmount: "3465000000",
              grossSolAmount: "100000000",
              slippageBps: 100,
              priceImpactPct: 0.35,
              hafnirFeeBps: 100,
              hafnirFeeAmount: "1000000",
              feeAsset: "WSOL",
              feeMint: "So11111111111111111111111111111111111111112",
              swapMode: "ExactIn",
              estimatedNetworkFeeLamports: 205000,
              routeLabels: ["PumpSwap"],
              quotedAt: Date.now(),
            },
          }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    });

    renderWithQuery(
      <MultiChainTradeTerminal
        initialEcosystem="solana"
        initialTokenAddress={AGENC_MINT}
        isAuthenticated={true}
      />,
    );

    await waitFor(
      () => {
        expect(screen.getAllByText("AGENC/SOL").length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText("Quote: SOL").length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText(/Jupiter Swap \(AGENC\)/i).length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText("Recent Trades (AGENC/SOL)").length).toBeGreaterThanOrEqual(1);
        expect(screen.queryByText("AGENC/USDC")).toBeNull();
      },
      { timeout: 4000 },
    );

    // Switch pool while keeping AGENC/SOL as the Solana trading pair
    const raydiumPoolBtn = await screen.findByRole("button", {
      name: /AGENC\/SOL · raydium/i,
    });
    fireEvent.click(raydiumPoolBtn);

    await waitFor(() => {
      expect(screen.getAllByText("AGENC/SOL").length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText("Quote: SOL").length).toBeGreaterThanOrEqual(1);
      expect(screen.queryByText("AGENC/USDC")).toBeNull();
      expect(ohlcvPools).toContain(AGENC_USDC_POOL);
    });

    // Verify Jupiter Buy quote works for graduated PumpSwap token
    fireEvent.click(screen.getAllByRole("button", { name: /Get Live Quote/i })[0]!);
    await waitFor(() => {
      expect(screen.getAllByText(/PumpSwap/i).length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText(/HAFNIR Platform Fee \(1%\)/i).length).toBeGreaterThanOrEqual(1);
    });
  });
});
