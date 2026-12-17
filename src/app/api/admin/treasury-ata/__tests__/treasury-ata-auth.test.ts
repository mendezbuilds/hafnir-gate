import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTreasuryAtaSession,
  encryptSessionCookie,
  hashCallbackState,
  issueCallbackState,
  SESSION_TTL_MS,
  STATE_TTL_MS,
  TREASURY_ATA_SESSION_COOKIE,
} from "@/lib/services/treasury-ata/auth";
import {
  DELETE as deleteSession,
  GET as getSession,
  POST as postSession,
} from "../session/route";
import { POST as postState } from "../state/route";
import { GET as getCallback } from "../callback/route";

interface MockStateRow {
  stateHash: string;
  sessionId: string;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

// Shared across module resets to simulate external PostgreSQL persistence.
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
    for (const val of Object.values(rec)) {
      walk(val);
    }
  }
  walk(whereClause);
  return values;
}

function createMockDb() {
  return {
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
            const params = extractParamValues(whereClause);
            const [stateHash, sessionId, nowDate] = params as [
              string,
              string,
              Date,
            ];
            const row = mockDbRows.get(stateHash);
            if (
              !row ||
              row.sessionId !== sessionId ||
              row.consumedAt !== null ||
              row.expiresAt.getTime() <= nowDate.getTime()
            ) {
              return [];
            }
            // Atomic synchronous transition before any await
            row.consumedAt = patch.consumedAt;
            return [{ stateHash: row.stateHash }];
          },
        }),
      }),
    }),
  };
}

vi.mock("@/lib/db", () => ({
  getDb: () => createMockDb(),
}));

const TEST_SECRET = "test-hafnir-treasury-admin-secret-32chars-minimum-ok";

function extractCookieValue(setCookieHeader: string | null): string {
  if (!setCookieHeader) return "";
  const firstPart = setCookieHeader.split(";")[0] ?? "";
  const eq = firstPart.indexOf("=");
  return eq === -1 ? "" : firstPart.slice(eq + 1);
}

