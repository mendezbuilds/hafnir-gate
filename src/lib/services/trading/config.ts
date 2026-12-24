import { Connection, PublicKey } from "@solana/web3.js";
import {
  findAssociatedTokenAddress,
  SPL_TOKEN_PROGRAM_ID,
} from "@/lib/services/launchpad/solana-instructions";
import { HAFNIR_DBC_DEVNET_FEE_CLAIMER } from "@/lib/services/launchpad/meteora-dbc-config";
import {
  HAFNIR_TRENCHES_FEE_BPS,
  type SolanaTradingNetwork,
  type TradingFeatureStatus,
  WSOL_MINT,
} from "./types";

const SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";

/**
 * Explicit feature flag for executable Solana trading.
 * Mainnet ("solana") is disabled by default for safety.
 * Devnet ("solana-devnet") is enabled unless explicitly set to "false".
 */
export function isSolanaTradingEnabled(
  network: SolanaTradingNetwork = "solana",
): boolean {
  if (network === "solana-devnet") {
    return (
      process.env.SOLANA_DEVNET_TRADING_ENABLED?.trim().toLowerCase() !==
      "false"
    );
  }
  return process.env.SOLANA_TRADING_ENABLED?.trim().toLowerCase() === "true";
}

export function getSolanaTradingRpcUrl(
  network: SolanaTradingNetwork = "solana",
): string {
  if (network === "solana-devnet") {
    return (
      process.env.SOLANA_DEVNET_RPC_URL?.trim() ||
      "https://api.devnet.solana.com"
    );
  }
  return (
    process.env.SOLANA_RPC_URL?.trim() || "https://api.mainnet-beta.solana.com"
  );
}

export function getJupiterSwapBaseUrl(): {
  quoteUrl: string;
  swapUrl: string;
  apiKey: string | null;
} {
  const apiKey = process.env.JUPITER_API_KEY?.trim() || null;
  const root = apiKey
    ? "https://api.jup.ag/swap/v1"
    : "https://lite-api.jup.ag/swap/v1";
  return {
    quoteUrl: `${root}/quote`,
    swapUrl: `${root}/swap`,
    apiKey,
  };
}

export interface ResolvedHafnirFeeConfig {
  feeRecipient: string;
  feeAccount: string;
  /** Configured fee mint if explicitly set or derived; null when an explicit feeAccount is set without HAFNIR_SOLANA_FEE_MINT (resolved on-chain). */
  feeMint: string | null;
}

/**
 * Resolves and validates HAFNIR's Solana treasury recipient, fee mint, and fee token account.
 * Never hardcodes or invents an address; fails safely if missing or invalid.
 */
export async function resolveHafnirFeeConfig(
  expectedFeeMint?: string,
  network: SolanaTradingNetwork = "solana",
): Promise<
  | { ok: true; data: ResolvedHafnirFeeConfig }
  | { ok: false; error: string }
> {
  const rawRecipient =
    network === "solana-devnet"
      ? process.env.HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT?.trim() ||
        process.env.HAFNIR_DBC_DEVNET_FEE_CLAIMER?.trim() ||
        HAFNIR_DBC_DEVNET_FEE_CLAIMER
      : process.env.HAFNIR_SOLANA_FEE_RECIPIENT?.trim();
  if (!rawRecipient) {
    return {
      ok: false,
      error:
        network === "solana-devnet"
          ? "HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT is not configured."
          : "HAFNIR_SOLANA_FEE_RECIPIENT is not configured. Platform fee collection cannot be guaranteed.",
    };
  }

  let recipientPubkey: PublicKey;
  try {
    recipientPubkey = new PublicKey(rawRecipient);
  } catch {
    return {
      ok: false,
      error: "HAFNIR_SOLANA_FEE_RECIPIENT is not a valid Solana public key.",
    };
  }

  const recipientBase58 = recipientPubkey.toBase58();
  if (recipientBase58 === SYSTEM_PROGRAM_ID || recipientBase58 === WSOL_MINT) {
    return {
      ok: false,
      error: "HAFNIR_SOLANA_FEE_RECIPIENT cannot be a system or mint address.",
    };
  }

  const rawEnvFeeMint = process.env.HAFNIR_SOLANA_FEE_MINT?.trim();
  let envFeeMintBase58: string | null = null;
  if (rawEnvFeeMint) {
    try {
      envFeeMintBase58 = new PublicKey(rawEnvFeeMint).toBase58();
    } catch {
      return {
        ok: false,
        error: "HAFNIR_SOLANA_FEE_MINT is not a valid Solana public key.",
      };
    }
  }

  let normalizedExpectedMint: string | null = null;
  if (expectedFeeMint?.trim()) {
    try {
      normalizedExpectedMint = new PublicKey(expectedFeeMint.trim()).toBase58();
    } catch {
      return {
        ok: false,
        error: "Expected fee mint is not a valid Solana public key.",
      };
    }
    if (envFeeMintBase58 && envFeeMintBase58 !== normalizedExpectedMint) {
      return {
        ok: false,
        error: `Configured HAFNIR_SOLANA_FEE_MINT (${envFeeMintBase58}) does not match expected fee mint (${normalizedExpectedMint}).`,
      };
    }
  }

  const explicitFeeAccount =
    process.env.HAFNIR_SOLANA_FEE_ACCOUNT?.trim() ||
    process.env.HAFNIR_SOLANA_WSOL_FEE_ACCOUNT?.trim();

  let feeAccountBase58: string;
  let resolvedFeeMint: string | null =
    envFeeMintBase58 ?? normalizedExpectedMint ?? null;

  if (explicitFeeAccount) {
    try {
      feeAccountBase58 = new PublicKey(explicitFeeAccount).toBase58();
    } catch {
      return {
        ok: false,
        error:
          "HAFNIR_SOLANA_FEE_ACCOUNT / HAFNIR_SOLANA_WSOL_FEE_ACCOUNT is not a valid Solana public key.",
      };
    }
    if (feeAccountBase58 === recipientBase58) {
      return {
        ok: false,
        error:
          "Configured Solana fee token account cannot equal HAFNIR_SOLANA_FEE_RECIPIENT (wallet address).",
      };
    }
  } else {
    // Derive ATA for the configured/expected fee mint (defaults to WSOL_MINT when no custom mint/account is set)
    const mintForAta = resolvedFeeMint ?? WSOL_MINT;
    resolvedFeeMint = mintForAta;
    const ata = await findAssociatedTokenAddress(
      recipientPubkey,
      new PublicKey(mintForAta),
    );
    feeAccountBase58 = ata.toBase58();
  }

  return {
    ok: true,
    data: {
      feeRecipient: recipientBase58,
      feeAccount: feeAccountBase58,
      feeMint: resolvedFeeMint,
    },
  };
}

