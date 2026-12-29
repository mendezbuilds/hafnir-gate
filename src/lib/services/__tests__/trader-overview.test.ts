import { getTableName, type SQL } from "drizzle-orm";
import { PgDialect, type PgColumn } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  evmTradeExecution,
  marketAsset,
  platformActivity,
  platformFeeLedger,
  solanaTradeExecution,
} from "@/lib/db/schema";
import {
  collectVerifiedExecutions,
  computeTraderOverviewSummary,
  getTraderHistoryForUser,
  getTraderOverviewForUser,
  type EvmRowWithProduct,
  type SolanaRowWithProduct,
} from "@/lib/services/trader-overview";

type RowMap = Record<string, unknown>;
type JoinedRow = Record<string, RowMap>;

const pgDialect = new PgDialect();

function evalSqlExpr(expr: SQL | undefined, tables: JoinedRow): boolean {
  if (!expr) return true;
  const { sql, params } = pgDialect.sqlToQuery(expr);

  // Tokenize PostgreSQL parameterized boolean expressions emitted by Drizzle
  // (`and`, `or`, `(`, `)`, `"table"."col"`, `$n`, `=`, `in`, `,`).
  const tokens: string[] = [];
  const re =
    /\s*(\(|\)|,|=|"(?:[^"]+)"\."(?:[^"]+)"|\$\d+|[A-Za-z_][A-Za-z0-9_]*)\s*/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(sql)) !== null) {
    if (match.index !== lastIndex) {
      throw new Error(
        `Unsupported SQL syntax in test evaluator near "${sql.slice(lastIndex)}"`,
      );
    }
    tokens.push(match[1]);
    lastIndex = re.lastIndex;
  }
  if (lastIndex !== sql.length) {
    throw new Error(
      `Unsupported trailing SQL in test evaluator: "${sql.slice(lastIndex)}"`,
    );
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = (expected?: string): string => {
    const tok = tokens[pos++];
    if (tok === undefined) {
      throw new Error(`Unexpected end of SQL: "${sql}"`);
    }
    if (expected && tok.toLowerCase() !== expected.toLowerCase()) {
      throw new Error(`Expected "${expected}" got "${tok}" in SQL: "${sql}"`);
    }
    return tok;
  };

  const resolveColumn = (ref: string): unknown => {
    const m = /^"([^"]+)"\."([^"]+)"$/.exec(ref);
    if (!m) {
      throw new Error(`Invalid column reference "${ref}" in SQL: "${sql}"`);
    }
    const row = tables[m[1]];
    if (!row) return undefined;
    return row[m[2]];
  };

  const resolveParam = (ref: string): unknown => {
    if (!/^\$\d+$/.test(ref)) {
      throw new Error(`Invalid parameter "${ref}" in SQL: "${sql}"`);
    }
    const idx = Number(ref.slice(1)) - 1;
    return params[idx];
  };

  const parsePrimary = (): boolean => {
    const tok = peek();
    if (tok === "(") {
      consume("(");
      const val = parseOr();
      consume(")");
      return val;
    }
    if (!tok || !tok.startsWith('"')) {
      throw new Error(`Expected column reference got "${tok}" in SQL: "${sql}"`);
    }
    const leftVal = resolveColumn(consume());
    const op = consume().toLowerCase();
    if (op === "=") {
      const rightTok = consume();
      const rightVal = rightTok.startsWith('"')
        ? resolveColumn(rightTok)
        : resolveParam(rightTok);
      // PostgreSQL NULL semantics: null/undefined never match via `=`.
      if (leftVal === null || leftVal === undefined) return false;
      if (rightVal === null || rightVal === undefined) return false;
      return leftVal === rightVal;
    }
    if (op === "in") {
      consume("(");
      const values: unknown[] = [];
      if (peek() !== ")") {
        values.push(resolveParam(consume()));
        while (peek() === ",") {
          consume(",");
          values.push(resolveParam(consume()));
        }
      }
      consume(")");
      if (leftVal === null || leftVal === undefined) return false;
      return values.some((v) => v !== null && v !== undefined && v === leftVal);
    }
    throw new Error(`Unsupported SQL operator "${op}" in SQL: "${sql}"`);
  };

  const parseAnd = (): boolean => {
    let result = parsePrimary();
    while (peek()?.toLowerCase() === "and") {
      consume("and");
      const next = parsePrimary();
      result = result && next;
    }
    return result;
  };

  const parseOr = (): boolean => {
    let result = parseAnd();
    while (peek()?.toLowerCase() === "or") {
      consume("or");
      const next = parseAnd();
      result = result || next;
    }
    return result;
  };

  const result = parseOr();
  if (pos !== tokens.length) {
    throw new Error(
      `Unconsumed SQL tokens starting at "${tokens[pos]}" in SQL: "${sql}"`,
    );
  }
  return result;
}

