import {
  type Blockhash,
  Keypair,
  MessageAddressTableLookup,
  MessageV0,
  PublicKey,
  SystemProgram,
  Transaction,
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
  MAINNET_GENESIS_HASH,
  resetBroadcastGuardForTests,
} from "@/lib/services/treasury-ata/ata-broadcast";
import {
  buildWsolAtaCreateV0Transaction,
  EXPECTED_WSOL_ATA,
} from "@/lib/services/treasury-ata/ata-transaction";
import {
  createTreasuryAtaSession,
  encryptSessionCookie,
  TREASURY_ATA_SESSION_COOKIE,
} from "@/lib/services/treasury-ata/auth";
import { APPROVED_TREASURY_WALLET } from "@/lib/services/treasury-ata/solflare-ul";
import { POST as postBroadcast } from "../broadcast/route";
import { GET as getSession, POST as postSession } from "../session/route";

const mockGetGenesisHash = vi.fn();
const mockIsBlockhashValid = vi.fn();
const mockGetParsedAccountInfo = vi.fn();
const mockGetSignatureStatuses = vi.fn();
const mockGetLatestBlockhash = vi.fn();
const mockSendRawTransaction = vi.fn();
const mockConfirmTransaction = vi.fn();

vi.mock("@solana/web3.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@solana/web3.js")>();
  return {
    ...actual,
    Connection: vi.fn().mockImplementation(function () {
      return {
        getGenesisHash: mockGetGenesisHash,
        isBlockhashValid: mockIsBlockhashValid,
        getParsedAccountInfo: mockGetParsedAccountInfo,
        getSignatureStatuses: mockGetSignatureStatuses,
        getLatestBlockhash: mockGetLatestBlockhash,
        sendRawTransaction: mockSendRawTransaction,
        confirmTransaction: mockConfirmTransaction,
      };
    }),
  };
});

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

async function createVerifiedSession(
  signed: ReturnType<typeof makeFakeSignedV0Tx>,
  opts?: { verifiedExpiresAt?: number; connectionExpiresAt?: number },
) {
  const now = Date.now();
  const session = createTreasuryAtaSession(now);
  session.solflare = {
    dappEncryptionSecretKey: "dapp-secret",
    dappEncryptionPublicKey: "dapp-pub",
    solflareEncryptionPublicKey: "sf-pub",
    solflareSession: "sf-session",
    connectedWallet: APPROVED_TREASURY_WALLET,
    connectedAt: now,
    connectionExpiresAt: opts?.connectionExpiresAt ?? now + 10 * 60 * 1000,
    verifiedSignedTx: {
      signatureBase58: signed.signatureBase58,
      blockhash: TEST_BLOCKHASH,
      verifiedAt: now,
      expiresAt: opts?.verifiedExpiresAt ?? now + 3 * 60 * 1000,
      signedTxBase64: signed.base64,
      ata: EXPECTED_WSOL_ATA,
      payer: APPROVED_TREASURY_WALLET,
      mint: WSOL_MINT,
    },
  };
  return {
    csrfToken: session.csrf,
    cookie: encryptSessionCookie(session)!,
  };
}

function buildBroadcastRequest(params: {
  body: unknown;
  cookie?: string;
  csrfToken?: string;
  origin?: string;
}) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    host: HOST,
    origin: params.origin ?? `https://${HOST}`,
    "x-forwarded-proto": "https",
  };
  if (params.cookie) {
    headers.cookie = `${TREASURY_ATA_SESSION_COOKIE}=${params.cookie}`;
  }
  if (params.csrfToken) {
    headers["x-csrf-token"] = params.csrfToken;
  }
  return new NextRequest(`https://${HOST}/api/admin/treasury-ata/broadcast`, {
    method: "POST",
    headers,
    body: typeof params.body === "string" ? params.body : JSON.stringify(params.body),
  });
}

function makeFakeSignedV0Tx(blockhash = TEST_BLOCKHASH, fillByte = 7) {
  const tx = buildWsolAtaCreateV0Transaction(blockhash);
  const sig = new Uint8Array(64).fill(fillByte);
  tx.signatures[0] = sig;
  return {
    tx,
    rawBytes: tx.serialize(),
    base64: Buffer.from(tx.serialize()).toString("base64"),
    base58: bs58.encode(tx.serialize()),
    signatureBase58: bs58.encode(sig),
  };
}

function makeFinalizedAtaAccount(params?: {
  owner?: string;
  mint?: string;
  program?: PublicKey;
  state?: string;
}) {
  return {
    value: {
      executable: false,
      lamports: 2_039_280,
      owner: params?.program ?? SPL_TOKEN_PROGRAM_ID,
      rentEpoch: 0,
      data: {
        program: "spl-token",
        space: 165,
        parsed: {
          type: "account",
          info: {
            owner: params?.owner ?? APPROVED_TREASURY_WALLET,
            mint: params?.mint ?? WSOL_MINT,
            state: params?.state ?? "initialized",
          },
        },
      },
    },
  };
}

