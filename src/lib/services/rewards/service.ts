import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Connection } from "@solana/web3.js";
import { getDb } from "@/lib/db";
import {
  buildCertificateShareText,
  resolvePayoutCertificateHeading,
} from "@/lib/services/certificates/titles";
import {
  campaignPrizeAward,
  platformActivity,
  rewardNotificationCycle,
  rewardPayoutCertificate,
  rewardPayoutEvent,
  rewardPayoutRequest,
  tradeRewardLedger,
  user,
  walletIdentity,
} from "@/lib/db/schema";
import { sendTransactionalEmail } from "@/lib/email/resend";
import {
  buildPayoutEligibilityEmail,
  buildPayoutFailedEmail,
  buildPayoutProcessingEmail,
  buildPayoutRequestedEmail,
  buildPayoutSuccessEmail,
} from "@/lib/email/templates";
import {
  inspectUserRewardHoldStatus,
  listHeldTradeRewardsForAdmin,
  summarizeTradeRewardRows,
  TRADE_REWARD_DISPLAY_LABELS,
  type TradeRewardType,
} from "./ledger";
import {
  usdScaled8ToUsdcRaw,
  verifySolanaUsdcPayoutOnChain,
} from "./solana-usdc-verifier";
import {
  createPayoutRequestSchema,
  formatScaledUsd2,
  formatScaledUsd8,
  isPayoutsEnabled,
  maskWalletAddress,
  MINIMUM_PAYOUT_USD,
  MINIMUM_PAYOUT_USD_SCALED,
  parseUsdToScaled,
  PAYOUT_TARGET_HOURS,
  PLATFORM_PAYOUT_FEE_PCT,
  SOLANA_USDC_MAINNET_MINT,
  validatePayoutDestinationAddress,
  type ConnectedPayoutWallet,
  type PayoutCertificateRecord,
  type PayoutHistoryEntry,
  type PayoutNetwork,
  type PayoutStatus,
  type RewardHistoryEntry,
  type RewardsOverviewResponse,
} from "./types";

const SOLANA_USDC_FEE_DISCLOSURE =
  "0% HAFNIR platform fee. Paid in USDC on Solana within 8 hours target. Standard Solana network gas fees are separate and are not deducted by HAFNIR.";

function generatePayoutReferenceId(): string {
  const token = randomBytes(4).toString("hex").toUpperCase();
  const datePart = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  return `HAF-PAY-${datePart}-${token}`;
}

function generateCertificateVerificationCode(params: {
  referenceId: string;
  payoutRequestId: string;
  txSignature: string;
}): string {
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (!secret) {
    throw new Error(
      "BETTER_AUTH_SECRET is not configured. Cannot generate payout certificate verification code.",
    );
  }
  const digest = createHmac("sha256", secret)
    .update(
      `${params.referenceId}:${params.payoutRequestId}:${params.txSignature}`,
    )
    .digest("hex")
    .slice(0, 12)
    .toUpperCase();
  return `HAF-CERT-${digest}`;
}

function safePublicDisplayName(u: { username?: string | null; name?: string | null } | null | undefined): string {
  if (u?.username?.trim()) {
    return `@${u.username.trim().replace(/^@/, "")}`;
  }
  const rawName = u?.name?.trim();
  if (rawName && !rawName.includes("@")) {
    return rawName;
  }
  return "HAFNIR Member";
}

async function trySendRewardEmail(params: {
  to: string | null | undefined;
  content: ReturnType<typeof buildPayoutRequestedEmail>;
}): Promise<void> {
  if (!params.to?.trim()) return;
  if (!process.env.RESEND_API_KEY?.trim() || !process.env.RESEND_FROM_EMAIL?.trim()) {
    return;
  }
  try {
    await sendTransactionalEmail({
      to: params.to.trim(),
      content: params.content,
    });
  } catch (err) {
    console.error("[HAFNIR Rewards] Failed to send email notification:", err);
  }
}

/**
 * Pure balance calculation using exact BigInt `1e8` USD scale.
 * - `available = availableRewards - (requested + approved + processing + paid)` (clamped to >= 0).
 * - Rejected and failed withdrawals automatically return to the available balance.
 */
