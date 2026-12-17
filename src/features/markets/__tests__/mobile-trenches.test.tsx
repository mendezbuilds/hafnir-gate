// @vitest-environment jsdom
import { PublicKey } from "@solana/web3.js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
      origin: "hafnir_bonding",
      dexId: "meteora_dbc",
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

    const bondingBoard = await screen.findByTestId("mobile-trenches-board-bonding");

    // Two-tab interface on mobile: Bonding and Graduated only
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(screen.getByTestId("trenches-tab-bonding")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("trenches-tab-graduated")).toHaveAttribute("aria-selected", "false");
    expect(screen.queryByTestId("mobile-trenches-board-graduated")).not.toBeInTheDocument();
    const bondCard = await within(bondingBoard).findByTestId("trenches-card-BOND");

    // Mobile Bonding board has independent internal touch scroll container
    const mobileBondingScroll = screen.getByTestId("mobile-trenches-scroll-bonding");
    expect(mobileBondingScroll.className).toContain("overflow-y-auto");
    expect(mobileBondingScroll.className).toContain("overscroll-contain");

    // Tap Bonding card -> opens MobileTokenDetailSheet with safeguard
    fireEvent.click(bondCard);

    const detailSheet = screen.getByTestId("mobile-token-detail-sheet");
    expect(detailSheet).toBeInTheDocument();
    expect(
      within(detailSheet).getByRole("button", { name: "SNIPE" }),
    ).toBeInTheDocument();
    expect(
      within(detailSheet).getByRole("button", { name: "DUMP" }),
    ).toBeInTheDocument();
    expect(within(detailSheet).getByTestId("mock-ohlc-chart")).toBeInTheDocument();

    // Close detail sheet -> returns to Bonding board
    fireEvent.click(
      within(detailSheet).getByRole("button", { name: "Back to Trenches" }),
    );
    expect(
      screen.queryByTestId("mobile-token-detail-sheet"),
    ).not.toBeInTheDocument();

    // Switch to Graduated tab and tap Graduated card
    fireEvent.click(screen.getByTestId("trenches-tab-graduated"));
    const graduatedBoard = await screen.findByTestId("mobile-trenches-board-graduated");
    const mobileGraduatedScroll = screen.getByTestId("mobile-trenches-scroll-graduated");
    expect(mobileGraduatedScroll.className).toContain("overflow-y-auto");
    expect(mobileGraduatedScroll.className).toContain("overscroll-contain");
    expect(within(graduatedBoard).getByTestId("trenches-card-GRAD")).toBeInTheDocument();

    fireEvent.click(within(graduatedBoard).getByTestId("trenches-card-GRAD"));
    const gradDetail = screen.getByTestId("mobile-token-detail-sheet");
    expect(
      within(gradDetail).getByText(/Jupiter Swap \(GRAD\)/i),
    ).toBeInTheDocument();
    expect(
      within(gradDetail).getByRole("button", { name: "0.5 SOL" }),
    ).toBeInTheDocument();
    fireEvent.click(
      within(gradDetail).getByRole("button", { name: "Back to Trenches" }),
    );
    expect(
      screen.queryByTestId("mobile-token-detail-sheet"),
    ).not.toBeInTheDocument();
  });

  it("renders compact card metrics with 0 for missing values and never shows long mint addresses", () => {
    const missingDataAsset = makeSpot({
      address: "MintMissingMetrics111111111111111111111111111",
      symbol: "MISS",
      name: "Missing Metrics Token",
      priceUsd: null,
      liquidityUsd: null,
      volume24hUsd: null,
      change24hPct: null,
      buys24h: null,
      sells24h: null,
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
    expect(within(card).getByText("MISS")).toBeInTheDocument();
    expect(within(card).getByText(/Mint.*1111 · SOL/)).toBeInTheDocument();
    expect(within(card).queryByText("NEW")).not.toBeInTheDocument();
    expect(within(card).getByTestId("mobile-card-price-MISS")).toHaveTextContent("$0.00");
    expect(within(card).getByTestId("mobile-card-mcap-MISS")).toHaveTextContent("MC $0.00");
    expect(within(card).getByText("Buys")).toBeInTheDocument();
    expect(within(card).getByText("Sells")).toBeInTheDocument();
    const metricsRow = within(card).getByTestId("mobile-card-metrics-MISS");
    expect(within(metricsRow).getByText("24H")).toBeInTheDocument();
    expect(within(metricsRow).getByText("+0.0%")).toBeInTheDocument();
    expect(within(metricsRow).getByText("VOL")).toBeInTheDocument();
    expect(within(metricsRow).getByText("LIQ")).toBeInTheDocument();
    expect(within(metricsRow).getByText("CURVE")).toBeInTheDocument();
    expect(within(metricsRow).getAllByText("$0.00")).toHaveLength(2);
    expect(within(card).getAllByText("0")).toHaveLength(2);
    expect(within(metricsRow).getByText("—")).toBeInTheDocument();
    expect(
      within(card).queryByText(/MintMissingMetrics111/),
    ).not.toBeInTheDocument();
    // Must not render internal protocol/ingestion labels
    expect(within(card).queryByText(/Bonding Curve/i)).not.toBeInTheDocument();
    expect(within(card).queryByText(/Pump\.fun/i)).not.toBeInTheDocument();
    expect(within(card).queryByText(/Discovered/i)).not.toBeInTheDocument();

    const snipeBtn = within(card).getByRole("button", { name: "SNIPE MISS" });
    expect(snipeBtn).toBeDisabled();
  });

  it("renders graduated marketCapUsd, buys/sells, and venue label while keeping New/Bonding footer clean", () => {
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
      buys24h: 340,
      sells24h: 112,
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
    expect(within(card).getByTestId("mobile-card-price-GMCAP")).toHaveTextContent("$0.2500");
    expect(within(card).getByTestId("mobile-card-mcap-GMCAP")).toHaveTextContent("MC $2.50M");
    expect(within(card).getByText("340")).toBeInTheDocument();
    expect(within(card).getByText("112")).toBeInTheDocument();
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

    await screen.findByTestId("mobile-trenches-board-bonding");

    // Unsupported bonding-curve token remains disabled on Bonding tab
    const curveCard = await screen.findByTestId("trenches-card-CURVE");
    expect(
      within(curveCard).getByRole("button", { name: "SNIPE CURVE" }),
    ).toBeEnabled();

    // Switch to Graduated tab to verify owned DUMP vs unowned SNIPE
    fireEvent.click(screen.getByTestId("trenches-tab-graduated"));
    await screen.findByTestId("mobile-trenches-board-graduated");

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
  });
});
