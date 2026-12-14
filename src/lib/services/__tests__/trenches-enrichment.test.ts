import { Connection, PublicKey } from "@solana/web3.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  batchFetchPumpFunBondingCurves,
  CoinGeckoOnchainAdapter,
  computePumpFunBondingCurvePriceUsd,
  PUMP_FUN_BONDING_CURVE_DISCRIMINATOR,
  PUMP_FUN_INITIAL_REAL_TOKEN_RESERVES,
  PUMP_FUN_PROGRAM_ID,
} from "@/lib/market-engine";
import {
  getFreshSolUsdPrice,
  resetDiscoverySyncCooldownForTests,
} from "@/lib/services/external-discovery";

function buildPumpCurveAccountBuffer(params: {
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

describe("Trenches Market Data Enrichment", () => {
  beforeEach(() => {
    resetDiscoverySyncCooldownForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("extracts market_cap_usd for graduated pools without substituting fdv_usd", async () => {
    const adapter = new CoinGeckoOnchainAdapter();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            {
              id: "solana_PoolWithMcap",
              type: "pool",
              attributes: {
                address: "PoolWithMcap111111111111111111111111111111",
                name: "WITHMCAP / SOL",
                base_token_price_usd: "0.5",
                reserve_in_usd: "100000",
                volume_usd: { h24: "50000" },
                market_cap_usd: "5000000",
                fdv_usd: "9000000",
              },
              relationships: {
                base_token: { data: { id: "solana_MintWithMcap111" } },
                quote_token: { data: { id: "solana_So111" } },
                dex: { data: { id: "raydium" } },
              },
            },
            {
              id: "solana_PoolFdvOnly",
              type: "pool",
              attributes: {
                address: "PoolFdvOnly1111111111111111111111111111111",
                name: "FDVONLY / SOL",
                base_token_price_usd: "0.25",
                reserve_in_usd: "60000",
                volume_usd: { h24: "20000" },
                market_cap_usd: null,
                fdv_usd: "7500000",
              },
              relationships: {
                base_token: { data: { id: "solana_MintFdvOnly111" } },
                quote_token: { data: { id: "solana_So111" } },
                dex: { data: { id: "pumpswap" } },
              },
            },
          ],
          included: [
            {
              id: "solana_MintWithMcap111",
              type: "token",
              attributes: { address: "MintWithMcap111", symbol: "WMCP", name: "With Mcap", decimals: 6 },
            },
            {
              id: "solana_MintFdvOnly111",
              type: "token",
              attributes: { address: "MintFdvOnly111", symbol: "FDVO", name: "FDV Only", decimals: 6 },
            },
          ],
        }),
      })),
    );

    const res = await adapter.discoverTokens({ network: "solana", limit: 10 });
    expect(res.status).toBe("live");
    const withMcap = res.data?.find((a) => a.symbol === "WMCP");
    const fdvOnly = res.data?.find((a) => a.symbol === "FDVO");
    expect(withMcap?.marketCapUsd).toBe(5_000_000);
    expect(fdvOnly?.marketCapUsd).toBeNull();
  });

  it("computes Pump.fun bonding-curve USD price accurately and returns null for migrated, zero-reserve, or missing SOL/USD", () => {
    // 30 SOL virtual, 1,000,000,000 tokens (6 decimals -> 1e15 base units) => 30 / 1e9 = 3e-8 SOL/token
    // At $200/SOL => $0.000006/token
    const price = computePumpFunBondingCurvePriceUsd({
      virtualSolReserves: BigInt("30000000000"),
      virtualTokenReserves: BigInt("1000000000000000"),
      tokenDecimals: 6,
      solUsdPrice: 200,
      complete: false,
    });
    expect(price).toBeCloseTo(0.000006, 10);

    // Migrated curve -> null
    expect(
      computePumpFunBondingCurvePriceUsd({
        virtualSolReserves: BigInt("30000000000"),
        virtualTokenReserves: BigInt("1000000000000000"),
        tokenDecimals: 6,
        solUsdPrice: 200,
        complete: true,
      }),
    ).toBeNull();

    // Missing SOL/USD -> null
    expect(
      computePumpFunBondingCurvePriceUsd({
        virtualSolReserves: BigInt("30000000000"),
        virtualTokenReserves: BigInt("1000000000000000"),
        tokenDecimals: 6,
        solUsdPrice: null,
        complete: false,
      }),
    ).toBeNull();

    // Zero reserves -> null
    expect(
      computePumpFunBondingCurvePriceUsd({
        virtualSolReserves: BigInt(0),
        virtualTokenReserves: BigInt("1000000000000000"),
        tokenDecimals: 6,
        solUsdPrice: 200,
        complete: false,
      }),
    ).toBeNull();
  });

  it("batch-fetches bonding curves with a single getMultipleAccountsInfo call and skips invalid/malformed/wrong-owner accounts", async () => {
    const validMint = "F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4";
    const missingMint = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
    const wrongOwnerMint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    const malformedMint = "So11111111111111111111111111111111111111112";

    const validBuf = buildPumpCurveAccountBuffer({
      virtualTokenReserves: BigInt("800000000000000"),
      virtualSolReserves: BigInt("45000000000"),
      realTokenReserves: PUMP_FUN_INITIAL_REAL_TOKEN_RESERVES / BigInt(2),
      realSolReserves: BigInt("15000000000"),
      tokenTotalSupply: BigInt("1000000000000000"),
      complete: false,
    });

    const getMultipleAccountsInfo = vi.fn(async () => [
      { owner: PUMP_FUN_PROGRAM_ID, data: validBuf },
      null,
      { owner: new PublicKey("11111111111111111111111111111111"), data: validBuf },
      { owner: PUMP_FUN_PROGRAM_ID, data: new Uint8Array(10) },
    ]);

    const fakeConn = { getMultipleAccountsInfo } as unknown as Connection;

    const results = await batchFetchPumpFunBondingCurves(
      [validMint, missingMint, wrongOwnerMint, malformedMint, "not-a-pubkey"],
      { connection: fakeConn, maxBatchSize: 10 },
    );

    expect(getMultipleAccountsInfo).toHaveBeenCalledTimes(1);
    expect(results).toHaveLength(1);
    expect(results[0]!.address).toBe(validMint);
    expect(results[0]!.decoded.progressPct).toBe(50);
    expect(results[0]!.decoded.complete).toBe(false);
  });

  it("enforces SOL/USD freshness and returns null when snapshot is stale", async () => {
    const { marketDataEngine } = await import("@/lib/market-engine");
    const nowMs = Date.parse("2026-12-14T13:00:00.000Z");

    vi.spyOn(marketDataEngine, "getMarketSnapshot").mockResolvedValueOnce({
      status: "live",
      providerName: "CoinGecko",
      unavailableReason: null,
      cached: true,
      fetchedAt: nowMs - 10 * 60 * 1000, // 10 minutes old (> 5m maxAge)
      data: {
        volume24hUsd: 1_000_000,
        marketCapUsd: 100_000_000,
        nativePricesUsd: { sol: 210 },
        spotAssets: [
          {
            kind: "spot",
            canonicalId: "spot:solana:solana",
            network: "solana",
            address: "solana",
            addressNormalized: "solana",
            name: "Solana",
            symbol: "SOL",
            decimals: 9,
            metadata: { logoUrl: null, coingeckoId: "solana" },
            primaryPoolAddress: null,
            dexId: null,
            priceUsd: 210,
            liquidityUsd: null,
            volume24hUsd: null,
            change24hPct: null,
            provider: "CoinGecko",
            updatedAt: nowMs - 10 * 60 * 1000,
          },
        ],
      },
    });

    const stalePrice = await getFreshSolUsdPrice({ nowMs });
    expect(stalePrice).toBeNull();
  });

  it("prefers fresh nativePricesUsd.SOL and rejects missing, zero, negative, or NaN values", async () => {
    const { marketDataEngine } = await import("@/lib/market-engine");
    const nowMs = Date.parse("2026-12-14T13:30:00.000Z");

    // 1. Fresh nativePricesUsd.SOL is preferred over spotAssets
    resetDiscoverySyncCooldownForTests();
    vi.spyOn(marketDataEngine, "getMarketSnapshot").mockResolvedValueOnce({
      status: "live",
      providerName: "CoinGecko",
      unavailableReason: null,
      cached: false,
      fetchedAt: nowMs - 30_000,
      data: {
        volume24hUsd: 1_000_000,
        marketCapUsd: 100_000_000,
        nativePricesUsd: { SOL: 225.5 },
        spotAssets: [
          {
            kind: "spot",
            canonicalId: "spot:solana:solana",
            network: "solana",
            address: "solana",
            addressNormalized: "solana",
            name: "Solana",
            symbol: "SOL",
            decimals: 9,
            metadata: { logoUrl: null, coingeckoId: "solana" },
            primaryPoolAddress: null,
            dexId: null,
            priceUsd: 210,
            liquidityUsd: null,
            volume24hUsd: null,
            change24hPct: null,
            provider: "CoinGecko",
            updatedAt: nowMs - 30_000,
          },
        ],
      },
    });
    expect(await getFreshSolUsdPrice({ nowMs })).toBe(225.5);

    // 2. Missing nativePricesUsd.SOL & empty spotAssets -> null
    resetDiscoverySyncCooldownForTests();
    vi.spyOn(marketDataEngine, "getMarketSnapshot").mockResolvedValueOnce({
      status: "live",
      providerName: "CoinGecko",
      unavailableReason: null,
      cached: false,
      fetchedAt: nowMs - 10_000,
      data: {
        volume24hUsd: 1_000_000,
        marketCapUsd: 100_000_000,
        nativePricesUsd: {},
        spotAssets: [],
      },
    });
    expect(await getFreshSolUsdPrice({ nowMs })).toBeNull();

    // 3. Zero, negative, and NaN nativePricesUsd.SOL -> null
    for (const invalidSol of [0, -15, Number.NaN]) {
      resetDiscoverySyncCooldownForTests();
      vi.spyOn(marketDataEngine, "getMarketSnapshot").mockResolvedValueOnce({
        status: "live",
        providerName: "CoinGecko",
        unavailableReason: null,
        cached: false,
        fetchedAt: nowMs - 10_000,
        data: {
          volume24hUsd: 1_000_000,
          marketCapUsd: 100_000_000,
          nativePricesUsd: { SOL: invalidSol },
          spotAssets: [],
        },
      });
      expect(await getFreshSolUsdPrice({ nowMs })).toBeNull();
    }
  });
});
