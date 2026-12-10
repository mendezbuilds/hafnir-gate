import type { CatalogNetwork } from "@/lib/services/market-catalog";

export type AuthorityCheckStatus =
  | "revoked"
  | "active"
  | "unavailable"
  | "unsupported";

export interface Token2022ExtensionInfo {
  name: string;
  materialRisk: boolean;
  blocksTransfer: boolean;
  summary: string;
}

export interface EvmContractVerification {
  hasBytecode: boolean;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  totalSupplyFormatted: string | null;
  ownerAddress: string | null;
  paused: boolean | null;
  isUpgradeableProxy: boolean | null;
}

export interface AuthorityVerificationResult {
  network: CatalogNetwork;
  address: string;
  rpcStatus: "ok" | "unavailable" | "invalid_address";
  tokenProgram: string | null;
  isToken2022: boolean;
  isInitialized: boolean | null;
  decimals: number | null;
  supply: string | null;
  mintAuthorityStatus: AuthorityCheckStatus;
  mintAuthorityAddress: string | null;
  freezeAuthorityStatus: AuthorityCheckStatus;
  freezeAuthorityAddress: string | null;
  extensions: Token2022ExtensionInfo[];
  evmDetails: EvmContractVerification | null;
  source: string;
  verifiedAt: number;
  error: string | null;
}

export type PoolQualityStatus =
  | "valid"
  | "insufficient_liquidity"
  | "inactive"
  | "invalid"
  | "unverified"
  | "unavailable";

export interface PoolVerificationResult {
  poolAddress: string;
  dexId: string;
  baseSymbol: string;
  quoteSymbol: string;
  baseQuoteValid: boolean;
  qualityStatus: PoolQualityStatus;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  providerSource: string;
  reason: string | null;
  verifiedAt: number;
}

export interface QuoteSizeEvaluation {
  inputSol: number;
  inputAmountLamports: string;
  status: "available" | "no_route" | "unavailable";
  outAmount: string | null;
  priceImpactPct: number | null;
  routeLabels: string[];
  platformFeeBps: number | null;
  reason: string | null;
}

export interface QuoteVerificationResult {
  network: CatalogNetwork;
  status: "available" | "no_route" | "unsupported" | "unavailable";
  provider: string;
  quotesBySize: QuoteSizeEvaluation[];
  bestPriceImpactPct: number | null;
  routeLabels: string[];
  reason: string | null;
  cached: boolean;
  verifiedAt: number;
}

export type RiskSeverity = "info" | "low" | "medium" | "high" | "critical";

export interface RiskIndicator {
  code: string;
  severity: RiskSeverity;
  description: string;
  evidence: string;
  source: string;
  verifiedAt: number;
}

export type AssessmentVerificationStatus =
  | "discovered"
  | "verifying"
  | "verified"
  | "risky"
  | "tradable"
  | "unavailable";

export type AssessmentTradabilityStatus =
  | "tradable"
  | "not_tradable"
  | "unavailable";

export type AssessmentRiskStatus = "low" | "medium" | "high" | "unavailable";

export interface AssetVerificationAssessment {
  network: CatalogNetwork;
  address: string;
  canonicalId: string;
  verificationStatus: AssessmentVerificationStatus;
  tradabilityStatus: AssessmentTradabilityStatus;
  riskStatus: AssessmentRiskStatus;
  authority: AuthorityVerificationResult;
  pools: PoolVerificationResult[];
  primaryPoolQuality: PoolQualityStatus;
  quote: QuoteVerificationResult;
  riskIndicators: RiskIndicator[];
  providerSources: string[];
  verifiedAt: number;
  expiresAt: number;
  isExpired: boolean;
  cached: boolean;
}
