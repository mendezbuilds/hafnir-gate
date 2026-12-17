import bs58 from "bs58";
import nacl from "tweetnacl";

export const APPROVED_TREASURY_WALLET =
  "4G6WyKp3xPVKwyGsWwSxS7YPVCeqG5MLMn3g6GowSuSQ";
export const SOLFLARE_UL_CONNECT_URL = "https://solflare.com/ul/v1/connect";
export const SOLFLARE_UL_SIGN_TRANSACTION_URL =
  "https://solflare.com/ul/v1/signTransaction";

export interface GeneratedDappKeypair {
  publicKeyBase58: string;
  secretKeyBase64Url: string;
}

export interface SolflareConnectPayload {
  public_key: string;
  session: string;
}

export function generateDappEncryptionKeypair(): GeneratedDappKeypair {
  const kp = nacl.box.keyPair();
  return {
    publicKeyBase58: bs58.encode(kp.publicKey),
    secretKeyBase64Url: Buffer.from(kp.secretKey).toString("base64url"),
  };
}

export function buildSolflareConnectUrl(params: {
  appOrigin: string;
  dappEncryptionPublicKeyBase58: string;
  state: string;
  cluster?: "mainnet-beta" | "devnet" | "testnet";
}): string {
  const redirectLink = `${params.appOrigin}/api/admin/treasury-ata/callback?state=${encodeURIComponent(params.state)}`;
  const url = new URL(SOLFLARE_UL_CONNECT_URL);
  url.searchParams.set("app_url", params.appOrigin);
  url.searchParams.set(
    "dapp_encryption_public_key",
    params.dappEncryptionPublicKeyBase58,
  );
  url.searchParams.set("redirect_link", redirectLink);
  url.searchParams.set("cluster", params.cluster ?? "mainnet-beta");
  return url.toString();
}

export function decryptSolflareConnectResponse(params: {
  dappSecretKeyBase64Url: string;
  solflareEncryptionPublicKeyBase58: string | null | undefined;
  nonceBase58: string | null | undefined;
  dataBase58: string | null | undefined;
}):
  | { ok: true; payload: SolflareConnectPayload }
  | { ok: false; status: 400 | 403; error: string } {
  const solflarePubStr = params.solflareEncryptionPublicKeyBase58?.trim() ?? "";
  const nonceStr = params.nonceBase58?.trim() ?? "";
  const dataStr = params.dataBase58?.trim() ?? "";

  if (!solflarePubStr || !nonceStr || !dataStr) {
    return {
      ok: false,
      status: 400,
      error: "Missing Solflare connect response parameters.",
    };
  }

  let solflarePubKey: Uint8Array;
  let nonce: Uint8Array;
  let encryptedData: Uint8Array;
  let dappSecretKey: Uint8Array;

  try {
    solflarePubKey = new Uint8Array(bs58.decode(solflarePubStr));
    nonce = new Uint8Array(bs58.decode(nonceStr));
    encryptedData = new Uint8Array(bs58.decode(dataStr));
    dappSecretKey = new Uint8Array(
      Buffer.from(params.dappSecretKeyBase64Url, "base64url"),
    );
  } catch {
    return {
      ok: false,
      status: 400,
      error: "Malformed base58 Solflare response parameters.",
    };
  }

  if (
    solflarePubKey.length !== nacl.box.publicKeyLength ||
    nonce.length !== nacl.box.nonceLength ||
    dappSecretKey.length !== nacl.box.secretKeyLength ||
    encryptedData.length === 0
  ) {
    return {
      ok: false,
      status: 400,
      error: "Invalid Solflare cryptographic parameter lengths.",
    };
  }

  const decrypted = nacl.box.open(
    encryptedData,
    nonce,
    solflarePubKey,
    dappSecretKey,
  );
  if (!decrypted) {
    return {
      ok: false,
      status: 403,
      error: "Failed to decrypt or authenticate Solflare payload.",
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(decrypted).toString("utf8"));
  } catch {
    return {
      ok: false,
      status: 400,
      error: "Decrypted Solflare payload is not valid JSON.",
    };
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    typeof (parsed as Partial<SolflareConnectPayload>).public_key !== "string" ||
    typeof (parsed as Partial<SolflareConnectPayload>).session !== "string"
  ) {
    return {
      ok: false,
      status: 400,
      error: "Decrypted Solflare payload is missing public_key or session.",
    };
  }

  const publicKey = (parsed as SolflareConnectPayload).public_key.trim();
  const session = (parsed as SolflareConnectPayload).session.trim();
  if (!publicKey || !session) {
    return {
      ok: false,
      status: 400,
      error: "Solflare public_key or session is empty.",
    };
  }

  if (publicKey !== APPROVED_TREASURY_WALLET) {
    return {
      ok: false,
      status: 403,
      error: `Connected wallet (${publicKey}) does not match approved treasury (${APPROVED_TREASURY_WALLET}).`,
    };
  }

  return {
    ok: true,
    payload: {
      public_key: publicKey,
      session,
    },
  };
}