export function computeRewardBalancesFromRows(params: {
  tradeRewardRows?: Array<{
    rewardType: string;
    status: string;
    usdValuationStatus: string;
    rewardUsdAmount: string | null;
  }>;
  /** Backwards-compatible alias for unit tests passing legacy ledgerRows. */
  ledgerRows?: Array<{
    economicsStatus: string;
    rewardStatus: string;
    rewardAmount: string | null;
  }>;
  payoutRows: Array<{
    status: string;
    amountUsd: string;
  }>;
}) {
  let availableGrossScaled = BigInt(0);
  let pendingScaled = BigInt(0);
  let heldScaled = BigInt(0);
  let awaitingEconomicsCount = 0;
  let byType: ReturnType<typeof summarizeTradeRewardRows>["byType"] = {
    cashback: {
      availableScaled: BigInt(0),
      pendingScaled: BigInt(0),
      heldScaled: BigInt(0),
      count: 0,
    },
    creator: {
      availableScaled: BigInt(0),
      pendingScaled: BigInt(0),
      heldScaled: BigInt(0),
      count: 0,
    },
    referrer: {
      availableScaled: BigInt(0),
      pendingScaled: BigInt(0),
      heldScaled: BigInt(0),
      count: 0,
    },
  };
  let activeTypeLabels: string[] = [];

  if (params.tradeRewardRows) {
    const summarized = summarizeTradeRewardRows(params.tradeRewardRows);
    availableGrossScaled = summarized.availableGrossScaled;
    pendingScaled = summarized.pendingScaled;
    heldScaled = summarized.heldScaled;
    byType = summarized.byType;
    activeTypeLabels = summarized.activeTypeLabels;
    awaitingEconomicsCount = params.tradeRewardRows.filter(
      (r) => r.usdValuationStatus === "unavailable" && r.status === "pending",
    ).length;
  } else if (params.ledgerRows) {
    for (const row of params.ledgerRows) {
      if (row.economicsStatus !== "configured") {
        if (row.rewardStatus === "awaiting_economics") {
          awaitingEconomicsCount += 1;
        }
        continue;
      }
      const amt = parseUsdToScaled(row.rewardAmount);
      if (amt <= BigInt(0)) continue;
      if (row.rewardStatus === "approved" || row.rewardStatus === "paid") {
        availableGrossScaled += amt;
      } else if (
        row.rewardStatus === "earned" ||
        row.rewardStatus === "pending_review"
      ) {
        pendingScaled += amt;
      }
    }
  }

  let reservedScaled = BigInt(0);
  let totalPaidScaled = BigInt(0);
  for (const p of params.payoutRows) {
    const amt = parseUsdToScaled(p.amountUsd);
    if (amt <= BigInt(0)) continue;
    if (
      p.status === "requested" ||
      p.status === "approved" ||
      p.status === "processing"
    ) {
      reservedScaled += amt;
    } else if (p.status === "paid") {
      totalPaidScaled += amt;
    }
    // `rejected` and `failed` withdrawals do NOT reduce available balance.
  }

  const rawAvailable = availableGrossScaled - reservedScaled - totalPaidScaled;
  const availableScaled = rawAvailable > BigInt(0) ? rawAvailable : BigInt(0);
  const totalEarnedScaled = availableGrossScaled + pendingScaled + heldScaled;

  return {
    totalEarnedScaled,
    approvedGrossScaled: availableGrossScaled,
    availableGrossScaled,
    pendingScaled,
    heldScaled,
    reservedScaled,
    totalPaidScaled,
    availableScaled,
    isEligibleForPayout: availableScaled >= MINIMUM_PAYOUT_USD_SCALED,
    awaitingEconomicsCount,
    byType,
    activeTypeLabels,
  };
}

/**
 * Tracks payout-eligibility email cycles so users receive one notification when
 * crossing >= $5 available rewards, without repeating on every subsequent credit.
 */
export async function syncEligibilityNotificationCycle(params: {
  userId: string;
  availableScaled: bigint;
  userEmail: string | null;
  userName: string;
}): Promise<{ notified: boolean }> {
  const db = getDb();
  const isNowEligible = params.availableScaled >= MINIMUM_PAYOUT_USD_SCALED;
  const now = new Date();

  if (isNowEligible) {
    const availableStr = formatScaledUsd8(params.availableScaled);
    const claimed = await db
      .insert(rewardNotificationCycle)
      .values({
        userId: params.userId,
        isCurrentlyEligible: true,
        lastNotifiedCycleAt: now,
        lastEligibleBalanceUsd: availableStr,
      })
      .onConflictDoUpdate({
        target: rewardNotificationCycle.userId,
        set: {
          isCurrentlyEligible: true,
          lastNotifiedCycleAt: now,
          lastEligibleBalanceUsd: availableStr,
        },
        where: eq(rewardNotificationCycle.isCurrentlyEligible, false),
      })
      .returning({ userId: rewardNotificationCycle.userId });

    if (claimed.length === 0) {
      return { notified: false };
    }

    await trySendRewardEmail({
      to: params.userEmail,
      content: buildPayoutEligibilityEmail({
        name: params.userName,
        availableBalanceUsd: formatScaledUsd2(params.availableScaled),
      }),
    });
    return { notified: true };
  }

  await db
    .update(rewardNotificationCycle)
    .set({
      isCurrentlyEligible: false,
      lastEligibleBalanceUsd: formatScaledUsd8(params.availableScaled),
    })
    .where(
      and(
        eq(rewardNotificationCycle.userId, params.userId),
        eq(rewardNotificationCycle.isCurrentlyEligible, true),
      ),
    );

  return { notified: false };
}

function serializePayoutRow(
  p: typeof rewardPayoutRequest.$inferSelect,
  certByRequestId: Map<string, string>,
): PayoutHistoryEntry {
  return {
    id: p.id,
    referenceId: p.referenceId,
    network: p.network as PayoutNetwork,
    payoutAsset: p.payoutAsset ?? "USDC",
    destinationType: p.destinationType as "connected" | "external",
    destinationAddress: p.destinationAddress,
    maskedDestinationAddress: maskWalletAddress(p.destinationAddress),
    amountUsd: formatScaledUsd2(parseUsdToScaled(p.amountUsd)),
    platformFeeUsd: formatScaledUsd2(parseUsdToScaled(p.platformFeeUsd)),
    netAmountUsd: formatScaledUsd2(parseUsdToScaled(p.netAmountUsd)),
    rewardTypesSummary: p.rewardTypesSummary ?? null,
    networkFeeNote: p.networkFeeNote,
    status: p.status as PayoutStatus,
    txSignature: p.txSignature,
    failureReason: p.failureReason,
    rejectionReason: p.rejectionReason ?? null,
    certificateReferenceId:
      p.status === "paid" ? (certByRequestId.get(p.id) ?? null) : null,
    requestedAt: p.requestedAt.toISOString(),
    approvedAt: p.approvedAt ? p.approvedAt.toISOString() : null,
    processingAt: p.processingAt ? p.processingAt.toISOString() : null,
    paidAt: p.paidAt ? p.paidAt.toISOString() : null,
    rejectedAt: p.rejectedAt ? p.rejectedAt.toISOString() : null,
    failedAt: p.failedAt ? p.failedAt.toISOString() : null,
  };
}

