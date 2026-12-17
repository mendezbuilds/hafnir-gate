import { Connection, PublicKey, clusterApiUrl } from "@solana/web3.js";
import type {
  BondingCurveProvider,
  PoolDiscoveryProvider,
} from "../interfaces";
import type {
  BondingCurveState,
  ChainNetworkId,
  MarketResult,
} from "../types";

export const PUMP_FUN_PROGRAM_ID = new PublicKey(
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
);

/** Anchor discriminator for `account:BondingCurve`: sha256("account:BondingCurve")[0..8] */
export const PUMP_FUN_BONDING_CURVE_DISCRIMINATOR = Uint8Array.from([
  0x17, 0xb7, 0xf8, 0x37, 0x60, 0xd8, 0xac, 0x60,
]);

/** Minimum account buffer size: 8-byte discriminator + 5 * u64 (40 bytes) + 1-byte complete bool */
export const PUMP_FUN_BONDING_CURVE_MIN_BYTES = 0x31;

/** Standard Pump.fun initial real token reserves (793.1M tokens at 6 decimals) */
export const PUMP_FUN_INITIAL_REAL_TOKEN_RESERVES = BigInt("793100000000000");

export type SolanaOriginClassification =
  | "pumpfun"
  | "not_pumpfun"
  | "rpc_unavailable";

export interface SolanaMintOriginResult {
  classification: SolanaOriginClassification;
  bondingCurve: BondingCurveState | null;
  reason: string | null;
}

export interface DecodedPumpFunBondingCurve {
  virtualTokenReserves: bigint;
  virtualSolReserves: bigint;
  realTokenReserves: bigint;
  realSolReserves: bigint;
  tokenTotalSupply: bigint;
  complete: boolean;
  progressPct: number;
}

function readU64LE(bytes: Uint8Array, offset: number): bigint {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getBigUint64(offset, true);
}

/**
 * Decodes a raw Pump.fun BondingCurve account buffer using verified Anchor offsets.
 * Returns null if the buffer is too short or does not match the BondingCurve discriminator.
 */
export function decodePumpFunBondingCurveAccount(
  raw: Uint8Array,
): DecodedPumpFunBondingCurve | null {
  if (raw.byteLength < PUMP_FUN_BONDING_CURVE_MIN_BYTES) {
    return null;
  }

  for (let i = 0; i < 8; i++) {
    if (raw[i] !== PUMP_FUN_BONDING_CURVE_DISCRIMINATOR[i]) {
      return null;
    }
  }

  const virtualTokenReserves = readU64LE(raw, 0x08);
  const virtualSolReserves = readU64LE(raw, 0x10);
  const realTokenReserves = readU64LE(raw, 0x18);
  const realSolReserves = readU64LE(raw, 0x20);
  const tokenTotalSupply = readU64LE(raw, 0x28);
  const complete = raw[0x30] === 1;

  let progressPct: number;
  if (complete) {
    progressPct = 100;
  } else if (realTokenReserves >= PUMP_FUN_INITIAL_REAL_TOKEN_RESERVES) {
    progressPct = 0;
  } else {
    const sold = PUMP_FUN_INITIAL_REAL_TOKEN_RESERVES - realTokenReserves;
    const rawPct =
      Number((sold * BigInt(10_000)) / PUMP_FUN_INITIAL_REAL_TOKEN_RESERVES) /
      100;
    progressPct = Math.max(0, Math.min(100, Math.round(rawPct * 100) / 100));
  }

  return {
    virtualTokenReserves,
    virtualSolReserves,
    realTokenReserves,
    realSolReserves,
    tokenTotalSupply,
    complete,
    progressPct,
  };
}

const BONDING_CURVE_PRICE_SCALE = BigInt(1_000_000_000_000);
const LAMPORTS_PER_SOL_BIGINT = BigInt(1_000_000_000);
export const MAX_PUMPFUN_CURVE_BATCH_SIZE = 100;

/**
 * Derives spot USD price from decoded Pump.fun virtual reserves and a fresh SOL/USD price.
 * Returns null if the curve is already migrated (`complete`), reserves are zero, or SOL/USD is unavailable.
 */
export function computePumpFunBondingCurvePriceUsd(params: {
  virtualSolReserves: bigint;
  virtualTokenReserves: bigint;
  tokenDecimals: number;
  solUsdPrice: number | null;
  complete: boolean;
}): number | null {
  const {
    virtualSolReserves,
    virtualTokenReserves,
    tokenDecimals,
    solUsdPrice,
    complete,
  } = params;

  if (complete) return null;
  if (
    solUsdPrice === null ||
    !Number.isFinite(solUsdPrice) ||
    solUsdPrice <= 0
  ) {
    return null;
  }
  if (virtualSolReserves <= BigInt(0) || virtualTokenReserves <= BigInt(0)) {
    return null;
  }
  if (
    !Number.isInteger(tokenDecimals) ||
    tokenDecimals < 0 ||
    tokenDecimals > 18
  ) {
    return null;
  }

  const tokenScale = BigInt(10) ** BigInt(tokenDecimals);
  const scaledPriceSol =
    (virtualSolReserves * tokenScale * BONDING_CURVE_PRICE_SCALE) /
    (virtualTokenReserves * LAMPORTS_PER_SOL_BIGINT);

  const priceSol = Number(scaledPriceSol) / 1_000_000_000_000;
  const priceUsd = priceSol * solUsdPrice;
  return Number.isFinite(priceUsd) && priceUsd > 0 ? priceUsd : null;
}

