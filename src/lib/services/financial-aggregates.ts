import { and, asc, desc, eq, isNotNull } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  evmTradeExecution,
  platformFeeLedger,
  solanaTradeExecution,
} from "@/lib/db/schema";
import { formatScaledUsd } from "@/lib/services/fee-ledger";

const USD_SCALE = BigInt(100_000_000); // 1e8
const POSITIVE_INT_RE = /^[1-9]\d*$/;
const NON_NEGATIVE_INT_RE = /^\d+$/;

export interface NetworkTradeMetrics {
  network: "solana" | "robinhood";
  confirmedTradesCount: number;
  volumeRaw: string | null;
  volumeAssetSymbol: "WSOL" | "ETH";
  volumeAssetDecimals: 9 | 18;
  feesPaidRaw: string | null;
  feesPaidUsd: string | null;
  volumeUsd: string | null;
  valuationStatus: "zero" | "available" | "partial" | "unavailable";
}

export interface ProductCategoryMetrics {
  category: "spot" | "trench" | "perp";
  confirmedTradesCount: number;
  volumeUsd: string | null;
  valuationStatus: "zero" | "available" | "partial" | "unavailable";
}

export interface VerifiedTradeHistoryItem {
  tradeId: string;
  network: "solana" | "robinhood";
  productCategory: "spot";
  direction: "buy" | "sell";
  tokenAddress: string;
  txReference: string;
  amountRaw: string | null;
  amountAssetSymbol: "WSOL" | "ETH";
  feeAmountRaw: string;
  reconciliationStatus: "reconciled";
  confirmedAt: string;
}

export interface TraderFinancialSummary {
  confirmedTradesCount: number;
  byProductCategory: {
    spot: ProductCategoryMetrics;
    trench: ProductCategoryMetrics;
    perp: ProductCategoryMetrics;
  };
  byNetwork: {
    solana: NetworkTradeMetrics;
    robinhood: NetworkTradeMetrics;
  };
}

export interface CreatorNetworkFeeSummary {
  network: "solana" | "robinhood";
  attributedTradesCount: number;
  feesEarnedRaw: string | null;
  feeAssetSymbol: "WSOL" | "ETH";
  feeAssetDecimals: 9 | 18;
  feesEarnedUsd: string | null;
  valuationStatus: "zero" | "available" | "partial" | "unavailable";
}

export interface CreatorAttributedFeesSummary {
  totalAttributedTradesCount: number;
  status: "excluded";
  byNetwork: {
    solana: CreatorNetworkFeeSummary;
    robinhood: CreatorNetworkFeeSummary;
  };
}

export interface SolanaExecutionCandidate {
  id: string;
  direction: string;
  tokenMint: string;
  txSignature: string | null;
  executionStatus: string;
  confirmationStatus: string;
  reconciliationStatus: string;
  onChainFeeDelta: string | null;
  usdValuationStatus: string;
  tradeUsdAmount: string | null;
  confirmedAt: Date | string | null;
  createdAt: Date | string;
  ledgerReconciliationStatus: string | null;
  ledgerFeeAmountRaw: string | null;
  ledgerFeeUsdAmount: string | null;
  ledgerUsdValuationStatus: string | null;
  ledgerAuditMetadata: string | Record<string, unknown> | null;
}

export interface EvmExecutionCandidate {
  id: string;
  direction: string;
  tokenAddress: string;
  txHash: string | null;
  actualInputAmount: string | null;
  actualOutputAmount: string | null;
  onChainFeeEth: string | null;
  executionStatus: string;
  confirmationStatus: string;
  reconciliationStatus: string;
  usdValuationStatus: string;
  tradeUsdAmount: string | null;
  confirmedAt: Date | string | null;
  createdAt: Date | string;
  ledgerReconciliationStatus: string | null;
  ledgerFeeAmountRaw: string | null;
  ledgerFeeUsdAmount: string | null;
  ledgerUsdValuationStatus: string | null;
}

interface NormalizedVerifiedRecord {
  tradeId: string;
  network: "solana" | "robinhood";
  direction: "buy" | "sell";
  tokenAddress: string;
  txReference: string;
  actualVolumeRaw: string | null;
  amountAssetSymbol: "WSOL" | "ETH";
  feeAmountRaw: string;
  tradeUsdAmount: string | null;
  feeUsdAmount: string | null;
  confirmedAt: string;
}

