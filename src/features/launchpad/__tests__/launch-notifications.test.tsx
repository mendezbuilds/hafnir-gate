// @vitest-environment jsdom
import {
  type Blockhash,
  Keypair,
  PublicKey,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  classifyLaunchOutcomeError,
  LaunchOutcomeNotification,
} from "../components/LaunchOutcomeNotification";
import { CreateTokenPanel } from "../components/CreateTokenPanel";
import { MyLaunchesPanel } from "../components/MyLaunchesPanel";

let creatorKp: Keypair;
let poolPk: PublicKey;
let mintPk: PublicKey;

const {
  mockSolanaConnection,
  mockSolWallet,
  mockOpenWalletModal,
  mockEvmAccount,
} = vi.hoisted(() => ({
  mockSolanaConnection: {
    rpcEndpoint: "https://api.devnet.solana.com",
    confirmTransaction: vi.fn(),
    sendRawTransaction: vi.fn(),
    getAccountInfo: vi.fn(),
  },
  mockSolWallet: {
    connected: true,
    publicKey: null as PublicKey | null,
    signTransaction: vi.fn(),
    sendTransaction: vi.fn(),
    wallet: null as unknown,
  },
  mockOpenWalletModal: vi.fn(),
  mockEvmAccount: {
    address: undefined as string | undefined,
    isConnected: false,
    chainId: undefined as number | undefined,
  },
}));

mockSolWallet.publicKey = null;
mockSolWallet.wallet = null;

vi.mock("next/navigation", () => ({
  usePathname: () => "/launchpad",
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/features/network/NetworkContext", () => ({
  useGlobalNetwork: () => ({ activeNetwork: "solana-devnet" }),
}));

vi.mock("@/features/wallet/components/WalletProviders", () => ({
  useWalletModal: () => ({ openWalletModal: mockOpenWalletModal }),
}));

vi.mock("@/features/wallet/components/WalletModalContext", () => ({
  useOptionalWalletModal: () => ({ openWalletModal: mockOpenWalletModal }),
}));

vi.mock("@/features/wallet/lib/solana-rpc", () => ({
  getSolanaBrowserRpcUrl: () => "https://api.devnet.solana.com",
}));

vi.mock("@solana/wallet-adapter-react", () => ({
  useConnection: () => ({ connection: mockSolanaConnection }),
  useWallet: () => mockSolWallet,
}));

vi.mock("wagmi", () => ({
  useAccount: () => mockEvmAccount,
  useSendTransaction: () => ({ sendTransactionAsync: vi.fn() }),
  useSwitchChain: () => ({ switchChainAsync: vi.fn() }),
}));

vi.mock("@solana/web3.js", async () => {
  const actual = await vi.importActual<typeof import("@solana/web3.js")>(
    "@solana/web3.js",
  );
  return {
    ...actual,
    Connection: class MockConnection {
      constructor() {
        return mockSolanaConnection;
      }
    },
  };
});

function buildDummySerializedTx(): string {
  const msg = new TransactionMessage({
    payerKey: creatorKp.publicKey,
    recentBlockhash: "11111111111111111111111111111111" as Blockhash,
    instructions: [
      SystemProgram.transfer({
        fromPubkey: creatorKp.publicKey,
        toPubkey: creatorKp.publicKey,
        lamports: 1,
      }),
    ],
  }).compileToV0Message();
  const tx = new VersionedTransaction(msg);
  return Buffer.from(tx.serialize()).toString("base64");
}

function renderWithClient(ui: React.ReactNode, client?: QueryClient) {
  const qc =
    client ??
    new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
  return {
    client: qc,
    ...render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>),
  };
}

