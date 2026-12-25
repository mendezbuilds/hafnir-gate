import { type Blockhash, VersionedTransaction } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import {
  checkDevnetSwapBalance,
  decodePreparedSwapTransaction,
  DEVNET_ATA_RENT_BUFFER_LAMPORTS,
  DEVNET_TX_FEE_BUFFER_LAMPORTS,
  formatBaseUnits,
} from "../components/DevnetDbcSwapPanel";
import { formatUsdCompact, formatUsdPrice } from "@/lib/format-metrics";

describe("Devnet Swap Transaction Deserialization & Error Handling", () => {
  it("deserializes a valid prepared swap transaction into a VersionedTransaction with synchronous serialize()", async () => {
    // Build a minimal valid serialized transaction via @solana/web3.js
    const { Transaction, SystemProgram, PublicKey } = await import(
      "@solana/web3.js"
    );
    const pk = new PublicKey("3qssW5ztUsks9Po21CSgyAGr5bo7Afp5pdWvC9jXD3EF");
    const legacyTx = new Transaction().add(
      SystemProgram.transfer({ fromPubkey: pk, toPubkey: pk, lamports: 1000 }),
    );
    legacyTx.feePayer = pk;
    legacyTx.recentBlockhash = "11111111111111111111111111111111" as Blockhash;
    const rawBytes = await legacyTx.serialize({
      requireAllSignatures: false,
      verifySignatures: false,
    });
    const base64 = Buffer.from(rawBytes).toString("base64");

    const decoded = decodePreparedSwapTransaction(base64);
    expect(decoded).toBeInstanceOf(VersionedTransaction);
    // Wallet adapters require synchronous serialize() returning a non-empty Uint8Array
    const syncSerialized = decoded.serialize();
    expect(syncSerialized).toBeInstanceOf(Uint8Array);
    expect(syncSerialized.length).toBe(rawBytes.length);
  });

  it("rejects empty or truncated payloads with a clear user-friendly error instead of 'Reached end of buffer unexpectedly'", () => {
    expect(() => decodePreparedSwapTransaction("")).toThrow(
      "Prepared transaction payload is empty",
    );
    expect(() =>
      decodePreparedSwapTransaction(Buffer.from([1, 2, 3]).toString("base64")),
    ).toThrow("Prepared transaction payload is incomplete");
    expect(() =>
      decodePreparedSwapTransaction(
        Buffer.from(new Uint8Array(48).fill(255)).toString("base64"),
      ),
    ).toThrow("Prepared transaction payload is invalid or truncated");
  });
});

describe("Financial Metric Formatting (USD-only, No Scientific Notation)", () => {
  it("formats very small nonzero prices without scientific notation and never rounds to $0.00", () => {
    expect(formatUsdPrice(0.000001597)).toBe("$0.000001597");
    expect(formatUsdPrice(2.656e-8)).toBe("$0.00000002656");
    expect(formatUsdPrice(0.000412)).toBe("$0.000412");
  });

  it("formats zero as $0.00 and unavailable as Unavailable", () => {
    expect(formatUsdPrice(0)).toBe("$0.00");
    expect(formatUsdCompact(0)).toBe("$0.00");
    expect(formatUsdPrice(null)).toBe("Unavailable");
    expect(formatUsdCompact(null)).toBe("Unavailable");
    expect(formatUsdCompact(undefined)).toBe("Unavailable");
    expect(formatUsdCompact(Number.NaN)).toBe("Unavailable");
  });

  it("formats market cap and liquidity with compact K/M/B suffixes", () => {
    expect(formatUsdCompact(1600)).toBe("$1.60K");
    expect(formatUsdCompact(2_450_000)).toBe("$2.45M");
    expect(formatUsdCompact(1_200_000_000)).toBe("$1.20B");
  });
});

describe("Quote Output & Minimum Received Formatting", () => {
  it("formats token amounts with thousands separators and sensible precision", () => {
    expect(formatBaseUnits("4542491858400000", 9, 4)).toBe("4,542,491.8584");
    expect(formatBaseUnits("4497066939800000", 9, 4)).toBe("4,497,066.9398");
    expect(formatBaseUnits("100000000", 9, 6)).toBe("0.1");
  });
});

describe("Devnet Balance Validation & Fee Accounting", () => {
  it("accounts for existing ATA vs new ATA rent and does not over-reserve SOL on Buy", () => {
    const solAfterSwap = (
      BigInt(100_000_000) + DEVNET_TX_FEE_BUFFER_LAMPORTS
    ).toString();
    // With existing base ATA, 0.1 SOL + 50k lamport fee buffer is sufficient
    expect(
      checkDevnetSwapBalance({
        direction: "buy",
        amountInRaw: "100000000",
        balances: {
          solLamports: solAfterSwap,
          solFormatted: "0.1000",
          tokenRaw: "1000",
          tokenFormatted: "0.0000",
          hasBaseAta: true,
        },
      }).insufficient,
    ).toBe(false);

    // Without base ATA, ATA rent is required so the same balance is insufficient
    expect(
      checkDevnetSwapBalance({
        direction: "buy",
        amountInRaw: "100000000",
        balances: {
          solLamports: solAfterSwap,
          solFormatted: "0.1000",
          tokenRaw: "0",
          tokenFormatted: "0",
          hasBaseAta: false,
        },
      }).insufficient,
    ).toBe(true);

    // With ATA rent + fee buffer, Buy is allowed
    const withAtaRent = (
      BigInt(100_000_000) +
      DEVNET_TX_FEE_BUFFER_LAMPORTS +
      DEVNET_ATA_RENT_BUFFER_LAMPORTS
    ).toString();
    expect(
      checkDevnetSwapBalance({
        direction: "buy",
        amountInRaw: "100000000",
        balances: {
          solLamports: withAtaRent,
          solFormatted: "0.1021",
          tokenRaw: "0",
          tokenFormatted: "0",
          hasBaseAta: false,
        },
      }).insufficient,
    ).toBe(false);
  });

  it("validates both token balance and SOL fee reserve on Sell", () => {
    expect(
      checkDevnetSwapBalance({
        direction: "sell",
        amountInRaw: "5000000000",
        balances: {
          solLamports: DEVNET_TX_FEE_BUFFER_LAMPORTS.toString(),
          solFormatted: "0.0000",
          tokenRaw: "5000000000",
          tokenFormatted: "5",
          hasBaseAta: true,
        },
      }).insufficient,
    ).toBe(false);

    expect(
      checkDevnetSwapBalance({
        direction: "sell",
        amountInRaw: "6000000000",
        balances: {
          solLamports: "100000000",
          solFormatted: "0.1",
          tokenRaw: "5000000000",
          tokenFormatted: "5",
          hasBaseAta: true,
        },
      }),
    ).toEqual({
      insufficient: true,
      reason: "Insufficient token balance on Devnet.",
    });

    expect(
      checkDevnetSwapBalance({
        direction: "sell",
        amountInRaw: "1000000000",
        balances: {
          solLamports: "1000",
          solFormatted: "0.0000",
          tokenRaw: "5000000000",
          tokenFormatted: "5",
          hasBaseAta: true,
        },
      }),
    ).toEqual({
      insufficient: true,
      reason: "Insufficient Devnet SOL to cover network transaction fee.",
    });
  });
});
