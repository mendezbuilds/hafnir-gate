import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  nativeTokenLaunch,
  platformActivity,
  platformFeeLedger,
  referralAttribution,
  walletIdentity,
} from "@/lib/db/schema";
import { getMarketDataSnapshot } from "@/lib/services/market-data";
import { isProductionFeeLedgerEligibleNetwork } from "@/lib/networks/registry";
import { normalizeWalletAddress } from "@/lib/wallet/chains";

export type FeeLedgerNetwork = "solana" | "robinhood";
export type FeeLedgerProductCategory = "spot" | "trench" | "perp";

export interface FeeUsdValuation {
  usdValuationStatus: "available" | "unavailable";
  feeAssetPriceUsd: string | null;
  feeUsdAmount: string | null;
  valuationSource: string | null;
  valuedAt: Date | null;
}

export interface TradeNotionalUsdValuation {
  usdValuationStatus: "available" | "unavailable";
  tradeUsdAmount: string | null;
  valuationSource: string | null;
  valuedAt: Date | null;
}

const MAX_LIVE_VALUATION_AGE_MS = 2 * 60 * 1000; // 2 minutes max drift between execution and price snapshot
const MAX_LIVE_VALUATION_FUTURE_SKEW_MS = 120_000; // 2 minutes

export interface TrustedFeeAttribution {
  traderUserId: string;
  traderWallet: string;
  creatorUserId: string | null;
  creatorWallet: string | null;
  referrerUserId: string | null;
  attributionStatus:
    | "complete"
    | "creator_wallet_only"
    | "trader_only"
    | "unavailable";
}

const USD_SCALE_DECIMALS = 8;
const USD_SCALE_FACTOR = BigInt(100_000_000); // 1e8

/**
 * Formats a scaled BigInt integer (1e8 = 1.00000000) into a fixed 8-decimal string
 * without floating-point arithmetic on raw token/native amounts.
 */
