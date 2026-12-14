import type { TradeDirection } from "@/lib/services/trading/types";

export type ContextualActionLabel = "SNIPE" | "DUMP";

export interface ContextualTradeActionParams {
  connected: boolean;
  balancesLoading: boolean;
  solBalance: number | null;
  tokenBalance: number | null;
  buyAmountSol: number;
  requiredFeeSol: number;
  executionSupported: boolean;
  unsupportedReason?: string;
}

export interface ContextualTradeActionState {
  label: ContextualActionLabel;
  direction: TradeDirection;
  enabled: boolean;
  disabledReason: string | null;
}

/**
 * Resolves the single contextual trading button (`SNIPE` vs `DUMP`) and its
 * eligibility state for a mobile Trenches token card.
 *
 * - Never infers ownership when disconnected, loading, or when balance is null.
 * - Never enables execution when the route/lifecycle is unsupported.
 */
export function resolveContextualTradeAction({
  connected,
  balancesLoading,
  solBalance,
  tokenBalance,
  buyAmountSol,
  requiredFeeSol,
  executionSupported,
  unsupportedReason,
}: ContextualTradeActionParams): ContextualTradeActionState {
  const ownsToken =
    connected &&
    !balancesLoading &&
    tokenBalance !== null &&
    Number.isFinite(tokenBalance) &&
    tokenBalance > 0;

  if (ownsToken) {
    if (!executionSupported) {
      return {
        label: "DUMP",
        direction: "sell",
        enabled: false,
        disabledReason:
          unsupportedReason ??
          "Execution is unsupported for this token's current lifecycle stage.",
      };
    }

    return {
      label: "DUMP",
      direction: "sell",
      enabled: true,
      disabledReason: null,
    };
  }

  // Wallet does not own the token (or disconnected / loading / unknown balance) -> SNIPE
  if (!connected) {
    return {
      label: "SNIPE",
      direction: "buy",
      enabled: false,
      disabledReason: "Connect a Solana wallet to snipe.",
    };
  }

  if (balancesLoading) {
    return {
      label: "SNIPE",
      direction: "buy",
      enabled: false,
      disabledReason: "Checking wallet SOL and token balances...",
    };
  }

  if (!executionSupported) {
    return {
      label: "SNIPE",
      direction: "buy",
      enabled: false,
      disabledReason:
        unsupportedReason ??
        "Execution is unsupported for pre-graduation bonding curves.",
    };
  }

  if (solBalance === null || !Number.isFinite(solBalance)) {
    return {
      label: "SNIPE",
      direction: "buy",
      enabled: false,
      disabledReason: "SOL balance unavailable.",
    };
  }

  if (!Number.isFinite(buyAmountSol) || buyAmountSol <= 0) {
    return {
      label: "SNIPE",
      direction: "buy",
      enabled: false,
      disabledReason: "Enter a valid SOL buy amount.",
    };
  }

  if (solBalance < buyAmountSol + requiredFeeSol) {
    return {
      label: "SNIPE",
      direction: "buy",
      enabled: false,
      disabledReason: `Insufficient SOL balance (need ${(buyAmountSol + requiredFeeSol).toFixed(3)} SOL incl. fees).`,
    };
  }

  return {
    label: "SNIPE",
    direction: "buy",
    enabled: true,
    disabledReason: null,
  };
}
