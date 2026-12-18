import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockListFirstParty,
  mockGetPublicProfile,
  mockComputeFee,
  mockResolveTreasury,
  mockResolveRouter,
} = vi.hoisted(() => ({
  mockListFirstParty: vi.fn(),
  mockGetPublicProfile: vi.fn(),
  mockComputeFee: vi.fn(),
  mockResolveTreasury: vi.fn(),
  mockResolveRouter: vi.fn(),
}));

vi.mock("@/lib/services/launchpad", () => ({
  listFirstPartyLaunchpadTokens: mockListFirstParty,
  getPublicLaunchTokenProfile: mockGetPublicProfile,
  computeOneUsdInEthWei: mockComputeFee,
  computeOneUsdInSolLamports: vi.fn(),
  resolveRobinhoodTreasuryAddress: mockResolveTreasury,
  resolveRobinhoodBondingFactoryAddress: vi.fn(() => ({ ok: false })),
  resolveSolanaLaunchTreasuryAddress: vi.fn(() => ({ ok: false })),
  ROBINHOOD_CREATION_FEE_USD: "1.00",
}));

vi.mock("@/lib/services/trading-evm/config", () => ({
  resolveRobinhoodFeeRouterAddress: mockResolveRouter,
}));

import { GET as discoverGet } from "../discover/route";
import { GET as feeQuoteGet } from "../fee-quote/route";
import { GET as tokenProfileGet } from "../tokens/[network]/[address]/route";

describe("Launchpad Discovery, Token Profile & Fee Quote APIs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns first-party launches from /api/launchpad/discover", async () => {
    mockListFirstParty.mockResolvedValue({
      total: 1,
      stats: {
        totalLaunches: 1,
        robinhoodLaunches: 1,
        totalLiquidityUsd: 2500,
      },
      items: [
        {
          launchId: "launch_1",
          network: "robinhood",
          tokenMintAddress: "0x1111111111111111111111111111111111111111",
          tokenName: "Hafnir Meme",
          tokenSymbol: "HMEME",
        },
      ],
    });

    const res = await discoverGet(
      new NextRequest("http://localhost:3000/api/launchpad/discover?network=robinhood"),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.total).toBe(1);
    expect(body.items[0].tokenSymbol).toBe("HMEME");
    expect(mockListFirstParty).toHaveBeenCalledWith(
      expect.objectContaining({ network: "robinhood" }),
    );
  });

  it("returns 404 for unknown token profiles and 200 for HAFNIR tokens", async () => {
    mockGetPublicProfile.mockResolvedValueOnce(null);
    const notFoundRes = await tokenProfileGet(
      new NextRequest("http://localhost:3000/api/launchpad/tokens/robinhood/0x1234"),
      { params: Promise.resolve({ network: "robinhood", address: "0x1234" }) },
    );
    expect(notFoundRes.status).toBe(404);

    mockGetPublicProfile.mockResolvedValueOnce({
      launch: { id: "launch_1", tokenSymbol: "HMEME", network: "robinhood" },
      market: { publicTradingEnabled: false },
      pool: { poolAddress: "0xabcd" },
      verification: null,
    });
    const okRes = await tokenProfileGet(
      new NextRequest("http://localhost:3000/api/launchpad/tokens/robinhood/0x1234"),
      { params: Promise.resolve({ network: "robinhood", address: "0x1234" }) },
    );
    expect(okRes.status).toBe(200);
    const body = await okRes.json();
    expect(body.launch.tokenSymbol).toBe("HMEME");
  });

  it("returns $1.00 fee quote from /api/launchpad/fee-quote", async () => {
    mockResolveTreasury.mockReturnValue({
      ok: true,
      address: "0x2222222222222222222222222222222222222222",
    });
    mockResolveRouter.mockReturnValue({ ok: false, error: "Not configured" });
    mockComputeFee.mockResolvedValue({
      ok: true,
      data: {
        feeWei: BigInt("400000000000000"),
        feeEthFormatted: "0.000400",
        ethPriceUsd: "2500.00",
      },
    });

    const res = await feeQuoteGet();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.amountUsd).toBe("1.00");
    expect(body.quoteAvailable).toBe(true);
    expect(body.amountEthFormatted).toBe("0.000400");
  });
});
