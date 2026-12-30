import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { constantTimeEqualStrings } from "@/lib/services/treasury-ata/auth";
import { recoverMissingAndPendingTradeRewards } from "@/lib/services/rewards/ledger";
import {
  retryPendingLaunchEffects,
  retryPendingTradeEffects,
  sanitizeErrorMessage,
} from "@/lib/services/unified-activity";

const MIN_CRON_SECRET_LENGTH = 16;

const recoveryParamsSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  launchLimit: z.coerce.number().int().min(1).max(100).default(25),
  backfillMissing: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .transform((v) => (typeof v === "boolean" ? v : v === "true"))
    .default(true),
  retryCooldownMs: z.coerce
    .number()
    .int()
    .min(0)
    .max(24 * 60 * 60 * 1000)
    .optional(),
  maxAttempts: z.coerce.number().int().min(1).max(100).optional(),
  backfillReservePct: z.coerce.number().min(0).max(0.9).optional(),
  leaseDurationMs: z.coerce.number().int().min(5_000).max(900_000).optional(),
  lockTimeoutMs: z.coerce.number().int().min(250).max(30_000).optional(),
  executionKey: z
    .string()
    .trim()
    .regex(/^(solana|evm):[A-Za-z0-9_-]+$/)
    .optional(),
  launchId: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
});

type CronAuthResult =
  | { ok: true }
  | { ok: false; status: 401 | 503; error: string };

function verifyCronRequest(request: NextRequest): CronAuthResult {
  const configured = process.env.CRON_SECRET?.trim();
  if (!configured || configured.length < MIN_CRON_SECRET_LENGTH) {
    return {
      ok: false,
      status: 503,
      error: "Scheduled recovery authentication is not configured.",
    };
  }

  // Never accept credentials in query parameters (they leak into access logs).
  if (
    request.nextUrl.searchParams.has("secret") ||
    request.nextUrl.searchParams.has("token") ||
    request.nextUrl.searchParams.has("cron_secret")
  ) {
    return {
      ok: false,
      status: 401,
      error: "Invalid authentication method. Provide credentials via header.",
    };
  }

  const authHeader = request.headers.get("authorization");
  const bearerToken = authHeader?.startsWith("Bearer ")
    ? authHeader.slice("Bearer ".length).trim()
    : "";
  const headerToken = request.headers.get("x-cron-secret")?.trim() ?? "";
  const candidate = bearerToken || headerToken;

  if (!candidate || !constantTimeEqualStrings(candidate, configured)) {
    return { ok: false, status: 401, error: "Unauthorized." };
  }

  return { ok: true };
}

