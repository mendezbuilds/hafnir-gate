import { beforeEach, describe, expect, it, vi } from "vitest";
import { getAddress } from "viem";

const { mockDb, state } = vi.hoisted(() => {
  const s = {
    userRow: null as Record<string, unknown> | null,
    linkedWallet: null as { userId: string } | null,
  };

  const db = {
    query: {
      user: {
        findFirst: vi.fn(async () => s.userRow),
      },
      walletIdentity: {
        findFirst: vi.fn(async () => s.linkedWallet),
      },
      solanaTradeExecution: {
        findFirst: vi.fn(async () => null),
      },
      evmTradeExecution: {
        findFirst: vi.fn(async () => null),
      },
    },
  };

  return { mockDb: db, state: s };
});

vi.mock("@/lib/db", () => ({
  getDb: () => mockDb,
}));

import {
  checkNotSuspended,
  checkTokenCreationCapability,
  checkTradingCapability,
  requireNotSuspended,
  requireTokenCreationCapability,
  requireTradingCapability,
  toUserAccountCapabilities,
} from "../authorization";
import { user } from "@/lib/db/schema";
import { prepareJupiterTrade } from "@/lib/services/trading";
import { prepareRobinhoodTrade } from "@/lib/services/trading-evm";
import { prepareSolanaTokenLaunch } from "@/lib/services/launchpad";

const SOL_WALLET = "Vote111111111111111111111111111111111111111";
const SOL_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const EVM_WALLET = getAddress("0xA11CE00000000000000000000000000000000001");
const EVM_TOKEN = getAddress("0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168");

