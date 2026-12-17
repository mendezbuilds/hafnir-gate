const { mockRouterPush } = vi.hoisted(() => ({
  mockRouterPush: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockRouterPush,
    replace: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TokenImage } from "@/components/brand/TokenImage";
import { resolveLaunchMarketDestination } from "@/features/launchpad/components/MyLaunchesPanel";
import { EcosystemSelector } from "@/features/markets/components/EcosystemSelector";
import { MarketsDiscoveryClient } from "@/features/markets/components/MarketsDiscoveryClient";
import { TrenchesPageClient } from "@/features/markets/components/TrenchesPageClient";
import {
  isConfirmedGraduatedSpotAsset,
  resolveLaunchpadAssetDestination,
} from "@/lib/market-engine";

describe("EcosystemSelector", () => {
  it("renders all ecosystems and triggers onChange and onSaveDefault without reloading", () => {
    const onChange = vi.fn();
    const onSaveDefault = vi.fn();

    render(
      <EcosystemSelector
        value="solana"
        preferredChain="all"
        isAuthenticated
        onChange={onChange}
        onSaveDefault={onSaveDefault}
      />,
    );

    expect(screen.getByText("All Markets")).toBeInTheDocument();
    expect(screen.getByText("Robinhood Chain")).toBeInTheDocument();
    expect(screen.getByText("Solana")).toBeInTheDocument();
    expect(screen.getByText("Hyperliquid")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Hyperliquid"));
    expect(onChange).toHaveBeenCalledWith("hyperliquid");

    fireEvent.click(screen.getByText("Set as Default"));
    expect(onSaveDefault).toHaveBeenCalledWith("solana");
  });

  it("hides Hyperliquid when spotOnly is enabled", () => {
    render(
      <EcosystemSelector
        value="all"
        spotOnly
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByText("All Markets")).toBeInTheDocument();
    expect(screen.getByText("Robinhood Chain")).toBeInTheDocument();
    expect(screen.getByText("Solana")).toBeInTheDocument();
    expect(screen.queryByText("Hyperliquid")).not.toBeInTheDocument();
  });
});

describe("MarketsDiscoveryClient (Spots only)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders only Spots without internal Trenches or Perps tabs and filters out ungraduated pumpfun pools", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            ecosystem: "all",
            page: 1,
            limit: 20,
            totalSpot: 2,
            spotAssets: [
              {
                kind: "spot",
                canonicalId: "spot:solana:JupMint",
                network: "solana",
                address: "JupMint",
                addressNormalized: "JupMint",
                name: "Jupiter",
                symbol: "JUP",
                decimals: 6,
                metadata: { logoUrl: "https://example.com/jup.png" },
                primaryPoolAddress: "Pool1",
                dexId: "raydium",
                priceUsd: 0.85,
                liquidityUsd: 500000,
                volume24hUsd: 200000,
                change24hPct: 4.2,
                provider: "CoinGecko Onchain",
                updatedAt: 1000,
              },
              {
                kind: "spot",
                canonicalId: "spot:solana:PumpMint",
                network: "solana",
                address: "PumpMint",
                addressNormalized: "PumpMint",
                name: "Early Pump",
                symbol: "EPUMP",
                decimals: 6,
                metadata: { logoUrl: null },
                primaryPoolAddress: "Pool2",
                dexId: "pumpfun",
                priceUsd: 0.001,
                liquidityUsd: 10000,
                volume24hUsd: 5000,
                change24hPct: 12.0,
                provider: "CoinGecko Onchain",
                updatedAt: 1000,
              },
            ],
            providerStatus: {
              robinhood: {
                status: "unavailable",
                reason: "Robinhood rate limited",
              },
              solana: { status: "live", reason: null },
            },
            fetchedAt: 1000,
          }),
          { status: 200 },
        ),
      );

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={qc}>
        <MarketsDiscoveryClient
          initialEcosystem="all"
          isAuthenticated={false}
          initialWatchlist={[]}
        />
      </QueryClientProvider>,
    );

    // No cross-product switching tabs inside Spots
    expect(
      screen.queryByRole("tablist", { name: "Assets market sections" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Trenches/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Perps/i })).not.toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getAllByText("JUP/SOL").length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.queryByText("EPUMP")).not.toBeInTheDocument();
    expect(screen.queryByText("JUP/USDC")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Trading Terminal/i })).toHaveAttribute(
      "href",
      "/trade?ecosystem=solana",
    );
    expect(
      screen.getByText(/Robinhood Chain: Robinhood rate limited/),
    ).toBeInTheDocument();
    expect(fetchSpy.mock.calls[0]?.[0]).toContain("kind=spot");
    expect(fetchSpy.mock.calls[0]?.[0]).toContain("graduatedOnly=true");

    // Clicking a Spot token navigates directly to the Spots Trading Terminal
    fireEvent.click(screen.getAllByText("JUP/SOL")[0]!);
    expect(mockRouterPush).toHaveBeenCalledWith(
      "/trade?ecosystem=solana&token=JupMint",
    );
  });

  it("strictly excludes pumpfun, pump-fun, meteora_dbc, unknown graduation status, and missing bonding-curve metadata from Spots", () => {
    expect(
      isConfirmedGraduatedSpotAsset({
        dexId: "raydium",
        primaryPoolAddress: "Pool1",
      }),
    ).toBe(true);
    expect(
      isConfirmedGraduatedSpotAsset({
        dexId: "pumpswap",
        primaryPoolAddress: "Pool2",
      }),
    ).toBe(true);
    expect(
      isConfirmedGraduatedSpotAsset({
        dexId: "pumpfun",
        primaryPoolAddress: "Pool3",
      }),
    ).toBe(false);
    expect(
      isConfirmedGraduatedSpotAsset({
        dexId: "pump-fun",
        primaryPoolAddress: "Pool4",
      }),
    ).toBe(false);
    expect(
      isConfirmedGraduatedSpotAsset({
        dexId: "meteora_dbc",
        primaryPoolAddress: "Pool5",
      }),
    ).toBe(false);
    expect(
      isConfirmedGraduatedSpotAsset({
        dexId: "unknown",
        primaryPoolAddress: "Pool6",
      }),
    ).toBe(false);
    expect(
      isConfirmedGraduatedSpotAsset({
        dexId: null,
        primaryPoolAddress: "Pool7",
      }),
    ).toBe(false);
    expect(
      isConfirmedGraduatedSpotAsset({
        dexId: "raydium",
        primaryPoolAddress: "Pool8",
        graduated: false,
      }),
    ).toBe(false);
    expect(
      isConfirmedGraduatedSpotAsset({
        dexId: "pump.fun",
        primaryPoolAddress: "Pool10",
      }),
    ).toBe(false);
    expect(
      isConfirmedGraduatedSpotAsset({
        dexId: "raydium-launchpad",
        primaryPoolAddress: "Pool11",
      }),
    ).toBe(false);
    expect(
      isConfirmedGraduatedSpotAsset({
        dexId: "meteora-curve",
        primaryPoolAddress: "Pool12",
      }),
    ).toBe(false);
    expect(
      isConfirmedGraduatedSpotAsset({
        dexId: "unrecognized-dex",
        primaryPoolAddress: "Pool13",
      }),
    ).toBe(false);
    expect(
      isConfirmedGraduatedSpotAsset({
        dexId: "meteora-damm",
        primaryPoolAddress: "Pool14",
      }),
    ).toBe(true);
    expect(
      isConfirmedGraduatedSpotAsset({
        dexId: "meteora-damm-v2",
        primaryPoolAddress: "Pool15",
      }),
    ).toBe(true);
    expect(
      isConfirmedGraduatedSpotAsset({
        dexId: "pancakeswap-v2",
        primaryPoolAddress: "Pool16",
      }),
    ).toBe(true);
    expect(
      isConfirmedGraduatedSpotAsset({
        dexId: "pancakeswap-v3",
        primaryPoolAddress: "Pool17",
      }),
    ).toBe(true);
    expect(
      isConfirmedGraduatedSpotAsset({
        dexId: "sushiswap-v2",
        primaryPoolAddress: "Pool18",
      }),
    ).toBe(true);
    expect(
      isConfirmedGraduatedSpotAsset({
        dexId: "sushiswap-v3",
        primaryPoolAddress: "Pool19",
      }),
    ).toBe(true);
    expect(
      isConfirmedGraduatedSpotAsset({
        dexId: "raydium",
        primaryPoolAddress: "Pool9",
        bondingCurve: {
          program: "pump-fun",
          progressPct: 80,
          virtualSolReserves: "0",
          virtualTokenReserves: "0",
          realSolReserves: null,
          realTokenReserves: null,
          graduated: false,
          pumpSwapPoolAddress: null,
          updatedAt: 1000,
        },
      }),
    ).toBe(false);
  });
});

