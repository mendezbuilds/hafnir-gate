import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  evmTradeExecution,
  platformFeeLedger,
  referralAttribution,
  referralCode,
  solanaTradeExecution,
  tradeRewardLedger,
  user,
} from "@/lib/db/schema";
import {
  attributeReferralToUser,
  generateReferralCodeCandidate,
  getOrCreateReferralCodeForUser,
  getReferralListForUser,
  getReferralOverviewForUser,
  isValidReferralCodeFormat,
} from "@/lib/services/referrals";

const {
  codesStore,
  attributionsStore,
  tradeRewardStore,
  feeLedgerStore,
  usersStore,
  solanaStore,
  evmStore,
} = vi.hoisted(() => ({
  codesStore: [] as Array<{
    id: string;
    userId: string;
    code: string;
    codeNormalized: string;
    createdAt: Date;
  }>,
  attributionsStore: [] as Array<{
    id: string;
    referrerUserId: string;
    referredUserId: string;
    referralCodeId: string;
    referralCodeUsed: string;
    status: string;
    attributedAt: Date;
    createdAt: Date;
  }>,
  tradeRewardStore: [] as Array<{
    id: string;
    feeLedgerId: string;
    userId: string;
    rewardType: string;
    status: string;
    usdValuationStatus: string;
    feeAssetSymbol: string;
    rewardUsdAmount: string | null;
    createdAt: Date;
  }>,
  feeLedgerStore: [] as Array<{
    id: string;
    traderUserId: string;
    referrerUserId: string | null;
  }>,
  usersStore: [] as Array<{
    id: string;
    name: string;
    username: string | null;
    image: string | null;
    isPublicProfile: boolean;
    accountStatus: string;
    canTrade: boolean;
    createdAt?: Date;
  }>,
  solanaStore: [] as Array<Record<string, unknown>>,
  evmStore: [] as Array<Record<string, unknown>>,
}));

