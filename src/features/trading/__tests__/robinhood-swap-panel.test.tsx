// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getAddress } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpotAsset } from "@/lib/market-engine";

const {
  mockUseAccount,
  mockUseChainId,
  mockUseBalance,
  mockUseReadContract,
  mockSendTransactionAsync,
  mockSwitchChainAsync,
  mockWaitForTransactionReceipt,
  mockPublicClientCall,
  mockOpenWalletModal,
} = vi.hoisted(() => ({
  mockUseAccount: vi.fn(),
  mockUseChainId: vi.fn(),
  mockUseBalance: vi.fn(),
  mockUseReadContract: vi.fn(),
  mockSendTransactionAsync: vi.fn(),
  mockSwitchChainAsync: vi.fn(),
  mockWaitForTransactionReceipt: vi.fn(),
  mockPublicClientCall: vi.fn(),
  mockOpenWalletModal: vi.fn(),
}));

vi.mock("wagmi", () => ({
  useAccount: () => mockUseAccount(),
  useChainId: () => mockUseChainId(),
  useBalance: () => mockUseBalance(),
  useReadContract: () => mockUseReadContract(),
  useSendTransaction: () => ({ sendTransactionAsync: mockSendTransactionAsync }),
  useSwitchChain: () => ({ switchChainAsync: mockSwitchChainAsync }),
  usePublicClient: () => ({
    waitForTransactionReceipt: mockWaitForTransactionReceipt,
    call: mockPublicClientCall,
  }),
}));

vi.mock("@/features/wallet/components/WalletModalContext", () => ({
  useOptionalWalletModal: () => ({
    openWalletModal: mockOpenWalletModal,
    closeWalletModal: vi.fn(),
  }),
}));

import { RobinhoodSwapPanel } from "../components/RobinhoodSwapPanel";

const TEST_WALLET = getAddress("0xA11CE00000000000000000000000000000000001");
const TEST_ROUTER = getAddress("0x9999999999999999999999999999999999999999");
const TEST_TOKEN = getAddress("0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168");
const APPROVAL_HASH =
  "0x1111111111111111111111111111111111111111111111111111111111111111" as const;
const SWAP_HASH =
  "0x2222222222222222222222222222222222222222222222222222222222222222" as const;

const SAMPLE_RH_ASSET: SpotAsset = {
  kind: "spot",
  canonicalId: `spot:robinhood:${TEST_TOKEN.toLowerCase()}`,
  network: "robinhood",
  address: TEST_TOKEN,
  addressNormalized: TEST_TOKEN.toLowerCase(),
  name: "USDG Token",
  symbol: "USDG",
  decimals: 18,
  metadata: { logoUrl: null, verified: true },
  primaryPoolAddress: "0x3000000000000000000000000000000000000001",
  dexId: "uniswap_v3",
  priceUsd: 1,
  liquidityUsd: 250_000,
  volume24hUsd: 80_000,
  change24hPct: 1.5,
  bondingCurve: null,
  provider: "Robinhood Chain RPC",
  updatedAt: Date.now(),
};

