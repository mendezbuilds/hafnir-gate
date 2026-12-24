import { act, render, screen } from "@testing-library/react";
import { createElement } from "react";
import bs58 from "bs58";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveAgeLabel } from "@/features/markets/components/LiveAgeLabel";
import {
  classifyBondingDataEligibility,
  partitionTrenchesStageBuckets,
} from "@/features/markets/lib/trenches-lifecycle";
import { PUMP_FUN_PROGRAM_ID, type SpotAsset } from "@/lib/market-engine";
import {
  getLiveActivityUpdatesSince,
  recordOnChainTradeEvent,
  resetBondingActivityCacheForTests,
} from "../bonding-activity-engine";
import { adaptWebhookPayloadItem } from "../helius-webhook-adapter";

const PUMP_FUN_ADDR = PUMP_FUN_PROGRAM_ID.toBase58();
const BUY_DISC = Uint8Array.from([0x66, 0x06, 0x3d, 0x12, 0x01, 0xda, 0xeb, 0xea]);
const SELL_DISC = Uint8Array.from([0x33, 0xe6, 0x85, 0xa4, 0x01, 0x7f, 0x83, 0xad]);

function makeSpot(overrides: Partial<SpotAsset> = {}): SpotAsset {
  return {
    kind: "spot",
    canonicalId: "spot:solana:MintLive11111111111111111111111111111111111",
    network: "solana",
    address: "MintLive11111111111111111111111111111111111",
    addressNormalized: "MintLive11111111111111111111111111111111111",
    name: "Live Token",
    symbol: "LIVE",
    decimals: 6,
    metadata: { logoUrl: null },
    primaryPoolAddress: null,
    dexId: "pumpfun",
    origin: "pumpfun",
    priceUsd: 0.0001,
    liquidityUsd: 3000,
    volume24hUsd: 5000,
    change24hPct: 4.2,
    graduated: false,
    bondingCurve: null,
    provider: "Solana RPC",
    updatedAt: 1_750_000_000_000,
    ...overrides,
  };
}

