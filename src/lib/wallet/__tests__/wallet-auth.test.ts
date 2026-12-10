import bs58 from "bs58";
import nacl from "tweetnacl";
import { privateKeyToAccount } from "viem/accounts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeWalletAddress } from "@/lib/wallet/chains";
import { buildWalletAuthMessage } from "@/lib/wallet/message";
import { verifyWalletSignature } from "@/lib/wallet/verify-signature";

describe("Wallet cryptographic signature verification", () => {
  it("verifies valid EVM EIP-191 signatures and rejects tampered messages", async () => {
    const account = privateKeyToAccount(
      "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
    );
    const normalized = normalizeWalletAddress("evm", account.address);
    const now = Date.now();
    const message = buildWalletAuthMessage({
      domain: "app.hafnir.io",
      uri: "https://app.hafnir.io",
      address: normalized.address,
      chainFamily: "evm",
      chainId: "1",
      nonce: "a".repeat(48),
      purpose: "auth",
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 300_000).toISOString(),
    });

    expect(message).toContain("app.hafnir.io wants you to sign in with your Ethereum account:");
    expect(message).toContain("URI: https://app.hafnir.io");
    expect(message).toContain("Version: 1");
    expect(message).toContain("Expiration Time:");

    const signature = await account.signMessage({ message });

    expect(
      await verifyWalletSignature({
        chainFamily: "evm",
        address: normalized.address,
        message,
        signature,
      }),
    ).toBe(true);

    expect(
      await verifyWalletSignature({
        chainFamily: "evm",
        address: normalized.address,
        message: `${message}\ntampered`,
        signature,
      }),
    ).toBe(false);
  });

  it("verifies valid Solana Ed25519 signatures and rejects invalid signatures", async () => {
    const keyPair = nacl.sign.keyPair();
    const address = bs58.encode(keyPair.publicKey);
    const normalized = normalizeWalletAddress("solana", address);

    const now = Date.now();
    const message = buildWalletAuthMessage({
      domain: "app.hafnir.io",
      uri: "https://app.hafnir.io",
      address: normalized.address,
      chainFamily: "solana",
      chainId: "solana:mainnet",
      nonce: "b".repeat(48),
      purpose: "auth",
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 300_000).toISOString(),
    });

    expect(message).toContain("app.hafnir.io wants you to sign in with your Solana account:");
    expect(message).toContain("URI: https://app.hafnir.io");
    expect(message).toContain("Version: 1");

    const messageBytes = Uint8Array.from(new TextEncoder().encode(message));
    const sigBytes = nacl.sign.detached(messageBytes, keyPair.secretKey);
    const signature = bs58.encode(sigBytes);

    expect(
      await verifyWalletSignature({
        chainFamily: "solana",
        address: normalized.address,
        message,
        signature,
      }),
    ).toBe(true);

    expect(
      await verifyWalletSignature({
        chainFamily: "solana",
        address: normalized.address,
        message,
        signature: bs58.encode(new Uint8Array(64)),
      }),
    ).toBe(false);
  });

  it("rejects malformed EVM and Solana addresses", () => {
    expect(() => normalizeWalletAddress("evm", "not-an-address")).toThrow();
    expect(() => normalizeWalletAddress("solana", "0x1234")).toThrow();
  });
});