function projectRow(
  fields: Record<string, PgColumn> | undefined,
  tables: JoinedRow,
  primaryTableName: string,
): RowMap {
  if (!fields) {
    return { ...(tables[primaryTableName] ?? {}) };
  }
  const out: RowMap = {};
  for (const [alias, col] of Object.entries(fields)) {
    const colTable = getTableName(col.table);
    const colName = col.name;
    out[alias] = tables[colTable]?.[colName];
  }
  return out;
}

type SolanaVerifiedFixture = SolanaRowWithProduct & {
  userId: string;
  network?: string | null;
  ledgerNetwork?: string | null;
};

type EvmVerifiedFixture = EvmRowWithProduct & {
  userId: string;
  network?: string | null;
  ledgerNetwork?: string | null;
};

type SolanaUnconfirmedFixture = {
  id: string;
  userId: string;
  network?: string | null;
  productCategory: string;
  venue: string;
  direction: string;
  tokenMint: string;
  txSignature: string | null;
  executionStatus: string;
  confirmationStatus: string;
  reconciliationStatus: string;
  errorMessage: string | null;
  confirmedAt: Date | null;
  createdAt: Date;
};

type EvmUnconfirmedFixture = {
  id: string;
  userId: string;
  network?: string | null;
  chainId: number;
  productCategory: string;
  venue: string;
  direction: string;
  tokenAddress: string;
  txHash: string | null;
  executionStatus: string;
  confirmationStatus: string;
  reconciliationStatus: string;
  errorMessage: string | null;
  confirmedAt: Date | null;
  createdAt: Date;
};

const {
  mockSolanaVerifiedRows,
  mockEvmVerifiedRows,
  mockSolanaUnconfirmedRows,
  mockEvmUnconfirmedRows,
  mockMarketAssetRows,
  mockActivityRows,
} = vi.hoisted(() => ({
  mockSolanaVerifiedRows: [] as SolanaVerifiedFixture[],
  mockEvmVerifiedRows: [] as EvmVerifiedFixture[],
  mockSolanaUnconfirmedRows: [] as SolanaUnconfirmedFixture[],
  mockEvmUnconfirmedRows: [] as EvmUnconfirmedFixture[],
  mockMarketAssetRows: [] as Array<{
    network: string;
    address: string;
    addressNormalized: string;
    symbol: string;
    name: string;
    decimals: number;
    logoUrl: string | null;
  }>,
  mockActivityRows: [] as Array<{
    id: string;
    userId: string;
    category: string;
    eventType: string;
    title: string;
    detail: string | null;
    metadata: string | null;
    createdAt: Date;
  }>,
}));

