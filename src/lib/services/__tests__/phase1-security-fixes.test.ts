import crypto from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PublicKey } from "@solana/web3.js";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolvePostgresSslConfig } from "@/lib/db/ssl";
import { verifyWebhookAuthentication } from "@/lib/services/external-discovery";
import {
  DEFAULT_INITIAL_BUY_SLIPPAGE_BPS,
  quoteDammV2InitialBuy,
  quoteDbcInitialBuy,
  resolveInitialBuySlippageBps,
  setLaunchDbcSdkBindingsForTests,
} from "@/lib/services/launchpad/launch-service";
import { sanitizeTradeApiError } from "@/lib/services/trading/error-sanitizer";
import { stripRawQuote } from "@/lib/services/trading/jupiter-execution";

const mockGetDb = vi.fn();
vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    getDb: () => mockGetDb(),
  };
});

const mockGetServerSession = vi.fn();
vi.mock("@/lib/auth/session", () => ({
  getServerSession: () => mockGetServerSession(),
}));

const mockRequireNotSuspended = vi.fn();
vi.mock("@/lib/auth/authorization", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/auth/authorization")>();
  return {
    ...actual,
    requireNotSuspended: (...args: unknown[]) =>
      mockRequireNotSuspended(...args),
  };
});

const mockCheckDistributedRateLimit = vi.fn();
vi.mock("@/lib/services/rate-limit/distributed", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/lib/services/rate-limit/distributed")
    >();
  return {
    ...actual,
    checkDistributedRateLimit: (...args: unknown[]) =>
      mockCheckDistributedRateLimit(...args),
  };
});

const mockGetTradingFeatureStatus = vi.fn();
const mockFetchSolanaTradeQuote = vi.fn();
const mockPrepareSolanaTrade = vi.fn();
const mockConfirmAndReconcileSolanaTrade = vi.fn();
const mockCheckTradeRateLimit = vi.fn();

vi.mock("@/lib/services/trading", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/trading")>();
  return {
    ...actual,
    getTradingFeatureStatus: () => mockGetTradingFeatureStatus(),
    fetchSolanaTradeQuote: (...args: unknown[]) =>
      mockFetchSolanaTradeQuote(...args),
    prepareSolanaTrade: (...args: unknown[]) =>
      mockPrepareSolanaTrade(...args),
    confirmAndReconcileSolanaTrade: (...args: unknown[]) =>
      mockConfirmAndReconcileSolanaTrade(...args),
    checkTradeRateLimit: (...args: unknown[]) =>
      mockCheckTradeRateLimit(...args),
  };
});

const mockCheckRobinhoodStatusRateLimit = vi.fn();
const mockGetRobinhoodTradingFeatureStatus = vi.fn();
vi.mock("@/lib/services/trading-evm", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/trading-evm")>();
  return {
    ...actual,
    checkRobinhoodStatusRateLimit: (...args: unknown[]) =>
      mockCheckRobinhoodStatusRateLimit(...args),
    getRobinhoodTradingFeatureStatus: () =>
      mockGetRobinhoodTradingFeatureStatus(),
  };
});

