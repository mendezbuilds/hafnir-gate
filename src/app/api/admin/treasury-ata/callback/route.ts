import { NextRequest, NextResponse } from "next/server";
import { WSOL_MINT } from "@/lib/services/trading/types";
import {
  EXPECTED_WSOL_ATA,
  validateSignedWsolAtaV0Transaction,
} from "@/lib/services/treasury-ata/ata-transaction";
import {
  attachSessionCookie,
  consumeCallbackState,
  getCanonicalAppOrigin,
  hashCallbackState,
  readSessionFromRequest,
  SOLFLARE_CONNECTION_TTL_MS,
  VERIFIED_TX_TTL_MS,
} from "@/lib/services/treasury-ata/auth";
import {
  APPROVED_TREASURY_WALLET,
  decryptSolflareConnectResponse,
  decryptSolflareSignResponse,
} from "@/lib/services/treasury-ata/solflare-ul";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest) {
  const session = readSessionFromRequest(request);
  if (!session) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized or expired session." },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  const stateParam = request.nextUrl.searchParams.get("state");
  const consumed = await consumeCallbackState(session, stateParam);
  if (!consumed.ok) {
    return NextResponse.json(
      { ok: false, error: consumed.error },
      { status: consumed.status, headers: NO_STORE_HEADERS },
    );
  }

  const action = request.nextUrl.searchParams.get("action") ?? "connect";
  let appOrigin: string;
  try {
    appOrigin = getCanonicalAppOrigin(request);
  } catch {
    return NextResponse.json(
      { ok: false, error: "Untrusted application origin." },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }
  const errorCode = request.nextUrl.searchParams.get("errorCode");
  const errorMessage = request.nextUrl.searchParams.get("errorMessage");

  if (errorCode || errorMessage) {
    const updatedSession =
      action === "sign" && session.solflare
        ? { ...session, solflare: { ...session.solflare, pendingSign: undefined } }
        : { ...session, solflare: undefined };
    const redirectUrl = new URL("/admin/treasury-ata", appOrigin);
    redirectUrl.searchParams.set(
      "solflare_error",
      errorMessage || errorCode || "Solflare rejected request.",
    );
    const response = NextResponse.redirect(redirectUrl, {
      status: 302,
      headers: NO_STORE_HEADERS,
    });
    attachSessionCookie(response, request, updatedSession);
    return response;
  }

  const sf = session.solflare;
  const nonce = request.nextUrl.searchParams.get("nonce");
  const data = request.nextUrl.searchParams.get("data");

  if (action === "sign") {
    const now = Date.now();
    if (
      !sf ||
      !sf.solflareEncryptionPublicKey ||
      !sf.pendingSign ||
      sf.pendingSign.expiresAt <= now ||
      sf.pendingSign.stateHash !== hashCallbackState(stateParam!.trim())
    ) {
      return NextResponse.json(
        { ok: false, error: "No valid pending signing request in session." },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }

    const decryptedSign = decryptSolflareSignResponse({
      dappSecretKeyBase64Url: sf.dappEncryptionSecretKey,
      solflareEncryptionPublicKeyBase58: sf.solflareEncryptionPublicKey,
      nonceBase58: nonce,
      dataBase58: data,
    });

    if (!decryptedSign.ok) {
      const clearedSign = {
        ...session,
        solflare: { ...sf, pendingSign: undefined },
      };
      const response = NextResponse.json(
        { ok: false, error: decryptedSign.error },
        { status: decryptedSign.status, headers: NO_STORE_HEADERS },
      );
      attachSessionCookie(response, request, clearedSign);
      return response;
    }

    const verifiedTx = validateSignedWsolAtaV0Transaction(
      decryptedSign.signedTransactionBytes,
      sf.pendingSign.expectedBlockhash,
    );

    if (!verifiedTx.ok) {
      console.warn(
        "[treasury-ata] Signed transaction rejected:",
        JSON.stringify({
          error: verifiedTx.error,
          diagnostics: verifiedTx.diagnostics ?? null,
        }),
      );
      const clearedSign = {
        ...session,
        solflare: { ...sf, pendingSign: undefined },
      };
      const response = NextResponse.json(
        { ok: false, error: verifiedTx.error },
        { status: verifiedTx.status, headers: NO_STORE_HEADERS },
      );
      attachSessionCookie(response, request, clearedSign);
      return response;
    }

    // Critical: DO NOT broadcast in Step 3. Store verified summary + encrypted bytes in HttpOnly cookie for Step 4.
    const verifiedExpiresAt = Math.min(
      sf.connectionExpiresAt ?? session.exp,
      now + VERIFIED_TX_TTL_MS,
    );
    const verifiedSession = {
      ...session,
      solflare: {
        ...sf,
        pendingSign: undefined,
        verifiedSignedTx: {
          signatureBase58: verifiedTx.signatureBase58,
          blockhash: verifiedTx.blockhash,
          verifiedAt: now,
          expiresAt: verifiedExpiresAt,
          signedTxBase64: Buffer.from(
            decryptedSign.signedTransactionBytes,
          ).toString("base64"),
          ata: EXPECTED_WSOL_ATA,
          payer: APPROVED_TREASURY_WALLET,
          mint: WSOL_MINT,
        },
      },
    };

    const redirectUrl = new URL("/admin/treasury-ata", appOrigin);
    redirectUrl.searchParams.set("signed", "1");
    const response = NextResponse.redirect(redirectUrl, {
      status: 302,
      headers: NO_STORE_HEADERS,
    });
    attachSessionCookie(response, request, verifiedSession);
    return response;
  }

  // Default: action === "connect"
  if (!sf?.dappEncryptionSecretKey || !sf.pendingConnectStateHash) {
    const clearedSession = { ...session, solflare: undefined };
    const response = NextResponse.json(
      { ok: false, error: "No pending Solflare connect handshake in session." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
    attachSessionCookie(response, request, clearedSession);
    return response;
  }

  if (sf.pendingConnectStateHash !== hashCallbackState(stateParam!.trim())) {
    const clearedSession = { ...session, solflare: undefined };
    const response = NextResponse.json(
      { ok: false, error: "Invalid or mismatched Solflare connect state." },
      { status: 403, headers: NO_STORE_HEADERS },
    );
    attachSessionCookie(response, request, clearedSession);
    return response;
  }

  const solflarePub = request.nextUrl.searchParams.get(
    "solflare_encryption_public_key",
  );
  const decrypted = decryptSolflareConnectResponse({
    dappSecretKeyBase64Url: sf.dappEncryptionSecretKey,
    solflareEncryptionPublicKeyBase58: solflarePub,
    nonceBase58: nonce,
    dataBase58: data,
  });

  if (!decrypted.ok) {
    const clearedSession = { ...session, solflare: undefined };
    const response = NextResponse.json(
      { ok: false, error: decrypted.error },
      { status: decrypted.status, headers: NO_STORE_HEADERS },
    );
    attachSessionCookie(response, request, clearedSession);
    return response;
  }

  const now = Date.now();
  const connectionExpiresAt = Math.min(
    session.exp,
    now + SOLFLARE_CONNECTION_TTL_MS,
  );
  const connectedSession = {
    ...session,
    solflare: {
      dappEncryptionSecretKey: sf.dappEncryptionSecretKey,
      dappEncryptionPublicKey: sf.dappEncryptionPublicKey,
      solflareEncryptionPublicKey: solflarePub!.trim(),
      solflareSession: decrypted.payload.session,
      connectedWallet: decrypted.payload.public_key,
      connectedAt: now,
      connectionExpiresAt,
    },
  };

  const redirectUrl = new URL("/admin/treasury-ata", appOrigin);
  redirectUrl.searchParams.set("connected", "1");
  const response = NextResponse.redirect(redirectUrl, {
    status: 302,
    headers: NO_STORE_HEADERS,
  });
  attachSessionCookie(response, request, connectedSession);
  return response;
}
