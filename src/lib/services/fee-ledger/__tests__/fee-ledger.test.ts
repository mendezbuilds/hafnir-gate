import fs from "node:fs";
import path from "node:path";
import { PublicKey } from "@solana/web3.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeAbiParameters, encodeEventTopics, getAddress, type Address, type PublicClient } from "viem";
import {
  evmTradeExecution,
  platformActivity,
  platformFeeLedger,
  solanaTradeExecution,
} from "@/lib/db/schema";

const {
  mockGetTransaction,
  mockGetMarketDataSnapshot,
  mockDb,
  state,
} = vi.hoisted(() => {
  const s = {
    solanaTrade: null as Record<string, unknown> | null,
    evmTrade: null as Record<string, unknown> | null,
    launchRow: null as Record<string, unknown> | null,
    ledgerRows: [] as Array<Record<string, unknown>>,
    activityRows: [] as Array<Record<string, unknown>>,
    batchShouldFailOnActivity: false,
    concurrentConfirmWinner: true,
    simulateConcurrentFailBeforeBatch: false,
  };

  const db = {
    query: {
      user: {
        findFirst: vi.fn(async () => ({
          id: "user_1",
          accountStatus: "active",
          platformRole: "user",
          canTrade: true,
          canCreateTokens: true,
        })),
      },
      solanaTradeExecution: {
        findFirst: vi.fn(async () => s.solanaTrade),
      },
      evmTradeExecution: {
        findFirst: vi.fn(async () => s.evmTrade),
      },
      nativeTokenLaunch: {
        findFirst: vi.fn(async () => s.launchRow),
      },
      walletIdentity: {
        findFirst: vi.fn(async () =>
          s.launchRow?.creatorUserId
            ? { userId: s.launchRow.creatorUserId }
            : null,
        ),
      },
      platformFeeLedger: {
        findFirst: vi.fn(async () =>
          s.ledgerRows.find(
            (r) =>
              (s.solanaTrade && r.solanaExecutionId === s.solanaTrade.id) ||
              (s.evmTrade && r.evmExecutionId === s.evmTrade.id),
          ) ?? null,
        ),
      },
      platformActivity: {
        findFirst: vi.fn(async () =>
          s.activityRows.find(
            (r) =>
              (s.solanaTrade && r.id === `activity_trade_${s.solanaTrade.id}`) ||
              (s.evmTrade && r.id === `activity_trade_${s.evmTrade.id}`),
          ) ?? null,
        ),
      },
    },
    update: vi.fn((table: unknown) => ({
      set: vi.fn((val: Record<string, unknown>) => ({
        where: vi.fn(() => ({
          returning: vi.fn(() => ({
            __op: "update",
            table,
            val,
          })),
        })),
      })),
    })),
    insert: vi.fn((table: unknown) => ({
      values: vi.fn((val: Record<string, unknown>) => ({
        onConflictDoNothing: vi.fn(() => ({
          __op: "insert",
          table,
          val,
        })),
      })),
    })),
    execute: vi.fn((rawSql: { queryChunks?: unknown[] }) => ({
      __op: "cond_sql",
      rawSql,
    })),
    batch: vi.fn(async (queries: Array<Record<string, unknown>>) => {
      if (s.simulateConcurrentFailBeforeBatch) {
        if (s.solanaTrade) s.solanaTrade = { ...s.solanaTrade, executionStatus: "failed" };
        if (s.evmTrade) s.evmTrade = { ...s.evmTrade, executionStatus: "failed" };
      }

      const stagedLedger = [...s.ledgerRows];
      const stagedActivity = [...s.activityRows];
      let stagedSolana = s.solanaTrade ? { ...s.solanaTrade } : null;
      let stagedEvm = s.evmTrade ? { ...s.evmTrade } : null;
      const results: unknown[] = [];

      const isTradeConfirmed = () =>
        (stagedSolana && stagedSolana.executionStatus === "confirmed") ||
        (stagedEvm && stagedEvm.executionStatus === "confirmed");

      for (const q of queries) {
        if (q.__op === "update") {
          const val = q.val as Record<string, unknown>;
          const isSolanaUpdate = q.table === solanaTradeExecution;
          const isEvmUpdate = q.table === evmTradeExecution;
          const canUpdateSolana =
            isSolanaUpdate &&
            stagedSolana &&
            (stagedSolana.executionStatus === "prepared" ||
              stagedSolana.executionStatus === "submitted") &&
            s.concurrentConfirmWinner;
          const canUpdateEvm =
            isEvmUpdate &&
            stagedEvm &&
            (stagedEvm.executionStatus === "prepared" ||
              stagedEvm.executionStatus === "submitted") &&
            s.concurrentConfirmWinner;

          if (canUpdateSolana) {
            stagedSolana = { ...stagedSolana, ...val };
            results.push([stagedSolana]);
          } else if (canUpdateEvm) {
            stagedEvm = { ...stagedEvm, ...val };
            results.push([stagedEvm]);
          } else {
            results.push([]);
          }
        } else if (q.__op === "cond_sql") {
          const chunks = (q.rawSql as { queryChunks?: unknown[] })?.queryChunks ?? [];
          const sqlText = chunks
            .map((c) =>
              typeof c === "object" && c !== null && "value" in c
                ? String((c as { value: unknown }).value)
                : "",
            )
            .join(" ");

          if (!isTradeConfirmed()) {
            results.push([]);
            continue;
          }

          if (sqlText.includes('"platform_fee_ledger"')) {
            const params = chunks.filter(
              (c) => !(typeof c === "object" && c !== null && "value" in c),
            );
            const idempotencyKey = String(params[1] ?? "");
            const exists = stagedLedger.some(
              (r) => r.idempotencyKey === idempotencyKey,
            );
            if (!exists) {
              stagedLedger.push({
                id: params[0],
                idempotencyKey,
                network: params[2],
                chainId: params[3],
                productCategory: params[4],
                venue: params[5],
                solanaExecutionId: params[6],
                evmExecutionId: params[7],
                txReference: params[8],
                eventName: params[9],
                eventLogIndex: params[10],
                tokenAddress: params[11],
                direction: params[12],
                feeAssetAddress: params[13],
                feeAssetSymbol: params[14],
                feeAssetDecimals: params[15],
                feeBps: params[16],
                feeAmountRaw: params[17],
                feeRecipient: params[18],
                feeAccount: params[19],
                usdValuationStatus: params[20],
                feeAssetPriceUsd: params[21],
                feeUsdAmount: params[22],
                valuationSource: params[23],
                valuedAt: params[24],
                traderUserId: params[25],
                traderWallet: params[26],
                creatorUserId: params[27],
                creatorWallet: params[28],
                referrerUserId: params[29],
                attributionStatus: params[30],
                reconciliationStatus: params[31],
              });
            }
            results.push([]);
          } else if (sqlText.includes('"platform_activity"')) {
            if (s.batchShouldFailOnActivity) {
              throw new Error("Simulated DB failure on platform_activity");
            }
            const params = chunks.filter(
              (c) => !(typeof c === "object" && c !== null && "value" in c),
            );
            const id = String(params[0] ?? "");
            const exists = stagedActivity.some((r) => r.id === id);
            if (!exists) {
              stagedActivity.push({ id, userId: params[1] });
            }
            results.push([]);
          }
        } else if (q.__op === "insert") {
          const val = q.val as Record<string, unknown>;
          if (q.table === platformFeeLedger) {
            const exists = stagedLedger.some(
              (r) => r.idempotencyKey === val.idempotencyKey,
            );
            if (!exists) stagedLedger.push(val);
            results.push(exists ? [] : [val]);
          } else if (q.table === platformActivity) {
            if (s.batchShouldFailOnActivity) {
              throw new Error("Simulated DB failure on platform_activity");
            }
            const exists = stagedActivity.some((r) => r.id === val.id);
            if (!exists) stagedActivity.push(val);
            results.push(exists ? [] : [val]);
          }
        }
      }

      // Commit staged state only if entire batch succeeded
      s.ledgerRows = stagedLedger;
      s.activityRows = stagedActivity;
      s.solanaTrade = stagedSolana;
      s.evmTrade = stagedEvm;
      return results;
    }),
  };

  return {
    mockGetTransaction: vi.fn(),
    mockGetMarketDataSnapshot: vi.fn(),
    mockDb: db,
    state: s,
  };
});

