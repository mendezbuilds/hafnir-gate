import { Connection, PublicKey } from "@solana/web3.js";
import { NextRequest, NextResponse } from "next/server";
import { WSOL_MINT } from "@/lib/services/trading/types";
import { decodeSignedTransactionBytes } from "@/lib/services/treasury-ata/ata-broadcast";
import {
  buildWsolAtaCreateV0Transaction,
  EXPECTED_WSOL_ATA,
  validateSignedWsolAtaV0Transaction,
} from "@/lib/services/treasury-ata/ata-transaction";
import {
  attachSessionCookie,
  consumeCallbackState,
  getCanonicalAppOrigin,
  hashCallbackState,
  issueCallbackState,
  readSessionFromRequest,
  SIGN_REQUEST_TTL_MS,
  VERIFIED_TX_TTL_MS,
  verifyCsrfHeader,
  verifySameOrigin,
} from "@/lib/services/treasury-ata/auth";
import {
  APPROVED_TREASURY_WALLET,
  buildSolflareSignTransactionUrl,
} from "@/lib/services/treasury-ata/solflare-ul";

const MAINNET_GENESIS_HASH = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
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

  const now = Date.now();
  const sf = session.solflare;
  const isExtension = sf?.connectionMode === "extension";
  const hasActiveConnection = Boolean(
    sf &&
      sf.connectedWallet === APPROVED_TREASURY_WALLET &&
      sf.connectionExpiresAt &&
      sf.connectionExpiresAt > now &&
      (isExtension || (sf.solflareSession && sf.solflareEncryptionPublicKey)),
  );
  if (!hasActiveConnection || !sf) {
    return NextResponse.json(
      { error: "Active Solflare treasury connection required." },
      { status: 409, headers: NO_STORE_HEADERS },
    );
  }

  const rpcUrl = process.env.SOLANA_RPC_URL?.trim();
  if (!rpcUrl) {
    return NextResponse.json(
      { error: "Solana RPC is not configured for treasury signing." },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  let genesisHash: string;
  let treasuryLamports: number;
  let ataExists: boolean;
  let rentExemptNum: number;
  let latestBlockhash: { blockhash: string; lastValidBlockHeight: bigint };
  let baseFee: number;
  let serializedTx: Uint8Array;

  try {
    const connection = new Connection(rpcUrl, "confirmed");
    genesisHash = await connection.getGenesisHash();
    if (genesisHash !== MAINNET_GENESIS_HASH) {
      return NextResponse.json(
        { error: "Configured Solana RPC is not connected to mainnet-beta." },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }

    const treasuryPubkey = new PublicKey(APPROVED_TREASURY_WALLET);
    const ataPubkey = new PublicKey(EXPECTED_WSOL_ATA);

    const [treasuryInfo, parsedAta, rentExempt, blockhashResp] =
      await Promise.all([
        connection.getAccountInfo(treasuryPubkey, "confirmed"),
        connection.getParsedAccountInfo(ataPubkey, "confirmed"),
        connection.getMinimumBalanceForRentExemption(165),
        connection.getLatestBlockhash("confirmed"),
      ]);

    treasuryLamports = Number(treasuryInfo?.lamports ?? 0);
    ataExists = Boolean(parsedAta.value);
    rentExemptNum = Number(rentExempt);
    latestBlockhash = blockhashResp;

    const tx = buildWsolAtaCreateV0Transaction(latestBlockhash.blockhash);
    serializedTx = tx.serialize();
    const feeResp = await connection.getFeeForMessage(tx.message, "confirmed");
    baseFee = Number(feeResp.value ?? 5000);
  } catch {
    return NextResponse.json(
      { error: "Unable to query Solana mainnet RPC." },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  if (ataExists) {
    return NextResponse.json(
      { error: "WSOL ATA is already initialized on-chain." },
      { status: 409, headers: NO_STORE_HEADERS },
    );
  }

  if (treasuryLamports < rentExemptNum + baseFee) {
    return NextResponse.json(
      { error: "Treasury SOL balance is insufficient for ATA rent + fee." },
      { status: 409, headers: NO_STORE_HEADERS },
    );
  }

  const { state } = await issueCallbackState(session, now);
  const signExpiresAt = Math.min(sf.connectionExpiresAt!, now + SIGN_REQUEST_TTL_MS);

  const updatedSession = {
    ...session,
    solflare: {
      ...sf,
      pendingSign: {
        expectedBlockhash: latestBlockhash.blockhash,
        lastValidBlockHeight: Number(latestBlockhash.lastValidBlockHeight),
        stateHash: hashCallbackState(state),
        expiresAt: signExpiresAt,
      },
      verifiedSignedTx: undefined,
    },
  };

  if (isExtension) {
    const response = NextResponse.json(
      {
        ok: true,
        mode: "extension",
        unsignedTxBase64: Buffer.from(serializedTx).toString("base64"),
        state,
        expectedBlockhash: latestBlockhash.blockhash,
        lastValidBlockHeight: Number(latestBlockhash.lastValidBlockHeight),
        rentExemptLamports: rentExemptNum,
        baseFeeLamports: baseFee,
        ata: EXPECTED_WSOL_ATA,
        mint: WSOL_MINT,
        payer: APPROVED_TREASURY_WALLET,
      },
      { headers: NO_STORE_HEADERS },
    );
    if (!attachSessionCookie(response, request, updatedSession)) {
      return NextResponse.json(
        { error: "Unable to persist signing request state." },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }
    return response;
  }

  const signUrl = buildSolflareSignTransactionUrl({
    appOrigin,
    dappEncryptionPublicKeyBase58: sf.dappEncryptionPublicKey,
    dappSecretKeyBase64Url: sf.dappEncryptionSecretKey,
    solflareEncryptionPublicKeyBase58: sf.solflareEncryptionPublicKey!,
    solflareSession: sf.solflareSession!,
    serializedTransactionBytes: serializedTx,
    state,
  });

  const response = NextResponse.json(
    {
      ok: true,
      mode: "universal_link",
      signUrl,
      expectedBlockhash: latestBlockhash.blockhash,
      lastValidBlockHeight: Number(latestBlockhash.lastValidBlockHeight),
      rentExemptLamports: rentExemptNum,
      baseFeeLamports: baseFee,
      ata: EXPECTED_WSOL_ATA,
      mint: WSOL_MINT,
      payer: APPROVED_TREASURY_WALLET,
    },
    { headers: NO_STORE_HEADERS },
  );
  if (!attachSessionCookie(response, request, updatedSession)) {
    return NextResponse.json(
      { error: "Unable to persist signing request state." },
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

  let body: { signedTransaction?: unknown; state?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON payload." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const signedTransaction =
    typeof body.signedTransaction === "string" ? body.signedTransaction : "";
  const stateParam = typeof body.state === "string" ? body.state.trim() : "";
  if (!signedTransaction || !stateParam) {
    return NextResponse.json(
      { error: "Missing signedTransaction or state parameter." },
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
  const sf = session.solflare;
  if (
    !sf ||
    sf.connectionMode !== "extension" ||
    sf.connectedWallet !== APPROVED_TREASURY_WALLET ||
    !sf.connectionExpiresAt ||
    sf.connectionExpiresAt <= now ||
    !sf.pendingSign ||
    sf.pendingSign.expiresAt <= now ||
    sf.pendingSign.stateHash !== hashCallbackState(stateParam)
  ) {
    return NextResponse.json(
      { error: "No valid pending extension signing request in session." },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  const decoded = decodeSignedTransactionBytes(signedTransaction, "base64");
  if (!decoded.ok) {
    const clearedSign = {
      ...session,
      solflare: { ...sf, pendingSign: undefined },
    };
    const response = NextResponse.json(
      { error: decoded.error },
      { status: 400, headers: NO_STORE_HEADERS },
    );
    attachSessionCookie(response, request, clearedSign);
    return response;
  }

  const verifiedTx = validateSignedWsolAtaV0Transaction(
    decoded.bytes,
    sf.pendingSign.expectedBlockhash,
  );
  if (!verifiedTx.ok) {
    const clearedSign = {
      ...session,
      solflare: { ...sf, pendingSign: undefined },
    };
    const response = NextResponse.json(
      { error: verifiedTx.error },
      { status: verifiedTx.status, headers: NO_STORE_HEADERS },
    );
    attachSessionCookie(response, request, clearedSign);
    return response;
  }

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
        ...(typeof sf.pendingSign.lastValidBlockHeight === "number"
          ? { lastValidBlockHeight: sf.pendingSign.lastValidBlockHeight }
          : {}),
        verifiedAt: now,
        expiresAt: verifiedExpiresAt,
        signedTxBase64: Buffer.from(decoded.bytes).toString("base64"),
        ata: EXPECTED_WSOL_ATA,
        payer: APPROVED_TREASURY_WALLET,
        mint: WSOL_MINT,
      },
    },
  };

  const response = NextResponse.json(
    {
      ok: true,
      signatureBase58: verifiedTx.signatureBase58,
      blockhash: verifiedTx.blockhash,
      lastValidBlockHeight: sf.pendingSign.lastValidBlockHeight ?? null,
      expiresAt: verifiedExpiresAt,
    },
    { headers: NO_STORE_HEADERS },
  );
  if (!attachSessionCookie(response, request, verifiedSession)) {
    return NextResponse.json(
      { error: "Unable to persist verified signed transaction." },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }
  return response;
}
