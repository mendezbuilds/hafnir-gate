import { and, desc, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import {
  evmTradeExecution,
  marketAsset,
  platformActivity,
  platformFeeLedger,
  solanaTradeExecution,
} from "@/lib/db/schema";
import { type ActivityCategory, parseActivityMetadata } from "@/lib/services/activity";
import { formatScaledUsd } from "@/lib/services/fee-ledger";
import {
  type EvmExecutionCandidate,
  normalizeVerifiedEvmExecution,
  normalizeVerifiedSolanaExecution,
  type SolanaExecutionCandidate,
} from "@/lib/services/financial-aggregates";

const USD_SCALE = BigInt(100_000_000); // 1e8

export type SupportedNetwork = "solana" | "robinhood";
export type SupportedProduct = "spot" | "trench";
export type TradeSide = "buy" | "sell";
export type ValuationStatus = "zero" | "available" | "partial" | "unavailable";

export const traderHistoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  network: z.enum(["all", "solana", "robinhood"]).default("all"),
  product: z.enum(["all", "spot", "trench"]).default("all"),
  side: z.enum(["all", "buy", "sell"]).default("all"),
  status: z.enum(["confirmed", "prepared", "failed", "all"]).default("confirmed"),
  sort: z.enum(["newest", "oldest"]).default("newest"),
});

export type TraderHistoryQuery = z.infer<typeof traderHistoryQuerySchema>;

export interface VerifiedExecutionRecord {
  tradeId: string;
  network: SupportedNetwork;
  chainId: number | null;
  productCategory: SupportedProduct;
  venue: string;
  direction: TradeSide;
  tokenAddress: string;
  txReference: string;
  actualVolumeRaw: string | null;
  amountAssetSymbol: "WSOL" | "ETH";
  amountAssetDecimals: 9 | 18;
  feeAmountRaw: string;
  feeAssetSymbol: "WSOL" | "ETH";
  feeAssetDecimals: 9 | 18;
  tradeUsdAmount: string | null;
  feeUsdAmount: string | null;
  executionStatus: "confirmed";
  confirmationStatus: "confirmed";
  reconciliationStatus: "reconciled";
  confirmedAt: string;
  createdAt: string;
}

export interface UnconfirmedExecutionRecord {
  tradeId: string;
  network: SupportedNetwork;
  chainId: number | null;
  productCategory: SupportedProduct;
  venue: string;
  direction: TradeSide;
  tokenAddress: string;
  txReference: string | null;
  amountAssetSymbol: "WSOL" | "ETH";
  amountAssetDecimals: 9 | 18;
  feeAssetSymbol: "WSOL" | "ETH";
  feeAssetDecimals: 9 | 18;
  executionStatus: string;
  confirmationStatus: string;
  reconciliationStatus: string;
  errorMessage: string | null;
  confirmedAt: string | null;
  createdAt: string;
}

export interface ChainVolumeMetrics {
  network: SupportedNetwork;
  confirmedTradesCount: number;
  volumeRaw: string | null;
  volumeAssetSymbol: "WSOL" | "ETH";
  volumeAssetDecimals: 9 | 18;
  volumeUsd: string | null;
  volumeValuationStatus: ValuationStatus;
  feesPaidRaw: string;
  feesPaidUsd: string | null;
  feesValuationStatus: ValuationStatus;
}

export interface ProductVolumeMetrics {
  product: SupportedProduct;
  label: "Spots" | "Trenches";
  confirmedTradesCount: number;
  volumeUsd: string | null;
  volumeValuationStatus: ValuationStatus;
  feesPaidUsd: string | null;
  feesValuationStatus: ValuationStatus;
}

export interface SideActivityMetrics {
  side: TradeSide;
  confirmedTradesCount: number;
  volumeUsd: string | null;
  volumeValuationStatus: ValuationStatus;
  byChain: {
    solana: {
      confirmedTradesCount: number;
      volumeRaw: string | null;
      volumeUsd: string | null;
      volumeValuationStatus: ValuationStatus;
    };
    robinhood: {
      confirmedTradesCount: number;
      volumeRaw: string | null;
      volumeUsd: string | null;
      volumeValuationStatus: ValuationStatus;
    };
  };
}

