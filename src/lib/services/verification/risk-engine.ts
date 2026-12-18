import crypto from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  assetVerification,
  marketAsset,
  marketPool,
  poolVerification,
} from "@/lib/db/schema";
import {
  buildSpotCanonicalId,
  marketDataEngine,
  robinhoodRpcAdapter,
} from "@/lib/market-engine";
import { getMarketDataSnapshot } from "@/lib/services/market-data";
import {
  validateAndNormalizeCatalogAddress,
  type CatalogNetwork,
} from "@/lib/services/market-catalog";
import { verifyAssetAuthority } from "./authority-verifier";
import { verifyQuoteRoutes } from "./jupiter-quote";
import { verifyPoolsForAsset } from "./pool-verifier";
import type {
  AssetVerificationAssessment,
  AssessmentRiskStatus,
  AssessmentTradabilityStatus,
  AssessmentVerificationStatus,
  AuthorityVerificationResult,
  PoolQualityStatus,
  PoolVerificationResult,
  QuoteVerificationResult,
  RiskIndicator,
} from "./types";

const VERIFICATION_TTL_MS = 120_000;
const verificationInFlight = new Map<string, Promise<AssetVerificationAssessment>>();

function buildRiskIndicators(
  authority: AuthorityVerificationResult,
  pools: PoolVerificationResult[],
  quote: QuoteVerificationResult,
): RiskIndicator[] {
  const indicators: RiskIndicator[] = [];
  const now = Date.now();

  if (authority.rpcStatus === "unavailable") {
    indicators.push({
      code: "AUTHORITY_VERIFICATION_UNAVAILABLE",
      severity: "medium",
      description: "On-chain authority verification is temporarily unavailable.",
      evidence: authority.error ?? "RPC request failed",
      source: authority.source,
      verifiedAt: now,
    });
  } else if (authority.rpcStatus === "invalid_address") {
    indicators.push({
      code: "INVALID_TOKEN_ADDRESS",
      severity: "critical",
      description: "Token mint or contract address is invalid.",
      evidence: authority.error ?? authority.address,
      source: authority.source,
      verifiedAt: now,
    });
  }

  if (authority.network === "solana" && authority.rpcStatus === "ok") {
    if (authority.isInitialized === false) {
      indicators.push({
        code: "UNINITIALIZED_MINT",
        severity: "critical",
        description: "Solana mint account is missing or uninitialized.",
        evidence: authority.error ?? authority.address,
        source: authority.source,
        verifiedAt: now,
      });
    }
    if (authority.mintAuthorityStatus === "active") {
      indicators.push({
        code: "ACTIVE_MINT_AUTHORITY",
        severity: "high",
        description: "Mint authority is active; additional supply can be minted.",
        evidence: authority.mintAuthorityAddress ?? "Active",
        source: authority.source,
        verifiedAt: now,
      });
    }
    if (authority.freezeAuthorityStatus === "active") {
      indicators.push({
        code: "ACTIVE_FREEZE_AUTHORITY",
        severity: "high",
        description:
          "Freeze authority is active; token accounts can be frozen.",
        evidence: authority.freezeAuthorityAddress ?? "Active",
        source: authority.source,
        verifiedAt: now,
      });
    }
    for (const ext of authority.extensions) {
      if (ext.blocksTransfer) {
        indicators.push({
          code: `TOKEN_2022_${ext.name.toUpperCase()}`,
          severity: "critical",
          description: ext.summary,
          evidence: `Token-2022 extension: ${ext.name}`,
          source: authority.source,
          verifiedAt: now,
        });
      } else if (ext.materialRisk) {
        indicators.push({
          code: `TOKEN_2022_${ext.name.toUpperCase()}`,
          severity: "medium",
          description: ext.summary,
          evidence: `Token-2022 extension: ${ext.name}`,
          source: authority.source,
          verifiedAt: now,
        });
      }
    }
  }

  if (authority.network === "robinhood" && authority.evmDetails) {
    if (!authority.evmDetails.hasBytecode) {
      indicators.push({
        code: "NO_CONTRACT_BYTECODE",
        severity: "critical",
        description: "Address has no deployed smart contract bytecode.",
        evidence: authority.address,
        source: authority.source,
        verifiedAt: now,
      });
    }
    if (authority.evmDetails.paused === true) {
      indicators.push({
        code: "CONTRACT_PAUSED",
        severity: "critical",
        description: "ERC-20 contract transfers are currently paused.",
        evidence: "paused() returned true",
        source: authority.source,
        verifiedAt: now,
      });
    }
    if (authority.evmDetails.isUpgradeableProxy === true) {
      indicators.push({
        code: "UPGRADEABLE_PROXY",
        severity: "medium",
        description: "Contract uses an EIP-1967 upgradeable proxy.",
        evidence: "EIP-1967 implementation slot populated",
        source: authority.source,
        verifiedAt: now,
      });
    }
  }

  const validPools = pools.filter((p) => p.qualityStatus === "valid");
  if (pools.length === 0) {
    indicators.push({
      code: "NO_INDEXED_POOLS",
      severity: "medium",
      description: "No liquidity pools were discovered for this asset.",
      evidence: "0 pools returned",
      source: "Pool Verifier",
      verifiedAt: now,
    });
  } else if (validPools.length === 0) {
    const top = pools[0];
    indicators.push({
      code: "INSUFFICIENT_OR_UNVERIFIED_POOL",
      severity: top?.qualityStatus === "insufficient_liquidity" ? "high" : "medium",
      description:
        top?.reason ?? "No pool meets minimum liquidity and activity checks.",
      evidence: `${top?.poolAddress ?? "pool"} (${top?.qualityStatus ?? "unverified"})`,
      source: top?.providerSource ?? "Pool Verifier",
      verifiedAt: now,
    });
  }

  if (quote.status === "no_route") {
    indicators.push({
      code: "NO_SWAP_ROUTE",
      severity: "high",
      description: "No usable swap route found on Jupiter.",
      evidence: quote.reason ?? "COULD_NOT_FIND_ANY_ROUTE",
      source: quote.provider,
      verifiedAt: now,
    });
  } else if (quote.status === "unavailable") {
    indicators.push({
      code: "QUOTE_VERIFICATION_UNAVAILABLE",
      severity: "low",
      description: "Swap route verification could not be completed.",
      evidence: quote.reason ?? "Provider unavailable",
      source: quote.provider,
      verifiedAt: now,
    });
  } else if (quote.status === "unsupported") {
    indicators.push({
      code: "QUOTE_AGGREGATOR_UNCONFIGURED",
      severity: "info",
      description:
        quote.reason ?? "No swap-route aggregator configured for this chain.",
      evidence: authority.network,
      source: "Route Verifier",
      verifiedAt: now,
    });
  }

  if (quote.bestPriceImpactPct !== null) {
    if (quote.bestPriceImpactPct >= 15) {
      indicators.push({
        code: "HIGH_PRICE_IMPACT",
        severity: "high",
        description: `Estimated price impact is ${quote.bestPriceImpactPct.toFixed(2)}% on small test size.`,
        evidence: `${quote.bestPriceImpactPct.toFixed(2)}%`,
        source: quote.provider,
        verifiedAt: now,
      });
    } else if (quote.bestPriceImpactPct >= 5) {
      indicators.push({
        code: "ELEVATED_PRICE_IMPACT",
        severity: "medium",
        description: `Estimated price impact is ${quote.bestPriceImpactPct.toFixed(2)}%.`,
        evidence: `${quote.bestPriceImpactPct.toFixed(2)}%`,
        source: quote.provider,
        verifiedAt: now,
      });
    }
  }

  return indicators;
}

