import { Keypair } from "@solana/web3.js";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getServerSessionMock, getDbMock, upsertMarketAssetMock, upsertMarketPoolMock } =
  vi.hoisted(() => ({
    getServerSessionMock: vi.fn(),
    getDbMock: vi.fn(),
    upsertMarketAssetMock: vi.fn(),
    upsertMarketPoolMock: vi.fn(),
  }));

vi.mock("@/lib/auth/session", () => ({
  getServerSession: getServerSessionMock,
}));

vi.mock("@/lib/db", () => ({
  getDb: getDbMock,
}));

vi.mock("@/lib/services/market-catalog", () => ({
  upsertMarketAsset: upsertMarketAssetMock,
  upsertMarketPool: upsertMarketPoolMock,
}));

vi.mock("@/lib/services/verification", () => ({
  verifyAndAssessAsset: vi.fn().mockResolvedValue({ ok: true }),
}));

import { GET as metadataGet } from "../metadata/[id]/route";
import { GET as myLaunchesGet } from "../my-launches/route";
import { POST as preparePost } from "../prepare/route";
import { POST as confirmPost } from "../confirm/route";

describe("Phase C Launchpad API routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.LAUNCHPAD_ENABLED = "true";
  });

  it("rejects unauthenticated requests to prepare, confirm, and my-launches", async () => {
    getServerSessionMock.mockResolvedValue(null);

    const prepRes = await preparePost(
      new NextRequest("http://localhost:3000/api/launchpad/prepare", {
        method: "POST",
        body: JSON.stringify({}),
      }),
    );
    expect(prepRes.status).toBe(401);

    const confRes = await confirmPost(
      new NextRequest("http://localhost:3000/api/launchpad/confirm", {
        method: "POST",
        body: JSON.stringify({}),
      }),
    );
    expect(confRes.status).toBe(401);

    const myRes = await myLaunchesGet();
    expect(myRes.status).toBe(401);
  });

  it("validates metadata endpoint IDs and returns 404 when not found", async () => {
    const badRes = await metadataGet(
      new NextRequest("http://localhost:3000/api/launchpad/metadata/bad"),
      { params: Promise.resolve({ id: "bad" }) },
    );
    expect(badRes.status).toBe(400);

    getDbMock.mockReturnValue({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [],
          }),
        }),
      }),
    });

    const missingRes = await metadataGet(
      new NextRequest("http://localhost:3000/api/launchpad/metadata/launch_missing"),
      { params: Promise.resolve({ id: "launch_missing" }) },
    );
    expect(missingRes.status).toBe(404);
  });

  it("returns 400 when bonding_curve is requested without Meteora DBC config", async () => {
    getServerSessionMock.mockResolvedValue({
      user: { id: "user_1", name: "Founder" },
    });
    getDbMock.mockReturnValue({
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
          findFirst: vi.fn(async () => ({ userId: "user_1" })),
        },
      },
    });
    delete process.env.METEORA_DBC_CONFIG_DEVNET;
    delete process.env.METEORA_DBC_CONFIG_PUBKEY;

    const res = await preparePost(
      new NextRequest("http://localhost:3000/api/launchpad/prepare", {
        method: "POST",
        body: JSON.stringify({
          network: "solana-devnet",
          creatorWallet: (await Keypair.generate()).publicKey.toBase58(),
          launchMechanism: "bonding_curve",
          name: "Hafnir Curve",
          symbol: "HFNC",
          initialSupply: "1000000000",
        }),
      }),
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("METEORA_DBC_CONFIG_DEVNET");
  });

  it("returns structured JSON HTTP 500 instead of empty body when an unexpected error occurs", async () => {
    getServerSessionMock.mockResolvedValue({ user: { id: "user_1" } });
    getDbMock.mockImplementation(() => {
      throw new Error("Simulated Neon connection timeout secret_token_123");
    });

    const res = await preparePost(
      new NextRequest("http://localhost:3000/api/launchpad/prepare", {
        method: "POST",
        body: JSON.stringify({
          network: "solana-devnet",
          creatorWallet: (await Keypair.generate()).publicKey.toBase58(),
          launchMechanism: "bonding_curve",
          name: "Hafnir Curve",
          symbol: "HFNC",
          initialSupply: "1000000000",
        }),
      }),
    );

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(typeof body.error).toBe("string");
    expect(body.error.length).toBeGreaterThan(0);
    expect(body.error).not.toContain("secret_token_123");
  });
});
