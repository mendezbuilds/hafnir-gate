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
  const rows = new Map<string, { key?: string; count: number; last_request: number }>();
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

      if (text.includes("RETURNING \"key\"")) {
        const id = String(params[0]);
        const ownerKey = String(params[1]);
        const expiresAt = Number(params[2]);
        const nowMs = Number(params[5]);
        const existing = rows.get(id);
        if (!existing || existing.last_request <= nowMs) {
          rows.set(id, { key: ownerKey, count: 1, last_request: expiresAt });
          return { rows: [{ key: ownerKey }] };
        }
        return { rows: [] };
      }

      if (text.includes("UPDATE \"rate_limit\"") && text.includes("AND \"key\" =")) {
        const id = String(params[0]);
        const ownerKey = String(params[1]);
        const existing = rows.get(id);
        if (existing && existing.key === ownerKey) {
          rows.set(id, { ...existing, last_request: 0, count: 0 });
        }
        return { rows: [] };
      }

      if (text.includes("markets_sync_last_ok")) {
        const id = String(params[0]);
        const atMs = Number(params[1]);
        const existing = rows.get(id);
        rows.set(id, {
          key: "markets_sync_last_ok",
          count: 1,
          last_request: Math.max(existing?.last_request ?? 0, atMs),
        });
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
      expect(res.status).toBe(502);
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
    expect(discoverTokensSpy).toHaveBeenCalledTimes(2);
    expect(discoverTokensSpy).toHaveBeenCalledWith({
      network: "solana",
      limit: 40,
    });
    expect(discoverTokensSpy).toHaveBeenCalledWith({
      network: "solana",
      limit: 40,
      mode: "new",
    });
    // No RPC fallback calls (no getSignaturesForAddress / Solana RPC fetch)
    const rpcPostCalls = fetchMock.mock.calls.filter(
      (call) =>
        String(call[0]).includes("solana.com") ||
        (typeof call[1] === "object" &&
          call[1] !== null &&
          "method" in call[1] &&
          call[1].method === "POST"),
    );
    expect(rpcPostCalls).toHaveLength(0);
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

    // Advance 60s: ordinary polling runs with sync=false, NO extra sync call
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    const discoverCalls = fetchMock.mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.startsWith("/api/markets/discover"));
    const catalogCalls = fetchMock.mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.startsWith("/api/markets/catalog"));
    const syncCallsAt60s = fetchMock.mock.calls.filter((c) =>
      String(c[0]).startsWith("/api/markets/sync"),
    );

    expect(discoverCalls.length).toBeGreaterThanOrEqual(2);
    expect(catalogCalls.length).toBeGreaterThanOrEqual(2);
    for (const u of [...discoverCalls, ...catalogCalls]) {
      expect(u).toContain("sync=false");
    }
    expect(syncCallsAt60s).toHaveLength(1);

    // Advance another 4m (total 5m = TRENCHES_SYNC_INTERVAL_MS): next background sync triggers
    await act(async () => {
      await vi.advanceTimersByTimeAsync(240_000);
    });
    const syncCallsAt5m = fetchMock.mock.calls.filter((c) =>
      String(c[0]).startsWith("/api/markets/sync"),
    );
    expect(syncCallsAt5m).toHaveLength(2);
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

    expect(getTrenchesLifecycleInfo(newAsset).stage).toBe("bonding");
    expect(getTrenchesLifecycleInfo(graduatedAsset).stage).toBe("graduated");
    expect(getTrenchesLifecycleInfo(postGraduatedAsset).stage).toBe(
      "graduated",
    );
    expect(getMobileTrenchesCategory(newAsset)).toBe("bonding");
    expect(getMobileTrenchesCategory(bondingAsset)).toBe("bonding");
    expect(getMobileTrenchesCategory(postGraduatedAsset)).toBe("graduated");

    const buckets = partitionTrenchesStageBuckets({
      discoverAssets: [graduatedAsset, postGraduatedAsset],
      catalogNewAssets: [newAsset],
    });
    expect(buckets.new).toHaveLength(0);
    expect(buckets.bonding).toHaveLength(1);
    expect(buckets.graduated).toHaveLength(2);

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

  it("selects newly webhook-ingested tokens (priceUsd: null) immediately even behind 5,000+ older unenriched records while preserving backoff and enriched rotation", () => {
    const nowMs = 1_750_000_000_000;

    // 5,000 older unenriched records (some with stale webhook timestamps, some in backoff)
    const older5000: PumpFunCurveCandidate[] = Array.from(
      { length: 5000 },
      (_, i) => ({
        address: `Old${String(i).padStart(4, "0")}1111111111111111111111111111111111`,
        firstDiscoveredAt: new Date(nowMs - (30 + i) * 60_000),
        lastMarketDataUpdatedAt: i % 2 === 0 ? new Date(nowMs - (30 + i) * 60_000) : null,
        priceUsd: null,
        lastCurveAttemptAt: i < 20 ? new Date(nowMs - 30_000) : null,
        curveFailureCount: i < 20 ? 1 : 0, // first 20 in 2m backoff
      }),
    );

    // 30 previously enriched Bonding tokens
    const enriched30: PumpFunCurveCandidate[] = Array.from(
      { length: 30 },
      (_, i) => ({
        address: `Enr${String(i).padStart(2, "0")}111111111111111111111111111111111111`,
        firstDiscoveredAt: new Date(nowMs - (120 + i) * 60_000),
        lastMarketDataUpdatedAt: new Date(nowMs - (5 + i) * 60_000),
        priceUsd: 0.0002,
        lastCurveAttemptAt: new Date(nowMs - (5 + i) * 60_000),
        curveFailureCount: 0,
      }),
    );

    // 4 newly webhook-ingested tokens (priceUsd: null, even if lastMarketDataUpdatedAt was set)
    const freshWebhooks: PumpFunCurveCandidate[] = Array.from(
      { length: 4 },
      (_, i) => ({
        address: `USMS${String(i).padStart(2, "0")}1111111111111111111111111111111111`,
        firstDiscoveredAt: new Date(nowMs - i * 10_000),
        lastMarketDataUpdatedAt: new Date(nowMs - i * 10_000),
        priceUsd: null,
        lastCurveAttemptAt: null,
        curveFailureCount: 0,
      }),
    );

    const batch = selectPumpFunCurveBatch(
      [...older5000, ...enriched30, ...freshWebhooks],
      { maxBatchSize: 24, nowMs },
    );

    expect(batch).toHaveLength(24);
    // All 4 newly discovered tokens are at the front of the batch
    const first4 = batch.slice(0, 4).map((b) => b.address);
    for (const fw of freshWebhooks) {
      expect(first4).toContain(fw.address);
    }
    // Backed-off missing accounts are excluded
    expect(
      batch.some((b) => b.address.startsWith("Old000") && (b.curveFailureCount ?? 0) > 0),
    ).toBe(false);
    // Previously enriched tokens still receive fair slots alongside older unenriched
    const enrichedSelected = batch.filter((b) => typeof b.priceUsd === "number");
    expect(enrichedSelected.length).toBeGreaterThanOrEqual(14);
  });

  it("upsertMarketAsset does not mark lastMarketDataUpdatedAt on progress-only (null-price) updates, preserves graduated updates, and resets failure count on curve decode", async () => {
    const insertedRows: Array<Record<string, unknown>> = [];
    const updatedSets: Array<Record<string, unknown>> = [];

    const mockDb = {
      query: {
        marketAsset: {
          findFirst: vi.fn(async () => undefined),
        },
      },
      insert: vi.fn(() => ({
        values: vi.fn((vals: Record<string, unknown>) => {
          insertedRows.push(vals);
          return {
            onConflictDoNothing: vi.fn(() => ({
              returning: vi.fn(async () => [{ id: "asset_1", ...vals }]),
            })),
          };
        }),
      })),
      update: vi.fn(() => ({
        set: vi.fn((vals: Record<string, unknown>) => {
          updatedSets.push(vals);
          return {
            where: vi.fn(() => ({
              returning: vi.fn(async () => [{ id: "asset_1", ...vals }]),
            })),
          };
        }),
      })),
    };

    vi.doMock("@/lib/db", () => ({
      getDb: () => mockDb,
    }));

    const { upsertMarketAsset } = await import("@/lib/services/market-catalog");
    const observedAt = new Date("2026-12-14T14:00:00.000Z");

    // 1. Webhook / progress-only insert (price/liq/vol all null, progress=0) -> lastMarketDataUpdatedAt stays null
    await upsertMarketAsset({
      network: "solana",
      address: "HcnBGGqaDgLVN5qpjvjt7GXw7TvQVXCQsWzmkMvdpump",
      name: "USMS",
      symbol: "USMS",
      origin: "pumpfun",
      launchPlatform: "pumpfun",
      priceUsd: null,
      liquidityUsd: null,
      volume24hUsd: null,
      bondingCurveProgressPct: 0,
      graduated: false,
      observedAt,
    });
    expect(insertedRows[0]?.lastMarketDataUpdatedAt).toBeNull();

    // 2. Graduated token insert with real price/liquidity -> lastMarketDataUpdatedAt is set
    await upsertMarketAsset({
      network: "solana",
      address: "So11111111111111111111111111111111111111112",
      name: "Graduated Token",
      symbol: "GRAD",
      origin: "raydium",
      launchPlatform: "raydium",
      priceUsd: 0.42,
      marketCapUsd: null,
      liquidityUsd: 100_000,
      volume24hUsd: 50_000,
      graduated: true,
      observedAt,
    });
    expect(insertedRows[1]?.lastMarketDataUpdatedAt).toEqual(observedAt);
    expect(insertedRows[1]?.marketCapUsd).toBeNull();

    // 3. Successful curve decode persists priceUsd and resets curveFailureCount to 0
    await upsertMarketAsset({
      network: "solana",
      address: "HcnBGGqaDgLVN5qpjvjt7GXw7TvQVXCQsWzmkMvdpump",
      name: "USMS",
      symbol: "USMS",
      origin: "pumpfun",
      launchPlatform: "pumpfun",
      priceUsd: 0.0000005,
      bondingCurveProgressPct: 3.04,
      graduated: false,
      observedAt,
      lastCurveAttemptAt: observedAt,
      curveFailureCount: 0,
    });
    expect(insertedRows[2]?.priceUsd).toBe(0.0000005);
    expect(insertedRows[2]?.lastMarketDataUpdatedAt).toEqual(observedAt);
    expect(insertedRows[2]?.curveFailureCount).toBe(0);
  });

  it("TrenchesSection does not render obsolete Curve · View Only or Bonding Curve · View Only labels", async () => {
    vi.doMock("@solana/wallet-adapter-react", () => ({
      useConnection: () => ({ connection: {} }),
      useWallet: () => ({ publicKey: null, connected: false }),
    }));

    const newLaunch = makeSpotAsset({
      symbol: "USMS",
      name: "USMS",
      priceUsd: 0.000001,
      graduated: false,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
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
              total: 1,
              items: [newLaunch],
              records: [
                {
                  canonicalId: newLaunch.canonicalId,
                  firstDiscoveredAt: new Date().toISOString(),
                },
              ],
            }),
          };
        }
        return { ok: true, json: async () => ({ ok: true, skippedCooldown: true }) };
      }),
    );

    const { TrenchesSection } = await import(
      "@/features/markets/components/TrenchesSection"
    );
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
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
      await Promise.resolve();
    });

    expect(container.textContent).not.toContain("Curve · View Only");
    expect(container.textContent).not.toContain("Bonding Curve · View Only");
  });

  it("listPumpFunCurveEnrichmentCandidates compiles and executes separate Drizzle SQL queries for unenriched and enriched slices", async () => {
    const { drizzle } = await import("drizzle-orm/neon-http");
    const schema = await import("@/lib/db/schema");

    const capturedQueries: Array<{ sql: string; params: unknown[] }> = [];
    const makeSnakeRow = (idx: number, isEnriched: boolean): Record<string, unknown> => ({
      id: `id_${isEnriched ? "enr" : "un"}_${idx}`,
      network: "solana",
      address: `${isEnriched ? "Enr" : "Un"}${String(idx).padStart(2, "0")}11111111111111111111111111111111111111`,
      address_normalized: `${isEnriched ? "Enr" : "Un"}${String(idx).padStart(2, "0")}11111111111111111111111111111111111111`,
      canonical_id: `spot:solana:${isEnriched ? "Enr" : "Un"}${idx}`,
      name: `Token ${idx}`,
      symbol: `TK${idx}`,
      decimals: 6,
      logo_url: null,
      metadata_uri: null,
      origin: "pumpfun",
      launch_platform: "pumpfun",
      mint_authority: null,
      freeze_authority: null,
      verification_status: "discovered",
      risk_status: "unassessed",
      tradability_status: "unverified",
      price_usd: isEnriched ? 0.0001 : null,
      market_cap_usd: null,
      liquidity_usd: null,
      volume_24h_usd: null,
      change_24h_pct: null,
      bonding_curve_progress_pct: isEnriched ? 10 : 0,
      graduated: false,
      primary_pool_address: null,
      provider_source: "Verified Webhook",
      token_created_at: null,
      first_discovered_at: "2026-12-14T14:00:00.000Z",
      last_metadata_updated_at: null,
      last_market_data_updated_at: isEnriched
        ? "2026-12-14T13:50:00.000Z"
        : null,
      last_curve_attempt_at: null,
      curve_failure_count: 0,
      is_active: true,
      created_at: "2026-12-14T14:00:00.000Z",
      updated_at: "2026-12-14T14:00:00.000Z",
    });

    const executeMockQuery = async (queryText: string, params: unknown[] = []) => {
      capturedQueries.push({ sql: queryText, params });
      const isUnenrichedQuery = queryText.toLowerCase().includes("is null");
      const selectMatch = queryText.match(/^select\s+(.+?)\s+from\s+/i);
      const cols = (selectMatch?.[1] ?? "")
        .split(",")
        .map((c) => c.trim().replace(/^"|"$/g, ""));
      const rows = Array.from({ length: 60 }, (_, i) => {
        const record = makeSnakeRow(i, !isUnenrichedQuery);
        return cols.map((c) => record[c]);
      });
      return { rows, rowCount: rows.length, fields: [] };
    };

    const mockClient = Object.assign(executeMockQuery, {
      query: executeMockQuery,
    });

    const realDrizzleDb = drizzle(
      mockClient as unknown as ReturnType<
        typeof import("@neondatabase/serverless").neon
      >,
      { schema },
    );

    vi.doMock("@/lib/db", () => ({
      getDb: () => realDrizzleDb,
    }));

    const { listPumpFunCurveEnrichmentCandidates } = await import(
      "@/lib/services/market-catalog"
    );

    const result = await listPumpFunCurveEnrichmentCandidates();

    expect(capturedQueries).toHaveLength(2);

    const unenrichedQuery = capturedQueries.find((q) =>
      q.sql.toLowerCase().includes("is null"),
    )!;
    const enrichedQuery = capturedQueries.find((q) =>
      q.sql.toLowerCase().includes("is not null"),
    )!;
    expect(unenrichedQuery).toBeDefined();
    expect(enrichedQuery).toBeDefined();

    // 1. Verify unenriched Drizzle SQL predicates, ordering, and LIMIT 60
    const unSql = unenrichedQuery.sql.toLowerCase();
    expect(unSql).toContain('"price_usd" is null or');
    expect(unSql).toContain('"last_market_data_updated_at" is null');
    expect(unSql).toContain(
      'order by "market_asset"."last_curve_attempt_at" asc nulls first, "market_asset"."first_discovered_at" desc',
    );
    expect(unSql).toContain("limit $");
    expect(unenrichedQuery.params[unenrichedQuery.params.length - 1]).toBe(60);

    // 2. Verify enriched Drizzle SQL predicates, ordering, and LIMIT 60
    const enSql = enrichedQuery.sql.toLowerCase();
    expect(enSql).toContain('"price_usd" is not null and');
    expect(enSql).toContain('"last_market_data_updated_at" is not null');
    expect(enSql).toContain('coalesce("market_asset"."bonding_curve_progress_pct", 0) >= 50');
    expect(enSql).toContain(
      '"market_asset"."last_market_data_updated_at" asc, "market_asset"."first_discovered_at" desc',
    );
    expect(enSql).toContain("limit $");
    expect(enrichedQuery.params[enrichedQuery.params.length - 1]).toBe(60);

    // 3. Verify both 60-row slices remain separate (total 120: 60 unenriched + 60 enriched)
    expect(result).toHaveLength(120);
    expect(result.filter((r) => r.priceUsd === null)).toHaveLength(60);
    expect(result.filter((r) => r.priceUsd !== null)).toHaveLength(60);
  });

  it("selectGraduatedRefreshBatch rotates fairly across >30 graduated tokens without starving tokens outside trending top-40", async () => {
    const { selectGraduatedRefreshBatch } = await import(
      "@/lib/services/external-discovery"
    );
    const nowMs = 1_750_000_000_000;

    // 75 graduated tokens: 5 never refreshed (null), 70 with staggered lastMarketDataUpdatedAt
    const candidates = Array.from({ length: 75 }, (_, i) => ({
      address: `GradMint${String(i).padStart(36, "0")}`,
      primaryPoolAddress: `GradPool${String(i).padStart(36, "0")}`,
      launchPlatform: i % 2 === 0 ? "pumpswap" : "raydium",
      firstDiscoveredAt: nowMs - (i + 1) * 60_000,
      lastMarketDataUpdatedAt: i < 5 ? null : nowMs - (75 - i) * 60_000,
    }));

    const batch1 = selectGraduatedRefreshBatch(candidates, {
      maxBatchSize: 30,
      nowMs,
    });
    expect(batch1).toHaveLength(30);
    // First 5 must be the never-refreshed (null) tokens, followed by the 25 stalest (indices 5..29)
    expect(batch1.slice(0, 5).map((c) => c.address)).toEqual(
      candidates.slice(0, 5).map((c) => c.address),
    );
    expect(batch1.slice(5).map((c) => c.address)).toEqual(
      candidates.slice(5, 30).map((c) => c.address),
    );

    // Simulate cycle 1 completion: mark batch1 as updated at nowMs
    const updatedSet1 = new Set(batch1.map((b) => b.address));
    const afterCycle1 = candidates.map((c) =>
      updatedSet1.has(c.address) ? { ...c, lastMarketDataUpdatedAt: nowMs } : c,
    );

    const batch2 = selectGraduatedRefreshBatch(afterCycle1, {
      maxBatchSize: 30,
      nowMs: nowMs + 30_000,
    });
    expect(batch2).toHaveLength(30);
    // Next 30 stalest (indices 30..59)
    expect(batch2.map((c) => c.address)).toEqual(
      candidates.slice(30, 60).map((c) => c.address),
    );

    // Simulate cycle 2 completion: mark batch2 as updated at nowMs + 30_000
    const updatedSet2 = new Set(batch2.map((b) => b.address));
    const afterCycle2 = afterCycle1.map((c) =>
      updatedSet2.has(c.address)
        ? { ...c, lastMarketDataUpdatedAt: nowMs + 30_000 }
        : c,
    );

    const batch3 = selectGraduatedRefreshBatch(afterCycle2, {
      maxBatchSize: 30,
      nowMs: nowMs + 60_000,
    });
    expect(batch3).toHaveLength(30);
    // Remaining 15 unrefreshed-this-round (indices 60..74) MUST all be included in batch3
    const batch3Addrs = new Set(batch3.map((c) => c.address));
    for (const c of candidates.slice(60, 75)) {
      expect(batch3Addrs.has(c.address)).toBe(true);
    }
  });

  it("CoinGeckoOnchainAdapter supports new_pools discovery and pools/multi batch refresh without substituting FDV for marketCapUsd", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/networks/solana/new_pools")) {
        return {
          ok: true,
          json: async () => ({
            data: [
              {
                id: "solana_PoolNew1",
                type: "pool",
                attributes: {
                  address: "PoolNew111111111111111111111111111111111111",
                  base_token_price_usd: "0.025",
                  reserve_in_usd: "85000",
                  fdv_usd: "2500000",
                  market_cap_usd: null,
                  volume_usd: { h24: "120000" },
                  price_change_percentage: { h24: "42.5" },
                },
                relationships: {
                  base_token: { data: { id: "solana_MintNew1" } },
                  quote_token: { data: { id: "solana_So111" } },
                  dex: { data: { id: "pumpswap" } },
                },
              },
            ],
            included: [
              {
                id: "solana_MintNew1",
                type: "token",
                attributes: {
                  address: "MintNew111111111111111111111111111111111111",
                  name: "New Grad",
                  symbol: "NEWG",
                  decimals: 6,
                },
              },
              {
                id: "solana_So111",
                type: "token",
                attributes: {
                  address: "So11111111111111111111111111111111111111112",
                  symbol: "SOL",
                  name: "Wrapped SOL",
                },
              },
            ],
          }),
        };
      }
      if (url.includes("/networks/solana/pools/multi/")) {
        return {
          ok: true,
          json: async () => ({
            data: [
              {
                id: "solana_PoolBatch1",
                type: "pool",
                attributes: {
                  address: "PoolBatch1111111111111111111111111111111111",
                  base_token_price_usd: "0.031",
                  reserve_in_usd: "92000",
                  fdv_usd: "3100000",
                  market_cap_usd: null, // Must NOT fall back to fdv_usd
                  volume_usd: { h24: "155000" },
                  price_change_percentage: { h24: "-5.2" },
                },
                relationships: {
                  base_token: { data: { id: "solana_MintBatch1" } },
                  quote_token: { data: { id: "solana_So111" } },
                  dex: { data: { id: "raydium-cpmm" } },
                },
              },
            ],
            included: [
              {
                id: "solana_MintBatch1",
                type: "token",
                attributes: {
                  address: "MintBatch1111111111111111111111111111111111",
                  name: "Batch Grad",
                  symbol: "BGRAD",
                  decimals: 6,
                },
              },
              {
                id: "solana_So111",
                type: "token",
                attributes: {
                  address: "So11111111111111111111111111111111111111112",
                  symbol: "SOL",
                  name: "Wrapped SOL",
                },
              },
            ],
          }),
        };
      }
      return { ok: false, status: 404 };
    });
    vi.stubGlobal("fetch", fetchMock);

    const adapter = new CoinGeckoOnchainAdapter();
    const newPoolsRes = await adapter.discoverTokens({
      network: "solana",
      limit: 40,
      mode: "new",
    });
    expect(newPoolsRes.status).toBe("live");
    expect(newPoolsRes.data).toHaveLength(1);
    expect(newPoolsRes.data![0].symbol).toBe("NEWG");
    expect(newPoolsRes.data![0].marketCapUsd).toBeNull();

    const batchRes = await adapter.refreshPoolsBatch("solana", [
      "PoolBatch1111111111111111111111111111111111",
    ]);
    expect(batchRes.status).toBe("live");
    expect(batchRes.data).toHaveLength(1);
    expect(batchRes.data![0].priceUsd).toBe(0.031);
    expect(batchRes.data![0].marketCapUsd).toBeNull();
    expect(batchRes.data![0].volume24hUsd).toBe(155000);
    expect(batchRes.data![0].liquidityUsd).toBe(92000);
    expect(batchRes.data![0].change24hPct).toBe(-5.2);
  });

  it("refreshGraduatedMarketsBatch respects independent 30s cooldown and updates batch metrics", async () => {
    const sharedDb = createSharedPostgresRateLimitMock();
    const batchUpdateSpy = vi.fn(async () => 2);
    const listCandidatesSpy = vi.fn(async () => [
      {
        address: "MintG11111111111111111111111111111111111111",
        addressNormalized: "MintG11111111111111111111111111111111111111",
        primaryPoolAddress: "PoolG11111111111111111111111111111111111111",
        launchPlatform: "pumpswap",
        firstDiscoveredAt: new Date(1_750_000_000_000),
        lastMarketDataUpdatedAt: null,
      },
      {
        address: "MintG22222222222222222222222222222222222222",
        addressNormalized: "MintG22222222222222222222222222222222222222",
        primaryPoolAddress: "PoolG22222222222222222222222222222222222222",
        launchPlatform: "raydium",
        firstDiscoveredAt: new Date(1_750_000_000_000),
        lastMarketDataUpdatedAt: new Date(1_749_999_000_000),
      },
    ]);

    vi.doMock("@/lib/services/market-catalog", async () => {
      const actual = await vi.importActual<
        typeof import("@/lib/services/market-catalog")
      >("@/lib/services/market-catalog");
      return {
        ...actual,
        listGraduatedRefreshCandidates: listCandidatesSpy,
        batchUpdateGraduatedMarketMetrics: batchUpdateSpy,
      };
    });

    const refreshBatchSpy = vi.fn(async () => ({
      status: "live" as const,
      providerName: "GeckoTerminal (Fallback)",
      unavailableReason: null,
      cached: false,
      fetchedAt: 1_750_000_100_000,
      data: [
        makeSpotAsset({
          address: "MintG11111111111111111111111111111111111111",
          primaryPoolAddress: "PoolG11111111111111111111111111111111111111",
          dexId: "pumpswap",
          graduated: true,
          priceUsd: 0.12,
          marketCapUsd: 1_200_000,
          volume24hUsd: 80_000,
          liquidityUsd: 45_000,
          change24hPct: 14.2,
        }),
        makeSpotAsset({
          address: "MintG22222222222222222222222222222222222222",
          primaryPoolAddress: "PoolG22222222222222222222222222222222222222",
          dexId: "raydium",
          graduated: true,
          priceUsd: 0.05,
          marketCapUsd: null,
          volume24hUsd: 25_000,
          liquidityUsd: 19_000,
          change24hPct: -3.1,
        }),
      ],
    }));

    vi.doMock("@/lib/market-engine", async () => {
      const actual = await vi.importActual<
        typeof import("@/lib/market-engine")
      >("@/lib/market-engine");
      return {
        ...actual,
        coinGeckoOnchainAdapter: {
          ...actual.coinGeckoOnchainAdapter,
          refreshPoolsBatch: refreshBatchSpy,
        },
      };
    });

    const { refreshGraduatedMarketsBatch, resetDiscoverySyncCooldownForTests } =
      await import("@/lib/services/external-discovery");
    resetDiscoverySyncCooldownForTests();

    const first = await refreshGraduatedMarketsBatch({
      network: "solana",
      nowMs: 1_750_000_100_000,
      dbOverride: sharedDb,
    });
    expect(first).toBe(2);
    expect(refreshBatchSpy).toHaveBeenCalledTimes(1);
    expect(batchUpdateSpy).toHaveBeenCalledTimes(1);

    // Within 30s cooldown -> skipped without upstream call
    const second = await refreshGraduatedMarketsBatch({
      network: "solana",
      nowMs: 1_750_000_110_000,
      dbOverride: sharedDb,
    });
    expect(second).toBe(0);
    expect(refreshBatchSpy).toHaveBeenCalledTimes(1);

    // After 30s cooldown -> allowed again
    const third = await refreshGraduatedMarketsBatch({
      network: "solana",
      nowMs: 1_750_000_135_000,
      dbOverride: sharedDb,
    });
    expect(third).toBe(2);
    expect(refreshBatchSpy).toHaveBeenCalledTimes(2);
  });

  it("never fabricates bondingCurve progressPct when catalog bondingCurveProgressPct is null", async () => {
    const { mapCatalogAssetToSpotAsset } = await import(
      "@/lib/services/market-catalog"
    );
    const now = new Date("2026-12-17T08:00:00.000Z");
    const spot = mapCatalogAssetToSpotAsset({
      id: "id-null-progress",
      canonicalId: "spot:solana:MintNullProg1111111111111111111111111111111",
      network: "solana",
      address: "MintNullProg1111111111111111111111111111111",
      addressNormalized: "MintNullProg1111111111111111111111111111111",
      symbol: "NULLP",
      name: "Null Progress",
      decimals: 6,
      logoUrl: null,
      metadataUri: null,
      origin: "pumpfun",
      launchPlatform: "pumpfun",
      mintAuthority: null,
      freezeAuthority: null,
      verificationStatus: "discovered",
      tradabilityStatus: "unverified",
      riskStatus: "low",
      priceUsd: null,
      marketCapUsd: null,
      liquidityUsd: null,
      volume24hUsd: null,
      change24hPct: null,
      bondingCurveProgressPct: null,
      graduated: true,
      primaryPoolAddress: null,
      providerSource: "Solana RPC (Bonding Curve)",
      isActive: true,
      firstDiscoveredAt: now,
      tokenCreatedAt: now,
      lastMetadataUpdatedAt: now,
      lastMarketDataUpdatedAt: null,
      lastCurveAttemptAt: now,
      curveFailureCount: 0,
      createdAt: now,
      updatedAt: now,
    });

    expect(spot.bondingCurve).toBeNull();
  });
});
