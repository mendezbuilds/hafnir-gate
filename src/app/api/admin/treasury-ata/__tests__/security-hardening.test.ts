import bs58 from "bs58";
import { NextRequest } from "next/server";
import nacl from "tweetnacl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getCanonicalAppOrigin,
  TREASURY_ATA_SESSION_COOKIE,
} from "@/lib/services/treasury-ata/auth";
import { APPROVED_TREASURY_WALLET } from "@/lib/services/treasury-ata/solflare-ul";
import { GET as getCallback } from "../callback/route";
import { POST as postConnect } from "../connect/route";
import { GET as getSession, POST as postSession } from "../session/route";
import { POST as postSign } from "../sign/route";

interface MockStateRow {
  stateHash: string;
  sessionId: string;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

const mockDbRows = new Map<string, MockStateRow>();

function extractParamValues(whereClause: unknown): unknown[] {
  const values: unknown[] = [];
  const seen = new Set<unknown>();
  function walk(node: unknown) {
    if (!node || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    const rec = node as Record<string, unknown>;
    if ("value" in rec && rec.constructor?.name === "Param") {
      values.push(rec.value);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    for (const val of Object.values(rec)) walk(val);
  }
  walk(whereClause);
  return values;
}

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    insert: () => ({
      values: async (row: Omit<MockStateRow, "consumedAt">) => {
        mockDbRows.set(row.stateHash, { ...row, consumedAt: null });
        return [];
      },
    }),
    update: () => ({
      set: (patch: { consumedAt: Date }) => ({
        where: (whereClause: unknown) => ({
          returning: async () => {
            const [stateHash, sessionId, nowDate] = extractParamValues(
              whereClause,
            ) as [string, string, Date];
            const row = mockDbRows.get(stateHash);
            if (
              !row ||
              row.sessionId !== sessionId ||
              row.consumedAt !== null ||
              row.expiresAt.getTime() <= nowDate.getTime()
            ) {
              return [];
            }
            row.consumedAt = patch.consumedAt;
            return [{ stateHash: row.stateHash }];
          },
        }),
      }),
    }),
  }),
}));

const mockGetGenesisHash = vi.fn();
vi.mock("@solana/web3.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@solana/web3.js")>();
  return {
    ...actual,
    Connection: vi.fn().mockImplementation(function () {
      return {
        getGenesisHash: mockGetGenesisHash,
      };
    }),
  };
});

const TEST_SECRET = "test-hafnir-treasury-admin-secret-32chars-minimum-ok";

function extractCookieValue(setCookieHeader: string | null): string {
  if (!setCookieHeader) return "";
  const firstPart = setCookieHeader.split(";")[0] ?? "";
  const eq = firstPart.indexOf("=");
  return eq === -1 ? "" : firstPart.slice(eq + 1);
}

