import { PublicKey } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getAddress } from "viem";

const {
  mockGetTransaction,
  mockGetTransactionReceipt,
  mockDb,
  state,
} = vi.hoisted(() => {
  const s = {
    linkedWallet: null as { userId: string } | null,
    launchRow: null as Record<string, unknown> | null,
  };

  const db = {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(async () => (s.launchRow ? [s.launchRow] : [])),
        })),
      })),
    })),
    query: {
      user: {
        findFirst: vi.fn(async () => ({
          id: "user_1",
          accountStatus: "active",
          platformRole: "user",
          canTrade: true,
          canCreateTokens: true,
        })),
      },
      walletIdentity: {
        findFirst: vi.fn(async () => s.linkedWallet),
      },
      nativeTokenLaunch: {
        findFirst: vi.fn(async () => s.launchRow),
      },
    },
  };

  return {
    mockGetTransaction: vi.fn(),
    mockGetTransactionReceipt: vi.fn(),
    mockDb: db,
    state: s,
  };
});

vi.mock("@/lib/db", () => ({
  getDb: () => mockDb,
}));

vi.mock("@solana/web3.js", async () => {
  const actual =
    await vi.importActual<typeof import("@solana/web3.js")>("@solana/web3.js");
  return {
    ...actual,
    Connection: class MockConnection {
      getTransaction = mockGetTransaction;
    },
  };
});

vi.mock("viem", async () => {
  const actual = await vi.importActual<typeof import("viem")>("viem");
  return {
    ...actual,
    createPublicClient: () => ({
      getTransactionReceipt: mockGetTransactionReceipt,
      getTransaction: vi.fn().mockResolvedValue({
        value: BigInt("400000000000000"),
        input: "0x",
      }),
    }),
  };
});

import {
  confirmSolanaTokenLaunch,
  prepareSolanaTokenLaunch,
} from "../launch-service";
import {
  prepareRobinhoodTokenLaunch,
} from "../robinhood-launchpad";

const SOL_CREATOR = "Vote111111111111111111111111111111111111111";
const SOL_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const EVM_CREATOR = getAddress("0xA11CE00000000000000000000000000000000001");
const EVM_OTHER = getAddress("0xBEEF000000000000000000000000000000000002");

