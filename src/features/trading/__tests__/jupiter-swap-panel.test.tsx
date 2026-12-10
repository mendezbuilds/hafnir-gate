// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpotAsset } from "@/lib/market-engine";

const { mockSignTransaction, mockSendRawTransaction, mockConfirmTransaction, mockGetLatestBlockhash, mockOpenWalletModal } =
  vi.hoisted(() => ({
    mockSignTransaction: vi.fn(),
    mockSendRawTransaction: vi.fn(),
    mockConfirmTransaction: vi.fn(),
    mockGetLatestBlockhash: vi.fn(),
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
});
