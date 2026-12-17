// @vitest-environment jsdom
import { PublicKey } from "@solana/web3.js";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectWalletModal } from "../components/ConnectWalletModal";

const PHANTOM_PK = new PublicKey("Vote111111111111111111111111111111111111111");
const SOLFLARE_PK = new PublicKey("11111111111111111111111111111111");

interface MockSolanaWallet {
  adapter: {
    name: string;
    connected: boolean;
  };
  readyState: "Installed";
}

const walletState = {
  wallets: [] as MockSolanaWallet[],
  wallet: null as MockSolanaWallet | null,
  connected: false,
  publicKey: null as PublicKey | null,
  selectImpl: vi.fn<(name: string) => void>(),
  connectImpl: vi.fn<() => Promise<void>>(),
  disconnectImpl: vi.fn<() => Promise<void>>(),
  signMessageImpl: vi.fn<(msg: Uint8Array) => Promise<Uint8Array>>(),
};

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("@solana/wallet-adapter-react", () => ({
  useWallet: () => ({
    wallets: walletState.wallets,
    wallet: walletState.wallet,
    select: walletState.selectImpl,
    connect: walletState.connectImpl,
    disconnect: walletState.disconnectImpl,
    publicKey: walletState.publicKey,
    connected: walletState.connected,
    signMessage: walletState.signMessageImpl,
  }),
}));

vi.mock("wagmi", () => ({
  useAccount: () => ({
    address: undefined,
    chainId: undefined,
    isConnected: false,
  }),
  useConnect: () => ({
    connectors: [],
    connectAsync: vi.fn(),
  }),
  useDisconnect: () => ({ disconnectAsync: vi.fn() }),
  useSignMessage: () => ({ signMessageAsync: vi.fn() }),
  useSwitchChain: () => ({ switchChainAsync: vi.fn() }),
}));

function makeModal(onClose = vi.fn()) {
  return render(<ConnectWalletModal open={true} onClose={onClose} mode="link" />);
}