describe("Milestone 2.1: Launchpad creator wallet ownership & signer authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.linkedWallet = null;
    state.launchRow = null;
  });

  it("rejects Solana token launch preparation when creatorWallet is unlinked or owned by another user", async () => {
    // 1. Unlinked wallet
    state.linkedWallet = null;
    const unlinked = await prepareSolanaTokenLaunch(
      "user_1",
      {
        network: "solana",
        launchMechanism: "instant_pool",
        category: "community_meme",
        name: "Test Token",
        symbol: "TST",
        decimals: 9,
        initialSupply: "1000000",
        initialBaseLiquidityPct: 80,
        initialQuoteLiquidity: "1",
        initialBuyAmount: "",
        creatorWallet: SOL_CREATOR,
        quoteSymbol: "SOL",
        description: "",
        imageUrl: "",
        websiteUrl: "",
        xUrl: "",
        telegramUrl: "",
        discordUrl: "",
      },
      "http://localhost:3000",
    );
    expect(unlinked.ok).toBe(false);
    if (!unlinked.ok) expect(unlinked.error).toContain("Forbidden");

    // 2. Linked to another user
    state.linkedWallet = { userId: "other_user" };
    const spoofed = await prepareSolanaTokenLaunch(
      "user_1",
      {
        network: "solana",
        launchMechanism: "instant_pool",
        category: "community_meme",
        name: "Test Token",
        symbol: "TST",
        decimals: 9,
        initialSupply: "1000000",
        initialBaseLiquidityPct: 80,
        initialQuoteLiquidity: "1",
        initialBuyAmount: "",
        creatorWallet: SOL_CREATOR,
        quoteSymbol: "SOL",
        description: "",
        imageUrl: "",
        websiteUrl: "",
        xUrl: "",
        telegramUrl: "",
        discordUrl: "",
      },
      "http://localhost:3000",
    );
    expect(spoofed.ok).toBe(false);
    if (!spoofed.ok) expect(spoofed.error).toContain("Forbidden");
  });

  it("rejects Solana launch confirmation when creatorWallet is present in accountKeys but NOT a signer", async () => {
    state.launchRow = {
      id: "launch_sol_1",
      creatorUserId: "user_1",
      creatorWallet: SOL_CREATOR,
      network: "solana",
      launchMechanism: "instant_pool",
      launchProvider: "raydium_cpmm",
      tokenMintAddress: SOL_MINT,
      launchStatus: "prepared",
      graduated: false,
      createdAt: new Date(),
    };

    mockGetTransaction.mockResolvedValueOnce({
      meta: { err: null },
      transaction: {
        message: {
          isAccountSigner: () => false, // present in accountKeys, NOT a signer!
          getAccountKeys: () => ({
            length: 2,
            get: (i: number) =>
              i === 0 ? new PublicKey(SOL_CREATOR) : new PublicKey(SOL_MINT),
          }),
        },
      },
    });

    const res = await confirmSolanaTokenLaunch("user_1", {
      launchId: "launch_sol_1",
      txSignature: "5".repeat(88),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("not signed by the expected launch creator wallet");
  });

  it("rejects Robinhood token launch preparation when creatorWallet is unlinked or owned by another user", async () => {
    state.linkedWallet = { userId: "other_user" };

    const res = await prepareRobinhoodTokenLaunch(
      "user_1",
      {
        network: "robinhood",
        launchMechanism: "instant_pool",
        category: "community_meme",
        name: "RH Test",
        symbol: "RHT",
        decimals: 18,
        initialSupply: "1000000",
        initialBaseLiquidityPct: 80,
        initialQuoteLiquidity: "0.05",
        initialBuyAmount: "",
        creatorWallet: EVM_CREATOR,
        quoteSymbol: "ETH",
        description: "",
        imageUrl: "",
        websiteUrl: "",
        xUrl: "",
        telegramUrl: "",
        discordUrl: "",
      },
      "http://localhost:3000",
      (row) => row as never,
    );

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("Forbidden");
  });

  it("rejects Robinhood launch confirmation when transaction sender does not match creatorWallet", async () => {
    const prevTreasury = process.env.HAFNIR_ROBINHOOD_TREASURY;
    process.env.HAFNIR_ROBINHOOD_TREASURY = getAddress(
      "0x2222222222222222222222222222222222222222",
    );
    try {
      state.launchRow = {
        id: "launch_rh_1",
        creatorUserId: "user_1",
        creatorWallet: EVM_CREATOR,
        network: "robinhood",
        launchMechanism: "instant_pool",
        launchProvider: "robinhood_uniswap_v3",
        tokenMintAddress: getAddress("0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168"),
        launchStatus: "prepared",
        graduated: false,
        createdAt: new Date(),
      };

      mockGetTransactionReceipt.mockResolvedValueOnce({
        status: "success",
        from: EVM_OTHER,
        to: process.env.HAFNIR_ROBINHOOD_TREASURY,
        blockNumber: BigInt(100),
      });

      const res = await confirmSolanaTokenLaunch("user_1", {
        launchId: "launch_rh_1",
        txSignature: `0x${"a".repeat(64)}`,
        creationFeeTxHash: `0x${"b".repeat(64)}`,
        setupTxSignature: `0x${"c".repeat(64)}`,
      });

      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error).toContain("sender does not match launch creator wallet");
    } finally {
      if (prevTreasury === undefined) delete process.env.HAFNIR_ROBINHOOD_TREASURY;
      else process.env.HAFNIR_ROBINHOOD_TREASURY = prevTreasury;
    }
  });
});
