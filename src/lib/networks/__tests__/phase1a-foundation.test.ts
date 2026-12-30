import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatDisplayAddressForNetwork,
  getConfiguredExplorerBaseUrl,
  getNetworkDefinition,
  isDevelopmentNetwork,
  isProductionFeeLedgerEligibleNetwork,
  isProductionNetwork,
  isProductionRewardsEligibleNetwork,
  NETWORK_IDS,
  NETWORK_REGISTRY,
  normalizeAssetAddressForNetwork,
  PRODUCTION_FEE_LEDGER_NETWORK_IDS,
  PRODUCTION_REWARD_NETWORK_IDS,
  requireNetworkDefinition,
  resolveNetworkByWalletChainId,
  ROBINHOOD_MAINNET_CHAIN_ID,
  ROBINHOOD_TESTNET_CHAIN_ID,
} from "@/lib/networks/registry";
import { isSupportedChain } from "@/lib/wallet/chains";
import { getExplorerAddressUrl, getExplorerTxUrl } from "@/lib/explorer";
import { validateNetworkEnvironment } from "@/lib/env";
import { buildMarketCacheKey, MarketEngineCache } from "@/lib/market-engine/cache";
import { MarketDataEngine } from "@/lib/market-engine/services/market-engine";
import { isTradeEligibleForPostTradeEffects } from "@/lib/services/trading/fee-reconciliation";
import {
  buildVerifiedFeeLedgerValues,
  resolveTrustedFeeAttribution,
} from "@/lib/services/fee-ledger";
import {
  enrichSpotAssetsWithActivityCache,
  recordTokenActivitySnapshot,
  resetBondingActivityCacheForTests,
} from "@/lib/services/bonding-activity-engine";
import { computeTradeRewardAllocations } from "@/lib/services/rewards/ledger";
import {
  recordArenaTradeProgress,
  recordSpecialQuestTokenCreation,
} from "@/lib/services/arena/service";
import {
  classifyTradeMarketContext,
  processConfirmedLaunchEffects,
  processConfirmedTradeEffects,
  retryPendingLaunchEffects,
  retryPendingTradeEffects,
} from "@/lib/services/unified-activity";
import type { SpotAsset } from "@/lib/market-engine/types";

const SAMPLE_SOL_MINT = "So11111111111111111111111111111111111111112";
const SAMPLE_EVM_CHECKSUM = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
const SAMPLE_EVM_LOWER = SAMPLE_EVM_CHECKSUM.toLowerCase();

afterEach(() => {
  vi.unstubAllEnvs();
  resetBondingActivityCacheForTests();
});

