// @vitest-environment jsdom
import { Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreateTokenPanel } from "../components/CreateTokenPanel";

const {
  mockSendSolTx,
  mockMainnetConfirm,
  mockDevnetConfirm,
  mockConnectionCtor,
  mockOpenWalletModal,
} = vi.hoisted(() => ({
  mockSendSolTx: vi.fn(),
  mockMainnetConfirm: vi.fn(),
  mockDevnetConfirm: vi.fn(),
  mockConnectionCtor: vi.fn(),
  mockOpenWalletModal: vi.fn(),
}));

const TEST_WALLET = new PublicKey("Vote111111111111111111111111111111111111111");

vi.mock("@solana/wallet-adapter-react", () => ({
  useWallet: () => ({
    publicKey: TEST_WALLET,
    connected: true,
    sendTransaction: mockSendSolTx,
  }),
  useConnection: () => ({
    connection: {
      rpcEndpoint: "https://mainnet-provider.example.test",
      confirmTransaction: mockMainnetConfirm,
    },
  }),
}));

vi.mock("@solana/web3.js", async () => {
  const actual =
    await vi.importActual<typeof import("@solana/web3.js")>("@solana/web3.js");
  class MockConnection {
    rpcEndpoint: string;
    confirmTransaction = mockDevnetConfirm;
    constructor(endpoint: string) {
      this.rpcEndpoint = endpoint;
      mockConnectionCtor(endpoint);
    }
  }
  return {
    ...actual,
    Connection: MockConnection,
  };
});

vi.mock("wagmi", () => ({
  useAccount: () => ({
    address: undefined,
    isConnected: false,
    chainId: undefined,
  }),
  useSwitchChain: () => ({ switchChainAsync: vi.fn() }),
  useSendTransaction: () => ({ sendTransactionAsync: vi.fn() }),
}));

vi.mock("@/features/network/NetworkContext", () => ({
  useGlobalNetwork: () => ({ activeNetwork: "solana" }),
}));

vi.mock("@/features/wallet/components/WalletProviders", () => ({
  useWalletModal: () => ({ openWalletModal: mockOpenWalletModal }),
}));

async function buildDummyLegacyTxBase64(blockhash: string): Promise<string> {
  const recipient = (await Keypair.generate()).publicKey;
  const tx = new Transaction({
    feePayer: TEST_WALLET,
    blockhash: blockhash as never,
    lastValidBlockHeight: 777777,
  }).add(
    SystemProgram.transfer({
      fromPubkey: TEST_WALLET,
      toPubkey: recipient,
      lamports: 1,
    }),
  );
  const bytes = await tx.serialize({
    requireAllSignatures: false,
    verifySignatures: false,
  });
  return Buffer.from(bytes).toString("base64");
}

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

