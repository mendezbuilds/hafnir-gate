import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  encodeFunctionData,
  erc20Abi,
  getAddress,
  isAddress,
  type PublicClient,
} from "viem";
import { requireTradingCapability } from "@/lib/auth/authorization";
import { getDb } from "@/lib/db";
import { evmTradeExecution } from "@/lib/db/schema";
import { requireOwnedWallet } from "@/lib/wallet/service";
import { HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI } from "./abi";
import {
  createRobinhoodPublicClient,
  isRobinhoodTradingEnabled,
  resolveRobinhoodFeeRouterAddress,
  verifyFeeRouterOnChain,
} from "./config";
import { fetchRobinhoodTradeQuote } from "./quoter";
import {
  ROBINHOOD_CHAIN_ID,
  type EvmPreparedTransaction,
  type EvmPrepareTradeRequest,
  type PreparedEvmTradeResult,
} from "./types";

const TRADE_DEADLINE_SECONDS = 300; // 5 minutes

/**
 * Prepares a non-custodial Robinhood Chain (Chain ID 4663) swap transaction
 * routed through `HafnirUniswapV3FeeRouter` with server-computed quotes,
 * exact-amount ERC-20 approval (when needed for sells), preflight simulation,
 * and race-safe idempotency persistence.
 */
export async function prepareRobinhoodTrade(
  userId: string,
  input: EvmPrepareTradeRequest,
  clientOverride?: PublicClient,
): Promise<
  { ok: true; data: PreparedEvmTradeResult } | { ok: false; error: string }
