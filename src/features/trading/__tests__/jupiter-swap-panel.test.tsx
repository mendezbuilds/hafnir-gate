// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpotAsset } from "@/lib/market-engine";

const {
  mockSignTransaction,
  mockSendRawTransaction,
  mockConfirmTransaction,
  mockGetLatestBlockhash,
  mockGetBalance,
  mockGetParsedTokenAccountsByOwner,
  mockOpenWalletModal,
} = vi.hoisted(() => ({
  mockSignTransaction: vi.fn(),
  mockSendRawTransaction: vi.fn(),
  mockConfirmTransaction: vi.fn(),
  mockGetLatestBlockhash: vi.fn(),
  mockGetBalance: vi.fn(),
  mockGetParsedTokenAccountsByOwner: vi.fn(),
  mockOpenWalletModal: vi.fn(),
}));

const TEST_WALLET = new PublicKey("Vote111111111111111111111111111111111111111");

vi.mock("@solana/wallet-adapter-react", () => ({
  useWallet: () => ({
    publicKey: TEST_WALLET,
    connected: true,
    signTransaction: mockSignTransaction,
    sendTransaction: vi.fn(),
  }),
  useConnection: () => ({
    connection: {
      sendRawTransaction: mockSendRawTransaction,
      confirmTransaction: mockConfirmTransaction,
      getLatestBlockhash: mockGetLatestBlockhash,
      getBalance: mockGetBalance,
      getParsedTokenAccountsByOwner: mockGetParsedTokenAccountsByOwner,
    },
  }),
}));

vi.mock("@/features/wallet/components/WalletModalContext", () => ({
  useOptionalWalletModal: () => ({
    openWalletModal: mockOpenWalletModal,
    closeWalletModal: vi.fn(),
  }),
  useWalletModal: () => ({
    openWalletModal: mockOpenWalletModal,
    closeWalletModal: vi.fn(),
  }),
}));

import { JupiterSwapPanel } from "../components/JupiterSwapPanel";

const SAMPLE_SOLANA_ASSET: SpotAsset = {
  kind: "spot",
  canonicalId: "spot:solana:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  network: "solana",
  address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  addressNormalized: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  name: "USD Coin",
  symbol: "USDC",
  decimals: 6,
  metadata: { logoUrl: null, verified: true },
  primaryPoolAddress: "pool123",
  dexId: "raydium",
  priceUsd: 1,
  liquidityUsd: 1_000_000,
  volume24hUsd: 500_000,
  change24hPct: 0.1,
  bondingCurve: null,
  provider: "HAFNIR Catalog",
  updatedAt: Date.now(),
};