/**
 * Loads the authenticated user's authoritative Phase 2 Rewards & Payouts overview
 * directly from `trade_reward_ledger` and `reward_payout_request`.
 */
export async function getRewardsOverview(
  userId: string,
): Promise<RewardsOverviewResponse> {
  const db = getDb();

  const [dbUser, rewardRows, payoutRows, certRows, walletRows] =
    await Promise.all([
      db.query.user.findFirst({
        where: eq(user.id, userId),
        columns: { id: true, name: true, username: true, email: true },
      }),
      db
        .select()
        .from(tradeRewardLedger)
        .where(eq(tradeRewardLedger.userId, userId))
        .orderBy(desc(tradeRewardLedger.confirmedAt)),
      db
        .select()
        .from(rewardPayoutRequest)
        .where(eq(rewardPayoutRequest.userId, userId))
        .orderBy(desc(rewardPayoutRequest.requestedAt)),
      db
        .select({
          payoutRequestId: rewardPayoutCertificate.payoutRequestId,
          referenceId: rewardPayoutCertificate.referenceId,
        })
        .from(rewardPayoutCertificate)
        .where(eq(rewardPayoutCertificate.userId, userId)),
      db
        .select()
        .from(walletIdentity)
        .where(eq(walletIdentity.userId, userId))
        .orderBy(desc(walletIdentity.createdAt)),
    ]);

  const certByRequestId = new Map<string, string>();
  for (const c of certRows) {
    certByRequestId.set(c.payoutRequestId, c.referenceId);
  }

  const balances = computeRewardBalancesFromRows({
    tradeRewardRows: rewardRows,
    payoutRows,
  });

  if (dbUser) {
    await syncEligibilityNotificationCycle({
      userId,
      availableScaled: balances.availableScaled,
      userEmail: dbUser.email,
      userName: safePublicDisplayName(dbUser),
    }).catch(() => undefined);
  }

  const rewardHistory: RewardHistoryEntry[] = rewardRows.map((row) => {
    const rType = row.rewardType as TradeRewardType;
    return {
      id: row.id,
      source: rType,
      sourceLabel: TRADE_REWARD_DISPLAY_LABELS[rType] ?? "Trader Rewards",
      status: row.status,
      economicsStatus:
        row.usdValuationStatus === "available" ? "configured" : "pending",
      assetSymbol: row.feeAssetSymbol,
      amountUsd:
        row.usdValuationStatus === "available" && row.rewardUsdAmount
          ? formatScaledUsd2(parseUsdToScaled(row.rewardUsdAmount))
          : null,
      rewardAssetAmountRaw: row.rewardAssetAmountRaw,
      shareBps: row.shareBps,
      network: row.network,
      tokenAddress: row.tokenAddress,
      holdReason: row.holdReason ?? null,
      earnedAt: row.confirmedAt.toISOString(),
      approvedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    };
  });

  const payoutHistory: PayoutHistoryEntry[] = payoutRows.map((p) =>
    serializePayoutRow(p, certByRequestId),
  );

  const connectedWallets: ConnectedPayoutWallet[] = walletRows
    .filter((w) => w.chainFamily === "solana")
    .map((w) => ({
      id: w.id,
      chainFamily: "solana",
      networkLabel: "Solana (USDC)",
      address: w.address,
      walletProvider: w.walletProvider,
    }));

  const payoutsEnabled = isPayoutsEnabled();

  return {
    summary: {
      totalEarnedUsd: formatScaledUsd2(balances.totalEarnedScaled),
      availableRewardsUsd: formatScaledUsd2(balances.availableScaled),
      pendingRewardsUsd: formatScaledUsd2(balances.pendingScaled),
      heldRewardsUsd: formatScaledUsd2(balances.heldScaled),
      reservedRewardsUsd: formatScaledUsd2(balances.reservedScaled),
      totalPaidUsd: formatScaledUsd2(balances.totalPaidScaled),
      minimumPayoutUsd: MINIMUM_PAYOUT_USD,
      platformFeePct: PLATFORM_PAYOUT_FEE_PCT,
      targetPayoutHours: PAYOUT_TARGET_HOURS,
      isEligibleForPayout: balances.isEligibleForPayout,
      awaitingEconomicsCount: balances.awaitingEconomicsCount,
      byCategory: {
        trader: {
          availableUsd: formatScaledUsd2(balances.byType.cashback.availableScaled),
          pendingUsd: formatScaledUsd2(balances.byType.cashback.pendingScaled),
          heldUsd: formatScaledUsd2(balances.byType.cashback.heldScaled),
          count: balances.byType.cashback.count,
        },
        creator: {
          availableUsd: formatScaledUsd2(balances.byType.creator.availableScaled),
          pendingUsd: formatScaledUsd2(balances.byType.creator.pendingScaled),
          heldUsd: formatScaledUsd2(balances.byType.creator.heldScaled),
          count: balances.byType.creator.count,
        },
        referral: {
          availableUsd: formatScaledUsd2(balances.byType.referrer.availableScaled),
          pendingUsd: formatScaledUsd2(balances.byType.referrer.pendingScaled),
          heldUsd: formatScaledUsd2(balances.byType.referrer.heldScaled),
          count: balances.byType.referrer.count,
        },
      },
    },
    settlementStatus: {
      operational: payoutsEnabled,
      payoutsEnabled,
      reason: payoutsEnabled
        ? `Payouts are paid in USDC on Solana within ${PAYOUT_TARGET_HOURS} hours target after verification (0% HAFNIR fee).`
        : `Payout requests are temporarily paused while settlement is being enabled. Earned rewards continue tracking accurately. Target payout window once enabled: within ${PAYOUT_TARGET_HOURS} hours.`,
    },
    connectedWallets,
    rewardHistory,
    payoutHistory,
  };
}

