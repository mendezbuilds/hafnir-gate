import {
  type Blockhash,
  Connection,
  PublicKey,
} from "@solana/web3.js";
import bs58 from "bs58";
import { SPL_TOKEN_PROGRAM_ID } from "@/lib/services/launchpad/solana-instructions";
import { WSOL_MINT } from "@/lib/services/trading/types";
import {
  EXPECTED_WSOL_ATA,
  validateSignedWsolAtaV0Transaction,
} from "./ata-transaction";
import type {
  TreasuryAtaBroadcastSummary,
  VerifiedSignedTxSummary,
} from "./auth";
import { APPROVED_TREASURY_WALLET } from "./solflare-ul";

export const MAINNET_GENESIS_HASH =
  "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const MAX_SIGNED_TX_BYTES = 2048;
const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export type SignedTxEncoding = "base64" | "base58";

export interface AtaVerificationResult {
  exists: boolean;
  ata: string;
  owner: string | null;
  mint: string | null;
  program: string | null;
  state: string | null;
}

export type TreasuryAtaBroadcastResult =
  | {
      ok: true;
      status: 200;
      signature: string;
      confirmationStatus: "finalized";
      ataVerification: AtaVerificationResult;
      sessionSummary: TreasuryAtaBroadcastSummary;
    }
  | {
      ok: false;
      status: 400 | 403 | 409 | 502 | 503 | 504;
      broadcastStatus:
        | "invalid"
        | "conflict"
        | "rejected"
        | "ambiguous"
        | "failed"
        | "rpc_unavailable";
      signature?: string;
      confirmationStatus?: "unconfirmed" | "confirmed" | "finalized" | "failed";
      ataVerified?: boolean;
      error: string;
      sessionSummary?: TreasuryAtaBroadcastSummary;
    };

type GuardRecordStatus = "ambiguous" | "finalized" | "rejected" | "failed";

interface AmbiguousOperationRecord {
  signature: string;
  blockhash: string;
}

let broadcastInFlight = false;
let finalizedSignature: string | null = null;
let activeAmbiguousOperation: AmbiguousOperationRecord | null = null;
const signatureOutcomes = new Map<string, GuardRecordStatus>();

export function resetBroadcastGuardForTests(): void {
  broadcastInFlight = false;
  finalizedSignature = null;
  activeAmbiguousOperation = null;
  signatureOutcomes.clear();
}

export function decodeSignedTransactionBytes(
  encoded: string,
  encoding: SignedTxEncoding = "base64",
): { ok: true; bytes: Uint8Array } | { ok: false; error: string } {
  const trimmed = encoded.trim();
  if (!trimmed) {
    return { ok: false, error: "Signed transaction payload is empty." };
  }

  let bytes: Uint8Array;
  try {
    if (encoding === "base58") {
      bytes = new Uint8Array(bs58.decode(trimmed));
    } else if (encoding === "base64") {
      if (!BASE64_RE.test(trimmed)) {
        return { ok: false, error: "Malformed base64 signed transaction." };
      }
      bytes = new Uint8Array(Buffer.from(trimmed, "base64"));
    } else {
      return { ok: false, error: "Unsupported transaction encoding." };
    }
  } catch {
    return {
      ok: false,
      error: `Malformed ${encoding} signed transaction payload.`,
    };
  }

  if (bytes.length === 0 || bytes.length > MAX_SIGNED_TX_BYTES) {
    return {
      ok: false,
      error: "Signed transaction byte length is out of allowed bounds.",
    };
  }

  return { ok: true, bytes };
}

function isDeterministicRejectionError(err: unknown): boolean {
  if (!err) return false;
  const msg =
    err instanceof Error
      ? err.message.toLowerCase()
      : String(err).toLowerCase();
  return (
    msg.includes("transaction simulation failed") ||
    msg.includes("blockhash not found") ||
    msg.includes("already been processed") ||
    msg.includes("insufficient funds") ||
    msg.includes("insufficient lamports") ||
    msg.includes("instructionerror") ||
    msg.includes("accountinuse") ||
    msg.includes("-32002")
  );
}

