import { WalletReadyState } from "@solana/wallet-adapter-base";
import { useWallet } from "@solana/wallet-adapter-react";
import {
  type Blockhash,
  Keypair,
  PublicKey,
  VersionedTransaction,
} from "@solana/web3.js";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import bs58 from "bs58";
import { NextRequest } from "next/server";
import React from "react";
import nacl from "tweetnacl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TreasuryAtaAdminPage from "@/app/admin/treasury-ata/page";
import { buildWsolAtaCreateV0Transaction } from "@/lib/services/treasury-ata/ata-transaction";
import { TREASURY_ATA_SESSION_COOKIE } from "@/lib/services/treasury-ata/auth";
import { APPROVED_TREASURY_WALLET } from "@/lib/services/treasury-ata/solflare-ul";
import { POST as postConnect, PUT as putConnect } from "../connect/route";
import { GET as getSession, POST as postSession } from "../session/route";
import { POST as postSign, PUT as putSign } from "../sign/route";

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
const mockGetAccountInfo = vi.fn();
const mockGetParsedAccountInfo = vi.fn();
const mockGetMinimumBalanceForRentExemption = vi.fn();
const mockGetLatestBlockhash = vi.fn();
const mockGetFeeForMessage = vi.fn();

vi.mock("@solana/web3.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@solana/web3.js")>();
  return {
    ...actual,
    Connection: vi.fn().mockImplementation(function () {
      return {
        getGenesisHash: mockGetGenesisHash,
        getAccountInfo: mockGetAccountInfo,
        getParsedAccountInfo: mockGetParsedAccountInfo,
        getMinimumBalanceForRentExemption: mockGetMinimumBalanceForRentExemption,
        getLatestBlockhash: mockGetLatestBlockhash,
        getFeeForMessage: mockGetFeeForMessage,
      };
    }),
  };
});

vi.mock("@solana/wallet-adapter-react", () => ({
  useWallet: vi.fn(),
}));

const TEST_SECRET = "test-hafnir-treasury-admin-secret-32chars-minimum-ok";
const TEST_BLOCKHASH =
  "9xiwi6avjZAv9TYjLsQhtC4E3TsNGkDMptqNovJCAVxs" as Blockhash;
const HOST = "www.hafnir.systems";

function extractCookieValue(setCookieHeader: string | null): string {
  if (!setCookieHeader) return "";
  const firstPart = setCookieHeader.split(";")[0] ?? "";
  const eq = firstPart.indexOf("=");
  return eq === -1 ? "" : firstPart.slice(eq + 1);
}

async function loginAdmin() {
  const res = await postSession(
    new NextRequest(`https://${HOST}/api/admin/treasury-ata/session`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: HOST,
        origin: `https://${HOST}`,
        "x-forwarded-proto": "https",
      },
      body: JSON.stringify({ secret: TEST_SECRET }),
    }),
  );
  const body = (await res.json()) as { csrfToken: string };
  return {
    csrfToken: body.csrfToken,
    cookie: extractCookieValue(res.headers.get("set-cookie")),
  };
}