function classifyStatuses(
  authority: AuthorityVerificationResult,
  pools: PoolVerificationResult[],
  quote: QuoteVerificationResult,
  indicators: RiskIndicator[],
): {
  verificationStatus: AssessmentVerificationStatus;
  tradabilityStatus: AssessmentTradabilityStatus;
  riskStatus: AssessmentRiskStatus;
} {
  const hasCriticalBlock = indicators.some((i) => i.severity === "critical");
  const hasHigh = indicators.some((i) => i.severity === "high");
  const hasMedium = indicators.some((i) => i.severity === "medium");

  const riskStatus: AssessmentRiskStatus =
    authority.rpcStatus === "unavailable"
      ? "unavailable"
      : hasCriticalBlock || hasHigh
        ? "high"
        : hasMedium
          ? "medium"
          : "low";

  const hasValidPool = pools.some((p) => p.qualityStatus === "valid");

  let tradabilityStatus: AssessmentTradabilityStatus;
  if (
    hasCriticalBlock ||
    authority.isInitialized === false ||
    quote.status === "no_route"
  ) {
    tradabilityStatus = "not_tradable";
  } else if (
    quote.status === "available" &&
    authority.rpcStatus === "ok" &&
    hasValidPool
  ) {
    tradabilityStatus = "tradable";
  } else {
    tradabilityStatus = "unavailable";
  }

  let verificationStatus: AssessmentVerificationStatus;
  if (authority.rpcStatus === "unavailable") {
    verificationStatus = "unavailable";
  } else if (tradabilityStatus === "tradable") {
    verificationStatus = "tradable";
  } else if (riskStatus === "high" || hasCriticalBlock) {
    verificationStatus = "risky";
  } else if (authority.rpcStatus === "ok" && pools.length > 0) {
    verificationStatus = "verified";
  } else {
    verificationStatus = "discovered";
  }

  return { verificationStatus, tradabilityStatus, riskStatus };
}

