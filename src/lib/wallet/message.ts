import type { ChainFamily } from "./chains";

export type WalletNoncePurpose = "auth" | "link";

/**
 * Formats a SIWE (EIP-4361) or SIWS-compliant authentication message
 * bound to domain, URI, chain, nonce, issued-at, and expiration time.
 */
export function buildWalletAuthMessage(params: {
  domain: string;
  uri: string;
  address: string;
  chainFamily: ChainFamily;
  chainId: string;
  nonce: string;
  purpose: WalletNoncePurpose;
  issuedAt: string;
  expiresAt: string;
}): string {
  const networkLabel =
    params.chainFamily === "evm" ? "Ethereum" : "Solana";

  const statement =
    params.purpose === "link"
      ? "Link this external wallet to your HAFNIR account. No blockchain transaction or gas fee is required."
      : "Sign in or create your HAFNIR account with this wallet. No blockchain transaction or gas fee is required.";

  return [
    `${params.domain} wants you to sign in with your ${networkLabel} account:`,
    params.address,
    "",
    statement,
    "",
    `URI: ${params.uri}`,
    `Version: 1`,
    `Chain ID: ${params.chainId}`,
    `Nonce: ${params.nonce}`,
    `Issued At: ${params.issuedAt}`,
    `Expiration Time: ${params.expiresAt}`,
  ].join("\n");
}
