import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bs58 from "bs58";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkSafeEnvironment,
  computeSha256Hex,
  evaluateFeeAttribution,
  KNOWN_PROGRAM_IDS,
  MAX_SUPPORTED_TRANSACTION_VERSION,
  parseCliArgs,
  retrieveSolanaEvidence,
  SOLANA_MAINNET_GENESIS_HASH,
  summarizeSolanaTransaction,
  validateMainnetRpcEndpoint,
  verifyOfflineRawEvidence,
  WSOL_MINT,
  type RawEvidenceRecord,
  type RpcGetTransactionResult,
} from "../../../../scripts/solana-evidence";

const VALID_SIG_1 = bs58.encode(new Uint8Array(64).fill(7));
const VALID_SIG_2 = bs58.encode(new Uint8Array(64).fill(9));

const TRADER_WALLET = "11111111111111111111111111111112";
const USER_WSOL_ATA = "WSATA11111111111111111111111111111111111111";
const FEE_WSOL_ATA = "FeeAta1111111111111111111111111111111111111";
const JUP_PROGRAM = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const SPL_TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const SYSTEM_PROG = "11111111111111111111111111111111";
const LUT_ADDR = "Lut1111111111111111111111111111111111111111";
const LUT_WRITABLE_KEY = "LutW111111111111111111111111111111111111111";
const LUT_READONLY_KEY = "LutR111111111111111111111111111111111111111";
const TOKEN_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

function encodeSplTransfer(amount: bigint): string {
  const buf = new Uint8Array(9);
  buf[0] = 3;
  new DataView(buf.buffer).setBigUint64(1, amount, true);
  return bs58.encode(buf);
}

function encodeJupiterSwap(): string {
  return bs58.encode(new Uint8Array([0xe5, 0x17, 0xcb, 0x97, 0x7a, 0xe3, 0xad, 0x2a, 1, 2]));
}

function makeVersionedFixture(): RpcGetTransactionResult {
  return {
    slot: 310_000_123,
    blockTime: 1_765_000_000,
    version: 0,
    transaction: {
      signatures: [VALID_SIG_1],
      message: {
        header: {
          numRequiredSignatures: 1,
          numReadonlySignedAccounts: 0,
          numReadonlyUnsignedAccounts: 2,
        },
        accountKeys: [
          TRADER_WALLET,
          USER_WSOL_ATA,
          FEE_WSOL_ATA,
          JUP_PROGRAM,
          SPL_TOKEN,
          SYSTEM_PROG,
        ],
        addressTableLookups: [
          {
            accountKey: LUT_ADDR,
            writableIndexes: [0],
            readonlyIndexes: [1],
          },
        ],
        instructions: [
          {
            programIdIndex: 3, // JUP_PROGRAM
            accounts: [0, 1, 2, 6, 7], // references static + LUT keys
            data: encodeJupiterSwap(),
          },
        ],
      },
    },
    meta: {
      err: null,
      fee: 5000,
      preBalances: [2_000_000_000, 2_039_280, 2_039_280, 1, 1, 1, 0, 0],
      postBalances: [999_995_000, 2_039_280, 2_039_280, 1, 1, 1, 0, 0],
      preTokenBalances: [
        {
          accountIndex: 1,
          mint: WSOL_MINT,
          owner: TRADER_WALLET,
          uiTokenAmount: { amount: "1000000000", decimals: 9 },
        },
        {
          accountIndex: 2,
          mint: WSOL_MINT,
          owner: LUT_READONLY_KEY,
          uiTokenAmount: { amount: "5000000", decimals: 9 },
        },
      ],
      postTokenBalances: [
        {
          accountIndex: 1,
          mint: WSOL_MINT,
          owner: TRADER_WALLET,
          uiTokenAmount: { amount: "0", decimals: 9 },
        },
        {
          accountIndex: 2,
          mint: WSOL_MINT,
          owner: LUT_READONLY_KEY,
          uiTokenAmount: { amount: "15000000", decimals: 9 },
        },
        {
          accountIndex: 6,
          mint: TOKEN_MINT,
          owner: TRADER_WALLET,
          uiTokenAmount: { amount: "5000000", decimals: 6 },
        },
      ],
      loadedAddresses: {
        writable: [LUT_WRITABLE_KEY],
        readonly: [LUT_READONLY_KEY],
      },
      innerInstructions: [
        {
          index: 0,
          instructions: [
            {
              programIdIndex: 4, // SPL_TOKEN
              accounts: [1, 2, 0],
              data: encodeSplTransfer(BigInt(10_000_000)),
              stackHeight: 2,
            },
            {
              programIdIndex: 4, // SPL_TOKEN SyncNative
              accounts: [1],
              data: bs58.encode(new Uint8Array([17])),
              stackHeight: 3,
            },
          ],
        },
      ],
    },
  };
}