describe("Desktop Solflare Extension Connect & Sign", () => {
  const originalSecret = process.env.HAFNIR_TREASURY_ADMIN_SECRET;
  const originalRpcUrl = process.env.SOLANA_RPC_URL;

  beforeEach(() => {
    process.env.HAFNIR_TREASURY_ADMIN_SECRET = TEST_SECRET;
    process.env.SOLANA_RPC_URL = "https://rpc.test.local/?api-key=TEST_KEY";
    mockDbRows.clear();
    vi.clearAllMocks();

    mockGetGenesisHash.mockResolvedValue(
      "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
    );
    mockGetAccountInfo.mockResolvedValue({ lamports: 1_800_000 });
    mockGetParsedAccountInfo.mockResolvedValue({ value: null });
    mockGetMinimumBalanceForRentExemption.mockResolvedValue(754_475);
    mockGetLatestBlockhash.mockResolvedValue({
      blockhash: TEST_BLOCKHASH,
      lastValidBlockHeight: 458_941_381,
    });
    mockGetFeeForMessage.mockResolvedValue({ value: 5000 });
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
    vi.restoreAllMocks();
  });

  it("verifies challenge signature and binds desktop extension session, rejecting wrong wallet or invalid signature", async () => {
    const { csrfToken, cookie } = await loginAdmin();

    const initRes = await postConnect(
      new NextRequest(`https://${HOST}/api/admin/treasury-ata/connect`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: HOST,
          origin: `https://${HOST}`,
          "x-forwarded-proto": "https",
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${cookie}`,
          "x-csrf-token": csrfToken,
        },
        body: JSON.stringify({ mode: "extension" }),
      }),
    );
    expect(initRes.status).toBe(200);
    const initBody = (await initRes.json()) as {
      ok: boolean;
      mode: string;
      challengeMessage: string;
      state: string;
      expectedWallet: string;
    };
    expect(initBody.mode).toBe("extension");
    expect(initBody.expectedWallet).toBe(APPROVED_TREASURY_WALLET);
    const initCookie =
      extractCookieValue(initRes.headers.get("set-cookie")) || cookie;

    // Wrong wallet rejected
    const wrongKp = await Keypair.generate();
    const wrongSig = nacl.sign.detached(
      new Uint8Array(Buffer.from(initBody.challengeMessage, "utf8")),
      wrongKp.secretKey,
    );
    const wrongRes = await putConnect(
      new NextRequest(`https://${HOST}/api/admin/treasury-ata/connect`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          host: HOST,
          origin: `https://${HOST}`,
          "x-forwarded-proto": "https",
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${initCookie}`,
          "x-csrf-token": csrfToken,
        },
        body: JSON.stringify({
          publicKey: wrongKp.publicKey.toBase58(),
          signature: bs58.encode(wrongSig),
          state: initBody.state,
        }),
      }),
    );
    expect(wrongRes.status).toBe(403);

    // Re-issue challenge & verify valid signature for APPROVED_TREASURY_WALLET
    const init2Res = await postConnect(
      new NextRequest(`https://${HOST}/api/admin/treasury-ata/connect`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: HOST,
          origin: `https://${HOST}`,
          "x-forwarded-proto": "https",
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${initCookie}`,
          "x-csrf-token": csrfToken,
        },
        body: JSON.stringify({ mode: "extension" }),
      }),
    );
    const init2Body = (await init2Res.json()) as typeof initBody;
    const init2Cookie =
      extractCookieValue(init2Res.headers.get("set-cookie")) || initCookie;

    vi.spyOn(nacl.sign.detached, "verify").mockReturnValueOnce(true);
    const okRes = await putConnect(
      new NextRequest(`https://${HOST}/api/admin/treasury-ata/connect`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          host: HOST,
          origin: `https://${HOST}`,
          "x-forwarded-proto": "https",
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${init2Cookie}`,
          "x-csrf-token": csrfToken,
        },
        body: JSON.stringify({
          publicKey: APPROVED_TREASURY_WALLET,
          signature: bs58.encode(new Uint8Array(64).fill(5)),
          state: init2Body.state,
        }),
      }),
    );
    expect(okRes.status).toBe(200);
    const connectedCookie =
      extractCookieValue(okRes.headers.get("set-cookie")) || init2Cookie;

    const sessionRes = await getSession(
      new NextRequest(`https://${HOST}/api/admin/treasury-ata/session`, {
        headers: {
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${connectedCookie}`,
        },
      }),
    );
    const sessionJson = (await sessionRes.json()) as {
      solflareConnected: boolean;
      connectionMode: string;
      connectedWallet: string;
    };
    expect(sessionJson.solflareConnected).toBe(true);
    expect(sessionJson.connectionMode).toBe("extension");
    expect(sessionJson.connectedWallet).toBe(APPROVED_TREASURY_WALLET);

    // Extension signing: POST /sign returns unsignedTxBase64 + lastValidBlockHeight
    const signInitRes = await postSign(
      new NextRequest(`https://${HOST}/api/admin/treasury-ata/sign`, {
        method: "POST",
        headers: {
          host: HOST,
          origin: `https://${HOST}`,
          "x-forwarded-proto": "https",
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${connectedCookie}`,
          "x-csrf-token": csrfToken,
        },
      }),
    );
    expect(signInitRes.status).toBe(200);
    const signInitBody = (await signInitRes.json()) as {
      ok: boolean;
      mode: string;
      unsignedTxBase64: string;
      state: string;
      expectedBlockhash: string;
      lastValidBlockHeight: number;
    };
    expect(signInitBody.mode).toBe("extension");
    expect(signInitBody.lastValidBlockHeight).toBe(458_941_381);
    const signCookie =
      extractCookieValue(signInitRes.headers.get("set-cookie")) ||
      connectedCookie;

    // Invalid signed tx rejected
    const badTx = buildWsolAtaCreateV0Transaction(TEST_BLOCKHASH);
    const badVerifyRes = await putSign(
      new NextRequest(`https://${HOST}/api/admin/treasury-ata/sign`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          host: HOST,
          origin: `https://${HOST}`,
          "x-forwarded-proto": "https",
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${signCookie}`,
          "x-csrf-token": csrfToken,
        },
        body: JSON.stringify({
          signedTransaction: Buffer.from(badTx.serialize()).toString("base64"),
          state: signInitBody.state,
        }),
      }),
    );
    expect(badVerifyRes.status).toBe(403);

    // Valid signed tx verified and stored without broadcasting
    const signInit2Res = await postSign(
      new NextRequest(`https://${HOST}/api/admin/treasury-ata/sign`, {
        method: "POST",
        headers: {
          host: HOST,
          origin: `https://${HOST}`,
          "x-forwarded-proto": "https",
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${signCookie}`,
          "x-csrf-token": csrfToken,
        },
      }),
    );
    const signInit2Body = (await signInit2Res.json()) as typeof signInitBody;
    const signCookie2 =
      extractCookieValue(signInit2Res.headers.get("set-cookie")) || signCookie;

    const tx = VersionedTransaction.deserialize(
      Buffer.from(signInit2Body.unsignedTxBase64, "base64"),
    );
    tx.signatures[0] = new Uint8Array(64).fill(9);
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValueOnce(true);

    const okVerifyRes = await putSign(
      new NextRequest(`https://${HOST}/api/admin/treasury-ata/sign`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          host: HOST,
          origin: `https://${HOST}`,
          "x-forwarded-proto": "https",
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${signCookie2}`,
          "x-csrf-token": csrfToken,
        },
        body: JSON.stringify({
          signedTransaction: Buffer.from(tx.serialize()).toString("base64"),
          state: signInit2Body.state,
        }),
      }),
    );
    expect(okVerifyRes.status).toBe(200);
    const okVerifyBody = (await okVerifyRes.json()) as {
      ok: boolean;
      lastValidBlockHeight: number;
    };
    expect(okVerifyBody.ok).toBe(true);
    expect(okVerifyBody.lastValidBlockHeight).toBe(458_941_381);
  });

  it("detects desktop Solflare extension in UI, handles user rejection, and falls back to Universal Link when unavailable", async () => {
    const mockSelect = vi.fn();
    const mockConnect = vi.fn().mockRejectedValueOnce(new Error("User rejected the request."));
    const mockDisconnect = vi.fn();

    vi.mocked(useWallet).mockReturnValue({
      wallets: [
        {
          adapter: {
            name: "Solflare",
            publicKey: new PublicKey(APPROVED_TREASURY_WALLET),
            connected: false,
            connect: mockConnect,
            disconnect: mockDisconnect,
            signMessage: vi.fn(),
            signTransaction: vi.fn(),
          },
          readyState: WalletReadyState.Installed,
        },
      ] as unknown as ReturnType<typeof useWallet>["wallets"],
      select: mockSelect,
    } as unknown as ReturnType<typeof useWallet>);

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/session")) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            expiresAt: Date.now() + 600_000,
            csrfToken: "csrf-1",
            solflareConnected: false,
            connectionMode: null,
            connectedWallet: null,
            connectionExpiresAt: null,
            verifiedSignedTx: null,
            ataBroadcast: null,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/connect")) {
        return new Response(
          JSON.stringify({
            ok: true,
            mode: "extension",
            challengeMessage: "challenge",
            state: "state-1",
            expectedWallet: APPROVED_TREASURY_WALLET,
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = render(React.createElement(TreasuryAtaAdminPage));
    const btn = await screen.findByRole("button", {
      name: /Connect Solflare \(Browser Extension\)/i,
    });
    expect(btn).toBeTruthy();

    fireEvent.click(btn);
    await waitFor(() => {
      expect(mockConnect).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/User rejected the request/i)).toBeTruthy();
    });
    unmount();

    // Unavailable extension -> falls back to Universal Link label
    vi.mocked(useWallet).mockReturnValue({
      wallets: [
        {
          adapter: { name: "Solflare" },
          readyState: WalletReadyState.NotDetected,
        },
      ] as unknown as ReturnType<typeof useWallet>["wallets"],
      select: mockSelect,
    } as unknown as ReturnType<typeof useWallet>);

    render(React.createElement(TreasuryAtaAdminPage));
    const ulBtn = await screen.findByRole("button", {
      name: /Connect Solflare \(iOS Universal Link\)/i,
    });
    expect(ulBtn).toBeTruthy();
  });

  it("blocks replayed challenges, expired pending requests, expired sessions, bad CSRF, and untrusted origins on PUT /connect and PUT /sign", async () => {
    const { csrfToken, cookie } = await loginAdmin();

    // Missing/invalid CSRF and untrusted Origin on PUT /connect & PUT /sign
    for (const [handler, path] of [
      [putConnect, "/connect"],
      [putSign, "/sign"],
    ] as const) {
      const badOrigin = await handler(
        new NextRequest(`https://${HOST}/api/admin/treasury-ata${path}`, {
          method: "PUT",
          headers: {
            "content-type": "application/json",
            host: HOST,
            origin: "https://evil.attacker.com",
            cookie: `${TREASURY_ATA_SESSION_COOKIE}=${cookie}`,
            "x-csrf-token": csrfToken,
          },
          body: JSON.stringify({}),
        }),
      );
      expect(badOrigin.status).toBe(403);

      const badCsrf = await handler(
        new NextRequest(`https://${HOST}/api/admin/treasury-ata${path}`, {
          method: "PUT",
          headers: {
            "content-type": "application/json",
            host: HOST,
            origin: `https://${HOST}`,
            cookie: `${TREASURY_ATA_SESSION_COOKIE}=${cookie}`,
            "x-csrf-token": "wrong-csrf",
          },
          body: JSON.stringify({}),
        }),
      );
      expect(badCsrf.status).toBe(403);
    }

    // Expired session rejected on PUT /connect & PUT /sign
    const { createTreasuryAtaSession, encryptSessionCookie } = await import(
      "@/lib/services/treasury-ata/auth"
    );
    const expiredSess = createTreasuryAtaSession(Date.now() - 20 * 60 * 1000);
    const expiredCookie = encryptSessionCookie(expiredSess)!;
    const expConnect = await putConnect(
      new NextRequest(`https://${HOST}/api/admin/treasury-ata/connect`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          host: HOST,
          origin: `https://${HOST}`,
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${expiredCookie}`,
          "x-csrf-token": expiredSess.csrf,
        },
        body: JSON.stringify({ publicKey: APPROVED_TREASURY_WALLET, signature: "a", state: "s" }),
      }),
    );
    expect(expConnect.status).toBe(401);

    // Replayed consumed connect challenge
    const initRes = await postConnect(
      new NextRequest(`https://${HOST}/api/admin/treasury-ata/connect`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: HOST,
          origin: `https://${HOST}`,
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${cookie}`,
          "x-csrf-token": csrfToken,
        },
        body: JSON.stringify({ mode: "extension" }),
      }),
    );
    const initBody = (await initRes.json()) as { state: string };
    const initCookie = extractCookieValue(initRes.headers.get("set-cookie")) || cookie;
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValue(true);

    const firstPut = await putConnect(
      new NextRequest(`https://${HOST}/api/admin/treasury-ata/connect`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          host: HOST,
          origin: `https://${HOST}`,
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${initCookie}`,
          "x-csrf-token": csrfToken,
        },
        body: JSON.stringify({
          publicKey: APPROVED_TREASURY_WALLET,
          signature: bs58.encode(new Uint8Array(64).fill(3)),
          state: initBody.state,
        }),
      }),
    );
    expect(firstPut.status).toBe(200);
    const connectedCookie = extractCookieValue(firstPut.headers.get("set-cookie")) || initCookie;

    const replayPut = await putConnect(
      new NextRequest(`https://${HOST}/api/admin/treasury-ata/connect`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          host: HOST,
          origin: `https://${HOST}`,
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${initCookie}`,
          "x-csrf-token": csrfToken,
        },
        body: JSON.stringify({
          publicKey: APPROVED_TREASURY_WALLET,
          signature: bs58.encode(new Uint8Array(64).fill(3)),
          state: initBody.state,
        }),
      }),
    );
    expect(replayPut.status).toBe(403);

    // Expired pending extension connection
    const { hashCallbackState } = await import("@/lib/services/treasury-ata/auth");
    const expPendingSess = createTreasuryAtaSession(Date.now());
    const expState = "a".repeat(32);
    const expStateHash = hashCallbackState(expState);
    mockDbRows.set(expStateHash, {
      stateHash: expStateHash,
      sessionId: expPendingSess.sid,
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
      createdAt: new Date(),
    });
    expPendingSess.solflare = {
      connectionMode: "extension",
      dappEncryptionSecretKey: "ext",
      dappEncryptionPublicKey: "ext",
      pendingExtensionConnect: {
        stateHash: expStateHash,
        challengeMessage: "msg",
        expiresAt: Date.now() - 1000,
      },
    };
    const expPendingCookie = encryptSessionCookie(expPendingSess)!;
    const expPendingRes = await putConnect(
      new NextRequest(`https://${HOST}/api/admin/treasury-ata/connect`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          host: HOST,
          origin: `https://${HOST}`,
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${expPendingCookie}`,
          "x-csrf-token": expPendingSess.csrf,
        },
        body: JSON.stringify({
          publicKey: APPROVED_TREASURY_WALLET,
          signature: bs58.encode(new Uint8Array(64).fill(3)),
          state: expState,
        }),
      }),
    );
    expect(expPendingRes.status).toBe(403);

    // Replayed consumed signing challenge & expired pendingSign
    const signInit = await postSign(
      new NextRequest(`https://${HOST}/api/admin/treasury-ata/sign`, {
        method: "POST",
        headers: {
          host: HOST,
          origin: `https://${HOST}`,
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${connectedCookie}`,
          "x-csrf-token": csrfToken,
        },
      }),
    );
    const signBody = (await signInit.json()) as {
      unsignedTxBase64: string;
      state: string;
    };
    const signCookie = extractCookieValue(signInit.headers.get("set-cookie")) || connectedCookie;
    const tx = VersionedTransaction.deserialize(Buffer.from(signBody.unsignedTxBase64, "base64"));
    tx.signatures[0] = new Uint8Array(64).fill(8);
    const signedB64 = Buffer.from(tx.serialize()).toString("base64");

    const okSign = await putSign(
      new NextRequest(`https://${HOST}/api/admin/treasury-ata/sign`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          host: HOST,
          origin: `https://${HOST}`,
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${signCookie}`,
          "x-csrf-token": csrfToken,
        },
        body: JSON.stringify({ signedTransaction: signedB64, state: signBody.state }),
      }),
    );
    expect(okSign.status).toBe(200);

    const replaySign = await putSign(
      new NextRequest(`https://${HOST}/api/admin/treasury-ata/sign`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          host: HOST,
          origin: `https://${HOST}`,
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${signCookie}`,
          "x-csrf-token": csrfToken,
        },
        body: JSON.stringify({ signedTransaction: signedB64, state: signBody.state }),
      }),
    );
    expect(replaySign.status).toBe(403);

    // Expired pendingSign
    const expSignSess = createTreasuryAtaSession(Date.now());
    const expSignState = "b".repeat(32);
    const expSignStateHash = hashCallbackState(expSignState);
    mockDbRows.set(expSignStateHash, {
      stateHash: expSignStateHash,
      sessionId: expSignSess.sid,
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
      createdAt: new Date(),
    });
    expSignSess.solflare = {
      connectionMode: "extension",
      dappEncryptionSecretKey: "ext",
      dappEncryptionPublicKey: "ext",
      connectedWallet: APPROVED_TREASURY_WALLET,
      connectedAt: Date.now(),
      connectionExpiresAt: Date.now() + 600_000,
      pendingSign: {
        expectedBlockhash: TEST_BLOCKHASH,
        stateHash: expSignStateHash,
        expiresAt: Date.now() - 1000,
      },
    };
    const expSignCookie = encryptSessionCookie(expSignSess)!;
    const expSignRes = await putSign(
      new NextRequest(`https://${HOST}/api/admin/treasury-ata/sign`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          host: HOST,
          origin: `https://${HOST}`,
          cookie: `${TREASURY_ATA_SESSION_COOKIE}=${expSignCookie}`,
          "x-csrf-token": expSignSess.csrf,
        },
        body: JSON.stringify({ signedTransaction: signedB64, state: expSignState }),
      }),
    );
    expect(expSignRes.status).toBe(403);
  });

  it("completes desktop extension connect + sign happy path in UI through Step 4 and blocks switched account", async () => {
    const unsignedTx = buildWsolAtaCreateV0Transaction(TEST_BLOCKHASH);
    const unsignedB64 = Buffer.from(unsignedTx.serialize()).toString("base64");
    const signedTx = buildWsolAtaCreateV0Transaction(TEST_BLOCKHASH);
    signedTx.signatures[0] = new Uint8Array(64).fill(9);

    const adapter = {
      name: "Solflare",
      publicKey: new PublicKey(APPROVED_TREASURY_WALLET),
      connected: true,
      connect: vi.fn().mockResolvedValue(undefined),
      disconnect: vi.fn().mockResolvedValue(undefined),
      signMessage: vi.fn().mockResolvedValue(new Uint8Array(64).fill(4)),
      signTransaction: vi.fn().mockResolvedValue(signedTx),
    };

    vi.mocked(useWallet).mockReturnValue({
      wallets: [{ adapter, readyState: WalletReadyState.Installed }],
      select: vi.fn(),
    } as unknown as ReturnType<typeof useWallet>);

    let currentState: Record<string, unknown> = {
      authenticated: true,
      expiresAt: Date.now() + 600_000,
      csrfToken: "csrf-1",
      solflareConnected: false,
      connectionMode: null,
      connectedWallet: null,
      connectionExpiresAt: null,
      verifiedSignedTx: null,
      ataBroadcast: null,
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url.endsWith("/session")) {
          return new Response(JSON.stringify(currentState), { status: 200 });
        }
        if (url.endsWith("/connect") && method === "POST") {
          return new Response(
            JSON.stringify({
              ok: true,
              mode: "extension",
              challengeMessage: "challenge",
              state: "s-conn",
              expectedWallet: APPROVED_TREASURY_WALLET,
            }),
            { status: 200 },
          );
        }
        if (url.endsWith("/connect") && method === "PUT") {
          currentState = {
            ...currentState,
            solflareConnected: true,
            connectionMode: "extension",
            connectedWallet: APPROVED_TREASURY_WALLET,
            connectionExpiresAt: Date.now() + 600_000,
          };
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        if (url.endsWith("/sign") && method === "POST") {
          return new Response(
            JSON.stringify({
              ok: true,
              mode: "extension",
              unsignedTxBase64: unsignedB64,
              state: "s-sign",
            }),
            { status: 200 },
          );
        }
        if (url.endsWith("/sign") && method === "PUT") {
          currentState = {
            ...currentState,
            verifiedSignedTx: {
              signatureBase58: bs58.encode(signedTx.signatures[0]!),
              blockhash: TEST_BLOCKHASH,
              verifiedAt: Date.now(),
              ata: "A9BYBJGg6SVZtZDQPDpiLUCDPdJW7fZZ79vnuQScKtHS",
              payer: APPROVED_TREASURY_WALLET,
              mint: "So11111111111111111111111111111111111111112",
            },
          };
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response("{}", { status: 404 });
      }),
    );

    render(React.createElement(TreasuryAtaAdminPage));
    const connectBtn = await screen.findByRole("button", {
      name: /Connect Solflare \(Browser Extension\)/i,
    });
    fireEvent.click(connectBtn);

    const signBtn = await screen.findByRole("button", {
      name: /Prepare & Sign WSOL ATA in Solflare/i,
    });

    // Account switching protection: if user switches wallet before signing, block before calling signTransaction
    const switchedKp = await Keypair.generate();
    adapter.publicKey = switchedKp.publicKey;
    fireEvent.click(signBtn);
    await waitFor(() => {
      expect(
        screen.getByText(/does not match verified treasury wallet/i),
      ).toBeTruthy();
    });
    expect(adapter.signTransaction).not.toHaveBeenCalled();

    // Switch back to approved treasury wallet -> completes signing & shows Step 4
    adapter.publicKey = new PublicKey(APPROVED_TREASURY_WALLET);
    fireEvent.click(signBtn);
    const broadcastBtn = await screen.findByRole("button", {
      name: /Broadcast & Verify WSOL ATA/i,
    });
    expect(broadcastBtn).toBeTruthy();
    expect(adapter.signTransaction).toHaveBeenCalledTimes(1);
  });
});
