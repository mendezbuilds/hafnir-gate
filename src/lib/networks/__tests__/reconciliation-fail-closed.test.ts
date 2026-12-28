import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockFindSolanaTrade,
  mockFindEvmTrade,
  mockInsert,
  mockUpdate,
  mockFindFeeLedger,
  mockFindActivity,
} = vi.hoisted(() => ({
  mockFindSolanaTrade: vi.fn(),
  mockFindEvmTrade: vi.fn(),
  mockInsert: vi.fn(() => {
    throw new Error("DB insert must not be called for invalid network/chainId!");
  }),
  mockUpdate: vi.fn(() => {
    throw new Error("DB update must not be called for invalid network/chainId!");
  }),
  mockFindFeeLedger: vi.fn(async () => null),
  mockFindActivity: vi.fn(async () => null),
}));

vi.mock("@/lib/auth/authorization", () => ({
  requireTradingCapability: vi.fn(async () => ({ ok: true })),
  requireNotSuspended: vi.fn(async () => ({ ok: true })),
}));

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    query: {
      solanaTradeExecution: { findFirst: mockFindSolanaTrade },
      evmTradeExecution: { findFirst: mockFindEvmTrade },
      platformFeeLedger: { findFirst: mockFindFeeLedger },
      platformActivity: { findFirst: mockFindActivity },
    },
    insert: mockInsert,
    update: mockUpdate,
  }),
}));

import {
  confirmAndReconcileSolanaTrade,
  markSolanaTradeFailed,
} from "@/lib/services/trading/fee-reconciliation";
import {
  confirmAndReconcileEvmTrade,
  markEvmTradeFailed,
} from "@/lib/services/trading-evm/reconciliation";

const USER_ID = "usr_test_1";
const SOL_SIG =
  "57e1yjraL3fY6tUXqrRsvCeXfaY1Qdm46XakoeswNeo3WjSn29Ria7cuo1iVZoLBRGLbSGFWif1Y7DQ1fjhr4QHY";
const EVM_HASH =
  "0x1111111111111111111111111111111111111111111111111111111111111111";

function baseSolanaTrade(overrides: Record<string, unknown> = {}) {
  return {
    id: "sol_exec_1",
    userId: USER_ID,
    network: "solana",
    venue: "jupiter",
    direction: "buy",
    tokenMint: "So11111111111111111111111111111111111111112",
    userWallet: "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ",
    inputAmount: "10000000",
    outputAmount: "50000",
    grossSolAmount: "10000000",
    hafnirFeeBps: 100,
    hafnirFeeAmount: "100000",
    feeAsset: "WSOL",
    feeMint: "So11111111111111111111111111111111111111112",
    feeRecipient: "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ",
    feeAccount: "A9BYBJGg6SVZtZDQPDpiLUCDPdJW7fZZ79vnuQScKtHS",
    txSignature: SOL_SIG,
    executionStatus: "confirmed",
    confirmationStatus: "confirmed",
    reconciliationStatus: "reconciled",
    onChainFeeDelta: "100000",
    createdAt: new Date("2026-12-28T00:00:00Z"),
    confirmedAt: new Date("2026-12-28T00:01:00Z"),
    ...overrides,
  };
}

function baseEvmTrade(overrides: Record<string, unknown> = {}) {
  return {
    id: "evm_exec_1",
    userId: USER_ID,
    network: "robinhood",
    chainId: 4663,
    venue: "uniswap_v3",
    direction: "buy",
    tokenAddress: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
    poolAddress: "0x2222222222222222222222222222222222222222",
    feeTier: 3000,
    userWallet: "0x3333333333333333333333333333333333333333",
    expectedInputAmount: "10000000000000000",
    expectedOutputAmount: "50000",
    minOutputAmount: "49000",
    actualInputAmount: "10000000000000000",
    actualOutputAmount: "50000",
    hafnirFeeBps: 100,
    expectedFeeEth: "100000000000000",
    onChainFeeEth: "100000000000000",
    feeAsset: "ETH",
    feeRouterAddress: "0x4444444444444444444444444444444444444444",
    feeRecipient: "0x5555555555555555555555555555555555555555",
    txHash: EVM_HASH,
    approvalTxHash: null,
    executionStatus: "confirmed",
    confirmationStatus: "confirmed",
    reconciliationStatus: "reconciled",
    blockNumber: "100",
    createdAt: new Date("2026-12-28T00:00:00Z"),
    confirmedAt: new Date("2026-12-28T00:01:00Z"),
    ...overrides,
  };
}

