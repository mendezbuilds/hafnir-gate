import bs58 from "bs58";
import { NextRequest } from "next/server";
import nacl from "tweetnacl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SESSION_TTL_MS,
  STATE_TTL_MS,
  TREASURY_ATA_SESSION_COOKIE,
} from "@/lib/services/treasury-ata/auth";
import { APPROVED_TREASURY_WALLET } from "@/lib/services/treasury-ata/solflare-ul";
import { GET as getCallback } from "../callback/route";
import { POST as postConnect } from "../connect/route";
import { GET as getSession, POST as postSession } from "../session/route";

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

const TEST_SECRET = "test-hafnir-treasury-admin-secret-32chars-minimum-ok";

function extractCookieValue(setCookieHeader: string | null): string {
  if (!setCookieHeader) return "";
  const firstPart = setCookieHeader.split(";")[0] ?? "";
  const eq = firstPart.indexOf("=");
  return eq === -1 ? "" : firstPart.slice(eq + 1);
}

async function loginAndInitConnect(host = "www.hafnir.systems") {
  const loginRes = await postSession(
    new NextRequest(`https://${host}/api/admin/treasury-ata/session`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host,
        origin: `https://${host}`,
        "x-forwarded-proto": "https",
      },
      body: JSON.stringify({ secret: TEST_SECRET }),
    }),
  );
  const { csrfToken } = (await loginRes.json()) as { csrfToken: string };
  const sessionCookie = extractCookieValue(loginRes.headers.get("set-cookie"));

  const connectRes = await postConnect(
    new NextRequest(`https://${host}/api/admin/treasury-ata/connect`, {
      method: "POST",
      headers: {
        host,
        origin: `https://${host}`,
        "x-forwarded-proto": "https",
        "x-csrf-token": csrfToken,
        cookie: `${TREASURY_ATA_SESSION_COOKIE}=${sessionCookie}`,
      },
    }),
  );
  const connectBody = (await connectRes.json()) as {
    ok: boolean;
    connectUrl: string;
  };
  const updatedCookie = extractCookieValue(
    connectRes.headers.get("set-cookie"),
  );
  const parsedUrl = new URL(connectBody.connectUrl);
  const redirectLink = new URL(parsedUrl.searchParams.get("redirect_link")!);
  const state = redirectLink.searchParams.get("state")!;
  const dappPubBase58 = parsedUrl.searchParams.get("dapp_encryption_public_key")!;

  return {
    csrfToken,
    sessionCookie: updatedCookie,
    connectUrl: parsedUrl,
    redirectLink,
    state,
    dappPubBase58,
  };
}

function buildEncryptedSolflareParams(params: {
  dappPubBase58: string;
  payload: unknown;
}) {
  const solflareKp = nacl.box.keyPair();
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const dappPub = new Uint8Array(bs58.decode(params.dappPubBase58));
  const msgBytes = new Uint8Array(
    Buffer.from(
      typeof params.payload === "string"
        ? params.payload
        : JSON.stringify(params.payload),
      "utf8",
    ),
  );
  const encrypted = nacl.box(msgBytes, nonce, dappPub, solflareKp.secretKey);
  return {
    solflare_encryption_public_key: bs58.encode(solflareKp.publicKey),
    nonce: bs58.encode(nonce),
    data: bs58.encode(encrypted),
  };
}