> {
  if (!userId.trim()) {
    return { ok: false, error: "Unauthorized: authenticated user required." };
  }

  if (!isRobinhoodTradingEnabled()) {
    return {
      ok: false,
      error:
        "Live Robinhood Chain trading is disabled (ROBINHOOD_TRADING_ENABLED is not enabled).",
    };
  }

  if (input.network !== "robinhood") {
    return {
      ok: false,
      error: "Only Robinhood Chain (4663) swaps are supported.",
    };
  }

  if (!isAddress(input.userWallet) || !isAddress(input.tokenAddress)) {
    return { ok: false, error: "Invalid EVM wallet or token address." };
  }

  const userWallet = getAddress(input.userWallet);
  const tokenAddress = getAddress(input.tokenAddress);

  const routerCfg = resolveRobinhoodFeeRouterAddress();
  if (!routerCfg.ok) {
    return { ok: false, error: routerCfg.error };
  }

  const db = getDb();

  const authz = await requireTradingCapability(userId);
  if (!authz.ok) {
    return { ok: false, error: authz.error };
  }

  const ownedWallet = await requireOwnedWallet({
    userId,
    chainFamily: "evm",
    address: userWallet,
  });
  if (!ownedWallet.ok) {
    return { ok: false, error: ownedWallet.error };
  }

  // Fast pre-check for duplicate idempotencyKey before expensive RPC operations
  const existingByKey = await db.query.evmTradeExecution.findFirst({
    where: eq(evmTradeExecution.idempotencyKey, input.idempotencyKey),
  });
  if (existingByKey) {
    return {
      ok: false,
      error: `Duplicate trade submission blocked (idempotency key already used with status: ${existingByKey.executionStatus}).`,
    };
  }

  const client = clientOverride ?? createRobinhoodPublicClient();

  // Verify on-chain fee router bytecode, Chain ID 4663, SWAP_ROUTER, WETH9, FEE_RECIPIENT, FEE_BPS
  const routerOnChain = await verifyFeeRouterOnChain(client, routerCfg.address);
  if (!routerOnChain.ok) {
    return { ok: false, error: routerOnChain.error };
  }

  // Fresh server-side quote calculation (never trust client-supplied quote/fee/minOut)
  const quoteRes = await fetchRobinhoodTradeQuote(
    {
      network: "robinhood",
      tokenAddress,
      direction: input.direction,
      amountBaseUnits: input.amountBaseUnits,
      slippageBps: input.slippageBps,
      feeTier: input.feeTier,
    },
    client,
  );
  if (!quoteRes.ok) {
    return { ok: false, error: quoteRes.error };
  }

  const quote = quoteRes.data;
  const deadline = Math.floor(Date.now() / 1000) + TRADE_DEADLINE_SECONDS;
  const minOutBigInt = BigInt(quote.minOutputAmount);
  const grossInBigInt = BigInt(quote.grossInputAmount);

  let approvalTx: EvmPreparedTransaction | null = null;
  let swapTx: EvmPreparedTransaction;

  if (input.direction === "buy") {
    const swapData = encodeFunctionData({
      abi: HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI,
      functionName: "buyExactEthForTokens",
      args: [
        quote.tokenAddress,
        quote.feeTier,
        minOutBigInt,
        BigInt(deadline),
        userWallet,
      ],
    });

    swapTx = {
      to: routerOnChain.data.routerAddress,
      data: swapData,
      value: quote.grossInputAmount,
      chainId: ROBINHOOD_CHAIN_ID,
      label: "Swap ETH for Token via HAFNIR Fee Router",
    };

    try {
      await client.simulateContract({
        account: userWallet,
        address: routerOnChain.data.routerAddress,
        abi: HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI,
        functionName: "buyExactEthForTokens",
        args: [
          quote.tokenAddress,
          quote.feeTier,
          minOutBigInt,
          BigInt(deadline),
          userWallet,
        ],
        value: grossInBigInt,
      });
    } catch (err) {
      return {
        ok: false,
        error: `Buy transaction simulation failed: ${
          err instanceof Error ? err.message : "Simulation reverted"
        }`,
      };
    }
  } else {
    // Sell: verify ERC-20 allowance and prepare exact-amount approval if needed
    let currentAllowance: bigint;
    try {
      currentAllowance = await client.readContract({
        address: quote.tokenAddress,
        abi: erc20Abi,
        functionName: "allowance",
        args: [userWallet, routerOnChain.data.routerAddress],
      });
    } catch (err) {
      return {
        ok: false,
        error: `Unable to read ERC-20 allowance on Robinhood Chain: ${
          err instanceof Error ? err.message : "RPC error"
        }`,
      };
    }

    if (currentAllowance < grossInBigInt) {
      const approveData = encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [routerOnChain.data.routerAddress, grossInBigInt],
      });

      approvalTx = {
        to: quote.tokenAddress,
        data: approveData,
        value: "0",
        chainId: ROBINHOOD_CHAIN_ID,
        label: "Approve exact token amount for HAFNIR Fee Router",
      };

      try {
        await client.simulateContract({
          account: userWallet,
          address: quote.tokenAddress,
          abi: erc20Abi,
          functionName: "approve",
          args: [routerOnChain.data.routerAddress, grossInBigInt],
        });
      } catch (err) {
        return {
          ok: false,
          error: `Token approval simulation failed: ${
            err instanceof Error ? err.message : "Simulation reverted"
          }`,
        };
      }
    }

    const swapData = encodeFunctionData({
      abi: HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI,
      functionName: "sellExactTokensForEth",
      args: [
        quote.tokenAddress,
        quote.feeTier,
        grossInBigInt,
        minOutBigInt,
        BigInt(deadline),
        userWallet,
      ],
    });

    swapTx = {
      to: routerOnChain.data.routerAddress,
      data: swapData,
      value: "0",
      chainId: ROBINHOOD_CHAIN_ID,
      label: "Swap Token for ETH via HAFNIR Fee Router",
    };

    if (!approvalTx) {
      try {
        await client.simulateContract({
          account: userWallet,
          address: routerOnChain.data.routerAddress,
          abi: HAFNIR_UNISWAP_V3_FEE_ROUTER_ABI,
          functionName: "sellExactTokensForEth",
          args: [
            quote.tokenAddress,
            quote.feeTier,
            grossInBigInt,
            minOutBigInt,
            BigInt(deadline),
            userWallet,
          ],
        });
      } catch (err) {
        return {
          ok: false,
          error: `Sell transaction simulation failed: ${
            err instanceof Error ? err.message : "Simulation reverted"
          }`,
        };
      }
    }
  }

  const tradeId = `evm_trade_${randomUUID()}`;

  try {
    const inserted = await db
      .insert(evmTradeExecution)
      .values({
        id: tradeId,
        userId,
        idempotencyKey: input.idempotencyKey,
        network: "robinhood",
        chainId: ROBINHOOD_CHAIN_ID,
        venue: "uniswap_v3",
        userWallet,
        tokenAddress: quote.tokenAddress,
        poolAddress: quote.poolAddress,
        feeTier: quote.feeTier,
        direction: input.direction,
        inputToken: quote.inputToken,
        outputToken: quote.outputToken,
        expectedInputAmount: quote.grossInputAmount,
        expectedOutputAmount: quote.expectedOutputAmount,
        minOutputAmount: quote.minOutputAmount,
        hafnirFeeBps: quote.hafnirFeeBps,
        expectedFeeEth: quote.hafnirFeeAmountEth,
        feeAsset: "ETH",
        feeRouterAddress: routerOnChain.data.routerAddress,
        feeRecipient: routerOnChain.data.feeRecipient,
        slippageBps: quote.slippageBps,
        priceImpactPct:
          quote.priceImpactPct !== null ? quote.priceImpactPct.toFixed(4) : null,
        deadline,
        executionStatus: "prepared",
        confirmationStatus: "unconfirmed",
        reconciliationStatus: "pending",
      })
      .onConflictDoNothing({ target: evmTradeExecution.idempotencyKey })
      .returning({ id: evmTradeExecution.id });

    if (inserted.length === 0) {
      return {
        ok: false,
        error:
          "Duplicate trade submission blocked (concurrent idempotency conflict).",
      };
    }
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === "23505") {
      return {
        ok: false,
        error:
          "Duplicate trade submission blocked (concurrent idempotency conflict).",
      };
    }
    throw err;
  }

  return {
    ok: true,
    data: {
      tradeId,
      network: "robinhood",
      chainId: ROBINHOOD_CHAIN_ID,
      direction: input.direction,
      tokenAddress: quote.tokenAddress,
      userWallet,
      feeRouterAddress: routerOnChain.data.routerAddress,
      feeRecipient: routerOnChain.data.feeRecipient,
      deadline,
      approvalTx,
      swapTx,
      quote,
    },
  };
}
