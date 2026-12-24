import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const VALID_PUBKEY_A = "Vote111111111111111111111111111111111111111";
const VALID_PUBKEY_B = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const VALID_TX_SIG = "5".repeat(64);

const {
  mockGetSession,
  mockUserFindFirst,
  mockGetHafnirDbcRevenueSummary,
  mockRecordDbcRevenueClaim,
  mockBuildClaimDbcPartnerFeeTransaction,
  mockGetLatestBlockhash,
  mockGetMinimumBalanceForRentExemption,
  mockFindExistingHafnirDbcDevnetConfigs,
  mockVerifyInitializedDbcDevnetConfig,
  mockCreateMeteoraDbcConfigInstruction,
} = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockUserFindFirst: vi.fn(),
  mockGetHafnirDbcRevenueSummary: vi.fn(),
  mockRecordDbcRevenueClaim: vi.fn(),
  mockBuildClaimDbcPartnerFeeTransaction: vi.fn(),
  mockGetLatestBlockhash: vi.fn(),
  mockGetMinimumBalanceForRentExemption: vi.fn(),
  mockFindExistingHafnirDbcDevnetConfigs: vi.fn(),
  mockVerifyInitializedDbcDevnetConfig: vi.fn(),
  mockCreateMeteoraDbcConfigInstruction: vi.fn(),
}));

vi.mock("@/lib/auth/auth", () => ({
  getAuth: () => ({
    api: {
      getSession: mockGetSession,
    },
  }),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    query: {
      user: {
        findFirst: mockUserFindFirst,
      },
    },
  }),
}));

vi.mock("@solana/web3.js", async () => {
  const actual = await vi.importActual<typeof import("@solana/web3.js")>(
    "@solana/web3.js",
  );
  return {
    ...actual,
    Connection: class MockConnection {
      getLatestBlockhash = mockGetLatestBlockhash;
      getMinimumBalanceForRentExemption = mockGetMinimumBalanceForRentExemption;
    },
  };
});

vi.mock("@/lib/services/launchpad/dbc-revenue", () => ({
  getHafnirDbcRevenueSummary: mockGetHafnirDbcRevenueSummary,
  recordDbcRevenueClaim: mockRecordDbcRevenueClaim,
  buildClaimDbcPartnerFeeTransaction: mockBuildClaimDbcPartnerFeeTransaction,
  buildClaimDammV2PositionFeeTransaction: vi.fn(),
  buildMigrateDbcToDammV2Transaction: vi.fn(),
  buildWithdrawDbcLeftoverTransaction: vi.fn(),
  resolveDbcFeeClaimerForCluster: vi.fn(() => ({
    ok: true,
    address: VALID_PUBKEY_A,
  })),
}));

vi.mock("@/lib/services/launchpad/launch-service", () => ({
  getMeteoraDbcConfigPubkey: vi.fn(() => null),
  getSolanaLaunchRpcUrl: vi.fn(() => "https://api.devnet.solana.com"),
}));

vi.mock("@/lib/services/launchpad/meteora-dbc-config", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/services/launchpad/meteora-dbc-config")
  >("@/lib/services/launchpad/meteora-dbc-config");
  return {
    ...actual,
    findExistingHafnirDbcDevnetConfigs: mockFindExistingHafnirDbcDevnetConfigs,
    verifyInitializedDbcDevnetConfig: mockVerifyInitializedDbcDevnetConfig,
    createMeteoraDbcConfigInstruction: mockCreateMeteoraDbcConfigInstruction,
  };
});

import {
  GET as getDbcRevenue,
  POST as postDbcRevenue,
} from "@/app/api/admin/dbc-revenue/route";
import {
  GET as getDbcDevnetConfig,
  POST as postDbcDevnetConfig,
} from "@/app/api/admin/dbc-devnet-config/route";

