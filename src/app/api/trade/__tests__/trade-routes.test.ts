import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getAddress } from "viem";
import { resetTradeRateLimitsForTests } from "@/lib/services/trading";
import { resetRobinhoodStatusCacheForTests } from "@/lib/services/trading-evm";

const mockGetServerSession = vi.fn();
vi.mock("@/lib/auth/session", () => ({
  getServerSession: () => mockGetServerSession(),
}));

vi.mock("@/lib/auth/authorization", () => ({
  requireNotSuspended: vi.fn(async (userId: string) => ({
    ok: true,
    capabilities: {
      userId,
      accountStatus: "active",
      platformRole: "user",
      canTrade: true,
      canCreateTokens: true,
    },
  })),
}));

const mockGetTradingFeatureStatus = vi.fn();
const mockFetchJupiterTradeQuote = vi.fn();
const mockPrepareJupiterTrade = vi.fn();
const mockConfirmAndReconcileSolanaTrade = vi.fn();
const mockMarkSolanaTradeFailed = vi.fn();

vi.mock("@/lib/services/trading", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/trading")>();
  return {
    ...actual,
    getTradingFeatureStatus: () => mockGetTradingFeatureStatus(),
    fetchJupiterTradeQuote: (...args: unknown[]) =>
      mockFetchJupiterTradeQuote(...args),
    fetchSolanaTradeQuote: (...args: unknown[]) =>
      mockFetchJupiterTradeQuote(...args),
    prepareJupiterTrade: (...args: unknown[]) =>
      mockPrepareJupiterTrade(...args),
    prepareSolanaTrade: (...args: unknown[]) =>
      mockPrepareJupiterTrade(...args),
    confirmAndReconcileSolanaTrade: (...args: unknown[]) =>
      mockConfirmAndReconcileSolanaTrade(...args),
    markSolanaTradeFailed: (...args: unknown[]) =>
      mockMarkSolanaTradeFailed(...args),
  };
});

const mockGetRobinhoodTradingFeatureStatus = vi.fn();
const mockFetchRobinhoodTradeQuote = vi.fn();
const mockPrepareRobinhoodTrade = vi.fn();
const mockConfirmAndReconcileEvmTrade = vi.fn();
const mockMarkEvmTradeFailed = vi.fn();

vi.mock("@/lib/services/trading-evm", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/trading-evm")>();
  return {
    ...actual,
    getRobinhoodTradingFeatureStatus: () =>
      mockGetRobinhoodTradingFeatureStatus(),
    fetchRobinhoodTradeQuote: (...args: unknown[]) =>
      mockFetchRobinhoodTradeQuote(...args),
    prepareRobinhoodTrade: (...args: unknown[]) =>
      mockPrepareRobinhoodTrade(...args),
    confirmAndReconcileEvmTrade: (...args: unknown[]) =>
      mockConfirmAndReconcileEvmTrade(...args),
    markEvmTradeFailed: (...args: unknown[]) =>
      mockMarkEvmTradeFailed(...args),
  };
});

import { GET as getStatus } from "../status/route";
import { POST as postQuote } from "../quote/route";
import { POST as postPrepare } from "../prepare/route";
import { POST as postConfirm } from "../confirm/route";
import { POST as postFail } from "../fail/route";

const TEST_USER = { id: "user_route_1", email: "trader@hafnir.io" };
const TEST_WALLET = getAddress("0xA11CE00000000000000000000000000000000001");
const TEST_TOKEN = getAddress("0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168");
const TEST_ROUTER = getAddress("0x9999999999999999999999999999999999999999");
const TEST_TX_HASH =
  "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SOL_MINT = "So11111111111111111111111111111111111111112";
const SOL_TOKEN = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const SOL_WALLET = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