async function persistAssessmentToDb(
  assessment: AssetVerificationAssessment,
): Promise<void> {
  if (!process.env.DATABASE_URL) return;

  try {
    const db = getDb();
    const normalized = validateAndNormalizeCatalogAddress(
      assessment.network,
      assessment.address,
    ).addressNormalized;

    const assetRow = await db.query.marketAsset.findFirst({
      where: and(
        eq(marketAsset.network, assessment.network),
        eq(marketAsset.addressNormalized, normalized),
      ),
    });

    if (!assetRow) return;

    await db.insert(assetVerification).values({
      id: crypto.randomUUID(),
      assetId: assetRow.id,
      network: assessment.network,
      verificationStatus: assessment.verificationStatus,
      tradabilityStatus: assessment.tradabilityStatus,
      riskStatus: assessment.riskStatus,
      authorityJson: JSON.stringify(assessment.authority),
      poolVerificationJson: JSON.stringify(assessment.pools),
      quoteVerificationJson: JSON.stringify(assessment.quote),
      riskIndicatorsJson: JSON.stringify(assessment.riskIndicators),
      providerSources: assessment.providerSources.join(", "),
      verifiedAt: new Date(assessment.verifiedAt),
      expiresAt: new Date(assessment.expiresAt),
    });

    await db
      .update(marketAsset)
      .set({
        verificationStatus: assessment.verificationStatus,
        riskStatus: assessment.riskStatus,
        tradabilityStatus: assessment.tradabilityStatus,
        mintAuthority:
          assessment.authority.mintAuthorityStatus === "revoked"
            ? null
            : assessment.authority.mintAuthorityAddress ??
              assessment.authority.mintAuthorityStatus,
        freezeAuthority:
          assessment.authority.freezeAuthorityStatus === "revoked"
            ? null
            : assessment.authority.freezeAuthorityAddress ??
              assessment.authority.freezeAuthorityStatus,
      })
      .where(eq(marketAsset.id, assetRow.id));

    if (assessment.pools.length > 0) {
      const dbPools = await db
        .select()
        .from(marketPool)
        .where(eq(marketPool.baseAssetId, assetRow.id));
      const poolIdByAddr = new Map(
        dbPools.map((p) => [p.poolAddressNormalized, p.id]),
      );

      for (const pv of assessment.pools) {
        const key =
          assessment.network === "solana"
            ? pv.poolAddress
            : pv.poolAddress.toLowerCase();
        const poolId = poolIdByAddr.get(key);
        if (poolId) {
          await db.insert(poolVerification).values({
            id: crypto.randomUUID(),
            poolId,
            network: assessment.network,
            qualityStatus: pv.qualityStatus,
            baseQuoteValid: pv.baseQuoteValid,
            liquidityUsd: pv.liquidityUsd,
            volume24hUsd: pv.volume24hUsd,
            evidenceJson: pv.reason ? JSON.stringify({ reason: pv.reason }) : null,
            providerSource: pv.providerSource,
            verifiedAt: new Date(pv.verifiedAt),
          });
        }
      }
    }
  } catch {
    // Non-fatal persistence failure; still return live assessment
  }
}

async function readCachedAssessmentFromDb(
  network: CatalogNetwork,
  address: string,
): Promise<AssetVerificationAssessment | null> {
  if (!process.env.DATABASE_URL) return null;

  try {
    const db = getDb();
    const normalized = validateAndNormalizeCatalogAddress(
      network,
      address,
    ).addressNormalized;

    const assetRow = await db.query.marketAsset.findFirst({
      where: and(
        eq(marketAsset.network, network),
        eq(marketAsset.addressNormalized, normalized),
      ),
    });
    if (!assetRow) return null;

    const latest = await db.query.assetVerification.findFirst({
      where: eq(assetVerification.assetId, assetRow.id),
      orderBy: desc(assetVerification.verifiedAt),
    });
    if (!latest) return null;

    const now = Date.now();
    const expiresAtMs = latest.expiresAt.getTime();
    if (now >= expiresAtMs) {
      return null;
    }

    const pools = JSON.parse(
      latest.poolVerificationJson,
    ) as PoolVerificationResult[];

    return {
      network,
      address: assetRow.address,
      canonicalId: assetRow.canonicalId,
      verificationStatus:
        latest.verificationStatus as AssessmentVerificationStatus,
      tradabilityStatus:
        latest.tradabilityStatus as AssessmentTradabilityStatus,
      riskStatus: latest.riskStatus as AssessmentRiskStatus,
      authority: JSON.parse(latest.authorityJson) as AuthorityVerificationResult,
      pools,
      primaryPoolQuality:
        (pools[0]?.qualityStatus as PoolQualityStatus | undefined) ??
        "unverified",
      quote: JSON.parse(latest.quoteVerificationJson) as QuoteVerificationResult,
      riskIndicators: JSON.parse(
        latest.riskIndicatorsJson,
      ) as RiskIndicator[],
      providerSources: latest.providerSources.split(",").map((s) => s.trim()),
      verifiedAt: latest.verifiedAt.getTime(),
      expiresAt: expiresAtMs,
      isExpired: false,
      cached: true,
    };
  } catch {
    return null;
  }
}

