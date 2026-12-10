import { ROBINHOOD_CHAIN_ID } from "@/lib/market-engine/providers/robinhood-rpc";

export type SwitchChainFn = (params: { chainId: number }) => Promise<unknown>;

export interface EvmChainSwitchResult {
  ok: boolean;
  error: string | null;
}

/**
 * Classifies wagmi / EIP-1193 chain-switch errors into user-friendly messages
 * covering user rejection, unsupported wallets/chains, and network failures.
 */
export function classifyEvmChainSwitchError(
  err: unknown,
  targetChainName = "Robinhood Chain",
): string {
  const obj = err as { code?: number; shortMessage?: string; message?: string } | null;
  const code = obj?.code;
  const raw = (obj?.shortMessage || obj?.message || "").toLowerCase();

  if (
    code === 4001 ||
    raw.includes("reject") ||
    raw.includes("denied") ||
    raw.includes("cancel")
  ) {
    return `Network switch to ${targetChainName} was rejected in your wallet.`;
  }

  if (
    code === 4902 ||
    raw.includes("unrecognized chain") ||
    raw.includes("not supported") ||
    raw.includes("does not support") ||
    raw.includes("connector not connected")
  ) {
    return `Your connected wallet does not support automatic switching to ${targetChainName} (Chain ID ${ROBINHOOD_CHAIN_ID}). Add or switch to it manually in your wallet.`;
  }

  if (
    raw.includes("network") ||
    raw.includes("timeout") ||
    raw.includes("fetch") ||
    raw.includes("rpc")
  ) {
    return `Network error while switching to ${targetChainName}. Check your RPC connection and try again.`;
  }

  return obj?.shortMessage || obj?.message || `Unable to switch to ${targetChainName}.`;
}

/**
 * Explicitly switches the connected EVM wallet to the requested chain ID.
 * Never triggers automatically without user action.
 */
export async function requestEvmChainSwitch(
  switchChainAsync: SwitchChainFn | undefined,
  chainId: number,
  chainName = chainId === ROBINHOOD_CHAIN_ID ? "Robinhood Chain" : `Chain ${chainId}`,
): Promise<EvmChainSwitchResult> {
  if (!switchChainAsync) {
    return {
      ok: false,
      error: `Connected wallet does not support switching to ${chainName}.`,
    };
  }

  try {
    await switchChainAsync({ chainId });
    return { ok: true, error: null };
  } catch (err) {
    return {
      ok: false,
      error: classifyEvmChainSwitchError(err, chainName),
    };
  }
}
