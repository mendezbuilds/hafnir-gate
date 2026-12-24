import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { getTrenchesLifecycleInfo } from "@/features/markets/lib/trenches-lifecycle";
import type { BondingCurveState, SpotAsset } from "../types";
import { isExecutionEligibleSpotAsset } from "../graduation";

function makeCurve(overrides: Partial<BondingCurveState> = {}): BondingCurveState {
  return {
    program: "pump-fun",
    progressPct: 24.5,
    virtualSolReserves: "30000000000",
    virtualTokenReserves: "800000000000000",
    realSolReserves: "10000000000",
    realTokenReserves: "700000000000000",
    graduated: false,
    pumpSwapPoolAddress: null,
    updatedAt: Date.now(),
    ...overrides,
  };
}

function makeSpotAsset(overrides: Partial<SpotAsset> = {}): SpotAsset {
  return {
    kind: "spot",
    canonicalId: "spot:solana:mint_1",
    network: "solana",
    address: "So11111111111111111111111111111111111111112",
    addressNormalized: "So11111111111111111111111111111111111111112",
    symbol: "TST",
    name: "Test Token",
    decimals: 9,
    metadata: { logoUrl: null },
    priceUsd: 0.001,
    marketCapUsd: 100000,
    liquidityUsd: 25000,
    volume24hUsd: 5000,
    change24hPct: 12,
    dexId: "meteora_dbc",
    primaryPoolAddress: "11111111111111111111111111111111",
    origin: "hafnir_bonding",
    graduated: false,
    bondingCurve: makeCurve({ progressPct: 24.5, graduated: false }),
    verificationSummary: {
      verificationStatus: "verified",
      tradabilityStatus: "tradable",
      riskStatus: "low",
    },
    provider: "meteora_dbc",
    updatedAt: Date.now(),
    ...overrides,
  };
}

describe("Frontend DBC Execution Eligibility & Lifecycle Labels", () => {
  it("marks valid ungraduated hafnir_bonding asset as executable with Meteora DBC label", async () => {
    const pool = (await Keypair.generate()).publicKey.toBase58();
    const asset = makeSpotAsset({
      origin: "hafnir_bonding",
      dexId: "meteora_dbc",
      primaryPoolAddress: pool,
      graduated: false,
      bondingCurve: makeCurve({ progressPct: 35, graduated: false }),
    });

    expect(isExecutionEligibleSpotAsset(asset)).toBe(true);
    const info = getTrenchesLifecycleInfo(asset);
    expect(info.executionSupported).toBe(true);
    expect(info.venueLabel).toBe("Meteora DBC");
    expect(info.routeLabel).toBe("Meteora DBC Bonding Curve");
  });

  it("rejects hafnir_bonding asset when pool address and bonding state are both missing", () => {
    const asset = makeSpotAsset({
      origin: "hafnir_bonding",
      dexId: "hafnir",
      primaryPoolAddress: null,
      graduated: false,
      bondingCurve: null,
    });

    expect(isExecutionEligibleSpotAsset(asset)).toBe(false);
    const info = getTrenchesLifecycleInfo(asset);
    expect(info.executionSupported).toBe(false);
    expect(info.routeLabel).toBe("Bonding Curve (Execution Unsupported)");
  });

  it("routes graduated HAFNIR asset to Jupiter Aggregator", async () => {
    const dammPool = (await Keypair.generate()).publicKey.toBase58();
    const asset = makeSpotAsset({
      origin: "hafnir_bonding",
      dexId: "meteora_damm_v2",
      primaryPoolAddress: dammPool,
      graduated: true,
      bondingCurve: makeCurve({
        progressPct: 100,
        graduated: true,
        pumpSwapPoolAddress: dammPool,
      }),
    });

    expect(isExecutionEligibleSpotAsset(asset)).toBe(true);
    const info = getTrenchesLifecycleInfo(asset);
    expect(info.stage).toBe("graduated");
    expect(info.routeLabel).toBe("Jupiter Aggregator · Migrated Pool");
  });

  it("preserves Pump.fun bonding eligibility and blocks unsupported ungraduated venues", async () => {
    const pumpPool = (await Keypair.generate()).publicKey.toBase58();
    const pumpAsset = makeSpotAsset({
      origin: "pumpfun",
      dexId: "pumpfun",
      primaryPoolAddress: pumpPool,
      graduated: false,
      bondingCurve: makeCurve({ progressPct: 40, graduated: false }),
    });
    expect(isExecutionEligibleSpotAsset(pumpAsset)).toBe(true);

    const unsupportedAsset = makeSpotAsset({
      origin: "raydium_launchlab" as never,
      dexId: "raydium_launchlab",
      primaryPoolAddress: pumpPool,
      graduated: false,
      bondingCurve: null,
    });
    expect(isExecutionEligibleSpotAsset(unsupportedAsset)).toBe(false);
  });
});
