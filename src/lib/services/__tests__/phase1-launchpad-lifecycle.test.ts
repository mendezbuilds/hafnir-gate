import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  isConfirmedGraduatedSpotAsset,
  isExecutionEligibleSpotAsset,
  type SpotAsset,
} from "@/lib/market-engine";
import {
  classifyTrenchesLifecycleStage,
  getMobileTrenchesCategory,
  partitionMobileTrenchesBuckets,
  partitionTrenchesStageBuckets,
} from "@/features/markets/lib/trenches-lifecycle";
import {
  FIXED_SUPPLY_ERC20_RUNTIME_BYTECODE,
  matchesFixedSupplyErc20RuntimeBytecode,
} from "@/lib/services/launchpad/erc20-artifact";

const mockDb = {
  query: {
    marketAsset: {
      findFirst: vi.fn(),
    },
  },
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
};

vi.mock("@/lib/db", () => ({
  getDb: () => mockDb,
}));

function makeSpotAsset(overrides: Partial<SpotAsset> = {}): SpotAsset {
  return {
    kind: "spot",
    canonicalId: "spot:solana:So11111111111111111111111111111111111111112",
    network: "solana",
    address: "So11111111111111111111111111111111111111112",
    addressNormalized: "So11111111111111111111111111111111111111112",
    name: "Test Token",
    symbol: "TEST",
    decimals: 9,
    metadata: { logoUrl: null, verified: false },
    primaryPoolAddress: "Pool111111111111111111111111111111111111111",
    dexId: "raydium_cpmm",
    origin: "hafnir_instant_pool",
    priceUsd: 0.01,
    marketCapUsd: 10_000,
    liquidityUsd: 5_000,
    liquidityType: "amm_pool",
    volume24hUsd: 1_000,
    change24hPct: 5,
    graduated: false,
    bondingCurve: null,
    verificationSummary: {
      verificationStatus: "verified",
      tradabilityStatus: "tradable",
      riskStatus: "low",
    },
    provider: "raydium_cpmm",
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe("Phase 1: First-Party Launchpad & Unified Market Lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("separates instant-pool execution eligibility from bonding-curve graduation", () => {
    const verifiedInstant = makeSpotAsset({
      origin: "hafnir_instant_pool",
      dexId: "raydium_cpmm",
      graduated: false,
      verificationSummary: {
        verificationStatus: "verified",
        tradabilityStatus: "tradable",
        riskStatus: "low",
      },
    });
    expect(isConfirmedGraduatedSpotAsset(verifiedInstant)).toBe(false);
    expect(isExecutionEligibleSpotAsset(verifiedInstant)).toBe(true);

    const unverifiedInstant = makeSpotAsset({
      origin: "hafnir_instant_pool",
      dexId: "raydium_cpmm",
      graduated: false,
      verificationSummary: {
        verificationStatus: "discovered",
        tradabilityStatus: "unverified",
        riskStatus: "unassessed",
      },
    });
    expect(isExecutionEligibleSpotAsset(unverifiedInstant)).toBe(false);

    const bondingLaunch = makeSpotAsset({
      origin: "hafnir_bonding",
      dexId: "meteora_dbc",
      graduated: false,
      verificationSummary: {
        verificationStatus: "verified",
        tradabilityStatus: "tradable",
        riskStatus: "low",
      },
    });
    expect(isConfirmedGraduatedSpotAsset(bondingLaunch)).toBe(false);
    expect(isExecutionEligibleSpotAsset(bondingLaunch)).toBe(true);

    const bondingLaunchNoPool = makeSpotAsset({
      origin: "hafnir_bonding",
      dexId: "meteora_dbc",
      primaryPoolAddress: null,
      graduated: false,
      bondingCurve: null,
    });
    expect(isExecutionEligibleSpotAsset(bondingLaunchNoPool)).toBe(false);

    const externalGraduated = makeSpotAsset({
      origin: "pumpfun",
      dexId: "pumpswap",
      graduated: true,
      verificationSummary: {
        verificationStatus: "verified",
        tradabilityStatus: "tradable",
        riskStatus: "low",
      },
    });
    expect(isConfirmedGraduatedSpotAsset(externalGraduated)).toBe(true);
    expect(isExecutionEligibleSpotAsset(externalGraduated)).toBe(true);
  });

  it("classifies genuinely graduated HAFNIR bonding launches as Graduated while preventing instant-pool assets from graduating via pool existence alone", () => {
    const graduatedHafnirBonding = makeSpotAsset({
      canonicalId: "spot:solana:HafnirGradBond1",
      address: "HafnirGradBond1",
      origin: "hafnir_bonding",
      dexId: "meteora-damm",
      primaryPoolAddress: "DammPool1111111111111111111111111111111111",
      graduated: true,
      verificationSummary: {
        verificationStatus: "verified",
        tradabilityStatus: "tradable",
        riskStatus: "low",
      },
    });
    expect(isConfirmedGraduatedSpotAsset(graduatedHafnirBonding)).toBe(true);
    expect(isExecutionEligibleSpotAsset(graduatedHafnirBonding)).toBe(true);
    expect(classifyTrenchesLifecycleStage(graduatedHafnirBonding)).toBe(
      "graduated",
    );

    // Defensive: even if `graduated` is omitted/undefined and a listed AMM pool exists,
    // hafnir_instant_pool must NEVER be classified as graduated.
    const instantPoolWithoutGradFlag = makeSpotAsset({
      canonicalId: "spot:solana:HafnirInstNoFlag1",
      address: "HafnirInstNoFlag1",
      origin: "hafnir_instant_pool",
      dexId: "raydium_cpmm",
      primaryPoolAddress: "RayPool11111111111111111111111111111111111",
      graduated: undefined,
    });
    expect(isConfirmedGraduatedSpotAsset(instantPoolWithoutGradFlag)).toBe(
      false,
    );
    expect(classifyTrenchesLifecycleStage(instantPoolWithoutGradFlag)).toBe(
      "new",
    );
  });

  it("enforces verifySolanaGraduationEligibility for instant-pool vs bonding-curve vs graduated", async () => {
    const { verifySolanaGraduationEligibility } = await import(
      "@/lib/services/trading/jupiter-execution"
    );

    mockDb.query.marketAsset.findFirst.mockResolvedValueOnce({
      origin: "hafnir_instant_pool",
      graduated: false,
      isActive: true,
      verificationStatus: "verified",
      tradabilityStatus: "tradable",
      primaryPoolAddress: "Pool111",
    });
    expect(await verifySolanaGraduationEligibility("Mint111")).toEqual({
      ok: true,
    });

    mockDb.query.marketAsset.findFirst.mockResolvedValueOnce({
      origin: "hafnir_instant_pool",
      graduated: false,
      isActive: true,
      verificationStatus: "discovered",
      tradabilityStatus: "unverified",
      primaryPoolAddress: "Pool111",
    });
    const unverifiedRes = await verifySolanaGraduationEligibility("Mint111");
    expect(unverifiedRes.ok).toBe(false);

    mockDb.query.marketAsset.findFirst.mockResolvedValueOnce({
      origin: "hafnir_bonding",
      graduated: false,
      isActive: true,
      verificationStatus: "verified",
      tradabilityStatus: "unverified",
      primaryPoolAddress: "Curve111",
    });
    const bondingRes = await verifySolanaGraduationEligibility("Mint222");
    expect(bondingRes.ok).toBe(false);
  });

  it("matches HafnirFixedSupplyERC20 runtime bytecode with immutable slots masked and rejects tampered bytecode", () => {
    const bytes = Buffer.from(FIXED_SUPPLY_ERC20_RUNTIME_BYTECODE, "hex");
    // Simulate constructor writing non-zero decimals & totalSupply into immutable slots 222 and 294
    bytes[222] = 0x12;
    bytes[253] = 0x34;
    bytes[294] = 0x12;
    const withImmutables = `0x${bytes.toString("hex")}`;
    expect(matchesFixedSupplyErc20RuntimeBytecode(withImmutables)).toBe(true);

    // Tamper with a non-immutable opcode byte
    const tampered = Buffer.from(bytes);
    tampered[10] ^= 0xff;
    expect(
      matchesFixedSupplyErc20RuntimeBytecode(`0x${tampered.toString("hex")}`),
    ).toBe(false);

    // Wrong length must fail
    expect(matchesFixedSupplyErc20RuntimeBytecode("0x6080604052")).toBe(false);
  });

  it("classifies desktop and mobile Trenches identically and preserves bondingCurve progressPct on merge", () => {
    const hafnirInstant = makeSpotAsset({
      canonicalId: "spot:solana:HafnirInstant1",
      address: "HafnirInstant1",
      origin: "hafnir_instant_pool",
      dexId: "raydium_cpmm",
      graduated: false,
    });
    const hafnirBonding = makeSpotAsset({
      canonicalId: "spot:solana:HafnirBonding1",
      address: "HafnirBonding1",
      origin: "hafnir_bonding",
      dexId: "meteora_dbc",
      graduated: false,
    });
    const externalBondingCatalog = makeSpotAsset({
      canonicalId: "spot:solana:PumpExt111111111111111111111111111111111111",
      address: "PumpExt111111111111111111111111111111111111",
      origin: "pumpfun",
      dexId: "pumpfun",
      graduated: false,
      bondingCurve: {
        program: "pump-fun",
        progressPct: 64.5,
        virtualSolReserves: "30",
        virtualTokenReserves: "1000",
        realSolReserves: "10",
        realTokenReserves: "500",
        graduated: false,
        pumpSwapPoolAddress: null,
        updatedAt: 1_700_000_000_000,
      },
    });
    // Live discover payload omits bondingCurve & origin
    const externalBondingDiscover = makeSpotAsset({
      canonicalId: "spot:solana:PumpExt111111111111111111111111111111111111",
      address: "PumpExt111111111111111111111111111111111111",
      origin: undefined,
      dexId: "pumpfun",
      graduated: false,
      bondingCurve: null,
    });
    const externalGraduated = makeSpotAsset({
      canonicalId: "spot:solana:PumpGrad1",
      address: "PumpGrad1",
      origin: "pumpfun",
      dexId: "pumpswap",
      graduated: true,
    });

    expect(classifyTrenchesLifecycleStage(hafnirInstant)).toBe("new");
    expect(classifyTrenchesLifecycleStage(hafnirBonding)).toBe("new");
    expect(classifyTrenchesLifecycleStage(externalBondingCatalog)).toBe(
      "bonding",
    );
    expect(classifyTrenchesLifecycleStage(externalGraduated)).toBe("graduated");

    expect(getMobileTrenchesCategory(hafnirInstant)).toBe("new");
    expect(getMobileTrenchesCategory(hafnirBonding)).toBe("new");
    expect(getMobileTrenchesCategory(externalBondingCatalog)).toBe("bonding");
    expect(getMobileTrenchesCategory(externalGraduated)).toBe("graduated");

    const desktop = partitionTrenchesStageBuckets({
      catalogNewAssets: [hafnirInstant, hafnirBonding, externalBondingCatalog],
      discoverAssets: [externalBondingDiscover, externalGraduated],
    });
    const mobile = partitionMobileTrenchesBuckets({
      catalogNewAssets: [hafnirInstant, hafnirBonding, externalBondingCatalog],
      discoverAssets: [externalBondingDiscover, externalGraduated],
    });

    expect(desktop.new.map((a) => a.canonicalId)).toEqual(
      mobile.new.map((a) => a.canonicalId),
    );
    expect(desktop.bonding.map((a) => a.canonicalId)).toEqual(
      mobile.bonding.map((a) => a.canonicalId),
    );
    expect(desktop.graduated.map((a) => a.canonicalId)).toEqual(
      mobile.graduated.map((a) => a.canonicalId),
    );
    expect(desktop.bonding[0]?.bondingCurve?.progressPct).toBe(64.5);
  });

  it("removes duplicate Trenches sync query and isolates Launchpad to firstPartyOnly", () => {
    const trenchesSrc = fs.readFileSync(
      path.join(
        process.cwd(),
        "src/features/markets/components/TrenchesSection.tsx",
      ),
      "utf8",
    );
    const syncMatches = trenchesSrc.match(/assets-trenches-solana-sync/g) ?? [];
    expect(syncMatches).toHaveLength(1);

    const launchpadSrc = fs.readFileSync(
      path.join(
        process.cwd(),
        "src/features/launchpad/components/SolanaLaunchpadClient.tsx",
      ),
      "utf8",
    );
    expect(launchpadSrc).toContain("/api/launchpad/discover");
    expect(launchpadSrc).not.toContain("/api/markets/discover");
  });
});
