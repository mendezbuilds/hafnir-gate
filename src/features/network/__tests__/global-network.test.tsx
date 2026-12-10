import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GlobalChainSwitcher } from "@/components/layout/GlobalChainSwitcher";
import {
  GlobalNetworkProvider,
  useGlobalNetwork,
} from "@/features/network/NetworkContext";
import {
  getCapabilityUnavailableReason,
  supportsCapability,
} from "@/lib/market-engine";

function CapabilityProbe() {
  const { activeNetwork, supports } = useGlobalNetwork();
  return (
    <div>
      <span data-testid="active-net">{activeNetwork}</span>
      <span data-testid="can-create-token">
        {String(supports("token_creation"))}
      </span>
      <span data-testid="can-trenches">{String(supports("trenches"))}</span>
      <span data-testid="can-perps">{String(supports("perp_discovery"))}</span>
      <span data-testid="can-spot">{String(supports("token_discovery"))}</span>
    </div>
  );
}

describe("Platform-Wide Global Chain Switcher & Capability Registry", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          providerStatus: {
            solana: { status: "live", reason: null },
            robinhood: { status: "live", reason: null },
            hyperliquid: { status: "live", reason: null },
          },
        }),
      })),
    );
  });

  it("enforces accurate network capability matrix", () => {
    expect(supportsCapability("solana", "token_creation")).toBe(true);
    expect(supportsCapability("solana", "trenches")).toBe(true);
    expect(supportsCapability("solana", "bonding_curve")).toBe(true);
    expect(supportsCapability("solana", "instant_pool")).toBe(true);
    expect(supportsCapability("solana", "perp_discovery")).toBe(false);

    expect(supportsCapability("robinhood", "token_discovery")).toBe(true);
    expect(supportsCapability("robinhood", "token_creation")).toBe(true);
    expect(supportsCapability("robinhood", "instant_pool")).toBe(true);
    expect(supportsCapability("robinhood", "bonding_curve")).toBe(false);
    expect(supportsCapability("robinhood", "trenches")).toBe(false);

    expect(supportsCapability("hyperliquid", "perp_discovery")).toBe(true);
    expect(supportsCapability("hyperliquid", "order_book")).toBe(true);
    expect(supportsCapability("hyperliquid", "token_discovery")).toBe(false);
    expect(supportsCapability("hyperliquid", "portfolio_balances")).toBe(
      false,
    );

    expect(getCapabilityUnavailableReason("robinhood", "bonding_curve")).toContain(
      "Robinhood Chain",
    );
  });

  it("switches active network globally via GlobalChainSwitcher and updates capabilities", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <GlobalNetworkProvider initialNetwork="all" isAuthenticated={false}>
          <GlobalChainSwitcher />
          <CapabilityProbe />
        </GlobalNetworkProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("active-net").textContent).toBe("all");

    // Open global network selector
    fireEvent.click(screen.getByLabelText("Global network selector"));
    // Select Hyperliquid
    fireEvent.click(screen.getByRole("option", { name: /Hyperliquid/i }));

    expect(screen.getByTestId("active-net").textContent).toBe("hyperliquid");
    expect(screen.getByTestId("can-perps").textContent).toBe("true");
    expect(screen.getByTestId("can-spot").textContent).toBe("false");
    expect(screen.getByTestId("can-create-token").textContent).toBe("false");

    // Switch to Solana
    fireEvent.click(screen.getByLabelText("Global network selector"));
    fireEvent.click(screen.getByRole("option", { name: /Solana/i }));

    expect(screen.getByTestId("active-net").textContent).toBe("solana");
    expect(screen.getByTestId("can-trenches").textContent).toBe("true");
    expect(screen.getByTestId("can-create-token").textContent).toBe("true");
    expect(screen.getByTestId("can-perps").textContent).toBe("false");
    expect(window.localStorage.getItem("hafnir.activeNetwork")).toBe("solana");
  });
});
