import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import bs58 from "bs58";
import { getTableName } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PUMP_FUN_PROGRAM_ID } from "@/lib/market-engine";

const PUMP_PROGRAM = PUMP_FUN_PROGRAM_ID.toBase58();
const MINT_1 = "F48FcVZSX7yj17mN8ig4GQKY6gM4QK3gzRgxTrTegam4";
const MINT_2 = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const MINT_3 = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const BONDING_CURVE_1 = "HkPnLFyrPhFWyC1XTuaEEPMY7n4gDtu4zKDNsZc3Gjv7";
const CREATOR_WALLET = "21s4by28gz8f6a9v8x9a29z8f8a9v8x9a29z8f8a9v8x";
const WEBHOOK_SECRET = "test-helius-webhook-secret-stage2";

const PUMP_CREATE_DATA_BASE58 = bs58.encode(
  Uint8Array.from([0x18, 0x1e, 0xc8, 0x28, 0x05, 0x1c, 0x07, 0x77, 0x01, 0x02]),
);
const PUMP_BUY_DATA_BASE58 = bs58.encode(
  Uint8Array.from([0x66, 0x06, 0x3d, 0x12, 0x01, 0xda, 0xeb, 0xea, 0x01, 0x02]),
);

function extractSqlStringParams(
  node: unknown,
  out = new Set<string>(),
  seen = new Set<unknown>(),
): Set<string> {
  if (!node || typeof node !== "object" || seen.has(node)) return out;
  seen.add(node);
  if (
    "value" in node &&
    typeof (node as { value?: unknown }).value === "string"
  ) {
    out.add((node as { value: string }).value);
  }
  if (
    "queryChunks" in node &&
    Array.isArray((node as { queryChunks?: unknown[] }).queryChunks)
  ) {
    for (const chunk of (node as { queryChunks: unknown[] }).queryChunks) {
      extractSqlStringParams(chunk, out, seen);
    }
  }
  return out;
}

function createInMemoryWebhookDb(options?: {
  failAssetInsertOnce?: boolean;
  skipPreflightHit?: boolean;
}) {
  const assets: Array<Record<string, unknown>> = [];
  const pools: Array<Record<string, unknown>> = [];
  const events = new Map<string, Record<string, unknown>>();
  let assetFailRemaining = options?.failAssetInsertOnce ? 1 : 0;
  let lastAssetLookupAddress: string | null = null;
  let preflightHits = 0;

  const db = {
    query: {
      ingestionEvent: {
        findFirst: vi.fn(async (args?: { where?: unknown }) => {
          if (options?.skipPreflightHit) return undefined;
          const params = extractSqlStringParams(args?.where);
          for (const key of events.keys()) {
            if (params.has(key)) {
              preflightHits += 1;
              return { id: events.get(key)?.id };
            }
          }
          return undefined;
        }),
      },
      marketAsset: {
        findFirst: vi.fn(async (args?: { where?: unknown }) => {
          const params = extractSqlStringParams(args?.where);
          return assets.find((a) => params.has(String(a.addressNormalized)));
        }),
      },
      marketPool: {
        findFirst: vi.fn(async () => pools[0]),
      },
    },
    insert: vi.fn(() => ({
      values: (vals: Record<string, unknown>) => ({
        onConflictDoNothing: () => ({
          returning: async () => {
            if ("eventKey" in vals) {
              const k = String(vals.eventKey);
              if (events.has(k)) return [];
              events.set(k, vals);
              return [{ id: vals.id }];
            }
            if ("canonicalId" in vals) {
              lastAssetLookupAddress = String(vals.addressNormalized);
              if (assetFailRemaining > 0) {
                assetFailRemaining -= 1;
                throw new Error("Simulated transient DB failure on market_asset");
              }
              const duplicate = assets.some(
                (a) =>
                  a.network === vals.network &&
                  a.addressNormalized === vals.addressNormalized,
              );
              if (duplicate) return [];
              const now = new Date();
              const row = { ...vals, createdAt: now, updatedAt: now };
              assets.push(row);
              return [row];
            }
            if ("poolAddressNormalized" in vals) {
              const duplicate = pools.some(
                (p) =>
                  p.network === vals.network &&
                  p.poolAddressNormalized === vals.poolAddressNormalized,
              );
              if (duplicate) return [];
              const now = new Date();
              const row = { ...vals, createdAt: now, updatedAt: now };
              pools.push(row);
              return [row];
            }
            return [];
          },
        }),
      }),
    })),
    update: vi.fn((table: unknown) => ({
      set: (vals: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => {
            const tableName = getTableName(
              table as Parameters<typeof getTableName>[0],
            );
            if (tableName === "market_asset" && assets[0]) {
              const target =
                (lastAssetLookupAddress
                  ? assets.find(
                      (a) => a.addressNormalized === lastAssetLookupAddress,
                    )
                  : assets[0]) ?? assets[0];
              Object.assign(target, vals);
              return [target];
            }
            return [];
          },
        }),
      }),
    })),
  };

  return { db, assets, pools, events, getPreflightHits: () => preflightHits };
}

interface MockHttpResponseSpec {
  statusCode: number;
  headers?: Record<string, string>;
  chunks?: Buffer[];
}

function mockNetworkTransport(options?: {
  dnsRecords?: Record<string, Array<{ address: string; family: 4 | 6 }>>;
  onRequest?: (url: URL) => MockHttpResponseSpec;
}) {
  const requestCalls: string[] = [];

  const lookupMock = vi.fn(async (hostname: string) => {
    if (options?.dnsRecords?.[hostname]) {
      return options.dnsRecords[hostname];
    }
    return [{ address: "93.184.216.34", family: 4 }];
  });

  vi.doMock("node:dns/promises", () => ({
    default: { lookup: lookupMock },
    lookup: lookupMock,
  }));

  const makeTransport = () => ({
    request: vi.fn(
      (
        url: URL,
        reqOpts: {
          lookup?: (
            host: string,
            opts: { all?: boolean },
            cb: (err: Error | null, res: unknown, fam?: number) => void,
          ) => void;
        },
        cb: (res: EventEmitter & {
          statusCode: number;
          headers: Record<string, string>;
          resume: () => void;
          destroy: () => void;
        }) => void,
      ) => {
        requestCalls.push(url.toString());
        const req = new EventEmitter() as EventEmitter & {
          end: () => void;
          destroy: () => void;
        };
        req.destroy = vi.fn();
        req.end = () => {
          // Verify pinned lookup callback works if provided
          if (reqOpts.lookup) {
            reqOpts.lookup(url.hostname, { all: true }, () => {});
          }

          const spec = options?.onRequest
            ? options.onRequest(url)
            : { statusCode: 404, headers: {} };

          const res = new EventEmitter() as EventEmitter & {
            statusCode: number;
            headers: Record<string, string>;
            resume: () => void;
            destroy: () => void;
          };
          res.statusCode = spec.statusCode;
          res.headers = spec.headers ?? {};
          res.resume = vi.fn();
          res.destroy = vi.fn();

          queueMicrotask(() => {
            cb(res);
            for (const chunk of spec.chunks ?? []) {
              if ((res.destroy as ReturnType<typeof vi.fn>).mock.calls.length > 0) {
                break;
              }
              res.emit("data", chunk);
            }
            if ((res.destroy as ReturnType<typeof vi.fn>).mock.calls.length === 0) {
              res.emit("end");
            }
          });
        };
        return req;
      },
    ),
  });

  const httpsMock = makeTransport();
  const httpMock = makeTransport();
  vi.doMock("node:https", () => ({ default: httpsMock, ...httpsMock }));
  vi.doMock("node:http", () => ({ default: httpMock, ...httpMock }));

  return { requestCalls, lookupMock };
}

