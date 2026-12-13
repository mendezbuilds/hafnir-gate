import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  claimPendingBroadcastAttempt,
  findBroadcastAttemptBySignature,
  listUnresolvedOrFinalizedAttempts,
  transitionBroadcastAttempt,
} from "@/lib/services/treasury-ata/broadcast-ledger";

interface DbRow {
  id: string;
  ataAddress: string;
  signature: string;
  blockhash: string;
  lastValidBlockHeight: number | null;
  sessionId: string | null;
  status: string;
  reconciliationOutcome: string | null;
  reconciledAt: Date | null;
  errorCode: string | null;
  errorMessage: string | null;
  retryCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const rows = new Map<string, DbRow>();

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          orderBy: async () => Array.from(rows.values()),
          then: (resolve: (v: DbRow[]) => void) =>
            resolve(Array.from(rows.values())),
        }),
      }),
    }),
    insert: () => ({
      values: (row: Omit<DbRow, "reconciliationOutcome" | "reconciledAt" | "errorCode" | "errorMessage">) => ({
        onConflictDoNothing: () => ({
          returning: async () => {
            for (const existing of rows.values()) {
              if (existing.signature === row.signature) return [];
              if (
                existing.ataAddress === row.ataAddress &&
                (existing.status === "pending" || existing.status === "finalized")
              ) {
                return [];
              }
            }
            const full: DbRow = {
              ...row,
              reconciliationOutcome: null,
              reconciledAt: null,
              errorCode: null,
              errorMessage: null,
            };
            rows.set(full.id, full);
            return [full];
          },
        }),
      }),
    }),
    update: () => ({
      set: (patch: Partial<DbRow>) => ({
        where: () => ({
          returning: async () => {
            const first = Array.from(rows.values())[0];
            if (!first) return [];
            Object.assign(first, patch);
            return [first];
          },
        }),
      }),
    }),
  }),
}));

describe("Durable Treasury ATA Broadcast Ledger", () => {
  beforeEach(() => {
    rows.clear();
  });

  it("enforces atomic single active claim and unique signature constraint", async () => {
    const first = await claimPendingBroadcastAttempt({
      ataAddress: "ATA_1",
      signature: "SIG_1",
      blockhash: "BH_1",
      lastValidBlockHeight: 100,
      sessionId: "S_1",
    });
    expect(first.claimed).toBe(true);

    // Concurrent claim for same ATA while pending fails
    const concurrent = await claimPendingBroadcastAttempt({
      ataAddress: "ATA_1",
      signature: "SIG_2",
      blockhash: "BH_2",
      lastValidBlockHeight: 101,
      sessionId: "S_2",
    });
    expect(concurrent.claimed).toBe(false);

    // Transition first to ambiguous, then duplicate signature SIG_1 still fails
    if (first.claimed) {
      const updated = await transitionBroadcastAttempt({
        id: first.attempt.id,
        fromStatuses: ["pending"],
        status: "ambiguous",
        reconciliationOutcome: "still_valid_blocked",
      });
      expect(updated?.status).toBe("ambiguous");
    }

    const dupSig = await claimPendingBroadcastAttempt({
      ataAddress: "ATA_1",
      signature: "SIG_1",
      blockhash: "BH_1",
      lastValidBlockHeight: 100,
    });
    expect(dupSig.claimed).toBe(false);

    const listed = await listUnresolvedOrFinalizedAttempts("ATA_1");
    expect(listed).toHaveLength(1);
    const found = await findBroadcastAttemptBySignature("SIG_1");
    expect(found?.status).toBe("ambiguous");
  });
});