function extractStrings(obj: unknown): string[] {
  const seen = new WeakSet<object>();
  const stack: unknown[] = [obj];
  const out: string[] = [];
  while (stack.length > 0) {
    const curr = stack.pop();
    if (typeof curr === "string") {
      out.push(curr);
    } else if (curr && typeof curr === "object") {
      if (seen.has(curr)) continue;
      seen.add(curr);
      if (Array.isArray(curr)) {
        for (const item of curr) stack.push(item);
      } else {
        for (const val of Object.values(curr)) stack.push(val);
      }
    }
  }
  return out;
}

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    query: {
      referralCode: {
        findFirst: async ({ where }: { where: unknown }) => {
          const strs = extractStrings(where);
          return (
            codesStore.find(
              (c) => strs.includes(c.userId) || strs.includes(c.codeNormalized),
            ) ?? null
          );
        },
      },
      referralAttribution: {
        findFirst: async ({ where }: { where: unknown }) => {
          const strs = extractStrings(where);
          return (
            attributionsStore.find((a) => strs.includes(a.referredUserId)) ??
            null
          );
        },
      },
    },
    select: () => ({
      from: (table: unknown) => {
        const makeRes = (rows: unknown[]) => {
          const p = Promise.resolve(rows) as Promise<unknown[]> & {
            limit: (n: number) => Promise<unknown[]>;
            orderBy: () => Promise<unknown[]>;
          };
          p.limit = async (n: number) => rows.slice(0, n);
          p.orderBy = async () => rows;
          return p;
        };
        return {
          innerJoin: (joinedTable: unknown) => ({
            where: (whereObj: unknown) => {
              const strs = extractStrings(whereObj);
              if (table === tradeRewardLedger && joinedTable === platformFeeLedger) {
                const joined = tradeRewardStore
                  .filter(
                    (r) =>
                      strs.includes(r.userId) && r.rewardType === "referrer",
                  )
                  .map((r) => {
                    const fee = feeLedgerStore.find((f) => f.id === r.feeLedgerId);
                    return {
                      id: r.id,
                      status: r.status,
                      usdValuationStatus: r.usdValuationStatus,
                      rewardUsdAmount: r.rewardUsdAmount,
                      feeAssetSymbol: r.feeAssetSymbol,
                      confirmedAt: r.createdAt,
                      createdAt: r.createdAt,
                      traderUserId: fee?.traderUserId ?? "",
                    };
                  });
                return makeRes(joined);
              }
              return makeRes([]);
            },
          }),
          where: (whereObj: unknown) => {
            const strs = extractStrings(whereObj);
            if (table === referralAttribution) {
              return makeRes(
                attributionsStore.filter((a) =>
                  strs.includes(a.referrerUserId),
                ),
              );
            }
            if (table === tradeRewardLedger) {
              return makeRes(
                tradeRewardStore.filter((r) => strs.includes(r.userId)),
              );
            }
            if (table === user) {
              return makeRes(usersStore.filter((u) => strs.includes(u.id)));
            }
            if (table === solanaTradeExecution) {
              return makeRes(
                solanaStore.filter((r) => strs.includes(String(r.userId))),
              );
            }
            if (table === evmTradeExecution) {
              return makeRes(
                evmStore.filter((r) => strs.includes(String(r.userId))),
              );
            }
            return makeRes([]);
          },
        };
      },
    }),
    insert: (table: unknown) => ({
      values: (val: Record<string, unknown>) => ({
        onConflictDoNothing: () => {
          let inserted: unknown[] = [];
          if (table === referralCode) {
            const conflict = codesStore.some(
              (c) =>
                c.userId === val.userId ||
                c.codeNormalized === val.codeNormalized,
            );
            if (!conflict) {
              const row = {
                id: String(val.id),
                userId: String(val.userId),
                code: String(val.code),
                codeNormalized: String(val.codeNormalized),
                createdAt: new Date(),
              };
              codesStore.push(row);
              inserted = [row];
            }
          } else if (table === referralAttribution) {
            const conflict = attributionsStore.some(
              (a) => a.referredUserId === val.referredUserId,
            );
            if (!conflict && val.referrerUserId !== val.referredUserId) {
              const row = {
                id: String(val.id),
                referrerUserId: String(val.referrerUserId),
                referredUserId: String(val.referredUserId),
                referralCodeId: String(val.referralCodeId),
                referralCodeUsed: String(val.referralCodeUsed),
                status: String(val.status ?? "active"),
                attributedAt: (val.attributedAt as Date) ?? new Date(),
                createdAt: new Date(),
              };
              attributionsStore.push(row);
              inserted = [row];
            }
          }
          const res = Promise.resolve(inserted) as Promise<unknown[]> & {
            returning: () => Promise<unknown[]>;
          };
          res.returning = async () => inserted;
          return res;
        },
      }),
    }),
  }),
}));