vi.mock("@/lib/db", () => ({
  getDb: () => mockDb,
}));

vi.mock("@/lib/services/market-data", () => ({
  getMarketDataSnapshot: () => mockGetMarketDataSnapshot(),
}));

vi.mock("@solana/web3.js", async () => {
  const actual =
    await vi.importActual<typeof import("@solana/web3.js")>("@solana/web3.js");
  return {
    ...actual,
    Connection: class MockConnection {
      getTransaction = mockGetTransaction;
    },
  };
});

import { computeMessageSha256 } from "@/lib/services/trading/jupiter-execution";
import {
  confirmAndReconcileSolanaTrade,
  markSolanaTradeFailed,
  WSOL_MINT,
} from "@/lib/services/trading";
import {
  HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI,
  ROBINHOOD_CHAIN_ID,
  confirmAndReconcileEvmTrade,
  markEvmTradeFailed,
} from "@/lib/services/trading-evm";
import {
  buildVerifiedFeeLedgerValues,
  computeFeeUsdFixedPoint,
  resolveTrustedFeeAttribution,
} from "../index";

const SOL_USER_WALLET = "Vote111111111111111111111111111111111111111";
const SOL_TOKEN_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOL_FEE_RECIPIENT = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const SOL_FEE_ACCOUNT = "FeeAta1111111111111111111111111111111111111";
const SOL_SIG = "5".repeat(88);

