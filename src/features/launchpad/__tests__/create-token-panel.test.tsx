// @vitest-environment jsdom
import {
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";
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
  mockWalletOverride,
} = vi.hoisted(() => ({
  mockSendSolTx: vi.fn(),
  mockMainnetConfirm: vi.fn(),
  mockDevnetConfirm: vi.fn(),
  mockConnectionCtor: vi.fn(),
  mockOpenWalletModal: vi.fn(),
  mockWalletOverride: { current: null as Record<string, unknown> | null },
}));

const TEST_WALLET = new PublicKey("Vote111111111111111111111111111111111111111");

vi.mock("@solana/wallet-adapter-react", () => ({
  useWallet: () =>
    mockWalletOverride.current ?? {
      publicKey: TEST_WALLET,
      connected: true,
      sendTransaction: mockSendSolTx,
    },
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
    sendRawTransaction = vi.fn(async () => "5xAdapterSignedSig111");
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

  it("passes a VersionedTransaction with synchronous serialize() to sendTransaction so wallet adapters do not receive an empty buffer", async () => {
    const blockhash = "11111111111111111111111111111111";
    const mint = await Keypair.generate();
    const legacyTx = new Transaction({
      feePayer: TEST_WALLET,
      blockhash: blockhash as never,
      lastValidBlockHeight: 777777,
    }).add(
      SystemProgram.createAccount({
        fromPubkey: TEST_WALLET,
        newAccountPubkey: mint.publicKey,
        space: 82,
        lamports: 1_461_600,
        programId: new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"),
      }),
    );
    await legacyTx.partialSign(mint);

    // Reproduce the root cause: @solana/web3.js v3 Transaction.serialize() is async,
    // so Wallet Standard's `new Uint8Array(tx.serialize(...))` yields 0 bytes ("Reached end of buffer unexpectedly").
    const buggySyncBytes = new Uint8Array(
      legacyTx.serialize({
        requireAllSignatures: false,
        verifySignatures: false,
      }) as unknown as ArrayLike<number>,
    );
    expect(buggySyncBytes.byteLength).toBe(0);

    const expectedWireBytes = await legacyTx.serialize({
      requireAllSignatures: false,
      verifySignatures: false,
    });
    const txBase64 = Buffer.from(expectedWireBytes).toString("base64");
    const sig = "6".repeat(88);

    mockSendSolTx.mockImplementationOnce(async (tx: unknown) => {
      // Wallet Standard adapter checks `"version" in tx` and calls `tx.serialize()` synchronously.
      expect(tx).toBeInstanceOf(VersionedTransaction);
      expect("version" in (tx as VersionedTransaction)).toBe(true);
      const wireBytes = (tx as VersionedTransaction).serialize();
      expect(wireBytes).toBeInstanceOf(Uint8Array);
      expect(wireBytes.byteLength).toBe(expectedWireBytes.byteLength);
      expect(Buffer.from(wireBytes).equals(Buffer.from(expectedWireBytes))).toBe(
        true,
      );
      const reparsed = VersionedTransaction.deserialize(wireBytes);
      expect(reparsed.signatures.length).toBe(2);
      expect(reparsed.signatures[1].some((b) => b !== 0)).toBe(true);
      return sig;
    });
    mockDevnetConfirm.mockResolvedValueOnce({ value: { err: null } });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/launchpad/fee-quote")) {
        return new Response(
          JSON.stringify({ amountUsd: "1.00", quoteAvailable: true }),
          { status: 200 },
        );
      }
      if (url.includes("/api/launchpad/prepare")) {
        return new Response(
          JSON.stringify({
            launchId: "launch_devnet_regression",
            chainFamily: "solana",
            network: "solana-devnet",
            cluster: "devnet",
            launchMechanism: "instant_pool",
            launchProvider: "raydium_cpmm",
            tokenMintAddress: mint.publicKey.toBase58(),
            poolAddress: "Pool111111111111111111111111111111111111111",
            curveAddress: null,
            metadataUri: "https://hafnir.app/meta.json",
            quoteMintAddress: "So11111111111111111111111111111111111111112",
            quoteSymbol: "SOL",
            serializedTransactions: [txBase64],
            transactionLabels: ["Step 1: Create SPL Token (Mint & Freeze Revoked)"],
            blockhash,
            lastValidBlockHeight: 777777,
            reviewSummary: {
              tokenName: "Regression Token",
              tokenSymbol: "REG",
              category: "community_meme",
              decimals: 9,
              initialSupply: "1000000000",
              initialLiquidity: "0.25 SOL + 80% REG",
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
            id: "launch_devnet_regression",
            tokenName: "Regression Token",
            tokenSymbol: "REG",
            tokenMintAddress: mint.publicKey.toBase58(),
            network: "solana-devnet",
          },
        }),
        { status: 200 },
      );
    });

    renderPanel();

    fireEvent.change(screen.getByPlaceholderText(/Hafnir Pepe/i), {
      target: { value: "Regression Token" },
    });
    fireEvent.change(screen.getByPlaceholderText(/HPEPE/i), {
      target: { value: "REG" },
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
    });
  });

  it("displays full transaction cost breakdown and LP token mint identification in review", async () => {
    const blockhash = "11111111111111111111111111111111";
    const txBase64 = await buildDummyLegacyTxBase64(blockhash);
    const lpMint = "AdwK9jLW9GWo2vKDzMBbaNjZKkAKVPMGBhGHakoKLzkz";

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
          launchId: "launch_cost_breakdown_1",
          chainFamily: "solana",
          network: "solana-devnet",
          cluster: "devnet",
          launchMechanism: "instant_pool",
          launchProvider: "raydium_cpmm",
          tokenMintAddress: "Mint111111111111111111111111111111111111111",
          poolAddress: "Pool111111111111111111111111111111111111111",
          curveAddress: null,
          lpMintAddress: lpMint,
          metadataUri: "https://hafnir.app/meta.json",
          quoteMintAddress: "So11111111111111111111111111111111111111112",
          quoteSymbol: "SOL",
          serializedTransactions: [txBase64],
          transactionLabels: ["Step 1"],
          blockhash,
          lastValidBlockHeight: 777777,
          costBreakdown: {
            hafnirCreationFee: {
              usd: "1.00",
              nativeAmount: "0.010000",
              nativeSymbol: "SOL",
              treasuryAddress: "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ",
              note: "One-time HAFNIR platform fee (charged once in Step 1).",
            },
            protocolPoolFee: {
              provider: "Raydium CPMM",
              nativeAmount: "1.0000",
              nativeSymbol: "SOL",
              recipientAddress: "G11FKBRaAkHAKuLCgLM6K6NUc9rTjPAznRCjZifrTQe2",
              note: "Required by Raydium CPMM devnet AmmConfig[0] during pool initialization.",
            },
            liquidityDeposit: {
              amount: "0.25",
              symbol: "SOL",
              note: "Initial pool liquidity paired with 80% COST.",
            },
            creatorInitialBuy: {
              amount: "0.5",
              symbol: "SOL",
              note: "Optional separate swap executed in Step 3.",
            },
            estimatedAccountRent: {
              nativeAmount: "0.0305",
              nativeSymbol: "SOL",
              recoverable: true,
              note: "Solana account rent.",
            },
            estimatedNetworkFee: {
              nativeAmount: "0.00017",
              nativeSymbol: "SOL",
              note: "Base + priority network fees.",
            },
          },
          reviewSummary: {
            tokenName: "Cost Token",
            tokenSymbol: "COST",
            category: "meme",
            decimals: 9,
            initialSupply: "1000000000",
            initialLiquidity: "0.25 SOL + 80% COST",
            initialBuySummary: "0.5 SOL",
            estimatedInitialBuyTokens: null,
            graduationTarget: null,
            estimatedNetworkFee: "~0.0307 SOL",
            authorityGuarantee: "Revoked",
            providerLabel: "Raydium CPMM (Instant Pool)",
          },
        }),
        { status: 201 },
      );
    });

    renderPanel();

    fireEvent.change(screen.getByPlaceholderText(/Hafnir Pepe/i), {
      target: { value: "Cost Token" },
    });
    fireEvent.change(screen.getByPlaceholderText(/HPEPE/i), {
      target: { value: "COST" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Review Launch Transaction/i }),
    );

    await screen.findByText(/Transaction Cost Breakdown/i);
    expect(screen.getByText(/HAFNIR Fee: \$1\.00/i)).toBeTruthy();
    expect(screen.getByText(/Protocol Fee \(Raydium CPMM\): 1\.0000 SOL/i)).toBeTruthy();
    expect(screen.getByText(/Liquidity Deposit: 0\.25 SOL/i)).toBeTruthy();
    expect(screen.getByText(/Optional Initial Buy: 0\.5 SOL/i)).toBeTruthy();
    expect(screen.getByText(/Account Rent \(Recoverable\): 0\.0305 SOL/i)).toBeTruthy();
    expect(screen.getByText(lpMint)).toBeTruthy();
  });

  it("surfaces nested wallet/RPC error details and step label instead of hiding behind generic Unexpected error", async () => {
    const blockhash = "11111111111111111111111111111111";
    const txBase64 = await buildDummyLegacyTxBase64(blockhash);

    const wrappedErr = Object.assign(new Error("Unexpected error"), {
      name: "WalletSendTransactionError",
      error: new Error("Simulation failed: insufficient funds for rent"),
    });
    mockSendSolTx.mockRejectedValueOnce(wrappedErr);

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
          launchId: "launch_err_surface_1",
          chainFamily: "solana",
          network: "solana-devnet",
          cluster: "devnet",
          launchMechanism: "instant_pool",
          launchProvider: "meteora_damm_v2",
          tokenMintAddress: "Mint111111111111111111111111111111111111111",
          poolAddress: "Pool111111111111111111111111111111111111111",
          curveAddress: null,
          metadataUri: "https://hafnir.app/meta.json",
          quoteMintAddress: "So11111111111111111111111111111111111111112",
          quoteSymbol: "SOL",
          serializedTransactions: [txBase64],
          transactionLabels: ["Step 1: Create SPL Token"],
          blockhash,
          lastValidBlockHeight: 777777,
          reviewSummary: {
            tokenName: "Error Surface Token",
            tokenSymbol: "ERRT",
            category: "meme",
            decimals: 9,
            initialSupply: "1000000000",
            initialLiquidity: "0.01 SOL + 80% ERRT",
            initialBuySummary: null,
            estimatedInitialBuyTokens: null,
            graduationTarget: null,
            estimatedNetworkFee: "~0.015 SOL",
            authorityGuarantee: "Revoked",
            providerLabel: "Meteora DAMM v2 (Instant Pool)",
          },
        }),
        { status: 201 },
      );
    });

    renderPanel();

    fireEvent.change(screen.getByPlaceholderText(/Hafnir Pepe/i), {
      target: { value: "Error Surface Token" },
    });
    fireEvent.change(screen.getByPlaceholderText(/HPEPE/i), {
      target: { value: "ERRT" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Review Launch Transaction/i }),
    );

    const signBtn = await screen.findByRole("button", {
      name: /Sign & Launch/i,
    });
    fireEvent.click(signBtn);

    await screen.findByText(
      /Step 1: Create SPL Token failed: Unexpected error: Simulation failed: insufficient funds for rent/i,
    );
  });

  it("recognizes Solana error #7050008 (BLOCKHASH_NOT_FOUND) as an expired blockhash", async () => {
    const blockhash = "11111111111111111111111111111111";
    const txBase64 = await buildDummyLegacyTxBase64(blockhash);

    mockSendSolTx.mockRejectedValueOnce(
      new Error("Simulation failed. Message: Solana error #7050008"),
    );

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
          launchId: "launch_7050008",
          chainFamily: "solana",
          network: "solana-devnet",
          cluster: "devnet",
          launchMechanism: "instant_pool",
          launchProvider: "meteora_damm_v2",
          tokenMintAddress: "Mint111111111111111111111111111111111111111",
          poolAddress: "Pool111111111111111111111111111111111111111",
          curveAddress: null,
          metadataUri: "https://hafnir.app/meta.json",
          quoteMintAddress: "So11111111111111111111111111111111111111112",
          quoteSymbol: "SOL",
          serializedTransactions: [txBase64],
          transactionLabels: ["Step 1: Create SPL Token"],
          blockhash,
          lastValidBlockHeight: 777777,
          reviewSummary: {
            tokenName: "Blockhash Token",
            tokenSymbol: "BHSH",
            category: "meme",
            decimals: 9,
            initialSupply: "1000000000",
            initialLiquidity: "0.01 SOL + 80% BHSH",
            initialBuySummary: null,
            estimatedInitialBuyTokens: null,
            graduationTarget: null,
            estimatedNetworkFee: "~0.015 SOL",
            authorityGuarantee: "Revoked",
            providerLabel: "Meteora DAMM v2 (Instant Pool)",
          },
        }),
        { status: 201 },
      );
    });

    renderPanel();
    fireEvent.change(screen.getByPlaceholderText(/Hafnir Pepe/i), {
      target: { value: "Blockhash Token" },
    });
    fireEvent.change(screen.getByPlaceholderText(/HPEPE/i), {
      target: { value: "BHSH" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Review Launch Transaction/i }),
    );
    const signBtn = await screen.findByRole("button", {
      name: /Sign & Launch/i,
    });
    fireEvent.click(signBtn);

    await screen.findByText(/Transaction expired before confirmation/i);
  });

  it("displays Confirmed On-Chain when transactions succeed even if /api/launchpad/confirm times out or returns non-JSON while DB is confirmed", async () => {
    window.sessionStorage.clear();
    const blockhash = "11111111111111111111111111111111";
    const txBase64 = await buildDummyLegacyTxBase64(blockhash);
    const sig = "5".repeat(88);

    mockSendSolTx.mockResolvedValueOnce(sig);
    mockDevnetConfirm.mockResolvedValueOnce({ value: { err: null } });

    const confirmedRecord = {
      id: "launch_recover_confirmed_1",
      tokenName: "Recovered Token",
      tokenSymbol: "RCVR",
      tokenMintAddress: "Mint111111111111111111111111111111111111111",
      poolAddress: "Pool111111111111111111111111111111111111111",
      network: "solana-devnet",
      launchStatus: "confirmed",
      feeStatus: "paid",
      txSignature: sig,
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/launchpad/fee-quote")) {
        return new Response(
          JSON.stringify({ amountUsd: "1.00", quoteAvailable: true }),
          { status: 200 },
        );
      }
      if (url.includes("/api/launchpad/prepare")) {
        return new Response(
          JSON.stringify({
            launchId: "launch_recover_confirmed_1",
            chainFamily: "solana",
            network: "solana-devnet",
            cluster: "devnet",
            launchMechanism: "instant_pool",
            launchProvider: "meteora_damm_v2",
            tokenMintAddress: confirmedRecord.tokenMintAddress,
            poolAddress: confirmedRecord.poolAddress,
            curveAddress: null,
            metadataUri: "https://hafnir.app/meta.json",
            quoteMintAddress: "So11111111111111111111111111111111111111112",
            quoteSymbol: "SOL",
            serializedTransactions: [txBase64],
            transactionLabels: ["Step 1: Create SPL Token"],
            blockhash,
            lastValidBlockHeight: 777777,
            reviewSummary: {
              tokenName: "Recovered Token",
              tokenSymbol: "RCVR",
              category: "meme",
              decimals: 9,
              initialSupply: "1000000000",
              initialLiquidity: "0.01 SOL + 80% RCVR",
              initialBuySummary: null,
              estimatedInitialBuyTokens: null,
              graduationTarget: null,
              estimatedNetworkFee: "~0.015 SOL",
              authorityGuarantee: "Revoked",
              providerLabel: "Meteora DAMM v2 (Instant Pool)",
            },
          }),
          { status: 201 },
        );
      }
      if (url.includes("/api/launchpad/confirm")) {
        // Simulate empty 504 gateway timeout body
        return new Response("", { status: 504 });
      }
      if (url.includes("/api/launchpad/my-launches")) {
        return new Response(JSON.stringify({ launches: [confirmedRecord] }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderPanel();
    fireEvent.change(screen.getByPlaceholderText(/Hafnir Pepe/i), {
      target: { value: "Recovered Token" },
    });
    fireEvent.change(screen.getByPlaceholderText(/HPEPE/i), {
      target: { value: "RCVR" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Review Launch Transaction/i }),
    );
    const signBtn = await screen.findByRole("button", {
      name: /Sign & Launch/i,
    });
    fireEvent.click(signBtn);

    await screen.findByText(/Recovered Token \(RCVR\) Confirmed On-Chain/i);
  });

  it("recovers confirmed launch on mount after page refresh from sessionStorage intent", async () => {
    window.sessionStorage.setItem(
      "hafnir_launchpad_intent_v1",
      JSON.stringify({
        launchIntentKey: "intent_refresh_1",
        launchId: "launch_refresh_1",
        network: "solana-devnet",
        walletAddress: TEST_WALLET.toBase58(),
      }),
    );

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/launchpad/my-launches")) {
        return new Response(
          JSON.stringify({
            launches: [
              {
                id: "launch_refresh_1",
                tokenName: "Refreshed Token",
                tokenSymbol: "RFRS",
                tokenMintAddress:
                  "Mint111111111111111111111111111111111111111",
                poolAddress: "Pool111111111111111111111111111111111111111",
                network: "solana-devnet",
                launchStatus: "confirmed",
                feeStatus: "paid",
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderPanel();
    await screen.findByText(/Refreshed Token \(RFRS\) Confirmed On-Chain/i);
  });

  it("resumes only Step 3 initial buy after Step 1 & Step 2 succeed and Step 3 fails with 3007, without re-charging fee or liquidity", async () => {
    window.sessionStorage.clear();
    const blockhash = "11111111111111111111111111111111";
    const tx1 = await buildDummyLegacyTxBase64(blockhash);
    const tx2 = await buildDummyLegacyTxBase64(blockhash);
    const tx3 = await buildDummyLegacyTxBase64(blockhash);
    const sig1 = "1".repeat(88);
    const sig2 = "2".repeat(88);
    const sig3 = "3".repeat(88);

    mockSendSolTx
      .mockResolvedValueOnce(sig1)
      .mockResolvedValueOnce(sig2)
      .mockRejectedValueOnce(new Error("AccountOwnedByWrongProgram (3007)"))
      .mockResolvedValueOnce(sig3);
    mockDevnetConfirm.mockResolvedValue({ value: { err: null } });

    const confirmedRecord = {
      id: "launch_step3_retry",
      tokenName: "Step3 Retry Token",
      tokenSymbol: "S3RT",
      tokenMintAddress: "Mint111111111111111111111111111111111111111",
      poolAddress: "Pool111111111111111111111111111111111111111",
      network: "solana-devnet",
      launchStatus: "confirmed",
      feeStatus: "paid",
      txSignature: sig2,
      setupTxSignature: sig1,
      initialBuyTxSignature: sig3,
    };

    let prepareCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/launchpad/fee-quote")) {
        return new Response(
          JSON.stringify({ amountUsd: "1.00", quoteAvailable: true }),
          { status: 200 },
        );
      }
      if (url.includes("/api/launchpad/prepare")) {
        prepareCalls += 1;
        return new Response(
          JSON.stringify({
            launchId: "launch_step3_retry",
            chainFamily: "solana",
            network: "solana-devnet",
            cluster: "devnet",
            launchMechanism: "instant_pool",
            launchProvider: "meteora_damm_v2",
            tokenMintAddress: confirmedRecord.tokenMintAddress,
            poolAddress: confirmedRecord.poolAddress,
            curveAddress: null,
            metadataUri: "https://hafnir.app/meta.json",
            quoteMintAddress: "So11111111111111111111111111111111111111112",
            quoteSymbol: "SOL",
            serializedTransactions: [tx1, tx2, tx3],
            transactionLabels: [
              "Step 1: Create SPL Token",
              "Step 2: Initialize Meteora DAMM v2 Pool",
              "Step 3: Creator Initial Buy (0.1 SOL)",
            ],
            blockhash,
            lastValidBlockHeight: 777777,
            reviewSummary: {
              tokenName: "Step3 Retry Token",
              tokenSymbol: "S3RT",
              category: "meme",
              decimals: 9,
              initialSupply: "1000000000",
              initialLiquidity: "0.01 SOL + 80% S3RT",
              initialBuySummary: "0.1 SOL",
              estimatedInitialBuyTokens: null,
              graduationTarget: null,
              estimatedNetworkFee: "~0.015 SOL",
              authorityGuarantee: "Revoked",
              providerLabel: "Meteora DAMM v2 (Instant Pool)",
            },
          }),
          { status: 201 },
        );
      }
      if (url.includes("/api/launchpad/reconcile")) {
        return new Response(JSON.stringify({ launch: confirmedRecord }), {
          status: 200,
        });
      }
      if (url.includes("/api/launchpad/confirm")) {
        return new Response(JSON.stringify({ launch: confirmedRecord }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderPanel();
    fireEvent.change(screen.getByPlaceholderText(/Hafnir Pepe/i), {
      target: { value: "Step3 Retry Token" },
    });
    fireEvent.change(screen.getByPlaceholderText(/HPEPE/i), {
      target: { value: "S3RT" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Review Launch Transaction/i }),
    );
    const signBtn = await screen.findByRole("button", {
      name: /Sign & Launch/i,
    });
    fireEvent.click(signBtn);

    await screen.findByText(/AccountOwnedByWrongProgram \(3007\)/i);
    expect(mockSendSolTx).toHaveBeenCalledTimes(3);

    // Retry: must ONLY submit Step 3 (4th call total), NOT re-prepare or re-run Step 1/Step 2
    fireEvent.click(
      await screen.findByRole("button", { name: /Sign & Launch/i }),
    );
    await screen.findByText(/Step3 Retry Token \(S3RT\) Confirmed On-Chain/i);
    expect(mockSendSolTx).toHaveBeenCalledTimes(4);
    expect(prepareCalls).toBe(1);
  });

  it("does not skip Step 2 (pool_init) at index 0 when resuming from fee-paid state and surfaces on-chain confirmTransaction errors", async () => {
    window.sessionStorage.clear();
    const blockhash = "11111111111111111111111111111111";
    const tx1 = await buildDummyLegacyTxBase64(blockhash);
    const tx2 = await buildDummyLegacyTxBase64(blockhash);
    const tx3 = await buildDummyLegacyTxBase64(blockhash);
    const sig1 = "1".repeat(88);
    const sig2 = "2".repeat(88);
    const sig3 = "3".repeat(88);

    // Step 1 succeeds, Step 2 fails on-chain (confirmTransaction returns err)
    mockSendSolTx
      .mockResolvedValueOnce(sig1)
      .mockResolvedValueOnce(sig2)
      .mockResolvedValueOnce(sig2)
      .mockResolvedValueOnce(sig3);
    mockDevnetConfirm
      .mockResolvedValueOnce({ value: { err: null } })
      .mockResolvedValueOnce({ value: { err: { InstructionError: [0, "Custom"] } } })
      .mockResolvedValueOnce({ value: { err: null } })
      .mockResolvedValueOnce({ value: { err: null } });

    const confirmedRecord = {
      id: "launch_step2_resume_index_fix",
      tokenName: "Index Fix Token",
      tokenSymbol: "IDXF",
      tokenMintAddress: "Mint111111111111111111111111111111111111111",
      poolAddress: "Pool111111111111111111111111111111111111111",
      network: "solana-devnet",
      launchStatus: "confirmed",
      feeStatus: "paid",
      txSignature: sig2,
      setupTxSignature: sig1,
      initialBuyTxSignature: sig3,
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/launchpad/fee-quote")) {
        return new Response(
          JSON.stringify({ amountUsd: "1.00", quoteAvailable: true }),
          { status: 200 },
        );
      }
      if (url.includes("/api/launchpad/prepare")) {
        return new Response(
          JSON.stringify({
            launchId: "launch_step2_resume_index_fix",
            chainFamily: "solana",
            network: "solana-devnet",
            cluster: "devnet",
            launchMechanism: "instant_pool",
            launchProvider: "meteora_damm_v2",
            tokenMintAddress: confirmedRecord.tokenMintAddress,
            poolAddress: confirmedRecord.poolAddress,
            curveAddress: null,
            metadataUri: "https://hafnir.app/meta.json",
            quoteMintAddress: "So11111111111111111111111111111111111111112",
            quoteSymbol: "SOL",
            serializedTransactions: [tx1, tx2, tx3],
            transactionLabels: [
              "Step 1: Create SPL Token",
              "Step 2: Initialize Meteora DAMM v2 Pool",
              "Step 3: Creator Initial Buy (0.1 SOL)",
            ],
            transactionStepKinds: ["setup", "pool_init", "initial_buy"],
            blockhash,
            lastValidBlockHeight: 777777,
            reviewSummary: {
              tokenName: "Index Fix Token",
              tokenSymbol: "IDXF",
              category: "meme",
              decimals: 9,
              initialSupply: "1000000000",
              initialLiquidity: "0.01 SOL + 80% IDXF",
              initialBuySummary: "0.1 SOL",
              estimatedInitialBuyTokens: null,
              graduationTarget: null,
              estimatedNetworkFee: "~0.015 SOL",
              authorityGuarantee: "Revoked",
              providerLabel: "Meteora DAMM v2 (Instant Pool)",
            },
          }),
          { status: 201 },
        );
      }
      if (url.includes("/api/launchpad/reconcile")) {
        return new Response(JSON.stringify({ launch: confirmedRecord }), {
          status: 200,
        });
      }
      if (url.includes("/api/launchpad/confirm")) {
        return new Response(JSON.stringify({ launch: confirmedRecord }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderPanel();
    fireEvent.change(screen.getByPlaceholderText(/Hafnir Pepe/i), {
      target: { value: "Index Fix Token" },
    });
    fireEvent.change(screen.getByPlaceholderText(/HPEPE/i), {
      target: { value: "IDXF" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Review Launch Transaction/i }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /Sign & Launch/i }));

    await screen.findByText(/failed on-chain/i);
    expect(mockSendSolTx).toHaveBeenCalledTimes(2);

    // Retry: Step 1 (setup) is skipped, Step 2 (pool_init) & Step 3 (initial_buy) both run!
    fireEvent.click(await screen.findByRole("button", { name: /Sign & Launch/i }));
    await screen.findByText(/Index Fix Token \(IDXF\) Confirmed On-Chain/i);
    expect(mockSendSolTx).toHaveBeenCalledTimes(4);
  });

  it("uses connected wallet.adapter.signTransaction when useWallet() connected React state is stale (avoids not connected error)", async () => {
    const txBase64 = await buildDummyLegacyTxBase64(
      "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTNT1N",
    );
    const adapterSignTx = vi.fn(async (tx: VersionedTransaction) => tx);
    const staleSendTx = vi.fn(async () => {
      throw new Error("not connected");
    });
    mockWalletOverride.current = {
      publicKey: null,
      connected: false,
      wallet: {
        adapter: {
          name: "Phantom",
          connected: true,
          publicKey: TEST_WALLET,
          signTransaction: adapterSignTx,
        },
      },
      signTransaction: undefined,
      sendTransaction: staleSendTx,
    };
    mockDevnetConfirm.mockResolvedValue({ value: { err: null } });

    const confirmedRecord = {
      id: "launch_dbc_stale_state",
      network: "solana-devnet",
      launchMechanism: "bonding_curve",
      launchProvider: "meteora_dbc",
      tokenName: "Stale State Coin",
      tokenSymbol: "SSC",
      tokenMintAddress: "MintStale1111111111111111111111111111111111",
      txSignature: "5xAdapterSignedSig111",
      launchStatus: "confirmed",
      feeStatus: "paid",
      graduated: false,
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/launchpad/fee-quote")) {
        return new Response(
          JSON.stringify({
            network: "solana-devnet",
            amountUsd: "1.00",
            nativeSymbol: "SOL",
            treasuryConfigured: true,
            treasuryAddress: "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ",
            feeRouterConfigured: true,
            bondingFactoryConfigured: false,
            quoteAvailable: true,
            amountWei: "10000000",
            amountEthFormatted: "0.01",
            ethPriceUsd: "100.00",
            unavailableReason: null,
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/launchpad/prepare")) {
        return new Response(
          JSON.stringify({
            launchId: "launch_dbc_stale_state",
            chainFamily: "solana",
            cluster: "devnet",
            launchProvider: "meteora_dbc",
            tokenMintAddress: "MintStale1111111111111111111111111111111111",
            serializedTransactions: [txBase64],
            transactionLabels: ["Launch Meteora Dynamic Bonding Curve"],
            transactionStepKinds: ["pool_init"],
            blockhash: "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTNT1N",
            lastValidBlockHeight: 777777,
            metadataUri: "https://hafnir.app/api/launchpad/metadata/1",
            reviewSummary: {
              name: "Stale State Coin",
              symbol: "SSC",
              decimals: 9,
              initialSupply: "1000000000",
              initialLiquidity: "80% Meteora DBC Curve",
              initialBuySummary: null,
              estimatedInitialBuyTokens: null,
              graduationTarget: "85 SOL",
              estimatedNetworkFee: "~0.015 SOL",
              authorityGuarantee: "Revoked",
              providerLabel: "Meteora DBC",
            },
          }),
          { status: 201 },
        );
      }
      if (url.includes("/api/launchpad/confirm")) {
        return new Response(JSON.stringify({ launch: confirmedRecord }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    try {
      renderPanel();
      fireEvent.change(screen.getByPlaceholderText(/Hafnir Pepe/i), {
        target: { value: "Stale State Coin" },
      });
      fireEvent.change(screen.getByPlaceholderText(/HPEPE/i), {
        target: { value: "SSC" },
      });
      fireEvent.click(
        screen.getByRole("button", { name: /Review Launch Transaction/i }),
      );
      fireEvent.click(await screen.findByRole("button", { name: /Sign & Launch/i }));

      await screen.findByText(/Stale State Coin \(SSC\) Confirmed On-Chain/i);
      expect(adapterSignTx).toHaveBeenCalledTimes(1);
      expect(staleSendTx).not.toHaveBeenCalled();
    } finally {
      mockWalletOverride.current = null;
    }
  });
});
