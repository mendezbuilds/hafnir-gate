import { getAddress, isAddress, type Address } from "viem";
import { z } from "zod";

export const ROBINHOOD_CHAIN_ID = 4663;
export const HAFNIR_EVM_FEE_BPS = 100; // 1.00%
export const BPS_DENOMINATOR = 10_000;

export const UNISWAP_V3_FEE_TIERS = [3000, 500, 10_000, 100] as const;
export type UniswapV3FeeTier = (typeof UNISWAP_V3_FEE_TIERS)[number];

/**
 * Verified Uniswap v3 infrastructure on Robinhood Chain Mainnet (Chain ID 4663).
 */
export const ROBINHOOD_UNISWAP_V3_ADDRESSES = {
  factory: "0x1f7d7550B1b028f7571E69A784071F0205FD2EfA" as Address,
  positionManager: "0x73991a25C818Bf1f1128dEAaB1492D45638DE0D3" as Address,
  swapRouter02: "0xCaf681a66D020601342297493863E78C959E5cb2" as Address,
  quoterV2: "0x33e885eD0Ec9bF04EcfB19341582aADCb4c8A9E7" as Address,
  weth9: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73" as Address,
} as const;

export type EvmTradeDirection = "buy" | "sell";

const evmAddressSchema = z
  .string()
  .trim()
  .refine((val) => isAddress(val), "Invalid EVM address")
  .transform((val) => getAddress(val));

const feeTierSchema = z
  .union([
    z.literal(100),
    z.literal(500),
    z.literal(3000),
    z.literal(10_000),
  ])
  .optional();

export const evmTradeQuoteRequestSchema = z.object({
  network: z.literal("robinhood"),
  tokenAddress: evmAddressSchema,
  direction: z.enum(["buy", "sell"]),
  amountBaseUnits: z
    .string()
    .trim()
    .regex(/^[1-9]\d*$/, "Amount must be a positive integer in base units"),
  slippageBps: z.coerce.number().int().min(10).max(5000).default(100),
  feeTier: feeTierSchema,
});

export type EvmTradeQuoteRequest = z.infer<typeof evmTradeQuoteRequestSchema>;

export const evmPrepareTradeRequestSchema = evmTradeQuoteRequestSchema.extend({
  userWallet: evmAddressSchema,
  idempotencyKey: z.string().trim().min(8).max(128),
});

export type EvmPrepareTradeRequest = z.infer<
  typeof evmPrepareTradeRequestSchema
>;

export const evmConfirmTradeRequestSchema = z.object({
  network: z.literal("robinhood"),
  tradeId: z.string().trim().min(4).max(128),
  txHash: z
    .string()
    .trim()
    .regex(/^0x[a-fA-F0-9]{64}$/, "Invalid EVM transaction hash"),
  approvalTxHash: z
    .string()
    .trim()
    .regex(/^0x[a-fA-F0-9]{64}$/, "Invalid approval transaction hash")
    .optional(),
});

export type EvmConfirmTradeRequest = z.infer<
  typeof evmConfirmTradeRequestSchema
>;

export const evmFailTradeRequestSchema = z.object({
  network: z.literal("robinhood"),
  tradeId: z.string().trim().min(4).max(128),
  txHash: z
    .string()
    .trim()
    .regex(/^0x[a-fA-F0-9]{64}$/, "Invalid EVM transaction hash")
    .optional(),
  reason: z.string().trim().min(1).max(500),
});

export type EvmFailTradeRequest = z.infer<typeof evmFailTradeRequestSchema>;

export interface EvmTradeQuoteResult {
  network: "robinhood";
  chainId: typeof ROBINHOOD_CHAIN_ID;
  venue: "uniswap_v3";
  direction: EvmTradeDirection;
  tokenAddress: Address;
  poolAddress: Address;
  feeTier: UniswapV3FeeTier;
  inputToken: string;
  outputToken: string;
  grossInputAmount: string;
  netSwapInputAmount: string;
  expectedOutputAmount: string;
  minOutputAmount: string;
  hafnirFeeBps: number;
  hafnirFeeAmountEth: string;
  feeAsset: "ETH";
  slippageBps: number;
  priceImpactPct: number | null;
  estimatedGasUnits: string;
  estimatedNetworkFeeWei: string;
  quotedAt: number;
}

export interface EvmPreparedTransaction {
  to: Address;
  data: `0x${string}`;
  value: string;
  chainId: typeof ROBINHOOD_CHAIN_ID;
  label: string;
}

export interface PreparedEvmTradeResult {
  tradeId: string;
  network: "robinhood";
  chainId: typeof ROBINHOOD_CHAIN_ID;
  direction: EvmTradeDirection;
  tokenAddress: Address;
  userWallet: Address;
  feeRouterAddress: Address;
  feeRecipient: Address;
  deadline: number;
  approvalTx: EvmPreparedTransaction | null;
  swapTx: EvmPreparedTransaction;
  quote: EvmTradeQuoteResult;
}

export interface ConfirmedEvmTradeResult {
  tradeId: string;
  txHash: string;
  approvalTxHash: string | null;
  network: "robinhood";
  chainId: number;
  direction: EvmTradeDirection;
  tokenAddress: string;
  poolAddress: string | null;
  feeTier: number;
  userWallet: string;
  expectedInputAmount: string;
  expectedOutputAmount: string;
  actualInputAmount: string | null;
  actualOutputAmount: string | null;
  hafnirFeeBps: number;
  expectedFeeEth: string;
  onChainFeeEth: string | null;
  feeAsset: string;
  feeRouterAddress: string;
  feeRecipient: string;
  executionStatus: string;
  confirmationStatus: string;
  reconciliationStatus: string;
  blockNumber: string | null;
  confirmedAt: string | null;
}

export interface EvmTradingFeatureStatus {
  enabled: boolean;
  network: "robinhood";
  chainId: typeof ROBINHOOD_CHAIN_ID;
  feeBps: number;
  feeConfigured: boolean;
  feeRouterAddress: Address | null;
  feeRecipient: Address | null;
  reason: string | null;
}
