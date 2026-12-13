import { NextRequest, NextResponse } from "next/server";
import {
  attachSessionCookie,
  clearSessionCookie,
  createTreasuryAtaSession,
  readSessionFromRequest,
  verifyAdminSecret,
  verifyCsrfHeader,
  verifySameOrigin,
} from "@/lib/services/treasury-ata/auth";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest) {
  const session = readSessionFromRequest(request);
  if (!session) {
    return NextResponse.json(
      { authenticated: false, error: "Unauthorized" },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }
  const now = Date.now();
  const solflareConnected = Boolean(
    session.solflare?.connectedWallet &&
      session.solflare?.connectionExpiresAt &&
      session.solflare.connectionExpiresAt > now &&
      (session.solflare.connectionMode === "extension" ||
        session.solflare.solflareSession),
  );
  return NextResponse.json(
    {
      authenticated: true,
      expiresAt: session.exp,
      csrfToken: session.csrf,
      solflareConnected,
      connectionMode: solflareConnected
        ? (session.solflare!.connectionMode ?? "universal_link")
        : null,
      connectedWallet: solflareConnected
        ? session.solflare!.connectedWallet
        : null,
      connectionExpiresAt: solflareConnected
        ? session.solflare!.connectionExpiresAt
        : null,
      verifiedSignedTx:
        solflareConnected && session.solflare!.verifiedSignedTx
          ? {
              signatureBase58: session.solflare!.verifiedSignedTx.signatureBase58,
              blockhash: session.solflare!.verifiedSignedTx.blockhash,
              verifiedAt: session.solflare!.verifiedSignedTx.verifiedAt,
              expiresAt: session.solflare!.verifiedSignedTx.expiresAt,
              ata: session.solflare!.verifiedSignedTx.ata,
              payer: session.solflare!.verifiedSignedTx.payer,
              mint: session.solflare!.verifiedSignedTx.mint,
            }
          : null,
      ataBroadcast: session.ataBroadcast ?? null,
    },
    { headers: NO_STORE_HEADERS },
  );
}

export async function POST(request: NextRequest) {
  if (!verifySameOrigin(request, { requireOriginOrReferer: true })) {
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }

  let bodySecret: string | undefined;
  const authHeader = request.headers.get("authorization");
  if (authHeader?.toLowerCase().startsWith("bearer ")) {
    bodySecret = authHeader.slice(7);
  } else {
    try {
      const parsed = (await request.json()) as { secret?: unknown };
      if (typeof parsed?.secret === "string") {
        bodySecret = parsed.secret;
      }
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }
  }

  const check = verifyAdminSecret(bodySecret);
  if (!check.ok) {
    return NextResponse.json({ error: check.error }, { status: check.status });
  }

  const session = createTreasuryAtaSession();
  const response = NextResponse.json({
    ok: true,
    authenticated: true,
    expiresAt: session.exp,
    csrfToken: session.csrf,
  });
  if (!attachSessionCookie(response, request, session)) {
    return NextResponse.json(
      { error: "Unable to issue encrypted session cookie." },
      { status: 503 },
    );
  }
  return response;
}

export async function DELETE(request: NextRequest) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }
  const session = readSessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!verifyCsrfHeader(request, session)) {
    return NextResponse.json({ error: "Invalid CSRF token" }, { status: 403 });
  }
  const response = NextResponse.json({ ok: true, authenticated: false });
  clearSessionCookie(response, request);
  return response;
}
