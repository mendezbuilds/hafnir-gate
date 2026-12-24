import { z } from "zod";

export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const HAFNIR_TRENCHES_FEE_BPS = 100; // 1.00%

export type SolanaTradingNetwork = "solana" | "solana-devnet";
export type TradeDirection = "buy" | "sell";
export type PriorityPreset = "standard" | "fast" | "turbo";

export const PRIORITY_LAMPORTS: Record<PriorityPreset, number> = {
  standard: 50_000,
  fast: 200_000,
  turbo: 1_000_000,
};

export const tradeQuoteRequestSchema = z.object({
  network: z.enum(["solana", "solana-devnet"]).default("solana"),
  tokenMint: z.string().trim().min(32).max(64),
  direction: z.enum(["buy", "sell"]),
  amountBaseUnits: z
    .string()
    .trim()
    .regex(/^[1-9]\d*$/, "Amount must be a positive integer in base units"),
  slippageBps: z.coerce.number().int().min(10).max(5000).default(100),
});

export type TradeQuoteRequest = z.infer<typeof tradeQuoteRequestSchema>;

export const prepareTradeRequestSchema = tradeQuoteRequestSchema.extend({
  userWallet: z.string().trim().min(32).max(64),
  priority: z.enum(["standard", "fast", "turbo"]).default("fast"),
  idempotencyKey: z.string().trim().min(8).max(128),
});

export type PrepareTradeRequest = z.infer<typeof prepareTradeRequestSchema>;

export const confirmTradeRequestSchema = z.object({
  network: z.enum(["solana", "solana-devnet"]).optional(),
  tradeId: z.string().trim().min(4).max(128),
  txSignature: z.string().trim().min(32).max(128),
});

export type ConfirmTradeRequest = z.infer<typeof confirmTradeRequestSchema>;

export const failTradeRequestSchema = z.object({
  network: z.enum(["solana", "solana-devnet"]).optional(),
  tradeId: z.string().trim().min(4).max(128),
  txSignature: z.string().trim().min(32).max(128).optional(),
  reason: z.string().trim().min(1).max(500),
});

export type FailTradeRequest = z.infer<typeof failTradeRequestSchema>;

export interface JupiterPlatformFeePayload {
  amount?: string;
  feeBps?: number;
  feeMint?: string;
}

export interface JupiterQuoteResponsePayload {
  inputMint: string;
  inAmount: string;
  outputMint: string;
  outAmount: string;
  otherAmountThreshold: string;
  swapMode: string;
  slippageBps: number;
  platformFee?: JupiterPlatformFeePayload | null;
  priceImpactPct?: string;
  routePlan?: Array<{
    swapInfo?: {
      ammKey?: string;
      label?: string;
      inputMint?: string;
      outputMint?: string;
      inAmount?: string;
      outAmount?: string;
      feeAmount?: string;
      feeMint?: string;
    };
    percent?: number;
  }>;
  error?: string;
  errorCode?: string;
}

export interface SolanaTradeQuoteResult {
  network: SolanaTradingNetwork;
  venue: "jupiter" | "pumpfun" | "meteora_dbc" | "meteora_damm_v2";
  direction: TradeDirection;
  tokenMint: string;
  inputMint: string;
  outputMint: string;
  inputAmount: string;
  outputAmount: string;
  minOutputAmount: string;
  grossSolAmount: string;
  slippageBps: number;
  priceImpactPct: number | null;
  hafnirFeeBps: number;
  hafnirFeeAmount: string;
  feeAsset: string;
  feeMint: string;
  swapMode: "ExactIn";
  estimatedNetworkFeeLamports: number;
  routeLabels: string[];
  dbcTotalFeeBps?: number;
  dbcHafnirFeeBps?: number;
  dbcMeteoraFeeBps?: number;
  additionalPlatformFeeBps?: number;
  dbcTradingFeeRaw?: string;
  dbcProtocolFeeRaw?: string;
  dammV2PoolFeeBps?: number;
  dammV2PoolFeeRaw?: string;
  poolAddress?: string;
  configAddress?: string;
  rawQuote?: JupiterQuoteResponsePayload | null;
  quotedAt: number;
}

export interface PreparedSolanaTradeResult {
  tradeId: string;
  network: SolanaTradingNetwork;
  direction: TradeDirection;
  tokenMint: string;
  userWallet: string;
  serializedTransaction: string;
  preparedMessageHash: string;
  blockhash?: string;
  lastValidBlockHeight: number;
  feeRecipient: string;
  feeAccount: string;
  quote: Omit<SolanaTradeQuoteResult, "rawQuote">;
}

export interface ConfirmedSolanaTradeResult {
  tradeId: string;
  txSignature: string;
  network: SolanaTradingNetwork;
  direction: TradeDirection;
  tokenMint: string;
  userWallet: string;
  inputAmount: string;
  outputAmount: string;
  grossSolAmount: string;
  hafnirFeeBps: number;
  hafnirFeeAmount: string;
  feeAsset: string;
  feeMint?: string | null;
  swapMode?: string | null;
  feeRecipient: string;
  feeAccount: string;
  executionStatus: string;
  confirmationStatus: string;
  reconciliationStatus: string;
  onChainFeeDelta: string | null;
  confirmedAt: string | null;
}

export interface TradingFeatureStatus {
  enabled: boolean;
  network: "solana";
  feeBps: number;
  feeConfigured: boolean;
  reason: string | null;
}