describe("Wallet nonce replay, account creation, and linking", () => {
  const mockUpdate = vi.fn();
  const mockSet = vi.fn();
  const mockWhere = vi.fn();
  const mockReturning = vi.fn();
  const mockInsert = vi.fn();
  const mockValues = vi.fn();
  const mockFindFirstWallet = vi.fn();
  const mockFindFirstUser = vi.fn();
  const mockFindManyWallets = vi.fn();
  const mockFindManyAccounts = vi.fn();
  const mockTransaction = vi.fn();
  const mockBatch = vi.fn();
  const mockExecute = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();

    mockUpdate.mockReturnValue({ set: mockSet });
    mockSet.mockReturnValue({ where: mockWhere });
    mockWhere.mockReturnValue({ returning: mockReturning });
    mockInsert.mockReturnValue({ values: mockValues });
    mockValues.mockReturnValue({ returning: mockReturning });

    vi.doMock("@/lib/db", () => ({
      getDb: () => ({
        update: mockUpdate,
        insert: mockInsert,
        transaction: mockTransaction,
        batch: mockBatch,
        execute: mockExecute,
        query: {
          walletIdentity: {
            findFirst: mockFindFirstWallet,
            findMany: mockFindManyWallets,
          },
          user: {
            findFirst: mockFindFirstUser,
          },
          account: {
            findMany: mockFindManyAccounts,
          },
        },
      }),
    }));
  });

  it("rejects expired or replayed nonces when no unused unexpired row is returned", async () => {
    mockReturning.mockResolvedValueOnce([]);
    const { authenticateWithWallet } = await import("@/lib/wallet/service");

    const res = await authenticateWithWallet({
      nonce: "c".repeat(48),
      chainFamily: "evm",
      chainId: "1",
      address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
      signature: "0x1234",
      walletProvider: "metamask",
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("invalid, expired, or already used");
    }
  });

  it("creates a new wallet-first account and handles returning wallet login", async () => {
    const account = privateKeyToAccount(
      "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
    );
    const now = Date.now();
    const message = buildWalletAuthMessage({
      domain: "localhost:3000",
      uri: "http://localhost:3000",
      address: account.address,
      chainFamily: "evm",
      chainId: "1",
      nonce: "d".repeat(48),
      purpose: "auth",
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 300_000).toISOString(),
    });
    const signature = await account.signMessage({ message });

    // 1. New user flow
    mockReturning.mockResolvedValueOnce([{ id: "n1", message }]);
    mockFindFirstWallet.mockResolvedValueOnce(null);
    mockReturning.mockResolvedValueOnce([
      {
        id: "user_wallet_1",
        name: "HAFNIR Trader",
        username: null,
        email: null,
        emailVerified: false,
        onboardingCompleted: false,
      },
    ]);

    const { authenticateWithWallet } = await import("@/lib/wallet/service");
    const newRes = await authenticateWithWallet({
      nonce: "d".repeat(48),
      chainFamily: "evm",
      chainId: "1",
      address: account.address,
      signature,
      walletProvider: "metamask",
    });

    expect(newRes.ok).toBe(true);
    if (newRes.ok) {
      expect(newRes.isNewUser).toBe(true);
      expect(newRes.needsOnboarding).toBe(true);
    }

    // 2. Returning user flow
    mockReturning.mockResolvedValueOnce([{ id: "n2", message }]);
    mockFindFirstWallet.mockResolvedValueOnce({
      id: "wi_1",
      userId: "user_wallet_1",
    });
    mockFindFirstUser.mockResolvedValueOnce({
      id: "user_wallet_1",
      name: "Alex",
      username: "alex_hf",
      email: null,
      emailVerified: false,
      onboardingCompleted: true,
    });

    const returningRes = await authenticateWithWallet({
      nonce: "d".repeat(48),
      chainFamily: "evm",
      chainId: "1",
      address: account.address,
      signature,
      walletProvider: "metamask",
    });

    expect(returningRes.ok).toBe(true);
    if (returningRes.ok) {
      expect(returningRes.isNewUser).toBe(false);
      expect(returningRes.needsOnboarding).toBe(false);
    }
  });

  it("prevents linking a wallet already owned by another HAFNIR account", async () => {
    const account = privateKeyToAccount(
      "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
    );
    const now = Date.now();
    const message = buildWalletAuthMessage({
      domain: "localhost:3000",
      uri: "http://localhost:3000",
      address: account.address,
      chainFamily: "evm",
      chainId: "1",
      nonce: "e".repeat(48),
      purpose: "link",
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 300_000).toISOString(),
    });
    const signature = await account.signMessage({ message });

    mockReturning.mockResolvedValueOnce([{ id: "n3", message }]);
    mockFindFirstWallet.mockResolvedValueOnce({
      id: "wi_other",
      userId: "other_user_id",
    });

    const { linkWalletToAuthenticatedUser } = await import(
      "@/lib/wallet/service"
    );
    const linkRes = await linkWalletToAuthenticatedUser({
      userId: "current_user_id",
      nonce: "e".repeat(48),
      chainFamily: "evm",
      chainId: "1",
      address: account.address,
      signature,
      walletProvider: "metamask",
    });

    expect(linkRes.ok).toBe(false);
    if (!linkRes.ok) {
      expect(linkRes.status).toBe(409);
    }
  });

  it("Milestone 2.1: requireOwnedWallet enforces ownership, normalization, and chain-family checks", async () => {
    const { requireOwnedWallet } = await import("@/lib/wallet/service");
    const evmAddr = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";

    // Own wallet accepted (with checksum normalization)
    mockFindFirstWallet.mockResolvedValueOnce({
      id: "wi_own",
      userId: "user_1",
      chainFamily: "evm",
      addressNormalized: evmAddr,
    });
    const ownRes = await requireOwnedWallet({
      userId: "user_1",
      chainFamily: "evm",
      address: evmAddr,
    });
    expect(ownRes.ok).toBe(true);
    if (ownRes.ok) {
      expect(ownRes.address).toBe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
    }

    // Another user's wallet rejected
    mockFindFirstWallet.mockResolvedValueOnce({
      id: "wi_other",
      userId: "user_2",
      chainFamily: "evm",
      addressNormalized: evmAddr,
    });
    const otherRes = await requireOwnedWallet({
      userId: "user_1",
      chainFamily: "evm",
      address: evmAddr,
    });
    expect(otherRes.ok).toBe(false);
    if (!otherRes.ok) expect(otherRes.status).toBe(403);

    // Unlinked wallet rejected
    mockFindFirstWallet.mockResolvedValueOnce(null);
    const unlinkedRes = await requireOwnedWallet({
      userId: "user_1",
      chainFamily: "solana",
      address: "Vote111111111111111111111111111111111111111",
    });
    expect(unlinkedRes.ok).toBe(false);
    if (!unlinkedRes.ok) expect(unlinkedRes.status).toBe(403);

    // Wrong chain family rejected
    const badChainRes = await requireOwnedWallet({
      userId: "user_1",
      chainFamily: "solana",
      address: evmAddr,
    });
    expect(badChainRes.ok).toBe(false);
    if (!badChainRes.ok) expect(badChainRes.status).toBe(400);
  });

  it("Milestone 2.1: wallet_nonce rejects untrusted origins, missing link userId, wrong chainId, wrong purpose, and wrong user", async () => {
    const { issueWalletNonce, consumeAndVerifyWalletNonce } = await import(
      "@/lib/wallet/service"
    );

    // Untrusted origin rejected
    await expect(
      issueWalletNonce({
        chainFamily: "evm",
        chainId: "1",
        address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
        purpose: "auth",
        origin: "https://evil-phishing.example.com",
      }),
    ).rejects.toThrow("Untrusted request origin");

    // Link nonce without requestedByUserId rejected
    await expect(
      issueWalletNonce({
        chainFamily: "evm",
        chainId: "1",
        address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
        purpose: "link",
      }),
    ).rejects.toThrow("Authenticated user ID is required");

    // Valid link nonce binds requestedByUserId
    mockValues.mockResolvedValueOnce(undefined);
    const issued = await issueWalletNonce({
      chainFamily: "evm",
      chainId: "4663",
      address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
      purpose: "link",
      requestedByUserId: "user_1",
      origin: "http://localhost:3000",
    });
    expect(issued.nonce).toHaveLength(48);
    expect(issued.message).toContain("Chain ID: 4663");

    // Wrong purpose / wrong chainId / wrong user rejected by atomic WHERE
    mockReturning.mockResolvedValueOnce([]);
    const wrongPurpose = await consumeAndVerifyWalletNonce({
      nonce: issued.nonce,
      chainFamily: "evm",
      chainId: "4663",
      address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
      signature: "0x1234",
      expectedPurpose: "auth",
    });
    expect(wrongPurpose.ok).toBe(false);

    mockReturning.mockResolvedValueOnce([]);
    const wrongUser = await consumeAndVerifyWalletNonce({
      nonce: issued.nonce,
      chainFamily: "evm",
      chainId: "4663",
      address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
      signature: "0x1234",
      expectedPurpose: "link",
      expectedUserId: "attacker_user",
    });
    expect(wrongUser.ok).toBe(false);
  });

  it("Milestone 2.1: unlinkWalletForUser blocks unverified email fallback, prevents concurrent lockout, and promotes primary", async () => {
    const { unlinkWalletForUser } = await import("@/lib/wallet/service");

    // 1. Unverified email cannot authorize removal of last wallet
    mockFindFirstUser.mockResolvedValueOnce({
      email: "unverified@hafnir.io",
      emailVerified: false,
    });
    mockFindManyAccounts.mockResolvedValueOnce([]);
    mockFindManyWallets.mockResolvedValueOnce([
      { id: "w_1", userId: "user_1", chainFamily: "evm", isPrimary: true, walletProvider: "metamask" },
    ]);
    const unverifiedRes = await unlinkWalletForUser({
      userId: "user_1",
      walletId: "w_1",
    });
    expect(unverifiedRes.ok).toBe(false);
    if (!unverifiedRes.ok) {
      expect(unverifiedRes.status).toBe(400);
      expect(unverifiedRes.error).toContain("verify an email");
    }

    // 2. Concurrent unlink race: DB conditional DELETE returns 0 rows -> blocked cleanly
    mockFindFirstUser.mockResolvedValueOnce({ email: null, emailVerified: false });
    mockFindManyAccounts.mockResolvedValueOnce([]);
    mockFindManyWallets.mockResolvedValueOnce([
      { id: "w_1", userId: "user_1", chainFamily: "evm", isPrimary: true, walletProvider: "metamask" },
      { id: "w_2", userId: "user_1", chainFamily: "evm", isPrimary: false, walletProvider: "coinbase" },
    ]);
    mockBatch.mockResolvedValueOnce([[], []]); // concurrent tx deleted w_2 first, so w_1 DELETE returns 0 rows
    const raceRes = await unlinkWalletForUser({
      userId: "user_1",
      walletId: "w_1",
    });
    expect(raceRes.ok).toBe(false);
    if (!raceRes.ok) expect(raceRes.status).toBe(400);

    // 3. Verified fallback email permits removing last wallet
    mockFindFirstUser.mockResolvedValueOnce({
      email: "verified@hafnir.io",
      emailVerified: true,
    });
    mockFindManyAccounts.mockResolvedValueOnce([]);
    mockFindManyWallets.mockResolvedValueOnce([
      { id: "w_1", userId: "user_1", chainFamily: "evm", isPrimary: true, walletProvider: "metamask" },
    ]);
    mockBatch.mockResolvedValueOnce([[], [{ id: "w_1" }], []]);
    const verifiedRes = await unlinkWalletForUser({
      userId: "user_1",
      walletId: "w_1",
    });
    expect(verifiedRes.ok).toBe(true);

    // 4. Primary wallet removal runs atomic promotion query in same batch
    mockFindFirstUser.mockResolvedValueOnce({ email: null, emailVerified: false });
    mockFindManyAccounts.mockResolvedValueOnce([]);
    mockFindManyWallets.mockResolvedValueOnce([
      { id: "w_1", userId: "user_1", chainFamily: "solana", isPrimary: true, walletProvider: "phantom" },
      { id: "w_2", userId: "user_1", chainFamily: "solana", isPrimary: false, walletProvider: "solflare" },
    ]);
    mockBatch.mockResolvedValueOnce([[], [{ id: "w_1" }], []]);
    const promoteRes = await unlinkWalletForUser({
      userId: "user_1",
      walletId: "w_1",
    });
    expect(promoteRes.ok).toBe(true);
    // 3 queries in batch: FOR UPDATE lock + DELETE + conditional primary promotion UPDATE
    expect(mockBatch.mock.calls[2]?.[0]).toHaveLength(3);
  });
});