describe("P0 DBC Admin API Authorization Hardening", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.DATABASE_URL = "postgres://localhost:5432/hafnir_test";

    mockGetLatestBlockhash.mockResolvedValue({
      blockhash: "11111111111111111111111111111111",
      lastValidBlockHeight: 123456,
    });
    mockGetMinimumBalanceForRentExemption.mockResolvedValue(8_000_000);
    mockGetHafnirDbcRevenueSummary.mockResolvedValue({
      cluster: "devnet",
      pools: [],
      claims: [],
    });
    mockRecordDbcRevenueClaim.mockResolvedValue({
      ok: true,
      claimId: "claim_1",
    });
    mockFindExistingHafnirDbcDevnetConfigs.mockResolvedValue({
      matchingConfig: null,
      conflictingConfigs: [],
    });
    mockVerifyInitializedDbcDevnetConfig.mockResolvedValue({
      ok: true,
      decoded: { cliffFeeNumerator: "10000000" },
      txVerified: true,
    });
  });

  function setSessionUser(
    role: "user" | "moderator" | "admin" | null,
    accountStatus: "active" | "restricted" | "suspended" = "active",
  ) {
    if (!role) {
      mockGetSession.mockResolvedValue(null);
      mockUserFindFirst.mockResolvedValue(null);
      return;
    }
    mockGetSession.mockResolvedValue({
      user: {
        id: "user_test_1",
        name: "Test User",
        username: "testuser",
        email: "user@example.com",
        emailVerified: true,
        onboardingCompleted: true,
        platformRole: role,
      },
      session: {
        id: "sess_1",
        expiresAt: new Date(Date.now() + 60_000),
        userId: "user_test_1",
      },
    });
    mockUserFindFirst.mockResolvedValue({
      id: "user_test_1",
      accountStatus,
      platformRole: role,
      canTrade: true,
      canCreateTokens: true,
    });
  }

  describe("/api/admin/dbc-revenue", () => {
    it("returns 401 for unauthenticated GET and POST without RPC or DB side effects", async () => {
      setSessionUser(null);

      const getRes = await getDbcRevenue(
        new NextRequest("http://localhost:3006/api/admin/dbc-revenue"),
      );
      expect(getRes.status).toBe(401);

      const postRes = await postDbcRevenue(
        new NextRequest("http://localhost:3006/api/admin/dbc-revenue", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "record_claim",
            cluster: "devnet",
            claimType: "dbc_partner_fee",
            poolAddress: VALID_PUBKEY_A,
            tokenMint: VALID_PUBKEY_B,
            txSignature: VALID_TX_SIG,
          }),
        }),
      );
      expect(postRes.status).toBe(401);

      expect(mockUserFindFirst).not.toHaveBeenCalled();
      expect(mockGetHafnirDbcRevenueSummary).not.toHaveBeenCalled();
      expect(mockRecordDbcRevenueClaim).not.toHaveBeenCalled();
      expect(mockBuildClaimDbcPartnerFeeTransaction).not.toHaveBeenCalled();
      expect(mockGetLatestBlockhash).not.toHaveBeenCalled();
    });

    it("returns 403 for authenticated non-admin GET and POST without RPC or mutation side effects", async () => {
      setSessionUser("user");

      const getRes = await getDbcRevenue(
        new NextRequest("http://localhost:3006/api/admin/dbc-revenue"),
      );
      expect(getRes.status).toBe(403);

      const postRes = await postDbcRevenue(
        new NextRequest("http://localhost:3006/api/admin/dbc-revenue", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "prepare_claim_dbc",
            cluster: "devnet",
            poolAddress: VALID_PUBKEY_A,
            payerWallet: VALID_PUBKEY_B,
          }),
        }),
      );
      expect(postRes.status).toBe(403);

      expect(mockGetHafnirDbcRevenueSummary).not.toHaveBeenCalled();
      expect(mockRecordDbcRevenueClaim).not.toHaveBeenCalled();
      expect(mockBuildClaimDbcPartnerFeeTransaction).not.toHaveBeenCalled();
      expect(mockGetLatestBlockhash).not.toHaveBeenCalled();
    });

    it("returns 403 for suspended admin accounts", async () => {
      setSessionUser("admin", "suspended");

      const getRes = await getDbcRevenue(
        new NextRequest("http://localhost:3006/api/admin/dbc-revenue"),
      );
      expect(getRes.status).toBe(403);
      expect(mockGetHafnirDbcRevenueSummary).not.toHaveBeenCalled();
    });

    it("allows authorized admin GET and POST and preserves response contracts", async () => {
      setSessionUser("admin", "active");

      const getRes = await getDbcRevenue(
        new NextRequest("http://localhost:3006/api/admin/dbc-revenue?cluster=devnet"),
      );
      expect(getRes.status).toBe(200);
      expect(await getRes.json()).toEqual({
        cluster: "devnet",
        pools: [],
        claims: [],
      });
      expect(mockGetHafnirDbcRevenueSummary).toHaveBeenCalledTimes(1);

      const postRes = await postDbcRevenue(
        new NextRequest("http://localhost:3006/api/admin/dbc-revenue", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "record_claim",
            cluster: "devnet",
            claimType: "dbc_partner_fee",
            poolAddress: VALID_PUBKEY_A,
            tokenMint: VALID_PUBKEY_B,
            txSignature: VALID_TX_SIG,
          }),
        }),
      );
      expect(postRes.status).toBe(200);
      expect(await postRes.json()).toEqual({
        ok: true,
        claimId: "claim_1",
      });
      expect(mockRecordDbcRevenueClaim).toHaveBeenCalledTimes(1);
    });
  });

  describe("/api/admin/dbc-devnet-config", () => {
    it("returns 401 for unauthenticated GET and POST without RPC or tx-builder side effects", async () => {
      setSessionUser(null);

      const getRes = await getDbcDevnetConfig();
      expect(getRes.status).toBe(401);

      const postRes = await postDbcDevnetConfig(
        new NextRequest("http://localhost:3006/api/admin/dbc-devnet-config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "verify",
            configPubkey: VALID_PUBKEY_A,
            txSignature: VALID_TX_SIG,
          }),
        }),
      );
      expect(postRes.status).toBe(401);

      expect(mockUserFindFirst).not.toHaveBeenCalled();
      expect(mockFindExistingHafnirDbcDevnetConfigs).not.toHaveBeenCalled();
      expect(mockVerifyInitializedDbcDevnetConfig).not.toHaveBeenCalled();
      expect(mockCreateMeteoraDbcConfigInstruction).not.toHaveBeenCalled();
      expect(mockGetMinimumBalanceForRentExemption).not.toHaveBeenCalled();
    });

    it("returns 403 for authenticated non-admin GET and POST without RPC or tx-builder side effects", async () => {
      setSessionUser("moderator");

      const getRes = await getDbcDevnetConfig();
      expect(getRes.status).toBe(403);

      const postRes = await postDbcDevnetConfig(
        new NextRequest("http://localhost:3006/api/admin/dbc-devnet-config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "prepare",
            payerWallet: VALID_PUBKEY_A,
          }),
        }),
      );
      expect(postRes.status).toBe(403);

      expect(mockFindExistingHafnirDbcDevnetConfigs).not.toHaveBeenCalled();
      expect(mockVerifyInitializedDbcDevnetConfig).not.toHaveBeenCalled();
      expect(mockCreateMeteoraDbcConfigInstruction).not.toHaveBeenCalled();
      expect(mockGetMinimumBalanceForRentExemption).not.toHaveBeenCalled();
      expect(mockGetLatestBlockhash).not.toHaveBeenCalled();
    });

    it("allows authorized admin GET and POST and preserves response contracts", async () => {
      setSessionUser("admin", "active");

      const getRes = await getDbcDevnetConfig();
      expect(getRes.status).toBe(200);
      const getJson = (await getRes.json()) as {
        cluster: string;
        rentLamports: number;
      };
      expect(getJson.cluster).toBe("devnet");
      expect(getJson.rentLamports).toBe(8_000_000);
      expect(mockFindExistingHafnirDbcDevnetConfigs).toHaveBeenCalledTimes(1);

      const postRes = await postDbcDevnetConfig(
        new NextRequest("http://localhost:3006/api/admin/dbc-devnet-config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "verify",
            configPubkey: VALID_PUBKEY_A,
            txSignature: VALID_TX_SIG,
          }),
        }),
      );
      expect(postRes.status).toBe(200);
      const postJson = (await postRes.json()) as {
        ok: boolean;
        configPubkey: string;
        envLine: string;
      };
      expect(postJson.ok).toBe(true);
      expect(postJson.configPubkey).toBe(VALID_PUBKEY_A);
      expect(postJson.envLine).toBe(
        `METEORA_DBC_CONFIG_DEVNET=${VALID_PUBKEY_A}`,
      );
      expect(mockVerifyInitializedDbcDevnetConfig).toHaveBeenCalledTimes(1);
    });
  });
});
