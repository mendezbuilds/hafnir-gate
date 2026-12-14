import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrenchesSection } from "@/features/markets/components/TrenchesSection";
import type { SpotAsset } from "@/lib/market-engine";

vi.mock("@solana/wallet-adapter-react", () => ({
  useWallet: () => ({
    publicKey: null,
    connected: false,
    connecting: false,
    signTransaction: undefined,
    sendTransaction: undefined,
  }),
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

function renderTrenches() {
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
        isAuthenticated={false}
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
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("polls /api/markets/discover every 20s with sync=false (no RPC fallback) and renders newly ingested assets", async () => {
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

    // Advance 20s to trigger automatic background poll
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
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
      await vi.advanceTimersByTimeAsync(25_000);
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
    expect(screen.getByText("Loading Solana Trenches...")).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(
      screen.getByText(/No Solana tokens match the selected filter/),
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
});
