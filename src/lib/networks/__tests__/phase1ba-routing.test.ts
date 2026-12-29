import { afterEach, describe, expect, it, vi } from "vitest";
import {
  resolveBrowserRpcUrl,
  requireBrowserRpcUrl,
} from "@/lib/networks/browser-rpc";
import {
  requireServerRpcUrl,
  resolveServerFallbackRpcUrl,
  resolveServerRpcEndpoints,
  resolveServerRpcUrl,
} from "@/lib/networks/rpc";
import {
  fetchEvmNativeBalance,
  fetchSolanaNativeBalance,
  getUserPortfolioSnapshot,
} from "@/lib/services/portfolio";
import { GET as getHealth } from "@/app/api/markets/health/route";
import { getDb } from "@/lib/db";

vi.mock("@/lib/db", () => ({
  getDb: vi.fn(),
}));

const SAMPLE_EVM_WALLET = "0x3333333333333333333333333333333333333333";
const SAMPLE_SOL_WALLET = "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("Phase 1B-A — Centralized RPC Resolution & Boundaries", () => {
  it("resolves server RPC endpoints and optional fallbacks without cross-chain leakage", () => {
    vi.stubEnv("ROBINHOOD_RPC_URL", "https://rh-primary.example.com");
    vi.stubEnv("ROBINHOOD_RPC_FALLBACK_URL", "https://rh-fallback.example.com");

    expect(resolveServerRpcUrl("robinhood")).toBe("https://rh-primary.example.com");
    expect(resolveServerFallbackRpcUrl("robinhood")).toBe(
      "https://rh-fallback.example.com",
    );
    expect(resolveServerRpcEndpoints("robinhood")).toEqual([
      "https://rh-primary.example.com",
      "https://rh-fallback.example.com",
    ]);

    // Unconfigured Robinhood Testnet returns null / throws clearly instead of Mainnet RPC.
    vi.stubEnv("ROBINHOOD_TESTNET_RPC_URL", "");
    expect(resolveServerRpcUrl("robinhood-testnet")).toBeNull();
    expect(() => requireServerRpcUrl("robinhood-testnet")).toThrow(
      /ROBINHOOD_TESTNET_RPC_URL/,
    );
    expect(resolveServerRpcUrl("unknown-chain")).toBeNull();
    expect(() => requireServerRpcUrl("unknown-chain")).toThrow(
      /Unsupported or missing network identifier/,
    );
  });

  it("keeps browser RPC resolution strictly on NEXT_PUBLIC_* env vars", () => {
    vi.stubEnv("SOLANA_RPC_URL", "https://private-server-secret.example.com");
    vi.stubEnv("NEXT_PUBLIC_SOLANA_RPC_URL", "");
    expect(resolveBrowserRpcUrl("solana")).toBe(
      "https://api.mainnet-beta.solana.com",
    );
    expect(resolveBrowserRpcUrl("solana")).not.toContain("private-server-secret");

    vi.stubEnv("ROBINHOOD_TESTNET_RPC_URL", "https://server-only-testnet.example.com");
    vi.stubEnv("NEXT_PUBLIC_ROBINHOOD_TESTNET_RPC_URL", "");
    expect(resolveBrowserRpcUrl("robinhood-testnet")).toBeNull();
    expect(() => requireBrowserRpcUrl("robinhood-testnet")).toThrow(
      /NEXT_PUBLIC_ROBINHOOD_TESTNET_RPC_URL/,
    );
  });

  it("includes public mainnet secondary fallback only when SOLANA_RPC_URL is unset", () => {
    vi.stubEnv("SOLANA_RPC_URL", "");
    const endpoints = resolveServerRpcEndpoints("solana");
    expect(endpoints[0]).toBe("https://solana-rpc.publicnode.com");
    expect(endpoints).toContain("https://api.mainnet-beta.solana.com");

    vi.stubEnv("SOLANA_RPC_URL", "https://custom-sol.example.com");
    expect(resolveServerRpcEndpoints("solana")).toEqual([
      "https://custom-sol.example.com",
    ]);
  });
});

