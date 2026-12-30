import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildPayoutEligibilityEmail,
  buildPayoutFailedEmail,
  buildPayoutProcessingEmail,
  buildPayoutRequestedEmail,
  buildPayoutSuccessEmail,
} from "@/lib/email/templates";
import {
  computeRewardBalancesFromRows,
  formatScaledUsd2,
  validatePayoutDestinationAddress,
} from "@/lib/services/rewards";

const VALID_SOLANA = "So11111111111111111111111111111111111111112";
const VALID_EVM = "0x1111111111111111111111111111111111111111";

describe("Rewards & Payouts domain logic", () => {
  it("computes available, pending, reserved, and paid balances excluding pending rewards from eligibility", () => {
    const belowMin = computeRewardBalancesFromRows({
      ledgerRows: [
        {
          economicsStatus: "configured",
          rewardStatus: "approved",
          rewardAmount: "4.99000000",
        },
        {
          economicsStatus: "configured",
          rewardStatus: "pending_review",
          rewardAmount: "100.00000000",
        },
        {
          economicsStatus: "unconfigured",
          rewardStatus: "awaiting_economics",
          rewardAmount: null,
        },
      ],
      payoutRows: [],
    });

    expect(formatScaledUsd2(belowMin.availableScaled)).toBe("4.99");
    expect(formatScaledUsd2(belowMin.pendingScaled)).toBe("100.00");
    expect(formatScaledUsd2(belowMin.totalEarnedScaled)).toBe("104.99");
    expect(belowMin.isEligibleForPayout).toBe(false);
    expect(belowMin.awaitingEconomicsCount).toBe(1);

    const eligibleAfterPartial = computeRewardBalancesFromRows({
      ledgerRows: [
        {
          economicsStatus: "configured",
          rewardStatus: "approved",
          rewardAmount: "80.00000000",
        },
      ],
      payoutRows: [
        { status: "requested", amountUsd: "25.00000000" },
        { status: "paid", amountUsd: "25.00000000" },
        { status: "failed", amountUsd: "25.00000000" }, // failed does not reserve balance
      ],
    });

    expect(formatScaledUsd2(eligibleAfterPartial.reservedScaled)).toBe("25.00");
    expect(formatScaledUsd2(eligibleAfterPartial.totalPaidScaled)).toBe("25.00");
    expect(formatScaledUsd2(eligibleAfterPartial.availableScaled)).toBe("30.00");
    expect(eligibleAfterPartial.isEligibleForPayout).toBe(true);
  });

  it("validates addresses strictly per selected payout network", () => {
    expect(validatePayoutDestinationAddress("solana", VALID_SOLANA).ok).toBe(
      true,
    );
    expect(validatePayoutDestinationAddress("solana", VALID_EVM).ok).toBe(
      false,
    );
    expect(validatePayoutDestinationAddress("robinhood", VALID_EVM).ok).toBe(
      true,
    );
    expect(validatePayoutDestinationAddress("robinhood", VALID_SOLANA).ok).toBe(
      false,
    );
  });

  it("builds branded email templates for all 5 payout lifecycle events", () => {
    const elig = buildPayoutEligibilityEmail({
      name: "@alex",
      availableBalanceUsd: "42.50",
    });
    expect(elig.subject).toContain("$42.50");
    expect(elig.html).toContain("/rewards?action=payout");
    expect(elig.text).toContain("Continue Accumulating");

    const req = buildPayoutRequestedEmail({
      name: "@alex",
      referenceId: "HAF-PAY-20261210-ABCD1234",
      amountUsd: "25.00",
      network: "solana",
      destinationAddress: VALID_SOLANA,
    });
    expect(req.html).toContain("0%");
    expect(req.html).toContain("HAF-PAY-20261210-ABCD1234");

    const proc = buildPayoutProcessingEmail({
      name: "@alex",
      referenceId: "HAF-PAY-20261210-ABCD1234",
      amountUsd: "25.00",
      network: "robinhood",
    });
    expect(proc.html).toContain("Robinhood Chain");

    const paid = buildPayoutSuccessEmail({
      name: "@alex",
      referenceId: "HAF-PAY-20261210-ABCD1234",
      amountUsd: "25.00",
      network: "solana",
      txSignature: "5xSig1234567890",
      verificationCode: "HAF-CERT-1234567890AB",
    });
    expect(paid.html).toContain("/rewards/certificates/HAF-PAY-20261210-ABCD1234");
    expect(paid.html).toContain("HAF-CERT-1234567890AB");

    const failed = buildPayoutFailedEmail({
      name: "@alex",
      referenceId: "HAF-PAY-20261210-ABCD1234",
      amountUsd: "25.00",
      reason: "RPC timeout",
    });
    expect(failed.html).toContain("RPC timeout");
  });
});

