import { Connection, PublicKey, clusterApiUrl } from "@solana/web3.js";
import {
  createPublicClient,
  erc20Abi,
  fallback,
  formatUnits,
  http,
  isAddress,
  parseAbi,
} from "viem";
import { robinhoodChain } from "@/lib/market-engine";
import {
  requireServerRpcUrl,
  resolveServerFallbackRpcUrl,
} from "@/lib/networks/rpc";
import type { CatalogNetwork } from "@/lib/services/market-catalog";
import type {
  AuthorityVerificationResult,
  Token2022ExtensionInfo,
} from "./types";

export const SPL_TOKEN_PROGRAM_ID =
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM_ID =
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

const EIP1967_IMPL_SLOT =
  "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc" as const;
const ZERO_SLOT =
  "0x0000000000000000000000000000000000000000000000000000000000000000";

const OPTIONAL_ERC20_GUARD_ABI = parseAbi([
  "function owner() view returns (address)",
  "function paused() view returns (bool)",
]);

function classifyToken2022Extension(
  raw: Record<string, unknown>,
): Token2022ExtensionInfo {
  const extName = String(raw.extension ?? "unknown");
  switch (extName) {
    case "nonTransferable":
      return {
        name: extName,
        materialRisk: true,
        blocksTransfer: true,
        summary: "Token is non-transferable (soulbound); cannot be swapped.",
      };
    case "transferHook":
      return {
        name: extName,
        materialRisk: true,
        blocksTransfer: false,
        summary: "Transfer hook program executes custom logic on every transfer.",
      };
    case "permanentDelegate":
      return {
        name: extName,
        materialRisk: true,
        blocksTransfer: false,
        summary:
          "Permanent delegate can transfer or burn tokens from any holder account.",
      };
    case "transferFeeConfig":
      return {
        name: extName,
        materialRisk: true,
        blocksTransfer: false,
        summary: "Protocol-level transfer fee applies to token transfers.",
      };
    case "defaultAccountState": {
      const stateObj = raw.state as Record<string, unknown> | undefined;
      const isFrozen = stateObj?.accountState === "frozen";
      return {
        name: extName,
        materialRisk: isFrozen,
        blocksTransfer: isFrozen,
        summary: isFrozen
          ? "New token accounts are frozen by default."
          : "Default account state extension configured.",
      };
    }
    case "mintCloseAuthority":
      return {
        name: extName,
        materialRisk: true,
        blocksTransfer: false,
        summary: "Mint close authority is configured.",
      };
    default:
      return {
        name: extName,
        materialRisk: false,
        blocksTransfer: false,
        summary: `Token-2022 extension: ${extName}`,
      };
  }
}

