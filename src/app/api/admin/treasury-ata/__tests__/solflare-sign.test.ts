import {
  type Blockhash,
  Keypair,
  MessageAddressTableLookup,
  MessageV0,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import bs58 from "bs58";
import { NextRequest } from "next/server";
import nacl from "tweetnacl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  SPL_TOKEN_PROGRAM_ID,
} from "@/lib/services/launchpad/solana-instructions";
import { WSOL_MINT } from "@/lib/services/trading/types";
import {
  buildWsolAtaCreateV0Transaction,
  COMPUTE_BUDGET_PROGRAM_ID,
  EXPECTED_WSOL_ATA,
  LIGHTHOUSE_PROGRAM_ID,
  validateSignedWsolAtaV0Transaction,
} from "@/lib/services/treasury-ata/ata-transaction";
import { TREASURY_ATA_SESSION_COOKIE } from "@/lib/services/treasury-ata/auth";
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

const mockSendRawTransaction = vi.fn();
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
        sendRawTransaction: mockSendRawTransaction,
      };
    }),
  };
});

const TEST_SECRET = "test-hafnir-treasury-admin-secret-32chars-minimum-ok";
const TEST_BLOCKHASH =
  "9xiwi6avjZAv9TYjLsQhtC4E3TsNGkDMptqNovJCAVxs" as Blockhash;

function extractCookieValue(setCookieHeader: string | null): string {
  if (!setCookieHeader) return "";
  const firstPart = setCookieHeader.split(";")[0] ?? "";
  const eq = firstPart.indexOf("=");
  return eq === -1 ? "" : firstPart.slice(eq + 1);
}

async function setupConnectedAndSignRequest() {
  const host = "www.hafnir.systems";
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
  const loginCookie = extractCookieValue(loginRes.headers.get("set-cookie"));

  const connectRes = await postConnect(
    new NextRequest(`https://${host}/api/admin/treasury-ata/connect`, {
      method: "POST",
      headers: {
        host,
        origin: `https://${host}`,
        "x-forwarded-proto": "https",
        "x-csrf-token": csrfToken,
        cookie: `${TREASURY_ATA_SESSION_COOKIE}=${loginCookie}`,
      },
    }),
  );
  const connectBody = (await connectRes.json()) as { connectUrl: string };
  const connectCookie = extractCookieValue(connectRes.headers.get("set-cookie"));
  const connectUrl = new URL(connectBody.connectUrl);
  const connectRedirect = new URL(connectUrl.searchParams.get("redirect_link")!);
  const dappPub = new Uint8Array(
    bs58.decode(connectUrl.searchParams.get("dapp_encryption_public_key")!),
  );

  const solflareKp = nacl.box.keyPair();
  const cNonce = nacl.randomBytes(nacl.box.nonceLength);
  const cEncrypted = nacl.box(
    new Uint8Array(
      Buffer.from(
        JSON.stringify({
          public_key: APPROVED_TREASURY_WALLET,
          session: "solflare-session-token-123",
        }),
        "utf8",
      ),
    ),
    cNonce,
    dappPub,
    solflareKp.secretKey,
  );
  connectRedirect.searchParams.set(
    "solflare_encryption_public_key",
    bs58.encode(solflareKp.publicKey),
  );
  connectRedirect.searchParams.set("nonce", bs58.encode(cNonce));
  connectRedirect.searchParams.set("data", bs58.encode(cEncrypted));

  const cbConnectRes = await getCallback(
    new NextRequest(connectRedirect.toString(), {
      headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${connectCookie}` },
    }),
  );
  const connectedCookie = extractCookieValue(
    cbConnectRes.headers.get("set-cookie"),
  );

  const signRes = await postSign(
    new NextRequest(`https://${host}/api/admin/treasury-ata/sign`, {
      method: "POST",
      headers: {
        host,
        origin: `https://${host}`,
        "x-forwarded-proto": "https",
        "x-csrf-token": csrfToken,
        cookie: `${TREASURY_ATA_SESSION_COOKIE}=${connectedCookie}`,
      },
    }),
  );
  const signBody = (await signRes.json()) as {
    ok: boolean;
    signUrl: string;
    expectedBlockhash: string;
  };
  const signCookie = extractCookieValue(signRes.headers.get("set-cookie"));
  const signUrl = new URL(signBody.signUrl);
  const signRedirect = new URL(signUrl.searchParams.get("redirect_link")!);

  return {
    csrfToken,
    signCookie,
    signUrl,
    signRedirect,
    dappPub,
    solflareKp,
    expectedBlockhash: signBody.expectedBlockhash,
  };
}