describe("LaunchOutcomeNotification & Lifecycle Regression Suite", () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
    creatorKp = await Keypair.generate();
    poolPk = (await Keypair.generate()).publicKey;
    mintPk = (await Keypair.generate()).publicKey;
    mockSolWallet.connected = true;
    mockSolWallet.publicKey = creatorKp.publicKey;
    mockSolWallet.wallet = {
      adapter: {
        publicKey: creatorKp.publicKey,
        connected: true,
      },
    };
    mockSolanaConnection.confirmTransaction.mockResolvedValue({
      value: { err: null },
    });
    mockSolanaConnection.sendRawTransaction.mockResolvedValue("sig_tx_1");
    mockSolanaConnection.getAccountInfo.mockResolvedValue({
      owner: new PublicKey("cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG"),
      data: Buffer.alloc(1112),
    });
    mockSolWallet.signTransaction.mockImplementation(
      async (tx: VersionedTransaction) => tx,
    );
  });

  it("classifies pending confirmation, RPC failure, wallet disconnection, and definitive on-chain errors accurately", () => {
    const pending = classifyLaunchOutcomeError({
      launchId: "launch_1",
      error: new Error("Transaction still confirming"),
      affectedStep: "Step 2: Pool Initialization",
      txSubmitted: true,
      setupConfirmed: true,
    });
    expect(pending.severity).toBe("warning");
    expect(pending.title).toMatch(/Confirmation Still Pending/i);
    expect(pending.safety?.fee).toBe("safe");
    expect(pending.safety?.pool).toBe("unknown");

    const rpcErr = classifyLaunchOutcomeError({
      launchId: "launch_1",
      error: new Error("RPC 503 service unavailable"),
      affectedStep: "On-Chain Reconciliation",
      setupConfirmed: true,
    });
    expect(rpcErr.severity).toBe("warning");
    expect(rpcErr.title).toMatch(/RPC Temporarily Unavailable/i);

    const disconnected = classifyLaunchOutcomeError({
      launchId: "launch_1",
      error: new Error("Wallet not connected"),
      affectedStep: "Wallet Connection",
      walletConnected: false,
      setupConfirmed: true,
    });
    expect(disconnected.severity).toBe("warning");
    expect(disconnected.title).toMatch(/Wallet Disconnected/i);

    const onChainFail = classifyLaunchOutcomeError({
      launchId: "launch_1",
      error: new Error(
        "Step 3: Creator Initial Buy failed on-chain: AccountOwnedByWrongProgram (3007)",
      ),
      affectedStep: "Step 3: Creator Initial Buy",
      setupConfirmed: true,
      poolConfirmed: true,
    });
    expect(onChainFail.severity).toBe("error");
    expect(onChainFail.title).toMatch(/On-Chain Execution Error/i);
    expect(onChainFail.safety?.token).toBe("safe");
    expect(onChainFail.safety?.pool).toBe("safe");
  });

  it("renders fresh Token Launch Successful! modal and stops loading even when history refresh or analytics fails", async () => {
    const serialized = buildDummySerializedTx();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/launchpad/fee-quote")) {
        return new Response(
          JSON.stringify({
            solUsd: 100,
            feeLamports: "10000000",
            feeSolFormatted: "0.01",
            feeUsd: 1,
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/launchpad/prepare")) {
        return new Response(
          JSON.stringify({
            launchId: "launch_fresh_1",
            idempotencyKey: "user_1:fresh_1",
            network: "solana-devnet",
            cluster: "devnet",
            launchMechanism: "instant_pool",
            launchProvider: "meteora_damm_v2",
            tokenMintAddress: mintPk.toBase58(),
            poolAddress: poolPk.toBase58(),
            serializedTransactions: [serialized],
            transactionLabels: ["Step 1: Create SPL Token"],
            transactionStepKinds: ["setup"],
            blockhash: "11111111111111111111111111111111",
            lastValidBlockHeight: 999999,
            estimatedTotalCostSol: "0.02",
            reviewSummary: {
              providerLabel: "Meteora DAMM v2",
              mechanismLabel: "Instant Pool",
              authoritiesLabel: "Revoked (Immutable)",
              feeLabel: "$1.00 (0.01 SOL)",
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/launchpad/confirm")) {
        return new Response(
          JSON.stringify({
            launch: {
              id: "launch_fresh_1",
              network: "solana-devnet",
              launchMechanism: "instant_pool",
              launchProvider: "meteora_damm_v2",
              tokenName: "Nova Spark",
              tokenSymbol: "NVSP",
              tokenMintAddress: mintPk.toBase58(),
              poolAddress: poolPk.toBase58(),
              creatorWallet: creatorKp.publicKey.toBase58(),
              launchStatus: "confirmed",
              feeStatus: "paid",
              txSignature: "sig_tx_1",
              setupTxSignature: "sig_tx_1",
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    vi.spyOn(qc, "invalidateQueries").mockRejectedValue(
      new Error("History refresh failed"),
    );
    const analyticsThrow = vi.fn(() => {
      throw new Error("Analytics hook failed");
    });

    renderWithClient(<CreateTokenPanel onLaunchConfirmed={analyticsThrow} />, qc);

    fireEvent.change(screen.getByPlaceholderText(/e\.g\. Hafnir Pepe/i), {
      target: { value: "Nova Spark" },
    });
    fireEvent.change(screen.getByPlaceholderText("HPEPE"), {
      target: { value: "NVSP" },
    });

    const prepareBtn = screen.getByRole("button", {
      name: /Review Launch Transaction/i,
    });
    fireEvent.click(prepareBtn);

    const signBtn = await screen.findByRole("button", {
      name: /Sign & Launch/i,
    });
    // Double-click to verify duplicate submission prevention
    fireEvent.click(signBtn);
    fireEvent.click(signBtn);

    expect(
      await screen.findByText(/Token Launch Successful!/i),
    ).toBeTruthy();
    expect(
      (await screen.findAllByText(/Nova Spark \(NVSP\)/i)).length,
    ).toBeGreaterThanOrEqual(1);
    // Secondary notice shown without blocking success
    expect(
      await screen.findByText(/refreshing launch history failed/i),
    ).toBeTruthy();
    // Only 1 modal rendered (no duplicate notifications) and only 1 tx signed
    expect(screen.getAllByTestId("launch-success-modal-created")).toHaveLength(1);
    expect(mockSolWallet.signTransaction).toHaveBeenCalledTimes(1);
    // Analytics callback failure did not break success
    expect(analyticsThrow).toHaveBeenCalledTimes(1);
  });

  it("renders Launch Successfully Recovered! with gm gm (GMGM) is now successful! in MyLaunchesPanel and clears loading", async () => {
    const serialized = buildDummySerializedTx();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/launchpad/my-launches")) {
        return new Response(
          JSON.stringify({
            launches: [
              {
                id: "launch_5d357d6b-b132-4a36-a25c-37d9589b457a",
                network: "solana-devnet",
                launchMechanism: "instant_pool",
                launchProvider: "meteora_damm_v2",
                tokenName: "gm gm",
                tokenSymbol: "GMGM",
                tokenMintAddress: mintPk.toBase58(),
                poolAddress: poolPk.toBase58(),
                creatorWallet: creatorKp.publicKey.toBase58(),
                launchStatus: "awaiting_signature",
                feeStatus: "paid",
                creationFeeUsdAmount: "1.00",
                initialLiquidity: "0.2",
                initialBuyAmount: null,
                quoteSymbol: "SOL",
                setupTxSignature: "sig_setup_gmgm",
                txSignature: null,
                initialBuyTxSignature: null,
                createdAt: "2026-12-18T10:00:00.000Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/launchpad/recover")) {
        return new Response(
          JSON.stringify({
            recovery: {
              launch: {
                id: "launch_5d357d6b-b132-4a36-a25c-37d9589b457a",
                network: "solana-devnet",
                launchMechanism: "instant_pool",
                launchProvider: "meteora_damm_v2",
                tokenName: "gm gm",
                tokenSymbol: "GMGM",
                tokenMintAddress: mintPk.toBase58(),
                poolAddress: poolPk.toBase58(),
                creatorWallet: creatorKp.publicKey.toBase58(),
                launchStatus: "awaiting_signature",
                feeStatus: "paid",
              },
              nextAction: "resume_pool_init",
              summary: "Step 1 confirmed; ready for Step 2 pool init.",
              steps: [
                {
                  kind: "setup",
                  label: "Step 1: SPL Token Setup & $1 Fee",
                  status: "confirmed",
                  signature: "sig_setup_gmgm",
                  detail: "Confirmed",
                },
                {
                  kind: "pool_init",
                  label: "Step 2: Meteora DAMM v2 Pool Initialization",
                  status: "missing",
                  signature: null,
                  detail: "Pending",
                },
              ],
              preparedResume: {
                launchId: "launch_5d357d6b-b132-4a36-a25c-37d9589b457a",
                network: "solana-devnet",
                cluster: "devnet",
                launchMechanism: "instant_pool",
                launchProvider: "meteora_damm_v2",
                tokenMintAddress: mintPk.toBase58(),
                poolAddress: poolPk.toBase58(),
                serializedTransactions: [serialized],
                transactionLabels: ["Step 2: Initialize Meteora DAMM v2 Pool"],
                transactionStepKinds: ["pool_init"],
                blockhash: "11111111111111111111111111111111",
                lastValidBlockHeight: 999999,
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/launchpad/confirm")) {
        return new Response(
          JSON.stringify({
            launch: {
              id: "launch_5d357d6b-b132-4a36-a25c-37d9589b457a",
              network: "solana-devnet",
              launchMechanism: "instant_pool",
              launchProvider: "meteora_damm_v2",
              tokenName: "gm gm",
              tokenSymbol: "GMGM",
              tokenMintAddress: mintPk.toBase58(),
              poolAddress: poolPk.toBase58(),
              creatorWallet: creatorKp.publicKey.toBase58(),
              launchStatus: "confirmed",
              feeStatus: "paid",
              setupTxSignature: "sig_setup_gmgm",
              txSignature: "sig_tx_1",
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    renderWithClient(<MyLaunchesPanel />);

    const resumeBtn = await screen.findByRole("button", {
      name: /Resume Launch/i,
    });
    // Double-click to verify duplicate submission prevention
    fireEvent.click(resumeBtn);
    fireEvent.click(resumeBtn);

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/launchpad/recover",
        expect.objectContaining({ method: "POST" }),
      );
    });
    expect(screen.queryByTestId("launch-alert-error")?.textContent).toBeUndefined();
    expect(screen.queryByTestId("launch-alert-warning")?.textContent).toBeUndefined();
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/launchpad/confirm",
        expect.objectContaining({ method: "POST" }),
      );
    });

    expect(
      await screen.findByText(/Launch Successfully Recovered!/i),
    ).toBeTruthy();
    expect(
      await screen.findByText(/gm gm \(GMGM\) is now successful!/i),
    ).toBeTruthy();
    expect(
      await screen.findByText("launch_5d357d6b-b132-4a36-a25c-37d9589b457a"),
    ).toBeTruthy();
    expect(screen.getAllByTestId("launch-success-modal-recovered")).toHaveLength(1);
    expect(mockSolWallet.signTransaction).toHaveBeenCalledTimes(1);
  });

  it("clears loading and surfaces a warning (not definitive failure) on RPC/timeout errors", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/launchpad/my-launches")) {
        return new Response(
          JSON.stringify({
            launches: [
              {
                id: "launch_timeout_1",
                network: "solana-devnet",
                launchMechanism: "instant_pool",
                launchProvider: "meteora_damm_v2",
                tokenName: "Pending Coin",
                tokenSymbol: "PND",
                tokenMintAddress: mintPk.toBase58(),
                poolAddress: poolPk.toBase58(),
                creatorWallet: creatorKp.publicKey.toBase58(),
                launchStatus: "awaiting_signature",
                feeStatus: "paid",
                creationFeeUsdAmount: "1.00",
                initialLiquidity: "0.2",
                initialBuyAmount: null,
                quoteSymbol: "SOL",
                setupTxSignature: null,
                txSignature: null,
                initialBuyTxSignature: null,
                createdAt: "2026-12-18T10:00:00.000Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/launchpad/recover")) {
        throw new Error("RPC 503 service unavailable");
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    renderWithClient(<MyLaunchesPanel />);

    const reconcileBtn = await screen.findByRole("button", {
      name: /Reconcile Launch/i,
    });
    fireEvent.click(reconcileBtn);

    expect(await screen.findByTestId("launch-alert-warning")).toBeTruthy();
    expect(
      await screen.findByText(/RPC Temporarily Unavailable/i),
    ).toBeTruthy();
    // Loading state terminated: button is no longer disabled
    await waitFor(() => {
      expect((reconcileBtn as HTMLButtonElement).disabled).toBe(false);
    });
  });

  it("renders LaunchOutcomeNotification cleanly for error and dismiss actions", () => {
    const onDismiss = vi.fn();
    const onRetry = vi.fn();
    render(
      <LaunchOutcomeNotification
        alert={{
          id: "err_1",
          severity: "error",
          title: "Transaction Failed On-Chain",
          message: "Step 3 failed with AccountOwnedByWrongProgram (3007).",
          affectedStep: "Step 3: Creator Initial Buy",
          safety: {
            token: "safe",
            fee: "safe",
            pool: "safe",
            liquidity: "safe",
          },
          actions: [{ id: "retry", label: "Retry Step", onClick: onRetry }],
        }}
        onDismissAlert={onDismiss}
      />,
    );

    expect(screen.getByTestId("launch-alert-error")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Retry Step/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    fireEvent.click(
      screen.getByRole("button", { name: /Dismiss notification/i }),
    );
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("keeps confirmed Gateio ($GIO) card and recovery diagnostics synchronized with all verified tx links", async () => {
    const setupSig =
      "UajeBXUzcw52BTbkyVFGcvJhJTCzjMnCGuzfVqwSLSEEAgv2cysTdJfofhRBdfQ4SuaN2BGdPk7aw1zX4RH9sv4";
    const poolSig =
      "36sUmXZEC2kAoQmJwWRQcyo1YkFaeYRNbEaVDdhfnxzqvNtDaNa7yEecXr7gexRazG9zcgRr38U9zAnriHHu89Ec";
    const buySig =
      "5JjQgrTrKeT1ZA921AR7PdrtDvGszQCKFGfAjJ5udnKxSQKJAVQ72LAUEHYB2NtMAWGd5cXoooDJDRB3Z93YR5RH";
    const gateioRecord = {
      id: "launch_510843c1-1f7c-4eb3-a0cd-c7c701c73f3f",
      network: "solana-devnet",
      launchMechanism: "instant_pool",
      launchProvider: "meteora_damm_v2",
      tokenName: "Gateio",
      tokenSymbol: "GIO",
      tokenMintAddress: mintPk.toBase58(),
      poolAddress: poolPk.toBase58(),
      creatorWallet: creatorKp.publicKey.toBase58(),
      launchStatus: "confirmed",
      feeStatus: "paid",
      creationFeeUsdAmount: "1.00",
      initialLiquidity: "0.01",
      initialBuyAmount: "0.1",
      quoteSymbol: "SOL",
      setupTxSignature: setupSig,
      creationFeeTxHash: setupSig,
      txSignature: poolSig,
      initialBuyTxSignature: buySig,
      createdAt: "2026-12-18T10:15:00.000Z",
      confirmedAt: "2026-12-18T10:16:26.000Z",
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/launchpad/my-launches")) {
        return new Response(JSON.stringify({ launches: [gateioRecord] }), {
          status: 200,
        });
      }
      if (url.includes("/api/launchpad/recover")) {
        return new Response(
          JSON.stringify({
            recovery: {
              launch: gateioRecord,
              nextAction: "none_confirmed",
              summary: "All launch steps independently verified on-chain.",
              steps: [
                {
                  kind: "setup",
                  label: "Step 1: Token Mint & $1 Fee",
                  status: "confirmed",
                  signature: setupSig,
                  detail: "Confirmed on-chain.",
                },
                {
                  kind: "pool_init",
                  label: "Step 2: Pool Initialization & Liquidity",
                  status: "confirmed",
                  signature: poolSig,
                  detail: "Confirmed on-chain.",
                },
                {
                  kind: "initial_buy",
                  label: "Step 3: Creator Initial Buy",
                  status: "confirmed",
                  signature: buySig,
                  detail: "Confirmed on-chain.",
                },
              ],
              preparedResume: null,
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    renderWithClient(<MyLaunchesPanel />);

    expect(await screen.findByText(/Gateio/i)).toBeTruthy();
    expect(screen.getByText("Pool Tx")).toBeTruthy();
    expect(screen.getByText("Deploy Tx")).toBeTruthy();
    expect(screen.getByText("$1 Fee Tx")).toBeTruthy();
    expect(screen.getByText("Initial Buy Tx")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Reconcile Launch/i }));

    expect(
      (
        await screen.findAllByText(
          /All launch steps independently verified on-chain\./i,
        )
      ).length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("confirmed").length).toBeGreaterThanOrEqual(4);
    expect(screen.queryByText(/has not landed on-chain/i)).toBeNull();
  });

  it("clears and omits initialBuyAmount when switching from Instant Pool to Solana Bonding Curve", async () => {
    const serialized = buildDummySerializedTx();
    const preparedBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/launchpad/fee-quote")) {
        return new Response(
          JSON.stringify({
            solUsd: 100,
            feeLamports: "10000000",
            feeSolFormatted: "0.01",
            feeUsd: 1,
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/launchpad/prepare")) {
        preparedBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return new Response(
          JSON.stringify({
            launchId: "launch_dbc_clean_1",
            idempotencyKey: "user_1:dbc_clean_1",
            network: "solana-devnet",
            cluster: "devnet",
            launchMechanism: "bonding_curve",
            launchProvider: "meteora_dbc",
            tokenMintAddress: mintPk.toBase58(),
            poolAddress: poolPk.toBase58(),
            serializedTransactions: [serialized],
            transactionLabels: ["Step 1: Create SPL Token & DBC Curve"],
            transactionStepKinds: ["setup"],
            blockhash: "11111111111111111111111111111111",
            lastValidBlockHeight: 999999,
            estimatedTotalCostSol: "0.02",
            reviewSummary: {
              providerLabel: "Meteora DBC",
              mechanismLabel: "Bonding Curve",
              authoritiesLabel: "Revoked (Immutable)",
              feeLabel: "$1.00 (0.01 SOL)",
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderWithClient(<CreateTokenPanel onLaunchConfirmed={vi.fn()} />);

    fireEvent.change(screen.getByPlaceholderText(/e\.g\. Hafnir Pepe/i), {
      target: { value: "Curve Clean" },
    });
    fireEvent.change(screen.getByPlaceholderText("HPEPE"), {
      target: { value: "CRVC" },
    });
    // User enters initial buy while on Instant Pool
    fireEvent.change(screen.getByPlaceholderText(/0\.0 SOL \(optional\)/i), {
      target: { value: "0.1" },
    });

    // Switch to Bonding Curve -> Initial Buy field should hide and not be sent
    fireEvent.click(screen.getByRole("button", { name: /Bonding Curve/i }));
    expect(screen.queryByPlaceholderText(/0\.0 SOL \(optional\)/i)).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: /Review Launch Transaction/i }),
    );

    expect(
      await screen.findByRole("button", { name: /Sign & Launch/i }),
    ).toBeTruthy();
    expect(preparedBodies).toHaveLength(1);
    expect(preparedBodies[0]?.launchMechanism).toBe("bonding_curve");
    expect(preparedBodies[0]?.initialBuyAmount).toBeUndefined();
  });
});