describe("CreateTokenPanel RPC & blockheight confirmation", () => {
  const originalDevnetRpc = process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL =
      "https://devnet-custom.example.test";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalDevnetRpc === undefined) {
      delete process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL;
    } else {
      process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL = originalDevnetRpc;
    }
  });

  it("uses Devnet RPC and blockheight-bounded confirmTransaction for solana-devnet launches", async () => {
    const blockhash = "11111111111111111111111111111111";
    const txBase64 = await buildDummyLegacyTxBase64(blockhash);
    const sig = "5".repeat(88);

    mockSendSolTx.mockResolvedValueOnce(sig);
    mockDevnetConfirm.mockResolvedValueOnce({ value: { err: null } });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/launchpad/prepare")) {
        return new Response(
          JSON.stringify({
            launchId: "launch_devnet_1",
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
            lastValidBlockHeight: 777777,
            reviewSummary: {
              tokenName: "Test Token",
              tokenSymbol: "TEST",
              category: "meme",
              decimals: 9,
              initialSupply: "1000000000",
              initialLiquidity: "0.25 SOL + 80% TEST",
              initialBuySummary: null,
              estimatedInitialBuyTokens: null,
              graduationTarget: "N/A",
              estimatedNetworkFee: "~0.02 SOL",
              authorityGuarantee: "Revoked",
              providerLabel: "Raydium CPMM (Instant Pool)",
            },
          }),
          { status: 201 },
        );
      }
      return new Response(
        JSON.stringify({
          launch: {
            id: "launch_devnet_1",
            network: "solana-devnet",
            tokenName: "Test Token",
            tokenSymbol: "TEST",
            tokenMintAddress: "Mint111111111111111111111111111111111111111",
            poolAddress: "Pool111111111111111111111111111111111111111",
            curveAddress: null,
            txSignature: sig,
          },
        }),
        { status: 200 },
      );
    });

    renderPanel();

    fireEvent.change(screen.getByPlaceholderText(/Hafnir Pepe/i), {
      target: { value: "Test Token" },
    });
    fireEvent.change(screen.getByPlaceholderText(/HPEPE/i), {
      target: { value: "TEST" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: /Review Launch Transaction/i }),
    );

    const signBtn = await screen.findByRole("button", {
      name: /Sign & Launch/i,
    });
    fireEvent.click(signBtn);

    await waitFor(() => {
      expect(mockDevnetConfirm).toHaveBeenCalledWith(
        {
          signature: sig,
          blockhash,
          lastValidBlockHeight: BigInt(777777),
        },
        "confirmed",
      );
    });

    expect(mockConnectionCtor).toHaveBeenCalledWith(
      "https://devnet-custom.example.test",
    );
    expect(mockMainnetConfirm).not.toHaveBeenCalled();
  });

  it("reuses ConnectionProvider mainnet connection and surfaces blockheight expiry clearly", async () => {
    const blockhash = "11111111111111111111111111111111";
    const txBase64 = await buildDummyLegacyTxBase64(blockhash);
    const sig = "6".repeat(88);

    mockSendSolTx.mockResolvedValueOnce(sig);
    const expiredErr = new Error("Signature has expired: block height exceeded.");
    expiredErr.name = "TransactionExpiredBlockheightExceededError";
    mockMainnetConfirm.mockRejectedValueOnce(expiredErr);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/launchpad/fee-quote")) {
        return new Response(
          JSON.stringify({ amountUsd: "1.00", quoteAvailable: true }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          launchId: "launch_mainnet_1",
          chainFamily: "solana",
          network: "solana",
          cluster: "mainnet-beta",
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
          lastValidBlockHeight: 888888,
          reviewSummary: {
            tokenName: "Main Token",
            tokenSymbol: "MAIN",
            category: "meme",
            decimals: 9,
            initialSupply: "1000000000",
            initialLiquidity: "0.25 SOL + 80% MAIN",
            initialBuySummary: null,
            estimatedInitialBuyTokens: null,
            graduationTarget: "N/A",
            estimatedNetworkFee: "~0.02 SOL",
            authorityGuarantee: "Revoked",
            providerLabel: "Raydium CPMM (Instant Pool)",
          },
        }),
        { status: 201 },
      );
    });

    renderPanel();

    fireEvent.change(screen.getByPlaceholderText(/Hafnir Pepe/i), {
      target: { value: "Main Token" },
    });
    fireEvent.change(screen.getByPlaceholderText(/HPEPE/i), {
      target: { value: "MAIN" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: /Review Launch Transaction/i }),
    );

    const signBtn = await screen.findByRole("button", {
      name: /Sign & Launch/i,
    });
    fireEvent.click(signBtn);

    await waitFor(() => {
      expect(
        screen.getByText(/Transaction expired before confirmation/i),
      ).toBeTruthy();
    });

    expect(mockMainnetConfirm).toHaveBeenCalledWith(
      {
        signature: sig,
        blockhash,
        lastValidBlockHeight: BigInt(888888),
      },
      "confirmed",
    );
    expect(mockConnectionCtor).not.toHaveBeenCalled();
    expect(mockDevnetConfirm).not.toHaveBeenCalled();
  });
});