describe("Security Review Regression Tests (Steps 1-3)", () => {
  const originalSecret = process.env.HAFNIR_TREASURY_ADMIN_SECRET;
  const originalRpcUrl = process.env.SOLANA_RPC_URL;

  beforeEach(() => {
    process.env.HAFNIR_TREASURY_ADMIN_SECRET = TEST_SECRET;
    process.env.SOLANA_RPC_URL = "https://rpc.test.local/?api-key=TOP_SECRET_KEY";
    mockDbRows.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.HAFNIR_TREASURY_ADMIN_SECRET;
    } else {
      process.env.HAFNIR_TREASURY_ADMIN_SECRET = originalSecret;
    }
    if (originalRpcUrl === undefined) {
      delete process.env.SOLANA_RPC_URL;
    } else {
      process.env.SOLANA_RPC_URL = originalRpcUrl;
    }
  });

  it("sets Cache-Control: no-store on GET /session for both 401 and 200 responses", async () => {
    const unauthRes = await getSession(
      new NextRequest("https://www.hafnir.systems/api/admin/treasury-ata/session"),
    );
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers.get("cache-control")).toBe("no-store");

    const loginRes = await postSession(
      new NextRequest("https://www.hafnir.systems/api/admin/treasury-ata/session", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "www.hafnir.systems",
          origin: "https://www.hafnir.systems",
          "x-forwarded-proto": "https",
        },
        body: JSON.stringify({ secret: TEST_SECRET }),
      }),
    );
    const cookie = extractCookieValue(loginRes.headers.get("set-cookie"));
    const authRes = await getSession(
      new NextRequest("https://www.hafnir.systems/api/admin/treasury-ata/session", {
        headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${cookie}` },
      }),
    );
    expect(authRes.status).toBe(200);
    expect(authRes.headers.get("cache-control")).toBe("no-store");
  });

  it("restricts canonical origin trust to approved domains and rejects untrusted hosts", async () => {
    expect(
      getCanonicalAppOrigin(
        new NextRequest("https://hafnir.systems/api/admin/treasury-ata/connect", {
          headers: { host: "hafnir.systems", "x-forwarded-proto": "https" },
        }),
      ),
    ).toBe("https://www.hafnir.systems");

    expect(
      getCanonicalAppOrigin(
        new NextRequest(
          "https://ata-gate.hafnir.systems/api/admin/treasury-ata/connect",
          {
            headers: {
              "x-forwarded-host": "ata-gate.hafnir.systems",
              "x-forwarded-proto": "https",
            },
          },
        ),
      ),
    ).toBe("https://ata-gate.hafnir.systems");

    expect(
      getCanonicalAppOrigin(
        new NextRequest(
          "https://hafnir-preview-123.vercel.app/api/admin/treasury-ata/connect",
          {
            headers: {
              "x-forwarded-host": "hafnir-preview-123.vercel.app",
              "x-forwarded-proto": "https",
            },
          },
        ),
      ),
    ).toBe("https://hafnir-preview-123.vercel.app");

    expect(
      getCanonicalAppOrigin(
        new NextRequest("http://localhost:3000/api/admin/treasury-ata/connect", {
          headers: { host: "localhost:3000" },
        }),
      ),
    ).toBe("http://localhost:3000");

    for (const badHost of [
      "evil.attacker.com",
      "evil.hafnir.systems",
      "staging.hafnir.systems",
      "www.hafnir.systems.evil.com",
      "192.168.1.50:3000",
    ]) {
      expect(() =>
        getCanonicalAppOrigin(
          new NextRequest(`https://${badHost}/api/admin/treasury-ata/connect`, {
            headers: { "x-forwarded-host": badHost, "x-forwarded-proto": "https" },
          }),
        ),
      ).toThrow("Untrusted application origin.");
    }
  });

  it("fails closed with 503 when SOLANA_RPC_URL is missing and sanitizes RPC errors", async () => {
    const loginRes = await postSession(
      new NextRequest("https://www.hafnir.systems/api/admin/treasury-ata/session", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "www.hafnir.systems",
          origin: "https://www.hafnir.systems",
          "x-forwarded-proto": "https",
        },
        body: JSON.stringify({ secret: TEST_SECRET }),
      }),
    );
    const { csrfToken } = (await loginRes.json()) as { csrfToken: string };
    const loginCookie = extractCookieValue(loginRes.headers.get("set-cookie"));

    const connectRes = await postConnect(
      new NextRequest("https://www.hafnir.systems/api/admin/treasury-ata/connect", {
        method: "POST",
        headers: {
          host: "www.hafnir.systems",
          origin: "https://www.hafnir.systems",
          "x-forwarded-proto": "https",
          "x-csrf-token": csrfToken,
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${loginCookie}`,
        },
      }),
    );
    const connectCookie = extractCookieValue(connectRes.headers.get("set-cookie"));
    const { connectUrl } = (await connectRes.json()) as { connectUrl: string };
    const parsedConnect = new URL(connectUrl);
    const cbUrl = new URL(parsedConnect.searchParams.get("redirect_link")!);
    const dappPub = new Uint8Array(
      bs58.decode(parsedConnect.searchParams.get("dapp_encryption_public_key")!),
    );
    const solflareKp = nacl.box.keyPair();
    const nonce = nacl.randomBytes(nacl.box.nonceLength);
    const enc = nacl.box(
      new Uint8Array(
        Buffer.from(
          JSON.stringify({
            public_key: APPROVED_TREASURY_WALLET,
            session: "solflare-session-ok",
          }),
          "utf8",
        ),
      ),
      nonce,
      dappPub,
      solflareKp.secretKey,
    );
    cbUrl.searchParams.set(
      "solflare_encryption_public_key",
      bs58.encode(solflareKp.publicKey),
    );
    cbUrl.searchParams.set("nonce", bs58.encode(nonce));
    cbUrl.searchParams.set("data", bs58.encode(enc));

    const cbRes = await getCallback(
      new NextRequest(cbUrl.toString(), {
        headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${connectCookie}` },
      }),
    );
    const connectedCookie = extractCookieValue(cbRes.headers.get("set-cookie"));

    // 1. Missing SOLANA_RPC_URL -> 503
    delete process.env.SOLANA_RPC_URL;
    const missingRpcRes = await postSign(
      new NextRequest("https://www.hafnir.systems/api/admin/treasury-ata/sign", {
        method: "POST",
        headers: {
          host: "www.hafnir.systems",
          origin: "https://www.hafnir.systems",
          "x-forwarded-proto": "https",
          "x-csrf-token": csrfToken,
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${connectedCookie}`,
        },
      }),
    );
    expect(missingRpcRes.status).toBe(503);
    expect(missingRpcRes.headers.get("cache-control")).toBe("no-store");

    // 2. RPC error containing secret API key -> 503 sanitized
    process.env.SOLANA_RPC_URL = "https://rpc.test.local/?api-key=TOP_SECRET_KEY";
    mockGetGenesisHash.mockRejectedValueOnce(
      new Error("Fetch failed for https://rpc.test.local/?api-key=TOP_SECRET_KEY"),
    );
    const rpcErrRes = await postSign(
      new NextRequest("https://www.hafnir.systems/api/admin/treasury-ata/sign", {
        method: "POST",
        headers: {
          host: "www.hafnir.systems",
          origin: "https://www.hafnir.systems",
          "x-forwarded-proto": "https",
          "x-csrf-token": csrfToken,
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${connectedCookie}`,
        },
      }),
    );
    expect(rpcErrRes.status).toBe(503);
    const rpcErrText = await rpcErrRes.text();
    expect(rpcErrText).not.toContain("TOP_SECRET_KEY");
    expect(rpcErrText).not.toContain("rpc.test.local");
  });

  it("rejects connect callback when state does not match session pendingConnectStateHash", async () => {
    const loginRes = await postSession(
      new NextRequest("https://www.hafnir.systems/api/admin/treasury-ata/session", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "www.hafnir.systems",
          origin: "https://www.hafnir.systems",
          "x-forwarded-proto": "https",
        },
        body: JSON.stringify({ secret: TEST_SECRET }),
      }),
    );
    const { csrfToken } = (await loginRes.json()) as { csrfToken: string };
    const loginCookie = extractCookieValue(loginRes.headers.get("set-cookie"));

    // Issue connect #1
    const c1Res = await postConnect(
      new NextRequest("https://www.hafnir.systems/api/admin/treasury-ata/connect", {
        method: "POST",
        headers: {
          host: "www.hafnir.systems",
          origin: "https://www.hafnir.systems",
          "x-forwarded-proto": "https",
          "x-csrf-token": csrfToken,
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${loginCookie}`,
        },
      }),
    );
    const c1Url = new URL(((await c1Res.json()) as { connectUrl: string }).connectUrl);
    const c1Redirect = new URL(c1Url.searchParams.get("redirect_link")!);
    const c1Cookie = extractCookieValue(c1Res.headers.get("set-cookie"));

    // Issue connect #2 (overwrites pendingConnectStateHash in cookie)
    const c2Res = await postConnect(
      new NextRequest("https://www.hafnir.systems/api/admin/treasury-ata/connect", {
        method: "POST",
        headers: {
          host: "www.hafnir.systems",
          origin: "https://www.hafnir.systems",
          "x-forwarded-proto": "https",
          "x-csrf-token": csrfToken,
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${c1Cookie}`,
        },
      }),
    );
    const c2Cookie = extractCookieValue(c2Res.headers.get("set-cookie"));

    // Attempt to use state #1 against session holding pendingConnectStateHash #2 -> 403
    const mismatchRes = await getCallback(
      new NextRequest(c1Redirect.toString(), {
        headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${c2Cookie}` },
      }),
    );
    expect(mismatchRes.status).toBe(403);
    expect(mismatchRes.headers.get("cache-control")).toBe("no-store");
  });
});