export interface TraderOverviewResponse {
  totalQualifyingVolumeUsd: string | null;
  totalVolumeValuationStatus: ValuationStatus;
  totalConfirmedTradesCount: number;
  activityBySide: {
    buy: SideActivityMetrics;
    sell: SideActivityMetrics;
  };
  byProduct: {
    spots: ProductVolumeMetrics;
    trenches: ProductVolumeMetrics;
  };
  byChain: {
    solana: ChainVolumeMetrics;
    robinhood: ChainVolumeMetrics;
  };
  fees: {
    totalFeesPaidUsd: string | null;
    valuationStatus: ValuationStatus;
    byChain: {
      solana: {
        feesPaidRaw: string;
        feesPaidUsd: string | null;
        assetSymbol: "WSOL";
        decimals: 9;
        valuationStatus: ValuationStatus;
      };
      robinhood: {
        feesPaidRaw: string;
        feesPaidUsd: string | null;
        assetSymbol: "ETH";
        decimals: 18;
        valuationStatus: ValuationStatus;
      };
    };
  };
  rewards: {
    status: "unavailable";
    reason: string;
    claimableUsd: null;
    totalEarnedUsd: null;
  };
  recentTrades: TraderHistoryItem[];
  recentActivity: Array<{
    id: string;
    category: ActivityCategory;
    eventType: string;
    title: string;
    detail: string | null;
    metadata: Record<string, unknown> | null;
    createdAt: string;
  }>;
}

export interface TraderHistoryTokenInfo {
  address: string;
  symbol: string | null;
  name: string | null;
  decimals: number | null;
  logoUrl: string | null;
}

export interface TraderHistoryItem {
  tradeId: string;
  network: SupportedNetwork;
  chainId: number | null;
  productCategory: SupportedProduct;
  venue: string;
  side: TradeSide;
  token: TraderHistoryTokenInfo;
  txSignature: string | null;
  executionStatus: string;
  confirmationStatus: string;
  reconciliationStatus: string;
  qualifiesForVolume: boolean;
  actualVolumeRaw: string | null;
  amountAssetSymbol: "WSOL" | "ETH";
  amountAssetDecimals: 9 | 18;
  actualNotionalUsd: string | null;
  feesPaidRaw: string | null;
  feeAssetSymbol: "WSOL" | "ETH";
  feeAssetDecimals: 9 | 18;
  feesPaidUsd: string | null;
  errorMessage: string | null;
  executedAt: string;
  confirmedAt: string | null;
  createdAt: string;
}

export interface TraderHistoryResponse {
  items: TraderHistoryItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
  filters: TraderHistoryQuery;
}

export interface SolanaRowWithProduct extends SolanaExecutionCandidate {
  productCategory: string;
  venue: string;
  errorMessage: string | null;
}

export interface EvmRowWithProduct extends EvmExecutionCandidate {
  chainId: number;
  productCategory: string;
  venue: string;
  errorMessage: string | null;
}

function parseNumericToScaledBigInt(val: string | null | undefined): bigint {
  if (!val) return BigInt(0);
  const trimmed = val.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return BigInt(0);
  const [whole, frac = ""] = trimmed.split(".");
  const paddedFrac = frac.padEnd(8, "0").slice(0, 8);
  return BigInt(whole) * USD_SCALE + BigInt(paddedFrac);
}