/**
 * Creates a server-validated payout request in USDC on Solana ($5 minimum across
 * the combined available balance, 0% HAFNIR fee).
 * Enforces `PAYOUTS_ENABLED` server-side and locks the user row inside a transaction
 * so concurrent requests cannot withdraw the same balance twice.
 */
export async function createPayoutRequest(params: {
  userId: string;
  input: unknown;
  bypassEnabledCheckForTests?: boolean;
}): Promise<
  | { ok: true; payout: PayoutHistoryEntry; duplicate: boolean }
  | { ok: false; status: number; error: string }
> {
  if (!params.bypassEnabledCheckForTests && !isPayoutsEnabled()) {
    return {
      ok: false,
      status: 403,
      error: "Payout requests are currently disabled.",
    };
  }

  const parsed = createPayoutRequestSchema.safeParse(params.input);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: parsed.error.issues[0]?.message ?? "Invalid payout request",
    };
  }

  const { destinationType, destinationAddress, amountUsd } = parsed.data;

  const addrCheck = validatePayoutDestinationAddress(
    "solana",
    destinationAddress,
  );
  if (!addrCheck.ok) {
    return { ok: false, status: 400, error: addrCheck.error };
  }

  const amountScaled = parseUsdToScaled(amountUsd);
  if (amountScaled < MINIMUM_PAYOUT_USD_SCALED) {
    return {
      ok: false,
      status: 400,
      error: `Minimum payout request is $${MINIMUM_PAYOUT_USD} across your combined available balance.`,
    };
  }

  const payoutAmountRaw = usdScaled8ToUsdcRaw(amountScaled);
  if (payoutAmountRaw <= BigInt(0)) {
    return {
      ok: false,
      status: 400,
      error: "Requested payout amount converts to zero USDC units.",
    };
  }

  const db = getDb();
  const idempotencyKey =
    parsed.data.idempotencyKey ??
    `payout:${params.userId}:solana:${addrCheck.normalized}:${formatScaledUsd8(amountScaled)}:${Math.floor(Date.now() / 15_000)}`;

  const txResult = await db.transaction(async (tx) => {
    // Serialize all payout balance checks and reservations per user via row lock.
    const lockedUser = await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, params.userId))
      .for("update");
    if (lockedUser.length === 0) {
      return {
        kind: "error" as const,
        status: 404,
        error: "User account not found.",
      };
    }

    const existingByKey = await tx.query.rewardPayoutRequest.findFirst({
      where: eq(rewardPayoutRequest.idempotencyKey, idempotencyKey),
    });
    if (existingByKey) {
      return { kind: "duplicate" as const, row: existingByKey };
    }

    let walletIdentityId: string | null = null;
    if (destinationType === "connected") {
      const ownedWallet = await tx.query.walletIdentity.findFirst({
        where: and(
          eq(walletIdentity.userId, params.userId),
          eq(walletIdentity.chainFamily, "solana"),
          eq(walletIdentity.addressNormalized, addrCheck.normalized),
        ),
      });
      if (!ownedWallet) {
        return {
          kind: "error" as const,
          status: 403,
          error:
            "Selected connected wallet is not linked to your account for Solana.",
        };
      }
      walletIdentityId = ownedWallet.id;
    }

    // Query sequentially inside transaction (never Promise.all on one pg client).
    const rewardRows = await tx
      .select({
        rewardType: tradeRewardLedger.rewardType,
        status: tradeRewardLedger.status,
        usdValuationStatus: tradeRewardLedger.usdValuationStatus,
        rewardUsdAmount: tradeRewardLedger.rewardUsdAmount,
      })
      .from(tradeRewardLedger)
      .where(eq(tradeRewardLedger.userId, params.userId));

    const payoutRows = await tx
      .select({
        id: rewardPayoutRequest.id,
        status: rewardPayoutRequest.status,
        amountUsd: rewardPayoutRequest.amountUsd,
        network: rewardPayoutRequest.network,
        destinationAddressNormalized:
          rewardPayoutRequest.destinationAddressNormalized,
      })
      .from(rewardPayoutRequest)
      .where(eq(rewardPayoutRequest.userId, params.userId));

    const balances = computeRewardBalancesFromRows({
      tradeRewardRows: rewardRows,
      payoutRows,
    });
    if (amountScaled > balances.availableScaled) {
      return {
        kind: "error" as const,
        status: 400,
        error: `Requested amount ($${formatScaledUsd2(amountScaled)}) exceeds available rewards ($${formatScaledUsd2(balances.availableScaled)}).`,
      };
    }

    const duplicateInFlight = payoutRows.find(
      (p) =>
        (p.status === "requested" ||
          p.status === "approved" ||
          p.status === "processing") &&
        p.network === "solana" &&
        p.destinationAddressNormalized === addrCheck.normalized &&
        parseUsdToScaled(p.amountUsd) === amountScaled,
    );
    if (duplicateInFlight) {
      return {
        kind: "error" as const,
        status: 409,
        error:
          "An identical payout request is already active for this destination and amount.",
      };
    }

    const amountStr = formatScaledUsd8(amountScaled);
    const rewardTypesSummary =
      balances.activeTypeLabels.length > 0
        ? balances.activeTypeLabels.join(", ")
        : "Trader Rewards";

    // Allocate requested payout proportionally across active available reward types
    // using exact BigInt math so displayed per-type amounts sum exactly to `amountUsd`.
    const typeEntries = (
      [
        { type: "cashback", label: TRADE_REWARD_DISPLAY_LABELS.cashback, avail: balances.byType.cashback.availableScaled },
        { type: "creator", label: TRADE_REWARD_DISPLAY_LABELS.creator, avail: balances.byType.creator.availableScaled },
        { type: "referrer", label: TRADE_REWARD_DISPLAY_LABELS.referrer, avail: balances.byType.referrer.availableScaled },
      ] as const
    ).filter((e) => e.avail > BigInt(0));

    const totalTypeAvail = typeEntries.reduce((acc, e) => acc + e.avail, BigInt(0));
    const breakdownItems: Array<{ type: string; label: string; amountUsd: string }> = [];
    if (typeEntries.length > 0 && totalTypeAvail > BigInt(0)) {
      let assigned = BigInt(0);
      const allocated = typeEntries.map((e) => {
        const share = (amountScaled * e.avail) / totalTypeAvail;
        assigned += share;
        return { ...e, share };
      });
      const remainder = amountScaled - assigned;
      if (remainder > BigInt(0) && allocated.length > 0) {
        allocated[0].share += remainder;
      }
      for (const a of allocated) {
        if (a.share > BigInt(0)) {
          breakdownItems.push({
            type: a.type,
            label: a.label,
            amountUsd: formatScaledUsd2(a.share),
          });
        }
      }
    }
    const rewardBreakdownJson =
      breakdownItems.length > 0 ? JSON.stringify(breakdownItems) : null;

    const id = randomUUID();
    const referenceId = generatePayoutReferenceId();
    const now = new Date();

    const [created] = await tx
      .insert(rewardPayoutRequest)
      .values({
        id,
        referenceId,
        idempotencyKey,
        userId: params.userId,
        network: "solana",
        payoutSource: "combined",
        payoutAsset: "USDC",
        payoutAssetMint: SOLANA_USDC_MAINNET_MINT,
        payoutAmountRaw: payoutAmountRaw.toString(),
        rewardTypesSummary,
        rewardBreakdownJson,
        destinationType,
        destinationAddress: addrCheck.address,
        destinationAddressNormalized: addrCheck.normalized,
        walletIdentityId,
        amountUsd: amountStr,
        platformFeeUsd: "0.00000000",
        netAmountUsd: amountStr,
        networkFeeNote: SOLANA_USDC_FEE_DISCLOSURE,
        status: "requested",
        requestedAt: now,
      })
      .returning();

    await tx.insert(rewardPayoutEvent).values({
      id: randomUUID(),
      payoutRequestId: created.id,
      fromStatus: null,
      toStatus: "requested",
      actorType: "user",
      actorId: params.userId,
      note: `Payout requested for $${formatScaledUsd2(amountScaled)} USDC on Solana (target within ${PAYOUT_TARGET_HOURS}h).`,
    });

    await tx.insert(platformActivity).values({
      id: randomUUID(),
      userId: params.userId,
      category: "rewards",
      eventType: "payout_requested",
      title: "Reward payout requested",
      detail: `${referenceId} · $${formatScaledUsd2(amountScaled)} USDC on Solana`,
    });

    return { kind: "created" as const, row: created };
  });

  if (txResult.kind === "error") {
    return { ok: false, status: txResult.status, error: txResult.error };
  }

  const row = txResult.row;
  if (txResult.kind === "created") {
    const dbUser = await db.query.user.findFirst({
      where: eq(user.id, params.userId),
      columns: { email: true, name: true, username: true },
    });
    if (dbUser) {
      await trySendRewardEmail({
        to: dbUser.email,
        content: buildPayoutRequestedEmail({
          name: safePublicDisplayName(dbUser),
          referenceId: row.referenceId,
          amountUsd: formatScaledUsd2(parseUsdToScaled(row.amountUsd)),
          network: "solana",
          destinationAddress: maskWalletAddress(row.destinationAddress),
        }),
      });
    }
  }

  return {
    ok: true,
    duplicate: txResult.kind === "duplicate",
    payout: serializePayoutRow(row, new Map()),
  };
}