describe("TrenchesPageClient (Trenches only)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders dedicated Trenches discovery without internal Spots or Perps tabs", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            ecosystem: "solana",
            page: 1,
            limit: 30,
            totalSpot: 1,
            spotAssets: [
              {
                kind: "spot",
                canonicalId: "spot:solana:PumpSwapMint",
                network: "solana",
                address: "PumpSwapMint",
                addressNormalized: "PumpSwapMint",
                name: "Trench Token",
                symbol: "TRNCH",
                decimals: 6,
                metadata: { logoUrl: null },
                primaryPoolAddress: "Pool1",
                dexId: "pumpswap",
                priceUsd: 0.02,
                liquidityUsd: 40000,
                volume24hUsd: 80000,
                change24hPct: 15.0,
                provider: "CoinGecko Onchain",
                updatedAt: 1000,
              },
            ],
            providerStatus: {
              solana: { status: "live", reason: null },
            },
            fetchedAt: 1000,
          }),
          { status: 200 },
        ),
    );

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={qc}>
        <TrenchesPageClient
          initialEcosystem="all"
          isAuthenticated={false}
          initialWatchlist={[]}
        />
      </QueryClientProvider>,
    );

    expect(
      screen.queryByRole("tablist", { name: "Assets market sections" }),
    ).not.toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("Solana Trenches")).toBeInTheDocument();
      expect(screen.getByTestId("trenches-board-bonding")).toBeInTheDocument();
      expect(screen.getByTestId("trenches-board-graduated")).toBeInTheDocument();
      expect(screen.getAllByText("TRNCH").length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
  });
});

