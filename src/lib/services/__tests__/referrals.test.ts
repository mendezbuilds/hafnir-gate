import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  referralAttribution,
  referralCode,
  referralRewardLedger,
  user,
  solanaTradeExecution,
  evmTradeExecution,
} from "@/lib/db/schema";
import {
  attributeReferralToUser,
  evaluateReferredUsersWithPhase34,
  generateReferralCodeCandidate,
  getOrCreateReferralCodeForUser,
  getReferralListForUser,
  getReferralOverviewForUser,
  isValidReferralCodeFormat,
} from "@/lib/services/referrals";

const {
  codesStore,
  attributionsStore,
  rewardLedgerStore,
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
  rewardLedgerStore: [] as Array<{
    id: string;
    idempotencyKey: string;
    attributionId: string;
    referrerUserId: string;
    referredUserId: string;
    qualifyingVolumeUsd: string;
    thresholdUsd: string;
    economicsStatus: string;
    rewardStatus: string;
    rewardAssetSymbol: string | null;
    rewardAmount: string | null;
    qualifiedAt: Date;
    auditMetadata: string | null;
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
            orderBy: () => typeof p;
            limit: (n: number) => typeof p;
          };
          p.orderBy = () => p;
          p.limit = (n: number) => makeRes(rows.slice(0, n));
          return p;
        };
        return {
          leftJoin: () => ({
            where: (whereObj: unknown) => {
              const strs = extractStrings(whereObj);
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
            if (table === referralRewardLedger) {
              return makeRes(
                rewardLedgerStore.filter((l) =>
                  strs.includes(l.referrerUserId),
                ),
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
          } else if (table === referralRewardLedger) {
            const conflict = rewardLedgerStore.some(
              (l) =>
                l.idempotencyKey === val.idempotencyKey ||
                l.attributionId === val.attributionId ||
                l.referredUserId === val.referredUserId,
            );
            if (!conflict) {
              const row = {
                id: String(val.id),
                idempotencyKey: String(val.idempotencyKey),
                attributionId: String(val.attributionId),
                referrerUserId: String(val.referrerUserId),
                referredUserId: String(val.referredUserId),
                qualifyingVolumeUsd: String(val.qualifyingVolumeUsd),
                thresholdUsd: String(val.thresholdUsd),
                economicsStatus: String(val.economicsStatus),
                rewardStatus: String(val.rewardStatus),
                rewardAssetSymbol: (val.rewardAssetSymbol as string | null) ?? null,
                rewardAmount: (val.rewardAmount as string | null) ?? null,
                qualifiedAt: val.qualifiedAt as Date,
                auditMetadata: (val.auditMetadata as string | null) ?? null,
              };
              rewardLedgerStore.push(row);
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

function makeSolExecution(
  userId: string,
  id: string,
  usd: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    userId,
    idempotencyKey: `idem_${id}`,
    productCategory: "spot",
    direction: "buy",
    tokenMint: "MintABC11111111111111111111111111111111111",
    txSignature: `5sig_${id}`,
    executionStatus: "confirmed",
    confirmationStatus: "confirmed",
    reconciliationStatus: "reconciled",
    onChainFeeDelta: "10000000",
    usdValuationStatus: "available",
    tradeUsdAmount: usd,
    confirmedAt: new Date("2026-12-07T10:00:00.000Z"),
    createdAt: new Date("2026-12-07T09:59:00.000Z"),
    ledgerReconciliationStatus: "reconciled",
    ledgerFeeAmountRaw: "10000000",
    ledgerFeeUsdAmount: "10.00000000",
    ledgerUsdValuationStatus: "available",
    ledgerAuditMetadata: JSON.stringify({
      verifiedGrossSolAmount: "1000000000",
    }),
    ledgerCreatorUserId: null,
    ...overrides,
  };
}

function makeEvmExecution(
  userId: string,
  id: string,
  usd: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    userId,
    idempotencyKey: `idem_evm_${id}`,
    productCategory: "spot",
    direction: "buy",
    tokenAddress: "0x1111111111111111111111111111111111111111",
    txHash: `0xhash_${id}`,
    actualInputAmount: "1000000000000000000",
    actualOutputAmount: "5000000000000000000",
    onChainFeeEth: "10000000000000000",
    executionStatus: "confirmed",
    confirmationStatus: "confirmed",
    reconciliationStatus: "reconciled",
    usdValuationStatus: "available",
    tradeUsdAmount: usd,
    confirmedAt: new Date("2026-12-07T10:00:00.000Z"),
    createdAt: new Date("2026-12-07T09:59:00.000Z"),
    ledgerReconciliationStatus: "reconciled",
    ledgerFeeAmountRaw: "10000000000000000",
    ledgerFeeUsdAmount: "20.00000000",
    ledgerUsdValuationStatus: "available",
    ledgerCreatorUserId: null,
    ...overrides,
  };
}

describe("Phase 3.5: Referral Attribution & Ledger Service", () => {
  beforeEach(() => {
    codesStore.length = 0;
    attributionsStore.length = 0;
    rewardLedgerStore.length = 0;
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

    // Self-referral rejected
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

    // Valid attribution succeeds
    const okRes = await attributeReferralToUser({
      referredUserId: "user_new_1",
      code: ref1.code.toLowerCase(),
    });
    expect(okRes.ok).toBe(true);
    expect(attributionsStore).toHaveLength(1);

    // Duplicate/changing referrer rejected (immutable)
    const changeRes = await attributeReferralToUser({
      referredUserId: "user_new_1",
      code: ref2.code,
    });
    expect(changeRes.ok).toBe(false);
    if (!changeRes.ok) expect(changeRes.status).toBe(409);
    expect(attributionsStore).toHaveLength(1);
    expect(attributionsStore[0]?.referrerUserId).toBe("user_ref_1");
  });

  it("qualifies only at >= $10,000 eligible Phase 3.4 volume and excludes failed/reversed/duplicated/unvalued/flagged activity", () => {
    const res = evaluateReferredUsersWithPhase34({
      referrerUserId: "user_ref_1",
      attributions: [
        {
          id: "attr_below",
          referredUserId: "u_below",
          status: "active",
          attributedAt: new Date("2026-12-01T00:00:00.000Z"),
        },
        {
          id: "attr_qual",
          referredUserId: "u_qual",
          status: "active",
          attributedAt: new Date("2026-12-01T00:00:00.000Z"),
        },
        {
          id: "attr_flagged",
          referredUserId: "u_flagged",
          status: "active",
          attributedAt: new Date("2026-12-01T00:00:00.000Z"),
        },
      ],
      referredUsers: [
        {
          id: "u_below",
          name: "Below",
          username: "below_user",
          image: null,
          isPublicProfile: false,
          accountStatus: "active",
          canTrade: true,
        },
        {
          id: "u_qual",
          name: "Qual",
          username: "qual_user",
          image: null,
          isPublicProfile: true,
          accountStatus: "active",
          canTrade: true,
        },
        {
          id: "u_flagged",
          name: "Flagged",
          username: "flagged_user",
          image: null,
          isPublicProfile: false,
          accountStatus: "active",
          canTrade: true,
        },
      ],
      solanaCandidates: [
        // u_below: $9,999.00 valid + $5,000 failed + $5,000 duplicate + $5,000 unvalued -> still below $10,000
        makeSolExecution("u_below", "s_b1", "9999.00000000") as never,
        makeSolExecution("u_below", "s_b_fail", "5000.00000000", {
          executionStatus: "failed",
        }) as never,
        makeSolExecution("u_below", "s_b1", "5000.00000000", {
          txSignature: "5sig_dup",
        }) as never,
        makeSolExecution("u_below", "s_b_unval", "5000.00000000", {
          usdValuationStatus: "unavailable",
          tradeUsdAmount: null,
        }) as never,

        // u_qual: exactly $10,000.00 clean eligible volume
        makeSolExecution("u_qual", "s_q1", "10000.00000000") as never,

        // u_flagged: $15,000.00 self-trade -> flagged_for_review -> excluded from qualification
        makeSolExecution("u_flagged", "s_f1", "15000.00000000", {
          ledgerCreatorUserId: "u_flagged",
        }) as never,
      ],
      evmCandidates: [],
      existingLedgerEntries: [],
    });

    expect(res.newEntitlementsToRecord).toHaveLength(1);
    expect(res.newEntitlementsToRecord[0]?.referredUserId).toBe("u_qual");
    expect(res.newEntitlementsToRecord[0]?.economicsStatus).toBe("unconfigured");
    expect(res.newEntitlementsToRecord[0]?.rewardStatus).toBe(
      "awaiting_economics",
    );
    expect(res.newEntitlementsToRecord[0]?.rewardAmount).toBeNull();
    expect(res.newEntitlementsToRecord[0]?.rewardAssetSymbol).toBeNull();

    const belowItem = res.items.find((i) => i.referralId === "attr_below");
    expect(belowItem?.qualificationStatus).toBe("in_progress");
    expect(belowItem?.qualifyingVolumeUsd).toBe("9999.00000000");
    expect(belowItem?.referredLabel).toBe("Trader #elow"); // privacy-safe non-public

    const qualItem = res.items.find((i) => i.referralId === "attr_qual");
    expect(qualItem?.qualificationStatus).toBe("qualified");
    expect(qualItem?.rewardStatus).toBe("awaiting_economics");
    expect(qualItem?.referredLabel).toBe("qual_user");

    const flaggedItem = res.items.find((i) => i.referralId === "attr_flagged");
    expect(flaggedItem?.qualificationStatus).toBe("under_review");
    expect(flaggedItem?.rewardStatus).toBe("not_qualified");
  });

  it("handles concurrent qualification idempotently, preserves privacy, and paginates referral list", async () => {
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

    const postAttrTime = new Date(Date.now() + 60_000);
    solanaStore.push(
      makeSolExecution("user_ref_a", "s_a1", "12500.00000000", {
        confirmedAt: postAttrTime,
      }),
      makeSolExecution("user_ref_b", "s_b1", "2500.00000000", {
        confirmedAt: postAttrTime,
      }),
    );

    // Concurrent overview + list calls must create only ONE reward ledger entitlement
    const [ov1, ov2] = await Promise.all([
      getReferralOverviewForUser("user_referrer"),
      getReferralOverviewForUser("user_referrer"),
    ]);

    expect(rewardLedgerStore).toHaveLength(1);
    expect(ov1.summary.totalReferrals).toBe(2);
    expect(ov1.summary.qualifiedReferrals).toBe(1);
    expect(ov1.summary.inProgressReferrals).toBe(1);
    expect(ov1.summary.awaitingEconomicsCount).toBe(1);
    expect(ov1.summary.claimableRewardUsd).toBeNull();
    expect(ov1.economicsStatus).toBe("unconfigured");
    expect(ov2.summary.qualifiedReferrals).toBe(1);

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

    const qualifiedOnly = await getReferralListForUser("user_referrer", {
      page: 1,
      limit: 10,
      status: "qualified",
    });
    expect(qualifiedOnly.items).toHaveLength(1);
    expect(qualifiedOnly.items[0]?.referredLabel).toBe("Trader #ef_a");
    expect(JSON.stringify(qualifiedOnly.items[0])).not.toContain("secret_a");
    expect(JSON.stringify(qualifiedOnly.items[0])).not.toContain("user_ref_a");
  });

  it("rejects existing/established accounts and accounts with prior Solana or EVM executions", async () => {
    const ref = await getOrCreateReferralCodeForUser("user_referrer");
    const nowMs = Date.now();

    usersStore.push(
      {
        id: "user_old",
        name: "Old User",
        username: "old_user",
        image: null,
        isPublicProfile: false,
        accountStatus: "active",
        canTrade: true,
        createdAt: new Date(nowMs - 2 * 60 * 60 * 1000), // 2 hours old (> 1h window)
      },
      {
        id: "user_prior_sol",
        name: "Prior Sol",
        username: "prior_sol",
        image: null,
        isPublicProfile: false,
        accountStatus: "active",
        canTrade: true,
        createdAt: new Date(nowMs - 5 * 60 * 1000),
      },
      {
        id: "user_prior_evm",
        name: "Prior Evm",
        username: "prior_evm",
        image: null,
        isPublicProfile: false,
        accountStatus: "active",
        canTrade: true,
        createdAt: new Date(nowMs - 5 * 60 * 1000),
      },
    );

    solanaStore.push(makeSolExecution("user_prior_sol", "s_prior", "5000.00000000"));
    evmStore.push(makeEvmExecution("user_prior_evm", "e_prior", "5000.00000000"));

    const oldRes = await attributeReferralToUser({
      referredUserId: "user_old",
      code: ref.code,
      nowMs,
    });
    expect(oldRes.ok).toBe(false);
    if (!oldRes.ok) expect(oldRes.status).toBe(403);

    const priorSolRes = await attributeReferralToUser({
      referredUserId: "user_prior_sol",
      code: ref.code,
      nowMs,
    });
    expect(priorSolRes.ok).toBe(false);
    if (!priorSolRes.ok) expect(priorSolRes.status).toBe(403);

    const priorEvmRes = await attributeReferralToUser({
      referredUserId: "user_prior_evm",
      code: ref.code,
      nowMs,
    });
    expect(priorEvmRes.ok).toBe(false);
    if (!priorEvmRes.ok) expect(priorEvmRes.status).toBe(403);

    expect(attributionsStore).toHaveLength(0);
  });

  it("enforces post-attribution timestamp boundaries for Solana & EVM, excludes missing confirmedAt, and checks exact $10,000 threshold", () => {
    const attributedAt = new Date("2026-12-05T12:00:00.000Z");
    const preAttr = new Date("2026-12-05T11:59:59.000Z");
    const exactAttr = new Date("2026-12-05T12:00:00.000Z");
    const postAttr = new Date("2026-12-05T13:00:00.000Z");

    const res = evaluateReferredUsersWithPhase34({
      referrerUserId: "user_ref_1",
      attributions: [
        {
          id: "attr_mixed",
          referredUserId: "u_mixed",
          status: "active",
          attributedAt,
        },
        {
          id: "attr_exact",
          referredUserId: "u_exact",
          status: "active",
          attributedAt,
        },
        {
          id: "attr_missing_ts",
          referredUserId: "u_missing_ts",
          status: "active",
          attributedAt,
        },
      ],
      referredUsers: [
        {
          id: "u_mixed",
          name: "Mixed",
          username: "u_mixed",
          image: null,
          isPublicProfile: false,
          accountStatus: "active",
          canTrade: true,
        },
        {
          id: "u_exact",
          name: "Exact",
          username: "u_exact",
          image: null,
          isPublicProfile: false,
          accountStatus: "active",
          canTrade: true,
        },
        {
          id: "u_missing_ts",
          name: "Missing TS",
          username: "u_missing_ts",
          image: null,
          isPublicProfile: false,
          accountStatus: "active",
          canTrade: true,
        },
      ],
      solanaCandidates: [
        // u_mixed: $25,000 pre-attribution (excluded) + $4,000 post-attribution (included)
        makeSolExecution("u_mixed", "s_pre", "25000.00000000", {
          confirmedAt: preAttr,
        }) as never,
        makeSolExecution("u_mixed", "s_post", "4000.00000000", {
          confirmedAt: postAttr,
        }) as never,

        // u_exact: $5,000 at exact attributedAt + $5,000 EVM post-attribution = $10,000.00000000
        makeSolExecution("u_exact", "s_ex", "5000.00000000", {
          confirmedAt: exactAttr,
        }) as never,

        // u_missing_ts: confirmedAt is null -> excluded
        makeSolExecution("u_missing_ts", "s_null", "20000.00000000", {
          confirmedAt: null,
        }) as never,
      ],
      evmCandidates: [
        // u_mixed: $15,000 pre-attribution (excluded) + $3,000 post-attribution (included) -> total $7,000
        makeEvmExecution("u_mixed", "e_pre", "15000.00000000", {
          confirmedAt: preAttr,
        }) as never,
        makeEvmExecution("u_mixed", "e_post", "3000.00000000", {
          confirmedAt: postAttr,
        }) as never,

        // u_exact: $5,000 post-attribution
        makeEvmExecution("u_exact", "e_ex", "5000.00000000", {
          confirmedAt: postAttr,
        }) as never,
      ],
      existingLedgerEntries: [],
    });

    const mixedItem = res.items.find((i) => i.referralId === "attr_mixed");
    expect(mixedItem?.qualifyingVolumeUsd).toBe("7000.00000000");
    expect(mixedItem?.qualificationStatus).toBe("in_progress");

    const exactItem = res.items.find((i) => i.referralId === "attr_exact");
    expect(exactItem?.qualifyingVolumeUsd).toBe("10000.00000000");
    expect(exactItem?.qualificationStatus).toBe("qualified");
    expect(exactItem?.rewardStatus).toBe("awaiting_economics");

    const missingTsItem = res.items.find(
      (i) => i.referralId === "attr_missing_ts",
    );
    expect(missingTsItem?.qualifyingVolumeUsd).toBe("0.00000000");
    expect(missingTsItem?.qualificationStatus).toBe("in_progress");

    expect(res.newEntitlementsToRecord).toHaveLength(1);
    expect(res.newEntitlementsToRecord[0]?.referredUserId).toBe("u_exact");
  });

  it("prioritizes revoked attribution as ineligible even when flagged, and creates no entitlement for revoked or flagged users", () => {
    const attributedAt = new Date("2026-12-01T00:00:00.000Z");
    const postAttr = new Date("2026-12-02T00:00:00.000Z");

    const res = evaluateReferredUsersWithPhase34({
      referrerUserId: "user_ref_1",
      attributions: [
        {
          id: "attr_revoked_flagged",
          referredUserId: "u_rev_flag",
          status: "revoked",
          attributedAt,
        },
        {
          id: "attr_active_flagged",
          referredUserId: "u_act_flag",
          status: "active",
          attributedAt,
        },
      ],
      referredUsers: [
        {
          id: "u_rev_flag",
          name: "Revoked Flagged",
          username: "u_rev_flag",
          image: null,
          isPublicProfile: false,
          accountStatus: "active",
          canTrade: true,
        },
        {
          id: "u_act_flag",
          name: "Active Flagged",
          username: "u_act_flag",
          image: null,
          isPublicProfile: false,
          accountStatus: "active",
          canTrade: true,
        },
      ],
      solanaCandidates: [
        makeSolExecution("u_rev_flag", "s_rf", "15000.00000000", {
          confirmedAt: postAttr,
          ledgerCreatorUserId: "u_rev_flag",
        }) as never,
        makeSolExecution("u_act_flag", "s_af", "15000.00000000", {
          confirmedAt: postAttr,
          ledgerCreatorUserId: "u_act_flag",
        }) as never,
      ],
      evmCandidates: [],
      existingLedgerEntries: [],
    });

    const revFlag = res.items.find(
      (i) => i.referralId === "attr_revoked_flagged",
    );
    expect(revFlag?.qualificationStatus).toBe("ineligible");
    expect(revFlag?.rewardStatus).toBe("not_qualified");

    const actFlag = res.items.find(
      (i) => i.referralId === "attr_active_flagged",
    );
    expect(actFlag?.qualificationStatus).toBe("under_review");
    expect(actFlag?.rewardStatus).toBe("not_qualified");

    expect(res.newEntitlementsToRecord).toHaveLength(0);
  });
});