describe("Phase 1B-A — Fail-Closed Portfolio Chain Safety", () => {
  it("rejects missing and unknown EVM chain IDs instead of falling back to Ethereum Mainnet", async () => {
    for (const badChainId of [undefined, null, "", "46630", "999999", "robinhood"]) {
      const res = await fetchEvmNativeBalance(
        SAMPLE_EVM_WALLET,
        badChainId as string,
      );
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toMatch(/Unsupported or missing EVM chain ID/i);
      }
    }
  });

  it("rejects unsupported Solana network identifiers", async () => {
    const res = await fetchSolanaNativeBalance(
      SAMPLE_SOL_WALLET,
      "robinhood" as "solana",
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toMatch(/Unsupported Solana network/i);
    }
  });

  it("isolates unsupported EVM, Robinhood Testnet, and Solana Devnet wallets in portfolio snapshot without Mainnet pricing", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://test:test@127.0.0.1:5432/test");
    vi.stubEnv("SOLANA_DEVNET_RPC_URL", "https://devnet-mock.example.com");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({ result: { value: 2_000_000_000 } }),
    } as Response);

    vi.mocked(getDb).mockReturnValue({
      query: {
        walletIdentity: {
          findMany: vi.fn(async () => [
            {
              id: "w_evm_testnet",
              chainFamily: "evm",
              chainId: "46630",
              walletProvider: "metamask",
              address: SAMPLE_EVM_WALLET,
            },
            {
              id: "w_evm_missing",
              chainFamily: "evm",
              chainId: "",
              walletProvider: "metamask",
              address: SAMPLE_EVM_WALLET,
            },
            {
              id: "w_sol_devnet",
              chainFamily: "solana",
              chainId: "solana:devnet",
              walletProvider: "phantom",
              address: SAMPLE_SOL_WALLET,
            },
          ]),
        },
      },
    } as never);

    try {
      const snap = await getUserPortfolioSnapshot("usr_1", {
        status: "live",
        providerName: "CoinGecko",
        unavailableReason: null,
        fetchedAt: Date.now(),
        nativePricesUsd: { SOL: 150, ETH: 3000, POL: 0.5 },
        assets: [],
      } as never);

      const rhTest = snap.wallets.find((w) => w.walletId === "w_evm_testnet");
      expect(rhTest?.rpcStatus).toBe("unavailable");
      expect(rhTest?.balanceNumeric).toBeNull();
      expect(rhTest?.usdValue).toBeNull();
      expect(rhTest?.chainName).toContain("46630");
      expect(rhTest?.chainName).not.toContain("Ethereum");

      const evmMissing = snap.wallets.find((w) => w.walletId === "w_evm_missing");
      expect(evmMissing?.rpcStatus).toBe("unavailable");
      expect(evmMissing?.usdValue).toBeNull();
      expect(evmMissing?.chainName).not.toContain("Ethereum");

      const solDev = snap.wallets.find((w) => w.walletId === "w_sol_devnet");
      expect(solDev?.chainName).toBe("Solana Devnet");
      expect(solDev?.balanceNumeric).toBe(2);
      // Devnet SOL must never be assigned Mainnet USD value.
      expect(solDev?.usdValue).toBeNull();
      expect(solDev?.priceStatus).toBe("unavailable");
      // Devnet wallet must not trigger SPL token fetch against Mainnet market_asset.
      expect(snap.tokenHoldings).toEqual([]);
      expect(snap.totalUsdValue).toBeNull();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe("Phase 1B-A — Non-Secret Network Environment Diagnostics", () => {
  it("reports per-network config health in /api/markets/health without leaking URLs or secrets", async () => {
    const secretSentinel = "super-secret-rpc-key-xyz987";
    vi.stubEnv("SOLANA_TRADING_ENABLED", "true");
    vi.stubEnv("SOLANA_RPC_URL", secretSentinel);
    vi.stubEnv("ROBINHOOD_TRADING_ENABLED", "false");
    vi.stubEnv("ROBINHOOD_TESTNET_TRADING_ENABLED", "false");

    const res = await getHealth();
    const json = (await res.json()) as {
      networkConfig: {
        ok: boolean;
        networks: Record<string, { enabled: boolean; ok: boolean; issueCount: number }>;
      };
    };

    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(json.networkConfig.ok).toBe(false);
    expect(json.networkConfig.networks.solana.enabled).toBe(true);
    expect(json.networkConfig.networks.solana.ok).toBe(false);
    expect(json.networkConfig.networks.solana.issueCount).toBeGreaterThanOrEqual(1);
    expect(json.networkConfig.networks["robinhood-testnet"].ok).toBe(true);
    expect(JSON.stringify(json)).not.toContain(secretSentinel);
  });
});