describe("Treasury ATA Admin Auth & DB-Backed Replay Protection", () => {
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

  it("fails closed with 503 when HAFNIR_TREASURY_ADMIN_SECRET is missing or too short", async () => {
    delete process.env.HAFNIR_TREASURY_ADMIN_SECRET;
    const req1 = new NextRequest(
      "https://www.hafnir.systems/api/admin/treasury-ata/session",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "www.hafnir.systems",
          origin: "https://www.hafnir.systems",
          "x-forwarded-proto": "https",
        },
        body: JSON.stringify({ secret: TEST_SECRET }),
      },
    );
    expect((await postSession(req1)).status).toBe(503);

    process.env.HAFNIR_TREASURY_ADMIN_SECRET = "too-short";
    const req2 = new NextRequest(
      "https://www.hafnir.systems/api/admin/treasury-ata/session",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "www.hafnir.systems",
          origin: "https://www.hafnir.systems",
          "x-forwarded-proto": "https",
        },
        body: JSON.stringify({ secret: "too-short" }),
      },
    );
    expect((await postSession(req2)).status).toBe(503);
  });

  it("rejects invalid secret, enforces Origin/Referer protocol+host, and issues HttpOnly Secure SameSite=Lax cookie", async () => {
    // Missing both Origin and Referer on POST /session -> 403
    const noOriginReq = new NextRequest(
      "https://www.hafnir.systems/api/admin/treasury-ata/session",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "www.hafnir.systems",
          "x-forwarded-proto": "https",
        },
        body: JSON.stringify({ secret: TEST_SECRET }),
      },
    );
    expect((await postSession(noOriginReq)).status).toBe(403);

    // Wrong protocol in Origin (http vs https) -> 403
    const wrongProtoReq = new NextRequest(
      "https://www.hafnir.systems/api/admin/treasury-ata/session",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "www.hafnir.systems",
          origin: "http://www.hafnir.systems",
          "x-forwarded-proto": "https",
        },
        body: JSON.stringify({ secret: TEST_SECRET }),
      },
    );
    expect((await postSession(wrongProtoReq)).status).toBe(403);

    // Absent Origin but valid Referer -> allowed, invalid secret -> 401
    const refererBadSecret = new NextRequest(
      "https://www.hafnir.systems/api/admin/treasury-ata/session",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "www.hafnir.systems",
          referer: "https://www.hafnir.systems/admin/treasury-ata",
          "x-forwarded-proto": "https",
        },
        body: JSON.stringify({ secret: "wrong-secret-000000000000000000000000" }),
      },
    );
    expect((await postSession(refererBadSecret)).status).toBe(401);

    // Valid Origin + secret -> 200
    const goodReq = new NextRequest(
      "https://www.hafnir.systems/api/admin/treasury-ata/session",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "www.hafnir.systems",
          origin: "https://www.hafnir.systems",
          "x-forwarded-proto": "https",
        },
        body: JSON.stringify({ secret: TEST_SECRET }),
      },
    );
    const goodRes = await postSession(goodReq);
    expect(goodRes.status).toBe(200);
    const setCookie = goodRes.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${TREASURY_ATA_SESSION_COOKIE}=`);
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie.toLowerCase()).toContain("secure");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");
  });

  it("enforces CSRF header on POST /state and DELETE /session and rejects expired sessions", async () => {
    vi.useFakeTimers();
    const t0 = new Date("2026-12-11T12:00:00Z");
    vi.setSystemTime(t0);

    const session = createTreasuryAtaSession(t0.getTime());
    const cookieVal = encryptSessionCookie(session)!;

    const noCsrfState = new NextRequest(
      "https://www.hafnir.systems/api/admin/treasury-ata/state",
      {
        method: "POST",
        headers: {
          host: "www.hafnir.systems",
          origin: "https://www.hafnir.systems",
          "x-forwarded-proto": "https",
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${cookieVal}`,
        },
      },
    );
    expect((await postState(noCsrfState)).status).toBe(403);

    const badCsrfDelete = new NextRequest(
      "https://www.hafnir.systems/api/admin/treasury-ata/session",
      {
        method: "DELETE",
        headers: {
          host: "www.hafnir.systems",
          origin: "https://www.hafnir.systems",
          "x-forwarded-proto": "https",
          "x-csrf-token": "wrong",
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${cookieVal}`,
        },
      },
    );
    expect((await deleteSession(badCsrfDelete)).status).toBe(403);

    // Advance past SESSION_TTL_MS
    vi.setSystemTime(new Date(t0.getTime() + SESSION_TTL_MS + 1000));
    expect(
      (
        await getSession(
          new NextRequest(
            "https://www.hafnir.systems/api/admin/treasury-ata/session",
            { headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${cookieVal}` } },
          ),
        )
      ).status,
    ).toBe(401);
  });

  it("hashes state with SHA-256, rejects malformed/wrong-session/expired/already-consumed states, and sets Cache-Control: no-store", async () => {
    vi.useFakeTimers();
    const t0 = new Date("2026-12-11T12:00:00Z");
    vi.setSystemTime(t0);

    const session1 = createTreasuryAtaSession(t0.getTime());
    const cookie1 = encryptSessionCookie(session1)!;
    const { state } = await issueCallbackState(session1, t0.getTime());

    // Stored key must be SHA-256(state), never raw state
    const expectedHash = crypto
      .createHash("sha256")
      .update(state, "utf8")
      .digest("hex");
    expect(expectedHash).toBe(hashCallbackState(state));
    expect(mockDbRows.has(expectedHash)).toBe(true);
    expect(mockDbRows.has(state)).toBe(false);

    // Malformed state -> 400 + Cache-Control: no-store
    const badCb = await getCallback(
      new NextRequest(
        "https://www.hafnir.systems/api/admin/treasury-ata/callback?state=bad",
        { headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${cookie1}` } },
      ),
    );
    expect(badCb.status).toBe(400);
    expect(badCb.headers.get("cache-control")).toBe("no-store");

    // Wrong session -> 403
    const session2 = createTreasuryAtaSession(t0.getTime());
    const cookie2 = encryptSessionCookie(session2)!;
    const wrongSessionCb = await getCallback(
      new NextRequest(
        `https://www.hafnir.systems/api/admin/treasury-ata/callback?state=${state}`,
        { headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${cookie2}` } },
      ),
    );
    expect(wrongSessionCb.status).toBe(403);

    // Cross-site redirect without pending Solflare handshake -> consumes state, then 400
    const okCb = await getCallback(
      new NextRequest(
        `https://www.hafnir.systems/api/admin/treasury-ata/callback?state=${state}`,
        { headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${cookie1}` } },
      ),
    );
    expect(okCb.status).toBe(400);
    expect(okCb.headers.get("cache-control")).toBe("no-store");

    // Already consumed -> 403
    const replayCb = await getCallback(
      new NextRequest(
        `https://www.hafnir.systems/api/admin/treasury-ata/callback?state=${state}`,
        { headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${cookie1}` } },
      ),
    );
    expect(replayCb.status).toBe(403);

    // Expired state -> 403
    const { state: expState } = await issueCallbackState(session1, t0.getTime());
    vi.setSystemTime(new Date(t0.getTime() + STATE_TTL_MS + 1000));
    const expiredCb = await getCallback(
      new NextRequest(
        `https://www.hafnir.systems/api/admin/treasury-ata/callback?state=${expState}`,
        { headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${cookie1}` } },
      ),
    );
    expect(expiredCb.status).toBe(403);
  });

  it("allows exactly one winner in a concurrent callback race and blocks cross-instance replay", async () => {
    const loginRes = await postSession(
      new NextRequest(
        "https://www.hafnir.systems/api/admin/treasury-ata/session",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            host: "www.hafnir.systems",
            origin: "https://www.hafnir.systems",
            "x-forwarded-proto": "https",
          },
          body: JSON.stringify({ secret: TEST_SECRET }),
        },
      ),
    );
    const { csrfToken } = (await loginRes.json()) as { csrfToken: string };
    const cookieVal = extractCookieValue(loginRes.headers.get("set-cookie"));

    const stateRes = await postState(
      new NextRequest("https://www.hafnir.systems/api/admin/treasury-ata/state", {
        method: "POST",
        headers: {
          host: "www.hafnir.systems",
          origin: "https://www.hafnir.systems",
          "x-forwarded-proto": "https",
          "x-csrf-token": csrfToken,
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${cookieVal}`,
        },
      }),
    );
    const { state } = (await stateRes.json()) as { state: string };

    // Concurrent race: 2 simultaneous callbacks
    const cbUrl = `https://www.hafnir.systems/api/admin/treasury-ata/callback?state=${state}`;
    const [resA, resB] = await Promise.all([
      getCallback(
        new NextRequest(cbUrl, {
          headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${cookieVal}` },
        }),
      ),
      getCallback(
        new NextRequest(cbUrl, {
          headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${cookieVal}` },
        }),
      ),
    ]);
    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([400, 403]);

    // Cross-instance simulation: reset all module state and import a fresh handler
    vi.resetModules();
    const { GET: freshGetCallback } = await import("../callback/route");
    const crossInstanceReplay = await freshGetCallback(
      new NextRequest(cbUrl, {
        headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${cookieVal}` },
      }),
    );
    expect(crossInstanceReplay.status).toBe(403);
  });
});
