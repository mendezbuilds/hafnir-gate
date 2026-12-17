import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  computePumpFunBondingCurveLiquidityUsd,
  computePumpFunBondingCurveMarketCapUsd,
  computePumpFunBondingCurvePriceUsd,
  decodePumpFunBondingCurveAccount,
  PUMP_FUN_BONDING_CURVE_DISCRIMINATOR,
  type SpotAsset,
} from "@/lib/market-engine";
import {
  enrichSpotAssetsWithActivityCache,
  fetchSolanaTokenActivityBatch,
  resetBondingActivityCacheForTests,
} from "../bonding-activity-engine";

function buildCurveBuffer(params: {
  virtualTokenReserves: bigint;
  virtualSolReserves: bigint;
  realTokenReserves: bigint;
  realSolReserves: bigint;
  tokenTotalSupply: bigint;
  complete: boolean;
}): Uint8Array {
  const buf = new Uint8Array(0x31);
  buf.set(PUMP_FUN_BONDING_CURVE_DISCRIMINATOR, 0);
  const view = new DataView(buf.buffer);
  view.setBigUint64(0x08, params.virtualTokenReserves, true);
  view.setBigUint64(0x10, params.virtualSolReserves, true);
  view.setBigUint64(0x18, params.realTokenReserves, true);
  view.setBigUint64(0x20, params.realSolReserves, true);
  view.setBigUint64(0x28, params.tokenTotalSupply, true);
  buf[0x30] = params.complete ? 1 : 0;
  return buf;
}

describe("Pump.fun Bonding Data Engine", () => {
  beforeEach(() => {
    resetBondingActivityCacheForTests();
    vi.restoreAllMocks();
  });

  it("computes on-chain price, liquidity, progress, and verified market cap for active curves", () => {
    const raw = buildCurveBuffer({
      virtualTokenReserves: BigInt("800000000000000"), // 800M tokens
      virtualSolReserves: BigInt("40000000000"), // 40 SOL
      realTokenReserves: BigInt("396550000000000"), // ~50% sold
      realSolReserves: BigInt("10000000000"), // 10 SOL
      tokenTotalSupply: BigInt("1000000000000000"), // 1B tokens @ 6 decimals
      complete: false,
    });

    const decoded = decodePumpFunBondingCurveAccount(raw);
    expect(decoded).not.toBeNull();
    expect(decoded?.complete).toBe(false);
    expect(decoded?.progressPct).toBe(50);

    const solUsdPrice = 200;
    const priceUsd = computePumpFunBondingCurvePriceUsd({
      virtualSolReserves: decoded!.virtualSolReserves,
      virtualTokenReserves: decoded!.virtualTokenReserves,
      tokenDecimals: 6,
      solUsdPrice,
      complete: decoded!.complete,
    });
    expect(priceUsd).toBeCloseTo(0.00001, 10);

    const liquidityUsd = computePumpFunBondingCurveLiquidityUsd({
      realSolReserves: decoded!.realSolReserves,
      solUsdPrice,
      complete: decoded!.complete,
    });
    expect(liquidityUsd).toBe(2000);

    const marketCapUsd = computePumpFunBondingCurveMarketCapUsd({
      priceUsd,
      tokenTotalSupply: decoded!.tokenTotalSupply,
      tokenDecimals: 6,
      complete: decoded!.complete,
    });
    expect(marketCapUsd).toBeCloseTo(10_000, 2);
  });

  it("returns null curve price, liquidity, and market cap for completed curves and malformed accounts", () => {
    const completed = decodePumpFunBondingCurveAccount(
      buildCurveBuffer({
        virtualTokenReserves: BigInt(0),
        virtualSolReserves: BigInt(0),
        realTokenReserves: BigInt(0),
        realSolReserves: BigInt(0),
        tokenTotalSupply: BigInt("1000000000000000"),
        complete: true,
      }),
    );
    expect(completed?.complete).toBe(true);
    expect(completed?.progressPct).toBe(100);
    expect(
      computePumpFunBondingCurveMarketCapUsd({
        priceUsd: 0.00001,
        tokenTotalSupply: completed!.tokenTotalSupply,
        tokenDecimals: 6,
        complete: true,
      }),
    ).toBeNull();

    expect(decodePumpFunBondingCurveAccount(new Uint8Array(10))).toBeNull();
    expect(
      computePumpFunBondingCurveMarketCapUsd({
        priceUsd: null,
        tokenTotalSupply: BigInt("1000000000000000"),
        tokenDecimals: 6,
        complete: false,
      }),
    ).toBeNull();
  });

  it("batches DexScreener activity, never substitutes FDV for marketCap, and preserves null when absent", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify([
          {
            chainId: "solana",
            dexId: "pumpfun",
            pairAddress: "PairActive111",
            baseToken: { address: "MintActive111" },
            priceUsd: "0.000025",
            fdv: 99_999, // Must NEVER be substituted for marketCap
            volume: { h24: 42_500 },
            txns: { h24: { buys: 210, sells: 85 } },
            priceChange: { h24: 34.5 },
            liquidity: { usd: 6_200 },
            info: { imageUrl: "https://cdn.example.com/active.png" },
          },
          {
            chainId: "solana",
            dexId: "pumpfun",
            pairAddress: "PairNoTxns222",
            baseToken: { address: "MintNoTxns222" },
            priceUsd: "0.00001",
            marketCap: 12_000,
          },
        ]),
        { status: 200 },
      );
    });

    const activity = await fetchSolanaTokenActivityBatch(
      ["MintActive111", "MintNoTxns222"],
      { nowMs: 1_750_000_000_000, fetchImpl: fetchMock as unknown as typeof fetch },
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const active = activity.get("MintActive111");
    expect(active?.volume24hUsd).toBe(42_500);
    expect(active?.buys24h).toBe(210);
    expect(active?.sells24h).toBe(85);
    expect(active?.change24hPct).toBe(34.5);
    expect(active?.marketCapUsd).toBeNull(); // FDV was ignored

    const noTxns = activity.get("MintNoTxns222");
    expect(noTxns?.marketCapUsd).toBe(12_000);
    expect(noTxns?.volume24hUsd).toBeNull();
    expect(noTxns?.buys24h).toBeNull();
    expect(noTxns?.sells24h).toBeNull();

    const baseSpot: SpotAsset = {
      kind: "spot",
      canonicalId: "spot:solana:MintActive111",
      network: "solana",
      address: "MintActive111",
      addressNormalized: "MintActive111",
      name: "Active",
      symbol: "ACT",
      decimals: 6,
      metadata: { logoUrl: null },
      primaryPoolAddress: null,
      dexId: "pumpfun",
      priceUsd: 0.000025,
      liquidityUsd: 6_200,
      volume24hUsd: 42_500,
      change24hPct: 34.5,
      provider: "Solana RPC",
      updatedAt: 1_750_000_000_000,
    };

    const enriched = enrichSpotAssetsWithActivityCache(
      [baseSpot],
      1_750_000_010_000,
    );
    expect(enriched[0]?.buys24h).toBe(210);
    expect(enriched[0]?.sells24h).toBe(85);
    expect(enriched[0]?.metadata.logoUrl).toBe(
      "https://cdn.example.com/active.png",
    );
  });
});
