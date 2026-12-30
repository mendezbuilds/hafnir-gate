import { Connection, PublicKey } from "@solana/web3.js";
import { requireServerRpcUrl } from "@/lib/networks/rpc";

export const SOLANA_MAINNET_USDC_MINT =
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const SOLANA_USDC_DECIMALS = 6;

export interface VerifiedUsdcPaymentResult {
  ok: true;
  txSignature: string;
  mint: string;
  recipientOwner: string;
  amountRaw: bigint;
  confirmedAt: Date;
}

/**
 * Converts a 1e8-scaled USD BigInt amount into 6-decimal Solana USDC base units (floor).
 * Never uses floating point and never overpays.
 */
export function usdScaled8ToUsdcRaw(usdScaled8: bigint): bigint {
  if (usdScaled8 <= BigInt(0)) return BigInt(0);
  return usdScaled8 / BigInt(100);
}

/**
 * Independently verifies on Solana mainnet that `txSignature` succeeded and
 * delivered at least `expectedUsdcRaw` (exact integer 6-decimal USDC base units)
 * of mainnet USDC to token accounts owned by `expectedRecipient`.
 * Zero private keys are ever held or used on the server.
 */
export async function verifySolanaUsdcPayoutOnChain(params: {
  txSignature: string;
  expectedRecipient: string;
  expectedUsdcRaw: bigint;
  requestedAt?: Date | string | null;
  connectionOverride?: Pick<Connection, "getTransaction">;
}): Promise<VerifiedUsdcPaymentResult | { ok: false; error: string }> {
  const sig = params.txSignature.trim();
  if (!sig || sig.length < 32 || sig.length > 128) {
    return { ok: false, error: "Invalid Solana transaction signature." };
  }
  if (params.expectedUsdcRaw <= BigInt(0)) {
    return { ok: false, error: "Expected USDC payout amount must be positive." };
  }

  let recipientBase58: string;
  try {
    recipientBase58 = new PublicKey(params.expectedRecipient.trim()).toBase58();
  } catch {
    return { ok: false, error: "Invalid Solana recipient wallet address." };
  }

  const connection =
    params.connectionOverride ??
    new Connection(requireServerRpcUrl("solana"), "confirmed");

  let tx;
  try {
    tx = await connection.getTransaction(sig, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
  } catch {
    return {
      ok: false,
      error: "Unable to reach Solana mainnet RPC to verify the payout transaction.",
    };
  }

  if (!tx) {
    return {
      ok: false,
      error:
        "Transaction not found or not yet confirmed on Solana mainnet. Wait a moment and retry.",
    };
  }

  if (tx.meta?.err) {
    return {
      ok: false,
      error: "On-chain transaction failed and cannot be used to mark a payout as paid.",
    };
  }

  const preBalances = tx.meta?.preTokenBalances ?? [];
  const postBalances = tx.meta?.postTokenBalances ?? [];
  if (postBalances.length === 0) {
    return {
      ok: false,
      error: "Transaction does not contain any SPL token balance transfers.",
    };
  }

  const preByIndexAndMint = new Map<string, bigint>();
  for (const pre of preBalances) {
    if (pre.mint !== SOLANA_MAINNET_USDC_MINT) continue;
    if (pre.owner !== recipientBase58) continue;
    preByIndexAndMint.set(
      `${pre.accountIndex}:${pre.mint}`,
      BigInt(pre.uiTokenAmount?.amount ?? "0"),
    );
  }

  let receivedRaw = BigInt(0);
  for (const post of postBalances) {
    if (post.mint !== SOLANA_MAINNET_USDC_MINT) continue;
    if (post.owner !== recipientBase58) continue;
    if (
      post.uiTokenAmount?.decimals !== undefined &&
      post.uiTokenAmount.decimals !== SOLANA_USDC_DECIMALS
    ) {
      return {
        ok: false,
        error: "Unexpected USDC decimals in transaction token balance metadata.",
      };
    }
    const key = `${post.accountIndex}:${post.mint}`;
    const preAmt = preByIndexAndMint.get(key) ?? BigInt(0);
    const postAmt = BigInt(post.uiTokenAmount?.amount ?? "0");
    if (postAmt > preAmt) {
      receivedRaw += postAmt - preAmt;
    }
  }

  if (receivedRaw <= BigInt(0)) {
    return {
      ok: false,
      error:
        "Transaction did not deliver mainnet USDC to the requested recipient wallet.",
    };
  }

  if (receivedRaw !== params.expectedUsdcRaw) {
    return {
      ok: false,
      error: `Verified USDC amount (${receivedRaw.toString()} raw units) does not match requested payout amount (${params.expectedUsdcRaw.toString()} raw units).`,
    };
  }

  if (
    tx.blockTime === null ||
    tx.blockTime === undefined ||
    !Number.isFinite(Number(tx.blockTime)) ||
    Number(tx.blockTime) <= 0
  ) {
    return {
      ok: false,
      error:
        "Transaction is missing an on-chain block time and cannot be used to verify payout settlement.",
    };
  }

  const confirmedAt = new Date(Number(tx.blockTime) * 1000);

  if (params.requestedAt !== undefined && params.requestedAt !== null) {
    const requestedAtDate =
      params.requestedAt instanceof Date
        ? params.requestedAt
        : new Date(params.requestedAt);
    if (Number.isNaN(requestedAtDate.getTime())) {
      return {
        ok: false,
        error: "Withdrawal request creation timestamp is invalid.",
      };
    }
    if (confirmedAt.getTime() < requestedAtDate.getTime()) {
      return {
        ok: false,
        error:
          "Transaction was confirmed before this withdrawal request was created and cannot be used to mark it paid.",
      };
    }
  }

  return {
    ok: true,
    txSignature: sig,
    mint: SOLANA_MAINNET_USDC_MINT,
    recipientOwner: recipientBase58,
    amountRaw: receivedRaw,
    confirmedAt,
  };
}
