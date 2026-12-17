import { Connection, PublicKey, clusterApiUrl } from "@solana/web3.js";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  nativeTokenLaunch,
  solanaTradeExecution,
} from "@/lib/db/schema";
import { verifySolanaTokenAuthority } from "@/lib/services/verification";

export interface TerminalTradeItem {
  id: string;
  txHash: string;
  side: "buy" | "sell";
  priceUsd: number | null;
  volumeUsd: number | null;
  tokenAmount: number | null;
  quoteAmount: number | null;
  maker: string | null;
  timestampMs: number;
}

export interface TerminalTopTrader {
  address: string;
  buys: number;
  sells: number;
  volumeUsd: number;
  netUsd: number;
  lastTradeMs: number;
}

export interface TerminalHolderEntry {
  address: string;
  amount: string;
  pct: number | null;
}

export interface TerminalHoldersSummary {
  status: "live" | "unavailable";
  top10Pct: number | null;
  totalSupplyFormatted: string | null;
  topHolders: TerminalHolderEntry[];
  reason: string | null;
}

export interface TerminalDeveloperInfo {
  address: string | null;
  source: string | null;
  authoritiesRevoked: boolean | null;
  mintAuthorityStatus: string | null;
  freezeAuthorityStatus: string | null;
  tokenProgram: string | null;
  isToken2022: boolean;
}

export interface TerminalUserPosition {
  tradeCount: number;
  totalBuySol: number;
  totalSellSol: number;
  lastTradeAtMs: number | null;
}

