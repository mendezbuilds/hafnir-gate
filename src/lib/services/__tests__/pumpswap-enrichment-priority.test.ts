import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const {
  mockRefreshPoolsBatch,
  mockFetchSolanaTokenActivityBatch,
  mockUpsertMarketAsset,
  mockUpsertMarketPool,
  mockUpsertDexTransactionSnapshots,
  mockGetCatalogAssetByNetworkAndAddress,
  mockRecordTokenActivitySnapshot,
  mockResolveGraduatedPumpFunDexPoolsBatch,
  mockIngestNormalizedEvent,
} = vi.hoisted(() => ({
  mockRefreshPoolsBatch: vi.fn(),
  mockFetchSolanaTokenActivityBatch: vi.fn(),
  mockUpsertMarketAsset: vi.fn(),
  mockUpsertMarketPool: vi.fn(),
  mockUpsertDexTransactionSnapshots: vi.fn(),
  mockGetCatalogAssetByNetworkAndAddress: vi.fn(),
  mockRecordTokenActivitySnapshot: vi.fn(),
  mockResolveGraduatedPumpFunDexPoolsBatch: vi.fn(),
  mockIngestNormalizedEvent: vi.fn(),
}));

describe("PumpSwap immediate enrichment and webhook priority", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("falls back to CoinGecko Onchain refreshPoolsBatch when DexScreener has not indexed a new PumpSwap pool", async () => {
    const mint = "MintPumpSwapFallback1111111111111111111111111";
    const pool = "PoolPumpSwapFallback1111111111111111111111111";

    vi.doMock("@/lib/market-engine", async (importOriginal) => {
      const actual = await importOriginal<typeof import("@/lib/market-engine")>();
      return {
        ...actual,
        coinGeckoOnchainAdapter: {
          refreshPoolsBatch: mockRefreshPoolsBatch,
        },
        isBondingCurveDexId: (dexId: string | null | undefined) =>
          dexId === "pump-fun",
        isListedSpotDexId: (dexId: string | null | undefined) =>
          dexId === "pumpswap" || dexId === "raydium",
        fetchSolanaPumpFunRecentMints: vi.fn(),
        fetchSolanaPumpFunCurvesBatch: vi.fn(),
        fetchSolanaPumpFunTokensBatch: vi.fn(),
        marketDataEngine: { discoverMarkets: vi.fn() },
      };
    });

    vi.doMock("@/lib/services/bonding-activity-engine", () => ({
      fetchSolanaTokenActivityBatch: mockFetchSolanaTokenActivityBatch,
      recordTokenActivitySnapshot: mockRecordTokenActivitySnapshot,
    }));

    vi.doMock("@/lib/services/market-catalog", () => ({
      batchUpdateGraduatedMarketMetrics: vi.fn(),
      batchUpdatePumpFunCurveEnrichment: vi.fn(),
      classifyOriginFromDexOrProgram: vi.fn(() => "pumpfun"),
      getCatalogAssetByNetworkAndAddress: mockGetCatalogAssetByNetworkAndAddress,
      hasIngestionEvent: vi.fn(),
      listBondingActivityCandidates: vi.fn(),
      listBondingPoolRefreshCandidates: vi.fn(),
      listCatalogAssets: vi.fn(),
      listGraduatedMissingPoolCandidates: vi.fn(async () => []),
      listGraduatedPlaceholderMetadataCandidates: vi.fn(async () => []),
      listGraduatedRefreshCandidates: vi.fn(async () => []),
      listPumpFunCurveEnrichmentCandidates: vi.fn(async () => []),
      recordIngestionEvent: vi.fn(),
      recordPumpFunCurveAttemptFailures: vi.fn(),
      upsertDexTransactionSnapshots: mockUpsertDexTransactionSnapshots,
      upsertMarketAsset: mockUpsertMarketAsset,
      upsertMarketPool: mockUpsertMarketPool,
    }));

    mockFetchSolanaTokenActivityBatch.mockResolvedValueOnce(new Map());
    mockGetCatalogAssetByNetworkAndAddress.mockResolvedValueOnce({
      asset: {
        address: mint,
        primaryPoolAddress: pool,
      },
      pools: [],
    });
    mockRefreshPoolsBatch.mockResolvedValueOnce({
      status: "live",
      providerName: "CoinGecko Onchain",
      data: [
        {
          canonicalId: `spot:solana:${mint}`,
          network: "solana",
          address: mint,
          addressNormalized: mint,
          name: "PumpSwap Rocket",
          symbol: "PSROCK",
          dexId: "pumpswap",
          primaryPoolAddress: pool,
          priceUsd: 0.0021,
          marketCapUsd: 210_000,
          liquidityUsd: 44_000,
          volume24hUsd: 82_000,
          change24hPct: 19.5,
          buys24h: 64,
          sells24h: 22,
          metadata: { logoUrl: "https://cdn.example.com/psrock.png" },
        },
      ],
    });
    mockUpsertMarketAsset.mockResolvedValueOnce({ id: "asset_ps_1" });

    const { resolveGraduatedPumpFunDexPoolsBatch } = await import(
      "@/lib/services/external-discovery"
    );

    const resolved = await resolveGraduatedPumpFunDexPoolsBatch({
      priorityAddresses: [mint],
      force: true,
    });

    expect(resolved).toBe(1);
    expect(mockRefreshPoolsBatch).toHaveBeenCalledWith("solana", [pool]);
    expect(mockUpsertMarketAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        address: mint,
        name: "PumpSwap Rocket",
        symbol: "PSROCK",
        logoUrl: "https://cdn.example.com/psrock.png",
        primaryPoolAddress: pool,
        priceUsd: 0.0021,
        liquidityUsd: 44_000,
      }),
    );
    expect(mockRecordTokenActivitySnapshot).toHaveBeenCalledWith(
      `spot:solana:${mint}`,
      expect.objectContaining({
        address: mint,
        priceUsd: 0.0021,
        marketCapUsd: 210_000,
        buys24h: 64,
        sells24h: 22,
        logoUrl: "https://cdn.example.com/psrock.png",
      }),
    );
  });

  it("queues PumpSwap pool_initialized webhook events for immediate graduated pool resolution", async () => {
    const afterCallbacks: Array<() => Promise<void> | void> = [];
    vi.doMock("next/server", async () => {
      const actual = await vi.importActual<typeof import("next/server")>(
        "next/server",
      );
      return {
        ...actual,
        after: (cb: () => Promise<void> | void) => {
          afterCallbacks.push(cb);
        },
      };
    });

    vi.doMock("@/lib/services/external-discovery", () => ({
      enrichUngraduatedPumpFunCurves: vi.fn(async () => 0),
      getFreshSolUsdPrice: vi.fn(async () => 180),
      ingestNormalizedEvent: mockIngestNormalizedEvent,
      resolveGraduatedPumpFunDexPoolsBatch:
        mockResolveGraduatedPumpFunDexPoolsBatch,
      verifyWebhookAuthentication: vi.fn(() => ({ ok: true })),
    }));

    vi.doMock("@/lib/services/helius-webhook-adapter", () => ({
      adaptWebhookPayloadItem: vi.fn(() => ({
        accepted: true,
        sourceFormat: "normalized",
        event: {
          eventId: "evt_pool_init_1",
          eventType: "pool_initialized",
          network: "solana",
          txSignature: "SigPoolInit111111111111111111111111111111111111",
          timestamp: Math.floor(Date.now() / 1000),
          programOrFactoryAddress: "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA",
          token: {
            address: "MintPoolInit11111111111111111111111111111111",
            name: "Unknown Token",
            symbol: "UNKNOWN",
          },
          pool: {
            poolAddress: "PoolPumpSwapInit1111111111111111111111111111",
            dexId: "pumpswap",
            quoteSymbol: "SOL",
            quoteAddress: "So11111111111111111111111111111111111111112",
          },
        },
      })),
      logWebhookEvent: vi.fn(),
    }));

    mockIngestNormalizedEvent.mockResolvedValueOnce({
      accepted: true,
      duplicate: false,
      canonicalId: "spot:solana:MintPoolInit1111111111111111111111111111",
      origin: "pumpswap",
    });
    mockResolveGraduatedPumpFunDexPoolsBatch.mockResolvedValueOnce(1);

    const { POST } = await import("@/app/api/markets/ingest/webhook/route");
    const req = new NextRequest("http://localhost:3000/api/markets/ingest/webhook", {
      method: "POST",
      body: JSON.stringify([{ signature: "SigPoolInit111" }]),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(afterCallbacks).toHaveLength(1);
    await afterCallbacks[0]!();

    expect(mockResolveGraduatedPumpFunDexPoolsBatch).toHaveBeenCalledWith({
      priorityAddresses: ["MintPoolInit11111111111111111111111111111111"],
      force: true,
    });
  });
});
