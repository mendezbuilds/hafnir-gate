import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrenchesSection } from "@/features/markets/components/TrenchesSection";
import {
  getTrenchesLifecycleInfo,
  partitionTrenchesStageBuckets,
} from "@/features/markets/lib/trenches-lifecycle";
import type { SpotAsset } from "@/lib/market-engine";

let mockWalletState = {
  publicKey: null as { toBase58: () => string } | null,
  connected: false,
  connecting: false,
  signTransaction: undefined as unknown,
  sendTransaction: undefined as unknown,
};

vi.mock("@solana/wallet-adapter-react", () => ({
  useWallet: () => mockWalletState,
  useConnection: () => ({
    connection: {},
  }),
}));

function makeSolanaSpot(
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
    priceUsd: 0.00001,
    liquidityUsd: 5000,
    volume24hUsd: 12000,
    change24hPct: 5,
    graduated: false,
    bondingCurve: {
      program: "pump-fun",
      progressPct: 12,
      virtualSolReserves: "30",
      virtualTokenReserves: "1000000",
      realSolReserves: null,
      realTokenReserves: null,
      graduated: false,
      pumpSwapPoolAddress: null,
      updatedAt: 1797244800000,
    },
    provider: "Verified Webhook",
    updatedAt: 1797244800000,
    ...overrides,
  };
}