describe("TokenImage global rendering rule", () => {
  it("renders actual image when valid, nothing when missing, and hides on error", () => {
    const { container, rerender } = render(
      <TokenImage src="https://example.com/sol.png" alt="SOL" />,
    );
    const img = screen.getByRole("img", { name: "SOL" });
    expect(img).toHaveAttribute("src", "https://example.com/sol.png");

    // Failed image -> hides without broken-image indicator
    fireEvent.error(img);
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(container.firstChild).toBeNull();

    // Missing image -> renders nothing (no placeholder avatar)
    rerender(<TokenImage src={null} alt="NONE" />);
    expect(container.firstChild).toBeNull();

    // Switching to another valid URL resets and renders the new image
    rerender(<TokenImage src="https://example.com/jup.png" alt="JUP" />);
    expect(screen.getByRole("img", { name: "JUP" })).toHaveAttribute(
      "src",
      "https://example.com/jup.png",
    );
  });
});

describe("Launchpad destination resolution", () => {
  it("routes early-stage and unknown-status assets to Trenches, and confirmed graduated assets to Spots", () => {
    expect(
      resolveLaunchpadAssetDestination({
        address: "MintEarly",
        dexId: "pump-fun",
        primaryPoolAddress: "Pool1",
      }),
    ).toEqual({ href: "/trenches", label: "Trenches" });

    expect(
      resolveLaunchpadAssetDestination({
        address: "MintUnknown",
        dexId: "unknown",
        primaryPoolAddress: "Pool2",
      }),
    ).toEqual({ href: "/trenches", label: "Trenches" });

    expect(
      resolveLaunchpadAssetDestination({
        address: "MintGrad",
        dexId: "pumpswap",
        primaryPoolAddress: "Pool3",
      }),
    ).toEqual({ href: "/assets?q=MintGrad", label: "Spots" });
  });

  it("routes MyLaunchesPanel launches to Trenches or Spots without linking to nonexistent /markets routes", () => {
    expect(
      resolveLaunchMarketDestination({
        network: "solana",
        tokenMintAddress: "MintDBC",
        launchProvider: "meteora_dbc",
        launchMechanism: "bonding_curve",
        launchStatus: "confirmed",
      }),
    ).toEqual({ href: "/trenches", label: "View in Trenches" });

    expect(
      resolveLaunchMarketDestination({
        network: "solana",
        tokenMintAddress: "MintGraduated",
        launchProvider: "meteora_dbc",
        launchMechanism: "bonding_curve",
        launchStatus: "graduated",
      }),
    ).toEqual({ href: "/assets?q=MintGraduated", label: "View in Spots" });

    expect(
      resolveLaunchMarketDestination({
        network: "robinhood",
        tokenMintAddress: "0xabc",
        launchProvider: "uniswap_v3",
        launchMechanism: "instant_pool",
        launchStatus: "confirmed",
      }),
    ).toEqual({ href: "/assets?q=0xabc", label: "View in Spots" });

    expect(
      resolveLaunchMarketDestination({
        network: "solana",
        tokenMintAddress: "MintPending",
        launchProvider: "raydium_cpmm",
        launchMechanism: "instant_pool",
        launchStatus: "awaiting_signature",
      }),
    ).toBeNull();
  });
});