describe("Milestone 2.2: Unified User Capabilities & Server-Side Authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.userRow = null;
    state.linkedWallet = { userId: "user_1" };
    process.env.LAUNCHPAD_ENABLED = "true";
    process.env.SOLANA_TRADING_ENABLED = "true";
    process.env.ROBINHOOD_TRADING_ENABLED = "true";
    process.env.HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS = getAddress(
      "0x9999999999999999999999999999999999999999",
    );
  });

  it("defines safe schema defaults for new and existing users", () => {
    expect(user.accountStatus.default).toBe("active");
    expect(user.platformRole.default).toBe("user");
    expect(user.canTrade.default).toBe(true);
    expect(user.canCreateTokens.default).toBe(true);
    expect(user.isPublicProfile.default).toBe(false);

    // Existing-user / legacy row without explicit fields defaults safely
    const legacy = toUserAccountCapabilities({ id: "legacy_user" });
    expect(legacy).toEqual({
      userId: "legacy_user",
      accountStatus: "active",
      platformRole: "user",
      canTrade: true,
      canCreateTokens: true,
    });
  });

  it("supports trader-only, creator-only, and dual-capability accounts independently", () => {
    const traderOnly = toUserAccountCapabilities({
      id: "u_trader",
      accountStatus: "active",
      platformRole: "user",
      canTrade: true,
      canCreateTokens: false,
    });
    expect(checkTradingCapability(traderOnly).ok).toBe(true);
    expect(checkTokenCreationCapability(traderOnly)).toMatchObject({
      ok: false,
      status: 403,
      code: "TOKEN_CREATION_DISABLED",
    });

    const creatorOnly = toUserAccountCapabilities({
      id: "u_creator",
      accountStatus: "active",
      platformRole: "user",
      canTrade: false,
      canCreateTokens: true,
    });
    expect(checkTradingCapability(creatorOnly)).toMatchObject({
      ok: false,
      status: 403,
      code: "TRADING_DISABLED",
    });
    expect(checkTokenCreationCapability(creatorOnly).ok).toBe(true);

    const dual = toUserAccountCapabilities({
      id: "u_dual",
      accountStatus: "active",
      platformRole: "user",
      canTrade: true,
      canCreateTokens: true,
    });
    expect(checkTradingCapability(dual).ok).toBe(true);
    expect(checkTokenCreationCapability(dual).ok).toBe(true);
  });

  it("enforces restricted and suspended account semantics", async () => {
    state.userRow = {
      id: "user_restricted",
      accountStatus: "restricted",
      platformRole: "user",
      canTrade: true,
      canCreateTokens: true,
    };

    expect(await requireTradingCapability("user_restricted")).toMatchObject({
      ok: false,
      status: 403,
      code: "ACCOUNT_RESTRICTED",
    });
    expect(
      await requireTokenCreationCapability("user_restricted"),
    ).toMatchObject({
      ok: false,
      status: 403,
      code: "ACCOUNT_RESTRICTED",
    });
    // Restricted preserves non-trading/non-launch read & basic account access
    expect((await requireNotSuspended("user_restricted")).ok).toBe(true);

    state.userRow = {
      id: "user_suspended",
      accountStatus: "suspended",
      platformRole: "user",
      canTrade: true,
      canCreateTokens: true,
    };

    expect(await requireTradingCapability("user_suspended")).toMatchObject({
      ok: false,
      status: 403,
      code: "ACCOUNT_SUSPENDED",
    });
    expect(
      await requireTokenCreationCapability("user_suspended"),
    ).toMatchObject({
      ok: false,
      status: 403,
      code: "ACCOUNT_SUSPENDED",
    });
    expect(await requireNotSuspended("user_suspended")).toMatchObject({
      ok: false,
      status: 403,
      code: "ACCOUNT_SUSPENDED",
    });
    expect(
      checkNotSuspended(toUserAccountCapabilities({ id: "u", accountStatus: "suspended" })),
    ).toMatchObject({ ok: false, status: 403, code: "ACCOUNT_SUSPENDED" });
  });

  it("blocks Solana & Robinhood trading services when canTrade is false, restricted, or suspended", async () => {
    for (const scenario of [
      { accountStatus: "active", canTrade: false, expected: "disabled" },
      { accountStatus: "restricted", canTrade: true, expected: "restricted" },
      { accountStatus: "suspended", canTrade: true, expected: "suspended" },
    ]) {
      state.userRow = {
        id: "user_1",
        accountStatus: scenario.accountStatus,
        platformRole: "user",
        canTrade: scenario.canTrade,
        canCreateTokens: true,
      };

      const solRes = await prepareJupiterTrade("user_1", {
        network: "solana",
        direction: "buy",
        tokenMint: SOL_MINT,
        amountBaseUnits: "1000000",
        slippageBps: 100,
        priority: "standard",
        userWallet: SOL_WALLET,
        idempotencyKey: `sol_${scenario.accountStatus}_${scenario.canTrade}_key`,
      });
      expect(solRes.ok).toBe(false);
      if (!solRes.ok) {
        expect(solRes.error).toContain("Forbidden");
        expect(solRes.error.toLowerCase()).toContain(scenario.expected);
      }

      const evmRes = await prepareRobinhoodTrade("user_1", {
        network: "robinhood",
        direction: "buy",
        tokenAddress: EVM_TOKEN,
        amountBaseUnits: "1000000000000000",
        slippageBps: 100,
        userWallet: EVM_WALLET,
        idempotencyKey: `evm_${scenario.accountStatus}_${scenario.canTrade}_key`,
      });
      expect(evmRes.ok).toBe(false);
      if (!evmRes.ok) {
        expect(evmRes.error).toContain("Forbidden");
        expect(evmRes.error.toLowerCase()).toContain(scenario.expected);
      }
    }
  });

  it("blocks Solana & Robinhood token creation services when canCreateTokens is false, restricted, or suspended", async () => {
    for (const scenario of [
      { accountStatus: "active", canCreateTokens: false, expected: "disabled" },
      {
        accountStatus: "restricted",
        canCreateTokens: true,
        expected: "restricted",
      },
      {
        accountStatus: "suspended",
        canCreateTokens: true,
        expected: "suspended",
      },
    ]) {
      state.userRow = {
        id: "user_1",
        accountStatus: scenario.accountStatus,
        platformRole: "user",
        canTrade: true,
        canCreateTokens: scenario.canCreateTokens,
      };

      const solLaunch = await prepareSolanaTokenLaunch(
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
          creatorWallet: SOL_WALLET,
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
      expect(solLaunch.ok).toBe(false);
      if (!solLaunch.ok) {
        expect(solLaunch.error).toContain("Forbidden");
        expect(solLaunch.error.toLowerCase()).toContain(scenario.expected);
      }

      const evmLaunch = await prepareSolanaTokenLaunch(
        "user_1",
        {
          network: "robinhood",
          launchMechanism: "instant_pool",
          category: "community_meme",
          name: "RH Token",
          symbol: "RHT",
          decimals: 18,
          initialSupply: "1000000",
          initialBaseLiquidityPct: 80,
          initialQuoteLiquidity: "0.05",
          initialBuyAmount: "",
          creatorWallet: EVM_WALLET,
          quoteSymbol: "ETH",
          description: "",
          imageUrl: "",
          websiteUrl: "",
          xUrl: "",
          telegramUrl: "",
          discordUrl: "",
        },
        "http://localhost:3000",
      );
      expect(evmLaunch.ok).toBe(false);
      if (!evmLaunch.ok) {
        expect(evmLaunch.error).toContain("Forbidden");
        expect(evmLaunch.error.toLowerCase()).toContain(scenario.expected);
      }
    }
  });
});
