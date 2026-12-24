import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GlobalNetworkProvider } from "@/features/network/NetworkContext";
import { MultiChainTradeTerminal } from "../components/MultiChainTradeTerminal";

const MENDEZ_MINT = "nds5LL8q3jUGdhffrZa7crr2KPxcY9YNuNrvERVwiPt";
const CILA_MINT = "3hqLW9kGepaWLxaYw3BaF38TDFKdxG1kfYqeygweuwvi";

// Mock wagmi so EVM Chain ID 1 is active (reproduces the exact bug condition)
vi.mock("wagmi", () => ({
  useAccount: () => ({ isConnected: true, chainId: 1 }),
  useSwitchChain: () => ({ switchChainAsync: vi.fn() }),
}));

// Mock Solana wallet-adapter-react
vi.mock("@solana/wallet-adapter-react", () => ({
  useWallet: () => ({
    publicKey: null,
    connected: false,
    wallet: null,
  }),
  useConnection: () => ({
    connection: {},
  }),
}));

vi.mock("@/features/wallet/components/UnifiedWalletContext", () => ({
  useOptionalUnifiedWallet: () => null,
}));

vi.mock("@/features/wallet/components/WalletModalContext", () => ({
  useOptionalWalletModal: () => ({
    openWalletModal: vi.fn(),
    closeWalletModal: vi.fn(),
  }),
}));

function renderWithProviders(ui: ReactNode, globalInitialNetwork = "robinhood") {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <GlobalNetworkProvider initialNetwork={globalInitialNetwork}>
        {ui}
      </GlobalNetworkProvider>
    </QueryClientProvider>,
  );
}