/**
 * Evaluates Drizzle `and(eq(...), isNull(...), gt(...))` predicates against an in-memory row
 * so tests genuinely fail if any security condition is removed from `consumeAndVerifyWalletNonce`.
 */
function matchesDrizzleWhere(
  row: Record<string, unknown>,
  sqlObj: unknown,
): boolean {
  type Chunk = {
    queryChunks?: unknown[];
    value?: unknown;
    name?: string;
  };
  const columnKeyByDbName: Record<string, string> = {
    nonce: "nonce",
    chain_family: "chainFamily",
    chain_id: "chainId",
    address_normalized: "addressNormalized",
    purpose: "purpose",
    requested_by_user_id: "requestedByUserId",
    used_at: "usedAt",
    expires_at: "expiresAt",
  };

  const evaluateNode = (node: unknown): boolean => {
    if (!node || typeof node !== "object") return true;
    const chunks = (node as Chunk).queryChunks;
    if (!Array.isArray(chunks)) return true;

    // Nested SQL group (e.g. `and(...)`)
    const hasSubSql = chunks.some(
      (c) =>
        typeof c === "object" &&
        c !== null &&
        "queryChunks" in c &&
        Array.isArray((c as Chunk).queryChunks),
    );
    if (hasSubSql) {
      return chunks.every((c) => evaluateNode(c));
    }

    // Leaf binary/unary expression: [Column, StringChunk(" = " | " > " | " is null"), Param?]
    const colChunk = chunks.find(
      (c) => typeof c === "object" && c !== null && "name" in c,
    ) as { name: string } | undefined;
    if (!colChunk) return true;

    const opText = chunks
      .filter((c) => typeof c === "object" && c !== null && "value" in c)
      .map((c) => String((c as { value: unknown }).value))
      .join(" ");

    const key = columnKeyByDbName[colChunk.name] ?? colChunk.name;
    const rowVal = row[key];

    if (opText.includes("is null")) {
      return rowVal === null || rowVal === undefined;
    }

    const paramChunk = chunks.find(
      (c) =>
        typeof c === "object" &&
        c !== null &&
        "value" in c &&
        !Array.isArray((c as { value: unknown }).value),
    ) as { value: unknown } | undefined;

    if (opText.includes("=")) {
      return rowVal === paramChunk?.value;
    }
    if (opText.includes(">")) {
      const a = rowVal instanceof Date ? rowVal.getTime() : Number(rowVal);
      const b =
        paramChunk?.value instanceof Date
          ? paramChunk.value.getTime()
          : Number(paramChunk?.value);
      return a > b;
    }
    return true;
  };

  return evaluateNode(sqlObj);
}

