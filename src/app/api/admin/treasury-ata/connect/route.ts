import { NextRequest, NextResponse } from "next/server";
import {
  attachSessionCookie,
  getCanonicalAppOrigin,
  hashCallbackState,
  issueCallbackState,
  readSessionFromRequest,
  verifyCsrfHeader,
  verifySameOrigin,
} from "@/lib/services/treasury-ata/auth";
import {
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
      dappEncryptionSecretKey: keypair.secretKeyBase64Url,
      dappEncryptionPublicKey: keypair.publicKeyBase58,
      pendingConnectStateHash: hashCallbackState(state),
    },
  };

  const response = NextResponse.json(
    {
      ok: true,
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
