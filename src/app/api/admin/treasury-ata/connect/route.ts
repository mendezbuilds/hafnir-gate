import { PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { NextRequest, NextResponse } from "next/server";
import nacl from "tweetnacl";
import {
  attachSessionCookie,
  consumeCallbackState,
  getCanonicalAppOrigin,
  hashCallbackState,
  issueCallbackState,
  readSessionFromRequest,
  SOLFLARE_CONNECTION_TTL_MS,
  verifyCsrfHeader,
  verifySameOrigin,
} from "@/lib/services/treasury-ata/auth";
import {
  APPROVED_TREASURY_WALLET,
  buildSolflareConnectUrl,
  generateDappEncryptionKeypair,
} from "@/lib/services/treasury-ata/solflare-ul";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest) {
  if (!verifySameOrigin(request, { requireOriginOrReferer: true })) {
    return NextResponse.json(
      { error: "Forbidden origin" },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }
  const session = readSessionFromRequest(request);
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }
  if (!verifyCsrfHeader(request, session)) {
    return NextResponse.json(
      { error: "Invalid CSRF token" },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  let appOrigin: string;
  try {
    appOrigin = getCanonicalAppOrigin(request);
  } catch {
    return NextResponse.json(
      { error: "Untrusted application origin." },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  let mode: "universal_link" | "extension" = "universal_link";
  const rawBody = await request.text();
  if (rawBody.trim().length > 0) {
    try {
      const parsed = JSON.parse(rawBody) as { mode?: unknown };
      if (parsed?.mode === "extension") {
        mode = "extension";
      } else if (
        parsed?.mode !== undefined &&
        parsed.mode !== "universal_link"
      ) {
        return NextResponse.json(
          { error: "Unsupported connection mode." },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON payload." },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
  }

  if (mode === "extension") {
    const now = Date.now();
    const { state, exp } = await issueCallbackState(session, now);
    const challengeMessage = [
      "Hafnir Treasury ATA Admin Verification",
      `Wallet: ${APPROVED_TREASURY_WALLET}`,
      `Session: ${session.sid}`,
      `Nonce: ${state}`,
    ].join("\n");

    const updatedSession = {
      ...session,
      solflare: {
        connectionMode: "extension" as const,
        dappEncryptionSecretKey:
          session.solflare?.dappEncryptionSecretKey ?? "extension",
        dappEncryptionPublicKey:
          session.solflare?.dappEncryptionPublicKey ?? "extension",
        pendingExtensionConnect: {
          stateHash: hashCallbackState(state),
          challengeMessage,
          expiresAt: exp,
        },
      },
    };

    const response = NextResponse.json(
      {
        ok: true,
        mode: "extension",
        challengeMessage,
        state,
        stateExpiresAt: exp,
        expectedWallet: APPROVED_TREASURY_WALLET,
      },
      { headers: NO_STORE_HEADERS },
    );
    if (!attachSessionCookie(response, request, updatedSession)) {
      return NextResponse.json(
        { error: "Unable to persist Solflare extension handshake session." },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }
    return response;
  }

  const keypair = generateDappEncryptionKeypair();
  const { state, exp } = await issueCallbackState(session);
  const connectUrl = buildSolflareConnectUrl({
    appOrigin,
    dappEncryptionPublicKeyBase58: keypair.publicKeyBase58,
    state,
    cluster: "mainnet-beta",
  });

  const updatedSession = {
    ...session,
    solflare: {
      connectionMode: "universal_link" as const,
      dappEncryptionSecretKey: keypair.secretKeyBase64Url,
      dappEncryptionPublicKey: keypair.publicKeyBase58,
      pendingConnectStateHash: hashCallbackState(state),
    },
  };

  const response = NextResponse.json(
    {
      ok: true,
      mode: "universal_link",
      connectUrl,
      stateExpiresAt: exp,
    },
    { headers: NO_STORE_HEADERS },
  );
  if (!attachSessionCookie(response, request, updatedSession)) {
    return NextResponse.json(
      { error: "Unable to persist Solflare handshake session." },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }
  return response;
}

export async function PUT(request: NextRequest) {
  if (!verifySameOrigin(request, { requireOriginOrReferer: true })) {
    return NextResponse.json(
      { error: "Forbidden origin" },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }
  const session = readSessionFromRequest(request);
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }
  if (!verifyCsrfHeader(request, session)) {
    return NextResponse.json(
      { error: "Invalid CSRF token" },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  let body: { publicKey?: unknown; signature?: unknown; state?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON payload." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const publicKeyStr =
    typeof body.publicKey === "string" ? body.publicKey.trim() : "";
  const signatureStr =
    typeof body.signature === "string" ? body.signature.trim() : "";
  const stateParam = typeof body.state === "string" ? body.state.trim() : "";

  if (!publicKeyStr || !signatureStr || !stateParam) {
    return NextResponse.json(
      { error: "Missing extension verification parameters." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const consumed = await consumeCallbackState(session, stateParam);
  if (!consumed.ok) {
    return NextResponse.json(
      { error: consumed.error },
      { status: consumed.status, headers: NO_STORE_HEADERS },
    );
  }

  const now = Date.now();
  const pending = session.solflare?.pendingExtensionConnect;
  if (
    !pending ||
    pending.expiresAt <= now ||
    pending.stateHash !== hashCallbackState(stateParam)
  ) {
    return NextResponse.json(
      { error: "No valid pending Solflare extension challenge in session." },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  if (publicKeyStr !== APPROVED_TREASURY_WALLET) {
    return NextResponse.json(
      {
        error: `Connected wallet ${publicKeyStr} does not match approved treasury wallet.`,
      },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  let sigBytes: Uint8Array;
  let pubkeyBytes: Uint8Array;
  try {
    sigBytes = new Uint8Array(bs58.decode(signatureStr));
    pubkeyBytes = new PublicKey(publicKeyStr).toBytes();
  } catch {
    return NextResponse.json(
      { error: "Malformed extension public key or signature." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  if (
    sigBytes.length !== nacl.sign.signatureLength ||
    !nacl.sign.detached.verify(
      Buffer.from(pending.challengeMessage, "utf8"),
      sigBytes,
      pubkeyBytes,
    )
  ) {
    return NextResponse.json(
      { error: "Invalid Ed25519 challenge signature for treasury wallet." },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  const connectionExpiresAt = Math.min(
    session.exp,
    now + SOLFLARE_CONNECTION_TTL_MS,
  );
  const connectedSession = {
    ...session,
    solflare: {
      connectionMode: "extension" as const,
      dappEncryptionSecretKey:
        session.solflare?.dappEncryptionSecretKey ?? "extension",
      dappEncryptionPublicKey:
        session.solflare?.dappEncryptionPublicKey ?? "extension",
      connectedWallet: APPROVED_TREASURY_WALLET,
      connectedAt: now,
      connectionExpiresAt,
    },
  };

  const response = NextResponse.json(
    {
      ok: true,
      mode: "extension",
      connectedWallet: APPROVED_TREASURY_WALLET,
      connectionExpiresAt,
    },
    { headers: NO_STORE_HEADERS },
  );
  if (!attachSessionCookie(response, request, connectedSession)) {
    return NextResponse.json(
      { error: "Unable to persist verified Solflare extension session." },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }
  return response;
}