function buildTableRows(table: unknown): RowMap[] {
  if (table === solanaTradeExecution) {
    const verified: RowMap[] = mockSolanaVerifiedRows.map((r) => ({
      id: r.id,
      user_id: r.userId,
      network: r.network === undefined ? "solana" : r.network,
      product_category: r.productCategory,
      venue: r.venue,
      direction: r.direction,
      token_mint: r.tokenMint,
      tx_signature: r.txSignature,
      execution_status: r.executionStatus,
      confirmation_status: r.confirmationStatus,
      reconciliation_status: r.reconciliationStatus,
      on_chain_fee_delta: r.onChainFeeDelta,
      usd_valuation_status: r.usdValuationStatus,
      trade_usd_amount: r.tradeUsdAmount,
      error_message: r.errorMessage,
      confirmed_at: r.confirmedAt,
      created_at: r.createdAt,
    }));
    const unconfirmed: RowMap[] = mockSolanaUnconfirmedRows.map((r) => ({
      id: r.id,
      user_id: r.userId,
      network: r.network === undefined ? "solana" : r.network,
      product_category: r.productCategory,
      venue: r.venue,
      direction: r.direction,
      token_mint: r.tokenMint,
      tx_signature: r.txSignature,
      execution_status: r.executionStatus,
      confirmation_status: r.confirmationStatus,
      reconciliation_status: r.reconciliationStatus,
      error_message: r.errorMessage,
      confirmed_at: r.confirmedAt,
      created_at: r.createdAt,
    }));
    return [...verified, ...unconfirmed];
  }
  if (table === evmTradeExecution) {
    const verified: RowMap[] = mockEvmVerifiedRows.map((r) => ({
      id: r.id,
      user_id: r.userId,
      network: r.network === undefined ? "robinhood" : r.network,
      chain_id: r.chainId,
      product_category: r.productCategory,
      venue: r.venue,
      direction: r.direction,
      token_address: r.tokenAddress,
      tx_hash: r.txHash,
      actual_input_amount: r.actualInputAmount,
      actual_output_amount: r.actualOutputAmount,
      on_chain_fee_eth: r.onChainFeeEth,
      execution_status: r.executionStatus,
      confirmation_status: r.confirmationStatus,
      reconciliation_status: r.reconciliationStatus,
      usd_valuation_status: r.usdValuationStatus,
      trade_usd_amount: r.tradeUsdAmount,
      error_message: r.errorMessage,
      confirmed_at: r.confirmedAt,
      created_at: r.createdAt,
    }));
    const unconfirmed: RowMap[] = mockEvmUnconfirmedRows.map((r) => ({
      id: r.id,
      user_id: r.userId,
      network: r.network === undefined ? "robinhood" : r.network,
      chain_id: r.chainId,
      product_category: r.productCategory,
      venue: r.venue,
      direction: r.direction,
      token_address: r.tokenAddress,
      tx_hash: r.txHash,
      execution_status: r.executionStatus,
      confirmation_status: r.confirmationStatus,
      reconciliation_status: r.reconciliationStatus,
      error_message: r.errorMessage,
      confirmed_at: r.confirmedAt,
      created_at: r.createdAt,
    }));
    return [...verified, ...unconfirmed];
  }
  if (table === platformFeeLedger) {
    const solLedgers: RowMap[] = mockSolanaVerifiedRows.map((r) => ({
      id: `ledger_${r.id}`,
      solana_execution_id: r.id,
      evm_execution_id: null,
      network: r.ledgerNetwork === undefined ? "solana" : r.ledgerNetwork,
      reconciliation_status: r.ledgerReconciliationStatus,
      fee_amount_raw: r.ledgerFeeAmountRaw,
      fee_usd_amount: r.ledgerFeeUsdAmount,
      usd_valuation_status: r.ledgerUsdValuationStatus,
      audit_metadata: r.ledgerAuditMetadata,
    }));
    const evmLedgers: RowMap[] = mockEvmVerifiedRows.map((r) => ({
      id: `ledger_${r.id}`,
      solana_execution_id: null,
      evm_execution_id: r.id,
      network: r.ledgerNetwork === undefined ? "robinhood" : r.ledgerNetwork,
      reconciliation_status: r.ledgerReconciliationStatus,
      fee_amount_raw: r.ledgerFeeAmountRaw,
      fee_usd_amount: r.ledgerFeeUsdAmount,
      usd_valuation_status: r.ledgerUsdValuationStatus,
    }));
    return [...solLedgers, ...evmLedgers];
  }
  if (table === marketAsset) {
    return mockMarketAssetRows.map((r) => ({
      network: r.network,
      address: r.address,
      address_normalized: r.addressNormalized,
      symbol: r.symbol,
      name: r.name,
      decimals: r.decimals,
      logo_url: r.logoUrl,
    }));
  }
  if (table === platformActivity) {
    return mockActivityRows.map((r) => ({
      id: r.id,
      userId: r.userId,
      user_id: r.userId,
      category: r.category,
      eventType: r.eventType,
      event_type: r.eventType,
      title: r.title,
      detail: r.detail,
      metadata: r.metadata,
      createdAt: r.createdAt,
      created_at: r.createdAt,
    }));
  }
  return [];
}

function makeQueryResult(rows: unknown[]) {
  const p = Promise.resolve(rows) as Promise<unknown[]> & {
    orderBy: () => typeof p;
    limit: (n: number) => typeof p;
  };
  p.orderBy = () => p;
  p.limit = (n: number) => makeQueryResult(rows.slice(0, n));
  return p;
}

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    select: (fields?: Record<string, PgColumn>) => ({
      from: (table: unknown) => {
        const baseName = getTableName(
          table as Parameters<typeof getTableName>[0],
        );
        const baseRows = buildTableRows(table);

        return {
          innerJoin: (joinTable: unknown, onExpr: SQL) => ({
            where: (whereExpr: SQL) => {
              const joinName = getTableName(
                joinTable as Parameters<typeof getTableName>[0],
              );
              const joinRows = buildTableRows(joinTable);
              const matched: RowMap[] = [];
              for (const bRow of baseRows) {
                for (const jRow of joinRows) {
                  const ctx: JoinedRow = {
                    [baseName]: bRow,
                    [joinName]: jRow,
                  };
                  if (evalSqlExpr(onExpr, ctx) && evalSqlExpr(whereExpr, ctx)) {
                    matched.push(projectRow(fields, ctx, baseName));
                  }
                }
              }
              return makeQueryResult(matched);
            },
          }),
          where: (whereExpr: SQL) => {
            const matched: RowMap[] = [];
            for (const bRow of baseRows) {
              const ctx: JoinedRow = { [baseName]: bRow };
              if (evalSqlExpr(whereExpr, ctx)) {
                matched.push(projectRow(fields, ctx, baseName));
              }
            }
            return makeQueryResult(matched);
          },
        };
      },
    }),
  }),
}));