export function buildSolflareSignTransactionUrl(params: {
  appOrigin: string;
  dappEncryptionPublicKeyBase58: string;
  dappSecretKeyBase64Url: string;
  solflareEncryptionPublicKeyBase58: string;
  solflareSession: string;
  serializedTransactionBytes: Uint8Array;
  state: string;
}): string {
  const redirectLink = `${params.appOrigin}/api/admin/treasury-ata/callback?action=sign&state=${encodeURIComponent(params.state)}`;
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const solflarePub = new Uint8Array(
    bs58.decode(params.solflareEncryptionPublicKeyBase58),
  );
  const dappSecret = new Uint8Array(
    Buffer.from(params.dappSecretKeyBase64Url, "base64url"),
  );
  const payloadJson = JSON.stringify({
    transaction: bs58.encode(new Uint8Array(params.serializedTransactionBytes)),
    session: params.solflareSession,
  });
  const encrypted = nacl.box(
    new Uint8Array(Buffer.from(payloadJson, "utf8")),
    nonce,
    solflarePub,
    dappSecret,
  );

  const url = new URL(SOLFLARE_UL_SIGN_TRANSACTION_URL);
  url.searchParams.set(
    "dapp_encryption_public_key",
    params.dappEncryptionPublicKeyBase58,
  );
  url.searchParams.set("nonce", bs58.encode(nonce));
  url.searchParams.set("redirect_link", redirectLink);
  url.searchParams.set("payload", bs58.encode(encrypted));
  return url.toString();
}

export function decryptSolflareSignResponse(params: {
  dappSecretKeyBase64Url: string;
  solflareEncryptionPublicKeyBase58: string;
  nonceBase58: string | null | undefined;
  dataBase58: string | null | undefined;
}):
  | { ok: true; signedTransactionBytes: Uint8Array }
  | { ok: false; status: 400 | 403; error: string } {
  const nonceStr = params.nonceBase58?.trim() ?? "";
  const dataStr = params.dataBase58?.trim() ?? "";
  if (!nonceStr || !dataStr) {
    return {
      ok: false,
      status: 400,
      error: "Missing Solflare signTransaction response parameters.",
    };
  }

  let solflarePubKey: Uint8Array;
  let nonce: Uint8Array;
  let encryptedData: Uint8Array;
  let dappSecretKey: Uint8Array;
  try {
    solflarePubKey = new Uint8Array(
      bs58.decode(params.solflareEncryptionPublicKeyBase58),
    );
    nonce = new Uint8Array(bs58.decode(nonceStr));
    encryptedData = new Uint8Array(bs58.decode(dataStr));
    dappSecretKey = new Uint8Array(
      Buffer.from(params.dappSecretKeyBase64Url, "base64url"),
    );
  } catch {
    return {
      ok: false,
      status: 400,
      error: "Malformed base58 Solflare signTransaction parameters.",
    };
  }

  if (
    solflarePubKey.length !== nacl.box.publicKeyLength ||
    nonce.length !== nacl.box.nonceLength ||
    dappSecretKey.length !== nacl.box.secretKeyLength ||
    encryptedData.length === 0
  ) {
    return {
      ok: false,
      status: 400,
      error: "Invalid Solflare signTransaction cryptographic lengths.",
    };
  }

  const decrypted = nacl.box.open(
    encryptedData,
    nonce,
    solflarePubKey,
    dappSecretKey,
  );
  if (!decrypted) {
    return {
      ok: false,
      status: 403,
      error: "Failed to decrypt or authenticate Solflare signed payload.",
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(decrypted).toString("utf8"));
  } catch {
    return {
      ok: false,
      status: 400,
      error: "Decrypted Solflare signTransaction payload is not valid JSON.",
    };
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    typeof (parsed as { transaction?: unknown }).transaction !== "string"
  ) {
    return {
      ok: false,
      status: 400,
      error: "Decrypted Solflare signTransaction payload is missing transaction.",
    };
  }

  try {
    const txBytes = new Uint8Array(
      bs58.decode((parsed as { transaction: string }).transaction.trim()),
    );
    if (txBytes.length === 0) {
      return {
        ok: false,
        status: 400,
        error: "Decoded signed transaction is empty.",
      };
    }
    return { ok: true, signedTransactionBytes: txBytes };
  } catch {
    return {
      ok: false,
      status: 400,
      error: "Malformed base58 transaction in Solflare response.",
    };
  }
}