describe("Rewards & Payouts service safeguards", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("blocks marking a payout paid without independent on-chain verification and txSignature", async () => {
    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        query: {
          rewardPayoutRequest: {
            findFirst: vi.fn(async () => ({
              id: "pay_1",
              referenceId: "HAF-PAY-1",
              userId: "u1",
              network: "solana",
              destinationAddress: VALID_SOLANA,
              netAmountUsd: "25.00000000",
              status: "processing",
            })),
          },
        },
      }),
    }));

    const { recordPayoutStateTransition } = await import(
      "@/lib/services/rewards"
    );

    const noProof = await recordPayoutStateTransition({
      payoutRequestId: "pay_1",
      toStatus: "paid",
      actorType: "settlement_verifier",
      txSignature: "5xSig",
      verifiedOnChain: false,
    });
    expect(noProof.ok).toBe(false);

    const noTx = await recordPayoutStateTransition({
      payoutRequestId: "pay_1",
      toStatus: "paid",
      actorType: "settlement_verifier",
      txSignature: "",
      verifiedOnChain: true,
    });
    expect(noTx.ok).toBe(false);
  });

  it("returns null certificate when payout is not confirmed paid", async () => {
    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        query: {
          rewardPayoutCertificate: {
            findFirst: vi.fn(async () => ({
              id: "cert_1",
              payoutRequestId: "pay_1",
              referenceId: "HAF-PAY-1",
              verificationCode: "HAF-CERT-ABC",
              recipientDisplayName: "@alex",
              amountUsd: "25.00000000",
              rewardCategory: "Referral",
              network: "solana",
              destinationAddress: VALID_SOLANA,
              txSignature: "5xSig",
              issuedAt: new Date(),
            })),
          },
          rewardPayoutRequest: {
            findFirst: vi.fn(async () => null),
          },
        },
      }),
    }));

    const { getPayoutCertificateByReference } = await import(
      "@/lib/services/rewards"
    );
    const cert = await getPayoutCertificateByReference("HAF-PAY-1");
    expect(cert).toBeNull();
  });

  it("serializes concurrent createPayoutRequest calls per user so total reserved never exceeds available balance", async () => {
    process.env.PAYOUTS_ENABLED = "true";
    const payouts: Array<{
      id: string;
      status: string;
      amountUsd: string;
      network: string;
      destinationAddressNormalized: string;
    }> = [];
    const forUpdateSpy = vi.fn();
    let lockQueue = Promise.resolve();

    const { rewardPayoutRequest, user } = await import("@/lib/db/schema");

    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        query: {
          user: {
            findFirst: vi.fn(async () => ({
              email: "trader@hafnir.io",
              name: "Alex",
              username: "alex",
            })),
          },
        },
        transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
          // Simulate PostgreSQL row-level FOR UPDATE serialization
          let release!: () => void;
          const prev = lockQueue;
          lockQueue = new Promise<void>((r) => {
            release = r;
          });
          await prev;

          try {
            const tx = {
              select: () => ({
                from: (table: unknown) => ({
                  where: () => {
                    if (table === user) {
                      return {
                        for: (mode: string) => {
                          forUpdateSpy(mode);
                          return Promise.resolve([{ id: "u1" }]);
                        },
                      };
                    }
                    if (table === rewardPayoutRequest) {
                      return Promise.resolve([...payouts]);
                    }
                    return Promise.resolve([
                      {
                        rewardType: "cashback",
                        status: "available",
                        usdValuationStatus: "available",
                        rewardUsdAmount: "60.00000000",
                      },
                    ]);
                  },
                }),
              }),
              query: {
                rewardPayoutRequest: {
                  findFirst: vi.fn(async () => null),
                },
              },
              insert: (table: unknown) => ({
                values: (vals: Record<string, unknown>) => {
                  if (table === rewardPayoutRequest) {
                    const row = {
                      id: String(vals.id),
                      referenceId: String(vals.referenceId),
                      network: String(vals.network),
                      destinationType: String(vals.destinationType),
                      destinationAddress: String(vals.destinationAddress),
                      destinationAddressNormalized: String(
                        vals.destinationAddressNormalized,
                      ),
                      amountUsd: String(vals.amountUsd),
                      platformFeeUsd: String(vals.platformFeeUsd),
                      netAmountUsd: String(vals.netAmountUsd),
                      networkFeeNote: String(vals.networkFeeNote),
                      status: String(vals.status),
                      txSignature: null,
                      failureReason: null,
                      requestedAt: new Date(),
                      processingAt: null,
                      paidAt: null,
                      failedAt: null,
                    };
                    payouts.push(row);
                    return { returning: async () => [row] };
                  }
                  return Promise.resolve([]);
                },
              }),
            };
            return await fn(tx);
          } finally {
            release();
          }
        },
      }),
    }));

    const { createPayoutRequest } = await import("@/lib/services/rewards");

    const [r1, r2] = await Promise.all([
      createPayoutRequest({
        userId: "u1",
        input: {
          network: "solana",
          destinationType: "external",
          destinationAddress: VALID_SOLANA,
          amountUsd: "40.00",
          idempotencyKey: "key-11111111",
        },
      }),
      createPayoutRequest({
        userId: "u1",
        input: {
          network: "solana",
          destinationType: "external",
          destinationAddress: VALID_SOLANA,
          amountUsd: "30.00",
          idempotencyKey: "key-22222222",
        },
      }),
    ]);

    expect(forUpdateSpy).toHaveBeenCalledTimes(2);
    expect(forUpdateSpy).toHaveBeenCalledWith("update");
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(false);
    if (!r2.ok) {
      expect(r2.status).toBe(400);
      expect(r2.error).toContain("exceeds available rewards");
    }
    expect(payouts).toHaveLength(1);
    expect(payouts[0]?.amountUsd).toBe("40.00000000");
    delete process.env.PAYOUTS_ENABLED;
  });

  it("claims eligibility notification cycle atomically and handles delivery failures without duplicate sends", async () => {
    process.env.RESEND_API_KEY = "re_test";
    process.env.RESEND_FROM_EMAIL = "HAFNIR <no-reply@hafnir.io>";
    const mockSend = vi.fn(async () => {
      throw new Error("Resend 503");
    });
    vi.doMock("@/lib/email/resend", () => ({
      sendTransactionalEmail: mockSend,
    }));

    let cycleClaimed = false;
    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        insert: () => ({
          values: () => ({
            onConflictDoUpdate: () => ({
              returning: async () => {
                if (!cycleClaimed) {
                  cycleClaimed = true;
                  return [{ userId: "u1" }];
                }
                return [];
              },
            }),
          }),
        }),
      }),
    }));

    const { syncEligibilityNotificationCycle } = await import(
      "@/lib/services/rewards"
    );

    const [c1, c2] = await Promise.all([
      syncEligibilityNotificationCycle({
        userId: "u1",
        availableScaled: BigInt(30_00000000),
        userEmail: "alex@hafnir.io",
        userName: "@alex",
      }),
      syncEligibilityNotificationCycle({
        userId: "u1",
        availableScaled: BigInt(35_00000000),
        userEmail: "alex@hafnir.io",
        userName: "@alex",
      }),
    ]);

    expect([c1.notified, c2.notified].sort()).toEqual([false, true]);
    expect(mockSend).toHaveBeenCalledTimes(1);

    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_FROM_EMAIL;
  });

  it("aborts recordPayoutStateTransition without writing events or certificates when conditional update loses a race", async () => {
    const insertSpy = vi.fn();

    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        query: {
          rewardPayoutRequest: {
            findFirst: vi.fn(async () => ({
              id: "pay_1",
              referenceId: "HAF-PAY-1",
              userId: "u1",
              network: "solana",
              destinationAddress: VALID_SOLANA,
              netAmountUsd: "25.00000000",
              status: "processing",
            })),
          },
        },
        transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
          fn({
            update: () => ({
              set: () => ({
                where: () => ({
                  returning: async () => [], // 0 rows updated (lost race)
                }),
              }),
            }),
            insert: insertSpy,
          }),
      }),
    }));

    const { recordPayoutStateTransition } = await import(
      "@/lib/services/rewards"
    );

    const res = await recordPayoutStateTransition({
      payoutRequestId: "pay_1",
      toStatus: "paid",
      actorType: "settlement_verifier",
      txSignature: "5xVerifiedSig",
      verifiedOnChain: true,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("Concurrent payout state change");
    }
    expect(insertSpy).not.toHaveBeenCalled();
  });
});