export function formatScaledUsd(scaledValue: bigint): string {
  const negative = scaledValue < BigInt(0);
  const abs = negative ? -scaledValue : scaledValue;
  const whole = abs / USD_SCALE_FACTOR;
  const frac = (abs % USD_SCALE_FACTOR)
    .toString()
    .padStart(USD_SCALE_DECIMALS, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${frac}`;
}

/**
 * Parses a positive decimal price (number or string) into a 1e8-scaled BigInt
 * using exact decimal-string splitting rather than float multiplication.
 */
export function parseDecimalPriceToScaledBigInt(
  priceInput: number | string,
): bigint | null {
  let str: string;
  if (typeof priceInput === "number") {
    if (!Number.isFinite(priceInput) || priceInput <= 0) return null;
    str = priceInput.toFixed(USD_SCALE_DECIMALS);
  } else {
    str = priceInput.trim();
  }

  if (!/^\d+(\.\d+)?$/.test(str)) {
    return null;
  }

  const [whole, frac = ""] = str.split(".");
  const paddedFrac = frac
    .padEnd(USD_SCALE_DECIMALS, "0")
    .slice(0, USD_SCALE_DECIMALS);
  const scaled = BigInt(whole) * USD_SCALE_FACTOR + BigInt(paddedFrac);
  return scaled > BigInt(0) ? scaled : null;
}

/**
 * Computes exact USD valuation using BigInt fixed-point arithmetic (1e8 scale)
 * from raw base units and asset decimals.
 */
export function computeAssetUsdFixedPoint(params: {
  amountRaw: string;
  assetDecimals: number;
  priceUsd: number | string;
}): { assetPriceUsd: string; usdAmount: string; usdScaled: bigint } | null {
  if (
    !/^[1-9]\d*$/.test(params.amountRaw) ||
    !Number.isInteger(params.assetDecimals) ||
    params.assetDecimals < 0 ||
    params.assetDecimals > 36
  ) {
    return null;
  }

  const priceScaled = parseDecimalPriceToScaledBigInt(params.priceUsd);
  if (!priceScaled) {
    return null;
  }

  const rawBig = BigInt(params.amountRaw);
  const divisor = BigInt(10) ** BigInt(params.assetDecimals);
  const usdScaled = (rawBig * priceScaled) / divisor;

  return {
    assetPriceUsd: formatScaledUsd(priceScaled),
    usdAmount: formatScaledUsd(usdScaled),
    usdScaled,
  };
}

/**
 * Computes exact USD fee valuation using BigInt fixed-point arithmetic
 * from raw base units and asset decimals.
 */
export function computeFeeUsdFixedPoint(params: {
  feeAmountRaw: string;
  feeAssetDecimals: number;
  priceUsd: number;
}): { feeAssetPriceUsd: string; feeUsdAmount: string } | null {
  const computed = computeAssetUsdFixedPoint({
    amountRaw: params.feeAmountRaw,
    assetDecimals: params.feeAssetDecimals,
    priceUsd: params.priceUsd,
  });
  if (!computed) return null;
  return {
    feeAssetPriceUsd: computed.assetPriceUsd,
    feeUsdAmount: computed.usdAmount,
  };
}

function unavailableTradeNotionalValuation(): TradeNotionalUsdValuation {
  return {
    usdValuationStatus: "unavailable",
    tradeUsdAmount: null,
    valuationSource: null,
    valuedAt: null,
  };
}

/**
 * Resolves a trustworthy USD notional valuation snapshot for a confirmed trade's
 * gross native amount (WSOL or ETH). Never uses current market prices for historical
 * executions older than the bounded live confirmation window.
 */
export async function resolveTradeNotionalUsdValuation(params: {
  assetSymbol: "WSOL" | "ETH";
  amountRaw: string;
  assetDecimals: 9 | 18;
  executedAt: Date;
  now?: Date;
}): Promise<TradeNotionalUsdValuation> {
  if (
    !(params.executedAt instanceof Date) ||
    Number.isNaN(params.executedAt.getTime()) ||
    !/^[1-9]\d*$/.test(params.amountRaw)
  ) {
    return unavailableTradeNotionalValuation();
  }

  const now = params.now ?? new Date();
  const ageMs = now.getTime() - params.executedAt.getTime();
  if (
    ageMs > MAX_LIVE_VALUATION_AGE_MS ||
    ageMs < -MAX_LIVE_VALUATION_FUTURE_SKEW_MS
  ) {
    return unavailableTradeNotionalValuation();
  }

  const nativeSymbol = params.assetSymbol === "WSOL" ? "SOL" : "ETH";

  try {
    const snapshot = await getMarketDataSnapshot();
    if (snapshot.status !== "live") {
      return unavailableTradeNotionalValuation();
    }

    if (
      typeof snapshot.fetchedAt !== "number" ||
      !Number.isFinite(snapshot.fetchedAt)
    ) {
      return unavailableTradeNotionalValuation();
    }

    const snapshotDriftMs = Math.abs(
      snapshot.fetchedAt - params.executedAt.getTime(),
    );
    if (snapshotDriftMs > MAX_LIVE_VALUATION_AGE_MS) {
      return unavailableTradeNotionalValuation();
    }

    const priceUsd = snapshot.nativePricesUsd?.[nativeSymbol];
    if (
      typeof priceUsd !== "number" ||
      !Number.isFinite(priceUsd) ||
      priceUsd <= 0
    ) {
      return unavailableTradeNotionalValuation();
    }

    const computed = computeAssetUsdFixedPoint({
      amountRaw: params.amountRaw,
      assetDecimals: params.assetDecimals,
      priceUsd,
    });
    if (!computed || computed.usdScaled <= BigInt(0)) {
      return unavailableTradeNotionalValuation();
    }

    return {
      usdValuationStatus: "available",
      tradeUsdAmount: computed.usdAmount,
      valuationSource: `${snapshot.providerName ?? "CoinGecko"}:confirmation_spot`,
      valuedAt: new Date(snapshot.fetchedAt),
    };
  } catch {
    return unavailableTradeNotionalValuation();
  }
}

/**
 * Resolves a trustworthy USD valuation snapshot for the fee asset.
 * Never fabricates prices: returns `unavailable` when live pricing is absent.
 */
export async function resolveFeeUsdValuation(params: {
  feeAssetSymbol: "WSOL" | "ETH";
  feeAmountRaw: string;
  feeAssetDecimals: number;
}): Promise<FeeUsdValuation> {
  const nativeSymbol = params.feeAssetSymbol === "WSOL" ? "SOL" : "ETH";

  try {
    const snapshot = await getMarketDataSnapshot();
    if (snapshot.status !== "live") {
      return {
        usdValuationStatus: "unavailable",
        feeAssetPriceUsd: null,
        feeUsdAmount: null,
        valuationSource: null,
        valuedAt: null,
      };
    }

    const priceUsd = snapshot.nativePricesUsd?.[nativeSymbol];
    if (
      typeof priceUsd !== "number" ||
      !Number.isFinite(priceUsd) ||
      priceUsd <= 0
    ) {
      return {
        usdValuationStatus: "unavailable",
        feeAssetPriceUsd: null,
        feeUsdAmount: null,
        valuationSource: null,
        valuedAt: null,
      };
    }

    const computed = computeFeeUsdFixedPoint({
      feeAmountRaw: params.feeAmountRaw,
      feeAssetDecimals: params.feeAssetDecimals,
      priceUsd,
    });
    if (!computed) {
      return {
        usdValuationStatus: "unavailable",
        feeAssetPriceUsd: null,
        feeUsdAmount: null,
        valuationSource: null,
        valuedAt: null,
      };
    }

    return {
      usdValuationStatus: "available",
      feeAssetPriceUsd: computed.feeAssetPriceUsd,
      feeUsdAmount: computed.feeUsdAmount,
      valuationSource: snapshot.providerName ?? "CoinGecko",
      valuedAt: new Date(),
    };
  } catch {
    return {
      usdValuationStatus: "unavailable",
      feeAssetPriceUsd: null,
      feeUsdAmount: null,
      valuationSource: null,
      valuedAt: null,
    };
  }
}

/**
 * Resolves trusted server-side attribution for trader, creator, and referrer.
 * Never accepts client-supplied creator or referrer IDs.
 */
export async function resolveTrustedFeeAttribution(params: {
  network: FeeLedgerNetwork;
  tokenAddress: string;
  traderUserId: string;
  traderWallet: string;
}): Promise<TrustedFeeAttribution> {
  if (!isProductionFeeLedgerEligibleNetwork(params.network)) {
    return {
      traderUserId: params.traderUserId,
      traderWallet: params.traderWallet,
      creatorUserId: null,
      creatorWallet: null,
      referrerUserId: null,
      attributionStatus: "unavailable",
    };
  }
  if (!params.traderUserId.trim() || !params.traderWallet.trim()) {
    return {
      traderUserId: params.traderUserId,
      traderWallet: params.traderWallet,
      creatorUserId: null,
      creatorWallet: null,
      referrerUserId: null,
      attributionStatus: "unavailable",
    };
  }

  let creatorUserId: string | null = null;
  let creatorWallet: string | null = null;

  try {
    const db = getDb();
    const tokenPredicate =
      params.network === "robinhood"
        ? sql`lower(${nativeTokenLaunch.tokenMintAddress}) = ${params.tokenAddress.toLowerCase()}`
        : eq(nativeTokenLaunch.tokenMintAddress, params.tokenAddress);

    const launch = await db.query.nativeTokenLaunch?.findFirst?.({
      where: and(
        eq(nativeTokenLaunch.network, params.network),
        tokenPredicate,
        eq(nativeTokenLaunch.launchPlatform, "hafnir"),
        inArray(nativeTokenLaunch.launchStatus, ["confirmed", "graduated"]),
      ),
    });

    if (launch) {
      creatorWallet = launch.creatorWallet ?? null;
      if (launch.creatorUserId && launch.creatorWallet) {
        const chainFamily = params.network === "solana" ? "solana" : "evm";
        try {
          const normalizedCreator = normalizeWalletAddress(
            chainFamily,
            launch.creatorWallet,
          );
          const linkedCreatorWallet =
            await db.query.walletIdentity?.findFirst?.({
              where: and(
                eq(walletIdentity.chainFamily, chainFamily),
                eq(
                  walletIdentity.addressNormalized,
                  normalizedCreator.addressNormalized,
                ),
              ),
              columns: { userId: true },
            });
          if (
            linkedCreatorWallet &&
            linkedCreatorWallet.userId === launch.creatorUserId
          ) {
            creatorUserId = launch.creatorUserId;
          }
        } catch {
          // Invalid creator wallet format or unverified ownership: do not attribute creatorUserId
          creatorUserId = null;
        }
      }
    }
  } catch {
    // Fail safely: preserve trader attribution even if creator lookup fails
  }

  let referrerUserId: string | null = null;
  try {
    const db = getDb();
    const attr = await db.query.referralAttribution?.findFirst?.({
      where: and(
        eq(referralAttribution.referredUserId, params.traderUserId),
        eq(referralAttribution.status, "active"),
      ),
      columns: { referrerUserId: true },
    });
    if (attr?.referrerUserId && attr.referrerUserId !== params.traderUserId) {
      referrerUserId = attr.referrerUserId;
    }
  } catch {
    // Fail safely: preserve trader/creator attribution if referral lookup fails
    referrerUserId = null;
  }

  return {
    traderUserId: params.traderUserId,
    traderWallet: params.traderWallet,
    creatorUserId,
    creatorWallet,
    referrerUserId,
    attributionStatus: creatorUserId
      ? "complete"
      : creatorWallet
        ? "creator_wallet_only"
        : "trader_only",
  };
}

export interface BuildVerifiedFeeLedgerInput {
  network: FeeLedgerNetwork;
  chainId: number | null;
  productCategory: FeeLedgerProductCategory;
  venue: "jupiter" | "pumpfun" | "meteora_dbc" | "meteora_damm_v2" | "uniswap_v3";
  solanaExecutionId: string | null;
  evmExecutionId: string | null;
  txReference: string;
  eventName: string | null;
  eventLogIndex: number | null;
  tokenAddress: string;
  direction: "buy" | "sell";
  feeAssetAddress: string;
  feeAssetSymbol: string;
  feeAssetDecimals: number;
  feeBps: number;
  feeAmountRaw: string;
  feeRecipient: string;
  feeAccount: string | null;
  reconciliationStatus: "reconciled" | "mismatch";
  confirmedAt: Date;
  valuation: FeeUsdValuation;
  attribution: TrustedFeeAttribution;
  auditMetadata?: Record<string, unknown>;
}

/**
 * Builds an immutable `platform_fee_ledger` row for a verified, reconciled execution.
 * Returns null if the fee is non-positive, invalid, or unreconciled.
 */
export function buildVerifiedFeeLedgerValues(
  input: BuildVerifiedFeeLedgerInput,
): typeof platformFeeLedger.$inferInsert | null {
  if (!isProductionFeeLedgerEligibleNetwork(input.network)) {
    return null;
  }
  if (input.reconciliationStatus !== "reconciled") {
    return null;
  }
  if (!/^[1-9]\d*$/.test(input.feeAmountRaw)) {
    return null;
  }
  if (
    !Number.isInteger(input.feeBps) ||
    input.feeBps < 0 ||
    input.feeBps > 10_000
  ) {
    return null;
  }

  const execId = input.solanaExecutionId ?? input.evmExecutionId;
  if (!execId) {
    return null;
  }
  if (
    input.network === "solana" &&
    (input.solanaExecutionId === null || input.evmExecutionId !== null)
  ) {
    return null;
  }
  if (
    input.network === "robinhood" &&
    (input.evmExecutionId === null || input.solanaExecutionId !== null)
  ) {
    return null;
  }

  const valuationComplete =
    input.valuation.usdValuationStatus === "available" &&
    input.valuation.feeAssetPriceUsd !== null &&
    input.valuation.feeUsdAmount !== null &&
    input.valuation.valuationSource !== null &&
    input.valuation.valuedAt !== null;

  const valuationUnavailable =
    input.valuation.usdValuationStatus === "unavailable" &&
    input.valuation.feeAssetPriceUsd === null &&
    input.valuation.feeUsdAmount === null &&
    input.valuation.valuationSource === null &&
    input.valuation.valuedAt === null;

  if (!valuationComplete && !valuationUnavailable) {
    return null;
  }

  return {
    id: `fee_${randomUUID()}`,
    idempotencyKey: `fee:${input.network}:${execId}`,
    network: input.network,
    chainId: input.chainId,
    productCategory: input.productCategory,
    venue: input.venue,
    solanaExecutionId: input.solanaExecutionId,
    evmExecutionId: input.evmExecutionId,
    txReference: input.txReference,
    eventName: input.eventName,
    eventLogIndex: input.eventLogIndex,
    tokenAddress: input.tokenAddress,
    direction: input.direction,
    feeAssetAddress: input.feeAssetAddress,
    feeAssetSymbol: input.feeAssetSymbol,
    feeAssetDecimals: input.feeAssetDecimals,
    feeBps: input.feeBps,
    feeAmountRaw: input.feeAmountRaw,
    feeRecipient: input.feeRecipient,
    feeAccount: input.feeAccount,
    usdValuationStatus: input.valuation.usdValuationStatus,
    feeAssetPriceUsd: input.valuation.feeAssetPriceUsd,
    feeUsdAmount: input.valuation.feeUsdAmount,
    valuationSource: input.valuation.valuationSource,
    valuedAt: input.valuation.valuedAt,
    traderUserId: input.attribution.traderUserId,
    traderWallet: input.attribution.traderWallet,
    creatorUserId: input.attribution.creatorUserId,
    creatorWallet: input.attribution.creatorWallet,
    referrerUserId: input.attribution.referrerUserId,
    attributionStatus: input.attribution.attributionStatus,
    reconciliationStatus: input.reconciliationStatus,
    confirmedAt: input.confirmedAt,
    reconciledAt: new Date(),
    auditMetadata: input.auditMetadata
      ? JSON.stringify(input.auditMetadata)
      : null,
  };
}

/**
 * Builds a deterministic, idempotent `platform_activity` row for a confirmed trade.
 */
export function buildConfirmedTradeActivityValues(params: {
  tradeId: string;
  userId: string;
  network: FeeLedgerNetwork;
  direction: "buy" | "sell";
  tokenAddress: string;
  txReference: string;
  feeAssetSymbol: string;
  feeAmountRaw: string;
  reconciliationStatus: "reconciled" | "mismatch";
  valuation: FeeUsdValuation;
}): typeof platformActivity.$inferInsert {
  const networkLabel =
    params.network === "solana" ? "Solana" : "Robinhood Chain";
  const dirLabel = params.direction === "buy" ? "Buy" : "Sell";

  return {
    id: `activity_trade_${params.tradeId}`,
    userId: params.userId,
    category: "trading",
    eventType:
      params.network === "solana"
        ? "solana_swap_confirmed"
        : "robinhood_swap_confirmed",
    title: `${networkLabel} ${dirLabel} Confirmed`,
    detail: `Confirmed ${params.direction} for ${params.tokenAddress} (${params.txReference.slice(0, 12)}…)`,
    metadata: JSON.stringify({
      tradeId: params.tradeId,
      network: params.network,
      productCategory: "spot",
      direction: params.direction,
      tokenAddress: params.tokenAddress,
      txReference: params.txReference,
      feeAssetSymbol: params.feeAssetSymbol,
      feeAmountRaw: params.feeAmountRaw,
      reconciliationStatus: params.reconciliationStatus,
      usdValuationStatus: params.valuation.usdValuationStatus,
      feeUsdAmount: params.valuation.feeUsdAmount,
      status: "confirmed",
      isFeeGenerating: true,
    }),
  };
}

export interface ConfirmedExecutionCondition {
  network: FeeLedgerNetwork;
  executionId: string;
  txReference: string;
}

/**
 * Builds a conditional SQL INSERT for `platform_fee_ledger` that only inserts
 * if the originating execution row is currently in `execution_status = 'confirmed'`
 * with the matching transaction reference. Prevents orphan fee rows on concurrent
 * confirmation/failure races inside `db.batch()`.
 */
export function buildConditionalLedgerInsertQuery(
  db: ReturnType<typeof getDb>,
  values: typeof platformFeeLedger.$inferInsert,
  condition: ConfirmedExecutionCondition,
) {
  const execTable =
    condition.network === "solana"
      ? "solana_trade_execution"
      : "evm_trade_execution";
  const txCol = condition.network === "solana" ? "tx_signature" : "tx_hash";

  return db.execute(sql`
    INSERT INTO "platform_fee_ledger" (
      "id", "idempotency_key", "network", "chain_id", "product_category", "venue",
      "solana_execution_id", "evm_execution_id", "tx_reference", "event_name",
      "event_log_index", "token_address", "direction", "fee_asset_address",
      "fee_asset_symbol", "fee_asset_decimals", "fee_bps", "fee_amount_raw",
      "fee_recipient", "fee_account", "usd_valuation_status", "fee_asset_price_usd",
      "fee_usd_amount", "valuation_source", "valued_at", "trader_user_id",
      "trader_wallet", "creator_user_id", "creator_wallet", "referrer_user_id",
      "attribution_status", "reconciliation_status", "confirmed_at", "reconciled_at",
      "audit_metadata"
    )
    SELECT
      ${values.id}, ${values.idempotencyKey}, ${values.network}, ${values.chainId ?? null},
      ${values.productCategory}, ${values.venue}, ${values.solanaExecutionId ?? null},
      ${values.evmExecutionId ?? null}, ${values.txReference}, ${values.eventName ?? null},
      ${values.eventLogIndex ?? null}, ${values.tokenAddress}, ${values.direction},
      ${values.feeAssetAddress}, ${values.feeAssetSymbol}, ${values.feeAssetDecimals},
      ${values.feeBps}, ${values.feeAmountRaw}, ${values.feeRecipient},
      ${values.feeAccount ?? null}, ${values.usdValuationStatus ?? "unavailable"},
      ${values.feeAssetPriceUsd ?? null}, ${values.feeUsdAmount ?? null},
      ${values.valuationSource ?? null}, ${values.valuedAt ?? null},
      ${values.traderUserId}, ${values.traderWallet}, ${values.creatorUserId ?? null},
      ${values.creatorWallet ?? null}, ${values.referrerUserId ?? null},
      ${values.attributionStatus ?? "trader_only"}, ${values.reconciliationStatus},
      ${values.confirmedAt}, ${values.reconciledAt ?? new Date()},
      ${values.auditMetadata ?? null}
    WHERE EXISTS (
      SELECT 1 FROM ${sql.raw(`"${execTable}"`)}
      WHERE "id" = ${condition.executionId}
        AND "execution_status" = 'confirmed'
        AND ${sql.raw(`"${txCol}"`)} = ${condition.txReference}
    )
    ON CONFLICT DO NOTHING
  `);
}

/**
 * Builds a conditional SQL INSERT for `platform_activity` that only inserts
 * if the originating execution row is currently in `execution_status = 'confirmed'`.
 */
export function buildConditionalActivityInsertQuery(
  db: ReturnType<typeof getDb>,
  values: typeof platformActivity.$inferInsert,
  condition: ConfirmedExecutionCondition,
) {
  const execTable =
    condition.network === "solana"
      ? "solana_trade_execution"
      : "evm_trade_execution";
  const txCol = condition.network === "solana" ? "tx_signature" : "tx_hash";

  return db.execute(sql`
    INSERT INTO "platform_activity" (
      "id", "user_id", "category", "event_type", "title", "detail", "metadata"
    )
    SELECT
      ${values.id}, ${values.userId}, ${values.category}, ${values.eventType},
      ${values.title}, ${values.detail}, ${values.metadata ?? null}
    WHERE EXISTS (
      SELECT 1 FROM ${sql.raw(`"${execTable}"`)}
      WHERE "id" = ${condition.executionId}
        AND "execution_status" = 'confirmed'
        AND ${sql.raw(`"${txCol}"`)} = ${condition.txReference}
    )
    ON CONFLICT DO NOTHING
  `);
}
