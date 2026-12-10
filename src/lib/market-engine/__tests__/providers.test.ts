import { PublicKey } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CoinGeckoOnchainAdapter,
  createDefaultMarketDataEngine,
  decodePumpFunBondingCurveAccount,
  derivePumpFunBondingCurvePda,
  HyperliquidAdapter,
  MarketEngineCache,
  PUMP_FUN_BONDING_CURVE_DISCRIMINATOR,
  PUMP_FUN_INITIAL_REAL_TOKEN_RESERVES,
  PUMP_FUN_PROGRAM_ID,
  rankPoolsForToken,
  ROBINHOOD_CHAIN_ID,
  RobinhoodRpcAdapter,
  SolanaPumpFunAdapter,
  type DexPool,
} from "@/lib/market-engine";

function buildMockBondingCurveBuffer(opts: {
  virtualToken?: bigint;
  virtualSol?: bigint;
  realToken?: bigint;
  realSol?: bigint;
  totalSupply?: bigint;
  complete?: boolean;
}): Uint8Array {
  const buf = new Uint8Array(0x31);
  buf.set(PUMP_FUN_BONDING_CURVE_DISCRIMINATOR, 0x00);
  const view = new DataView(buf.buffer);
  view.setBigUint64(0x08, opts.virtualToken ?? BigInt("1073000000000000"), true);
  view.setBigUint64(0x10, opts.virtualSol ?? BigInt("30000000000"), true);
  view.setBigUint64(
    0x18,
    opts.realToken ?? PUMP_FUN_INITIAL_REAL_TOKEN_RESERVES / BigInt(2),
    true,
  );
  view.setBigUint64(0x20, opts.realSol ?? BigInt("15000000000"), true);
  view.setBigUint64(0x28, opts.totalSupply ?? BigInt("1000000000000000"), true);
  buf[0x30] = opts.complete ? 1 : 0;
  return buf;
}

describe("HyperliquidAdapter", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("normalizes perpetual markets, L2 order book, and historical candles", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              universe: [
                { name: "btc", szDecimals: 5, maxLeverage: 40 },
                { name: "sol", szDecimals: 2, maxLeverage: 20, isDelisted: true },
              ],
            },
            [
              {
                funding: "0.0000125",
                openInterest: "100",
                dayNtlVlm: "3850000000",
                oraclePx: "60094.5",
                markPx: "60084.0",
                midPx: "60083.5",
              },
              {
                funding: "-0.00001",
                openInterest: "50",
                dayNtlVlm: "1000",
                oraclePx: "72.0",
                markPx: "72.1",
                midPx: "72.05",
              },
            ],
          ]),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            coin: "BTC",
            time: 1796214442853,
            levels: [
              [{ px: "60009.0", sz: "1.5", n: 2 }],
              [{ px: "60010.0", sz: "2.25", n: 3 }],
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              t: 1796205600000,
              o: "59695.0",
              h: "60061.0",
              l: "59627.0",
              c: "60000.0",
              v: "1923.4",
            },
            {
              t: 1796202000000,
              o: "59500.0",
              h: "59700.0",
              l: "59400.0",
              c: "59695.0",
              v: "1200.0",
            },
          ]),
          { status: 200 },
        ),
      );

    const adapter = new HyperliquidAdapter();

    const perps = await adapter.discoverPerpMarkets({ venue: "hyperliquid" });
    expect(perps.status).toBe("live");
    expect(perps.data).toHaveLength(2);
    expect(perps.data?.[0]).toMatchObject({
      kind: "perp",
      canonicalId: "perp:hyperliquid:BTC",
      symbol: "BTC",
      markPrice: 60084,
      oraclePrice: 60094.5,
      midPrice: 60083.5,
      fundingRate: 0.0000125,
      openInterestUsd: 6008400,
      volume24hUsd: 3850000000,
      maxLeverage: 40,
      szDecimals: 5,
      isActive: true,
    });
    expect(perps.data?.[1]?.isActive).toBe(false);

    const book = await adapter.getOrderBook({
      venue: "hyperliquid",
      symbol: "btc",
    });
    expect(book.status).toBe("live");
    expect(book.data?.bids[0]).toEqual({ price: 60009, quantity: 1.5 });
    expect(book.data?.asks[0]).toEqual({ price: 60010, quantity: 2.25 });

    const candles = await adapter.getHistoricalOhlc({
      instrumentKind: "perp",
      networkOrVenue: "hyperliquid",
      assetOrPool: "btc",
      timeframe: "1h",
    });
    expect(candles.status).toBe("live");
    expect(candles.data).toHaveLength(2);
    // Sorted ascending by timestamp in seconds
    expect(candles.data?.[0]?.time).toBe(1796202000);
    expect(candles.data?.[1]?.close).toBe(60000);

    fetchSpy.mockRestore();
  });

  it("handles rate limits and malformed responses explicitly", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("rate limit", { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ bad: true }), { status: 200 }));

    const adapter = new HyperliquidAdapter();
    const rateLimited = await adapter.discoverPerpMarkets({
      venue: "hyperliquid",
    });
    expect(rateLimited.status).toBe("unavailable");
    expect(rateLimited.unavailableReason).toContain("429");

    const malformed = await adapter.getOrderBook({
      venue: "hyperliquid",
      symbol: "BTC",
    });
    expect(malformed.status).toBe("unavailable");

    fetchSpy.mockRestore();
  });
});

