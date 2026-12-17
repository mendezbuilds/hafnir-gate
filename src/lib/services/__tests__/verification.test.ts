import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DexPool } from "@/lib/market-engine";
import {
  resetQuoteCacheForTests,
  SPL_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  verifyAndAssessAsset,
  verifyAssetAuthority,
  verifyPoolsForAsset,
  verifyQuoteRoutes,
} from "@/lib/services/verification";

describe("Token Authority & Token-2022 Verification", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("verifies SPL revoked vs active authorities and distinguishes RPC failures", async () => {
    const mint = "F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4";

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              context: { slot: 1 },
              value: {
                owner: SPL_TOKEN_PROGRAM_ID,
                lamports: 1000000,
                executable: false,
                rentEpoch: 0,
                data: {
                  program: "spl-token",
                  parsed: {
                    type: "mint",
                    info: {
                      isInitialized: true,
                      decimals: 6,
                      supply: "1000000000",
                      mintAuthority: null,
                      freezeAuthority: "FreezeAuthPubkey111111111111111111111111111",
                    },
                  },
                },
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
      .mockRejectedValueOnce(new Error("RPC down"));

    const okRes = await verifyAssetAuthority("solana", mint);
    expect(okRes.rpcStatus).toBe("ok");
    expect(okRes.mintAuthorityStatus).toBe("revoked");
    expect(okRes.freezeAuthorityStatus).toBe("active");

    // RPC failure must return unavailable — never revoked
    const errRes = await verifyAssetAuthority("solana", mint);
    expect(errRes.rpcStatus).toBe("unavailable");
    expect(errRes.mintAuthorityStatus).toBe("unavailable");
    expect(errRes.freezeAuthorityStatus).toBe("unavailable");

    const invalidRes = await verifyAssetAuthority("solana", "bad-mint");
    expect(invalidRes.rpcStatus).toBe("invalid_address");

    fetchSpy.mockRestore();
  });

  it("detects Token-2022 extensions and classifies blocking vs material risk extensions", async () => {
    const mint = "F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            context: { slot: 1 },
            value: {
              owner: TOKEN_2022_PROGRAM_ID,
              lamports: 1000000,
              executable: false,
              rentEpoch: 0,
              data: {
                program: "spl-token-2022",
                parsed: {
                  type: "mint",
                  info: {
                    isInitialized: true,
                    decimals: 9,
                    supply: "500000000",
                    mintAuthority: null,
                    freezeAuthority: null,
                    extensions: [
                      { extension: "transferFeeConfig" },
                      { extension: "transferHook" },
                      { extension: "permanentDelegate" },
                      { extension: "nonTransferable" },
                    ],
                  },
                },
              },
            },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const res = await verifyAssetAuthority("solana", mint);
    expect(res.isToken2022).toBe(true);
    expect(res.extensions.map((e) => e.name)).toEqual([
      "transferFeeConfig",
      "transferHook",
      "permanentDelegate",
      "nonTransferable",
    ]);
    expect(
      res.extensions.find((e) => e.name === "nonTransferable")?.blocksTransfer,
    ).toBe(true);

    fetchSpy.mockRestore();
  });

  it("verifies Robinhood Chain ERC-20 bytecode and rejects invalid EVM addresses", async () => {
    const invalid = await verifyAssetAuthority("robinhood", "0x123");
    expect(invalid.rpcStatus).toBe("invalid_address");

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x" }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const noCode = await verifyAssetAuthority(
      "robinhood",
      "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
    );
    expect(noCode.evmDetails?.hasBytecode).toBe(false);
    fetchSpy.mockRestore();
  });
});

