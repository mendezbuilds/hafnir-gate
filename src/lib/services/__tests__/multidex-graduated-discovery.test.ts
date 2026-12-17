import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CoinGeckoOnchainAdapter,
  type SpotAsset,
} from "@/lib/market-engine";
import { partitionTrenchesStageBuckets } from "@/features/markets/lib/trenches-lifecycle";
import {
  isVerifiedGraduatedDexPool,
  resetDiscoverySyncCooldownForTests,
  selectPrimaryGraduatedPool,
} from "../external-discovery";

const SOL_MINT_RAY = "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr";
const SOL_MINT_MET = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const SOL_MINT_ORCA = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const POOL_RAY_1 = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const POOL_MET_1 = "5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6";
const POOL_ORCA_1 = "HJPjoWUrhoZzkNfRpHuieeFk9WcZWjwy6PBjZ81ngndJ";
const POOL_RAY_2 = "7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm";

function makeSpotPool(overrides: Partial<SpotAsset> = {}): SpotAsset {
  return {
    kind: "spot",
    canonicalId: `spot:solana:${SOL_MINT_RAY}`,
    network: "solana",
    address: SOL_MINT_RAY,
    addressNormalized: SOL_MINT_RAY,
    name: "Popcat",
    symbol: "POPCAT",
    decimals: 9,
    metadata: { logoUrl: "https://example.com/popcat.png" },
    primaryPoolAddress: POOL_RAY_1,
    quoteAsset: {
      address: "So11111111111111111111111111111111111111112",
      symbol: "SOL",
      name: "Wrapped SOL",
      decimals: 9,
    },
    dexId: "raydium",
    priceUsd: 0.42,
    marketCapUsd: 420_000_000,
    liquidityUsd: 1_200_000,
    volume24hUsd: 850_000,
    change24hPct: 12.4,
    buys24h: 1450,
    sells24h: 980,
    provider: "CoinGecko Onchain",
    updatedAt: 1_750_000_000_000,
    ...overrides,
  };
}