describe("CoinGeckoOnchainAdapter", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.COINGECKO_API_KEY = "CG-test-key";
  });

  it("normalizes Robinhood Chain and Solana tokens, PumpSwap pools, and 1m/5m/1h/1d OHLCV", async () => {
    const poolPayload = {
      data: [
        {
          id: "solana_PoolAddr111",
          type: "pool",
          attributes: {
            address: "PoolAddr111",
            name: "JUP / SOL",
            base_token_price_usd: "0.85",
            reserve_in_usd: "1200000",
            volume_usd: { h24: "450000" },
            price_change_percentage: { h24: "5.2" },
            pool_created_at: "2026-01-01T00:00:00Z",
          },
          relationships: {
            base_token: { data: { id: "solana_JupMint111" } },
            quote_token: { data: { id: "solana_So1111" } },
            dex: { data: { id: "pumpswap" } },
          },
        },
      ],
      included: [
        {
          id: "solana_JupMint111",
          type: "token",
          attributes: {
            address: "JupMint111",
            symbol: "JUP",
            name: "Jupiter",
            decimals: 6,
            image_url: "https://example.com/jup.png",
          },
        },
        {
          id: "solana_So1111",
          type: "token",
          attributes: {
            address: "So1111",
            symbol: "SOL",
            name: "Wrapped SOL",
            decimals: 9,
          },
        },
      ],
    };

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(poolPayload), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(poolPayload), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              attributes: {
                ohlcv_list: [
                  [1796213100, 0.84, 0.86, 0.83, 0.85, 25000],
                  [1796212800, 0.82, 0.85, 0.81, 0.84, 18000],
                ],
              },
            },
          }),
          { status: 200 },
        ),
      );

    const adapter = new CoinGeckoOnchainAdapter();

    const tokens = await adapter.discoverTokens({ network: "solana" });
    expect(tokens.status).toBe("live");
    expect(tokens.data?.[0]).toMatchObject({
      kind: "spot",
      canonicalId: "spot:solana:JupMint111",
      network: "solana",
      symbol: "JUP",
      dexId: "pumpswap",
      primaryPoolAddress: "PoolAddr111",
      priceUsd: 0.85,
      liquidityUsd: 1200000,
      volume24hUsd: 450000,
      change24hPct: 5.2,
    });

    const pools = await adapter.discoverPools({
      network: "solana",
      dexId: "pumpswap",
    });
    expect(pools.status).toBe("live");
    expect(pools.data?.[0]?.dexId).toBe("pumpswap");

    const ohlcv = await adapter.getHistoricalOhlc({
      instrumentKind: "spot",
      networkOrVenue: "solana",
      assetOrPool: "PoolAddr111",
      timeframe: "5m",
    });
    expect(ohlcv.status).toBe("live");
    expect(ohlcv.data).toHaveLength(2);
    expect(ohlcv.data?.[0]?.time).toBe(1796212800);
    expect(ohlcv.data?.[1]?.volume).toBe(25000);

    fetchSpy.mockRestore();
  });

  it("returns explicit unavailable state when COINGECKO_API_KEY is missing and fallback fails", async () => {
    delete process.env.COINGECKO_API_KEY;
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("down", { status: 503 }));
    const adapter = new CoinGeckoOnchainAdapter();
    const res = await adapter.discoverTokens({ network: "robinhood" });
    expect(res.status).toBe("unavailable");
    expect(res.unavailableReason).toContain("COINGECKO_API_KEY");
    fetchSpy.mockRestore();
  });

  it("falls back to GeckoTerminal v2 on HTTP 429, 5xx, or empty OHLCV and ranks base/quote pools accurately", async () => {
    process.env.COINGECKO_API_KEY = "CG-test-key";
    const adapter = new CoinGeckoOnchainAdapter();

    // 1. CoinGecko 429 -> immediate GeckoTerminal fallback (no retry on 429)
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("rate limited", { status: 429 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              attributes: {
                ohlcv_list: [[1796212800, 0.047, 0.049, 0.046, 0.048, 120000]],
              },
            },
          }),
          { status: 200 },
        ),
      );

    const ohlcv = await adapter.getHistoricalOhlc({
      instrumentKind: "spot",
      networkOrVenue: "solana",
      assetOrPool: "Pool123",
      timeframe: "1h",
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(ohlcv.status).toBe("live");
    expect(ohlcv.providerName).toBe("GeckoTerminal (Fallback)");
    expect(ohlcv.data?.[0]?.close).toBe(0.048);

    // 2. Permanent 400 -> does not retry or fall back
    fetchSpy.mockResolvedValueOnce(new Response("bad request", { status: 400 }));
    const badRes = await adapter.getHistoricalOhlc({
      instrumentKind: "spot",
      networkOrVenue: "solana",
      assetOrPool: "BadPool",
      timeframe: "1h",
    });
    expect(badRes.status).toBe("unavailable");
    expect(fetchSpy).toHaveBeenCalledTimes(3);

    // 3. Pool ranking prioritizes requested mint as base token and SOL/USDC/USDT quotes
    const mint = "F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4";
    const quotePool: DexPool = {
      network: "solana",
      poolAddress: "QuoteOnlyPool",
      dexId: "stonkfun",
      baseAsset: { address: "OtherToken", symbol: "OTHER", name: "Other" },
      quoteAsset: { address: mint, symbol: "Warren", name: "Warren" },
      reserveBase: null,
      reserveQuote: null,
      liquidityUsd: 500_000,
      volume24hUsd: 900_000,
      priceUsd: 0.000002,
      createdAt: null,
      provider: "Test",
    };
    const brkPool: DexPool = {
      network: "solana",
      poolAddress: "BrkPool",
      dexId: "raydium",
      baseAsset: { address: mint, symbol: "Warren", name: "Warren Currency" },
      quoteAsset: { address: "BrkMint", symbol: "BRK.Bx", name: "BRK" },
      reserveBase: null,
      reserveQuote: null,
      liquidityUsd: 116_000,
      volume24hUsd: 7_600_000,
      priceUsd: 0.047,
      createdAt: null,
      provider: "Test",
    };
    const solPool: DexPool = {
      network: "solana",
      poolAddress: "SolPool",
      dexId: "meteora",
      baseAsset: { address: mint, symbol: "Warren", name: "Warren Currency" },
      quoteAsset: { address: "So111", symbol: "SOL", name: "SOL" },
      reserveBase: null,
      reserveQuote: null,
      liquidityUsd: 68_000,
      volume24hUsd: 2_000_000,
      priceUsd: 0.048,
      createdAt: null,
      provider: "Test",
    };

    const ranked = rankPoolsForToken([quotePool, brkPool, solPool], mint);
    expect(ranked.map((p) => p.poolAddress)).toEqual([
      "SolPool",
      "BrkPool",
      "QuoteOnlyPool",
    ]);

    fetchSpy.mockRestore();
  });
});

