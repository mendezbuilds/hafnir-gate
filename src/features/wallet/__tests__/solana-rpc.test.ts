import { afterEach, describe, expect, it } from "vitest";
import { NETWORK_REGISTRY } from "@/lib/networks/registry";
import { getSolanaBrowserRpcUrl } from "../lib/solana-rpc";

describe("getSolanaBrowserRpcUrl", () => {
  const originalMainnet = process.env.NEXT_PUBLIC_SOLANA_RPC_URL;
  const originalDevnet = process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL;
  const originalServer = process.env.SOLANA_RPC_URL;

  afterEach(() => {
    if (originalMainnet === undefined) {
      delete process.env.NEXT_PUBLIC_SOLANA_RPC_URL;
    } else {
      process.env.NEXT_PUBLIC_SOLANA_RPC_URL = originalMainnet;
    }

    if (originalDevnet === undefined) {
      delete process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL;
    } else {
      process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL = originalDevnet;
    }

    if (originalServer === undefined) {
      delete process.env.SOLANA_RPC_URL;
    } else {
      process.env.SOLANA_RPC_URL = originalServer;
    }
  });

  it("falls back to public Mainnet and Devnet endpoints when unset", () => {
    delete process.env.NEXT_PUBLIC_SOLANA_RPC_URL;
    delete process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL;

    expect(getSolanaBrowserRpcUrl("mainnet-beta")).toBe(
      NETWORK_REGISTRY.solana.defaultRpcUrl,
    );
    expect(getSolanaBrowserRpcUrl("devnet")).toBe(
      NETWORK_REGISTRY["solana-devnet"].defaultRpcUrl,
    );
  });

  it("uses NEXT_PUBLIC_SOLANA_RPC_URL for Mainnet and NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL for Devnet independently", () => {
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL = "https://mainnet.example-rpc.test";
    process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL =
      "https://devnet.example-rpc.test";

    expect(getSolanaBrowserRpcUrl("mainnet-beta")).toBe(
      "https://mainnet.example-rpc.test",
    );
    expect(getSolanaBrowserRpcUrl("devnet")).toBe(
      "https://devnet.example-rpc.test",
    );
  });

  it("never reads private server SOLANA_RPC_URL", () => {
    delete process.env.NEXT_PUBLIC_SOLANA_RPC_URL;
    delete process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL;
    process.env.SOLANA_RPC_URL = "https://secret-server-key.example.test";

    expect(getSolanaBrowserRpcUrl("mainnet-beta")).toBe(
      NETWORK_REGISTRY.solana.defaultRpcUrl,
    );
    expect(getSolanaBrowserRpcUrl("devnet")).toBe(
      NETWORK_REGISTRY["solana-devnet"].defaultRpcUrl,
    );
  });
});
