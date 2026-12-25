import {
  type Blockhash,
  PublicKey,
  SystemProgram,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DevnetDbcSwapPanel } from "../components/DevnetDbcSwapPanel";

const PAYER_PK = new PublicKey("3qssW5ztUsks9Po21CSgyAGr5bo7Afp5pdWvC9jXD3EF");
const MENDEZ_MINT = "nds5LL8q3jUGdhffrZa7crr2KPxcY9YNuNrvERVwiPt";
const MENDEZ_POOL = "7osNJAJNuvat9P37uhTWLw9W7qz8GbbdqbsAZQtdeod4";

const mockGetBalance = vi.fn();
const mockGetParsedTokenAccountsByOwner = vi.fn();
const mockSendRawTransaction = vi.fn();
const mockConfirmTransaction = vi.fn();

vi.mock("@solana/web3.js", async () => {
  const actual = await vi.importActual<typeof import("@solana/web3.js")>(
    "@solana/web3.js",
  );
  return {
    ...actual,
    Connection: vi.fn().mockImplementation(function MockConn() {
      return {
        getBalance: mockGetBalance,
        getParsedTokenAccountsByOwner: mockGetParsedTokenAccountsByOwner,
        sendRawTransaction: mockSendRawTransaction,
        confirmTransaction: mockConfirmTransaction,
      };
    }),
  };
});

const mockSignTransaction = vi.fn();

vi.mock("@solana/wallet-adapter-react", () => ({
  useWallet: () => ({
    publicKey: PAYER_PK,
    connected: true,
    wallet: { adapter: { connected: true, signTransaction: mockSignTransaction } },
    signTransaction: mockSignTransaction,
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

describe("DevnetDbcSwapPanel Post-Swap Balance & Warning Regression", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows confirmed success without a false insufficient-balance warning when remaining SOL after swap is less than the swapped amount", async () => {
    // Before swap: 0.15 SOL; after swap: 0.048 SOL (less than 0.1 SOL input)
    mockGetBalance
      .mockResolvedValueOnce(150_000_000)
      .mockResolvedValueOnce(48_000_000);
    mockGetParsedTokenAccountsByOwner
      .mockResolvedValueOnce({ value: [] })
      .mockResolvedValueOnce({
        value: [
          {
            account: {
              data: {
                parsed: { info: { tokenAmount: { amount: "4542491858400000" } } },
              },
            },
          },
        ],
      });

    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: PAYER_PK,
        toPubkey: PAYER_PK,
        lamports: 1000,
      }),
    );
    tx.feePayer = PAYER_PK;
    tx.recentBlockhash = "11111111111111111111111111111111" as Blockhash;
    const rawBytes = await tx.serialize({
      requireAllSignatures: false,
      verifySignatures: false,
    });
    const txBase64 = Buffer.from(rawBytes).toString("base64");

    mockSignTransaction.mockImplementation(
      async (vtx: VersionedTransaction) => vtx,
    );
    mockSendRawTransaction.mockResolvedValue("5MockDevnetSig1111111111111111");
    mockConfirmTransaction.mockResolvedValue({ value: { err: null } });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/trade/devnet-dbc/prepare")) {
          return new Response(
            JSON.stringify({
              network: "solana-devnet",
              tradeId: "tr_devnet_bal_1",
              transactionBase64: txBase64,
              blockhash: "11111111111111111111111111111111",
              lastValidBlockHeight: 12345,
              quote: {
                network: "solana-devnet",
                poolAddress: MENDEZ_POOL,
                configAddress: "7sNn4Xd8SFxEEKkKPwqg64udEqNHKLw5gA4WBfBb2yfa",
                baseMint: MENDEZ_MINT,
                quoteMint: "So11111111111111111111111111111111111111112",
                direction: "buy",
                inputAmountRaw: "100000000",
                outputAmountRaw: "4542491858400000",
                minimumAmountOutRaw: "4497066939800000",
                tradingFeeRaw: "800000",
                protocolFeeRaw: "200000",
                referralFeeRaw: "0",
                slippageBps: 100,
                priceImpactPct: 0.86,
              },
              simulation: { ok: true, error: null },
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <DevnetDbcSwapPanel
          token={{
            launchId: "launch_mendez",
            network: "solana-devnet",
            tokenMintAddress: MENDEZ_MINT,
            tokenName: "MENDEZ",
            tokenSymbol: "MENDEZ",
            decimals: 9,
            imageUrl: null,
            poolAddress: MENDEZ_POOL,
            initialSupply: "1000000000",
            creatorWallet: PAYER_PK.toBase58(),
            launchProvider: "meteora-dbc",
            txSignature: null,
            confirmedAt: null,
          }}
          poolAddress={MENDEZ_POOL}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Bal: 0\.15 SOL/)).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText("Amount in SOL"), {
      target: { value: "0.1" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Buy MENDEZ on Devnet" }),
    );

    await waitFor(() => {
      expect(screen.getByText("Devnet Swap Confirmed")).toBeTruthy();
    });

    // Must NOT show false insufficient-balance warning after confirmed swap
    expect(screen.queryByText(/Insufficient Devnet/i)).toBeNull();
  });
});
