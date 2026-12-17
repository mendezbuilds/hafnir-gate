// @vitest-environment jsdom
import { PublicKey } from "@solana/web3.js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MobileTrenchesCard } from "@/features/markets/components/MobileTrenchesCard";
import { TrenchesSection } from "@/features/markets/components/TrenchesSection";
import { resolveContextualTradeAction } from "@/features/markets/lib/trenches-card-action";
import {
  getMobileTrenchesCategory,
  getTrenchesLifecycleInfo,
  partitionMobileTrenchesBuckets,
} from "@/features/markets/lib/trenches-lifecycle";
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
  useConnection: () => ({
    connection: mockConnection,
  }),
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
    dexId: "pump-fun",
    priceUsd: 0.00012,
    liquidityUsd: 8_500,
    volume24hUsd: 24_000,
    change24hPct: 12.5,
    graduated: false,
    bondingCurve: null,
    provider: "Verified Webhook",
    updatedAt: 1797244800000,
    ...overrides,
  };
}

function renderMobileTrenches() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <TrenchesSection
        isAuthenticated={true}
        watchlistByCanonical={new Map()}
        onSelectInstrument={vi.fn()}
        onToggleWatchlist={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

describe("Mobile Trenches Redesign", () => {
  const originalMatchMedia = window.matchMedia;
  const originalFlag = process.env.NEXT_PUBLIC_SOLANA_TRADING_ENABLED;

  beforeEach(() => {
    mockWalletState = {
      publicKey: null,
      connected: false,
      connecting: false,
      signTransaction: undefined,
      sendTransaction: undefined,
    };
    mockConnection = {};
    process.env.NEXT_PUBLIC_SOLANA_TRADING_ENABLED = originalFlag;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("max-width: 1023px"),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    process.env.NEXT_PUBLIC_SOLANA_TRADING_ENABLED = originalFlag;
    vi.restoreAllMocks();
  });

  it("partitions New, Bonding, and Graduated mutually exclusively using lifecycle and curve data", () => {
    const nowMs = Date.parse("2026-12-14T12:00:00.000Z");

    const freshNew = makeSpot({
      address: "MintFreshNew1111111111111111111111111111111",
      symbol: "FRESH",
      name: "Fresh Launch",
      dexId: "pump-fun",
      graduated: false,
      bondingCurve: null,
      updatedAt: nowMs - 5 * 60 * 1000,
    });

    const activeBonding = makeSpot({
      address: "MintBonding22222222222222222222222222222222",
      symbol: "BOND",
      name: "Active Bonding",
      dexId: "pump-fun",
      graduated: false,
      bondingCurve: {
        program: "pump-fun",
        progressPct: 68,
        virtualSolReserves: "52",
        virtualTokenReserves: "400000",
        realSolReserves: null,
        realTokenReserves: null,
        graduated: false,
        pumpSwapPoolAddress: null,
        updatedAt: nowMs - 2 * 60 * 1000,
      },
      updatedAt: nowMs - 2 * 60 * 1000,
    });

    const graduatedRaydium = makeSpot({
      address: "MintGradRay33333333333333333333333333333333",
      symbol: "GRADRAY",
      name: "Graduated Raydium",
      dexId: "raydium",
      primaryPoolAddress: "PoolRay333333333333333333333333333333333333",
      graduated: true,
      bondingCurve: null,
      liquidityUsd: 45_000,
    });

    const graduatedPumpSwap = makeSpot({
      address: "MintGradPS444444444444444444444444444444444",
      symbol: "GRADPS",
      name: "Graduated PumpSwap",
      dexId: "pumpswap",
      primaryPoolAddress: "PoolPS4444444444444444444444444444444444444",
      graduated: true,
      bondingCurve: null,
      liquidityUsd: 12_000,
    });

    expect(
      getMobileTrenchesCategory(freshNew, { referenceNowMs: nowMs }),
    ).toBe("new");
    expect(
      getMobileTrenchesCategory(activeBonding, { referenceNowMs: nowMs }),
    ).toBe("bonding");
    expect(
      getMobileTrenchesCategory(graduatedRaydium, { referenceNowMs: nowMs }),
    ).toBe("graduated");
    expect(
      getMobileTrenchesCategory(graduatedPumpSwap, { referenceNowMs: nowMs }),
    ).toBe("graduated");

    const buckets = partitionMobileTrenchesBuckets({
      discoverAssets: [activeBonding, graduatedRaydium, graduatedPumpSwap],
      catalogNewAssets: [freshNew],
      referenceNowMs: nowMs,
    });

    expect(buckets.new.map((a) => a.symbol)).toEqual(["FRESH"]);
    expect(buckets.bonding.map((a) => a.symbol)).toEqual(["BOND"]);
    expect(buckets.graduated.map((a) => a.symbol)).toEqual([
      "GRADRAY",
      "GRADPS",
    ]);

    const allIds = [
      ...buckets.new,
      ...buckets.bonding,
      ...buckets.graduated,
    ].map((a) => a.canonicalId);
    expect(new Set(allIds).size).toBe(4);
  });

  it("supports mobile tab switching, swipe gestures, scroll preservation, and immediate token detail sheet", async () => {
    const nowMs = Date.parse("2026-12-14T12:00:00.000Z");
    const freshNew = makeSpot({
      address: "MintFreshNew1111111111111111111111111111111",
      symbol: "FRESH",
      name: "Fresh Launch",
      updatedAt: nowMs - 60_000,
    });
    const activeBonding = makeSpot({
      address: "MintBonding22222222222222222222222222222222",
      symbol: "BOND",
      name: "Active Bonding",
      bondingCurve: {
        program: "pump-fun",
        progressPct: 72,
        virtualSolReserves: "55",
        virtualTokenReserves: "350000",
        realSolReserves: null,
        realTokenReserves: null,
        graduated: false,
        pumpSwapPoolAddress: null,
        updatedAt: nowMs - 120_000,
      },
      updatedAt: nowMs - 120_000,
    });
    const graduatedToken = makeSpot({
      address: "MintGradPS444444444444444444444444444444444",
      symbol: "GRAD",
      name: "Graduated Token",
      dexId: "pumpswap",
      primaryPoolAddress: "PoolPS4444444444444444444444444444444444444",
      graduated: true,
      liquidityUsd: 30_000,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/markets/discover")) {
          return {
            ok: true,
            json: async () => ({
              spotAssets: [activeBonding, graduatedToken],
              providerStatus: { solana: { status: "live", reason: null } },
              fetchedAt: nowMs,
            }),
          };
        }
        if (url.startsWith("/api/markets/catalog")) {
          return {
            ok: true,
            json: async () => ({
              items: [freshNew],
              records: [
                {
                  canonicalId: freshNew.canonicalId,
                  firstDiscoveredAt: new Date(nowMs - 60_000).toISOString(),
                },
              ],
            }),
          };
        }
        if (url.startsWith("/api/markets/assets/solana/")) {
          return {
            ok: true,
            json: async () => ({
              canonicalId: graduatedToken.canonicalId,
              network: "solana",
              address: graduatedToken.address,
              primaryPool: null,
              pools: [],
              bondingCurve: null,
              bondingCurveStatus: null,
            }),
          };
        }
        if (url.startsWith("/api/trade/status")) {
          return {
            ok: true,
            json: async () => ({
              enabled: false,
              network: "solana",
              feeBps: 100,
              feeConfigured: false,
              reason: "Solana trading is disabled in test.",
            }),
          };
        }
        return { ok: true, json: async () => ({}) };
      }),
    );

    renderMobileTrenches();

    const newPanel = await screen.findByTestId("mobile-trenches-panel-new");

    const tablist = screen.getByRole("tablist", {
      name: "Mobile Trenches categories",
    });
    const newTab = within(tablist).getByRole("tab", { name: /^New/i });
    const bondingTab = within(tablist).getByRole("tab", { name: /^Bonding/i });
    const graduatedTab = within(tablist).getByRole("tab", {
      name: /^Graduated/i,
    });

    expect(newTab).toHaveAttribute("aria-selected", "true");

    // Simulate scroll on New panel before switching
    Object.defineProperty(newPanel, "scrollTop", {
      writable: true,
      value: 140,
    });
    fireEvent.scroll(newPanel);

    // Swipe left from New -> Bonding
    const swipeViewport = screen.getByTestId("mobile-trenches-swipe-viewport");
    fireEvent.touchStart(swipeViewport, {
      touches: [{ clientX: 280, clientY: 200 }],
    });
    fireEvent.touchMove(swipeViewport, {
      touches: [{ clientX: 160, clientY: 205 }],
    });
    fireEvent.touchEnd(swipeViewport, {
      changedTouches: [{ clientX: 140, clientY: 205 }],
    });

    expect(bondingTab).toHaveAttribute("aria-selected", "true");

    // Tap Bonding card -> opens MobileTokenDetailSheet with safeguard
    const bondCard = screen.getByTestId("trenches-card-BOND");
    fireEvent.click(bondCard);

    const detailSheet = screen.getByTestId("mobile-token-detail-sheet");
    expect(detailSheet).toBeInTheDocument();
    expect(
      within(detailSheet).getByText("Bonding-Curve Execution Unavailable"),
    ).toBeInTheDocument();
    expect(within(detailSheet).getByTestId("mock-ohlc-chart")).toBeInTheDocument();

    // Close detail sheet -> returns to Bonding tab
    fireEvent.click(
      within(detailSheet).getByRole("button", { name: "Back to Trenches" }),
    );
    expect(
      screen.queryByTestId("mobile-token-detail-sheet"),
    ).not.toBeInTheDocument();
    expect(bondingTab).toHaveAttribute("aria-selected", "true");

    // Switch to Graduated tab and open graduated token
    fireEvent.click(graduatedTab);
    expect(graduatedTab).toHaveAttribute("aria-selected", "true");

    fireEvent.click(screen.getByTestId("trenches-card-GRAD"));
    const gradDetail = screen.getByTestId("mobile-token-detail-sheet");
    expect(
      within(gradDetail).getByText(/Jupiter Swap \(GRAD\)/i),
    ).toBeInTheDocument();
    expect(
      within(gradDetail).getByRole("button", { name: "0.5 SOL" }),
    ).toBeInTheDocument();

    // Return to New tab and verify scroll position was preserved
    fireEvent.click(
      within(gradDetail).getByRole("button", { name: "Back to Trenches" }),
    );
    fireEvent.click(newTab);
    expect(newTab).toHaveAttribute("aria-selected", "true");
    expect(newPanel.scrollTop).toBe(140);
  });

  it("renders compact card metrics with — for missing values and never shows long mint addresses", () => {
    const missingDataAsset = makeSpot({
      address: "MintMissingMetrics111111111111111111111111111",
      symbol: "MISS",
      name: "Missing Metrics Token",
      priceUsd: null,
      liquidityUsd: null,
      volume24hUsd: null,
    });

    const lifecycle = getTrenchesLifecycleInfo(missingDataAsset);
    const actionState = resolveContextualTradeAction({
      connected: false,
      balancesLoading: false,
      solBalance: null,
      tokenBalance: null,
      buyAmountSol: 0.5,
      requiredFeeSol: 0.003,
      executionSupported: false,
    });

    render(
      <MobileTrenchesCard
        asset={missingDataAsset}
        category="new"
        lifecycle={lifecycle}
        actionState={actionState}
        selected={false}
        isAuthenticated={false}
        isWatchlisted={false}
        marketCapUsd={null}
        onInspect={vi.fn()}
        onAction={vi.fn()}
        onToggleWatchlist={vi.fn()}
      />,
    );

    const card = screen.getByTestId("trenches-card-MISS");
    expect(within(card).getByText("Missing Metrics Token")).toBeInTheDocument();
    expect(within(card).getByText("MISS · SOL")).toBeInTheDocument();
    expect(within(card).getByText("NEW")).toBeInTheDocument();
    expect(within(card).getByText("PRICE")).toBeInTheDocument();
    expect(within(card).getByText("MCAP")).toBeInTheDocument();
    expect(within(card).getByText("24H VOL")).toBeInTheDocument();
    expect(within(card).getByText("LIQUIDITY")).toBeInTheDocument();
    expect(within(card).getAllByText("—")).toHaveLength(4);
    expect(
      within(card).queryByText(/MintMissingMetrics111/),
    ).not.toBeInTheDocument();
    // New/Bonding footer must not render Pump.fun Curve / Bonding Curve
    expect(within(card).queryByText(/Bonding Curve/i)).not.toBeInTheDocument();
    expect(within(card).queryByText(/Pump\.fun Curve/i)).not.toBeInTheDocument();

    const snipeBtn = within(card).getByRole("button", { name: "SNIPE MISS" });
    expect(snipeBtn).toBeDisabled();
  });

  it("renders graduated marketCapUsd and venue label while keeping New/Bonding footer clean", () => {
    const gradAsset = makeSpot({
      address: "MintGradMcap11111111111111111111111111111111",
      symbol: "GMCAP",
      name: "Graduated Mcap",
      dexId: "raydium",
      primaryPoolAddress: "PoolGradMcap1111111111111111111111111111111",
      graduated: true,
      priceUsd: 0.25,
      marketCapUsd: 2_500_000,
      volume24hUsd: 120_000,
      liquidityUsd: 80_000,
    });

    const lifecycle = getTrenchesLifecycleInfo(gradAsset);
    const actionState = resolveContextualTradeAction({
      connected: true,
      balancesLoading: false,
      solBalance: 2,
      tokenBalance: 0,
      buyAmountSol: 0.5,
      requiredFeeSol: 0.003,
      executionSupported: true,
    });

    render(
      <MobileTrenchesCard
        asset={gradAsset}
        category="graduated"
        lifecycle={lifecycle}
        actionState={actionState}
        selected={false}
        isAuthenticated={false}
        isWatchlisted={false}
        onInspect={vi.fn()}
        onAction={vi.fn()}
        onToggleWatchlist={vi.fn()}
      />,
    );

    const card = screen.getByTestId("trenches-card-GMCAP");
    expect(within(card).getByText("$0.2500")).toBeInTheDocument();
    expect(within(card).getByText("$2.50M")).toBeInTheDocument();
    expect(within(card).getByText("$120.0K")).toBeInTheDocument();
    expect(within(card).getByText("$80.0K")).toBeInTheDocument();
    expect(within(card).getByText("raydium")).toBeInTheDocument();
  });

  it("resolves contextual SNIPE and DUMP states across wallet ownership, SOL sufficiency, loading, and unsupported routes", () => {
    // 1. Disconnected -> SNIPE disabled
    expect(
      resolveContextualTradeAction({
        connected: false,
        balancesLoading: false,
        solBalance: 2,
        tokenBalance: 100,
        buyAmountSol: 0.5,
        requiredFeeSol: 0.003,
        executionSupported: true,
      }),
    ).toMatchObject({ label: "SNIPE", direction: "buy", enabled: false });

    // 2. Loading balances -> SNIPE disabled (never infer ownership while loading)
    expect(
      resolveContextualTradeAction({
        connected: true,
        balancesLoading: true,
        solBalance: 2,
        tokenBalance: 100,
        buyAmountSol: 0.5,
        requiredFeeSol: 0.003,
        executionSupported: true,
      }),
    ).toMatchObject({ label: "SNIPE", direction: "buy", enabled: false });

    // 3. Connected, no token, sufficient SOL, supported route -> SNIPE enabled
    expect(
      resolveContextualTradeAction({
        connected: true,
        balancesLoading: false,
        solBalance: 1.0,
        tokenBalance: 0,
        buyAmountSol: 0.5,
        requiredFeeSol: 0.003,
        executionSupported: true,
      }),
    ).toMatchObject({ label: "SNIPE", direction: "buy", enabled: true });

    // 4. Connected, no token, insufficient SOL -> SNIPE disabled
    expect(
      resolveContextualTradeAction({
        connected: true,
        balancesLoading: false,
        solBalance: 0.2,
        tokenBalance: 0,
        buyAmountSol: 0.5,
        requiredFeeSol: 0.003,
        executionSupported: true,
      }),
    ).toMatchObject({ label: "SNIPE", direction: "buy", enabled: false });

    // 5. Connected, owns token, supported route -> DUMP enabled
    expect(
      resolveContextualTradeAction({
        connected: true,
        balancesLoading: false,
        solBalance: 0.01,
        tokenBalance: 500,
        buyAmountSol: 0.5,
        requiredFeeSol: 0.003,
        executionSupported: true,
      }),
    ).toMatchObject({ label: "DUMP", direction: "sell", enabled: true });

    // 6. Connected, owns token, unsupported bonding-curve route -> DUMP disabled
    expect(
      resolveContextualTradeAction({
        connected: true,
        balancesLoading: false,
        solBalance: 2,
        tokenBalance: 500,
        buyAmountSol: 0.5,
        requiredFeeSol: 0.003,
        executionSupported: false,
      }),
    ).toMatchObject({ label: "DUMP", direction: "sell", enabled: false });
  });

  it("switches contextual button between SNIPE and DUMP based on live connected wallet balances in TrenchesSection", async () => {
    process.env.NEXT_PUBLIC_SOLANA_TRADING_ENABLED = "true";
    const walletPk = new PublicKey(
      "Vote111111111111111111111111111111111111111",
    );
    mockWalletState = {
      publicKey: walletPk,
      connected: true,
      connecting: false,
      signTransaction: vi.fn(),
      sendTransaction: vi.fn(),
    };

    const gradUnowned = makeSpot({
      address: "MintGradUnowned1111111111111111111111111111",
      symbol: "UNOWN",
      name: "Unowned Grad",
      dexId: "raydium",
      primaryPoolAddress: "PoolUnown1111111111111111111111111111111111",
      graduated: true,
      liquidityUsd: 40_000,
    });
    const gradOwned = makeSpot({
      address: "MintGradOwned222222222222222222222222222222",
      symbol: "OWNED",
      name: "Owned Grad",
      dexId: "pumpswap",
      primaryPoolAddress: "PoolOwned2222222222222222222222222222222222",
      graduated: true,
      liquidityUsd: 35_000,
    });
    const bondingToken = makeSpot({
      address: "MintBonding33333333333333333333333333333333",
      symbol: "CURVE",
      name: "Bonding Token",
      dexId: "pump-fun",
      graduated: false,
      bondingCurve: {
        program: "pump-fun",
        progressPct: 55,
        virtualSolReserves: "45",
        virtualTokenReserves: "500000",
        realSolReserves: null,
        realTokenReserves: null,
        graduated: false,
        pumpSwapPoolAddress: null,
        updatedAt: Date.now(),
      },
    });

    mockConnection = {
      getBalance: vi.fn(async () => 2_000_000_000), // 2 SOL
      getParsedTokenAccountsByOwner: vi.fn(async (_pk, filter) => {
        const pid = (filter as { programId?: PublicKey })?.programId?.toBase58();
        if (pid === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA") {
          return {
            value: [
              {
                account: {
                  data: {
                    parsed: {
                      info: {
                        mint: gradOwned.address,
                        tokenAmount: { uiAmount: 1500 },
                      },
                    },
                  },
                },
              },
            ],
          };
        }
        return { value: [] };
      }),
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/markets/discover")) {
          return {
            ok: true,
            json: async () => ({
              spotAssets: [gradUnowned, gradOwned, bondingToken],
              providerStatus: { solana: { status: "live", reason: null } },
              fetchedAt: Date.now(),
            }),
          };
        }
        if (url.startsWith("/api/markets/catalog")) {
          return { ok: true, json: async () => ({ items: [], records: [] }) };
        }
        if (url.startsWith("/api/trade/status")) {
          return {
            ok: true,
            json: async () => ({
              enabled: true,
              network: "solana",
              feeBps: 100,
              feeConfigured: true,
              reason: null,
            }),
          };
        }
        return { ok: true, json: async () => ({}) };
      }),
    );

    renderMobileTrenches();

    const tablist = await screen.findByRole("tablist", {
      name: "Mobile Trenches categories",
    });
    fireEvent.click(within(tablist).getByRole("tab", { name: /^Graduated/i }));

    await waitFor(() => {
      const ownedCard = screen.getByTestId("trenches-card-OWNED");
      const dumpBtn = within(ownedCard).getByRole("button", {
        name: "DUMP OWNED",
      });
      expect(dumpBtn).toBeEnabled();
    });

    const unownedCard = screen.getByTestId("trenches-card-UNOWN");
    const snipeBtn = within(unownedCard).getByRole("button", {
      name: "SNIPE UNOWN",
    });
    expect(snipeBtn).toBeEnabled();

    // Unsupported bonding-curve token remains disabled
    fireEvent.click(within(tablist).getByRole("tab", { name: /^Bonding/i }));
    const curveCard = screen.getByTestId("trenches-card-CURVE");
    expect(
      within(curveCard).getByRole("button", { name: "SNIPE CURVE" }),
    ).toBeDisabled();
  });

  it("displays fresh Updated and Stale indicators on mobile graduated cards and prefers newer catalog metrics", async () => {
    const nowMs = Date.parse("2026-12-14T12:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(nowMs);

    try {
      const staleDiscover = makeSpot({
        address: "MintMobFresh111111111111111111111111111111",
        symbol: "MFRESH",
        name: "Mobile Fresh",
        dexId: "pumpswap",
        primaryPoolAddress: "PoolMobFresh111111111111111111111111111111",
        graduated: true,
        priceUsd: 0.01,
        marketCapUsd: null,
        liquidityUsd: 25_000,
        updatedAt: nowMs - 30 * 60_000,
      });

      const freshCatalog = makeSpot({
        address: "MintMobFresh111111111111111111111111111111",
        symbol: "MFRESH",
        name: "Mobile Fresh",
        dexId: "pumpswap",
        primaryPoolAddress: "PoolMobFresh111111111111111111111111111111",
        graduated: true,
        priceUsd: 0.02,
        marketCapUsd: null,
        liquidityUsd: 25_000,
        updatedAt: nowMs - 30_000, // 30s -> fresh
      });

      const staleCatalog = makeSpot({
        address: "MintMobStale222222222222222222222222222222",
        symbol: "MSTALE",
        name: "Mobile Stale",
        dexId: "raydium",
        primaryPoolAddress: "PoolMobStale222222222222222222222222222222",
        graduated: true,
        priceUsd: 0.05,
        marketCapUsd: null,
        liquidityUsd: 15_000,
        updatedAt: nowMs - 20 * 60_000, // 20m -> stale
      });

      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.startsWith("/api/markets/discover")) {
            return {
              ok: true,
              json: async () => ({
                ecosystem: "solana",
                spotAssets: [staleDiscover],
                providerStatus: { solana: { status: "live", reason: null } },
                fetchedAt: nowMs,
              }),
            };
          }
          if (url.startsWith("/api/markets/catalog") && url.includes("graduated=true")) {
            return {
              ok: true,
              json: async () => ({
                items: [freshCatalog, staleCatalog],
                records: [],
              }),
            };
          }
          return { ok: true, json: async () => ({ items: [], records: [] }) };
        }),
      );

      renderMobileTrenches();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      const tablist = screen.getByRole("tablist", {
        name: "Mobile Trenches categories",
      });
      fireEvent.click(within(tablist).getByRole("tab", { name: /^Graduated/i }));

      expect(screen.getByTestId("mobile-trenches-updated-MFRESH")).toHaveTextContent(
        "Updated 30s",
      );
      expect(screen.getByTestId("mobile-trenches-updated-MSTALE")).toHaveTextContent(
        "Stale · 20m",
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
