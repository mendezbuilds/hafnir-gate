// @vitest-environment jsdom
import { PublicKey } from "@solana/web3.js";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "@/components/layout/Sidebar";
import { Topbar } from "@/components/layout/Topbar";
import { UnifiedWalletBridge } from "../components/UnifiedWalletContext";

const { solState, evmState } = vi.hoisted(() => ({
  solState: {
    publicKey: null as PublicKey | null,
    connected: false,
    connecting: false,
    wallet: null as {
      adapter: { name: string; connected: boolean; publicKey: PublicKey | null };
    } | null,
  },
  evmState: {
    address: undefined as string | undefined,
    isConnected: false,
    isConnecting: false,
    chainId: undefined as number | undefined,
  },
}));

const SOL_PK = new PublicKey("Vote111111111111111111111111111111111111111");
const EVM_ADDR = "0x59C651Eb74a1ea767B8A8C548b156b4D309A0550";

vi.mock("next/navigation", () => ({
  usePathname: () => "/create-token",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@solana/wallet-adapter-react", () => ({
  useWallet: () => solState,
}));

vi.mock("wagmi", () => ({
  useAccount: () => evmState,
}));

vi.mock("@/features/wallet/components/WalletProviders", () => ({
  useWalletModal: () => ({
    openWalletModal: vi.fn(),
    closeWalletModal: vi.fn(),
  }),
}));

vi.mock("@/components/layout/GlobalChainSwitcher", () => ({
  GlobalChainSwitcher: () => <div data-testid="chain-switcher" />,
}));

describe("Global UnifiedWalletBridge -> Topbar & Sidebar synchronization", () => {
  beforeEach(() => {
    solState.publicKey = null;
    solState.connected = false;
    solState.connecting = false;
    solState.wallet = null;
    evmState.address = undefined;
    evmState.isConnected = false;
    evmState.chainId = undefined;
  });

  it("shows Connect Wallet globally when disconnected, then updates Topbar & Sidebar immediately on Phantom connection", () => {
    const { rerender } = render(
      <UnifiedWalletBridge>
        <Topbar title="Create Token" wallets={[]} />
        <Sidebar mobileOpen={false} onCloseMobile={vi.fn()} wallets={[]} />
      </UnifiedWalletBridge>,
    );

    expect(screen.getAllByText(/Connect Wallet/i).length).toBeGreaterThanOrEqual(2);

    solState.publicKey = SOL_PK;
    solState.connected = true;
    solState.wallet = {
      adapter: { name: "Phantom", connected: true, publicKey: SOL_PK },
    };

    rerender(
      <UnifiedWalletBridge>
        <Topbar title="Create Token" wallets={[]} />
        <Sidebar mobileOpen={false} onCloseMobile={vi.fn()} wallets={[]} />
      </UnifiedWalletBridge>,
    );

    expect(screen.getAllByText(/Vote1…1111/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Phantom/i)).toBeTruthy();
  });

  it("handles disconnect and EVM Robinhood Chain reconnection cleanly", () => {
    solState.publicKey = SOL_PK;
    solState.connected = true;
    solState.wallet = {
      adapter: { name: "Solflare", connected: true, publicKey: SOL_PK },
    };

    const { rerender } = render(
      <UnifiedWalletBridge>
        <Topbar title="Dashboard" wallets={[]} />
        <Sidebar mobileOpen={false} onCloseMobile={vi.fn()} wallets={[]} />
      </UnifiedWalletBridge>,
    );
    expect(screen.getByText(/Solflare/i)).toBeTruthy();

    // Disconnect Solana
    solState.publicKey = null;
    solState.connected = false;
    solState.wallet = null;
    rerender(
      <UnifiedWalletBridge>
        <Topbar title="Dashboard" wallets={[]} />
        <Sidebar mobileOpen={false} onCloseMobile={vi.fn()} wallets={[]} />
      </UnifiedWalletBridge>,
    );
    expect(screen.getAllByText(/Connect Wallet/i).length).toBeGreaterThanOrEqual(2);

    // Connect EVM (Robinhood Chain 4663)
    evmState.address = EVM_ADDR;
    evmState.isConnected = true;
    evmState.chainId = 4663;
    rerender(
      <UnifiedWalletBridge>
        <Topbar title="Dashboard" wallets={[]} />
        <Sidebar mobileOpen={false} onCloseMobile={vi.fn()} wallets={[]} />
      </UnifiedWalletBridge>,
    );
    expect(screen.getAllByText(/0x59C…0550/i).length).toBeGreaterThanOrEqual(2);
  });
});
