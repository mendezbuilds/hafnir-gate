import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockFindManyWallets, mockDbSelect } = vi.hoisted(() => ({
  mockFindManyWallets: vi.fn(),
  mockDbSelect: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    query: {
      walletIdentity: {
        findMany: mockFindManyWallets,
      },
    },
    select: mockDbSelect,
  }),
}));

import {
  fetchSolanaTokenHoldings,
  getUserPortfolioSnapshot,
} from "../portfolio";

const SOL_WALLET = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

describe("Portfolio Solana SPL Token Holdings & Valuation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.DATABASE_URL = "postgres://local/test";
    process.env.SOLANA_RPC_URL = "https://rpc.example.com";
  });

  it("parses non-zero SPL token accounts and ignores zero-balance accounts", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            value: [
              {
                account: {
                  data: {
                    parsed: {
                      info: {
                        mint: USDC_MINT,
                        tokenAmount: { uiAmount: 125.5, decimals: 6 },
                      },
                    },
                  },
                },
              },
              {
                account: {
                  data: {
                    parsed: {
                      info: {
                        mint: "ZeroMint11111111111111111111111111111111111",
                        tokenAmount: { uiAmount: 0, decimals: 6 },
                      },
                    },
                  },
                },
              },
            ],
          },
        }),
        { status: 200 },
      ),
    );

    const res = await fetchSolanaTokenHoldings(SOL_WALLET);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.holdings).toHaveLength(1);
      expect(res.holdings[0]?.mint).toBe(USDC_MINT);
      expect(res.holdings[0]?.balanceNumeric).toBe(125.5);
    }
  });

  it("enriches Solana SPL token holdings from marketAsset and includes them in totalUsdValue", async () => {
    mockFindManyWallets.mockResolvedValueOnce([
      {
        id: "w_sol_1",
        userId: "user_1",
        chainFamily: "solana",
        chainId: "mainnet-beta",
        walletProvider: "phantom",
        address: SOL_WALLET,
      },
    ]);

    mockDbSelect.mockReturnValueOnce({
      from: () => ({
        where: async () => [
          {
            addressNormalized: USDC_MINT,
            symbol: "USDC",
            name: "USD Coin",
            logoUrl: null,
            priceUsd: 1,
          },
        ],
      }),
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
      if (body.method === "getBalance") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 1, result: { value: 2_000_000_000 } }),
          { status: 200 },
        );
      }
      if (body.method === "getTokenAccountsByOwner") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              value: [
                {
                  account: {
                    data: {
                      parsed: {
                        info: {
                          mint: USDC_MINT,
                          tokenAmount: { uiAmount: 50, decimals: 6 },
                        },
                      },
                    },
                  },
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const snapshot = await getUserPortfolioSnapshot("user_1", {
      status: "live",
      providerName: "CoinGecko",
      unavailableReason: null,
      volume24hUsd: 0,
      marketCapUsd: 0,
      trendingAssets: [],
      nativePricesUsd: { SOL: 150, ETH: 3000, POL: 0.5 },
    });

    expect(snapshot.wallets).toHaveLength(1);
    expect(snapshot.wallets[0]?.balanceNumeric).toBe(2);
    expect(snapshot.tokenHoldings).toHaveLength(1);
    expect(snapshot.tokenHoldings?.[0]?.symbol).toBe("USDC");
    expect(snapshot.tokenHoldings?.[0]?.usdValue).toBe(50);
    // 2 SOL * $150 ($300) + 50 USDC * $1 ($50) = $350
    expect(snapshot.totalUsdValue).toBe(350);
  });

  it("handles token RPC failures gracefully without fabricating balances", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("RPC Error", { status: 503 }),
    );
    const res = await fetchSolanaTokenHoldings(SOL_WALLET);
    expect(res.ok).toBe(false);
  });
});
