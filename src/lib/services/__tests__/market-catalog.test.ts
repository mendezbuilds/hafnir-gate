import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  classifyOriginFromDexOrProgram,
  mapCatalogAssetToSpotAsset,
  validateAndNormalizeCatalogAddress,
} from "@/lib/services/market-catalog";
import { verifyWebhookAuthentication } from "@/lib/services/external-discovery";

describe("Catalog address normalization, origin classification & webhook auth", () => {
  it("validates and normalizes Solana and Robinhood Chain addresses", () => {
    const sol = validateAndNormalizeCatalogAddress(
      "solana",
      "F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4",
    );
    expect(sol.address).toBe("F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4");
    expect(sol.addressNormalized).toBe(
      "F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4",
    );

    const evm = validateAndNormalizeCatalogAddress(
      "robinhood",
      "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
    );
    expect(evm.addressNormalized).toBe(
      "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
    );

    expect(() =>
      validateAndNormalizeCatalogAddress("solana", "invalid-mint"),
    ).toThrow();
    expect(() =>
      validateAndNormalizeCatalogAddress("robinhood", "0x123"),
    ).toThrow();
  });

  it("classifies origins accurately and preserves unknown origins", () => {
    expect(classifyOriginFromDexOrProgram("solana", "pumpswap")).toBe("pumpfun");
    expect(classifyOriginFromDexOrProgram("solana", "raydium-clmm")).toBe(
      "raydium",
    );
    expect(classifyOriginFromDexOrProgram("solana", "meteora-dlmm-pro")).toBe(
      "meteora",
    );
    expect(classifyOriginFromDexOrProgram("solana", "some-other-dex")).toBe(
      "unknown",
    );
    expect(
      classifyOriginFromDexOrProgram("robinhood", "uniswap-v3-robinhood"),
    ).toBe("robinhood_dex");
  });

  it("verifies HMAC-SHA256 webhook signatures bound to timestamp and rejects replays or expired timestamps", () => {
    const secret = "test-webhook-secret";
    const body = JSON.stringify({ eventId: "ev1" });
    const nowSec = String(Math.floor(Date.now() / 1000));
    const sig = crypto
      .createHmac("sha256", secret)
      .update(`${nowSec}.${body}`)
      .digest("hex");
    const bodyOnlySig = crypto
      .createHmac("sha256", secret)
      .update(body)
      .digest("hex");

    expect(
      verifyWebhookAuthentication({
        rawBody: body,
        signatureHeader: `sha256=${sig}`,
        authorizationHeader: null,
        timestampHeader: nowSec,
        secret,
      }),
    ).toEqual({ ok: true });

    // Body-only signature (timestamp not included in HMAC) must fail
    expect(
      verifyWebhookAuthentication({
        rawBody: body,
        signatureHeader: `sha256=${bodyOnlySig}`,
        authorizationHeader: null,
        timestampHeader: nowSec,
        secret,
      }).ok,
    ).toBe(false);

    // Missing timestamp must fail for HMAC
    expect(
      verifyWebhookAuthentication({
        rawBody: body,
        signatureHeader: `sha256=${sig}`,
        authorizationHeader: null,
        timestampHeader: null,
        secret,
      }).ok,
    ).toBe(false);

    // Invalid signature
    expect(
      verifyWebhookAuthentication({
        rawBody: body,
        signatureHeader: "sha256=deadbeef",
        authorizationHeader: null,
        timestampHeader: nowSec,
        secret,
      }).ok,
    ).toBe(false);

    // Expired timestamp (>5m)
    const oldTs = String(Math.floor(Date.now() / 1000) - 600);
    const oldSig = crypto
      .createHmac("sha256", secret)
      .update(`${oldTs}.${body}`)
      .digest("hex");
    expect(
      verifyWebhookAuthentication({
        rawBody: body,
        signatureHeader: oldSig,
        authorizationHeader: null,
        timestampHeader: oldTs,
        secret,
      }).ok,
    ).toBe(false);

    // Missing secret
    expect(
      verifyWebhookAuthentication({
        rawBody: body,
        signatureHeader: sig,
        authorizationHeader: null,
        timestampHeader: nowSec,
        secret: undefined,
      }).ok,
    ).toBe(false);
  });
});

