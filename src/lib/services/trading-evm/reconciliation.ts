import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { parseEventLogs, type PublicClient } from "viem";
import {
  requireNotSuspended,
  requireTradingCapability,
} from "@/lib/auth/authorization";
import {
  PLATFORM_ACTIVITY_EVENTS,
  recordIdempotentPlatformActivity,
} from "@/lib/services/activity";
import { getDb } from "@/lib/db";
import { processConfirmedTradeEffects } from "@/lib/services/unified-activity";
import { recordTradeRewardsSafely } from "@/lib/services/rewards/ledger";
import {
  isProductionRewardsEligibleNetwork,
  ROBINHOOD_MAINNET_CHAIN_ID,
} from "@/lib/networks/registry";
import {
  evmTradeExecution,
  platformActivity,
  platformFeeLedger,
} from "@/lib/db/schema";
import {
  buildConditionalActivityInsertQuery,
  buildConditionalLedgerInsertQuery,
  buildConfirmedTradeActivityValues,
  buildVerifiedFeeLedgerValues,
  resolveFeeUsdValuation,
  resolveTradeNotionalUsdValuation,
  resolveTrustedFeeAttribution,
} from "@/lib/services/fee-ledger";
import { HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI } from "./abi";
import { createRobinhoodPublicClient } from "./config";
import {
  BPS_DENOMINATOR,
  HAFNIR_EVM_FEE_BPS,
  ROBINHOOD_CHAIN_ID,
  type ConfirmedEvmTradeResult,
  type EvmConfirmTradeRequest,
  type EvmFailTradeRequest,
  type EvmTradeDirection,
} from "./types";

const MAX_CLOCK_SKEW_MS = 120_000; // 2 minutes bounded clock skew

function validateRobinhoodMainnetExecutionRecord(trade: {
  network?: string | null;
  chainId?: number | null;
}): { ok: true } | { ok: false; error: string } {
  if (trade.network !== "robinhood") {
    return {
      ok: false,
      error: `Unsupported or missing EVM execution network: "${String(trade.network ?? "")}". Only "robinhood" is supported.`,
    };
  }
  if (
    typeof trade.chainId !== "number" ||
    !Number.isInteger(trade.chainId) ||
    trade.chainId !== ROBINHOOD_MAINNET_CHAIN_ID
  ) {
    return {
      ok: false,
      error: `Unsupported or missing EVM execution chainId: "${String(trade.chainId ?? "")}". Expected Robinhood Chain (${ROBINHOOD_MAINNET_CHAIN_ID}).`,
    };
  }
  return { ok: true };
}

function serializeEvmTradeRecord(
  row: typeof evmTradeExecution.$inferSelect,
): ConfirmedEvmTradeResult {
  return {
    tradeId: row.id,
    txHash: row.txHash ?? "",
    approvalTxHash: row.approvalTxHash ?? null,
    network: "robinhood",
    chainId: row.chainId,
    direction: row.direction as EvmTradeDirection,
    tokenAddress: row.tokenAddress,
    poolAddress: row.poolAddress ?? null,
    feeTier: row.feeTier,
    userWallet: row.userWallet,
    expectedInputAmount: row.expectedInputAmount,
    expectedOutputAmount: row.expectedOutputAmount,
    actualInputAmount: row.actualInputAmount ?? null,
    actualOutputAmount: row.actualOutputAmount ?? null,
    hafnirFeeBps: row.hafnirFeeBps,
    expectedFeeEth: row.expectedFeeEth,
    onChainFeeEth: row.onChainFeeEth ?? null,
    feeAsset: row.feeAsset,
    feeRouterAddress: row.feeRouterAddress,
    feeRecipient: row.feeRecipient,
    executionStatus: row.executionStatus,
    confirmationStatus: row.confirmationStatus,
    reconciliationStatus: row.reconciliationStatus,
    blockNumber: row.blockNumber ?? null,
    confirmedAt: row.confirmedAt ? row.confirmedAt.toISOString() : null,
  };
}

