import type { NextRequest } from "next/server";
import { after, NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  isBondingCurveDexId,
  isListedSpotDexId,
} from "@/lib/market-engine";
import {
  enrichUngraduatedPumpFunCurves,
  getFreshSolUsdPrice,
  ingestNormalizedEvent,
  resolveGraduatedPumpFunDexPoolsBatch,
  verifyWebhookAuthentication,
} from "@/lib/services/external-discovery";
import { recordOnChainTradeEvent } from "@/lib/services/bonding-activity-engine";
import {
  recordIngestionEvent,
  recordPersistentTradeMetrics,
} from "@/lib/services/market-catalog";
import {
  adaptWebhookPayloadItem,
  logWebhookEvent,
} from "@/lib/services/helius-webhook-adapter";

export const maxDuration = 60;

const MAX_WEBHOOK_BODY_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_WEBHOOK_BATCH_SIZE = 100;
const MAX_BATCH_METADATA_FETCHES = 10;
const MAX_BATCH_METADATA_BUDGET_MS = 6_000;

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BODY_BYTES) {
    logWebhookEvent("warn", "webhook_payload_too_large", {
      bodyBytes: Buffer.byteLength(rawBody, "utf8"),
    });
    return NextResponse.json(
      { error: "Webhook payload exceeds maximum allowed size" },
      { status: 413 },
    );
  }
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
    logWebhookEvent("warn", "webhook_auth_failed", {
      reason: auth.reason ?? "Unauthorized webhook request",
    });
    return NextResponse.json(
      { error: auth.reason ?? "Unauthorized webhook request" },
      { status: 401 },
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    logWebhookEvent("warn", "webhook_invalid_json", {
      bodyLength: rawBody.length,
    });
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  if (
    body === null ||
    typeof body !== "object" ||
    (Array.isArray(body) && body.length === 0)
  ) {
    logWebhookEvent("warn", "webhook_invalid_payload", {
      reason: "Payload must be a non-empty JSON object or array",
    });
    return NextResponse.json(
      { error: "Payload must be a non-empty JSON object or array" },
      { status: 400 },
    );
  }

  const events = Array.isArray(body) ? body : [body];
  if (events.length > MAX_WEBHOOK_BATCH_SIZE) {
    logWebhookEvent("warn", "webhook_batch_too_large", {
      itemCount: events.length,
      maxBatchSize: MAX_WEBHOOK_BATCH_SIZE,
    });
    return NextResponse.json(
      { error: `Webhook batch exceeds maximum of ${MAX_WEBHOOK_BATCH_SIZE} events` },
      { status: 400 },
    );
  }

  logWebhookEvent("info", "webhook_received", {
    itemCount: events.length,
  });

  const batchMetadataStartMs = Date.now();
  let metadataFetchAttempts = 0;

  const results = [];
  const skippedEvents: Array<{
    reason: string;
    signature?: string;
    type?: string;
  }> = [];
  const errorDetails: Array<{
    reason: string;
    signature?: string;
  }> = [];

  let hasTradeEvents = false;
  const priorityMints = new Set<string>();
  const graduatedMints = new Set<string>();
  for (const item of events) {
    const metadataBudgetExceeded =
      metadataFetchAttempts >= MAX_BATCH_METADATA_FETCHES ||
      Date.now() - batchMetadataStartMs >= MAX_BATCH_METADATA_BUDGET_MS;

    const adapted = await adaptWebhookPayloadItem(item, {
      skipMetadataFetch: metadataBudgetExceeded,
    });
    if (adapted.kind === "normalized" && adapted.sourceFormat === "helius_enhanced") {
      metadataFetchAttempts += 1;
    }

    if (adapted.kind === "invalid") {
      logWebhookEvent("warn", "webhook_parse_failed", {
        signature: adapted.signature ?? null,
        reason: adapted.reason,
      });
      errorDetails.push({
        reason: adapted.reason,
        signature: adapted.signature,
      });
      continue;
    }

    if (adapted.kind === "ignored") {
      logWebhookEvent("info", "webhook_event_ignored", {
        signature: adapted.signature ?? null,
        heliusType: adapted.heliusType ?? null,
        heliusSource: adapted.heliusSource ?? null,
        reason: adapted.reason,
      });
      skippedEvents.push({
        reason: adapted.reason,
        signature: adapted.signature,
        type: adapted.heliusType,
      });
      continue;
    }

    if (adapted.kind === "trade") {
      const solUsd =
        adapted.event.solAmount !== null
          ? await getFreshSolUsdPrice({ nowMs: adapted.event.timestampMs }).catch(
              () => null,
            )
          : null;
      const volumeUsd =
        adapted.event.solAmount !== null && solUsd !== null
          ? adapted.event.solAmount * solUsd
          : null;

      let dbDuplicate = false;
      if (process.env.DATABASE_URL) {
        const recorded = await recordIngestionEvent({
          eventKey: adapted.event.eventId,
          network: "solana",
          source: `helius_trade:${adapted.event.side}:${adapted.event.mint}`,
          txSignature: adapted.event.txSignature,
          eventTimestamp: new Date(adapted.event.timestampMs),
        });
        dbDuplicate = !recorded.accepted;
        if (recorded.accepted) {
          await recordPersistentTradeMetrics({
            address: adapted.event.mint,
            volumeUsd,
            observedAt: new Date(adapted.event.timestampMs),
          }).catch(() => undefined);
        }
      }

      const tradeRes = recordOnChainTradeEvent({
        eventId: adapted.event.eventId,
        address: adapted.event.mint,
        side: adapted.event.side,
        volumeUsd,
        timestampMs: adapted.event.timestampMs,
      });

      const isDuplicate = dbDuplicate || tradeRes.duplicate;
      if (!isDuplicate) {
        hasTradeEvents = true;
        priorityMints.add(adapted.event.mint);
      }
      logWebhookEvent("info", "webhook_trade_processed", {
        mint: adapted.event.mint,
        side: adapted.event.side,
        volumeUsd,
        duplicate: isDuplicate,
        signature: adapted.event.txSignature,
      });
      continue;
    }

    logWebhookEvent("info", "webhook_event_normalized", {
      sourceFormat: adapted.sourceFormat,
      eventId: adapted.event.eventId,
      signature: adapted.event.txSignature,
      mint: adapted.event.token.address,
    });

    try {
      const res = await ingestNormalizedEvent(adapted.event);
      if (res.duplicate) {
        logWebhookEvent("info", "webhook_event_duplicate", {
          canonicalId: res.canonicalId,
          eventId: adapted.event.eventId,
          signature: adapted.event.txSignature,
        });
      } else {
        const isGraduatedPoolInit =
          adapted.event.eventType === "pool_initialized" &&
          Boolean(adapted.event.pool) &&
          !isBondingCurveDexId(adapted.event.pool?.dexId) &&
          isListedSpotDexId(adapted.event.pool?.dexId);
        if (
          adapted.event.eventType === "curve_graduated" ||
          isGraduatedPoolInit
        ) {
          graduatedMints.add(adapted.event.token.address);
        } else if (res.origin === "pumpfun") {
          priorityMints.add(adapted.event.token.address);
        }
        logWebhookEvent("info", "webhook_event_ingested", {
          canonicalId: res.canonicalId,
          origin: res.origin,
          eventType: adapted.event.eventType,
          eventId: adapted.event.eventId,
          signature: adapted.event.txSignature,
        });
      }
      results.push(res);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Ingestion persistence failure";
      const isValidationError =
        err instanceof ZodError ||
        message.startsWith("Unrecognized Solana program ID:");

      logWebhookEvent("error", "webhook_ingestion_failed", {
        signature: adapted.event.txSignature,
        eventId: adapted.event.eventId,
        reason: message,
      });

      return NextResponse.json(
        { error: message },
        { status: isValidationError ? 400 : 500 },
      );
    }
  }

  if (
    results.length === 0 &&
    skippedEvents.length === 0 &&
    errorDetails.length > 0
  ) {
    return NextResponse.json(
      {
        error: errorDetails[0]?.reason ?? "Invalid ingestion event payload",
        errorDetails,
      },
      { status: 400 },
    );
  }

  const shouldEnrichCurves =
    hasTradeEvents ||
    results.some(
      (res, idx) =>
        !res.duplicate &&
        res.origin === "pumpfun",
    );
  if (graduatedMints.size > 0 || shouldEnrichCurves) {
    try {
      after(async () => {
        if (graduatedMints.size > 0) {
          try {
            const resolvedCount = await resolveGraduatedPumpFunDexPoolsBatch({
              priorityAddresses: Array.from(graduatedMints),
              force: true,
            });
            logWebhookEvent("info", "webhook_graduation_pool_resolution_completed", {
              resolvedCount,
              graduatedMints: graduatedMints.size,
            });
          } catch (err) {
            logWebhookEvent("warn", "webhook_graduation_pool_resolution_failed", {
              reason:
                err instanceof Error ? err.message : "Unknown pool resolution error",
            });
          }
        }
        if (shouldEnrichCurves && priorityMints.size > 0) {
          try {
            const enrichedCount = await enrichUngraduatedPumpFunCurves({
              priorityAddresses: Array.from(priorityMints),
            });
            logWebhookEvent("info", "webhook_curve_enrichment_completed", {
              enrichedCount,
              priorityMints: priorityMints.size,
            });
          } catch (err) {
            logWebhookEvent("warn", "webhook_curve_enrichment_failed", {
              reason:
                err instanceof Error ? err.message : "Unknown enrichment error",
            });
          }
        }
      });
    } catch {
      // `after()` requires an active Next.js request scope; ignore in unit-test invocations
    }
  }

  return NextResponse.json({
    processed: results.length,
    skipped: skippedEvents.length,
    errors: errorDetails.length,
    results,
    skippedEvents,
    errorDetails,
  });
}