describe("Phase 1A — Authoritative Network Registry", () => {
  it("registers all four required networks with explicit identifiers and environments", () => {
    expect([...NETWORK_IDS].sort()).toEqual([
      "robinhood",
      "robinhood-testnet",
      "solana",
      "solana-devnet",
    ]);

    expect(NETWORK_REGISTRY.solana.chainIdentifier).toBe("mainnet-beta");
    expect(NETWORK_REGISTRY.solana.environment).toBe("production");
    expect(NETWORK_REGISTRY.solana.walletChainId).toBe("solana:mainnet");

    expect(NETWORK_REGISTRY["solana-devnet"].chainIdentifier).toBe("devnet");
    expect(NETWORK_REGISTRY["solana-devnet"].environment).toBe("development");
    expect(NETWORK_REGISTRY["solana-devnet"].walletChainId).toBe("solana:devnet");

    expect(NETWORK_REGISTRY.robinhood.numericChainId).toBe(ROBINHOOD_MAINNET_CHAIN_ID);
    expect(ROBINHOOD_MAINNET_CHAIN_ID).toBe(4663);
    expect(NETWORK_REGISTRY.robinhood.environment).toBe("production");

    expect(NETWORK_REGISTRY["robinhood-testnet"].numericChainId).toBe(
      ROBINHOOD_TESTNET_CHAIN_ID,
    );
    expect(ROBINHOOD_TESTNET_CHAIN_ID).toBe(46630);
    expect(NETWORK_REGISTRY["robinhood-testnet"].environment).toBe("development");
  });

  it("distinguishes production vs development networks and fails closed for unknown values", () => {
    expect(isProductionNetwork("solana")).toBe(true);
    expect(isProductionNetwork("robinhood")).toBe(true);
    expect(isProductionNetwork("solana-devnet")).toBe(false);
    expect(isProductionNetwork("robinhood-testnet")).toBe(false);
    expect(isProductionNetwork("unknown-net")).toBe(false);
    expect(isProductionNetwork(null)).toBe(false);
    expect(isProductionNetwork(undefined)).toBe(false);

    expect(isDevelopmentNetwork("solana-devnet")).toBe(true);
    expect(isDevelopmentNetwork("robinhood-testnet")).toBe(true);
    expect(isDevelopmentNetwork("solana")).toBe(false);
    expect(isDevelopmentNetwork("robinhood")).toBe(false);

    expect(PRODUCTION_REWARD_NETWORK_IDS).toEqual(["solana", "robinhood"]);
    expect(PRODUCTION_FEE_LEDGER_NETWORK_IDS).toEqual(["solana", "robinhood"]);

    expect(isProductionRewardsEligibleNetwork("solana")).toBe(true);
    expect(isProductionRewardsEligibleNetwork("robinhood")).toBe(true);
    expect(isProductionRewardsEligibleNetwork("solana-devnet")).toBe(false);
    expect(isProductionRewardsEligibleNetwork("robinhood-testnet")).toBe(false);
    expect(isProductionRewardsEligibleNetwork("")).toBe(false);
    expect(isProductionRewardsEligibleNetwork(undefined)).toBe(false);

    expect(isProductionFeeLedgerEligibleNetwork("solana-devnet")).toBe(false);
    expect(isProductionFeeLedgerEligibleNetwork("robinhood-testnet")).toBe(false);
    expect(isProductionFeeLedgerEligibleNetwork("ethereum")).toBe(false);

    expect(getNetworkDefinition("ethereum")).toBeNull();
    expect(() => requireNetworkDefinition("ethereum")).toThrow(
      /Unsupported or missing network identifier/,
    );
  });

  it("resolves networks explicitly from wallet chain IDs and supports 46630 in wallet chains", () => {
    expect(resolveNetworkByWalletChainId("solana", "solana:mainnet")?.id).toBe(
      "solana",
    );
    expect(resolveNetworkByWalletChainId("solana", "solana:devnet")?.id).toBe(
      "solana-devnet",
    );
    expect(resolveNetworkByWalletChainId("evm", 4663)?.id).toBe("robinhood");
    expect(resolveNetworkByWalletChainId("evm", "46630")?.id).toBe(
      "robinhood-testnet",
    );
    expect(resolveNetworkByWalletChainId("evm", 999999)).toBeNull();
    expect(resolveNetworkByWalletChainId("solana", "4663")).toBeNull();

    expect(isSupportedChain("evm", "4663")).toBe(true);
    expect(isSupportedChain("evm", "46630")).toBe(true);
    expect(isSupportedChain("solana", "solana:mainnet")).toBe(true);
    expect(isSupportedChain("solana", "solana:devnet")).toBe(true);
  });

  it("handles explorer URLs safely for unknown networks and unconfigured Robinhood Testnet", () => {
    expect(() => getExplorerTxUrl("unknown-chain", "0xabc")).toThrow(
      /Unsupported network/,
    );
    expect(getConfiguredExplorerBaseUrl("robinhood-testnet")).toBeNull();
    expect(() => getExplorerTxUrl("robinhood-testnet", "0xabc")).toThrow(
      /NEXT_PUBLIC_ROBINHOOD_TESTNET_EXPLORER_URL/,
    );

    vi.stubEnv(
      "NEXT_PUBLIC_ROBINHOOD_TESTNET_EXPLORER_URL",
      "https://testnet-explorer.example.com/",
    );
    expect(getExplorerAddressUrl("robinhood-testnet", SAMPLE_EVM_CHECKSUM)).toBe(
      `https://testnet-explorer.example.com/address/${SAMPLE_EVM_CHECKSUM}`,
    );
  });
});