function makeSolanaVerified(
  overrides: Partial<SolanaVerifiedFixture> = {},
): SolanaVerifiedFixture {
  return {
    userId: "user_alpha",
    network: "solana",
    ledgerNetwork: "solana",
    id: "sol_1",
    productCategory: "spot",
    venue: "jupiter",
    direction: "buy",
    tokenMint: "MintABC11111111111111111111111111111111111",
    txSignature: "5sig1111111111111111111111111111111111111111",
    executionStatus: "confirmed",
    confirmationStatus: "confirmed",
    reconciliationStatus: "reconciled",
    onChainFeeDelta: "10000000",
    usdValuationStatus: "available",
    tradeUsdAmount: "150.00000000",
    errorMessage: null,
    confirmedAt: new Date("2026-12-01T10:00:00.000Z"),
    createdAt: new Date("2026-12-01T09:59:00.000Z"),
    ledgerReconciliationStatus: "reconciled",
    ledgerFeeAmountRaw: "10000000",
    ledgerFeeUsdAmount: "1.50000000",
    ledgerUsdValuationStatus: "available",
    ledgerAuditMetadata: JSON.stringify({
      verifiedGrossSolAmount: "1000000000",
    }),
    ...overrides,
  };
}

function makeEvmVerified(
  overrides: Partial<EvmVerifiedFixture> = {},
): EvmVerifiedFixture {
  return {
    userId: "user_alpha",
    network: "robinhood",
    ledgerNetwork: "robinhood",
    id: "evm_1",
    chainId: 4663,
    productCategory: "trench",
    venue: "uniswap_v3",
    direction: "sell",
    tokenAddress: "0xAbCdEf0000000000000000000000000000000001",
    txHash: "0xHash1111111111111111111111111111111111111",
    actualInputAmount: "500000000000000000",
    actualOutputAmount: "198000000000000000",
    onChainFeeEth: "2000000000000000",
    executionStatus: "confirmed",
    confirmationStatus: "confirmed",
    reconciliationStatus: "reconciled",
    usdValuationStatus: "available",
    tradeUsdAmount: "400.00000000",
    errorMessage: null,
    confirmedAt: new Date("2026-12-02T12:00:00.000Z"),
    createdAt: new Date("2026-12-02T11:59:00.000Z"),
    ledgerReconciliationStatus: "reconciled",
    ledgerFeeAmountRaw: "2000000000000000",
    ledgerFeeUsdAmount: "4.00000000",
    ledgerUsdValuationStatus: "available",
    ...overrides,
  };
}