describe("MarketCatalogService upserts, out-of-order & replay protection (mock DB)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("handles pre-graduation Pump.fun ingestion, multiple pools, out-of-order timestamps, and duplicate events", async () => {
    const assets: Array<Record<string, unknown>> = [];
    const pools: Array<Record<string, unknown>> = [];
    const events = new Set<string>();

    const mockDb = {
      query: {
        marketAsset: {
          findFirst: vi.fn(async () => assets[0]),
        },
        marketPool: {
          findFirst: vi.fn(async () => undefined),
        },
      },
      insert: vi.fn(() => ({
        values: (vals: Record<string, unknown>) => ({
          onConflictDoNothing: () => ({
            returning: async () => {
              if ("eventKey" in vals) {
                const k = String(vals.eventKey);
                if (events.has(k)) return [];
                events.add(k);
                return [{ id: vals.id }];
              }
              if ("canonicalId" in vals) {
                const now = new Date();
                const row = { ...vals, createdAt: now, updatedAt: now };
                assets.push(row);
                return [row];
              }
              if ("poolAddressNormalized" in vals) {
                const now = new Date();
                const row = { ...vals, createdAt: now, updatedAt: now };
                pools.push(row);
                return [row];
              }
              return [];
            },
          }),
        }),
      })),
      update: vi.fn(() => ({
        set: (vals: Record<string, unknown>) => ({
          where: () => ({
            returning: async () => {
              if (assets[0]) Object.assign(assets[0], vals);
              return [assets[0]];
            },
          }),
        }),
      })),
    };

    vi.doMock("@/lib/db", () => ({
      getDb: () => mockDb,
    }));

    const { ingestNormalizedEvent } = await import(
      "@/lib/services/external-discovery"
    );

    const mint = "F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4";
    const pumpPayload = {
      eventId: "ev-pump-1",
      network: "solana",
      eventType: "token_created",
      txSignature: "5xTxSig1234567890",
      programOrFactoryAddress: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
      timestamp: 1796200000,
      token: {
        address: mint,
        name: "PreGrad Token",
        symbol: "PGT",
        decimals: 6,
        mintAuthority: null,
        freezeAuthority: null,
        bondingCurveProgressPct: 34.5,
      },
    };

    const first = await ingestNormalizedEvent(pumpPayload);
    expect(first.accepted).toBe(true);
    expect(first.origin).toBe("pumpfun");
    expect(assets[0]?.graduated).toBe(false);
    // Never automatically marked tradable
    expect(assets[0]?.tradabilityStatus).toBe("unverified");

    // Replay of same event is rejected
    const replay = await ingestNormalizedEvent(pumpPayload);
    expect(replay.accepted).toBe(false);
    expect(replay.duplicate).toBe(true);

    // Out-of-order earlier creation timestamp preserves earliest tokenCreatedAt
    const earlierPoolEvent = {
      eventId: "ev-pool-2",
      network: "solana",
      eventType: "pool_initialized",
      txSignature: "6yTxSig0987654321",
      programOrFactoryAddress: "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA",
      timestamp: 1796190000,
      token: {
        address: mint,
        name: "PreGrad Token",
        symbol: "PGT",
        decimals: 6,
      },
      pool: {
        poolAddress: "HkPnLFyrPhFWyC1XTuaEEPMY7n4gDtu4zKDNsZc3Gjv7",
        quoteAddress: "So11111111111111111111111111111111111111112",
        quoteSymbol: "SOL",
        dexId: "pumpswap",
        priceUsd: 0.05,
        liquidityUsd: 68_000,
        volume24hUsd: 200_000,
      },
    };

    const poolRes = await ingestNormalizedEvent(earlierPoolEvent);
    expect(poolRes.accepted).toBe(true);
    expect(pools).toHaveLength(1);
    expect((assets[0]?.tokenCreatedAt as Date).getTime()).toBe(1796190000 * 1000);

    const mapped = mapCatalogAssetToSpotAsset(
      assets[0] as unknown as Parameters<typeof mapCatalogAssetToSpotAsset>[0],
    );
    expect(mapped.canonicalId).toBe(`spot:solana:${mint}`);
  });
});

describe("Catalog and Webhook API routes", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("validates /api/markets/catalog query params and enforces webhook auth", async () => {
    const catalogRoute = await import("@/app/api/markets/catalog/route");
    const badRes = await catalogRoute.GET(
      new NextRequest("http://localhost:3006/api/markets/catalog?network=invalid"),
    );
    expect(badRes.status).toBe(400);

    const webhookRoute = await import(
      "@/app/api/markets/ingest/webhook/route"
    );
    const unauth = await webhookRoute.POST(
      new NextRequest("http://localhost:3006/api/markets/ingest/webhook", {
        method: "POST",
        body: "{}",
      }),
    );
    expect(unauth.status).toBe(401);
  });
});