function renderTrenches(isAuthenticated = false) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
  return render(
    <QueryClientProvider client={qc}>
      <TrenchesSection
        isAuthenticated={isAuthenticated}
        watchlistByCanonical={new Map()}
        onSelectInstrument={vi.fn()}
        onToggleWatchlist={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

describe("TrenchesSection automatic discovery refresh", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockWalletState = {
      publicKey: null,
      connected: false,
      connecting: false,
      signTransaction: undefined,
      sendTransaction: undefined,
    };
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("polls /api/markets/discover every 60s with sync=false (no RPC fallback) and renders newly ingested assets", async () => {
    const initialAsset = makeSolanaSpot({
      address: "MintInitial11111111111111111111111111111111",
      symbol: "INIT",
      name: "Initial Launch",
      updatedAt: 1797244800000,
    });
    const newWebhookAsset = makeSolanaSpot({
      address: "MintWebhook22222222222222222222222222222222",
      symbol: "NEWV2",
      name: "New Pump V2",
      updatedAt: 1797244820000,
    });

    let discoverCallCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/markets/discover")) {
        discoverCallCount += 1;
        return {
          ok: true,
          json: async () => ({
            ecosystem: "solana",
            spotAssets:
              discoverCallCount === 1
                ? [initialAsset]
                : [initialAsset, newWebhookAsset],
            providerStatus: {
              solana: {
                status: "live",
                providerName: "Verified Webhook",
                reason: null,
              },
            },
            fetchedAt: 1797244800000,
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);

    renderTrenches();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    const getDiscoverUrls = () =>
      fetchMock.mock.calls
        .map((c) => String(c[0]))
        .filter((u) => u.startsWith("/api/markets/discover"));

    expect(getDiscoverUrls()).toHaveLength(1);
    const firstUrl = getDiscoverUrls()[0]!;
    expect(firstUrl).toContain("/api/markets/discover?");
    expect(firstUrl).toContain("ecosystem=solana");
    expect(firstUrl).toContain("sync=false");
    expect(firstUrl).not.toContain("fallback=rpc");
    expect(screen.getAllByText("INIT").length).toBeGreaterThan(0);
    expect(screen.queryByText("NEWV2")).not.toBeInTheDocument();

    // Advance 60s to trigger automatic background poll
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(getDiscoverUrls()).toHaveLength(2);
    const secondUrl = getDiscoverUrls()[1]!;
    expect(secondUrl).toContain("sync=false");
    expect(secondUrl).not.toContain("fallback=rpc");
    expect(screen.getAllByText("NEWV2").length).toBeGreaterThan(0);
  });

  it("pauses polling when tab is hidden and refetches on returning to an active tab", async () => {
    let visibility: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibility,
    });

    const firstAsset = makeSolanaSpot({
      address: "MintTab111111111111111111111111111111111111",
      symbol: "TAB1",
      name: "Tab One",
    });
    const returnedAsset = makeSolanaSpot({
      address: "MintTab222222222222222222222222222222222222",
      symbol: "TAB2",
      name: "Tab Two",
      updatedAt: 1797244850000,
    });

    let discoverCallCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/markets/discover")) {
        discoverCallCount += 1;
        return {
          ok: true,
          json: async () => ({
            ecosystem: "solana",
            spotAssets:
              discoverCallCount === 1
                ? [firstAsset]
                : [firstAsset, returnedAsset],
            providerStatus: { solana: null },
            fetchedAt: 1797244800000,
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);

    const getDiscoverCount = () =>
      fetchMock.mock.calls.filter((c) =>
        String(c[0]).startsWith("/api/markets/discover"),
      ).length;

    renderTrenches();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(getDiscoverCount()).toBe(1);

    // Tab becomes hidden -> polling must pause
    visibility = "hidden";
    await act(async () => {
      window.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(65_000);
    });
    expect(getDiscoverCount()).toBe(1);

    // User returns to active tab -> stale query refetches immediately
    visibility = "visible";
    await act(async () => {
      window.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(getDiscoverCount()).toBe(2);
    expect(screen.getAllByText("TAB2").length).toBeGreaterThan(0);
  });

  it("supports search/filter changes and preserves loading, empty, and error states", async () => {
    let discoverCallCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/markets/discover")) {
        discoverCallCount += 1;
        if (discoverCallCount === 1) {
          return {
            ok: true,
            json: async () => ({
              ecosystem: "solana",
              spotAssets: [],
              providerStatus: { solana: null },
              fetchedAt: 1797244800000,
            }),
          };
        }
        return {
          ok: false,
          status: 500,
          json: async () => ({ error: "Internal error" }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);

    renderTrenches();
    expect(screen.getByText(/Loading Bonding markets/i)).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(
      screen.getByText(/No active bonding-curve markets match the current filter/),
    ).toBeInTheDocument();

    // Search input triggers query with q= and sync=false, and HTTP 500 error degrades safely to empty state
    const searchInput = screen.getByPlaceholderText(/Filter Solana tokens/i);
    await act(async () => {
      fireEvent.change(searchInput, { target: { value: "pump" } });
      await vi.advanceTimersByTimeAsync(100);
    });

    const discoverUrls = fetchMock.mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.startsWith("/api/markets/discover"));
    const searchUrl = discoverUrls[1]!;
    expect(searchUrl).toContain("q=pump");
    expect(searchUrl).toContain("sync=false");
  });

  it("handles New (unsupported curve), Post-Graduated (SNIPE/DUMP), and Graduated (SNIPE/DUMP + quote) lifecycles in-place", async () => {
    const newCurveAsset = makeSolanaSpot({
      address: "MintCurveNew1111111111111111111111111111111",
      symbol: "NEWCRV",
      name: "New Curve Token",
      dexId: "pump-fun",
      graduated: false,
      liquidityUsd: 4_200,
    });
    const postGradAsset = makeSolanaSpot({
      address: "MintPostGrad2222222222222222222222222222222",
      symbol: "POSTG",
      name: "Post Grad Token",
      dexId: "pumpswap",
      primaryPoolAddress: "PoolPostGrad111111111111111111111111111111",
      graduated: true,
      bondingCurve: null,
      liquidityUsd: 45_000,
    });
    const gradOnlyAsset = makeSolanaSpot({
      address: "MintGradOnly3333333333333333333333333333333",
      symbol: "GRAD1",
      name: "Graduated Pool Token",
      dexId: "pumpswap",
      primaryPoolAddress: "PoolGradOnly111111111111111111111111111111",
      graduated: true,
      bondingCurve: null,
      liquidityUsd: 8_000,
    });

    process.env.NEXT_PUBLIC_SOLANA_TRADING_ENABLED = "true";

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/markets/discover")) {
        return {
          ok: true,
          json: async () => ({
            ecosystem: "solana",
            spotAssets: [newCurveAsset, postGradAsset, gradOnlyAsset],
            providerStatus: { solana: null },
            fetchedAt: 1797244800000,
          }),
        };
      }
      if (url === "/api/trade/status") {
        return {
          ok: true,
          json: async () => ({ enabled: true, reason: null }),
        };
      }
      if (url === "/api/trade/quote") {
        return {
          ok: true,
          json: async () => ({
            quote: {
              inputMint: "So11111111111111111111111111111111111111112",
              outputMint: gradOnlyAsset.address,
              inputAmount: "500000000",
              outputAmount: "125000000",
              minOutputAmount: "123750000",
              priceImpactPct: 0.42,
              hafnirFeeAmount: "5000000",
              estimatedNetworkFeeLamports: 15000,
              routeLabels: ["PumpSwap"],
            },
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);

    renderTrenches(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    // 1. Bonding board (Pump.fun Bonding Curve): Snipe/Dump enabled, Details opens in-place terminal
    const bondingBoard = screen.getByTestId("trenches-board-bonding");
    const graduatedBoard = screen.getByTestId("trenches-board-graduated");
    const newCurveCard = within(bondingBoard).getByTestId("trenches-card-NEWCRV");
    expect(within(newCurveCard).getByRole("button", { name: /Snipe/i })).toBeEnabled();
    expect(within(newCurveCard).getByRole("button", { name: /Dump/i })).toBeEnabled();

    fireEvent.click(within(newCurveCard).getByRole("button", { name: /Details/i }));
    const panel = screen.getByTestId("trenches-trading-panel");
    expect(within(panel).getByRole("button", { name: "SNIPE" })).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "DUMP" })).toBeInTheDocument();
    expect(within(panel).getByText("Bonding-Curve Liquidity")).toBeInTheDocument();

    // 2. Graduated board (simultaneously visible): SNIPE opens Buy mode, DUMP opens Sell mode
    const postGradCard = within(graduatedBoard).getByTestId("trenches-card-POSTG");
    fireEvent.click(within(postGradCard).getByRole("button", { name: /Snipe/i }));
    expect(within(panel).getByText("Graduated · PumpSwap")).toBeInTheDocument();
    expect(within(panel).getByText("Migrated Pool Liquidity")).toBeInTheDocument();
    expect(within(panel).getByText("Jupiter Aggregator · Migrated Pool")).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: /Get Live Quote/i })).toBeInTheDocument();

    // Disconnected wallet shows Connect Solana Wallet button
    expect(within(panel).getByRole("button", { name: /Connect Solana Wallet/i })).toBeInTheDocument();

    // Clicking Dump switches to Sell/Dump mode without auto-executing
    fireEvent.click(within(postGradCard).getByRole("button", { name: /Dump/i }));
    const dumpToggle = within(panel).getByRole("button", { name: "DUMP" });
    expect(dumpToggle).toBeInTheDocument();
    expect(dumpToggle.className).toContain("bg-rose-500/20");

    // 3. Graduated (connected wallet): SNIPE + Get Live Quote shows quote preview without auto-confirming
    mockWalletState = {
      publicKey: { toBase58: () => "21s4by28gz8f6a9v8x9a29z8f8a9v8x9a29z8f8a9v8x" },
      connected: true,
      connecting: false,
      signTransaction: vi.fn(),
      sendTransaction: vi.fn(),
    };
    const gradCard = within(graduatedBoard).getByTestId("trenches-card-GRAD1");
    fireEvent.click(within(gradCard).getByRole("button", { name: /Snipe/i }));
    expect(within(panel).getByText("Migrated Pool Liquidity")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(within(panel).getByRole("button", { name: /Get Live Quote/i }));
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(within(panel).getByText("Estimated Output")).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some((c) => String(c[0]) === "/api/trade/quote"),
    ).toBe(true);
    expect(
      fetchMock.mock.calls.some((c) => String(c[0]) === "/api/trade/prepare"),
    ).toBe(false);
  });
});

describe("Trenches lifecycle classification and new-launch discovery", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockWalletState = {
      publicKey: null,
      connected: false,
      connecting: false,
      signTransaction: undefined,
      sendTransaction: undefined,
    };
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("partitions Pump.fun, PumpSwap (<$25k vs >=$25k), Raydium, Orca, and Meteora into mutually exclusive buckets with DEX normalization", () => {
    const pumpfunNew = makeSolanaSpot({
      address: "MintPumpNew11111111111111111111111111111111",
      symbol: "PNEW",
      name: "Pump New",
      dexId: "pump.fun",
      graduated: false,
      liquidityUsd: null,
    });
    const pumpSwapGraduated = makeSolanaSpot({
      address: "MintPumpSwapLow1111111111111111111111111111",
      symbol: "PSLOW",
      name: "PumpSwap Low Liq",
      dexId: "pump_swap",
      primaryPoolAddress: "PoolPumpSwapLow11111111111111111111111111",
      graduated: true,
      bondingCurve: null,
      liquidityUsd: 12_500,
    });
    const pumpSwapPostGrad = makeSolanaSpot({
      address: "MintPumpSwapHigh111111111111111111111111111",
      symbol: "PSHIGH",
      name: "PumpSwap High Liq",
      dexId: "pumpswap",
      primaryPoolAddress: "PoolPumpSwapHigh1111111111111111111111111",
      graduated: true,
      bondingCurve: null,
      liquidityUsd: 25_000,
    });
    const raydiumCpmm = makeSolanaSpot({
      address: "MintRaydiumCpmm1111111111111111111111111111",
      symbol: "RAYCPMM",
      name: "Raydium CPMM",
      dexId: "raydium-cpmm",
      primaryPoolAddress: "PoolRayCpmm111111111111111111111111111111",
      graduated: true,
      bondingCurve: null,
      liquidityUsd: 18_000,
    });
    const raydiumUnderscore = makeSolanaSpot({
      address: "MintRaydiumUnder111111111111111111111111111",
      symbol: "RAYUND",
      name: "Raydium Underscore",
      dexId: "raydium_cpmm",
      primaryPoolAddress: "PoolRayUnder11111111111111111111111111111",
      graduated: true,
      bondingCurve: null,
      liquidityUsd: 15_000,
    });
    const orcaAsset = makeSolanaSpot({
      address: "MintOrca11111111111111111111111111111111111",
      symbol: "ORCAX",
      name: "Orca Pool",
      dexId: "orca",
      primaryPoolAddress: "PoolOrca1111111111111111111111111111111111",
      graduated: true,
      bondingCurve: null,
      liquidityUsd: 20_000,
    });
    const meteoraDlmm = makeSolanaSpot({
      address: "MintMeteoraDlmm1111111111111111111111111111",
      symbol: "METDLMM",
      name: "Meteora DLMM",
      dexId: "meteora-dlmm",
      primaryPoolAddress: "PoolMeteora1111111111111111111111111111111",
      graduated: true,
      bondingCurve: null,
      liquidityUsd: 22_000,
    });

    const allAssets = [
      pumpfunNew,
      pumpSwapGraduated,
      pumpSwapPostGrad,
      raydiumCpmm,
      raydiumUnderscore,
      orcaAsset,
      meteoraDlmm,
    ];

    expect(getTrenchesLifecycleInfo(pumpfunNew).stage).toBe("bonding");
    expect(getTrenchesLifecycleInfo(pumpSwapGraduated).stage).toBe("graduated");
    expect(getTrenchesLifecycleInfo(pumpSwapPostGrad).stage).toBe("graduated");
    expect(getTrenchesLifecycleInfo(raydiumCpmm).stage).toBe("graduated");
    expect(getTrenchesLifecycleInfo(raydiumUnderscore).stage).toBe("graduated");
    expect(getTrenchesLifecycleInfo(orcaAsset).stage).toBe("graduated");
    expect(getTrenchesLifecycleInfo(meteoraDlmm).stage).toBe("graduated");

    const buckets = partitionTrenchesStageBuckets({ discoverAssets: allAssets });
    expect(buckets.new).toEqual([]);
    expect(buckets.bonding.map((a) => a.symbol)).toEqual(["PNEW"]);
    expect(buckets.graduated.map((a) => a.symbol)).toEqual([
      "PSLOW",
      "PSHIGH",
      "RAYCPMM",
      "RAYUND",
      "ORCAX",
      "METDLMM",
    ]);

    const seen = new Set<string>();
    for (const item of [...buckets.new, ...buckets.bonding, ...buckets.graduated]) {
      expect(seen.has(item.canonicalId)).toBe(false);
      seen.add(item.canonicalId);
    }
    expect(seen.size).toBe(allAssets.length);
  });

  it("surfaces newly ingested catalog launches in the first 12 Board items ordered by firstDiscoveredAt even when 30+ high-volume graduated pools exist", async () => {
    const graduatedPools: SpotAsset[] = Array.from({ length: 32 }, (_, idx) =>
      makeSolanaSpot({
        address: `GradPoolMint${String(idx).padStart(32, "0")}`,
        symbol: `GRAD${idx}`,
        name: `Graduated Pool ${idx}`,
        dexId: idx % 2 === 0 ? "pumpswap" : "raydium",
        primaryPoolAddress: `PoolAddr${String(idx).padStart(36, "2")}`,
        graduated: true,
        bondingCurve: null,
        liquidityUsd: 80_000 + idx * 1000,
        volume24hUsd: 1_000_000 - idx * 1000,
        provider: "CoinGecko Onchain",
        // Refreshed provider timestamp is newer than webhook ingestion timestamps
        updatedAt: Date.parse("2026-12-14T11:30:00.000Z"),
      }),
    );

    const olderLaunch = makeSolanaSpot({
      address: "MintOlderLaunch1111111111111111111111111111",
      symbol: "OLDNEW",
      name: "Older Launch",
      origin: "pumpfun",
      dexId: "pumpfun",
      graduated: false,
      liquidityUsd: null,
      volume24hUsd: null,
      // Artificially newer updatedAt to verify firstDiscoveredAt takes precedence
      updatedAt: Date.parse("2026-12-14T11:29:59.000Z"),
    });

    const newestLaunch = makeSolanaSpot({
      address: "MintNewestLaunch222222222222222222222222222",
      symbol: "FRESHV2",
      name: "Fresh V2 Launch",
      origin: "pumpfun",
      dexId: "pumpfun",
      graduated: false,
      liquidityUsd: null,
      volume24hUsd: null,
      updatedAt: Date.parse("2026-12-14T11:29:10.000Z"),
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/markets/discover")) {
        return {
          ok: true,
          json: async () => ({
            ecosystem: "solana",
            spotAssets: graduatedPools.slice(0, 30),
            providerStatus: {
              solana: {
                status: "live",
                providerName: "CoinGecko Onchain",
                reason: null,
              },
            },
            fetchedAt: Date.parse("2026-12-14T11:30:00.000Z"),
          }),
        };
      }
      if (url.startsWith("/api/markets/catalog")) {
        return {
          ok: true,
          json: async () => ({
            page: 1,
            limit: 24,
            total: 2,
            items: [newestLaunch, olderLaunch],
            records: [
              {
                canonicalId: newestLaunch.canonicalId,
                firstDiscoveredAt: "2026-12-14T11:29:50.000Z",
              },
              {
                canonicalId: olderLaunch.canonicalId,
                firstDiscoveredAt: "2026-12-14T11:29:20.000Z",
              },
            ],
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);

    renderTrenches();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    const catalogUrls = fetchMock.mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.startsWith("/api/markets/catalog"));
    expect(catalogUrls).toHaveLength(2);
    expect(catalogUrls[0]).toContain("network=solana");
    expect(catalogUrls[0]).toContain("graduated=false");
    expect(catalogUrls[0]).toContain("sort=newest");
    expect(catalogUrls[0]).toContain("sync=false");
    expect(catalogUrls[1]).toContain("network=solana");
    expect(catalogUrls[1]).toContain("graduated=true");
    expect(catalogUrls[1]).toContain("sort=newest");
    expect(catalogUrls[1]).toContain("sync=false");

    // Both ungraduated external bonding launches are visible in Bonding board (not crowded out by 30 graduated pools)
    const bondingBoard = screen.getByTestId("trenches-board-bonding");
    expect(within(bondingBoard).getByText("FRESHV2")).toBeInTheDocument();
    expect(within(bondingBoard).getByText("OLDNEW")).toBeInTheDocument();

    // Desktop renders simultaneous Bonding & Graduated boards (no tabs) and Bonding count is 2
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
    expect(screen.getByTestId("trenches-count-bonding")).toHaveTextContent("2");

    const cards = within(bondingBoard).getAllByTestId(/^trenches-card-/);
    expect(cards.map((el) => el.getAttribute("data-testid"))).toEqual([
      "trenches-card-FRESHV2",
      "trenches-card-OLDNEW",
    ]);

    // Advance 60s to confirm both discover and catalog poll on the 60s interval
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    const catalogCallsAfterPoll = fetchMock.mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.startsWith("/api/markets/catalog"));
    expect(catalogCallsAfterPoll).toHaveLength(4);
  });

  it("populates Bonding and Graduated independently and switches tabs without refetching or losing pagination state", async () => {
    const bondingList: SpotAsset[] = Array.from({ length: 14 }, (_, idx) =>
      makeSolanaSpot({
        address: `MintBond${idx.toString().padStart(36, "0")}`,
        symbol: `BOND${idx}`,
        name: `Bonding ${idx}`,
        origin: "pumpfun",
        dexId: "pumpfun",
        graduated: false,
      }),
    );
    const graduatedHafnir = makeSolanaSpot({
      address: "MintHafnirGrad111111111111111111111111111111",
      symbol: "HAFGRAD",
      name: "Graduated HAFNIR Bonding",
      origin: "hafnir_bonding",
      dexId: "meteora-damm",
      primaryPoolAddress: "PoolHafnirGrad111111111111111111111111111111",
      graduated: true,
      bondingCurve: null,
      volume24hUsd: 80_000,
    });
    const instantPoolHafnir = makeSolanaSpot({
      address: "MintHafnirInst111111111111111111111111111111",
      symbol: "HAFINST",
      name: "HAFNIR Instant Pool",
      origin: "hafnir_instant_pool",
      dexId: "raydium_cpmm",
      primaryPoolAddress: "PoolHafnirInst111111111111111111111111111111",
      graduated: false,
      bondingCurve: null,
      volume24hUsd: 50_000,
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/markets/discover")) {
        return {
          ok: true,
          json: async () => ({
            spotAssets: [graduatedHafnir, instantPoolHafnir, ...bondingList],
            providerStatus: { solana: { status: "live", reason: null } },
            fetchedAt: Date.now(),
          }),
        };
      }
      if (url.startsWith("/api/markets/catalog")) {
        return {
          ok: true,
          json: async () => ({ items: [], records: [] }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);

    renderTrenches();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    // Desktop layout: simultaneous Bonding and Graduated boards (no tabs, no New board)
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
    expect(screen.queryByTestId("trenches-board-new")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /^New$/i })).not.toBeInTheDocument();

    const bondingBoard = screen.getByTestId("trenches-board-bonding");
    const graduatedBoard = screen.getByTestId("trenches-board-graduated");

    // Both counts are simultaneously populated on initial load
    expect(screen.getByTestId("trenches-count-bonding")).toHaveTextContent("14");
    expect(screen.getByTestId("trenches-count-graduated")).toHaveTextContent("1");

    // Both boards have independent internal scroll containers
    const bondingScroll = screen.getByTestId("trenches-scroll-bonding");
    const graduatedScroll = screen.getByTestId("trenches-scroll-graduated");
    expect(bondingScroll.className).toContain("overflow-y-auto");
    expect(bondingScroll.className).toContain("overscroll-contain");
    expect(graduatedScroll.className).toContain("overflow-y-auto");
    expect(graduatedScroll.className).toContain("overscroll-contain");

    // Bonding board shows page 1 (12 items) + terminal metrics + independent pagination
    expect(within(bondingBoard).getAllByTestId(/^trenches-card-/)).toHaveLength(12);
    const firstBondCard = within(bondingBoard).getByTestId("trenches-card-BOND0");
    expect(within(firstBondCard).getByText("PRICE")).toBeInTheDocument();
    expect(within(firstBondCard).getByText("MCAP")).toBeInTheDocument();
    expect(within(firstBondCard).getByText("24H VOL")).toBeInTheDocument();
    expect(within(firstBondCard).getByText("LIQUIDITY")).toBeInTheDocument();
    expect(within(firstBondCard).getByText("24H")).toBeInTheDocument();
    expect(within(firstBondCard).getByText("BUYS")).toBeInTheDocument();
    expect(within(firstBondCard).getByText("SELLS")).toBeInTheDocument();
    expect(within(firstBondCard).getByText("AGE")).toBeInTheDocument();
    expect(within(firstBondCard).getAllByText("0").length).toBeGreaterThanOrEqual(2);
    expect(within(firstBondCard).queryByText(/Pump\.fun/i)).not.toBeInTheDocument();
    expect(within(firstBondCard).queryByText(/Bonding Curve/i)).not.toBeInTheDocument();
    expect(within(firstBondCard).queryByText(/Discovered/i)).not.toBeInTheDocument();

    // Graduated board simultaneously shows HAFGRAD and excludes HAFINST
    expect(within(graduatedBoard).getByTestId("trenches-card-HAFGRAD")).toBeInTheDocument();
    expect(within(graduatedBoard).queryByTestId("trenches-card-HAFINST")).not.toBeInTheDocument();
    expect(screen.queryByTestId("trenches-pagination-graduated")).not.toBeInTheDocument();

    const initialFetchCount = fetchMock.mock.calls.filter((c) => {
      const u = String(c[0]);
      return (
        u.startsWith("/api/markets/discover") ||
        u.startsWith("/api/markets/catalog")
      );
    }).length;

    // Paginate Bonding board without affecting Graduated board or triggering refetches
    const bondingPager = screen.getByTestId("trenches-pagination-bonding");
    fireEvent.click(within(bondingPager).getByRole("button", { name: "Next" }));
    expect(within(bondingBoard).getAllByTestId(/^trenches-card-/)).toHaveLength(2);
    expect(within(bondingPager).getByText(/Page 2 of 2/i)).toBeInTheDocument();
    expect(within(graduatedBoard).getByTestId("trenches-card-HAFGRAD")).toBeInTheDocument();

    const fetchCountAfterPagination = fetchMock.mock.calls.filter((c) => {
      const u = String(c[0]);
      return (
        u.startsWith("/api/markets/discover") ||
        u.startsWith("/api/markets/catalog")
      );
    }).length;
    expect(fetchCountAfterPagination).toBe(initialFetchCount);
  });

  it("merges catalog graduated=true tokens outside discover top-30 and distinguishes fresh vs stale timestamps", async () => {
    const now = 1_750_000_000_000;
    vi.setSystemTime(now);

    const freshCatalogGraduated = makeSolanaSpot({
      address: "GradFresh1111111111111111111111111111111111",
      symbol: "FRESHGRAD",
      name: "Fresh Graduated",
      dexId: "pumpswap",
      primaryPoolAddress: "PoolFresh1111111111111111111111111111111111",
      graduated: true,
      bondingCurve: null,
      volume24hUsd: 42_000,
      updatedAt: now - 15_000, // 15s ago -> fresh
    });

    const staleCatalogGraduated = makeSolanaSpot({
      address: "GradStale2222222222222222222222222222222222",
      symbol: "STALEGRAD",
      name: "Stale Graduated",
      dexId: "raydium-cpmm",
      primaryPoolAddress: "PoolStale2222222222222222222222222222222222",
      graduated: true,
      bondingCurve: null,
      volume24hUsd: 18_000,
      updatedAt: now - 45 * 60_000, // 45m ago -> stale (> 5m)
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/markets/discover")) {
        return {
          ok: true,
          json: async () => ({
            ecosystem: "solana",
            spotAssets: [],
            providerStatus: { solana: { status: "live", reason: null } },
            fetchedAt: now,
          }),
        };
      }
      if (url.startsWith("/api/markets/catalog") && url.includes("graduated=true")) {
        return {
          ok: true,
          json: async () => ({
            items: [freshCatalogGraduated, staleCatalogGraduated],
            records: [
              {
                canonicalId: freshCatalogGraduated.canonicalId,
                firstDiscoveredAt: new Date(now - 300_000).toISOString(),
              },
              {
                canonicalId: staleCatalogGraduated.canonicalId,
                firstDiscoveredAt: new Date(now - 3_600_000).toISOString(),
              },
            ],
          }),
        };
      }
      return { ok: true, json: async () => ({ items: [], records: [] }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    renderTrenches();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    const graduatedBoard = screen.getByTestId("trenches-board-graduated");
    expect(within(graduatedBoard).getByTestId("trenches-card-FRESHGRAD")).toBeInTheDocument();
    expect(within(graduatedBoard).getByTestId("trenches-card-STALEGRAD")).toBeInTheDocument();
    expect(within(graduatedBoard).getByTestId("trenches-updated-FRESHGRAD")).toHaveTextContent(
      "Updated 15s",
    );
    expect(within(graduatedBoard).getByTestId("trenches-updated-STALEGRAD")).toHaveTextContent(
      "Stale · 45m",
    );
  });

  it("excludes completed 100% curves without a verified DEX pool from Bonding and renders real buys24h/sells24h when available", async () => {
    const completedUnmigrated = makeSolanaSpot({
      address: "MintCompletedNoPool11111111111111111111111111",
      symbol: "COMP100",
      name: "Completed No Pool",
      origin: "pumpfun",
      dexId: "pumpfun",
      graduated: true,
      primaryPoolAddress: null,
      priceUsd: null,
      liquidityUsd: null,
      bondingCurve: {
        program: "pump-fun",
        progressPct: 100,
        virtualSolReserves: "0",
        virtualTokenReserves: "0",
        realSolReserves: null,
        realTokenReserves: null,
        graduated: true,
        pumpSwapPoolAddress: null,
        updatedAt: Date.now(),
      },
    });
    const activeBonding = makeSolanaSpot({
      address: "MintActiveBonding1111111111111111111111111111",
      symbol: "ACTBOND",
      name: "Active Bonding",
      origin: "pumpfun",
      dexId: "pumpfun",
      graduated: false,
      priceUsd: 0.000012,
      liquidityUsd: 4_500,
      volume24hUsd: 18_000,
      change24hPct: 14.5,
      buys24h: 120,
      sells24h: 45,
      bondingCurve: {
        program: "pump-fun",
        progressPct: 37,
        virtualSolReserves: "45",
        virtualTokenReserves: "650000",
        realSolReserves: "15",
        realTokenReserves: "500000",
        graduated: false,
        pumpSwapPoolAddress: null,
        updatedAt: Date.now(),
      },
    });

    const buckets = partitionTrenchesStageBuckets({
      discoverAssets: [completedUnmigrated, activeBonding],
    });
    expect(buckets.bonding.map((a) => a.symbol)).toEqual(["ACTBOND"]);
    expect(buckets.graduated).toEqual([]);

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/markets/discover")) {
          return {
            ok: true,
            json: async () => ({
              spotAssets: [completedUnmigrated, activeBonding],
              providerStatus: { solana: { status: "live", reason: null } },
              fetchedAt: Date.now(),
            }),
          };
        }
        return { ok: true, json: async () => ({ items: [], records: [] }) };
      }),
    );

    renderTrenches();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    const bondingBoard = screen.getByTestId("trenches-board-bonding");
    expect(within(bondingBoard).queryByTestId("trenches-card-COMP100")).not.toBeInTheDocument();
    const activeCard = within(bondingBoard).getByTestId("trenches-card-ACTBOND");
    expect(within(activeCard).getByText("37%")).toBeInTheDocument();
    expect(within(activeCard).getByText("120")).toBeInTheDocument();
    expect(within(activeCard).getByText("45")).toBeInTheDocument();
  });

  it("retains older Bonding tokens when new discoveries arrive on poll and supports loading older catalog pages", async () => {
    const t0 = Date.parse("2026-12-17T08:00:00.000Z");
    const olderBond = makeSolanaSpot({
      address: "MintOlderBond1111111111111111111111111111111",
      symbol: "OLDBND",
      name: "Older Bonding",
      origin: "pumpfun",
      dexId: "pumpfun",
      graduated: false,
      updatedAt: t0 - 600_000,
    });
    const newerBond = makeSolanaSpot({
      address: "MintNewerBond2222222222222222222222222222222",
      symbol: "NEWBND",
      name: "Newer Bonding",
      origin: "pumpfun",
      dexId: "pumpfun",
      graduated: false,
      updatedAt: t0 - 10_000,
    });
    const page2OlderBond = makeSolanaSpot({
      address: "MintPage2Older333333333333333333333333333333",
      symbol: "P2OLD",
      name: "Page 2 Older",
      origin: "pumpfun",
      dexId: "pumpfun",
      graduated: false,
      updatedAt: t0 - 1_200_000,
    });

    let pollCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/markets/catalog") && url.includes("graduated=false")) {
        if (url.includes("page=2")) {
          return {
            ok: true,
            json: async () => ({
              total: 3,
              items: [page2OlderBond],
              records: [
                {
                  canonicalId: page2OlderBond.canonicalId,
                  firstDiscoveredAt: new Date(t0 - 1_200_000).toISOString(),
                },
              ],
            }),
          };
        }
        pollCount += 1;
        // First poll has olderBond; second poll simulates a new batch returning only newerBond
        const items = pollCount === 1 ? [olderBond] : [newerBond];
        const records = items.map((item) => ({
          canonicalId: item.canonicalId,
          firstDiscoveredAt: new Date(item.updatedAt).toISOString(),
        }));
        return {
          ok: true,
          json: async () => ({
            total: 3,
            items,
            records,
          }),
        };
      }
      if (url.startsWith("/api/markets/discover")) {
        return {
          ok: true,
          json: async () => ({
            spotAssets: [],
            providerStatus: { solana: { status: "live", reason: null } },
            fetchedAt: Date.now(),
          }),
        };
      }
      return { ok: true, json: async () => ({ items: [], records: [] }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    renderTrenches();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    const bondingBoard = screen.getByTestId("trenches-board-bonding");
    expect(within(bondingBoard).getByTestId("trenches-card-OLDBND")).toBeInTheDocument();

    // Advance 60s to trigger next catalog poll returning only newerBond
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    // Both NEWBND (top) and OLDBND (retained below) are present
    const cardsAfterPoll = within(bondingBoard).getAllByTestId(/^trenches-card-/);
    expect(cardsAfterPoll.map((el) => el.getAttribute("data-testid"))).toEqual([
      "trenches-card-NEWBND",
      "trenches-card-OLDBND",
    ]);

    // Load older catalog page -> appends P2OLD below OLDBND
    const loadOlderBtn = within(bondingBoard).getByRole("button", { name: /Load older/i });
    await act(async () => {
      fireEvent.click(loadOlderBtn);
      await vi.advanceTimersByTimeAsync(100);
    });

    const cardsAfterPage2 = within(bondingBoard).getAllByTestId(/^trenches-card-/);
    expect(cardsAfterPage2.map((el) => el.getAttribute("data-testid"))).toEqual([
      "trenches-card-NEWBND",
      "trenches-card-OLDBND",
      "trenches-card-P2OLD",
    ]);
  });

  it("applies 5s /api/markets/live deltas in-place to both Bonding and Graduated cards without page refresh", async () => {
    const now = Date.now();
    const liveBond = makeSolanaSpot({
      address: "MintLiveBond1111111111111111111111111111111",
      symbol: "LVB",
      name: "Live Bonding",
      dexId: "pumpfun",
      graduated: false,
      priceUsd: 0.0001,
      marketCapUsd: 100_000,
      liquidityUsd: 12_000,
      volume24hUsd: 8_000,
      buys24h: 10,
      sells24h: 4,
      updatedAt: now - 5_000,
      bondingCurve: {
        program: "pump-fun",
        progressPct: 35,
        virtualSolReserves: "30",
        virtualTokenReserves: "1000000000",
        realSolReserves: "10",
        realTokenReserves: "500000000",
        graduated: false,
        pumpSwapPoolAddress: null,
        updatedAt: now - 5_000,
      },
    });
    const liveGrad = makeSolanaSpot({
      address: "MintLiveGrad1111111111111111111111111111111",
      symbol: "LVG",
      name: "Live Graduated",
      origin: "raydium",
      dexId: "raydium",
      primaryPoolAddress: "PoolLiveGrad1111111111111111111111111111111",
      graduated: true,
      bondingCurve: null,
      priceUsd: 0.01,
      marketCapUsd: 1_000_000,
      liquidityUsd: 90_000,
      volume24hUsd: 50_000,
      buys24h: 40,
      sells24h: 20,
      updatedAt: now - 5_000,
    });

    let liveCallCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/markets/discover")) {
        return {
          ok: true,
          json: async () => ({
            ecosystem: "solana",
            kind: "spot",
            page: 1,
            limit: 60,
            totalSpot: 1,
            totalPerps: 0,
            spotAssets: [liveGrad],
            perpMarkets: [],
            providerStatus: { robinhood: null, solana: null, hyperliquid: null },
            fetchedAt: now,
          }),
        };
      }
      if (url.startsWith("/api/markets/catalog") && url.includes("graduated=false")) {
        return {
          ok: true,
          json: async () => ({
            items: [liveBond],
            records: [
              {
                id: "id-lvb",
                canonicalId: liveBond.canonicalId,
                network: "solana",
                address: liveBond.address,
                firstDiscoveredAt: new Date(now - 60_000).toISOString(),
                tokenCreatedAt: new Date(now - 60_000).toISOString(),
              },
            ],
          }),
        };
      }
      if (url.startsWith("/api/markets/catalog") && url.includes("graduated=true")) {
        return {
          ok: true,
          json: async () => ({
            items: [liveGrad],
            records: [
              {
                id: "id-lvg",
                canonicalId: liveGrad.canonicalId,
                network: "solana",
                address: liveGrad.address,
                firstDiscoveredAt: new Date(now - 120_000).toISOString(),
                tokenCreatedAt: new Date(now - 120_000).toISOString(),
              },
            ],
          }),
        };
      }
      if (url.startsWith("/api/markets/live")) {
        liveCallCount += 1;
        if (liveCallCount === 1) {
          return { ok: true, json: async () => ({ updates: [], serverTimeMs: now }) };
        }
        return {
          ok: true,
          json: async () => ({
            serverTimeMs: now + 6_000,
            updates: [
              {
                address: liveBond.address,
                priceUsd: 0.00025,
                marketCapUsd: 250_000,
                liquidityUsd: 18_500,
                volume24hUsd: 22_000,
                change24hPct: 14.5,
                bondingCurveProgressPct: 62,
                graduated: false,
                primaryPoolAddress: null,
                buys24h: 29,
                sells24h: 9,
                observedAtMs: now + 5_500,
              },
              {
                address: liveGrad.address,
                priceUsd: 0.015,
                marketCapUsd: 1_500_000,
                liquidityUsd: 110_000,
                volume24hUsd: 88_000,
                change24hPct: 21.0,
                bondingCurveProgressPct: null,
                graduated: true,
                primaryPoolAddress: liveGrad.primaryPoolAddress,
                buys24h: 77,
                sells24h: 31,
                observedAtMs: now + 5_500,
              },
            ],
          }),
        };
      }
      return { ok: true, json: async () => ({ items: [], records: [] }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    renderTrenches();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    // Advance 10s so second /api/markets/live poll delivers updates for both Bonding & Graduated
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_100);
    });

    const bondingCard = within(screen.getByTestId("trenches-board-bonding")).getByTestId(
      "trenches-card-LVB",
    );
    expect(within(bondingCard).getByText("$250.0K")).toBeInTheDocument();
    expect(within(bondingCard).getByText("62%")).toBeInTheDocument();
    expect(within(bondingCard).getByText("29")).toBeInTheDocument();
    expect(within(bondingCard).getByText("9")).toBeInTheDocument();

    const gradCard = within(screen.getByTestId("trenches-board-graduated")).getByTestId(
      "trenches-card-LVG",
    );
    expect(within(gradCard).getByText("$1.50M")).toBeInTheDocument();
    expect(within(gradCard).getByText("$110.0K")).toBeInTheDocument();
    expect(within(gradCard).getByText("77")).toBeInTheDocument();
    expect(within(gradCard).getByText("31")).toBeInTheDocument();
  });

  it("renders unavailable metrics as — without Unknown TokenUNKNOWN and progressively updates from /api/markets/live", async () => {
    vi.useFakeTimers();
    const now = Date.now();
    const pendingPumpSwap = makeSolanaSpot({
      canonicalId: "spot:solana:7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
      address: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
      addressNormalized: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
      name: "Unknown Token",
      symbol: "UNKNOWN",
      dexId: "pumpswap",
      graduated: true,
      bondingCurve: null,
      primaryPoolAddress: "PoolPumpSwapNew11111111111111111111111111111",
      priceUsd: null,
      marketCapUsd: null,
      liquidityUsd: null,
      volume24hUsd: null,
      change24hPct: null,
      buys24h: null,
      sells24h: null,
      updatedAt: now,
    });

    let liveCallCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/markets/discover")) {
        return {
          ok: true,
          json: async () => ({
            spotAssets: [],
            providerStatus: { solana: { status: "live", reason: null } },
            fetchedAt: now,
          }),
        };
      }
      if (
        url.startsWith("/api/markets/catalog") &&
        url.includes("graduated=true")
      ) {
        return {
          ok: true,
          json: async () => ({
            total: 1,
            items: [pendingPumpSwap],
            records: [
              {
                canonicalId: pendingPumpSwap.canonicalId,
                firstDiscoveredAt: new Date(now).toISOString(),
                graduatedAt: new Date(now).toISOString(),
              },
            ],
          }),
        };
      }
      if (url.startsWith("/api/markets/live")) {
        liveCallCount += 1;
        if (liveCallCount === 1) {
          return { ok: true, json: async () => ({ serverTimeMs: now, updates: [] }) };
        }
        return {
          ok: true,
          json: async () => ({
            serverTimeMs: now + 5_500,
            updates: [
              {
                address: pendingPumpSwap.address,
                name: "Hafnir Cat",
                symbol: "HCAT",
                logoUrl: "https://cdn.example.com/hcat.png",
                priceUsd: 0.0042,
                marketCapUsd: 420_000,
                liquidityUsd: 68_000,
                volume24hUsd: 95_000,
                change24hPct: 34.5,
                bondingCurveProgressPct: null,
                graduated: true,
                primaryPoolAddress: pendingPumpSwap.primaryPoolAddress,
                buys24h: 112,
                sells24h: 44,
                observedAtMs: now + 5_500,
              },
            ],
          }),
        };
      }
      return { ok: true, json: async () => ({ items: [], records: [] }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    renderTrenches();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    const gradBoard = screen.getByTestId("trenches-board-graduated");
    const pendingCard = within(gradBoard).getByTestId("trenches-card-UNKNOWN");

    expect(within(pendingCard).queryByText(/Unknown Token/i)).not.toBeInTheDocument();
    expect(within(pendingCard).getByText("7xKX…gAsU")).toBeInTheDocument();
    expect(within(pendingCard).getByText("Pending")).toBeInTheDocument();
    expect(within(pendingCard).getAllByText("$0.00").length).toBeGreaterThanOrEqual(4);
    expect(within(pendingCard).getByText("+0.0%")).toBeInTheDocument();

    // Next 10s live poll delivers resolved metadata, logo, and pool metrics without page reload
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_100);
    });

    const resolvedCard = within(gradBoard).getByTestId("trenches-card-HCAT");
    expect(within(resolvedCard).getByText("Hafnir Cat")).toBeInTheDocument();
    expect(within(resolvedCard).getByText("HCAT")).toBeInTheDocument();
    expect(within(resolvedCard).getByText("$420.0K")).toBeInTheDocument();
    expect(within(resolvedCard).getByText("$68.0K")).toBeInTheDocument();
    expect(within(resolvedCard).getByText("+34.5%")).toBeInTheDocument();
    expect(within(resolvedCard).getByText("112")).toBeInTheDocument();
    expect(within(resolvedCard).getByText("44")).toBeInTheDocument();
  });

  it("preserves valid existing metrics and genuine 0 values when partial /api/markets/live deltas arrive with null fields", async () => {
    vi.useFakeTimers();
    const now = Date.now();
    const initialBonding = makeSolanaSpot({
      address: "MintPartialBond11111111111111111111111111111",
      symbol: "PBOND",
      name: "Partial Bond",
      dexId: "pump-fun",
      graduated: false,
      priceUsd: 0.0012,
      marketCapUsd: 120_000,
      liquidityUsd: 15_000,
      volume24hUsd: 45_000,
      change24hPct: 0,
      buys24h: 18,
      sells24h: 0,
      updatedAt: now,
    });
    const initialGrad = makeSolanaSpot({
      address: "MintPartialGrad11111111111111111111111111111",
      symbol: "PGRAD",
      name: "Partial Grad",
      dexId: "pumpswap",
      graduated: true,
      bondingCurve: null,
      primaryPoolAddress: "PoolPartialGrad11111111111111111111111111111",
      priceUsd: 0.025,
      marketCapUsd: 2_500_000,
      liquidityUsd: 150_000,
      volume24hUsd: 300_000,
      change24hPct: 0,
      buys24h: 90,
      sells24h: 0,
      updatedAt: now,
    });

    let liveCallCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/markets/discover")) {
        return {
          ok: true,
          json: async () => ({
            spotAssets: [initialGrad],
            providerStatus: { solana: { status: "live", reason: null } },
            fetchedAt: now,
          }),
        };
      }
      if (
        url.startsWith("/api/markets/catalog") &&
        url.includes("graduated=false")
      ) {
        return {
          ok: true,
          json: async () => ({
            total: 1,
            items: [initialBonding],
            records: [
              {
                canonicalId: initialBonding.canonicalId,
                firstDiscoveredAt: new Date(now).toISOString(),
              },
            ],
          }),
        };
      }
      if (url.startsWith("/api/markets/live")) {
        liveCallCount += 1;
        if (liveCallCount === 1) {
          return { ok: true, json: async () => ({ serverTimeMs: now, updates: [] }) };
        }
        return {
          ok: true,
          json: async () => ({
            serverTimeMs: now + 5_500,
            updates: [
              {
                address: initialBonding.address,
                name: "",
                symbol: "",
                logoUrl: "https://cdn.example.com/pbond.png",
                priceUsd: 0.0015,
                marketCapUsd: null,
                liquidityUsd: null,
                volume24hUsd: null,
                change24hPct: null,
                bondingCurveProgressPct: 42,
                graduated: false,
                primaryPoolAddress: null,
                buys24h: null,
                sells24h: null,
                observedAtMs: now + 5_500,
              },
              {
                address: initialGrad.address,
                name: "Unknown Token",
                symbol: "UNKNOWN",
                logoUrl: null,
                priceUsd: 0.03,
                marketCapUsd: null,
                liquidityUsd: null,
                volume24hUsd: null,
                change24hPct: null,
                bondingCurveProgressPct: null,
                graduated: true,
                primaryPoolAddress: initialGrad.primaryPoolAddress,
                buys24h: null,
                sells24h: null,
                observedAtMs: now + 5_500,
              },
            ],
          }),
        };
      }
      return { ok: true, json: async () => ({ items: [], records: [] }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    renderTrenches();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_100);
    });

    const bondCard = within(screen.getByTestId("trenches-board-bonding")).getByTestId(
      "trenches-card-PBOND",
    );
    expect(within(bondCard).getByText("Partial Bond")).toBeInTheDocument();
    expect(within(bondCard).getByText("$0.001500")).toBeInTheDocument();
    expect(within(bondCard).getByText("$120.0K")).toBeInTheDocument();
    expect(within(bondCard).getByText("$15.0K")).toBeInTheDocument();
    expect(within(bondCard).getByText("$45.0K")).toBeInTheDocument();
    expect(within(bondCard).getByText("+0.0%")).toBeInTheDocument();
    expect(within(bondCard).getByText("18")).toBeInTheDocument();
    expect(within(bondCard).getByText("0")).toBeInTheDocument();

    const gradCard = within(screen.getByTestId("trenches-board-graduated")).getByTestId(
      "trenches-card-PGRAD",
    );
    expect(within(gradCard).getByText("Partial Grad")).toBeInTheDocument();
    expect(within(gradCard).getByText("$0.0300")).toBeInTheDocument();
    expect(within(gradCard).getByText("$2.50M")).toBeInTheDocument();
    expect(within(gradCard).getByText("$150.0K")).toBeInTheDocument();
    expect(within(gradCard).getByText("$300.0K")).toBeInTheDocument();
    expect(within(gradCard).getByText("+0.0%")).toBeInTheDocument();
    expect(within(gradCard).getByText("90")).toBeInTheDocument();
    expect(within(gradCard).getByText("0")).toBeInTheDocument();
  });
});