export interface SolanaTokenTerminalData {
  mintAddress: string;
  poolAddress: string | null;
  trades: TerminalTradeItem[];
  tradesStatus: "live" | "unavailable";
  topTraders: TerminalTopTrader[];
  holders: TerminalHoldersSummary;
  developer: TerminalDeveloperInfo;
  userPosition: TerminalUserPosition | null;
  fetchedAt: number;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const tradesCache = new Map<
  string,
  CacheEntry<{
    trades: TerminalTradeItem[];
    topTraders: TerminalTopTrader[];
    status: "live" | "unavailable";
  }>
>();
const holdersCache = new Map<string, CacheEntry<TerminalHoldersSummary>>();
const authorityCache = new Map<
  string,
  CacheEntry<{
    mintAuthorityStatus: string | null;
    freezeAuthorityStatus: string | null;
    tokenProgram: string | null;
    isToken2022: boolean;
    totalSupplyFormatted: string | null;
  }>
>();

const TRADES_TTL_MS = 15_000;
const HOLDERS_TTL_MS = 60_000;
const AUTHORITY_TTL_MS = 120_000;
const GECKOTERMINAL_BASE_URL = "https://api.geckoterminal.com/api/v2";

function parseFinite(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function getSolanaRpcConnection(): Connection {
  const rpcUrl =
    process.env.SOLANA_RPC_URL?.trim() ||
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim() ||
    clusterApiUrl("mainnet-beta");
  return new Connection(rpcUrl, "confirmed");
}

async function fetchPoolTradesAndTraders(poolAddress: string | null): Promise<{
  trades: TerminalTradeItem[];
  topTraders: TerminalTopTrader[];
  status: "live" | "unavailable";
}> {
  if (!poolAddress) {
    return { trades: [], topTraders: [], status: "unavailable" };
  }

  const now = Date.now();
  const cached = tradesCache.get(poolAddress);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6_000);
  try {
    const url = `${GECKOTERMINAL_BASE_URL}/networks/solana/pools/${encodeURIComponent(poolAddress)}/trades?trade_volume_in_usd_greater_than=0`;
    const res = await fetch(url, {
      headers: {
        accept: "application/json",
        "user-agent": "HAFNIR-Terminal/1.0",
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      return { trades: [], topTraders: [], status: "unavailable" };
    }

    const json = (await res.json()) as {
      data?: Array<{
        id?: string;
        attributes?: Record<string, unknown>;
      }>;
    };

    const rawList = Array.isArray(json.data) ? json.data : [];
    const trades: TerminalTradeItem[] = [];
    const traderMap = new Map<string, TerminalTopTrader>();

    for (const item of rawList.slice(0, 40)) {
      const attrs = item.attributes ?? {};
      const kindRaw = String(attrs.kind ?? "").toLowerCase();
      const side: "buy" | "sell" = kindRaw === "sell" ? "sell" : "buy";
      const txHash =
        typeof attrs.tx_hash === "string" ? attrs.tx_hash : (item.id ?? "");
      const priceUsd =
        side === "buy"
          ? (parseFinite(attrs.price_to_in_usd) ??
            parseFinite(attrs.price_from_in_usd))
          : (parseFinite(attrs.price_from_in_usd) ??
            parseFinite(attrs.price_to_in_usd));
      const volumeUsd = parseFinite(attrs.volume_in_usd);
      const tokenAmount =
        side === "buy"
          ? parseFinite(attrs.to_token_amount)
          : parseFinite(attrs.from_token_amount);
      const quoteAmount =
        side === "buy"
          ? parseFinite(attrs.from_token_amount)
          : parseFinite(attrs.to_token_amount);
      const maker =
        typeof attrs.tx_from_address === "string" && attrs.tx_from_address
          ? attrs.tx_from_address
          : null;
      const tsRaw =
        typeof attrs.block_timestamp === "string"
          ? Date.parse(attrs.block_timestamp)
          : NaN;
      const timestampMs = Number.isFinite(tsRaw) ? tsRaw : now;

      trades.push({
        id: item.id ?? `${txHash}-${trades.length}`,
        txHash,
        side,
        priceUsd,
        volumeUsd,
        tokenAmount,
        quoteAmount,
        maker,
        timestampMs,
      });

      if (maker && volumeUsd !== null && volumeUsd > 0) {
        const existing = traderMap.get(maker) ?? {
          address: maker,
          buys: 0,
          sells: 0,
          volumeUsd: 0,
          netUsd: 0,
          lastTradeMs: timestampMs,
        };
        if (side === "buy") {
          existing.buys += 1;
          existing.netUsd += volumeUsd;
        } else {
          existing.sells += 1;
          existing.netUsd -= volumeUsd;
        }
        existing.volumeUsd += volumeUsd;
        existing.lastTradeMs = Math.max(existing.lastTradeMs, timestampMs);
        traderMap.set(maker, existing);
      }
    }

    const topTraders = Array.from(traderMap.values())
      .sort((a, b) => b.volumeUsd - a.volumeUsd)
      .slice(0, 10);

    const result = {
      trades,
      topTraders,
      status: "live" as const,
    };
    tradesCache.set(poolAddress, {
      value: result,
      expiresAt: now + TRADES_TTL_MS,
    });
    return result;
  } catch {
    return { trades: [], topTraders: [], status: "unavailable" };
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchHoldersSummary(
  mintAddress: string,
): Promise<TerminalHoldersSummary> {
  const now = Date.now();
  const cached = holdersCache.get(mintAddress);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  let mintPubkey: PublicKey;
  try {
    mintPubkey = new PublicKey(mintAddress);
  } catch {
    return {
      status: "unavailable",
      top10Pct: null,
      totalSupplyFormatted: null,
      topHolders: [],
      reason: "Invalid Solana mint address.",
    };
  }

  try {
    const connection = getSolanaRpcConnection();
    const [supplyRes, largestRes] = await Promise.all([
      connection.getTokenSupply(mintPubkey),
      connection.getTokenLargestAccounts(mintPubkey),
    ]);

    const totalUi = supplyRes.value.uiAmount;
    const totalSupplyFormatted =
      typeof totalUi === "number" && Number.isFinite(totalUi)
        ? totalUi.toLocaleString("en-US", { maximumFractionDigits: 2 })
        : (supplyRes.value.uiAmountString ?? null);

    const topHolders: TerminalHolderEntry[] = [];
    let top10Sum = 0;

    for (const acc of (largestRes.value ?? []).slice(0, 10)) {
      const uiAmount = acc.uiAmount ?? 0;
      const pct =
        typeof totalUi === "number" && totalUi > 0
          ? Math.min(100, (uiAmount / totalUi) * 100)
          : null;
      if (pct !== null) top10Sum += pct;
      topHolders.push({
        address: acc.address.toBase58(),
        amount:
          acc.uiAmountString ??
          uiAmount.toLocaleString("en-US", { maximumFractionDigits: 2 }),
        pct: pct !== null ? Math.round(pct * 100) / 100 : null,
      });
    }

    const summary: TerminalHoldersSummary = {
      status: "live",
      top10Pct:
        typeof totalUi === "number" && totalUi > 0 && topHolders.length > 0
          ? Math.min(100, Math.round(top10Sum * 100) / 100)
          : null,
      totalSupplyFormatted,
      topHolders,
      reason: null,
    };
    holdersCache.set(mintAddress, {
      value: summary,
      expiresAt: now + HOLDERS_TTL_MS,
    });
    return summary;
  } catch {
    return {
      status: "unavailable",
      top10Pct: null,
      totalSupplyFormatted: null,
      topHolders: [],
      reason: "Holder distribution temporarily unavailable from Solana RPC.",
    };
  }
}

async function fetchDeveloperAndAuthority(
  mintAddress: string,
): Promise<TerminalDeveloperInfo> {
  let creatorWallet: string | null = null;
  let source: string | null = null;
  let authoritiesRevoked: boolean | null = null;

  try {
    const db = getDb();
    const launchQuery = db.query?.nativeTokenLaunch;
    if (typeof launchQuery?.findFirst === "function") {
      const launch = await launchQuery.findFirst({
        where: and(
          eq(nativeTokenLaunch.network, "solana"),
          eq(nativeTokenLaunch.tokenMintAddress, mintAddress),
        ),
      });
      if (launch) {
        creatorWallet = launch.creatorWallet;
        source = "HAFNIR Launchpad";
        authoritiesRevoked = launch.authoritiesRevoked;
      }
    }
  } catch {
    // DB lookup optional
  }

  const now = Date.now();
  let auth = authorityCache.get(mintAddress)?.value ?? null;
  if (!auth || (authorityCache.get(mintAddress)?.expiresAt ?? 0) <= now) {
    try {
      const res = await verifySolanaTokenAuthority(mintAddress);
      auth = {
        mintAuthorityStatus: res.mintAuthorityStatus,
        freezeAuthorityStatus: res.freezeAuthorityStatus,
        tokenProgram: res.tokenProgram,
        isToken2022: res.isToken2022,
        totalSupplyFormatted: res.supply,
      };
      authorityCache.set(mintAddress, {
        value: auth,
        expiresAt: now + AUTHORITY_TTL_MS,
      });
    } catch {
      auth = null;
    }
  }

  return {
    address: creatorWallet,
    source,
    authoritiesRevoked,
    mintAuthorityStatus: auth?.mintAuthorityStatus ?? null,
    freezeAuthorityStatus: auth?.freezeAuthorityStatus ?? null,
    tokenProgram: auth?.tokenProgram ?? null,
    isToken2022: auth?.isToken2022 ?? false,
  };
}

async function fetchUserPositionSummary(
  userId: string | null | undefined,
  mintAddress: string,
): Promise<TerminalUserPosition | null> {
  if (!userId) return null;
  try {
    const db = getDb();
    if (typeof db.select !== "function") return null;
    const rows = await db
      .select({
        direction: solanaTradeExecution.direction,
        grossSolAmount: solanaTradeExecution.grossSolAmount,
        confirmedAt: solanaTradeExecution.confirmedAt,
      })
      .from(solanaTradeExecution)
      .where(
        and(
          eq(solanaTradeExecution.userId, userId),
          eq(solanaTradeExecution.tokenMint, mintAddress),
          eq(solanaTradeExecution.confirmationStatus, "confirmed"),
        ),
      )
      .orderBy(desc(solanaTradeExecution.confirmedAt))
      .limit(50);

    let totalBuySol = 0;
    let totalSellSol = 0;
    let lastTradeAtMs: number | null = null;

    for (const row of rows) {
      const solVal = Number(row.grossSolAmount) / 1_000_000_000;
      if (Number.isFinite(solVal)) {
        if (row.direction === "buy") totalBuySol += solVal;
        else totalSellSol += solVal;
      }
      if (row.confirmedAt && lastTradeAtMs === null) {
        lastTradeAtMs = row.confirmedAt.getTime();
      }
    }

    return {
      tradeCount: rows.length,
      totalBuySol,
      totalSellSol,
      lastTradeAtMs,
    };
  } catch {
    return null;
  }
}

export async function getSolanaTokenTerminalData(params: {
  mintAddress: string;
  poolAddress: string | null;
  userId?: string | null;
}): Promise<SolanaTokenTerminalData> {
  const [tradesRes, holders, developer, userPosition] = await Promise.all([
    fetchPoolTradesAndTraders(params.poolAddress),
    fetchHoldersSummary(params.mintAddress),
    fetchDeveloperAndAuthority(params.mintAddress),
    fetchUserPositionSummary(params.userId, params.mintAddress),
  ]);

  return {
    mintAddress: params.mintAddress,
    poolAddress: params.poolAddress,
    trades: tradesRes.trades,
    tradesStatus: tradesRes.status,
    topTraders: tradesRes.topTraders,
    holders,
    developer,
    userPosition,
    fetchedAt: Date.now(),
  };
}