describe("Trenches Live Data & Bonding Experience", () => {
  beforeEach(() => {
    resetBondingActivityCacheForTests();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("updates LiveAgeLabel every second from verified creation timestamp without network calls", () => {
    vi.useFakeTimers();
    const baseNow = Date.parse("2026-12-17T09:00:10.000Z");
    vi.setSystemTime(baseNow);
    const createdAt = baseNow - 5_000;

    render(
      createElement(LiveAgeLabel, {
        timestampMs: createdAt,
        "data-testid": "live-age",
      }),
    );
    expect(screen.getByTestId("live-age")).toHaveTextContent("5s");

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.getByTestId("live-age")).toHaveTextContent("6s");

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.getByTestId("live-age")).toHaveTextContent("7s");
  });

  it("classifies Bonding eligibility into eligible, pending_enrichment, and insufficient_data", () => {
    const nowMs = Date.parse("2026-12-17T09:00:00.000Z");
    const eligible = makeSpot();
    const pendingEmpty = makeSpot({
      canonicalId: "spot:solana:MintPend11111111111111111111111111111111111",
      address: "MintPend11111111111111111111111111111111111",
      addressNormalized: "MintPend11111111111111111111111111111111111",
      symbol: "PEND",
      name: "Pending Token",
      priceUsd: null,
      liquidityUsd: null,
      marketCapUsd: null,
      bondingCurve: null,
      updatedAt: nowMs - 30_000,
    });
    const insufficientOld = makeSpot({
      canonicalId: "spot:solana:MintOld111111111111111111111111111111111111",
      address: "MintOld111111111111111111111111111111111111",
      addressNormalized: "MintOld111111111111111111111111111111111111",
      symbol: "OLD",
      name: "Insufficient Old",
      priceUsd: null,
      liquidityUsd: null,
      marketCapUsd: null,
      bondingCurve: null,
      updatedAt: nowMs - 20 * 60 * 1000,
    });

    expect(classifyBondingDataEligibility(eligible, { nowMs })).toBe("eligible");
    expect(
      classifyBondingDataEligibility(pendingEmpty, {
        nowMs,
        discoveredAtMs: nowMs - 30_000,
      }),
    ).toBe("pending_enrichment");
    expect(
      classifyBondingDataEligibility(
        makeSpot({
          canonicalId: "spot:solana:MintZeroProg1111111111111111111111111111111",
          address: "MintZeroProg1111111111111111111111111111111",
          symbol: "ZEROP",
          name: "Zero Progress Empty",
          priceUsd: null,
          liquidityUsd: null,
          marketCapUsd: null,
          bondingCurve: {
            program: "pump-fun",
            progressPct: 0,
            virtualSolReserves: "0",
            virtualTokenReserves: "0",
            realSolReserves: null,
            realTokenReserves: null,
            graduated: false,
            pumpSwapPoolAddress: null,
            updatedAt: nowMs - 10_000,
          },
        }),
        { nowMs, discoveredAtMs: nowMs - 10_000 },
      ),
    ).toBe("pending_enrichment");
    expect(
      classifyBondingDataEligibility(insufficientOld, {
        nowMs,
        discoveredAtMs: nowMs - 20 * 60 * 1000,
      }),
    ).toBe("insufficient_data");

    const buckets = partitionTrenchesStageBuckets({
      discoverAssets: [eligible, pendingEmpty, insufficientOld],
    });
    expect(buckets.bonding.map((a) => a.symbol)).toEqual(["LIVE"]);
  });

  it("ingests Pump.fun buy/sell Helius transactions idempotently and serves live delta updates", async () => {
    const mint = "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr";
    const feePayer = "21s4by28gz8f6a9v8x9a29z8f8a9v8x9a29z8f8a9v8x";
    const buyPayload = {
      signature: "SigBuy11111111111111111111111111111111111111111111111111111",
      type: "SWAP",
      source: "PUMP_FUN",
      timestamp: 1_750_000_010,
      feePayer,
      instructions: [
        {
          programId: PUMP_FUN_ADDR,
          data: bs58.encode(BUY_DISC),
          accounts: [mint],
        },
      ],
      accountData: [
        {
          account: feePayer,
          nativeBalanceChange: -500_000_000, // 0.5 SOL spent
          tokenBalanceChanges: [
            {
              mint,
              rawTokenAmount: { tokenAmount: "1000000", decimals: 6 },
            },
          ],
        },
      ],
    };

    const sellPayload = {
      ...buyPayload,
      signature: "SigSell22222222222222222222222222222222222222222222222222222",
      timestamp: 1_750_000_020,
      instructions: [
        {
          programId: PUMP_FUN_ADDR,
          data: bs58.encode(SELL_DISC),
          accounts: [mint],
        },
      ],
    };

    const adaptedBuy = await adaptWebhookPayloadItem(buyPayload);
    expect(adaptedBuy.kind).toBe("trade");
    if (adaptedBuy.kind === "trade") {
      expect(adaptedBuy.event.side).toBe("buy");
      expect(adaptedBuy.event.mint).toBe(mint);
      const r1 = recordOnChainTradeEvent({
        eventId: adaptedBuy.event.eventId,
        address: adaptedBuy.event.mint,
        side: adaptedBuy.event.side,
        volumeUsd: 100,
        timestampMs: adaptedBuy.event.timestampMs,
      });
      expect(r1.accepted).toBe(true);
      // Duplicate event must not double-count
      const rDup = recordOnChainTradeEvent({
        eventId: adaptedBuy.event.eventId,
        address: adaptedBuy.event.mint,
        side: adaptedBuy.event.side,
        volumeUsd: 100,
        timestampMs: adaptedBuy.event.timestampMs,
      });
      expect(rDup.duplicate).toBe(true);
      expect(rDup.snapshot?.buys24h).toBe(1);
    }

    const adaptedSell = await adaptWebhookPayloadItem(sellPayload);
    expect(adaptedSell.kind).toBe("trade");
    if (adaptedSell.kind === "trade") {
      expect(adaptedSell.event.side).toBe("sell");
      recordOnChainTradeEvent({
        eventId: adaptedSell.event.eventId,
        address: adaptedSell.event.mint,
        side: adaptedSell.event.side,
        volumeUsd: 50,
        timestampMs: adaptedSell.event.timestampMs,
      });
    }

    const deltas = getLiveActivityUpdatesSince(
      1_750_000_000_000,
      1_750_000_030_000,
    );
    expect(deltas).toHaveLength(1);
    expect(deltas[0]?.buys24h).toBe(1);
    expect(deltas[0]?.sells24h).toBe(1);
    expect(deltas[0]?.volume24hUsd).toBe(150);
  });

  it("GET /api/markets/live queries PostgreSQL across cold serverless instances with no-store headers", async () => {
    vi.resetModules();
    const mockDbUpdates = [
      {
        address: "MintColdDb111111111111111111111111111111111",
        canonicalId: "spot:solana:MintColdDb111111111111111111111111111111111",
        name: "Cold DB Token",
        symbol: "COLD",
        priceUsd: 0.00042,
        marketCapUsd: 420_000,
        liquidityUsd: 8_400,
        volume24hUsd: 12_500,
        change24hPct: 18.2,
        bondingCurveProgressPct: 64,
        graduated: false,
        primaryPoolAddress: null,
        buys24h: 19,
        sells24h: 7,
        observedAtMs: 1_750_000_050_000,
      },
    ];

    vi.doMock("@/lib/services/market-catalog", async () => {
      const actual = await vi.importActual<
        typeof import("@/lib/services/market-catalog")
      >("@/lib/services/market-catalog");
      return {
        ...actual,
        listLiveMarketAssetUpdatesSince: vi.fn(async () => mockDbUpdates),
      };
    });

    const { NextRequest } = await import("next/server");
    const { GET } = await import("@/app/api/markets/live/route");
    const req = new NextRequest(
      "https://hafnir.app/api/markets/live?network=solana&since=1750000000000",
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe(
      "public, s-maxage=4, stale-while-revalidate=6",
    );

    const json = (await res.json()) as {
      updates: typeof mockDbUpdates;
      serverTimeMs: number;
    };
    expect(json.updates).toHaveLength(1);
    expect(json.updates[0]?.symbol).toBe("COLD");
    expect(json.updates[0]?.buys24h).toBe(19);
    expect(json.updates[0]?.sells24h).toBe(7);
    expect(json.updates[0]?.bondingCurveProgressPct).toBe(64);
    expect(typeof json.serverTimeMs).toBe("number");
  });

  it("normalizes seconds vs milliseconds timestamps and serves persistent market intelligence events", async () => {
    const { normalizeUnixTimestampMs } = await import(
      "@/lib/services/market-catalog"
    );
    expect(normalizeUnixTimestampMs(1_750_000_000)).toBe(1_750_000_000_000);
    expect(normalizeUnixTimestampMs(1_750_000_000_123)).toBe(1_750_000_000_123);
    expect(normalizeUnixTimestampMs("1750000000")).toBe(1_750_000_000_000);
    expect(normalizeUnixTimestampMs("2026-12-17T09:00:00.000Z")).toBe(
      Date.parse("2026-12-17T09:00:00.000Z"),
    );
    expect(normalizeUnixTimestampMs(0)).toBeNull();
    expect(normalizeUnixTimestampMs(null)).toBeNull();

    vi.resetModules();
    vi.doMock("@/lib/services/market-catalog", async () => {
      const actual = await vi.importActual<
        typeof import("@/lib/services/market-catalog")
      >("@/lib/services/market-catalog");
      return {
        ...actual,
        listRecentMarketIntelligenceFeed: vi.fn(async () => [
          {
            id: "ev-1",
            kind: "milestone_80" as const,
            mint: "MintLive11111111111111111111111111111111111",
            symbol: "LIVE",
            name: "Live Token",
            txSignature: null,
            source: "bonding_milestone:80:MintLive11111111111111111111111111111111111",
            timestampMs: 1_750_000_060_000,
          },
        ]),
      };
    });

    const { NextRequest } = await import("next/server");
    const { GET } = await import("@/app/api/markets/intelligence/route");
    const req = new NextRequest(
      "https://hafnir.app/api/markets/intelligence?limit=10",
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe(
      "public, s-maxage=10, stale-while-revalidate=20",
    );
    const json = (await res.json()) as {
      events: Array<{ kind: string; symbol: string | null }>;
    };
    expect(json.events).toHaveLength(1);
    expect(json.events[0]?.kind).toBe("milestone_80");
    expect(json.events[0]?.symbol).toBe("LIVE");
  });
});
