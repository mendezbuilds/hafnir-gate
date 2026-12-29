import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  platformActivity,
  referralRewardLedger,
  rewardNotificationCycle,
  rewardPayoutCertificate,
  rewardPayoutEvent,
  rewardPayoutRequest,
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
  createPayoutRequestSchema,
  formatScaledUsd2,
  formatScaledUsd8,
  MINIMUM_PAYOUT_USD,
  MINIMUM_PAYOUT_USD_SCALED,
  parseUsdToScaled,
  PLATFORM_PAYOUT_FEE_PCT,
  REFERRAL_MINIMUM_PAYOUT_USD,
  REFERRAL_MINIMUM_PAYOUT_USD_SCALED,
  validatePayoutDestinationAddress,
  type ConnectedPayoutWallet,
  type PayoutCertificateRecord,
  type PayoutHistoryEntry,
  type PayoutNetwork,
  type PayoutStatus,
  type RewardHistoryEntry,
  type RewardsOverviewResponse,
} from "./types";

const NETWORK_FEE_DISCLOSURE: Record<PayoutNetwork, string> = {
  solana:
    "0% HAFNIR platform fee. Standard Solana network gas fees are separate and are not deducted by HAFNIR.",
  robinhood:
    "0% HAFNIR platform fee. Standard Robinhood Chain (4663) ETH gas fees are separate and are not deducted by HAFNIR.",
};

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

export function computeRewardBalancesFromRows(params: {
  ledgerRows: Array<{
    economicsStatus: string;
    rewardStatus: string;
    rewardAmount: string | null;
  }>;
  payoutRows: Array<{
    status: string;
    amountUsd: string;
  }>;
}) {
  let totalEarnedScaled = BigInt(0);
  let approvedGrossScaled = BigInt(0);
  let pendingScaled = BigInt(0);
  let awaitingEconomicsCount = 0;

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
      approvedGrossScaled += amt;
      totalEarnedScaled += amt;
    } else if (
      row.rewardStatus === "earned" ||
      row.rewardStatus === "pending_review"
    ) {
      pendingScaled += amt;
      totalEarnedScaled += amt;
    }
  }

  let reservedScaled = BigInt(0);
  let totalPaidScaled = BigInt(0);
  for (const p of params.payoutRows) {
    const amt = parseUsdToScaled(p.amountUsd);
    if (amt <= BigInt(0)) continue;
    if (p.status === "requested" || p.status === "processing") {
      reservedScaled += amt;
    } else if (p.status === "paid") {
      totalPaidScaled += amt;
    }
  }

  const rawAvailable = approvedGrossScaled - reservedScaled - totalPaidScaled;
  const availableScaled = rawAvailable > BigInt(0) ? rawAvailable : BigInt(0);

  return {
    totalEarnedScaled,
    approvedGrossScaled,
    pendingScaled,
    reservedScaled,
    totalPaidScaled,
    availableScaled,
    isEligibleForPayout: availableScaled >= REFERRAL_MINIMUM_PAYOUT_USD_SCALED,
    awaitingEconomicsCount,
  };
}

/**
 * Tracks payout-eligibility email cycles so users receive one notification when
 * crossing >= $25 available rewards, without repeating on every subsequent credit.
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
    // Atomic claim: only one concurrent caller can transition isCurrentlyEligible false -> true (or insert new true row)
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

/**
 * Loads the authenticated user's authoritative Rewards & Payouts overview.
 */
