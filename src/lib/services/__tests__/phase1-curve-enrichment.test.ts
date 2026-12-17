import { PublicKey } from "@solana/web3.js";
import type { Connection } from "@solana/web3.js";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  computePumpFunBondingCurveLiquidityUsd,
  MAX_PUMPFUN_CURVE_BATCH_SIZE,
  PUMP_FUN_BONDING_CURVE_DISCRIMINATOR,
  PUMP_FUN_INITIAL_REAL_TOKEN_RESERVES,
  PUMP_FUN_PROGRAM_ID,
  batchFetchPumpFunBondingCurves,
  marketDataEngine,
} from "@/lib/market-engine";

const {
  afterMock,
  afterCallbacks,
  listCandidatesMock,
  batchUpdateMock,
  recordFailuresMock,
  upsertMarketAssetMock,
  hasIngestionEventMock,
  recordIngestionEventMock,
} = vi.hoisted(() => {
  const callbacks: Array<() => Promise<unknown> | unknown> = [];
  return {
    afterCallbacks: callbacks,
    afterMock: vi.fn((cb: () => Promise<unknown> | unknown) => {
      callbacks.push(cb);
    }),
    listCandidatesMock: vi.fn(),
    batchUpdateMock: vi.fn(),
    recordFailuresMock: vi.fn(),
    upsertMarketAssetMock: vi.fn(),
    hasIngestionEventMock: vi.fn(async () => false),
    recordIngestionEventMock: vi.fn(async () => ({ accepted: true })),
  };
});

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    after: afterMock,
  };
});

vi.mock("@/lib/services/market-catalog", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/services/market-catalog")>();
  return {
    ...actual,
    listPumpFunCurveEnrichmentCandidates: listCandidatesMock,
    batchUpdatePumpFunCurveEnrichment: batchUpdateMock,
    recordPumpFunCurveAttemptFailures: recordFailuresMock,
    upsertMarketAsset: upsertMarketAssetMock,
    hasIngestionEvent: hasIngestionEventMock,
    recordIngestionEvent: recordIngestionEventMock,
  };
});

import {
  enrichUngraduatedPumpFunCurves,
  resetDiscoverySyncCooldownForTests,
} from "@/lib/services/external-discovery";
import { mapCatalogAssetToSpotAsset } from "@/lib/services/market-catalog";
import { checkDistributedRateLimit } from "@/lib/services/rate-limit/distributed";
import { POST as webhookPost } from "@/app/api/markets/ingest/webhook/route";

function makeMintAddress(seed: number): string {
  const bytes = new Uint8Array(32);
  bytes[0] = (seed >> 24) & 0xff;
  bytes[1] = (seed >> 16) & 0xff;
  bytes[2] = (seed >> 8) & 0xff;
  bytes[3] = seed & 0xff;
  bytes[31] = 1;
  return new PublicKey(bytes).toBase58();
}

function buildCurveBuffer(params: {
  virtualTokenReserves: bigint;
  virtualSolReserves: bigint;
  realTokenReserves: bigint;
  realSolReserves: bigint;
  complete: boolean;
}): Uint8Array {
  const buf = new Uint8Array(0x31);
  buf.set(PUMP_FUN_BONDING_CURVE_DISCRIMINATOR, 0);
  const view = new DataView(buf.buffer);
  view.setBigUint64(0x08, params.virtualTokenReserves, true);
  view.setBigUint64(0x10, params.virtualSolReserves, true);
  view.setBigUint64(0x18, params.realTokenReserves, true);
  view.setBigUint64(0x20, params.realSolReserves, true);
  view.setBigUint64(0x28, BigInt("1000000000000000"), true);
  buf[0x30] = params.complete ? 1 : 0;
  return buf;
}