function renderWithQuery(ui: React.ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

function makeQuotePayload(direction: "buy" | "sell" = "buy") {
  return {
    network: "robinhood" as const,
    chainId: 4663 as const,
    venue: "uniswap_v3" as const,
    direction,
    tokenAddress: TEST_TOKEN,
    poolAddress: "0x3000000000000000000000000000000000000001",
    feeTier: 3000,
    inputToken: direction === "buy" ? "ETH" : TEST_TOKEN,
    outputToken: direction === "buy" ? TEST_TOKEN : "ETH",
    grossInputAmount: "10000000000000000",
    netSwapInputAmount: "9900000000000000",
    expectedOutputAmount: "5000000000000000000",
    minOutputAmount: "4950000000000000000",
    hafnirFeeBps: 100,
    hafnirFeeAmountEth: "100000000000000",
    feeAsset: "ETH" as const,
    slippageBps: 100,
    priceImpactPct: 0.15,
    estimatedGasUnits: "185000",
    estimatedNetworkFeeWei: "18500000000000",
    quotedAt: Date.now(),
  };
}

describe("RobinhoodSwapPanel UI & Wallet Lifecycle", () => {
  const originalFlag = process.env.NEXT_PUBLIC_ROBINHOOD_TRADING_ENABLED;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_ROBINHOOD_TRADING_ENABLED = "true";

    mockUseAccount.mockReturnValue({
      address: TEST_WALLET,
      isConnected: true,
    });
    mockUseChainId.mockReturnValue(4663);
    mockUseBalance.mockReturnValue({
      data: { value: BigInt("5000000000000000000") }, // 5 ETH
    });
    mockUseReadContract.mockReturnValue({
      data: BigInt("1000000000000000000000"), // 1000 USDG
    });
    mockWaitForTransactionReceipt.mockResolvedValue({
      status: "success",
      blockNumber: BigInt(12345),
    });
    mockPublicClientCall.mockResolvedValue({ data: "0x" });
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_ROBINHOOD_TRADING_ENABLED = originalFlag;
    vi.restoreAllMocks();
  });

  it("supports Buy/Sell switching, live quote retrieval, and refresh", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("/api/trade/status")) {
        return new Response(
          JSON.stringify({
            enabled: true,
            network: "robinhood",
            chainId: 4663,
            feeBps: 100,
            feeConfigured: true,
            feeRouterAddress: TEST_ROUTER,
            reason: null,
          }),
          { status: 200 },
        );
      }
      if (u.includes("/api/trade/quote")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          direction?: "buy" | "sell";
        };
        return new Response(
          JSON.stringify({ quote: makeQuotePayload(body.direction ?? "buy") }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(
      <RobinhoodSwapPanel asset={SAMPLE_RH_ASSET} isAuthenticated={true} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Get Live Quote/i }));
    await waitFor(() => {
      expect(screen.getByText(/^5 USDG$/i)).toBeInTheDocument();
      expect(screen.getByText(/^0\.0001 ETH$/i)).toBeInTheDocument();
    });

    // Switch to Sell and request quote
    fireEvent.click(screen.getByRole("button", { name: /Sell USDG/i }));
    fireEvent.click(screen.getByRole("button", { name: /Get Live Quote/i }));

    await waitFor(() => {
      expect(screen.getByText(/^5 ETH$/i)).toBeInTheDocument();
    });
  });

  it("detects wrong chain, disconnected wallet, and insufficient ETH/token balances", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL) => {
        if (String(url).includes("/api/trade/status")) {
          return new Response(
            JSON.stringify({
              enabled: true,
              network: "robinhood",
              chainId: 4663,
              feeBps: 100,
              feeConfigured: true,
              feeRouterAddress: TEST_ROUTER,
              reason: null,
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ quote: makeQuotePayload("buy") }), {
          status: 200,
        });
      }),
    );

    // Wrong chain
    mockUseChainId.mockReturnValue(1);
    const { rerender } = renderWithQuery(
      <RobinhoodSwapPanel asset={SAMPLE_RH_ASSET} isAuthenticated={true} />,
    );
    expect(
      screen.getByText(/Switch to Robinhood Chain \(4663\) to sign swaps/i),
    ).toBeInTheDocument();

    // Disconnected wallet
    mockUseAccount.mockReturnValue({ address: undefined, isConnected: false });
    mockUseChainId.mockReturnValue(4663);
    rerender(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <RobinhoodSwapPanel asset={SAMPLE_RH_ASSET} isAuthenticated={true} />
      </QueryClientProvider>,
    );
    const connectBtn = screen.getByRole("button", { name: /Connect EVM Wallet/i });
    fireEvent.click(connectBtn);
    expect(mockOpenWalletModal).toHaveBeenCalled();

    // Insufficient ETH on buy & insufficient token on sell
    mockUseAccount.mockReturnValue({ address: TEST_WALLET, isConnected: true });
    mockUseBalance.mockReturnValue({ data: { value: BigInt(100) } });
    mockUseReadContract.mockReturnValue({ data: BigInt(100) });
    rerender(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <RobinhoodSwapPanel asset={SAMPLE_RH_ASSET} isAuthenticated={true} />
      </QueryClientProvider>,
    );
    expect(screen.getByText(/Insufficient ETH balance/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Sell USDG/i }));
    expect(screen.getByText(/Insufficient USDG balance/i)).toBeInTheDocument();
  });

  it("executes Sell approval flow -> swap -> confirmation and displays Blockscout link", async () => {
    mockSendTransactionAsync
      .mockResolvedValueOnce(APPROVAL_HASH)
      .mockResolvedValueOnce(SWAP_HASH);

    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("/api/trade/status")) {
        return new Response(
          JSON.stringify({
            enabled: true,
            network: "robinhood",
            chainId: 4663,
            feeBps: 100,
            feeConfigured: true,
            feeRouterAddress: TEST_ROUTER,
            reason: null,
          }),
          { status: 200 },
        );
      }
      if (u.includes("/api/trade/quote")) {
        return new Response(
          JSON.stringify({ quote: makeQuotePayload("sell") }),
          { status: 200 },
        );
      }
      if (u.includes("/api/trade/prepare")) {
        return new Response(
          JSON.stringify({
            tradeId: "evm_trade_sell_1",
            chainId: 4663,
            userWallet: TEST_WALLET,
            approvalTx: {
              to: TEST_TOKEN,
              data: "0x095ea7b3",
              value: "0",
              chainId: 4663,
              label: "Approve",
            },
            swapTx: {
              to: TEST_ROUTER,
              data: "0xabcdef01",
              value: "0",
              chainId: 4663,
              label: "Swap",
            },
            quote: makeQuotePayload("sell"),
          }),
          { status: 201 },
        );
      }
      if (u.includes("/api/trade/confirm")) {
        return new Response(
          JSON.stringify({
            trade: {
              tradeId: "evm_trade_sell_1",
              txHash: SWAP_HASH,
              reconciliationStatus: "reconciled",
            },
          }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(
      <RobinhoodSwapPanel asset={SAMPLE_RH_ASSET} isAuthenticated={true} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Sell USDG/i }));
    fireEvent.click(screen.getByRole("button", { name: /Get Live Quote/i }));

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Review & Sell USDG/i }),
      ).not.toBeDisabled();
    });

    // Double-click protection: only 1 prepare call should be issued
    const execBtn = screen.getByRole("button", { name: /Review & Sell USDG/i });
    fireEvent.click(execBtn);
    fireEvent.click(execBtn);

    await waitFor(() => {
      expect(screen.getByText(/Swap Confirmed \(reconciled\)/i)).toBeInTheDocument();
    });

    const prepareCalls = fetchMock.mock.calls.filter(([u]) =>
      String(u).includes("/api/trade/prepare"),
    );
    expect(prepareCalls).toHaveLength(1);
    expect(mockSendTransactionAsync).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("link", { name: /View on Blockscout/i })).toHaveAttribute(
      "href",
      expect.stringContaining(SWAP_HASH),
    );
  });

  it("handles rejected approval without requesting swap signature and reports failure", async () => {
    mockSendTransactionAsync.mockRejectedValueOnce(
      new Error("User rejected the request."),
    );

    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("/api/trade/status")) {
        return new Response(
          JSON.stringify({
            enabled: true,
            network: "robinhood",
            chainId: 4663,
            feeBps: 100,
            feeConfigured: true,
            feeRouterAddress: TEST_ROUTER,
            reason: null,
          }),
          { status: 200 },
        );
      }
      if (u.includes("/api/trade/quote")) {
        return new Response(
          JSON.stringify({ quote: makeQuotePayload("sell") }),
          { status: 200 },
        );
      }
      if (u.includes("/api/trade/prepare")) {
        return new Response(
          JSON.stringify({
            tradeId: "evm_trade_rej_1",
            chainId: 4663,
            userWallet: TEST_WALLET,
            approvalTx: {
              to: TEST_TOKEN,
              data: "0x095ea7b3",
              value: "0",
              chainId: 4663,
              label: "Approve",
            },
            swapTx: {
              to: TEST_ROUTER,
              data: "0xabcdef01",
              value: "0",
              chainId: 4663,
              label: "Swap",
            },
          }),
          { status: 201 },
        );
      }
      if (u.includes("/api/trade/fail")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(
      <RobinhoodSwapPanel asset={SAMPLE_RH_ASSET} isAuthenticated={true} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Sell USDG/i }));
    fireEvent.click(screen.getByRole("button", { name: /Get Live Quote/i }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Review & Sell USDG/i }),
      ).not.toBeDisabled(),
    );

    fireEvent.click(screen.getByRole("button", { name: /Review & Sell USDG/i }));

    await waitFor(() => {
      expect(screen.getByText(/User rejected the request/i)).toBeInTheDocument();
    });
    expect(mockSendTransactionAsync).toHaveBeenCalledTimes(1);
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).includes("/api/trade/fail")),
    ).toBe(true);
  });

  it("recovers from pending confirmation via Retry Confirmation without duplicate swap or failing broadcast tx", async () => {
    mockSendTransactionAsync.mockResolvedValueOnce(SWAP_HASH);
    let confirmAttempts = 0;

    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("/api/trade/status")) {
        return new Response(
          JSON.stringify({
            enabled: true,
            network: "robinhood",
            chainId: 4663,
            feeBps: 100,
            feeConfigured: true,
            feeRouterAddress: TEST_ROUTER,
            reason: null,
          }),
          { status: 200 },
        );
      }
      if (u.includes("/api/trade/quote")) {
        return new Response(
          JSON.stringify({ quote: makeQuotePayload("buy") }),
          { status: 200 },
        );
      }
      if (u.includes("/api/trade/prepare")) {
        return new Response(
          JSON.stringify({
            tradeId: "evm_trade_pend_1",
            chainId: 4663,
            userWallet: TEST_WALLET,
            approvalTx: null,
            swapTx: {
              to: TEST_ROUTER,
              data: "0xabcdef01",
              value: "10000000000000000",
              chainId: 4663,
              label: "Swap",
            },
          }),
          { status: 201 },
        );
      }
      if (u.includes("/api/trade/confirm")) {
        confirmAttempts += 1;
        // First 4 attempts return 409 pending; 5th attempt (manual Retry Confirmation) succeeds
        if (confirmAttempts <= 4) {
          return new Response(
            JSON.stringify({
              error: "Transaction not yet confirmed on Robinhood Chain.",
              retryable: true,
            }),
            { status: 409 },
          );
        }
        return new Response(
          JSON.stringify({
            trade: {
              tradeId: "evm_trade_pend_1",
              txHash: SWAP_HASH,
              reconciliationStatus: "reconciled",
            },
          }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(
      <RobinhoodSwapPanel asset={SAMPLE_RH_ASSET} isAuthenticated={true} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Get Live Quote/i }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Review & Buy USDG/i }),
      ).not.toBeDisabled(),
    );

    fireEvent.click(screen.getByRole("button", { name: /Review & Buy USDG/i }));

    await waitFor(
      () => {
        expect(
          screen.getByText(/Pending On-Chain Confirmation/i),
        ).toBeInTheDocument();
      },
      { timeout: 10_000 },
    );

    expect(screen.getByText(/evm_trade_pend_1/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Track on Blockscout/i })).toHaveAttribute(
      "href",
      expect.stringContaining(SWAP_HASH),
    );
    expect(
      screen.getByRole("button", { name: /Review & Buy USDG/i }),
    ).toBeDisabled();
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).includes("/api/trade/fail")),
    ).toBe(false);

    // Retry Confirmation calls /api/trade/confirm with same tradeId and txHash
    fireEvent.click(screen.getByRole("button", { name: /Retry Confirmation/i }));
    await waitFor(() => {
      expect(
        screen.getByText(/Swap Confirmed \(reconciled\)/i),
      ).toBeInTheDocument();
    });
    expect(mockSendTransactionAsync).toHaveBeenCalledTimes(1);
  }, 12_000);

  it("blocks swap signature if post-approval sell simulation fails", async () => {
    mockSendTransactionAsync.mockResolvedValueOnce(APPROVAL_HASH);
    mockPublicClientCall.mockRejectedValueOnce(
      new Error("execution reverted: FEE_ON_TRANSFER_UNSUPPORTED"),
    );

    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("/api/trade/status")) {
        return new Response(
          JSON.stringify({
            enabled: true,
            network: "robinhood",
            chainId: 4663,
            feeBps: 100,
            feeConfigured: true,
            feeRouterAddress: TEST_ROUTER,
            reason: null,
          }),
          { status: 200 },
        );
      }
      if (u.includes("/api/trade/quote")) {
        return new Response(
          JSON.stringify({ quote: makeQuotePayload("sell") }),
          { status: 200 },
        );
      }
      if (u.includes("/api/trade/prepare")) {
        return new Response(
          JSON.stringify({
            tradeId: "evm_trade_sim_fail_1",
            chainId: 4663,
            userWallet: TEST_WALLET,
            approvalTx: {
              to: TEST_TOKEN,
              data: "0x095ea7b3",
              value: "0",
              chainId: 4663,
              label: "Approve",
            },
            swapTx: {
              to: TEST_ROUTER,
              data: "0xabcdef01",
              value: "0",
              chainId: 4663,
              label: "Swap",
            },
          }),
          { status: 201 },
        );
      }
      if (u.includes("/api/trade/fail")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(
      <RobinhoodSwapPanel asset={SAMPLE_RH_ASSET} isAuthenticated={true} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Sell USDG/i }));
    fireEvent.click(screen.getByRole("button", { name: /Get Live Quote/i }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Review & Sell USDG/i }),
      ).not.toBeDisabled(),
    );

    fireEvent.click(screen.getByRole("button", { name: /Review & Sell USDG/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/charges a transfer fee, which is unsupported/i),
      ).toBeInTheDocument();
    });
    // Only approval tx was sent; swap tx was never signed
    expect(mockSendTransactionAsync).toHaveBeenCalledTimes(1);
    expect(mockPublicClientCall).toHaveBeenCalledTimes(1);
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).includes("/api/trade/fail")),
    ).toBe(true);
  });

  it("does not auto-quote on mount, enables auto-refresh after manual quote, and shows neutral no-pool notice", async () => {
    let quoteCallCount = 0;
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("/api/trade/status")) {
        return new Response(
          JSON.stringify({
            enabled: true,
            network: "robinhood",
            chainId: 4663,
            feeBps: 100,
            feeConfigured: true,
            feeRouterAddress: TEST_ROUTER,
            reason: null,
          }),
          { status: 200 },
        );
      }
      if (u.includes("/api/trade/quote")) {
        quoteCallCount += 1;
        if (quoteCallCount === 1) {
          return new Response(
            JSON.stringify({
              error:
                "No liquid Uniswap v3 pool found for this token/WETH9 pair on Robinhood Chain.",
            }),
            { status: 400 },
          );
        }
        return new Response(
          JSON.stringify({ quote: makeQuotePayload("buy") }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(
      <RobinhoodSwapPanel asset={SAMPLE_RH_ASSET} isAuthenticated={true} />,
    );

    // Wait longer than 350ms debounce to confirm no auto-quote on mount
    await new Promise((r) => setTimeout(r, 450));
    expect(quoteCallCount).toBe(0);

    // Manual quote triggers neutral no-pool notice
    fireEvent.click(screen.getByRole("button", { name: /Get Live Quote/i }));
    await waitFor(() => {
      expect(
        screen.getByText(/No active Uniswap v3 WETH9 pool found/i),
      ).toBeInTheDocument();
    });
    expect(quoteCallCount).toBe(1);

    // Changing input now triggers auto-refresh quote
    const input = screen.getByPlaceholderText("0.01");
    fireEvent.change(input, { target: { value: "0.02" } });
    await waitFor(() => {
      expect(quoteCallCount).toBe(2);
    });
  });

  it("keeps execution disabled when feature flag is off or router is unavailable", async () => {
    process.env.NEXT_PUBLIC_ROBINHOOD_TRADING_ENABLED = "false";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(
          JSON.stringify({
            enabled: true,
            network: "robinhood",
            chainId: 4663,
            feeBps: 100,
            feeConfigured: true,
            feeRouterAddress: TEST_ROUTER,
            reason: null,
          }),
          { status: 200 },
        );
      }),
    );

    renderWithQuery(
      <RobinhoodSwapPanel asset={SAMPLE_RH_ASSET} isAuthenticated={true} />,
    );
    expect(screen.getByText(/Execution Disabled/i)).toBeInTheDocument();

    cleanup();

    // Flag true, but router missing on backend
    process.env.NEXT_PUBLIC_ROBINHOOD_TRADING_ENABLED = "true";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(
          JSON.stringify({
            enabled: false,
            network: "robinhood",
            chainId: 4663,
            feeBps: 100,
            feeConfigured: false,
            feeRouterAddress: null,
            reason: "HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS is not configured.",
          }),
          { status: 200 },
        );
      }),
    );

    renderWithQuery(
      <RobinhoodSwapPanel asset={SAMPLE_RH_ASSET} isAuthenticated={true} />,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS is not configured/i),
      ).toBeInTheDocument();
    });
  });
});