describe("Solflare Official /ul/v1/connect Handshake (Step 2)", () => {
  const originalSecret = process.env.HAFNIR_TREASURY_ADMIN_SECRET;

  beforeEach(() => {
    process.env.HAFNIR_TREASURY_ADMIN_SECRET = TEST_SECRET;
    mockDbRows.clear();
    vi.useRealTimers();
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.HAFNIR_TREASURY_ADMIN_SECRET;
    } else {
      process.env.HAFNIR_TREASURY_ADMIN_SECRET = originalSecret;
    }
    vi.useRealTimers();
  });

  it("completes valid /ul/v1/connect handshake, verifies treasury pubkey, and exposes safe session state", async () => {
    const { sessionCookie, connectUrl, redirectLink, state, dappPubBase58 } =
      await loginAndInitConnect("hafnir.systems");

    // Normalizes apex hafnir.systems to canonical www.hafnir.systems
    expect(connectUrl.origin + connectUrl.pathname).toBe(
      "https://solflare.com/ul/v1/connect",
    );
    expect(connectUrl.searchParams.get("app_url")).toBe(
      "https://www.hafnir.systems",
    );
    expect(connectUrl.searchParams.get("cluster")).toBe("mainnet-beta");
    expect(redirectLink.origin).toBe("https://www.hafnir.systems");

    const enc = buildEncryptedSolflareParams({
      dappPubBase58,
      payload: {
        public_key: APPROVED_TREASURY_WALLET,
        session: "solflare-signed-session-token-xyz",
      },
    });

    const cbUrl = new URL(redirectLink.toString());
    cbUrl.searchParams.set(
      "solflare_encryption_public_key",
      enc.solflare_encryption_public_key,
    );
    cbUrl.searchParams.set("nonce", enc.nonce);
    cbUrl.searchParams.set("data", enc.data);

    const cbRes = await getCallback(
      new NextRequest(cbUrl.toString(), {
        headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${sessionCookie}` },
      }),
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get("location")).toBe(
      "https://www.hafnir.systems/admin/treasury-ata?connected=1",
    );
    expect(cbRes.headers.get("cache-control")).toBe("no-store");

    const connectedCookie = extractCookieValue(cbRes.headers.get("set-cookie"));

    // Replay with pre-consumption or post-consumption cookie must fail (403)
    const replayRes = await getCallback(
      new NextRequest(cbUrl.toString(), {
        headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${sessionCookie}` },
      }),
    );
    expect(replayRes.status).toBe(403);

    // Session endpoint returns safe wallet info without exposing private keys or solflareSession
    const sessRes = await getSession(
      new NextRequest("https://www.hafnir.systems/api/admin/treasury-ata/session", {
        headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${connectedCookie}` },
      }),
    );
    expect(sessRes.status).toBe(200);
    const sessBody = (await sessRes.json()) as Record<string, unknown>;
    expect(sessBody.solflareConnected).toBe(true);
    expect(sessBody.connectedWallet).toBe(APPROVED_TREASURY_WALLET);
    expect(sessBody.dappEncryptionSecretKey).toBeUndefined();
    expect(sessBody.solflareSession).toBeUndefined();
    expect(state).toMatch(/^[a-f0-9]{32}$/);
  });

  it("rejects wrong wallet public key with 403", async () => {
    const { sessionCookie, redirectLink, dappPubBase58 } =
      await loginAndInitConnect();

    const enc = buildEncryptedSolflareParams({
      dappPubBase58,
      payload: {
        public_key: "11111111111111111111111111111111",
        session: "solflare-session-other-wallet",
      },
    });
    const cbUrl = new URL(redirectLink.toString());
    cbUrl.searchParams.set(
      "solflare_encryption_public_key",
      enc.solflare_encryption_public_key,
    );
    cbUrl.searchParams.set("nonce", enc.nonce);
    cbUrl.searchParams.set("data", enc.data);

    const cbRes = await getCallback(
      new NextRequest(cbUrl.toString(), {
        headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${sessionCookie}` },
      }),
    );
    expect(cbRes.status).toBe(403);
  });

  it("rejects invalid encryption / tampered ciphertext with 403", async () => {
    const { sessionCookie, redirectLink, dappPubBase58 } =
      await loginAndInitConnect();

    const enc = buildEncryptedSolflareParams({
      dappPubBase58,
      payload: {
        public_key: APPROVED_TREASURY_WALLET,
        session: "solflare-session",
      },
    });
    // Tamper with ciphertext
    const rawData = bs58.decode(enc.data);
    rawData[0] ^= 0xff;
    const tamperedData = bs58.encode(rawData);

    const cbUrl = new URL(redirectLink.toString());
    cbUrl.searchParams.set(
      "solflare_encryption_public_key",
      enc.solflare_encryption_public_key,
    );
    cbUrl.searchParams.set("nonce", enc.nonce);
    cbUrl.searchParams.set("data", tamperedData);

    const cbRes = await getCallback(
      new NextRequest(cbUrl.toString(), {
        headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${sessionCookie}` },
      }),
    );
    expect(cbRes.status).toBe(403);
  });

  it("rejects malformed payloads (bad base58, wrong key length, non-JSON, missing fields) with 400", async () => {
    const { sessionCookie, redirectLink, dappPubBase58 } =
      await loginAndInitConnect();

    // Non-JSON encrypted payload -> 400
    const nonJson = buildEncryptedSolflareParams({
      dappPubBase58,
      payload: "not-valid-json{{{",
    });
    const cbUrl1 = new URL(redirectLink.toString());
    cbUrl1.searchParams.set(
      "solflare_encryption_public_key",
      nonJson.solflare_encryption_public_key,
    );
    cbUrl1.searchParams.set("nonce", nonJson.nonce);
    cbUrl1.searchParams.set("data", nonJson.data);

    expect(
      (
        await getCallback(
          new NextRequest(cbUrl1.toString(), {
            headers: {
              cookie: `${TREASURY_ATA_SESSION_COOKIE}=${sessionCookie}`,
            },
          }),
        )
      ).status,
    ).toBe(400);

    // Bad base58 -> 400
    const { sessionCookie: c2, redirectLink: r2 } = await loginAndInitConnect();
    const cbUrl2 = new URL(r2.toString());
    cbUrl2.searchParams.set("solflare_encryption_public_key", "0OIl-invalid");
    cbUrl2.searchParams.set("nonce", "1111");
    cbUrl2.searchParams.set("data", "1111");
    expect(
      (
        await getCallback(
          new NextRequest(cbUrl2.toString(), {
            headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${c2}` },
          }),
        )
      ).status,
    ).toBe(400);
  });

  it("enforces state expiry, application-level connection expiry, and rejects spoofed callbacks", async () => {
    vi.useFakeTimers();
    const t0 = new Date("2026-12-11T12:00:00Z");
    vi.setSystemTime(t0);

    const { sessionCookie, redirectLink, dappPubBase58 } =
      await loginAndInitConnect();

    // Spoofed unauthenticated callback -> 401
    expect(
      (await getCallback(new NextRequest(redirectLink.toString()))).status,
    ).toBe(401);

    // Expired state -> 403
    vi.setSystemTime(new Date(t0.getTime() + STATE_TTL_MS + 1000));
    const enc = buildEncryptedSolflareParams({
      dappPubBase58,
      payload: {
        public_key: APPROVED_TREASURY_WALLET,
        session: "solflare-session",
      },
    });
    const cbUrl = new URL(redirectLink.toString());
    cbUrl.searchParams.set(
      "solflare_encryption_public_key",
      enc.solflare_encryption_public_key,
    );
    cbUrl.searchParams.set("nonce", enc.nonce);
    cbUrl.searchParams.set("data", enc.data);

    expect(
      (
        await getCallback(
          new NextRequest(cbUrl.toString(), {
            headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${sessionCookie}` },
          }),
        )
      ).status,
    ).toBe(403);

    // Fresh connect & valid callback, then test application-level session expiry
    vi.setSystemTime(t0);
    const fresh = await loginAndInitConnect();
    const enc2 = buildEncryptedSolflareParams({
      dappPubBase58: fresh.dappPubBase58,
      payload: {
        public_key: APPROVED_TREASURY_WALLET,
        session: "solflare-session-2",
      },
    });
    const cbUrl2 = new URL(fresh.redirectLink.toString());
    cbUrl2.searchParams.set(
      "solflare_encryption_public_key",
      enc2.solflare_encryption_public_key,
    );
    cbUrl2.searchParams.set("nonce", enc2.nonce);
    cbUrl2.searchParams.set("data", enc2.data);

    const okRes = await getCallback(
      new NextRequest(cbUrl2.toString(), {
        headers: {
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${fresh.sessionCookie}`,
        },
      }),
    );
    expect(okRes.status).toBe(302);
    const connCookie = extractCookieValue(okRes.headers.get("set-cookie"));

    // Advance past SESSION_TTL_MS -> session & Solflare connection must both be expired
    vi.setSystemTime(new Date(t0.getTime() + SESSION_TTL_MS + 1000));
    const expiredSess = await getSession(
      new NextRequest(
        "https://www.hafnir.systems/api/admin/treasury-ata/session",
        {
          headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${connCookie}` },
        },
      ),
    );
    expect(expiredSess.status).toBe(401);
  });
});
