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
export const COMPUTE_BUDGET_PROGRAM_ID =
  "ComputeBudget111111111111111111111111111111";
export const LIGHTHOUSE_PROGRAM_ID =
  "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95";

const DEFAULT_CU_LIMIT = BigInt(200_000);
const MAX_CU_LIMIT = BigInt(1_400_000);
const MAX_PRIORITY_FEE_LAMPORTS = BigInt(250_000);
const ONE_MILLION = BigInt(1_000_000);

// Verified read-only assertion discriminators from Jac0xb/lighthouse -> required account count.
const ALLOWED_LIGHTHOUSE_DISCRIMINATORS = new Map<number, number>([
  [2, 1], // AssertAccountData
  [3, 1], // AssertAccountDataMulti
  [4, 2], // AssertAccountDelta
  [5, 1], // AssertAccountInfo
  [6, 1], // AssertAccountInfoMulti
  [9, 1], // AssertTokenAccount
  [10, 1], // AssertTokenAccountMulti
]);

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

  const keys = msg.staticAccountKeys.map((k) => k.toBase58());
  const h = msg.header;
  if (
    h.numRequiredSignatures !== 1 ||
    h.numReadonlySignedAccounts !== 0 ||
    keys.length < 6 ||
    h.numReadonlyUnsignedAccounts !== keys.length - 2
  ) {
    return {
      ok: false,
      status: 403,
      error: "Unexpected v0 message header privileges.",
      diagnostics,
    };
  }

  if (keys[0] !== APPROVED_TREASURY_WALLET) {
    return {
      ok: false,
      status: 403,
      error: "Static account mismatch at index 0 (treasury signer).",
      diagnostics,
    };
  }
  if (keys[1] !== EXPECTED_WSOL_ATA) {
    return {
      ok: false,
      status: 403,
      error: "Static account mismatch at index 1 (expected WSOL ATA).",
      diagnostics,
    };
  }
  if (new Set(keys).size !== keys.length) {
    return {
      ok: false,
      status: 403,
      error: "Duplicate static account keys are not permitted.",
      diagnostics,
    };
  }

  const ataProgramStr = ASSOCIATED_TOKEN_PROGRAM_ID.toBase58();
  const sysProgramStr = SystemProgram.programId.toBase58();
  const splTokenProgramStr = SPL_TOKEN_PROGRAM_ID.toBase58();

  const allowedReadonlyKeys = new Set<string>([
    ataProgramStr,
    WSOL_MINT,
    sysProgramStr,
    splTokenProgramStr,
    COMPUTE_BUDGET_PROGRAM_ID,
    LIGHTHOUSE_PROGRAM_ID,
  ]);

  const readonlySlice = keys.slice(2);
  const readonlySet = new Set<string>(readonlySlice);
  for (const k of readonlySlice) {
    if (!allowedReadonlyKeys.has(k)) {
      return {
        ok: false,
        status: 403,
        error: `Unexpected static read-only account: ${k}.`,
        diagnostics,
      };
    }
  }
  for (const requiredKey of [
    ataProgramStr,
    WSOL_MINT,
    sysProgramStr,
    splTokenProgramStr,
  ]) {
    if (!readonlySet.has(requiredKey)) {
      return {
        ok: false,
        status: 403,
        error: `Missing required static account: ${requiredKey}.`,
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

  const instructions = msg.compiledInstructions;
  if (instructions.length < 1 || instructions.length > 5) {
    return {
      ok: false,
      status: 403,
      error: `Unexpected compiled instruction count: ${instructions.length}.`,
      diagnostics,
    };
  }

  const expectedAtaAccounts = [
    APPROVED_TREASURY_WALLET,
    EXPECTED_WSOL_ATA,
    APPROVED_TREASURY_WALLET,
    WSOL_MINT,
    sysProgramStr,
    splTokenProgramStr,
  ];
  const allowedLighthouseTargets = new Set<string>([
    APPROVED_TREASURY_WALLET,
    EXPECTED_WSOL_ATA,
  ]);

  let ataCount = 0;
  let computeBudgetCount = 0;
  let lighthouseCount = 0;
  let hasCuLimit = false;
  let hasCuPrice = false;
  let cuLimit = DEFAULT_CU_LIMIT;
  let cuPriceMicroLamports = BigInt(0);

  for (const ix of instructions) {
    const programId = keys[ix.programIdIndex];
    const data = Uint8Array.from(ix.data || []);
    const acctIndices = Array.from(ix.accountKeyIndexes || []);

    if (programId === ataProgramStr) {
      ataCount += 1;
      if (ataCount > 1) {
        return {
          ok: false,
          status: 403,
          error: "Multiple ATA instructions are not permitted.",
          diagnostics,
        };
      }
      if (data.length !== 1 || data[0] !== 1) {
        return {
          ok: false,
          status: 403,
          error: "Instruction data is not CreateIdempotent [1].",
          diagnostics,
        };
      }
      if (acctIndices.length !== expectedAtaAccounts.length) {
        return {
          ok: false,
          status: 403,
          error: "ATA instruction account count mismatch.",
          diagnostics,
        };
      }
      for (let i = 0; i < expectedAtaAccounts.length; i++) {
        if (keys[acctIndices[i]] !== expectedAtaAccounts[i]) {
          return {
            ok: false,
            status: 403,
            error: `ATA instruction account mismatch at index ${i}.`,
            diagnostics,
          };
        }
      }
      continue;
    }

    if (programId === COMPUTE_BUDGET_PROGRAM_ID) {
      computeBudgetCount += 1;
      if (computeBudgetCount > 2) {
        return {
          ok: false,
          status: 403,
          error: "Too many Compute Budget instructions.",
          diagnostics,
        };
      }
      if (acctIndices.length !== 0) {
        return {
          ok: false,
          status: 403,
          error: "Compute Budget instruction must reference zero accounts.",
          diagnostics,
        };
      }
      if (data.length === 5 && data[0] === 0x02) {
        if (hasCuLimit) {
          return {
            ok: false,
            status: 403,
            error: "Duplicate SetComputeUnitLimit instruction.",
            diagnostics,
          };
        }
        hasCuLimit = true;
        const view = new DataView(
          data.buffer,
          data.byteOffset,
          data.byteLength,
        );
        cuLimit = BigInt(view.getUint32(1, true));
        if (cuLimit < BigInt(1) || cuLimit > MAX_CU_LIMIT) {
          return {
            ok: false,
            status: 403,
            error: "Compute unit limit out of allowed range (1..1,400,000).",
            diagnostics,
          };
        }
      } else if (data.length === 9 && data[0] === 0x03) {
        if (hasCuPrice) {
          return {
            ok: false,
            status: 403,
            error: "Duplicate SetComputeUnitPrice instruction.",
            diagnostics,
          };
        }
        hasCuPrice = true;
        const view = new DataView(
          data.buffer,
          data.byteOffset,
          data.byteLength,
        );
        cuPriceMicroLamports = view.getBigUint64(1, true);
      } else {
        return {
          ok: false,
          status: 403,
          error: "Malformed or unsupported Compute Budget instruction.",
          diagnostics,
        };
      }
      continue;
    }

    if (programId === LIGHTHOUSE_PROGRAM_ID) {
      lighthouseCount += 1;
      if (lighthouseCount > 2) {
        return {
          ok: false,
          status: 403,
          error: "Too many Lighthouse instructions.",
          diagnostics,
        };
      }
      if (data.length < 2) {
        return {
          ok: false,
          status: 403,
          error: "Malformed Lighthouse instruction data.",
          diagnostics,
        };
      }
      const disc = data[0];
      const expectedAcctCount = ALLOWED_LIGHTHOUSE_DISCRIMINATORS.get(disc);
      if (expectedAcctCount === undefined) {
        return {
          ok: false,
          status: 403,
          error: `Unsupported Lighthouse instruction discriminator: ${disc}.`,
          diagnostics,
        };
      }
      if (acctIndices.length !== expectedAcctCount) {
        return {
          ok: false,
          status: 403,
          error: "Lighthouse instruction account count mismatch.",
          diagnostics,
        };
      }
      for (const acctIdx of acctIndices) {
        const target = keys[acctIdx];
        if (!target || !allowedLighthouseTargets.has(target)) {
          return {
            ok: false,
            status: 403,
            error: "Lighthouse instruction references an unapproved account.",
            diagnostics,
          };
        }
      }
      continue;
    }

    return {
      ok: false,
      status: 403,
      error: `Unexpected program ID: ${programId ?? "unknown"}.`,
      diagnostics,
    };
  }

  if (ataCount !== 1) {
    return {
      ok: false,
      status: 403,
      error: "Missing required ATA CreateIdempotent instruction.",
      diagnostics,
    };
  }

  const priorityFeeLamports =
    (cuLimit * cuPriceMicroLamports + (ONE_MILLION - BigInt(1))) / ONE_MILLION;
  if (priorityFeeLamports > MAX_PRIORITY_FEE_LAMPORTS) {
    return {
      ok: false,
      status: 403,
      error: "Priority fee exceeds maximum allowed 250,000 lamports.",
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