describe("ConnectWalletModal Solana adapter selection & switching", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const phantom: MockSolanaWallet = {
      adapter: { name: "Phantom", connected: false },
      readyState: "Installed",
    };
    const solflare: MockSolanaWallet = {
      adapter: { name: "Solflare", connected: false },
      readyState: "Installed",
    };
    walletState.wallets = [phantom, solflare];
    walletState.wallet = null;
    walletState.connected = false;
    walletState.publicKey = null;

    walletState.selectImpl.mockImplementation((name: string) => {
      walletState.wallet =
        walletState.wallets.find((w) => w.adapter.name === name) ?? null;
    });
    walletState.disconnectImpl.mockImplementation(async () => {
      if (walletState.wallet) {
        walletState.wallet.adapter.connected = false;
      }
      walletState.connected = false;
      walletState.publicKey = null;
    });
    walletState.signMessageImpl.mockResolvedValue(new Uint8Array(64));
  });

  it("connects Phantom on initial selection without same-tick WalletNotSelectedError", async () => {
    walletState.connectImpl.mockImplementation(async () => {
      if (!walletState.wallet) {
        throw new Error("WalletNotSelectedError");
      }
      walletState.wallet.adapter.connected = true;
      walletState.connected = true;
      walletState.publicKey = PHANTOM_PK;
    });

    const { rerender } = makeModal();
    fireEvent.click(screen.getByRole("button", { name: /Phantom/i }));
    rerender(<ConnectWalletModal open={true} onClose={vi.fn()} mode="link" />);

    await waitFor(() => {
      expect(walletState.selectImpl).toHaveBeenCalledWith("Phantom");
      expect(walletState.connectImpl).toHaveBeenCalledTimes(1);
      expect(
        screen.getByText(/Sign a one-time cryptographic challenge/i),
      ).toBeTruthy();
    });
  });

  it("connects Solflare on initial selection without same-tick WalletNotSelectedError", async () => {
    walletState.connectImpl.mockImplementation(async () => {
      if (!walletState.wallet) {
        throw new Error("WalletNotSelectedError");
      }
      walletState.wallet.adapter.connected = true;
      walletState.connected = true;
      walletState.publicKey = SOLFLARE_PK;
    });

    const { rerender } = makeModal();
    fireEvent.click(screen.getByRole("button", { name: /Solflare/i }));
    rerender(<ConnectWalletModal open={true} onClose={vi.fn()} mode="link" />);

    await waitFor(() => {
      expect(walletState.selectImpl).toHaveBeenCalledWith("Solflare");
      expect(walletState.connectImpl).toHaveBeenCalledTimes(1);
      expect(
        screen.getByText(/Sign a one-time cryptographic challenge/i),
      ).toBeTruthy();
    });
  });

  it("switches directly from connected Phantom to Solflare even when stale solanaConnected=true is observed", async () => {
    // Start with Phantom connected
    walletState.wallets[0].adapter.connected = true;
    walletState.wallet = walletState.wallets[0];
    walletState.connected = true;
    walletState.publicKey = PHANTOM_PK;

    const connectedAdapters: string[] = [];
    walletState.connectImpl.mockImplementation(async () => {
      const current = walletState.wallet;
      if (!current) throw new Error("WalletNotSelectedError");
      connectedAdapters.push(current.adapter.name);
      current.adapter.connected = true;
      walletState.connected = true;
      walletState.publicKey =
        current.adapter.name === "Solflare" ? SOLFLARE_PK : PHANTOM_PK;
    });

    const { rerender } = makeModal();
    fireEvent.click(screen.getByRole("button", { name: /Solflare/i }));

    expect(walletState.selectImpl).toHaveBeenCalledWith("Solflare");
    // Simulate WalletProviderBase commit where selectedSolanaWallet is now Solflare,
    // while stale solanaConnected === true is still present from the prior render.
    rerender(<ConnectWalletModal open={true} onClose={vi.fn()} mode="link" />);

    await waitFor(() => {
      expect(connectedAdapters).toEqual(["Solflare"]);
      expect(
        screen.getByText(/Sign a one-time cryptographic challenge/i),
      ).toBeTruthy();
    });
  });

  it("switches directly from connected Solflare to Phantom even when stale solanaConnected=true is observed", async () => {
    // Start with Solflare connected
    walletState.wallets[1].adapter.connected = true;
    walletState.wallet = walletState.wallets[1];
    walletState.connected = true;
    walletState.publicKey = SOLFLARE_PK;

    const connectedAdapters: string[] = [];
    walletState.connectImpl.mockImplementation(async () => {
      const current = walletState.wallet;
      if (!current) throw new Error("WalletNotSelectedError");
      connectedAdapters.push(current.adapter.name);
      current.adapter.connected = true;
      walletState.connected = true;
      walletState.publicKey =
        current.adapter.name === "Phantom" ? PHANTOM_PK : SOLFLARE_PK;
    });

    const { rerender } = makeModal();
    fireEvent.click(screen.getByRole("button", { name: /Phantom/i }));

    expect(walletState.selectImpl).toHaveBeenCalledWith("Phantom");
    rerender(<ConnectWalletModal open={true} onClose={vi.fn()} mode="link" />);

    await waitFor(() => {
      expect(connectedAdapters).toEqual(["Phantom"]);
      expect(
        screen.getByText(/Sign a one-time cryptographic challenge/i),
      ).toBeTruthy();
    });
  });

  it("cancels stale in-flight connection when selected adapter changes while pending", async () => {
    let resolvePhantomConnect!: () => void;
    const connectedAdapters: string[] = [];

    walletState.connectImpl.mockImplementation(() => {
      const current = walletState.wallet;
      if (!current) throw new Error("WalletNotSelectedError");
      connectedAdapters.push(current.adapter.name);
      return new Promise<void>((resolve) => {
        resolvePhantomConnect = () => {
          current.adapter.connected = true;
          walletState.connected = true;
          walletState.publicKey = PHANTOM_PK;
          resolve();
        };
      });
    });

    const { rerender } = makeModal();

    // 1. Click Phantom so its connect() is in-flight
    fireEvent.click(screen.getByRole("button", { name: /Phantom/i }));

    await waitFor(() => {
      expect(connectedAdapters).toEqual(["Phantom"]);
    });

    // 2. While Phantom connect() is still pending, selected adapter switches to Solflare
    walletState.selectImpl("Solflare");
    rerender(<ConnectWalletModal open={true} onClose={vi.fn()} mode="link" />);

    // 3. Resolving the stale Phantom promise must not advance the modal to connected
    resolvePhantomConnect();
    await Promise.resolve();

    expect(
      screen.queryByText(/Sign a one-time cryptographic challenge/i),
    ).toBeNull();
    expect(connectedAdapters).toEqual(["Phantom"]);
  });
});