describe("Phase 3.2: Trader Overview & History Service", () => {
  beforeEach(() => {
    mockSolanaVerifiedRows.length = 0;
    mockEvmVerifiedRows.length = 0;
    mockSolanaUnconfirmedRows.length = 0;
    mockEvmUnconfirmedRows.length = 0;
    mockMarketAssetRows.length = 0;
    mockActivityRows.length = 0;
  });

  it("excludes prepared, failed, unconfirmed, mismatch, and perp records", () => {
    const solValid = makeSolanaVerified({ id: "sol_ok" });
    const solPrepared = makeSolanaVerified({
      id: "sol_prep",
      txSignature: "5sigPrep",
      executionStatus: "prepared",
      confirmationStatus: "unconfirmed",
      reconciliationStatus: "pending",
    });
    const solFailed = makeSolanaVerified({
      id: "sol_fail",
      txSignature: "5sigFail",
      executionStatus: "failed",
      confirmationStatus: "failed",
      reconciliationStatus: "failed",
    });
    const solMismatch = makeSolanaVerified({
      id: "sol_mismatch",
      txSignature: "5sigMis",
      reconciliationStatus: "mismatch",
    });
    const solPerp = makeSolanaVerified({
      id: "sol_perp",
      txSignature: "5sigPerp",
      productCategory: "perp",
    });
    const evmFailed = makeEvmVerified({
      id: "evm_fail",
      txHash: "0xFail",
      executionStatus: "failed",
    });

    const verified = collectVerifiedExecutions({
      solanaRows: [solValid, solPrepared, solFailed, solMismatch, solPerp],
      evmRows: [evmFailed],
    });

    expect(verified).toHaveLength(1);
    expect(verified[0]?.tradeId).toBe("sol_ok");
  });

  it("prevents duplicate counting by tradeId and txReference across chains", () => {
    const s1 = makeSolanaVerified({ id: "sol_dup", txSignature: "5sigSame" });
    const s2 = makeSolanaVerified({ id: "sol_dup", txSignature: "5sigOther" });
    const s3 = makeSolanaVerified({ id: "sol_other", txSignature: "5sigSame" });

    const e1 = makeEvmVerified({
      id: "evm_dup",
      txHash: "0xABCDEF",
    });
    const e2 = makeEvmVerified({
      id: "evm_other",
      txHash: "0xabcdef",
    });

    const verified = collectVerifiedExecutions({
      solanaRows: [s1, s2, s3],
      evmRows: [e1, e2],
    });

    expect(verified).toHaveLength(2);
    expect(verified.map((v) => v.tradeId)).toEqual(["sol_dup", "evm_dup"]);
  });

  it("aggregates BUY/SELL, Spots/Trenches, chains, and fees accurately", () => {
    const verified = collectVerifiedExecutions({
      solanaRows: [
        makeSolanaVerified({
          id: "sol_buy_spot",
          productCategory: "spot",
          direction: "buy",
          tradeUsdAmount: "150.00000000",
          ledgerFeeAmountRaw: "10000000",
          ledgerFeeUsdAmount: "1.50000000",
        }),
      ],
      evmRows: [
        makeEvmVerified({
          id: "evm_sell_trench",
          productCategory: "trench",
          direction: "sell",
          tradeUsdAmount: "400.00000000",
          ledgerFeeAmountRaw: "2000000000000000",
          ledgerFeeUsdAmount: "4.00000000",
        }),
      ],
    });

    const overview = computeTraderOverviewSummary({ verified });

    expect(overview.totalConfirmedTradesCount).toBe(2);
    expect(overview.totalQualifyingVolumeUsd).toBe("550.00000000");
    expect(overview.totalVolumeValuationStatus).toBe("available");

    expect(overview.activityBySide.buy.confirmedTradesCount).toBe(1);
    expect(overview.activityBySide.buy.volumeUsd).toBe("150.00000000");
    expect(overview.activityBySide.sell.confirmedTradesCount).toBe(1);
    expect(overview.activityBySide.sell.volumeUsd).toBe("400.00000000");

    expect(overview.byProduct.spots.confirmedTradesCount).toBe(1);
    expect(overview.byProduct.spots.volumeUsd).toBe("150.00000000");
    expect(overview.byProduct.trenches.confirmedTradesCount).toBe(1);
    expect(overview.byProduct.trenches.volumeUsd).toBe("400.00000000");

    expect(overview.byChain.solana.confirmedTradesCount).toBe(1);
    expect(overview.byChain.solana.volumeRaw).toBe("1000000000");
    expect(overview.byChain.robinhood.confirmedTradesCount).toBe(1);
    expect(overview.byChain.robinhood.volumeRaw).toBe("200000000000000000");

    expect(overview.fees.totalFeesPaidUsd).toBe("5.50000000");
    expect(overview.fees.byChain.solana.feesPaidRaw).toBe("10000000");
    expect(overview.fees.byChain.robinhood.feesPaidRaw).toBe(
      "2000000000000000",
    );
    expect(overview.rewards.status).toBe("unavailable");
  });

  it("distinguishes unavailable USD valuation from zero values", () => {
    const emptyOverview = computeTraderOverviewSummary({ verified: [] });
    expect(emptyOverview.totalConfirmedTradesCount).toBe(0);
    expect(emptyOverview.totalQualifyingVolumeUsd).toBe("0.00000000");
    expect(emptyOverview.totalVolumeValuationStatus).toBe("zero");
    expect(emptyOverview.fees.totalFeesPaidUsd).toBe("0.00000000");
    expect(emptyOverview.fees.valuationStatus).toBe("zero");

    const unvalued = collectVerifiedExecutions({
      solanaRows: [
        makeSolanaVerified({
          usdValuationStatus: "unavailable",
          tradeUsdAmount: null,
          ledgerUsdValuationStatus: "unavailable",
          ledgerFeeUsdAmount: null,
        }),
      ],
      evmRows: [],
    });

    const unvaluedOverview = computeTraderOverviewSummary({
      verified: unvalued,
    });
    expect(unvaluedOverview.totalConfirmedTradesCount).toBe(1);
    expect(unvaluedOverview.totalQualifyingVolumeUsd).toBeNull();
    expect(unvaluedOverview.totalVolumeValuationStatus).toBe("unavailable");
    expect(unvaluedOverview.fees.totalFeesPaidUsd).toBeNull();
    expect(unvaluedOverview.fees.valuationStatus).toBe("unavailable");
  });

  it("enforces user isolation and enriches paginated history with token metadata", async () => {
    mockSolanaVerifiedRows.push(
      makeSolanaVerified({
        userId: "user_alpha",
        id: "sol_a1",
        txSignature: "5sigA1",
      }),
      makeSolanaVerified({
        userId: "user_beta",
        id: "sol_b1",
        txSignature: "5sigB1",
      }),
    );
    mockEvmVerifiedRows.push(
      makeEvmVerified({
        userId: "user_alpha",
        id: "evm_a1",
        txHash: "0xEvmA1",
      }),
    );
    mockSolanaUnconfirmedRows.push({
      id: "sol_failed_a",
      userId: "user_alpha",
      productCategory: "spot",
      venue: "jupiter",
      direction: "buy",
      tokenMint: "MintABC11111111111111111111111111111111111",
      txSignature: null,
      executionStatus: "failed",
      confirmationStatus: "failed",
      reconciliationStatus: "failed",
      errorMessage: "Slippage exceeded",
      confirmedAt: null,
      createdAt: new Date("2026-12-03T10:00:00.000Z"),
    });
    mockMarketAssetRows.push({
      network: "solana",
      address: "MintABC11111111111111111111111111111111111",
      addressNormalized: "MintABC11111111111111111111111111111111111",
      symbol: "ALPHA",
      name: "Alpha Token",
      decimals: 6,
      logoUrl: null,
    });

    const overview = await getTraderOverviewForUser("user_alpha");
    expect(overview.totalConfirmedTradesCount).toBe(2);
    expect(overview.totalQualifyingVolumeUsd).toBe("550.00000000");

    const confirmedPage1 = await getTraderHistoryForUser("user_alpha", {
      page: 1,
      limit: 1,
      network: "all",
      product: "all",
      side: "all",
      status: "confirmed",
      sort: "newest",
    });
    expect(confirmedPage1.pagination).toEqual({
      page: 1,
      limit: 1,
      total: 2,
      totalPages: 2,
      hasMore: true,
    });
    expect(confirmedPage1.items[0]?.tradeId).toBe("evm_a1");
    expect(confirmedPage1.items[0]?.qualifiesForVolume).toBe(true);

    const confirmedPage2 = await getTraderHistoryForUser("user_alpha", {
      page: 2,
      limit: 1,
      network: "all",
      product: "all",
      side: "all",
      status: "confirmed",
      sort: "newest",
    });
    expect(confirmedPage2.items[0]?.tradeId).toBe("sol_a1");
    expect(confirmedPage2.items[0]?.token.symbol).toBe("ALPHA");
    expect(confirmedPage2.pagination.hasMore).toBe(false);

    const allWithFailed = await getTraderHistoryForUser("user_alpha", {
      page: 1,
      limit: 10,
      network: "all",
      product: "all",
      side: "all",
      status: "all",
      sort: "newest",
    });
    expect(allWithFailed.pagination.total).toBe(3);
    const failedItem = allWithFailed.items.find(
      (i) => i.tradeId === "sol_failed_a",
    );
    expect(failedItem?.qualifiesForVolume).toBe(false);
    expect(failedItem?.actualVolumeRaw).toBeNull();
    expect(failedItem?.feesPaidRaw).toBeNull();

    const betaOverview = await getTraderOverviewForUser("user_beta");
    expect(betaOverview.totalConfirmedTradesCount).toBe(1);
    expect(betaOverview.totalQualifyingVolumeUsd).toBe("150.00000000");
  });
});