describe("Multi-DEX Graduated Discovery", () => {
  beforeEach(() => {
    resetDiscoverySyncCooldownForTests();
    vi.restoreAllMocks();
  });

  it("discovers Raydium, Meteora, and Orca pools via GeckoTerminal dex endpoints without substituting FDV", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const makePayload = (
        poolAddr: string,
        mintAddr: string,
        dexId: string,
        symbol: string,
        mcap: number | null,
      ) => ({
        data: [
          {
            id: `solana_${poolAddr}`,
            type: "pool",
            attributes: {
              address: poolAddr,
              base_token_price_usd: "1.25",
              reserve_in_usd: "250000",
              volume_usd: { h24: "180000" },
              price_change_percentage: { h24: "8.5" },
              transactions: { h24: { buys: 420, sells: 310 } },
              market_cap_usd: mcap,
              fdv_usd: 999_999_999, // Must never substitute for marketCapUsd
            },
            relationships: {
              base_token: { data: { id: `solana_${mintAddr}` } },
              quote_token: {
                data: {
                  id: "solana_So11111111111111111111111111111111111111112",
                },
              },
              dex: { data: { id: dexId } },
            },
          },
        ],
        included: [
          {
            id: `solana_${mintAddr}`,
            type: "token",
            attributes: {
              address: mintAddr,
              name: `${symbol} Token`,
              symbol,
              decimals: 6,
              image_url: `https://cdn.example.com/${symbol.toLowerCase()}.png`,
            },
          },
          {
            id: "solana_So11111111111111111111111111111111111111112",
            type: "token",
            attributes: {
              address: "So11111111111111111111111111111111111111112",
              name: "Wrapped SOL",
              symbol: "SOL",
              decimals: 9,
            },
          },
        ],
      });

      if (url.includes("/dexes/raydium/")) {
        return new Response(
          JSON.stringify(
            makePayload(POOL_RAY_1, SOL_MINT_RAY, "raydium", "RAYTOK", 5_000_000),
          ),
          { status: 200 },
        );
      }
      if (url.includes("/dexes/meteora/")) {
        return new Response(
          JSON.stringify(
            makePayload(POOL_MET_1, SOL_MINT_MET, "meteora-dlmm", "METTOK", null),
          ),
          { status: 200 },
        );
      }
      if (url.includes("/dexes/orca/")) {
        return new Response(
          JSON.stringify(
            makePayload(POOL_ORCA_1, SOL_MINT_ORCA, "orca", "ORCATOK", 2_500_000),
          ),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);
    const adapter = new CoinGeckoOnchainAdapter();
    const res = await adapter.discoverPoolsByDex("solana", [
      "raydium",
      "meteora",
      "orca",
    ]);

    expect(res.status).toBe("live");
    expect(res.data).toHaveLength(3);
    const bySymbol = new Map(res.data!.map((a) => [a.symbol, a]));
    expect(bySymbol.get("RAYTOK")?.dexId).toBe("raydium");
    expect(bySymbol.get("RAYTOK")?.marketCapUsd).toBe(5_000_000);
    expect(bySymbol.get("RAYTOK")?.buys24h).toBe(420);
    expect(bySymbol.get("RAYTOK")?.sells24h).toBe(310);

    // Meteora token had null market_cap_usd -> must remain null, never FDV
    expect(bySymbol.get("METTOK")?.dexId).toBe("meteora-dlmm");
    expect(bySymbol.get("METTOK")?.marketCapUsd).toBeNull();
    expect(bySymbol.get("ORCATOK")?.dexId).toBe("orca");
  });

  it("verifies pools strictly and excludes invalid, bonding-curve, zero-price, and dust pools", () => {
    expect(isVerifiedGraduatedDexPool(makeSpotPool())).toBe(true);
    expect(
      isVerifiedGraduatedDexPool(makeSpotPool({ network: "robinhood" })),
    ).toBe(false);
    expect(
      isVerifiedGraduatedDexPool(makeSpotPool({ dexId: "pumpfun" })),
    ).toBe(false);
    expect(
      isVerifiedGraduatedDexPool(makeSpotPool({ primaryPoolAddress: "bad-addr" })),
    ).toBe(false);
    expect(
      isVerifiedGraduatedDexPool(makeSpotPool({ priceUsd: 0 })),
    ).toBe(false);
    expect(
      isVerifiedGraduatedDexPool(makeSpotPool({ liquidityUsd: 250 })),
    ).toBe(false);
    expect(
      isVerifiedGraduatedDexPool(
        makeSpotPool({ liquidityUsd: 1_500, volume24hUsd: 0 }),
      ),
    ).toBe(false);
  });

  it("selects the highest-liquidity/activity primary pool and deduplicates cross-DEX cards", () => {
    const rayPool = makeSpotPool({
      primaryPoolAddress: POOL_RAY_1,
      dexId: "raydium",
      liquidityUsd: 80_000,
      volume24hUsd: 40_000,
    });
    const meteoraBestPool = makeSpotPool({
      primaryPoolAddress: POOL_RAY_2,
      dexId: "meteora-dlmm",
      liquidityUsd: 350_000,
      volume24hUsd: 220_000,
    });

    const primary = selectPrimaryGraduatedPool([rayPool, meteoraBestPool]);
    expect(primary?.primaryPoolAddress).toBe(POOL_RAY_2);
    expect(primary?.dexId).toBe("meteora-dlmm");

    // Even if multiple pools for the same mint arrive, partitionTrenchesStageBuckets emits 1 card
    const buckets = partitionTrenchesStageBuckets({
      discoverAssets: [rayPool, meteoraBestPool],
    });
    expect(buckets.graduated).toHaveLength(1);
    expect(buckets.bonding).toHaveLength(0);
  });

  it("merges HAFNIR-tracked graduations and external Raydium/Meteora/Orca/PumpSwap tokens while preserving earliest createdAt", () => {
    const originalLaunchMs = 1_770_000_000_000;
    const laterPoolCreatedMs = 1_770_005_000_000;

    const hafnirGraduated = makeSpotPool({
      canonicalId: `solana:${SOL_MINT_RAY}`,
      address: SOL_MINT_RAY,
      symbol: "HAFGRAD",
      dexId: "pumpswap",
      primaryPoolAddress: POOL_RAY_1,
      origin: "pumpfun",
      graduated: true,
      createdAt: originalLaunchMs,
      updatedAt: 1_770_005_100_000,
    });

    const duplicateExternalDiscovery = makeSpotPool({
      canonicalId: `solana:${SOL_MINT_RAY}`,
      address: SOL_MINT_RAY,
      symbol: "HAFGRAD",
      dexId: "pumpswap",
      primaryPoolAddress: POOL_RAY_1,
      origin: "raydium",
      graduated: true,
      createdAt: laterPoolCreatedMs,
      updatedAt: 1_770_006_000_000,
      buys24h: 420,
      sells24h: 190,
    });

    const externalRaydium = makeSpotPool({
      canonicalId: `solana:${SOL_MINT_MET}`,
      address: SOL_MINT_MET,
      symbol: "EXTRAY",
      dexId: "raydium",
      primaryPoolAddress: POOL_MET_1,
      origin: "raydium",
      graduated: true,
      createdAt: 1_769_500_000_000,
      updatedAt: 1_770_006_000_000,
    });

    const externalOrca = makeSpotPool({
      canonicalId: `solana:${SOL_MINT_ORCA}`,
      address: SOL_MINT_ORCA,
      symbol: "EXTORCA",
      dexId: "orca",
      primaryPoolAddress: POOL_ORCA_1,
      origin: "unknown",
      graduated: true,
      createdAt: 1_769_800_000_000,
      updatedAt: 1_770_006_000_000,
    });

    const buckets = partitionTrenchesStageBuckets({
      catalogGraduatedAssets: [hafnirGraduated],
      discoverAssets: [
        duplicateExternalDiscovery,
        externalRaydium,
        externalOrca,
      ],
    });

    expect(buckets.graduated).toHaveLength(3);
    const mergedHaf = buckets.graduated.find((a) => a.symbol === "HAFGRAD");
    expect(mergedHaf?.createdAt).toBe(originalLaunchMs);
    expect(mergedHaf?.buys24h).toBe(420);
    expect(mergedHaf?.sells24h).toBe(190);
    expect(buckets.graduated.map((a) => a.symbol)).toEqual(
      expect.arrayContaining(["HAFGRAD", "EXTRAY", "EXTORCA"]),
    );
  });
});