describe("Phase 1 Automatic Solana Curve Enrichment", () => {
  beforeEach(() => {
    resetDiscoverySyncCooldownForTests();
    afterCallbacks.length = 0;
    vi.clearAllMocks();
    process.env.INGESTION_WEBHOOK_SECRET = "test-webhook-secret-phase1";
  });

  afterEach(() => {
    delete process.env.INGESTION_WEBHOOK_SECRET;
    vi.restoreAllMocks();
  });

  it("sets MAX_PUMPFUN_CURVE_BATCH_SIZE to 100 and fetches 100 PDAs in a single RPC call", async () => {
    expect(MAX_PUMPFUN_CURVE_BATCH_SIZE).toBe(100);

    const mints = Array.from({ length: 100 }, (_, idx) => makeMintAddress(idx + 1));
    const curveBuf = buildCurveBuffer({
      virtualTokenReserves: BigInt("900000000000000"),
      virtualSolReserves: BigInt("40000000000"),
      realTokenReserves: PUMP_FUN_INITIAL_REAL_TOKEN_RESERVES / BigInt(2),
      realSolReserves: BigInt("10000000000"),
      complete: false,
    });

    const getMultipleAccountsInfo = vi.fn(async (pubkeys: unknown[]) =>
      pubkeys.map(() => ({ owner: PUMP_FUN_PROGRAM_ID, data: curveBuf })),
    );
    const fakeConn = { getMultipleAccountsInfo } as unknown as Connection;

    const decoded = await batchFetchPumpFunBondingCurves(mints, { connection: fakeConn });
    expect(getMultipleAccountsInfo).toHaveBeenCalledTimes(1);
    expect(getMultipleAccountsInfo.mock.calls[0]![0]).toHaveLength(100);
    expect(decoded).toHaveLength(100);
  });

  it("computes verified bonding-curve liquidity from realSolReserves and returns null when migrated or SOL/USD missing", () => {
    // 15 SOL real reserves * $200 = $3,000
    expect(
      computePumpFunBondingCurveLiquidityUsd({
        realSolReserves: BigInt("15000000000"),
        solUsdPrice: 200,
        complete: false,
      }),
    ).toBeCloseTo(3000, 6);

    // 0 SOL real reserves -> $0
    expect(
      computePumpFunBondingCurveLiquidityUsd({
        realSolReserves: BigInt(0),
        solUsdPrice: 200,
        complete: false,
      }),
    ).toBe(0);

    // Migrated curve -> null (liquidity belongs to AMM pool)
    expect(
      computePumpFunBondingCurveLiquidityUsd({
        realSolReserves: BigInt("85000000000"),
        solUsdPrice: 200,
        complete: true,
      }),
    ).toBeNull();

    // Missing SOL/USD -> null
    expect(
      computePumpFunBondingCurveLiquidityUsd({
        realSolReserves: BigInt("15000000000"),
        solUsdPrice: null,
        complete: false,
      }),
    ).toBeNull();
  });

  it("distinguishes bonding_curve liquidity from amm_pool liquidity in SpotAsset mapping", () => {
    const baseRow = {
      id: "id-1",
      network: "solana",
      address: "Mint111111111111111111111111111111111111111",
      addressNormalized: "Mint111111111111111111111111111111111111111",
      canonicalId: "spot:solana:Mint111111111111111111111111111111111111111",
      name: "Curve Token",
      symbol: "CRV",
      decimals: 6,
      logoUrl: null,
      metadataUri: null,
      origin: "pumpfun",
      launchPlatform: "pumpfun",
      mintAuthority: null,
      freezeAuthority: null,
      verificationStatus: "discovered",
      riskStatus: "unassessed",
      tradabilityStatus: "unverified",
      priceUsd: 0.0001,
      marketCapUsd: null,
      liquidityUsd: 2500,
      volume24hUsd: null,
      change24hPct: null,
      bondingCurveProgressPct: 25,
      graduated: false,
      primaryPoolAddress: null,
      providerSource: "Solana RPC (Bonding Curve)",
      tokenCreatedAt: new Date(),
      firstDiscoveredAt: new Date(),
      lastMetadataUpdatedAt: new Date(),
      lastMarketDataUpdatedAt: new Date(),
      lastCurveAttemptAt: new Date(),
      curveFailureCount: 0,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    expect(mapCatalogAssetToSpotAsset(baseRow).liquidityType).toBe("bonding_curve");
    expect(
      mapCatalogAssetToSpotAsset({
        ...baseRow,
        graduated: true,
        launchPlatform: "pumpswap",
        primaryPoolAddress: "Pool111111111111111111111111111111111111111",
      }).liquidityType,
    ).toBe("amm_pool");
    expect(
      mapCatalogAssetToSpotAsset({ ...baseRow, liquidityUsd: null }).liquidityType,
    ).toBeNull();
  });

  it("batches DB updates, decouples from discovery_sync cooldown, and coalesces concurrent runs", async () => {
    const nowMs = Date.parse("2026-12-14T16:00:00.000Z");
    const mintA = makeMintAddress(201);
    const mintB = makeMintAddress(202);

    // Put discovery_sync on cooldown first
    const discoveryGate = await checkDistributedRateLimit({
      scope: "discovery_sync",
      identifier: "solana",
      maxRequests: 1,
      windowMs: 60_000,
      nowMs,
      allowTestFallback: true,
    });
    expect(discoveryGate.allowed).toBe(true);

    listCandidatesMock.mockResolvedValue([
      {
        address: mintA,
        addressNormalized: mintA,
        name: "Token A",
        symbol: "TOKA",
        decimals: 6,
        launchPlatform: "pumpfun",
        firstDiscoveredAt: new Date(nowMs - 10_000),
        lastMarketDataUpdatedAt: null,
        priceUsd: null,
      },
      {
        address: mintB,
        addressNormalized: mintB,
        name: "Token B",
        symbol: "TOKB",
        decimals: 6,
        launchPlatform: "pumpfun",
        firstDiscoveredAt: new Date(nowMs - 20_000),
        lastMarketDataUpdatedAt: null,
        priceUsd: null,
      },
    ]);

    const curveBuf = buildCurveBuffer({
      virtualTokenReserves: BigInt("1000000000000000"),
      virtualSolReserves: BigInt("30000000000"),
      realTokenReserves: PUMP_FUN_INITIAL_REAL_TOKEN_RESERVES / BigInt(2),
      realSolReserves: BigInt("10000000000"), // 10 SOL
      complete: false,
    });

    const getMultipleAccountsInfo = vi.fn(async () => [
      { owner: PUMP_FUN_PROGRAM_ID, data: curveBuf },
      null, // mintB fails/missing
    ]);
    const fakeConn = { getMultipleAccountsInfo } as unknown as Connection;

    vi.spyOn(marketDataEngine, "getMarketSnapshot").mockResolvedValue({
      status: "live",
      providerName: "CoinGecko",
      unavailableReason: null,
      cached: false,
      fetchedAt: nowMs - 5_000,
      data: {
        volume24hUsd: 1_000_000,
        marketCapUsd: 100_000_000,
        nativePricesUsd: { SOL: 200 },
        spotAssets: [],
      },
    });

    batchUpdateMock.mockResolvedValue(1);

    // Even though discovery_sync is on cooldown, curve enrichment runs!
    const updated = await enrichUngraduatedPumpFunCurves({
      connection: fakeConn,
      nowMs,
    });

    expect(updated).toBe(1);
    expect(upsertMarketAssetMock).not.toHaveBeenCalled();
    expect(batchUpdateMock).toHaveBeenCalledTimes(1);
    expect(batchUpdateMock.mock.calls[0]![0]).toHaveLength(1);
    expect(batchUpdateMock.mock.calls[0]![0][0]).toMatchObject({
      addressNormalized: mintA,
      bondingCurveProgressPct: 50,
      graduated: false,
      providerSource: "Solana RPC (Bonding Curve)",
    });
    expect(batchUpdateMock.mock.calls[0]![0][0].priceUsd).toBeCloseTo(0.000006, 10);
    expect(batchUpdateMock.mock.calls[0]![0][0].liquidityUsd).toBeCloseTo(2000, 6);
    expect(recordFailuresMock).toHaveBeenCalledWith({
      addresses: [mintB],
      attemptedAt: new Date(nowMs),
    });

    // Second call within 15s cooldown is skipped cleanly
    const secondRun = await enrichUngraduatedPumpFunCurves({
      connection: fakeConn,
      nowMs: nowMs + 5_000,
    });
    expect(secondRun).toBe(0);
    expect(batchUpdateMock).toHaveBeenCalledTimes(1);

    // Concurrent calls without connection override coalesce into 1 run
    const [r1, r2] = await Promise.all([
      enrichUngraduatedPumpFunCurves({ nowMs: nowMs + 20_000 }),
      enrichUngraduatedPumpFunCurves({ nowMs: nowMs + 20_000 }),
    ]);
    expect(r1).toBe(r2);
    expect(listCandidatesMock).toHaveBeenCalledTimes(2); // 1 from first run + 1 from coalesced pair
  });

  it("schedules after() enrichment on non-duplicate pumpfun webhook and never fails delivery if enrichment fails", async () => {
    const mint = makeMintAddress(301);
    const payload = {
      eventId: "ev-phase1-webhook-1",
      network: "solana",
      eventType: "token_created",
      txSignature: "5wK8KV2cK3w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9",
      programOrFactoryAddress: PUMP_FUN_PROGRAM_ID.toBase58(),
      timestamp: Math.floor(Date.now() / 1000),
      token: {
        address: mint,
        name: "Phase1 Token",
        symbol: "PH1",
        decimals: 6,
      },
    };

    upsertMarketAssetMock.mockResolvedValueOnce({
      id: "asset-1",
      canonicalId: `spot:solana:${mint}`,
    });

    const req = new NextRequest("http://localhost/api/markets/ingest/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer test-webhook-secret-phase1",
      },
      body: JSON.stringify(payload),
    });

    const res = await webhookPost(req);
    expect(res.status).toBe(200);
    expect(afterMock).toHaveBeenCalledTimes(1);
    expect(afterCallbacks).toHaveLength(1);

    // Simulate enrichment failure inside after() callback -> must not throw
    listCandidatesMock.mockRejectedValueOnce(new Error("RPC down"));
    await expect(afterCallbacks[0]!()).resolves.toBeUndefined();
  });

  it("skips PostgreSQL rate-limit writes during local cooldown, reaches distributed guard after expiry, and preserves force/nowMs and concurrency guarantees", async () => {
    const nowMs = Date.parse("2026-12-14T16:30:00.000Z");
    let dbCount = 0;
    let dbLastRequest = 0;
    const dbOverride = {
      execute: vi.fn(async () => {
        // Simulate atomic PostgreSQL rate_limit row for 15s window
        const callNow = dbOverrideNowMs;
        if (!dbLastRequest || callNow - dbLastRequest >= 15_000) {
          dbCount = 1;
          dbLastRequest = callNow;
        } else {
          dbCount += 1;
        }
        return { rows: [{ count: dbCount, last_request: dbLastRequest, now_ms: callNow }] };
      }),
    };
    let dbOverrideNowMs = nowMs;

    listCandidatesMock.mockResolvedValue([]);

    // 1. First call reaches distributed guard (1 PG write)
    await enrichUngraduatedPumpFunCurves({ nowMs, dbOverride });
    expect(dbOverride.execute).toHaveBeenCalledTimes(1);

    // 2. Repeated calls within 15s local cooldown produce NO additional PostgreSQL writes
    dbOverrideNowMs = nowMs + 2_000;
    expect(await enrichUngraduatedPumpFunCurves({ nowMs: nowMs + 2_000, dbOverride })).toBe(0);
    dbOverrideNowMs = nowMs + 10_000;
    expect(await enrichUngraduatedPumpFunCurves({ nowMs: nowMs + 10_000, dbOverride })).toBe(0);
    expect(dbOverride.execute).toHaveBeenCalledTimes(1);

    // 3. Forced call bypasses both local and distributed cooldowns without touching rate_limit
    await enrichUngraduatedPumpFunCurves({ nowMs: nowMs + 10_000, force: true, dbOverride });
    expect(dbOverride.execute).toHaveBeenCalledTimes(1);
    expect(listCandidatesMock).toHaveBeenCalledTimes(2);

    // 4. Call after local cooldown (>= 15s) reaches the distributed guard again
    dbOverrideNowMs = nowMs + 15_000;
    await enrichUngraduatedPumpFunCurves({ nowMs: nowMs + 15_000, dbOverride });
    expect(dbOverride.execute).toHaveBeenCalledTimes(2);

    // 5. Concurrent calls at a fresh window cannot bypass local guard or trigger duplicate PG writes
    const fakeConnA = { getMultipleAccountsInfo: vi.fn(async () => []) } as unknown as Connection;
    const fakeConnB = { getMultipleAccountsInfo: vi.fn(async () => []) } as unknown as Connection;
    dbOverrideNowMs = nowMs + 30_000;
    await Promise.all([
      enrichUngraduatedPumpFunCurves({ nowMs: nowMs + 30_000, connection: fakeConnA, dbOverride }),
      enrichUngraduatedPumpFunCurves({ nowMs: nowMs + 30_000, connection: fakeConnB, dbOverride }),
    ]);
    expect(dbOverride.execute).toHaveBeenCalledTimes(3);
  });

  it("throttles priority webhook curve enrichment to 15s and never calls getSignaturesForAddress/getParsedTransactions", async () => {
    const nowMs = 1_750_100_000_000;
    const mint = makeMintAddress(999);
    const dbOverride = {
      execute: vi.fn(async () => ({
        rows: [{ count: 1, last_request: nowMs, now_ms: nowMs }],
      })),
    };
    listCandidatesMock.mockResolvedValue([
      {
        id: "asset-priority-1",
        canonicalId: `spot:solana:${mint}`,
        network: "solana",
        address: mint,
        addressNormalized: mint,
        name: "Priority Token",
        symbol: "PRIO",
        decimals: 6,
        origin: "pumpfun",
        graduated: false,
        priceUsd: null,
        bondingCurveProgressPct: 0,
        firstDiscoveredAt: new Date(nowMs - 5_000),
        lastMarketDataUpdatedAt: null,
      },
    ]);
    batchUpdateMock.mockResolvedValue(1);

    const activeCurveData = buildCurveBuffer({
      virtualTokenReserves: BigInt("900000000000000"),
      virtualSolReserves: BigInt("45000000000"),
      realTokenReserves: BigInt("600000000000000"),
      realSolReserves: BigInt("15000000000"),
      complete: false,
    });
    const fakeConnection = {
      getMultipleAccountsInfo: vi.fn(async () => [
        { owner: PUMP_FUN_PROGRAM_ID, data: activeCurveData },
      ]),
      getSignaturesForAddress: vi.fn(async () => []),
      getParsedTransactions: vi.fn(async () => []),
    } as unknown as Connection;

    // First priority run executes 1 getMultipleAccountsInfo call and 0 signature/tx backfill calls
    const first = await enrichUngraduatedPumpFunCurves({
      nowMs,
      priorityAddresses: [mint],
      connection: fakeConnection,
      dbOverride,
    });
    expect(first).toBe(1);
    expect(fakeConnection.getMultipleAccountsInfo).toHaveBeenCalledTimes(1);
    expect(fakeConnection.getSignaturesForAddress).not.toHaveBeenCalled();
    expect(fakeConnection.getParsedTransactions).not.toHaveBeenCalled();

    // Repeated priority runs within 15s (e.g. +2s, +10s) are throttled locally without DB/RPC calls
    expect(
      await enrichUngraduatedPumpFunCurves({
        nowMs: nowMs + 2_000,
        priorityAddresses: [mint],
        connection: fakeConnection,
        dbOverride,
      }),
    ).toBe(0);
    expect(
      await enrichUngraduatedPumpFunCurves({
        nowMs: nowMs + 10_000,
        priorityAddresses: [mint],
        connection: fakeConnection,
        dbOverride,
      }),
    ).toBe(0);
    expect(dbOverride.execute).toHaveBeenCalledTimes(1);
    expect(fakeConnection.getMultipleAccountsInfo).toHaveBeenCalledTimes(1);

    // After 15s, priority enrichment runs again and still preserves graduation detection
    const graduatedCurveData = buildCurveBuffer({
      virtualTokenReserves: BigInt(0),
      virtualSolReserves: BigInt(0),
      realTokenReserves: BigInt(0),
      realSolReserves: BigInt(0),
      complete: true,
    });
    (fakeConnection.getMultipleAccountsInfo as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      { owner: PUMP_FUN_PROGRAM_ID, data: graduatedCurveData },
    ]);
    const afterCooldown = await enrichUngraduatedPumpFunCurves({
      nowMs: nowMs + 15_000,
      priorityAddresses: [mint],
      connection: fakeConnection,
      dbOverride,
    });
    expect(afterCooldown).toBe(1);
    expect(batchUpdateMock).toHaveBeenLastCalledWith([
      expect.objectContaining({
        addressNormalized: mint,
        graduated: true,
        bondingCurveProgressPct: 100,
      }),
    ]);
    expect(fakeConnection.getSignaturesForAddress).not.toHaveBeenCalled();
    expect(fakeConnection.getParsedTransactions).not.toHaveBeenCalled();
  });
});