/**
 * Derives verified Pump.fun bonding-curve liquidity (USD) from on-chain `realSolReserves`
 * and a fresh SOL/USD price. Returns null if migrated (`complete`), reserves are negative,
 * or SOL/USD is unavailable.
 */
export function computePumpFunBondingCurveLiquidityUsd(params: {
  realSolReserves: bigint;
  solUsdPrice: number | null;
  complete: boolean;
}): number | null {
  const { realSolReserves, solUsdPrice, complete } = params;

  if (complete) return null;
  if (
    solUsdPrice === null ||
    !Number.isFinite(solUsdPrice) ||
    solUsdPrice <= 0
  ) {
    return null;
  }
  if (realSolReserves < BigInt(0)) {
    return null;
  }

  const realSol = Number(realSolReserves) / 1_000_000_000;
  const liquidityUsd = realSol * solUsdPrice;
  return Number.isFinite(liquidityUsd) && liquidityUsd >= 0 ? liquidityUsd : null;
}

/**
 * Computes verified market cap (USD) for an active Pump.fun bonding-curve token
 * strictly from on-chain `tokenTotalSupply` and verified curve `priceUsd`.
 * Returns null if migrated (`complete`), price/supply is missing, or decimals are invalid.
 */
export function computePumpFunBondingCurveMarketCapUsd(params: {
  priceUsd: number | null;
  tokenTotalSupply: bigint;
  tokenDecimals: number;
  complete: boolean;
}): number | null {
  const { priceUsd, tokenTotalSupply, tokenDecimals, complete } = params;

  if (complete) return null;
  if (priceUsd === null || !Number.isFinite(priceUsd) || priceUsd <= 0) {
    return null;
  }
  if (tokenTotalSupply <= BigInt(0)) {
    return null;
  }
  if (
    !Number.isInteger(tokenDecimals) ||
    tokenDecimals < 0 ||
    tokenDecimals > 18
  ) {
    return null;
  }

  const totalSupplyTokens = Number(tokenTotalSupply) / 10 ** tokenDecimals;
  if (!Number.isFinite(totalSupplyTokens) || totalSupplyTokens <= 0) {
    return null;
  }
  const marketCapUsd = priceUsd * totalSupplyTokens;
  return Number.isFinite(marketCapUsd) && marketCapUsd > 0
    ? marketCapUsd
    : null;
}

export interface BatchedPumpFunCurveEntry {
  address: string;
  decoded: DecodedPumpFunBondingCurve;
}

/**
 * Fetches and decodes Pump.fun BondingCurve PDAs in a single batched `getMultipleAccountsInfo` RPC call.
 * Skips invalid addresses, missing/closed accounts, non-Pump.fun owners, and malformed data.
 */
export async function batchFetchPumpFunBondingCurves(
  mintAddresses: string[],
  options?: { connection?: Connection; maxBatchSize?: number },
): Promise<BatchedPumpFunCurveEntry[]> {
  const batchLimit = Math.max(
    1,
    Math.min(
      options?.maxBatchSize ?? MAX_PUMPFUN_CURVE_BATCH_SIZE,
      MAX_PUMPFUN_CURVE_BATCH_SIZE,
    ),
  );
  const validPairs: Array<{ address: string; pda: PublicKey }> = [];

  for (const raw of mintAddresses.slice(0, batchLimit)) {
    try {
      const mintPk = new PublicKey(raw.trim());
      const pda = await derivePumpFunBondingCurvePda(mintPk);
      validPairs.push({ address: mintPk.toBase58(), pda });
    } catch {
      // Skip invalid mint address
    }
  }

  if (validPairs.length === 0) return [];

  const rpcUrl = process.env.SOLANA_RPC_URL?.trim() || clusterApiUrl("mainnet-beta");
  const connection =
    options?.connection ??
    new Connection(rpcUrl, {
      commitment: "confirmed",
      disableRetryOnRateLimit: true,
    });
  const accountInfos = await connection.getMultipleAccountsInfo(
    validPairs.map((p) => p.pda),
  );

  const results: BatchedPumpFunCurveEntry[] = [];
  for (let i = 0; i < validPairs.length; i++) {
    const pair = validPairs[i]!;
    const info = accountInfos[i];
    if (!info || !info.owner.equals(PUMP_FUN_PROGRAM_ID)) continue;
    const decoded = decodePumpFunBondingCurveAccount(info.data);
    if (!decoded) continue;
    results.push({ address: pair.address, decoded });
  }

  return results;
}