/**
 * Transitions a payout through its auditable lifecycle:
 * `requested -> approved | rejected | failed`
 * `approved -> processing | paid | rejected | failed` (rejected/failed BLOCKED if txSignature already set!)
 * `processing -> paid | failed` (failed BLOCKED if txSignature already set!)
 * Marking `paid` strictly requires `verifiedOnChain === true` and a non-empty `txSignature`,
 * and issues the official HAFNIR Payout Certificate atomically.
 */
export async function recordPayoutStateTransition(params: {
  payoutRequestId: string;
  toStatus: Exclude<PayoutStatus, "requested">;
  actorType: "system" | "admin" | "settlement_verifier";
  actorId?: string | null;
  txSignature?: string | null;
  verifiedOnChain?: boolean;
  failureReason?: string | null;
  rejectionReason?: string | null;
  note?: string | null;
}): Promise<
  | { ok: true; status: PayoutStatus; certificateReferenceId: string | null }
  | { ok: false; error: string }
> {
  const db = getDb();

  const existing = await db.query.rewardPayoutRequest.findFirst({
    where: eq(rewardPayoutRequest.id, params.payoutRequestId),
  });
  if (!existing) {
    return { ok: false, error: "Payout request not found." };
  }

  const allowed: Record<string, string[]> = {
    requested: ["approved", "processing", "rejected", "failed"],
    approved: ["processing", "paid", "rejected", "failed"],
    processing: ["paid", "failed"],
    paid: [],
    rejected: [],
    failed: [],
  };
  if (!allowed[existing.status]?.includes(params.toStatus)) {
    return {
      ok: false,
      error: `Invalid payout state transition from ${existing.status} to ${params.toStatus}.`,
    };
  }

  // Rule 4: Never mark a payout as rejected or failed if USDC was already sent on-chain.
  if (
    (params.toStatus === "rejected" || params.toStatus === "failed") &&
    (existing.txSignature?.trim() || params.txSignature?.trim())
  ) {
    return {
      ok: false,
      error:
        "Cannot mark a payout as rejected or failed once a transaction signature has been recorded.",
    };
  }

  if (params.toStatus === "paid") {
    if (!params.verifiedOnChain || !params.txSignature?.trim()) {
      return {
        ok: false,
        error:
          "Cannot mark payout as paid without independent on-chain settlement verification and txSignature.",
      };
    }
  }

  const now = new Date();
  let certificateReferenceId: string | null = null;
  let verificationCode: string | null = null;

  const txRes = await db.transaction(async (tx) => {
    const updateValues: Partial<typeof rewardPayoutRequest.$inferInsert> = {
      status: params.toStatus,
    };
    if (params.toStatus === "approved") {
      updateValues.approvedAt = now;
      updateValues.approvedBy = params.actorId ?? null;
    } else if (params.toStatus === "processing") {
      updateValues.processingAt = now;
    } else if (params.toStatus === "paid") {
      updateValues.paidAt = now;
      updateValues.txSignature = params.txSignature!.trim();
    } else if (params.toStatus === "rejected") {
      updateValues.rejectedAt = now;
      updateValues.rejectedBy = params.actorId ?? null;
      updateValues.rejectionReason =
        params.rejectionReason?.trim() ||
        params.failureReason?.trim() ||
        "Rejected by administrator.";
    } else if (params.toStatus === "failed") {
      updateValues.failedAt = now;
      updateValues.failureReason =
        params.failureReason?.trim() || "Settlement could not be completed.";
    }

    const updatedRows = await tx
      .update(rewardPayoutRequest)
      .set(updateValues)
      .where(
        and(
          eq(rewardPayoutRequest.id, existing.id),
          eq(rewardPayoutRequest.status, existing.status),
        ),
      )
      .returning({ id: rewardPayoutRequest.id });

    if (updatedRows.length === 0) {
      return {
        ok: false as const,
        error: "Concurrent payout state change detected.",
      };
    }

    await tx.insert(rewardPayoutEvent).values({
      id: randomUUID(),
      payoutRequestId: existing.id,
      fromStatus: existing.status,
      toStatus: params.toStatus,
      actorType: params.actorType,
      actorId: params.actorId ?? null,
      txSignature: params.txSignature?.trim() ?? null,
      note:
        params.note ??
        params.rejectionReason ??
        params.failureReason ??
        null,
    });

    if (params.toStatus === "paid") {
      const owner = await tx.query.user.findFirst({
        where: eq(user.id, existing.userId),
        columns: { name: true, username: true },
      });
      const displayName = safePublicDisplayName(owner);
      verificationCode = generateCertificateVerificationCode({
        referenceId: existing.referenceId,
        payoutRequestId: existing.id,
        txSignature: params.txSignature!.trim(),
      });
      certificateReferenceId = existing.referenceId;

      const rewardTypesSummary =
        existing.rewardTypesSummary?.trim() || "Trader Rewards";
      const rewardBreakdownJson = existing.rewardBreakdownJson ?? null;
      const heading = resolvePayoutCertificateHeading({
        rewardTypesSummary,
        rewardBreakdownJson,
      });

      await tx.insert(rewardPayoutCertificate).values({
        id: randomUUID(),
        payoutRequestId: existing.id,
        referenceId: existing.referenceId,
        verificationCode,
        userId: existing.userId,
        recipientDisplayName: displayName,
        amountUsd: existing.netAmountUsd,
        rewardCategory: heading.title,
        rewardTypesSummary,
        rewardBreakdownJson,
        network: existing.network,
        destinationAddress: existing.destinationAddress,
        txSignature: params.txSignature!.trim(),
        issuedAt: now,
      });
    }

    return { ok: true as const };
  });

  if (!txRes.ok) {
    return { ok: false, error: txRes.error };
  }

  const dbUser = await db.query.user.findFirst({
    where: eq(user.id, existing.userId),
    columns: { email: true, name: true, username: true },
  });
  if (dbUser) {
    const displayName = safePublicDisplayName(dbUser);
    const amountStr = formatScaledUsd2(parseUsdToScaled(existing.netAmountUsd));
    if (params.toStatus === "processing") {
      await trySendRewardEmail({
        to: dbUser.email,
        content: buildPayoutProcessingEmail({
          name: displayName,
          referenceId: existing.referenceId,
          amountUsd: amountStr,
          network: "solana",
        }),
      });
    } else if (params.toStatus === "paid" && verificationCode) {
      await trySendRewardEmail({
        to: dbUser.email,
        content: buildPayoutSuccessEmail({
          name: displayName,
          referenceId: existing.referenceId,
          amountUsd: amountStr,
          network: "solana",
          txSignature: params.txSignature!.trim(),
          verificationCode,
        }),
      });
    } else if (
      params.toStatus === "failed" ||
      params.toStatus === "rejected"
    ) {
      await trySendRewardEmail({
        to: dbUser.email,
        content: buildPayoutFailedEmail({
          name: displayName,
          referenceId: existing.referenceId,
          amountUsd: amountStr,
          reason:
            params.rejectionReason?.trim() ||
            params.failureReason?.trim() ||
            "Payout request could not be completed.",
        }),
      });
    }
  }

  return { ok: true, status: params.toStatus, certificateReferenceId };
}