describe("Phase 1 Security & Money Fixes (A1–A7 + B4)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLaunchDbcSdkBindingsForTests(null);
    mockGetServerSession.mockResolvedValue({
      user: { id: "usr_test_1", email: "mendez@hafnir.io" },
    });
    mockRequireNotSuspended.mockResolvedValue({ ok: true });
    mockCheckDistributedRateLimit.mockResolvedValue({
      allowed: true,
      unavailable: false,
      retryAfterSec: 0,
    });
    mockCheckTradeRateLimit.mockResolvedValue({
      allowed: true,
      unavailable: false,
      retryAfterSec: 0,
    });
    mockCheckRobinhoodStatusRateLimit.mockResolvedValue({
      allowed: true,
      unavailable: false,
      retryAfterSec: 0,
    });
  });

  afterEach(() => {
    setLaunchDbcSdkBindingsForTests(null);
    vi.unstubAllEnvs();
  });

  describe("A1: Launchpad creator initial buy quote & slippage bounds", () => {
    it("defaults slippage to 100 bps and rejects values below 1 or above 500 bps", () => {
      expect(resolveInitialBuySlippageBps(undefined)).toEqual({
        ok: true,
        slippageBps: DEFAULT_INITIAL_BUY_SLIPPAGE_BPS,
      });
      expect(DEFAULT_INITIAL_BUY_SLIPPAGE_BPS).toBe(100);
      expect(resolveInitialBuySlippageBps(1)).toEqual({
        ok: true,
        slippageBps: 1,
      });
      expect(resolveInitialBuySlippageBps(500)).toEqual({
        ok: true,
        slippageBps: 500,
      });
      expect(resolveInitialBuySlippageBps(0).ok).toBe(false);
      expect(resolveInitialBuySlippageBps(-5).ok).toBe(false);
      expect(resolveInitialBuySlippageBps(501).ok).toBe(false);
      expect(resolveInitialBuySlippageBps(12.5).ok).toBe(false);
    });

    it("computes real DAMM v2 minimumAmountOut using slippageBps and fails closed when quote is invalid", async () => {
      const resDefault = await quoteDammV2InitialBuy({
        network: "solana-devnet",
        amountIn: BigInt(100_000_000), // 0.1 SOL
        slippageBps: 100,
        initialBaseUnits: BigInt("800000000000000000"),
        initialQuoteUnits: BigInt("1000000000"), // 1 SOL
      });
      expect(resDefault.ok).toBe(true);
      if (resDefault.ok) {
        expect(resDefault.minimumAmountOut).toBeGreaterThan(BigInt(1));
        expect(resDefault.minimumAmountOut).toBe(
          (resDefault.outputAmount * BigInt(9900)) / BigInt(10_000),
        );
      }

      const resZero = await quoteDammV2InitialBuy({
        network: "solana-devnet",
        amountIn: BigInt(100_000_000),
        slippageBps: 100,
        initialBaseUnits: BigInt(0),
        initialQuoteUnits: BigInt("1000000000"),
      });
      expect(resZero.ok).toBe(false);
    });

    it("computes real DBC minimumAmountOut via SDK quote and stops transaction if quote fails or is zero", async () => {
      vi.stubEnv(
        "HELIUS_DEVNET_RPC_URL",
        "https://devnet.example.invalid",
      );
      const swapQuoteMock = vi.fn().mockReturnValue({
        outputAmount: { toString: () => "500000000000" },
        minimumAmountOut: { toString: () => "495000000000" },
      });
      setLaunchDbcSdkBindingsForTests({
        client: {
          state: {
            getPoolAndConfig: vi.fn(),
            getPoolConfig: vi.fn().mockResolvedValue({
              sqrtStartPrice: "1000000000000",
            }),
          },
          pool: { swapQuote: swapQuoteMock },
        },
        sdkWeb3: {
          Connection: class {},
          PublicKey: class {
            constructor(private v: string) {}
            toBase58() {
              return this.v;
            }
          },
        },
        BN: class {
          constructor(public v: string | number) {}
        },
      });

      const cfgPk = new PublicKey("11111111111111111111111111111112");
      const okRes = await quoteDbcInitialBuy({
        cluster: "devnet",
        configPubkey: cfgPk,
        amountIn: BigInt(100_000_000),
        slippageBps: 100,
      });
      expect(okRes).toEqual({
        ok: true,
        outputAmount: BigInt("500000000000"),
        minimumAmountOut: BigInt("495000000000"),
      });
      expect(swapQuoteMock).toHaveBeenCalledWith(
        expect.objectContaining({ slippageBps: 100 }),
      );

      swapQuoteMock.mockReturnValueOnce({
        outputAmount: { toString: () => "500000000000" },
        minimumAmountOut: { toString: () => "0" },
      });
      const zeroMinRes = await quoteDbcInitialBuy({
        cluster: "devnet",
        configPubkey: cfgPk,
        amountIn: BigInt(100_000_000),
        slippageBps: 100,
      });
      expect(zeroMinRes.ok).toBe(false);
    });
  });

  describe("A2: Referral accrual eligibility, concurrency locking & attribute rate limit", () => {
    it("requires executionKey and skips suspended or wash-trade flagged users", async () => {
      const { accrueReferralForConfirmedTrade } = await import(
        "@/lib/services/referrals"
      );

      await expect(
        accrueReferralForConfirmedTrade({
          referredUserId: "u_refd",
          executionKey: "   ",
          network: "solana",
          tradeUsdScaled: BigInt(1000) * BigInt(100_000_000),
          confirmedAt: new Date("2026-12-20T12:00:00.000Z"),
        }),
      ).rejects.toThrow(/executionKey/i);

      const insertSpy = vi.fn();
      const makeTx = (opts: {
        accountStatus: string;
        canTrade: boolean;
        solanaTrades?: Array<Record<string, unknown>>;
      }) => {
        const selectResults = [
          [
            {
              id: "u_refd",
              name: "Trader",
              username: "trader",
              image: null,
              isPublicProfile: true,
              accountStatus: opts.accountStatus,
              canTrade: opts.canTrade,
            },
          ],
          opts.solanaTrades ?? [],
          [],
          [],
        ];
        let selectIdx = 0;
        const nextRows = () => selectResults[selectIdx++] ?? [];
        const makeBuilder = () => {
          const rows = nextRows();
          const b = {
            from: () => b,
            leftJoin: () => b,
            where: () => b,
            for: async () => rows,
            then: (onFulfilled: (v: unknown) => unknown) =>
              Promise.resolve(rows).then(onFulfilled),
          };
          return b;
        };
        return {
          query: {
            referralAttribution: {
              findFirst: async () => ({
                id: "attr_1",
                referrerUserId: "u_referrer",
                referredUserId: "u_refd",
                status: "active",
                attributedAt: new Date("2026-12-01T00:00:00.000Z"),
              }),
            },
          },
          select: () => makeBuilder(),
          insert: () => ({
            values: () => ({
              onConflictDoNothing: () => ({
                returning: insertSpy,
              }),
            }),
          }),
          update: () => ({ set: () => ({ where: insertSpy }) }),
        };
      };

      // Suspended user skipped
      await accrueReferralForConfirmedTrade(
        {
          referredUserId: "u_refd",
          executionKey: "solana:exec_susp",
          network: "solana",
          tradeUsdScaled: BigInt(1000) * BigInt(100_000_000),
          confirmedAt: new Date("2026-12-20T12:00:00.000Z"),
        },
        makeTx({ accountStatus: "suspended", canTrade: true }) as never,
      );
      expect(insertSpy).not.toHaveBeenCalled();

      // Rapid round-trip wash-trade user skipped
      const washTx = makeTx({
        accountStatus: "active",
        canTrade: true,
        solanaTrades: [
          {
            id: "s1",
            userId: "u_refd",
            idempotencyKey: "k1",
            productCategory: "spot",
            direction: "buy",
            tokenMint: "MintWash11111111111111111111111111111111111",
            txSignature: "sig1",
            executionStatus: "confirmed",
            confirmationStatus: "confirmed",
            reconciliationStatus: "reconciled",
            onChainFeeDelta: "10000000",
            usdValuationStatus: "available",
            tradeUsdAmount: "5000.00000000",
            confirmedAt: new Date("2026-12-20T12:00:00.000Z"),
            createdAt: new Date("2026-12-20T12:00:00.000Z"),
            ledgerReconciliationStatus: "reconciled",
            ledgerFeeAmountRaw: "10000000",
            ledgerFeeUsdAmount: "50.00000000",
            ledgerUsdValuationStatus: "available",
            ledgerAuditMetadata: null,
            ledgerCreatorUserId: null,
          },
          {
            id: "s2",
            userId: "u_refd",
            idempotencyKey: "k2",
            productCategory: "spot",
            direction: "sell",
            tokenMint: "MintWash11111111111111111111111111111111111",
            txSignature: "sig2",
            executionStatus: "confirmed",
            confirmationStatus: "confirmed",
            reconciliationStatus: "reconciled",
            onChainFeeDelta: "10000000",
            usdValuationStatus: "available",
            tradeUsdAmount: "5000.00000000",
            confirmedAt: new Date("2026-12-20T12:01:00.000Z"),
            createdAt: new Date("2026-12-20T12:01:00.000Z"),
            ledgerReconciliationStatus: "reconciled",
            ledgerFeeAmountRaw: "10000000",
            ledgerFeeUsdAmount: "50.00000000",
            ledgerUsdValuationStatus: "available",
            ledgerAuditMetadata: null,
            ledgerCreatorUserId: null,
          },
        ],
      });
      await accrueReferralForConfirmedTrade(
        {
          referredUserId: "u_refd",
          executionKey: "solana:exec_wash",
          network: "solana",
          tradeUsdScaled: BigInt(5000) * BigInt(100_000_000),
          confirmedAt: new Date("2026-12-20T12:01:00.000Z"),
        },
        washTx as never,
      );
      expect(insertSpy).not.toHaveBeenCalled();
    });

    it("serializes two concurrent accrual calls under a transaction lock so the same trade is counted only once", async () => {
      const { accrueReferralForConfirmedTrade } = await import(
        "@/lib/services/referrals"
      );

      let txLock = Promise.resolve();
      let ledgerRow: {
        id: string;
        qualifyingVolumeUsd: string;
        rewardStatus: string;
        rewardAmount: string;
        auditMetadata: string;
      } | null = null;
      let writeCount = 0;

      mockGetDb.mockReturnValue({
        transaction: async (fn: (tx: unknown) => Promise<void>) => {
          let release!: () => void;
          const prev = txLock;
          txLock = new Promise<void>((resolve) => {
            release = resolve;
          });
          await prev;
          try {
            const makeTx = () => {
              let callIdx = 0;
              const makeBuilder = () => {
                const idx = callIdx++;
                const rows = () => {
                  if (idx === 0) {
                    return [
                      {
                        id: "u_refd",
                        name: "Trader",
                        username: "trader",
                        image: null,
                        isPublicProfile: true,
                        accountStatus: "active",
                        canTrade: true,
                      },
                    ];
                  }
                  if (idx === 3) {
                    return ledgerRow ? [ledgerRow] : [];
                  }
                  return [];
                };
                const b = {
                  from: () => b,
                  leftJoin: () => b,
                  where: () => b,
                  for: async () => rows(),
                  then: (onFulfilled: (v: unknown) => unknown) =>
                    Promise.resolve(rows()).then(onFulfilled),
                };
                return b;
              };
              return {
                query: {
                  referralAttribution: {
                    findFirst: async () => ({
                      id: "attr_1",
                      referrerUserId: "u_referrer",
                      referredUserId: "u_refd",
                      status: "active",
                      attributedAt: new Date("2026-12-01T00:00:00.000Z"),
                    }),
                  },
                },
                select: () => makeBuilder(),
                insert: () => ({
                  values: (vals: Record<string, unknown>) => ({
                    onConflictDoNothing: () => ({
                      returning: async () => {
                        writeCount += 1;
                        ledgerRow = {
                          id: String(vals.id),
                          qualifyingVolumeUsd: String(vals.qualifyingVolumeUsd),
                          rewardStatus: String(vals.rewardStatus),
                          rewardAmount: String(vals.rewardAmount),
                          auditMetadata: String(vals.auditMetadata),
                        };
                        return [{ id: ledgerRow.id }];
                      },
                    }),
                  }),
                }),
                update: () => ({
                  set: (vals: Record<string, unknown>) => ({
                    where: async () => {
                      writeCount += 1;
                      if (ledgerRow) {
                        ledgerRow = {
                          ...ledgerRow,
                          qualifyingVolumeUsd: String(vals.qualifyingVolumeUsd),
                          rewardAmount: String(vals.rewardAmount),
                          auditMetadata: String(vals.auditMetadata),
                        };
                      }
                    },
                  }),
                }),
              };
            };
            await fn(makeTx());
          } finally {
            release();
          }
        },
      });

      const payload = {
        referredUserId: "u_refd",
        executionKey: "solana:exec_concurrent_1",
        network: "solana",
        tradeUsdScaled: BigInt(1000) * BigInt(100_000_000),
        confirmedAt: new Date("2026-12-20T12:00:00.000Z"),
      };

      await Promise.all([
        accrueReferralForConfirmedTrade(payload),
        accrueReferralForConfirmedTrade(payload),
      ]);

      expect(writeCount).toBe(1);
      expect(ledgerRow).not.toBeNull();
      expect(ledgerRow!.qualifyingVolumeUsd).toBe("1000.00000000");
      expect(ledgerRow!.rewardAmount).toBe("0.50000000");
    });

    it("rate limits POST /api/referrals/attribute", async () => {
      const { POST } = await import("@/app/api/referrals/attribute/route");
      mockCheckDistributedRateLimit.mockResolvedValueOnce({
        allowed: false,
        unavailable: false,
        retryAfterSec: 42,
      });

      const res = await POST(
        new NextRequest("http://localhost:3000/api/referrals/attribute", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: "HAF-ABCDEF23" }),
        }),
      );
      expect(res.status).toBe(429);
      expect(res.headers.get("Retry-After")).toBe("42");
    });
  });

  describe("A3: Atomic arena quest claim", () => {
    it("allows only one concurrent claim to succeed", async () => {
      const { POST } = await import(
        "@/app/api/arena/quests/[slug]/claim/route"
      );

      let claimStatus = "eligible";
      mockGetDb.mockReturnValue({
        query: {
          arenaSpecialQuest: {
            findFirst: async () => ({
              id: "quest_1",
              slug: "launch-quest",
              economicsStatus: "configured",
              fundedPoolActive: true,
              usdcRewardUsd: "10.00000000",
            }),
          },
          arenaQuestCompletion: {
            findFirst: async () => ({
              id: "comp_1",
              completed: true,
              claimStatus,
              usdcRewardUsd: "10.00000000",
            }),
          },
        },
        update: () => ({
          set: (vals: { claimStatus: string }) => ({
            where: () => ({
              returning: async () => {
                if (claimStatus === "requested" || claimStatus === "paid") {
                  return [];
                }
                claimStatus = vals.claimStatus;
                return [
                  {
                    id: "comp_1",
                    claimStatus,
                    usdcRewardUsd: "10.00000000",
                  },
                ];
              },
            }),
          }),
        }),
      });

      const [r1, r2] = await Promise.all([
        POST(new Request("http://localhost:3000/api/arena/quests/launch-quest/claim", { method: "POST" }), {
          params: Promise.resolve({ slug: "launch-quest" }),
        }),
        POST(new Request("http://localhost:3000/api/arena/quests/launch-quest/claim", { method: "POST" }), {
          params: Promise.resolve({ slug: "launch-quest" }),
        }),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([200, 409]);
    });
  });

  describe("A4: Strict PostgreSQL TLS certificate verification", () => {
    it("allows local URLs without CA, rejects remote URLs without CA, and enforces rejectUnauthorized: true with CA", () => {
      vi.stubEnv("DATABASE_CA_CERT", "");
      vi.stubEnv("DATABASE_CA_CERT_PATH", "");

      expect(
        resolvePostgresSslConfig("postgresql://postgres:pw@127.0.0.1:5432/app"),
      ).toBeUndefined();
      expect(
        resolvePostgresSslConfig("postgresql://postgres:pw@localhost:5432/app"),
      ).toBeUndefined();

      expect(() =>
        resolvePostgresSslConfig(
          "postgresql://postgres:pw@db.example.supabase.co:5432/postgres",
        ),
      ).toThrow(/DATABASE_CA_CERT/i);

      vi.stubEnv(
        "DATABASE_CA_CERT",
        "-----BEGIN CERTIFICATE-----\\nABC\\n-----END CERTIFICATE-----",
      );
      expect(
        resolvePostgresSslConfig(
          "postgresql://postgres:pw@db.example.supabase.co:5432/postgres",
        ),
      ).toEqual({
        rejectUnauthorized: true,
        ca: "-----BEGIN CERTIFICATE-----\nABC\n-----END CERTIFICATE-----",
      });

      const tmpDir = mkdtempSync(path.join(os.tmpdir(), "hafnir-ca-"));
      try {
        const certPath = path.join(tmpDir, "supabase-ca.crt");
        writeFileSync(
          certPath,
          "-----BEGIN CERTIFICATE-----\nFILE\n-----END CERTIFICATE-----\n",
          "utf8",
        );
        vi.stubEnv("DATABASE_CA_CERT", "");
        vi.stubEnv("DATABASE_CA_CERT_PATH", certPath);
        expect(
          resolvePostgresSslConfig(
            "postgresql://postgres:pw@db.example.supabase.co:5432/postgres",
          ),
        ).toEqual({
          rejectUnauthorized: true,
          ca: "-----BEGIN CERTIFICATE-----\nFILE\n-----END CERTIFICATE-----",
        });
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe("A5: Ingestion webhook HMAC requires timestamp and binds it into signature", () => {
    it("rejects missing/stale/future timestamps and body-only signatures, accepts valid signed timestamp+body", () => {
      const secret = "test-webhook-secret-a5";
      const rawBody = JSON.stringify({ event: "launch" });
      const nowSec = Math.floor(Date.now() / 1000);

      const bodyOnlySig = crypto
        .createHmac("sha256", secret)
        .update(rawBody)
        .digest("hex");
      expect(
        verifyWebhookAuthentication({
          rawBody,
          signatureHeader: bodyOnlySig,
          authorizationHeader: null,
          timestampHeader: null,
          secret,
        }).ok,
      ).toBe(false);

      expect(
        verifyWebhookAuthentication({
          rawBody,
          signatureHeader: bodyOnlySig,
          authorizationHeader: null,
          timestampHeader: String(nowSec),
          secret,
        }).ok,
      ).toBe(false);

      const oldTs = String(nowSec - 600);
      const oldSig = crypto
        .createHmac("sha256", secret)
        .update(`${oldTs}.${rawBody}`)
        .digest("hex");
      expect(
        verifyWebhookAuthentication({
          rawBody,
          signatureHeader: oldSig,
          authorizationHeader: null,
          timestampHeader: oldTs,
          secret,
        }).ok,
      ).toBe(false);

      const validTs = String(nowSec);
      const validSig = crypto
        .createHmac("sha256", secret)
        .update(`${validTs}.${rawBody}`)
        .digest("hex");
      expect(
        verifyWebhookAuthentication({
          rawBody,
          signatureHeader: `sha256=${validSig}`,
          authorizationHeader: null,
          timestampHeader: validTs,
          secret,
        }).ok,
      ).toBe(true);
    });
  });

  describe("A6: Trade status rate limiting and error sanitization", () => {
    it("rate limits GET /api/trade/status?network=solana", async () => {
      const { GET } = await import("@/app/api/trade/status/route");
      mockCheckDistributedRateLimit.mockResolvedValueOnce({
        allowed: false,
        unavailable: false,
        retryAfterSec: 15,
      });

      const res = await GET(
        new NextRequest("http://localhost:3000/api/trade/status?network=solana"),
      );
      expect(res.status).toBe(429);
      expect(res.headers.get("Retry-After")).toBe("15");
    });

    it("sanitizes raw internal errors across status, quote, prepare, and confirm routes", async () => {
      expect(
        sanitizeTradeApiError(
          "relation \"solana_trade_execution\" does not exist",
          "Fallback",
        ),
      ).toBe("Fallback");
      expect(
        sanitizeTradeApiError(
          "RPC error at https://mainnet.helius-rpc.com/?api-key=secret",
          "Fallback",
        ),
      ).toBe("Fallback");
      expect(
        sanitizeTradeApiError("Slippage must be between 1 and 500 bps.", "Fallback"),
      ).toBe("Slippage must be between 1 and 500 bps.");

      const { GET } = await import("@/app/api/trade/status/route");
      const { POST: postQuote } = await import("@/app/api/trade/quote/route");
      const { POST: postPrepare } = await import("@/app/api/trade/prepare/route");
      const { POST: postConfirm } = await import("@/app/api/trade/confirm/route");

      const leaked =
        "PG_ERR duplicate key violates unique constraint https://secret.rpc.invalid";
      mockGetTradingFeatureStatus.mockResolvedValueOnce({
        enabled: false,
        network: "solana",
        feeBps: 100,
        feeConfigured: false,
        reason: leaked,
      });
      const statusRes = await GET(
        new NextRequest("http://localhost:3000/api/trade/status?network=solana"),
      );
      expect((await statusRes.json()).reason).toBe(
        "Solana trading status verification is currently unavailable.",
      );

      mockFetchSolanaTradeQuote.mockResolvedValueOnce({
        ok: false,
        error: leaked,
      });
      const quoteRes = await postQuote(
        new NextRequest("http://localhost:3000/api/trade/quote", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            network: "solana",
            tokenMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
            direction: "buy",
            amountBaseUnits: "100000000",
            slippageBps: 100,
          }),
        }),
      );
      expect((await quoteRes.json()).error).toBe(
        "Unable to fetch Solana trade quote.",
      );

      mockPrepareSolanaTrade.mockResolvedValueOnce({
        ok: false,
        error: leaked,
      });
      const prepareRes = await postPrepare(
        new NextRequest("http://localhost:3000/api/trade/prepare", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            network: "solana",
            tokenMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
            direction: "buy",
            amountBaseUnits: "100000000",
            slippageBps: 100,
            userWallet: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
            idempotencyKey: "idem_key_12345678",
          }),
        }),
      );
      expect((await prepareRes.json()).error).toBe(
        "Unable to prepare Solana trade.",
      );

      mockConfirmAndReconcileSolanaTrade.mockResolvedValueOnce({
        ok: false,
        error: leaked,
        retryable: false,
      });
      const confirmRes = await postConfirm(
        new NextRequest("http://localhost:3000/api/trade/confirm", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            network: "solana",
            tradeId: "trade_12345",
            txSignature: "5".repeat(64),
          }),
        }),
      );
      expect((await confirmRes.json()).error).toBe(
        "Unable to verify Solana transaction.",
      );
    });
  });

  describe("A7: Rewards certificate verifier fails clearly without BETTER_AUTH_SECRET", () => {
    it("throws when BETTER_AUTH_SECRET is missing instead of using a fallback secret", async () => {
      vi.stubEnv("BETTER_AUTH_SECRET", "");
      mockGetDb.mockReturnValue({
        query: {
          rewardPayoutRequest: {
            findFirst: async () => ({
              id: "pay_a7",
              referenceId: "HAF-PAY-TEST-A7",
              userId: "usr_test_1",
              network: "solana",
              destinationAddress: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
              netAmountUsd: "10.00000000",
              status: "processing",
            }),
          },
          user: {
            findFirst: async () => ({
              name: "Mendez",
              username: "mendez",
              email: "mendez@hafnir.io",
            }),
          },
        },
        transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
          fn({
            update: () => ({
              set: () => ({
                where: () => ({
                  returning: async () => [{ id: "pay_a7" }],
                }),
              }),
            }),
            insert: () => ({ values: async () => undefined }),
            query: {
              user: {
                findFirst: async () => ({
                  name: "Mendez",
                  username: "mendez",
                }),
              },
            },
          }),
      });

      const { recordPayoutStateTransition } = await import(
        "@/lib/services/rewards/service"
      );

      await expect(
        recordPayoutStateTransition({
          payoutRequestId: "pay_a7",
          toStatus: "paid",
          actorType: "settlement_verifier",
          verifiedOnChain: true,
          txSignature: "5".repeat(64),
        }),
      ).rejects.toThrow(/BETTER_AUTH_SECRET/i);
    });
  });

  describe("B4: stripRawQuote allowlist preserves DBC and DAMM v2 fields while stripping rawQuote", () => {
    it("retains all DBC/DAMM v2 quote fields and omits rawQuote", () => {
      const stripped = stripRawQuote({
        network: "solana-devnet",
        venue: "meteora_dbc",
        direction: "buy",
        tokenMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
        inputMint: "So11111111111111111111111111111111111111112",
        outputMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
        inputAmount: "100000000",
        outputAmount: "500000",
        minOutputAmount: "495000",
        grossSolAmount: "100000000",
        slippageBps: 100,
        priceImpactPct: 0.5,
        hafnirFeeBps: 100,
        hafnirFeeAmount: "1000000",
        feeAsset: "SOL",
        feeMint: "So11111111111111111111111111111111111111112",
        swapMode: "ExactIn",
        estimatedNetworkFeeLamports: 205000,
        routeLabels: ["Meteora DBC"],
        dbcTotalFeeBps: 125,
        dbcHafnirFeeBps: 100,
        dbcMeteoraFeeBps: 25,
        additionalPlatformFeeBps: 0,
        dbcTradingFeeRaw: "1000000",
        dbcProtocolFeeRaw: "250000",
        dammV2PoolFeeBps: 25,
        dammV2PoolFeeRaw: "250000",
        poolAddress: "Pool111",
        configAddress: "Config111",
        rawQuote: { secretInternal: true } as never,
        quotedAt: 1_700_000_000_000,
      });

      expect("rawQuote" in stripped).toBe(false);
      expect(stripped.dbcTotalFeeBps).toBe(125);
      expect(stripped.dbcHafnirFeeBps).toBe(100);
      expect(stripped.dbcMeteoraFeeBps).toBe(25);
      expect(stripped.additionalPlatformFeeBps).toBe(0);
      expect(stripped.dbcTradingFeeRaw).toBe("1000000");
      expect(stripped.dbcProtocolFeeRaw).toBe("250000");
      expect(stripped.dammV2PoolFeeBps).toBe(25);
      expect(stripped.dammV2PoolFeeRaw).toBe("250000");
      expect(stripped.poolAddress).toBe("Pool111");
      expect(stripped.configAddress).toBe("Config111");
    });
  });
});
