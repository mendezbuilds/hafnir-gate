import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { requireNotSuspended } from "@/lib/auth/authorization";
import { getServerSession } from "@/lib/auth/session";
import {
  checkTradeRateLimit,
  fetchSolanaTradeQuote,
  stripRawQuote,
  tradeQuoteRequestSchema,
} from "@/lib/services/trading";
import { sanitizeTradeApiError } from "@/lib/services/trading/error-sanitizer";
import {
  evmTradeQuoteRequestSchema,
  fetchRobinhoodTradeQuote,
} from "@/lib/services/trading-evm";

export async function POST(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const authz = await requireNotSuspended(session.user.id);
  if (!authz.ok) {
    return NextResponse.json({ error: authz.error }, { status: authz.status });
  }

  const rl = await checkTradeRateLimit(session.user.id, "quote");
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error: rl.unavailable
          ? "Rate limiter unavailable. Please try again shortly."
          : "Trade quote rate limit exceeded. Try again shortly.",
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
    return NextResponse.json({ error: "Invalid quote payload" }, { status: 400 });
  }

  const rawNetwork = (body as Record<string, unknown>).network;
  const network = rawNetwork === undefined ? "solana" : rawNetwork;

  if (network === "robinhood") {
    const parsed = evmTradeQuoteRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid quote payload" },
        { status: 400 },
      );
    }

    const result = await fetchRobinhoodTradeQuote(parsed.data);
    if (!result.ok) {
      return NextResponse.json(
        {
          error: sanitizeTradeApiError(
            result.error,
            "Unable to fetch Robinhood Chain quote.",
          ),
        },
        { status: 400 },
      );
    }

    return NextResponse.json({ quote: result.data });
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

  const parsed = tradeQuoteRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid quote payload" },
      { status: 400 },
    );
  }

  const result = await fetchSolanaTradeQuote(parsed.data);
  if (!result.ok) {
    return NextResponse.json(
      {
        error: sanitizeTradeApiError(
          result.error,
          "Unable to fetch Solana trade quote.",
        ),
      },
      { status: 400 },
    );
  }

  return NextResponse.json({ quote: stripRawQuote(result.data) });
}
