import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchJupiterTradeQuote } from "../jupiter-execution";
import { HAFNIR_TRENCHES_FEE_BPS, WSOL_MINT } from "../types";

const TOKEN_MINT = "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr";

describe("Multi-DEX 1% Spot Fee Preservation (Raydium, Meteora, Orca, PumpSwap)", () => {
  const prevEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.SOLANA_TRADING_ENABLED = "true";
    process.env.NEXT_PUBLIC_SOLANA_TRADING_ENABLED = "true";
    process.env.HAFNIR_SOLANA_FEE_WALLET =
      "HafnirFeeWa11et1111111111111111111111111111";
    process.env.HAFNIR_SOLANA_FEE_WSOL_ATA =
      "HafnirFeeAta1111111111111111111111111111111";
  });

  afterEach(() => {
    process.env = { ...prevEnv };
  });

  it.each([
    ["Raydium", "Raydium CLMM"],
    ["Meteora DLMM", "Meteora DLMM"],
    ["Orca Whirlpool", "Whirlpool"],
    ["PumpSwap", "PumpSwap"],
  ])(
    "enforces 1% (100 bps) HAFNIR platformFeeBps on %s quote routes (buy & sell)",
    async (_venueName, routeLabel) => {
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        expect(url).toContain(`platformFeeBps=${HAFNIR_TRENCHES_FEE_BPS}`);

        const isBuy = url.includes(`inputMint=${WSOL_MINT}`);
        return new Response(
          JSON.stringify({
            inputMint: isBuy ? WSOL_MINT : TOKEN_MINT,
            outputMint: isBuy ? TOKEN_MINT : WSOL_MINT,
            inAmount: isBuy ? "1000000000" : "500000000",
            outAmount: isBuy ? "500000000" : "1000000000",
            otherAmountThreshold: isBuy ? "495000000" : "990000000",
            slippageBps: 100,
            swapMode: "ExactIn",
            priceImpactPct: "0.01",
            platformFee: {
              amount: "10000000", // 1% of 1 SOL (10_000_000 lamports)
              feeBps: HAFNIR_TRENCHES_FEE_BPS,
            },
            routePlan: [
              {
                swapInfo: {
                  label: routeLabel,
                },
              },
            ],
          }),
          { status: 200 },
        );
      });

      vi.stubGlobal("fetch", fetchMock);

      const buyRes = await fetchJupiterTradeQuote({
        network: "solana",
        direction: "buy",
        tokenMint: TOKEN_MINT,
        amountBaseUnits: "1000000000",
        slippageBps: 100,
      });

      expect(buyRes.ok).toBe(true);
      if (buyRes.ok) {
        expect(buyRes.data.hafnirFeeBps).toBe(100);
        expect(buyRes.data.hafnirFeeAmount).toBe("10000000");
        expect(buyRes.data.routeLabels).toContain(routeLabel);
      }

      const sellRes = await fetchJupiterTradeQuote({
        network: "solana",
        direction: "sell",
        tokenMint: TOKEN_MINT,
        amountBaseUnits: "500000000",
        slippageBps: 100,
      });

      expect(sellRes.ok).toBe(true);
      if (sellRes.ok) {
        expect(sellRes.data.hafnirFeeBps).toBe(100);
        expect(sellRes.data.hafnirFeeAmount).toBe("10000000");
        expect(sellRes.data.routeLabels).toContain(routeLabel);
      }
    },
  );

  it("fails closed if a DEX route returns a reduced, zero, or missing platformFeeBps", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          inputMint: WSOL_MINT,
          outputMint: TOKEN_MINT,
          inAmount: "1000000000",
          outAmount: "500000000",
          otherAmountThreshold: "495000000",
          slippageBps: 100,
          swapMode: "ExactIn",
          platformFee: {
            amount: "0",
            feeBps: 0, // Fee-free route must be rejected
          },
          routePlan: [{ swapInfo: { label: "Raydium" } }],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await fetchJupiterTradeQuote({
      network: "solana",
      direction: "buy",
      tokenMint: TOKEN_MINT,
      amountBaseUnits: "1000000000",
      slippageBps: 100,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.toLowerCase()).toContain("fee");
    }
  });
});