/**
 * Evaluates token authority, pool quality, swap-route quotes, and risk indicators.
 * Serves non-expired cached DB assessments unless `forceRefresh` is true, and deduplicates concurrent runs.
 */
export async function verifyAndAssessAsset(
  network: CatalogNetwork,
  address: string,
  options?: { forceRefresh?: boolean },
): Promise<AssetVerificationAssessment> {
  if (!options?.forceRefresh) {
    const cached = await readCachedAssessmentFromDb(network, address);
    if (cached) return cached;
  }

  const dedupKey = `${network}:${network === "solana" ? address.trim() : address.trim().toLowerCase()}`;
  const pending = verificationInFlight.get(dedupKey);
  if (pending) return pending;

  const task = (async (): Promise<AssetVerificationAssessment> => {
    const [authority, poolsRes, quote] = await Promise.all([
      verifyAssetAuthority(network, address),
      marketDataEngine.discoverPools({
        network,
        tokenAddress: address,
        limit: 10,
      }),
      verifyQuoteRoutes(network, address),
    ]);

    let rawPools =
      poolsRes.status === "live" && poolsRes.data ? poolsRes.data : [];
    let resolvedPoolsProvider = poolsRes.providerName ?? undefined;

    if (network === "robinhood" && rawPools.length === 0) {
      let ethPriceUsd: number | null = null;
      try {
        const snapshot = await getMarketDataSnapshot();
        if (
          snapshot.status === "live" &&
          typeof snapshot.nativePricesUsd?.ETH === "number" &&
          Number.isFinite(snapshot.nativePricesUsd.ETH) &&
          snapshot.nativePricesUsd.ETH > 0
        ) {
          ethPriceUsd = snapshot.nativePricesUsd.ETH;
        }
      } catch {
        // Non-fatal: still discover pool on-chain with ethPriceUsd = null
      }
      const onChainRes = await robinhoodRpcAdapter.discoverOnChainPools(
        address,
        { ethPriceUsd },
      );
      if (onChainRes.status === "live" && onChainRes.data && onChainRes.data.length > 0) {
        rawPools = onChainRes.data;
        resolvedPoolsProvider = onChainRes.providerName ?? "Robinhood Chain RPC";
      }
    }

    const verifiedPools = verifyPoolsForAsset(network, address, rawPools);
    const riskIndicators = buildRiskIndicators(
      authority,
      verifiedPools,
      quote,
    );
    const { verificationStatus, tradabilityStatus, riskStatus } =
      classifyStatuses(authority, verifiedPools, quote, riskIndicators);

    const now = Date.now();
    const sources = Array.from(
      new Set(
        [
          authority.source,
          resolvedPoolsProvider,
          quote.provider !== "N/A" ? quote.provider : undefined,
        ].filter((s): s is string => Boolean(s)),
      ),
    );

    const assessment: AssetVerificationAssessment = {
      network,
      address: authority.address,
      canonicalId: buildSpotCanonicalId(network, authority.address),
      verificationStatus,
      tradabilityStatus,
      riskStatus,
      authority,
      pools: verifiedPools,
      primaryPoolQuality: verifiedPools[0]?.qualityStatus ?? "unverified",
      quote,
      riskIndicators,
      providerSources: sources,
      verifiedAt: now,
      expiresAt: now + VERIFICATION_TTL_MS,
      isExpired: false,
      cached: false,
    };

    await persistAssessmentToDb(assessment);
    return assessment;
  })().finally(() => {
    verificationInFlight.delete(dedupKey);
  });

  verificationInFlight.set(dedupKey, task);
  return task;
}
