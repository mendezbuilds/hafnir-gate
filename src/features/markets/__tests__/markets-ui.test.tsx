import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EcosystemSelector } from "@/features/markets/components/EcosystemSelector";
import { MarketsDiscoveryClient } from "@/features/markets/components/MarketsDiscoveryClient";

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
});

describe("MarketsDiscoveryClient (Spots / Trenches / Perps tabs)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("switches cleanly between Spots, Trenches, and Perps and requests only the active category", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) => {
        const url = String(input);
        if (url.startsWith("/api/markets/perps")) {
          return new Response(
            JSON.stringify({
              status: "live",
              providerName: "Hyperliquid",
              unavailableReason: null,
              markets: [
                {
                  kind: "perp",
                  canonicalId: "perp:hyperliquid:BTC",
                  venue: "hyperliquid",
                  symbol: "BTC",
                  markPrice: 60000,
                  oraclePrice: 60005,
                  midPrice: 60002,
                  fundingRate: 0.0000125,
                  openInterestUsd: 100000000,
                  volume24hUsd: 2000000000,
                  maxLeverage: 40,
                  szDecimals: 5,
                  isActive: true,
                  provider: "Hyperliquid",
                  updatedAt: 1000,
                },
              ],
              fetchedAt: 1000,
            }),
            { status: 200 },
          );
        }

        return new Response(
          JSON.stringify({
            ecosystem: "all",
            page: 1,
            limit: 20,
            totalSpot: 1,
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
                metadata: { logoUrl: null },
                primaryPoolAddress: "Pool1",
                dexId: "pumpswap",
                priceUsd: 0.85,
                liquidityUsd: 500000,
                volume24hUsd: 200000,
                change24hPct: 4.2,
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
        );
      });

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

    // Secondary navigation tabs exist
    const sectionNav = screen.getByRole("tablist", {
      name: "Assets market sections",
    });
    expect(within(sectionNav).getByRole("tab", { name: /Spots/i })).toBeInTheDocument();
    expect(within(sectionNav).getByRole("tab", { name: /Trenches/i })).toBeInTheDocument();
    expect(within(sectionNav).getByRole("tab", { name: /Perps/i })).toBeInTheDocument();

    // Default Spots tab renders spot data & partial provider outage notice
    await waitFor(() => {
      expect(screen.getAllByText("JUP").length).toBeGreaterThanOrEqual(1);
    });
    expect(
      screen.getByText(/Robinhood Chain: Robinhood rate limited/),
    ).toBeInTheDocument();
    expect(fetchSpy.mock.calls[0]?.[0]).toContain("kind=spot");

    // Switch to Trenches tab and verify mobile Trenches menu toggle (closed by default, opens on click)
    fireEvent.click(within(sectionNav).getByRole("tab", { name: /Trenches/i }));
    await waitFor(() => {
      expect(screen.getByText("Solana Trenches")).toBeInTheDocument();
      expect(screen.getAllByText("Graduated · PumpSwap").length).toBeGreaterThanOrEqual(1);
      expect(screen.getByRole("button", { name: /Snipe 0\.5 SOL/i })).toBeInTheDocument();
    });

    const mobileToggle = screen.getByRole("button", {
      name: /Toggle Trenches menu and settings/i,
    });
    expect(mobileToggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(mobileToggle);
    expect(mobileToggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(mobileToggle);
    expect(mobileToggle).toHaveAttribute("aria-expanded", "false");

    // Switch to Perps tab
    fireEvent.click(within(sectionNav).getByRole("tab", { name: /Perps/i }));
    await waitFor(() => {
      expect(screen.getAllByText("BTC-PERP").length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText("Hyperliquid Perpetual Markets")).toBeInTheDocument();
    });
  });

  it("syncs active tab when initialTab prop changes between Spots and Trenches", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          ecosystem: "all",
          page: 1,
          limit: 20,
          totalSpot: 0,
          spotAssets: [],
          providerStatus: {
            robinhood: { status: "live", reason: null },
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

    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <MarketsDiscoveryClient
          initialEcosystem="all"
          initialTab="spots"
          isAuthenticated={false}
          initialWatchlist={[]}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText(/Spot Markets \(Robinhood Chain/i)).toBeInTheDocument();

    rerender(
      <QueryClientProvider client={qc}>
        <MarketsDiscoveryClient
          initialEcosystem="all"
          initialTab="trenches"
          isAuthenticated={false}
          initialWatchlist={[]}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Solana Trenches")).toBeInTheDocument();
    });
  });
});