function toIso(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function isSupportedProduct(val: string): val is SupportedProduct {
  return val === "spot" || val === "trench";
}

function summarizeUsd(
  totalCount: number,
  values: Array<string | null>,
): { usd: string | null; status: ValuationStatus } {
  if (totalCount === 0) {
    return { usd: "0.00000000", status: "zero" };
  }
  let valuedCount = 0;
  let sum = BigInt(0);
  for (const v of values) {
    if (v !== null) {
      valuedCount += 1;
      sum += parseNumericToScaledBigInt(v);
    }
  }
  if (valuedCount === 0) {
    return { usd: null, status: "unavailable" };
  }
  if (valuedCount < totalCount) {
    return { usd: formatScaledUsd(sum), status: "partial" };
  }
  return { usd: formatScaledUsd(sum), status: "available" };
}

function summarizeRaw(
  totalCount: number,
  values: Array<string | null>,
): string | null {
  if (totalCount === 0) return "0";
  let sum = BigInt(0);
  for (const v of values) {
    if (v === null) return null;
    sum += BigInt(v);
  }
  return sum.toString();
}

/**
 * Normalizes and deduplicates verified/reconciled Solana and EVM executions.
 * Never counts prepared, failed, unconfirmed, or legacy rows, and prevents
 * duplicate counting by both `(network, tradeId)` and `(network, txReference)`.
 */
export function collectVerifiedExecutions(params: {
  solanaRows: SolanaRowWithProduct[];
  evmRows: EvmRowWithProduct[];
}): VerifiedExecutionRecord[] {
  const seenIds = new Set<string>();
  const seenTxRefs = new Set<string>();
  const verified: VerifiedExecutionRecord[] = [];

  for (const row of params.solanaRows) {
    if (!isSupportedProduct(row.productCategory)) continue;
    const norm = normalizeVerifiedSolanaExecution(row);
    if (!norm) continue;

    const idKey = `solana:${norm.tradeId}`;
    const txKey = `solana:${norm.txReference}`;
    if (seenIds.has(idKey) || seenTxRefs.has(txKey)) continue;
    seenIds.add(idKey);
    seenTxRefs.add(txKey);

    verified.push({
      tradeId: norm.tradeId,
      network: "solana",
      chainId: null,
      productCategory: row.productCategory,
      venue: row.venue,
      direction: norm.direction,
      tokenAddress: norm.tokenAddress,
      txReference: norm.txReference,
      actualVolumeRaw: norm.actualVolumeRaw,
      amountAssetSymbol: "WSOL",
      amountAssetDecimals: 9,
      feeAmountRaw: norm.feeAmountRaw,
      feeAssetSymbol: "WSOL",
      feeAssetDecimals: 9,
      tradeUsdAmount: norm.tradeUsdAmount,
      feeUsdAmount: norm.feeUsdAmount,
      executionStatus: "confirmed",
      confirmationStatus: "confirmed",
      reconciliationStatus: "reconciled",
      confirmedAt: norm.confirmedAt,
      createdAt: toIso(row.createdAt) ?? norm.confirmedAt,
    });
  }

  for (const row of params.evmRows) {
    if (!isSupportedProduct(row.productCategory)) continue;
    const norm = normalizeVerifiedEvmExecution(row);
    if (!norm) continue;

    const idKey = `robinhood:${norm.tradeId}`;
    const txKey = `robinhood:${norm.txReference.toLowerCase()}`;
    if (seenIds.has(idKey) || seenTxRefs.has(txKey)) continue;
    seenIds.add(idKey);
    seenTxRefs.add(txKey);

    verified.push({
      tradeId: norm.tradeId,
      network: "robinhood",
      chainId: row.chainId,
      productCategory: row.productCategory,
      venue: row.venue,
      direction: norm.direction,
      tokenAddress: norm.tokenAddress,
      txReference: norm.txReference,
      actualVolumeRaw: norm.actualVolumeRaw,
      amountAssetSymbol: "ETH",
      amountAssetDecimals: 18,
      feeAmountRaw: norm.feeAmountRaw,
      feeAssetSymbol: "ETH",
      feeAssetDecimals: 18,
      tradeUsdAmount: norm.tradeUsdAmount,
      feeUsdAmount: norm.feeUsdAmount,
      executionStatus: "confirmed",
      confirmationStatus: "confirmed",
      reconciliationStatus: "reconciled",
      confirmedAt: norm.confirmedAt,
      createdAt: toIso(row.createdAt) ?? norm.confirmedAt,
    });
  }

  return verified;
}

function buildChainMetrics(
  network: SupportedNetwork,
  records: VerifiedExecutionRecord[],
): ChainVolumeMetrics {
  const symbol = network === "solana" ? "WSOL" : "ETH";
  const decimals = network === "solana" ? 9 : 18;
  const vol = summarizeUsd(
    records.length,
    records.map((r) => r.tradeUsdAmount),
  );
  const fees = summarizeUsd(
    records.length,
    records.map((r) => r.feeUsdAmount),
  );
  const feesPaidRaw = records.reduce(
    (acc, r) => acc + BigInt(r.feeAmountRaw),
    BigInt(0),
  );

  return {
    network,
    confirmedTradesCount: records.length,
    volumeRaw: summarizeRaw(
      records.length,
      records.map((r) => r.actualVolumeRaw),
    ),
    volumeAssetSymbol: symbol,
    volumeAssetDecimals: decimals,
    volumeUsd: vol.usd,
    volumeValuationStatus: vol.status,
    feesPaidRaw: feesPaidRaw.toString(),
    feesPaidUsd: fees.usd,
    feesValuationStatus: fees.status,
  };
}

function buildProductMetrics(
  product: SupportedProduct,
  label: "Spots" | "Trenches",
  records: VerifiedExecutionRecord[],
): ProductVolumeMetrics {
  const vol = summarizeUsd(
    records.length,
    records.map((r) => r.tradeUsdAmount),
  );
  const fees = summarizeUsd(
    records.length,
    records.map((r) => r.feeUsdAmount),
  );
  return {
    product,
    label,
    confirmedTradesCount: records.length,
    volumeUsd: vol.usd,
    volumeValuationStatus: vol.status,
    feesPaidUsd: fees.usd,
    feesValuationStatus: fees.status,
  };
}

function buildSideMetrics(
  side: TradeSide,
  records: VerifiedExecutionRecord[],
): SideActivityMetrics {
  const totalVol = summarizeUsd(
    records.length,
    records.map((r) => r.tradeUsdAmount),
  );
  const solRecords = records.filter((r) => r.network === "solana");
  const evmRecords = records.filter((r) => r.network === "robinhood");
  const solVol = summarizeUsd(
    solRecords.length,
    solRecords.map((r) => r.tradeUsdAmount),
  );
  const evmVol = summarizeUsd(
    evmRecords.length,
    evmRecords.map((r) => r.tradeUsdAmount),
  );

  return {
    side,
    confirmedTradesCount: records.length,
    volumeUsd: totalVol.usd,
    volumeValuationStatus: totalVol.status,
    byChain: {
      solana: {
        confirmedTradesCount: solRecords.length,
        volumeRaw: summarizeRaw(
          solRecords.length,
          solRecords.map((r) => r.actualVolumeRaw),
        ),
        volumeUsd: solVol.usd,
        volumeValuationStatus: solVol.status,
      },
      robinhood: {
        confirmedTradesCount: evmRecords.length,
        volumeRaw: summarizeRaw(
          evmRecords.length,
          evmRecords.map((r) => r.actualVolumeRaw),
        ),
        volumeUsd: evmVol.usd,
        volumeValuationStatus: evmVol.status,
      },
    },
  };
}

function toHistoryItemFromVerified(
  r: VerifiedExecutionRecord,
  tokenMeta?: TraderHistoryTokenInfo,
): TraderHistoryItem {
  return {
    tradeId: r.tradeId,
    network: r.network,
    chainId: r.chainId,
    productCategory: r.productCategory,
    venue: r.venue,
    side: r.direction,
    token: tokenMeta ?? {
      address: r.tokenAddress,
      symbol: null,
      name: null,
      decimals: null,
      logoUrl: null,
    },
    txSignature: r.txReference,
    executionStatus: r.executionStatus,
    confirmationStatus: r.confirmationStatus,
    reconciliationStatus: r.reconciliationStatus,
    qualifiesForVolume: true,
    actualVolumeRaw: r.actualVolumeRaw,
    amountAssetSymbol: r.amountAssetSymbol,
    amountAssetDecimals: r.amountAssetDecimals,
    actualNotionalUsd: r.tradeUsdAmount,
    feesPaidRaw: r.feeAmountRaw,
    feeAssetSymbol: r.feeAssetSymbol,
    feeAssetDecimals: r.feeAssetDecimals,
    feesPaidUsd: r.feeUsdAmount,
    errorMessage: null,
    executedAt: r.confirmedAt,
    confirmedAt: r.confirmedAt,
    createdAt: r.createdAt,
  };
}

function toHistoryItemFromUnconfirmed(
  r: UnconfirmedExecutionRecord,
  tokenMeta?: TraderHistoryTokenInfo,
): TraderHistoryItem {
  return {
    tradeId: r.tradeId,
    network: r.network,
    chainId: r.chainId,
    productCategory: r.productCategory,
    venue: r.venue,
    side: r.direction,
    token: tokenMeta ?? {
      address: r.tokenAddress,
      symbol: null,
      name: null,
      decimals: null,
      logoUrl: null,
    },
    txSignature: r.txReference,
    executionStatus: r.executionStatus,
    confirmationStatus: r.confirmationStatus,
    reconciliationStatus: r.reconciliationStatus,
    qualifiesForVolume: false,
    actualVolumeRaw: null,
    amountAssetSymbol: r.amountAssetSymbol,
    amountAssetDecimals: r.amountAssetDecimals,
    actualNotionalUsd: null,
    feesPaidRaw: null,
    feeAssetSymbol: r.feeAssetSymbol,
    feeAssetDecimals: r.feeAssetDecimals,
    feesPaidUsd: null,
    errorMessage: r.errorMessage,
    executedAt: r.confirmedAt ?? r.createdAt,
    confirmedAt: r.confirmedAt,
    createdAt: r.createdAt,
  };
}

/**
 * Pure computation of the Trader Overview summary from verified/reconciled executions.
 */
export function computeTraderOverviewSummary(params: {
  verified: VerifiedExecutionRecord[];
  tokenMetadataByKey?: Map<string, TraderHistoryTokenInfo>;
  recentActivity?: TraderOverviewResponse["recentActivity"];
}): TraderOverviewResponse {
  const sorted = [...params.verified].sort((a, b) => {
    const cmp = b.confirmedAt.localeCompare(a.confirmedAt);
    if (cmp !== 0) return cmp;
    const netCmp = a.network.localeCompare(b.network);
    if (netCmp !== 0) return netCmp;
    return b.tradeId.localeCompare(a.tradeId);
  });

  const totalVol = summarizeUsd(
    sorted.length,
    sorted.map((r) => r.tradeUsdAmount),
  );
  const totalFees = summarizeUsd(
    sorted.length,
    sorted.map((r) => r.feeUsdAmount),
  );

  const solRecords = sorted.filter((r) => r.network === "solana");
  const evmRecords = sorted.filter((r) => r.network === "robinhood");
  const spotRecords = sorted.filter((r) => r.productCategory === "spot");
  const trenchRecords = sorted.filter((r) => r.productCategory === "trench");
  const buyRecords = sorted.filter((r) => r.direction === "buy");
  const sellRecords = sorted.filter((r) => r.direction === "sell");

  const solChain = buildChainMetrics("solana", solRecords);
  const evmChain = buildChainMetrics("robinhood", evmRecords);

  const recentTrades = sorted.slice(0, 10).map((r) => {
    const normAddr =
      r.network === "robinhood" ? r.tokenAddress.toLowerCase() : r.tokenAddress;
    const tokenMeta = params.tokenMetadataByKey?.get(`${r.network}:${normAddr}`);
    return toHistoryItemFromVerified(r, tokenMeta);
  });

  return {
    totalQualifyingVolumeUsd: totalVol.usd,
    totalVolumeValuationStatus: totalVol.status,
    totalConfirmedTradesCount: sorted.length,
    activityBySide: {
      buy: buildSideMetrics("buy", buyRecords),
      sell: buildSideMetrics("sell", sellRecords),
    },
    byProduct: {
      spots: buildProductMetrics("spot", "Spots", spotRecords),
      trenches: buildProductMetrics("trench", "Trenches", trenchRecords),
    },
    byChain: {
      solana: solChain,
      robinhood: evmChain,
    },
    fees: {
      totalFeesPaidUsd: totalFees.usd,
      valuationStatus: totalFees.status,
      byChain: {
        solana: {
          feesPaidRaw: solChain.feesPaidRaw,
          feesPaidUsd: solChain.feesPaidUsd,
          assetSymbol: "WSOL",
          decimals: 9,
          valuationStatus: solChain.feesValuationStatus,
        },
        robinhood: {
          feesPaidRaw: evmChain.feesPaidRaw,
          feesPaidUsd: evmChain.feesPaidUsd,
          assetSymbol: "ETH",
          decimals: 18,
          valuationStatus: evmChain.feesValuationStatus,
        },
      },
    },
    rewards: {
      status: "unavailable",
      reason: "Verified trader reward ledger is not yet implemented.",
      claimableUsd: null,
      totalEarnedUsd: null,
    },
    recentTrades,
    recentActivity: params.recentActivity ?? [],
  };
}

async function fetchTokenMetadataMap(
  tokens: Array<{ network: SupportedNetwork; address: string }>,
): Promise<Map<string, TraderHistoryTokenInfo>> {
  const map = new Map<string, TraderHistoryTokenInfo>();
  if (tokens.length === 0) return map;

  const solAddresses = Array.from(
    new Set(tokens.filter((t) => t.network === "solana").map((t) => t.address)),
  );
  const evmAddresses = Array.from(
    new Set(
      tokens
        .filter((t) => t.network === "robinhood")
        .map((t) => t.address.toLowerCase()),
    ),
  );

  const conditions = [];
  if (solAddresses.length > 0) {
    conditions.push(
      and(
        eq(marketAsset.network, "solana"),
        inArray(marketAsset.addressNormalized, solAddresses),
      ),
    );
  }
  if (evmAddresses.length > 0) {
    conditions.push(
      and(
        eq(marketAsset.network, "robinhood"),
        inArray(marketAsset.addressNormalized, evmAddresses),
      ),
    );
  }
  if (conditions.length === 0) return map;

  const db = getDb();
  const rows = await db
    .select({
      network: marketAsset.network,
      address: marketAsset.address,
      addressNormalized: marketAsset.addressNormalized,
      symbol: marketAsset.symbol,
      name: marketAsset.name,
      decimals: marketAsset.decimals,
      logoUrl: marketAsset.logoUrl,
    })
    .from(marketAsset)
    .where(conditions.length === 1 ? conditions[0] : or(...conditions));

  for (const row of rows) {
    map.set(`${row.network}:${row.addressNormalized}`, {
      address: row.address,
      symbol: row.symbol,
      name: row.name,
      decimals: row.decimals,
      logoUrl: row.logoUrl,
    });
  }

  return map;
}

async function fetchVerifiedExecutionsForUser(
  userId: string,
  options?: { includeSolana?: boolean; includeRobinhood?: boolean },
): Promise<VerifiedExecutionRecord[]> {
  const db = getDb();
  const includeSolana = options?.includeSolana ?? true;
  const includeRobinhood = options?.includeRobinhood ?? true;

  const [solRows, evmRows] = await Promise.all([
    includeSolana
      ? db
          .select({
            id: solanaTradeExecution.id,
            productCategory: solanaTradeExecution.productCategory,
            venue: solanaTradeExecution.venue,
            direction: solanaTradeExecution.direction,
            tokenMint: solanaTradeExecution.tokenMint,
            txSignature: solanaTradeExecution.txSignature,
            executionStatus: solanaTradeExecution.executionStatus,
            confirmationStatus: solanaTradeExecution.confirmationStatus,
            reconciliationStatus: solanaTradeExecution.reconciliationStatus,
            onChainFeeDelta: solanaTradeExecution.onChainFeeDelta,
            usdValuationStatus: solanaTradeExecution.usdValuationStatus,
            tradeUsdAmount: solanaTradeExecution.tradeUsdAmount,
            errorMessage: solanaTradeExecution.errorMessage,
            confirmedAt: solanaTradeExecution.confirmedAt,
            createdAt: solanaTradeExecution.createdAt,
            ledgerReconciliationStatus: platformFeeLedger.reconciliationStatus,
            ledgerFeeAmountRaw: platformFeeLedger.feeAmountRaw,
            ledgerFeeUsdAmount: platformFeeLedger.feeUsdAmount,
            ledgerUsdValuationStatus: platformFeeLedger.usdValuationStatus,
            ledgerAuditMetadata: platformFeeLedger.auditMetadata,
          })
          .from(solanaTradeExecution)
          .innerJoin(
            platformFeeLedger,
            eq(platformFeeLedger.solanaExecutionId, solanaTradeExecution.id),
          )
          .where(
            and(
              eq(solanaTradeExecution.userId, userId),
              eq(solanaTradeExecution.network, "solana"),
              inArray(solanaTradeExecution.productCategory, ["spot", "trench"]),
              eq(solanaTradeExecution.executionStatus, "confirmed"),
              eq(solanaTradeExecution.confirmationStatus, "confirmed"),
              eq(solanaTradeExecution.reconciliationStatus, "reconciled"),
              eq(platformFeeLedger.reconciliationStatus, "reconciled"),
              eq(platformFeeLedger.network, "solana"),
            ),
          )
      : Promise.resolve([]),
    includeRobinhood
      ? db
          .select({
            id: evmTradeExecution.id,
            chainId: evmTradeExecution.chainId,
            productCategory: evmTradeExecution.productCategory,
            venue: evmTradeExecution.venue,
            direction: evmTradeExecution.direction,
            tokenAddress: evmTradeExecution.tokenAddress,
            txHash: evmTradeExecution.txHash,
            actualInputAmount: evmTradeExecution.actualInputAmount,
            actualOutputAmount: evmTradeExecution.actualOutputAmount,
            onChainFeeEth: evmTradeExecution.onChainFeeEth,
            executionStatus: evmTradeExecution.executionStatus,
            confirmationStatus: evmTradeExecution.confirmationStatus,
            reconciliationStatus: evmTradeExecution.reconciliationStatus,
            usdValuationStatus: evmTradeExecution.usdValuationStatus,
            tradeUsdAmount: evmTradeExecution.tradeUsdAmount,
            errorMessage: evmTradeExecution.errorMessage,
            confirmedAt: evmTradeExecution.confirmedAt,
            createdAt: evmTradeExecution.createdAt,
            ledgerReconciliationStatus: platformFeeLedger.reconciliationStatus,
            ledgerFeeAmountRaw: platformFeeLedger.feeAmountRaw,
            ledgerFeeUsdAmount: platformFeeLedger.feeUsdAmount,
            ledgerUsdValuationStatus: platformFeeLedger.usdValuationStatus,
          })
          .from(evmTradeExecution)
          .innerJoin(
            platformFeeLedger,
            eq(platformFeeLedger.evmExecutionId, evmTradeExecution.id),
          )
          .where(
            and(
              eq(evmTradeExecution.userId, userId),
              eq(evmTradeExecution.network, "robinhood"),
              inArray(evmTradeExecution.productCategory, ["spot", "trench"]),
              eq(evmTradeExecution.executionStatus, "confirmed"),
              eq(evmTradeExecution.confirmationStatus, "confirmed"),
              eq(evmTradeExecution.reconciliationStatus, "reconciled"),
              eq(platformFeeLedger.reconciliationStatus, "reconciled"),
              eq(platformFeeLedger.network, "robinhood"),
            ),
          )
      : Promise.resolve([]),
  ]);

  return collectVerifiedExecutions({
    solanaRows: solRows,
    evmRows: evmRows,
  });
}

async function fetchUnconfirmedExecutionsForUser(
  userId: string,
  options: {
    includeSolana: boolean;
    includeRobinhood: boolean;
    status: "prepared" | "failed" | "all";
  },
): Promise<UnconfirmedExecutionRecord[]> {
  const db = getDb();
  const statusFilter =
    options.status === "prepared"
      ? ["prepared", "submitted"]
      : options.status === "failed"
        ? ["failed"]
        : ["prepared", "submitted", "failed"];

  const [solRows, evmRows] = await Promise.all([
    options.includeSolana
      ? db
          .select({
            id: solanaTradeExecution.id,
            productCategory: solanaTradeExecution.productCategory,
            venue: solanaTradeExecution.venue,
            direction: solanaTradeExecution.direction,
            tokenMint: solanaTradeExecution.tokenMint,
            txSignature: solanaTradeExecution.txSignature,
            executionStatus: solanaTradeExecution.executionStatus,
            confirmationStatus: solanaTradeExecution.confirmationStatus,
            reconciliationStatus: solanaTradeExecution.reconciliationStatus,
            errorMessage: solanaTradeExecution.errorMessage,
            confirmedAt: solanaTradeExecution.confirmedAt,
            createdAt: solanaTradeExecution.createdAt,
          })
          .from(solanaTradeExecution)
          .where(
            and(
              eq(solanaTradeExecution.userId, userId),
              eq(solanaTradeExecution.network, "solana"),
              inArray(solanaTradeExecution.productCategory, ["spot", "trench"]),
              inArray(solanaTradeExecution.executionStatus, statusFilter),
            ),
          )
      : Promise.resolve([]),
    options.includeRobinhood
      ? db
          .select({
            id: evmTradeExecution.id,
            chainId: evmTradeExecution.chainId,
            productCategory: evmTradeExecution.productCategory,
            venue: evmTradeExecution.venue,
            direction: evmTradeExecution.direction,
            tokenAddress: evmTradeExecution.tokenAddress,
            txHash: evmTradeExecution.txHash,
            executionStatus: evmTradeExecution.executionStatus,
            confirmationStatus: evmTradeExecution.confirmationStatus,
            reconciliationStatus: evmTradeExecution.reconciliationStatus,
            errorMessage: evmTradeExecution.errorMessage,
            confirmedAt: evmTradeExecution.confirmedAt,
            createdAt: evmTradeExecution.createdAt,
          })
          .from(evmTradeExecution)
          .where(
            and(
              eq(evmTradeExecution.userId, userId),
              eq(evmTradeExecution.network, "robinhood"),
              inArray(evmTradeExecution.productCategory, ["spot", "trench"]),
              inArray(evmTradeExecution.executionStatus, statusFilter),
            ),
          )
      : Promise.resolve([]),
  ]);

  const out: UnconfirmedExecutionRecord[] = [];
  for (const r of solRows) {
    if (!isSupportedProduct(r.productCategory)) continue;
    if (r.direction !== "buy" && r.direction !== "sell") continue;
    out.push({
      tradeId: r.id,
      network: "solana",
      chainId: null,
      productCategory: r.productCategory,
      venue: r.venue,
      direction: r.direction,
      tokenAddress: r.tokenMint,
      txReference: r.txSignature ?? null,
      amountAssetSymbol: "WSOL",
      amountAssetDecimals: 9,
      feeAssetSymbol: "WSOL",
      feeAssetDecimals: 9,
      executionStatus: r.executionStatus,
      confirmationStatus: r.confirmationStatus,
      reconciliationStatus: r.reconciliationStatus,
      errorMessage: r.errorMessage ?? null,
      confirmedAt: toIso(r.confirmedAt),
      createdAt: toIso(r.createdAt) ?? new Date(0).toISOString(),
    });
  }
  for (const r of evmRows) {
    if (!isSupportedProduct(r.productCategory)) continue;
    if (r.direction !== "buy" && r.direction !== "sell") continue;
    out.push({
      tradeId: r.id,
      network: "robinhood",
      chainId: r.chainId,
      productCategory: r.productCategory,
      venue: r.venue,
      direction: r.direction,
      tokenAddress: r.tokenAddress,
      txReference: r.txHash ?? null,
      amountAssetSymbol: "ETH",
      amountAssetDecimals: 18,
      feeAssetSymbol: "ETH",
      feeAssetDecimals: 18,
      executionStatus: r.executionStatus,
      confirmationStatus: r.confirmationStatus,
      reconciliationStatus: r.reconciliationStatus,
      errorMessage: r.errorMessage ?? null,
      confirmedAt: toIso(r.confirmedAt),
      createdAt: toIso(r.createdAt) ?? new Date(0).toISOString(),
    });
  }
  return out;
}

/**
 * Loads the authenticated user's authoritative trading overview from persisted
 * execution, fee-ledger, catalog, and activity records.
 */
export async function getTraderOverviewForUser(
  userId: string,
): Promise<TraderOverviewResponse> {
  const db = getDb();
  const [verified, actRows] = await Promise.all([
    fetchVerifiedExecutionsForUser(userId),
    db
      .select()
      .from(platformActivity)
      .where(
        and(
          eq(platformActivity.userId, userId),
          eq(platformActivity.category, "trading"),
        ),
      )
      .orderBy(desc(platformActivity.createdAt), desc(platformActivity.id))
      .limit(10),
  ]);

  const recentTokens = verified.slice(0, 10).map((r) => ({
    network: r.network,
    address: r.tokenAddress,
  }));
  const tokenMetadataByKey = await fetchTokenMetadataMap(recentTokens);

  return computeTraderOverviewSummary({
    verified,
    tokenMetadataByKey,
    recentActivity: actRows.map((row) => ({
      id: row.id,
      category: row.category as ActivityCategory,
      eventType: row.eventType,
      title: row.title,
      detail: row.detail ?? null,
      metadata: parseActivityMetadata(row.metadata),
      createdAt: row.createdAt.toISOString(),
    })),
  });
}

/**
 * Loads the authenticated user's paginated, filtered, and deduplicated trading history.
 */
export async function getTraderHistoryForUser(
  userId: string,
  query: TraderHistoryQuery,
): Promise<TraderHistoryResponse> {
  const includeSolana = query.network === "all" || query.network === "solana";
  const includeRobinhood =
    query.network === "all" || query.network === "robinhood";

  const needVerified = query.status === "confirmed" || query.status === "all";
  const needUnconfirmed = query.status !== "confirmed";

  const [verifiedRaw, unconfirmedRaw] = await Promise.all([
    needVerified
      ? fetchVerifiedExecutionsForUser(userId, {
          includeSolana,
          includeRobinhood,
        })
      : Promise.resolve([]),
    needUnconfirmed
      ? fetchUnconfirmedExecutionsForUser(userId, {
          includeSolana,
          includeRobinhood,
          status: query.status as "prepared" | "failed" | "all",
        })
      : Promise.resolve([]),
  ]);

  const seenIds = new Set<string>();
  const combined: TraderHistoryItem[] = [];

  for (const r of verifiedRaw) {
    const idKey = `${r.network}:${r.tradeId}`;
    if (seenIds.has(idKey)) continue;
    seenIds.add(idKey);
    combined.push(toHistoryItemFromVerified(r));
  }

  for (const r of unconfirmedRaw) {
    const idKey = `${r.network}:${r.tradeId}`;
    if (seenIds.has(idKey)) continue;
    seenIds.add(idKey);
    combined.push(toHistoryItemFromUnconfirmed(r));
  }

  const filtered = combined.filter((item) => {
    if (query.product !== "all" && item.productCategory !== query.product) {
      return false;
    }
    if (query.side !== "all" && item.side !== query.side) {
      return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    const cmp = a.executedAt.localeCompare(b.executedAt);
    if (cmp !== 0) return query.sort === "oldest" ? cmp : -cmp;
    const netCmp = a.network.localeCompare(b.network);
    if (netCmp !== 0) return query.sort === "oldest" ? netCmp : -netCmp;
    return query.sort === "oldest"
      ? a.tradeId.localeCompare(b.tradeId)
      : b.tradeId.localeCompare(a.tradeId);
  });

  const total = filtered.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);
  const offset = (query.page - 1) * query.limit;
  const pageItems = filtered.slice(offset, offset + query.limit);

  const tokenMetadataByKey = await fetchTokenMetadataMap(
    pageItems.map((i) => ({ network: i.network, address: i.token.address })),
  );

  const enrichedItems = pageItems.map((item) => {
    const normAddr =
      item.network === "robinhood"
        ? item.token.address.toLowerCase()
        : item.token.address;
    const meta = tokenMetadataByKey.get(`${item.network}:${normAddr}`);
    return meta ? { ...item, token: meta } : item;
  });

  return {
    items: enrichedItems,
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
      hasMore: offset + enrichedItems.length < total,
    },
    filters: query,
  };
}
