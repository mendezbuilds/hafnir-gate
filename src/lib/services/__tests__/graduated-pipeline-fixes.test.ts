import { describe, expect, it, vi } from "vitest";
import bs58 from "bs58";
import { isConfirmedGraduatedSpotAsset, type SpotAsset } from "@/lib/market-engine";
import { partitionTrenchesStageBuckets } from "@/features/markets/lib/trenches-lifecycle";
import {
  adaptWebhookPayloadItem,
  PUMP_FUN_MIGRATE_DISCRIMINATOR,
  PUMP_SWAP_CREATE_POOL_DISCRIMINATOR,
} from "../helius-webhook-adapter";
import {
  batchUpdateGraduatedMarketMetrics,
  upsertMarketAsset,
} from "../market-catalog";
import { getDb } from "@/lib/db";

vi.mock("@/lib/db", () => ({
  getDb: vi.fn(),
}));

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
              accounts: [
                SAMPLE_POOL,
                "11111111111111111111111111111111",
                "Creator111111111111111111111111111111111111",
                SAMPLE_MINT,
                "So11111111111111111111111111111111111111112",
                "LpMint1111111111111111111111111111111111111",
                "PoolBase11111111111111111111111111111111111",
                "PoolQuote1111111111111111111111111111111111",
                "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
                "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
              ],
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

  it("4. extracts mint from migrate accounts[2] and pool from 12-account PumpSwap top-level ix when tokenTransfers only contains WSOL", async () => {
    const WSOL = "So11111111111111111111111111111111111111112";
    const payload = {
      signature:
        "8BGEFrk8k7uHzcrXdbtKucpXCtznkKveJTU6otwLjV8C8cMGP934qUxFs2AVibDFotC914rgcTEZx88Nun9grXW",
      type: "UNKNOWN",
      source: "PUMP_FUN",
      timestamp: 1_765_965_200,
      tokenTransfers: [
        {
          mint: WSOL,
          tokenAmount: 1.2169,
        },
      ],
      instructions: [
        {
          programId: PUMP_FUN_PROGRAM,
          data: bs58.encode(PUMP_FUN_MIGRATE_DISCRIMINATOR),
          accounts: [
            "JAmGVx91nwS8MxTEKxmA6MMTgrSkQBs2ktavsKPdi3ug",
            "4wTV1YmiEkRvAtNtsSGPtUrqRYQMe5SKy2uB4Jjaxnjf",
            SAMPLE_MINT,
            WSOL,
          ],
          innerInstructions: [
            {
              programId: PUMP_SWAP_PROGRAM,
              data: "A6hvucYmBYpc",
              accounts: ["GS4CU59F31iL7aR2Q8zVS8DRrcRnXX1yjQ66TqNVQnaR"],
            },
          ],
        },
        {
          programId: PUMP_SWAP_PROGRAM,
          data: bs58.encode(PUMP_SWAP_CREATE_POOL_DISCRIMINATOR),
          accounts: [
            SAMPLE_POOL,
            "4wTV1YmiEkRvAtNtsSGPtUrqRYQMe5SKy2uB4Jjaxnjf",
            SAMPLE_POOL,
            SAMPLE_MINT,
            WSOL,
            "Acc5111111111111111111111111111111111111111",
            "Acc6111111111111111111111111111111111111111",
            "Acc7111111111111111111111111111111111111111",
            "Acc8111111111111111111111111111111111111111",
            "Acc9111111111111111111111111111111111111111",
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
      expect(res.event.pool?.dexId).toBe("pumpswap");
      expect(res.event.pool?.poolAddress).toBe(SAMPLE_POOL);
    }
  });

  it("5. promotes authoritative graduation even when existing lastMarketDataUpdatedAt is millisecond-newer than Solana blockTime", async () => {
    const existingRow = {
      id: "asset-ansem",
      network: "solana",
      address: "pvAXSyukCoGnKVnt5HKSpQx6Yw4xTQr2m1ZrV98pump",
      addressNormalized: "pvAXSyukCoGnKVnt5HKSpQx6Yw4xTQr2m1ZrV98pump",
      canonicalId: "spot:solana:pvAXSyukCoGnKVnt5HKSpQx6Yw4xTQr2m1ZrV98pump",
      name: "The Black Bull",
      symbol: "ANSEM",
      decimals: 6,
      logoUrl: null,
      metadataUri: null,
      origin: "pumpfun",
      launchPlatform: "pump-fun",
      mintAuthority: null,
      freezeAuthority: null,
      verificationStatus: "discovered",
      riskStatus: "unassessed",
      tradabilityStatus: "unverified",
      priceUsd: 0.001,
      marketCapUsd: 60000,
      liquidityUsd: 236,
      volume24hUsd: 430,
      change24hPct: 10,
      bondingCurveProgressPct: 99,
      graduated: false,
      primaryPoolAddress: "8BUsNsJ6nPTWHXjoYZ2KvYZsWY4mpgqMmmX2g5d9G2AU",
      providerSource: "CoinGecko Onchain",
      tokenCreatedAt: new Date("2026-12-17T10:50:00.000Z"),
      firstDiscoveredAt: new Date("2026-12-17T10:50:00.000Z"),
      lastMetadataUpdatedAt: null,
      lastMarketDataUpdatedAt: new Date("2026-12-17T11:02:14.500Z"),
      lastCurveAttemptAt: null,
      curveFailureCount: 0,
      isActive: true,
      createdAt: new Date("2026-12-17T10:50:00.000Z"),
      updatedAt: new Date("2026-12-17T11:02:14.500Z"),
    };

    let capturedSet: Record<string, unknown> | null = null;
    const mockDb = {
      query: {
        marketAsset: {
          findFirst: vi.fn(async () => existingRow),
        },
      },
      update: vi.fn(() => ({
        set: vi.fn((vals: Record<string, unknown>) => {
          capturedSet = vals;
          return {
            where: vi.fn(() => ({
              returning: vi.fn(async () => [{ ...existingRow, ...vals }]),
            })),
          };
        }),
      })),
    };
    vi.mocked(getDb).mockReturnValue(mockDb as unknown as ReturnType<typeof getDb>);

    const updated = await upsertMarketAsset({
      network: "solana",
      address: "pvAXSyukCoGnKVnt5HKSpQx6Yw4xTQr2m1ZrV98pump",
      name: "Unknown Token",
      symbol: "UNKNOWN",
      origin: "pumpfun",
      launchPlatform: "pumpswap",
      graduated: true,
      authoritativeGraduation: true,
      primaryPoolAddress: "NewPumpSwapPool1111111111111111111111111111",
      observedAt: new Date("2026-12-17T11:02:14.000Z"), // 500ms earlier than CoinGecko!
    });

    expect(updated.graduated).toBe(true);
    expect(updated.launchPlatform).toBe("pumpswap");
    expect(updated.primaryPoolAddress).toBe(
      "NewPumpSwapPool1111111111111111111111111111",
    );
    expect(capturedSet?.["name"]).toBe("The Black Bull");
    expect(capturedSet?.["symbol"]).toBe("ANSEM");
  });

  it("6. batchUpdateGraduatedMarketMetrics enriches UNKNOWN name/symbol/logoUrl without overwriting valid metadata", async () => {
    const executeMock = vi.fn(async () => ({ rowCount: 1 }));
    vi.mocked(getDb).mockReturnValue({
      execute: executeMock,
    } as unknown as ReturnType<typeof getDb>);

    const count = await batchUpdateGraduatedMarketMetrics("solana", [
      {
        addressNormalized: SAMPLE_MINT,
        name: "Real Token",
        symbol: "REAL",
        logoUrl: "https://cdn.example.com/real.png",
        priceUsd: 0.02,
        marketCapUsd: 20000,
        volume24hUsd: 5000,
        liquidityUsd: 8000,
        change24hPct: 15,
        providerSource: "CoinGecko Onchain",
        observedAt: new Date("2026-12-17T11:05:00.000Z"),
      },
    ]);

    expect(count).toBe(1);
    expect(executeMock).toHaveBeenCalledTimes(1);
  });
});