export async function verifySolanaTokenAuthority(
  mintAddress: string,
): Promise<AuthorityVerificationResult> {
  const now = Date.now();
  let mintPubkey: PublicKey;
  try {
    mintPubkey = new PublicKey(mintAddress.trim());
  } catch {
    return {
      network: "solana",
      address: mintAddress,
      rpcStatus: "invalid_address",
      tokenProgram: null,
      isToken2022: false,
      isInitialized: null,
      decimals: null,
      supply: null,
      mintAuthorityStatus: "unsupported",
      mintAuthorityAddress: null,
      freezeAuthorityStatus: "unsupported",
      freezeAuthorityAddress: null,
      extensions: [],
      evmDetails: null,
      source: "Solana RPC",
      verifiedAt: now,
      error: "Invalid Solana mint address.",
    };
  }

  const rpcUrl =
    process.env.SOLANA_RPC_URL?.trim() || clusterApiUrl("mainnet-beta");
  const connection = new Connection(rpcUrl, "confirmed");

  try {
    const parsedAccount = await connection.getParsedAccountInfo(mintPubkey);
    if (!parsedAccount.value) {
      return {
        network: "solana",
        address: mintPubkey.toBase58(),
        rpcStatus: "ok",
        tokenProgram: null,
        isToken2022: false,
        isInitialized: false,
        decimals: null,
        supply: null,
        mintAuthorityStatus: "unsupported",
        mintAuthorityAddress: null,
        freezeAuthorityStatus: "unsupported",
        freezeAuthorityAddress: null,
        extensions: [],
        evmDetails: null,
        source: "Solana RPC",
        verifiedAt: now,
        error: "Mint account does not exist on-chain.",
      };
    }

    const ownerProgram = parsedAccount.value.owner.toBase58();
    const isSpl = ownerProgram === SPL_TOKEN_PROGRAM_ID;
    const is2022 = ownerProgram === TOKEN_2022_PROGRAM_ID;

    if (!isSpl && !is2022) {
      return {
        network: "solana",
        address: mintPubkey.toBase58(),
        rpcStatus: "ok",
        tokenProgram: ownerProgram,
        isToken2022: false,
        isInitialized: null,
        decimals: null,
        supply: null,
        mintAuthorityStatus: "unsupported",
        mintAuthorityAddress: null,
        freezeAuthorityStatus: "unsupported",
        freezeAuthorityAddress: null,
        extensions: [],
        evmDetails: null,
        source: "Solana RPC",
        verifiedAt: now,
        error: `Account is owned by unsupported program ${ownerProgram}.`,
      };
    }

    const parsedData = parsedAccount.value.data as {
      parsed?: {
        type?: string;
        info?: {
          isInitialized?: boolean;
          decimals?: number;
          supply?: string;
          mintAuthority?: string | null;
          freezeAuthority?: string | null;
          extensions?: Array<Record<string, unknown>>;
        };
      };
    };

    const info = parsedData?.parsed?.info;
    if (!info || parsedData?.parsed?.type !== "mint") {
      return {
        network: "solana",
        address: mintPubkey.toBase58(),
        rpcStatus: "ok",
        tokenProgram: ownerProgram,
        isToken2022: is2022,
        isInitialized: false,
        decimals: null,
        supply: null,
        mintAuthorityStatus: "unsupported",
        mintAuthorityAddress: null,
        freezeAuthorityStatus: "unsupported",
        freezeAuthorityAddress: null,
        extensions: [],
        evmDetails: null,
        source: "Solana RPC",
        verifiedAt: now,
        error: "Account is not a valid initialized SPL/Token-2022 mint.",
      };
    }

    const mintAuth = info.mintAuthority ?? null;
    const freezeAuth = info.freezeAuthority ?? null;
    const extensions = Array.isArray(info.extensions)
      ? info.extensions.map(classifyToken2022Extension)
      : [];

    return {
      network: "solana",
      address: mintPubkey.toBase58(),
      rpcStatus: "ok",
      tokenProgram: ownerProgram,
      isToken2022: is2022,
      isInitialized: info.isInitialized ?? true,
      decimals: typeof info.decimals === "number" ? info.decimals : null,
      supply: typeof info.supply === "string" ? info.supply : null,
      mintAuthorityStatus: mintAuth ? "active" : "revoked",
      mintAuthorityAddress: mintAuth,
      freezeAuthorityStatus: freezeAuth ? "active" : "revoked",
      freezeAuthorityAddress: freezeAuth,
      extensions,
      evmDetails: null,
      source: "Solana RPC",
      verifiedAt: now,
      error: null,
    };
  } catch {
    return {
      network: "solana",
      address: mintPubkey.toBase58(),
      rpcStatus: "unavailable",
      tokenProgram: null,
      isToken2022: false,
      isInitialized: null,
      decimals: null,
      supply: null,
      mintAuthorityStatus: "unavailable",
      mintAuthorityAddress: null,
      freezeAuthorityStatus: "unavailable",
      freezeAuthorityAddress: null,
      extensions: [],
      evmDetails: null,
      source: "Solana RPC",
      verifiedAt: now,
      error: "Solana RPC unavailable during authority verification.",
    };
  }
}