function buildHeliusCreateFixture(overrides?: Partial<Record<string, unknown>>) {
  return {
    description: `${CREATOR_WALLET} created a new token HAFN with mint ${MINT_1}.`,
    type: "CREATE",
    source: "PUMP_FUN",
    fee: 5000,
    feePayer: CREATOR_WALLET,
    signature:
      "4vJ9JU1bJ2v8v8v8v8v8v8v8v8v8v8v8v8v8v8v8v8v8v8v8v8v8v8v8v8v8v8v8",
    slot: 298374615,
    timestamp: 1796400000,
    transactionError: null,
    tokenTransfers: [
      {
        fromTokenAccount: "",
        toTokenAccount: BONDING_CURVE_1,
        fromUserAccount: "",
        toUserAccount: PUMP_PROGRAM,
        tokenAmount: 1000000000,
        mint: MINT_1,
        tokenStandard: "Fungible",
      },
    ],
    nativeTransfers: [
      {
        fromUserAccount: CREATOR_WALLET,
        toUserAccount: PUMP_PROGRAM,
        amount: 1000000,
      },
    ],
    accountData: [
      {
        account: MINT_1,
        nativeBalanceChange: 0,
        tokenBalanceChanges: [
          {
            userAccount: PUMP_PROGRAM,
            tokenAccount: BONDING_CURVE_1,
            rawTokenAmount: {
              tokenAmount: "1000000000000000",
              decimals: 6,
            },
            mint: MINT_1,
          },
        ],
      },
    ],
    instructions: [
      {
        accounts: [MINT_1, CREATOR_WALLET, BONDING_CURVE_1],
        data: PUMP_CREATE_DATA_BASE58,
        programId: PUMP_PROGRAM,
        innerInstructions: [],
      },
    ],
    events: {
      nft: null,
      swap: null,
      data: {
        programId: PUMP_PROGRAM,
        name: "Hafnir Test Coin",
        symbol: "HAFN",
        uri: "https://metadata.example.com/hafn.json",
        mint: MINT_1,
        bondingCurve: BONDING_CURVE_1,
        user: CREATOR_WALLET,
      },
    },
    ...overrides,
  };
}

function buildHeliusSwapFixture(signature = "5xSwapSig1111111111111111111111111") {
  return {
    description: "Swapped SOL for USDC on Raydium",
    type: "SWAP",
    source: "RAYDIUM",
    fee: 5000,
    feePayer: CREATOR_WALLET,
    signature,
    slot: 298374620,
    timestamp: 1796400010,
    transactionError: null,
    tokenTransfers: [{ mint: MINT_3, tokenAmount: 50 }],
    accountData: [],
    instructions: [
      {
        accounts: [CREATOR_WALLET],
        data: "3Bxs5W1N8vxL",
        programId: "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8",
        innerInstructions: [],
      },
    ],
    events: {
      swap: { nativeInput: { account: CREATOR_WALLET, amount: "1000000" } },
    },
  };
}

function makeSignedRequest(
  body: unknown,
  authMode: "bearer" | "hmac" | "none" = "bearer",
) {
  const rawBody = typeof body === "string" ? body : JSON.stringify(body);
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (authMode === "bearer") {
    headers.authorization = `Bearer ${WEBHOOK_SECRET}`;
  } else if (authMode === "hmac") {
    const timestamp = String(Math.floor(Date.now() / 1000));
    headers["x-hafnir-timestamp"] = timestamp;
    headers["x-helius-signature"] = crypto
      .createHmac("sha256", WEBHOOK_SECRET)
      .update(`${timestamp}.${rawBody}`)
      .digest("hex");
  }
  return new NextRequest("http://localhost:3006/api/markets/ingest/webhook", {
    method: "POST",
    headers,
    body: rawBody,
  });
}