describe("Phase 1A Final Fixes — Fail-Closed Reconciliation Guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFindFeeLedger.mockResolvedValue(null);
    mockFindActivity.mockResolvedValue(null);
  });

  describe("Solana network validation", () => {
    it("accepts legitimate Solana Mainnet and Devnet records on idempotent replay", async () => {
      mockFindFeeLedger.mockResolvedValue({ id: "ledger_1" } as never);
      mockFindActivity.mockResolvedValue({ id: "act_1" } as never);

      mockFindSolanaTrade.mockResolvedValueOnce(
        baseSolanaTrade({ network: "solana" }),
      );
      const mainnetRes = await confirmAndReconcileSolanaTrade(USER_ID, {
        tradeId: "sol_exec_1",
        txSignature: SOL_SIG,
        network: "solana",
      });
      expect(mainnetRes.ok).toBe(true);
      if (mainnetRes.ok) {
        expect(mainnetRes.data.network).toBe("solana");
      }

      mockFindSolanaTrade.mockResolvedValueOnce(
        baseSolanaTrade({ network: "solana-devnet" }),
      );
      const devnetRes = await confirmAndReconcileSolanaTrade(USER_ID, {
        tradeId: "sol_exec_1",
        txSignature: SOL_SIG,
        network: "solana-devnet",
      });
      expect(devnetRes.ok).toBe(true);
      if (devnetRes.ok) {
        expect(devnetRes.data.network).toBe("solana-devnet");
      }
      expect(mockInsert).not.toHaveBeenCalled();
    });

    it.each([undefined, null, "", "solana-testnet", "robinhood", "unknown"])(
      "rejects invalid Solana network %j in confirmAndReconcileSolanaTrade (both replay and normal) with zero ledger writes",
      async (badNetwork) => {
        // Confirmed replay state (missing ledger row — would write production fee ledger if coerced)
        mockFindSolanaTrade.mockResolvedValueOnce(
          baseSolanaTrade({
            network: badNetwork,
            executionStatus: "confirmed",
          }),
        );
        const replayRes = await confirmAndReconcileSolanaTrade(USER_ID, {
          tradeId: "sol_exec_1",
          txSignature: SOL_SIG,
        });
        expect(replayRes.ok).toBe(false);
        if (!replayRes.ok) {
          expect(replayRes.error).toMatch(/Unsupported or missing Solana execution network/i);
        }

        // Normal prepared state
        mockFindSolanaTrade.mockResolvedValueOnce(
          baseSolanaTrade({
            network: badNetwork,
            executionStatus: "prepared",
            txSignature: null,
          }),
        );
        const normalRes = await confirmAndReconcileSolanaTrade(USER_ID, {
          tradeId: "sol_exec_1",
          txSignature: SOL_SIG,
        });
        expect(normalRes.ok).toBe(false);
        if (!normalRes.ok) {
          expect(normalRes.error).toMatch(/Unsupported or missing Solana execution network/i);
        }

        expect(mockInsert).not.toHaveBeenCalled();
        expect(mockUpdate).not.toHaveBeenCalled();
      },
    );

    it.each([undefined, null, "", "solana-testnet", "robinhood"])(
      "rejects invalid Solana network %j in markSolanaTradeFailed with zero DB writes",
      async (badNetwork) => {
        mockFindSolanaTrade.mockResolvedValueOnce(
          baseSolanaTrade({
            network: badNetwork,
            executionStatus: "prepared",
            txSignature: null,
          }),
        );
        const res = await markSolanaTradeFailed(USER_ID, {
          tradeId: "sol_exec_1",
          reason: "user rejected",
        });
        expect(res.ok).toBe(false);
        if (!res.ok) {
          expect(res.error).toMatch(/Unsupported or missing Solana execution network/i);
        }
        expect(mockInsert).not.toHaveBeenCalled();
        expect(mockUpdate).not.toHaveBeenCalled();
      },
    );
  });

  describe("Robinhood EVM network and chainId validation", () => {
    it("accepts legitimate Robinhood Mainnet (network='robinhood', chainId=4663) on replay", async () => {
      mockFindFeeLedger.mockResolvedValue({ id: "ledger_evm_1" } as never);
      mockFindActivity.mockResolvedValue({ id: "act_evm_1" } as never);
      mockFindEvmTrade.mockResolvedValueOnce(baseEvmTrade());

      const res = await confirmAndReconcileEvmTrade(USER_ID, {
        network: "robinhood",
        tradeId: "evm_exec_1",
        txHash: EVM_HASH,
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.data.network).toBe("robinhood");
        expect(res.data.chainId).toBe(4663);
      }
      expect(mockInsert).not.toHaveBeenCalled();
    });

    it.each([
      { network: "robinhood-testnet", chainId: 4663, label: "wrong network (testnet)" },
      { network: "ethereum", chainId: 4663, label: "wrong network (ethereum)" },
      { network: "", chainId: 4663, label: "empty network" },
      { network: undefined, chainId: 4663, label: "missing network" },
      { network: "robinhood", chainId: 46630, label: "wrong chainId (46630)" },
      { network: "robinhood", chainId: 1, label: "wrong chainId (1)" },
      { network: "robinhood", chainId: undefined, label: "missing chainId" },
      { network: "robinhood", chainId: null, label: "null chainId" },
      { network: "robinhood", chainId: Number.NaN, label: "NaN chainId" },
      { network: "robinhood", chainId: "4663" as unknown as number, label: "non-numeric chainId" },
    ])(
      "rejects $label in confirmAndReconcileEvmTrade (replay & normal) even when input.network='robinhood'",
      async ({ network, chainId }) => {
        const fakeClient = {
          getChainId: vi.fn(() => {
            throw new Error("RPC must not be called for invalid trade record!");
          }),
          getTransactionReceipt: vi.fn(() => {
            throw new Error("RPC must not be called for invalid trade record!");
          }),
        } as never;

        // Confirmed replay state (missing ledger row)
        mockFindEvmTrade.mockResolvedValueOnce(
          baseEvmTrade({ network, chainId, executionStatus: "confirmed" }),
        );
        const replayRes = await confirmAndReconcileEvmTrade(
          USER_ID,
          {
            network: "robinhood",
            tradeId: "evm_exec_1",
            txHash: EVM_HASH,
          },
          fakeClient,
        );
        expect(replayRes.ok).toBe(false);
        if (!replayRes.ok) {
          expect(replayRes.error).toMatch(
            /Unsupported or missing EVM execution (network|chainId)/i,
          );
        }

        // Normal prepared state
        mockFindEvmTrade.mockResolvedValueOnce(
          baseEvmTrade({
            network,
            chainId,
            executionStatus: "prepared",
            txHash: null,
          }),
        );
        const normalRes = await confirmAndReconcileEvmTrade(
          USER_ID,
          {
            network: "robinhood",
            tradeId: "evm_exec_1",
            txHash: EVM_HASH,
          },
          fakeClient,
        );
        expect(normalRes.ok).toBe(false);
        if (!normalRes.ok) {
          expect(normalRes.error).toMatch(
            /Unsupported or missing EVM execution (network|chainId)/i,
          );
        }

        expect(mockInsert).not.toHaveBeenCalled();
        expect(mockUpdate).not.toHaveBeenCalled();
      },
    );

    it.each([
      { network: "robinhood-testnet", chainId: 46630 },
      { network: "robinhood", chainId: 46630 },
      { network: "robinhood", chainId: undefined },
      { network: "ethereum", chainId: 1 },
    ])(
      "rejects network=$network chainId=$chainId in markEvmTradeFailed with zero DB/RPC calls",
      async ({ network, chainId }) => {
        const fakeClient = {
          getChainId: vi.fn(() => {
            throw new Error("RPC must not be called!");
          }),
        } as never;

        mockFindEvmTrade.mockResolvedValueOnce(
          baseEvmTrade({
            network,
            chainId,
            executionStatus: "prepared",
            txHash: null,
          }),
        );

        const res = await markEvmTradeFailed(
          USER_ID,
          {
            network: "robinhood",
            tradeId: "evm_exec_1",
            reason: "user rejected",
          },
          fakeClient,
        );
        expect(res.ok).toBe(false);
        if (!res.ok) {
          expect(res.error).toMatch(
            /Unsupported or missing EVM execution (network|chainId)/i,
          );
        }
        expect(mockInsert).not.toHaveBeenCalled();
        expect(mockUpdate).not.toHaveBeenCalled();
      },
    );
  });
});
