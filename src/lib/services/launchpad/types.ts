import { z } from "zod";

export const LAUNCH_MECHANISMS = ["bonding_curve", "instant_pool"] as const;
export type LaunchMechanism = (typeof LAUNCH_MECHANISMS)[number];

export const LAUNCH_CLUSTERS = ["mainnet-beta", "devnet"] as const;
export type SolanaLaunchCluster = (typeof LAUNCH_CLUSTERS)[number];

export const LAUNCH_STATUSES = [
  "draft",
  "awaiting_signature",
  "submitted",
  "confirmed",
  "failed",
  "graduated",
] as const;
export type LaunchStatus = (typeof LAUNCH_STATUSES)[number];

export const FEE_STATUSES = [
  "unpaid",
  "awaiting_signature",
  "paid",
  "failed",
  "expired",
  "recovery_required",
  "refunded",
] as const;
export type FeeStatus = (typeof FEE_STATUSES)[number];

export const LAUNCH_PROVIDERS = [
  "meteora_dbc",
  "meteora_damm_v2",
  "raydium_cpmm",
  "uniswap_v3",
  "hafnir_bonding_v1",
] as const;
export type LaunchProvider = (typeof LAUNCH_PROVIDERS)[number];

export const TOKEN_CATEGORIES = [
  { id: "community_meme", label: "Community Meme" },
  { id: "culture", label: "Culture" },
  { id: "utility", label: "Utility" },
  { id: "defi", label: "DeFi" },
  { id: "gaming", label: "Gaming" },
  { id: "ai", label: "AI" },
  { id: "other", label: "Other" },
] as const;
export type TokenCategory = (typeof TOKEN_CATEGORIES)[number]["id"];

export const PLATFORM_GRADUATION_TARGETS = {
  SOL: "85 SOL",
  USDC: "15000 USDC",
  ETH: "N/A (Instant Pool)",
} as const;

export const SOLANA_WSOL_MINT = "So11111111111111111111111111111111111111112";
export const SOLANA_USDC_MAINNET_MINT =
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const SOLANA_USDC_DEVNET_MINT =
  "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

const optionalSocialUrl = z
  .string()
  .trim()
  .max(300)
  .refine(
    (val) => !val || val.startsWith("https://"),
    "Social/website links must start with https://",
  )
  .optional()
  .default("");

export const prepareLaunchSchema = z.object({
  network: z.enum(["solana", "solana-devnet", "robinhood"]).default("solana-devnet"),
  creatorWallet: z.string().trim().min(32).max(64),
  launchMechanism: z.enum(LAUNCH_MECHANISMS),
  category: z
    .enum([
      "community_meme",
      "culture",
      "utility",
      "defi",
      "gaming",
      "ai",
      "other",
    ])
    .default("community_meme"),
  name: z
    .string()
    .trim()
    .min(2, "Token name must be at least 2 characters")
    .max(32, "Token name must be at most 32 characters"),
  symbol: z
    .string()
    .trim()
    .min(2, "Symbol must be at least 2 characters")
    .max(10, "Symbol must be at most 10 characters")
    .transform((s) => s.toUpperCase()),
  decimals: z.number().int().min(0).max(18).default(9),
  initialSupply: z
    .string()
    .trim()
    .regex(/^\d+(\.\d+)?$/, "Initial supply must be a positive number"),
  description: z.string().trim().max(500).optional().default(""),
  imageUrl: z
    .string()
    .trim()
    .max(750_000, "Uploaded image is too large (max 512 KB)")
    .refine(
      (val) =>
        !val ||
        val.startsWith("https://") ||
        val.startsWith("ipfs://") ||
        /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(
          val,
        ),
      "Image must be a valid PNG, JPEG, WebP, or GIF upload",
    )
    .optional()
    .default(""),
  websiteUrl: optionalSocialUrl,
  xUrl: optionalSocialUrl,
  telegramUrl: optionalSocialUrl,
  discordUrl: optionalSocialUrl,
  quoteSymbol: z.enum(["SOL", "USDC", "ETH"]).default("SOL"),
  initialQuoteLiquidity: z
    .string()
    .trim()
    .regex(/^\d+(\.\d+)?$/, "Initial liquidity must be a positive number")
    .optional(),
  initialBaseLiquidityPct: z.number().min(10).max(100).default(80),
  initialBuyAmount: z
    .string()
    .trim()
    .refine(
      (val) => !val || (/^\d+(\.\d+)?$/.test(val) && Number(val) >= 0),
      "Initial buy must be a non-negative number",
    )
    .optional()
    .default(""),
  slippageBps: z.number().int().min(10).max(5000).optional(),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
  forceRefresh: z.boolean().optional(),
}).superRefine((data, ctx) => {
  if (data.launchMechanism === "bonding_curve" && data.network !== "robinhood") {
    if (Number(data.initialSupply) !== 1_000_000_000) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["initialSupply"],
        message:
          "Solana Bonding Curve launches have a fixed total supply of 1,000,000,000 tokens.",
      });
    }
    if (data.decimals !== 9) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["decimals"],
        message: "Solana Bonding Curve launches require 9 token decimals.",
      });
    }
  }
});

export type PrepareLaunchInput = z.infer<typeof prepareLaunchSchema>;

export const reconcileLaunchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("record_setup_fee"),
    launchId: z.string().trim().min(1),
    setupTxSignature: z.string().trim().min(32).max(128),
  }),
  z.object({
    action: z.literal("mark_failed"),
    launchId: z.string().trim().min(1),
    reason: z.string().trim().min(1).max(500),
    expired: z.boolean().optional().default(false),
  }),
]);

export type ReconcileLaunchInput = z.infer<typeof reconcileLaunchSchema>;

