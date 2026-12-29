import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import {
  checkTradeRateLimit,
  confirmAndReconcileSolanaTrade,
  confirmTradeRequestSchema,
} from "@/lib/services/trading";
import { sanitizeTradeApiError } from "@/lib/services/trading/error-sanitizer";
import {
  confirmAndReconcileEvmTrade,
  evmConfirmTradeRequestSchema,
} from "@/lib/services/trading-evm";

export async function POST(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rl = await checkTradeRateLimit(session.user.id, "confirm");
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error: rl.unavailable
          ? "Rate limiter unavailable. Please try again shortly."
          : "Trade confirmation rate limit exceeded. Try again shortly.",
      },
      {
        status: rl.unavailable ? 503 : 429,
        headers: { "Retry-After": String(rl.retryAfterSec) },
      },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { error: "Invalid confirmation payload" },
      { status: 400 },
    );
  }

  const rawNetwork = (body as Record<string, unknown>).network;
  const network = rawNetwork === undefined ? "solana" : rawNetwork;

  if (network === "robinhood") {
    const parsed = evmConfirmTradeRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Invalid confirmation payload",
        },
        { status: 400 },
      );
    }

    const result = await confirmAndReconcileEvmTrade(
      session.user.id,
      parsed.data,
    );
    if (!result.ok) {
      const status = result.error.startsWith("Forbidden")
        ? 403
        : result.retryable
          ? 409
          : 400;
      return NextResponse.json(
        {
          error: sanitizeTradeApiError(
            result.error,
            "Unable to verify Robinhood Chain transaction.",
          ),
          retryable: Boolean(result.retryable),
        },
        { status },
      );
    }

    return NextResponse.json({ trade: result.data });
  }

  if (network !== "solana" && network !== "solana-devnet") {
    return NextResponse.json(
      {
        error:
          "Unsupported network. Expected 'solana', 'solana-devnet', or 'robinhood'.",
      },
      { status: 400 },
    );
  }

  const parsed = confirmTradeRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid confirmation payload",
      },
      { status: 400 },
    );
  }

  const result = await confirmAndReconcileSolanaTrade(
    session.user.id,
    parsed.data,
  );
  if (!result.ok) {
    const status = result.error.startsWith("Forbidden")
      ? 403
      : result.retryable
        ? 409
        : 400;
    return NextResponse.json(
      {
        error: sanitizeTradeApiError(
          result.error,
          "Unable to verify Solana transaction.",
        ),
        retryable: Boolean(result.retryable),
      },
      { status },
    );
  }

  return NextResponse.json({ trade: result.data });
}