function parseTokenAccountInfo(
  value: NonNullable<
    Awaited<ReturnType<Connection["getParsedAccountInfo"]>>["value"]
  >,
): {
  owner: string | null;
  mint: string | null;
  program: string;
  state: string | null;
} {
  const program = value.owner.toBase58();
  const data = value.data;
  if (
    data &&
    typeof data === "object" &&
    "parsed" in data &&
    data.parsed &&
    typeof data.parsed === "object"
  ) {
    const parsed = data.parsed as {
      type?: unknown;
      info?: { owner?: unknown; mint?: unknown; state?: unknown };
    };
    if (parsed.type === "account" && parsed.info) {
      return {
        owner: typeof parsed.info.owner === "string" ? parsed.info.owner : null,
        mint: typeof parsed.info.mint === "string" ? parsed.info.mint : null,
        program,
        state: typeof parsed.info.state === "string" ? parsed.info.state : null,
      };
    }
  }
  return { owner: null, mint: null, program, state: null };
}

function verifyExistingWsolAtaAccount(params: {
  accountValue: NonNullable<
    Awaited<ReturnType<Connection["getParsedAccountInfo"]>>["value"]
  >;
  signature: string;
  blockhash: string;
  now: number;
}): TreasuryAtaBroadcastResult {
  const parsed = parseTokenAccountInfo(params.accountValue);
  if (parsed.program !== SPL_TOKEN_PROGRAM_ID.toBase58()) {
    return {
      ok: false,
      status: 502,
      broadcastStatus: "failed",
      signature: params.signature,
      confirmationStatus: "finalized",
      ataVerified: false,
      error: "On-chain ATA is not owned by the SPL Token Program.",
      sessionSummary: {
        signatureBase58: params.signature,
        blockhash: params.blockhash,
        status: "failed",
        updatedAt: params.now,
      },
    };
  }

  if (parsed.owner !== APPROVED_TREASURY_WALLET) {
    return {
      ok: false,
      status: 502,
      broadcastStatus: "failed",
      signature: params.signature,
      confirmationStatus: "finalized",
      ataVerified: false,
      error: "On-chain WSOL ATA owner does not match approved treasury wallet.",
      sessionSummary: {
        signatureBase58: params.signature,
        blockhash: params.blockhash,
        status: "failed",
        updatedAt: params.now,
      },
    };
  }

  if (parsed.mint !== WSOL_MINT) {
    return {
      ok: false,
      status: 502,
      broadcastStatus: "failed",
      signature: params.signature,
      confirmationStatus: "finalized",
      ataVerified: false,
      error: "On-chain ATA mint does not match native WSOL mint.",
      sessionSummary: {
        signatureBase58: params.signature,
        blockhash: params.blockhash,
        status: "failed",
        updatedAt: params.now,
      },
    };
  }

  if (parsed.state !== "initialized") {
    return {
      ok: false,
      status: 502,
      broadcastStatus: "failed",
      signature: params.signature,
      confirmationStatus: "finalized",
      ataVerified: false,
      error: `On-chain WSOL ATA state is not initialized (${parsed.state ?? "unknown"}).`,
      sessionSummary: {
        signatureBase58: params.signature,
        blockhash: params.blockhash,
        status: "failed",
        updatedAt: params.now,
      },
    };
  }

  return {
    ok: true,
    status: 200,
    signature: params.signature,
    confirmationStatus: "finalized",
    ataVerification: {
      exists: true,
      ata: EXPECTED_WSOL_ATA,
      owner: parsed.owner,
      mint: parsed.mint,
      program: parsed.program,
      state: parsed.state,
    },
    sessionSummary: {
      signatureBase58: params.signature,
      blockhash: params.blockhash,
      status: "finalized",
      updatedAt: params.now,
    },
  };
}