function encryptSignResponse(params: {
  dappPub: Uint8Array;
  solflareSecretKey: Uint8Array;
  payload: unknown;
}) {
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const msgBytes = new Uint8Array(
    Buffer.from(
      typeof params.payload === "string"
        ? params.payload
        : JSON.stringify(params.payload),
      "utf8",
    ),
  );
  const encrypted = nacl.box(
    msgBytes,
    nonce,
    params.dappPub,
    params.solflareSecretKey,
  );
  return {
    nonce: bs58.encode(nonce),
    data: bs58.encode(encrypted),
  };
}

describe("Solflare Official /ul/v1/signTransaction & Verification (Step 3)", () => {
  const originalSecret = process.env.HAFNIR_TREASURY_ADMIN_SECRET;
  const originalRpcUrl = process.env.SOLANA_RPC_URL;

  beforeEach(() => {
    process.env.HAFNIR_TREASURY_ADMIN_SECRET = TEST_SECRET;
    process.env.SOLANA_RPC_URL = "https://rpc.test.local";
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
      lastValidBlockHeight: 458_164_764,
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

  it("verifies a valid signed v0 transaction without broadcasting, blocks replay, and exposes summary", async () => {
    const {
      signCookie,
      signUrl,
      signRedirect,
      dappPub,
      solflareKp,
      expectedBlockhash,
    } = await setupConnectedAndSignRequest();

    expect(signUrl.origin + signUrl.pathname).toBe(
      "https://solflare.com/ul/v1/signTransaction",
    );
    expect(expectedBlockhash).toBe(TEST_BLOCKHASH);

    // Build exact v0 tx with a non-zero 64-byte signature and spy on Ed25519 verify for the treasury key
    const v0Tx = buildWsolAtaCreateV0Transaction(TEST_BLOCKHASH);
    const fakeSig = new Uint8Array(64).fill(7);
    v0Tx.signatures[0] = fakeSig;

    const verifySpy = vi
      .spyOn(nacl.sign.detached, "verify")
      .mockReturnValueOnce(true);

    const enc = encryptSignResponse({
      dappPub,
      solflareSecretKey: solflareKp.secretKey,
      payload: { transaction: bs58.encode(v0Tx.serialize()) },
    });

    const cbUrl = new URL(signRedirect.toString());
    cbUrl.searchParams.set("nonce", enc.nonce);
    cbUrl.searchParams.set("data", enc.data);

    const cbRes = await getCallback(
      new NextRequest(cbUrl.toString(), {
        headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${signCookie}` },
      }),
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get("location")).toBe(
      "https://www.hafnir.systems/admin/treasury-ata?signed=1",
    );
    expect(cbRes.headers.get("cache-control")).toBe("no-store");
    expect(verifySpy).toHaveBeenCalledTimes(1);
    expect(mockSendRawTransaction).not.toHaveBeenCalled();

    // Replayed callback must be rejected (403)
    const replayRes = await getCallback(
      new NextRequest(cbUrl.toString(), {
        headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${signCookie}` },
      }),
    );
    expect(replayRes.status).toBe(403);

    // Session exposes verified summary
    const signedCookie = extractCookieValue(cbRes.headers.get("set-cookie"));
    const sessRes = await getSession(
      new NextRequest(
        "https://www.hafnir.systems/api/admin/treasury-ata/session",
        { headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${signedCookie}` } },
      ),
    );
    const sessBody = (await sessRes.json()) as {
      verifiedSignedTx: { signatureBase58: string; ata: string; blockhash: string };
    };
    expect(sessBody.verifiedSignedTx.signatureBase58).toBe(bs58.encode(fakeSig));
    expect(sessBody.verifiedSignedTx.ata).toBe(EXPECTED_WSOL_ATA);
    expect(sessBody.verifiedSignedTx.blockhash).toBe(TEST_BLOCKHASH);
  });

  it("rejects invalid Ed25519 signature via callback", async () => {
    const { signCookie, signRedirect, dappPub, solflareKp } =
      await setupConnectedAndSignRequest();

    const v0Tx = buildWsolAtaCreateV0Transaction(TEST_BLOCKHASH);
    const rogueKp = nacl.sign.keyPair();
    v0Tx.signatures[0] = nacl.sign.detached(
      new Uint8Array(v0Tx.message.serialize()),
      rogueKp.secretKey,
    );

    const enc = encryptSignResponse({
      dappPub,
      solflareSecretKey: solflareKp.secretKey,
      payload: { transaction: bs58.encode(v0Tx.serialize()) },
    });
    const cbUrl = new URL(signRedirect.toString());
    cbUrl.searchParams.set("nonce", enc.nonce);
    cbUrl.searchParams.set("data", enc.data);

    const cbRes = await getCallback(
      new NextRequest(cbUrl.toString(), {
        headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${signCookie}` },
      }),
    );
    expect(cbRes.status).toBe(403);
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it("handles Solflare cancellation/error response cleanly", async () => {
    const { signCookie, signRedirect } = await setupConnectedAndSignRequest();
    const cbUrl = new URL(signRedirect.toString());
    cbUrl.searchParams.set("errorCode", "4001");
    cbUrl.searchParams.set("errorMessage", "User rejected the request.");

    const cbRes = await getCallback(
      new NextRequest(cbUrl.toString(), {
        headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${signCookie}` },
      }),
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get("location")).toContain(
      "/admin/treasury-ata?solflare_error=",
    );
    expect(cbRes.headers.get("cache-control")).toBe("no-store");
  });

  it("rejects tampered encrypted response and malformed response payload", async () => {
    const { signCookie, signRedirect, dappPub, solflareKp } =
      await setupConnectedAndSignRequest();

    const enc = encryptSignResponse({
      dappPub,
      solflareSecretKey: solflareKp.secretKey,
      payload: { transaction: "1111" },
    });
    const rawCipher = bs58.decode(enc.data);
    rawCipher[0] ^= 0xff;

    const cbUrl1 = new URL(signRedirect.toString());
    cbUrl1.searchParams.set("nonce", enc.nonce);
    cbUrl1.searchParams.set("data", bs58.encode(rawCipher));
    expect(
      (
        await getCallback(
          new NextRequest(cbUrl1.toString(), {
            headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${signCookie}` },
          }),
        )
      ).status,
    ).toBe(403);

    // Malformed non-JSON decrypted response
    const { signCookie: c2, signRedirect: r2, dappPub: dp2, solflareKp: sk2 } =
      await setupConnectedAndSignRequest();
    const badJson = encryptSignResponse({
      dappPub: dp2,
      solflareSecretKey: sk2.secretKey,
      payload: "not-json{{{",
    });
    const cbUrl2 = new URL(r2.toString());
    cbUrl2.searchParams.set("nonce", badJson.nonce);
    cbUrl2.searchParams.set("data", badJson.data);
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

  it("rejects wrong signer, modified account, modified instruction data, extra instruction, ALT, and expired blockhash", async () => {
    const treasury = new PublicKey(APPROVED_TREASURY_WALLET);
    const ata = new PublicKey(EXPECTED_WSOL_ATA);
    const wsol = new PublicKey(WSOL_MINT);
    const rogue = (await Keypair.generate()).publicKey;

    // 1. Wrong signer
    const wrongSignerMsg = new TransactionMessage({
      payerKey: rogue,
      recentBlockhash: TEST_BLOCKHASH,
      instructions: [
        new TransactionInstruction({
          programId: ASSOCIATED_TOKEN_PROGRAM_ID,
          keys: [
            { pubkey: rogue, isSigner: true, isWritable: true },
            { pubkey: ata, isSigner: false, isWritable: true },
            { pubkey: treasury, isSigner: false, isWritable: false },
            { pubkey: wsol, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
            { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
          ],
          data: Buffer.from([1]),
        }),
      ],
    }).compileToV0Message();
    expect(
      validateSignedWsolAtaV0Transaction(
        new VersionedTransaction(wrongSignerMsg).serialize(),
        TEST_BLOCKHASH,
      ).ok,
    ).toBe(false);

    // 2. Modified account (ATA replaced with rogue)
    const modAcctMsg = new TransactionMessage({
      payerKey: treasury,
      recentBlockhash: TEST_BLOCKHASH,
      instructions: [
        new TransactionInstruction({
          programId: ASSOCIATED_TOKEN_PROGRAM_ID,
          keys: [
            { pubkey: treasury, isSigner: true, isWritable: true },
            { pubkey: rogue, isSigner: false, isWritable: true },
            { pubkey: treasury, isSigner: false, isWritable: false },
            { pubkey: wsol, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
            { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
          ],
          data: Buffer.from([1]),
        }),
      ],
    }).compileToV0Message();
    expect(
      validateSignedWsolAtaV0Transaction(
        new VersionedTransaction(modAcctMsg).serialize(),
        TEST_BLOCKHASH,
      ).ok,
    ).toBe(false);

    // 3. Modified instruction data ([0] instead of [1])
    const modDataMsg = new TransactionMessage({
      payerKey: treasury,
      recentBlockhash: TEST_BLOCKHASH,
      instructions: [
        new TransactionInstruction({
          programId: ASSOCIATED_TOKEN_PROGRAM_ID,
          keys: [
            { pubkey: treasury, isSigner: true, isWritable: true },
            { pubkey: ata, isSigner: false, isWritable: true },
            { pubkey: treasury, isSigner: false, isWritable: false },
            { pubkey: wsol, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
            { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
          ],
          data: Buffer.from([0]),
        }),
      ],
    }).compileToV0Message();
    expect(
      validateSignedWsolAtaV0Transaction(
        new VersionedTransaction(modDataMsg).serialize(),
        TEST_BLOCKHASH,
      ).ok,
    ).toBe(false);

    // 4. Extra instruction
    const extraIxMsg = new TransactionMessage({
      payerKey: treasury,
      recentBlockhash: TEST_BLOCKHASH,
      instructions: [
        new TransactionInstruction({
          programId: ASSOCIATED_TOKEN_PROGRAM_ID,
          keys: [
            { pubkey: treasury, isSigner: true, isWritable: true },
            { pubkey: ata, isSigner: false, isWritable: true },
            { pubkey: treasury, isSigner: false, isWritable: false },
            { pubkey: wsol, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
            { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
          ],
          data: Buffer.from([1]),
        }),
        SystemProgram.transfer({
          fromPubkey: treasury,
          toPubkey: rogue,
          lamports: 1000,
        }),
      ],
    }).compileToV0Message();
    expect(
      validateSignedWsolAtaV0Transaction(
        new VersionedTransaction(extraIxMsg).serialize(),
        TEST_BLOCKHASH,
      ).ok,
    ).toBe(false);

    // 5. Address lookup table present
    const baseMsg = buildWsolAtaCreateV0Transaction(TEST_BLOCKHASH).message;
    const altLookup: MessageAddressTableLookup = {
      accountKey: rogue,
      writableIndexes: [0],
      readonlyIndexes: [],
    };
    const altMsg = new MessageV0({
      header: baseMsg.header,
      staticAccountKeys: baseMsg.staticAccountKeys,
      recentBlockhash: baseMsg.recentBlockhash,
      compiledInstructions: baseMsg.compiledInstructions,
      addressTableLookups: [altLookup],
    });
    expect(
      validateSignedWsolAtaV0Transaction(
        new VersionedTransaction(altMsg).serialize(),
        TEST_BLOCKHASH,
      ).ok,
    ).toBe(false);

    // 6. Expired / mismatched blockhash
    const staleTx = buildWsolAtaCreateV0Transaction(
      "11111111111111111111111111111111",
    );
    expect(
      validateSignedWsolAtaV0Transaction(staleTx.serialize(), TEST_BLOCKHASH).ok,
    ).toBe(false);
  });

  it("accepts legitimate Solflare transaction with Compute Budget and Lighthouse read-only assertions", async () => {
    const treasury = new PublicKey(APPROVED_TREASURY_WALLET);
    const ata = new PublicKey(EXPECTED_WSOL_ATA);
    const wsol = new PublicKey(WSOL_MINT);
    const computeBudget = new PublicKey(COMPUTE_BUDGET_PROGRAM_ID);
    const lighthouse = new PublicKey(LIGHTHOUSE_PROGRAM_ID);

    function makeCuLimit(units: number): Buffer {
      const b = Buffer.alloc(5);
      b[0] = 0x02;
      b.writeUInt32LE(units, 1);
      return b;
    }
    function makeCuPrice(microLamports: bigint): Buffer {
      const b = Buffer.alloc(9);
      b[0] = 0x03;
      b.writeBigUInt64LE(microLamports, 1);
      return b;
    }

    const msg = new TransactionMessage({
      payerKey: treasury,
      recentBlockhash: TEST_BLOCKHASH,
      instructions: [
        new TransactionInstruction({
          programId: ASSOCIATED_TOKEN_PROGRAM_ID,
          keys: [
            { pubkey: treasury, isSigner: true, isWritable: true },
            { pubkey: ata, isSigner: false, isWritable: true },
            { pubkey: treasury, isSigner: false, isWritable: false },
            { pubkey: wsol, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
            { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
          ],
          data: Buffer.from([1]),
        }),
        new TransactionInstruction({
          programId: computeBudget,
          keys: [],
          data: makeCuLimit(200_000),
        }),
        new TransactionInstruction({
          programId: computeBudget,
          keys: [],
          data: makeCuPrice(BigInt(1_250_000)), // exact 250,000 lamports
        }),
        new TransactionInstruction({
          programId: lighthouse,
          keys: [{ pubkey: treasury, isSigner: false, isWritable: false }],
          data: Buffer.from([5, 0, 1]), // AssertAccountInfo
        }),
        new TransactionInstruction({
          programId: lighthouse,
          keys: [{ pubkey: ata, isSigner: false, isWritable: false }],
          data: Buffer.from([9, 0, 1]), // AssertTokenAccount
        }),
      ],
    }).compileToV0Message();

    const tx = new VersionedTransaction(msg);
    tx.signatures[0] = new Uint8Array(64).fill(7);
    const spy = vi.spyOn(nacl.sign.detached, "verify").mockReturnValueOnce(true);

    const res = validateSignedWsolAtaV0Transaction(
      tx.serialize(),
      TEST_BLOCKHASH,
    );
    expect(res.ok).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(mockSendRawTransaction).not.toHaveBeenCalled();

    // Test each permitted Lighthouse discriminator: {2, 3, 4, 5, 6, 9, 10}
    for (const [disc, acctCount] of [
      [2, 1],
      [3, 1],
      [4, 2],
      [5, 1],
      [6, 1],
      [9, 1],
      [10, 1],
    ] as const) {
      const lhKeys =
        acctCount === 2
          ? [
              { pubkey: treasury, isSigner: false, isWritable: false },
              { pubkey: ata, isSigner: false, isWritable: false },
            ]
          : [{ pubkey: ata, isSigner: false, isWritable: false }];
      const dMsg = new TransactionMessage({
        payerKey: treasury,
        recentBlockhash: TEST_BLOCKHASH,
        instructions: [
          new TransactionInstruction({
            programId: ASSOCIATED_TOKEN_PROGRAM_ID,
            keys: [
              { pubkey: treasury, isSigner: true, isWritable: true },
              { pubkey: ata, isSigner: false, isWritable: true },
              { pubkey: treasury, isSigner: false, isWritable: false },
              { pubkey: wsol, isSigner: false, isWritable: false },
              { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
              { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
            ],
            data: Buffer.from([1]),
          }),
          new TransactionInstruction({
            programId: lighthouse,
            keys: lhKeys,
            data: Buffer.from([disc, 0, 1]),
          }),
        ],
      }).compileToV0Message();
      const dTx = new VersionedTransaction(dMsg);
      dTx.signatures[0] = new Uint8Array(64).fill(3);
      vi.spyOn(nacl.sign.detached, "verify").mockReturnValueOnce(true);
      expect(
        validateSignedWsolAtaV0Transaction(dTx.serialize(), TEST_BLOCKHASH).ok,
      ).toBe(true);
    }
  });

  it("rejects Lighthouse MemoryWrite/Close, unsupported discriminators, unapproved targets, Compute Budget abuses, and header/key tampering", async () => {
    const treasury = new PublicKey(APPROVED_TREASURY_WALLET);
    const ata = new PublicKey(EXPECTED_WSOL_ATA);
    const wsol = new PublicKey(WSOL_MINT);
    const computeBudget = new PublicKey(COMPUTE_BUDGET_PROGRAM_ID);
    const lighthouse = new PublicKey(LIGHTHOUSE_PROGRAM_ID);
    const rogue = (await Keypair.generate()).publicKey;

    const baseAtaIx = new TransactionInstruction({
      programId: ASSOCIATED_TOKEN_PROGRAM_ID,
      keys: [
        { pubkey: treasury, isSigner: true, isWritable: true },
        { pubkey: ata, isSigner: false, isWritable: true },
        { pubkey: treasury, isSigner: false, isWritable: false },
        { pubkey: wsol, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data: Buffer.from([1]),
    });

    function checkRejected(ixs: TransactionInstruction[]) {
      const m = new TransactionMessage({
        payerKey: treasury,
        recentBlockhash: TEST_BLOCKHASH,
        instructions: ixs,
      }).compileToV0Message();
      const t = new VersionedTransaction(m);
      t.signatures[0] = new Uint8Array(64).fill(5);
      return validateSignedWsolAtaV0Transaction(t.serialize(), TEST_BLOCKHASH);
    }

    // Lighthouse MemoryWrite (0) and MemoryClose (1)
    expect(
      checkRejected([
        baseAtaIx,
        new TransactionInstruction({
          programId: lighthouse,
          keys: [{ pubkey: treasury, isSigner: false, isWritable: false }],
          data: Buffer.from([0, 0, 1]),
        }),
      ]).ok,
    ).toBe(false);
    expect(
      checkRejected([
        baseAtaIx,
        new TransactionInstruction({
          programId: lighthouse,
          keys: [{ pubkey: treasury, isSigner: false, isWritable: false }],
          data: Buffer.from([1, 0, 1]),
        }),
      ]).ok,
    ).toBe(false);

    // Unsupported Lighthouse discriminators (7, 8, 11..17, 99)
    for (const badDisc of [7, 8, 11, 12, 13, 14, 15, 16, 17, 99]) {
      expect(
        checkRejected([
          baseAtaIx,
          new TransactionInstruction({
            programId: lighthouse,
            keys: [{ pubkey: treasury, isSigner: false, isWritable: false }],
            data: Buffer.from([badDisc, 0, 1]),
          }),
        ]).ok,
      ).toBe(false);
    }

    // Lighthouse referencing unapproved account (wsol mint or rogue)
    expect(
      checkRejected([
        baseAtaIx,
        new TransactionInstruction({
          programId: lighthouse,
          keys: [{ pubkey: wsol, isSigner: false, isWritable: false }],
          data: Buffer.from([5, 0, 1]),
        }),
      ]).ok,
    ).toBe(false);
    expect(
      checkRejected([
        baseAtaIx,
        new TransactionInstruction({
          programId: lighthouse,
          keys: [{ pubkey: rogue, isSigner: false, isWritable: false }],
          data: Buffer.from([5, 0, 1]),
        }),
      ]).ok,
    ).toBe(false);

    // Duplicate Compute Budget instructions
    const cuLim = Buffer.alloc(5);
    cuLim[0] = 0x02;
    cuLim.writeUInt32LE(200_000, 1);
    expect(
      checkRejected([
        baseAtaIx,
        new TransactionInstruction({ programId: computeBudget, keys: [], data: cuLim }),
        new TransactionInstruction({ programId: computeBudget, keys: [], data: cuLim }),
      ]).ok,
    ).toBe(false);

    // Malformed Compute Budget data (tag 0x01 / bad length / zero cuLimit)
    expect(
      checkRejected([
        baseAtaIx,
        new TransactionInstruction({
          programId: computeBudget,
          keys: [],
          data: Buffer.from([1, 0, 0, 0, 0]),
        }),
      ]).ok,
    ).toBe(false);
    expect(
      checkRejected([
        baseAtaIx,
        new TransactionInstruction({
          programId: computeBudget,
          keys: [],
          data: Buffer.from([2, 0, 0, 0, 0]),
        }),
      ]).ok,
    ).toBe(false);

    // Priority fee > 250,000 lamports (250,001 via ceiling)
    const cuPriceOver = Buffer.alloc(9);
    cuPriceOver[0] = 0x03;
    cuPriceOver.writeBigUInt64LE(BigInt(1_250_001), 1);
    expect(
      checkRejected([
        baseAtaIx,
        new TransactionInstruction({ programId: computeBudget, keys: [], data: cuLim }),
        new TransactionInstruction({ programId: computeBudget, keys: [], data: cuPriceOver }),
      ]).ok,
    ).toBe(false);

    // Zero signature
    const zeroTx = buildWsolAtaCreateV0Transaction(TEST_BLOCKHASH);
    expect(
      validateSignedWsolAtaV0Transaction(zeroTx.serialize(), TEST_BLOCKHASH).ok,
    ).toBe(false);

    // Unexpected writable privilege (reduce numReadonlyUnsignedAccounts by 1)
    const baseMsg = buildWsolAtaCreateV0Transaction(TEST_BLOCKHASH).message;
    const writableTampered = new MessageV0({
      header: {
        numRequiredSignatures: 1,
        numReadonlySignedAccounts: 0,
        numReadonlyUnsignedAccounts: 3,
      },
      staticAccountKeys: baseMsg.staticAccountKeys,
      recentBlockhash: baseMsg.recentBlockhash,
      compiledInstructions: baseMsg.compiledInstructions,
      addressTableLookups: [],
    });
    const wTx = new VersionedTransaction(writableTampered);
    wTx.signatures[0] = new Uint8Array(64).fill(1);
    expect(
      validateSignedWsolAtaV0Transaction(wTx.serialize(), TEST_BLOCKHASH).ok,
    ).toBe(false);

    // Unexpected signer privilege (numReadonlySignedAccounts = 1)
    const roSignerTampered = new MessageV0({
      header: {
        numRequiredSignatures: 1,
        numReadonlySignedAccounts: 1,
        numReadonlyUnsignedAccounts: 4,
      },
      staticAccountKeys: baseMsg.staticAccountKeys,
      recentBlockhash: baseMsg.recentBlockhash,
      compiledInstructions: baseMsg.compiledInstructions,
      addressTableLookups: [],
    });
    const rsTx = new VersionedTransaction(roSignerTampered);
    rsTx.signatures[0] = new Uint8Array(64).fill(1);
    expect(
      validateSignedWsolAtaV0Transaction(rsTx.serialize(), TEST_BLOCKHASH).ok,
    ).toBe(false);

    // Duplicate static keys
    const dupStatic = new MessageV0({
      header: baseMsg.header,
      staticAccountKeys: [...baseMsg.staticAccountKeys.slice(0, 5), treasury],
      recentBlockhash: baseMsg.recentBlockhash,
      compiledInstructions: baseMsg.compiledInstructions,
      addressTableLookups: [],
    });
    const dStaticTx = new VersionedTransaction(dupStatic);
    dStaticTx.signatures[0] = new Uint8Array(64).fill(1);
    expect(
      validateSignedWsolAtaV0Transaction(dStaticTx.serialize(), TEST_BLOCKHASH).ok,
    ).toBe(false);

    // Incorrect ATA account ordering (swap owner & ata)
    expect(
      checkRejected([
        new TransactionInstruction({
          programId: ASSOCIATED_TOKEN_PROGRAM_ID,
          keys: [
            { pubkey: treasury, isSigner: true, isWritable: true },
            { pubkey: treasury, isSigner: false, isWritable: false },
            { pubkey: ata, isSigner: false, isWritable: true },
            { pubkey: wsol, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
            { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
          ],
          data: Buffer.from([1]),
        }),
      ]).ok,
    ).toBe(false);

    // Unexpected program ID (Memo)
    expect(
      checkRejected([
        baseAtaIx,
        new TransactionInstruction({
          programId: new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
          keys: [],
          data: Buffer.from("hi"),
        }),
      ]).ok,
    ).toBe(false);
  });

  it("logs only non-sensitive structural diagnostics server-side and never exposes them in API responses", async () => {
    const { signCookie, signRedirect, dappPub, solflareKp } =
      await setupConnectedAndSignRequest();

    const treasury = new PublicKey(APPROVED_TREASURY_WALLET);
    const ata = new PublicKey(EXPECTED_WSOL_ATA);
    const wsol = new PublicKey(WSOL_MINT);
    const computeBudgetProgram = new PublicKey(
      "ComputeBudget111111111111111111111111111111",
    );
    const msgWithExtraProgram = new TransactionMessage({
      payerKey: treasury,
      recentBlockhash: TEST_BLOCKHASH,
      instructions: [
        new TransactionInstruction({
          programId: computeBudgetProgram,
          keys: [],
          data: Buffer.from([2, 0, 0, 0, 0]),
        }),
        new TransactionInstruction({
          programId: ASSOCIATED_TOKEN_PROGRAM_ID,
          keys: [
            { pubkey: treasury, isSigner: true, isWritable: true },
            { pubkey: ata, isSigner: false, isWritable: true },
            { pubkey: treasury, isSigner: false, isWritable: false },
            { pubkey: wsol, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
            { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
          ],
          data: Buffer.from([1]),
        }),
      ],
    }).compileToV0Message();
    const v0Tx = new VersionedTransaction(msgWithExtraProgram);
    const fakeSig = new Uint8Array(64).fill(9);
    v0Tx.signatures[0] = fakeSig;
    const serializedTxB58 = bs58.encode(v0Tx.serialize());

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const enc = encryptSignResponse({
      dappPub,
      solflareSecretKey: solflareKp.secretKey,
      payload: { transaction: serializedTxB58 },
    });
    const cbUrl = new URL(signRedirect.toString());
    cbUrl.searchParams.set("nonce", enc.nonce);
    cbUrl.searchParams.set("data", enc.data);

    const cbRes = await getCallback(
      new NextRequest(cbUrl.toString(), {
        headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${signCookie}` },
      }),
    );
    expect(cbRes.status).toBe(403);
    const bodyText = await cbRes.text();
    expect(bodyText).not.toContain("diagnostics");
    expect(bodyText).not.toContain("ComputeBudget");

    expect(warnSpy).toHaveBeenCalledTimes(1);
    const loggedText = warnSpy.mock.calls[0].join(" ");
    expect(loggedText).toContain("ComputeBudget111111111111111111111111111111");
    expect(loggedText).toContain('"numReadonlyUnsignedAccounts":5');
    expect(loggedText).toContain('"compiledInstructionCount":2');
    // Must never contain sensitive material
    expect(loggedText).not.toContain(TEST_BLOCKHASH);
    expect(loggedText).not.toContain(bs58.encode(fakeSig));
    expect(loggedText).not.toContain(serializedTxB58);
    expect(loggedText).not.toContain("solflare-session-token-123");
    expect(loggedText).not.toContain(enc.nonce);
    expect(loggedText).not.toContain(signRedirect.searchParams.get("state")!);
  });
});
