import { describe, expect, it } from "vitest";
import bs58 from "bs58";
import { isConfirmedGraduatedSpotAsset, type SpotAsset } from "@/lib/market-engine";
import { partitionTrenchesStageBuckets } from "@/features/markets/lib/trenches-lifecycle";
import {
  adaptWebhookPayloadItem,
  PUMP_FUN_MIGRATE_DISCRIMINATOR,
  PUMP_SWAP_CREATE_POOL_DISCRIMINATOR,
} from "../helius-webhook-adapter";

const PUMP_FUN_PROGRAM = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const PUMP_SWAP_PROGRAM = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";
const SAMPLE_MINT = "CM65K38bqGePYkNQBjGRRDYMhyxgh9xTQg2HPQTFpump";
const SAMPLE_POOL = "3qCiZdvg6GeU9jr3f57het9FDVuKej4zv5ZeJhmDmpXL";

function makeSpot(overrides: Partial<SpotAsset> = {}): SpotAsset {
  return {
    kind: "spot",
    canonicalId: `spot:solana:${SAMPLE_MINT}`,
    network: "solana",
    address: SAMPLE_MINT,
    addressNormalized: SAMPLE_MINT,
    name: "Joined Pois Worldwide",
    symbol: "MichaelLinwpd",
    decimals: 6,
    metadata: { logoUrl: null, verified: false },
    primaryPoolAddress: SAMPLE_POOL,
    dexId: "pumpswap",
    origin: "pumpfun",
    priceUsd: 0.01,
    marketCapUsd: 100_000,
    liquidityUsd: 50_000,
    liquidityType: "amm_pool",
    volume24hUsd: 200_000,
    change24hPct: 12,
    graduated: true,
    bondingCurve: null,
    provider: "HAFNIR Catalog",
    verificationSummary: {
      verificationStatus: "verified",
      tradabilityStatus: "tradable",
      riskStatus: "low",
    },
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_100_000,
    ...overrides,
  };
}

describe("Graduated Pipeline Audit Fixes", () => {
  it("1. allows confirmed graduated Pump.fun assets with a valid pool even when dexId still says pumpfun, while rejecting poolless or <100% curves", () => {
    const stalePlatformAsset = makeSpot({
      dexId: "pumpfun",
      graduated: true,
      primaryPoolAddress: SAMPLE_POOL,
      bondingCurve: {
        program: "pump-fun",
        progressPct: 100,
        virtualSolReserves: "0",
        virtualTokenReserves: "0",
        realSolReserves: null,
        realTokenReserves: null,
        graduated: true,
        pumpSwapPoolAddress: SAMPLE_POOL,
        updatedAt: 1_700_000_100_000,
      },
    });
    expect(isConfirmedGraduatedSpotAsset(stalePlatformAsset)).toBe(true);

    const poollessGraduated = makeSpot({
      dexId: "pumpswap",
      graduated: true,
      primaryPoolAddress: null,
    });
    expect(isConfirmedGraduatedSpotAsset(poollessGraduated)).toBe(false);

    const staleMidCurve = makeSpot({
      dexId: "pump-fun",
      graduated: true,
      primaryPoolAddress: "CurvePool111111111111111111111111111111111",
      bondingCurve: {
        program: "pump-fun",
        progressPct: 50,
        virtualSolReserves: "0",
        virtualTokenReserves: "0",
        realSolReserves: null,
        realTokenReserves: null,
        graduated: true,
        pumpSwapPoolAddress: null,
        updatedAt: 1_700_000_100_000,
      },
    });
    expect(isConfirmedGraduatedSpotAsset(staleMidCurve)).toBe(false);
  });

  it("2. prioritizes verified catalog graduations above generic GeckoTerminal trending pools in partitionTrenchesStageBuckets", () => {
    const verifiedGrad = makeSpot({
      canonicalId: "spot:solana:2cXmRNq4K36G1SmbqTLzKSvWC5dcoTGc8rVzYiUfXM6s",
      address: "2cXmRNq4K36G1SmbqTLzKSvWC5dcoTGc8rVzYiUfXM6s",
      symbol: "ROYALTIG",
      updatedAt: 1_700_000_000_000,
    });
    const genericTrending = makeSpot({
      canonicalId: "spot:solana:3ChpFbYMcyudZSMdV9LJSvujYPDVQsAsmMzkf7GyGakc",
      address: "3ChpFbYMcyudZSMdV9LJSvujYPDVQsAsmMzkf7GyGakc",
      symbol: "AI",
      dexId: "meteora-damm-v2",
      origin: "meteora",
      updatedAt: 1_700_000_999_000,
    });

    const buckets = partitionTrenchesStageBuckets({
      catalogGraduatedAssets: [verifiedGrad],
      discoverAssets: [genericTrending],
      catalogGraduatedAtByCanonical: new Map([
        [verifiedGrad.canonicalId, 1_700_000_000_000],
      ]),
    });

    expect(buckets.graduated.map((a) => a.symbol)).toEqual(["ROYALTIG", "AI"]);
  });

  it("3. ingests Helius Enhanced Pump.fun migrate + PumpSwap create_pool transactions as curve_graduated", async () => {
    const payload = {
      signature:
        "5GradSig11111111111111111111111111111111111111111111111111111111",
      type: "SWAP",
      source: "PUMP_FUN",
      timestamp: 1_765_965_000,
      tokenTransfers: [
        {
          mint: SAMPLE_MINT,
          tokenAmount: 206900000,
        },
      ],
      instructions: [
        {
          programId: PUMP_FUN_PROGRAM,
          data: bs58.encode(PUMP_FUN_MIGRATE_DISCRIMINATOR),
          accounts: [
            "Global1111111111111111111111111111111111111",
            "Withdraw11111111111111111111111111111111111",
            SAMPLE_MINT,
          ],
          innerInstructions: [
            {
              programId: PUMP_SWAP_PROGRAM,
              data: bs58.encode(PUMP_SWAP_CREATE_POOL_DISCRIMINATOR),
              accounts: [SAMPLE_POOL],
            },
          ],
        },
      ],
    };

    const res = await adaptWebhookPayloadItem(payload, {
      skipMetadataFetch: true,
    });

    expect(res.kind).toBe("normalized");
    if (res.kind === "normalized") {
      expect(res.event.eventType).toBe("curve_graduated");
      expect(res.event.token.address).toBe(SAMPLE_MINT);
      expect(res.event.token.bondingCurveProgressPct).toBe(100);
      expect(res.event.pool?.dexId).toBe("pumpswap");
      expect(res.event.pool?.poolAddress).toBe(SAMPLE_POOL);
    }
  });
});
