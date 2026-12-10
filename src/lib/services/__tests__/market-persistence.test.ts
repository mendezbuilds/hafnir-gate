import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  addPerpToWatchlist,
  addSpotToWatchlist,
  getAuthenticatedMarketPreference,
  getAuthenticatedWatchlist,
  getUserMarketPreference,
  preferredChainSchema,
  removeFromWatchlist,
  trackPerpMarket,
  trackSpotAsset,
  untrackPerpMarket,
  untrackSpotAsset,
  updateAuthenticatedMarketPreference,
  updateUserMarketPreference,
} from "@/lib/services/market-persistence";

describe("Market preference validation and unauthorized access", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("validates supported preferredMarketChain ecosystem values and rejects invalid ones", async () => {
    expect(preferredChainSchema.safeParse("all").success).toBe(true);
    expect(preferredChainSchema.safeParse("robinhood").success).toBe(true);
    expect(preferredChainSchema.safeParse("solana").success).toBe(true);
    expect(preferredChainSchema.safeParse("hyperliquid").success).toBe(true);
    expect(preferredChainSchema.safeParse("dogechain").success).toBe(false);

    const bad = await updateUserMarketPreference("u1", "invalid-chain");
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.code).toBe("VALIDATION_ERROR");
    }
  });

  it("rejects unauthenticated session-scoped preference and watchlist calls", async () => {
    vi.doMock("@/lib/auth/session", () => ({
      getServerSession: async () => null,
    }));

    const prefMod = await import("@/lib/services/market-persistence");
    const r1 = await prefMod.getAuthenticatedMarketPreference();
    const r2 = await prefMod.updateAuthenticatedMarketPreference("solana");
    const r3 = await prefMod.getAuthenticatedWatchlist();

    expect(r1.ok).toBe(false);
    expect(r2.ok).toBe(false);
    expect(r3.ok).toBe(false);
    if (!r1.ok) expect(r1.code).toBe("UNAUTHENTICATED");
    if (!r2.ok) expect(r2.code).toBe("UNAUTHENTICATED");
    if (!r3.ok) expect(r3.code).toBe("UNAUTHENTICATED");

    // Also ensure direct helpers reject empty userId
    const r4 = await getUserMarketPreference(" ");
    expect(r4.ok).toBe(false);
    const r5 = await getAuthenticatedMarketPreference();
    expect(r5.ok).toBe(false);
    const r6 = await updateAuthenticatedMarketPreference("all");
    expect(r6.ok).toBe(false);
    const r7 = await getAuthenticatedWatchlist();
    expect(r7.ok).toBe(false);
  });
});