describe("Phase 1A — Strict Development-Network Isolation", () => {
  it("excludes development and unknown networks from post-trade eligibility", () => {
    expect(
      isTradeEligibleForPostTradeEffects({
        network: "solana",
        confirmationStatus: "confirmed",
        reconciliationStatus: "reconciled",
      }),
    ).toBe(true);
    expect(
      isTradeEligibleForPostTradeEffects({
        network: "robinhood",
        confirmationStatus: "confirmed",
        reconciliationStatus: "reconciled",
      }),
    ).toBe(true);
    expect(
      isTradeEligibleForPostTradeEffects({
        network: "solana-devnet",
        confirmationStatus: "confirmed",
        reconciliationStatus: "reconciled",
      }),
    ).toBe(false);
    expect(
      isTradeEligibleForPostTradeEffects({
        network: "robinhood-testnet",
        confirmationStatus: "confirmed",
        reconciliationStatus: "reconciled",
      }),
    ).toBe(false);
    expect(
      isTradeEligibleForPostTradeEffects({
        network: undefined,
        confirmationStatus: "confirmed",
        reconciliationStatus: "reconciled",
      }),
    ).toBe(false);
    expect(
      isTradeEligibleForPostTradeEffects({
        network: "mystery-chain",
        confirmationStatus: "confirmed",
        reconciliationStatus: "reconciled",
      }),
    ).toBe(false);
  });

  it("blocks devnet, testnet, and unknown networks in processConfirmedTradeEffects before DB access", async () => {
    for (const net of ["solana-devnet", "robinhood-testnet", "unknown", ""]) {
      const res = await processConfirmedTradeEffects({
        chainFamily: net.startsWith("robinhood") ? "evm" : "solana",
        executionId: "exec_test_1",
        userId: "usr_1",
        network: net,
        tokenAddress: SAMPLE_SOL_MINT,
        productCategory: "spot",
        tradeUsdAmount: "500.00000000",
        confirmedAt: new Date("2026-12-28T00:00:00Z"),
      });
      expect(res.status).toBe("skipped_non_production_network");
      expect(res.processed).toBe(false);
      expect(res.completed).toBe(false);
      expect(res.completedStages).toEqual([]);
    }
  });

  it("blocks fee ledger writes and trusted attribution for non-production networks", async () => {
    const attr = await resolveTrustedFeeAttribution({
      network: "solana-devnet" as "solana",
      tokenAddress: SAMPLE_SOL_MINT,
      traderUserId: "usr_1",
      traderWallet: "Wallet111111111111111111111111111111111",
    });
    expect(attr.attributionStatus).toBe("unavailable");
    expect(attr.creatorUserId).toBeNull();
    expect(attr.referrerUserId).toBeNull();

    const row = buildVerifiedFeeLedgerValues({
      network: "robinhood-testnet" as "robinhood",
      chainId: ROBINHOOD_TESTNET_CHAIN_ID,
      productCategory: "spot",
      venue: "uniswap_v3",
      solanaExecutionId: null,
      evmExecutionId: "evm_1",
      txReference: "0xabc",
      eventName: "HafnirSwapExecuted",
      eventLogIndex: 0,
      tokenAddress: SAMPLE_EVM_LOWER,
      direction: "buy",
      feeAssetAddress: "0x0000000000000000000000000000000000000000",
      feeAssetSymbol: "ETH",
      feeAssetDecimals: 18,
      feeBps: 100,
      feeAmountRaw: "1000000000000000",
      feeRecipient: SAMPLE_EVM_LOWER,
      feeAccount: SAMPLE_EVM_LOWER,
      reconciliationStatus: "reconciled",
      confirmedAt: new Date(),
      valuation: {
        usdValuationStatus: "unavailable",
        feeAssetPriceUsd: null,
        feeUsdAmount: null,
        valuationSource: null,
        valuedAt: null,
      },
      attribution: attr,
    });
    expect(row).toBeNull();
  });

  it("no-ops referrals and Arena mutations safely on development or unknown networks without touching DB", async () => {
    // Pass a throwing executor — if isolation guard failed, these would throw.
    const throwingDb = {
      query: {
        referralAttribution: {
          findFirst: vi.fn(() => {
            throw new Error("DB must not be touched for devnet/testnet!");
          }),
        },
        arenaCampaign: {
          findFirst: vi.fn(() => {
            throw new Error("DB must not be touched for devnet/testnet!");
          }),
        },
      },
    } as never;

    for (const net of ["solana-devnet", "robinhood-testnet", "unknown", ""]) {
      expect(
        computeTradeRewardAllocations({
          id: `fee_${net || "empty"}`,
          network: net,
          solanaExecutionId: `exec_${net || "empty"}`,
          evmExecutionId: null,
          launchId: null,
          direction: "buy",
          tokenAddress: SAMPLE_SOL_MINT,
          feeAssetAddress: SAMPLE_SOL_MINT,
          feeAssetSymbol: "SOL",
          feeAssetDecimals: 9,
          feeAmountRaw: "10000000",
          reconciliationStatus: "reconciled",
          usdValuationStatus: "available",
          feeAssetPriceUsd: "100.00000000",
          feeUsdAmount: "1.00000000",
          traderUserId: "usr_1",
          creatorUserId: null,
          referrerUserId: "usr_ref",
          confirmedAt: new Date(),
          valuedAt: new Date(),
        }),
      ).toEqual([]);

      await expect(
        recordArenaTradeProgress(
          {
            userId: "usr_1",
            network: net,
            marketBucket: "spots",
            isHafnirLaunchpad: false,
            isCreatorToken: false,
            tradeUsdScaled: BigInt(1000) * BigInt(100_000_000),
            confirmedAt: new Date(),
          },
          throwingDb,
        ),
      ).resolves.toBeUndefined();

      await expect(
        recordSpecialQuestTokenCreation(
          {
            userId: "usr_1",
            network: net,
            confirmedAt: new Date(),
          },
          throwingDb,
        ),
      ).resolves.toBeUndefined();
    }
  });

  it("skips launch effects cleanly when persisted launch belongs to a development network", async () => {
    const mod = await import("@/lib/db");
    const mockSelect = vi.fn(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [
            {
              id: "launch_dev_1",
              network: "solana-devnet",
              launchStatus: "confirmed",
              creatorUserId: "usr_1",
              effectsStatus: "pending",
              questCompletedAt: null,
              xpCompletedAt: null,
              achievementsCompletedAt: null,
            },
          ],
        }),
      }),
    }));
    const spy = vi.spyOn(mod, "getDb").mockReturnValue({
      select: mockSelect,
      transaction: vi.fn(),
    } as never);

    try {
      const res = await processConfirmedLaunchEffects({
        launchId: "launch_dev_1",
        userId: "usr_1",
        confirmedAt: new Date(),
      });
      expect(res.status).toBe("skipped_non_production_network");
      expect(res.processed).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it("ensures recovery workers skip development-network snapshot and launch candidates", async () => {
    const mod = await import("@/lib/db");
    const mockTx = vi.fn(() => {
      throw new Error("Transaction must not run for development-network rows!");
    });
    const fakeTradeSelect = vi.fn(() => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: async () => [
              {
                id: "snap_dev_1",
                executionKey: "solana:dev_exec_1",
                solanaExecutionId: "dev_exec_1",
                evmExecutionId: null,
                userId: "usr_1",
                network: "solana-devnet",
                tokenAddress: SAMPLE_SOL_MINT,
                tradeUsdAmount: "500.00000000",
                confirmedAt: new Date(),
              },
              {
                id: "snap_test_2",
                executionKey: "evm:test_exec_2",
                solanaExecutionId: null,
                evmExecutionId: "test_exec_2",
                userId: "usr_1",
                network: "robinhood-testnet",
                tokenAddress: SAMPLE_EVM_LOWER,
                tradeUsdAmount: "500.00000000",
                confirmedAt: new Date(),
              },
            ],
          }),
        }),
      }),
    }));
    const fakeLaunchSelect = vi.fn(() => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: async () => [
              {
                id: "launch_dev_1",
                network: "solana-devnet",
                creatorUserId: "usr_1",
                confirmedAt: new Date(),
              },
            ],
          }),
        }),
      }),
    }));

    const tradeSpy = vi.spyOn(mod, "getDb").mockReturnValue({
      select: fakeTradeSelect,
      transaction: mockTx,
    } as never);
    try {
      const tradeRecovery = await retryPendingTradeEffects({
        limit: 10,
        backfillMissing: false,
      });
      expect(tradeRecovery.attempted).toBe(0);
      expect(tradeRecovery.completed).toBe(0);
      expect(mockTx).not.toHaveBeenCalled();
    } finally {
      tradeSpy.mockRestore();
    }

    const launchSpy = vi.spyOn(mod, "getDb").mockReturnValue({
      select: fakeLaunchSelect,
      transaction: mockTx,
    } as never);
    try {
      const launchRecovery = await retryPendingLaunchEffects({ limit: 10 });
      expect(launchRecovery.attempted).toBe(0);
      expect(launchRecovery.completed).toBe(0);
      expect(mockTx).not.toHaveBeenCalled();
    } finally {
      launchSpy.mockRestore();
    }
  });
});

