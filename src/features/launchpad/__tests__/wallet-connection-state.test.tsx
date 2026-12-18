// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CreateTokenPanel } from "../components/CreateTokenPanel";

const {
  mockSendSolTx,
  mockDevnetConfirm,
  mockOpenWalletModal,
  walletState,
  evmState,
} = vi.hoisted(() => ({
  mockSendSolTx: vi.fn(),
  mockDevnetConfirm: vi.fn(),
  mockOpenWalletModal: vi.fn(),
  walletState: {
    publicKey: null as PublicKey | null,
    connected: false,
    connecting: false,
    wallet: null as { adapter: { connected: boolean; publicKey: PublicKey | null } } | null,
  },
  evmState: {
    address: undefined as string | undefined,
    isConnected: false,
    chainId: undefined as number | undefined,
  },
}));

const TEST_SOL_PUBKEY = new PublicKey("Vote111111111111111111111111111111111111111");
const TEST_EVM_ADDR = "0x1111111111111111111111111111111111111111";

vi.mock("@solana/wallet-adapter-react", () => ({
  useWallet: () => ({
    publicKey: walletState.publicKey,
    connected: walletState.connected,
    connecting: walletState.connecting,
    wallet: walletState.wallet,
    sendTransaction: mockSendSolTx,
  }),
  useConnection: () => ({
    connection: {
      rpcEndpoint: "https://mainnet-provider.example.test",
      confirmTransaction: vi.fn(),
    },
  }),
}));

vi.mock("@solana/web3.js", async () => {
  const actual =
    await vi.importActual<typeof import("@solana/web3.js")>("@solana/web3.js");
  class MockConnection {
    confirmTransaction = mockDevnetConfirm;
  }
  return { ...actual, Connection: MockConnection };
});

vi.mock("wagmi", () => ({
  useAccount: () => evmState,
  useSwitchChain: () => ({ switchChainAsync: vi.fn() }),
  useSendTransaction: () => ({ sendTransactionAsync: vi.fn() }),
}));

vi.mock("@/features/network/NetworkContext", () => ({
  useGlobalNetwork: () => ({ activeNetwork: "solana" }),
}));

vi.mock("@/features/wallet/components/WalletProviders", () => ({
  useWalletModal: () => ({ openWalletModal: mockOpenWalletModal }),
}));

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <CreateTokenPanel onLaunchConfirmed={vi.fn()} />
    </QueryClientProvider>,
  );
}