function resolveVerificationRpcUrls(
  primaryRpcUrl: string,
  extraUrls?: string[],
): string[] {
  const candidates = [
    primaryRpcUrl,
    ...(extraUrls ?? []),
    process.env.SOLANA_FALLBACK_RPC_URL?.trim() ?? "",
    process.env.SOLANA_SECONDARY_RPC_URL?.trim() ?? "",
  ];
  return Array.from(new Set(candidates.filter((u) => u.length > 0)));
}

async function reconcilePreviousAmbiguousOperation(params: {
  rpcUrls: string[];
  prevSignature: string;
  prevBlockhash: string;
  currentSignature: string;
  now: number;
}): Promise<
  | { action: "proceed" }
  | { action: "stop"; result: TreasuryAtaBroadcastResult }
> {
  const ataPubkey = new PublicKey(EXPECTED_WSOL_ATA);
  let snapshots: Array<{
    ataValue: Awaited<ReturnType<Connection["getParsedAccountInfo"]>>["value"];
    sigStatus: Awaited<ReturnType<Connection["getSignatureStatuses"]>>["value"][0];
    blockhashValid: boolean;
  }>;

  try {
    snapshots = await Promise.all(
      params.rpcUrls.map(async (url) => {
        const conn = new Connection(url, "confirmed");
        const genesis = await conn.getGenesisHash();
        if (genesis !== MAINNET_GENESIS_HASH) {
          throw new Error("RPC not connected to mainnet-beta");
        }
        const [ataResp, sigResp, bhResp] = await Promise.all([
          conn.getParsedAccountInfo(ataPubkey, "confirmed"),
          conn.getSignatureStatuses([params.prevSignature], {
            searchTransactionHistory: true,
          }),
          conn.isBlockhashValid(params.prevBlockhash as Blockhash, {
            commitment: "confirmed",
          }),
        ]);
        return {
          ataValue: ataResp.value,
          sigStatus: sigResp.value?.[0] ?? null,
          blockhashValid: Boolean(bhResp?.value),
        };
      }),
    );
  } catch {
    return {
      action: "stop",
      result: {
        ok: false,
        status: 503,
        broadcastStatus: "rpc_unavailable",
        signature: params.currentSignature,
        error:
          "Unable to reconcile previous ambiguous treasury ATA broadcast across RPC.",
      },
    };
  }

  // Fail closed if multiple RPCs disagree on ATA existence, signature status, or blockhash validity.
  const first = snapshots[0]!;
  for (let i = 1; i < snapshots.length; i++) {
    const cur = snapshots[i]!;
    const ataAgree = Boolean(cur.ataValue) === Boolean(first.ataValue);
    const sigAgree =
      Boolean(cur.sigStatus) === Boolean(first.sigStatus) &&
      Boolean(cur.sigStatus?.err) === Boolean(first.sigStatus?.err);
    const bhAgree = cur.blockhashValid === first.blockhashValid;
    if (!ataAgree || !sigAgree || !bhAgree) {
      return {
        action: "stop",
        result: {
          ok: false,
          status: 409,
          broadcastStatus: "conflict",
          signature: params.currentSignature,
          error:
            "RPC providers disagreed while reconciling previous ambiguous treasury ATA broadcast; failing closed.",
        },
      };
    }
  }

  if (first.ataValue) {
    const verified = verifyExistingWsolAtaAccount({
      accountValue: first.ataValue,
      signature: params.prevSignature,
      blockhash: params.prevBlockhash,
      now: params.now,
    });
    if (verified.ok) {
      signatureOutcomes.set(params.prevSignature, "finalized");
      finalizedSignature = params.prevSignature;
      activeAmbiguousOperation = null;
    } else {
      signatureOutcomes.set(params.prevSignature, "failed");
    }
    return { action: "stop", result: verified };
  }

  if (first.sigStatus) {
    if (!first.sigStatus.err) {
      return {
        action: "stop",
        result: {
          ok: false,
          status: 409,
          broadcastStatus: "conflict",
          signature: params.currentSignature,
          error:
            "Previous treasury ATA broadcast is already on-chain; do not resubmit.",
        },
      };
    }
    // Previous signature landed and failed deterministically; ATA does not exist.
    signatureOutcomes.set(params.prevSignature, "failed");
    activeAmbiguousOperation = null;
    return { action: "proceed" };
  }

  // Previous signature status is null: only release if its blockhash is confirmed expired/invalid.
  if (first.blockhashValid) {
    return {
      action: "stop",
      result: {
        ok: false,
        status: 409,
        broadcastStatus: "conflict",
        signature: params.currentSignature,
        error:
          "A conflicting or ambiguous treasury ATA broadcast is still within its valid blockhash window; do not retry yet.",
      },
    };
  }

  signatureOutcomes.set(params.prevSignature, "failed");
  activeAmbiguousOperation = null;
  return { action: "proceed" };
}