describe("Stage 2 & 2.1: Helius Ingestion Adapter, Security & Classification", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    vi.stubEnv("HELIUS_WEBHOOK_SECRET", WEBHOOK_SECRET);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("1. ingests a valid Helius Pump.fun CREATE payload and enriches logoUrl from metadataUri", async () => {
    const { db, assets, events } = createInMemoryWebhookDb();
    vi.doMock("@/lib/db", () => ({ getDb: () => db }));
    mockNetworkTransport({
      onRequest: () => ({
        statusCode: 200,
        headers: { "content-type": "application/json; charset=utf-8" },
        chunks: [
          Buffer.from(
            JSON.stringify({
              name: "Hafnir Test Coin",
              symbol: "HAFN",
              image: "ipfs://QmTestImageCid123456/logo.png",
            }),
          ),
        ],
      }),
    });

    const { POST } = await import("@/app/api/markets/ingest/webhook/route");
    const res = await POST(makeSignedRequest([buildHeliusCreateFixture()]));

    expect(res.status).toBe(200);
    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({
      network: "solana",
      address: MINT_1,
      name: "Hafnir Test Coin",
      symbol: "HAFN",
      decimals: 6,
      origin: "pumpfun",
      graduated: false,
      tradabilityStatus: "unverified",
      metadataUri: "https://metadata.example.com/hafn.json",
      logoUrl: "https://ipfs.io/ipfs/QmTestImageCid123456/logo.png",
    });
    expect(events.size).toBe(1);
  });

  it("2. handles multiple transactions in one webhook request (creations + irrelevant tx)", async () => {
    const { db, assets } = createInMemoryWebhookDb();
    vi.doMock("@/lib/db", () => ({ getDb: () => db }));
    mockNetworkTransport();

    const tx1 = buildHeliusCreateFixture();
    const tx2 = buildHeliusSwapFixture();
    const tx3 = buildHeliusCreateFixture({
      signature:
        "5wK8KV2cK3w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9w9",
      timestamp: 1796400020,
      tokenTransfers: [{ mint: MINT_2, tokenAmount: 1000000 }],
      accountData: [
        {
          account: MINT_2,
          tokenBalanceChanges: [
            { mint: MINT_2, rawTokenAmount: { decimals: 6 } },
          ],
        },
      ],
      events: {
        data: {
          programId: PUMP_PROGRAM,
          name: "Second Pump",
          symbol: "PUMP2",
          uri: null,
          mint: MINT_2,
        },
      },
    });

    const { POST } = await import("@/app/api/markets/ingest/webhook/route");
    const res = await POST(makeSignedRequest([tx1, tx2, tx3]));

    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      processed: number;
      skipped: number;
      errors: number;
    };
    expect(json.processed).toBe(2);
    expect(json.skipped).toBe(1);
    expect(json.errors).toBe(0);
    expect(assets).toHaveLength(2);
  });

  it("3. safely rejects/ignores irrelevant, failed, and misleading Pump.fun non-creation transactions", async () => {
    const { db, assets, events } = createInMemoryWebhookDb();
    vi.doMock("@/lib/db", () => ({ getDb: () => db }));

    const swapTx = buildHeliusSwapFixture();
    const transferTx = {
      type: "TRANSFER",
      source: "SYSTEM_PROGRAM",
      signature: "6yTransferSig111111111111111111111111",
      timestamp: 1796400030,
      transactionError: null,
      tokenTransfers: [],
      accountData: [],
      instructions: [],
    };
    const nonPumpMintTx = {
      type: "TOKEN_MINT",
      source: "SOLANA_PROGRAM_LIBRARY",
      signature: "7zSplMintSig1111111111111111111111111",
      timestamp: 1796400040,
      transactionError: null,
      tokenTransfers: [{ mint: MINT_3, tokenAmount: 100 }],
      instructions: [
        {
          programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
          accounts: [MINT_3],
        },
      ],
    };
    const failedPumpTx = buildHeliusCreateFixture({
      signature: "8aFailedPumpSig1111111111111111111111",
      transactionError: { InstructionError: [0, { Custom: 1 }] },
    });
    // Misleading TOKEN_MINT label with an unrelated Pump.fun BUY instruction (not global:create)
    const misleadingPumpBuyTx = buildHeliusCreateFixture({
      type: "TOKEN_MINT",
      source: "SOLANA_PROGRAM_LIBRARY",
      signature: "9cMisleadingBuySig1111111111111111111",
      instructions: [
        {
          accounts: [MINT_1, CREATOR_WALLET, BONDING_CURVE_1],
          data: PUMP_BUY_DATA_BASE58,
          programId: PUMP_PROGRAM,
          innerInstructions: [],
        },
      ],
      events: {},
    });

    const { POST } = await import("@/app/api/markets/ingest/webhook/route");
    const res = await POST(
      makeSignedRequest([
        swapTx,
        transferTx,
        nonPumpMintTx,
        failedPumpTx,
        misleadingPumpBuyTx,
      ]),
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      processed: number;
      skipped: number;
      errors: number;
    };
    expect(json.processed).toBe(0);
    expect(json.skipped).toBe(5);
    expect(json.errors).toBe(0);
    expect(assets).toHaveLength(0);
    expect(events.size).toBe(0);
  });

  it("4. rejects malformed or incomplete Helius payloads safely with 400", async () => {
    const { db, assets } = createInMemoryWebhookDb();
    vi.doMock("@/lib/db", () => ({ getDb: () => db }));

    const { POST } = await import("@/app/api/markets/ingest/webhook/route");

    expect((await POST(makeSignedRequest("{not-valid-json"))).status).toBe(400);
    expect((await POST(makeSignedRequest([]))).status).toBe(400);
    expect((await POST(makeSignedRequest({}))).status).toBe(400);

    const missingMintPump = await POST(
      makeSignedRequest([
        {
          type: "CREATE",
          source: "PUMP_FUN",
          signature: "9bMissingMintSig111111111111111111111",
          timestamp: 1796400050,
          tokenTransfers: [],
          accountData: [],
          instructions: [],
          events: { data: { programId: PUMP_PROGRAM, name: "NoMint" } },
        },
      ]),
    );
    expect(missingMintPump.status).toBe(400);
    expect(assets).toHaveLength(0);
  });

  it("5. handles duplicate deliveries via both pre-flight hasIngestionEvent and DB conflict handling", async () => {
    // 5a. Pre-flight detection path
    const firstDb = createInMemoryWebhookDb({ skipPreflightHit: false });
    vi.doMock("@/lib/db", () => ({ getDb: () => firstDb.db }));
    mockNetworkTransport();

    const { POST } = await import("@/app/api/markets/ingest/webhook/route");
    const payload = [buildHeliusCreateFixture()];

    const first = await POST(makeSignedRequest(payload));
    expect(first.status).toBe(200);
    expect(((await first.json()) as { results: Array<{ accepted: boolean }> }).results[0]?.accepted).toBe(true);

    const second = await POST(makeSignedRequest(payload));
    expect(second.status).toBe(200);
    expect(((await second.json()) as { results: Array<{ duplicate: boolean }> }).results[0]?.duplicate).toBe(true);
    expect(firstDb.getPreflightHits()).toBe(1);

    // 5b. DB onConflictDoNothing path (simulating concurrent race bypassing pre-flight)
    vi.resetModules();
    const raceDb = createInMemoryWebhookDb({ skipPreflightHit: true });
    vi.doMock("@/lib/db", () => ({ getDb: () => raceDb.db }));
    mockNetworkTransport();

    const route2 = await import("@/app/api/markets/ingest/webhook/route");
    await route2.POST(makeSignedRequest(payload));
    const raceDup = await route2.POST(makeSignedRequest(payload));
    expect(raceDup.status).toBe(200);
    expect(((await raceDup.json()) as { results: Array<{ duplicate: boolean }> }).results[0]?.duplicate).toBe(true);
    expect(raceDb.getPreflightHits()).toBe(0);
    expect(raceDb.assets).toHaveLength(1);
    expect(raceDb.events.size).toBe(1);
  });

  it("6. keeps failed ingestion retryable and preserves valid catalog metadata on incomplete follow-ups", async () => {
    const { db, assets, events } = createInMemoryWebhookDb({
      failAssetInsertOnce: true,
    });
    vi.doMock("@/lib/db", () => ({ getDb: () => db }));
    mockNetworkTransport({
      onRequest: () => ({
        statusCode: 200,
        headers: { "content-type": "application/json" },
        chunks: [
          Buffer.from(
            JSON.stringify({
              name: "Hafnir Test Coin",
              symbol: "HAFN",
              image: "https://cdn.example.com/hafn.png",
            }),
          ),
        ],
      }),
    });

    const { POST } = await import("@/app/api/markets/ingest/webhook/route");
    const payload = [buildHeliusCreateFixture()];

    expect((await POST(makeSignedRequest(payload))).status).toBe(500);
    expect(events.size).toBe(0);

    expect((await POST(makeSignedRequest(payload))).status).toBe(200);
    expect(assets).toHaveLength(1);
    expect(assets[0]?.logoUrl).toBe("https://cdn.example.com/hafn.png");

    // Subsequent Raw creation inside meta.innerInstructions with no metadata preserves existing valid metadata
    const rawInnerCreate = {
      blockTime: 1796400100,
      slot: 298374700,
      meta: {
        err: null,
        innerInstructions: [
          {
            index: 0,
            instructions: [
              {
                programIdIndex: 2,
                accounts: [1, 0],
                data: PUMP_CREATE_DATA_BASE58,
              },
            ],
          },
        ],
        postTokenBalances: [{ mint: MINT_1, uiTokenAmount: { decimals: 6 } }],
      },
      transaction: {
        signatures: [
          "3xRawInnerSig11111111111111111111111111111111111111111111111",
        ],
        message: {
          accountKeys: [CREATOR_WALLET, MINT_1, PUMP_PROGRAM],
          instructions: [{ programIdIndex: 0, accounts: [0], data: "1111" }],
        },
      },
    };

    const rawRes = await POST(makeSignedRequest([rawInnerCreate]));
    expect(rawRes.status).toBe(200);
    expect(assets).toHaveLength(1);
    expect(assets[0]?.name).toBe("Hafnir Test Coin");
    expect(assets[0]?.symbol).toBe("HAFN");
    expect(assets[0]?.logoUrl).toBe("https://cdn.example.com/hafn.png");
    expect((assets[0]?.tokenCreatedAt as Date).getTime()).toBe(1796400000 * 1000);
  });

  it("7. classifies Enhanced UNKNOWN transactions with valid global:create discriminator and Raw top-level/inner creations", async () => {
    const { db, assets } = createInMemoryWebhookDb();
    vi.doMock("@/lib/db", () => ({ getDb: () => db }));
    mockNetworkTransport();

    const unknownEnhanced = buildHeliusCreateFixture({
      type: "UNKNOWN",
      source: "UNKNOWN",
      signature: "4uUnknownCreateSig111111111111111111111111",
      events: {},
    });

    const rawTopLevel = {
      blockTime: 1796400150,
      meta: {
        err: null,
        postTokenBalances: [{ mint: MINT_2, uiTokenAmount: { decimals: 6 } }],
      },
      transaction: {
        signatures: ["5rRawTopSig111111111111111111111111111111111"],
        message: {
          accountKeys: [CREATOR_WALLET, MINT_2, PUMP_PROGRAM],
          instructions: [
            {
              programIdIndex: 2,
              accounts: [1, 0],
              data: PUMP_CREATE_DATA_BASE58,
            },
          ],
        },
      },
    };

    const { POST } = await import("@/app/api/markets/ingest/webhook/route");
    const res = await POST(makeSignedRequest([unknownEnhanced, rawTopLevel]));
    expect(res.status).toBe(200);
    expect(assets).toHaveLength(2);
    expect(assets[0]?.origin).toBe("pumpfun");
    expect(assets[1]?.origin).toBe("pumpfun");
  });

  describe("Metadata Fetch Security (SSRF, Redirects, Streaming Size, Content-Type)", () => {
    it("8. blocks loopback, localhost, RFC1918, link-local/cloud metadata, and IPv6 private URLs without making network requests", async () => {
      const { db, assets } = createInMemoryWebhookDb();
      vi.doMock("@/lib/db", () => ({ getDb: () => db }));
      const { requestCalls } = mockNetworkTransport();

      const { adaptWebhookPayloadItem } = await import(
        "@/lib/services/helius-webhook-adapter"
      );

      const prohibitedUris = [
        "http://127.0.0.1/meta.json",
        "http://localhost/meta.json",
        "http://2130706433/meta.json", // decimal 127.0.0.1
        "http://10.0.0.1/meta.json",
        "http://172.16.5.4/meta.json",
        "http://192.168.1.10/meta.json",
        "http://169.254.169.254/latest/meta-data/",
        "http://[::1]/meta.json",
        "http://[fc00::1]/meta.json",
        "http://[::ffff:127.0.0.1]/meta.json",
        "https://metadata.example.com:8443/custom-port.json",
      ];

      for (const uri of prohibitedUris) {
        const res = await adaptWebhookPayloadItem(
          buildHeliusCreateFixture({
            events: {
              data: {
                programId: PUMP_PROGRAM,
                mint: MINT_1,
                uri,
              },
            },
          }),
        );
        expect(res.kind).toBe("normalized");
        if (res.kind === "normalized") {
          expect(res.enrichmentFailed).toBe(true);
          expect(res.event.token.name).toBe("Unknown Token");
          expect(res.event.token.logoUrl).toBeNull();
        }
      }

      expect(requestCalls).toHaveLength(0);
      expect(assets).toHaveLength(0);
    });

    it("9. blocks hostnames whose DNS resolves to prohibited private/link-local IPs", async () => {
      vi.doMock("@/lib/db", () => ({ getDb: () => createInMemoryWebhookDb().db }));
      const { requestCalls } = mockNetworkTransport({
        dnsRecords: {
          "rebind.attacker.example": [{ address: "169.254.169.254", family: 4 }],
          "ipv6-private.attacker.example": [{ address: "fd12:3456::1", family: 6 }],
        },
      });

      const { adaptWebhookPayloadItem } = await import(
        "@/lib/services/helius-webhook-adapter"
      );

      for (const host of ["rebind.attacker.example", "ipv6-private.attacker.example"]) {
        const res = await adaptWebhookPayloadItem(
          buildHeliusCreateFixture({
            events: {
              data: {
                programId: PUMP_PROGRAM,
                mint: MINT_1,
                uri: `https://${host}/meta.json`,
              },
            },
          }),
        );
        expect(res.kind).toBe("normalized");
        if (res.kind === "normalized") {
          expect(res.enrichmentFailed).toBe(true);
          expect(res.event.token.logoUrl).toBeNull();
        }
      }

      expect(requestCalls).toHaveLength(0);
    });

    it("10. blocks redirects to internal destinations and enforces maximum redirect hop limit", async () => {
      vi.doMock("@/lib/db", () => ({ getDb: () => createInMemoryWebhookDb().db }));
      const { requestCalls } = mockNetworkTransport({
        onRequest: (url) => {
          if (url.hostname === "redirect-internal.example.com") {
            return {
              statusCode: 302,
              headers: { location: "http://169.254.169.254/latest/meta-data/" },
            };
          }
          return {
            statusCode: 302,
            headers: { location: `https://hop.example.com/step-${Math.random()}` },
          };
        },
      });

      const { adaptWebhookPayloadItem } = await import(
        "@/lib/services/helius-webhook-adapter"
      );

      const internalRedirect = await adaptWebhookPayloadItem(
        buildHeliusCreateFixture({
          events: {
            data: {
              programId: PUMP_PROGRAM,
              mint: MINT_1,
              uri: "https://redirect-internal.example.com/meta.json",
            },
          },
        }),
      );
      expect(internalRedirect.kind).toBe("normalized");
      if (internalRedirect.kind === "normalized") {
        expect(internalRedirect.enrichmentFailed).toBe(true);
        expect(internalRedirect.event.token.logoUrl).toBeNull();
      }
      // Only the initial external request ran; the internal redirect target was never requested
      expect(requestCalls).toEqual(["https://redirect-internal.example.com/meta.json"]);

      requestCalls.length = 0;
      const tooManyHops = await adaptWebhookPayloadItem(
        buildHeliusCreateFixture({
          events: {
            data: {
              programId: PUMP_PROGRAM,
              mint: MINT_1,
              uri: "https://hop.example.com/start",
            },
          },
        }),
      );
      expect(tooManyHops.kind).toBe("normalized");
      if (tooManyHops.kind === "normalized") {
        expect(tooManyHops.enrichmentFailed).toBe(true);
      }
      // Initial request + 3 allowed hops = 4 total requests before aborting on the 4th redirect
      expect(requestCalls).toHaveLength(4);
    });

    it("11. aborts oversized metadata responses (> 1 MB) during streaming and rejects unsupported Content-Types", async () => {
      vi.doMock("@/lib/db", () => ({ getDb: () => createInMemoryWebhookDb().db }));
      const largeChunk = Buffer.alloc(600 * 1024, "a");

      mockNetworkTransport({
        onRequest: (url) => {
          if (url.pathname === "/oversized.json") {
            return {
              statusCode: 200,
              headers: { "content-type": "application/json" },
              chunks: [largeChunk, largeChunk], // 1.2 MB > 1 MB without Content-Length
            };
          }
          if (url.pathname === "/html.json") {
            return {
              statusCode: 200,
              headers: { "content-type": "text/html" },
              chunks: [Buffer.from("<html><body>oops</body></html>")],
            };
          }
          return {
            statusCode: 200,
            headers: { "content-type": "text/plain" },
            chunks: [
              Buffer.from(
                JSON.stringify({
                  name: "IPFS Plaintext JSON",
                  symbol: "IPFS",
                  image: "https://cdn.example.com/ipfs.png",
                }),
              ),
            ],
          };
        },
      });

      const { adaptWebhookPayloadItem } = await import(
        "@/lib/services/helius-webhook-adapter"
      );

      const oversizedRes = await adaptWebhookPayloadItem(
        buildHeliusCreateFixture({
          events: {
            data: {
              programId: PUMP_PROGRAM,
              mint: MINT_1,
              uri: "https://cdn.example.com/oversized.json",
            },
          },
        }),
      );
      expect(oversizedRes.kind).toBe("normalized");
      if (oversizedRes.kind === "normalized") {
        expect(oversizedRes.enrichmentFailed).toBe(true);
        expect(oversizedRes.event.token.logoUrl).toBeNull();
      }

      const htmlRes = await adaptWebhookPayloadItem(
        buildHeliusCreateFixture({
          events: {
            data: {
              programId: PUMP_PROGRAM,
              mint: MINT_1,
              uri: "https://cdn.example.com/html.json",
            },
          },
        }),
      );
      expect(htmlRes.kind).toBe("normalized");
      if (htmlRes.kind === "normalized") {
        expect(htmlRes.enrichmentFailed).toBe(true);
        expect(htmlRes.event.token.logoUrl).toBeNull();
      }

      const ipfsRes = await adaptWebhookPayloadItem(
        buildHeliusCreateFixture({
          events: {
            data: {
              programId: PUMP_PROGRAM,
              mint: MINT_1,
              uri: "ipfs://QmValidMetadataCid123456",
            },
          },
        }),
      );
      expect(ipfsRes.kind).toBe("normalized");
      if (ipfsRes.kind === "normalized") {
        expect(ipfsRes.enrichmentFailed).toBe(false);
        expect(ipfsRes.event.token.name).toBe("IPFS Plaintext JSON");
        expect(ipfsRes.event.token.symbol).toBe("IPFS");
        expect(ipfsRes.event.token.logoUrl).toBe("https://cdn.example.com/ipfs.png");
      }
    });

    it("11b. rejects oversized Content-Length upfront and blocks IPv6 transition ranges", async () => {
      vi.doMock("@/lib/db", () => ({ getDb: () => createInMemoryWebhookDb().db }));
      const { requestCalls } = mockNetworkTransport({
        onRequest: () => ({
          statusCode: 200,
          headers: {
            "content-type": "application/json",
            "content-length": "1500000",
          },
          chunks: [Buffer.from("{}")],
        }),
      });

      const { adaptWebhookPayloadItem } = await import(
        "@/lib/services/helius-webhook-adapter"
      );

      const contentLengthRes = await adaptWebhookPayloadItem(
        buildHeliusCreateFixture({
          events: {
            data: {
              programId: PUMP_PROGRAM,
              mint: MINT_1,
              uri: "https://cdn.example.com/oversized-header.json",
            },
          },
        }),
      );
      expect(contentLengthRes.kind).toBe("normalized");
      if (contentLengthRes.kind === "normalized") {
        expect(contentLengthRes.enrichmentFailed).toBe(true);
      }

      requestCalls.length = 0;
      const sixToFourRes = await adaptWebhookPayloadItem(
        buildHeliusCreateFixture({
          events: {
            data: {
              programId: PUMP_PROGRAM,
              mint: MINT_1,
              uri: "http://[2002:7f00:0001::1]/meta.json",
            },
          },
        }),
      );
      expect(sixToFourRes.kind).toBe("normalized");
      if (sixToFourRes.kind === "normalized") {
        expect(sixToFourRes.enrichmentFailed).toBe(true);
      }
      expect(requestCalls).toHaveLength(0);
    });
  });

  it("13. resolves Raw transaction meta.loadedAddresses and enforces batch/body limits and metadata fetch budget", async () => {
    const { db, assets } = createInMemoryWebhookDb();
    vi.doMock("@/lib/db", () => ({ getDb: () => db }));
    const { requestCalls } = mockNetworkTransport({
      onRequest: () => ({
        statusCode: 200,
        headers: { "content-type": "application/json" },
        chunks: [
          Buffer.from(
            JSON.stringify({
              name: "Batch Coin",
              symbol: "BTCH",
              image: "https://cdn.example.com/batch.png",
            }),
          ),
        ],
      }),
    });

    const { POST } = await import("@/app/api/markets/ingest/webhook/route");

    // Raw transaction where PUMP_PROGRAM is in meta.loadedAddresses.readonly (index 2)
    const rawLoadedAddrTx = {
      blockTime: 1796400300,
      meta: {
        err: null,
        loadedAddresses: {
          writable: [],
          readonly: [PUMP_PROGRAM],
        },
        postTokenBalances: [{ mint: MINT_3, uiTokenAmount: { decimals: 6 } }],
      },
      transaction: {
        signatures: ["6rRawLoadedAddrSig11111111111111111111111111"],
        message: {
          accountKeys: [CREATOR_WALLET, MINT_3],
          instructions: [
            {
              programIdIndex: 2,
              accounts: [1, 0],
              data: PUMP_CREATE_DATA_BASE58,
            },
          ],
        },
      },
    };
    expect((await POST(makeSignedRequest([rawLoadedAddrTx]))).status).toBe(200);
    expect(assets).toHaveLength(1);
    expect(assets[0]?.address).toBe(MINT_3);

    // Oversized raw body (> 2 MB) rejected with 413
    const hugeBody = JSON.stringify({ pad: "x".repeat(2_100_000) });
    expect((await POST(makeSignedRequest(hugeBody))).status).toBe(413);

    // Batch > 100 items rejected with 400
    const tooManyEvents = Array.from({ length: 101 }, () =>
      buildHeliusSwapFixture(),
    );
    expect((await POST(makeSignedRequest(tooManyEvents))).status).toBe(400);

    // Batch of 12 Pump.fun creations: capped at 10 metadata fetches, all 12 still processed
    requestCalls.length = 0;
    const batch12 = Array.from({ length: 12 }, (_, idx) =>
      buildHeliusCreateFixture({
        signature: `7bBatchSig${String(idx).padStart(2, "0")}1111111111111111111111111111`,
        events: {
          data: {
            programId: PUMP_PROGRAM,
            mint: MINT_1,
            uri: `https://metadata.example.com/token-${idx}.json`,
          },
        },
      }),
    );
    const batchRes = await POST(makeSignedRequest(batch12));
    expect(batchRes.status).toBe(200);
    expect(((await batchRes.json()) as { processed: number }).processed).toBe(12);
    expect(requestCalls.length).toBe(10);
  });

  it("12. preserves webhook authentication (Bearer & HMAC) and normalized event compatibility", async () => {
    const { db, assets } = createInMemoryWebhookDb();
    vi.doMock("@/lib/db", () => ({ getDb: () => db }));
    mockNetworkTransport();

    const { POST } = await import("@/app/api/markets/ingest/webhook/route");

    expect(
      (await POST(makeSignedRequest([buildHeliusCreateFixture()], "none"))).status,
    ).toBe(401);
    expect(
      (await POST(makeSignedRequest([buildHeliusCreateFixture()], "hmac"))).status,
    ).toBe(200);
    expect(assets).toHaveLength(1);

    const normalizedEvent = {
      eventId: "ev-norm-compat-1",
      network: "solana",
      eventType: "token_created",
      txSignature: "9zNormCompatSig111111111111111111111111",
      programOrFactoryAddress: PUMP_PROGRAM,
      timestamp: 1796400200,
      token: {
        address: MINT_2,
        name: "Normalized Compat",
        symbol: "NCM",
        decimals: 6,
      },
    };
    expect(
      (await POST(makeSignedRequest(normalizedEvent, "bearer"))).status,
    ).toBe(200);
    expect(assets).toHaveLength(2);
  });

  it("13. ingests real Pump.fun global:create_v2 Enhanced payload (empty events.data, Borsh metadata, 16-account layout) and stays idempotent", async () => {
    const { db, assets, events } = createInMemoryWebhookDb();
    vi.doMock("@/lib/db", () => ({ getDb: () => db }));
    mockNetworkTransport({
      onRequest: () => ({
        statusCode: 200,
        headers: { "content-type": "application/json" },
        chunks: [
          Buffer.from(
            JSON.stringify({
              name: "Anthropic | Official Team",
              symbol: "Anthropic",
              image: "https://cdn.example.com/logo.png",
            }),
          ),
        ],
      }),
    });

    const { POST } = await import("@/app/api/markets/ingest/webhook/route");

    const createV2Data = bs58.encode(
      Buffer.concat([
        Buffer.from([0xd6, 0x90, 0x4c, 0xec, 0x5f, 0x8b, 0x31, 0xb4]),
        Buffer.from(
          "19000000416e7468726f706963207c204f6666696369616c205465616d09000000416e7468726f7069634300000068747470733a2f2f697066732e696f2f697066732f516d51555a52386d726139434646355977776579524a6739457068336a4a647037737a78655161746a7847346643",
          "hex",
        ),
      ]),
    );
    const createV2Mint = "71u2nzLdwfMeA3VFJxncexRKb5mk8q6oMQkCiuR3YZ8R";
    const createV2Sig =
      "4RSYd8dbaWzjMv99TzHqcqvb8G4tGsyLztWuxF2bUkpjiqRZni3AA1T8dcDcaCsemJneuXLAdDVm35mvan23tsa7";

    const realCreateV2Payload = [
      {
        signature: createV2Sig,
        type: "CREATE",
        source: "PUMP_FUN",
        timestamp: 1797240317,
        slot: 481000000,
        transactionError: null,
        tokenTransfers: [],
        accountData: [
          {
            account: "6CasgVMu63MGarGGFH6Av295SaDUDBmM2GHvwe2k3AE4",
            nativeBalanceChange: 767350,
            tokenBalanceChanges: [
              {
                mint: createV2Mint,
                rawTokenAmount: { tokenAmount: "1000000000000000", decimals: 6 },
              },
            ],
          },
        ],
        instructions: [
          {
            programId: PUMP_PROGRAM,
            data: createV2Data,
            accounts: [
              createV2Mint,
              "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM",
              "FTjnCQQKm6oVE2h8zsbfK6Ur1uAJBtt1TVMdZQmFwbvQ",
              "6CasgVMu63MGarGGFH6Av295SaDUDBmM2GHvwe2k3AE4",
              "4wTV1YmiEkRvAtNtsSGPtUrqRYQMe5SKy2uB4Jjaxnjf",
              "Cnb4fapAdwJ5bQtpLMbwfLTDTWHZpM5bdR3q16jBDxwZ",
              "11111111111111111111111111111111",
              "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
              "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
              "MAyhSmzXzV1pTf7LsNkrNwkWKTo4ougAJ1PPg47MD4e",
              "13ec7XdrjF3h3YcqBTFDSReRcUFwbCnJaAQspM4j6DDJ",
              "BwWK17cbHxwWBKZkUYvzxLcNQ1YVyaFezduWbtm2de6s",
              "FmtHekc6SAJi48QHuLUr8EaKu9UUvai3jSsXrpf82N7J",
              "DQYrhUxZKDUNKkYkhpPRtd3sDh2LTJJvvf2uCd3vXHUy",
              "Ce6TQqeHC9p8KetsN6JsjHK7UTZk7nasjjnr7XxXp9F1",
              PUMP_PROGRAM,
            ],
            innerInstructions: [],
          },
        ],
        events: {},
      },
    ];

    const res1 = await POST(makeSignedRequest(realCreateV2Payload, "bearer"));
    expect(res1.status).toBe(200);
    const json1 = (await res1.json()) as {
      processed: number;
      results: Array<{ accepted: boolean; duplicate: boolean; canonicalId: string }>;
    };
    expect(json1.processed).toBe(1);
    expect(json1.results[0]?.accepted).toBe(true);
    expect(json1.results[0]?.canonicalId).toBe(`spot:solana:${createV2Mint}`);
    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({
      address: createV2Mint,
      name: "Anthropic | Official Team",
      symbol: "Anthropic",
      decimals: 6,
      metadataUri:
        "https://ipfs.io/ipfs/QmQUZR8mra9CFF5YwweyRJg9Eph3jJdp7szxeQatjxG4fC",
      logoUrl: "https://cdn.example.com/logo.png",
      origin: "pumpfun",
      graduated: false,
    });
    expect(events.size).toBe(1);

    // Duplicate delivery is idempotent
    const res2 = await POST(makeSignedRequest(realCreateV2Payload, "bearer"));
    expect(res2.status).toBe(200);
    const json2 = (await res2.json()) as {
      results: Array<{ accepted: boolean; duplicate: boolean }>;
    };
    expect(json2.results[0]?.accepted).toBe(false);
    expect(json2.results[0]?.duplicate).toBe(true);
    expect(assets).toHaveLength(1);
    expect(events.size).toBe(1);
  });

  it("14. ingests Pump.fun global:create_v2 Raw payload with loadedAddresses and decodes Borsh metadata", async () => {
    const { adaptWebhookPayloadItem } = await import(
      "@/lib/services/helius-webhook-adapter"
    );

    const encodeStr = (s: string) => {
      const b = Buffer.from(s, "utf8");
      const len = Buffer.alloc(4);
      len.writeUInt32LE(b.length, 0);
      return Buffer.concat([len, b]);
    };
    const createV2Data = bs58.encode(
      Buffer.concat([
        Buffer.from([0xd6, 0x90, 0x4c, 0xec, 0x5f, 0x8b, 0x31, 0xb4]),
        encodeStr("V2 Token"),
        encodeStr("V2T"),
        encodeStr("https://cdn.example.com/v2.json"),
      ]),
    );

    const res = await adaptWebhookPayloadItem({
      blockTime: 1797240400,
      slot: 481000001,
      meta: {
        err: null,
        loadedAddresses: {
          writable: [MINT_2, "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM"],
          readonly: [PUMP_PROGRAM],
        },
        postTokenBalances: [
          {
            mint: MINT_2,
            uiTokenAmount: { decimals: 6 },
          },
        ],
      },
      transaction: {
        signatures: ["8zRawV2Sig11111111111111111111111111111"],
        message: {
          accountKeys: ["Cnb4fapAdwJ5bQtpLMbwfLTDTWHZpM5bdR3q16jBDxwZ"],
          instructions: [
            {
              programIdIndex: 3, // loadedAddresses.readonly[0] -> PUMP_PROGRAM
              accounts: [1, 2, 0],
              data: createV2Data,
            },
          ],
        },
      },
    });

    expect(res.kind).toBe("normalized");
    if (res.kind === "normalized") {
      expect(res.sourceFormat).toBe("helius_raw");
      expect(res.event.token.address).toBe(MINT_2);
      expect(res.event.token.name).toBe("V2 Token");
      expect(res.event.token.symbol).toBe("V2T");
      expect(res.event.token.metadataUri).toBe("https://cdn.example.com/v2.json");
    }
  });

  it("15. rejects malformed create_v2 layouts (<3 accounts without mint evidence) and failed create_v2 transactions", async () => {
    const { adaptWebhookPayloadItem } = await import(
      "@/lib/services/helius-webhook-adapter"
    );

    const createV2DiscOnly = bs58.encode(
      Buffer.from([0xd6, 0x90, 0x4c, 0xec, 0x5f, 0x8b, 0x31, 0xb4]),
    );

    // Malformed: only 1 account in instruction and no tokenTransfers/accountData
    const malformed = await adaptWebhookPayloadItem({
      signature: "7zMalformedV2Sig111111111111111111111111",
      type: "CREATE",
      source: "PUMP_FUN",
      timestamp: 1797240500,
      transactionError: null,
      instructions: [
        {
          programId: PUMP_PROGRAM,
          data: createV2DiscOnly,
          accounts: [MINT_1],
        },
      ],
    });
    expect(malformed.kind).toBe("invalid");

    // Failed on-chain transaction
    const failed = await adaptWebhookPayloadItem({
      signature: "7zFailedV2Sig111111111111111111111111111",
      type: "CREATE",
      source: "PUMP_FUN",
      timestamp: 1797240500,
      transactionError: { InstructionError: [0, { Custom: 1 }] },
      instructions: [
        {
          programId: PUMP_PROGRAM,
          data: createV2DiscOnly,
          accounts: [MINT_1, "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM", "FTjnCQQKm6oVE2h8zsbfK6Ur1uAJBtt1TVMdZQmFwbvQ"],
        },
      ],
    });
    expect(failed.kind).toBe("ignored");
  });

  it("16. extracts create_v2 mint from ix.accounts[0] when events.data, tokenTransfers, and accountData are empty, including innerInstruction and UNKNOWN type/source", async () => {
    const { adaptWebhookPayloadItem } = await import(
      "@/lib/services/helius-webhook-adapter"
    );

    const encodeStr = (s: string) => {
      const b = Buffer.from(s, "utf8");
      const len = Buffer.alloc(4);
      len.writeUInt32LE(b.length, 0);
      return Buffer.concat([len, b]);
    };
    const createV2Data = bs58.encode(
      Buffer.concat([
        Buffer.from([0xd6, 0x90, 0x4c, 0xec, 0x5f, 0x8b, 0x31, 0xb4]),
        encodeStr("Inner V2"),
        encodeStr("IV2"),
        encodeStr("https://cdn.example.com/inner-v2.json"),
      ]),
    );

    // Top-level create_v2 with empty events/tokenTransfers/accountData and UNKNOWN type/source
    const topLevelRes = await adaptWebhookPayloadItem(
      {
        signature: "9zUnknownTopV2Sig111111111111111111111111",
        type: "UNKNOWN",
        source: "UNKNOWN",
        timestamp: 1797240600,
        transactionError: null,
        tokenTransfers: [],
        accountData: [],
        instructions: [
          {
            programId: PUMP_PROGRAM,
            data: createV2Data,
            accounts: [
              MINT_1,
              "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM",
              BONDING_CURVE_1,
            ],
            innerInstructions: [],
          },
        ],
        events: {},
      },
      { skipMetadataFetch: true },
    );

    expect(topLevelRes.kind).toBe("normalized");
    if (topLevelRes.kind === "normalized") {
      expect(topLevelRes.event.token.address).toBe(MINT_1);
      expect(topLevelRes.event.token.name).toBe("Inner V2");
      expect(topLevelRes.event.token.symbol).toBe("IV2");
      expect(topLevelRes.event.token.metadataUri).toBe(
        "https://cdn.example.com/inner-v2.json",
      );
    }

    // Inner-instruction create_v2 (CPI) with UNKNOWN type/source and no other mint evidence
    const innerRes = await adaptWebhookPayloadItem(
      {
        signature: "9zUnknownInnerV2Sig1111111111111111111111",
        type: "UNKNOWN",
        source: "UNKNOWN",
        timestamp: 1797240601,
        transactionError: null,
        tokenTransfers: [],
        accountData: [],
        instructions: [
          {
            programId: "11111111111111111111111111111111",
            data: "",
            accounts: [],
            innerInstructions: [
              {
                programId: PUMP_PROGRAM,
                data: createV2Data,
                accounts: [
                  MINT_2,
                  "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM",
                  BONDING_CURVE_1,
                ],
              },
            ],
          },
        ],
        events: {},
      },
      { skipMetadataFetch: true },
    );

    expect(innerRes.kind).toBe("normalized");
    if (innerRes.kind === "normalized") {
      expect(innerRes.event.token.address).toBe(MINT_2);
      expect(innerRes.event.token.name).toBe("Inner V2");
      expect(innerRes.event.token.symbol).toBe("IV2");
    }
  });

  it("17. handles Borsh edge cases (truncated prefix, length > 1024, out-of-bounds length, invalid UTF-8, malformed base58) without blocking off-chain enrichment", async () => {
    mockNetworkTransport({
      onRequest: () => ({
        statusCode: 200,
        headers: { "content-type": "application/json" },
        chunks: [
          Buffer.from(
            JSON.stringify({
              name: "Recovered Offchain Name",
              symbol: "REC",
              image: "https://cdn.example.com/recovered.png",
            }),
          ),
        ],
      }),
    });

    const { adaptWebhookPayloadItem } = await import(
      "@/lib/services/helius-webhook-adapter"
    );

    const disc = Buffer.from([0xd6, 0x90, 0x4c, 0xec, 0x5f, 0x8b, 0x31, 0xb4]);
    const encodeStr = (b: Buffer) => {
      const len = Buffer.alloc(4);
      len.writeUInt32LE(b.length, 0);
      return Buffer.concat([len, b]);
    };
    const makeLen = (n: number) => {
      const b = Buffer.alloc(4);
      b.writeUInt32LE(n, 0);
      return b;
    };

    const makeRawCreateV2 = (dataBase58: string, sigSuffix: string) => ({
      blockTime: 1797240700,
      slot: 481000010,
      meta: {
        err: null,
        postTokenBalances: [{ mint: MINT_1, uiTokenAmount: { decimals: 6 } }],
      },
      transaction: {
        signatures: [`8zBorshEdgeSig${sigSuffix}11111111111111111111`],
        message: {
          accountKeys: [
            MINT_1,
            "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM",
            BONDING_CURVE_1,
            PUMP_PROGRAM,
          ],
          instructions: [
            {
              programIdIndex: 3,
              accounts: [0, 1, 2],
              data: dataBase58,
            },
          ],
        },
      },
    });

    // 1) Truncated Borsh length prefix (only 2 bytes after discriminator)
    const truncatedPrefix = bs58.encode(
      Buffer.concat([disc, Buffer.from([0x05, 0x00])]),
    );
    const r1 = await adaptWebhookPayloadItem(makeRawCreateV2(truncatedPrefix, "1"));
    expect(r1.kind).toBe("normalized");
    if (r1.kind === "normalized") {
      expect(r1.event.token.name).toBe("Unknown Token");
      expect(r1.event.token.symbol).toBe("UNKNOWN");
      expect(r1.event.token.metadataUri).toBeNull();
    }

    // 2) Borsh string length > 1024
    const lenTooLarge = bs58.encode(
      Buffer.concat([disc, makeLen(1025), Buffer.alloc(1025, 0x41)]),
    );
    const r2 = await adaptWebhookPayloadItem(makeRawCreateV2(lenTooLarge, "2"));
    expect(r2.kind).toBe("normalized");
    if (r2.kind === "normalized") {
      expect(r2.event.token.name).toBe("Unknown Token");
      expect(r2.event.token.symbol).toBe("UNKNOWN");
    }

    // 3) Borsh string extending beyond available instruction data
    const outOfBounds = bs58.encode(
      Buffer.concat([disc, makeLen(50), Buffer.from("short")]),
    );
    const r3 = await adaptWebhookPayloadItem(makeRawCreateV2(outOfBounds, "3"));
    expect(r3.kind).toBe("normalized");
    if (r3.kind === "normalized") {
      expect(r3.event.token.name).toBe("Unknown Token");
      expect(r3.event.token.symbol).toBe("UNKNOWN");
    }

    // 4) Invalid UTF-8 in Raw mode -> rejected (no U+FFFD), falls back to Unknown Token
    const invalidUtf8Only = bs58.encode(
      Buffer.concat([
        disc,
        encodeStr(Buffer.from([0xff, 0xfe, 0x80])),
        encodeStr(Buffer.from([0xc3, 0x28])),
        encodeStr(Buffer.from([0xe0, 0xa0, 0x20])),
      ]),
    );
    const r4 = await adaptWebhookPayloadItem(makeRawCreateV2(invalidUtf8Only, "4"));
    expect(r4.kind).toBe("normalized");
    if (r4.kind === "normalized") {
      expect(r4.event.token.name).toBe("Unknown Token");
      expect(r4.event.token.symbol).toBe("UNKNOWN");
      expect(r4.event.token.metadataUri).toBeNull();
    }

    // 5) Invalid UTF-8 in name/symbol with valid URI in Enhanced mode -> off-chain enrichment still succeeds
    const invalidNameValidUri = bs58.encode(
      Buffer.concat([
        disc,
        encodeStr(Buffer.from([0xff, 0xfe, 0x80])),
        encodeStr(Buffer.from([0xc3, 0x28])),
        encodeStr(Buffer.from("https://cdn.example.com/meta.json", "utf8")),
      ]),
    );
    const r5 = await adaptWebhookPayloadItem({
      signature: "8zInvalidUtf8EnhancedSig11111111111111111",
      type: "CREATE",
      source: "PUMP_FUN",
      timestamp: 1797240705,
      transactionError: null,
      instructions: [
        {
          programId: PUMP_PROGRAM,
          data: invalidNameValidUri,
          accounts: [
            MINT_1,
            "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM",
            BONDING_CURVE_1,
          ],
        },
      ],
      events: {},
    });
    expect(r5.kind).toBe("normalized");
    if (r5.kind === "normalized") {
      expect(r5.event.token.name).toBe("Recovered Offchain Name");
      expect(r5.event.token.symbol).toBe("REC");
      expect(r5.event.token.logoUrl).toBe("https://cdn.example.com/recovered.png");
    }

    // 6) Malformed base58 instruction data -> safely ignored without throwing
    const r6 = await adaptWebhookPayloadItem({
      signature: "8zMalformedBase58Sig111111111111111111111",
      type: "SWAP",
      source: "PUMP_FUN",
      timestamp: 1797240706,
      transactionError: null,
      instructions: [
        {
          programId: PUMP_PROGRAM,
          data: "0OIl_invalid_base58!!!",
          accounts: [
            MINT_1,
            "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM",
            BONDING_CURVE_1,
          ],
        },
      ],
      events: {},
    });
    expect(r6.kind).toBe("ignored");
  });

  it("18. rejects Raw failed transactions and Raw create_v2 layouts with <3 accounts and no postTokenBalances", async () => {
    const { adaptWebhookPayloadItem } = await import(
      "@/lib/services/helius-webhook-adapter"
    );

    const createV2DiscOnly = bs58.encode(
      Buffer.from([0xd6, 0x90, 0x4c, 0xec, 0x5f, 0x8b, 0x31, 0xb4]),
    );

    // Raw failed transaction
    const rawFailed = await adaptWebhookPayloadItem({
      blockTime: 1797240800,
      slot: 481000020,
      meta: {
        err: { InstructionError: [0, { Custom: 1 }] },
        postTokenBalances: [{ mint: MINT_1, uiTokenAmount: { decimals: 6 } }],
      },
      transaction: {
        signatures: ["8zRawFailedV2Sig111111111111111111111111"],
        message: {
          accountKeys: [
            MINT_1,
            "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM",
            BONDING_CURVE_1,
            PUMP_PROGRAM,
          ],
          instructions: [
            {
              programIdIndex: 3,
              accounts: [0, 1, 2],
              data: createV2DiscOnly,
            },
          ],
        },
      },
    });
    expect(rawFailed.kind).toBe("ignored");

    // Raw create_v2 with < 3 accounts and no postTokenBalances
    const rawMalformed = await adaptWebhookPayloadItem({
      blockTime: 1797240801,
      slot: 481000021,
      meta: {
        err: null,
        postTokenBalances: [],
      },
      transaction: {
        signatures: ["8zRawMalformedV2Sig111111111111111111111"],
        message: {
          accountKeys: [MINT_1, PUMP_PROGRAM],
          instructions: [
            {
              programIdIndex: 1,
              accounts: [0],
              data: createV2DiscOnly,
            },
          ],
        },
      },
    });
    expect(rawMalformed.kind).toBe("invalid");
  });
});
