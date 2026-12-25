import { getTableName } from "drizzle-orm";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isConfirmedGraduatedSpotAsset } from "@/lib/market-engine";

function createInMemoryCatalogDb(options?: {
  failPoolInsertOnce?: boolean;
  failAssetInsertOnce?: boolean;
  simulateInitialSelectMiss?: boolean;
}) {
  const assets: Array<Record<string, unknown>> = [];
  const pools: Array<Record<string, unknown>> = [];
  const events = new Set<string>();
  let poolFailRemaining = options?.failPoolInsertOnce ? 1 : 0;
  let assetFailRemaining = options?.failAssetInsertOnce ? 1 : 0;
  let forceFirstFindMissRemaining = options?.simulateInitialSelectMiss ? 2 : 0;

  const db = {
    query: {
      ingestionEvent: {
        findFirst: vi.fn(async () => undefined),
      },
      marketAsset: {
        findFirst: vi.fn(async () => {
          if (forceFirstFindMissRemaining > 0) {
            forceFirstFindMissRemaining -= 1;
            return undefined;
          }
          return assets[0];
        }),
      },
      marketPool: {
        findFirst: vi.fn(async () => pools[0]),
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
              if (assetFailRemaining > 0) {
                assetFailRemaining -= 1;
                throw new Error("Simulated transient DB failure on market_asset");
              }
              const duplicate = assets.some(
                (a) =>
                  a.network === vals.network &&
                  a.addressNormalized === vals.addressNormalized,
              );
              if (duplicate) return [];
              const now = new Date();
              const row = { ...vals, createdAt: now, updatedAt: now };
              assets.push(row);
              return [row];
            }
            if ("poolAddressNormalized" in vals) {
              if (poolFailRemaining > 0) {
                poolFailRemaining -= 1;
                throw new Error("Simulated transient DB failure on market_pool");
              }
              const duplicate = pools.some(
                (p) =>
                  p.network === vals.network &&
                  p.poolAddressNormalized === vals.poolAddressNormalized,
              );
              if (duplicate) return [];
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
    update: vi.fn((table: unknown) => ({
      set: (vals: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => {
            const tableName = getTableName(table as Parameters<typeof getTableName>[0]);
            if (tableName === "market_asset" && assets[0]) {
              Object.assign(assets[0], vals);
              return [assets[0]];
            }
            if (tableName === "market_pool" && pools[0]) {
              Object.assign(pools[0], vals);
              return [pools[0]];
            }
            return [];
          },
        }),
      }),
    })),
  };

  return { db, assets, pools, events };
}

