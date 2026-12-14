// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { NextRequest } from "next/server";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveContextualTradeAction } from "@/features/markets/lib/trenches-card-action";
import {
  getMobileTrenchesCategory,
  getTrenchesLifecycleInfo,
  partitionTrenchesStageBuckets,
} from "@/features/markets/lib/trenches-lifecycle";
import type { SpotAsset } from "@/lib/market-engine";
import { MarketDataEngine } from "@/lib/market-engine/services/market-engine";
import { MarketEngineCache } from "@/lib/market-engine/cache";
import { CoinGeckoOnchainAdapter } from "@/lib/market-engine/providers/coingecko-onchain";
import {
  computePumpFunCurveBackoffMs,
  selectPumpFunCurveBatch,
  type PumpFunCurveCandidate,
} from "@/lib/services/external-discovery";
import type { RateLimitExecutor } from "@/lib/services/rate-limit/distributed";
import {
  getTrustedClientIp,
  resetTrenchesSyncIpRateLimitForTests,
} from "@/lib/services/rate-limit/sync-ip-throttle";

function flattenSqlChunks(
  chunks: unknown[],
  strings: string[],
  params: unknown[],
): void {
  for (const c of chunks) {
    if (
      typeof c === "object" &&
      c !== null &&
      "queryChunks" in c &&
      Array.isArray((c as { queryChunks: unknown[] }).queryChunks)
    ) {
      flattenSqlChunks(
        (c as { queryChunks: unknown[] }).queryChunks,
        strings,
        params,
      );
    } else if (typeof c === "object" && c !== null && "value" in c) {
      strings.push(String((c as { value: unknown }).value));
    } else {
      params.push(c);
    }
  }
}

function createSharedPostgresRateLimitMock(): RateLimitExecutor {
  const rows = new Map<string, { count: number; last_request: number }>();
  return {
    execute: vi.fn(async (query: unknown) => {
      const chunks = (query as { queryChunks?: unknown[] }).queryChunks ?? [];
      const strings: string[] = [];
      const params: unknown[] = [];
      flattenSqlChunks(chunks, strings, params);
      const text = strings.join("");

      if (text.includes("DELETE FROM")) {
        return { rows: [] };
      }

      const bucketId = String(params[0]);
      const nowMs = Number(params[2]);
      const windowMs = Number(params[4]);
      const capPlusOne = Number(params[5]);

      const existing = rows.get(bucketId);
      if (!existing || nowMs - existing.last_request >= windowMs) {
        const next = { count: 1, last_request: nowMs };
        rows.set(bucketId, next);
        return { rows: [{ ...next, now_ms: nowMs }] };
      }

      const nextCount = Math.min(existing.count + 1, capPlusOne);
      const next = { count: nextCount, last_request: existing.last_request };
      rows.set(bucketId, next);
      return { rows: [{ ...next, now_ms: nowMs }] };
    }),
  };
}

function makeSpotAsset(overrides: Partial<SpotAsset> = {}): SpotAsset {
  return {
    kind: "spot",
    canonicalId: "spot:solana:Mint111111111111111111111111111111111111111",
    network: "solana",
    address: "Mint111111111111111111111111111111111111111",
    addressNormalized: "Mint111111111111111111111111111111111111111",
    name: "Test Token",
    symbol: "TEST",
    decimals: 6,
    metadata: { logoUrl: null },
    primaryPoolAddress: null,
    dexId: "pump-fun",
    priceUsd: 0.0001,
    marketCapUsd: null,
    liquidityUsd: 5000,
    volume24hUsd: 1200,
    change24hPct: 5,
    graduated: false,
    bondingCurve: {
      program: "pump-fun",
      progressPct: 35,
      virtualSolReserves: "30000000000",
      virtualTokenReserves: "800000000000000",
      realSolReserves: null,
      realTokenReserves: null,
      graduated: false,
      pumpSwapPoolAddress: null,
      updatedAt: Date.now(),
    },
    provider: "HAFNIR Catalog",
    updatedAt: Date.now(),
    ...overrides,
  };
}

