import { NextRequest, NextResponse } from "next/server";
import {
  executeControlledTreasuryAtaBroadcast,
  type SignedTxEncoding,
} from "@/lib/services/treasury-ata/ata-broadcast";
import {
  attachSessionCookie,
  readSessionFromRequest,
  verifyCsrfHeader,
  verifySameOrigin,
} from "@/lib/services/treasury-ata/auth";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };
const ALLOWED_BODY_KEYS = new Set(["signedTransaction", "encoding"]);

export async function POST(request: NextRequest) {
  if (!verifySameOrigin(request, { requireOriginOrReferer: true })) {
    return NextResponse.json(
      { ok: false, error: "Forbidden origin" },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  const session = readSessionFromRequest(request);
  if (!session) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized" },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  if (!verifyCsrfHeader(request, session)) {
    return NextResponse.json(
      { ok: false, error: "Invalid CSRF token" },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  let body: Record<string, unknown> = {};
  const rawBody = await request.text();
  if (rawBody.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(rawBody);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return NextResponse.json(
          { ok: false, error: "Invalid JSON payload." },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { ok: false, error: "Invalid JSON payload." },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
  }

  for (const key of Object.keys(body)) {
    if (!ALLOWED_BODY_KEYS.has(key)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Arbitrary transaction parameters or overrides are not permitted.",
        },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
  }

  let signedTransaction: string | undefined;
  if (body.signedTransaction !== undefined) {
    if (typeof body.signedTransaction !== "string") {
      return NextResponse.json(
        { ok: false, error: "signedTransaction must be a string." },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    signedTransaction = body.signedTransaction;
  }

  let encoding: SignedTxEncoding = "base64";
  if (body.encoding !== undefined) {
    if (body.encoding !== "base64" && body.encoding !== "base58") {
      return NextResponse.json(
        { ok: false, error: "Unsupported encoding; use base64 or base58." },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    encoding = body.encoding;
  }

  const now = Date.now();
  const sf = session.solflare;
  if (
    !sf ||
    !sf.connectionExpiresAt ||
    sf.connectionExpiresAt <= now ||
    !sf.verifiedSignedTx ||
    sf.verifiedSignedTx.expiresAt <= now
  ) {
    return NextResponse.json(
      {
        ok: false,
        status: "conflict",
        error:
          "Active Solflare connection and valid Step 3 verified transaction are required.",
      },
      { status: 409, headers: NO_STORE_HEADERS },
    );
  }

  const rpcUrl = process.env.SOLANA_RPC_URL?.trim();
  if (!rpcUrl) {
    return NextResponse.json(
      {
        ok: false,
        error: "Solana RPC is not configured for treasury broadcast.",
      },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  const result = await executeControlledTreasuryAtaBroadcast({
    signedTransaction,
    encoding,
    rpcUrl,
    sessionId: session.sid,
    verifiedSignedTx: sf.verifiedSignedTx,
    sessionBroadcast: session.ataBroadcast,
    now,
  });

  if (!result.ok) {
    const response = NextResponse.json(
      {
        ok: false,
        status: result.broadcastStatus,
        ...(result.signature ? { signature: result.signature } : {}),
        ...(result.confirmationStatus
          ? { confirmationStatus: result.confirmationStatus }
          : {}),
        ...(result.ataVerified !== undefined
          ? { ataVerified: result.ataVerified }
          : {}),
        error: result.error,
      },
      { status: result.status, headers: NO_STORE_HEADERS },
    );
    if (result.sessionSummary) {
      const clearVerified =
        result.sessionSummary.status === "ambiguous" ||
        result.sessionSummary.status === "finalized";
      attachSessionCookie(response, request, {
        ...session,
        solflare: clearVerified
          ? { ...sf, verifiedSignedTx: undefined }
          : sf,
        ataBroadcast: result.sessionSummary,
      });
    } else if (result.broadcastStatus === "rejected") {
      attachSessionCookie(response, request, {
        ...session,
        solflare: { ...sf, verifiedSignedTx: undefined },
      });
    }
    return response;
  }

  const response = NextResponse.json(
    {
      ok: true,
      signature: result.signature,
      confirmationStatus: result.confirmationStatus,
      ataVerification: result.ataVerification,
    },
    { status: 200, headers: NO_STORE_HEADERS },
  );
  attachSessionCookie(response, request, {
    ...session,
    solflare: { ...sf, verifiedSignedTx: undefined },
    ataBroadcast: result.sessionSummary,
  });
  return response;
}
