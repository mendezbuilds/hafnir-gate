// @vitest-environment jsdom
import { render, waitFor } from "@testing-library/react";
import { NextRequest } from "next/server";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GlobalNetworkProvider } from "@/features/network/NetworkContext";
import {
  CoinGeckoOnchainAdapter,
  ROBINHOOD_WETH9_ADDRESS,
} from "@/lib/market-engine/providers/coingecko-onchain";
import type { RateLimitExecutor } from "@/lib/services/rate-limit/distributed";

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

describe("Solana Discovery Efficiency & Robinhood Quote-Token Integrity", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.doUnmock("@/lib/services/external-discovery");
    vi.doUnmock("@/lib/services/market-catalog");
    vi.doUnmock("@/lib/market-engine");
    vi.resetModules();
  });

  it("GlobalNetworkProvider mount uses lightweight /api/markets/health instead of heavy /api/markets/discover", async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify({ providerStatus: {} }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchSpy);

    render(
      React.createElement(
        GlobalNetworkProvider as React.ComponentType<{
          initialNetwork?: string | null;
          isAuthenticated?: boolean;
          children?: React.ReactNode;
        }>,
        { initialNetwork: "all", isAuthenticated: false },
        React.createElement("div", null, "child"),
      ),
    );

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    const calledUrl = String((fetchSpy.mock.calls[0] as unknown[])[0]);
    expect(calledUrl).toBe("/api/markets/health");
  });

  it("GET /api/markets/discover?sync=false skips syncExternalMarketsToCatalog completely", async () => {
    const syncSpy = vi.fn(async () => ({
      syncedAssets: 0,
      syncedPools: 0,
      skippedCooldown: false,
    }));

    vi.doMock("@/lib/services/external-discovery", () => ({
      syncExternalMarketsToCatalog: syncSpy,
    }));
    vi.doMock("@/lib/services/market-catalog", () => ({
      listCatalogAssets: vi.fn(async () => ({ items: [], total: 0 })),
      mapCatalogAssetToSpotAsset: vi.fn((r: unknown) => r),
      enrichCatalogAssetsWithDbTradeCounts: vi.fn(async (items: unknown[]) => items),
    }));
    vi.doMock("@/lib/market-engine", async () => {
      const actual = await vi.importActual<typeof import("@/lib/market-engine")>(
        "@/lib/market-engine",
      );
      return {
        ...actual,
        marketDataEngine: {
          discoverTokens: vi.fn(async () => ({
            status: "live",
            data: [],
            providerName: "Mock",
            unavailableReason: null,
            cached: false,
            fetchedAt: Date.now(),
          })),
          discoverPerpMarkets: vi.fn(async () => ({
            status: "live",
            data: [],
            providerName: "Mock",
            unavailableReason: null,
            cached: false,
            fetchedAt: Date.now(),
          })),
        },
      };
    });

    const prevDb = process.env.DATABASE_URL;
    process.env.DATABASE_URL = "postgres://mock";
    try {
      const { GET } = await import("@/app/api/markets/discover/route");
      const req = new NextRequest(
        "http://localhost:3000/api/markets/discover?ecosystem=all&limit=1&sync=false",
      );
      const res = await GET(req);
      expect(res.status).toBe(200);
      expect(syncSpy).not.toHaveBeenCalled();
    } finally {
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
    }
  });

  it("enforces shared PostgreSQL cooldown across concurrent requests and separate module instances", async () => {
    const sharedDb = createSharedPostgresRateLimitMock();
    const discoverTokensSpy = vi.fn(async () => ({
      status: "live" as const,
      data: [],
      providerName: "Mock",
      unavailableReason: null,
      cached: false,
      fetchedAt: Date.now(),
    }));

    vi.doMock("@/lib/market-engine", async () => {
      const actual = await vi.importActual<typeof import("@/lib/market-engine")>(
        "@/lib/market-engine",
      );
      return {
        ...actual,
        marketDataEngine: {
          discoverTokens: discoverTokensSpy,
        },
      };
    });

    const modA = await import("@/lib/services/external-discovery");
    const [r1, r2] = await Promise.all([
      modA.syncExternalMarketsToCatalog("solana", {
        dbOverride: sharedDb,
        nowMs: 1_700_000_000_000,
      }),
      modA.syncExternalMarketsToCatalog("solana", {
        dbOverride: sharedDb,
        nowMs: 1_700_000_000_500,
      }),
    ]);

    expect([r1.skippedCooldown, r2.skippedCooldown].sort()).toEqual([false, true]);
    // 1 trending + 1 new_pools call for the single non-skipped Solana sync
    expect(discoverTokensSpy).toHaveBeenCalledTimes(2);

    // Simulate a second cold-started serverless instance sharing the same PostgreSQL DB
    vi.resetModules();
    vi.doMock("@/lib/market-engine", async () => {
      const actual = await vi.importActual<typeof import("@/lib/market-engine")>(
        "@/lib/market-engine",
      );
      return {
        ...actual,
        marketDataEngine: {
          discoverTokens: discoverTokensSpy,
        },
      };
    });
    const modB = await import("@/lib/services/external-discovery");
    const r3 = await modB.syncExternalMarketsToCatalog("solana", {
      dbOverride: sharedDb,
      nowMs: 1_700_000_010_000,
    });
    expect(r3.skippedCooldown).toBe(true);
    expect(discoverTokensSpy).toHaveBeenCalledTimes(2);
  });

  it("CoinGeckoOnchainAdapter preserves WETH9, ERC-20 quotes, reversed ordering, and missing quote metadata", async () => {
    const adapter = new CoinGeckoOnchainAdapter();
    const tokenA = "0x1111111111111111111111111111111111111111";
    const tokenB = "0x4444444444444444444444444444444444444444";
    const tokenC = "0x5555555555555555555555555555555555555555";
    const usdcAddr = "0x2222222222222222222222222222222222222222";
    const wethLower = ROBINHOOD_WETH9_ADDRESS.toLowerCase();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                id: "robinhood_0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                type: "pool",
                attributes: {
                  address: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                  name: "TOKA / WETH",
                  base_token_price_usd: "1.25",
                  reserve_in_usd: "50000",
                  volume_usd: { h24: "12000" },
                },
                relationships: {
                  base_token: { data: { id: `robinhood_${tokenA}` } },
                  quote_token: { data: { id: `robinhood_${wethLower}` } },
                  dex: { data: { id: "uniswap-v3-robinhood" } },
                },
              },
              {
                id: "robinhood_0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
                type: "pool",
                attributes: {
                  address: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
                  name: "TOKB / USDC",
                  base_token_price_usd: "1.24",
                  reserve_in_usd: "30000",
                  volume_usd: { h24: "8000" },
                },
                relationships: {
                  base_token: { data: { id: `robinhood_${tokenB}` } },
                  quote_token: { data: { id: `robinhood_${usdcAddr}` } },
                  dex: { data: { id: "uniswap-v3-robinhood" } },
                },
              },
              {
                id: "robinhood_0xcccccccccccccccccccccccccccccccccccccccc",
                type: "pool",
                attributes: {
                  address: "0xcccccccccccccccccccccccccccccccccccccccc",
                  name: "NOQUOTE",
                  base_token_price_usd: "0.5",
                  reserve_in_usd: "1000",
                },
                relationships: {
                  base_token: { data: { id: `robinhood_${tokenC}` } },
                  dex: { data: { id: "uniswap-v3-robinhood" } },
                },
              },
            ],
            included: [
              {
                id: `robinhood_${tokenA}`,
                type: "token",
                attributes: { address: tokenA, symbol: "TOKA", name: "Token A", decimals: 18 },
              },
              {
                id: `robinhood_${tokenB}`,
                type: "token",
                attributes: { address: tokenB, symbol: "TOKB", name: "Token B", decimals: 18 },
              },
              {
                id: `robinhood_${tokenC}`,
                type: "token",
                attributes: { address: tokenC, symbol: "TOKC", name: "Token C", decimals: 18 },
              },
              {
                id: `robinhood_${wethLower}`,
                type: "token",
                attributes: { address: wethLower, decimals: 18 },
              },
              {
                id: `robinhood_${usdcAddr}`,
                type: "token",
                attributes: { address: usdcAddr, symbol: "USDC", name: "USD Coin", decimals: 6 },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
    );

    const res = await adapter.discoverTokens({ network: "robinhood", limit: 10 });
    expect(res.status).toBe("live");
    expect(res.data).toHaveLength(3);

    // 1. WETH9 normalized to checksummed address and WETH symbol
    expect(res.data![0]!.quoteAsset?.address).toBe(ROBINHOOD_WETH9_ADDRESS);
    expect(res.data![0]!.quoteAsset?.symbol).toBe("WETH");

    // 2. Other ERC-20 quote (USDC) preserved
    expect(res.data![1]!.quoteAsset?.address).toBe(usdcAddr);
    expect(res.data![1]!.quoteAsset?.symbol).toBe("USDC");

    // 3. Missing quote metadata does not invent 0x0000...0000 or ETH
    expect(res.data![2]!.quoteAsset?.address).toBe("");
    expect(res.data![2]!.quoteAsset?.symbol).toBe("UNKNOWN");
  });

  it("syncExternalMarketsToCatalog preserves Robinhood WETH9/ERC-20 quotes, skips incomplete pools, and preserves Solana quote fallback", async () => {
    const upsertAssetSpy = vi.fn(async () => ({ id: "asset-1" }));
    const upsertPoolSpy = vi.fn(async () => ({ id: "pool-1" }));
    const sharedDb = createSharedPostgresRateLimitMock();

    const discoverTokensMock = vi.fn(async ({ network }: { network: string }) => {
      if (network === "robinhood") {
        return {
          status: "live" as const,
          providerName: "CoinGecko Onchain",
          unavailableReason: null,
          cached: false,
          fetchedAt: Date.now(),
          data: [
            {
              kind: "spot" as const,
              canonicalId: "spot:robinhood:0x1111111111111111111111111111111111111111",
              network: "robinhood" as const,
              address: "0x1111111111111111111111111111111111111111",
              addressNormalized: "0x1111111111111111111111111111111111111111",
              name: "Token A",
              symbol: "TOKA",
              decimals: 18,
              metadata: { logoUrl: null },
              primaryPoolAddress: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
              quoteAsset: {
                address: ROBINHOOD_WETH9_ADDRESS.toLowerCase(),
                symbol: "WETH",
                name: "Wrapped Ether",
                decimals: 18,
              },
              dexId: "uniswap-v3",
              priceUsd: 1,
              liquidityUsd: 50_000,
              volume24hUsd: 10_000,
              change24hPct: 0,
              provider: "CoinGecko Onchain",
              updatedAt: Date.now(),
            },
            {
              kind: "spot" as const,
              canonicalId: "spot:robinhood:0x3333333333333333333333333333333333333333",
              network: "robinhood" as const,
              address: "0x3333333333333333333333333333333333333333",
              addressNormalized: "0x3333333333333333333333333333333333333333",
              name: "Token B",
              symbol: "TOKB",
              decimals: 18,
              metadata: { logoUrl: null },
              primaryPoolAddress: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
              quoteAsset: {
                address: "",
                symbol: "UNKNOWN",
                name: "Quote Asset",
              },
              dexId: "uniswap-v3",
              priceUsd: 2,
              liquidityUsd: 10_000,
              volume24hUsd: 1_000,
              change24hPct: 0,
              provider: "CoinGecko Onchain",
              updatedAt: Date.now(),
            },
          ],
        };
      }
      return {
        status: "live" as const,
        providerName: "CoinGecko Onchain",
        unavailableReason: null,
        cached: false,
        fetchedAt: Date.now(),
        data: [
          {
            kind: "spot" as const,
            canonicalId: "spot:solana:SoMint1111111111111111111111111111111111111",
            network: "solana" as const,
            address: "SoMint1111111111111111111111111111111111111",
            addressNormalized: "SoMint1111111111111111111111111111111111111",
            name: "Sol Token",
            symbol: "SOLT",
            decimals: 6,
            metadata: { logoUrl: null },
            primaryPoolAddress: "RayPool111111111111111111111111111111111111",
            dexId: "raydium",
            priceUsd: 0.5,
            liquidityUsd: 25_000,
            volume24hUsd: 5_000,
            change24hPct: 0,
            provider: "CoinGecko Onchain",
            updatedAt: Date.now(),
          },
        ],
      };
    });

    vi.doMock("@/lib/market-engine", async () => {
      const actual = await vi.importActual<typeof import("@/lib/market-engine")>(
        "@/lib/market-engine",
      );
      return {
        ...actual,
        marketDataEngine: {
          discoverTokens: discoverTokensMock,
        },
        robinhoodRpcAdapter: {
          getTokenContractDetails: vi.fn(async () => ({ status: "unavailable" })),
        },
      };
    });
    vi.doMock("@/lib/services/market-catalog", async () => {
      const actual = await vi.importActual<
        typeof import("@/lib/services/market-catalog")
      >("@/lib/services/market-catalog");
      return {
        ...actual,
        upsertMarketAsset: upsertAssetSpy,
        upsertMarketPool: upsertPoolSpy,
      };
    });

    const { syncExternalMarketsToCatalog } = await import(
      "@/lib/services/external-discovery"
    );

    const rhRes = await syncExternalMarketsToCatalog("robinhood", {
      dbOverride: sharedDb,
      nowMs: 1_700_000_000_000,
    });
    expect(rhRes.syncedAssets).toBe(2);
    // Only the pool with a valid WETH9 quote address is persisted; incomplete quote is skipped
    expect(rhRes.syncedPools).toBe(1);
    expect(upsertPoolSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        network: "robinhood",
        quoteAddress: ROBINHOOD_WETH9_ADDRESS,
        quoteSymbol: "WETH",
      }),
    );

    const solRes = await syncExternalMarketsToCatalog("solana", {
      dbOverride: sharedDb,
      nowMs: 1_700_000_000_000,
    });
    expect(solRes.syncedAssets).toBe(1);
    expect(solRes.syncedPools).toBe(1);
    expect(upsertPoolSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        network: "solana",
        quoteAddress: "So11111111111111111111111111111111111111112",
        quoteSymbol: "SOL",
      }),
    );
  });
});
