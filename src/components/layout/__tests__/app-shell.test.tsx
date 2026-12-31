import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { AppShell } from "@/components/layout/AppShell";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/features/wallet/components/WalletProviders", () => ({
  useWalletModal: () => ({
    openWalletModal: vi.fn(),
    closeWalletModal: vi.fn(),
  }),
}));

describe("AppShell", () => {
  it("renders unified navigation links and unconnected wallet prompt", () => {
    render(
      <AppShell>
        <div>Dashboard Content</div>
      </AppShell>,
    );

    expect(screen.getByRole("heading", { name: "Dashboard" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Trade" })[0]).toHaveAttribute("href", "/trade");
    expect(screen.getAllByRole("link", { name: "Spots" })[0]).toHaveAttribute("href", "/assets");
    expect(screen.getAllByRole("link", { name: "Trenches" })[0]).toHaveAttribute("href", "/trenches");
    expect(screen.getAllByRole("link", { name: /Perps/i })[0]).toHaveAttribute("href", "/perps");
    expect(screen.getAllByRole("link", { name: "Arena" })[0]).toHaveAttribute("href", "/arena");
    expect(screen.getAllByRole("link", { name: "Portfolio" })[0]).toHaveAttribute("href", "/portfolio");
    expect(screen.getByRole("navigation", { name: "Mobile dock navigation" })).toBeInTheDocument();
    expect(screen.getByText("Connect your wallet")).toBeInTheDocument();
    expect(screen.getByText("Dashboard Content")).toBeInTheDocument();
  });

  it("renders connected wallet summary in sidebar when a verified wallet exists", () => {
    render(
      <AppShell
        wallets={[
          {
            id: "w1",
            chainFamily: "evm",
            address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
            walletProvider: "metamask",
          },
        ]}
      >
        <div>Dashboard Content</div>
      </AppShell>,
    );

    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(screen.getAllByText("0xf39…2266").length).toBeGreaterThanOrEqual(1);
  });

  it("opens bottom-up More navigation sheet when More is clicked", () => {
    render(
      <AppShell>
        <div>Dashboard Content</div>
      </AppShell>,
    );

    fireEvent.click(screen.getByRole("button", { name: "More navigation" }));
    expect(
      screen.getByRole("dialog", { name: "HAFNIR navigation menu" }),
    ).toBeInTheDocument();
    expect(screen.getByText("All Destinations")).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Mobile market search" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Colosseum" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Competition" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Arena" })[0]).toHaveAttribute("href", "/arena");
    expect(screen.getByText("Predictions")).toBeInTheDocument();
  });
});