export async function executeControlledTreasuryAtaBroadcast(params: {
  signedTransaction?: string;
  encoding?: SignedTxEncoding;
  rpcUrl: string;
  verificationRpcUrls?: string[];
  verifiedSignedTx?: VerifiedSignedTxSummary;
  sessionBroadcast?: TreasuryAtaBroadcastSummary;
  now?: number;
}): Promise<TreasuryAtaBroadcastResult> {
  const now = params.now ?? Date.now();

  if (!params.verifiedSignedTx) {
    return {
      ok: false,
      status: 409,
      broadcastStatus: "conflict",
      error: "No verified Step 3 signed transaction in active session.",
    };
  }

  if (params.verifiedSignedTx.expiresAt <= now) {
    return {
      ok: false,
      status: 409,
      broadcastStatus: "conflict",
      error: "Step 3 verified signed transaction has expired; please re-sign.",
    };
  }

  const rawEncoded =
    params.signedTransaction !== undefined
      ? params.signedTransaction
      : params.verifiedSignedTx.signedTxBase64;
  const encoding: SignedTxEncoding =
    params.signedTransaction !== undefined
      ? (params.encoding ?? "base64")
      : "base64";

  const decoded = decodeSignedTransactionBytes(rawEncoded, encoding);
  if (!decoded.ok) {
    return {
      ok: false,
      status: 400,
      broadcastStatus: "invalid",
      error: decoded.error,
    };
  }

  const validation = validateSignedWsolAtaV0Transaction(
    decoded.bytes,
    params.verifiedSignedTx.blockhash,
  );
  if (!validation.ok) {
    return {
      ok: false,
      status: validation.status,
      broadcastStatus: "invalid",
      error: validation.error,
    };
  }

  if (validation.signatureBase58 !== params.verifiedSignedTx.signatureBase58) {
    return {
      ok: false,
      status: 403,
      broadcastStatus: "invalid",
      error:
        "Signed transaction signature does not match verified session transaction.",
    };
  }

  if (
    params.verifiedSignedTx.lastValidBlockHeight !== undefined &&
    (!Number.isSafeInteger(params.verifiedSignedTx.lastValidBlockHeight) ||
      params.verifiedSignedTx.lastValidBlockHeight <= 0)
  ) {
    return {
      ok: false,
      status: 409,
      broadcastStatus: "conflict",
      error:
        "Verified transaction blockhash metadata is invalid; please re-sign in Step 3.",
    };
  }

  const signature = validation.signatureBase58;
  const currentBlockhash = validation.blockhash;
  const priorOutcome = signatureOutcomes.get(signature);

  if (
    finalizedSignature !== null ||
    priorOutcome === "finalized" ||
    params.sessionBroadcast?.status === "finalized"
  ) {
    return {
      ok: false,
      status: 409,
      broadcastStatus: "conflict",
      signature,
      error: "Treasury WSOL ATA broadcast has already been finalized.",
    };
  }

  if (
    priorOutcome === "ambiguous" ||
    (params.sessionBroadcast?.status === "ambiguous" &&
      params.sessionBroadcast.signatureBase58 === signature)
  ) {
    return {
      ok: false,
      status: 409,
      broadcastStatus: "conflict",
      signature,
      error:
        "Previous broadcast attempt for this signature had an ambiguous outcome; do not retry.",
    };
  }

  if (broadcastInFlight) {
    return {
      ok: false,
      status: 409,
      broadcastStatus: "conflict",
      signature,
      error: "A treasury ATA broadcast is already in progress.",
    };
  }

  const rpcUrls = resolveVerificationRpcUrls(
    params.rpcUrl,
    params.verificationRpcUrls,
  );

  // Determine if there is an unresolved ambiguous previous operation (different signature)
  // from either the session cookie (cross-instance) or in-process memory.
  const prevAmbiguous: AmbiguousOperationRecord | null =
    params.sessionBroadcast?.status === "ambiguous" &&
    params.sessionBroadcast.signatureBase58 !== signature
      ? params.sessionBroadcast.blockhash
        ? {
            signature: params.sessionBroadcast.signatureBase58,
            blockhash: params.sessionBroadcast.blockhash,
          }
        : null
      : activeAmbiguousOperation &&
          activeAmbiguousOperation.signature !== signature
        ? activeAmbiguousOperation
        : null;

  if (
    params.sessionBroadcast?.status === "ambiguous" &&
    params.sessionBroadcast.signatureBase58 !== signature &&
    !params.sessionBroadcast.blockhash
  ) {
    return {
      ok: false,
      status: 409,
      broadcastStatus: "conflict",
      signature,
      error:
        "A conflicting or ambiguous treasury ATA broadcast has already occurred and lacks blockhash metadata for reconciliation.",
    };
  }

  broadcastInFlight = true;
  try {
    if (prevAmbiguous) {
      const reconciled = await reconcilePreviousAmbiguousOperation({
        rpcUrls,
        prevSignature: prevAmbiguous.signature,
        prevBlockhash: prevAmbiguous.blockhash,
        currentSignature: signature,
        now,
      });
      if (reconciled.action === "stop") {
        return reconciled.result;
      }
    }

    const connection = new Connection(params.rpcUrl, "confirmed");

    let genesisHash: string;
    let blockhashValid = false;
    let existingAta: Awaited<ReturnType<Connection["getParsedAccountInfo"]>>;
    let existingSigStatus: Awaited<
      ReturnType<Connection["getSignatureStatuses"]>
    >;
    let latestBlockhash: { blockhash: Blockhash; lastValidBlockHeight: bigint };

    try {
      genesisHash = await connection.getGenesisHash();
      if (genesisHash !== MAINNET_GENESIS_HASH) {
        return {
          ok: false,
          status: 503,
          broadcastStatus: "rpc_unavailable",
          signature,
          error: "Configured Solana RPC is not connected to mainnet-beta.",
        };
      }

      const [bhValidResp, ataResp, sigStatusResp, latestResp] =
        await Promise.all([
          connection.isBlockhashValid(validation.blockhash as Blockhash, {
            commitment: "confirmed",
          }),
          connection.getParsedAccountInfo(
            new PublicKey(EXPECTED_WSOL_ATA),
            "confirmed",
          ),
          connection.getSignatureStatuses([signature], {
            searchTransactionHistory: true,
          }),
          connection.getLatestBlockhash("confirmed"),
        ]);

      blockhashValid = Boolean(bhValidResp?.value);
      existingAta = ataResp;
      existingSigStatus = sigStatusResp;
      latestBlockhash = latestResp;
    } catch {
      return {
        ok: false,
        status: 503,
        broadcastStatus: "rpc_unavailable",
        signature,
        error: "Unable to validate blockhash or ATA state against Solana RPC.",
      };
    }

    if (existingAta.value) {
      const verifiedExisting = verifyExistingWsolAtaAccount({
        accountValue: existingAta.value,
        signature,
        blockhash: currentBlockhash,
        now,
      });
      if (verifiedExisting.ok) {
        signatureOutcomes.set(signature, "finalized");
        finalizedSignature = signature;
        activeAmbiguousOperation = null;
      } else {
        signatureOutcomes.set(signature, "failed");
      }
      return verifiedExisting;
    }

    if (!blockhashValid) {
      return {
        ok: false,
        status: 409,
        broadcastStatus: "rejected",
        signature,
        error:
          "Transaction recentBlockhash is expired or invalid; please re-sign in Step 3.",
      };
    }

    if (existingSigStatus?.value?.[0]) {
      signatureOutcomes.set(signature, "ambiguous");
      activeAmbiguousOperation = { signature, blockhash: currentBlockhash };
      return {
        ok: false,
        status: 409,
        broadcastStatus: "conflict",
        signature,
        error:
          "Transaction signature already exists on-chain; do not resubmit.",
        sessionSummary: {
          signatureBase58: signature,
          blockhash: currentBlockhash,
          status: "ambiguous",
          updatedAt: now,
        },
      };
    }

    let submittedSignature: string;
    try {
      submittedSignature = await connection.sendRawTransaction(decoded.bytes, {
        skipPreflight: false,
        preflightCommitment: "confirmed",
        maxRetries: BigInt(0),
      });
    } catch (err) {
      if (isDeterministicRejectionError(err)) {
        signatureOutcomes.set(signature, "rejected");
        return {
          ok: false,
          status: 502,
          broadcastStatus: "rejected",
          signature,
          confirmationStatus: "unconfirmed",
          error: "Solana mainnet RPC rejected the signed transaction.",
        };
      }

      signatureOutcomes.set(signature, "ambiguous");
      activeAmbiguousOperation = { signature, blockhash: currentBlockhash };
      return {
        ok: false,
        status: 504,
        broadcastStatus: "ambiguous",
        signature,
        confirmationStatus: "unconfirmed",
        error:
          "RPC submission timed out or produced an ambiguous outcome. Inspect signature on-chain; do not automatically retry.",
        sessionSummary: {
          signatureBase58: signature,
          blockhash: currentBlockhash,
          status: "ambiguous",
          updatedAt: now,
        },
      };
    }

    if (submittedSignature !== signature) {
      signatureOutcomes.set(signature, "ambiguous");
      activeAmbiguousOperation = { signature, blockhash: currentBlockhash };
      return {
        ok: false,
        status: 502,
        broadcastStatus: "ambiguous",
        signature: submittedSignature,
        confirmationStatus: "unconfirmed",
        error: "RPC returned an unexpected transaction signature.",
        sessionSummary: {
          signatureBase58: signature,
          blockhash: currentBlockhash,
          status: "ambiguous",
          updatedAt: now,
        },
      };
    }

    const confirmLastValidBlockHeight =
      params.verifiedSignedTx.lastValidBlockHeight !== undefined
        ? BigInt(params.verifiedSignedTx.lastValidBlockHeight)
        : latestBlockhash.lastValidBlockHeight;

    try {
      const confirmedRes = await connection.confirmTransaction(
        {
          signature: submittedSignature,
          blockhash: validation.blockhash as Blockhash,
          lastValidBlockHeight: confirmLastValidBlockHeight,
        },
        "confirmed",
      );
      if (confirmedRes.value.err) {
        signatureOutcomes.set(signature, "failed");
        return {
          ok: false,
          status: 502,
          broadcastStatus: "failed",
          signature: submittedSignature,
          confirmationStatus: "failed",
          error: "Transaction failed during confirmed-level execution.",
          sessionSummary: {
            signatureBase58: submittedSignature,
            status: "failed",
            updatedAt: now,
          },
        };
      }
    } catch {
      signatureOutcomes.set(signature, "ambiguous");
      activeAmbiguousOperation = { signature, blockhash: currentBlockhash };
      return {
        ok: false,
        status: 504,
        broadcastStatus: "ambiguous",
        signature: submittedSignature,
        confirmationStatus: "unconfirmed",
        error:
          "Transaction confirmation timed out before reaching confirmed status.",
        sessionSummary: {
          signatureBase58: submittedSignature,
          blockhash: currentBlockhash,
          status: "ambiguous",
          updatedAt: now,
        },
      };
    }

    try {
      const finalizedRes = await connection.confirmTransaction(
        {
          signature: submittedSignature,
          blockhash: validation.blockhash as Blockhash,
          lastValidBlockHeight: confirmLastValidBlockHeight,
        },
        "finalized",
      );
      if (finalizedRes.value.err) {
        signatureOutcomes.set(signature, "failed");
        return {
          ok: false,
          status: 502,
          broadcastStatus: "failed",
          signature: submittedSignature,
          confirmationStatus: "failed",
          error: "Transaction failed before reaching finalized status.",
          sessionSummary: {
            signatureBase58: submittedSignature,
            status: "failed",
            updatedAt: now,
          },
        };
      }
    } catch {
      signatureOutcomes.set(signature, "ambiguous");
      activeAmbiguousOperation = { signature, blockhash: currentBlockhash };
      return {
        ok: false,
        status: 504,
        broadcastStatus: "ambiguous",
        signature: submittedSignature,
        confirmationStatus: "confirmed",
        error:
          "Transaction reached confirmed status but timed out waiting for finalization.",
        sessionSummary: {
          signatureBase58: submittedSignature,
          blockhash: currentBlockhash,
          status: "ambiguous",
          updatedAt: now,
        },
      };
    }

    let ataAccount: Awaited<ReturnType<Connection["getParsedAccountInfo"]>>;
    try {
      ataAccount = await connection.getParsedAccountInfo(
        new PublicKey(EXPECTED_WSOL_ATA),
        "finalized",
      );
    } catch {
      signatureOutcomes.set(signature, "ambiguous");
      activeAmbiguousOperation = { signature, blockhash: currentBlockhash };
      return {
        ok: false,
        status: 503,
        broadcastStatus: "ambiguous",
        signature: submittedSignature,
        confirmationStatus: "finalized",
        ataVerified: false,
        error:
          "Transaction finalized, but on-chain WSOL ATA verification query failed.",
        sessionSummary: {
          signatureBase58: submittedSignature,
          blockhash: currentBlockhash,
          status: "ambiguous",
          updatedAt: now,
        },
      };
    }

    if (!ataAccount.value) {
      signatureOutcomes.set(signature, "failed");
      return {
        ok: false,
        status: 502,
        broadcastStatus: "failed",
        signature: submittedSignature,
        confirmationStatus: "finalized",
        ataVerified: false,
        error:
          "Transaction finalized, but expected WSOL ATA does not exist on-chain.",
        sessionSummary: {
          signatureBase58: submittedSignature,
          blockhash: currentBlockhash,
          status: "failed",
          updatedAt: now,
        },
      };
    }

    const verifiedFinal = verifyExistingWsolAtaAccount({
      accountValue: ataAccount.value,
      signature: submittedSignature,
      blockhash: currentBlockhash,
      now,
    });
    if (!verifiedFinal.ok) {
      signatureOutcomes.set(signature, "failed");
      return verifiedFinal;
    }

    signatureOutcomes.set(signature, "finalized");
    finalizedSignature = signature;
    activeAmbiguousOperation = null;

    return verifiedFinal;
  } finally {
    broadcastInFlight = false;
  }
}
