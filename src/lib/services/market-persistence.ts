import crypto from "node:crypto";
import { and, desc, eq, or } from "drizzle-orm";
import { z } from "zod";
import { getServerSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import {
  trackedAsset,
  trackedPerpMarket,
  user,
  userWatchlist,
} from "@/lib/db/schema";
import {
  buildPerpCanonicalId,
  buildSpotCanonicalId,
  isEcosystemSupported,
  type EcosystemId,
  type PerpVenueId,
  type SpotTokenMetadata,
} from "@/lib/market-engine";

export type PersistenceErrorCode =
  | "UNAUTHENTICATED"
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  | "DB_ERROR";

export type PersistenceResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: PersistenceErrorCode; error: string };

export const SUPPORTED_SPOT_ECOSYSTEMS = ["robinhood", "solana"] as const;
export type TrackedSpotNetwork = (typeof SUPPORTED_SPOT_ECOSYSTEMS)[number];

export const SUPPORTED_PERP_VENUES = ["hyperliquid"] as const;
export type TrackedPerpVenue = (typeof SUPPORTED_PERP_VENUES)[number];

export const preferredChainSchema = z.enum([
  "all",
  "robinhood",
  "solana",
  "hyperliquid",
]);

export const trackSpotAssetSchema = z.object({
  network: z.enum(SUPPORTED_SPOT_ECOSYSTEMS),
  address: z.string().trim().min(3).max(128),
  symbol: z.string().trim().min(1).max(32),
  name: z.string().trim().min(1).max(120),
  decimals: z.number().int().min(0).max(36).nullable().optional(),
  metadata: z
    .object({
      logoUrl: z.string().url().nullable().optional(),
      description: z.string().max(500).nullable().optional(),
      websiteUrl: z.string().url().nullable().optional(),
      verified: z.boolean().optional(),
      coingeckoId: z.string().max(128).nullable().optional(),
    })
    .optional(),
});

export type TrackSpotAssetInput = z.infer<typeof trackSpotAssetSchema>;

export const trackPerpMarketSchema = z.object({
  venue: z.enum(SUPPORTED_PERP_VENUES),
  symbol: z.string().trim().min(1).max(32),
});

export type TrackPerpMarketInput = z.infer<typeof trackPerpMarketSchema>;

export interface TrackedSpotAssetRecord {
  id: string;
  userId: string;
  ecosystem: TrackedSpotNetwork;
  network: TrackedSpotNetwork;
  canonicalId: string;
  address: string;
  addressNormalized: string;
  symbol: string;
  name: string;
  decimals: number | null;
  metadata: SpotTokenMetadata | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TrackedPerpMarketRecord {
  id: string;
  userId: string;
  ecosystem: TrackedPerpVenue;
  venue: TrackedPerpVenue;
  canonicalId: string;
  symbol: string;
  createdAt: Date;
  updatedAt: Date;
}

export type WatchlistEntryRecord =
  | {
      id: string;
      userId: string;
      instrumentKind: "spot";
      ecosystem: TrackedSpotNetwork;
      createdAt: Date;
      spotAsset: TrackedSpotAssetRecord;
    }
  | {
      id: string;
      userId: string;
      instrumentKind: "perp";
      ecosystem: TrackedPerpVenue;
      createdAt: Date;
      perpMarket: TrackedPerpMarketRecord;
    };

function fail<T>(
  code: PersistenceErrorCode,
  error: string,
): PersistenceResult<T> {
  return { ok: false, code, error };
}

function parseMetadata(raw: string | null): SpotTokenMetadata | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SpotTokenMetadata;
  } catch {
    return null;
  }
}