describe("Phase 2: Referral Attribution & Unified Trade Reward Ledger Reads", () => {
  beforeEach(() => {
    codesStore.length = 0;
    attributionsStore.length = 0;
    tradeRewardStore.length = 0;
    feeLedgerStore.length = 0;
    usersStore.length = 0;
    solanaStore.length = 0;
    evmStore.length = 0;
  });

  it("generates unique valid referral codes and persists idempotently per user", async () => {
    const c1 = generateReferralCodeCandidate();
    const c2 = generateReferralCodeCandidate();
    expect(isValidReferralCodeFormat(c1)).toBe(true);
    expect(isValidReferralCodeFormat(c2)).toBe(true);

    const first = await getOrCreateReferralCodeForUser("user_ref_1");
    const second = await getOrCreateReferralCodeForUser("user_ref_1");
    expect(first.code).toBe(second.code);
    expect(first.referralLink).toContain(`/signup?ref=${first.code}`);
  });

  it("enforces valid attribution, rejects self-referral, and prevents duplicate or mutable attribution", async () => {
    const ref1 = await getOrCreateReferralCodeForUser("user_ref_1");
    const ref2 = await getOrCreateReferralCodeForUser("user_ref_2");

    const selfRes = await attributeReferralToUser({
      referredUserId: "user_ref_1",
      code: ref1.code,
    });
    expect(selfRes.ok).toBe(false);
    if (!selfRes.ok) expect(selfRes.status).toBe(400);

    usersStore.push({
      id: "user_new_1",
      name: "New User",
      username: "new_user_1",
      image: null,
      isPublicProfile: false,
      accountStatus: "active",
      canTrade: true,
      createdAt: new Date(),
    });

    const okRes = await attributeReferralToUser({
      referredUserId: "user_new_1",
      code: ref1.code.toLowerCase(),
    });
    expect(okRes.ok).toBe(true);
    expect(attributionsStore).toHaveLength(1);

    const changeRes = await attributeReferralToUser({
      referredUserId: "user_new_1",
      code: ref2.code,
    });
    expect(changeRes.ok).toBe(false);
    if (!changeRes.ok) expect(changeRes.status).toBe(409);
    expect(attributionsStore).toHaveLength(1);
    expect(attributionsStore[0]?.referrerUserId).toBe("user_ref_1");
  });

  it("reads Referral Rewards directly from trade_reward_ledger with privacy-safe labels and pagination", async () => {
    const refCode = await getOrCreateReferralCodeForUser("user_referrer");
    usersStore.push(
      {
        id: "user_ref_a",
        name: "Private A",
        username: "secret_a",
        image: null,
        isPublicProfile: false,
        accountStatus: "active",
        canTrade: true,
        createdAt: new Date(),
      },
      {
        id: "user_ref_b",
        name: "Public B",
        username: "public_b",
        image: null,
        isPublicProfile: true,
        accountStatus: "active",
        canTrade: true,
        createdAt: new Date(),
      },
    );

    await attributeReferralToUser({
      referredUserId: "user_ref_a",
      code: refCode.code,
    });
    await attributeReferralToUser({
      referredUserId: "user_ref_b",
      code: refCode.code,
    });

    feeLedgerStore.push(
      { id: "fee_1", traderUserId: "user_ref_a", referrerUserId: "user_referrer" },
      { id: "fee_2", traderUserId: "user_ref_b", referrerUserId: "user_referrer" },
    );
    tradeRewardStore.push(
      {
        id: "tr_1",
        feeLedgerId: "fee_1",
        userId: "user_referrer",
        rewardType: "referrer",
        status: "available",
        usdValuationStatus: "available",
        feeAssetSymbol: "SOL",
        rewardUsdAmount: "12.50000000",
        createdAt: new Date("2026-12-20T12:00:00.000Z"),
      },
      {
        id: "tr_2",
        feeLedgerId: "fee_2",
        userId: "user_referrer",
        rewardType: "referrer",
        status: "pending",
        usdValuationStatus: "unavailable",
        feeAssetSymbol: "SOL",
        rewardUsdAmount: null,
        createdAt: new Date("2026-12-21T12:00:00.000Z"),
      },
    );

    const ov = await getReferralOverviewForUser("user_referrer");
    expect(ov.ratePct).toBe("5%");
    expect(ov.withdrawalThresholdUsd).toBe("5.00");
    expect(ov.summary.totalReferrals).toBe(2);
    expect(ov.summary.qualifiedReferrals).toBe(2); // Qualifies from very first trade (even pending USD valuation)
    expect(ov.summary.claimableRewardUsd).toBe("12.50000000");

    const page1 = await getReferralListForUser("user_referrer", {
      page: 1,
      limit: 1,
      status: "all",
    });
    expect(page1.pagination).toEqual({
      page: 1,
      limit: 1,
      total: 2,
      totalPages: 2,
      hasMore: true,
    });
  });
});