describe("CreateTokenPanel wallet connection state regressions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    walletState.publicKey = null;
    walletState.connected = false;
    walletState.connecting = false;
    walletState.wallet = null;
    evmState.address = undefined;
    evmState.isConnected = false;
    evmState.chainId = undefined;

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ amountUsd: "1.00", quoteAvailable: true }), {
        status: 200,
      }),
    );
  });

  it("enables autoConnect and reconnectOnMount in WalletProviders for page refresh persistence", () => {
    const src = fs.readFileSync(
      path.join(
        process.cwd(),
        "src/features/wallet/components/WalletProviders.tsx",
      ),
      "utf8",
    );
    expect(src).toContain("autoConnect={true}");
    expect(src).toContain("reconnectOnMount={true}");
  });

  it("shows Connect Wallet when disconnected, updates when connected, and handles disconnect/reconnect", () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <CreateTokenPanel onLaunchConfirmed={vi.fn()} />
      </QueryClientProvider>,
    );

    expect(screen.getByRole("button", { name: /^Connect Wallet$/i })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Connect Wallet & Review/i }),
    ).toBeTruthy();

    // Connect Solana wallet
    walletState.publicKey = TEST_SOL_PUBKEY;
    walletState.connected = true;
    rerender(
      <QueryClientProvider client={client}>
        <CreateTokenPanel onLaunchConfirmed={vi.fn()} />
      </QueryClientProvider>,
    );

    expect(screen.getByText(/Vote11\.\.\.111111/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Switch Wallet/i })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Review Launch Transaction/i }),
    ).toBeTruthy();

    // Disconnect
    walletState.publicKey = null;
    walletState.connected = false;
    rerender(
      <QueryClientProvider client={client}>
        <CreateTokenPanel onLaunchConfirmed={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(screen.getByRole("button", { name: /^Connect Wallet$/i })).toBeTruthy();

    // Reconnect
    walletState.publicKey = TEST_SOL_PUBKEY;
    walletState.connected = true;
    rerender(
      <QueryClientProvider client={client}>
        <CreateTokenPanel onLaunchConfirmed={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(screen.getByRole("button", { name: /Switch Wallet/i })).toBeTruthy();
  });

  it("immediately recognizes an already-connected wallet on page load (including adapter fallback)", () => {
    walletState.publicKey = null;
    walletState.connected = false;
    walletState.wallet = {
      adapter: { connected: true, publicKey: TEST_SOL_PUBKEY },
    };

    renderPanel();

    expect(screen.getByText(/Vote11\.\.\.111111/i)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Review Launch Transaction/i }),
    ).toBeTruthy();
  });

  it("updates displayed wallet state when switching between Solana and Robinhood networks", () => {
    walletState.publicKey = TEST_SOL_PUBKEY;
    walletState.connected = true;
    evmState.address = TEST_EVM_ADDR;
    evmState.isConnected = true;
    evmState.chainId = 4663;

    renderPanel();
    expect(screen.getByText(/Solana Wallet:/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Robinhood$/i }));
    expect(screen.getByText(/EVM Wallet:/i)).toBeTruthy();
    expect(screen.getByText(/0x1111\.\.\.111111/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Sol Devnet/i }));
    expect(screen.getByText(/Solana Wallet:/i)).toBeTruthy();
  });

  it("executes full launch action with connected Devnet wallet", async () => {
    walletState.publicKey = TEST_SOL_PUBKEY;
    walletState.connected = true;

    const blockhash = "11111111111111111111111111111111";
    const tx = new Transaction({
      feePayer: TEST_SOL_PUBKEY,
      blockhash: blockhash as never,
      lastValidBlockHeight: 555555,
    }).add(
      SystemProgram.transfer({
        fromPubkey: TEST_SOL_PUBKEY,
        toPubkey: (await Keypair.generate()).publicKey,
        lamports: 1,
      }),
    );
    const txBase64 = Buffer.from(
      await tx.serialize({ requireAllSignatures: false, verifySignatures: false }),
    ).toString("base64");
    const sig = "7".repeat(88);

    mockSendSolTx.mockResolvedValueOnce(sig);
    mockDevnetConfirm.mockResolvedValueOnce({ value: { err: null } });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/launchpad/fee-quote")) {
        return new Response(JSON.stringify({ amountUsd: "1.00", quoteAvailable: true }), {
          status: 200,
        });
      }
      if (url.includes("/api/launchpad/prepare")) {
        return new Response(
          JSON.stringify({
            launchId: "launch_devnet_wallet_test",
            chainFamily: "solana",
            network: "solana-devnet",
            cluster: "devnet",
            launchMechanism: "instant_pool",
            launchProvider: "raydium_cpmm",
            tokenMintAddress: "Mint111111111111111111111111111111111111111",
            poolAddress: "Pool111111111111111111111111111111111111111",
            curveAddress: null,
            metadataUri: "https://hafnir.app/meta.json",
            quoteMintAddress: "So11111111111111111111111111111111111111112",
            quoteSymbol: "SOL",
            serializedTransactions: [txBase64],
            transactionLabels: ["Create Mint & Pool"],
            blockhash,
            lastValidBlockHeight: 555555,
            reviewSummary: {
              tokenName: "Devnet Wallet Token",
              tokenSymbol: "DWT",
              category: "community_meme",
              decimals: 9,
              initialSupply: "1000000000",
              initialLiquidity: "0.25 SOL + 80% DWT",
              initialBuySummary: null,
              estimatedInitialBuyTokens: null,
              graduationTarget: null,
              estimatedNetworkFee: "~0.02 SOL",
              authorityGuarantee: "Revoked",
              providerLabel: "Raydium CPMM",
            },
          }),
          { status: 201 },
        );
      }
      return new Response(
        JSON.stringify({
          launch: {
            id: "launch_devnet_wallet_test",
            network: "solana-devnet",
            tokenName: "Devnet Wallet Token",
            tokenSymbol: "DWT",
            tokenMintAddress: "Mint111111111111111111111111111111111111111",
            poolAddress: "Pool111111111111111111111111111111111111111",
            txSignature: sig,
          },
        }),
        { status: 200 },
      );
    });

    renderPanel();

    fireEvent.change(screen.getByPlaceholderText(/Hafnir Pepe/i), {
      target: { value: "Devnet Wallet Token" },
    });
    fireEvent.change(screen.getByPlaceholderText(/HPEPE/i), {
      target: { value: "DWT" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Review Launch Transaction/i }),
    );

    const signBtn = await screen.findByRole("button", {
      name: /Sign & Launch/i,
    });
    fireEvent.click(signBtn);

    await waitFor(() => {
      expect(mockSendSolTx).toHaveBeenCalledTimes(1);
      expect(mockDevnetConfirm).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText(/Confirmed On-Chain/i)).toBeTruthy();
  });
});