/**
 * Verifies on-chain that the configured fee token account exists, is owned by
 * the SPL Token program, holds a valid mint (matching `expectedFeeMint` when provided),
 * is initialized, is owned by `expectedFeeRecipient`, and has no unexpected delegate or closeAuthority.
 */
export async function verifyFeeAccountOnChain(
  connection: Connection,
  feeAccount: string,
  expectedFeeRecipient: string,
  expectedFeeMint?: string | null,
): Promise<{ ok: true; mint: string; owner: string } | { ok: false; error: string }> {
  let pubkey: PublicKey;
  try {
    pubkey = new PublicKey(feeAccount);
  } catch {
    return { ok: false, error: "Invalid Solana fee account address." };
  }

  let normalizedExpectedMint: string | null = null;
  if (expectedFeeMint) {
    try {
      normalizedExpectedMint = new PublicKey(expectedFeeMint).toBase58();
    } catch {
      return { ok: false, error: "Invalid expected fee mint address." };
    }
  }

  try {
    const parsed = await connection.getParsedAccountInfo(pubkey, "confirmed");
    if (!parsed.value) {
      return {
        ok: false,
        error: `HAFNIR fee account (${feeAccount}) is not initialized on-chain. Initialize the fee token account before enabling live swaps.`,
      };
    }

    if (String(parsed.value.owner) !== SPL_TOKEN_PROGRAM_ID.toBase58()) {
      return {
        ok: false,
        error: `HAFNIR fee account (${feeAccount}) is not owned by SPL Token program.`,
      };
    }

    const info = (
      parsed.value.data as {
        parsed?: {
          info?: {
            mint?: string;
            owner?: string;
            state?: string;
            delegate?: string | null;
            closeAuthority?: string | null;
          };
        };
      } | null
    )?.parsed?.info;

    if (!info || !info.mint) {
      return {
        ok: false,
        error: `HAFNIR fee account (${feeAccount}) is missing SPL token mint metadata.`,
      };
    }

    let onChainMint: string;
    try {
      onChainMint = new PublicKey(info.mint).toBase58();
    } catch {
      return {
        ok: false,
        error: `HAFNIR fee account (${feeAccount}) has an invalid on-chain mint (${info.mint}).`,
      };
    }

    if (normalizedExpectedMint && onChainMint !== normalizedExpectedMint) {
      return {
        ok: false,
        error: `HAFNIR fee account (${feeAccount}) mint mismatch: expected ${normalizedExpectedMint}, got ${onChainMint}.`,
      };
    }

    if (info.state !== undefined && info.state !== "initialized") {
      return {
        ok: false,
        error: `HAFNIR fee account (${feeAccount}) is not initialized (state: ${info.state}).`,
      };
    }

    if (info.owner !== expectedFeeRecipient) {
      return {
        ok: false,
        error: `HAFNIR fee account (${feeAccount}) owner mismatch: expected treasury ${expectedFeeRecipient}, got ${info.owner ?? "unknown"}.`,
      };
    }

    if (info.delegate) {
      return {
        ok: false,
        error: `HAFNIR fee account (${feeAccount}) has an unexpected delegate (${info.delegate}).`,
      };
    }

    if (info.closeAuthority && info.closeAuthority !== expectedFeeRecipient) {
      return {
        ok: false,
        error: `HAFNIR fee account (${feeAccount}) has an unexpected closeAuthority (${info.closeAuthority}).`,
      };
    }

    return { ok: true, mint: onChainMint, owner: info.owner };
  } catch (err) {
    return {
      ok: false,
      error: `Unable to verify HAFNIR fee account on-chain: ${
        err instanceof Error ? err.message : "RPC error"
      }`,
    };
  }
}

export async function getTradingFeatureStatus(): Promise<TradingFeatureStatus> {
  const enabled = isSolanaTradingEnabled();
  const feeCfg = await resolveHafnirFeeConfig();

  if (!enabled) {
    return {
      enabled: false,
      network: "solana",
      feeBps: HAFNIR_TRENCHES_FEE_BPS,
      feeConfigured: feeCfg.ok,
      reason:
        "Live Solana swap execution is disabled by SOLANA_TRADING_ENABLED feature flag.",
    };
  }

  if (!feeCfg.ok) {
    return {
      enabled: false,
      network: "solana",
      feeBps: HAFNIR_TRENCHES_FEE_BPS,
      feeConfigured: false,
      reason: feeCfg.error,
    };
  }

  return {
    enabled: true,
    network: "solana",
    feeBps: HAFNIR_TRENCHES_FEE_BPS,
    feeConfigured: true,
    reason: null,
  };
}
