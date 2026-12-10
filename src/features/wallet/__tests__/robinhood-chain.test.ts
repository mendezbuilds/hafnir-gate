import { describe, expect, it, vi } from "vitest";
import { ROBINHOOD_CHAIN_ID, robinhoodChain } from "@/lib/market-engine/providers/robinhood-rpc";
import { isSupportedChain, SUPPORTED_EVM_CHAINS } from "@/lib/wallet/chains";
import { wagmiConfig } from "../config/wagmi";
import {
  classifyEvmChainSwitchError,
  requestEvmChainSwitch,
} from "../lib/switch-evm-chain";

describe("Phase D2.1: Robinhood Chain (4663) & Wallet Readiness", () => {
  it("registers Robinhood Chain (4663) in wagmiConfig while preserving existing EVM chains", () => {
    const chainIds = wagmiConfig.chains.map((c) => c.id);
    expect(chainIds).toEqual(
      expect.arrayContaining([1, 42161, 8453, 10, 137, ROBINHOOD_CHAIN_ID]),
    );

    const rh = wagmiConfig.chains.find((c) => c.id === ROBINHOOD_CHAIN_ID);
    expect(rh?.name).toBe("Robinhood Chain");
    expect(rh?.blockExplorers?.default.url).toBe(
      robinhoodChain.blockExplorers.default.url,
    );
  });

  it("registers Chain ID 4663 in SUPPORTED_EVM_CHAINS and isSupportedChain", () => {
    expect(isSupportedChain("evm", "4663")).toBe(true);
    expect(isSupportedChain("solana", "solana:mainnet")).toBe(true);

    const entry = SUPPORTED_EVM_CHAINS.find((c) => c.chainId === "4663");
    expect(entry).toEqual({
      family: "evm",
      chainId: "4663",
      numericChainId: 4663,
      name: "Robinhood Chain",
    });
  });

  it("handles explicit EVM chain switching success, rejection, unsupported wallet, and network errors", async () => {
    const okSwitch = vi.fn(async () => ({ id: 4663 }));
    const okRes = await requestEvmChainSwitch(okSwitch, 4663, "Robinhood Chain");
    expect(okRes).toEqual({ ok: true, error: null });
    expect(okSwitch).toHaveBeenCalledWith({ chainId: 4663 });

    // Rejected by user (4001)
    const rejectedSwitch = vi.fn(async () => {
      throw { code: 4001, message: "User rejected the request" };
    });
    const rejRes = await requestEvmChainSwitch(rejectedSwitch, 4663);
    expect(rejRes.ok).toBe(false);
    expect(rejRes.error).toContain("rejected");

    // Unsupported chain / wallet (4902)
    const unsupportedSwitch = vi.fn(async () => {
      throw { code: 4902, message: "Unrecognized chain ID" };
    });
    const unsupRes = await requestEvmChainSwitch(unsupportedSwitch, 4663);
    expect(unsupRes.ok).toBe(false);
    expect(unsupRes.error).toContain("does not support");

    // Undefined switchChainAsync
    const noFnRes = await requestEvmChainSwitch(undefined, 4663);
    expect(noFnRes.ok).toBe(false);
    expect(noFnRes.error).toContain("does not support");

    // Network error
    const netMsg = classifyEvmChainSwitchError(
      new Error("RPC request timeout"),
      "Robinhood Chain",
    );
    expect(netMsg).toContain("Network error");
  });
});