/**
 * Confirms a submitted Robinhood Chain (4663) swap transaction on-chain,
 * verifies receipt sender/destination/status/block timestamp, decodes and
 * strictly matches the `HafnirSwapExecuted` event, and atomically reconciles
 * the ledger record.
 */
export async function confirmAndReconcileEvmTrade(
  userId: string,
  input: EvmConfirmTradeRequest,
  clientOverride?: PublicClient,
): Promise<
  | { ok: true; data: ConfirmedEvmTradeResult }
  | { ok: false; retryable?: boolean; error: string }
> {
  if (!userId.trim()) {
    return { ok: false, error: "Unauthorized: authenticated user required." };
  }

  const authz = await requireTradingCapability(userId);
  if (!authz.ok) {
    return { ok: false, error: authz.error };
  }

  if (input.network !== "robinhood") {
    return {
      ok: false,
      error: "Only Robinhood Chain (4663) trades are supported.",
    };
  }

  const db = getDb();
  const trade = await db.query.evmTradeExecution.findFirst({
    where: eq(evmTradeExecution.id, input.tradeId),
  });

  if (!trade) {
    return { ok: false, error: "Trade execution record not found." };
  }
  if (trade.userId !== userId) {
    return { ok: false, error: "Forbidden: trade belongs to another user." };
  }
  const tradeNetCheck = validateRobinhoodMainnetExecutionRecord(trade);
  if (!tradeNetCheck.ok) {
    return tradeNetCheck;
  }

  const normalizedTxHash = input.txHash.toLowerCase();

  // Idempotent replay handling (MED-3: verify & recover missing accounting records)
  if (
    trade.executionStatus === "confirmed" &&
    trade.txHash?.toLowerCase() === normalizedTxHash
  ) {
    if (
      trade.confirmationStatus !== "confirmed" ||
      (trade.reconciliationStatus !== "reconciled" &&
        trade.reconciliationStatus !== "mismatch")
    ) {
      return {
        ok: false,
        error:
          "Robinhood trade record is marked confirmed without a valid reconciliation state.",
      };
    }

    const ledgerFinder = db.query.platformFeeLedger?.findFirst;
    const activityFinder = db.query.platformActivity?.findFirst;
    if (
      typeof ledgerFinder !== "function" ||
      typeof activityFinder !== "function"
    ) {
      return {
        ok: false,
        error:
          "Ledger and activity query stores are unavailable for replay verification.",
      };
    }

    const existingLedger = await ledgerFinder({
      where: eq(platformFeeLedger.evmExecutionId, trade.id),
    });
    const existingActivity = await activityFinder({
      where: eq(platformActivity.id, `activity_trade_${trade.id}`),
    });

    const needLedger =
      trade.reconciliationStatus === "reconciled" && !existingLedger;
    const needActivity = !existingActivity;

    if (!needLedger && !needActivity) {
      return { ok: true, data: serializeEvmTradeRecord(trade) };
    }

    const verifiedFeeEth = trade.onChainFeeEth ?? null;
    if (needLedger) {
      if (!verifiedFeeEth || !/^[1-9]\d*$/.test(verifiedFeeEth)) {
        return {
          ok: false,
          retryable: true,
          error:
            "Confirmed Robinhood trade is missing verified on-chain fee data for ledger recovery.",
        };
      }
      if (
        !trade.actualInputAmount ||
        !/^[1-9]\d*$/.test(trade.actualInputAmount) ||
        !trade.actualOutputAmount ||
        !/^\d+$/.test(trade.actualOutputAmount)
      ) {
        return {
          ok: false,
          retryable: true,
          error:
            "Confirmed Robinhood trade is missing verified actual execution amounts for ledger recovery.",
        };
      }
      const feeBig = BigInt(verifiedFeeEth);
      const isBuy = trade.direction === "buy";
      const expected = isBuy
        ? (BigInt(trade.actualInputAmount) * BigInt(HAFNIR_EVM_FEE_BPS)) /
          BigInt(BPS_DENOMINATOR)
        : ((BigInt(trade.actualOutputAmount) + feeBig) *
            BigInt(HAFNIR_EVM_FEE_BPS)) /
          BigInt(BPS_DENOMINATOR);
      if (feeBig !== expected) {
        return {
          ok: false,
          error:
            "Confirmed Robinhood trade failed 1% fee arithmetic check during ledger recovery.",
        };
      }
    }

    const feeStr = verifiedFeeEth ?? "0";
    const valuation =
      needLedger && /^[1-9]\d*$/.test(feeStr)
        ? await resolveFeeUsdValuation({
            feeAssetSymbol: "ETH",
            feeAmountRaw: feeStr,
            feeAssetDecimals: 18,
          })
        : {
            usdValuationStatus: "unavailable" as const,
            feeAssetPriceUsd: null,
            feeUsdAmount: null,
            valuationSource: null,
            valuedAt: null,
          };

    const attribution = needLedger
      ? await resolveTrustedFeeAttribution({
          network: "robinhood",
          tokenAddress: trade.tokenAddress,
          traderUserId: trade.userId,
          traderWallet: trade.userWallet,
        })
      : null;

    const ledgerValues =
      needLedger && attribution
        ? buildVerifiedFeeLedgerValues({
            network: "robinhood",
            chainId: trade.chainId,
            productCategory: "spot",
            venue: "uniswap_v3",
            solanaExecutionId: null,
            evmExecutionId: trade.id,
            txReference: normalizedTxHash,
            eventName: "HafnirSwapExecuted",
            eventLogIndex: null,
            tokenAddress: trade.tokenAddress,
            direction: trade.direction as "buy" | "sell",
            feeAssetAddress: "0x0000000000000000000000000000000000000000",
            feeAssetSymbol: "ETH",
            feeAssetDecimals: 18,
            feeBps: trade.hafnirFeeBps,
            feeAmountRaw: feeStr,
            feeRecipient: trade.feeRecipient,
            feeAccount: trade.feeRouterAddress,
            reconciliationStatus: "reconciled",
            confirmedAt: trade.confirmedAt ?? trade.createdAt,
            valuation,
            attribution,
            auditMetadata: { recoveredOnReplay: true },
          })
        : null;

    const activityValues = needActivity
      ? buildConfirmedTradeActivityValues({
          tradeId: trade.id,
          userId: trade.userId,
          network: "robinhood",
          direction: trade.direction as "buy" | "sell",
          tokenAddress: trade.tokenAddress,
          txReference: normalizedTxHash,
          feeAssetSymbol: "ETH",
          feeAmountRaw: feeStr,
          reconciliationStatus:
            trade.reconciliationStatus === "reconciled"
              ? "reconciled"
              : "mismatch",
          valuation,
        })
      : null;

    const recoveryCond = {
      network: "robinhood" as const,
      executionId: trade.id,
      txReference: normalizedTxHash,
    };
    const useCondSql = typeof (db as { execute?: unknown }).execute === "function";
    const queries: unknown[] = [];

    if (ledgerValues) {
      queries.push(
        useCondSql
          ? buildConditionalLedgerInsertQuery(db, ledgerValues, recoveryCond)
          : db
              .insert(platformFeeLedger)
              .values(ledgerValues)
              .onConflictDoNothing({ target: platformFeeLedger.idempotencyKey }),
      );
    }
    if (activityValues) {
      queries.push(
        useCondSql
          ? buildConditionalActivityInsertQuery(db, activityValues, recoveryCond)
          : db
              .insert(platformActivity)
              .values(activityValues)
              .onConflictDoNothing({ target: platformActivity.id }),
      );
    }

    if (queries.length > 0) {
      if (typeof (db as { batch?: unknown }).batch === "function") {
        await (
          db as unknown as { batch: (q: unknown[]) => Promise<unknown[]> }
        ).batch(queries);
      } else {
        for (const q of queries) {
          await q;
        }
      }
    }

    await recordTradeRewardsSafely({
      chainFamily: "evm",
      executionId: trade.id,
    });

    return { ok: true, data: serializeEvmTradeRecord(trade) };
  }

  if (trade.executionStatus === "failed") {
    return {
      ok: false,
      error: "Trade has already been marked as failed.",
    };
  }

  if (trade.txHash && trade.txHash.toLowerCase() !== normalizedTxHash) {
    return {
      ok: false,
      error: "Trade record is already bound to a different transaction hash.",
    };
  }

  const client = clientOverride ?? createRobinhoodPublicClient();

  let chainId: number;
  try {
    chainId = await client.getChainId();
  } catch (err) {
    return {
      ok: false,
      retryable: true,
      error: `Unable to query Robinhood Chain RPC: ${
        err instanceof Error ? err.message : "RPC error"
      }`,
    };
  }

  if (chainId !== ROBINHOOD_CHAIN_ID) {
    return {
      ok: false,
      error: `Unexpected EVM chain ID ${chainId}; expected Robinhood Chain (${ROBINHOOD_CHAIN_ID}).`,
    };
  }

  let receipt;
  try {
    receipt = await client.getTransactionReceipt({
      hash: input.txHash as `0x${string}`,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "RPC error";
    const isNotFound =
      (err as { name?: string } | null)?.name ===
        "TransactionReceiptNotFoundError" ||
      msg.toLowerCase().includes("not found");
    return {
      ok: false,
      retryable: true,
      error: isNotFound
        ? "Transaction not yet confirmed on Robinhood Chain. Wait a moment and retry."
        : `Unable to fetch transaction receipt: ${msg}`,
    };
  }

  if (!receipt) {
    return {
      ok: false,
      retryable: true,
      error:
        "Transaction not yet confirmed on Robinhood Chain. Wait a moment and retry.",
    };
  }

  if (receipt.from.toLowerCase() !== trade.userWallet.toLowerCase()) {
    return {
      ok: false,
      error: "On-chain transaction sender does not match expected user wallet.",
    };
  }

  if (
    !receipt.to ||
    receipt.to.toLowerCase() !== trade.feeRouterAddress.toLowerCase()
  ) {
    return {
      ok: false,
      error:
        "On-chain transaction destination does not match the HAFNIR fee router.",
    };
  }

  if (receipt.status !== "success") {
    await db
      .update(evmTradeExecution)
      .set({
        txHash: normalizedTxHash,
        approvalTxHash: input.approvalTxHash?.toLowerCase() ?? trade.approvalTxHash,
        executionStatus: "failed",
        confirmationStatus: "reverted",
        reconciliationStatus: "failed",
        blockNumber: receipt.blockNumber.toString(),
        errorMessage: "Swap transaction reverted on Robinhood Chain.",
      })
      .where(
        and(
          eq(evmTradeExecution.id, trade.id),
          inArray(evmTradeExecution.executionStatus, ["prepared", "submitted"]),
        ),
      );

    return {
      ok: false,
      error: "Swap transaction reverted on Robinhood Chain.",
    };
  }

  // Verify block timestamp is not older than trade creation (minus bounded clock skew)
  let blockTimestampMs: number;
  try {
    const block = await client.getBlock({ blockNumber: receipt.blockNumber });
    blockTimestampMs = Number(block.timestamp) * 1000;
  } catch (err) {
    return {
      ok: false,
      retryable: true,
      error: `Unable to verify block timestamp on Robinhood Chain: ${
        err instanceof Error ? err.message : "RPC error"
      }`,
    };
  }

  const createdAtMs =
    trade.createdAt instanceof Date
      ? trade.createdAt.getTime()
      : new Date(trade.createdAt).getTime();
  if (blockTimestampMs < createdAtMs - MAX_CLOCK_SKEW_MS) {
    return {
      ok: false,
      error:
        "On-chain transaction predates this trade preparation (rejected as stale or substituted hash).",
    };
  }

  // Decode and strictly match HafnirSwapExecuted event from the configured fee router
  const parsedLogs = parseEventLogs({
    abi: HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI,
    logs: receipt.logs,
    eventName: "HafnirSwapExecuted",
  }).filter(
    (log) =>
      log.address.toLowerCase() === trade.feeRouterAddress.toLowerCase(),
  );

  if (parsedLogs.length === 0) {
    return {
      ok: false,
      error:
        "On-chain transaction did not emit a HafnirSwapExecuted event from the fee router.",
    };
  }

  if (parsedLogs.length > 1) {
    return {
      ok: false,
      error:
        "On-chain transaction emitted multiple HafnirSwapExecuted events from the fee router.",
    };
  }

  const swapEvent = parsedLogs[0]!.args;
  const expectedIsBuy = trade.direction === "buy";
  const expectedInput = BigInt(trade.expectedInputAmount);
  const minOutput = BigInt(trade.minOutputAmount);

  if (swapEvent.trader.toLowerCase() !== trade.userWallet.toLowerCase()) {
    return {
      ok: false,
      error: "HafnirSwapExecuted trader does not match prepared user wallet.",
    };
  }

  if (swapEvent.recipient.toLowerCase() !== trade.userWallet.toLowerCase()) {
    return {
      ok: false,
      error: "HafnirSwapExecuted recipient does not match prepared user wallet.",
    };
  }

  if (swapEvent.token.toLowerCase() !== trade.tokenAddress.toLowerCase()) {
    return {
      ok: false,
      error: "HafnirSwapExecuted token does not match prepared token address.",
    };
  }

  if (swapEvent.isBuy !== expectedIsBuy) {
    return {
      ok: false,
      error: "HafnirSwapExecuted direction does not match prepared trade.",
    };
  }

  if (Number(swapEvent.feeTier) !== trade.feeTier) {
    return {
      ok: false,
      error: `HafnirSwapExecuted feeTier (${swapEvent.feeTier}) does not match prepared feeTier (${trade.feeTier}).`,
    };
  }

  if (swapEvent.grossAmountIn !== expectedInput) {
    return {
      ok: false,
      error: `HafnirSwapExecuted grossAmountIn (${swapEvent.grossAmountIn.toString()}) does not match prepared input (${expectedInput.toString()}).`,
    };
  }

  if (swapEvent.netAmountOut < minOutput) {
    return {
      ok: false,
      error: `HafnirSwapExecuted netAmountOut (${swapEvent.netAmountOut.toString()}) is below minimum output (${minOutput.toString()}).`,
    };
  }

  // Verify exact 1% fee arithmetic on-chain
  const expectedFeeFromEvent = expectedIsBuy
    ? (swapEvent.grossAmountIn * BigInt(HAFNIR_EVM_FEE_BPS)) /
      BigInt(BPS_DENOMINATOR)
    : ((swapEvent.netAmountOut + swapEvent.feeAmountEth) *
        BigInt(HAFNIR_EVM_FEE_BPS)) /
      BigInt(BPS_DENOMINATOR);

  if (
    swapEvent.feeAmountEth <= BigInt(0) ||
    swapEvent.feeAmountEth !== expectedFeeFromEvent
  ) {
    return {
      ok: false,
      error: `HafnirSwapExecuted feeAmountEth (${swapEvent.feeAmountEth.toString()}) failed 1% fee arithmetic verification (expected ${expectedFeeFromEvent.toString()}).`,
    };
  }

  const confirmedAt = new Date(blockTimestampMs);
  const feeAmountRaw = swapEvent.feeAmountEth.toString();
  const grossEthAmountRaw = expectedIsBuy
    ? swapEvent.grossAmountIn.toString()
    : (swapEvent.netAmountOut + swapEvent.feeAmountEth).toString();

  const [valuation, tradeValuation] = await Promise.all([
    resolveFeeUsdValuation({
      feeAssetSymbol: "ETH",
      feeAmountRaw,
      feeAssetDecimals: 18,
    }),
    resolveTradeNotionalUsdValuation({
      assetSymbol: "ETH",
      amountRaw: grossEthAmountRaw,
      assetDecimals: 18,
      executedAt: confirmedAt,
    }),
  ]);

  const attribution = await resolveTrustedFeeAttribution({
    network: "robinhood",
    tokenAddress: trade.tokenAddress,
    traderUserId: trade.userId,
    traderWallet: trade.userWallet,
  });

  const ledgerValues = buildVerifiedFeeLedgerValues({
    network: "robinhood",
    chainId: trade.chainId,
    productCategory: "spot",
    venue: "uniswap_v3",
    solanaExecutionId: null,
    evmExecutionId: trade.id,
    txReference: normalizedTxHash,
    eventName: "HafnirSwapExecuted",
    eventLogIndex:
      typeof parsedLogs[0]?.logIndex === "number"
        ? parsedLogs[0].logIndex
        : null,
    tokenAddress: trade.tokenAddress,
    direction: trade.direction as "buy" | "sell",
    feeAssetAddress: "0x0000000000000000000000000000000000000000",
    feeAssetSymbol: "ETH",
    feeAssetDecimals: 18,
    feeBps: trade.hafnirFeeBps,
    feeAmountRaw,
    feeRecipient: trade.feeRecipient,
    feeAccount: trade.feeRouterAddress,
    reconciliationStatus: "reconciled",
    confirmedAt,
    valuation,
    attribution,
    auditMetadata: {
      blockNumber: receipt.blockNumber.toString(),
      poolAddress: trade.poolAddress,
      feeTier: trade.feeTier,
      expectedFeeEth: trade.expectedFeeEth,
    },
  });

  const activityValues = buildConfirmedTradeActivityValues({
    tradeId: trade.id,
    userId: trade.userId,
    network: "robinhood",
    direction: trade.direction as "buy" | "sell",
    tokenAddress: trade.tokenAddress,
    txReference: normalizedTxHash,
    feeAssetSymbol: "ETH",
    feeAmountRaw,
    reconciliationStatus: "reconciled",
    valuation,
  });

  let updatedRows: Array<typeof evmTradeExecution.$inferSelect>;

  try {
    const updateTradeQuery = db
      .update(evmTradeExecution)
      .set({
        txHash: normalizedTxHash,
        approvalTxHash:
          input.approvalTxHash?.toLowerCase() ?? trade.approvalTxHash,
        actualInputAmount: swapEvent.grossAmountIn.toString(),
        actualOutputAmount: swapEvent.netAmountOut.toString(),
        onChainFeeEth: feeAmountRaw,
        blockNumber: receipt.blockNumber.toString(),
        usdValuationStatus: tradeValuation.usdValuationStatus,
        tradeUsdAmount: tradeValuation.tradeUsdAmount,
        valuationSource: tradeValuation.valuationSource,
        valuedAt: tradeValuation.valuedAt,
        executionStatus: "confirmed",
        confirmationStatus: "confirmed",
        reconciliationStatus: "reconciled",
        errorMessage: null,
        confirmedAt,
      })
      .where(
        and(
          eq(evmTradeExecution.id, trade.id),
          inArray(evmTradeExecution.executionStatus, ["prepared", "submitted"]),
          or(
            isNull(evmTradeExecution.txHash),
            eq(evmTradeExecution.txHash, normalizedTxHash),
          ),
        ),
      )
      .returning();

    const execCond = {
      network: "robinhood" as const,
      executionId: trade.id,
      txReference: normalizedTxHash,
    };
    const useConditionalSql =
      typeof (db as { execute?: unknown }).execute === "function";

    const insertActivityQuery = useConditionalSql
      ? buildConditionalActivityInsertQuery(db, activityValues, execCond)
      : db
          .insert(platformActivity)
          .values(activityValues)
          .onConflictDoNothing({ target: platformActivity.id });

    const insertLedgerQuery = ledgerValues
      ? useConditionalSql
        ? buildConditionalLedgerInsertQuery(db, ledgerValues, execCond)
        : db
            .insert(platformFeeLedger)
            .values(ledgerValues)
            .onConflictDoNothing({ target: platformFeeLedger.idempotencyKey })
      : null;

    if (typeof (db as { batch?: unknown }).batch === "function") {
      const batchQueries = insertLedgerQuery
        ? [updateTradeQuery, insertLedgerQuery, insertActivityQuery]
        : [updateTradeQuery, insertActivityQuery];
      const batchRes = await (
        db as unknown as { batch: (q: unknown[]) => Promise<unknown[]> }
      ).batch(batchQueries);
      updatedRows = (batchRes[0] ?? []) as Array<
        typeof evmTradeExecution.$inferSelect
      >;
    } else {
      updatedRows = await updateTradeQuery;
      if (updatedRows.length > 0) {
        if (insertLedgerQuery) await insertLedgerQuery;
        await insertActivityQuery;
      }
    }
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === "23505") {
      return {
        ok: false,
        error: "Transaction hash is already bound to another trade execution.",
      };
    }
    throw err;
  }

  if (updatedRows.length === 0) {
    const reread = await db.query.evmTradeExecution.findFirst({
      where: eq(evmTradeExecution.id, trade.id),
    });
    if (
      reread &&
      reread.executionStatus === "confirmed" &&
      reread.txHash?.toLowerCase() === normalizedTxHash
    ) {
      if (
        reread.confirmationStatus === "confirmed" &&
        reread.reconciliationStatus === "reconciled" &&
        isProductionRewardsEligibleNetwork(reread.network)
      ) {
        try {
          const effectRes = await processConfirmedTradeEffects({
            chainFamily: "evm",
            executionId: reread.id,
            userId: reread.userId,
            network: reread.network,
            tokenAddress: reread.tokenAddress,
            productCategory: reread.productCategory,
            tradeUsdAmount: reread.tradeUsdAmount,
            confirmedAt: reread.confirmedAt ?? new Date(),
          });
          if (!effectRes.completed && effectRes.status !== "lease_busy") {
            console.error(
              "[HAFNIR UnifiedActivity] Incomplete EVM post-trade effects on re-confirm:",
              {
                executionKey: effectRes.executionKey,
                status: effectRes.status,
                failedStages: effectRes.failedStages,
              },
            );
          }
        } catch (err) {
          console.error(
            "[HAFNIR UnifiedActivity] EVM post-trade recovery error on re-confirm:",
            err,
          );
        }
      }
      return { ok: true, data: serializeEvmTradeRecord(reread) };
    }
    return {
      ok: false,
      error:
        "Trade execution state changed concurrently and could not be confirmed.",
    };
  }

  const confirmed = updatedRows[0]!;
  if (isProductionRewardsEligibleNetwork(confirmed.network)) {
    try {
      const effectRes = await processConfirmedTradeEffects({
        chainFamily: "evm",
        executionId: confirmed.id,
        userId: confirmed.userId,
        network: confirmed.network,
        tokenAddress: confirmed.tokenAddress,
        productCategory: confirmed.productCategory,
        tradeUsdAmount: confirmed.tradeUsdAmount,
        confirmedAt: confirmed.confirmedAt ?? new Date(),
      });
      if (!effectRes.completed && effectRes.status !== "lease_busy") {
        console.error(
          "[HAFNIR UnifiedActivity] Incomplete EVM post-trade effects (recoverable):",
          {
            executionKey: effectRes.executionKey,
            status: effectRes.status,
            completedStages: effectRes.completedStages,
            failedStages: effectRes.failedStages,
          },
        );
      }
    } catch (err) {
      console.error(
        "[HAFNIR UnifiedActivity] EVM post-trade processing error (recoverable):",
        err,
      );
    }
  }

  return { ok: true, data: serializeEvmTradeRecord(confirmed) };
}

/**
 * Atomically marks a prepared trade as failed.
 * If a broadcast `txHash` is present, requires on-chain receipt verification
 * proving the transaction actually reverted (never marks a pending or successful
 * broadcast transaction as failed).
 */
export async function markEvmTradeFailed(
  userId: string,
  input: EvmFailTradeRequest,
  clientOverride?: PublicClient,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!userId.trim()) {
    return { ok: false, error: "Unauthorized: authenticated user required." };
  }

  const authz = await requireNotSuspended(userId);
  if (!authz.ok) {
    return { ok: false, error: authz.error };
  }

  if (input.network !== "robinhood") {
    return {
      ok: false,
      error: "Only Robinhood Chain (4663) trades are supported.",
    };
  }

  const db = getDb();
  const trade = await db.query.evmTradeExecution.findFirst({
    where: eq(evmTradeExecution.id, input.tradeId),
  });

  if (!trade) {
    return { ok: false, error: "Trade execution record not found." };
  }
  if (trade.userId !== userId) {
    return { ok: false, error: "Forbidden: trade belongs to another user." };
  }
  const tradeNetCheck = validateRobinhoodMainnetExecutionRecord(trade);
  if (!tradeNetCheck.ok) {
    return tradeNetCheck;
  }
  if (trade.executionStatus === "confirmed") {
    return {
      ok: false,
      error: "Cannot mark an already confirmed trade as failed.",
    };
  }

  const broadcastHash = (input.txHash ?? trade.txHash)?.toLowerCase() ?? null;
  let confirmationStatus = "rejected";
  let blockNumber: string | null = trade.blockNumber;

  if (broadcastHash) {
    const client = clientOverride ?? createRobinhoodPublicClient();
    let chainId: number;
    try {
      chainId = await client.getChainId();
    } catch (err) {
      return {
        ok: false,
        error: `Unable to verify broadcast transaction on Robinhood Chain: ${
          err instanceof Error ? err.message : "RPC error"
        }`,
      };
    }

    if (chainId !== ROBINHOOD_CHAIN_ID) {
      return {
        ok: false,
        error: `Unexpected EVM chain ID ${chainId}; expected Robinhood Chain (${ROBINHOOD_CHAIN_ID}).`,
      };
    }

    let receipt;
    try {
      receipt = await client.getTransactionReceipt({
        hash: broadcastHash as `0x${string}`,
      });
    } catch {
      return {
        ok: false,
        error:
          "Broadcast transaction is still pending or unverified on-chain and cannot be marked as failed.",
      };
    }

    if (!receipt) {
      return {
        ok: false,
        error:
          "Broadcast transaction is still pending on-chain and cannot be marked as failed.",
      };
    }

    if (receipt.status === "success") {
      return {
        ok: false,
        error:
          "Broadcast transaction succeeded on-chain and cannot be marked as failed. Confirm the trade instead.",
      };
    }

    confirmationStatus = "reverted";
    blockNumber = receipt.blockNumber.toString();
  }

  const updated = await db
    .update(evmTradeExecution)
    .set({
      txHash: broadcastHash,
      executionStatus: "failed",
      confirmationStatus,
      reconciliationStatus: "failed",
      blockNumber,
      errorMessage: input.reason,
    })
    .where(
      and(
        eq(evmTradeExecution.id, trade.id),
        inArray(evmTradeExecution.executionStatus, ["prepared", "submitted"]),
      ),
    )
    .returning({ id: evmTradeExecution.id });

  if (updated.length === 0) {
    return {
      ok: false,
      error:
        "Cannot mark trade as failed because it was already confirmed or finalized.",
    };
  }

  await recordIdempotentPlatformActivity({
    id: `activity_trade_${trade.id}_failed`,
    userId,
    category: "trading",
    eventType: PLATFORM_ACTIVITY_EVENTS.ROBINHOOD_SWAP_FAILED,
    title: `Robinhood Chain ${trade.direction === "buy" ? "Buy" : "Sell"} Failed`,
    detail: input.reason,
    metadata: {
      tradeId: trade.id,
      network: "robinhood",
      productCategory: "spot",
      direction: trade.direction,
      tokenAddress: trade.tokenAddress,
      txReference: broadcastHash,
      status: "failed",
      isFeeGenerating: false,
    },
  });

  return { ok: true };
}
