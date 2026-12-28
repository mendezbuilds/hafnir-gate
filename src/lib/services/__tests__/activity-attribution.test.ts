import { PublicKey } from "@solana/web3.js";
import { getAddress } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { platformActivity } from "@/lib/db/schema";

const {
  mockGetTransaction,
  mockGetTransactionReceipt,
  mockDb,
  state,
} = vi.hoisted(() => {
  const s = {
    userRow: {
      id: "user_1",
      accountStatus: "active",
      platformRole: "user",
      canTrade: true,
      canCreateTokens: true,
    } as Record<string, unknown>,
    linkedWallet: { userId: "user_1" } as { userId: string } | null,
    creatorWalletOwner: { userId: "user_creator_1" } as { userId: string } | null,
    launchRow: null as Record<string, unknown> | null,
    solanaTrade: null as Record<string, unknown> | null,
    activityRows: [] as Array<Record<string, unknown>>,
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
        findFirst: vi.fn(async () => s.userRow),
      },
      walletIdentity: {
        findFirst: vi.fn(async () => s.creatorWalletOwner ?? s.linkedWallet),
      },
      nativeTokenLaunch: {
        findFirst: vi.fn(async () => s.launchRow),
      },
      solanaTradeExecution: {
        findFirst: vi.fn(async () => s.solanaTrade),
      },
    },
    insert: vi.fn((table: unknown) => ({
      values: vi.fn((val: Record<string, unknown>) => {
        const recordIfActivity = () => {
          if (table === platformActivity) {
            const exists = s.activityRows.some((r) => r.id === val.id);
            if (!exists) {
              s.activityRows.push(val);
            }
          }
        };
        return {
          onConflictDoNothing: vi.fn(async () => {
            recordIfActivity();
            return [];
          }),
          then: (resolve: (v: unknown[]) => void) => {
            recordIfActivity();
            resolve([]);
          },
        };
      }),
    })),
    update: vi.fn(() => ({
      set: vi.fn((vals: Record<string, unknown>) => ({
        where: vi.fn(() => ({
          returning: vi.fn(async () => {
            if (s.solanaTrade) {
              s.solanaTrade = { ...s.solanaTrade, ...vals };
              return [s.solanaTrade];
            }
            if (s.launchRow) {
              s.launchRow = { ...s.launchRow, ...vals };
              return [s.launchRow];
            }
            return [];
          }),
        })),
      })),
    })),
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
    }),
  };
});

import {
  PLATFORM_ACTIVITY_EVENTS,
  parseActivityMetadata,
  recordIdempotentPlatformActivity,
  sanitizeActivityMetadata,
} from "../activity";
import {
  buildConfirmedTradeActivityValues,
  resolveTrustedFeeAttribution,
} from "../fee-ledger";
import { confirmSolanaTokenLaunch } from "../launchpad";
import { markSolanaTradeFailed } from "../trading/fee-reconciliation";

const SOL_CREATOR = "Vote111111111111111111111111111111111111111";
const SOL_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOL_TRADER = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const EVM_CREATOR = getAddress("0xA11CE00000000000000000000000000000000001");
const EVM_TOKEN = getAddress("0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168");
const EVM_TRADER = getAddress("0xBEEF000000000000000000000000000000000002");

