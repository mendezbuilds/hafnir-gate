import {
  type Blockhash,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  SPL_TOKEN_PROGRAM_ID,
} from "@/lib/services/launchpad/solana-instructions";
import { WSOL_MINT } from "@/lib/services/trading/types";
import { APPROVED_TREASURY_WALLET } from "./solflare-ul";

export const EXPECTED_WSOL_ATA = "A9BYBJGg6SVZtZDQPDpiLUCDPdJW7fZZ79vnuQScKtHS";

export interface V0StructuralDiagnostics {
  version: number | "legacy";
  numRequiredSignatures: number;
  numReadonlySignedAccounts: number;
  numReadonlyUnsignedAccounts: number;
  addressTableLookupCount: number;
  compiledInstructionCount: number;
  programIds: string[];
}

function extractStructuralDiagnostics(
  tx: VersionedTransaction,
): V0StructuralDiagnostics {
  const msg = tx.message;
  const staticKeys = msg.staticAccountKeys.map((k) => k.toBase58());
  return {
    version: msg.version,
    numRequiredSignatures: msg.header.numRequiredSignatures,
    numReadonlySignedAccounts: msg.header.numReadonlySignedAccounts,
    numReadonlyUnsignedAccounts: msg.header.numReadonlyUnsignedAccounts,
    addressTableLookupCount:
      msg.version === 0 ? (msg.addressTableLookups || []).length : 0,
    compiledInstructionCount: msg.compiledInstructions.length,
    programIds: msg.compiledInstructions.map(
      (ix) => staticKeys[ix.programIdIndex] ?? `unknown:${ix.programIdIndex}`,
    ),
  };
}

export function buildWsolAtaCreateV0Transaction(
  recentBlockhash: string,
): VersionedTransaction {
  const treasuryPubkey = new PublicKey(APPROVED_TREASURY_WALLET);
  const ataPubkey = new PublicKey(EXPECTED_WSOL_ATA);
  const wsolMintPubkey = new PublicKey(WSOL_MINT);

  const ix = new TransactionInstruction({
    programId: ASSOCIATED_TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: treasuryPubkey, isSigner: true, isWritable: true },
      { pubkey: ataPubkey, isSigner: false, isWritable: true },
      { pubkey: treasuryPubkey, isSigner: false, isWritable: false },
      { pubkey: wsolMintPubkey, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([1]), // CreateIdempotent
  });

  const msg = new TransactionMessage({
    payerKey: treasuryPubkey,
    recentBlockhash: recentBlockhash as Blockhash,
    instructions: [ix],
  }).compileToV0Message();

  return new VersionedTransaction(msg);
}

export function validateSignedWsolAtaV0Transaction(
  rawSignedBytes: Uint8Array,
  expectedBlockhash: string,
):
  | {
      ok: true;
      signatureBase58: string;
      blockhash: string;
    }
  | {
      ok: false;
      status: 400 | 403;
      error: string;
      diagnostics?: V0StructuralDiagnostics;
    } {
  let tx: VersionedTransaction;
  try {
    tx = VersionedTransaction.deserialize(rawSignedBytes);
  } catch {
    return {
      ok: false,
      status: 400,
      error: "Malformed serialized VersionedTransaction.",
    };
  }

  const diagnostics = extractStructuralDiagnostics(tx);
  const msg = tx.message;
  if (msg.version !== 0) {
    return {
      ok: false,
      status: 403,
      error: "Expected v0 VersionedTransaction.",
      diagnostics,
    };
  }
  if ((msg.addressTableLookups || []).length !== 0) {
    return {
      ok: false,
      status: 403,
      error: "Address lookup tables are not permitted.",
      diagnostics,
    };
  }

  const h = msg.header;
  if (
    h.numRequiredSignatures !== 1 ||
    h.numReadonlySignedAccounts !== 0 ||
    h.numReadonlyUnsignedAccounts !== 4
  ) {
    return {
      ok: false,
      status: 403,
      error: "Unexpected v0 message header privileges.",
      diagnostics,
    };
  }

  const keys = msg.staticAccountKeys.map((k) => k.toBase58());
  const expectedStatic = [
    APPROVED_TREASURY_WALLET,
    EXPECTED_WSOL_ATA,
    ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(),
    WSOL_MINT,
    SystemProgram.programId.toBase58(),
    SPL_TOKEN_PROGRAM_ID.toBase58(),
  ];
  if (keys.length !== expectedStatic.length) {
    return {
      ok: false,
      status: 403,
      error: `Unexpected static account count: ${keys.length}.`,
      diagnostics,
    };
  }
  for (let i = 0; i < expectedStatic.length; i++) {
    if (keys[i] !== expectedStatic[i]) {
      return {
        ok: false,
        status: 403,
        error: `Static account mismatch at index ${i}.`,
        diagnostics,
      };
    }
  }

  if (!msg.recentBlockhash || msg.recentBlockhash !== expectedBlockhash) {
    return {
      ok: false,
      status: 403,
      error: "Transaction recentBlockhash does not match server-issued blockhash.",
      diagnostics,
    };
  }

  if (msg.compiledInstructions.length !== 1) {
    return {
      ok: false,
      status: 403,
      error: `Expected 1 compiled instruction, got ${msg.compiledInstructions.length}.`,
      diagnostics,
    };
  }

  const ix = msg.compiledInstructions[0];
  if (keys[ix.programIdIndex] !== ASSOCIATED_TOKEN_PROGRAM_ID.toBase58()) {
    return {
      ok: false,
      status: 403,
      error: "Unexpected program ID.",
      diagnostics,
    };
  }

  const expectedKeyIndices = [0, 1, 0, 3, 4, 5];
  const actualKeyIndices = Array.from(ix.accountKeyIndexes || []);
  if (
    actualKeyIndices.length !== expectedKeyIndices.length ||
    actualKeyIndices.some((idx, i) => idx !== expectedKeyIndices[i])
  ) {
    return {
      ok: false,
      status: 403,
      error: "Instruction accountKeyIndexes mismatch.",
      diagnostics,
    };
  }

  const data = Array.from(ix.data || []);
  if (data.length !== 1 || data[0] !== 1) {
    return {
      ok: false,
      status: 403,
      error: "Instruction data is not CreateIdempotent [1].",
      diagnostics,
    };
  }

  if (tx.signatures.length !== 1 || tx.signatures[0].length !== 64) {
    return {
      ok: false,
      status: 403,
      error: "Unexpected signature count or length.",
      diagnostics,
    };
  }

  const sig = new Uint8Array(tx.signatures[0]);
  if (sig.every((b) => b === 0)) {
    return {
      ok: false,
      status: 403,
      error: "Missing treasury signature.",
      diagnostics,
    };
  }

  const treasuryBytes = new Uint8Array(
    new PublicKey(APPROVED_TREASURY_WALLET).toBytes(),
  );
  const msgBytes = new Uint8Array(msg.serialize());
  const validSig = nacl.sign.detached.verify(msgBytes, sig, treasuryBytes);
  if (!validSig) {
    return {
      ok: false,
      status: 403,
      error: "Invalid Ed25519 signature for treasury public key.",
      diagnostics,
    };
  }

  return {
    ok: true,
    signatureBase58: bs58.encode(sig),
    blockhash: msg.recentBlockhash,
  };
}