/**
 * Admin action: verifies an admin-submitted Solana mainnet USDC transaction on-chain
 * against exact recipient, mint, and amount, blocks duplicate txSignature reuse,
 * and marks the payout `paid` + issues the official certificate atomically.
 * Zero private keys are ever stored or used on the server.
 */
export async function adminConfirmAndMarkPayoutPaid(params: {
  payoutRequestId: string;
  adminUserId: string;
  txSignature: string;
  connectionOverride?: Pick<Connection, "getTransaction">;
}): Promise<
  | { ok: true; status: PayoutStatus; certificateReferenceId: string | null }
  | { ok: false; status: number; error: string }
> {
  const sig = params.txSignature.trim();
  if (!sig || sig.length < 32) {
    return {
      ok: false,
      status: 400,
      error: "A valid Solana transaction signature is required.",
    };
  }

  const db = getDb();
  const payout = await db.query.rewardPayoutRequest.findFirst({
    where: eq(rewardPayoutRequest.id, params.payoutRequestId),
  });
  if (!payout) {
    return { ok: false, status: 404, error: "Payout request not found." };
  }
  if (payout.network !== "solana") {
    return {
      ok: false,
      status: 400,
      error: "Only Solana USDC payouts support automated on-chain verification.",
    };
  }
  if (payout.status !== "approved" && payout.status !== "processing") {
    return {
      ok: false,
      status: 409,
      error: `Payout must be approved before marking paid (current status: ${payout.status}).`,
    };
  }

  // Prevent reusing one on-chain transaction signature across payouts or campaign prizes.
  const duplicateSig = await db.query.rewardPayoutRequest.findFirst({
    where: eq(rewardPayoutRequest.txSignature, sig),
    columns: { id: true },
  });
  const duplicatePrizeSig = db.query.campaignPrizeAward?.findFirst
    ? await db.query.campaignPrizeAward.findFirst({
        where: eq(campaignPrizeAward.txSignature, sig),
        columns: { id: true },
      })
    : null;
  if ((duplicateSig && duplicateSig.id !== payout.id) || duplicatePrizeSig) {
    return {
      ok: false,
      status: 409,
      error: "This transaction signature has already been used for another payout.",
    };
  }

  const expectedUsdcRaw = payout.payoutAmountRaw
    ? BigInt(payout.payoutAmountRaw)
    : usdScaled8ToUsdcRaw(parseUsdToScaled(payout.netAmountUsd));

  if (!payout.requestedAt) {
    return {
      ok: false,
      status: 409,
      error: "Withdrawal request creation timestamp is missing and cannot be verified on-chain.",
    };
  }

  const verified = await verifySolanaUsdcPayoutOnChain({
    txSignature: sig,
    expectedRecipient: payout.destinationAddress,
    expectedUsdcRaw,
    requestedAt: payout.requestedAt,
    connectionOverride: params.connectionOverride,
  });
  if (!verified.ok) {
    return { ok: false, status: 400, error: verified.error };
  }

  const transition = await recordPayoutStateTransition({
    payoutRequestId: payout.id,
    toStatus: "paid",
    actorType: "admin",
    actorId: params.adminUserId,
    txSignature: verified.txSignature,
    verifiedOnChain: true,
    note: `Verified ${verified.amountRaw.toString()} raw USDC on Solana mainnet.`,
  });

  if (!transition.ok) {
    return { ok: false, status: 409, error: transition.error };
  }

  return {
    ok: true,
    status: transition.status,
    certificateReferenceId: transition.certificateReferenceId,
  };
}