export const confirmLaunchSchema = z.object({
  launchId: z.string().trim().min(1),
  txSignature: z.string().trim().min(32).max(128),
  setupTxSignature: z.string().trim().min(32).max(128).optional(),
  initialBuyTxSignature: z.string().trim().min(32).max(128).optional(),
  creationFeeTxHash: z.string().trim().min(32).max(128).optional(),
});

export type ConfirmLaunchInput = z.infer<typeof confirmLaunchSchema>;

export type EvmLaunchStepKind =
  | "creation_fee"
  | "deploy_erc20"
  | "approve_erc20"
  | "init_pool"
  | "initial_buy";

export interface EvmLaunchTransactionStep {
  chainId: number;
  to: `0x${string}` | null;
  data: `0x${string}`;
  value: string;
  label: string;
  stepKind?: EvmLaunchStepKind;
}

export interface LaunchCostBreakdown {
  hafnirCreationFee: {
    usd: string;
    nativeAmount: string;
    nativeSymbol: "SOL" | "ETH";
    treasuryAddress: string;
    note: string;
  } | null;
  protocolPoolFee: {
    provider: string;
    nativeAmount: string;
    nativeSymbol: "SOL" | "ETH";
    recipientAddress: string;
    note: string;
  } | null;
  liquidityDeposit: {
    amount: string;
    symbol: string;
    note: string;
  } | null;
  creatorInitialBuy: {
    amount: string;
    symbol: string;
    note: string;
  } | null;
  estimatedAccountRent: {
    nativeAmount: string;
    nativeSymbol: "SOL" | "ETH";
    recoverable: boolean;
    note: string;
  };
  estimatedNetworkFee: {
    nativeAmount: string;
    nativeSymbol: "SOL" | "ETH";
    note: string;
  };
}

export type SolanaLaunchStepKind = "setup" | "pool_init" | "initial_buy";

export interface PreparedLaunchResponse {
  launchId: string;
  chainFamily: "solana" | "evm";
  network: "solana" | "solana-devnet" | "robinhood";
  cluster: SolanaLaunchCluster | "robinhood-mainnet";
  launchMechanism: LaunchMechanism;
  launchProvider: LaunchProvider;
  tokenMintAddress: string;
  poolAddress: string | null;
  curveAddress: string | null;
  lpMintAddress?: string | null;
  positionNftMintAddress?: string | null;
  idempotencyKey?: string;
  resumedFromFeePaid?: boolean;
  metadataUri: string;
  quoteMintAddress: string;
  quoteSymbol: "SOL" | "USDC" | "ETH";
  serializedTransactions: string[];
  evmTransactions?: EvmLaunchTransactionStep[];
  transactionLabels: string[];
  transactionStepKinds?: SolanaLaunchStepKind[];
  blockhash?: string;
  lastValidBlockHeight?: number;
  creationFee?: {
    amountUsd: string;
    amountWei: string;
    amountEthFormatted: string;
    ethPriceUsd: string;
    treasuryAddress: string;
  };
  costBreakdown?: LaunchCostBreakdown;
  reviewSummary: {
    tokenName: string;
    tokenSymbol: string;
    category: TokenCategory;
    decimals: number;
    initialSupply: string;
    initialLiquidity: string | null;
    initialBuySummary: string | null;
    estimatedInitialBuyTokens: string | null;
    graduationTarget: string | null;
    estimatedNetworkFee: string;
    creationFeeSummary?: string;
    authorityGuarantee: string;
    providerLabel: string;
  };
}

export const recoverLaunchSchema = z.object({
  launchId: z.string().trim().min(1),
  prepareTransactions: z.boolean().optional().default(false),
});

export type RecoverLaunchInput = z.infer<typeof recoverLaunchSchema>;

export type LaunchStepVerificationStatus =
  | "confirmed"
  | "pending"
  | "missing"
  | "failed"
  | "unknown";

export interface LaunchStepState {
  kind: SolanaLaunchStepKind;
  label: string;
  status: LaunchStepVerificationStatus;
  signature: string | null;
  detail: string;
}

export type LaunchRecoveryNextAction =
  | "none_confirmed"
  | "reconcile_complete"
  | "resume_setup"
  | "resume_pool_init"
  | "resume_initial_buy"
  | "recovery_blocked";

export interface LaunchRecoveryState {
  launch: NativeLaunchRecord;
  steps: LaunchStepState[];
  nextAction: LaunchRecoveryNextAction;
  summary: string;
  preparedResume: PreparedLaunchResponse | null;
}

export interface NativeLaunchRecord {
  id: string;
  assetId: string | null;
  creatorWallet: string;
  network: string;
  launchMechanism: string;
  launchPlatform: string;
  launchProvider: string;
  category: string;
  tokenMintAddress: string;
  tokenName: string;
  tokenSymbol: string;
  decimals: number;
  description: string | null;
  imageUrl: string | null;
  websiteUrl: string | null;
  xUrl: string | null;
  telegramUrl: string | null;
  discordUrl: string | null;
  metadataUri: string;
  initialSupply: string;
  initialLiquidity: string | null;
  initialBuyAmount: string | null;
  graduationThreshold: string | null;
  authoritiesRevoked: boolean;
  quoteMintAddress: string | null;
  quoteSymbol: string | null;
  poolAddress: string | null;
  curveAddress: string | null;
  txSignature: string | null;
  setupTxSignature: string | null;
  initialBuyTxSignature: string | null;
  creationFeeTxHash: string | null;
  creationFeeAmountWei: string | null;
  creationFeeUsdAmount: string | null;
  launchStatus: string;
  feeStatus?: FeeStatus;
  idempotencyKey?: string | null;
  graduated: boolean;
  graduatedPoolAddress: string | null;
  errorMessage: string | null;
  confirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