async function runRecovery(
  params: z.infer<typeof recoveryParamsSchema>,
  trigger: "GET" | "POST",
) {
  const startedAt = Date.now();
  const executedAt = new Date(startedAt).toISOString();

  let tradeResult: {
    ok: boolean;
    attempted: number;
    completed: number;
    partialFailures: number;
    leaseBusy: number;
    errors: Array<{ executionKey: string; error: string }>;
    fatalError?: string;
  } = {
    ok: true,
    attempted: 0,
    completed: 0,
    partialFailures: 0,
    leaseBusy: 0,
    errors: [],
  };

  let launchResult: {
    ok: boolean;
    attempted: number;
    completed: number;
    partialFailures: number;
    leaseBusy: number;
    errors: Array<{ launchId: string; error: string }>;
    fatalError?: string;
  } = {
    ok: true,
    attempted: 0,
    completed: 0,
    partialFailures: 0,
    leaseBusy: 0,
    errors: [],
  };

  try {
    const res = await retryPendingTradeEffects({
      limit: params.limit,
      executionKey: params.executionKey,
      backfillMissing: params.backfillMissing,
      retryCooldownMs: params.retryCooldownMs,
      maxAttempts: params.maxAttempts,
      backfillReservePct: params.backfillReservePct,
      leaseDurationMs: params.leaseDurationMs,
      lockTimeoutMs: params.lockTimeoutMs,
    });
    tradeResult = { ok: true, ...res };
  } catch (err) {
    tradeResult = {
      ok: false,
      attempted: 0,
      completed: 0,
      partialFailures: 0,
      leaseBusy: 0,
      errors: [],
      fatalError: sanitizeErrorMessage(err),
    };
  }

  // Only skip launch recovery when caller specifically targeted a single trade executionKey.
  if (!params.executionKey || params.launchId) {
    try {
      const res = await retryPendingLaunchEffects({
        limit: params.launchLimit,
        launchId: params.launchId,
        retryCooldownMs: params.retryCooldownMs,
        maxAttempts: params.maxAttempts,
        leaseDurationMs: params.leaseDurationMs,
        lockTimeoutMs: params.lockTimeoutMs,
      });
      launchResult = { ok: true, ...res };
    } catch (err) {
      launchResult = {
        ok: false,
        attempted: 0,
        completed: 0,
        partialFailures: 0,
        leaseBusy: 0,
        errors: [],
        fatalError: sanitizeErrorMessage(err),
      };
    }
  }

  let rewardsResult: {
    ok: boolean;
    checkedFees: number;
    insertedRewards: number;
    skippedNoRewardFees: number;
    valuedPendingRewards: number;
    skippedUnpricedRows: number;
    fatalError?: string;
  } = {
    ok: true,
    checkedFees: 0,
    insertedRewards: 0,
    skippedNoRewardFees: 0,
    valuedPendingRewards: 0,
    skippedUnpricedRows: 0,
  };

  if (!params.executionKey && !params.launchId) {
    try {
      const res = await recoverMissingAndPendingTradeRewards({
        limit: params.limit,
      });
      rewardsResult = { ok: true, ...res };
    } catch (err) {
      rewardsResult = {
        ok: false,
        checkedFees: 0,
        insertedRewards: 0,
        skippedNoRewardFees: 0,
        valuedPendingRewards: 0,
        skippedUnpricedRows: 0,
        fatalError: sanitizeErrorMessage(err),
      };
    }
  }

  const durationMs = Date.now() - startedAt;
  const ok = tradeResult.ok && launchResult.ok && rewardsResult.ok;

  console.info(
    JSON.stringify({
      event: "post_trade_recovery_run",
      trigger,
      executedAt,
      durationMs,
      ok,
      trades: {
        ok: tradeResult.ok,
        attempted: tradeResult.attempted,
        completed: tradeResult.completed,
        partialFailures: tradeResult.partialFailures,
        leaseBusy: tradeResult.leaseBusy,
        errorCount: tradeResult.errors.length,
        fatalError: tradeResult.fatalError ?? null,
      },
      launches: {
        ok: launchResult.ok,
        attempted: launchResult.attempted,
        completed: launchResult.completed,
        partialFailures: launchResult.partialFailures,
        leaseBusy: launchResult.leaseBusy,
        errorCount: launchResult.errors.length,
        fatalError: launchResult.fatalError ?? null,
      },
      rewards: {
        ok: rewardsResult.ok,
        checkedFees: rewardsResult.checkedFees,
        insertedRewards: rewardsResult.insertedRewards,
        skippedNoRewardFees: rewardsResult.skippedNoRewardFees,
        valuedPendingRewards: rewardsResult.valuedPendingRewards,
        skippedUnpricedRows: rewardsResult.skippedUnpricedRows,
        fatalError: rewardsResult.fatalError ?? null,
      },
    }),
  );

  return NextResponse.json(
    {
      ok,
      executedAt,
      durationMs,
      trades: tradeResult,
      launches: launchResult,
      rewards: rewardsResult,
    },
    {
      status: ok ? 200 : 207,
      headers: { "Cache-Control": "no-store" },
    },
  );
}

/**
 * Scheduled recovery entrypoint compatible with Vercel Cron (`Authorization: Bearer <CRON_SECRET>`).
 */
export async function GET(request: NextRequest) {
  const auth = verifyCronRequest(request);
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.status, headers: { "Cache-Control": "no-store" } },
    );
  }

  const sp = request.nextUrl.searchParams;
  const parsed = recoveryParamsSchema.safeParse({
    limit: sp.get("limit") ?? undefined,
    launchLimit: sp.get("launchLimit") ?? undefined,
    backfillMissing: sp.get("backfillMissing") ?? undefined,
    retryCooldownMs: sp.get("retryCooldownMs") ?? undefined,
    maxAttempts: sp.get("maxAttempts") ?? undefined,
    backfillReservePct: sp.get("backfillReservePct") ?? undefined,
    leaseDurationMs: sp.get("leaseDurationMs") ?? undefined,
    lockTimeoutMs: sp.get("lockTimeoutMs") ?? undefined,
    executionKey: sp.get("executionKey") ?? undefined,
    launchId: sp.get("launchId") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid recovery parameters.",
        issues: parsed.error.issues,
      },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  return runRecovery(parsed.data, "GET");
}

/**
 * Manual internal recovery trigger supporting targeted or bounded JSON parameters.
 */
export async function POST(request: NextRequest) {
  const auth = verifyCronRequest(request);
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.status, headers: { "Cache-Control": "no-store" } },
    );
  }

  let rawBody: unknown = {};
  const text = await request.text();
  if (text.trim().length > 0) {
    try {
      rawBody = JSON.parse(text);
    } catch {
      return NextResponse.json(
        { error: "Malformed JSON request body." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  const parsed = recoveryParamsSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid recovery parameters.",
        issues: parsed.error.issues,
      },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  return runRecovery(parsed.data, "POST");
}
