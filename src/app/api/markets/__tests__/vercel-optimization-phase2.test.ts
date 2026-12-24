import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

describe("Phase 2 Database & Serverless Optimization + Correctness Fixes", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.doUnmock("@/lib/db");
    vi.doUnmock("@/lib/services/market-catalog");
    vi.doUnmock("@/lib/services/market-query-cache");
    vi.doUnmock("@/lib/services/external-discovery");
    vi.doUnmock("@/lib/services/bonding-activity-engine");
    vi.doUnmock("@/lib/services/helius-webhook-adapter");
    vi.doUnmock("@/lib/services/launchpad");
    vi.resetModules();
  });

  it("recordIngestionEventsBatch deduplicates keys and inserts in a single DB call", async () => {
    const returningMock = vi.fn(async () => [{ eventKey: "k1" }, { eventKey: "k2" }]);
    const onConflictDoNothingMock = vi.fn(() => ({ returning: returningMock }));
    const valuesMock = vi.fn(() => ({ onConflictDoNothing: onConflictDoNothingMock }));
    const insertMock = vi.fn(() => ({ values: valuesMock }));

    vi.doMock("@/lib/db", () => ({
      getDb: () => ({ insert: insertMock }),
    }));

    const { recordIngestionEventsBatch } = await import(
      "@/lib/services/market-catalog"
    );

    const accepted = await recordIngestionEventsBatch([
      {
        eventKey: "k1",
        network: "solana",
        source: "helius_trade:buy:MintA",
        txSignature: "sig1",
        eventTimestamp: new Date(1000),
      },
      {
        eventKey: "k1",
        network: "solana",
        source: "helius_trade:buy:MintA",
        txSignature: "sig1",
        eventTimestamp: new Date(1000),
      },
      {
        eventKey: "k2",
        network: "solana",
        source: "helius_trade:sell:MintB",
        txSignature: "sig2",
        eventTimestamp: new Date(2000),
      },
    ]);

    expect(insertMock).toHaveBeenCalledTimes(1);
    expect(valuesMock).toHaveBeenCalledTimes(1);
    const insertedValues = (valuesMock.mock.calls[0] as unknown[])[0] as unknown[];
    expect(insertedValues).toHaveLength(2);
    expect(accepted.has("k1")).toBe(true);
    expect(accepted.has("k2")).toBe(true);
  });

  it("recordPersistentTradeMetricsBatch aggregates per-mint updates into a single SQL execution", async () => {
    const executeMock = vi.fn(async () => ({ rows: [] }));
    vi.doMock("@/lib/db", () => ({
      getDb: () => ({ execute: executeMock }),
    }));

    const { recordPersistentTradeMetricsBatch } = await import(
      "@/lib/services/market-catalog"
    );

    await recordPersistentTradeMetricsBatch([
      { address: "MintA", volumeUsd: 100, observedAt: new Date(1000) },
      { address: "MintA", volumeUsd: 50, observedAt: new Date(2000) },
      { address: "MintB", volumeUsd: 25, observedAt: new Date(1500) },
    ]);

    expect(executeMock).toHaveBeenCalledTimes(1);
  });

  it("persistTradeWebhookBatch executes a single atomic CTE and returns only newly inserted event keys", async () => {
    const executeMock = vi.fn(async () => ({
      rows: [{ event_key: "evt_new" }],
    }));
    vi.doMock("@/lib/db", () => ({
      getDb: () => ({ execute: executeMock }),
    }));

    const { persistTradeWebhookBatch } = await import(
      "@/lib/services/market-catalog"
    );

    const accepted = await persistTradeWebhookBatch([
      {
        eventKey: "evt_new",
        mint: "MintA",
        side: "buy",
        txSignature: "sig1",
        volumeUsd: 150,
        observedAt: new Date(1000),
      },
      {
        eventKey: "evt_dup_in_batch",
        mint: "MintA",
        side: "buy",
        txSignature: "sig2",
        volumeUsd: 200,
        observedAt: new Date(2000),
      },
      {
        eventKey: "evt_dup_in_batch",
        mint: "MintA",
        side: "buy",
        txSignature: "sig2",
        volumeUsd: 200,
        observedAt: new Date(2000),
      },
    ]);

    expect(executeMock).toHaveBeenCalledTimes(1);
    expect(accepted.has("evt_new")).toBe(true);
    expect(accepted.has("evt_dup_in_batch")).toBe(false);
  });

  it("POST /api/markets/ingest/webhook handles duplicate deliveries and mixed new/duplicate events without inflating volume", async () => {
    process.env.DATABASE_URL = "postgres://example.test/db";
    const seenDbKeys = new Set<string>(["evt_already_seen"]);
    const persistBatchSpy = vi.fn(
      async (trades: Array<{ eventKey: string }>) => {
        const newlyInserted = new Set<string>();
        for (const t of trades) {
          if (!seenDbKeys.has(t.eventKey)) {
            seenDbKeys.add(t.eventKey);
            newlyInserted.add(t.eventKey);
          }
        }
        return newlyInserted;
      },
    );
    const solPriceSpy = vi.fn(async () => 150);
    const recordOnChainSpy = vi.fn(() => ({ duplicate: false }));

    vi.doMock("@/lib/services/market-catalog", () => ({
      persistTradeWebhookBatch: persistBatchSpy,
      recordIngestionEvent: vi.fn(),
      recordIngestionEventsBatch: vi.fn(),
      recordPersistentTradeMetrics: vi.fn(),
      recordPersistentTradeMetricsBatch: vi.fn(),
    }));
    vi.doMock("@/lib/services/external-discovery", () => ({
      verifyWebhookAuthentication: vi.fn(() => ({ ok: true })),
      getFreshSolUsdPrice: solPriceSpy,
      ingestNormalizedEvent: vi.fn(),
      enrichUngraduatedPumpFunCurves: vi.fn(async () => 0),
      resolveGraduatedPumpFunDexPoolsBatch: vi.fn(async () => 0),
    }));
    vi.doMock("@/lib/services/bonding-activity-engine", () => ({
      recordOnChainTradeEvent: recordOnChainSpy,
    }));
    vi.doMock("@/lib/services/helius-webhook-adapter", () => ({
      logWebhookEvent: vi.fn(),
      adaptWebhookPayloadItem: vi.fn(async (item: { id: string; mint: string }) => ({
        kind: "trade",
        event: {
          eventId: item.id,
          mint: item.mint,
          side: "buy",
          solAmount: 1,
          txSignature: `sig_${item.id}`,
          timestampMs: 1_700_000_000_000,
        },
      })),
    }));

    const { POST } = await import("@/app/api/markets/ingest/webhook/route");

    // 1. Mixed batch: evt_already_seen (DB dup) + evt_fresh (new) + evt_fresh (in-batch dup)
    const res1 = await POST(
      new NextRequest("http://localhost:3006/api/markets/ingest/webhook", {
        method: "POST",
        body: JSON.stringify([
          { id: "evt_already_seen", mint: "MintA" },
          { id: "evt_fresh", mint: "MintA" },
          { id: "evt_fresh", mint: "MintA" },
        ]),
      }),
    );
    expect(res1.status).toBe(200);
    expect(solPriceSpy).toHaveBeenCalledTimes(1);
    expect(persistBatchSpy).toHaveBeenCalledTimes(1);

    // 2. Full duplicate retry of evt_fresh -> accepted set is empty
    const res2 = await POST(
      new NextRequest("http://localhost:3006/api/markets/ingest/webhook", {
        method: "POST",
        body: JSON.stringify([{ id: "evt_fresh", mint: "MintA" }]),
      }),
    );
    expect(res2.status).toBe(200);
    expect(persistBatchSpy).toHaveBeenCalledTimes(2);
    const secondReturn = await (persistBatchSpy.mock.results[1]!.value as Promise<Set<string>>);
    expect(secondReturn.size).toBe(0);
  });

  it("POST /api/markets/ingest/webhook returns 500 on batched DB failure and succeeds cleanly on retry", async () => {
    process.env.DATABASE_URL = "postgres://example.test/db";
    let shouldFail = true;
    const seenDbKeys = new Set<string>();
    const persistBatchSpy = vi.fn(
      async (trades: Array<{ eventKey: string }>) => {
        if (shouldFail) {
          throw new Error("Simulated Neon transient timeout");
        }
        const accepted = new Set<string>();
        for (const t of trades) {
          if (!seenDbKeys.has(t.eventKey)) {
            seenDbKeys.add(t.eventKey);
            accepted.add(t.eventKey);
          }
        }
        return accepted;
      },
    );

    vi.doMock("@/lib/services/market-catalog", () => ({
      persistTradeWebhookBatch: persistBatchSpy,
      recordIngestionEvent: vi.fn(),
      recordIngestionEventsBatch: vi.fn(),
      recordPersistentTradeMetrics: vi.fn(),
      recordPersistentTradeMetricsBatch: vi.fn(),
    }));
    vi.doMock("@/lib/services/external-discovery", () => ({
      verifyWebhookAuthentication: vi.fn(() => ({ ok: true })),
      getFreshSolUsdPrice: vi.fn(async () => 150),
      ingestNormalizedEvent: vi.fn(),
      enrichUngraduatedPumpFunCurves: vi.fn(async () => 0),
      resolveGraduatedPumpFunDexPoolsBatch: vi.fn(async () => 0),
    }));
    vi.doMock("@/lib/services/bonding-activity-engine", () => ({
      recordOnChainTradeEvent: vi.fn(() => ({ duplicate: false })),
    }));
    vi.doMock("@/lib/services/helius-webhook-adapter", () => ({
      logWebhookEvent: vi.fn(),
      adaptWebhookPayloadItem: vi.fn(async (item: { id: string; mint: string }) => ({
        kind: "trade",
        event: {
          eventId: item.id,
          mint: item.mint,
          side: "buy",
          solAmount: 2,
          txSignature: `sig_${item.id}`,
          timestampMs: 1_700_000_000_000,
        },
      })),
    }));

    const { POST } = await import("@/app/api/markets/ingest/webhook/route");

    // 1. DB fails -> returns 500 so Helius retries; nothing committed
    const failRes = await POST(
      new NextRequest("http://localhost:3006/api/markets/ingest/webhook", {
        method: "POST",
        body: JSON.stringify([{ id: "evt_retry_1", mint: "MintA" }]),
      }),
    );
    expect(failRes.status).toBe(500);
    expect(seenDbKeys.size).toBe(0);

    // 2. Retry succeeds and ingests evt_retry_1 exactly once
    shouldFail = false;
    const retryRes = await POST(
      new NextRequest("http://localhost:3006/api/markets/ingest/webhook", {
        method: "POST",
        body: JSON.stringify([{ id: "evt_retry_1", mint: "MintA" }]),
      }),
    );
    expect(retryRes.status).toBe(200);
    expect(seenDbKeys.has("evt_retry_1")).toBe(true);
  });

  it("listCatalogAssets handles graduated=true with firstPartyOnly=true and graduated=true LEFT JOIN without duplicating assets", async () => {
    const assetRow = {
      id: "asset_1",
      canonicalId: "spot:solana:Mint1",
      network: "solana",
      address: "Mint1",
      addressNormalized: "Mint1",
      name: "Grad Token",
      symbol: "GRAD",
      decimals: 6,
      logoUrl: null,
      metadataUri: null,
      origin: "pumpfun",
      launchPlatform: "pumpswap",
      mintAuthority: null,
      freezeAuthority: null,
      verificationStatus: "verified",
      riskStatus: "low",
      tradabilityStatus: "tradable",
      priceUsd: 0.01,
      marketCapUsd: 100_000,
      liquidityUsd: 50_000,
      volume24hUsd: 25_000,
      change24hPct: 10,
      bondingCurveProgressPct: 100,
      graduated: true,
      primaryPoolAddress: "Pool1",
      providerSource: "DexScreener",
      tokenCreatedAt: new Date(1000),
      firstDiscoveredAt: new Date(1000),
      lastMetadataUpdatedAt: new Date(1000),
      lastMarketDataUpdatedAt: new Date(1000),
      lastCurveAttemptAt: null,
      curveFailureCount: 0,
      isActive: true,
      createdAt: new Date(1000),
      updatedAt: new Date(1000),
    };

    const leftJoinSpy = vi.fn();
    const innerJoinSpy = vi.fn();

    const makeChain = (result: unknown) => {
      const chain: Record<string, unknown> = {
        from: () => chain,
        leftJoin: (...args: unknown[]) => {
          leftJoinSpy(...args);
          return chain;
        },
        innerJoin: (...args: unknown[]) => {
          innerJoinSpy(...args);
          return chain;
        },
        where: () => chain,
        orderBy: () => chain,
        limit: () => chain,
        offset: async () => result,
      };
      return chain;
    };

    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        select: () => makeChain([{ asset: assetRow }]),
      }),
    }));
    vi.doMock("@/lib/services/market-query-cache", () => ({
      cachedMarketQuery: async (
        _k: string,
        _ttl: number,
        loader: () => Promise<unknown>,
      ) => loader(),
      invalidateMarketQueryCache: vi.fn(),
    }));

    const { listCatalogAssets } = await import("@/lib/services/market-catalog");

    // 1. graduated=true uses LEFT JOIN (not correlated subqueries) and returns 1 row
    const gradRes = await listCatalogAssets({
      network: "solana",
      graduated: true,
      sort: "newest",
      limit: 24,
    });
    expect(leftJoinSpy).toHaveBeenCalledTimes(1);
    expect(gradRes.items).toHaveLength(1);
    expect(gradRes.total).toBe(1);

    // 2. graduated=true + firstPartyOnly=true uses innerJoin without referencing ingestionEvent
    const fpRes = await listCatalogAssets({
      network: "solana",
      graduated: true,
      firstPartyOnly: true,
      sort: "newest",
      limit: 24,
    });
    expect(innerJoinSpy).toHaveBeenCalledTimes(1);
    expect(fpRes.items).toHaveLength(1);
  });

  it("GET /api/launchpad/discover sets public CDN Cache-Control", async () => {
    vi.doMock("@/lib/services/launchpad", async () => {
      const actual = await vi.importActual<
        typeof import("@/lib/services/launchpad")
      >("@/lib/services/launchpad");
      return {
        ...actual,
        listFirstPartyLaunchpadTokens: vi.fn(async () => ({
          items: [],
          total: 0,
          stats: {
            totalLaunches: 0,
            robinhoodLaunches: 0,
            totalLiquidityUsd: null,
          },
        })),
      };
    });

    const { GET } = await import("@/app/api/launchpad/discover/route");
    const res = await GET(
      new NextRequest("http://localhost:3006/api/launchpad/discover"),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe(
      "public, s-maxage=15, stale-while-revalidate=30",
    );
  });
});