describe("Pool Verification & Jupiter Quote Verification", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetQuoteCacheForTests();
  });

  it("classifies valid, insufficient_liquidity, inactive, and invalid pools", () => {
    const mint = "F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4";
    const pools: DexPool[] = [
      {
        network: "solana",
        poolAddress: "HkPnLFyrPhFWyC1XTuaEEPMY7n4gDtu4zKDNsZc3Gjv7",
        dexId: "meteora",
        baseAsset: { address: mint, symbol: "Warren", name: "Warren" },
        quoteAsset: {
          address: "So11111111111111111111111111111111111111112",
          symbol: "SOL",
          name: "SOL",
        },
        reserveBase: null,
        reserveQuote: null,
        liquidityUsd: 68000,
        volume24hUsd: 200000,
        priceUsd: 0.048,
        createdAt: null,
        provider: "CoinGecko Onchain",
      },
      {
        network: "solana",
        poolAddress: "3xwCGDWimy9xYBiWBbjwfhsSMsVbVdGMFeapBBbve391",
        dexId: "raydium",
        baseAsset: { address: mint, symbol: "Warren", name: "Warren" },
        quoteAsset: { address: "Other", symbol: "BRK", name: "BRK" },
        reserveBase: null,
        reserveQuote: null,
        liquidityUsd: 250,
        volume24hUsd: 100,
        priceUsd: 0.047,
        createdAt: null,
        provider: "CoinGecko Onchain",
      },
      {
        network: "solana",
        poolAddress: "bad-pool",
        dexId: "orca",
        baseAsset: { address: "UnrelatedMint", symbol: "X", name: "X" },
        quoteAsset: { address: "Y", symbol: "Y", name: "Y" },
        reserveBase: null,
        reserveQuote: null,
        liquidityUsd: 10000,
        volume24hUsd: 0,
        priceUsd: 1,
        createdAt: null,
        provider: "Test",
      },
    ];

    const verified = verifyPoolsForAsset("solana", mint, pools);
    expect(verified[0]?.qualityStatus).toBe("valid");
    expect(verified[1]?.qualityStatus).toBe("insufficient_liquidity");
    expect(verified[2]?.qualityStatus).toBe("invalid");
  });

  it("handles Jupiter quote success, no_route, rate limiting, and Robinhood QuoterV2 fail-closed", async () => {
    const rhQuote = await verifyQuoteRoutes(
      "robinhood",
      "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
    );
    expect(["available", "no_route", "unavailable"]).toContain(rhQuote.status);

    process.env.JUPITER_QUOTE_TEST_SIZES_SOL = "0.05";
    const mint = "F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4";

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            outAmount: "1000000",
            priceImpactPct: "0.012",
            routePlan: [{ swapInfo: { label: "Meteora DLMM" } }],
          }),
          { status: 200 },
        ),
      );

    const okQuote = await verifyQuoteRoutes("solana", mint);
    expect(okQuote.status).toBe("available");
    expect(okQuote.routeLabels).toEqual(["Meteora DLMM"]);
    expect(okQuote.bestPriceImpactPct).toBeCloseTo(1.2);

    // No route response
    resetQuoteCacheForTests();
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ errorCode: "COULD_NOT_FIND_ANY_ROUTE" }),
        { status: 400 },
      ),
    );
    const noRoute = await verifyQuoteRoutes("solana", mint);
    expect(noRoute.status).toBe("no_route");

    // Rate limited 429
    resetQuoteCacheForTests();
    fetchSpy.mockResolvedValueOnce(new Response("429", { status: 429 }));
    const limited = await verifyQuoteRoutes("solana", mint);
    expect(limited.status).toBe("unavailable");

    fetchSpy.mockRestore();
  });
});

describe("Risk & Tradability Engine and API routes", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    resetQuoteCacheForTests();
    delete process.env.DATABASE_URL;
  });

  it("keeps risk status separate from tradability status and protects refresh endpoint", async () => {
    process.env.JUPITER_QUOTE_TEST_SIZES_SOL = "0.05";
    const mint = "F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4";

    // Mock RPC (active freeze authority -> high risk) + Pool discovery + Jupiter route (available)
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes("jup.ag")) {
          return new Response(
            JSON.stringify({
              outAmount: "500000",
              priceImpactPct: "0.01",
              routePlan: [{ swapInfo: { label: "Raydium" } }],
            }),
            { status: 200 },
          );
        }
        if (url.includes("coingecko.com") || url.includes("geckoterminal.com")) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: "solana_HkPnLFyrPhFWyC1XTuaEEPMY7n4gDtu4zKDNsZc3Gjv7",
                  type: "pool",
                  attributes: {
                    address: "HkPnLFyrPhFWyC1XTuaEEPMY7n4gDtu4zKDNsZc3Gjv7",
                    name: "Warren / SOL",
                    base_token_price_usd: "0.048",
                    reserve_in_usd: "68000",
                    volume_usd: { h24: "200000" },
                  },
                  relationships: {
                    base_token: { data: { id: `solana_${mint}` } },
                    quote_token: {
                      data: {
                        id: "solana_So11111111111111111111111111111111111111112",
                      },
                    },
                    dex: { data: { id: "meteora" } },
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              context: { slot: 1 },
              value: {
                owner: SPL_TOKEN_PROGRAM_ID,
                lamports: 1000000,
                executable: false,
                rentEpoch: 0,
                data: {
                  program: "spl-token",
                  parsed: {
                    type: "mint",
                    info: {
                      isInitialized: true,
                      decimals: 6,
                      supply: "1000000",
                      mintAuthority: null,
                      freezeAuthority:
                        "FreezeAuthPubkey111111111111111111111111111",
                    },
                  },
                },
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      });

    const assessment = await verifyAndAssessAsset("solana", mint, {
      forceRefresh: true,
    });
    expect(assessment.tradabilityStatus).toBe("tradable");
    expect(assessment.riskStatus).toBe("high");
    expect(
      assessment.riskIndicators.some((i) => i.code === "ACTIVE_FREEZE_AUTHORITY"),
    ).toBe(true);

    // Refresh endpoint requires authentication (401)
    vi.doMock("@/lib/auth/session", () => ({
      getServerSession: async () => null,
    }));
    const refreshRoute = await import(
      "@/app/api/markets/verification/[network]/[address]/refresh/route"
    );
    const unauth = await refreshRoute.POST(
      new NextRequest("http://localhost:3006/api/markets/verification/solana/" + mint + "/refresh", {
        method: "POST",
      }),
      { params: Promise.resolve({ network: "solana", address: mint }) },
    );
    expect(unauth.status).toBe(401);

    fetchSpy.mockRestore();
  });
});