describe("Phase 1A — EVM Address Normalization & Solana Cache-Key Consistency", () => {
  it("normalizes EVM lookup addresses to lowercase, preserves Solana base58, and checksums EVM display", () => {
    expect(normalizeAssetAddressForNetwork("robinhood", SAMPLE_EVM_CHECKSUM)).toBe(
      SAMPLE_EVM_LOWER,
    );
    expect(
      normalizeAssetAddressForNetwork("robinhood-testnet", SAMPLE_EVM_CHECKSUM),
    ).toBe(SAMPLE_EVM_LOWER);
    expect(normalizeAssetAddressForNetwork("solana", SAMPLE_SOL_MINT)).toBe(
      SAMPLE_SOL_MINT,
    );
    expect(
      normalizeAssetAddressForNetwork("solana-devnet", SAMPLE_SOL_MINT),
    ).toBe(SAMPLE_SOL_MINT);

    expect(formatDisplayAddressForNetwork("robinhood", SAMPLE_EVM_LOWER)).toBe(
      SAMPLE_EVM_CHECKSUM,
    );
    expect(formatDisplayAddressForNetwork("solana", SAMPLE_SOL_MINT)).toBe(
      SAMPLE_SOL_MINT,
    );
  });

  it("produces identical market cache keys for checksummed and lowercase EVM addresses while preserving Solana case", () => {
    const k1 = buildMarketCacheKey({
      network: "robinhood",
      asset: SAMPLE_EVM_CHECKSUM,
      provider: "coingecko_onchain",
    });
    const k2 = buildMarketCacheKey({
      network: "robinhood",
      asset: SAMPLE_EVM_LOWER,
      provider: "coingecko_onchain",
    });
    expect(k1).toBe(k2);

    const kSol = buildMarketCacheKey({
      network: "solana",
      asset: SAMPLE_SOL_MINT,
      provider: "coingecko_onchain",
    });
    expect(kSol).toContain(SAMPLE_SOL_MINT);
  });

  it("classifies checksummed vs lowercase Robinhood token addresses identically in classifyTradeMarketContext", async () => {
    const marketFind = vi.fn(async () => ({
      graduated: false,
      origin: "hafnir_bonding",
    }));
    const launchFind = vi.fn(async () => ({
      id: "launch_rh_1",
      graduated: false,
      creatorUserId: "usr_creator",
    }));
    const fakeDb = {
      query: {
        marketAsset: { findFirst: marketFind },
        nativeTokenLaunch: { findFirst: launchFind },
      },
    } as never;

    const r1 = await classifyTradeMarketContext(
      {
        network: "robinhood",
        tokenAddress: SAMPLE_EVM_CHECKSUM,
        productCategory: "spot",
      },
      fakeDb,
    );
    const r2 = await classifyTradeMarketContext(
      {
        network: "robinhood",
        tokenAddress: SAMPLE_EVM_LOWER,
        productCategory: "spot",
      },
      fakeDb,
    );
    expect(r1).toEqual({
      marketBucket: "bonding",
      isHafnirLaunchpad: true,
      isCreatorToken: true,
    });
    expect(r2).toEqual(r1);
  });

  it("matches activity cache writes using canonical spot:solana: keys", () => {
    recordTokenActivitySnapshot(`spot:solana:${SAMPLE_SOL_MINT}`, {
      address: SAMPLE_SOL_MINT,
      priceUsd: null,
      marketCapUsd: null,
      liquidityUsd: null,
      volume24hUsd: null,
      change24hPct: null,
      buys24h: 17,
      sells24h: 9,
      primaryPoolAddress: null,
      logoUrl: null,
      observedAtMs: Date.now(),
    });

    const enriched = enrichSpotAssetsWithActivityCache([
      {
        instrumentKind: "spot",
        canonicalId: `spot:solana:${SAMPLE_SOL_MINT}`,
        network: "solana",
        address: SAMPLE_SOL_MINT,
        symbol: "WSOL",
        name: "Wrapped SOL",
        priceUsd: null,
        marketCapUsd: null,
        liquidityUsd: null,
        volume24hUsd: null,
        change24hPct: null,
        metadata: {
          decimals: 9,
          logoUrl: null,
          description: null,
          websiteUrl: null,
          twitterUrl: null,
          telegramUrl: null,
          verified: true,
        },
        providerName: "test",
        fetchedAt: Date.now(),
      } as unknown as SpotAsset,
    ]);

    expect(enriched[0]?.buys24h).toBe(17);
    expect(enriched[0]?.sells24h).toBe(9);
  });
});