const EVM_WALLET = getAddress("0xA11CE00000000000000000000000000000000001");
const EVM_TOKEN = getAddress("0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168");
const EVM_ROUTER = getAddress("0x9999999999999999999999999999999999999999");
const EVM_TREASURY = getAddress("0xFEE1000000000000000000000000000000000001");
const EVM_TX_HASH =
  "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;

function makeSplTransferData(amount: bigint): Uint8Array {
  const buf = new Uint8Array(9);
  buf[0] = 3; // SPL Token Transfer
  new DataView(buf.buffer).setBigUint64(1, amount, true);
  return buf;
}

function makeSolanaSuccessTx(feeDeltaStr: string, blockTimeSec: number) {
  const feeAmt = BigInt(feeDeltaStr);
  return {
    blockTime: blockTimeSec,
    meta: {
      err: null,
      preTokenBalances: [
        { accountIndex: 1, mint: WSOL_MINT, uiTokenAmount: { amount: "0" } },
      ],
      postTokenBalances: [
        {
          accountIndex: 1,
          mint: WSOL_MINT,
          uiTokenAmount: { amount: feeDeltaStr },
        },
      ],
      innerInstructions:
        feeAmt > BigInt(0)
          ? [
              {
                index: 0,
                instructions: [
                  {
                    programIdIndex: 4, // SPL_TOKEN_PROGRAM_ID
                    accounts: [0, 1, 0],
                    data: makeSplTransferData(feeAmt),
                  },
                ],
              },
            ]
          : [],
    },
    transaction: {
      message: {
        serialize: () => new Uint8Array([1, 2, 3, 4]),
        isAccountSigner: (idx: number) => idx === 0,
        compiledInstructions: [{ programIdIndex: 3 }],
        getAccountKeys: () => ({
          length: 5,
          get: (i: number) =>
            i === 0
              ? new PublicKey(SOL_USER_WALLET)
              : i === 1
                ? new PublicKey(SOL_FEE_ACCOUNT)
                : i === 2
                  ? new PublicKey(SOL_TOKEN_MINT)
                  : i === 3
                    ? new PublicKey("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4")
                    : new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"),
        }),
      },
    },
  };
}

function makeEvmPublicClient(feeAmountEth: bigint, blockTimestampSec: number): PublicClient {
  const topics = encodeEventTopics({
    abi: HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI,
    eventName: "HafnirSwapExecuted",
    args: {
      trader: EVM_WALLET,
      recipient: EVM_WALLET,
      token: EVM_TOKEN,
    },
  });
  const data = encodeAbiParameters(
    [
      { name: "isBuy", type: "bool" },
      { name: "feeTier", type: "uint24" },
      { name: "grossAmountIn", type: "uint256" },
      { name: "netAmountOut", type: "uint256" },
      { name: "feeAmountEth", type: "uint256" },
    ],
    [true, 3000, BigInt("1000000000000000000"), BigInt("5000000"), feeAmountEth],
  );

  return {
    getChainId: vi.fn(async () => ROBINHOOD_CHAIN_ID),
    getTransactionReceipt: vi.fn(async () => ({
      status: "success",
      from: EVM_WALLET,
      to: EVM_ROUTER,
      blockNumber: BigInt(12345),
      logs: [
        {
          address: EVM_ROUTER,
          blockHash:
            "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          blockNumber: BigInt(12345),
          data,
          logIndex: 2,
          removed: false,
          topics: topics as [`0x${string}`, ...`0x${string}`[]],
          transactionHash: EVM_TX_HASH,
          transactionIndex: 0,
        },
      ],
    })),
    getBlock: vi.fn(async () => ({
      timestamp: BigInt(blockTimestampSec),
    })),
  } as unknown as PublicClient;
}

