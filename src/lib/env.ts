import { z } from "zod";
import { isAddress } from "viem";
import { PublicKey } from "@solana/web3.js";
import type { NetworkId } from "@/lib/networks/registry";

const optionalNonEmptyString = z.string().trim().min(1).optional();
const optionalUrl = z
  .string()
  .trim()
  .transform((v) => (v.length === 0 ? undefined : v))
  .pipe(z.string().url("must be a valid URL").optional())
  .optional();

const optionalBoolFlag = z
  .string()
  .trim()
  .toLowerCase()
  .transform((v) => v === "true")
  .optional();

function isValidSolanaPubkey(value: string | undefined): boolean {
  if (!value) return false;
  try {
    new PublicKey(value);
    return true;
  } catch {
    return false;
  }
}

function isValidEvmAddr(value: string | undefined): boolean {
  return Boolean(value && isAddress(value));
}

function isValidHttpUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

const serverEnvSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  DIRECT_DATABASE_URL: z.string().optional(),
  BETTER_AUTH_SECRET: z.string().min(16, "BETTER_AUTH_SECRET must be at least 16 characters"),
  BETTER_AUTH_URL: z.string().url("BETTER_AUTH_URL must be a valid URL"),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  RESEND_FROM_EMAIL: z.string().optional(),
  AUTH_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().positive().default(60),
  AUTH_RATE_LIMIT_MAX_ATTEMPTS: z.coerce.number().int().positive().default(20),
  CRON_SECRET: z.string().min(16).optional(),
  COINGECKO_API_KEY: optionalNonEmptyString,
  COINGECKO_API_PLAN: z
    .enum(["demo", "pro", "basic", "analyst", "lite", "paid"])
    .optional(),
  MARKET_STALE_THRESHOLD_MINUTES: z.coerce
    .number()
    .int()
    .min(1)
    .max(10_080)
    .optional(),
  POST_TRADE_LOCK_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(250)
    .max(30_000)
    .optional(),
  POST_TRADE_LEASE_DURATION_MS: z.coerce
    .number()
    .int()
    .min(5_000)
    .max(900_000)
    .optional(),
  // Chain & trading configuration (optional at baseline; validated per enabled network)
  SOLANA_RPC_URL: optionalUrl,
  SOLANA_DEVNET_RPC_URL: optionalUrl,
  SOLANA_TRADING_ENABLED: optionalBoolFlag,
  SOLANA_DEVNET_TRADING_ENABLED: z.string().trim().toLowerCase().optional(),
  HAFNIR_SOLANA_FEE_RECIPIENT: optionalNonEmptyString,
  HAFNIR_SOLANA_WSOL_FEE_ACCOUNT: optionalNonEmptyString,
  HAFNIR_SOLANA_FEE_ACCOUNT: optionalNonEmptyString,
  HAFNIR_SOLANA_FEE_MINT: optionalNonEmptyString,
  HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT: optionalNonEmptyString,
  HAFNIR_DBC_DEVNET_FEE_CLAIMER: optionalNonEmptyString,
  METEORA_DBC_CONFIG_MAINNET: optionalNonEmptyString,
  METEORA_DBC_CONFIG_DEVNET: optionalNonEmptyString,
  JUPITER_API_KEY: optionalNonEmptyString,
  ROBINHOOD_RPC_URL: optionalUrl,
  ROBINHOOD_RPC_FALLBACK_URL: optionalUrl,
  ROBINHOOD_TRADING_ENABLED: optionalBoolFlag,
  HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS: optionalNonEmptyString,
  HAFNIR_ROBINHOOD_TREASURY: optionalNonEmptyString,
  HAFNIR_ROBINHOOD_BONDING_FACTORY_ADDRESS: optionalNonEmptyString,
  ROBINHOOD_TESTNET_RPC_URL: optionalUrl,
  ROBINHOOD_TESTNET_RPC_FALLBACK_URL: optionalUrl,
  ROBINHOOD_TESTNET_TRADING_ENABLED: optionalBoolFlag,
  NEXT_PUBLIC_ROBINHOOD_TESTNET_RPC_URL: optionalUrl,
  NEXT_PUBLIC_ROBINHOOD_TESTNET_EXPLORER_URL: optionalUrl,
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export interface NetworkEnvValidationEntry {
  enabled: boolean;
  ok: boolean;
  /** Variable names + failure reasons only (never includes raw env values or secrets). */
  errors: string[];
}

