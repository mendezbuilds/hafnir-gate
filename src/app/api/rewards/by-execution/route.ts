import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getServerSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { platformFeeLedger, tradeRewardLedger } from "@/lib/db/schema";
import { formatScaledUsd2, parseUsdToScaled } from "@/lib/services/rewards/types";

const querySchema = z.object({
  chainFamily: z.enum(["solana", "evm"]),
  executionId: z.string().trim().min(1).max(128),
});

export type ExecutionRewardLookupResponse =
  | { status: "earned"; amountUsd: string; label: "Trader Rewards" }
  | { status: "pending"; amountUsd: null }
  | { status: "none"; amountUsd: null };

/**
 * Pure serializer enforcing rules 3 & 4:
 * - Held-for-review, pending, or unvalued rows ALWAYS return `{ status: "pending", amountUsd: null }`.
 * - Missing or someone else's rows return `{ status: "none", amountUsd: null }`.
 * - Never guesses an amount.
 */
export function formatExecutionRewardResponse(
  row: {
    userId: string;
    rewardType: string;
    status: string;
    usdValuationStatus: string;
    rewardUsdAmount: string | null;
  } | null,
  signedInUserId: string,
): ExecutionRewardLookupResponse {
  if (!row || row.userId !== signedInUserId || row.rewardType !== "cashback") {
    return { status: "none", amountUsd: null };
  }

  if (row.status === "held_review" || row.status === "pending") {
    return { status: "pending", amountUsd: null };
  }

  if (row.status === "rejected") {
    return { status: "none", amountUsd: null };
  }

  if (
    row.status === "available" &&
    row.usdValuationStatus === "available" &&
    row.rewardUsdAmount
  ) {
    const scaled = parseUsdToScaled(row.rewardUsdAmount);
    if (scaled > BigInt(0)) {
      return {
        status: "earned",
        amountUsd: formatScaledUsd2(scaled),
        label: "Trader Rewards",
      };
    }
  }

  return { status: "pending", amountUsd: null };
}

export async function GET(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sp = request.nextUrl.searchParams;
  const parsed = querySchema.safeParse({
    chainFamily: sp.get("chainFamily"),
    executionId: sp.get("executionId"),
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Provide valid chainFamily and executionId." },
      { status: 400 },
    );
  }

  try {
    const db = getDb();
    const fee = await db.query.platformFeeLedger.findFirst({
      where:
        parsed.data.chainFamily === "solana"
          ? eq(platformFeeLedger.solanaExecutionId, parsed.data.executionId)
          : eq(platformFeeLedger.evmExecutionId, parsed.data.executionId),
      columns: { id: true, traderUserId: true },
    });

    // Never leak whether another user's trade exists.
    if (!fee || fee.traderUserId !== session.user.id) {
      return NextResponse.json(
        { status: "none", amountUsd: null } satisfies ExecutionRewardLookupResponse,
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const reward = await db.query.tradeRewardLedger.findFirst({
      where: and(
        eq(tradeRewardLedger.feeLedgerId, fee.id),
        eq(tradeRewardLedger.userId, session.user.id),
        eq(tradeRewardLedger.rewardType, "cashback"),
      ),
      columns: {
        userId: true,
        rewardType: true,
        status: true,
        usdValuationStatus: true,
        rewardUsdAmount: true,
      },
    });

    if (!reward) {
      // Fee ledger row belongs to this user, reward row not yet written -> still processing
      return NextResponse.json(
        { status: "pending", amountUsd: null } satisfies ExecutionRewardLookupResponse,
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    return NextResponse.json(
      formatExecutionRewardResponse(reward, session.user.id),
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[HAFNIR Rewards by-execution] Error:", err);
    return NextResponse.json(
      { status: "pending", amountUsd: null } satisfies ExecutionRewardLookupResponse,
      { headers: { "Cache-Control": "no-store" } },
    );
  }
}