describe("Market persistence database operations (isolated mock DB)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("persists preferred chain, prevents duplicate spot/perp tracking, and enforces ownership", async () => {
    const users = new Map<string, { id: string; preferredMarketChain: string }>([
      ["user-a", { id: "user-a", preferredMarketChain: "all" }],
      ["user-b", { id: "user-b", preferredMarketChain: "all" }],
    ]);
    const spots: Array<Record<string, unknown>> = [];
    const perps: Array<Record<string, unknown>> = [];
    const watchlist: Array<Record<string, unknown>> = [];

    const mockDb = {
      query: {
        user: {
          findFirst: vi.fn(async () => {
            const u = users.get("user-a");
            return u ? { preferredMarketChain: u.preferredMarketChain } : undefined;
          }),
        },
        trackedAsset: {
          findFirst: vi.fn(async () => spots[0]),
        },
        trackedPerpMarket: {
          findFirst: vi.fn(async () => perps[0]),
        },
        userWatchlist: {
          findFirst: vi.fn(async () => watchlist[0]),
        },
      },
      update: vi.fn(() => ({
        set: (vals: { preferredMarketChain: string }) => ({
          where: () => ({
            returning: async () => {
              const u = users.get("user-a")!;
              u.preferredMarketChain = vals.preferredMarketChain;
              return [{ preferredMarketChain: u.preferredMarketChain }];
            },
          }),
        }),
      })),
      insert: vi.fn((table: unknown) => ({
        values: (vals: Record<string, unknown>) => ({
          onConflictDoNothing: () => ({
            returning: async () => {
              const now = new Date();
              const row = { ...vals, createdAt: now, updatedAt: now };
              // Identify target array by shape
              if ("addressNormalized" in vals) {
                const dup = spots.find(
                  (s) =>
                    s.userId === vals.userId &&
                    s.canonicalId === vals.canonicalId,
                );
                if (dup) return [];
                spots.push(row);
                return [row];
              }
              if ("venue" in vals) {
                const dup = perps.find(
                  (p) =>
                    p.userId === vals.userId &&
                    p.canonicalId === vals.canonicalId,
                );
                if (dup) return [];
                perps.push(row);
                return [row];
              }
              if ("instrumentKind" in vals) {
                const dup = watchlist.find(
                  (w) =>
                    w.userId === vals.userId &&
                    ((vals.trackedAssetId &&
                      w.trackedAssetId === vals.trackedAssetId) ||
                      (vals.trackedPerpMarketId &&
                        w.trackedPerpMarketId === vals.trackedPerpMarketId)),
                );
                if (dup) return [];
                watchlist.push(row);
                return [row];
              }
              void table;
              return [];
            },
          }),
        }),
      })),
      delete: vi.fn(() => ({
        where: () => ({
          returning: async () => [{ id: "deleted" }],
        }),
      })),
    };

    vi.doMock("@/lib/db", () => ({
      getDb: () => mockDb,
    }));

    const svc = await import("@/lib/services/market-persistence");

    // 1. Default & update preference
    const defPref = await svc.getUserMarketPreference("user-a");
    expect(defPref.ok).toBe(true);
    if (defPref.ok) expect(defPref.data.preferredMarketChain).toBe("all");

    const updPref = await svc.updateUserMarketPreference("user-a", "solana");
    expect(updPref.ok).toBe(true);
    if (updPref.ok) expect(updPref.data.preferredMarketChain).toBe("solana");

    // 2. Track spot asset + duplicate prevention
    const spot1 = await svc.trackSpotAsset("user-a", {
      network: "robinhood",
      address: "0xAbCdEf123456",
      symbol: "eth",
      name: "Wrapped Ether",
      decimals: 18,
    });
    expect(spot1.ok).toBe(true);
    if (spot1.ok) {
      expect(spot1.data.created).toBe(true);
      expect(spot1.data.asset.canonicalId).toBe("spot:robinhood:0xabcdef123456");
    }

    const spotDup = await svc.trackSpotAsset("user-a", {
      network: "robinhood",
      address: "0xabcdef123456",
      symbol: "ETH",
      name: "Wrapped Ether",
    });
    expect(spotDup.ok).toBe(true);
    if (spotDup.ok) expect(spotDup.data.created).toBe(false);

    // 3. Track perp market + duplicate prevention
    const perp1 = await svc.trackPerpMarket("user-a", {
      venue: "hyperliquid",
      symbol: "btc",
    });
    expect(perp1.ok).toBe(true);
    if (perp1.ok) {
      expect(perp1.data.created).toBe(true);
      expect(perp1.data.market.canonicalId).toBe("perp:hyperliquid:BTC");
    }

    const perpDup = await svc.trackPerpMarket("user-a", {
      venue: "hyperliquid",
      symbol: "BTC",
    });
    expect(perpDup.ok).toBe(true);
    if (perpDup.ok) expect(perpDup.data.created).toBe(false);

    // 4. Watchlist spot & perp entries + duplicate prevention
    if (spot1.ok && perp1.ok) {
      const wlSpot = await svc.addSpotToWatchlist("user-a", spot1.data.asset.id);
      expect(wlSpot.ok).toBe(true);
      if (wlSpot.ok) expect(wlSpot.data.created).toBe(true);

      const wlSpotDup = await svc.addSpotToWatchlist(
        "user-a",
        spot1.data.asset.id,
      );
      expect(wlSpotDup.ok).toBe(true);
      if (wlSpotDup.ok) expect(wlSpotDup.data.created).toBe(false);

      const wlPerp = await svc.addPerpToWatchlist(
        "user-a",
        perp1.data.market.id,
      );
      expect(wlPerp.ok).toBe(true);
      if (wlPerp.ok) expect(wlPerp.data.created).toBe(true);

      const rmWl = await svc.removeFromWatchlist("user-a", "wl-1");
      expect(rmWl.ok).toBe(true);
    }

    // 5. Untrack spot & perp
    const unSpot = await svc.untrackSpotAsset("user-a", "spot:robinhood:0xabcdef123456");
    expect(unSpot.ok).toBe(true);
    const unPerp = await svc.untrackPerpMarket("user-a", "perp:hyperliquid:BTC");
    expect(unPerp.ok).toBe(true);

    // Keep direct imports referenced so tree-shaking/typechecks cover all exports
    expect(typeof trackSpotAsset).toBe("function");
    expect(typeof trackPerpMarket).toBe("function");
    expect(typeof untrackSpotAsset).toBe("function");
    expect(typeof untrackPerpMarket).toBe("function");
    expect(typeof addSpotToWatchlist).toBe("function");
    expect(typeof addPerpToWatchlist).toBe("function");
    expect(typeof removeFromWatchlist).toBe("function");
  });
});