describe("Phase 1.2: Unified Cross-Network Fee Ledger", () => {
  const now = new Date();
  const blockSec = Math.floor(now.getTime() / 1000) + 2;

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetTransaction.mockReset();
    mockGetMarketDataSnapshot.mockReset();
    state.ledgerRows = [];
    state.activityRows = [];
    state.launchRow = null;
    state.batchShouldFailOnActivity = false;
    state.concurrentConfirmWinner = true;
    state.simulateConcurrentFailBeforeBatch = false;

    state.solanaTrade = {
      id: "sol_trade_1",
      userId: "user_trader_1",
      network: "solana",
      txSignature: null,
      userWallet: SOL_USER_WALLET,
      tokenMint: SOL_TOKEN_MINT,
      direction: "buy",
      inputMint: WSOL_MINT,
      outputMint: SOL_TOKEN_MINT,
      inputAmount: "100000000",
      outputAmount: "15000000",
      grossSolAmount: "100000000",
      hafnirFeeBps: 100,
      hafnirFeeAmount: "1000000",
      feeAsset: "WSOL",
      feeMint: WSOL_MINT,
      swapMode: "ExactIn",
      preparedMessageHash: computeMessageSha256(new Uint8Array([1, 2, 3, 4])),
      feeRecipient: SOL_FEE_RECIPIENT,
      feeAccount: SOL_FEE_ACCOUNT,
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      createdAt: now,
      confirmedAt: null,
    };

    state.evmTrade = {
      id: "evm_trade_1",
      userId: "user_trader_1",
      txHash: null,
      approvalTxHash: null,
      network: "robinhood",
      chainId: ROBINHOOD_CHAIN_ID,
      venue: "uniswap_v3",
      userWallet: EVM_WALLET,
      tokenAddress: EVM_TOKEN,
      poolAddress: getAddress("0x3000000000000000000000000000000000000001") as Address,
      feeTier: 3000,
      direction: "buy",
      inputToken: "ETH",
      outputToken: EVM_TOKEN,
      expectedInputAmount: "1000000000000000000",
      expectedOutputAmount: "5000000",
      minOutputAmount: "4950000",
      hafnirFeeBps: 100,
      expectedFeeEth: "10000000000000000",
      feeAsset: "ETH",
      feeRouterAddress: EVM_ROUTER,
      feeRecipient: EVM_TREASURY,
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
      blockNumber: null,
      createdAt: now,
      confirmedAt: null,
    };

    mockGetMarketDataSnapshot.mockResolvedValue({
      status: "unavailable",
      providerName: "CoinGecko",
      unavailableReason: "COINGECKO_API_KEY not configured",
      volume24hUsd: null,
      marketCapUsd: null,
      trendingAssets: [],
      nativePricesUsd: {},
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. successful Solana confirmation creates exactly one verified fee ledger entry", async () => {
    mockGetTransaction.mockResolvedValueOnce(makeSolanaSuccessTx("1000000", blockSec));

    const res = await confirmAndReconcileSolanaTrade("user_trader_1", {
      tradeId: "sol_trade_1",
      txSignature: SOL_SIG,
    });

    expect(res.ok).toBe(true);
    expect(state.ledgerRows.length).toBe(1);
    expect(state.activityRows.length).toBe(1);
    expect(state.ledgerRows[0]).toMatchObject({
      network: "solana",
      productCategory: "spot",
      venue: "jupiter",
      solanaExecutionId: "sol_trade_1",
      evmExecutionId: null,
      feeAssetSymbol: "WSOL",
      feeAssetDecimals: 9,
      feeAmountRaw: "1000000",
      reconciliationStatus: "reconciled",
      traderUserId: "user_trader_1",
    });
  });

  it("2. successful Robinhood confirmation creates exactly one verified fee ledger entry", async () => {
    const client = makeEvmPublicClient(BigInt("10000000000000000"), blockSec);

    const res = await confirmAndReconcileEvmTrade(
      "user_trader_1",
      {
        network: "robinhood",
        tradeId: "evm_trade_1",
        txHash: EVM_TX_HASH,
      },
      client,
    );

    expect(res.ok).toBe(true);
    expect(state.ledgerRows.length).toBe(1);
    expect(state.activityRows.length).toBe(1);
    expect(state.ledgerRows[0]).toMatchObject({
      network: "robinhood",
      chainId: ROBINHOOD_CHAIN_ID,
      productCategory: "spot",
      venue: "uniswap_v3",
      solanaExecutionId: null,
      evmExecutionId: "evm_trade_1",
      feeAssetSymbol: "ETH",
      feeAssetDecimals: 18,
      feeAmountRaw: "10000000000000000",
      reconciliationStatus: "reconciled",
      eventName: "HafnirSwapExecuted",
      eventLogIndex: 2,
    });
  });

  it("3. confirmation retries remain idempotent without duplicate ledger or activity entries", async () => {
    mockGetTransaction.mockResolvedValueOnce(makeSolanaSuccessTx("1000000", blockSec));

    const r1 = await confirmAndReconcileSolanaTrade("user_trader_1", {
      tradeId: "sol_trade_1",
      txSignature: SOL_SIG,
    });
    const r2 = await confirmAndReconcileSolanaTrade("user_trader_1", {
      tradeId: "sol_trade_1",
      txSignature: SOL_SIG,
    });

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(state.ledgerRows.length).toBe(1);
    expect(state.activityRows.length).toBe(1);
  });

  it("4. concurrent confirmations cannot create duplicate ledger entries", async () => {
    mockGetTransaction.mockResolvedValue(makeSolanaSuccessTx("1000000", blockSec));

    const [r1, r2] = await Promise.all([
      confirmAndReconcileSolanaTrade("user_trader_1", {
        tradeId: "sol_trade_1",
        txSignature: SOL_SIG,
      }),
      confirmAndReconcileSolanaTrade("user_trader_1", {
        tradeId: "sol_trade_1",
        txSignature: SOL_SIG,
      }),
    ]);

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(state.ledgerRows.length).toBe(1);
    expect(state.activityRows.length).toBe(1);
  });

  it("5. failed and pending executions create no collected-fee entries", async () => {
    mockGetTransaction.mockResolvedValueOnce(null);
    const pendingRes = await confirmAndReconcileSolanaTrade("user_trader_1", {
      tradeId: "sol_trade_1",
      txSignature: SOL_SIG,
    });
    expect(pendingRes.ok).toBe(false);
    expect(state.ledgerRows.length).toBe(0);

    const failSol = await markSolanaTradeFailed("user_trader_1", {
      tradeId: "sol_trade_1",
      reason: "User rejected wallet",
    });
    expect(failSol.ok).toBe(true);

    const failEvm = await markEvmTradeFailed("user_trader_1", {
      network: "robinhood",
      tradeId: "evm_trade_1",
      reason: "User rejected wallet",
    });
    expect(failEvm.ok).toBe(true);
    expect(state.ledgerRows.length).toBe(0);
    expect(state.activityRows.length).toBe(0);
  });

  it("6. preserves exact fee amounts without floating-point precision loss", () => {
    const hugeRawWei = "1234567890123456789012345"; // > MAX_SAFE_INTEGER
    const valuation = computeFeeUsdFixedPoint({
      feeAmountRaw: hugeRawWei,
      feeAssetDecimals: 18,
      priceUsd: 3200.5,
    });

    expect(valuation).not.toBeNull();
    expect(valuation?.feeAssetPriceUsd).toBe("3200.50000000");
    // Exact BigInt division: 1234567890123456789012345 * 320050000000 / 1e18
    expect(valuation?.feeUsdAmount).toBe("3951234532.34012345");
  });

  it("7. records USD valuation only when supported by a trustworthy live source", async () => {
    mockGetMarketDataSnapshot.mockResolvedValueOnce({
      status: "live",
      providerName: "CoinGecko",
      unavailableReason: null,
      volume24hUsd: 1000,
      marketCapUsd: 1000,
      trendingAssets: [],
      nativePricesUsd: { SOL: 150.25, ETH: 3200.5 },
    });
    mockGetTransaction.mockResolvedValueOnce(makeSolanaSuccessTx("1000000", blockSec));

    const res = await confirmAndReconcileSolanaTrade("user_trader_1", {
      tradeId: "sol_trade_1",
      txSignature: SOL_SIG,
    });

    expect(res.ok).toBe(true);
    expect(state.ledgerRows[0]?.usdValuationStatus).toBe("available");
    expect(state.ledgerRows[0]?.feeAssetPriceUsd).toBe("150.25000000");
    expect(state.ledgerRows[0]?.feeUsdAmount).toBe("0.15025000");
    expect(state.ledgerRows[0]?.valuationSource).toBe("CoinGecko");
  });

  it("8. missing valuation does not prevent accurate raw fee accounting", async () => {
    mockGetTransaction.mockResolvedValueOnce(makeSolanaSuccessTx("1000000", blockSec));

    const res = await confirmAndReconcileSolanaTrade("user_trader_1", {
      tradeId: "sol_trade_1",
      txSignature: SOL_SIG,
    });

    expect(res.ok).toBe(true);
    expect(state.ledgerRows[0]?.usdValuationStatus).toBe("unavailable");
    expect(state.ledgerRows[0]?.feeAssetPriceUsd).toBeNull();
    expect(state.ledgerRows[0]?.feeUsdAmount).toBeNull();
    expect(state.ledgerRows[0]?.feeAmountRaw).toBe("1000000");
  });

  it("9. resolves creator attribution from trusted server-side launch records", async () => {
    state.launchRow = {
      creatorUserId: "user_creator_99",
      creatorWallet: "Vote111111111111111111111111111111111111111",
      launchStatus: "confirmed",
    };

    const attr = await resolveTrustedFeeAttribution({
      network: "solana",
      tokenAddress: SOL_TOKEN_MINT,
      traderUserId: "user_trader_1",
      traderWallet: SOL_USER_WALLET,
    });

    expect(attr.creatorUserId).toBe("user_creator_99");
    expect(attr.creatorWallet).toBe("Vote111111111111111111111111111111111111111");
    expect(attr.referrerUserId).toBeNull();
    expect(attr.attributionStatus).toBe("complete");
  });

  it("10. rejects cross-user confirmation / attribution spoofing", async () => {
    const res = await confirmAndReconcileSolanaTrade("attacker_user", {
      tradeId: "sol_trade_1",
      txSignature: SOL_SIG,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("Forbidden");
    expect(state.ledgerRows.length).toBe(0);
  });

  it("11. ledger and platform_activity writes are atomic (DB failure rolls back trade & ledger)", async () => {
    state.batchShouldFailOnActivity = true;
    mockGetTransaction.mockResolvedValueOnce(makeSolanaSuccessTx("1000000", blockSec));

    await expect(
      confirmAndReconcileSolanaTrade("user_trader_1", {
        tradeId: "sol_trade_1",
        txSignature: SOL_SIG,
      }),
    ).rejects.toThrow("Simulated DB failure on platform_activity");

    expect(state.solanaTrade?.executionStatus).toBe("prepared");
    expect(state.ledgerRows.length).toBe(0);
    expect(state.activityRows.length).toBe(0);
  });

  // Phase 1.3 Adversarial Remediation Tests
  it("HIGH-1: concurrent fail before batch prevents ledger and activity insertion", async () => {
    state.simulateConcurrentFailBeforeBatch = true;
    mockGetTransaction.mockResolvedValueOnce(makeSolanaSuccessTx("1000000", blockSec));

    const res = await confirmAndReconcileSolanaTrade("user_trader_1", {
      tradeId: "sol_trade_1",
      txSignature: SOL_SIG,
    });

    expect(res.ok).toBe(false);
    expect(state.solanaTrade?.executionStatus).toBe("failed");
    expect(state.ledgerRows.length).toBe(0);
    expect(state.activityRows.length).toBe(0);
  });

  it("MED-1: buildVerifiedFeeLedgerValues rejects invalid network/exec-ref, fee amounts, bps, and valuation states", () => {
    const base = {
      network: "solana" as const,
      chainId: null,
      productCategory: "spot" as const,
      venue: "jupiter" as const,
      solanaExecutionId: "sol_1",
      evmExecutionId: null,
      txReference: SOL_SIG,
      eventName: "JupiterPlatformFee",
      eventLogIndex: null,
      tokenAddress: SOL_TOKEN_MINT,
      direction: "buy" as const,
      feeAssetAddress: WSOL_MINT,
      feeAssetSymbol: "WSOL" as const,
      feeAssetDecimals: 9,
      feeBps: 100,
      feeAmountRaw: "1000",
      feeRecipient: SOL_FEE_RECIPIENT,
      feeAccount: SOL_FEE_ACCOUNT,
      reconciliationStatus: "reconciled" as const,
      confirmedAt: now,
      valuation: {
        usdValuationStatus: "unavailable" as const,
        feeAssetPriceUsd: null,
        feeUsdAmount: null,
        valuationSource: null,
        valuedAt: null,
      },
      attribution: {
        traderUserId: "user_1",
        traderWallet: SOL_USER_WALLET,
        creatorUserId: null,
        creatorWallet: null,
        referrerUserId: null,
        attributionStatus: "trader_only" as const,
      },
    };

    // Invalid network / execution reference mismatch
    expect(
      buildVerifiedFeeLedgerValues({
        ...base,
        network: "robinhood",
        venue: "uniswap_v3",
      }),
    ).toBeNull();

    // Invalid raw fee amounts (zero, negative, decimal)
    expect(buildVerifiedFeeLedgerValues({ ...base, feeAmountRaw: "0" })).toBeNull();
    expect(buildVerifiedFeeLedgerValues({ ...base, feeAmountRaw: "-50" })).toBeNull();
    expect(buildVerifiedFeeLedgerValues({ ...base, feeAmountRaw: "12.5" })).toBeNull();

    // Invalid feeBps
    expect(buildVerifiedFeeLedgerValues({ ...base, feeBps: -1 })).toBeNull();
    expect(buildVerifiedFeeLedgerValues({ ...base, feeBps: 10_001 })).toBeNull();

    // Mismatched valuation nullability
    expect(
      buildVerifiedFeeLedgerValues({
        ...base,
        valuation: {
          usdValuationStatus: "available",
          feeAssetPriceUsd: null,
          feeUsdAmount: "1.00000000",
          valuationSource: "CoinGecko",
          valuedAt: now,
        },
      }),
    ).toBeNull();
  });

  it("MED-2: Robinhood rejects zero or multiple matching HafnirSwapExecuted events", async () => {
    const baseClient = makeEvmPublicClient(BigInt("10000000000000000"), blockSec);
    const singleReceipt = await baseClient.getTransactionReceipt({ hash: EVM_TX_HASH });

    // Zero events
    const zeroClient = {
      ...baseClient,
      getTransactionReceipt: vi.fn(async () => ({ ...singleReceipt, logs: [] })),
    } as unknown as PublicClient;
    const zeroRes = await confirmAndReconcileEvmTrade(
      "user_trader_1",
      { network: "robinhood", tradeId: "evm_trade_1", txHash: EVM_TX_HASH },
      zeroClient,
    );
    expect(zeroRes.ok).toBe(false);
    if (!zeroRes.ok) expect(zeroRes.error).toContain("did not emit");

    // Multiple events
    const multiClient = {
      ...baseClient,
      getTransactionReceipt: vi.fn(async () => ({
        ...singleReceipt,
        logs: [...singleReceipt.logs, ...singleReceipt.logs],
      })),
    } as unknown as PublicClient;
    const multiRes = await confirmAndReconcileEvmTrade(
      "user_trader_1",
      { network: "robinhood", tradeId: "evm_trade_1", txHash: EVM_TX_HASH },
      multiClient,
    );
    expect(multiRes.ok).toBe(false);
    if (!multiRes.ok) expect(multiRes.error).toContain("multiple");
    expect(state.ledgerRows.length).toBe(0);
  });

  it("MED-3: idempotent replay recovers missing ledger and/or activity records safely", async () => {
    // 1. Confirmed trade missing BOTH ledger and activity
    state.solanaTrade = {
      ...state.solanaTrade,
      txSignature: SOL_SIG,
      executionStatus: "confirmed",
      confirmationStatus: "confirmed",
      reconciliationStatus: "reconciled",
      onChainFeeDelta: "1000000",
      confirmedAt: now,
    };

    const r1 = await confirmAndReconcileSolanaTrade("user_trader_1", {
      tradeId: "sol_trade_1",
      txSignature: SOL_SIG,
    });
    expect(r1.ok).toBe(true);
    expect(state.ledgerRows.length).toBe(1);
    expect(state.activityRows.length).toBe(1);

    // 2. Missing ledger only
    state.ledgerRows = [];
    const r2 = await confirmAndReconcileSolanaTrade("user_trader_1", {
      tradeId: "sol_trade_1",
      txSignature: SOL_SIG,
    });
    expect(r2.ok).toBe(true);
    expect(state.ledgerRows.length).toBe(1);
    expect(state.activityRows.length).toBe(1);

    // 3. Missing activity only
    state.activityRows = [];
    const r3 = await confirmAndReconcileSolanaTrade("user_trader_1", {
      tradeId: "sol_trade_1",
      txSignature: SOL_SIG,
    });
    expect(r3.ok).toBe(true);
    expect(state.ledgerRows.length).toBe(1);
    expect(state.activityRows.length).toBe(1);

    // 4. Unrecoverable missing fee data returns retryable error instead of fabricating
    state.ledgerRows = [];
    state.solanaTrade = {
      ...state.solanaTrade,
      onChainFeeDelta: null,
    };
    mockGetTransaction.mockResolvedValueOnce(null);
    const r4 = await confirmAndReconcileSolanaTrade("user_trader_1", {
      tradeId: "sol_trade_1",
      txSignature: SOL_SIG,
    });
    expect(r4.ok).toBe(false);
    if (!r4.ok) expect(r4.retryable).toBe(true);
    expect(state.ledgerRows.length).toBe(0);
  });

  it("MED-4 & LOW-2: normalizes Robinhood EVM token matching and sets creator_wallet_only when creatorUserId is null", async () => {
    state.launchRow = {
      creatorUserId: null,
      creatorWallet: EVM_WALLET.toLowerCase(),
      tokenMintAddress: EVM_TOKEN.toLowerCase(),
      launchStatus: "confirmed",
    };

    const attr = await resolveTrustedFeeAttribution({
      network: "robinhood",
      tokenAddress: EVM_TOKEN, // checksummed
      traderUserId: "user_trader_1",
      traderWallet: EVM_WALLET,
    });

    expect(attr.creatorUserId).toBeNull();
    expect(attr.creatorWallet).toBe(EVM_WALLET.toLowerCase());
    expect(attr.attributionStatus).toBe("creator_wallet_only");
  });

  it("Adversarial: negative or zero Solana WSOL fee delta creates no collected-fee ledger row", async () => {
    // Negative delta (pre=2000000, post=1000000)
    mockGetTransaction.mockResolvedValueOnce({
      blockTime: blockSec,
      meta: {
        err: null,
        preTokenBalances: [
          { accountIndex: 1, mint: WSOL_MINT, uiTokenAmount: { amount: "2000000" } },
        ],
        postTokenBalances: [
          { accountIndex: 1, mint: WSOL_MINT, uiTokenAmount: { amount: "1000000" } },
        ],
      },
      transaction: {
        message: {
          serialize: () => new Uint8Array([1, 2, 3, 4]),
          isAccountSigner: (idx: number) => idx === 0,
          compiledInstructions: [{ programIdIndex: 3 }],
          getAccountKeys: () => ({
            length: 4,
            get: (i: number) =>
              i === 0
                ? new PublicKey(SOL_USER_WALLET)
                : i === 1
                  ? new PublicKey(SOL_FEE_ACCOUNT)
                  : i === 2
                    ? new PublicKey(SOL_TOKEN_MINT)
                    : new PublicKey("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4"),
          }),
        },
      },
    });

    const res = await confirmAndReconcileSolanaTrade("user_trader_1", {
      tradeId: "sol_trade_1",
      txSignature: SOL_SIG,
    });

    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data.reconciliationStatus).toBe("mismatch");
    expect(state.ledgerRows.length).toBe(0);
  });

  // Phase 1.3 Final Verification: Generated SQL constraints & Robinhood race/recovery
  it("Final Verification: 0011 & 0012 SQL migrations contain all 5 exact CHECK invariants matching schema.ts", () => {
    const sql0011 = fs.readFileSync(
      path.resolve(process.cwd(), "drizzle/0011_equal_photon.sql"),
      "utf8",
    );
    const sql0012 = fs.readFileSync(
      path.resolve(process.cwd(), "drizzle/0012_silly_vertigo.sql"),
      "utf8",
    );

    // 1. Exactly one execution reference (0011)
    expect(sql0011).toContain('CONSTRAINT "platform_fee_ledger_exec_ref_chk" CHECK');
    expect(sql0011).toContain('"solana_execution_id" IS NOT NULL');
    expect(sql0011).toContain('"evm_execution_id" IS NOT NULL');

    // 2. Network <-> execution reference pairing (0012)
    expect(sql0012).toContain('ADD CONSTRAINT "platform_fee_ledger_net_exec_chk" CHECK');
    expect(sql0012).toContain(`"network" = 'solana' AND "platform_fee_ledger"."solana_execution_id" IS NOT NULL AND "platform_fee_ledger"."evm_execution_id" IS NULL`);
    expect(sql0012).toContain(`"network" = 'robinhood' AND "platform_fee_ledger"."evm_execution_id" IS NOT NULL AND "platform_fee_ledger"."solana_execution_id" IS NULL`);

    // 3. Strictly positive integer fee_amount_raw (0012)
    expect(sql0012).toContain('ADD CONSTRAINT "platform_fee_ledger_fee_amount_chk" CHECK');
    expect(sql0012).toContain(`"fee_amount_raw" ~ '^[1-9][0-9]*$'`);

    // 4. Bounded fee_bps 0..10000 (0012)
    expect(sql0012).toContain('ADD CONSTRAINT "platform_fee_ledger_fee_bps_chk" CHECK');
    expect(sql0012).toContain(`"fee_bps" >= 0 AND "platform_fee_ledger"."fee_bps" <= 10000`);

    // 5. USD valuation status <-> nullable columns consistency (0012)
    expect(sql0012).toContain('ADD CONSTRAINT "platform_fee_ledger_valuation_chk" CHECK');
    expect(sql0012).toContain(`"usd_valuation_status" = 'unavailable' AND "platform_fee_ledger"."fee_asset_price_usd" IS NULL AND "platform_fee_ledger"."fee_usd_amount" IS NULL AND "platform_fee_ledger"."valuation_source" IS NULL AND "platform_fee_ledger"."valued_at" IS NULL`);
    expect(sql0012).toContain(`"usd_valuation_status" = 'available' AND "platform_fee_ledger"."fee_asset_price_usd" IS NOT NULL AND "platform_fee_ledger"."fee_usd_amount" IS NOT NULL AND "platform_fee_ledger"."valuation_source" IS NOT NULL AND "platform_fee_ledger"."valued_at" IS NOT NULL`);
  });

  it("Final Verification: Robinhood concurrent fail prevents ledger/activity inserts and replay refuses unverified recovery", async () => {
    const client = makeEvmPublicClient(BigInt("10000000000000000"), blockSec);
    state.simulateConcurrentFailBeforeBatch = true;

    const failRaceRes = await confirmAndReconcileEvmTrade(
      "user_trader_1",
      { network: "robinhood", tradeId: "evm_trade_1", txHash: EVM_TX_HASH },
      client,
    );
    expect(failRaceRes.ok).toBe(false);
    expect(state.evmTrade?.executionStatus).toBe("failed");
    expect(state.ledgerRows.length).toBe(0);
    expect(state.activityRows.length).toBe(0);

    // Confirmed EVM trade missing ledger & missing verified onChainFeeEth cannot return success
    state.simulateConcurrentFailBeforeBatch = false;
    state.evmTrade = {
      ...state.evmTrade,
      txHash: EVM_TX_HASH,
      executionStatus: "confirmed",
      confirmationStatus: "confirmed",
      reconciliationStatus: "reconciled",
      onChainFeeEth: null,
      confirmedAt: now,
    };

    const unrecoverable = await confirmAndReconcileEvmTrade(
      "user_trader_1",
      { network: "robinhood", tradeId: "evm_trade_1", txHash: EVM_TX_HASH },
      client,
    );
    expect(unrecoverable.ok).toBe(false);
    if (!unrecoverable.ok) expect(unrecoverable.retryable).toBe(true);
    expect(state.ledgerRows.length).toBe(0);
  });
});