export async function getRewardsOverview(
  userId: string,
): Promise<RewardsOverviewResponse> {
  const db = getDb();

  const [dbUser, ledgerRows, payoutRows, certRows, walletRows] =
    await Promise.all([
      db.query.user.findFirst({
        where: eq(user.id, userId),
        columns: { id: true, name: true, username: true, email: true },
      }),
      db
        .select()
        .from(referralRewardLedger)
        .where(eq(referralRewardLedger.referrerUserId, userId))
        .orderBy(desc(referralRewardLedger.qualifiedAt)),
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

  const balances = computeRewardBalancesFromRows({ ledgerRows, payoutRows });

  if (dbUser) {
    await syncEligibilityNotificationCycle({
      userId,
      availableScaled: balances.availableScaled,
      userEmail: dbUser.email,
      userName: dbUser.username ? `@${dbUser.username}` : dbUser.name,
    }).catch(() => undefined);
  }

  const rewardHistory: RewardHistoryEntry[] = ledgerRows.map((row) => ({
    id: row.id,
    source: "referral",
    sourceLabel: "Referral Qualification Reward",
    status: row.rewardStatus,
    economicsStatus: row.economicsStatus,
    assetSymbol: row.rewardAssetSymbol,
    amountUsd: row.rewardAmount
      ? formatScaledUsd2(parseUsdToScaled(row.rewardAmount))
      : null,
    qualifyingVolumeUsd: formatScaledUsd2(
      parseUsdToScaled(row.qualifyingVolumeUsd),
    ),
    earnedAt: row.qualifiedAt.toISOString(),
    approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
  }));

  const payoutHistory: PayoutHistoryEntry[] = payoutRows.map((p) => ({
    id: p.id,
    referenceId: p.referenceId,
    network: p.network as PayoutNetwork,
    destinationType: p.destinationType as "connected" | "external",
    destinationAddress: p.destinationAddress,
    amountUsd: formatScaledUsd2(parseUsdToScaled(p.amountUsd)),
    platformFeeUsd: formatScaledUsd2(parseUsdToScaled(p.platformFeeUsd)),
    netAmountUsd: formatScaledUsd2(parseUsdToScaled(p.netAmountUsd)),
    networkFeeNote: p.networkFeeNote,
    status: p.status as PayoutStatus,
    txSignature: p.txSignature,
    failureReason: p.failureReason,
    certificateReferenceId:
      p.status === "paid" ? (certByRequestId.get(p.id) ?? null) : null,
    requestedAt: p.requestedAt.toISOString(),
    processingAt: p.processingAt ? p.processingAt.toISOString() : null,
    paidAt: p.paidAt ? p.paidAt.toISOString() : null,
    failedAt: p.failedAt ? p.failedAt.toISOString() : null,
  }));

  const connectedWallets: ConnectedPayoutWallet[] = walletRows
    .filter((w) => w.chainFamily === "solana" || w.chainFamily === "evm")
    .map((w) => ({
      id: w.id,
      chainFamily: w.chainFamily as "solana" | "evm",
      networkLabel:
        w.chainFamily === "solana" ? "Solana" : "Robinhood Chain (EVM)",
      address: w.address,
      walletProvider: w.walletProvider,
    }));

  return {
    summary: {
      totalEarnedUsd: formatScaledUsd2(balances.totalEarnedScaled),
      availableRewardsUsd: formatScaledUsd2(balances.availableScaled),
      pendingRewardsUsd: formatScaledUsd2(balances.pendingScaled),
      reservedRewardsUsd: formatScaledUsd2(balances.reservedScaled),
      totalPaidUsd: formatScaledUsd2(balances.totalPaidScaled),
      minimumPayoutUsd: REFERRAL_MINIMUM_PAYOUT_USD,
      platformFeePct: PLATFORM_PAYOUT_FEE_PCT,
      isEligibleForPayout: balances.isEligibleForPayout,
      awaitingEconomicsCount: balances.awaitingEconomicsCount,
    },
    settlementStatus: {
      operational: false,
      reason:
        "Automated treasury disbursement is not yet activated. Valid payout requests are recorded, balance-reserved, and audited in `requested` state until treasury settlement is authorized.",
    },
    connectedWallets,
    rewardHistory,
    payoutHistory,
  };
}

/**
 * Creates a server-validated payout request with 0% HAFNIR fee, $25 minimum,
 * balance reservation, and duplicate-request protection.
 */
export async function createPayoutRequest(params: {
  userId: string;
  input: unknown;
}): Promise<
  | { ok: true; payout: PayoutHistoryEntry; duplicate: boolean }
  | { ok: false; status: number; error: string }
> {
  const parsed = createPayoutRequestSchema.safeParse(params.input);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: parsed.error.issues[0]?.message ?? "Invalid payout request",
    };
  }

  const { network, payoutSource, destinationType, destinationAddress, amountUsd } =
    parsed.data;

  const addrCheck = validatePayoutDestinationAddress(
    network,
    destinationAddress,
  );
  if (!addrCheck.ok) {
    return { ok: false, status: 400, error: addrCheck.error };
  }

  const minPayoutScaled =
    payoutSource === "referral"
      ? REFERRAL_MINIMUM_PAYOUT_USD_SCALED
      : MINIMUM_PAYOUT_USD_SCALED;
  const minPayoutLabel =
    payoutSource === "referral"
      ? REFERRAL_MINIMUM_PAYOUT_USD
      : MINIMUM_PAYOUT_USD;

  const amountScaled = parseUsdToScaled(amountUsd);
  if (amountScaled < minPayoutScaled) {
    return {
      ok: false,
      status: 400,
      error: `Minimum ${payoutSource} payout request is $${minPayoutLabel} in confirmed available rewards.`,
    };
  }

  const db = getDb();
  const idempotencyKey =
    parsed.data.idempotencyKey ??
    `payout:${params.userId}:${network}:${addrCheck.normalized}:${formatScaledUsd8(amountScaled)}:${Math.floor(Date.now() / 15_000)}`;

  const txResult = await db.transaction(async (tx) => {
    // Serialize all payout balance checks and reservations per user via row lock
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
      const expectedFamily = network === "solana" ? "solana" : "evm";
      const ownedWallet = await tx.query.walletIdentity.findFirst({
        where: and(
          eq(walletIdentity.userId, params.userId),
          eq(walletIdentity.chainFamily, expectedFamily),
          eq(walletIdentity.addressNormalized, addrCheck.normalized),
        ),
      });
      if (!ownedWallet) {
        return {
          kind: "error" as const,
          status: 403,
          error: `Selected connected wallet is not linked to your account for ${network === "solana" ? "Solana" : "Robinhood Chain"}.`,
        };
      }
      walletIdentityId = ownedWallet.id;
    }

    const [ledgerRows, payoutRows] = await Promise.all([
      tx
        .select({
          economicsStatus: referralRewardLedger.economicsStatus,
          rewardStatus: referralRewardLedger.rewardStatus,
          rewardAmount: referralRewardLedger.rewardAmount,
        })
        .from(referralRewardLedger)
        .where(eq(referralRewardLedger.referrerUserId, params.userId)),
      tx
        .select({
          id: rewardPayoutRequest.id,
          status: rewardPayoutRequest.status,
          amountUsd: rewardPayoutRequest.amountUsd,
          network: rewardPayoutRequest.network,
          destinationAddressNormalized:
            rewardPayoutRequest.destinationAddressNormalized,
        })
        .from(rewardPayoutRequest)
        .where(eq(rewardPayoutRequest.userId, params.userId)),
    ]);

    const balances = computeRewardBalancesFromRows({ ledgerRows, payoutRows });
    if (amountScaled > balances.availableScaled) {
      return {
        kind: "error" as const,
        status: 400,
        error: `Requested amount ($${formatScaledUsd2(amountScaled)}) exceeds confirmed available rewards ($${formatScaledUsd2(balances.availableScaled)}).`,
      };
    }

    const amountStr = formatScaledUsd8(amountScaled);
    const duplicateInFlight = payoutRows.find(
      (p) =>
        (p.status === "requested" || p.status === "processing") &&
        p.network === network &&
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

    const id = randomUUID();
    const referenceId = generatePayoutReferenceId();
    const now = new Date();
    const networkFeeNote = NETWORK_FEE_DISCLOSURE[network];

    const [created] = await tx
      .insert(rewardPayoutRequest)
      .values({
        id,
        referenceId,
        idempotencyKey,
        userId: params.userId,
        network,
        payoutSource,
        destinationType,
        destinationAddress: addrCheck.address,
        destinationAddressNormalized: addrCheck.normalized,
        walletIdentityId,
        amountUsd: amountStr,
        platformFeeUsd: "0.00000000",
        netAmountUsd: amountStr,
        networkFeeNote,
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
      note: `Payout requested for $${formatScaledUsd2(amountScaled)} on ${network} (0% HAFNIR fee).`,
    });

    await tx.insert(platformActivity).values({
      id: randomUUID(),
      userId: params.userId,
      category: "rewards",
      eventType: "payout_requested",
      title: "Reward payout requested",
      detail: `${referenceId} · $${formatScaledUsd2(amountScaled)} to ${addrCheck.address.slice(0, 6)}...${addrCheck.address.slice(-4)} (${network})`,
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
          name: dbUser.username ? `@${dbUser.username}` : dbUser.name,
          referenceId: row.referenceId,
          amountUsd: formatScaledUsd2(parseUsdToScaled(row.amountUsd)),
          network: row.network as PayoutNetwork,
          destinationAddress: row.destinationAddress,
        }),
      });
    }
  }

  return {
    ok: true,
    duplicate: txResult.kind === "duplicate",
    payout: {
      id: row.id,
      referenceId: row.referenceId,
      network: row.network as PayoutNetwork,
      destinationType: row.destinationType as "connected" | "external",
      destinationAddress: row.destinationAddress,
      amountUsd: formatScaledUsd2(parseUsdToScaled(row.amountUsd)),
      platformFeeUsd: formatScaledUsd2(parseUsdToScaled(row.platformFeeUsd)),
      netAmountUsd: formatScaledUsd2(parseUsdToScaled(row.netAmountUsd)),
      networkFeeNote: row.networkFeeNote,
      status: row.status as PayoutStatus,
      txSignature: row.txSignature,
      failureReason: row.failureReason,
      certificateReferenceId: null,
      requestedAt: row.requestedAt.toISOString(),
      processingAt: row.processingAt ? row.processingAt.toISOString() : null,
      paidAt: row.paidAt ? row.paidAt.toISOString() : null,
      failedAt: row.failedAt ? row.failedAt.toISOString() : null,
    },
  };
}

