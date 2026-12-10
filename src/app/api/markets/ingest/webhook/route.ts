import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  ingestNormalizedEvent,
  verifyWebhookAuthentication,
} from "@/lib/services/external-discovery";

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const secret =
    process.env.INGESTION_WEBHOOK_SECRET ?? process.env.HELIUS_WEBHOOK_SECRET;

  const auth = verifyWebhookAuthentication({
    rawBody,
    signatureHeader:
      request.headers.get("x-hafnir-signature") ??
      request.headers.get("x-helius-signature"),
    authorizationHeader: request.headers.get("authorization"),
    timestampHeader: request.headers.get("x-hafnir-timestamp"),
    secret,
  });

  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.reason ?? "Unauthorized webhook request" },
      { status: 401 },
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const events = Array.isArray(body) ? body : [body];
  const results = [];

  for (const item of events) {
    try {
      const res = await ingestNormalizedEvent(item);
      results.push(res);
    } catch (err) {
      return NextResponse.json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Invalid ingestion event payload",
        },
        { status: 400 },
      );
    }
  }

  return NextResponse.json({
    processed: results.length,
    results,
  });
}