describe("Phase 1B-A: Execution & Fee-Ledger Network Matching", () => {
  beforeEach(() => {
    mockSolanaVerifiedRows.length = 0;
    mockEvmVerifiedRows.length = 0;
    mockSolanaUnconfirmedRows.length = 0;
    mockEvmUnconfirmedRows.length = 0;
    mockMarketAssetRows.length = 0;
    mockActivityRows.length = 0;
  });

  it("includes matched Solana records and excludes mismatched, missing, or unsupported execution/ledger networks", async () => {
    mockSolanaVerifiedRows.push(
      // Valid matched Mainnet record
      makeSolanaVerified({
        id: "sol_matched",
        txSignature: "5sigMatchedSol",
        network: "solana",
        ledgerNetwork: "solana",
        tradeUsdAmount: "200.00000000",
        ledgerFeeAmountRaw: "20000000",
        ledgerFeeUsdAmount: "2.00000000",
      }),
      // Mismatched execution networks paired with Mainnet fee-ledger rows
      makeSolanaVerified({
        id: "sol_exec_devnet",
        txSignature: "5sigExecDevnet",
        network: "solana-devnet",
        ledgerNetwork: "solana",
      }),
      makeSolanaVerified({
        id: "sol_exec_robinhood",
        txSignature: "5sigExecRh",
        network: "robinhood",
        ledgerNetwork: "solana",
      }),
      // Mismatched fee-ledger networks paired with Mainnet execution rows
      makeSolanaVerified({
        id: "sol_ledger_devnet",
        txSignature: "5sigLedgerDevnet",
        network: "solana",
        ledgerNetwork: "solana-devnet",
      }),
      makeSolanaVerified({
        id: "sol_ledger_robinhood",
        txSignature: "5sigLedgerRh",
        network: "solana",
        ledgerNetwork: "robinhood",
      }),
      // Missing, empty, and unsupported execution network values (fail closed)
      makeSolanaVerified({
        id: "sol_exec_null",
        txSignature: "5sigExecNull",
        network: null,
        ledgerNetwork: "solana",
      }),
      makeSolanaVerified({
        id: "sol_exec_empty",
        txSignature: "5sigExecEmpty",
        network: "",
        ledgerNetwork: "solana",
      }),
      makeSolanaVerified({
        id: "sol_exec_unknown",
        txSignature: "5sigExecUnknown",
        network: "solana-testnet",
        ledgerNetwork: "solana",
      }),
      makeSolanaVerified({
        id: "sol_ledger_null",
        txSignature: "5sigLedgerNull",
        network: "solana",
        ledgerNetwork: null,
      }),
    );

    const overview = await getTraderOverviewForUser("user_alpha");
    expect(overview.totalConfirmedTradesCount).toBe(1);
    expect(overview.totalQualifyingVolumeUsd).toBe("200.00000000");
    expect(overview.byChain.solana.confirmedTradesCount).toBe(1);
    expect(overview.byChain.robinhood.confirmedTradesCount).toBe(0);
    expect(overview.fees.totalFeesPaidUsd).toBe("2.00000000");
    expect(overview.fees.byChain.solana.feesPaidRaw).toBe("20000000");

    const history = await getTraderHistoryForUser("user_alpha", {
      page: 1,
      limit: 20,
      network: "solana",
      product: "all",
      side: "all",
      status: "confirmed",
      sort: "newest",
    });
    expect(history.items.map((item) => item.tradeId)).toEqual(["sol_matched"]);
  });

  it("includes matched Robinhood records and excludes mismatched, missing, or unsupported execution/ledger networks", async () => {
    mockEvmVerifiedRows.push(
      // Valid matched Mainnet record
      makeEvmVerified({
        id: "evm_matched",
        txHash: "0xMatchedRh",
        network: "robinhood",
        ledgerNetwork: "robinhood",
        chainId: 4663,
        tradeUsdAmount: "350.00000000",
        ledgerFeeAmountRaw: "3500000000000000",
        ledgerFeeUsdAmount: "3.50000000",
      }),
      // Mismatched execution networks paired with Robinhood Mainnet fee-ledger rows
      makeEvmVerified({
        id: "evm_exec_testnet",
        txHash: "0xExecTestnet",
        network: "robinhood-testnet",
        ledgerNetwork: "robinhood",
        chainId: 46630,
      }),
      makeEvmVerified({
        id: "evm_exec_ethereum",
        txHash: "0xExecEth",
        network: "ethereum",
        ledgerNetwork: "robinhood",
        chainId: 1,
      }),
      makeEvmVerified({
        id: "evm_exec_solana",
        txHash: "0xExecSol",
        network: "solana",
        ledgerNetwork: "robinhood",
      }),
      // Mismatched fee-ledger networks paired with Robinhood execution rows
      makeEvmVerified({
        id: "evm_ledger_testnet",
        txHash: "0xLedgerTestnet",
        network: "robinhood",
        ledgerNetwork: "robinhood-testnet",
      }),
      makeEvmVerified({
        id: "evm_ledger_solana",
        txHash: "0xLedgerSol",
        network: "robinhood",
        ledgerNetwork: "solana",
      }),
      // Missing, empty, and unsupported execution network values (fail closed)
      makeEvmVerified({
        id: "evm_exec_null",
        txHash: "0xExecNull",
        network: null,
        ledgerNetwork: "robinhood",
      }),
      makeEvmVerified({
        id: "evm_exec_empty",
        txHash: "0xExecEmpty",
        network: "",
        ledgerNetwork: "robinhood",
      }),
      makeEvmVerified({
        id: "evm_exec_chain_id_str",
        txHash: "0xExec4663",
        network: "4663",
        ledgerNetwork: "robinhood",
      }),
      makeEvmVerified({
        id: "evm_ledger_null",
        txHash: "0xLedgerNull",
        network: "robinhood",
        ledgerNetwork: null,
      }),
    );

    const overview = await getTraderOverviewForUser("user_alpha");
    expect(overview.totalConfirmedTradesCount).toBe(1);
    expect(overview.totalQualifyingVolumeUsd).toBe("350.00000000");
    expect(overview.byChain.robinhood.confirmedTradesCount).toBe(1);
    expect(overview.byChain.solana.confirmedTradesCount).toBe(0);
    expect(overview.fees.totalFeesPaidUsd).toBe("3.50000000");
    expect(overview.fees.byChain.robinhood.feesPaidRaw).toBe(
      "3500000000000000",
    );

    const history = await getTraderHistoryForUser("user_alpha", {
      page: 1,
      limit: 20,
      network: "robinhood",
      product: "all",
      side: "all",
      status: "confirmed",
      sort: "newest",
    });
    expect(history.items.map((item) => item.tradeId)).toEqual(["evm_matched"]);
  });

  it("excludes mismatched, missing, and unsupported networks from unconfirmed history queries across both chains", async () => {
    const baseTime = new Date("2026-12-03T10:00:00.000Z");
    mockSolanaUnconfirmedRows.push(
      {
        id: "sol_unconf_ok",
        userId: "user_alpha",
        network: "solana",
        productCategory: "spot",
        venue: "jupiter",
        direction: "buy",
        tokenMint: "MintABC11111111111111111111111111111111111",
        txSignature: null,
        executionStatus: "failed",
        confirmationStatus: "failed",
        reconciliationStatus: "failed",
        errorMessage: "Slippage exceeded",
        confirmedAt: null,
        createdAt: baseTime,
      },
      {
        id: "sol_unconf_devnet",
        userId: "user_alpha",
        network: "solana-devnet",
        productCategory: "spot",
        venue: "meteora_dbc",
        direction: "buy",
        tokenMint: "MintDev11111111111111111111111111111111111",
        txSignature: null,
        executionStatus: "failed",
        confirmationStatus: "failed",
        reconciliationStatus: "failed",
        errorMessage: "Devnet failure",
        confirmedAt: null,
        createdAt: baseTime,
      },
      {
        id: "sol_unconf_null",
        userId: "user_alpha",
        network: null,
        productCategory: "spot",
        venue: "jupiter",
        direction: "buy",
        tokenMint: "MintNull1111111111111111111111111111111111",
        txSignature: null,
        executionStatus: "prepared",
        confirmationStatus: "unconfirmed",
        reconciliationStatus: "pending",
        errorMessage: null,
        confirmedAt: null,
        createdAt: baseTime,
      },
    );
    mockEvmUnconfirmedRows.push(
      {
        id: "evm_unconf_ok",
        userId: "user_alpha",
        network: "robinhood",
        chainId: 4663,
        productCategory: "spot",
        venue: "uniswap_v3",
        direction: "sell",
        tokenAddress: "0xAbCdEf0000000000000000000000000000000001",
        txHash: null,
        executionStatus: "failed",
        confirmationStatus: "failed",
        reconciliationStatus: "failed",
        errorMessage: "Reverted",
        confirmedAt: null,
        createdAt: baseTime,
      },
      {
        id: "evm_unconf_testnet",
        userId: "user_alpha",
        network: "robinhood-testnet",
        chainId: 46630,
        productCategory: "spot",
        venue: "uniswap_v3",
        direction: "sell",
        tokenAddress: "0xAbCdEf0000000000000000000000000000000002",
        txHash: null,
        executionStatus: "failed",
        confirmationStatus: "failed",
        reconciliationStatus: "failed",
        errorMessage: "Testnet failure",
        confirmedAt: null,
        createdAt: baseTime,
      },
      {
        id: "evm_unconf_empty",
        userId: "user_alpha",
        network: "",
        chainId: 4663,
        productCategory: "spot",
        venue: "uniswap_v3",
        direction: "buy",
        tokenAddress: "0xAbCdEf0000000000000000000000000000000003",
        txHash: null,
        executionStatus: "prepared",
        confirmationStatus: "unconfirmed",
        reconciliationStatus: "pending",
        errorMessage: null,
        confirmedAt: null,
        createdAt: baseTime,
      },
    );

    const history = await getTraderHistoryForUser("user_alpha", {
      page: 1,
      limit: 20,
      network: "all",
      product: "all",
      side: "all",
      status: "all",
      sort: "newest",
    });

    expect(history.items.map((i) => i.tradeId).sort()).toEqual([
      "evm_unconf_ok",
      "sol_unconf_ok",
    ]);
  });

  it("fails closed when all records have mismatched or invalid networks, returning zero overview totals", async () => {
    mockSolanaVerifiedRows.push(
      makeSolanaVerified({
        id: "sol_bad",
        network: "solana-devnet",
        ledgerNetwork: "solana",
      }),
    );
    mockEvmVerifiedRows.push(
      makeEvmVerified({
        id: "evm_bad",
        network: "robinhood-testnet",
        ledgerNetwork: "robinhood",
        chainId: 46630,
      }),
    );

    const overview = await getTraderOverviewForUser("user_alpha");
    expect(overview.totalConfirmedTradesCount).toBe(0);
    expect(overview.totalQualifyingVolumeUsd).toBe("0.00000000");
    expect(overview.totalVolumeValuationStatus).toBe("zero");
    expect(overview.fees.totalFeesPaidUsd).toBe("0.00000000");
    expect(overview.fees.valuationStatus).toBe("zero");
    expect(overview.byChain.solana.confirmedTradesCount).toBe(0);
    expect(overview.byChain.robinhood.confirmedTradesCount).toBe(0);
  });
});