function parseNumericToScaledBigInt(val: string | null | undefined): bigint {
  if (!val) return BigInt(0);
  const trimmed = val.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return BigInt(0);
  const [whole, frac = ""] = trimmed.split(".");
  const paddedFrac = frac.padEnd(8, "0").slice(0, 8);
  return BigInt(whole) * USD_SCALE + BigInt(paddedFrac);
}

function isPositiveIntString(val: string | null | undefined): val is string {
  return typeof val === "string" && POSITIVE_INT_RE.test(val.trim());
}

function isNonNegativeIntString(
  val: string | null | undefined,
): val is string {
  return typeof val === "string" && NON_NEGATIVE_INT_RE.test(val.trim());
}

function toIsoTimestamp(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function extractVerifiedSolanaNotional(
  auditMetadata: string | Record<string, unknown> | null | undefined,
): string | null {
  if (!auditMetadata) return null;
  let parsed: Record<string, unknown> | null = null;
  if (typeof auditMetadata === "string") {
    try {
      const obj = JSON.parse(auditMetadata);
      if (obj && typeof obj === "object" && !Array.isArray(obj)) {
        parsed = obj as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  } else if (typeof auditMetadata === "object" && !Array.isArray(auditMetadata)) {
    parsed = auditMetadata;
  }

  const verified = parsed?.verifiedGrossSolAmount;
  return typeof verified === "string" && POSITIVE_INT_RE.test(verified.trim())
    ? verified.trim()
    : null;
}

/**
 * Validates whether a Solana execution + ledger pair meets the verified/reconciled
 * contract. Rejects unverified, pending, failed, legacy, or mismatched records.
 */
export function normalizeVerifiedSolanaExecution(
  row: SolanaExecutionCandidate,
): NormalizedVerifiedRecord | null {
  if (
    row.executionStatus !== "confirmed" ||
    row.confirmationStatus !== "confirmed" ||
    row.reconciliationStatus !== "reconciled" ||
    row.ledgerReconciliationStatus !== "reconciled"
  ) {
    return null;
  }

  if (!row.txSignature || !row.txSignature.trim()) {
    return null;
  }

  if (row.direction !== "buy" && row.direction !== "sell") {
    return null;
  }

  if (!isPositiveIntString(row.ledgerFeeAmountRaw)) {
    return null;
  }

  const confirmedAtIso =
    toIsoTimestamp(row.confirmedAt) ?? toIsoTimestamp(row.createdAt);
  if (!confirmedAtIso) {
    return null;
  }

  const actualVolumeRaw = extractVerifiedSolanaNotional(
    row.ledgerAuditMetadata,
  );

  const tradeUsdAmount =
    row.usdValuationStatus === "available" &&
    row.tradeUsdAmount !== null &&
    /^\d+(\.\d+)?$/.test(row.tradeUsdAmount.trim())
      ? row.tradeUsdAmount.trim()
      : null;

  const feeUsdAmount =
    row.ledgerUsdValuationStatus === "available" &&
    row.ledgerFeeUsdAmount !== null &&
    /^\d+(\.\d+)?$/.test(row.ledgerFeeUsdAmount.trim())
      ? row.ledgerFeeUsdAmount.trim()
      : null;

  return {
    tradeId: row.id,
    network: "solana",
    direction: row.direction,
    tokenAddress: row.tokenMint,
    txReference: row.txSignature,
    actualVolumeRaw,
    amountAssetSymbol: "WSOL",
    feeAmountRaw: row.ledgerFeeAmountRaw.trim(),
    tradeUsdAmount,
    feeUsdAmount,
    confirmedAt: confirmedAtIso,
  };
}

/**
 * Validates whether an EVM (Robinhood) execution + ledger pair independently
 * establishes verified on-chain execution evidence. Never falls back to quoted estimates.
 */
export function normalizeVerifiedEvmExecution(
  row: EvmExecutionCandidate,
): NormalizedVerifiedRecord | null {
  if (
    row.executionStatus !== "confirmed" ||
    row.confirmationStatus !== "confirmed" ||
    row.reconciliationStatus !== "reconciled" ||
    row.ledgerReconciliationStatus !== "reconciled"
  ) {
    return null;
  }

  if (!row.txHash || !row.txHash.trim()) {
    return null;
  }

  if (row.direction !== "buy" && row.direction !== "sell") {
    return null;
  }

  if (
    !isPositiveIntString(row.actualInputAmount) ||
    !isNonNegativeIntString(row.actualOutputAmount) ||
    !isPositiveIntString(row.onChainFeeEth) ||
    !isPositiveIntString(row.ledgerFeeAmountRaw)
  ) {
    return null;
  }

  const confirmedAtIso =
    toIsoTimestamp(row.confirmedAt) ?? toIsoTimestamp(row.createdAt);
  if (!confirmedAtIso) {
    return null;
  }

  const actualVolumeRaw =
    row.direction === "buy"
      ? row.actualInputAmount.trim()
      : (
          BigInt(row.actualOutputAmount.trim()) +
          BigInt(row.onChainFeeEth.trim())
        ).toString();

  const tradeUsdAmount =
    row.usdValuationStatus === "available" &&
    row.tradeUsdAmount !== null &&
    /^\d+(\.\d+)?$/.test(row.tradeUsdAmount.trim())
      ? row.tradeUsdAmount.trim()
      : null;

  const feeUsdAmount =
    row.ledgerUsdValuationStatus === "available" &&
    row.ledgerFeeUsdAmount !== null &&
    /^\d+(\.\d+)?$/.test(row.ledgerFeeUsdAmount.trim())
      ? row.ledgerFeeUsdAmount.trim()
      : null;

  return {
    tradeId: row.id,
    network: "robinhood",
    direction: row.direction,
    tokenAddress: row.tokenAddress,
    txReference: row.txHash,
    actualVolumeRaw,
    amountAssetSymbol: "ETH",
    feeAmountRaw: row.ledgerFeeAmountRaw.trim(),
    tradeUsdAmount,
    feeUsdAmount,
    confirmedAt: confirmedAtIso,
  };
}

function aggregateVerifiedNetworkRecords(
  network: "solana" | "robinhood",
  records: NormalizedVerifiedRecord[],
): NetworkTradeMetrics {
  const symbol = network === "solana" ? "WSOL" : "ETH";
  const decimals = network === "solana" ? 9 : 18;

  if (records.length === 0) {
    return {
      network,
      confirmedTradesCount: 0,
      volumeRaw: "0",
      volumeAssetSymbol: symbol,
      volumeAssetDecimals: decimals,
      feesPaidRaw: "0",
      feesPaidUsd: "0.00000000",
      volumeUsd: "0.00000000",
      valuationStatus: "zero",
    };
  }

  let feesSum = BigInt(0);
  let volumeSum = BigInt(0);
  let allVolumesPresent = true;
  let valuedTradeCount = 0;
  let tradeUsdSum = BigInt(0);
  let valuedFeeCount = 0;
  let feeUsdSum = BigInt(0);

  for (const r of records) {
    feesSum += BigInt(r.feeAmountRaw);

    if (r.actualVolumeRaw !== null) {
      volumeSum += BigInt(r.actualVolumeRaw);
    } else {
      allVolumesPresent = false;
    }

    if (r.tradeUsdAmount !== null) {
      valuedTradeCount += 1;
      tradeUsdSum += parseNumericToScaledBigInt(r.tradeUsdAmount);
    }

    if (r.feeUsdAmount !== null) {
      valuedFeeCount += 1;
      feeUsdSum += parseNumericToScaledBigInt(r.feeUsdAmount);
    }
  }

  let valuationStatus: NetworkTradeMetrics["valuationStatus"] = "unavailable";
  if (valuedTradeCount === records.length) {
    valuationStatus = "available";
  } else if (valuedTradeCount > 0) {
    valuationStatus = "partial";
  }

  return {
    network,
    confirmedTradesCount: records.length,
    volumeRaw: allVolumesPresent ? volumeSum.toString() : null,
    volumeAssetSymbol: symbol,
    volumeAssetDecimals: decimals,
    feesPaidRaw: feesSum.toString(),
    feesPaidUsd: valuedFeeCount > 0 ? formatScaledUsd(feeUsdSum) : null,
    volumeUsd:
      valuationStatus === "available" || valuationStatus === "partial"
        ? formatScaledUsd(tradeUsdSum)
        : null,
    valuationStatus,
  };
}

/**
 * Pure authoritative aggregator for verified Solana and EVM execution records.
 * Never counts unverified, pending, failed, legacy, or mismatched rows, and never
 * falls back to quoted amounts when actual execution evidence is absent.
 */
export function computeVerifiedTraderFinancials(params: {
  solanaCandidates: SolanaExecutionCandidate[];
  evmCandidates: EvmExecutionCandidate[];
}): {
  summary: TraderFinancialSummary;
  verifiedTrades: VerifiedTradeHistoryItem[];
} {
  const solanaVerified = params.solanaCandidates
    .map(normalizeVerifiedSolanaExecution)
    .filter((r): r is NormalizedVerifiedRecord => r !== null);

  const evmVerified = params.evmCandidates
    .map(normalizeVerifiedEvmExecution)
    .filter((r): r is NormalizedVerifiedRecord => r !== null);

  const solMetrics = aggregateVerifiedNetworkRecords("solana", solanaVerified);
  const evmMetrics = aggregateVerifiedNetworkRecords("robinhood", evmVerified);

  const totalConfirmedTrades =
    solMetrics.confirmedTradesCount + evmMetrics.confirmedTradesCount;

  let spotValuationStatus: ProductCategoryMetrics["valuationStatus"] = "zero";
  let spotVolumeUsd: string | null = "0.00000000";

  if (totalConfirmedTrades > 0) {
    const activeStatuses = [
      solMetrics.confirmedTradesCount > 0 ? solMetrics.valuationStatus : null,
      evmMetrics.confirmedTradesCount > 0 ? evmMetrics.valuationStatus : null,
    ].filter((s): s is NetworkTradeMetrics["valuationStatus"] => s !== null);

    if (activeStatuses.every((s) => s === "available")) {
      spotValuationStatus = "available";
      const totalUsd =
        parseNumericToScaledBigInt(solMetrics.volumeUsd) +
        parseNumericToScaledBigInt(evmMetrics.volumeUsd);
      spotVolumeUsd = formatScaledUsd(totalUsd);
    } else if (
      activeStatuses.some((s) => s === "available" || s === "partial")
    ) {
      spotValuationStatus = "partial";
      const totalUsd =
        parseNumericToScaledBigInt(solMetrics.volumeUsd) +
        parseNumericToScaledBigInt(evmMetrics.volumeUsd);
      spotVolumeUsd = formatScaledUsd(totalUsd);
    } else {
      spotValuationStatus = "unavailable";
      spotVolumeUsd = null;
    }
  }

  const verifiedTrades: VerifiedTradeHistoryItem[] = [
    ...solanaVerified,
    ...evmVerified,
  ].map((r) => ({
    tradeId: r.tradeId,
    network: r.network,
    productCategory: "spot",
    direction: r.direction,
    tokenAddress: r.tokenAddress,
    txReference: r.txReference,
    amountRaw: r.actualVolumeRaw,
    amountAssetSymbol: r.amountAssetSymbol,
    feeAmountRaw: r.feeAmountRaw,
    reconciliationStatus: "reconciled",
    confirmedAt: r.confirmedAt,
  }));

  return {
    summary: {
      confirmedTradesCount: totalConfirmedTrades,
      byProductCategory: {
        spot: {
          category: "spot",
          confirmedTradesCount: totalConfirmedTrades,
          volumeUsd: spotVolumeUsd,
          valuationStatus: spotValuationStatus,
        },
        trench: {
          category: "trench",
          confirmedTradesCount: 0,
          volumeUsd: null,
          valuationStatus: "unavailable",
        },
        perp: {
          category: "perp",
          confirmedTradesCount: 0,
          volumeUsd: null,
          valuationStatus: "unavailable",
        },
      },
      byNetwork: {
        solana: solMetrics,
        robinhood: evmMetrics,
      },
    },
    verifiedTrades,
  };
}

/**
 * Authoritative read path for verified trader financial aggregates and trade history.
 */
export async function getAuthoritativeTraderFinancials(params: {
  userId: string;
  includeSolana: boolean;
  includeRobinhood: boolean;
  sort: "newest" | "oldest";
}): Promise<{
  summary: TraderFinancialSummary;
  verifiedTrades: VerifiedTradeHistoryItem[];
}> {
  const db = getDb();
  const orderDir = params.sort === "oldest" ? asc : desc;

  const [solRows, evmRows] = await Promise.all([
    params.includeSolana
      ? db
          .select({
            id: solanaTradeExecution.id,
            direction: solanaTradeExecution.direction,
            tokenMint: solanaTradeExecution.tokenMint,
            txSignature: solanaTradeExecution.txSignature,
            executionStatus: solanaTradeExecution.executionStatus,
            confirmationStatus: solanaTradeExecution.confirmationStatus,
            reconciliationStatus: solanaTradeExecution.reconciliationStatus,
            onChainFeeDelta: solanaTradeExecution.onChainFeeDelta,
            usdValuationStatus: solanaTradeExecution.usdValuationStatus,
            tradeUsdAmount: solanaTradeExecution.tradeUsdAmount,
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
              eq(solanaTradeExecution.userId, params.userId),
              eq(solanaTradeExecution.network, "solana"),
              eq(solanaTradeExecution.executionStatus, "confirmed"),
              eq(solanaTradeExecution.confirmationStatus, "confirmed"),
              eq(solanaTradeExecution.reconciliationStatus, "reconciled"),
              eq(platformFeeLedger.reconciliationStatus, "reconciled"),
              eq(platformFeeLedger.network, "solana"),
            ),
          )
          .orderBy(
            orderDir(solanaTradeExecution.confirmedAt),
            orderDir(solanaTradeExecution.id),
          )
      : Promise.resolve([]),
    params.includeRobinhood
      ? db
          .select({
            id: evmTradeExecution.id,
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
              eq(evmTradeExecution.userId, params.userId),
              eq(evmTradeExecution.network, "robinhood"),
              eq(evmTradeExecution.executionStatus, "confirmed"),
              eq(evmTradeExecution.confirmationStatus, "confirmed"),
              eq(evmTradeExecution.reconciliationStatus, "reconciled"),
              isNotNull(evmTradeExecution.actualInputAmount),
              isNotNull(evmTradeExecution.actualOutputAmount),
              isNotNull(evmTradeExecution.onChainFeeEth),
              eq(platformFeeLedger.reconciliationStatus, "reconciled"),
              eq(platformFeeLedger.network, "robinhood"),
            ),
          )
          .orderBy(
            orderDir(evmTradeExecution.confirmedAt),
            orderDir(evmTradeExecution.id),
          )
      : Promise.resolve([]),
  ]);

  const result = computeVerifiedTraderFinancials({
    solanaCandidates: solRows,
    evmCandidates: evmRows,
  });

  result.verifiedTrades.sort((a, b) => {
    const cmp = a.confirmedAt.localeCompare(b.confirmedAt);
    if (cmp !== 0) return params.sort === "oldest" ? cmp : -cmp;
    return params.sort === "oldest"
      ? a.tradeId.localeCompare(b.tradeId)
      : b.tradeId.localeCompare(a.tradeId);
  });

  return result;
}

/**
 * Creator fee aggregates are excluded from verified outputs until creator attribution
 * has independently passed its audit. Never invents or approximates creator earnings.
 */
export function getExcludedCreatorFinancialAggregates(): CreatorAttributedFeesSummary {
  return {
    totalAttributedTradesCount: 0,
    status: "excluded",
    byNetwork: {
      solana: {
        network: "solana",
        attributedTradesCount: 0,
        feesEarnedRaw: null,
        feeAssetSymbol: "WSOL",
        feeAssetDecimals: 9,
        feesEarnedUsd: null,
        valuationStatus: "unavailable",
      },
      robinhood: {
        network: "robinhood",
        attributedTradesCount: 0,
        feesEarnedRaw: null,
        feeAssetSymbol: "ETH",
        feeAssetDecimals: 18,
        feesEarnedUsd: null,
        valuationStatus: "unavailable",
      },
    },
  };
}
