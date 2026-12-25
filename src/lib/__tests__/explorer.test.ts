import { describe, expect, it } from "vitest";
import {
  getExplorerAddressUrl,
  getExplorerTokenUrl,
  getExplorerTxUrl,
  getSolscanAccountUrl,
  getSolscanTokenUrl,
  getSolscanTxUrl,
  resolveSolanaCluster,
} from "../explorer";

const DEVNET_LAUNCH_SIG =
  "57e1yjraL3fY6tUXqrRsvCeXfaY1Qdm46XakoeswNeo3WjSn29Ria7cuo1iVZoLBRGLbSGFWif1Y7DQ1fjhr4QHY";
const SAMPLE_MINT = "So11111111111111111111111111111111111111112";
const SAMPLE_WALLET = "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ";

describe("Solscan explorer URL builder", () => {
  it("resolves cluster safely without leaking devnet to mainnet", () => {
    expect(resolveSolanaCluster("solana")).toBe("mainnet-beta");
    expect(resolveSolanaCluster("mainnet-beta")).toBe("mainnet-beta");
    expect(resolveSolanaCluster(undefined)).toBe("mainnet-beta");
    expect(resolveSolanaCluster("solana-devnet")).toBe("devnet");
    expect(resolveSolanaCluster("devnet")).toBe("devnet");
  });

  it("builds Mainnet Solscan URLs without ?cluster=devnet", () => {
    expect(getSolscanTxUrl(DEVNET_LAUNCH_SIG, "solana")).toBe(
      `https://solscan.io/tx/${DEVNET_LAUNCH_SIG}`,
    );
    expect(getSolscanTokenUrl(SAMPLE_MINT, "solana")).toBe(
      `https://solscan.io/token/${SAMPLE_MINT}`,
    );
    expect(getSolscanAccountUrl(SAMPLE_WALLET, "solana")).toBe(
      `https://solscan.io/account/${SAMPLE_WALLET}`,
    );
  });

  it("builds Devnet Solscan URLs with ?cluster=devnet", () => {
    expect(getSolscanTxUrl(DEVNET_LAUNCH_SIG, "solana-devnet")).toBe(
      `https://solscan.io/tx/${DEVNET_LAUNCH_SIG}?cluster=devnet`,
    );
    expect(getSolscanTokenUrl(SAMPLE_MINT, "solana-devnet")).toBe(
      `https://solscan.io/token/${SAMPLE_MINT}?cluster=devnet`,
    );
    expect(getSolscanAccountUrl(SAMPLE_WALLET, "solana-devnet")).toBe(
      `https://solscan.io/account/${SAMPLE_WALLET}?cluster=devnet`,
    );
  });

  it("routes network-aware explorer helpers between Solscan and Robinhood Blockscout", () => {
    expect(getExplorerTxUrl("solana-devnet", DEVNET_LAUNCH_SIG)).toBe(
      `https://solscan.io/tx/${DEVNET_LAUNCH_SIG}?cluster=devnet`,
    );
    expect(getExplorerTxUrl("solana", DEVNET_LAUNCH_SIG)).toBe(
      `https://solscan.io/tx/${DEVNET_LAUNCH_SIG}`,
    );
    expect(getExplorerTxUrl("robinhood", "0xabc")).toBe(
      "https://robinhoodchain.blockscout.com/tx/0xabc",
    );
    expect(getExplorerTokenUrl("solana", SAMPLE_MINT)).toBe(
      `https://solscan.io/token/${SAMPLE_MINT}`,
    );
    expect(getExplorerAddressUrl("solana-devnet", SAMPLE_WALLET)).toBe(
      `https://solscan.io/account/${SAMPLE_WALLET}?cluster=devnet`,
    );
    expect(getExplorerAddressUrl("robinhood", "0x123")).toBe(
      "https://robinhoodchain.blockscout.com/address/0x123",
    );
  });
});