describe("Stage 1.1: Discovery Integrity Hardening", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  describe("1. Ingestion Reliability & Concurrent Upsert Recovery", () => {
    it("retries cleanly after partial pool failure without duplicating assets", async () => {
      const { db, assets, pools, events } = createInMemoryCatalogDb({
        failPoolInsertOnce: true,
      });

      vi.doMock("@/lib/db", () => ({
        getDb: () => db,
      }));

      const { ingestNormalizedEvent } = await import(
        "@/lib/services/external-discovery"
      );

      const payload = {
        eventId: "ev-retry-1",
        network: "solana",
        eventType: "pool_initialized",
        txSignature: "5xRetrySig123456789",
        programOrFactoryAddress: "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA",
        timestamp: 1796300000,
        token: {
          address: "F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4",
          name: "Retry Token",
          symbol: "RTY",
          decimals: 6,
        },
        pool: {
          poolAddress: "HkPnLFyrPhFWyC1XTuaEEPMY7n4gDtu4zKDNsZc3Gjv7",
          quoteAddress: "So11111111111111111111111111111111111111112",
          quoteSymbol: "SOL",
          dexId: "pumpswap",
          priceUsd: 0.04,
          liquidityUsd: 55_000,
          volume24hUsd: 120_000,
        },
      };

      await expect(ingestNormalizedEvent(payload)).rejects.toThrow(
        "Simulated transient DB failure on market_pool",
      );
      expect(assets).toHaveLength(1);
      expect(pools).toHaveLength(0);
      expect(events.size).toBe(0);

      const retryRes = await ingestNormalizedEvent(payload);
      expect(retryRes.accepted).toBe(true);
      expect(retryRes.duplicate).toBe(false);
      expect(assets).toHaveLength(1);
      expect(pools).toHaveLength(1);
      expect(events.size).toBe(2);
      expect(
        events.has("solana:5xRetrySig123456789:pool_initialized:ev-retry-1"),
      ).toBe(true);
      expect(
        events.has("graduation:F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4"),
      ).toBe(true);
    });

    it("invokes Drizzle ingestionEvent.findFirst with its query receiver (no detached fullSchema crash), preserves idempotency and retryability", async () => {
      const { db, assets, events } = createInMemoryCatalogDb({
        failAssetInsertOnce: true,
      });

      let receiverMatched = false;
      const drizzleStyleQueryBuilder = {
        fullSchema: { ingestionEvent: true },
        async findFirst(
          this: { fullSchema?: unknown } | undefined | void,
          args?: { where?: unknown },
        ) {
          // Mirrors Drizzle RelationalQueryBuilder.findFirst reading `this.fullSchema`
          if (!(this as { fullSchema?: unknown }).fullSchema) {
            throw new Error("Missing fullSchema on Drizzle query receiver");
          }
          receiverMatched = this === drizzleStyleQueryBuilder;
          const queryChunks = (args?.where as { queryChunks?: Array<{ value?: unknown }> } | undefined)?.queryChunks ?? [];
          for (const chunk of queryChunks) {
            if (typeof chunk?.value === "string" && events.has(chunk.value)) {
              return { id: "existing-ev-1" };
            }
          }
          return undefined;
        },
      };

      // Confirm detaching the method reproduces the exact production TypeError
      const detached = drizzleStyleQueryBuilder.findFirst;
      await expect(detached()).rejects.toThrow(
        /Cannot read properties of undefined \(reading 'fullSchema'\)/,
      );

      db.query.ingestionEvent = drizzleStyleQueryBuilder as unknown as typeof db.query.ingestionEvent;

      vi.doMock("@/lib/db", () => ({
        getDb: () => db,
      }));

      const { hasIngestionEvent } = await import("@/lib/services/market-catalog");
      const { ingestNormalizedEvent } = await import(
        "@/lib/services/external-discovery"
      );

      const payload = {
        eventId: "helius:sig-drizzle-1:token_created:71u2nzLdwfMeA3VFJxncexRKb5mk8q6oMQkCiuR3YZ8R",
        network: "solana" as const,
        eventType: "token_created" as const,
        txSignature: "sig-drizzle-1",
        programOrFactoryAddress: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
        timestamp: 1797240317,
        token: {
          address: "71u2nzLdwfMeA3VFJxncexRKb5mk8q6oMQkCiuR3YZ8R",
          name: "Drizzle Context Token",
          symbol: "DCT",
          decimals: 6,
        },
      };

      // First attempt fails at market_asset insert -> ingestion_event must NOT be recorded yet
      await expect(ingestNormalizedEvent(payload)).rejects.toThrow(
        "Simulated transient DB failure on market_asset",
      );
      expect(receiverMatched).toBe(true);
      expect(assets).toHaveLength(0);
      expect(events.size).toBe(0);

      // Retry succeeds and records asset before ingestion_event
      const firstOk = await ingestNormalizedEvent(payload);
      expect(firstOk.accepted).toBe(true);
      expect(firstOk.duplicate).toBe(false);
      expect(assets).toHaveLength(1);
      expect(events.size).toBe(1);

      // Direct hasIngestionEvent check detects persisted eventKey with valid receiver
      const expectedKey = `solana:${payload.txSignature}:${payload.eventType}:${payload.eventId}`;
      expect(await hasIngestionEvent(expectedKey)).toBe(true);

      // Duplicate delivery is idempotent and does not insert a second asset
      const dup = await ingestNormalizedEvent(payload);
      expect(dup.accepted).toBe(false);
      expect(dup.duplicate).toBe(true);
      expect(assets).toHaveLength(1);
      expect(events.size).toBe(1);

      // Missing query fallback remains safe
      (db.query as Record<string, unknown>).ingestionEvent = undefined;
      expect(await hasIngestionEvent(expectedKey)).toBe(false);
    });

    it("handles concurrent duplicate asset INSERT conflict by re-fetching and preserving valid metadata", async () => {
      const { db, assets } = createInMemoryCatalogDb({
        simulateInitialSelectMiss: true,
      });
      vi.doMock("@/lib/db", () => ({
        getDb: () => db,
      }));

      const { upsertMarketAsset } = await import(
        "@/lib/services/market-catalog"
      );

      const mint = "F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4";
      // Winner inserts rich metadata + price + earlier tokenCreatedAt;
      // Loser sees initial findFirst miss, loses INSERT ON CONFLICT DO NOTHING,
      // re-fetches winner's row, and passes placeholder name + null price + later tokenCreatedAt.
      const [winner, loser] = await Promise.all([
        upsertMarketAsset({
          network: "solana",
          address: mint,
          name: "Rich Token",
          symbol: "RICH",
          decimals: 6,
          logoUrl: "https://example.com/rich.png",
          origin: "pumpfun",
          launchPlatform: "pump-fun",
          priceUsd: 0.12,
          liquidityUsd: 40_000,
          tokenCreatedAt: new Date(1_000_000),
          observedAt: new Date(2_000_000),
        }),
        upsertMarketAsset({
          network: "solana",
          address: mint,
          name: `Pump.fun ${mint.slice(0, 6)}`,
          symbol: mint.slice(0, 6).toUpperCase(),
          decimals: 6,
          origin: "unknown",
          launchPlatform: "pump-fun",
          priceUsd: null,
          liquidityUsd: null,
          tokenCreatedAt: new Date(1_500_000),
          observedAt: null,
        }),
      ]);

      expect(assets).toHaveLength(1);
      expect(winner.id).toBe(loser.id);
      expect(assets[0]?.name).toBe("Rich Token");
      expect(assets[0]?.symbol).toBe("RICH");
      expect(assets[0]?.logoUrl).toBe("https://example.com/rich.png");
      expect(assets[0]?.priceUsd).toBe(0.12);
      expect(assets[0]?.liquidityUsd).toBe(40_000);
      expect((assets[0]?.tokenCreatedAt as Date).getTime()).toBe(1_000_000);
    });

    it("retries Pump.fun RPC discovery cleanly after RPC failure and transaction parsing failure", async () => {
      const { db, assets, events } = createInMemoryCatalogDb();
      vi.doMock("@/lib/db", () => ({
        getDb: () => db,
      }));

      const mint = "F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4";
      let attempt = 0;

      vi.doMock("@solana/web3.js", async (importOriginal) => {
        const actual = await importOriginal<typeof import("@solana/web3.js")>();
        class MockConnection {
          async getSignaturesForAddress() {
            attempt += 1;
            if (attempt === 1) {
              throw new Error("429 RPC rate limit");
            }
            return [{ signature: "sig-pump-retry-1", err: null, blockTime: 1796300100 }];
          }
          async getParsedTransaction() {
            if (attempt === 2) return null;
            return { meta: { postTokenBalances: [{ mint }] } };
          }
          async getParsedAccountInfo() {
            return {
              value: {
                data: {
                  parsed: {
                    info: { decimals: 6, mintAuthority: null, freezeAuthority: null },
                  },
                },
              },
            };
          }
        }
        return { ...actual, Connection: MockConnection };
      });

      vi.doMock("@/lib/market-engine", async (importOriginal) => {
        const actual = await importOriginal<typeof import("@/lib/market-engine")>();
        class MockPumpAdapter {
          async classifySolanaMint() {
            return {
              classification: "pumpfun",
              bondingCurve: {
                program: "pump-fun",
                progressPct: 45,
                virtualSolReserves: "1",
                virtualTokenReserves: "1",
                realSolReserves: "1",
                realTokenReserves: "1",
                graduated: false,
                pumpSwapPoolAddress: null,
                updatedAt: Date.now(),
              },
              reason: null,
            };
          }
        }
        return {
          ...actual,
          SolanaPumpFunAdapter: MockPumpAdapter,
          coinGeckoOnchainAdapter: {
            ...actual.coinGeckoOnchainAdapter,
            discoverTokens: vi.fn(async () => ({
              status: "live",
              data: [],
              providerName: "Mock",
              unavailableReason: null,
              cached: false,
              fetchedAt: Date.now(),
            })),
          },
          marketDataEngine: {
            ...actual.marketDataEngine,
            discoverTokens: vi.fn(async () => ({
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

      const { syncExternalMarketsToCatalog } = await import(
        "@/lib/services/external-discovery"
      );

      const res1 = await syncExternalMarketsToCatalog("solana", true);
      expect(res1.syncedAssets).toBe(0);
      expect(events.size).toBe(0);

      const res2 = await syncExternalMarketsToCatalog("solana", true);
      expect(res2.syncedAssets).toBe(0);
      expect(events.size).toBe(0);

      const res3 = await syncExternalMarketsToCatalog("solana", true);
      expect(res3.syncedAssets).toBe(1);
      expect(assets).toHaveLength(1);
      expect(assets[0]?.graduated).toBe(false);
      expect(events.size).toBe(1);
    });
  });

  describe("2. Source Observation Timestamp Ordering & Graduation Integrity", () => {
    it("blocks older webhooks, older provider syncs, and missing timestamps from overwriting newer metrics or confirmed graduation", async () => {
      const { db, assets } = createInMemoryCatalogDb();
      vi.doMock("@/lib/db", () => ({
        getDb: () => db,
      }));

      const mint = "F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4";
      const poolAddr = "HkPnLFyrPhFWyC1XTuaEEPMY7n4gDtu4zKDNsZc3Gjv7";

      vi.doMock("@solana/web3.js", async (importOriginal) => {
        const actual = await importOriginal<typeof import("@solana/web3.js")>();
        class MockConnection {
          async getSignaturesForAddress() {
            return [];
          }
        }
        return { ...actual, Connection: MockConnection };
      });

      vi.doMock("@/lib/market-engine", async (importOriginal) => {
        const actual = await importOriginal<typeof import("@/lib/market-engine")>();
        return {
          ...actual,
          coinGeckoOnchainAdapter: {
            ...actual.coinGeckoOnchainAdapter,
            discoverTokens: vi.fn(async () => ({
              status: "live",
              data: [],
              providerName: "Mock",
              unavailableReason: null,
              cached: false,
              fetchedAt: Date.now(),
            })),
          },
          marketDataEngine: {
            ...actual.marketDataEngine,
            discoverTokens: vi.fn(async () => ({
              status: "live",
              providerName: "CoinGecko Onchain",
              unavailableReason: null,
              cached: false,
              fetchedAt: 1796300050 * 1000,
              data: [
                {
                  kind: "spot",
                  canonicalId: `spot:solana:${mint}`,
                  network: "solana",
                  address: mint,
                  addressNormalized: mint,
                  name: "Graduated Coin",
                  symbol: "GRAD",
                  decimals: 6,
                  metadata: { logoUrl: null },
                  primaryPoolAddress: poolAddr,
                  dexId: "pumpswap",
                  priceUsd: 0.01, // older provider price
                  liquidityUsd: 10_000,
                  volume24hUsd: 20_000,
                  change24hPct: 1,
                  provider: "CoinGecko Onchain",
                  updatedAt: 1796300050 * 1000, // older than newer webhook below
                },
              ],
            })),
          },
        };
      });

      const { ingestNormalizedEvent, syncExternalMarketsToCatalog } =
        await import("@/lib/services/external-discovery");
      const { upsertMarketAsset } = await import(
        "@/lib/services/market-catalog"
      );

      // 1. Newer webhook confirms graduation and sets priceUsd = 0.09 at t = 1796300500
      const newerRes = await ingestNormalizedEvent({
        eventId: "ev-grad-newer",
        network: "solana",
        eventType: "curve_graduated",
        txSignature: "5xNewerGradSig12345",
        programOrFactoryAddress: "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA",
        timestamp: 1796300500,
        token: {
          address: mint,
          name: "Graduated Coin",
          symbol: "GRAD",
          decimals: 6,
          bondingCurveProgressPct: 100,
        },
        pool: {
          poolAddress: poolAddr,
          quoteAddress: "So11111111111111111111111111111111111111112",
          quoteSymbol: "SOL",
          dexId: "pumpswap",
          priceUsd: 0.09,
          liquidityUsd: 90_000,
          volume24hUsd: 300_000,
        },
      });
      expect(newerRes.accepted).toBe(true);
      expect(assets[0]?.graduated).toBe(true);
      expect(assets[0]?.priceUsd).toBe(0.09);

      // 2. Older webhook (t = 1796300100) arrives out-of-order: must NOT overwrite price or reverse graduation
      const olderRes = await ingestNormalizedEvent({
        eventId: "ev-curve-older",
        network: "solana",
        eventType: "token_created",
        txSignature: "5xOlderCurveSig12345",
        programOrFactoryAddress: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
        timestamp: 1796300100,
        token: {
          address: mint,
          name: "Graduated Coin",
          symbol: "GRAD",
          decimals: 6,
          bondingCurveProgressPct: 25,
        },
      });
      expect(olderRes.accepted).toBe(true);
      expect(assets[0]?.graduated).toBe(true);
      expect(assets[0]?.priceUsd).toBe(0.09);
      expect(assets[0]?.bondingCurveProgressPct).toBe(100);

      // 3. Older provider observation via syncExternalMarketsToCatalog (t = 1796300050) must NOT overwrite 0.09
      await syncExternalMarketsToCatalog("solana", true);
      expect(assets[0]?.priceUsd).toBe(0.09);
      expect(assets[0]?.graduated).toBe(true);

      // 4. Missing observation timestamp (observedAt: null) must NOT overwrite newer metrics
      await upsertMarketAsset({
        network: "solana",
        address: mint,
        name: "Graduated Coin",
        symbol: "GRAD",
        origin: "pumpfun",
        launchPlatform: "pump-fun",
        priceUsd: 0.002,
        graduated: false,
        authoritativeGraduation: true,
        observedAt: null,
      });
      expect(assets[0]?.priceUsd).toBe(0.09);
      expect(assets[0]?.graduated).toBe(true);
    });

    it("syncExternalMarketsToCatalog keeps Pump.fun SpotAsset with primaryPoolAddress ungraduated", async () => {
      const { db, assets } = createInMemoryCatalogDb();
      vi.doMock("@/lib/db", () => ({
        getDb: () => db,
      }));

      const mint = "F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4";
      const curvePool = "HkPnLFyrPhFWyC1XTuaEEPMY7n4gDtu4zKDNsZc3Gjv8";

      vi.doMock("@solana/web3.js", async (importOriginal) => {
        const actual = await importOriginal<typeof import("@solana/web3.js")>();
        class MockConnection {
          async getSignaturesForAddress() {
            return [];
          }
        }
        return { ...actual, Connection: MockConnection };
      });

      vi.doMock("@/lib/market-engine", async (importOriginal) => {
        const actual = await importOriginal<typeof import("@/lib/market-engine")>();
        return {
          ...actual,
          coinGeckoOnchainAdapter: {
            ...actual.coinGeckoOnchainAdapter,
            discoverTokens: vi.fn(async () => ({
              status: "live",
              data: [],
              providerName: "Mock",
              unavailableReason: null,
              cached: false,
              fetchedAt: Date.now(),
            })),
          },
          marketDataEngine: {
            ...actual.marketDataEngine,
            discoverTokens: vi.fn(async () => ({
              status: "live",
              providerName: "CoinGecko Onchain",
              unavailableReason: null,
              cached: false,
              fetchedAt: Date.now(),
              data: [
                {
                  kind: "spot",
                  canonicalId: `spot:solana:${mint}`,
                  network: "solana",
                  address: mint,
                  addressNormalized: mint,
                  name: "Bonding Curve Token",
                  symbol: "BCT",
                  decimals: 6,
                  metadata: { logoUrl: null },
                  primaryPoolAddress: curvePool,
                  dexId: "pump-fun",
                  priceUsd: 0.001,
                  liquidityUsd: 8_000,
                  volume24hUsd: 15_000,
                  change24hPct: 4,
                  provider: "CoinGecko Onchain",
                  updatedAt: Date.now(),
                },
              ],
            })),
          },
        };
      });

      const { syncExternalMarketsToCatalog } = await import(
        "@/lib/services/external-discovery"
      );

      const res = await syncExternalMarketsToCatalog("solana", true);
      expect(res.syncedAssets).toBe(1);
      expect(assets[0]?.primaryPoolAddress).toBe(curvePool);
      expect(assets[0]?.graduated).toBe(false);
    });
  });

  describe("3. Catalog-Only Graduation Normalization & Market-State Integrity", () => {
    it("normalizes catalog-only Pump.fun assets with stale graduated=true to graduated=false and excludes them from Spots", async () => {
      const mintStaleCurve = "F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4";
      const mintGraduated = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

      vi.stubEnv("DATABASE_URL", "postgres://mock:mock@localhost:5432/mock");

      vi.doMock("@/lib/services/external-discovery", () => ({
        syncExternalMarketsToCatalog: vi.fn(async () => ({
          syncedAssets: 0,
          syncedPools: 0,
          skippedCooldown: false,
        })),
      }));

      vi.doMock("@/lib/services/market-catalog", async (importOriginal) => {
        const actual = await importOriginal<typeof import("@/lib/services/market-catalog")>();
        return {
          ...actual,
          listCatalogAssets: vi.fn(async () => ({
            total: 2,
            items: [
              {
                id: "cat-stale-curve",
                network: "solana",
                address: mintStaleCurve,
                addressNormalized: mintStaleCurve,
                canonicalId: `spot:solana:${mintStaleCurve}`,
                name: "Stale Curve",
                symbol: "SCURVE",
                decimals: 6,
                logoUrl: null,
                origin: "pumpfun",
                launchPlatform: "pump-fun",
                verificationStatus: "discovered",
                tradabilityStatus: "unverified",
                riskStatus: "low",
                priceUsd: 0.01,
                liquidityUsd: 10_000,
                volume24hUsd: 20_000,
                change24hPct: 5,
                bondingCurveProgressPct: 50,
                graduated: true, // stale catalog graduated=true
                primaryPoolAddress: "CurvePool111",
                providerSource: "HAFNIR Catalog",
                firstDiscoveredAt: new Date(1_000_000),
                lastMarketDataUpdatedAt: new Date(1_000_000),
                updatedAt: new Date(1_000_000),
              },
              {
                id: "cat-grad",
                network: "solana",
                address: mintGraduated,
                addressNormalized: mintGraduated,
                canonicalId: `spot:solana:${mintGraduated}`,
                name: "Graduated Raydium",
                symbol: "GRAY",
                decimals: 6,
                logoUrl: null,
                origin: "raydium",
                launchPlatform: "raydium",
                verificationStatus: "verified",
                tradabilityStatus: "tradable",
                riskStatus: "low",
                priceUsd: 1.0,
                liquidityUsd: 500_000,
                volume24hUsd: 100_000,
                change24hPct: 0.1,
                bondingCurveProgressPct: null,
                graduated: true,
                primaryPoolAddress: "RaydiumPool222",
                providerSource: "HAFNIR Catalog",
                firstDiscoveredAt: new Date(1_000_000),
                lastMarketDataUpdatedAt: new Date(1_000_000),
                updatedAt: new Date(1_000_000),
              },
            ],
          })),
        };
      });

      // Live provider returns empty (catalog-only fallback)
      vi.doMock("@solana/web3.js", async (importOriginal) => {
        const actual = await importOriginal<typeof import("@solana/web3.js")>();
        class MockConnection {
          async getSignaturesForAddress() {
            return [];
          }
        }
        return { ...actual, Connection: MockConnection };
      });

      vi.doMock("@/lib/market-engine", async (importOriginal) => {
        const actual = await importOriginal<typeof import("@/lib/market-engine")>();
        return {
          ...actual,
          coinGeckoOnchainAdapter: {
            ...actual.coinGeckoOnchainAdapter,
            discoverTokens: vi.fn(async () => ({
              status: "live",
              data: [],
              providerName: "Mock",
              unavailableReason: null,
              cached: false,
              fetchedAt: Date.now(),
            })),
          },
          marketDataEngine: {
            ...actual.marketDataEngine,
            discoverTokens: vi.fn(async () => ({
              status: "live",
              providerName: "CoinGecko Onchain",
              unavailableReason: null,
              cached: false,
              fetchedAt: Date.now(),
              data: [],
            })),
          },
        };
      });

      const { GET } = await import("@/app/api/markets/discover/route");

      // Unfiltered discover normalizes catalog-only Pump.fun graduated -> false
      const allRes = await GET(
        new NextRequest(
          "http://localhost:3006/api/markets/discover?ecosystem=solana&kind=spot",
        ),
      );
      expect(allRes.status).toBe(200);
      const allBody = (await allRes.json()) as {
        spotAssets: Array<{ canonicalId: string; graduated?: boolean }>;
      };
      const staleItem = allBody.spotAssets.find(
        (a) => a.canonicalId === `spot:solana:${mintStaleCurve}`,
      );
      expect(staleItem?.graduated).toBe(false);

      // graduatedOnly=true excludes Stale Curve and keeps Graduated Raydium
      const spotsRes = await GET(
        new NextRequest(
          "http://localhost:3006/api/markets/discover?ecosystem=solana&kind=spot&graduatedOnly=true",
        ),
      );
      expect(spotsRes.status).toBe(200);
      const spotsBody = (await spotsRes.json()) as {
        spotAssets: Array<{ canonicalId: string }>;
      };
      expect(spotsBody.spotAssets).toHaveLength(1);
      expect(spotsBody.spotAssets[0]?.canonicalId).toBe(
        `spot:solana:${mintGraduated}`,
      );

      expect(
        isConfirmedGraduatedSpotAsset({
          dexId: "unknown",
          primaryPoolAddress: "SomePool",
          graduated: true,
          bondingCurve: null,
        }),
      ).toBe(false);
    });
  });
});