function renderWithQuery(ui: React.ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("JupiterSwapPanel UI & Wallet Signing Handoff", () => {
  const originalFlag = process.env.NEXT_PUBLIC_SOLANA_TRADING_ENABLED;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SOLANA_TRADING_ENABLED = "true";
    mockGetBalance.mockResolvedValue(5_000_000_000); // 5 SOL
    mockGetParsedTokenAccountsByOwner.mockResolvedValue({
      value: [
        {
          account: {
            data: {
              parsed: { info: { tokenAmount: { uiAmount: 2500 } } },
            },
          },
        },
      ],
    });
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_SOLANA_TRADING_ENABLED = originalFlag;
    vi.restoreAllMocks();
  });

  it("quotes, prepares, signs with connected wallet, confirms, and displays explorer link", async () => {
    const dummyMsg = new TransactionMessage({
      payerKey: new PublicKey(TEST_WALLET),
      recentBlockhash: "11111111111111111111111111111111" as never,
      instructions: [],
    }).compileToV0Message();
    const dummyTx = new VersionedTransaction(dummyMsg);
    const dummyTxBase64 = Buffer.from(dummyTx.serialize()).toString("base64");

    mockSignTransaction.mockResolvedValueOnce(dummyTx);
    mockSendRawTransaction.mockResolvedValueOnce("5".repeat(88));
    mockGetLatestBlockhash.mockResolvedValueOnce({
      blockhash: "11111111111111111111111111111111",
      lastValidBlockHeight: 123456,
    });
    mockConfirmTransaction.mockResolvedValueOnce({ value: { err: null } });

    const quotePayload = {
      network: "solana",
      venue: "jupiter",
      direction: "buy",
      tokenMint: SAMPLE_SOLANA_ASSET.address,
      inputMint: "So11111111111111111111111111111111111111112",
      outputMint: SAMPLE_SOLANA_ASSET.address,
      inputAmount: "100000000",
      outputAmount: "15000000",
      minOutputAmount: "14850000",
      grossSolAmount: "100000000",
      slippageBps: 100,
      priceImpactPct: 0.25,
      hafnirFeeBps: 100,
      hafnirFeeAmount: "1000000",
      feeAsset: "WSOL",
      estimatedNetworkFeeLamports: 205000,
      routeLabels: ["Raydium"],
      quotedAt: Date.now(),
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes("/api/trade/status")) {
        return new Response(
          JSON.stringify({
            enabled: true,
            network: "solana",
            feeBps: 100,
            feeConfigured: true,
            feeRecipient: TEST_WALLET.toBase58(),
            feeAccount: TEST_WALLET.toBase58(),
            reason: null,
          }),
          { status: 200 },
        );
      }
      if (u.includes("/api/trade/quote")) {
        return new Response(JSON.stringify({ quote: quotePayload }), {
          status: 200,
        });
      }
      if (u.includes("/api/trade/prepare")) {
        return new Response(
          JSON.stringify({
            tradeId: "trade_ui_1",
            serializedTransaction: dummyTxBase64,
            lastValidBlockHeight: 123456,
            quote: quotePayload,
          }),
          { status: 201 },
        );
      }
      if (u.includes("/api/trade/confirm")) {
        return new Response(
          JSON.stringify({
            trade: {
              tradeId: "trade_ui_1",
              txSignature: "5".repeat(88),
              reconciliationStatus: "reconciled",
            },
          }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    });

    renderWithQuery(
      <JupiterSwapPanel asset={SAMPLE_SOLANA_ASSET} isAuthenticated={true} />,
    );

    await waitFor(() => {
      expect(screen.getByText("Execution Ready")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Get Live Quote/i }));

    await waitFor(() => {
      expect(screen.getByText(/HAFNIR Platform Fee \(1%\)/i)).toBeTruthy();
    });

    const execBtn = screen.getByRole("button", { name: /Review & Buy USDC/i });
    fireEvent.click(execBtn);

    await waitFor(() => {
      expect(screen.getByText(/Swap Confirmed \(reconciled\)/i)).toBeTruthy();
    });
    expect(mockSignTransaction).toHaveBeenCalledTimes(1);
    expect(mockSendRawTransaction).toHaveBeenCalledTimes(1);
    expect(mockConfirmTransaction).toHaveBeenCalledWith(
      {
        signature: "5".repeat(88),
        blockhash: dummyTx.message.recentBlockhash,
        lastValidBlockHeight: BigInt(123456),
      },
      "confirmed",
    );
    expect(mockGetLatestBlockhash).not.toHaveBeenCalled();
  });

  it("supports sell direction, percentage shortcuts, and token-denominated 1% fee display", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes("/api/trade/status")) {
        return new Response(
          JSON.stringify({
            enabled: true,
            network: "solana",
            feeBps: 100,
            feeConfigured: true,
            reason: null,
          }),
          { status: 200 },
        );
      }
      if (u.includes("/api/trade/quote")) {
        return new Response(
          JSON.stringify({
            quote: {
              network: "solana",
              venue: "jupiter",
              direction: "sell",
              tokenMint: SAMPLE_SOLANA_ASSET.address,
              inputMint: SAMPLE_SOLANA_ASSET.address,
              outputMint: "So11111111111111111111111111111111111111112",
              inputAmount: "1250000000", // 1250 USDC (6 decimals)
              outputAmount: "8000000000",
              minOutputAmount: "7920000000",
              grossSolAmount: "8000000000",
              slippageBps: 100,
              priceImpactPct: 0.15,
              hafnirFeeBps: 100,
              hafnirFeeAmount: "12500000", // 12.5 USDC (6 decimals)
              feeAsset: "USDC",
              feeMint: SAMPLE_SOLANA_ASSET.address,
              swapMode: "ExactIn",
              estimatedNetworkFeeLamports: 205000,
              routeLabels: ["Orca"],
              quotedAt: Date.now(),
            },
          }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    });

    renderWithQuery(
      <JupiterSwapPanel asset={SAMPLE_SOLANA_ASSET} isAuthenticated={true} />,
    );

    await waitFor(() => {
      expect(screen.getByText("Execution Ready")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Sell USDC/i }));

    await waitFor(() => {
      const btn50 = screen.getByRole("button", { name: "50%" });
      expect((btn50 as HTMLButtonElement).disabled).toBe(false);
    });

    fireEvent.click(screen.getByRole("button", { name: "50%" }));
    fireEvent.click(screen.getByRole("button", { name: /Get Live Quote/i }));

    await waitFor(() => {
      expect(screen.getByText("12.5 USDC")).toBeTruthy();
    });
  });

  it("blocks insufficient balance, invalid slippage, and expired quotes", async () => {
    mockGetBalance.mockResolvedValue(50_000_000); // 0.05 SOL

    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes("/api/trade/status")) {
        return new Response(
          JSON.stringify({
            enabled: true,
            network: "solana",
            feeBps: 100,
            feeConfigured: true,
            reason: null,
          }),
          { status: 200 },
        );
      }
      if (u.includes("/api/trade/quote")) {
        return new Response(
          JSON.stringify({
            quote: {
              network: "solana",
              venue: "jupiter",
              direction: "buy",
              tokenMint: SAMPLE_SOLANA_ASSET.address,
              inputMint: "So11111111111111111111111111111111111111112",
              outputMint: SAMPLE_SOLANA_ASSET.address,
              inputAmount: "20000000",
              outputAmount: "3000000",
              minOutputAmount: "2970000",
              grossSolAmount: "20000000",
              slippageBps: 100,
              priceImpactPct: 0.1,
              hafnirFeeBps: 100,
              hafnirFeeAmount: "200000",
              feeAsset: "WSOL",
              feeMint: "So11111111111111111111111111111111111111112",
              swapMode: "ExactIn",
              estimatedNetworkFeeLamports: 205000,
              routeLabels: ["Raydium"],
              quotedAt: Date.now() - 45_000, // already expired (>30s)
            },
          }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    });

    renderWithQuery(
      <JupiterSwapPanel
        asset={SAMPLE_SOLANA_ASSET}
        isAuthenticated={true}
        initialAmount="0.1"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Insufficient SOL balance/i)).toBeTruthy();
    });

    // Validate slippage range
    const slippageInput = screen.getByLabelText("Custom slippage percent");
    fireEvent.change(slippageInput, { target: { value: "75" } });
    expect(screen.getByText(/Slippage must be between 0.1% and 50%/i)).toBeTruthy();
    fireEvent.change(slippageInput, { target: { value: "1" } });

    // Enter affordable amount (0.02 SOL) and get an expired quote
    const amountInput = screen.getByPlaceholderText("0.1");
    fireEvent.change(amountInput, { target: { value: "0.02" } });
    fireEvent.click(screen.getByRole("button", { name: /Get Live Quote/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Quote expired\. Refresh quote before executing\./i),
      ).toBeTruthy();
    });
    const execBtn = screen.getByRole("button", { name: /Review & Buy USDC/i });
    expect((execBtn as HTMLButtonElement).disabled).toBe(true);
  });

  it("recovers from pending confirmation via Retry Confirmation without duplicate prepare or fail", async () => {
    const dummyMsg = new TransactionMessage({
      payerKey: new PublicKey(TEST_WALLET),
      recentBlockhash: "11111111111111111111111111111111" as never,
      instructions: [],
    }).compileToV0Message();
    const dummyTx = new VersionedTransaction(dummyMsg);
    const dummyTxBase64 = Buffer.from(dummyTx.serialize()).toString("base64");

    mockSignTransaction.mockResolvedValueOnce(dummyTx);
    mockSendRawTransaction.mockResolvedValueOnce("7".repeat(88));
    mockConfirmTransaction.mockResolvedValueOnce({ value: { err: null } });

    const quotePayload = {
      network: "solana",
      venue: "jupiter",
      direction: "buy",
      tokenMint: SAMPLE_SOLANA_ASSET.address,
      inputMint: "So11111111111111111111111111111111111111112",
      outputMint: SAMPLE_SOLANA_ASSET.address,
      inputAmount: "100000000",
      outputAmount: "15000000",
      minOutputAmount: "14850000",
      grossSolAmount: "100000000",
      slippageBps: 100,
      priceImpactPct: 0.2,
      hafnirFeeBps: 100,
      hafnirFeeAmount: "1000000",
      feeAsset: "WSOL",
      feeMint: "So11111111111111111111111111111111111111112",
      swapMode: "ExactIn",
      estimatedNetworkFeeLamports: 205000,
      routeLabels: ["Raydium"],
      quotedAt: Date.now(),
    };

    let confirmCalls = 0;
    let prepareCalls = 0;
    let failCalls = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes("/api/trade/status")) {
        return new Response(
          JSON.stringify({
            enabled: true,
            network: "solana",
            feeBps: 100,
            feeConfigured: true,
            reason: null,
          }),
          { status: 200 },
        );
      }
      if (u.includes("/api/trade/quote")) {
        return new Response(JSON.stringify({ quote: quotePayload }), {
          status: 200,
        });
      }
      if (u.includes("/api/trade/prepare")) {
        prepareCalls++;
        return new Response(
          JSON.stringify({
            tradeId: "trade_pending_1",
            serializedTransaction: dummyTxBase64,
            lastValidBlockHeight: 123456,
            quote: quotePayload,
          }),
          { status: 201 },
        );
      }
      if (u.includes("/api/trade/fail")) {
        failCalls++;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (u.includes("/api/trade/confirm")) {
        confirmCalls++;
        if (confirmCalls <= 3) {
          return new Response(
            JSON.stringify({
              retryable: true,
              error: "Transaction is still pending confirmation on Solana.",
            }),
            { status: 409 },
          );
        }
        return new Response(
          JSON.stringify({
            trade: {
              tradeId: "trade_pending_1",
              txSignature: "7".repeat(88),
              reconciliationStatus: "reconciled",
            },
          }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    });

    renderWithQuery(
      <JupiterSwapPanel asset={SAMPLE_SOLANA_ASSET} isAuthenticated={true} />,
    );

    await waitFor(() => {
      expect(screen.getByText("Execution Ready")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Get Live Quote/i }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Review & Buy USDC/i })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Review & Buy USDC/i }));

    await waitFor(
      () => {
        expect(screen.getByText(/Transaction Pending Confirmation/i)).toBeTruthy();
      },
      { timeout: 6000 },
    );

    expect(prepareCalls).toBe(1);
    expect(failCalls).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: /Retry Confirmation/i }));

    await waitFor(() => {
      expect(screen.getByText(/Swap Confirmed \(reconciled\)/i)).toBeTruthy();
    });
    expect(prepareCalls).toBe(1);
    expect(failCalls).toBe(0);
  });

  it("resets stale quote when switching to a different Spot asset", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes("/api/trade/status")) {
        return new Response(
          JSON.stringify({
            enabled: true,
            network: "solana",
            feeBps: 100,
            feeConfigured: true,
            reason: null,
          }),
          { status: 200 },
        );
      }
      if (u.includes("/api/trade/quote")) {
        return new Response(
          JSON.stringify({
            quote: {
              network: "solana",
              venue: "jupiter",
              direction: "buy",
              tokenMint: SAMPLE_SOLANA_ASSET.address,
              inputMint: "So11111111111111111111111111111111111111112",
              outputMint: SAMPLE_SOLANA_ASSET.address,
              inputAmount: "100000000",
              outputAmount: "15000000",
              minOutputAmount: "14850000",
              grossSolAmount: "100000000",
              slippageBps: 100,
              priceImpactPct: 0.25,
              hafnirFeeBps: 100,
              hafnirFeeAmount: "1000000",
              feeAsset: "WSOL",
              feeMint: "So11111111111111111111111111111111111111112",
              swapMode: "ExactIn",
              estimatedNetworkFeeLamports: 205000,
              routeLabels: ["Raydium"],
              quotedAt: Date.now(),
            },
          }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <JupiterSwapPanel asset={SAMPLE_SOLANA_ASSET} isAuthenticated={true} />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Execution Ready")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Get Live Quote/i }));
    await waitFor(() => {
      expect(screen.getByText("15 USDC")).toBeTruthy();
    });

    const OTHER_ASSET: SpotAsset = {
      ...SAMPLE_SOLANA_ASSET,
      canonicalId: "spot:solana:DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
      address: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
      addressNormalized: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
      symbol: "BONK",
      name: "Bonk",
      decimals: 5,
    };

    rerender(
      <QueryClientProvider client={qc}>
        <JupiterSwapPanel asset={OTHER_ASSET} isAuthenticated={true} />
      </QueryClientProvider>,
    );

    expect(screen.queryByText("15 USDC")).toBeNull();
    expect(screen.getByText("Jupiter Swap (BONK)")).toBeTruthy();
  });
});