describe("Milestone 2.3: Shared Activity & Attribution Foundation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/hafnir";
    state.userRow = {
      id: "user_1",
      accountStatus: "active",
      platformRole: "user",
      canTrade: true,
      canCreateTokens: true,
    };
    state.linkedWallet = { userId: "user_1" };
    state.creatorWalletOwner = { userId: "user_creator_1" };
    state.launchRow = null;
    state.solanaTrade = null;
    state.activityRows = [];
  });

  it("strips sensitive auth keys from activity metadata and records idempotent events without duplicates", async () => {
    const cleaned = sanitizeActivityMetadata({
      network: "solana",
      password: "secret",
      accessToken: "tok",
      private_key: "0xdead",
      status: "confirmed",
    });
    expect(cleaned).toEqual({ network: "solana", status: "confirmed" });

    await recordIdempotentPlatformActivity({
      id: "activity_test_1",
      userId: "user_1",
      category: "launchpad",
      eventType: PLATFORM_ACTIVITY_EVENTS.TOKEN_LAUNCH_PREPARED,
      title: "Prepared TST Launch",
      detail: "Prepared launch",
      metadata: {
        network: "solana",
        productCategory: "trench",
        status: "pending",
        isFeeGenerating: false,
      },
    });

    // Duplicate callback with same deterministic ID does not insert a second row
    await recordIdempotentPlatformActivity({
      id: "activity_test_1",
      userId: "user_1",
      category: "launchpad",
      eventType: PLATFORM_ACTIVITY_EVENTS.TOKEN_LAUNCH_PREPARED,
      title: "Prepared TST Launch",
      detail: "Prepared launch",
    });

    expect(state.activityRows).toHaveLength(1);
    const meta = parseActivityMetadata(
      (state.activityRows[0]?.metadata as string) ?? null,
    );
    expect(meta).toMatchObject({
      network: "solana",
      productCategory: "trench",
      status: "pending",
      isFeeGenerating: false,
    });
  });

  it("verifies creator wallet ownership against wallet_identity and blocks unverified creator attribution", async () => {
    state.launchRow = {
      creatorUserId: "user_creator_1",
      creatorWallet: SOL_CREATOR,
      launchStatus: "confirmed",
    };

    // 1. Verified: wallet_identity.userId matches launch.creatorUserId
    state.creatorWalletOwner = { userId: "user_creator_1" };
    const verified = await resolveTrustedFeeAttribution({
      network: "solana",
      tokenAddress: SOL_MINT,
      traderUserId: "user_trader_1",
      traderWallet: SOL_TRADER,
    });
    expect(verified).toEqual({
      traderUserId: "user_trader_1",
      traderWallet: SOL_TRADER,
      creatorUserId: "user_creator_1",
      creatorWallet: SOL_CREATOR,
      referrerUserId: null,
      attributionStatus: "complete",
    });

    // 2. Unverified: wallet_identity belongs to a different user -> creatorUserId must be null
    state.creatorWalletOwner = { userId: "other_user" };
    const mismatched = await resolveTrustedFeeAttribution({
      network: "solana",
      tokenAddress: SOL_MINT,
      traderUserId: "user_trader_1",
      traderWallet: SOL_TRADER,
    });
    expect(mismatched.creatorUserId).toBeNull();
    expect(mismatched.creatorWallet).toBe(SOL_CREATOR);
    expect(mismatched.referrerUserId).toBeNull();
    expect(mismatched.attributionStatus).toBe("creator_wallet_only");

    // 3. Unlinked: no wallet_identity row -> creatorUserId must be null
    state.creatorWalletOwner = null;
    state.linkedWallet = null;
    const unlinked = await resolveTrustedFeeAttribution({
      network: "robinhood",
      tokenAddress: EVM_TOKEN.toLowerCase(),
      traderUserId: "user_trader_1",
      traderWallet: EVM_TRADER,
    });
    expect(unlinked.creatorUserId).toBeNull();
    expect(unlinked.referrerUserId).toBeNull();
    expect(unlinked.attributionStatus).toBe("creator_wallet_only");
  });

  it("resolves cross-network Robinhood attribution consistently with null referrer", async () => {
    state.launchRow = {
      creatorUserId: "user_creator_1",
      creatorWallet: EVM_CREATOR,
      launchStatus: "confirmed",
    };
    state.creatorWalletOwner = { userId: "user_creator_1" };

    const attr = await resolveTrustedFeeAttribution({
      network: "robinhood",
      tokenAddress: EVM_TOKEN.toLowerCase(),
      traderUserId: "user_trader_2",
      traderWallet: EVM_TRADER,
    });

    expect(attr).toEqual({
      traderUserId: "user_trader_2",
      traderWallet: EVM_TRADER,
      creatorUserId: "user_creator_1",
      creatorWallet: EVM_CREATOR,
      referrerUserId: null,
      attributionStatus: "complete",
    });
  });

  it("records failed trade activity with isFeeGenerating=false and rejects cross-user failure marking", async () => {
    state.solanaTrade = {
      id: "trade_fail_1",
      userId: "user_1",
      network: "solana",
      tokenMint: SOL_MINT,
      direction: "buy",
      txSignature: null,
      executionStatus: "prepared",
    };

    // Spoofed/cross-user fail attempt blocked
    const spoofed = await markSolanaTradeFailed("attacker_user", {
      tradeId: "trade_fail_1",
      reason: "User rejected",
    });
    expect(spoofed.ok).toBe(false);
    if (!spoofed.ok) expect(spoofed.error).toContain("Forbidden");
    expect(state.activityRows).toHaveLength(0);

    // Legitimate owner fail marks trade failed and records non-fee-generating activity
    const res = await markSolanaTradeFailed("user_1", {
      tradeId: "trade_fail_1",
      reason: "User rejected signature",
    });
    expect(res.ok).toBe(true);
    expect(state.activityRows).toHaveLength(1);
    expect(state.activityRows[0]).toMatchObject({
      id: "activity_trade_trade_fail_1_failed",
      userId: "user_1",
      category: "trading",
      eventType: PLATFORM_ACTIVITY_EVENTS.SOLANA_SWAP_FAILED,
    });
    const meta = parseActivityMetadata(state.activityRows[0]?.metadata as string);
    expect(meta).toMatchObject({
      status: "failed",
      isFeeGenerating: false,
      productCategory: "spot",
    });
  });

  it("records idempotent launch confirmation activity and enforces capabilities and ownership", async () => {
    state.launchRow = {
      id: "launch_1",
      creatorUserId: "user_1",
      creatorWallet: SOL_CREATOR,
      network: "solana-devnet",
      launchMechanism: "bonding_curve",
      launchProvider: "meteora_dbc",
      tokenMintAddress: SOL_MINT,
      tokenName: "Hafnir Trench",
      tokenSymbol: "HTRN",
      launchStatus: "confirmed",
      txSignature: "5".repeat(88),
      graduated: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    // Cross-user launch confirmation blocked
    const crossUser = await confirmSolanaTokenLaunch("attacker_user", {
      launchId: "launch_1",
      txSignature: "5".repeat(88),
    });
    expect(crossUser.ok).toBe(false);
    if (!crossUser.ok) expect(crossUser.error).toContain("Forbidden");

    // Suspended user blocked
    state.userRow = { ...state.userRow, accountStatus: "suspended" };
    const suspended = await confirmSolanaTokenLaunch("user_1", {
      launchId: "launch_1",
      txSignature: "5".repeat(88),
    });
    expect(suspended.ok).toBe(false);
    if (!suspended.ok) expect(suspended.error).toContain("suspended");

    // Active user replay records idempotent confirmed activity once
    state.userRow = { ...state.userRow, accountStatus: "active" };
    const replay1 = await confirmSolanaTokenLaunch("user_1", {
      launchId: "launch_1",
      txSignature: "5".repeat(88),
    });
    const replay2 = await confirmSolanaTokenLaunch("user_1", {
      launchId: "launch_1",
      txSignature: "5".repeat(88),
    });
    expect(replay1.ok).toBe(true);
    expect(replay2.ok).toBe(true);
    expect(state.activityRows).toHaveLength(1);
    expect(state.activityRows[0]).toMatchObject({
      id: "activity_launch_launch_1_confirmed",
      userId: "user_1",
      category: "launchpad",
      eventType: PLATFORM_ACTIVITY_EVENTS.TOKEN_LAUNCH_CONFIRMED,
    });
    const meta = parseActivityMetadata(state.activityRows[0]?.metadata as string);
    expect(meta).toMatchObject({
      productCategory: "trench",
      status: "confirmed",
      isFeeGenerating: false,
    });
  });

  it("marks confirmed spot trade activity with status=confirmed and isFeeGenerating=true", () => {
    const row = buildConfirmedTradeActivityValues({
      tradeId: "t_spot_1",
      userId: "user_1",
      network: "solana",
      direction: "buy",
      tokenAddress: new PublicKey(SOL_MINT).toBase58(),
      txReference: "5".repeat(88),
      feeAssetSymbol: "WSOL",
      feeAmountRaw: "1000000",
      reconciliationStatus: "reconciled",
      valuation: {
        usdValuationStatus: "unavailable",
        feeAssetPriceUsd: null,
        feeUsdAmount: null,
        valuationSource: null,
        valuedAt: null,
      },
    });
    const meta = parseActivityMetadata(row.metadata ?? null);
    expect(meta).toMatchObject({
      productCategory: "spot",
      status: "confirmed",
      isFeeGenerating: true,
    });
  });
});