describe("Trenches Dynamic Refresh Improvements", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.doUnmock("@/lib/services/external-discovery");
    vi.doUnmock("@/lib/services/market-catalog");
    vi.doUnmock("@/lib/market-engine");
    resetTrenchesSyncIpRateLimitForTests();
    vi.resetModules();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("POST /api/markets/sync triggers cooldown-gated sync with RPC fallback disabled", async () => {
    const syncSpy = vi.fn(async () => ({
      syncedAssets: 12,
      syncedPools: 8,
      skippedCooldown: false,
    }));
    vi.doMock("@/lib/services/external-discovery", () => ({
      syncExternalMarketsToCatalog: syncSpy,
    }));

    const prevDb = process.env.DATABASE_URL;
    process.env.DATABASE_URL = "postgres://mock";
    try {
      const { POST } = await import("@/app/api/markets/sync/route");
      const res = await POST(
        new NextRequest("http://localhost:3000/api/markets/sync?network=solana", {
          method: "POST",
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        ok: boolean;
        syncedAssets: number;
        skippedCooldown: boolean;
      };
      expect(body.ok).toBe(true);
      expect(body.syncedAssets).toBe(12);
      expect(body.skippedCooldown).toBe(false);
      expect(syncSpy).toHaveBeenCalledTimes(1);
      expect(syncSpy).toHaveBeenCalledWith("solana", {
        includeSolanaRpcFallback: false,
      });
    } finally {
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
    }
  });

  it("POST /api/markets/sync handles sync failures gracefully without throwing 500", async () => {
    vi.doMock("@/lib/services/external-discovery", () => ({
      syncExternalMarketsToCatalog: vi.fn(async () => {
        throw new Error("Upstream timeout");
      }),
    }));

    const prevDb = process.env.DATABASE_URL;
    process.env.DATABASE_URL = "postgres://mock";
    try {
      const { POST } = await import("@/app/api/markets/sync/route");
      const res = await POST(
        new NextRequest("http://localhost:3000/api/markets/sync?network=solana", {
          method: "POST",
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean; syncedAssets: number };
      expect(body.ok).toBe(false);
      expect(body.syncedAssets).toBe(0);
    } finally {
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
    }
  });

  it("concurrent syncExternalMarketsToCatalog calls execute at most one sync and never invoke discoverRecentPumpFunMints when RPC fallback is disabled", async () => {
    const sharedDb = createSharedPostgresRateLimitMock();
    const discoverTokensSpy = vi.fn(async () => ({
      status: "live" as const,
      data: [],
      providerName: "CoinGecko Onchain",
      unavailableReason: null,
      cached: false,
      fetchedAt: Date.now(),
    }));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    vi.doMock("@/lib/market-engine", async () => {
      const actual = await vi.importActual<typeof import("@/lib/market-engine")>(
        "@/lib/market-engine",
      );
      return {
        ...actual,
        marketDataEngine: {
          discoverTokens: discoverTokensSpy,
          getMarketSnapshot: vi.fn(async () => ({
            status: "unavailable",
            data: null,
            providerName: "Mock",
            unavailableReason: "Mock",
            cached: false,
            fetchedAt: Date.now(),
          })),
        },
      };
    });

    vi.doMock("@/lib/services/market-catalog", async () => {
      const actual = await vi.importActual<
        typeof import("@/lib/services/market-catalog")
      >("@/lib/services/market-catalog");
      return {
        ...actual,
        listCatalogAssets: vi.fn(async () => ({ items: [], total: 0 })),
      };
    });

    const { syncExternalMarketsToCatalog } = await import(
      "@/lib/services/external-discovery"
    );

    const results = await Promise.all([
      syncExternalMarketsToCatalog("solana", {
        includeSolanaRpcFallback: false,
        dbOverride: sharedDb,
        nowMs: 1_750_000_000_000,
      }),
      syncExternalMarketsToCatalog("solana", {
        includeSolanaRpcFallback: false,
        dbOverride: sharedDb,
        nowMs: 1_750_000_000_100,
      }),
      syncExternalMarketsToCatalog("solana", {
        includeSolanaRpcFallback: false,
        dbOverride: sharedDb,
        nowMs: 1_750_000_000_200,
      }),
    ]);

    expect(results.filter((r) => !r.skippedCooldown)).toHaveLength(1);
    expect(results.filter((r) => r.skippedCooldown)).toHaveLength(2);
    expect(discoverTokensSpy).toHaveBeenCalledTimes(1);
    expect(discoverTokensSpy).toHaveBeenCalledWith({
      network: "solana",
      limit: 40,
    });
    // No RPC fallback calls (no getSignaturesForAddress / Solana RPC fetch)
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("TrenchesSection keeps 20s polling read-only (sync=false) while triggering 60s background sync", async () => {
    vi.useFakeTimers();

    vi.doMock("@solana/wallet-adapter-react", () => ({
      useConnection: () => ({ connection: {} }),
      useWallet: () => ({ publicKey: null, connected: false }),
    }));

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/markets/sync")) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            syncedAssets: 0,
            syncedPools: 0,
            skippedCooldown: true,
          }),
        };
      }
      if (url.startsWith("/api/markets/discover")) {
        return {
          ok: true,
          json: async () => ({
            spotAssets: [],
            providerStatus: { solana: { status: "live", reason: null } },
            fetchedAt: Date.now(),
          }),
        };
      }
      if (url.startsWith("/api/markets/catalog")) {
        return {
          ok: true,
          json: async () => ({
            page: 1,
            limit: 24,
            total: 0,
            items: [],
            records: [],
          }),
        };
      }
      return { ok: true, json: async () => ({}), method: init?.method };
    });
    vi.stubGlobal("fetch", fetchMock);

    const { TrenchesSection } = await import(
      "@/features/markets/components/TrenchesSection"
    );

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      React.createElement(
        QueryClientProvider,
        { client: qc },
        React.createElement(TrenchesSection, {
          isAuthenticated: false,
          watchlistByCanonical: new Map(),
          onSelectInstrument: vi.fn(),
          onToggleWatchlist: vi.fn(),
        }),
      ),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    const syncCallsAtMount = fetchMock.mock.calls.filter((c) =>
      String(c[0]).startsWith("/api/markets/sync"),
    );
    expect(syncCallsAtMount).toHaveLength(1);
    expect((syncCallsAtMount[0]?.[1] as RequestInit | undefined)?.method).toBe(
      "POST",
    );

    // Advance 20s: ordinary polling runs with sync=false, NO extra sync call
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });

    const discoverCalls = fetchMock.mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.startsWith("/api/markets/discover"));
    const catalogCalls = fetchMock.mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.startsWith("/api/markets/catalog"));
    const syncCallsAt20s = fetchMock.mock.calls.filter((c) =>
      String(c[0]).startsWith("/api/markets/sync"),
    );

    expect(discoverCalls.length).toBeGreaterThanOrEqual(2);
    expect(catalogCalls.length).toBeGreaterThanOrEqual(2);
    for (const u of [...discoverCalls, ...catalogCalls]) {
      expect(u).toContain("sync=false");
    }
    expect(syncCallsAt20s).toHaveLength(1);

    // Advance another 40s (total 60s): next background sync triggers
    await act(async () => {
      await vi.advanceTimersByTimeAsync(40_000);
    });
    const syncCallsAt60s = fetchMock.mock.calls.filter((c) =>
      String(c[0]).startsWith("/api/markets/sync"),
    );
    expect(syncCallsAt60s).toHaveLength(2);
  });

  it("unifies CoinGecko discoverTokens cache keys between /api/markets/discover and syncExternalMarketsToCatalog (no duplicate /trending_pools request)", async () => {
    const adapter = new CoinGeckoOnchainAdapter();
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: [
            {
              id: "solana_Pool1",
              type: "pool",
              attributes: {
                address: "Pool111111111111111111111111111111111111111",
                name: "GRAD / SOL",
                base_token_price_usd: "0.42",
                reserve_in_usd: "120000",
                volume_usd: { h24: "45000" },
                market_cap_usd: null,
                fdv_usd: "8000000",
              },
              relationships: {
                base_token: { data: { id: "solana_MintGrad1" } },
                quote_token: { data: { id: "solana_So111" } },
                dex: { data: { id: "raydium" } },
              },
            },
          ],
          included: [
            {
              id: "solana_MintGrad1",
              type: "token",
              attributes: {
                address: "MintGrad11111111111111111111111111111111111",
                symbol: "GRAD",
                name: "Graduated Token",
                decimals: 6,
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const engine = new MarketDataEngine({
      cache: new MarketEngineCache(),
      tokenDiscoveryProviders: [adapter],
    });

    // Simulate concurrent /api/markets/discover (limit: 40) and syncExternalMarketsToCatalog (limit: 40)
    const [r1, r2] = await Promise.all([
      engine.discoverTokens({ network: "solana", limit: 40 }),
      engine.discoverTokens({ network: "solana", limit: 40 }),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain(
      "/trending_pools",
    );
    expect(r1.status).toBe("live");
    expect(r2.status).toBe("live");
    // Graduated token preserves null marketCapUsd without substituting fdv_usd
    expect(r1.data?.[0]?.marketCapUsd).toBeNull();
  });

  it("selectPumpFunCurveBatch prioritizes never-enriched and most-stale assets, rotates fairly across >24 assets, and never starves new or older Bonding tokens", () => {
    const nowMs = 1_750_000_000_000;

    // 40 already-enriched Bonding tokens with staggered update times
    const pool: PumpFunCurveCandidate[] = Array.from({ length: 40 }, (_, i) => ({
      address: `BondMint${String(i).padStart(2, "0")}11111111111111111111111111111111`,
      firstDiscoveredAt: new Date(nowMs - (40 - i) * 60_000),
      lastMarketDataUpdatedAt: new Date(nowMs - (40 - i) * 10_000),
      volume24hUsd: i === 39 ? 50_000 : 100,
    }));

    // Cycle 1: 24 stalest assets are selected (including oldest Bonding tokens)
    const batch1 = selectPumpFunCurveBatch(pool, { maxBatchSize: 24, nowMs });
    expect(batch1).toHaveLength(24);
    expect(batch1[0]!.address).toContain("BondMint00");

    // Mark batch1 as updated at nowMs
    const updatedSet1 = new Set(batch1.map((b) => b.address));
    const poolAfter1 = pool.map((c) =>
      updatedSet1.has(c.address) ? { ...c, lastMarketDataUpdatedAt: new Date(nowMs) } : c,
    );

    // Cycle 2 (60s later): the remaining 16 assets MUST all be selected in batch2
    const cycle2Now = nowMs + 60_000;
    const batch2 = selectPumpFunCurveBatch(poolAfter1, {
      maxBatchSize: 24,
      nowMs: cycle2Now,
    });
    expect(batch2).toHaveLength(24);

    const seenAcrossTwoCycles = new Set([
      ...batch1.map((b) => b.address),
      ...batch2.map((b) => b.address),
    ]);
    expect(seenAcrossTwoCycles.size).toBe(40);

    // Newly discovered token arrives (lastMarketDataUpdatedAt: null) -> prioritized immediately
    const brandNew: PumpFunCurveCandidate = {
      address: "FreshNewMint111111111111111111111111111111111",
      firstDiscoveredAt: new Date(cycle2Now - 5_000),
      lastMarketDataUpdatedAt: null,
      volume24hUsd: null,
    };
    const batchWithNew = selectPumpFunCurveBatch([...poolAfter1, brandNew], {
      maxBatchSize: 24,
      nowMs: cycle2Now,
    });
    expect(batchWithNew[0]!.address).toBe(brandNew.address);
    expect(batchWithNew).toHaveLength(24);
  });

  it("preserves existing SNIPE/DUMP and New/Bonding/Graduated lifecycle classification", () => {
    const newAsset = makeSpotAsset({
      symbol: "NEWB",
      graduated: false,
      bondingCurve: {
        program: "pump-fun",
        progressPct: 4,
        virtualSolReserves: "30000000000",
        virtualTokenReserves: "900000000000000",
        realSolReserves: null,
        realTokenReserves: null,
        graduated: false,
        pumpSwapPoolAddress: null,
        updatedAt: Date.now(),
      },
    });
    const bondingAsset = makeSpotAsset({
      canonicalId: "spot:solana:BondMint11111111111111111111111111111111111",
      address: "BondMint11111111111111111111111111111111111",
      symbol: "BOND",
      graduated: false,
      bondingCurve: {
        program: "pump-fun",
        progressPct: 68,
        virtualSolReserves: "60000000000",
        virtualTokenReserves: "400000000000000",
        realSolReserves: null,
        realTokenReserves: null,
        graduated: false,
        pumpSwapPoolAddress: null,
        updatedAt: Date.now(),
      },
    });
    const graduatedAsset = makeSpotAsset({
      canonicalId: "spot:solana:GradMint11111111111111111111111111111111111",
      address: "GradMint11111111111111111111111111111111111",
      symbol: "GRAD",
      dexId: "pumpswap",
      liquidityUsd: 1000,
      graduated: true,
      primaryPoolAddress: "PoolGrad11111111111111111111111111111111111",
      bondingCurve: null,
    });
    const postGraduatedAsset = makeSpotAsset({
      canonicalId: "spot:solana:PostMint11111111111111111111111111111111111",
      address: "PostMint11111111111111111111111111111111111",
      symbol: "POST",
      dexId: "raydium",
      liquidityUsd: 100_000,
      graduated: true,
      primaryPoolAddress: "PoolPost11111111111111111111111111111111111",
      bondingCurve: null,
    });

    expect(getTrenchesLifecycleInfo(newAsset).stage).toBe("new");
    expect(getTrenchesLifecycleInfo(graduatedAsset).stage).toBe("graduated");
    expect(getTrenchesLifecycleInfo(postGraduatedAsset).stage).toBe(
      "post_graduated",
    );
    expect(getMobileTrenchesCategory(newAsset)).toBe("new");
    expect(getMobileTrenchesCategory(bondingAsset)).toBe("bonding");
    expect(getMobileTrenchesCategory(postGraduatedAsset)).toBe("graduated");

    const buckets = partitionTrenchesStageBuckets({
      discoverAssets: [graduatedAsset, postGraduatedAsset],
      catalogNewAssets: [newAsset],
    });
    expect(buckets.new).toHaveLength(1);
    expect(buckets.graduated).toHaveLength(1);
    expect(buckets.post_graduated).toHaveLength(1);

    const buyAction = resolveContextualTradeAction({
      connected: true,
      balancesLoading: false,
      solBalance: 2,
      tokenBalance: 0,
      buyAmountSol: 0.5,
      requiredFeeSol: 0.002,
      executionSupported: true,
      unsupportedReason: undefined,
    });
    const sellAction = resolveContextualTradeAction({
      connected: true,
      balancesLoading: false,
      solBalance: 2,
      tokenBalance: 100,
      buyAmountSol: 0.5,
      requiredFeeSol: 0.002,
      executionSupported: true,
      unsupportedReason: undefined,
    });
    expect(buyAction.label).toBe("SNIPE");
    expect(sellAction.label).toBe("DUMP");
  });

  it("POST /api/markets/sync rejects robinhood and unsupported networks with 400 and enforces 3/min per-IP 429 before PostgreSQL cooldown writes", async () => {
    const syncSpy = vi.fn(async () => ({
      syncedAssets: 4,
      syncedPools: 2,
      skippedCooldown: false,
    }));
    vi.doMock("@/lib/services/external-discovery", () => ({
      syncExternalMarketsToCatalog: syncSpy,
    }));

    const prevDb = process.env.DATABASE_URL;
    process.env.DATABASE_URL = "postgres://mock";
    try {
      const { POST } = await import("@/app/api/markets/sync/route");

      // 1. Reject robinhood and invalid networks with 400 without touching sync
      const rhRes = await POST(
        new NextRequest(
          "http://localhost:3000/api/markets/sync?network=robinhood",
          { method: "POST" },
        ),
      );
      expect(rhRes.status).toBe(400);

      const badRes = await POST(
        new NextRequest(
          "http://localhost:3000/api/markets/sync?network=ethereum",
          { method: "POST" },
        ),
      );
      expect(badRes.status).toBe(400);
      expect(syncSpy).not.toHaveBeenCalled();

      // 2. Trusted IP extraction ignores spoofed leftmost X-Forwarded-For
      const spoofedReq = new NextRequest(
        "http://localhost:3000/api/markets/sync?network=solana",
        {
          method: "POST",
          headers: {
            "x-forwarded-for": "1.1.1.1, 203.0.113.42",
            "x-vercel-forwarded-for": "203.0.113.42",
          },
        },
      );
      expect(getTrustedClientIp(spoofedReq)).toBe("203.0.113.42");

      // 3. First 3 requests from same IP succeed; 4th returns 429 BEFORE calling syncExternalMarketsToCatalog
      for (let i = 0; i < 3; i += 1) {
        const okRes = await POST(
          new NextRequest(
            "http://localhost:3000/api/markets/sync?network=solana",
            {
              method: "POST",
              headers: {
                "x-forwarded-for": `${i + 10}.0.0.1, 203.0.113.42`,
              },
            },
          ),
        );
        expect(okRes.status).toBe(200);
      }
      expect(syncSpy).toHaveBeenCalledTimes(3);

      const blockedRes = await POST(
        new NextRequest(
          "http://localhost:3000/api/markets/sync?network=solana",
          {
            method: "POST",
            headers: {
              "x-forwarded-for": "99.99.99.99, 203.0.113.42",
            },
          },
        ),
      );
      expect(blockedRes.status).toBe(429);
      expect(blockedRes.headers.get("Retry-After")).toBeTruthy();
      expect(syncSpy).toHaveBeenCalledTimes(3);
    } finally {
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
    }
  });

  it("100-token 15-cycle fairness simulation: new tokens, active/inactive Bonding tokens, missing accounts with backoff, and RPC failure recovery", () => {
    const now0 = 1_750_000_000_000;

    type SimToken = PumpFunCurveCandidate & {
      kind: "fresh" | "missing" | "active" | "inactive";
      missing?: boolean;
    };

    const initial: SimToken[] = [];
    for (let i = 0; i < 5; i += 1) {
      initial.push({
        address: `Fresh${String(i).padStart(2, "0")}11111111111111111111111111111111111`,
        firstDiscoveredAt: new Date(now0 - i * 30_000),
        lastMarketDataUpdatedAt: null,
        lastCurveAttemptAt: null,
        curveFailureCount: 0,
        volume24hUsd: null,
        kind: "fresh",
      });
    }
    for (let i = 0; i < 10; i += 1) {
      initial.push({
        address: `Miss${String(i).padStart(2, "0")}111111111111111111111111111111111111`,
        firstDiscoveredAt: new Date(now0 - (20 + i) * 60_000),
        lastMarketDataUpdatedAt: null,
        lastCurveAttemptAt: null,
        curveFailureCount: 0,
        volume24hUsd: 0,
        kind: "missing",
        missing: true,
      });
    }
    for (let i = 0; i < 40; i += 1) {
      initial.push({
        address: `Active${String(i).padStart(2, "0")}1111111111111111111111111111111111`,
        firstDiscoveredAt: new Date(now0 - (60 + i) * 60_000),
        lastMarketDataUpdatedAt: new Date(now0 - (10 + i) * 60_000),
        lastCurveAttemptAt: new Date(now0 - (10 + i) * 60_000),
        curveFailureCount: 0,
        volume24hUsd: 50_000,
        kind: "active",
      });
    }
    for (let i = 0; i < 45; i += 1) {
      initial.push({
        address: `Inact${String(i).padStart(2, "0")}11111111111111111111111111111111111`,
        firstDiscoveredAt: new Date(now0 - (100 + i) * 60_000),
        lastMarketDataUpdatedAt: new Date(now0 - (10 + i) * 60_000),
        lastCurveAttemptAt: new Date(now0 - (10 + i) * 60_000),
        curveFailureCount: 0,
        volume24hUsd: 0,
        kind: "inactive",
      });
    }

    let state = initial.map((t) => ({ ...t }));
    const hits = new Map<string, number>();

    for (let cycle = 0; cycle < 15; cycle += 1) {
      const tNow = now0 + cycle * 60_000;
      const batch = selectPumpFunCurveBatch(state, {
        maxBatchSize: 24,
        nowMs: tNow,
      });
      expect(batch.length).toBeLessThanOrEqual(24);
      expect(batch.length).toBe(24);

      if (cycle === 0) {
        // All 5 fresh tokens prioritized in Cycle 1
        for (let i = 0; i < 5; i += 1) {
          expect(batch[i]!.kind).toBe("fresh");
        }
      }

      // Simulate transient RPC failure on cycle 4 (no updates, no failure-count penalty)
      if (cycle === 4) {
        continue;
      }

      const batchAddrs = new Set(batch.map((b) => b.address));
      for (const b of batch) {
        hits.set(b.address, (hits.get(b.address) ?? 0) + 1);
      }

      state = state.map((s) => {
        if (!batchAddrs.has(s.address)) return s;
        if (s.missing) {
          return {
            ...s,
            lastCurveAttemptAt: new Date(tNow),
            curveFailureCount: (s.curveFailureCount ?? 0) + 1,
          };
        }
        return {
          ...s,
          lastMarketDataUpdatedAt: new Date(tNow),
          lastCurveAttemptAt: new Date(tNow),
          curveFailureCount: 0,
        };
      });
    }

    // All 5 fresh, 40 active, and 45 inactive eligible tokens received multiple updates
    for (const t of state.filter((s) => !s.missing)) {
      expect(hits.get(t.address) ?? 0).toBeGreaterThanOrEqual(2);
    }

    // All 10 missing accounts were tried fairly (none permanently starved behind top 6)
    // and none monopolized slots due to exponential backoff
    for (const m of state.filter((s) => s.missing)) {
      const count = hits.get(m.address) ?? 0;
      expect(count).toBeGreaterThanOrEqual(1);
      expect(count).toBeLessThanOrEqual(4);
      expect(m.lastMarketDataUpdatedAt).toBeNull();
    }
    expect(computePumpFunCurveBackoffMs(1)).toBe(2 * 60_000);
    expect(computePumpFunCurveBackoffMs(6)).toBe(60 * 60_000);

    // >120 old unenriched candidates alongside enriched candidates never exclude enriched tokens
    const over120OldNull: PumpFunCurveCandidate[] = Array.from(
      { length: 130 },
      (_, i) => ({
        address: `OldNull${String(i).padStart(3, "0")}1111111111111111111111111111111`,
        firstDiscoveredAt: new Date(now0 - (30 + i) * 60_000),
        lastMarketDataUpdatedAt: null,
        lastCurveAttemptAt: null,
        curveFailureCount: 0,
      }),
    );
    const enrichedSubset = state.filter((s) => s.kind === "inactive").slice(0, 20);
    const mixedBatch = selectPumpFunCurveBatch(
      [...over120OldNull, ...enrichedSubset],
      { maxBatchSize: 24, nowMs: now0 + 16 * 60_000 },
    );
    expect(mixedBatch).toHaveLength(24);
    expect(
      mixedBatch.filter((b) => b.lastMarketDataUpdatedAt !== null).length,
    ).toBeGreaterThanOrEqual(18);
  });
});
