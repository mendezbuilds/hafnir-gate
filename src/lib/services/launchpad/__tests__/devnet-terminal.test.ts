// @vitest-environment node
import { PublicKey, Transaction } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";
import { getTokenProfilePath } from "@/features/launchpad/components/LaunchOutcomeNotification";
import type { NativeLaunchRecord } from "@/lib/services/launchpad/types";
import {
  buildDevnetDbcSwapTransaction,
  getDevnetDbcPoolSnapshot,
  getSolanaDevnetRpcUrl,
  quoteDevnetDbcSwap,
} from "../devnet-dbc-terminal";
import { METEORA_DBC_PROGRAM_ID } from "../solana-instructions";

const CILA_MINT = "3hqLW9kGepaWLxaYw3BaF38TDFKdxG1kfYqeygweuwvi";
const CILA_POOL = "9nD9SrQtAio1HsiBRJDSKjR7AYpuBB1VGYG5k6ghVdMY";
const TEST_PAYER = "4vgpEEhZPcKh8awXQumgbLnpEKLgXvcgbhdZ6otdx2Kx";

describe("Network-Aware Devnet Token Terminal", () => {
  it("uses Devnet RPC URL independently of Mainnet SOLANA_RPC_URL", () => {
    const origMainnet = process.env.SOLANA_RPC_URL;
    const origDevnet = process.env.SOLANA_DEVNET_RPC_URL;
    try {
      process.env.SOLANA_RPC_URL = "https://mainnet.helius-rpc.com/?api-key=secret";
      delete process.env.SOLANA_DEVNET_RPC_URL;
      expect(getSolanaDevnetRpcUrl()).toBe("https://api.devnet.solana.com");

      process.env.SOLANA_DEVNET_RPC_URL = "https://custom-devnet.example.com";
      expect(getSolanaDevnetRpcUrl()).toBe("https://custom-devnet.example.com");
    } finally {
      process.env.SOLANA_RPC_URL = origMainnet;
      if (origDevnet === undefined) delete process.env.SOLANA_DEVNET_RPC_URL;
      else process.env.SOLANA_DEVNET_RPC_URL = origDevnet;
    }
  });

  it("generates Devnet token profile path without falling back to Mainnet", () => {
    const devnetLaunch = {
      network: "solana-devnet",
      tokenMintAddress: CILA_MINT,
    } as unknown as NativeLaunchRecord;
    expect(getTokenProfilePath(devnetLaunch)).toBe(
      `/launchpad/tokens/solana-devnet/${CILA_MINT}`,
    );

    const mainnetLaunch = {
      network: "solana",
      tokenMintAddress: CILA_MINT,
    } as unknown as NativeLaunchRecord;
    expect(getTokenProfilePath(mainnetLaunch)).toBe(
      `/launchpad/tokens/solana/${CILA_MINT}`,
    );
  });

  it("rejects zero or non-integer swap amounts before touching RPC", async () => {
    await expect(
      quoteDevnetDbcSwap({
        mintAddress: CILA_MINT,
        poolAddress: CILA_POOL,
        direction: "buy",
        amountInRaw: "0",
        slippageBps: 100,
      }),
    ).rejects.toThrow("positive integer");

    await expect(
      quoteDevnetDbcSwap({
        mintAddress: CILA_MINT,
        poolAddress: CILA_POOL,
        direction: "sell",
        amountInRaw: "1.5",
        slippageBps: 100,
      }),
    ).rejects.toThrow("positive integer");
  });

  it("reads live CILA Devnet pool snapshot and constructs non-custodial Buy & Sell transactions", async () => {
    const snapshot = await getDevnetDbcPoolSnapshot({
      mintAddress: CILA_MINT,
      poolAddress: CILA_POOL,
      bypassCache: true,
    });

    expect(snapshot).not.toBeNull();
    expect(snapshot?.network).toBe("solana-devnet");
    expect(snapshot?.poolAddress).toBe(CILA_POOL);
    expect(snapshot?.decimals).toBe(9);
    expect(snapshot?.totalSupplyRaw).toBe("1000000000000000000");
    expect(snapshot?.mintAuthorityStatus).toBe("revoked");
    expect(snapshot?.freezeAuthorityStatus).toBe("revoked");
    expect(snapshot?.migrationQuoteThresholdSol).toBe(85);

    const buyBuilt = await buildDevnetDbcSwapTransaction({
      payerAddress: TEST_PAYER,
      poolAddress: CILA_POOL,
      baseMintAddress: CILA_MINT,
      direction: "buy",
      amountInRaw: "100000000", // 0.1 SOL
      slippageBps: 100,
    });

    expect(BigInt(buyBuilt.quote.outputAmountRaw) > BigInt(0)).toBe(true);
    expect(BigInt(buyBuilt.quote.minimumAmountOutRaw) > BigInt(0)).toBe(true);
    const buyTx = Transaction.from(
      Buffer.from(buyBuilt.transactionBase64, "base64"),
    );
    expect(buyTx.feePayer?.toBase58()).toBe(TEST_PAYER);
    // WSOL ATA + Base ATA + SOL transfer + SyncNative + DBC Swap + Close WSOL
    expect(buyTx.instructions.length).toBe(6);
    expect(
      buyTx.instructions.some((ix) =>
        ix.programId.equals(METEORA_DBC_PROGRAM_ID),
      ),
    ).toBe(true);

    if (snapshot && snapshot.quoteReserveSol > 0) {
      const sellBuilt = await buildDevnetDbcSwapTransaction({
        payerAddress: TEST_PAYER,
        poolAddress: CILA_POOL,
        baseMintAddress: CILA_MINT,
        direction: "sell",
        amountInRaw: "1000000000000", // 1,000 CILA
        slippageBps: 100,
      });

      expect(sellBuilt.quote.direction).toBe("sell");
      const sellTx = Transaction.from(
        Buffer.from(sellBuilt.transactionBase64, "base64"),
      );
      // WSOL ATA + Base ATA + DBC Swap + Close WSOL (no SOL transfer/SyncNative on sell)
      expect(sellTx.instructions.length).toBe(4);
      expect(
        sellTx.instructions.some((ix) =>
          ix.programId.equals(METEORA_DBC_PROGRAM_ID),
        ),
      ).toBe(true);
    } else {
      await expect(
        buildDevnetDbcSwapTransaction({
          payerAddress: TEST_PAYER,
          poolAddress: CILA_POOL,
          baseMintAddress: CILA_MINT,
          direction: "sell",
          amountInRaw: "1000000000000",
          slippageBps: 100,
        }),
      ).rejects.toThrow("Liquidity in bonding curve is insufficient");
    }
  }, 20_000);
});