describe("Phase 1A — Market Provider Network Compatibility", () => {
  it("never falls back to an incompatible provider when requested network is unsupported", async () => {
    const solanaOnlyDiscovery = {
      providerId: "solana-only",
      displayName: "Solana Only",
      supportsNetwork: (n: string) => n === "solana",
      discoverTokens: vi.fn(async () => ({
        status: "live" as const,
        data: [],
        providerName: "Solana Only",
        unavailableReason: null,
        cached: false,
        fetchedAt: Date.now(),
      })),
    };
    const solanaOnlyMetadata = {
      providerId: "solana-meta",
      displayName: "Solana Meta",
      supportsNetwork: (n: string) => n === "solana",
      getTokenMetadata: vi.fn(async () => ({
        status: "live" as const,
        data: null,
        providerName: "Solana Meta",
        unavailableReason: null,
        cached: false,
        fetchedAt: Date.now(),
      })),
    };
    const solanaOnlyPools = {
      providerId: "solana-pools",
      displayName: "Solana Pools",
      supportsNetwork: (n: string) => n === "solana",
      discoverPools: vi.fn(async () => ({
        status: "live" as const,
        data: [],
        providerName: "Solana Pools",
        unavailableReason: null,
        cached: false,
        fetchedAt: Date.now(),
      })),
    };

    const engine = new MarketDataEngine({
      cache: new MarketEngineCache(),
      tokenDiscoveryProviders: [solanaOnlyDiscovery],
      tokenMetadataProviders: [solanaOnlyMetadata],
      poolDiscoveryProviders: [solanaOnlyPools],
    });

    const discRes = await engine.discoverTokens({ network: "robinhood" });
    expect(discRes.status).toBe("unavailable");
    expect(discRes.unavailableReason).toContain("robinhood");
    expect(solanaOnlyDiscovery.discoverTokens).not.toHaveBeenCalled();

    const metaRes = await engine.getTokenMetadata("robinhood", SAMPLE_EVM_LOWER);
    expect(metaRes.status).toBe("unavailable");
    expect(metaRes.unavailableReason).toContain("robinhood");
    expect(solanaOnlyMetadata.getTokenMetadata).not.toHaveBeenCalled();

    const poolRes = await engine.discoverPools({ network: "robinhood" });
    expect(poolRes.status).toBe("unavailable");
    expect(poolRes.unavailableReason).toContain("robinhood");
    expect(solanaOnlyPools.discoverPools).not.toHaveBeenCalled();
  });
});