function makeJsonReq(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("Phase D2.3.1 Phase 3: /api/trade/* Routes (Solana + Robinhood EVM)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetTradeRateLimitsForTests();
    resetRobinhoodStatusCacheForTests();
    mockGetServerSession.mockResolvedValue({ user: TEST_USER });

    mockGetTradingFeatureStatus.mockResolvedValue({
      enabled: false,
      network: "solana",
      feeBps: 100,
      feeConfigured: false,
      reason: "Disabled",
    });

    mockGetRobinhoodTradingFeatureStatus.mockResolvedValue({
      enabled: false,
      network: "robinhood",
      chainId: 4663,
      feeBps: 100,
      feeConfigured: false,
      feeRouterAddress: null,
      feeRecipient: null,
      reason:
        "Live Robinhood Chain swap execution is disabled by ROBINHOOD_TRADING_ENABLED feature flag.",
    });
  });

  describe("GET /api/trade/status", () => {
    it("defaults to Solana status for backward compatibility", async () => {
      const res = await getStatus();
      expect(res.status).toBe(200);
      const body = (await res.json()) as { network: string; enabled: boolean };
      expect(body.network).toBe("solana");
      expect(mockGetTradingFeatureStatus).toHaveBeenCalledTimes(1);
    });

    it("returns Robinhood readiness without exposing treasury feeRecipient or raw RPC URLs", async () => {
      mockGetRobinhoodTradingFeatureStatus.mockResolvedValueOnce({
        enabled: false,
        network: "robinhood",
        chainId: 4663,
        feeBps: 100,
        feeConfigured: false,
        feeRouterAddress: TEST_ROUTER,
        feeRecipient: "0xSECRET_TREASURY",
        reason: "RPC error at https://internal-rpc.secret.local:8545",
      });

      const res = await getStatus(
        new NextRequest("http://localhost:3000/api/trade/status?network=robinhood"),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.enabled).toBe(false);
      expect(body.network).toBe("robinhood");
      expect(body.chainId).toBe(4663);
      expect(body.feeRecipient).toBeUndefined();
      expect(String(body.reason)).not.toContain("https://");
    });

    it("rejects invalid network query parameter", async () => {
      const res = await getStatus(
        new NextRequest("http://localhost:3000/api/trade/status?network=ethereum"),
      );
      expect(res.status).toBe(400);
    });

    it("rate-limits excessive Robinhood status requests without breaking Solana status", async () => {
      for (let i = 0; i < 60; i++) {
        const okRes = await getStatus(
          new NextRequest("http://localhost:3000/api/trade/status?network=robinhood", {
            headers: { "x-forwarded-for": "198.51.100.10" },
          }),
        );
        expect(okRes.status).toBe(200);
      }

      const limited = await getStatus(
        new NextRequest("http://localhost:3000/api/trade/status?network=robinhood", {
          headers: { "x-forwarded-for": "198.51.100.10" },
        }),
      );
      expect(limited.status).toBe(429);
      expect(limited.headers.get("Retry-After")).toBeTruthy();

      // Solana status remains unaffected
      const solRes = await getStatus();
      expect(solRes.status).toBe(200);
    });
  });

  describe("Auth, validation & rate limits", () => {
    it("rejects unauthenticated requests with 401 across POST routes", async () => {
      mockGetServerSession.mockResolvedValue(null);

      const qRes = await postQuote(
        makeJsonReq("http://localhost/api/trade/quote", { network: "robinhood" }),
      );
      const pRes = await postPrepare(
        makeJsonReq("http://localhost/api/trade/prepare", { network: "robinhood" }),
      );
      const cRes = await postConfirm(
        makeJsonReq("http://localhost/api/trade/confirm", { network: "robinhood" }),
      );
      const fRes = await postFail(
        makeJsonReq("http://localhost/api/trade/fail", { network: "robinhood" }),
      );

      expect(qRes.status).toBe(401);
      expect(pRes.status).toBe(401);
      expect(cRes.status).toBe(401);
      expect(fRes.status).toBe(401);
    });

    it("rejects invalid network values and invalid JSON/bodies with 400", async () => {
      const badJson = await postQuote(
        makeJsonReq("http://localhost/api/trade/quote", "{bad"),
      );
      expect(badJson.status).toBe(400);

      const badNet = await postQuote(
        makeJsonReq("http://localhost/api/trade/quote", { network: "arbitrum" }),
      );
      expect(badNet.status).toBe(400);

      const badEvmAddr = await postQuote(
        makeJsonReq("http://localhost/api/trade/quote", {
          network: "robinhood",
          tokenAddress: "0x123",
          direction: "buy",
          amountBaseUnits: "100000000000000000",
        }),
      );
      expect(badEvmAddr.status).toBe(400);
    });

    it("enforces rate limits with 429 and Retry-After", async () => {
      mockFetchRobinhoodTradeQuote.mockResolvedValue({
        ok: false,
        error: "No pool",
      });

      for (let i = 0; i < 30; i++) {
        await postQuote(
          makeJsonReq("http://localhost/api/trade/quote", {
            network: "robinhood",
            tokenAddress: TEST_TOKEN,
            direction: "buy",
            amountBaseUnits: "100000000000000000",
          }),
        );
      }

      const limited = await postQuote(
        makeJsonReq("http://localhost/api/trade/quote", {
          network: "robinhood",
          tokenAddress: TEST_TOKEN,
          direction: "buy",
          amountBaseUnits: "100000000000000000",
        }),
      );
      expect(limited.status).toBe(429);
      expect(limited.headers.get("Retry-After")).toBeTruthy();
    });
  });

  describe("Robinhood Quote & Prepare", () => {
    it("returns server-computed Robinhood quote", async () => {
      mockFetchRobinhoodTradeQuote.mockResolvedValueOnce({
        ok: true,
        data: {
          network: "robinhood",
          chainId: 4663,
          venue: "uniswap_v3",
          direction: "buy",
          tokenAddress: TEST_TOKEN,
          poolAddress: TEST_ROUTER,
          feeTier: 3000,
          inputToken: "ETH",
          outputToken: TEST_TOKEN,
          grossInputAmount: "1000000000000000000",
          netSwapInputAmount: "990000000000000000",
          expectedOutputAmount: "500000000000000000000",
          minOutputAmount: "495000000000000000000",
          hafnirFeeBps: 100,
          hafnirFeeAmountEth: "10000000000000000",
          feeAsset: "ETH",
          slippageBps: 100,
          priceImpactPct: 0.25,
          estimatedGasUnits: "185000",
          estimatedNetworkFeeWei: "18500000000000",
          quotedAt: Date.now(),
        },
      });

      const res = await postQuote(
        makeJsonReq("http://localhost/api/trade/quote", {
          network: "robinhood",
          tokenAddress: TEST_TOKEN,
          direction: "buy",
          amountBaseUnits: "1000000000000000000",
          slippageBps: 100,
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        quote: { chainId: number; hafnirFeeBps: number };
      };
      expect(body.quote.chainId).toBe(4663);
      expect(body.quote.hafnirFeeBps).toBe(100);
    });

    it("handles Robinhood disabled, wallet ownership violation, duplicate idempotency, and successful prepare", async () => {
      const validBody = {
        network: "robinhood",
        tokenAddress: TEST_TOKEN,
        direction: "buy",
        amountBaseUnits: "1000000000000000000",
        slippageBps: 100,
        userWallet: TEST_WALLET,
        idempotencyKey: "idem_key_route_1",
      };

      mockPrepareRobinhoodTrade.mockResolvedValueOnce({
        ok: false,
        error: "Live Robinhood Chain trading is disabled.",
      });
      const disabledRes = await postPrepare(
        makeJsonReq("http://localhost/api/trade/prepare", validBody),
      );
      expect(disabledRes.status).toBe(400);

      mockPrepareRobinhoodTrade.mockResolvedValueOnce({
        ok: false,
        error: "Forbidden: EVM wallet is not linked to your account.",
      });
      const forbiddenRes = await postPrepare(
        makeJsonReq("http://localhost/api/trade/prepare", validBody),
      );
      expect(forbiddenRes.status).toBe(403);

      mockPrepareRobinhoodTrade.mockResolvedValueOnce({
        ok: false,
        error: "Duplicate trade submission blocked.",
      });
      const dupRes = await postPrepare(
        makeJsonReq("http://localhost/api/trade/prepare", validBody),
      );
      expect(dupRes.status).toBe(400);

      mockPrepareRobinhoodTrade.mockResolvedValueOnce({
        ok: true,
        data: {
          tradeId: "evm_trade_1",
          network: "robinhood",
          chainId: 4663,
          swapTx: { to: TEST_ROUTER, data: "0x1234", value: "1000", chainId: 4663 },
          approvalTx: null,
        },
      });
      const okRes = await postPrepare(
        makeJsonReq("http://localhost/api/trade/prepare", validBody),
      );
      expect(okRes.status).toBe(201);
    });
  });

  describe("Robinhood Confirm & Fail", () => {
    it("handles pending (409), cross-user (403), reverted (400), and confirmed (200) responses", async () => {
      const confirmBody = {
        network: "robinhood",
        tradeId: "evm_trade_1",
        txHash: TEST_TX_HASH,
      };

      mockConfirmAndReconcileEvmTrade.mockResolvedValueOnce({
        ok: false,
        retryable: true,
        error: "Transaction not yet confirmed on Robinhood Chain.",
      });
      const pendingRes = await postConfirm(
        makeJsonReq("http://localhost/api/trade/confirm", confirmBody),
      );
      expect(pendingRes.status).toBe(409);

      mockConfirmAndReconcileEvmTrade.mockResolvedValueOnce({
        ok: false,
        error: "Forbidden: trade belongs to another user.",
      });
      const forbiddenRes = await postConfirm(
        makeJsonReq("http://localhost/api/trade/confirm", confirmBody),
      );
      expect(forbiddenRes.status).toBe(403);

      mockConfirmAndReconcileEvmTrade.mockResolvedValueOnce({
        ok: false,
        error: "Swap transaction reverted on Robinhood Chain.",
      });
      const revertedRes = await postConfirm(
        makeJsonReq("http://localhost/api/trade/confirm", confirmBody),
      );
      expect(revertedRes.status).toBe(400);

      mockConfirmAndReconcileEvmTrade.mockResolvedValueOnce({
        ok: true,
        data: {
          tradeId: "evm_trade_1",
          txHash: TEST_TX_HASH,
          reconciliationStatus: "reconciled",
        },
      });
      const okRes = await postConfirm(
        makeJsonReq("http://localhost/api/trade/confirm", confirmBody),
      );
      expect(okRes.status).toBe(200);
    });

    it("protects /api/trade/fail against cross-user and unverified broadcast failures", async () => {
      mockMarkEvmTradeFailed.mockResolvedValueOnce({
        ok: false,
        error: "Forbidden: trade belongs to another user.",
      });
      const forbiddenRes = await postFail(
        makeJsonReq("http://localhost/api/trade/fail", {
          network: "robinhood",
          tradeId: "evm_trade_1",
          reason: "Rejected",
        }),
      );
      expect(forbiddenRes.status).toBe(403);

      mockMarkEvmTradeFailed.mockResolvedValueOnce({
        ok: false,
        error: "Broadcast transaction succeeded on-chain and cannot be marked as failed.",
      });
      const blockedRes = await postFail(
        makeJsonReq("http://localhost/api/trade/fail", {
          network: "robinhood",
          tradeId: "evm_trade_1",
          txHash: TEST_TX_HASH,
          reason: "Spoofed fail",
        }),
      );
      expect(blockedRes.status).toBe(400);

      mockMarkEvmTradeFailed.mockResolvedValueOnce({ ok: true });
      const okRes = await postFail(
        makeJsonReq("http://localhost/api/trade/fail", {
          network: "robinhood",
          tradeId: "evm_trade_1",
          reason: "User rejected signature",
        }),
      );
      expect(okRes.status).toBe(200);
    });
  });

  describe("Solana route regression", () => {
    it("preserves Solana dispatch when network is omitted or 'solana'", async () => {
      mockFetchJupiterTradeQuote.mockResolvedValueOnce({
        ok: true,
        data: {
          network: "solana",
          venue: "jupiter",
          direction: "buy",
          tokenMint: SOL_TOKEN,
          inputMint: SOL_MINT,
          outputMint: SOL_TOKEN,
          inputAmount: "100000000",
          outputAmount: "500000",
          minOutputAmount: "495000",
          grossSolAmount: "100000000",
          slippageBps: 100,
          priceImpactPct: 0.1,
          hafnirFeeBps: 100,
          hafnirFeeAmount: "1000000",
          feeAsset: "WSOL",
          estimatedNetworkFeeLamports: 205000,
          routeLabels: ["Raydium"],
          rawQuote: {},
          quotedAt: Date.now(),
        },
      });

      const qRes = await postQuote(
        makeJsonReq("http://localhost/api/trade/quote", {
          tokenMint: SOL_TOKEN,
          direction: "buy",
          amountBaseUnits: "100000000",
        }),
      );
      expect(qRes.status).toBe(200);
      expect(mockFetchJupiterTradeQuote).toHaveBeenCalledTimes(1);

      mockPrepareJupiterTrade.mockResolvedValueOnce({
        ok: true,
        data: { tradeId: "sol_trade_1" },
      });
      const pRes = await postPrepare(
        makeJsonReq("http://localhost/api/trade/prepare", {
          network: "solana",
          tokenMint: SOL_TOKEN,
          direction: "buy",
          amountBaseUnits: "100000000",
          userWallet: SOL_WALLET,
          idempotencyKey: "sol_idem_123456",
        }),
      );
      expect(pRes.status).toBe(201);

      mockConfirmAndReconcileSolanaTrade.mockResolvedValueOnce({
        ok: true,
        data: { tradeId: "sol_trade_1" },
      });
      const cRes = await postConfirm(
        makeJsonReq("http://localhost/api/trade/confirm", {
          tradeId: "sol_trade_1",
          txSignature:
            "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW",
        }),
      );
      expect(cRes.status).toBe(200);

      mockMarkSolanaTradeFailed.mockResolvedValueOnce({ ok: true });
      const fRes = await postFail(
        makeJsonReq("http://localhost/api/trade/fail", {
          tradeId: "sol_trade_1",
          reason: "User rejected",
        }),
      );
      expect(fRes.status).toBe(200);
    });
  });
});
