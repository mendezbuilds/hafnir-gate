// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { NextRequest } from "next/server";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarketDataFreshnessBar } from "@/features/markets/components/MarketDataFreshnessBar";
import {
  estimateMonthlyCoinGeckoCalls,
  getMarketSyncCooldowns,
  recordCoinGeckoCall,
  resolveCoinGeckoConfig,
} from "@/lib/market-engine/providers/coingecko-config";
import { runWithCoinGeckoMeter } from "@/lib/services/coingecko-meter";
import {
  acquireMarketSyncLease,
  getMarketDataFreshness,
  MARKET_DATA_STALE_THRESHOLD_MS,
  recordLastSuccessfulMarketSync,
  releaseMarketSyncLease,
  resolveMarketStaleThresholdMs,
} from "@/lib/services/market-sync-state";
import type { RateLimitExecutor } from "@/lib/services/rate-limit/distributed";

const TEST_CRON_SECRET = "cron_markets_sync_secret_1234567890";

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

function createRateLimitStoreMock() {
  const rows = new Map<string, { key: string; count: number; last_request: number }>();
  const db: RateLimitExecutor = {
    execute: vi.fn(async (query: unknown) => {
      const chunks = (query as { queryChunks?: unknown[] }).queryChunks ?? [];
      const strings: string[] = [];
      const params: unknown[] = [];
      flattenSqlChunks(chunks, strings, params);
      const text = strings.join("");

      if (text.includes("INSERT INTO \"rate_limit\"") && text.includes("WHERE \"rate_limit\".\"last_request\" IS NULL")) {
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

      if (text.includes("INSERT INTO \"rate_limit\"") && text.includes("markets_sync_last_ok")) {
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

      if (text.includes("SELECT \"last_request\"")) {
        const id = String(params[0]);
        const existing = rows.get(id);
        return { rows: existing ? [{ last_request: existing.last_request }] : [] };
      }

      if (text.includes("FROM \"market_asset\"")) {
        return { rows: [{ max_ms: null }] };
      }

      return { rows: [] };
    }),
  };
  return { db, rows };
}

describe("Markets Sync Reliability, CoinGecko Paid Support & Freshness UI", () => {
  const originalCronSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    process.env.CRON_SECRET = TEST_CRON_SECRET;
  });

  afterEach(() => {
    if (originalCronSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = originalCronSecret;
  });

  it("resolves CoinGecko Demo vs Basic/Pro host and header cleanly", () => {
    const demo = resolveCoinGeckoConfig({
      NODE_ENV: "test",
      COINGECKO_API_KEY: "demo-key",
    });
    expect(demo.plan).toBe("demo");
    expect(demo.baseUrl).toBe("https://api.coingecko.com/api/v3");
    expect(demo.onchainBaseUrl).toBe("https://api.coingecko.com/api/v3/onchain");
    expect(demo.authHeaderName).toBe("x-cg-demo-api-key");

    const basic = resolveCoinGeckoConfig({
      NODE_ENV: "test",
      COINGECKO_API_KEY: "paid-key",
      COINGECKO_API_PLAN: "basic",
    });
    expect(basic.plan).toBe("pro");
    expect(basic.baseUrl).toBe("https://pro-api.coingecko.com/api/v3");
    expect(basic.onchainBaseUrl).toBe("https://pro-api.coingecko.com/api/v3/onchain");
    expect(basic.authHeaderName).toBe("x-cg-pro-api-key");

    const pro = resolveCoinGeckoConfig({
      NODE_ENV: "test",
      COINGECKO_API_KEY: "paid-key",
      COINGECKO_API_PLAN: "pro",
    });
    expect(pro.plan).toBe("pro");
    expect(pro.authHeaderName).toBe("x-cg-pro-api-key");
  });

  it("counts CoinGecko calls, GeckoTerminal fallback calls, and logs 429s in isolated AsyncLocalStorage", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const { stats } = await runWithCoinGeckoMeter(async () => {
      recordCoinGeckoCall({
        provider: "coingecko",
        endpoint: "/networks/solana/trending_pools?page=1",
        status: 429,
        ok: false,
      });
      recordCoinGeckoCall({
        provider: "geckoterminal",
        endpoint: "/networks/solana/trending_pools?page=1",
        status: 200,
        ok: true,
      });
      recordCoinGeckoCall({
        provider: "coingecko",
        endpoint: "/networks/solana/pools/multi/Addr1,Addr2",
        status: 200,
        ok: true,
      });
    });

    expect(stats.coingeckoCalls).toBe(2);
    expect(stats.geckoTerminalCalls).toBe(1);
    expect(stats.rateLimit429Count).toBe(1);
    expect(stats.failedCalls).toBe(1);
    expect(stats.byEndpoint["coingecko:/networks/solana/pools/multi/:batch"]).toBe(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(String(warnSpy.mock.calls[0]?.[0])).toContain("coingecko_rate_limited");
  });

  it("keeps estimated monthly CoinGecko calls under 10,000 on Demo and under 100,000 on paid plans", () => {
    const demoBudget = estimateMonthlyCoinGeckoCalls({ plan: "demo" });
    expect(demoBudget.budgetLimit).toBe(10_000);
    expect(demoBudget.withinBudget).toBe(true);
    expect(demoBudget.totalEstimatedMonthlyCalls).toBeLessThan(10_000);

    const proBudget = estimateMonthlyCoinGeckoCalls({ plan: "pro" });
    expect(proBudget.budgetLimit).toBe(100_000);
    expect(proBudget.withinBudget).toBe(true);
    expect(proBudget.totalEstimatedMonthlyCalls).toBeLessThan(100_000);

    const demoCooldowns = getMarketSyncCooldowns({
      NODE_ENV: "test",
      COINGECKO_API_PLAN: "demo",
    });
    expect(demoCooldowns.syncCooldownMs).toBe(55 * 60_000);
    expect(demoCooldowns.multiDexDiscoveryCooldownMs).toBe(3 * 60 * 60_000);

    const proCooldowns = getMarketSyncCooldowns({
      NODE_ENV: "test",
      COINGECKO_API_PLAN: "basic",
    });
    expect(proCooldowns.syncCooldownMs).toBe(4 * 60_000);
    expect(proCooldowns.multiDexDiscoveryCooldownMs).toBe(30 * 60_000);
  });

  it("defaults stale threshold to 90 minutes and honors MARKET_STALE_THRESHOLD_MINUTES", () => {
    expect(resolveMarketStaleThresholdMs({ NODE_ENV: "test" })).toBe(90 * 60_000);
    expect(
      resolveMarketStaleThresholdMs({
        NODE_ENV: "test",
        MARKET_STALE_THRESHOLD_MINUTES: "120",
      }),
    ).toBe(120 * 60_000);
    expect(
      resolveMarketStaleThresholdMs({
        NODE_ENV: "test",
        MARKET_STALE_THRESHOLD_MINUTES: "0",
      }),
    ).toBe(90 * 60_000);
  });

  it("prevents overlapping sync leases and releases only for the owner", async () => {
    const { db } = createRateLimitStoreMock();
    const nowMs = 1_798_000_000_000;

    const first = await acquireMarketSyncLease("solana", {
      nowMs,
      leaseDurationMs: 60_000,
      dbOverride: db,
    });
    expect(first.acquired).toBe(true);

    const overlap = await acquireMarketSyncLease("solana", {
      nowMs: nowMs + 10_000,
      leaseDurationMs: 60_000,
      dbOverride: db,
    });
    expect(overlap.acquired).toBe(false);

    // Wrong owner cannot release
    await releaseMarketSyncLease("solana", "markets_sync_lease:wrong", {
      dbOverride: db,
    });
    const stillLocked = await acquireMarketSyncLease("solana", {
      nowMs: nowMs + 20_000,
      leaseDurationMs: 60_000,
      dbOverride: db,
    });
    expect(stillLocked.acquired).toBe(false);

    // Real owner releases
    await releaseMarketSyncLease("solana", first.ownerKey, { dbOverride: db });
    const reacquired = await acquireMarketSyncLease("solana", {
      nowMs: nowMs + 25_000,
      leaseDurationMs: 60_000,
      dbOverride: db,
    });
    expect(reacquired.acquired).toBe(true);
  });

  it("tracks canonical last updated marker and defaults stale warning to >90m", async () => {
    const { db } = createRateLimitStoreMock();
    const baseMs = 1_798_000_000_000;
    await recordLastSuccessfulMarketSync("solana", baseMs, { dbOverride: db });

    const fresh = await getMarketDataFreshness("solana", {
      nowMs: baseMs + 30 * 60_000,
      dbOverride: db,
    });
    expect(fresh.lastUpdatedAtMs).toBe(baseMs);
    expect(fresh.isStale).toBe(false);
    expect(fresh.staleThresholdMs).toBe(90 * 60_000);
    expect(fresh.source).toBe("sync_ok");

    const stale = await getMarketDataFreshness("solana", {
      nowMs: baseMs + MARKET_DATA_STALE_THRESHOLD_MS + 1_000,
      dbOverride: db,
    });
    expect(stale.isStale).toBe(true);
  });

  it("does NOT advance lastSuccessfulSyncAt when sync fails or is partial", async () => {
    const { db, rows } = createRateLimitStoreMock();
    const sharedMock = {
      execute: db.execute,
    };

    vi.doMock("@/lib/services/market-sync-state", async () => {
      const actual = await vi.importActual<
        typeof import("@/lib/services/market-sync-state")
      >("@/lib/services/market-sync-state");
      return {
        ...actual,
      };
    });

    vi.doMock("@/lib/market-engine", async () => {
      const actual = await vi.importActual<typeof import("@/lib/market-engine")>(
        "@/lib/market-engine",
      );
      return {
        ...actual,
        marketDataEngine: {
          discoverTokens: vi.fn(async (q: { mode?: string }) => {
            if (q.mode === "new") {
              return {
                status: "unavailable",
                data: null,
                providerName: "CoinGecko Onchain",
                unavailableReason: "HTTP 429",
                cached: false,
                fetchedAt: Date.now(),
              };
            }
            return {
              status: "live",
              data: [],
              providerName: "CoinGecko Onchain",
              unavailableReason: null,
              cached: false,
              fetchedAt: Date.now(),
            };
          }),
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

    vi.spyOn(console, "info").mockImplementation(() => {});
    const { syncExternalMarketsToCatalog, resetDiscoverySyncCooldownForTests } =
      await import("@/lib/services/external-discovery");
    resetDiscoverySyncCooldownForTests();

    const res = await syncExternalMarketsToCatalog("solana", {
      force: true,
      includeSolanaRpcFallback: false,
      dbOverride: sharedMock,
      nowMs: 1_798_000_000_000,
    });

    expect(res.ok).toBe(false);
    expect(res.partial).toBe(true);
    expect(res.lastSuccessfulSyncAt).toBeNull();
    expect(rows.has("sync_ok:solana")).toBe(false);
  });

  it("enforces CRON_SECRET on /api/internal/markets-sync and rejects query-param secrets", async () => {
    const syncSpy = vi.fn(async () => ({
      syncedAssets: 10,
      syncedPools: 5,
      skippedCooldown: false,
      skippedOverlap: false,
      ok: true,
      partial: false,
      errors: [],
      callStats: {
        coingeckoCalls: 4,
        geckoTerminalCalls: 0,
        rateLimit429Count: 0,
        failedCalls: 0,
        retryCount: 0,
        byEndpoint: {},
      },
    }));
    vi.doMock("@/lib/services/external-discovery", () => ({
      syncExternalMarketsToCatalog: syncSpy,
    }));
    vi.doMock("@/lib/services/market-sync-state", () => ({
      getMarketDataFreshness: vi.fn(async () => ({
        network: "solana",
        lastUpdatedAtMs: Date.now(),
        lastUpdatedAt: new Date().toISOString(),
        ageMs: 1000,
        isStale: false,
        staleThresholdMs: MARKET_DATA_STALE_THRESHOLD_MS,
        source: "sync_ok",
      })),
    }));
    vi.spyOn(console, "info").mockImplementation(() => {});

    const route = await import("@/app/api/internal/markets-sync/route");

    const unauth = await route.GET(
      new NextRequest("http://localhost:3000/api/internal/markets-sync"),
    );
    expect(unauth.status).toBe(401);

    const querySecret = await route.GET(
      new NextRequest(
        `http://localhost:3000/api/internal/markets-sync?secret=${TEST_CRON_SECRET}`,
      ),
    );
    expect(querySecret.status).toBe(401);

    const okRes = await route.GET(
      new NextRequest("http://localhost:3000/api/internal/markets-sync", {
        headers: { authorization: `Bearer ${TEST_CRON_SECRET}` },
      }),
    );
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as {
      ok: boolean;
      syncedAssets: number;
      estimatedMonthlyCalls: { totalEstimatedMonthlyCalls: number };
    };
    expect(body.ok).toBe(true);
    expect(body.syncedAssets).toBe(10);
    expect(body.estimatedMonthlyCalls.totalEstimatedMonthlyCalls).toBeLessThan(100_000);
  });

  it("renders MarketDataFreshnessBar with last updated time, configurable stale warning (default 90m), and CoinGecko link", () => {
    const freshTs = Date.now() - 15 * 60_000;
    const { unmount } = render(
      React.createElement(MarketDataFreshnessBar, {
        lastUpdatedAtMs: freshTs,
      }),
    );
    expect(screen.getByText(/Last updated 15m ago/i)).toBeTruthy();
    expect(screen.queryByTestId("market-stale-warning")).toBeNull();
    unmount();

    const staleTs = Date.now() - 95 * 60_000;
    render(
      React.createElement(MarketDataFreshnessBar, {
        lastUpdatedAtMs: staleTs,
      }),
    );

    expect(screen.getByText(/Last updated 1h ago/i)).toBeTruthy();
    expect(screen.getByTestId("market-stale-warning").textContent).toContain("90m");
    const link = screen.getByRole("link", { name: "CoinGecko" });
    expect(link.getAttribute("href")).toBe("https://www.coingecko.com/");
    expect(screen.getByText(/Data provided by/i)).toBeTruthy();
  });
});