/**
 * Lists all payout requests + held rewards for the admin console, including
 * live risk warnings if the requesting user is suspended, restricted, or wash-trade flagged.
 */
export async function listPayoutsAndHeldRewardsForAdmin() {
  const db = getDb();
  const [payoutRows, heldRewards] = await Promise.all([
    db
      .select({
        payout: rewardPayoutRequest,
        username: user.username,
        userName: user.name,
        accountStatus: user.accountStatus,
        canTrade: user.canTrade,
      })
      .from(rewardPayoutRequest)
      .leftJoin(user, eq(rewardPayoutRequest.userId, user.id))
      .orderBy(desc(rewardPayoutRequest.requestedAt))
      .limit(200),
    listHeldTradeRewardsForAdmin(100),
  ]);

  const warningCache = new Map<string, { held: boolean; reason: string | null }>();
  const requests = await Promise.all(
    payoutRows.map(async ({ payout, username, userName }) => {
      let warning = warningCache.get(payout.userId);
      if (!warning) {
        warning = await inspectUserRewardHoldStatus(payout.userId, db).catch(() => ({
          held: false,
          reason: null,
        }));
        warningCache.set(payout.userId, warning);
      }

      return {
        id: payout.id,
        referenceId: payout.referenceId,
        userId: payout.userId,
        recipientLabel: safePublicDisplayName({ username, name: userName }),
        network: payout.network,
        payoutAsset: payout.payoutAsset ?? "USDC",
        payoutAmountRaw: payout.payoutAmountRaw ?? null,
        destinationAddress: payout.destinationAddress,
        maskedDestinationAddress: maskWalletAddress(payout.destinationAddress),
        amountUsd: formatScaledUsd2(parseUsdToScaled(payout.amountUsd)),
        netAmountUsd: formatScaledUsd2(parseUsdToScaled(payout.netAmountUsd)),
        rewardTypesSummary: payout.rewardTypesSummary ?? null,
        status: payout.status as PayoutStatus,
        txSignature: payout.txSignature,
        rejectionReason: payout.rejectionReason ?? null,
        failureReason: payout.failureReason ?? null,
        riskWarning: warning.held ? warning.reason : null,
        requestedAt: payout.requestedAt.toISOString(),
        approvedAt: payout.approvedAt ? payout.approvedAt.toISOString() : null,
        paidAt: payout.paidAt ? payout.paidAt.toISOString() : null,
        rejectedAt: payout.rejectedAt ? payout.rejectedAt.toISOString() : null,
      };
    }),
  );

  return { requests, heldRewards };
}