describe("Phase 1A — Environment Validation", () => {
  it("passes cleanly when optional and disabled network configs are omitted", () => {
    const res = validateNetworkEnvironment({
      NODE_ENV: "test",
      SOLANA_TRADING_ENABLED: "false",
      SOLANA_DEVNET_TRADING_ENABLED: "false",
      ROBINHOOD_TRADING_ENABLED: "false",
      ROBINHOOD_TESTNET_TRADING_ENABLED: "false",
    } as NodeJS.ProcessEnv);

    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.networks["robinhood-testnet"].enabled).toBe(false);
    expect(res.networks["robinhood-testnet"].ok).toBe(true);
  });

  it("validates required variables per enabled network without leaking raw values", () => {
    const fakeSecretRpc = "not-a-url-secret-value-12345";
    const res = validateNetworkEnvironment({
      NODE_ENV: "test",
      SOLANA_TRADING_ENABLED: "true",
      SOLANA_RPC_URL: fakeSecretRpc,
      HAFNIR_SOLANA_FEE_RECIPIENT: "bad-pubkey-value",
      ROBINHOOD_TRADING_ENABLED: "true",
      HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS: "0xbad",
      ROBINHOOD_TESTNET_TRADING_ENABLED: "true",
    } as NodeJS.ProcessEnv);

    expect(res.ok).toBe(false);
    expect(res.networks.solana.ok).toBe(false);
    expect(res.networks.robinhood.ok).toBe(false);
    expect(res.networks["robinhood-testnet"].ok).toBe(false);
    const joined = res.errors.join(" ");
    expect(joined).toContain("SOLANA_RPC_URL");
    expect(joined).toContain("HAFNIR_SOLANA_FEE_RECIPIENT");
    expect(joined).toContain("HAFNIR_ROBINHOOD_FEE_ROUTER_ADDRESS");
    expect(joined).toContain("ROBINHOOD_TESTNET_RPC_URL");
    expect(joined).not.toContain(fakeSecretRpc);
    expect(joined).not.toContain("bad-pubkey-value");
  });
});