function makeMockRpcFetch(params: {
  genesisHash?: string;
  txResult?: RpcGetTransactionResult | null;
}): typeof fetch {
  return vi.fn(async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      method?: string;
    };
    if (body.method === "getGenesisHash") {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: params.genesisHash ?? SOLANA_MAINNET_GENESIS_HASH,
        }),
        { status: 200 },
      );
    }
    if (body.method === "getTransaction") {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: params.txResult === undefined ? makeVersionedFixture() : params.txResult,
        }),
        { status: 200 },
      );
    }
    throw new Error(`Unexpected RPC method: ${body.method}`);
  }) as unknown as typeof fetch;
}

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hafnir-tier0-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("Phase 3.1 Task B: Tier 0 Read-Only Solana Evidence Script (Fixture Tests)", () => {
  it("retrieves valid mainnet versioned transaction, preserves LUT & stackHeight, classifies buy/sell, and verifies SHA-256", async () => {
    const outDir = makeTempDir();
    const fetchMock = makeMockRpcFetch({});

    const buyRes = await retrieveSolanaEvidence({
      signature: VALID_SIG_1,
      side: "buy",
      rpcUrl: "https://api.mainnet-beta.solana.com",
      outDir,
      fetchImpl: fetchMock,
      env: {},
      now: new Date("2026-12-07T05:00:00.000Z"),
    });

    expect(buyRes.ok).toBe(true);
    if (!buyRes.ok) return;

    expect(buyRes.rawPath).toContain(`${path.sep}buy${path.sep}`);
    expect(fs.existsSync(buyRes.rawPath)).toBe(true);
    expect(fs.existsSync(buyRes.sha256Path)).toBe(true);
    expect(fs.existsSync(buyRes.summaryPath)).toBe(true);

    // SHA-256 integrity matches raw file bytes
    const rawFileContent = fs.readFileSync(buyRes.rawPath, "utf8");
    expect(computeSha256Hex(rawFileContent)).toBe(buyRes.rawSha256);

    // Versioned & LUT metadata preserved
    expect(buyRes.summary.version).toBe(0);
    expect(buyRes.summary.side).toBe("buy");
    expect(buyRes.summary.slot).toBe(310_000_123);
    expect(buyRes.summary.accountKeys.staticCount).toBe(6);
    expect(buyRes.summary.accountKeys.loadedWritableCount).toBe(1);
    expect(buyRes.summary.accountKeys.loadedReadonlyCount).toBe(1);
    expect(buyRes.summary.accountKeys.addressTableLookups).toHaveLength(1);

    // Inner instructions & stackHeight preserved
    const topIx = buyRes.summary.instructions[0]!;
    expect(topIx.programLabel).toBe(KNOWN_PROGRAM_IDS[JUP_PROGRAM]);
    expect(topIx.innerInstructions).toHaveLength(2);
    expect(topIx.innerInstructions[0]?.stackHeight).toBe(2);
    expect(topIx.innerInstructions[0]?.decoded?.kind).toBe("spl_transfer");
    expect(topIx.innerInstructions[1]?.stackHeight).toBe(3);
    expect(topIx.innerInstructions[1]?.decoded?.kind).toBe("spl_sync_native");

    // Balance & WSOL activity
    expect(buyRes.summary.balanceChanges.wsolActivity.syncNativeCount).toBe(1);
    expect(
      buyRes.summary.balanceChanges.observedTransferCandidates[0],
    ).toMatchObject({
      source: USER_WSOL_ATA,
      destination: FEE_WSOL_ATA,
      amount: "10000000",
      asset: "SPL",
      stackHeight: 2,
    });

    // Separate sell record
    const sellRes = await retrieveSolanaEvidence({
      signature: VALID_SIG_2,
      side: "sell",
      rpcUrl: "https://solana-rpc.publicnode.com",
      outDir,
      fetchImpl: fetchMock,
      env: {},
    });
    expect(sellRes.ok).toBe(true);
    if (!sellRes.ok) return;
    expect(sellRes.rawPath).toContain(`${path.sep}sell${path.sep}`);
    expect(sellRes.summary.side).toBe("sell");

    // Re-running on same raw file creates a derived summary without overwriting raw evidence
    const reprocessRes = await retrieveSolanaEvidence({
      signature: VALID_SIG_1,
      side: "buy",
      rpcUrl: "https://api.mainnet-beta.solana.com",
      outDir,
      fetchImpl: fetchMock,
      env: {},
      now: new Date("2026-12-07T05:05:00.000Z"),
    });
    expect(reprocessRes.ok).toBe(true);
    if (!reprocessRes.ok) return;
    expect(reprocessRes.summaryPath).not.toBe(buyRes.summaryPath);
    expect(fs.readFileSync(buyRes.rawPath, "utf8")).toBe(rawFileContent);
  });

  it("rejects devnet, testnet, localhost, credentials, query-param API keys, and non-mainnet genesis hashes", async () => {
    expect(validateMainnetRpcEndpoint(undefined).ok).toBe(false);
    expect(validateMainnetRpcEndpoint("https://api.devnet.solana.com").ok).toBe(false);
    expect(validateMainnetRpcEndpoint("https://api.testnet.solana.com").ok).toBe(false);
    expect(validateMainnetRpcEndpoint("http://localhost:8899").ok).toBe(false);
    expect(validateMainnetRpcEndpoint("http://api.mainnet-beta.solana.com").ok).toBe(false);
    expect(validateMainnetRpcEndpoint("https://user:pass@api.mainnet-beta.solana.com").ok).toBe(false);
    expect(validateMainnetRpcEndpoint("https://api.mainnet-beta.solana.com/?api-key=secret").ok).toBe(false);
    expect(validateMainnetRpcEndpoint("https://unknown-rpc.example.com").ok).toBe(false);

    const outDir = makeTempDir();
    const devnetGenesisFetch = makeMockRpcFetch({
      genesisHash: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
    });

    const res = await retrieveSolanaEvidence({
      signature: VALID_SIG_1,
      side: "buy",
      rpcUrl: "https://api.mainnet-beta.solana.com",
      outDir,
      fetchImpl: devnetGenesisFetch,
      env: {},
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toContain("genesis hash");
    }
  });

  it("handles missing transactions and incomplete metadata explicitly with warnings", async () => {
    const outDir = makeTempDir();
    const nullTxFetch = makeMockRpcFetch({ txResult: null });
    const missingRes = await retrieveSolanaEvidence({
      signature: VALID_SIG_1,
      side: "buy",
      rpcUrl: "https://api.mainnet-beta.solana.com",
      outDir,
      fetchImpl: nullTxFetch,
      env: {},
    });
    expect(missingRes.ok).toBe(false);

    const incompleteRaw: RawEvidenceRecord = {
      schemaVersion: "tier0-solana-evidence/1.0",
      verifierVersion: "1.0.0",
      retrievedAt: "2026-12-07T05:00:00.000Z",
      rpcEndpoint: "https://api.mainnet-beta.solana.com",
      cluster: "mainnet-beta",
      genesisHash: SOLANA_MAINNET_GENESIS_HASH,
      signature: VALID_SIG_1,
      side: "unknown",
      commitment: "confirmed",
      slot: 100,
      rawRpcResponse: {
        slot: 100,
        blockTime: null,
        version: 0,
        transaction: {
          message: {
            accountKeys: [TRADER_WALLET, JUP_PROGRAM],
            addressTableLookups: [
              { accountKey: LUT_ADDR, writableIndexes: [0], readonlyIndexes: [] },
            ],
            instructions: [
              {
                programIdIndex: 1,
                accounts: [0],
                data: encodeJupiterSwap(),
              },
            ],
          },
        },
        meta: null,
      },
    };

    const summary = summarizeSolanaTransaction({
      rawRecord: incompleteRaw,
      rawSha256: "abc",
    });

    expect(summary.status).toBe("unknown");
    expect(summary.networkFeeLamports).toBeNull();
    expect(summary.blockTimeIso).toBeNull();
    expect(summary.warnings.some((w) => w.includes("Missing transaction.meta"))).toBe(true);
    expect(summary.warnings.some((w) => w.includes("Missing blockTime"))).toBe(true);
    expect(summary.warnings.some((w) => w.includes("addressTableLookups"))).toBe(true);
  });

  it("refuses to start when production environment variables or signing secrets are detected", () => {
    expect(checkSafeEnvironment({ NODE_ENV: "production" }).ok).toBe(false);
    expect(checkSafeEnvironment({ VERCEL_ENV: "production" }).ok).toBe(false);
    expect(checkSafeEnvironment({ SOLANA_TRADING_ENABLED: "true" }).ok).toBe(false);
    expect(checkSafeEnvironment({ DATABASE_URL: "postgres://..." }).ok).toBe(false);
    expect(checkSafeEnvironment({ BETTER_AUTH_SECRET: "secret" }).ok).toBe(false);
    expect(checkSafeEnvironment({ SOLANA_PRIVATE_KEY: "secret" }).ok).toBe(false);
    expect(checkSafeEnvironment({ MNEMONIC: "word1 word2" }).ok).toBe(false);
    expect(checkSafeEnvironment({ NODE_ENV: "development" }).ok).toBe(true);
  });

  it("static safeguard: script contains no transaction submission, signing, wallet generation, or DB paths", () => {
    const scriptContent = fs.readFileSync(
      path.join(process.cwd(), "scripts", "solana-evidence.ts"),
      "utf8",
    );

    const forbiddenSymbols = [
      "sendTransaction",
      "sendRawTransaction",
      "signTransaction",
      "signAllTransactions",
      "Keypair",
      "VersionedTransaction",
      "SystemProgram.transfer",
      "getDb",
      "dotenv",
      ".env.local",
    ];

    for (const sym of forbiddenSymbols) {
      expect(
        scriptContent.includes(sym),
        `scripts/solana-evidence.ts must not contain '${sym}'`,
      ).toBe(false);
    }
  });

  it("enforces redirect: 'error' on RPC requests and rejects 3xx or redirected responses without following", async () => {
    const outDir = makeTempDir();

    // 1. Verify fetch is invoked with redirect: "error"
    const fetchWithRedirectCheck = vi.fn(async (_url, init) => {
      expect(init?.redirect).toBe("error");
      return new Response(null, {
        status: 302,
        headers: { Location: "https://unapproved.example.com/rpc" },
      });
    }) as unknown as typeof fetch;

    const redirect302Res = await retrieveSolanaEvidence({
      signature: VALID_SIG_1,
      side: "buy",
      rpcUrl: "https://api.mainnet-beta.solana.com",
      outDir,
      fetchImpl: fetchWithRedirectCheck,
      env: {},
    });

    expect(redirect302Res.ok).toBe(false);
    if (!redirect302Res.ok) {
      expect(redirect302Res.reason).toContain("redirect rejected");
    }
    expect(fetchWithRedirectCheck).toHaveBeenCalledTimes(1);
    expect(fs.readdirSync(outDir)).toHaveLength(0);

    // 2. Verify redirected: true responses are also rejected
    const redirectedFlagFetch = vi.fn(async (_url, init) => {
      expect(init?.redirect).toBe("error");
      const resp = new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: SOLANA_MAINNET_GENESIS_HASH,
        }),
        { status: 200 },
      );
      Object.defineProperty(resp, "redirected", { value: true });
      return resp;
    }) as unknown as typeof fetch;

    const redirectedFlagRes = await retrieveSolanaEvidence({
      signature: VALID_SIG_1,
      side: "buy",
      rpcUrl: "https://api.mainnet-beta.solana.com",
      outDir,
      fetchImpl: redirectedFlagFetch,
      env: {},
    });

    expect(redirectedFlagRes.ok).toBe(false);
    if (!redirectedFlagRes.ok) {
      expect(redirectedFlagRes.reason).toContain("redirect rejected");
    }
    expect(redirectedFlagFetch).toHaveBeenCalledTimes(1);
    expect(fs.readdirSync(outDir)).toHaveLength(0);
  });

  it("supports version 1 transactions with maxSupportedTransactionVersion: 1 and rejects unsupported versions or malformed structures", async () => {
    const outDir = makeTempDir();
    const v1Fixture: RpcGetTransactionResult = {
      ...makeVersionedFixture(),
      version: 1,
      slot: 310_000_999,
    };

    const capturedParams: unknown[] = [];
    const v1Fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        method?: string;
        params?: unknown[];
      };
      if (body.method === "getGenesisHash") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: SOLANA_MAINNET_GENESIS_HASH,
          }),
          { status: 200 },
        );
      }
      if (body.method === "getTransaction") {
        capturedParams.push(body.params);
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 1, result: v1Fixture }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected method: ${body.method}`);
    }) as unknown as typeof fetch;

    const v1Res = await retrieveSolanaEvidence({
      signature: VALID_SIG_2,
      side: "sell",
      rpcUrl: "https://api.mainnet-beta.solana.com",
      outDir,
      fetchImpl: v1Fetch,
      env: {},
    });

    expect(MAX_SUPPORTED_TRANSACTION_VERSION).toBe(1);
    expect(capturedParams[0]).toEqual([
      VALID_SIG_2,
      {
        encoding: "json",
        commitment: "confirmed",
        maxSupportedTransactionVersion: 1,
      },
    ]);
    expect(v1Res.ok).toBe(true);
    if (!v1Res.ok) return;
    expect(v1Res.summary.version).toBe(1);
    expect(v1Res.summary.side).toBe("sell");
    expect(v1Res.summary.slot).toBe(310_000_999);
    expect(v1Res.summary.instructions[0]?.innerInstructions).toHaveLength(2);
    expect(v1Res.summary.accountKeys.resolved).toHaveLength(8);

    // Unsupported version (e.g. version: 2) fails explicitly
    const v2Fetch = makeMockRpcFetch({
      txResult: {
        ...makeVersionedFixture(),
        version: 2,
      },
    });
    const v2Res = await retrieveSolanaEvidence({
      signature: VALID_SIG_1,
      side: "sell",
      rpcUrl: "https://api.mainnet-beta.solana.com",
      outDir,
      fetchImpl: v2Fetch,
      env: {},
    });
    expect(v2Res.ok).toBe(false);
    if (!v2Res.ok) {
      expect(v2Res.reason).toContain("Unsupported Solana transaction version '2'");
    }

    // Unsupported non-JSON / missing message structure fails explicitly
    const malformedFetch = makeMockRpcFetch({
      txResult: {
        slot: 123,
        version: 1,
        transaction: {},
      },
    });
    const malformedRes = await retrieveSolanaEvidence({
      signature: VALID_SIG_1,
      side: "sell",
      rpcUrl: "https://api.mainnet-beta.solana.com",
      outDir,
      fetchImpl: malformedFetch,
      env: {},
    });
    expect(malformedRes.ok).toBe(false);
    if (!malformedRes.ok) {
      expect(malformedRes.reason).toContain("Unsupported or incomplete RPC transaction structure");
    }
  });

  it("preserves v1 transactionConfig (numeric, explicit null, absent) and compute/cost metadata without applying v1 assumptions to v0", async () => {
    const outDir = makeTempDir();
    const baseV1 = makeVersionedFixture();
    baseV1.version = 1;
    baseV1.meta = {
      ...baseV1.meta,
      computeUnitsConsumed: 237672,
      costUnits: 12000,
    };
    baseV1.transaction = {
      ...baseV1.transaction,
      message: {
        ...baseV1.transaction!.message,
        transactionConfig: {
          computeUnitLimit: 285207,
          priorityFee: 2853,
          heapSize: null,
          loadedAccountsDataSizeLimit: 67108864,
        },
      },
    };

    const res = await retrieveSolanaEvidence({
      signature: VALID_SIG_2,
      side: "sell",
      rpcUrl: "https://api.mainnet-beta.solana.com",
      outDir,
      fetchImpl: makeMockRpcFetch({ txResult: baseV1 }),
      env: {},
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const serialized = JSON.parse(
      fs.readFileSync(res.summaryPath, "utf8"),
    ) as Record<string, unknown>;

    expect(serialized.computeUnitsConsumed).toBe(237672);
    expect(serialized.costUnits).toBe(12000);
    expect(serialized.transactionConfig).toEqual({
      computeUnitLimit: 285207,
      priorityFee: 2853,
      priorityFeeUnit: "lamports",
      heapSize: null,
      loadedAccountsDataSizeLimit: 67108864,
    });

    // Absent field vs explicit null distinction on v1
    const partialCfgRaw: RawEvidenceRecord = {
      schemaVersion: "tier0-solana-evidence/1.0",
      verifierVersion: "1.0.0",
      retrievedAt: "2026-12-07T06:00:00.000Z",
      rpcEndpoint: "https://api.mainnet-beta.solana.com",
      cluster: "mainnet-beta",
      genesisHash: SOLANA_MAINNET_GENESIS_HASH,
      signature: VALID_SIG_2,
      side: "sell",
      commitment: "confirmed",
      slot: 310_000_999,
      rawRpcResponse: {
        ...makeVersionedFixture(),
        version: 1,
        transaction: {
          ...makeVersionedFixture().transaction,
          message: {
            ...makeVersionedFixture().transaction!.message,
            transactionConfig: {
              priorityFee: 0,
              heapSize: null,
              // computeUnitLimit and loadedAccountsDataSizeLimit intentionally absent
            },
          },
        },
      },
    };

    const partialSummary = JSON.parse(
      JSON.stringify(
        summarizeSolanaTransaction({
          rawRecord: partialCfgRaw,
          rawSha256: "abc",
        }),
      ),
    ) as {
      transactionConfig: Record<string, unknown>;
      computeUnitsConsumed?: unknown;
      costUnits?: unknown;
    };

    expect(partialSummary.transactionConfig.priorityFee).toBe(0);
    expect(partialSummary.transactionConfig.heapSize).toBeNull();
    expect("heapSize" in partialSummary.transactionConfig).toBe(true);
    expect("computeUnitLimit" in partialSummary.transactionConfig).toBe(false);
    expect(
      "loadedAccountsDataSizeLimit" in partialSummary.transactionConfig,
    ).toBe(false);
    expect("computeUnitsConsumed" in partialSummary).toBe(false);
    expect("costUnits" in partialSummary).toBe(false);

    // Missing transactionConfig on v1 emits warning
    const missingCfgRaw: RawEvidenceRecord = {
      ...partialCfgRaw,
      rawRpcResponse: {
        ...makeVersionedFixture(),
        version: 1,
      },
    };
    const missingCfgSummary = summarizeSolanaTransaction({
      rawRecord: missingCfgRaw,
      rawSha256: "abc",
    });
    expect(
      missingCfgSummary.warnings.some((w) =>
        w.includes("missing message.transactionConfig"),
      ),
    ).toBe(true);

    // v0 does not apply v1 transactionConfig assumptions or warnings
    const v0Raw: RawEvidenceRecord = {
      ...partialCfgRaw,
      rawRpcResponse: {
        ...makeVersionedFixture(),
        version: 0,
      },
    };
    const v0Summary = JSON.parse(
      JSON.stringify(
        summarizeSolanaTransaction({ rawRecord: v0Raw, rawSha256: "abc" }),
      ),
    ) as Record<string, unknown>;
    expect("transactionConfig" in v0Summary).toBe(false);
    expect((v0Summary.warnings as string[]).length).toBe(0);
  });

  it("handles legacy transactions (version: 'legacy' and omitted version) without v1 transactionConfig or v1 warnings", async () => {
    const outDir = makeTempDir();

    // 1. Explicit version: "legacy" (no LUTs, static accounts only)
    const legacyBase = makeVersionedFixture();
    delete legacyBase.transaction?.message?.addressTableLookups;
    if (legacyBase.transaction?.message?.instructions?.[0]) {
      legacyBase.transaction.message.instructions[0].accounts = [0, 1, 2];
    }
    if (legacyBase.meta) {
      legacyBase.meta.loadedAddresses = { writable: [], readonly: [] };
      legacyBase.meta.preBalances = [2_000_000_000, 2_039_280, 2_039_280, 1, 1, 1];
      legacyBase.meta.postBalances = [999_995_000, 2_039_280, 2_039_280, 1, 1, 1];
      legacyBase.meta.postTokenBalances = legacyBase.meta.postTokenBalances!.slice(0, 2);
    }

    const explicitLegacyTx: RpcGetTransactionResult = {
      ...legacyBase,
      version: "legacy",
    };
    const explicitRes = await retrieveSolanaEvidence({
      signature: VALID_SIG_1,
      side: "buy",
      rpcUrl: "https://api.mainnet-beta.solana.com",
      outDir,
      fetchImpl: makeMockRpcFetch({ txResult: explicitLegacyTx }),
      env: {},
    });
    expect(explicitRes.ok).toBe(true);
    if (!explicitRes.ok) return;
    const explicitJson = JSON.parse(
      fs.readFileSync(explicitRes.summaryPath, "utf8"),
    ) as Record<string, unknown>;
    expect(explicitJson.version).toBe("legacy");
    expect("transactionConfig" in explicitJson).toBe(false);
    expect(explicitJson.warnings).toEqual([]);

    // 2. Omitted version (undefined)
    const omittedVersionTx: RpcGetTransactionResult = {
      ...legacyBase,
    };
    delete omittedVersionTx.version;
    const omittedRes = await retrieveSolanaEvidence({
      signature: VALID_SIG_2,
      side: "sell",
      rpcUrl: "https://api.mainnet-beta.solana.com",
      outDir,
      fetchImpl: makeMockRpcFetch({ txResult: omittedVersionTx }),
      env: {},
    });
    expect(omittedRes.ok).toBe(true);
    if (!omittedRes.ok) return;
    const omittedJson = JSON.parse(
      fs.readFileSync(omittedRes.summaryPath, "utf8"),
    ) as Record<string, unknown>;
    expect(omittedJson.version).toBe("unavailable");
    expect("transactionConfig" in omittedJson).toBe(false);
    expect(omittedJson.warnings).toEqual([]);
  });

  it("explicitly surfaces and warns on unknown v1 transactionConfig fields while preserving raw evidence", async () => {
    const outDir = makeTempDir();
    const v1WithUnknown = makeVersionedFixture();
    v1WithUnknown.version = 1;
    (
      v1WithUnknown.transaction!.message as Record<string, unknown>
    ).transactionConfig = {
      computeUnitLimit: 200000,
      priorityFee: 1000,
      heapSize: null,
      loadedAccountsDataSizeLimit: 67108864,
      experimentalFlag: true,
      customQuota: 42,
    };

    const res = await retrieveSolanaEvidence({
      signature: VALID_SIG_2,
      side: "sell",
      rpcUrl: "https://api.mainnet-beta.solana.com",
      outDir,
      fetchImpl: makeMockRpcFetch({ txResult: v1WithUnknown }),
      env: {},
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const rawSaved = JSON.parse(fs.readFileSync(res.rawPath, "utf8")) as {
      rawRpcResponse: {
        transaction: { message: { transactionConfig: Record<string, unknown> } };
      };
    };
    expect(
      rawSaved.rawRpcResponse.transaction.message.transactionConfig
        .experimentalFlag,
    ).toBe(true);
    expect(
      rawSaved.rawRpcResponse.transaction.message.transactionConfig.customQuota,
    ).toBe(42);

    const summarySaved = JSON.parse(
      fs.readFileSync(res.summaryPath, "utf8"),
    ) as {
      transactionConfig: {
        unknownFields?: Record<string, unknown>;
      };
      warnings: string[];
    };
    expect(summarySaved.transactionConfig.unknownFields).toEqual({
      experimentalFlag: true,
      customQuota: 42,
    });
    expect(summarySaved.warnings).toContain(
      "Transaction version 1 contains unknown message.transactionConfig field 'experimentalFlag'.",
    );
    expect(summarySaved.warnings).toContain(
      "Transaction version 1 contains unknown message.transactionConfig field 'customQuota'.",
    );
  });
});

describe("evaluateFeeAttribution & offline verification", () => {
  const FEE_RECIPIENT_PK = bs58.encode(new Uint8Array(32).fill(11));
  const FEE_ATA_PK = bs58.encode(new Uint8Array(32).fill(12));
  const TRADER_PK = bs58.encode(new Uint8Array(32).fill(13));
  const TRADER_WSOL_ATA_PK = bs58.encode(new Uint8Array(32).fill(14));
  const POOL_WSOL_ATA_PK = bs58.encode(new Uint8Array(32).fill(15));
  const UNRELATED_PK = bs58.encode(new Uint8Array(32).fill(99));

  function makeFeeRawRecord(params: {
    side: "buy" | "sell";
    notionalLamports: bigint;
    feeInflowLamports: bigint;
    feeOutflowLamports?: bigint;
    omitTokenBalances?: boolean;
    omitMeta?: boolean;
    txErr?: unknown;
  }): RawEvidenceRecord {
    const innerIxs: Array<{
      programIdIndex: number;
      accounts: number[];
      data: string;
      stackHeight: number;
    }> = [
      {
        programIdIndex: 5, // SPL_TOKEN
        accounts: [1, 3, 0],
        data: encodeSplTransfer(params.feeInflowLamports),
        stackHeight: 2,
      },
    ];
    if (params.feeOutflowLamports && params.feeOutflowLamports > BigInt(0)) {
      innerIxs.push({
        programIdIndex: 5,
        accounts: [3, 2, 4],
        data: encodeSplTransfer(params.feeOutflowLamports),
        stackHeight: 2,
      });
    }

    const preFee = BigInt(5_000_000);
    const postFee =
      preFee + params.feeInflowLamports - (params.feeOutflowLamports ?? BigInt(0));

    const tx: RpcGetTransactionResult = {
      slot: 400_000_001,
      blockTime: 1_765_000_100,
      version: 0,
      transaction: {
        signatures: [VALID_SIG_1],
        message: {
          header: {
            numRequiredSignatures: 1,
            numReadonlySignedAccounts: 0,
            numReadonlyUnsignedAccounts: 2,
          },
          accountKeys: [
            TRADER_PK,
            TRADER_WSOL_ATA_PK,
            POOL_WSOL_ATA_PK,
            FEE_ATA_PK,
            JUP_PROGRAM,
            SPL_TOKEN,
          ],
          instructions: [
            {
              programIdIndex: 4,
              accounts: [0, 1, 2, 3],
              data: encodeJupiterSwap(),
            },
          ],
        },
      },
      meta: params.omitMeta
        ? undefined
        : {
            err: params.txErr ?? null,
            fee: 5000,
            preBalances: [2_000_000_000, 2_039_280, 2_039_280, 2_039_280, 1, 1],
            postBalances: [1_999_995_000, 2_039_280, 2_039_280, 2_039_280, 1, 1],
            preTokenBalances: params.omitTokenBalances
              ? null
              : [
                  {
                    accountIndex: 1,
                    mint: WSOL_MINT,
                    owner: TRADER_PK,
                    uiTokenAmount: {
                      amount: params.notionalLamports.toString(),
                      decimals: 9,
                    },
                  },
                  {
                    accountIndex: 3,
                    mint: WSOL_MINT,
                    owner: FEE_RECIPIENT_PK,
                    uiTokenAmount: { amount: preFee.toString(), decimals: 9 },
                  },
                ],
            postTokenBalances: params.omitTokenBalances
              ? null
              : [
                  {
                    accountIndex: 1,
                    mint: WSOL_MINT,
                    owner: TRADER_PK,
                    uiTokenAmount: { amount: "0", decimals: 9 },
                  },
                  {
                    accountIndex: 3,
                    mint: WSOL_MINT,
                    owner: FEE_RECIPIENT_PK,
                    uiTokenAmount: { amount: postFee.toString(), decimals: 9 },
                  },
                ],
            innerInstructions: [
              {
                index: 0,
                instructions: innerIxs,
              },
            ],
          },
    };

    return {
      schemaVersion: "tier0-solana-evidence/1.0",
      verifierVersion: "1.0.0",
      retrievedAt: "2026-12-10T00:00:00.000Z",
      rpcEndpoint: "https://api.mainnet-beta.solana.com",
      cluster: "mainnet-beta",
      genesisHash: SOLANA_MAINNET_GENESIS_HASH,
      signature: VALID_SIG_1,
      side: params.side,
      commitment: "confirmed",
      slot: 400_000_001,
      rawRpcResponse: tx,
    };
  }

  it("returns PASS for BUY with exact 100 bps WSOL fee attribution", () => {
    const rawRecord = makeFeeRawRecord({
      side: "buy",
      notionalLamports: BigInt(1_000_000_000),
      feeInflowLamports: BigInt(10_000_000),
    });
    const report = evaluateFeeAttribution({
      rawRecord,
      feeRecipient: FEE_RECIPIENT_PK,
      feeAccount: FEE_ATA_PK,
      notionalRaw: BigInt(1_000_000_000),
    });
    expect(report.verdict).toBe("PASS");
    expect(report.observedInflowRaw).toBe("10000000");
    expect(report.observedOutflowRaw).toBe("0");
    expect(report.netChangeRaw).toBe("10000000");
    expect(report.expectedFeeRaw).toBe("10000000");
    expect(report.differenceRaw).toBe("0");
  });

  it("returns PASS for SELL with 100 bps WSOL fee attribution within tolerance", () => {
    const rawRecord = makeFeeRawRecord({
      side: "sell",
      notionalLamports: BigInt(500_000_050),
      feeInflowLamports: BigInt(5_000_000),
    });
    const report = evaluateFeeAttribution({
      rawRecord,
      feeRecipient: FEE_RECIPIENT_PK,
      notionalRaw: "500000050",
    });
    expect(report.verdict).toBe("PASS");
    expect(report.resolvedFeeAccount).toBe(FEE_ATA_PK);
    expect(report.observedInflowRaw).toBe("5000000");
    expect(report.expectedFeeRaw).toBe("5000000");
    expect(report.differenceRaw).toBe("0");
  });

  it("returns INCONCLUSIVE when fee-recipient and fee-account are both missing", () => {
    const rawRecord = makeFeeRawRecord({
      side: "buy",
      notionalLamports: BigInt(1_000_000_000),
      feeInflowLamports: BigInt(10_000_000),
    });
    const report = evaluateFeeAttribution({
      rawRecord,
      notionalRaw: "1000000000",
    });
    expect(report.verdict).toBe("INCONCLUSIVE");
    expect(report.observedInflowRaw).toBeNull();
  });

  it("returns NOT_APPLICABLE for an unrelated transaction without HAFNIR fee accounts", () => {
    const rawRecord = makeFeeRawRecord({
      side: "buy",
      notionalLamports: BigInt(1_000_000_000),
      feeInflowLamports: BigInt(10_000_000),
    });
    const report = evaluateFeeAttribution({
      rawRecord,
      feeRecipient: UNRELATED_PK,
      notionalRaw: "1000000000",
    });
    expect(report.verdict).toBe("NOT_APPLICABLE");
  });

  it("returns INCONCLUSIVE for insufficient evidence and never treats missing balance data as zero", () => {
    const missingTok = makeFeeRawRecord({
      side: "buy",
      notionalLamports: BigInt(1_000_000_000),
      feeInflowLamports: BigInt(10_000_000),
      omitTokenBalances: true,
    });
    const r1 = evaluateFeeAttribution({
      rawRecord: missingTok,
      feeRecipient: FEE_RECIPIENT_PK,
      feeAccount: FEE_ATA_PK,
      notionalRaw: "1000000000",
    });
    expect(r1.verdict).toBe("INCONCLUSIVE");
    expect(r1.observedInflowRaw).toBeNull();
    expect(r1.netChangeRaw).toBeNull();

    const missingMeta = makeFeeRawRecord({
      side: "sell",
      notionalLamports: BigInt(1_000_000_000),
      feeInflowLamports: BigInt(10_000_000),
      omitMeta: true,
    });
    const r2 = evaluateFeeAttribution({
      rawRecord: missingMeta,
      feeAccount: FEE_ATA_PK,
      notionalRaw: "1000000000",
    });
    expect(r2.verdict).toBe("INCONCLUSIVE");

    const missingNotional = makeFeeRawRecord({
      side: "buy",
      notionalLamports: BigInt(1_000_000_000),
      feeInflowLamports: BigInt(10_000_000),
    });
    const r3 = evaluateFeeAttribution({
      rawRecord: missingNotional,
      feeRecipient: FEE_RECIPIENT_PK,
      feeAccount: FEE_ATA_PK,
    });
    expect(r3.verdict).toBe("INCONCLUSIVE");
    expect(r3.observedInflowRaw).toBe("10000000");
    expect(r3.expectedFeeRaw).toBeNull();
  });

  it("returns FAIL on fee mismatch or fee-account outflow", () => {
    const underpaid = makeFeeRawRecord({
      side: "buy",
      notionalLamports: BigInt(1_000_000_000),
      feeInflowLamports: BigInt(5_000_000), // 50 bps instead of 100 bps
    });
    const r1 = evaluateFeeAttribution({
      rawRecord: underpaid,
      feeRecipient: FEE_RECIPIENT_PK,
      feeAccount: FEE_ATA_PK,
      notionalRaw: "1000000000",
    });
    expect(r1.verdict).toBe("FAIL");
    expect(r1.expectedFeeRaw).toBe("10000000");
    expect(r1.netChangeRaw).toBe("5000000");
    expect(r1.differenceRaw).toBe("-5000000");

    const withOutflow = makeFeeRawRecord({
      side: "sell",
      notionalLamports: BigInt(1_000_000_000),
      feeInflowLamports: BigInt(12_000_000),
      feeOutflowLamports: BigInt(2_000_000),
    });
    const r2 = evaluateFeeAttribution({
      rawRecord: withOutflow,
      feeRecipient: FEE_RECIPIENT_PK,
      feeAccount: FEE_ATA_PK,
      notionalRaw: "1000000000",
    });
    expect(r2.verdict).toBe("FAIL");
    expect(r2.observedOutflowRaw).toBe("2000000");
  });

  it("parses --fee-recipient, --fee-account, --raw, and --notional-lamports CLI flags and runs offline verification", () => {
    const parsed = parseCliArgs([
      "--raw",
      "foo.raw.json",
      "--fee-recipient",
      FEE_RECIPIENT_PK,
      "--fee-account",
      FEE_ATA_PK,
      "--notional-lamports",
      "1000000000",
    ]);
    expect(parsed.rawFiles).toEqual(["foo.raw.json"]);
    expect(parsed.feeRecipient).toBe(FEE_RECIPIENT_PK);
    expect(parsed.feeAccount).toBe(FEE_ATA_PK);
    expect(parsed.notionalLamports).toBe("1000000000");

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hafnir-offline-ev-"));
    const rawPath = path.join(dir, "buy.raw.json");
    const rawRecord = makeFeeRawRecord({
      side: "buy",
      notionalLamports: BigInt(1_000_000_000),
      feeInflowLamports: BigInt(10_000_000),
    });
    fs.writeFileSync(rawPath, JSON.stringify(rawRecord), "utf8");

    const res = verifyOfflineRawEvidence({
      rawPath,
      feeRecipient: FEE_RECIPIENT_PK,
      feeAccount: FEE_ATA_PK,
      notionalRaw: "1000000000",
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.feeAttribution.verdict).toBe("PASS");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