/**
 * Transitions a payout through its auditable lifecycle (`requested -> processing -> paid | failed`).
 * Marking `paid` strictly requires `verifiedOnChain === true` and a non-empty `txSignature`,
 * and issues the official HAFNIR Payout Certificate atomically.
 */
export async function recordPayoutStateTransition(params: {
  payoutRequestId: string;
  toStatus: Exclude<PayoutStatus, "requested">;
  actorType: "system" | "settlement_verifier";
  actorId?: string | null;
  txSignature?: string | null;
  verifiedOnChain?: boolean;
  failureReason?: string | null;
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
    requested: ["processing", "failed"],
    processing: ["paid", "failed"],
    paid: [],
    failed: [],
  };
  if (!allowed[existing.status]?.includes(params.toStatus)) {
    return {
      ok: false,
      error: `Invalid payout state transition from ${existing.status} to ${params.toStatus}.`,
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
    if (params.toStatus === "processing") {
      updateValues.processingAt = now;
    } else if (params.toStatus === "paid") {
      updateValues.paidAt = now;
      updateValues.txSignature = params.txSignature!.trim();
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
      note: params.note ?? params.failureReason ?? null,
    });

    if (params.toStatus === "paid") {
      const owner = await tx.query.user.findFirst({
        where: eq(user.id, existing.userId),
        columns: { name: true, username: true },
      });
      const displayName = owner?.username
        ? `@${owner.username}`
        : (owner?.name ?? "HAFNIR Trader");
      verificationCode = generateCertificateVerificationCode({
        referenceId: existing.referenceId,
        payoutRequestId: existing.id,
        txSignature: params.txSignature!.trim(),
      });
      certificateReferenceId = existing.referenceId;

      await tx.insert(rewardPayoutCertificate).values({
        id: randomUUID(),
        payoutRequestId: existing.id,
        referenceId: existing.referenceId,
        verificationCode,
        userId: existing.userId,
        recipientDisplayName: displayName,
        amountUsd: existing.netAmountUsd,
        rewardCategory: "Referral & Ecosystem Rewards",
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
    const displayName = dbUser.username ? `@${dbUser.username}` : dbUser.name;
    const amountStr = formatScaledUsd2(parseUsdToScaled(existing.netAmountUsd));
    if (params.toStatus === "processing") {
      await trySendRewardEmail({
        to: dbUser.email,
        content: buildPayoutProcessingEmail({
          name: displayName,
          referenceId: existing.referenceId,
          amountUsd: amountStr,
          network: existing.network as PayoutNetwork,
        }),
      });
    } else if (params.toStatus === "paid" && verificationCode) {
      await trySendRewardEmail({
        to: dbUser.email,
        content: buildPayoutSuccessEmail({
          name: displayName,
          referenceId: existing.referenceId,
          amountUsd: amountStr,
          network: existing.network as PayoutNetwork,
          txSignature: params.txSignature!.trim(),
          verificationCode,
        }),
      });
    } else if (params.toStatus === "failed") {
      await trySendRewardEmail({
        to: dbUser.email,
        content: buildPayoutFailedEmail({
          name: displayName,
          referenceId: existing.referenceId,
          amountUsd: amountStr,
          reason:
            params.failureReason?.trim() || "Settlement could not be completed.",
        }),
      });
    }
  }

  return { ok: true, status: params.toStatus, certificateReferenceId };
}

/**
 * Fetches an official HAFNIR Payout Certificate by reference ID.
 * Returns null unless the underlying payout is confirmed `paid` with a valid txSignature.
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
  if (!payout || payout.status !== "paid" || !payout.txSignature || !payout.paidAt) {
    return null;
  }

  return {
    referenceId: cert.referenceId,
    verificationCode: cert.verificationCode,
    recipientDisplayName: cert.recipientDisplayName,
    amountUsd: formatScaledUsd2(parseUsdToScaled(cert.amountUsd)),
    platformFeeUsd: formatScaledUsd2(parseUsdToScaled(payout.platformFeeUsd)),
    netAmountUsd: formatScaledUsd2(parseUsdToScaled(payout.netAmountUsd)),
    rewardCategory: cert.rewardCategory,
    network: cert.network as PayoutNetwork,
    destinationAddress: cert.destinationAddress,
    txSignature: cert.txSignature,
    issuedAt: cert.issuedAt.toISOString(),
    paidAt: payout.paidAt.toISOString(),
    verified: true,
  };
}
