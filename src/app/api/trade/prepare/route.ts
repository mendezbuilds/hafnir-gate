import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { checkNewActionCountryBlock } from "@/lib/security/country-block";
import {
  checkTradeRateLimit,
  prepareSolanaTrade,
  prepareTradeRequestSchema,
} from "@/lib/services/trading";
import { sanitizeTradeApiError } from "@/lib/services/trading/error-sanitizer";
import {
  evmPrepareTradeRequestSchema,
  prepareRobinhoodTrade,
} from "@/lib/services/trading-evm";

export async function POST(request: NextRequest) {
  if (checkNewActionCountryBlock(request).blocked) {
    return NextResponse.json(
      {
        error:
          "New trades are not available in your region. Confirming or checking existing trades remains available.",
      },
      { status: 451 },
    );
  }

  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rl = await checkTradeRateLimit(session.user.id, "prepare");
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error: rl.unavailable
          ? "Rate limiter unavailable. Please try again shortly."
          : "Trade preparation rate limit exceeded. Try again shortly.",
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
    return NextResponse.json({ error: "Invalid prepare payload" }, { status: 400 });
  }

  const rawNetwork = (body as Record<string, unknown>).network;
  const network = rawNetwork === undefined ? "solana" : rawNetwork;

  if (network === "robinhood") {
    const parsed = evmPrepareTradeRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid prepare payload" },
        { status: 400 },
      );
    }

    const result = await prepareRobinhoodTrade(session.user.id, parsed.data);
    if (!result.ok) {
      const status = result.error.startsWith("Forbidden") ? 403 : 400;
      return NextResponse.json(
        {
          error: sanitizeTradeApiError(
            result.error,
            "Unable to prepare Robinhood Chain trade.",
          ),
        },
        { status },
      );
    }

    return NextResponse.json(result.data, { status: 201 });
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

  const parsed = prepareTradeRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid prepare payload" },
      { status: 400 },
    );
  }

  const result = await prepareSolanaTrade(session.user.id, parsed.data);
  if (!result.ok) {
    const status = result.error.startsWith("Forbidden") ? 403 : 400;
    return NextResponse.json(
      {
        error: sanitizeTradeApiError(
          result.error,
          "Unable to prepare Solana trade.",
        ),
      },
      { status },
    );
  }

  return NextResponse.json(result.data, { status: 201 });
}