function mapSpotRow(
  row: typeof trackedAsset.$inferSelect,
): TrackedSpotAssetRecord {
  return {
    id: row.id,
    userId: row.userId,
    ecosystem: row.ecosystem as TrackedSpotNetwork,
    network: row.network as TrackedSpotNetwork,
    canonicalId: row.canonicalId,
    address: row.address,
    addressNormalized: row.addressNormalized,
    symbol: row.symbol,
    name: row.name,
    decimals: row.decimals ?? null,
    metadata: parseMetadata(row.metadataJson),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapPerpRow(
  row: typeof trackedPerpMarket.$inferSelect,
): TrackedPerpMarketRecord {
  return {
    id: row.id,
    userId: row.userId,
    ecosystem: row.ecosystem as TrackedPerpVenue,
    venue: row.venue as TrackedPerpVenue,
    canonicalId: row.canonicalId,
    symbol: row.symbol,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Retrieves the persisted preferred market ecosystem for a user, defaulting to "all".
 */
export async function getUserMarketPreference(
  userId: string,
): Promise<PersistenceResult<{ preferredMarketChain: EcosystemId }>> {
  if (!userId.trim()) {
    return fail("UNAUTHENTICATED", "Authentication required.");
  }

  try {
    const db = getDb();
    const row = await db.query.user.findFirst({
      where: eq(user.id, userId),
      columns: { preferredMarketChain: true },
    });

    if (!row) {
      return fail("NOT_FOUND", "User record not found.");
    }

    const chain = isEcosystemSupported(row.preferredMarketChain)
      ? row.preferredMarketChain
      : "all";

    return { ok: true, data: { preferredMarketChain: chain } };
  } catch {
    return fail("DB_ERROR", "Unable to retrieve market preferences.");
  }
}

/**
 * Validates and persists a user's preferred market ecosystem.
 */
export async function updateUserMarketPreference(
  userId: string,
  preferredChain: string,
): Promise<PersistenceResult<{ preferredMarketChain: EcosystemId }>> {
  if (!userId.trim()) {
    return fail("UNAUTHENTICATED", "Authentication required.");
  }

  const parsed = preferredChainSchema.safeParse(preferredChain);
  if (!parsed.success) {
    return fail(
      "VALIDATION_ERROR",
      `Unsupported market ecosystem "${preferredChain}".`,
    );
  }

  try {
    const db = getDb();
    const [updated] = await db
      .update(user)
      .set({ preferredMarketChain: parsed.data })
      .where(eq(user.id, userId))
      .returning({ preferredMarketChain: user.preferredMarketChain });

    if (!updated) {
      return fail("NOT_FOUND", "User record not found.");
    }

    return {
      ok: true,
      data: {
        preferredMarketChain: updated.preferredMarketChain as EcosystemId,
      },
    };
  } catch {
    return fail("DB_ERROR", "Unable to update market preference.");
  }
}

/**
 * Session-scoped market preference getter (never trusts client-supplied userId).
 */
export async function getAuthenticatedMarketPreference(): Promise<
  PersistenceResult<{ preferredMarketChain: EcosystemId }>
> {
  const session = await getServerSession();
  if (!session) {
    return fail("UNAUTHENTICATED", "Authentication required.");
  }
  return getUserMarketPreference(session.user.id);
}

/**
 * Session-scoped market preference updater (never trusts client-supplied userId).
 */
export async function updateAuthenticatedMarketPreference(
  preferredChain: string,
): Promise<PersistenceResult<{ preferredMarketChain: EcosystemId }>> {
  const session = await getServerSession();
  if (!session) {
    return fail("UNAUTHENTICATED", "Authentication required.");
  }
  return updateUserMarketPreference(session.user.id, preferredChain);
}

/**
 * Tracks a normalized spot asset for a user, preventing duplicates per (userId, canonicalId).
 */
export async function trackSpotAsset(
  userId: string,
  input: TrackSpotAssetInput,
): Promise<PersistenceResult<{ asset: TrackedSpotAssetRecord; created: boolean }>> {
  if (!userId.trim()) {
    return fail("UNAUTHENTICATED", "Authentication required.");
  }

  const parsed = trackSpotAssetSchema.safeParse(input);
  if (!parsed.success) {
    return fail(
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid spot asset payload.",
    );
  }

  const { network, address, symbol, name, decimals, metadata } = parsed.data;
  const addressNormalized =
    network === "solana" ? address : address.toLowerCase();
  const canonicalId = buildSpotCanonicalId(network, address);
  const metadataJson = metadata ? JSON.stringify(metadata) : null;

  try {
    const db = getDb();
    const inserted = await db
      .insert(trackedAsset)
      .values({
        id: crypto.randomUUID(),
        userId,
        ecosystem: network,
        network,
        canonicalId,
        address,
        addressNormalized,
        symbol: symbol.toUpperCase(),
        name,
        decimals: decimals ?? null,
        metadataJson,
      })
      .onConflictDoNothing({
        target: [trackedAsset.userId, trackedAsset.canonicalId],
      })
      .returning();

    if (inserted[0]) {
      return {
        ok: true,
        data: { asset: mapSpotRow(inserted[0]), created: true },
      };
    }

    const existing = await db.query.trackedAsset.findFirst({
      where: and(
        eq(trackedAsset.userId, userId),
        eq(trackedAsset.canonicalId, canonicalId),
      ),
    });

    if (!existing) {
      return fail("DB_ERROR", "Failed to resolve tracked spot asset.");
    }

    return {
      ok: true,
      data: { asset: mapSpotRow(existing), created: false },
    };
  } catch {
    return fail("DB_ERROR", "Unable to track spot asset.");
  }
}

export async function untrackSpotAsset(
  userId: string,
  assetIdOrCanonicalId: string,
): Promise<PersistenceResult<{ removed: boolean }>> {
  if (!userId.trim()) {
    return fail("UNAUTHENTICATED", "Authentication required.");
  }
  const ref = assetIdOrCanonicalId.trim();
  if (!ref) {
    return fail("VALIDATION_ERROR", "Asset identifier is required.");
  }

  try {
    const db = getDb();
    const deleted = await db
      .delete(trackedAsset)
      .where(
        and(
          eq(trackedAsset.userId, userId),
          or(eq(trackedAsset.id, ref), eq(trackedAsset.canonicalId, ref)),
        ),
      )
      .returning({ id: trackedAsset.id });

    return { ok: true, data: { removed: deleted.length > 0 } };
  } catch {
    return fail("DB_ERROR", "Unable to untrack spot asset.");
  }
}

export async function listTrackedSpotAssets(
  userId: string,
  network?: TrackedSpotNetwork,
): Promise<PersistenceResult<TrackedSpotAssetRecord[]>> {
  if (!userId.trim()) {
    return fail("UNAUTHENTICATED", "Authentication required.");
  }

  try {
    const db = getDb();
    const rows = await db
      .select()
      .from(trackedAsset)
      .where(
        network
          ? and(
              eq(trackedAsset.userId, userId),
              eq(trackedAsset.network, network),
            )
          : eq(trackedAsset.userId, userId),
      )
      .orderBy(desc(trackedAsset.createdAt));

    return { ok: true, data: rows.map(mapSpotRow) };
  } catch {
    return fail("DB_ERROR", "Unable to retrieve tracked spot assets.");
  }
}

/**
 * Tracks a perpetual market for a user (strictly separated from spot assets).
 */
export async function trackPerpMarket(
  userId: string,
  input: TrackPerpMarketInput,
): Promise<
  PersistenceResult<{ market: TrackedPerpMarketRecord; created: boolean }>
> {
  if (!userId.trim()) {
    return fail("UNAUTHENTICATED", "Authentication required.");
  }

  const parsed = trackPerpMarketSchema.safeParse(input);
  if (!parsed.success) {
    return fail(
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid perpetual market payload.",
    );
  }

  const venue = parsed.data.venue as PerpVenueId;
  const symbol = parsed.data.symbol.toUpperCase();
  const canonicalId = buildPerpCanonicalId(venue, symbol);

  try {
    const db = getDb();
    const inserted = await db
      .insert(trackedPerpMarket)
      .values({
        id: crypto.randomUUID(),
        userId,
        ecosystem: venue,
        venue,
        canonicalId,
        symbol,
      })
      .onConflictDoNothing({
        target: [trackedPerpMarket.userId, trackedPerpMarket.canonicalId],
      })
      .returning();

    if (inserted[0]) {
      return {
        ok: true,
        data: { market: mapPerpRow(inserted[0]), created: true },
      };
    }

    const existing = await db.query.trackedPerpMarket.findFirst({
      where: and(
        eq(trackedPerpMarket.userId, userId),
        eq(trackedPerpMarket.canonicalId, canonicalId),
      ),
    });

    if (!existing) {
      return fail("DB_ERROR", "Failed to resolve tracked perpetual market.");
    }

    return {
      ok: true,
      data: { market: mapPerpRow(existing), created: false },
    };
  } catch {
    return fail("DB_ERROR", "Unable to track perpetual market.");
  }
}

export async function untrackPerpMarket(
  userId: string,
  marketIdOrCanonicalId: string,
): Promise<PersistenceResult<{ removed: boolean }>> {
  if (!userId.trim()) {
    return fail("UNAUTHENTICATED", "Authentication required.");
  }
  const ref = marketIdOrCanonicalId.trim();
  if (!ref) {
    return fail("VALIDATION_ERROR", "Market identifier is required.");
  }

  try {
    const db = getDb();
    const deleted = await db
      .delete(trackedPerpMarket)
      .where(
        and(
          eq(trackedPerpMarket.userId, userId),
          or(
            eq(trackedPerpMarket.id, ref),
            eq(trackedPerpMarket.canonicalId, ref),
          ),
        ),
      )
      .returning({ id: trackedPerpMarket.id });

    return { ok: true, data: { removed: deleted.length > 0 } };
  } catch {
    return fail("DB_ERROR", "Unable to untrack perpetual market.");
  }
}

export async function listTrackedPerpMarkets(
  userId: string,
  venue?: TrackedPerpVenue,
): Promise<PersistenceResult<TrackedPerpMarketRecord[]>> {
  if (!userId.trim()) {
    return fail("UNAUTHENTICATED", "Authentication required.");
  }

  try {
    const db = getDb();
    const rows = await db
      .select()
      .from(trackedPerpMarket)
      .where(
        venue
          ? and(
              eq(trackedPerpMarket.userId, userId),
              eq(trackedPerpMarket.venue, venue),
            )
          : eq(trackedPerpMarket.userId, userId),
      )
      .orderBy(desc(trackedPerpMarket.createdAt));

    return { ok: true, data: rows.map(mapPerpRow) };
  } catch {
    return fail("DB_ERROR", "Unable to retrieve tracked perpetual markets.");
  }
}

/**
 * Adds an owned tracked spot asset to the user's watchlist safely (no duplicates).
 */
export async function addSpotToWatchlist(
  userId: string,
  trackedAssetId: string,
): Promise<PersistenceResult<{ id: string; created: boolean }>> {
  if (!userId.trim()) {
    return fail("UNAUTHENTICATED", "Authentication required.");
  }

  try {
    const db = getDb();
    const assetRow = await db.query.trackedAsset.findFirst({
      where: and(
        eq(trackedAsset.id, trackedAssetId),
        eq(trackedAsset.userId, userId),
      ),
    });

    if (!assetRow) {
      return fail(
        "NOT_FOUND",
        "Tracked spot asset not found for authenticated user.",
      );
    }

    const inserted = await db
      .insert(userWatchlist)
      .values({
        id: crypto.randomUUID(),
        userId,
        instrumentKind: "spot",
        ecosystem: assetRow.ecosystem,
        trackedAssetId: assetRow.id,
        trackedPerpMarketId: null,
      })
      .onConflictDoNothing({
        target: [userWatchlist.userId, userWatchlist.trackedAssetId],
      })
      .returning({ id: userWatchlist.id });

    if (inserted[0]) {
      return { ok: true, data: { id: inserted[0].id, created: true } };
    }

    const existing = await db.query.userWatchlist.findFirst({
      where: and(
        eq(userWatchlist.userId, userId),
        eq(userWatchlist.trackedAssetId, assetRow.id),
      ),
      columns: { id: true },
    });

    if (!existing) {
      return fail("DB_ERROR", "Failed to resolve watchlist entry.");
    }

    return { ok: true, data: { id: existing.id, created: false } };
  } catch {
    return fail("DB_ERROR", "Unable to add spot asset to watchlist.");
  }
}

/**
 * Adds an owned tracked perpetual market to the user's watchlist safely (no duplicates).
 */
export async function addPerpToWatchlist(
  userId: string,
  trackedPerpMarketId: string,
): Promise<PersistenceResult<{ id: string; created: boolean }>> {
  if (!userId.trim()) {
    return fail("UNAUTHENTICATED", "Authentication required.");
  }

  try {
    const db = getDb();
    const perpRow = await db.query.trackedPerpMarket.findFirst({
      where: and(
        eq(trackedPerpMarket.id, trackedPerpMarketId),
        eq(trackedPerpMarket.userId, userId),
      ),
    });

    if (!perpRow) {
      return fail(
        "NOT_FOUND",
        "Tracked perpetual market not found for authenticated user.",
      );
    }

    const inserted = await db
      .insert(userWatchlist)
      .values({
        id: crypto.randomUUID(),
        userId,
        instrumentKind: "perp",
        ecosystem: perpRow.ecosystem,
        trackedAssetId: null,
        trackedPerpMarketId: perpRow.id,
      })
      .onConflictDoNothing({
        target: [userWatchlist.userId, userWatchlist.trackedPerpMarketId],
      })
      .returning({ id: userWatchlist.id });

    if (inserted[0]) {
      return { ok: true, data: { id: inserted[0].id, created: true } };
    }

    const existing = await db.query.userWatchlist.findFirst({
      where: and(
        eq(userWatchlist.userId, userId),
        eq(userWatchlist.trackedPerpMarketId, perpRow.id),
      ),
      columns: { id: true },
    });

    if (!existing) {
      return fail("DB_ERROR", "Failed to resolve watchlist entry.");
    }

    return { ok: true, data: { id: existing.id, created: false } };
  } catch {
    return fail("DB_ERROR", "Unable to add perpetual market to watchlist.");
  }
}

export async function removeFromWatchlist(
  userId: string,
  watchlistId: string,
): Promise<PersistenceResult<{ removed: boolean }>> {
  if (!userId.trim()) {
    return fail("UNAUTHENTICATED", "Authentication required.");
  }

  try {
    const db = getDb();
    const deleted = await db
      .delete(userWatchlist)
      .where(
        and(eq(userWatchlist.id, watchlistId), eq(userWatchlist.userId, userId)),
      )
      .returning({ id: userWatchlist.id });

    return { ok: true, data: { removed: deleted.length > 0 } };
  } catch {
    return fail("DB_ERROR", "Unable to remove watchlist entry.");
  }
}

/**
 * Retrieves the user's watchlist with joined spot or perpetual instrument records in a single query.
 */
export async function listUserWatchlist(
  userId: string,
): Promise<PersistenceResult<WatchlistEntryRecord[]>> {
  if (!userId.trim()) {
    return fail("UNAUTHENTICATED", "Authentication required.");
  }

  try {
    const db = getDb();
    const rows = await db
      .select({
        entry: userWatchlist,
        spot: trackedAsset,
        perp: trackedPerpMarket,
      })
      .from(userWatchlist)
      .leftJoin(trackedAsset, eq(userWatchlist.trackedAssetId, trackedAsset.id))
      .leftJoin(
        trackedPerpMarket,
        eq(userWatchlist.trackedPerpMarketId, trackedPerpMarket.id),
      )
      .where(eq(userWatchlist.userId, userId))
      .orderBy(desc(userWatchlist.createdAt));

    const results: WatchlistEntryRecord[] = [];
    for (const row of rows) {
      if (row.entry.instrumentKind === "spot" && row.spot) {
        results.push({
          id: row.entry.id,
          userId: row.entry.userId,
          instrumentKind: "spot",
          ecosystem: row.spot.ecosystem as TrackedSpotNetwork,
          createdAt: row.entry.createdAt,
          spotAsset: mapSpotRow(row.spot),
        });
      } else if (row.entry.instrumentKind === "perp" && row.perp) {
        results.push({
          id: row.entry.id,
          userId: row.entry.userId,
          instrumentKind: "perp",
          ecosystem: row.perp.ecosystem as TrackedPerpVenue,
          createdAt: row.entry.createdAt,
          perpMarket: mapPerpRow(row.perp),
        });
      }
    }

    return { ok: true, data: results };
  } catch {
    return fail("DB_ERROR", "Unable to retrieve watchlist.");
  }
}

export async function getAuthenticatedWatchlist(): Promise<
  PersistenceResult<WatchlistEntryRecord[]>
> {
  const session = await getServerSession();
  if (!session) {
    return fail("UNAUTHENTICATED", "Authentication required.");
  }
  return listUserWatchlist(session.user.id);
}