/**
 * Fetches an official HAFNIR Payout Certificate by reference ID.
 * Returns null unless the underlying payout is confirmed `paid` with a valid txSignature.
 * Public output NEVER exposes full wallet addresses or emails.
 */
export async function getPayoutCertificateByReference(
  referenceId: string,
): Promise<PayoutCertificateRecord | null> {
  const db = getDb();
  const cert = await db.query.rewardPayoutCertificate.findFirst({
    where: eq(rewardPayoutCertificate.referenceId, referenceId.trim()),
  });
  if (!cert) return null;

  const payout = await db.query.rewardPayoutRequest.findFirst({
    where: and(
      eq(rewardPayoutRequest.id, cert.payoutRequestId),
      inArray(rewardPayoutRequest.status, ["paid"]),
    ),
  });
  if (
    !payout ||
    payout.status !== "paid" ||
    !payout.txSignature ||
    !payout.paidAt
  ) {
    return null;
  }

  const safeName = cert.recipientDisplayName.includes("@") &&
    !cert.recipientDisplayName.startsWith("@")
    ? "HAFNIR Member"
    : cert.recipientDisplayName;

  const rewardTypesSummary =
    cert.rewardTypesSummary ??
    payout.rewardTypesSummary ??
    "Trader Rewards";
  const heading = resolvePayoutCertificateHeading({
    rewardTypesSummary,
    rewardBreakdownJson:
      cert.rewardBreakdownJson ?? payout.rewardBreakdownJson ?? null,
    rewardCategory: cert.rewardCategory,
  });
  const netAmountUsd = formatScaledUsd2(parseUsdToScaled(payout.netAmountUsd));

  return {
    referenceId: cert.referenceId,
    verificationCode: cert.verificationCode,
    recipientDisplayName: safeName,
    amountUsd: formatScaledUsd2(parseUsdToScaled(cert.amountUsd)),
    platformFeeUsd: formatScaledUsd2(parseUsdToScaled(payout.platformFeeUsd)),
    netAmountUsd,
    title: heading.title,
    subtitle: heading.subtitle,
    breakdown: heading.breakdown,
    shareText: buildCertificateShareText({
      title: heading.title,
      subtitle: heading.subtitle,
      amountUsd: netAmountUsd,
      referenceId: cert.referenceId,
    }),
    rewardCategory: heading.title,
    rewardTypesSummary,
    network: cert.network as PayoutNetwork,
    maskedDestinationAddress: maskWalletAddress(cert.destinationAddress),
    txSignature: cert.txSignature,
    issuedAt: cert.issuedAt.toISOString(),
    paidAt: payout.paidAt.toISOString(),
    verified: true,
  };
}
