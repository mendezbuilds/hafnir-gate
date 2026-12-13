import crypto from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { treasuryAtaBroadcastAttempts } from "@/lib/db/schema";

export type BroadcastAttemptStatus =
  | "pending"
  | "ambiguous"
  | "finalized"
  | "failed"
  | "rejected";

export type BroadcastReconciliationOutcome =
  | "confirmed_success"
  | "confirmed_failed"
  | "expired_absent"
  | "still_valid_blocked"
  | "rpc_disagreement"
  | "missing_metadata"
  | "ata_invalid";

export interface BroadcastAttemptRecord {
  id: string;
  ataAddress: string;
  signature: string;
  blockhash: string;
  lastValidBlockHeight: number | null;
  sessionId: string | null;
  status: BroadcastAttemptStatus;
  reconciliationOutcome: string | null;
  reconciledAt: Date | null;
  errorCode: string | null;
  errorMessage: string | null;
  retryCount: number;
  createdAt: Date;
  updatedAt: Date;
}

function toRecord(
  row: typeof treasuryAtaBroadcastAttempts.$inferSelect,
): BroadcastAttemptRecord {
  return {
    id: row.id,
    ataAddress: row.ataAddress,
    signature: row.signature,
    blockhash: row.blockhash,
    lastValidBlockHeight: row.lastValidBlockHeight ?? null,
    sessionId: row.sessionId ?? null,
    status: row.status as BroadcastAttemptStatus,
    reconciliationOutcome: row.reconciliationOutcome ?? null,
    reconciledAt: row.reconciledAt ?? null,
    errorCode: row.errorCode ?? null,
    errorMessage: row.errorMessage ?? null,
    retryCount: row.retryCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listUnresolvedOrFinalizedAttempts(
  ataAddress: string,
): Promise<BroadcastAttemptRecord[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(treasuryAtaBroadcastAttempts)
    .where(
      and(
        eq(treasuryAtaBroadcastAttempts.ataAddress, ataAddress),
        inArray(treasuryAtaBroadcastAttempts.status, [
          "pending",
          "ambiguous",
          "finalized",
        ]),
      ),
    )
    .orderBy(asc(treasuryAtaBroadcastAttempts.createdAt));

  return rows.map(toRecord);
}

export async function findBroadcastAttemptBySignature(
  signature: string,
): Promise<BroadcastAttemptRecord | null> {
  const db = getDb();
  const rows = await db
    .select()
    .from(treasuryAtaBroadcastAttempts)
    .where(eq(treasuryAtaBroadcastAttempts.signature, signature));
  return rows[0] ? toRecord(rows[0]) : null;
}

export async function claimPendingBroadcastAttempt(params: {
  ataAddress: string;
  signature: string;
  blockhash: string;
  lastValidBlockHeight: number;
  sessionId?: string;
  now?: number;
}): Promise<
  | { claimed: true; attempt: BroadcastAttemptRecord }
  | { claimed: false }
> {
  const db = getDb();
  const id = crypto.randomUUID();
  const nowDate = new Date(params.now ?? Date.now());
  const inserted = await db
    .insert(treasuryAtaBroadcastAttempts)
    .values({
      id,
      ataAddress: params.ataAddress,
      signature: params.signature,
      blockhash: params.blockhash,
      lastValidBlockHeight: params.lastValidBlockHeight,
      sessionId: params.sessionId ?? null,
      status: "pending",
      retryCount: 0,
      createdAt: nowDate,
      updatedAt: nowDate,
    })
    .onConflictDoNothing()
    .returning();

  if (inserted.length === 0) {
    return { claimed: false };
  }
  return { claimed: true, attempt: toRecord(inserted[0]!) };
}

export async function transitionBroadcastAttempt(params: {
  id: string;
  fromStatuses: BroadcastAttemptStatus[];
  status: BroadcastAttemptStatus;
  reconciliationOutcome?: BroadcastReconciliationOutcome;
  reconciledAt?: Date;
  errorCode?: string | null;
  errorMessage?: string | null;
  retryCount?: number;
  now?: number;
}): Promise<BroadcastAttemptRecord | null> {
  const db = getDb();
  const nowDate = new Date(params.now ?? Date.now());
  const updated = await db
    .update(treasuryAtaBroadcastAttempts)
    .set({
      status: params.status,
      ...(params.reconciliationOutcome !== undefined
        ? { reconciliationOutcome: params.reconciliationOutcome }
        : {}),
      ...(params.reconciledAt !== undefined
        ? { reconciledAt: params.reconciledAt }
        : {}),
      ...(params.errorCode !== undefined ? { errorCode: params.errorCode } : {}),
      ...(params.errorMessage !== undefined
        ? { errorMessage: params.errorMessage }
        : {}),
      ...(params.retryCount !== undefined
        ? { retryCount: params.retryCount }
        : {}),
      updatedAt: nowDate,
    })
    .where(
      and(
        eq(treasuryAtaBroadcastAttempts.id, params.id),
        inArray(treasuryAtaBroadcastAttempts.status, params.fromStatuses),
      ),
    )
    .returning();

  return updated[0] ? toRecord(updated[0]) : null;
}
