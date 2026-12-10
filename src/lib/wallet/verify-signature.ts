import bs58 from "bs58";
import nacl from "tweetnacl";
import { verifyMessage } from "viem";
import type { ChainFamily } from "./chains";

/**
 * Verifies an EVM (EIP-191) or Solana (Ed25519) wallet signature server-side.
 */
export async function verifyWalletSignature(params: {
  chainFamily: ChainFamily;
  address: string;
  message: string;
  signature: string;
}): Promise<boolean> {
  try {
    if (params.chainFamily === "evm") {
      if (!params.signature.startsWith("0x")) {
        return false;
      }
      return await verifyMessage({
        address: params.address as `0x${string}`,
        message: params.message,
        signature: params.signature as `0x${string}`,
      });
    }

    const messageBytes = Uint8Array.from(new TextEncoder().encode(params.message));
    const publicKeyBytes = Uint8Array.from(bs58.decode(params.address));
    const signatureBytes = Uint8Array.from(bs58.decode(params.signature));

    if (publicKeyBytes.length !== 32 || signatureBytes.length !== 64) {
      return false;
    }

    return nacl.sign.detached.verify(
      messageBytes,
      signatureBytes,
      publicKeyBytes,
    );
  } catch {
    return false;
  }
}