export interface NetworkEnvValidationResult {
  ok: boolean;
  errors: string[];
  networks: Record<NetworkId, NetworkEnvValidationEntry>;
}

/**
 * Validates chain/RPC/trading environment configuration per enabled network.
 * Disabled networks are skipped cleanly so partially configured dev environments
 * do not require credentials or RPC URLs for inactive networks.
 * Never includes environment values or secrets in error messages.
 */
export function validateNetworkEnvironment(
  rawEnv: NodeJS.ProcessEnv = process.env,
): NetworkEnvValidationResult {
  const solanaMainnetEnabled =
    rawEnv.SOLANA_TRADING_ENABLED?.trim().toLowerCase() === "true";
  const solanaDevnetEnabled =
    rawEnv.SOLANA_DEVNET_TRADING_ENABLED?.trim().toLowerCase() !== "false";
  const rhMainnetEnabled =
    rawEnv.ROBINHOOD_TRADING_ENABLED?.trim().toLowerCase() === "true";
  const rhTestnetEnabled =
    rawEnv.ROBINHOOD_TESTNET_TRADING_ENABLED?.trim().toLowerCase() === "true";

  const networks: Record<NetworkId, NetworkEnvValidationEntry> = {
    solana: { enabled: solanaMainnetEnabled, ok: true, errors: [] },
    "solana-devnet": { enabled: solanaDevnetEnabled, ok: true, errors: [] },
    robinhood: { enabled: rhMainnetEnabled, ok: true, errors: [] },
    "robinhood-testnet": { enabled: rhTestnetEnabled, ok: true, errors: [] },
  };

  if (solanaMainnetEnabled) {
    const rpc = rawEnv.SOLANA_RPC_URL?.trim();
    if (!rpc || !isValidHttpUrl(rpc)) {
      networks.solana.errors.push(
        "SOLANA_RPC_URL must be a valid http(s) URL when SOLANA_TRADING_ENABLED=true.",
      );
    }
    const feeRecipient = rawEnv.HAFNIR_SOLANA_FEE_RECIPIENT?.trim();
    if (!isValidSolanaPubkey(feeRecipient)) {
      networks.solana.errors.push(
        "HAFNIR_SOLANA_FEE_RECIPIENT must be a valid Solana public key when SOLANA_TRADING_ENABLED=true.",
      );
    }
    const wsolFeeAcct = rawEnv.HAFNIR_SOLANA_WSOL_FEE_ACCOUNT?.trim();
    if (wsolFeeAcct && !isValidSolanaPubkey(wsolFeeAcct)) {
      networks.solana.errors.push(
        "HAFNIR_SOLANA_WSOL_FEE_ACCOUNT must be a valid Solana public key when provided.",
      );
    }
    networks.solana.ok = networks.solana.errors.length === 0;
  }

  if (solanaDevnetEnabled) {
    const devRpc = rawEnv.SOLANA_DEVNET_RPC_URL?.trim();
    if (devRpc && !isValidHttpUrl(devRpc)) {
      networks["solana-devnet"].errors.push(
        "SOLANA_DEVNET_RPC_URL must be a valid http(s) URL when provided.",
      );
    }
    const devRecipient = rawEnv.HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT?.trim();
    if (devRecipient && !isValidSolanaPubkey(devRecipient)) {
      networks["solana-devnet"].errors.push(
        "HAFNIR_SOLANA_DEVNET_FEE_RECIPIENT must be a valid Solana public key when provided.",
      );
    }
    const dbcDevConfig = rawEnv.METEORA_DBC_CONFIG_DEVNET?.trim();
    if (dbcDevConfig && !isValidSolanaPubkey(dbcDevConfig)) {
      networks["solana-devnet"].errors.push(
        "METEORA_DBC_CONFIG_DEVNET must be a valid Solana public key when provided.",
      );
    }
    networks["solana-devnet"].ok = networks["solana-devnet"].errors.length === 0;
  }

  if (rhMainnetEnabled) {
    const rpc = rawEnv.ROBINHOOD_RPC_URL?.trim();
    if (rpc && !isValidHttpUrl(rpc)) {
      networks.robinhood.errors.push(
        "ROBINHOOD_RPC_URL must be a valid http(s) URL when provided.",
      );
    }
    const fallbackRpc = rawEnv.ROBINHOOD_RPC_FALLBACK_URL?.trim();
    if (fallbackRpc && !isValidHttpUrl(fallbackRpc)) {
      networks.robinhood.errors.push(
        "ROBINHOOD_RPC_FALLBACK_URL must be a valid http(s) URL when provided.",
      );
    }
    const router = rawEnv.HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS?.trim();
    if (!isValidEvmAddr(router)) {
      networks.robinhood.errors.push(
        "HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS must be a valid EVM address when ROBINHOOD_TRADING_ENABLED=true.",
      );
    }
    const treasury = rawEnv.HAFNIR_ROBINHOOD_TREASURY?.trim();
    if (treasury && !isValidEvmAddr(treasury)) {
      networks.robinhood.errors.push(
        "HAFNIR_ROBINHOOD_TREASURY must be a valid EVM address when provided.",
      );
    }
    networks.robinhood.ok = networks.robinhood.errors.length === 0;
  }

  if (rhTestnetEnabled) {
    const testRpc = rawEnv.ROBINHOOD_TESTNET_RPC_URL?.trim();
    if (!testRpc || !isValidHttpUrl(testRpc)) {
      networks["robinhood-testnet"].errors.push(
        "ROBINHOOD_TESTNET_RPC_URL must be a valid http(s) URL when ROBINHOOD_TESTNET_TRADING_ENABLED=true.",
      );
    }
    const testFallbackRpc = rawEnv.ROBINHOOD_TESTNET_RPC_FALLBACK_URL?.trim();
    if (testFallbackRpc && !isValidHttpUrl(testFallbackRpc)) {
      networks["robinhood-testnet"].errors.push(
        "ROBINHOOD_TESTNET_RPC_FALLBACK_URL must be a valid http(s) URL when provided.",
      );
    }
    const testExplorer = rawEnv.NEXT_PUBLIC_ROBINHOOD_TESTNET_EXPLORER_URL?.trim();
    if (testExplorer && !isValidHttpUrl(testExplorer)) {
      networks["robinhood-testnet"].errors.push(
        "NEXT_PUBLIC_ROBINHOOD_TESTNET_EXPLORER_URL must be a valid http(s) URL when provided.",
      );
    }
    networks["robinhood-testnet"].ok =
      networks["robinhood-testnet"].errors.length === 0;
  }

  const allErrors = (Object.values(networks) as NetworkEnvValidationEntry[]).flatMap(
    (entry) => entry.errors,
  );
  return {
    ok: allErrors.length === 0,
    errors: allErrors,
    networks,
  };
}

/**
 * Validates and returns server-side environment variables at runtime.
 */
export function getServerEnv(): ServerEnv {
  const parsed = serverEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid server environment configuration: ${issues}`);
  }
  return parsed.data;
}

/**
 * Checks whether Google OAuth credentials are configured.
 */
export function isGoogleOAuthConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID?.trim() &&
      process.env.GOOGLE_CLIENT_SECRET?.trim(),
  );
}