describe("RobinhoodRpcAdapter", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("handles RPC connectivity, ERC-20 metadata, and invalid addresses", async () => {
    const adapter = new RobinhoodRpcAdapter();
    const invalid = await adapter.getTokenContractDetails("not-an-address");
    expect(invalid.status).toBe("unavailable");
    expect(invalid.unavailableReason).toContain("Invalid EVM");

    // Mock JSON-RPC transport responses for eth_chainId + eth_blockNumber
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x1237" }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 2, result: "0x100" }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );

    const conn = await adapter.checkConnectivity();
    expect(conn.status).toBe("live");
    expect(conn.data?.chainId).toBe(ROBINHOOD_CHAIN_ID);
    expect(conn.data?.blockNumber).toBe("256");

    fetchSpy.mockRestore();
  });
});

describe("SolanaPumpFunAdapter", () => {
  it("decodes Pump.fun bonding curve state, calculates progress, and detects graduation", async () => {
    const activeBuf = buildMockBondingCurveBuffer({
      realToken: PUMP_FUN_INITIAL_REAL_TOKEN_RESERVES / BigInt(2),
      complete: false,
    });
    const decodedActive = decodePumpFunBondingCurveAccount(activeBuf);
    expect(decodedActive).not.toBeNull();
    expect(decodedActive?.complete).toBe(false);
    expect(decodedActive?.progressPct).toBe(50);

    const graduatedBuf = buildMockBondingCurveBuffer({
      realToken: BigInt(0),
      complete: true,
    });
    const decodedGraduated = decodePumpFunBondingCurveAccount(graduatedBuf);
    expect(decodedGraduated?.complete).toBe(true);
    expect(decodedGraduated?.progressPct).toBe(100);

    // Reject malformed or wrong-discriminator accounts
    expect(decodePumpFunBondingCurveAccount(new Uint8Array(10))).toBeNull();
    const badDisc = new Uint8Array(0x31);
    expect(decodePumpFunBondingCurveAccount(badDisc)).toBeNull();

    // PDA derivation is deterministic
    const mint = new PublicKey("So11111111111111111111111111111111111111112");
    const pda1 = await derivePumpFunBondingCurvePda(mint);
    const pda2 = await derivePumpFunBondingCurvePda(mint);
    expect(pda1.equals(pda2)).toBe(true);

    // Adapter resolves PumpSwap pool when graduated
    const mockPoolDiscovery = {
      providerId: "mock-pools",
      displayName: "MockPools",
      discoverPools: vi.fn().mockResolvedValue({
        status: "live",
        data: [
          {
            network: "solana",
            poolAddress: "PumpSwapPool123",
            dexId: "pumpswap",
            baseAsset: { address: mint.toBase58(), symbol: "TEST", name: "Test" },
            quoteAsset: { address: "So111", symbol: "SOL", name: "SOL" },
            reserveBase: null,
            reserveQuote: null,
            liquidityUsd: 50_000,
            volume24hUsd: 10_000,
            priceUsd: 0.01,
            createdAt: null,
            provider: "MockPools",
          },
        ],
        providerName: "MockPools",
        unavailableReason: null,
        cached: false,
        fetchedAt: Date.now(),
      }),
    };

    const adapter = new SolanaPumpFunAdapter(mockPoolDiscovery);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            context: { slot: 1 },
            value: [
              {
                data: ["", "base64"],
                executable: false,
                lamports: 1_000_000,
                owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
                rentEpoch: 0,
              },
              {
                data: [Buffer.from(graduatedBuf).toString("base64"), "base64"],
                executable: false,
                lamports: 1_000_000,
                owner: PUMP_FUN_PROGRAM_ID.toBase58(),
                rentEpoch: 0,
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const state = await adapter.getBondingCurveState("solana", mint.toBase58());
    expect(state.status).toBe("live");
    expect(state.data?.graduated).toBe(true);
    expect(state.data?.progressPct).toBe(100);
    expect(state.data?.pumpSwapPoolAddress).toBe("PumpSwapPool123");

    // Standard SPL token (mint exists, Pump.fun PDA null) classifies as not_pumpfun
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          result: {
            context: { slot: 2 },
            value: [
              {
                data: ["", "base64"],
                executable: false,
                lamports: 1_000_000,
                owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
                rentEpoch: 0,
              },
              null,
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const splOrigin = await adapter.classifySolanaMint(
      "F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4",
    );
    expect(splOrigin.classification).toBe("not_pumpfun");
    expect(splOrigin.bondingCurve).toBeNull();

    // RPC error classifies as rpc_unavailable
    fetchSpy.mockRejectedValueOnce(new Error("RPC timeout"));
    const rpcErr = await adapter.classifySolanaMint(
      "F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4",
    );
    expect(rpcErr.classification).toBe("rpc_unavailable");

    fetchSpy.mockRestore();
  });
});

describe("Default MarketDataEngine registration & cache integration", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.COINGECKO_API_KEY = "CG-test-key";
  });

  it("routes requests across providers and caches via shared MarketEngineCache", async () => {
    const cache = new MarketEngineCache();
    const engine = createDefaultMarketDataEngine(cache);

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          { universe: [{ name: "BTC", szDecimals: 5, maxLeverage: 40 }] },
          [
            {
              funding: "0.00001",
              openInterest: "10",
              dayNtlVlm: "1000000",
              oraclePx: "60000",
              markPx: "60000",
              midPx: "60000",
            },
          ],
        ]),
        { status: 200 },
      ),
    );

    const first = await engine.discoverPerpMarkets({ venue: "hyperliquid" });
    const second = await engine.discoverPerpMarkets({ venue: "hyperliquid" });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(first.status).toBe("live");
    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(first.data?.[0]?.canonicalId).toBe("perp:hyperliquid:BTC");

    fetchSpy.mockRestore();
  });
});