describe("Controlled Solana Treasury ATA Broadcast (Step 4)", () => {
  const originalSecret = process.env.HAFNIR_TREASURY_ADMIN_SECRET;
  const originalRpcUrl = process.env.SOLANA_RPC_URL;

  beforeEach(() => {
    process.env.HAFNIR_TREASURY_ADMIN_SECRET = TEST_SECRET;
    process.env.SOLANA_RPC_URL = "https://rpc.test.local/?api-key=SECRET_RPC_KEY";
    resetBroadcastGuardForTests();
    vi.clearAllMocks();

    mockGetGenesisHash.mockResolvedValue(MAINNET_GENESIS_HASH);
    mockIsBlockhashValid.mockResolvedValue({ context: { slot: 1 }, value: true });
    mockGetParsedAccountInfo.mockImplementation(
      async (_pubkey: PublicKey, commitment?: string) =>
        commitment === "finalized" ? makeFinalizedAtaAccount() : { value: null },
    );
    mockGetSignatureStatuses.mockResolvedValue({
      context: { slot: 1 },
      value: [null],
    });
    mockGetLatestBlockhash.mockResolvedValue({
      blockhash: TEST_BLOCKHASH,
      lastValidBlockHeight: BigInt(458_164_764),
    });
    mockConfirmTransaction.mockResolvedValue({
      context: { slot: 2 },
      value: { err: null },
    });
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

  it("rejects unauthorized requests, bad CSRF, and untrusted origins", async () => {
    const signed = makeFakeSignedV0Tx();

    const noCookie = await postBroadcast(
      buildBroadcastRequest({ body: { signedTransaction: signed.base64 } }),
    );
    expect(noCookie.status).toBe(401);
    expect(noCookie.headers.get("cache-control")).toBe("no-store");

    const { csrfToken, cookie } = await createVerifiedSession(signed);

    const badCsrf = await postBroadcast(
      buildBroadcastRequest({
        body: { signedTransaction: signed.base64 },
        cookie,
        csrfToken: "wrong-csrf",
      }),
    );
    expect(badCsrf.status).toBe(403);

    const badOrigin = await postBroadcast(
      buildBroadcastRequest({
        body: { signedTransaction: signed.base64 },
        cookie,
        csrfToken,
        origin: "https://evil.attacker.com",
      }),
    );
    expect(badOrigin.status).toBe(403);
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it("rejects expired admin sessions", async () => {
    const now = Date.now();
    const expiredSession = createTreasuryAtaSession(now - 20 * 60 * 1000);
    const expiredCookie = encryptSessionCookie(expiredSession)!;

    const signed = makeFakeSignedV0Tx();
    const res = await postBroadcast(
      buildBroadcastRequest({
        body: { signedTransaction: signed.base64 },
        cookie: expiredCookie,
        csrfToken: expiredSession.csrf,
      }),
    );
    expect(res.status).toBe(401);
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it("rejects invalid transaction bytes, malformed encodings, and arbitrary parameter overrides", async () => {
    const signed = makeFakeSignedV0Tx();
    const { csrfToken, cookie } = await createVerifiedSession(signed);

    for (const payload of [
      { signedTransaction: "" },
      { signedTransaction: "not-valid-base64!!!" },
      { signedTransaction: Buffer.from([1, 2, 3]).toString("base64") },
      { signedTransaction: "!!!", encoding: "base58" },
      {
        signedTransaction: makeFakeSignedV0Tx().base64,
        treasuryWallet: (await Keypair.generate()).publicKey.toBase58(),
      },
      {
        signedTransaction: makeFakeSignedV0Tx().base64,
        mint: (await Keypair.generate()).publicKey.toBase58(),
      },
    ]) {
      const res = await postBroadcast(
        buildBroadcastRequest({ body: payload, cookie, csrfToken }),
      );
      expect(res.status).toBe(400);
    }
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it("rejects invalid or zero signatures", async () => {
    const badSig = makeFakeSignedV0Tx();
    const { csrfToken, cookie } = await createVerifiedSession(badSig);

    // Zero signature
    const zeroTx = buildWsolAtaCreateV0Transaction(TEST_BLOCKHASH);
    const zeroRes = await postBroadcast(
      buildBroadcastRequest({
        body: {
          signedTransaction: Buffer.from(zeroTx.serialize()).toString("base64"),
        },
        cookie,
        csrfToken,
      }),
    );
    expect(zeroRes.status).toBe(403);

    // Non-zero but invalid Ed25519 signature (real nacl.verify returns false)
    const badSigRes = await postBroadcast(
      buildBroadcastRequest({
        body: { signedTransaction: badSig.base64 },
        cookie,
        csrfToken,
      }),
    );
    expect(badSigRes.status).toBe(403);
    const badSigBody = (await badSigRes.json()) as { error: string };
    expect(badSigBody.error).toContain("Ed25519");
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it("rejects wrong treasury signer", async () => {
    const { csrfToken, cookie } = await createVerifiedSession(
      makeFakeSignedV0Tx(),
    );
    const attacker = await Keypair.generate();
    const ix = new TransactionInstruction({
      programId: ASSOCIATED_TOKEN_PROGRAM_ID,
      keys: [
        { pubkey: attacker.publicKey, isSigner: true, isWritable: true },
        {
          pubkey: new PublicKey(EXPECTED_WSOL_ATA),
          isSigner: false,
          isWritable: true,
        },
        { pubkey: attacker.publicKey, isSigner: false, isWritable: false },
        { pubkey: new PublicKey(WSOL_MINT), isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data: Buffer.from([1]),
    });
    const tx = new VersionedTransaction(
      new TransactionMessage({
        payerKey: attacker.publicKey,
        recentBlockhash: TEST_BLOCKHASH,
        instructions: [ix],
      }).compileToV0Message(),
    );
    await tx.sign([attacker]);

    const res = await postBroadcast(
      buildBroadcastRequest({
        body: { signedTransaction: Buffer.from(tx.serialize()).toString("base64") },
        cookie,
        csrfToken,
      }),
    );
    expect(res.status).toBe(403);
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it("rejects wrong ATA or wrong mint", async () => {
    const { csrfToken, cookie } = await createVerifiedSession(
      makeFakeSignedV0Tx(),
    );
    const treasury = new PublicKey(APPROVED_TREASURY_WALLET);
    const wrongAta = (await Keypair.generate()).publicKey;
    const wrongMint = (await Keypair.generate()).publicKey;

    for (const [ataKey, mintKey] of [
      [wrongAta, new PublicKey(WSOL_MINT)],
      [new PublicKey(EXPECTED_WSOL_ATA), wrongMint],
    ]) {
      const ix = new TransactionInstruction({
        programId: ASSOCIATED_TOKEN_PROGRAM_ID,
        keys: [
          { pubkey: treasury, isSigner: true, isWritable: true },
          { pubkey: ataKey, isSigner: false, isWritable: true },
          { pubkey: treasury, isSigner: false, isWritable: false },
          { pubkey: mintKey, isSigner: false, isWritable: false },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        ],
        data: Buffer.from([1]),
      });
      const tx = new VersionedTransaction(
        new TransactionMessage({
          payerKey: treasury,
          recentBlockhash: TEST_BLOCKHASH,
          instructions: [ix],
        }).compileToV0Message(),
      );
      tx.signatures[0] = new Uint8Array(64).fill(9);

      const res = await postBroadcast(
        buildBroadcastRequest({
          body: {
            signedTransaction: Buffer.from(tx.serialize()).toString("base64"),
          },
          cookie,
          csrfToken,
        }),
      );
      expect(res.status).toBe(403);
    }
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it("rejects unexpected instructions, programs, legacy transactions, and address lookup tables", async () => {
    const { csrfToken, cookie } = await createVerifiedSession(
      makeFakeSignedV0Tx(),
    );
    const treasury = new PublicKey(APPROVED_TREASURY_WALLET);

    // Unexpected SOL transfer instruction
    const transferTx = new VersionedTransaction(
      new TransactionMessage({
        payerKey: treasury,
        recentBlockhash: TEST_BLOCKHASH,
        instructions: [
          SystemProgram.transfer({
            fromPubkey: treasury,
            toPubkey: (await Keypair.generate()).publicKey,
            lamports: 1000,
          }),
        ],
      }).compileToV0Message(),
    );
    transferTx.signatures[0] = new Uint8Array(64).fill(5);
    const transferRes = await postBroadcast(
      buildBroadcastRequest({
        body: {
          signedTransaction: Buffer.from(transferTx.serialize()).toString("base64"),
        },
        cookie,
        csrfToken,
      }),
    );
    expect(transferRes.status).toBe(403);

    // Legacy transaction
    const legacyTx = new Transaction({
      feePayer: treasury,
      recentBlockhash: TEST_BLOCKHASH,
    }).add(
      new TransactionInstruction({
        programId: ASSOCIATED_TOKEN_PROGRAM_ID,
        keys: [
          { pubkey: treasury, isSigner: true, isWritable: true },
          {
            pubkey: new PublicKey(EXPECTED_WSOL_ATA),
            isSigner: false,
            isWritable: true,
          },
          { pubkey: treasury, isSigner: false, isWritable: false },
          { pubkey: new PublicKey(WSOL_MINT), isSigner: false, isWritable: false },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        ],
        data: Buffer.from([1]),
      }),
    );
    const legacyRes = await postBroadcast(
      buildBroadcastRequest({
        body: {
          signedTransaction: Buffer.from(
            await legacyTx.serialize({ requireAllSignatures: false }),
          ).toString("base64"),
        },
        cookie,
        csrfToken,
      }),
    );
    expect(legacyRes.status).toBe(403);

    // Address lookup table injection
    const baseV0 = buildWsolAtaCreateV0Transaction(TEST_BLOCKHASH);
    const m = baseV0.message as MessageV0;
    const lutMsg = new MessageV0({
      header: m.header,
      staticAccountKeys: m.staticAccountKeys,
      recentBlockhash: m.recentBlockhash,
      compiledInstructions: m.compiledInstructions,
      addressTableLookups: [
        {
          accountKey: (await Keypair.generate()).publicKey,
          writableIndexes: [],
          readonlyIndexes: [0],
        } as MessageAddressTableLookup,
      ],
    });
    const lutTx = new VersionedTransaction(lutMsg);
    lutTx.signatures[0] = new Uint8Array(64).fill(6);
    const lutRes = await postBroadcast(
      buildBroadcastRequest({
        body: {
          signedTransaction: Buffer.from(lutTx.serialize()).toString("base64"),
        },
        cookie,
        csrfToken,
      }),
    );
    expect(lutRes.status).toBe(403);
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it("rejects expired or invalid blockhash from RPC before broadcasting", async () => {
    const signed = makeFakeSignedV0Tx();
    const { csrfToken, cookie } = await createVerifiedSession(signed);
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValueOnce(true);
    mockIsBlockhashValid.mockResolvedValueOnce({ context: { slot: 1 }, value: false });

    const res = await postBroadcast(
      buildBroadcastRequest({
        body: { signedTransaction: signed.base64 },
        cookie,
        csrfToken,
      }),
    );
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("expired");
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it("handles RPC rejection without retrying and without leaking sensitive data", async () => {
    const signed = makeFakeSignedV0Tx();
    const { csrfToken, cookie } = await createVerifiedSession(signed);
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValueOnce(true);
    mockSendRawTransaction.mockRejectedValueOnce(
      new Error(
        "Transaction simulation failed at https://rpc.test.local/?api-key=SECRET_RPC_KEY",
      ),
    );

    const res = await postBroadcast(
      buildBroadcastRequest({
        body: { signedTransaction: signed.base64 },
        cookie,
        csrfToken,
      }),
    );
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(text).not.toContain("SECRET_RPC_KEY");
    expect(text).not.toContain(signed.base64);
    expect(mockSendRawTransaction).toHaveBeenCalledTimes(1);
  });

  it("handles RPC timeout as ambiguous and blocks duplicate retry attempts", async () => {
    const signed = makeFakeSignedV0Tx();
    const { csrfToken, cookie } = await createVerifiedSession(signed);
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValue(true);
    mockSendRawTransaction.mockRejectedValueOnce(
      new Error("Request timed out (ETIMEDOUT)"),
    );

    const firstRes = await postBroadcast(
      buildBroadcastRequest({
        body: { signedTransaction: signed.base64 },
        cookie,
        csrfToken,
      }),
    );
    expect(firstRes.status).toBe(504);
    const firstBody = (await firstRes.json()) as { status: string; signature: string };
    expect(firstBody.status).toBe("ambiguous");
    expect(firstBody.signature).toBe(signed.signatureBase58);
    expect(mockSendRawTransaction).toHaveBeenCalledTimes(1);

    const updatedCookie =
      extractCookieValue(firstRes.headers.get("set-cookie")) || cookie;

    // Duplicate retry must be blocked (409) without calling sendRawTransaction again
    const retryRes = await postBroadcast(
      buildBroadcastRequest({
        body: { signedTransaction: signed.base64 },
        cookie: updatedCookie,
        csrfToken,
      }),
    );
    expect(retryRes.status).toBe(409);
    expect(mockSendRawTransaction).toHaveBeenCalledTimes(1);
  });

  it("handles confirmation failure at confirmed or finalized level", async () => {
    const signed = makeFakeSignedV0Tx();
    const { csrfToken, cookie } = await createVerifiedSession(signed);
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValueOnce(true);
    mockSendRawTransaction.mockResolvedValueOnce(signed.signatureBase58);
    mockConfirmTransaction.mockResolvedValueOnce({
      context: { slot: 2 },
      value: { err: { InstructionError: [0, "Custom"] } },
    });

    const res = await postBroadcast(
      buildBroadcastRequest({
        body: { signedTransaction: signed.base64 },
        cookie,
        csrfToken,
      }),
    );
    expect(res.status).toBe(502);
    const body = (await res.json()) as { ok: boolean; confirmationStatus: string };
    expect(body.ok).toBe(false);
    expect(body.confirmationStatus).toBe("failed");
  });

  it("rejects finalized transaction when expected WSOL ATA is missing on-chain", async () => {
    const signed = makeFakeSignedV0Tx();
    const { csrfToken, cookie } = await createVerifiedSession(signed);
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValueOnce(true);
    mockSendRawTransaction.mockResolvedValueOnce(signed.signatureBase58);
    mockGetParsedAccountInfo.mockResolvedValueOnce({ value: null }); // pre-check
    mockGetParsedAccountInfo.mockResolvedValueOnce({ value: null }); // post-finalization missing

    const res = await postBroadcast(
      buildBroadcastRequest({
        body: { signedTransaction: signed.base64 },
        cookie,
        csrfToken,
      }),
    );
    expect(res.status).toBe(502);
    const body = (await res.json()) as {
      ok: boolean;
      ataVerified: boolean;
      error: string;
    };
    expect(body.ok).toBe(false);
    expect(body.ataVerified).toBe(false);
    expect(body.error).toContain("does not exist");
  });

  it("rejects finalized transaction when on-chain ATA has incorrect owner or mint", async () => {
    const signed1 = makeFakeSignedV0Tx(TEST_BLOCKHASH, 11);
    const { csrfToken, cookie } = await createVerifiedSession(signed1);
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValue(true);
    mockSendRawTransaction.mockResolvedValue(signed1.signatureBase58);
    const wrongOwner = (await Keypair.generate()).publicKey.toBase58();
    mockGetParsedAccountInfo
      .mockReset()
      .mockResolvedValueOnce({ value: null })
      .mockResolvedValueOnce(
        makeFinalizedAtaAccount({
          owner: wrongOwner,
        }),
      );

    const wrongOwnerRes = await postBroadcast(
      buildBroadcastRequest({
        body: { signedTransaction: signed1.base64 },
        cookie,
        csrfToken,
      }),
    );
    expect(wrongOwnerRes.status).toBe(502);
    const wrongOwnerBody = (await wrongOwnerRes.json()) as { error: string };
    expect(wrongOwnerBody.error).toContain("owner");

    resetBroadcastGuardForTests();
    const signed2 = makeFakeSignedV0Tx(TEST_BLOCKHASH, 12);
    const session2 = await createVerifiedSession(signed2);
    mockSendRawTransaction.mockResolvedValue(signed2.signatureBase58);
    const wrongMint = (await Keypair.generate()).publicKey.toBase58();
    mockGetParsedAccountInfo
      .mockReset()
      .mockResolvedValueOnce({ value: null })
      .mockResolvedValueOnce(
        makeFinalizedAtaAccount({
          mint: wrongMint,
        }),
      );

    const wrongMintRes = await postBroadcast(
      buildBroadcastRequest({
        body: { signedTransaction: signed2.base64 },
        cookie: session2.cookie,
        csrfToken: session2.csrfToken,
      }),
    );
    expect(wrongMintRes.status).toBe(502);
    const wrongMintBody = (await wrongMintRes.json()) as { error: string };
    expect(wrongMintBody.error).toContain("mint");
  });

  it("finalizes, verifies on-chain WSOL ATA, returns structured status, and blocks duplicate broadcast", async () => {
    const signed = makeFakeSignedV0Tx();
    const { csrfToken, cookie } = await createVerifiedSession(signed);
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValue(true);
    mockSendRawTransaction.mockResolvedValueOnce(signed.signatureBase58);

    const res = await postBroadcast(
      buildBroadcastRequest({
        body: { signedTransaction: signed.base58, encoding: "base58" },
        cookie,
        csrfToken,
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as {
      ok: boolean;
      signature: string;
      confirmationStatus: string;
      ataVerification: {
        exists: boolean;
        ata: string;
        owner: string;
        mint: string;
        program: string;
        state: string;
      };
    };

    expect(body).toEqual({
      ok: true,
      signature: signed.signatureBase58,
      confirmationStatus: "finalized",
      ataVerification: {
        exists: true,
        ata: EXPECTED_WSOL_ATA,
        owner: APPROVED_TREASURY_WALLET,
        mint: WSOL_MINT,
        program: SPL_TOKEN_PROGRAM_ID.toBase58(),
        state: "initialized",
      },
    });
    expect(mockSendRawTransaction).toHaveBeenCalledWith(signed.rawBytes, {
      skipPreflight: false,
      preflightCommitment: "confirmed",
      maxRetries: BigInt(0),
    });
    expect(mockConfirmTransaction).toHaveBeenNthCalledWith(
      1,
      {
        signature: signed.signatureBase58,
        blockhash: TEST_BLOCKHASH,
        lastValidBlockHeight: BigInt(458_164_764),
      },
      "confirmed",
    );
    expect(mockConfirmTransaction).toHaveBeenNthCalledWith(
      2,
      {
        signature: signed.signatureBase58,
        blockhash: TEST_BLOCKHASH,
        lastValidBlockHeight: BigInt(458_164_764),
      },
      "finalized",
    );

    // Duplicate broadcast after finalization must be rejected (409)
    const updatedCookie =
      extractCookieValue(res.headers.get("set-cookie")) || cookie;
    const dupRes = await postBroadcast(
      buildBroadcastRequest({
        body: { signedTransaction: signed.base64 },
        cookie: updatedCookie,
        csrfToken,
      }),
    );
    expect(dupRes.status).toBe(409);
    expect(mockSendRawTransaction).toHaveBeenCalledTimes(1);
  });

  it("requires Step 3 verifiedSignedTx and rejects missing, expired, or mismatched session bindings", async () => {
    const signed = makeFakeSignedV0Tx();

    // Missing verifiedSignedTx (only logged-in session, no Step 3)
    const loginRes = await postSession(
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
    const loginBody = (await loginRes.json()) as { csrfToken: string };
    const loginCookie = extractCookieValue(loginRes.headers.get("set-cookie"));

    const missingStep3 = await postBroadcast(
      buildBroadcastRequest({
        body: { signedTransaction: signed.base64 },
        cookie: loginCookie,
        csrfToken: loginBody.csrfToken,
      }),
    );
    expect(missingStep3.status).toBe(409);

    // Expired verifiedSignedTx
    const expiredVerified = await createVerifiedSession(signed, {
      verifiedExpiresAt: Date.now() - 1000,
    });
    const expiredRes = await postBroadcast(
      buildBroadcastRequest({
        body: {},
        cookie: expiredVerified.cookie,
        csrfToken: expiredVerified.csrfToken,
      }),
    );
    expect(expiredRes.status).toBe(409);

    // Mismatched signature vs session verifiedSignedTx
    const sessionForSig1 = await createVerifiedSession(signed);
    const otherSigned = makeFakeSignedV0Tx(TEST_BLOCKHASH, 99);
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValueOnce(true);
    const mismatchRes = await postBroadcast(
      buildBroadcastRequest({
        body: { signedTransaction: otherSigned.base64 },
        cookie: sessionForSig1.cookie,
        csrfToken: sessionForSig1.csrfToken,
      }),
    );
    expect(mismatchRes.status).toBe(403);
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it("broadcasts using HttpOnly session-carried bytes without exposing signedTxBase64 in GET /session", async () => {
    const signed = makeFakeSignedV0Tx();
    const { csrfToken, cookie } = await createVerifiedSession(signed);

    const sessionRes = await getSession(
      new NextRequest(`https://${HOST}/api/admin/treasury-ata/session`, {
        headers: { cookie: `${TREASURY_ATA_SESSION_COOKIE}=${cookie}` },
      }),
    );
    expect(sessionRes.status).toBe(200);
    const sessionJson = await sessionRes.text();
    expect(sessionJson).not.toContain(signed.base64);
    expect(sessionJson).not.toContain("signedTxBase64");

    vi.spyOn(nacl.sign.detached, "verify").mockReturnValueOnce(true);
    mockSendRawTransaction.mockResolvedValueOnce(signed.signatureBase58);

    const broadcastRes = await postBroadcast(
      buildBroadcastRequest({
        body: {},
        cookie,
        csrfToken,
      }),
    );
    expect(broadcastRes.status).toBe(200);
    expect(mockSendRawTransaction).toHaveBeenCalledWith(signed.rawBytes, {
      skipPreflight: false,
      preflightCommitment: "confirmed",
      maxRetries: BigInt(0),
    });
  });

  it("blocks duplicate broadcast via on-chain getSignatureStatuses even after process restart", async () => {
    const signed = makeFakeSignedV0Tx();
    const { csrfToken, cookie } = await createVerifiedSession(signed);
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValueOnce(true);

    // Simulate process restart (in-memory guard cleared) while signature already exists on-chain
    resetBroadcastGuardForTests();
    mockGetSignatureStatuses.mockResolvedValueOnce({
      context: { slot: 10 },
      value: [{ slot: 9, confirmations: 5, err: null, confirmationStatus: "confirmed" }],
    });

    const res = await postBroadcast(
      buildBroadcastRequest({
        body: {},
        cookie,
        csrfToken,
      }),
    );
    expect(res.status).toBe(409);
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it("fails closed to ambiguous on unknown RPC submission errors and blocks retry", async () => {
    const signed = makeFakeSignedV0Tx();
    const { csrfToken, cookie } = await createVerifiedSession(signed);
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValueOnce(true);
    mockSendRawTransaction.mockRejectedValueOnce(
      new Error("Unexpected upstream transport glitch"),
    );

    const res = await postBroadcast(
      buildBroadcastRequest({
        body: {},
        cookie,
        csrfToken,
      }),
    );
    expect(res.status).toBe(504);
    const body = (await res.json()) as { status: string };
    expect(body.status).toBe("ambiguous");

    const updatedCookie =
      extractCookieValue(res.headers.get("set-cookie")) || cookie;
    const retryRes = await postBroadcast(
      buildBroadcastRequest({
        body: { signedTransaction: signed.base64 },
        cookie: updatedCookie,
        csrfToken,
      }),
    );
    expect(retryRes.status).toBe(409);
    expect(mockSendRawTransaction).toHaveBeenCalledTimes(1);
  });

  it("rejects finalized ATA when parsed.info.state is not initialized", async () => {
    const signed = makeFakeSignedV0Tx();
    const { csrfToken, cookie } = await createVerifiedSession(signed);
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValueOnce(true);
    mockSendRawTransaction.mockResolvedValueOnce(signed.signatureBase58);
    mockGetParsedAccountInfo
      .mockReset()
      .mockResolvedValueOnce({ value: null })
      .mockResolvedValueOnce(makeFinalizedAtaAccount({ state: "frozen" }));

    const res = await postBroadcast(
      buildBroadcastRequest({
        body: {},
        cookie,
        csrfToken,
      }),
    );
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string; ataVerified: boolean };
    expect(body.ataVerified).toBe(false);
    expect(body.error).toContain("not initialized");
  });

  it("blocks a new signed transaction when a previous signature is already finalized", async () => {
    const first = makeFakeSignedV0Tx(TEST_BLOCKHASH, 21);
    const s1 = await createVerifiedSession(first);
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValue(true);
    mockSendRawTransaction.mockResolvedValueOnce(first.signatureBase58);

    const firstRes = await postBroadcast(
      buildBroadcastRequest({
        body: {},
        cookie: s1.cookie,
        csrfToken: s1.csrfToken,
      }),
    );
    expect(firstRes.status).toBe(200);

    const second = makeFakeSignedV0Tx(TEST_BLOCKHASH, 22);
    const s2 = await createVerifiedSession(second);
    const secondRes = await postBroadcast(
      buildBroadcastRequest({
        body: {},
        cookie: s2.cookie,
        csrfToken: s2.csrfToken,
      }),
    );
    expect(secondRes.status).toBe(409);
    expect(mockSendRawTransaction).toHaveBeenCalledTimes(1);
  });

  it("keeps a still-valid ambiguous previous signature blocked and does not broadcast a new signature", async () => {
    const first = makeFakeSignedV0Tx(TEST_BLOCKHASH, 31);
    const s1 = await createVerifiedSession(first);
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValue(true);
    mockSendRawTransaction.mockRejectedValueOnce(new Error("RPC timeout"));

    const firstRes = await postBroadcast(
      buildBroadcastRequest({
        body: {},
        cookie: s1.cookie,
        csrfToken: s1.csrfToken,
      }),
    );
    expect(firstRes.status).toBe(504);

    // New signature signed while previous ambiguous blockhash is still valid
    const second = makeFakeSignedV0Tx(TEST_BLOCKHASH, 32);
    const s2 = await createVerifiedSession(second);

    mockGetParsedAccountInfo.mockResolvedValueOnce({ value: null });
    mockGetSignatureStatuses.mockResolvedValueOnce({
      context: { slot: 10 },
      value: [null],
    });
    mockIsBlockhashValid.mockResolvedValueOnce({
      context: { slot: 10 },
      value: true,
    });

    const secondRes = await postBroadcast(
      buildBroadcastRequest({
        body: {},
        cookie: s2.cookie,
        csrfToken: s2.csrfToken,
      }),
    );
    expect(secondRes.status).toBe(409);
    const body = (await secondRes.json()) as { error: string };
    expect(body.error).toContain("valid blockhash window");
    expect(mockSendRawTransaction).toHaveBeenCalledTimes(1);
  });

  it("permits safe retry with a new signature after reconciling an expired, absent ambiguous previous signature", async () => {
    const first = makeFakeSignedV0Tx(TEST_BLOCKHASH, 41);
    const s1 = await createVerifiedSession(first);
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValue(true);
    mockSendRawTransaction.mockRejectedValueOnce(new Error("RPC timeout"));

    const firstRes = await postBroadcast(
      buildBroadcastRequest({
        body: {},
        cookie: s1.cookie,
        csrfToken: s1.csrfToken,
      }),
    );
    expect(firstRes.status).toBe(504);

    // Reconciliation sees: ATA absent, prev sig null, prev blockhash expired (false)
    // Pre-flight for second sig sees: current blockhash valid (true), ATA absent, sig null
    const secondBlockhash =
      "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM" as Blockhash;
    const second = makeFakeSignedV0Tx(secondBlockhash, 42);
    const s2 = await createVerifiedSession({
      ...second,
      tx: buildWsolAtaCreateV0Transaction(secondBlockhash),
    });
    // Ensure session verifiedSignedTx has secondBlockhash
    const session2 = createTreasuryAtaSession(Date.now());
    session2.solflare = {
      dappEncryptionSecretKey: "dapp-secret",
      dappEncryptionPublicKey: "dapp-pub",
      solflareEncryptionPublicKey: "sf-pub",
      solflareSession: "sf-session",
      connectedWallet: APPROVED_TREASURY_WALLET,
      connectedAt: Date.now(),
      connectionExpiresAt: Date.now() + 10 * 60 * 1000,
      verifiedSignedTx: {
        signatureBase58: second.signatureBase58,
        blockhash: secondBlockhash,
        verifiedAt: Date.now(),
        expiresAt: Date.now() + 3 * 60 * 1000,
        signedTxBase64: second.base64,
        ata: EXPECTED_WSOL_ATA,
        payer: APPROVED_TREASURY_WALLET,
        mint: WSOL_MINT,
      },
    };
    const cookie2 = encryptSessionCookie(session2)!;

    mockGetParsedAccountInfo
      .mockReset()
      .mockResolvedValueOnce({ value: null }) // reconcile prev ATA
      .mockResolvedValueOnce({ value: null }) // preflight current ATA
      .mockResolvedValueOnce(makeFinalizedAtaAccount()); // post-finalization check
    mockGetSignatureStatuses
      .mockReset()
      .mockResolvedValueOnce({ context: { slot: 10 }, value: [null] }) // reconcile prev sig
      .mockResolvedValueOnce({ context: { slot: 11 }, value: [null] }); // preflight current sig
    mockIsBlockhashValid
      .mockReset()
      .mockResolvedValueOnce({ context: { slot: 10 }, value: false }) // prev blockhash expired
      .mockResolvedValueOnce({ context: { slot: 11 }, value: true }); // current blockhash valid
    mockSendRawTransaction.mockResolvedValueOnce(second.signatureBase58);

    const secondRes = await postBroadcast(
      buildBroadcastRequest({
        body: {},
        cookie: cookie2,
        csrfToken: session2.csrf,
      }),
    );
    expect(secondRes.status).toBe(200);
    const body = (await secondRes.json()) as { ok: boolean; signature: string };
    expect(body.ok).toBe(true);
    expect(body.signature).toBe(second.signatureBase58);
    expect(mockSendRawTransaction).toHaveBeenCalledTimes(2);
    void s2;
  });

  it("recognizes an existing valid WSOL ATA without re-broadcasting", async () => {
    const signed = makeFakeSignedV0Tx(TEST_BLOCKHASH, 51);
    const { csrfToken, cookie } = await createVerifiedSession(signed);
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValueOnce(true);
    mockGetParsedAccountInfo.mockResolvedValueOnce(makeFinalizedAtaAccount());

    const res = await postBroadcast(
      buildBroadcastRequest({
        body: {},
        cookie,
        csrfToken,
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      ataVerification: { exists: boolean; owner: string; mint: string; state: string };
    };
    expect(body.ok).toBe(true);
    expect(body.ataVerification.exists).toBe(true);
    expect(body.ataVerification.owner).toBe(APPROVED_TREASURY_WALLET);
    expect(body.ataVerification.mint).toBe(WSOL_MINT);
    expect(body.ataVerification.state).toBe("initialized");
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it("triggers a hard stop if an existing on-chain ATA has unexpected owner, mint, or authority/program", async () => {
    const signed = makeFakeSignedV0Tx(TEST_BLOCKHASH, 61);
    const { csrfToken, cookie } = await createVerifiedSession(signed);
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValue(true);

    const wrongOwner = (await Keypair.generate()).publicKey.toBase58();
    mockGetParsedAccountInfo.mockResolvedValueOnce(
      makeFinalizedAtaAccount({ owner: wrongOwner }),
    );
    const ownerRes = await postBroadcast(
      buildBroadcastRequest({ body: {}, cookie, csrfToken }),
    );
    expect(ownerRes.status).toBe(502);
    expect(((await ownerRes.json()) as { ataVerified: boolean }).ataVerified).toBe(false);

    resetBroadcastGuardForTests();
    const wrongMint = (await Keypair.generate()).publicKey.toBase58();
    mockGetParsedAccountInfo.mockResolvedValueOnce(
      makeFinalizedAtaAccount({ mint: wrongMint }),
    );
    const mintRes = await postBroadcast(
      buildBroadcastRequest({ body: {}, cookie, csrfToken }),
    );
    expect(mintRes.status).toBe(502);
    expect(((await mintRes.json()) as { ataVerified: boolean }).ataVerified).toBe(false);

    resetBroadcastGuardForTests();
    mockGetParsedAccountInfo.mockResolvedValueOnce(
      makeFinalizedAtaAccount({ program: SystemProgram.programId }),
    );
    const progRes = await postBroadcast(
      buildBroadcastRequest({ body: {}, cookie, csrfToken }),
    );
    expect(progRes.status).toBe(502);
    expect(((await progRes.json()) as { ataVerified: boolean }).ataVerified).toBe(false);
    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it("blocks duplicate broadcast of the same signature after server restart via persisted encrypted session cookie", async () => {
    const signed = makeFakeSignedV0Tx(TEST_BLOCKHASH, 65);
    const { csrfToken, cookie } = await createVerifiedSession(signed);
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValue(true);
    mockSendRawTransaction.mockRejectedValueOnce(new Error("RPC timeout"));

    const firstRes = await postBroadcast(
      buildBroadcastRequest({ body: {}, cookie, csrfToken }),
    );
    expect(firstRes.status).toBe(504);

    // Simulate server restart: process-local state is wiped, and we re-attach the same signed tx
    // to a session carrying the persisted encrypted ataBroadcast from firstRes.
    resetBroadcastGuardForTests();
    const freshSession = createTreasuryAtaSession(Date.now());
    freshSession.solflare = {
      dappEncryptionSecretKey: "dapp-secret",
      dappEncryptionPublicKey: "dapp-pub",
      solflareEncryptionPublicKey: "sf-pub",
      solflareSession: "sf-session",
      connectedWallet: APPROVED_TREASURY_WALLET,
      connectedAt: Date.now(),
      connectionExpiresAt: Date.now() + 10 * 60 * 1000,
      verifiedSignedTx: {
        signatureBase58: signed.signatureBase58,
        blockhash: TEST_BLOCKHASH,
        verifiedAt: Date.now(),
        expiresAt: Date.now() + 3 * 60 * 1000,
        signedTxBase64: signed.base64,
        ata: EXPECTED_WSOL_ATA,
        payer: APPROVED_TREASURY_WALLET,
        mint: WSOL_MINT,
      },
    };
    freshSession.ataBroadcast = {
      signatureBase58: signed.signatureBase58,
      blockhash: TEST_BLOCKHASH,
      status: "ambiguous",
      updatedAt: Date.now(),
    };
    const freshCookie = encryptSessionCookie(freshSession)!;

    const retryRes = await postBroadcast(
      buildBroadcastRequest({
        body: {},
        cookie: freshCookie,
        csrfToken: freshSession.csrf,
      }),
    );
    expect(retryRes.status).toBe(409);
    expect(mockSendRawTransaction).toHaveBeenCalledTimes(1);
  });

  it("reconciles an ambiguous operation on a fresh server instance using persisted encrypted session state", async () => {
    const first = makeFakeSignedV0Tx(TEST_BLOCKHASH, 66);
    const s1 = await createVerifiedSession(first);
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValue(true);
    mockSendRawTransaction.mockRejectedValueOnce(new Error("RPC timeout"));

    const firstRes = await postBroadcast(
      buildBroadcastRequest({
        body: {},
        cookie: s1.cookie,
        csrfToken: s1.csrfToken,
      }),
    );
    expect(firstRes.status).toBe(504);

    // Simulate a fresh server instance (process-local memory cleared) with a new signed tx
    // and the persisted encrypted ataBroadcast (including blockhash) in the session cookie.
    resetBroadcastGuardForTests();
    const secondBlockhash =
      "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM" as Blockhash;
    const second = makeFakeSignedV0Tx(secondBlockhash, 67);
    const session2 = createTreasuryAtaSession(Date.now());
    session2.solflare = {
      dappEncryptionSecretKey: "dapp-secret",
      dappEncryptionPublicKey: "dapp-pub",
      solflareEncryptionPublicKey: "sf-pub",
      solflareSession: "sf-session",
      connectedWallet: APPROVED_TREASURY_WALLET,
      connectedAt: Date.now(),
      connectionExpiresAt: Date.now() + 10 * 60 * 1000,
      verifiedSignedTx: {
        signatureBase58: second.signatureBase58,
        blockhash: secondBlockhash,
        verifiedAt: Date.now(),
        expiresAt: Date.now() + 3 * 60 * 1000,
        signedTxBase64: second.base64,
        ata: EXPECTED_WSOL_ATA,
        payer: APPROVED_TREASURY_WALLET,
        mint: WSOL_MINT,
      },
    };
    session2.ataBroadcast = {
      signatureBase58: first.signatureBase58,
      blockhash: TEST_BLOCKHASH,
      status: "ambiguous",
      updatedAt: Date.now(),
    };
    const cookie2 = encryptSessionCookie(session2)!;

    mockGetParsedAccountInfo
      .mockReset()
      .mockResolvedValueOnce({ value: null }) // reconcile prev ATA
      .mockResolvedValueOnce({ value: null }) // preflight current ATA
      .mockResolvedValueOnce(makeFinalizedAtaAccount()); // post-finalization check
    mockGetSignatureStatuses
      .mockReset()
      .mockResolvedValueOnce({ context: { slot: 10 }, value: [null] }) // reconcile prev sig
      .mockResolvedValueOnce({ context: { slot: 11 }, value: [null] }); // preflight current sig
    mockIsBlockhashValid
      .mockReset()
      .mockResolvedValueOnce({ context: { slot: 10 }, value: false }) // prev blockhash expired
      .mockResolvedValueOnce({ context: { slot: 11 }, value: true }); // current blockhash valid
    mockSendRawTransaction.mockResolvedValueOnce(second.signatureBase58);

    const res = await postBroadcast(
      buildBroadcastRequest({
        body: {},
        cookie: cookie2,
        csrfToken: session2.csrf,
      }),
    );
    expect(res.status).toBe(200);
    expect(mockSendRawTransaction).toHaveBeenCalledTimes(2);
  });

  it("fails closed when RPCs disagree on blockhash validity during ambiguous reconciliation", async () => {
    const prevFallback = process.env.SOLANA_FALLBACK_RPC_URL;
    process.env.SOLANA_FALLBACK_RPC_URL = "https://fallback-rpc.test.local";
    try {
      const first = makeFakeSignedV0Tx(TEST_BLOCKHASH, 68);
      const s1 = await createVerifiedSession(first);
      vi.spyOn(nacl.sign.detached, "verify").mockReturnValue(true);
      mockSendRawTransaction.mockRejectedValueOnce(new Error("RPC timeout"));

      const firstRes = await postBroadcast(
        buildBroadcastRequest({
          body: {},
          cookie: s1.cookie,
          csrfToken: s1.csrfToken,
        }),
      );
      expect(firstRes.status).toBe(504);

      const second = makeFakeSignedV0Tx(TEST_BLOCKHASH, 69);
      const s2 = await createVerifiedSession(second);

      // Both RPCs say ATA null and sig null, but disagree on isBlockhashValid (false vs true) -> 409
      mockGetParsedAccountInfo
        .mockResolvedValueOnce({ value: null })
        .mockResolvedValueOnce({ value: null });
      mockGetSignatureStatuses
        .mockResolvedValueOnce({ context: { slot: 10 }, value: [null] })
        .mockResolvedValueOnce({ context: { slot: 10 }, value: [null] });
      mockIsBlockhashValid
        .mockResolvedValueOnce({ context: { slot: 10 }, value: false })
        .mockResolvedValueOnce({ context: { slot: 10 }, value: true });

      const disagreeRes = await postBroadcast(
        buildBroadcastRequest({
          body: {},
          cookie: s2.cookie,
          csrfToken: s2.csrfToken,
        }),
      );
      expect(disagreeRes.status).toBe(409);
      expect(mockSendRawTransaction).toHaveBeenCalledTimes(1);
    } finally {
      if (prevFallback === undefined) {
        delete process.env.SOLANA_FALLBACK_RPC_URL;
      } else {
        process.env.SOLANA_FALLBACK_RPC_URL = prevFallback;
      }
    }
  });

  it("fails closed when RPCs disagree or an RPC outage occurs during ambiguous reconciliation", async () => {
    const prevFallback = process.env.SOLANA_FALLBACK_RPC_URL;
    process.env.SOLANA_FALLBACK_RPC_URL = "https://fallback-rpc.test.local";
    try {
      const first = makeFakeSignedV0Tx(TEST_BLOCKHASH, 71);
      const s1 = await createVerifiedSession(first);
      vi.spyOn(nacl.sign.detached, "verify").mockReturnValue(true);
      mockSendRawTransaction.mockRejectedValueOnce(new Error("RPC timeout"));

      const firstRes = await postBroadcast(
        buildBroadcastRequest({
          body: {},
          cookie: s1.cookie,
          csrfToken: s1.csrfToken,
        }),
      );
      expect(firstRes.status).toBe(504);

      const second = makeFakeSignedV0Tx(TEST_BLOCKHASH, 72);
      const s2 = await createVerifiedSession(second);

      // Primary RPC says null sig & expired blockhash, fallback RPC says sig exists on-chain -> disagree -> 409
      mockGetParsedAccountInfo
        .mockResolvedValueOnce({ value: null })
        .mockResolvedValueOnce({ value: null });
      mockGetSignatureStatuses
        .mockResolvedValueOnce({ context: { slot: 10 }, value: [null] })
        .mockResolvedValueOnce({
          context: { slot: 10 },
          value: [{ slot: 9, confirmations: 1, err: null, confirmationStatus: "confirmed" }],
        });
      mockIsBlockhashValid
        .mockResolvedValueOnce({ context: { slot: 10 }, value: false })
        .mockResolvedValueOnce({ context: { slot: 10 }, value: false });

      const disagreeRes = await postBroadcast(
        buildBroadcastRequest({
          body: {},
          cookie: s2.cookie,
          csrfToken: s2.csrfToken,
        }),
      );
      expect(disagreeRes.status).toBe(409);
      expect(mockSendRawTransaction).toHaveBeenCalledTimes(1);

      // RPC outage during reconciliation -> 503 fail closed
      mockGetParsedAccountInfo.mockRejectedValueOnce(new Error("ECONNRESET"));
      const outageRes = await postBroadcast(
        buildBroadcastRequest({
          body: {},
          cookie: s2.cookie,
          csrfToken: s2.csrfToken,
        }),
      );
      expect(outageRes.status).toBe(503);
      expect(mockSendRawTransaction).toHaveBeenCalledTimes(1);
    } finally {
      if (prevFallback === undefined) {
        delete process.env.SOLANA_FALLBACK_RPC_URL;
      } else {
        process.env.SOLANA_FALLBACK_RPC_URL = prevFallback;
      }
    }
  });

  it("uses verifiedSignedTx.lastValidBlockHeight for confirmTransaction and fails closed if invalid", async () => {
    const signed = makeFakeSignedV0Tx(TEST_BLOCKHASH, 75);
    const now = Date.now();
    const session = createTreasuryAtaSession(now);
    session.solflare = {
      connectionMode: "extension",
      dappEncryptionSecretKey: "ext",
      dappEncryptionPublicKey: "ext",
      connectedWallet: APPROVED_TREASURY_WALLET,
      connectedAt: now,
      connectionExpiresAt: now + 600_000,
      verifiedSignedTx: {
        signatureBase58: signed.signatureBase58,
        blockhash: TEST_BLOCKHASH,
        lastValidBlockHeight: 123_456_789,
        verifiedAt: now,
        expiresAt: now + 180_000,
        signedTxBase64: signed.base64,
        ata: EXPECTED_WSOL_ATA,
        payer: APPROVED_TREASURY_WALLET,
        mint: WSOL_MINT,
      },
    };
    const cookie = encryptSessionCookie(session)!;

    vi.spyOn(nacl.sign.detached, "verify").mockReturnValueOnce(true);
    mockSendRawTransaction.mockResolvedValueOnce(signed.signatureBase58);

    const okRes = await postBroadcast(
      buildBroadcastRequest({ body: {}, cookie, csrfToken: session.csrf }),
    );
    expect(okRes.status).toBe(200);
    expect(mockConfirmTransaction).toHaveBeenNthCalledWith(
      1,
      {
        signature: signed.signatureBase58,
        blockhash: TEST_BLOCKHASH,
        lastValidBlockHeight: BigInt(123_456_789),
      },
      "confirmed",
    );
    expect(mockConfirmTransaction).toHaveBeenNthCalledWith(
      2,
      {
        signature: signed.signatureBase58,
        blockhash: TEST_BLOCKHASH,
        lastValidBlockHeight: BigInt(123_456_789),
      },
      "finalized",
    );

    resetBroadcastGuardForTests();
    session.solflare.verifiedSignedTx!.lastValidBlockHeight = -1;
    const badCookie = encryptSessionCookie(session)!;
    vi.spyOn(nacl.sign.detached, "verify").mockReturnValueOnce(true);
    const badRes = await postBroadcast(
      buildBroadcastRequest({ body: {}, cookie: badCookie, csrfToken: session.csrf }),
    );
    expect(badRes.status).toBe(409);
  });
});