describe("Milestone 2.1 Final Security Remediation: Stateful Nonce, ProviderId, & Unlink Concurrency", () => {
  const originalEnv = { ...process.env };
  let nonceStore: Array<Record<string, unknown>> = [];
  let walletStore: Array<Record<string, unknown>> = [];
  let accountStore: Array<Record<string, unknown>> = [];
  let userRow: Record<string, unknown> = {};
  let lockChain: Promise<void> = Promise.resolve();

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    process.env = { ...originalEnv };
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;

    nonceStore = [];
    walletStore = [];
    accountStore = [];
    userRow = { id: "user_1", email: null, emailVerified: false };
    lockChain = Promise.resolve();

    const db = {
      insert: (table: unknown) => ({
        values: async (val: Record<string, unknown>) => {
          const tableName = (table as { [Symbol.toStringTag]?: string })
            ? String((table as Record<symbol, unknown>)[Symbol.for("drizzle:Name")] ?? "")
            : "";
          if (tableName === "wallet_nonce" || "nonce" in val) {
            nonceStore.push({ ...val, usedAt: null });
          } else if (tableName === "wallet_identity" || "addressNormalized" in val) {
            walletStore.push({
              id: val.id ?? `w_${walletStore.length + 1}`,
              createdAt: new Date(),
              ...val,
            });
          }
        },
      }),
      update: () => ({
        set: (setVal: Record<string, unknown>) => ({
          where: (whereSql: unknown) => ({
            returning: async () => {
              const idx = nonceStore.findIndex((r) =>
                matchesDrizzleWhere(r, whereSql),
              );
              if (idx < 0) return [];
              nonceStore[idx] = { ...nonceStore[idx], ...setVal };
              return [nonceStore[idx]];
            },
          }),
        }),
      }),
      execute: (rawSql: { queryChunks?: unknown[] }) => ({
        __op: "sql",
        rawSql,
      }),
      batch: async (queries: Array<{ __op: string; rawSql: { queryChunks?: unknown[] } }>) => {
        // Simulate PostgreSQL FOR UPDATE row lock serialization per user
        let release!: () => void;
        const prev = lockChain;
        lockChain = new Promise<void>((resolve) => {
          release = resolve;
        });
        await prev;

        try {
          const results: unknown[] = [];
          for (const q of queries) {
            const chunks = q.rawSql?.queryChunks ?? [];
            const sqlText = chunks
              .map((c) =>
                typeof c === "object" && c !== null && "value" in c && Array.isArray((c as { value: unknown }).value)
                  ? String((c as { value: unknown }).value)
                  : "",
              )
              .join(" ");
            const params = chunks.filter(
              (c) =>
                !(
                  typeof c === "object" &&
                  c !== null &&
                  "value" in c &&
                  Array.isArray((c as { value: unknown }).value)
                ),
            );
            const unwrap = (p: unknown) =>
              typeof p === "object" && p !== null && "value" in p
                ? (p as { value: unknown }).value
                : p;

            if (sqlText.includes("FOR UPDATE")) {
              results.push([{ id: userRow.id }]);
            } else if (sqlText.includes('DELETE FROM "wallet_identity"')) {
              const walletId = String(unwrap(params[0]) ?? "");
              const uid = String(unwrap(params[1]) ?? "");
              const googleEnabled = Boolean(unwrap(params[3]));
              const hasVerifiedEmail = Boolean(userRow.email && userRow.emailVerified);
              const hasGoogle =
                googleEnabled &&
                accountStore.some((a) => a.userId === uid && a.providerId === "google");
              const count = walletStore.filter((w) => w.userId === uid).length;

              const idx = walletStore.findIndex(
                (w) => w.id === walletId && w.userId === uid,
              );
              if (idx >= 0 && (hasVerifiedEmail || hasGoogle || count > 1)) {
                const [removed] = walletStore.splice(idx, 1);
                results.push([{ id: removed?.id }]);
              } else {
                results.push([]);
              }
            } else if (sqlText.includes('UPDATE "wallet_identity"')) {
              const uid = String(unwrap(params[0]) ?? "");
              const family = String(unwrap(params[1]) ?? "");
              const hasPrimary = walletStore.some(
                (w) => w.userId === uid && w.chainFamily === family && w.isPrimary,
              );
              if (!hasPrimary) {
                const next = walletStore.find(
                  (w) => w.userId === uid && w.chainFamily === family,
                );
                if (next) next.isPrimary = true;
              }
              results.push([]);
            }
          }
          return results;
        } finally {
          release();
        }
      },
      query: {
        user: {
          findFirst: async () => userRow,
        },
        account: {
          findMany: async () => accountStore,
        },
        walletIdentity: {
          findFirst: async () => null,
          findMany: async () => walletStore,
        },
      },
    };

    vi.doMock("@/lib/db", () => ({
      getDb: () => db,
    }));
  });

  it("1-6. stateful nonce store enforces chainId, expiration, replay, purpose, userId, and allows valid linkWalletToAuthenticatedUser", async () => {
    const account = privateKeyToAccount(
      "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
    );
    const {
      issueWalletNonce,
      consumeAndVerifyWalletNonce,
      linkWalletToAuthenticatedUser,
    } = await import("@/lib/wallet/service");

    // Issue a link nonce for user_1 on chainId 4663
    const issued = await issueWalletNonce({
      chainFamily: "evm",
      chainId: "4663",
      address: account.address,
      purpose: "link",
      requestedByUserId: "user_1",
      origin: "http://localhost:3000",
    });
    const sig = await account.signMessage({ message: issued.message });

    // 1. Wrong chainId rejected (4663 vs 1)
    const wrongChain = await consumeAndVerifyWalletNonce({
      nonce: issued.nonce,
      chainFamily: "evm",
      chainId: "1",
      address: account.address,
      signature: sig,
      expectedPurpose: "link",
      expectedUserId: "user_1",
    });
    expect(wrongChain.ok).toBe(false);

    // 6. Wrong purpose rejected
    const wrongPurpose = await consumeAndVerifyWalletNonce({
      nonce: issued.nonce,
      chainFamily: "evm",
      chainId: "4663",
      address: account.address,
      signature: sig,
      expectedPurpose: "auth",
    });
    expect(wrongPurpose.ok).toBe(false);

    // 6. Wrong user rejected
    const wrongUser = await consumeAndVerifyWalletNonce({
      nonce: issued.nonce,
      chainFamily: "evm",
      chainId: "4663",
      address: account.address,
      signature: sig,
      expectedPurpose: "link",
      expectedUserId: "attacker_user",
    });
    expect(wrongUser.ok).toBe(false);

    // 4 & 5. Valid wallet-link nonce succeeds in linkWalletToAuthenticatedUser
    const linkOk = await linkWalletToAuthenticatedUser({
      userId: "user_1",
      nonce: issued.nonce,
      chainFamily: "evm",
      chainId: "4663",
      address: account.address,
      signature: sig,
      walletProvider: "metamask",
    });
    expect(linkOk.ok).toBe(true);
    expect(walletStore.length).toBe(1);

    // 3. Replayed nonce is rejected
    const replay = await linkWalletToAuthenticatedUser({
      userId: "user_1",
      nonce: issued.nonce,
      chainFamily: "evm",
      chainId: "4663",
      address: account.address,
      signature: sig,
      walletProvider: "metamask",
    });
    expect(replay.ok).toBe(false);

    // 2. Expired nonce is rejected
    const expiredIssued = await issueWalletNonce({
      chainFamily: "evm",
      chainId: "4663",
      address: account.address,
      purpose: "link",
      requestedByUserId: "user_1",
    });
    nonceStore[nonceStore.length - 1]!.expiresAt = new Date(Date.now() - 10_000);
    const expiredSig = await account.signMessage({ message: expiredIssued.message });
    const expiredRes = await consumeAndVerifyWalletNonce({
      nonce: expiredIssued.nonce,
      chainFamily: "evm",
      chainId: "4663",
      address: account.address,
      signature: expiredSig,
      expectedPurpose: "link",
      expectedUserId: "user_1",
    });
    expect(expiredRes.ok).toBe(false);
  });

  it("ignores legacy credential accounts and unconfigured Google OAuth, but allows configured Google OAuth fallback", async () => {
    const { unlinkWalletForUser } = await import("@/lib/wallet/service");

    walletStore = [
      { id: "w_1", userId: "user_1", chainFamily: "evm", isPrimary: true, walletProvider: "metamask" },
    ];
    accountStore = [{ id: "acc_1", userId: "user_1", providerId: "credential" }];

    // Legacy disabled credential account cannot authorize unlinking last wallet
    const credRes = await unlinkWalletForUser({ userId: "user_1", walletId: "w_1" });
    expect(credRes.ok).toBe(false);
    expect(walletStore.length).toBe(1);

    // Unconfigured Google OAuth cannot authorize unlinking last wallet
    accountStore = [{ id: "acc_2", userId: "user_1", providerId: "google" }];
    const unconfGoogleRes = await unlinkWalletForUser({ userId: "user_1", walletId: "w_1" });
    expect(unconfGoogleRes.ok).toBe(false);
    expect(walletStore.length).toBe(1);

    // Configured Google OAuth permits unlinking last wallet
    process.env.GOOGLE_CLIENT_ID = "google-client-id";
    process.env.GOOGLE_CLIENT_SECRET = "google-client-secret";
    const confGoogleRes = await unlinkWalletForUser({ userId: "user_1", walletId: "w_1" });
    expect(confGoogleRes.ok).toBe(true);
    expect(walletStore.length).toBe(0);
  });

  it("serializes concurrent unlink requests so at most one succeeds and user retains a primary wallet", async () => {
    const { unlinkWalletForUser } = await import("@/lib/wallet/service");

    walletStore = [
      { id: "w_1", userId: "user_1", chainFamily: "evm", isPrimary: true, walletProvider: "metamask" },
      { id: "w_2", userId: "user_1", chainFamily: "evm", isPrimary: false, walletProvider: "coinbase" },
    ];

    const [r1, r2] = await Promise.all([
      unlinkWalletForUser({ userId: "user_1", walletId: "w_1" }),
      unlinkWalletForUser({ userId: "user_1", walletId: "w_2" }),
    ]);

    const successes = [r1, r2].filter((r) => r.ok);
    const failures = [r1, r2].filter((r) => !r.ok);
    expect(successes.length).toBe(1);
    expect(failures.length).toBe(1);
    expect(walletStore.length).toBe(1);
    expect(walletStore[0]?.isPrimary).toBe(true);
  });
});