export async function derivePumpFunBondingCurvePda(
  mint: PublicKey,
): Promise<PublicKey> {
  const [pda] = await PublicKey.findProgramAddress(
    [new TextEncoder().encode("bonding-curve"), mint.toBytes()],
    PUMP_FUN_PROGRAM_ID,
  );
  return pda;
}

function unavailable<T>(reason: string): MarketResult<T> {
  return {
    status: "unavailable",
    data: null,
    providerName: "Solana Pump.fun RPC",
    unavailableReason: reason,
    cached: false,
    fetchedAt: Date.now(),
  };
}

/**
 * Concrete Solana Pump.fun bonding-curve provider.
 * Distinguishes verified Pump.fun curves (`pumpfun`), standard SPL tokens (`not_pumpfun`),
 * and Solana RPC failures (`rpc_unavailable`).
 */
export class SolanaPumpFunAdapter implements BondingCurveProvider {
  readonly providerId = "solana-pumpfun";
  readonly displayName = "Solana Pump.fun RPC";

  constructor(private readonly poolDiscovery?: PoolDiscoveryProvider) {}

  private getRpcUrl(): string {
    return process.env.SOLANA_RPC_URL?.trim() || clusterApiUrl("mainnet-beta");
  }

  async classifySolanaMint(
    mintAddress: string,
  ): Promise<SolanaMintOriginResult> {
    let mintPubkey: PublicKey;
    try {
      mintPubkey = new PublicKey(mintAddress.trim());
    } catch {
      return {
        classification: "rpc_unavailable",
        bondingCurve: null,
        reason: `Invalid Solana mint address: ${mintAddress}`,
      };
    }

    const pda = await derivePumpFunBondingCurvePda(mintPubkey);
    const connection = new Connection(this.getRpcUrl(), "confirmed");

    try {
      const [mintInfo, pdaInfo] = await connection.getMultipleAccountsInfo([
        mintPubkey,
        pda,
      ]);

      if (!pdaInfo || !pdaInfo.owner.equals(PUMP_FUN_PROGRAM_ID)) {
        return {
          classification: "not_pumpfun",
          bondingCurve: null,
          reason: mintInfo
            ? "Standard SPL / DEX launch (no Pump.fun bonding curve)."
            : `No Pump.fun bonding curve account found for ${mintPubkey.toBase58()}.`,
        };
      }

      const decoded = decodePumpFunBondingCurveAccount(pdaInfo.data);
      if (!decoded) {
        return {
          classification: "not_pumpfun",
          bondingCurve: null,
          reason: `Malformed Pump.fun bonding curve data for ${mintPubkey.toBase58()}.`,
        };
      }

      let pumpSwapPoolAddress: string | null = null;
      if (decoded.complete && this.poolDiscovery) {
        const poolsRes = await this.poolDiscovery.discoverPools({
          network: "solana",
          tokenAddress: mintPubkey.toBase58(),
          dexId: "pumpswap",
          limit: 1,
        });
        if (poolsRes.status === "live" && poolsRes.data?.[0]) {
          pumpSwapPoolAddress = poolsRes.data[0].poolAddress;
        }
      }

      return {
        classification: "pumpfun",
        bondingCurve: {
          program: "pump-fun",
          progressPct: decoded.progressPct,
          virtualSolReserves: decoded.virtualSolReserves.toString(),
          virtualTokenReserves: decoded.virtualTokenReserves.toString(),
          realSolReserves: decoded.realSolReserves.toString(),
          realTokenReserves: decoded.realTokenReserves.toString(),
          graduated: decoded.complete,
          pumpSwapPoolAddress,
          updatedAt: Date.now(),
        },
        reason: null,
      };
    } catch {
      return {
        classification: "rpc_unavailable",
        bondingCurve: null,
        reason: `Solana RPC unavailable while verifying mint ${mintPubkey.toBase58()}.`,
      };
    }
  }

  async getBondingCurveState(
    network: Extract<ChainNetworkId, "solana">,
    mintAddress: string,
  ): Promise<MarketResult<BondingCurveState>> {
    if (network !== "solana") {
      return unavailable(`Unsupported bonding curve network: ${network}`);
    }

    const res = await this.classifySolanaMint(mintAddress);
    if (res.classification === "pumpfun" && res.bondingCurve) {
      return {
        status: "live",
        data: res.bondingCurve,
        providerName: this.displayName,
        unavailableReason: null,
        cached: false,
        fetchedAt: Date.now(),
      };
    }

    return unavailable(
      res.reason ?? `No Pump.fun bonding curve found for ${mintAddress}.`,
    );
  }
}