describe("Devnet Terminal Deep-Link Resolution", () => {
  beforeEach(() => {
    window.history.replaceState(
      {},
      "",
      `/trade?ecosystem=solana&network=solana-devnet&token=${MENDEZ_MINT}`,
    );

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/trade/devnet-dbc/tokens")) {
          return new Response(
            JSON.stringify({
              network: "solana-devnet",
              tokens: [
                {
                  launchId: "launch_cila",
                  network: "solana-devnet",
                  tokenMintAddress: CILA_MINT,
                  tokenName: "CILA",
                  tokenSymbol: "CILA",
                  decimals: 9,
                  imageUrl: null,
                  poolAddress: "9nD9SrQtAio1HsiBRJDSKjR7AYpuBB1VGYG5k6ghVdMY",
                  initialSupply: "1000000000",
                  creatorWallet: "4vgpEEhZPcKh8awXQumgbLnpEKLgXvcgbhdZ6otdx2Kx",
                  launchProvider: "meteora-dbc",
                  txSignature: "sig_cila",
                  confirmedAt: null,
                },
                {
                  launchId: "launch_mendez",
                  network: "solana-devnet",
                  tokenMintAddress: MENDEZ_MINT,
                  tokenName: "MENDEZ",
                  tokenSymbol: "MENDEZ",
                  decimals: 9,
                  imageUrl: null,
                  poolAddress: "7osNJAJNuvat9P37uhTWLw9W7qz8GbbdqbsAZQtdeod4",
                  initialSupply: "1000000000",
                  creatorWallet: "4vgpEEhZPcKh8awXQumgbLnpEKLgXvcgbhdZ6otdx2Kx",
                  launchProvider: "meteora-dbc",
                  txSignature: "sig_mendez",
                  confirmedAt: null,
                },
              ],
            }),
            { status: 200 },
          );
        }

        if (url.includes(`/api/trade/devnet-dbc/terminal/${MENDEZ_MINT}`)) {
          return new Response(
            JSON.stringify({
              network: "solana-devnet",
              launch: {
                id: "launch_mendez",
                network: "solana-devnet",
                tokenMintAddress: MENDEZ_MINT,
                tokenName: "MENDEZ",
                tokenSymbol: "MENDEZ",
                decimals: 9,
                initialSupply: "1000000000",
                poolAddress: "7osNJAJNuvat9P37uhTWLw9W7qz8GbbdqbsAZQtdeod4",
              },
              snapshot: {
                network: "solana-devnet",
                mintAddress: MENDEZ_MINT,
                poolAddress: "7osNJAJNuvat9P37uhTWLw9W7qz8GbbdqbsAZQtdeod4",
                configAddress: "7sNn4Xd8SFxEEKkKPwqg64udEqNHKLw5gA4WBfBb2yfa",
                baseVault: "bv",
                quoteVault: "qv",
                decimals: 9,
                totalSupplyRaw: "1000000000000000000",
                totalSupplyFormatted: "1,000,000,000",
                mintAuthorityStatus: "revoked",
                freezeAuthorityStatus: "revoked",
                baseReserveRaw: "1000000000000000000",
                baseReserveFormatted: "1,000,000,000",
                quoteReserveLamports: "0",
                quoteReserveSol: 0,
                sqrtPrice: "3006451726777632",
                priceSol: 2.65e-8,
                priceUsd: null,
                marketCapSol: 26.5,
                marketCapUsd: null,
                liquiditySol: 0,
                liquidityUsd: null,
                migrationQuoteThresholdSol: 85,
                bondingCurveProgressPct: 0,
                isMigrated: false,
                recentSignatures: [],
                fetchedAt: Date.now(),
              },
            }),
            { status: 200 },
          );
        }

        if (url.includes("/api/markets/discover")) {
          return new Response(
            JSON.stringify({
              spotAssets: [
                {
                  kind: "spot",
                  network: "robinhood",
                  address: "0xANT",
                  addressNormalized: "0xant",
                  symbol: "ANT",
                  name: "ANT",
                  priceUsd: 1.23,
                  change24hPct: 0,
                  marketCapUsd: 1000,
                  volume24hUsd: 100,
                  liquidityUsd: 500,
                  primaryPoolAddress: "0xPOOL",
                },
              ],
            }),
            { status: 200 },
          );
        }

        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );
  });

  it("opens MENDEZ Devnet terminal directly even when GlobalNetworkProvider defaults to robinhood and EVM Chain ID is 1", async () => {
    renderWithProviders(
      <MultiChainTradeTerminal
        initialEcosystem="solana"
        initialSolanaCluster="devnet"
        initialTokenAddress={MENDEZ_MINT}
        hasExplicitUrlEcosystem
        isAuthenticated={false}
      />,
      "robinhood",
    );

    await waitFor(() => {
      expect(screen.getByText("Solana Devnet · Meteora DBC")).toBeTruthy();
      expect(screen.getByText("MENDEZ / SOL")).toBeTruthy();
      expect(screen.getByText("Connect Solana Wallet (Devnet)")).toBeTruthy();
    });

    // Must NOT fall back to ANT or show Robinhood Chain ID 1 switch prompt
    expect(screen.queryByText("Switch to Robinhood Chain")).toBeNull();
    expect(screen.queryByText("ANT")).toBeNull();
  });

  it("does not silently fall back to another token when an invalid Devnet mint is requested", async () => {
    renderWithProviders(
      <MultiChainTradeTerminal
        initialEcosystem="solana"
        initialSolanaCluster="devnet"
        initialTokenAddress="InvalidDevnetMintAddress1111111111111111111111"
        hasExplicitUrlEcosystem
        isAuthenticated={false}
      />,
      "all",
    );

    await waitFor(() => {
      expect(screen.getByText("Solana Devnet token not found")).toBeTruthy();
    });
    expect(screen.queryByText("Buy MENDEZ on Devnet")).toBeNull();
    expect(screen.queryByText("Buy CILA on Devnet")).toBeNull();
  });

  it("switches between Solana Devnet and Mainnet and updates the URL", async () => {
    renderWithProviders(
      <MultiChainTradeTerminal
        initialEcosystem="solana"
        initialSolanaCluster="devnet"
        initialTokenAddress={MENDEZ_MINT}
        hasExplicitUrlEcosystem
        isAuthenticated={false}
      />,
      "all",
    );

    await waitFor(() => {
      expect(screen.getByText("Solana Devnet · Meteora DBC")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Mainnet" }));

    await waitFor(() => {
      expect(screen.getByText("Solana Spot · Jupiter")).toBeTruthy();
    });
    expect(window.location.search).not.toContain("network=solana-devnet");

    fireEvent.click(screen.getByRole("button", { name: "Devnet" }));

    await waitFor(() => {
      expect(screen.getByText("Solana Devnet · Meteora DBC")).toBeTruthy();
    });
    expect(window.location.search).toContain("network=solana-devnet");
  });

  it("preserves Robinhood Chain Mainnet terminal when initialEcosystem is robinhood", async () => {
    renderWithProviders(
      <MultiChainTradeTerminal
        initialEcosystem="robinhood"
        initialSolanaCluster="mainnet-beta"
        hasExplicitUrlEcosystem
        isAuthenticated={false}
      />,
      "robinhood",
    );

    await waitFor(() => {
      expect(screen.getByText("Robinhood Chain · 4663")).toBeTruthy();
      expect(screen.getByText("Switch to Robinhood Chain")).toBeTruthy();
    });
  });
});