export async function verifyRobinhoodContract(
  rawAddress: string,
): Promise<AuthorityVerificationResult> {
  const now = Date.now();
  if (!isAddress(rawAddress.trim())) {
    return {
      network: "robinhood",
      address: rawAddress,
      rpcStatus: "invalid_address",
      tokenProgram: null,
      isToken2022: false,
      isInitialized: null,
      decimals: null,
      supply: null,
      mintAuthorityStatus: "unsupported",
      mintAuthorityAddress: null,
      freezeAuthorityStatus: "unsupported",
      freezeAuthorityAddress: null,
      extensions: [],
      evmDetails: null,
      source: "Robinhood Chain RPC",
      verifiedAt: now,
      error: "Invalid EVM contract address.",
    };
  }

  const address = rawAddress.trim() as `0x${string}`;
  const rpcUrl = requireServerRpcUrl("robinhood");
  const fallbackUrl = resolveServerFallbackRpcUrl("robinhood");
  const transport = fallbackUrl
    ? fallback([
        http(rpcUrl, { timeout: 6_000 }),
        http(fallbackUrl, { timeout: 6_000 }),
      ])
    : http(rpcUrl, { timeout: 6_000 });
  const client = createPublicClient({
    chain: robinhoodChain,
    transport,
  });

  try {
    const bytecode = await client.getCode({ address });
    const hasBytecode = Boolean(bytecode && bytecode !== "0x");
    if (!hasBytecode) {
      return {
        network: "robinhood",
        address,
        rpcStatus: "ok",
        tokenProgram: "EVM",
        isToken2022: false,
        isInitialized: false,
        decimals: null,
        supply: null,
        mintAuthorityStatus: "unsupported",
        mintAuthorityAddress: null,
        freezeAuthorityStatus: "unsupported",
        freezeAuthorityAddress: null,
        extensions: [],
        evmDetails: {
          hasBytecode: false,
          name: null,
          symbol: null,
          decimals: null,
          totalSupplyFormatted: null,
          ownerAddress: null,
          paused: null,
          isUpgradeableProxy: null,
        },
        source: "Robinhood Chain RPC",
        verifiedAt: now,
        error: "Address has no deployed contract bytecode.",
      };
    }

    const [name, symbol, decimals, totalSupply, implSlot, ownerRes, pausedRes] =
      await Promise.all([
        client
          .readContract({ address, abi: erc20Abi, functionName: "name" })
          .catch(() => null),
        client
          .readContract({ address, abi: erc20Abi, functionName: "symbol" })
          .catch(() => null),
        client
          .readContract({ address, abi: erc20Abi, functionName: "decimals" })
          .catch(() => null),
        client
          .readContract({ address, abi: erc20Abi, functionName: "totalSupply" })
          .catch(() => null),
        client
          .getStorageAt({ address, slot: EIP1967_IMPL_SLOT })
          .catch(() => null),
        client
          .readContract({
            address,
            abi: OPTIONAL_ERC20_GUARD_ABI,
            functionName: "owner",
          })
          .catch(() => null),
        client
          .readContract({
            address,
            abi: OPTIONAL_ERC20_GUARD_ABI,
            functionName: "paused",
          })
          .catch(() => null),
      ]);

    const dec = decimals !== null ? Number(decimals) : null;
    const supplyStr =
      totalSupply !== null && dec !== null
        ? formatUnits(totalSupply, dec)
        : totalSupply !== null
          ? totalSupply.toString()
          : null;
    const isProxy = implSlot ? implSlot.toLowerCase() !== ZERO_SLOT : null;
    const ownerZero =
      ownerRes === "0x0000000000000000000000000000000000000000";

    return {
      network: "robinhood",
      address,
      rpcStatus: "ok",
      tokenProgram: "ERC-20",
      isToken2022: false,
      isInitialized: name !== null || symbol !== null || totalSupply !== null,
      decimals: dec,
      supply: supplyStr,
      mintAuthorityStatus:
        ownerRes === null ? "unsupported" : ownerZero ? "revoked" : "active",
      mintAuthorityAddress: ownerRes,
      freezeAuthorityStatus:
        pausedRes === null ? "unsupported" : pausedRes ? "active" : "revoked",
      freezeAuthorityAddress: null,
      extensions: [],
      evmDetails: {
        hasBytecode: true,
        name,
        symbol,
        decimals: dec,
        totalSupplyFormatted: supplyStr,
        ownerAddress: ownerRes,
        paused: pausedRes,
        isUpgradeableProxy: isProxy,
      },
      source: "Robinhood Chain RPC",
      verifiedAt: now,
      error: null,
    };
  } catch {
    return {
      network: "robinhood",
      address,
      rpcStatus: "unavailable",
      tokenProgram: "ERC-20",
      isToken2022: false,
      isInitialized: null,
      decimals: null,
      supply: null,
      mintAuthorityStatus: "unavailable",
      mintAuthorityAddress: null,
      freezeAuthorityStatus: "unavailable",
      freezeAuthorityAddress: null,
      extensions: [],
      evmDetails: null,
      source: "Robinhood Chain RPC",
      verifiedAt: now,
      error: "Robinhood Chain RPC unavailable during contract verification.",
    };
  }
}

export async function verifyAssetAuthority(
  network: CatalogNetwork,
  address: string,
): Promise<AuthorityVerificationResult> {
  return network === "solana"
    ? verifySolanaTokenAuthority(address)
    : verifyRobinhoodContract(address);
}
