"use client";

import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Bookmark,
  BookmarkCheck,
  Flame,
  Loader2,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  TrendingDown,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { TokenImage } from "@/components/brand/TokenImage";
import { Badge, GlassPanel, Input } from "@/components/ui";
import { JupiterSwapPanel } from "@/features/trading/components/JupiterSwapPanel";
import {
  type BondingCurveState,
  type DexPool,
  type MarketInstrument,
  type SpotAsset,
} from "@/lib/market-engine";
import type { TradingFeatureStatus } from "@/lib/services/trading/types";
import {
  abbreviateContractAddress,
  formatCompactUsd,
  formatCount,
  formatDetailUsd as formatUsd,
  formatMarketDataFreshness,
  formatSignedPct,
  formatTrenchesTokenIdentity,
} from "../lib/trenches-card-format";
import { LiveAgeLabel } from "./LiveAgeLabel";
import { resolveContextualTradeAction } from "../lib/trenches-card-action";
import {
  getTrenchesLifecycleInfo,
  partitionTrenchesStageBuckets,
} from "../lib/trenches-lifecycle";
import { MobileTokenDetailSheet } from "./MobileTokenDetailSheet";
import { MobileTrenchesCard } from "./MobileTrenchesCard";

interface TrenchesDiscoverResponse {
  spotAssets: SpotAsset[];
  providerStatus: {
    solana: { status: "live" | "unavailable"; reason: string | null } | null;
  };
  fetchedAt: number;
}

interface TrenchesCatalogNewResponse {
  total?: number;
  items?: SpotAsset[];
  records?: Array<{
    canonicalId: string;
    tokenCreatedAt?: string | null;
    graduatedAt?: string | null;
    firstDiscoveredAt?: string | null;
  }>;
}

interface SolanaMintDetailResponse {
  canonicalId: string;
  network: "solana";
  address: string;
  primaryPool: DexPool | null;
  pools: DexPool[];
  bondingCurve: BondingCurveState | null;
  bondingCurveStatus: { status: string; reason: string | null } | null;
  fetchedAt: number;
}

interface TrenchesSectionProps {
  isAuthenticated: boolean;
  watchlistByCanonical: Map<string, string>;
  onSelectInstrument: (instrument: MarketInstrument) => void;
  onToggleWatchlist: (instrument: MarketInstrument) => void;
}

type DiscoveryView = "live" | "explorer" | "watchlist";
type PriorityPreset = "standard" | "fast" | "turbo";

const PRIORITY_FEE_SOL: Record<PriorityPreset, string> = {
  standard: "0.0005 SOL",
  fast: "0.002 SOL",
  turbo: "0.005 SOL",
};

const PRIORITY_FEE_SOL_NUM: Record<PriorityPreset, number> = {
  standard: 0.0005,
  fast: 0.002,
  turbo: 0.005,
};

const SPL_TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const SPL_TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

const TRENCHES_POLL_INTERVAL_MS = 20_000;
const TRENCHES_STALE_TIME_MS = 15_000;
const TRENCHES_SYNC_INTERVAL_MS = 60_000;
const TRENCHES_PAGE_SIZE = 12;

function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(max-width: 1023px)");
    const update = () => setIsMobile(mq.matches);
    update();
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", update);
      return () => mq.removeEventListener("change", update);
    }
    return undefined;
  }, []);

  return isMobile;
}

export function TrenchesSection({
  isAuthenticated,
  watchlistByCanonical,
  onSelectInstrument,
  onToggleWatchlist,
}: TrenchesSectionProps) {
  const queryClient = useQueryClient();
  // Top trading configuration state (Read-only preview — no live transaction signing)
  const [priority, setPriority] = useState<PriorityPreset>("fast");
  const [buyAmountSol, setBuyAmountSol] = useState("0.5");
  const [slippagePct, setSlippagePct] = useState("1");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [mevProtect, setMevProtect] = useState(true);

  // Mobile Trenches menu/settings drawer state (collapsed by default on mobile)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const isMobileViewport = useIsMobileViewport();
  const { connection } = useConnection();
  const { publicKey, connected } = useWallet();
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  // Discovery navigation state: mobile uses two-tab Bonding/Graduated switcher; desktop renders both boards simultaneously
  const [view, setView] = useState<DiscoveryView>("live");
  const [activeStage, setActiveStage] = useState<"bonding" | "graduated">("bonding");
  const [bondingPage, setBondingPage] = useState(1);
  const [graduatedPage, setGraduatedPage] = useState(1);
  const [search, setSearch] = useState("");
  const [mintInput, setMintInput] = useState("");
  const [inspectedMint, setInspectedMint] = useState<string | null>(null);
  const [inspectedAsset, setInspectedAsset] = useState<SpotAsset | null>(null);
  const [tradeDirection, setTradeDirection] = useState<"buy" | "sell">("buy");
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  const { data, isLoading: isDiscoverLoading } =
    useQuery<TrenchesDiscoverResponse>({
      queryKey: ["assets-trenches-solana", search],
      queryFn: async () => {
        const params = new URLSearchParams({
          ecosystem: "solana",
          kind: "spot",
          sort: "volume",
          limit: "30",
          sync: "false",
        });
        if (search.trim()) params.set("q", search.trim());
        const res = await fetch(`/api/markets/discover?${params.toString()}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as TrenchesDiscoverResponse;
      },
      staleTime: TRENCHES_STALE_TIME_MS,
      refetchInterval: TRENCHES_POLL_INTERVAL_MS,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: true,
    });

  // Controlled cooldown-gated background sync (60s client interval + 60s server PG lock)
  // so New and Bonding tokens stay enriched while 20s polling remains strictly read-only.
  useQuery({
    queryKey: ["assets-trenches-solana-sync"],
    queryFn: async () => {
      try {
        const res = await fetch("/api/markets/sync?network=solana", {
          method: "POST",
        });
        if (!res.ok) {
          return { ok: false, syncedAssets: 0, skippedCooldown: false };
        }
        const json = (await res.json()) as {
          ok?: boolean;
          syncedAssets?: number;
          skippedCooldown?: boolean;
        };
        if (json.ok && !json.skippedCooldown && (json.syncedAssets ?? 0) > 0) {
          void queryClient.invalidateQueries({
            queryKey: ["assets-trenches-solana"],
          });
          void queryClient.invalidateQueries({
            queryKey: ["assets-trenches-solana-new-catalog"],
          });
          void queryClient.invalidateQueries({
            queryKey: ["assets-trenches-solana-graduated-catalog"],
          });
        }
        return json;
      } catch {
        return { ok: false, syncedAssets: 0, skippedCooldown: false };
      }
    },
    staleTime: TRENCHES_SYNC_INTERVAL_MS,
    refetchInterval: TRENCHES_SYNC_INTERVAL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    retry: false,
  });

  const [bondingCatalogPage, setBondingCatalogPage] = useState(1);
  const [isLoadingOlderBonding, setIsLoadingOlderBonding] = useState(false);
  const [retainedBondingState, setRetainedBondingState] = useState<{
    searchKey: string;
    byCanonical: Map<string, SpotAsset>;
    discoveredAtByCanonical: Map<string, number>;
  }>(() => ({
    searchKey: "",
    byCanonical: new Map(),
    discoveredAtByCanonical: new Map(),
  }));

  const [graduatedCatalogPage, setGraduatedCatalogPage] = useState(1);
  const [isLoadingOlderGraduated, setIsLoadingOlderGraduated] = useState(false);
  const [retainedGraduatedState, setRetainedGraduatedState] = useState<{
    searchKey: string;
    byCanonical: Map<string, SpotAsset>;
    graduatedAtByCanonical: Map<string, number>;
  }>(() => ({
    searchKey: "",
    byCanonical: new Map(),
    graduatedAtByCanonical: new Map(),
  }));

  const [liveGraduatedOverlay, setLiveGraduatedOverlay] = useState<
    Map<
      string,
      {
        name: string | null;
        symbol: string | null;
        logoUrl: string | null;
        priceUsd: number | null;
        marketCapUsd: number | null;
        liquidityUsd: number | null;
        volume24hUsd: number | null;
        change24hPct: number | null;
        primaryPoolAddress: string | null;
        buys24h: number | null;
        sells24h: number | null;
        updatedAt: number;
      }
    >
  >(() => new Map());

  const { data: catalogNewData, isLoading: isCatalogNewLoading } =
    useQuery<TrenchesCatalogNewResponse>({
      queryKey: ["assets-trenches-solana-new-catalog", search],
      queryFn: async () => {
        const params = new URLSearchParams({
          network: "solana",
          graduated: "false",
          sort: "newest",
          limit: "60",
          sync: "false",
        });
        if (search.trim()) params.set("search", search.trim());
        const res = await fetch(`/api/markets/catalog?${params.toString()}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as TrenchesCatalogNewResponse;
      },
      staleTime: TRENCHES_STALE_TIME_MS,
      refetchInterval: TRENCHES_POLL_INTERVAL_MS,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: true,
    });

  const { data: catalogGraduatedData, isLoading: isCatalogGraduatedLoading } =
    useQuery<TrenchesCatalogNewResponse>({
      queryKey: ["assets-trenches-solana-graduated-catalog", search],
      queryFn: async () => {
        const params = new URLSearchParams({
          network: "solana",
          graduated: "true",
          sort: "newest",
          limit: "60",
          sync: "false",
        });
        if (search.trim()) params.set("search", search.trim());
        const res = await fetch(`/api/markets/catalog?${params.toString()}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as TrenchesCatalogNewResponse;
      },
      staleTime: TRENCHES_STALE_TIME_MS,
      refetchInterval: TRENCHES_POLL_INTERVAL_MS,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: true,
    });

  const liveCursorMsRef = useRef<number>(0);
  const retainedGraduatedKeysRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    retainedGraduatedKeysRef.current = new Set(
      retainedGraduatedState.byCanonical.keys(),
    );
  }, [retainedGraduatedState.byCanonical]);

  // Lightweight 5s incremental live-delta sync for real-time buys/sells, volume, curve progress, and price updates
  useQuery({
    queryKey: ["assets-trenches-solana-live-deltas"],
    queryFn: async () => {
      try {
        const res = await fetch(
          `/api/markets/live?network=solana&since=${liveCursorMsRef.current}`,
          { cache: "no-store" },
        );
        if (!res.ok) return { updates: [] };
        const json = (await res.json()) as {
          serverTimeMs?: number;
          updates?: Array<{
            address: string;
            name?: string | null;
            symbol?: string | null;
            logoUrl?: string | null;
            priceUsd: number | null;
            marketCapUsd: number | null;
            liquidityUsd: number | null;
            volume24hUsd: number | null;
            change24hPct: number | null;
            bondingCurveProgressPct?: number | null;
            graduated?: boolean;
            primaryPoolAddress?: string | null;
            buys24h: number | null;
            sells24h: number | null;
            observedAtMs: number;
          }>;
        };
        if (typeof json.serverTimeMs === "number" && json.serverTimeMs > 0) {
          liveCursorMsRef.current = Math.max(0, json.serverTimeMs - 1_000);
        }
        const updates = json.updates ?? [];
        if (updates.length > 0) {
          let sawGraduationOrNewMint = false;
          let sawNewGraduatedMint = false;
          setRetainedBondingState((prev) => {
            let changed = false;
            const nextByCanonical = new Map(prev.byCanonical);
            for (const u of updates) {
              const cid = `spot:solana:${u.address}`;
              if (u.graduated === true && !retainedGraduatedKeysRef.current.has(cid)) {
                sawNewGraduatedMint = true;
              }
              const existing = nextByCanonical.get(cid);
              if (!existing) {
                if (!u.graduated) {
                  sawGraduationOrNewMint = true;
                }
                continue;
              }
              const hasHigherActivity =
                (u.buys24h ?? 0) > (existing.buys24h ?? 0) ||
                (u.sells24h ?? 0) > (existing.sells24h ?? 0);
              if (
                !hasHigherActivity &&
                u.observedAtMs < (existing.updatedAt ?? 0)
              ) {
                continue;
              }
              if (u.graduated === true && !existing.graduated) {
                sawGraduationOrNewMint = true;
                nextByCanonical.delete(cid);
                changed = true;
                continue;
              }
              changed = true;
              const nextCurve =
                u.bondingCurveProgressPct !== undefined &&
                u.bondingCurveProgressPct !== null &&
                Number.isFinite(u.bondingCurveProgressPct)
                  ? {
                      program: "pump-fun" as const,
                      progressPct: u.bondingCurveProgressPct,
                      virtualSolReserves:
                        existing.bondingCurve?.virtualSolReserves ?? "0",
                      virtualTokenReserves:
                        existing.bondingCurve?.virtualTokenReserves ?? "0",
                      realSolReserves:
                        existing.bondingCurve?.realSolReserves ?? null,
                      realTokenReserves:
                        existing.bondingCurve?.realTokenReserves ?? null,
                      graduated: Boolean(u.graduated ?? existing.graduated),
                      pumpSwapPoolAddress:
                        u.primaryPoolAddress ??
                        existing.bondingCurve?.pumpSwapPoolAddress ??
                        null,
                      updatedAt: u.observedAtMs,
                    }
                  : existing.bondingCurve;

              const resolvedBondName =
                u.name && u.name !== "Unknown Token" && existing.name === "Unknown Token"
                  ? u.name
                  : existing.name;
              const resolvedBondSymbol =
                u.symbol && u.symbol !== "UNKNOWN" && existing.symbol === "UNKNOWN"
                  ? u.symbol
                  : existing.symbol;
              const resolvedBondLogoUrl = u.logoUrl ?? existing.metadata?.logoUrl ?? null;

              nextByCanonical.set(cid, {
                ...existing,
                name: resolvedBondName,
                symbol: resolvedBondSymbol,
                metadata: {
                  ...existing.metadata,
                  logoUrl: resolvedBondLogoUrl,
                },
                priceUsd: u.priceUsd ?? existing.priceUsd,
                marketCapUsd: u.marketCapUsd ?? existing.marketCapUsd ?? null,
                liquidityUsd: u.liquidityUsd ?? existing.liquidityUsd,
                volume24hUsd: u.volume24hUsd ?? existing.volume24hUsd,
                change24hPct: u.change24hPct ?? existing.change24hPct,
                bondingCurve: nextCurve,
                buys24h: u.buys24h ?? existing.buys24h ?? null,
                sells24h: u.sells24h ?? existing.sells24h ?? null,
                updatedAt: u.observedAtMs,
              });
            }
            return changed ? { ...prev, byCanonical: nextByCanonical } : prev;
          });
          setRetainedGraduatedState((prev) => {
            let changed = false;
            const nextByCanonical = new Map(prev.byCanonical);
            for (const u of updates) {
              if (!u.graduated) continue;
              const cid = `spot:solana:${u.address}`;
              const existing = nextByCanonical.get(cid);
              if (!existing) continue;
              const resolvedName =
                u.name && u.name !== "Unknown Token" && existing.name === "Unknown Token"
                  ? u.name
                  : existing.name;
              const resolvedSymbol =
                u.symbol && u.symbol !== "UNKNOWN" && existing.symbol === "UNKNOWN"
                  ? u.symbol
                  : existing.symbol;
              const resolvedLogoUrl = u.logoUrl ?? existing.metadata?.logoUrl ?? null;
              const hasHigherActivity =
                (u.buys24h ?? 0) > (existing.buys24h ?? 0) ||
                (u.sells24h ?? 0) > (existing.sells24h ?? 0);
              const hasNewerMetrics =
                hasHigherActivity || u.observedAtMs >= (existing.updatedAt ?? 0);
              if (
                resolvedName !== existing.name ||
                resolvedSymbol !== existing.symbol ||
                resolvedLogoUrl !== (existing.metadata?.logoUrl ?? null) ||
                (u.primaryPoolAddress && u.primaryPoolAddress !== existing.primaryPoolAddress) ||
                hasNewerMetrics
              ) {
                changed = true;
                nextByCanonical.set(cid, {
                  ...existing,
                  name: resolvedName,
                  symbol: resolvedSymbol,
                  primaryPoolAddress: u.primaryPoolAddress ?? existing.primaryPoolAddress,
                  priceUsd: hasNewerMetrics
                    ? (u.priceUsd ?? existing.priceUsd)
                    : existing.priceUsd,
                  marketCapUsd: hasNewerMetrics
                    ? (u.marketCapUsd ?? existing.marketCapUsd ?? null)
                    : (existing.marketCapUsd ?? null),
                  liquidityUsd: hasNewerMetrics
                    ? (u.liquidityUsd ?? existing.liquidityUsd)
                    : existing.liquidityUsd,
                  volume24hUsd: hasNewerMetrics
                    ? (u.volume24hUsd ?? existing.volume24hUsd)
                    : existing.volume24hUsd,
                  change24hPct: hasNewerMetrics
                    ? (u.change24hPct ?? existing.change24hPct)
                    : existing.change24hPct,
                  buys24h: u.buys24h ?? existing.buys24h ?? null,
                  sells24h: u.sells24h ?? existing.sells24h ?? null,
                  metadata: {
                    ...existing.metadata,
                    logoUrl: resolvedLogoUrl,
                  },
                  updatedAt: Math.max(existing.updatedAt ?? 0, u.observedAtMs),
                });
              }
            }
            return changed ? { ...prev, byCanonical: nextByCanonical } : prev;
          });
          setLiveGraduatedOverlay((prev) => {
            let changed = false;
            const next = new Map(prev);
            for (const u of updates) {
              if (!u.graduated) continue;
              const cid = `spot:solana:${u.address}`;
              const existing = next.get(cid);
              const hasHigherActivity =
                (u.buys24h ?? 0) > (existing?.buys24h ?? 0) ||
                (u.sells24h ?? 0) > (existing?.sells24h ?? 0);
              if (
                existing &&
                !hasHigherActivity &&
                u.observedAtMs < existing.updatedAt
              ) {
                continue;
              }
              changed = true;
              next.set(cid, {
                name:
                  u.name && u.name !== "Unknown Token"
                    ? u.name
                    : (existing?.name ?? null),
                symbol:
                  u.symbol && u.symbol !== "UNKNOWN"
                    ? u.symbol
                    : (existing?.symbol ?? null),
                logoUrl: u.logoUrl ?? existing?.logoUrl ?? null,
                priceUsd: u.priceUsd ?? existing?.priceUsd ?? null,
                marketCapUsd: u.marketCapUsd ?? existing?.marketCapUsd ?? null,
                liquidityUsd: u.liquidityUsd ?? existing?.liquidityUsd ?? null,
                volume24hUsd: u.volume24hUsd ?? existing?.volume24hUsd ?? null,
                change24hPct: u.change24hPct ?? existing?.change24hPct ?? null,
                primaryPoolAddress:
                  u.primaryPoolAddress ?? existing?.primaryPoolAddress ?? null,
                buys24h: u.buys24h ?? existing?.buys24h ?? null,
                sells24h: u.sells24h ?? existing?.sells24h ?? null,
                updatedAt: u.observedAtMs,
              });
            }
            return changed ? next : prev;
          });
          if (sawGraduationOrNewMint || sawNewGraduatedMint) {
            if (sawGraduationOrNewMint) {
              void queryClient.invalidateQueries({
                queryKey: ["assets-trenches-solana-new-catalog"],
              });
            }
            void queryClient.invalidateQueries({
              queryKey: ["assets-trenches-solana-graduated-catalog"],
            });
            void queryClient.invalidateQueries({
              queryKey: ["assets-trenches-solana-intelligence"],
            });
          }
        }
        return json;
      } catch {
        return { updates: [] };
      }
    },
    staleTime: 4_000,
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
  });

  const { data: intelligenceData } = useQuery<{
    events?: Array<{
      id: string;
      kind:
        | "launch"
        | "buy"
        | "sell"
        | "milestone_50"
        | "milestone_80"
        | "graduation";
      mint: string | null;
      symbol: string | null;
      name: string | null;
      txSignature: string | null;
      timestampMs: number;
    }>;
  }>({
    queryKey: ["assets-trenches-solana-intelligence"],
    queryFn: async () => {
      const res = await fetch("/api/markets/intelligence?limit=10", {
        cache: "no-store",
      });
      if (!res.ok) return { events: [] };
      return (await res.json()) as {
        events?: Array<{
          id: string;
          kind:
            | "launch"
            | "buy"
            | "sell"
            | "milestone_50"
            | "milestone_80"
            | "graduation";
          mint: string | null;
          symbol: string | null;
          name: string | null;
          txSignature: string | null;
          timestampMs: number;
        }>;
      };
    },
    staleTime: 8_000,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
  });

  const clientTradingFlagEnabled =
    process.env.NEXT_PUBLIC_SOLANA_TRADING_ENABLED?.trim().toLowerCase() ===
    "true";

  const { data: mobileTradeStatus } = useQuery<TradingFeatureStatus>({
    queryKey: ["solana-trade-status"],
    queryFn: async () => {
      const res = await fetch("/api/trade/status");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as TradingFeatureStatus;
    },
    enabled: isMobileViewport,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const { data: mobileBalances, isLoading: isLoadingMobileBalances } = useQuery<{
    solBalance: number | null;
    tokenBalances: Map<string, number>;
  }>({
    queryKey: ["mobile-trenches-wallet-balances", publicKey?.toBase58() ?? null],
    queryFn: async () => {
      const tokenBalances = new Map<string, number>();
      if (!publicKey || !connection) {
        return { solBalance: null, tokenBalances };
      }

      let solBalance: number | null = null;
      if (typeof connection.getBalance === "function") {
        try {
          const lamports = await connection.getBalance(publicKey);
          solBalance = Number(lamports) / 1_000_000_000;
        } catch {
          solBalance = null;
        }
      }

      if (typeof connection.getParsedTokenAccountsByOwner === "function") {
        const programIds = [SPL_TOKEN_PROGRAM_ID, SPL_TOKEN_2022_PROGRAM_ID];
        const results = await Promise.allSettled(
          programIds.map((pid) =>
            connection.getParsedTokenAccountsByOwner(publicKey, {
              programId: new PublicKey(pid),
            }),
          ),
        );
        for (const res of results) {
          if (res.status !== "fulfilled") continue;
          for (const acc of res.value.value) {
            const parsed = acc.account.data as {
              parsed?: {
                info?: {
                  mint?: string;
                  tokenAmount?: { uiAmount?: number | null };
                };
              };
            };
            const mint = parsed?.parsed?.info?.mint;
            const uiAmount = parsed?.parsed?.info?.tokenAmount?.uiAmount;
            if (
              typeof mint === "string" &&
              typeof uiAmount === "number" &&
              Number.isFinite(uiAmount)
            ) {
              tokenBalances.set(mint, (tokenBalances.get(mint) ?? 0) + uiAmount);
            }
          }
        }
      }

      return { solBalance, tokenBalances };
    },
    enabled: Boolean(isMobileViewport && connected && publicKey),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });

  const { data: mintDetail, isLoading: loadingMint } =
    useQuery<SolanaMintDetailResponse>({
      queryKey: ["trenches-mint-inspect", inspectedMint],
      queryFn: async () => {
        const res = await fetch(
          `/api/markets/assets/solana/${encodeURIComponent(inspectedMint!)}`,
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as SolanaMintDetailResponse;
      },
      enabled: Boolean(inspectedMint),
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    });

  useEffect(() => {
    const normalizedSearch = search.trim();
    setRetainedBondingState((prev) => {
      const isNewSearch = prev.searchKey !== normalizedSearch;
      const nextByCanonical = isNewSearch
        ? new Map<string, SpotAsset>()
        : new Map(prev.byCanonical);
      const nextDiscovered = isNewSearch
        ? new Map<string, number>()
        : new Map(prev.discoveredAtByCanonical);

      for (const item of catalogNewData?.items ?? []) {
        if (!item.graduated) {
          nextByCanonical.set(item.canonicalId, item);
        } else {
          nextByCanonical.delete(item.canonicalId);
        }
      }
      for (const rec of catalogNewData?.records ?? []) {
        const tsRaw =
          rec.graduatedAt ?? rec.tokenCreatedAt ?? rec.firstDiscoveredAt;
        if (!tsRaw) continue;
        const ms = Date.parse(tsRaw);
        if (Number.isFinite(ms)) {
          nextDiscovered.set(rec.canonicalId, ms);
        }
      }
      for (const gradItem of catalogGraduatedData?.items ?? []) {
        if (gradItem.graduated) {
          nextByCanonical.delete(gradItem.canonicalId);
        }
      }
      for (const spot of data?.spotAssets ?? []) {
        if (spot.graduated) {
          nextByCanonical.delete(spot.canonicalId);
        }
      }

      return {
        searchKey: normalizedSearch,
        byCanonical: nextByCanonical,
        discoveredAtByCanonical: nextDiscovered,
      };
    });
    if (retainedBondingState.searchKey !== normalizedSearch) {
      setBondingCatalogPage(1);
    }
  }, [
    search,
    catalogNewData?.items,
    catalogNewData?.records,
    catalogGraduatedData?.items,
    data?.spotAssets,
    retainedBondingState.searchKey,
  ]);

  const hasMoreOlderBonding =
    (catalogNewData?.total ?? 0) > retainedBondingState.byCanonical.size;

  async function loadMoreOlderBonding() {
    if (isLoadingOlderBonding || !hasMoreOlderBonding) return;
    const nextPage = bondingCatalogPage + 1;
    setIsLoadingOlderBonding(true);
    try {
      const params = new URLSearchParams({
        network: "solana",
        graduated: "false",
        sort: "newest",
        page: String(nextPage),
        limit: "60",
        sync: "false",
      });
      if (search.trim()) params.set("search", search.trim());
      const res = await fetch(`/api/markets/catalog?${params.toString()}`);
      if (!res.ok) return;
      const json = (await res.json()) as TrenchesCatalogNewResponse;
      setRetainedBondingState((prev) => {
        const nextByCanonical = new Map(prev.byCanonical);
        const nextDiscovered = new Map(prev.discoveredAtByCanonical);
        for (const item of json.items ?? []) {
          if (!item.graduated) {
            nextByCanonical.set(item.canonicalId, item);
          }
        }
        for (const rec of json.records ?? []) {
          if (!rec.firstDiscoveredAt) continue;
          const ms = Date.parse(rec.firstDiscoveredAt);
          if (Number.isFinite(ms)) {
            nextDiscovered.set(rec.canonicalId, ms);
          }
        }
        return {
          ...prev,
          byCanonical: nextByCanonical,
          discoveredAtByCanonical: nextDiscovered,
        };
      });
      setBondingCatalogPage(nextPage);
    } finally {
      setIsLoadingOlderBonding(false);
    }
  }

  const catalogDiscoveredAtByCanonical = useMemo(() => {
    const map = new Map<string, number>(
      retainedBondingState.discoveredAtByCanonical,
    );
      for (const rec of [
        ...(catalogNewData?.records ?? []),
        ...(catalogGraduatedData?.records ?? []),
      ]) {
        const tsRaw =
          rec.graduatedAt ?? rec.tokenCreatedAt ?? rec.firstDiscoveredAt;
        if (!tsRaw) continue;
        const ms = Date.parse(tsRaw);
        if (Number.isFinite(ms)) {
          map.set(rec.canonicalId, ms);
        }
      }
    return map;
  }, [
    retainedBondingState.discoveredAtByCanonical,
    catalogNewData?.records,
    catalogGraduatedData?.records,
  ]);

  useEffect(() => {
    const normalizedSearch = search.trim();
    setRetainedGraduatedState((prev) => {
      const isNewSearch = prev.searchKey !== normalizedSearch;
      const nextByCanonical = isNewSearch
        ? new Map<string, SpotAsset>()
        : new Map(prev.byCanonical);
      const nextGraduatedAt = isNewSearch
        ? new Map<string, number>()
        : new Map(prev.graduatedAtByCanonical);

      for (const item of catalogGraduatedData?.items ?? []) {
        if (item.graduated) {
          nextByCanonical.set(item.canonicalId, item);
        } else {
          nextByCanonical.delete(item.canonicalId);
        }
      }
      for (const rec of catalogGraduatedData?.records ?? []) {
        if (!rec.graduatedAt) continue;
        const ms = Date.parse(rec.graduatedAt);
        if (Number.isFinite(ms)) {
          nextGraduatedAt.set(rec.canonicalId, ms);
        }
      }

      return {
        searchKey: normalizedSearch,
        byCanonical: nextByCanonical,
        graduatedAtByCanonical: nextGraduatedAt,
      };
    });
    if (retainedGraduatedState.searchKey !== normalizedSearch) {
      setGraduatedCatalogPage(1);
    }
  }, [
    search,
    catalogGraduatedData?.items,
    catalogGraduatedData?.records,
    retainedGraduatedState.searchKey,
  ]);

  const hasMoreOlderGraduated =
    (catalogGraduatedData?.total ?? 0) > retainedGraduatedState.byCanonical.size;

  async function loadMoreOlderGraduated() {
    if (isLoadingOlderGraduated || !hasMoreOlderGraduated) return;
    const nextPage = graduatedCatalogPage + 1;
    setIsLoadingOlderGraduated(true);
    try {
      const params = new URLSearchParams({
        network: "solana",
        graduated: "true",
        sort: "newest",
        page: String(nextPage),
        limit: "60",
        sync: "false",
      });
      if (search.trim()) params.set("search", search.trim());
      const res = await fetch(`/api/markets/catalog?${params.toString()}`);
      if (!res.ok) return;
      const json = (await res.json()) as TrenchesCatalogNewResponse;
      setRetainedGraduatedState((prev) => {
        const nextByCanonical = new Map(prev.byCanonical);
        const nextGraduatedAt = new Map(prev.graduatedAtByCanonical);
        for (const item of json.items ?? []) {
          if (item.graduated) {
            nextByCanonical.set(item.canonicalId, item);
          }
        }
        for (const rec of json.records ?? []) {
          if (!rec.graduatedAt) continue;
          const ms = Date.parse(rec.graduatedAt);
          if (Number.isFinite(ms)) {
            nextGraduatedAt.set(rec.canonicalId, ms);
          }
        }
        return {
          ...prev,
          byCanonical: nextByCanonical,
          graduatedAtByCanonical: nextGraduatedAt,
        };
      });
      setGraduatedCatalogPage(nextPage);
    } finally {
      setIsLoadingOlderGraduated(false);
    }
  }

  const catalogGraduatedAtByCanonical = useMemo(() => {
    const map = new Map<string, number>(
      retainedGraduatedState.graduatedAtByCanonical,
    );
    for (const rec of catalogGraduatedData?.records ?? []) {
      if (!rec.graduatedAt) continue;
      const ms = Date.parse(rec.graduatedAt);
      if (Number.isFinite(ms)) {
        map.set(rec.canonicalId, ms);
      }
    }
    return map;
  }, [
    retainedGraduatedState.graduatedAtByCanonical,
    catalogGraduatedData?.records,
  ]);

  const retainedCatalogNewAssets = useMemo(() => {
    if (retainedBondingState.byCanonical.size > 0) {
      return Array.from(retainedBondingState.byCanonical.values());
    }
    return catalogNewData?.items ?? [];
  }, [retainedBondingState.byCanonical, catalogNewData?.items]);

  const retainedCatalogGraduatedAssets = useMemo(() => {
    if (retainedGraduatedState.byCanonical.size > 0) {
      return Array.from(retainedGraduatedState.byCanonical.values());
    }
    return catalogGraduatedData?.items ?? [];
  }, [retainedGraduatedState.byCanonical, catalogGraduatedData?.items]);

  const applyGraduatedLiveOverlay = (assets: SpotAsset[]): SpotAsset[] => {
    if (liveGraduatedOverlay.size === 0) return assets;
    return assets.map((asset) => {
      const overlay = liveGraduatedOverlay.get(asset.canonicalId);
      if (!overlay) return asset;
      const hasHigherActivity =
        (overlay.buys24h ?? 0) > (asset.buys24h ?? 0) ||
        (overlay.sells24h ?? 0) > (asset.sells24h ?? 0);
      if (!hasHigherActivity && overlay.updatedAt < (asset.updatedAt ?? 0)) {
        return asset;
      }
      return {
        ...asset,
        name:
          overlay.name &&
          overlay.name !== "Unknown Token" &&
          asset.name === "Unknown Token"
            ? overlay.name
            : asset.name,
        symbol:
          overlay.symbol &&
          overlay.symbol !== "UNKNOWN" &&
          asset.symbol === "UNKNOWN"
            ? overlay.symbol
            : asset.symbol,
        metadata: {
          ...asset.metadata,
          logoUrl: overlay.logoUrl ?? asset.metadata?.logoUrl ?? null,
        },
        priceUsd: overlay.priceUsd ?? asset.priceUsd,
        marketCapUsd: overlay.marketCapUsd ?? asset.marketCapUsd ?? null,
        liquidityUsd: overlay.liquidityUsd ?? asset.liquidityUsd,
        volume24hUsd: overlay.volume24hUsd ?? asset.volume24hUsd,
        change24hPct: overlay.change24hPct ?? asset.change24hPct,
        primaryPoolAddress:
          overlay.primaryPoolAddress ?? asset.primaryPoolAddress,
        buys24h: overlay.buys24h ?? asset.buys24h ?? null,
        sells24h: overlay.sells24h ?? asset.sells24h ?? null,
        updatedAt: Math.max(asset.updatedAt ?? 0, overlay.updatedAt),
      };
    });
  };

  const stageBuckets = useMemo(
    () =>
      partitionTrenchesStageBuckets({
        discoverAssets: applyGraduatedLiveOverlay(data?.spotAssets ?? []),
        catalogNewAssets: retainedCatalogNewAssets,
        catalogGraduatedAssets: applyGraduatedLiveOverlay(
          retainedCatalogGraduatedAssets,
        ),
        catalogDiscoveredAtByCanonical,
        catalogGraduatedAtByCanonical,
        watchlistByCanonical,
        onlyWatchlist: view === "watchlist",
      }),
    [
      data?.spotAssets,
      retainedCatalogNewAssets,
      retainedCatalogGraduatedAssets,
      liveGraduatedOverlay,
      catalogDiscoveredAtByCanonical,
      catalogGraduatedAtByCanonical,
      watchlistByCanonical,
      view,
    ],
  );

  const bondingView = useMemo(() => {
    const items = stageBuckets.bonding;
    const totalCount = items.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / TRENCHES_PAGE_SIZE));
    const page = Math.min(bondingPage, totalPages);
    const pageItems = items.slice(
      (page - 1) * TRENCHES_PAGE_SIZE,
      page * TRENCHES_PAGE_SIZE,
    );
    return {
      items,
      pageItems,
      totalCount,
      page,
      totalPages,
      isLoading:
        isDiscoverLoading && isCatalogNewLoading && totalCount === 0,
      emptyMessage:
        view === "watchlist"
          ? "No bonding-curve tokens in your watchlist yet."
          : "No active bonding-curve markets match the current filter.",
    };
  }, [
    stageBuckets.bonding,
    bondingPage,
    isDiscoverLoading,
    isCatalogNewLoading,
    view,
  ]);

  const graduatedView = useMemo(() => {
    const items = stageBuckets.graduated;
    const totalCount = items.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / TRENCHES_PAGE_SIZE));
    const page = Math.min(graduatedPage, totalPages);
    const pageItems = items.slice(
      (page - 1) * TRENCHES_PAGE_SIZE,
      page * TRENCHES_PAGE_SIZE,
    );
    return {
      items,
      pageItems,
      totalCount,
      page,
      totalPages,
      isLoading:
        isDiscoverLoading && isCatalogGraduatedLoading && totalCount === 0,
      emptyMessage:
        view === "watchlist"
          ? "No graduated tokens in your watchlist yet."
          : "No verified graduated markets match the current filter.",
    };
  }, [
    stageBuckets.graduated,
    graduatedPage,
    isDiscoverLoading,
    isCatalogGraduatedLoading,
    view,
  ]);

  const activeAsset =
    inspectedAsset ??
    bondingView.pageItems[0] ??
    graduatedView.pageItems[0] ??
    null;
  const showSideInspector = inspectorOpen && Boolean(activeAsset);

  const openTokenInspector = (
    asset: SpotAsset,
    direction?: "buy" | "sell",
  ) => {
    setInspectedAsset(asset);
    setInspectedMint(asset.address);
    if (direction) {
      setTradeDirection(direction);
    }
    if (isMobileViewport) {
      setMobileDetailOpen(true);
    } else {
      setInspectorOpen(true);
    }
    setActionFeedback(null);
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Top Compact Trading Controls Bar */}
      <GlassPanel padding="md" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <Flame className="h-4 w-4 text-[#19e6a2]" />
            <span className="text-sm font-semibold text-[#f4f8fa]">
              Solana Trenches
            </span>
            <Badge variant="silver" className="hidden sm:inline-flex">
              Read-Only Config
            </Badge>
            <span className="font-mono text-[10px] text-[#8fa3ae] md:hidden">
              {buyAmountSol} SOL
            </span>
          </div>

          {/* Dedicated Mobile Trenches Menu / Settings Toggle */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-expanded={mobileMenuOpen}
            aria-controls="trenches-controls-menu"
            aria-label="Toggle Trenches menu and settings"
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-[#d2e2eb] hover:text-[#f4f8fa] md:hidden cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#19e6a2]" />
            <span>{mobileMenuOpen ? "Close Menu" : "Trenches Menu"}</span>
          </button>

          <div className="hidden flex-wrap items-center gap-2 md:flex">
            {/* Priority Fee Presets */}
            <div className="flex items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.025] p-1">
              {(["standard", "fast", "turbo"] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setPriority(preset)}
                  className={`rounded-lg px-2 py-1 text-[11px] font-medium capitalize transition-colors cursor-pointer ${
                    priority === preset
                      ? "bg-[#19e6a2]/16 text-[#84fbe0]"
                      : "text-[#96aab6] hover:text-[#f4f8fa]"
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>

            {/* Buy Amount Presets */}
            <div className="flex items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.025] p-1">
              {["0.1", "0.5", "1", "5"].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setBuyAmountSol(amt)}
                  className={`rounded-lg px-2 py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                    buyAmountSol === amt
                      ? "bg-[#19e6a2]/16 text-[#84fbe0]"
                      : "text-[#96aab6] hover:text-[#f4f8fa]"
                  }`}
                >
                  {amt} SOL
                </button>
              ))}
            </div>

            {/* Slippage Presets */}
            <div className="flex items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.025] p-1">
              {["0.5", "1", "3", "5"].map((slip) => (
                <button
                  key={slip}
                  type="button"
                  onClick={() => setSlippagePct(slip)}
                  className={`rounded-lg px-2 py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                    slippagePct === slip
                      ? "bg-[#19e6a2]/16 text-[#84fbe0]"
                      : "text-[#96aab6] hover:text-[#f4f8fa]"
                  }`}
                >
                  {slip}%
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.03] px-2.5 py-1.5 text-[11px] text-[#c8d6de] hover:text-[#f4f8fa] cursor-pointer"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Settings</span>
            </button>
          </div>
        </div>

        {showAdvanced ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3 text-xs text-[#96aab6]">
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2">
                <span className="font-mono text-[11px]">Custom SOL:</span>
                <input
                  type="number"
                  min="0.01"
                  step="0.1"
                  value={buyAmountSol}
                  onChange={(e) => setBuyAmountSol(e.target.value)}
                  className="w-20 rounded-lg border border-white/[0.1] bg-[#0a1317] px-2 py-1 font-mono text-base md:text-xs text-[#f4f8fa]"
                />
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={mevProtect}
                  onChange={(e) => setMevProtect(e.target.checked)}
                  className="accent-[#19e6a2]"
                />
                <span>MEV / Jito Protection (Preview)</span>
              </label>
            </div>
            <span className="font-mono text-[11px] text-[#5e727e]">
              Priority: {PRIORITY_FEE_SOL[priority]} · Slippage: {slippagePct}%
            </span>
          </div>
        ) : null}

        {/* Collapsible on Mobile (< md), Always Visible on Desktop (md+) */}
        <div
          id="trenches-controls-menu"
          className={
            mobileMenuOpen
              ? "flex flex-col gap-3"
              : "hidden md:flex md:flex-col md:gap-3"
          }
        >
          {/* Mobile-only Trading Config Presets inside expanded menu */}
          <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3 md:hidden">
            {(["standard", "fast", "turbo"] as const).map((preset) => (
              <button
                key={`m-${preset}`}
                type="button"
                onClick={() => setPriority(preset)}
                className={`rounded-lg px-2 py-1 text-[11px] font-medium capitalize cursor-pointer ${
                  priority === preset
                    ? "bg-[#19e6a2]/16 text-[#84fbe0]"
                    : "border border-white/[0.08] text-[#96aab6]"
                }`}
              >
                {preset}
              </button>
            ))}
            {["0.1", "0.5", "1", "5"].map((amt) => (
              <button
                key={`m-${amt}`}
                type="button"
                onClick={() => setBuyAmountSol(amt)}
                className={`rounded-lg px-2 py-1 font-mono text-[11px] cursor-pointer ${
                  buyAmountSol === amt
                    ? "bg-[#19e6a2]/16 text-[#84fbe0]"
                    : "border border-white/[0.08] text-[#96aab6]"
                }`}
              >
                {amt} SOL
              </button>
            ))}
            {["0.5", "1", "3", "5"].map((slip) => (
              <button
                key={`m-s-${slip}`}
                type="button"
                onClick={() => setSlippagePct(slip)}
                className={`rounded-lg px-2 py-1 font-mono text-[11px] cursor-pointer ${
                  slippagePct === slip
                    ? "bg-[#19e6a2]/16 text-[#84fbe0]"
                    : "border border-white/[0.08] text-[#96aab6]"
                }`}
              >
                {slip}%
              </button>
            ))}
          </div>

          {/* Discovery View Selector: Live Tokens | Explorer | Watchlist */}
          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-white/[0.06] pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "live", label: "Live Tokens" },
                { id: "explorer", label: "Explorer" },
                { id: "watchlist", label: "Watchlist" },
              ] as const
            ).map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => setView(v.id)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  view === v.id
                    ? "border border-white/[0.2] bg-white/[0.08] text-[#f4f8fa]"
                    : "border border-transparent text-[#8fa3ae] hover:text-[#f4f8fa]"
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>
          </div>
        </div>

        {/* Search + On-Demand Mint Lookup */}
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5e727e]" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setBondingPage(1);
                setGraduatedPage(1);
              }}
              placeholder="Filter Solana tokens..."
              className="pl-8 text-base md:text-xs"
              aria-label="Filter Trenches tokens"
            />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (mintInput.trim()) {
                setInspectedMint(mintInput.trim());
                setView("explorer");
              }
            }}
            className="flex items-center gap-2"
          >
            <Input
              value={mintInput}
              onChange={(e) => setMintInput(e.target.value)}
              placeholder="Paste SPL mint address for bonding-curve PDA..."
              className="font-mono text-base md:text-xs"
              aria-label="Inspect Solana SPL mint"
            />
            <button
              type="submit"
              className="shrink-0 rounded-xl border border-[#19e6a2]/40 bg-[#19e6a2]/16 px-3.5 py-2 text-xs font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/22 cursor-pointer"
            >
              Inspect
            </button>
          </form>
        </div>

        <div className="flex items-start gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-[11px] text-[#96aab6]">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#f6cb78]" />
          <span>
            Real-time pre-graduation streaming is not enabled.{" "}
            <strong className="text-[#d2e2eb]">Graduated</strong> surfaces live
            PumpSwap pools via CoinGecko Onchain;{" "}
            <strong className="text-[#d2e2eb]">Explorer</strong> decodes any SPL
            mint&apos;s Pump.fun bonding-curve account on demand.
          </span>
        </div>

        {actionFeedback ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[#19e6a2]/30 bg-[#19e6a2]/8 px-3 py-2 text-xs text-[#84fbe0]">
            <span>{actionFeedback}</span>
            <button
              type="button"
              onClick={() => setActionFeedback(null)}
              className="text-[11px] underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        ) : null}
      </GlassPanel>

      {/* Main Responsive Workspace: Token Discovery (left) + Contextual Inspector (right on xl+) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div
          className={`flex flex-col gap-3 ${showSideInspector ? "xl:col-span-8" : "xl:col-span-12"}`}
        >
          {view === "explorer" && inspectedMint ? (
            <GlassPanel padding="md" className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-mono text-xs text-[#d2e2eb] truncate">
                  Explorer Mint: {inspectedMint}
                </p>
                {mintDetail?.bondingCurve ? (
                  <Badge
                    variant={
                      mintDetail.bondingCurve.graduated ? "emerald" : "warning"
                    }
                  >
                    {mintDetail.bondingCurve.graduated
                      ? "Graduated · PumpSwap"
                      : `Bonding · ${mintDetail.bondingCurve.progressPct}%`}
                  </Badge>
                ) : null}
              </div>

              {loadingMint ? (
                <div className="flex items-center gap-2 py-4 text-xs text-[#96aab6]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#19e6a2]" />
                  <span>Decoding Pump.fun bonding-curve PDA...</span>
                </div>
              ) : mintDetail?.bondingCurve ? (
                <div className="space-y-2.5">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                    <div
                      className="h-full rounded-full bg-[#19e6a2]"
                      style={{
                        width: `${Math.min(100, Math.max(0, mintDetail.bondingCurve.progressPct))}%`,
                      }}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3 font-mono text-[11px] sm:grid-cols-4">
                    <div>
                      <span className="text-[#5e727e]">Progress: </span>
                      <span className="text-[#84fbe0]">
                        {mintDetail.bondingCurve.progressPct}%
                      </span>
                    </div>
                    <div>
                      <span className="text-[#5e727e]">Virtual SOL: </span>
                      <span className="text-[#f4f8fa]">
                        {mintDetail.bondingCurve.virtualSolReserves}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#5e727e]">Real Tokens: </span>
                      <span className="text-[#f4f8fa]">
                        {mintDetail.bondingCurve.realTokenReserves ?? "—"}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#5e727e]">PumpSwap: </span>
                      <span className="text-[#6ff7cb]">
                        {mintDetail.bondingCurve.pumpSwapPoolAddress
                          ? `${mintDetail.bondingCurve.pumpSwapPoolAddress.slice(0, 10)}...`
                          : "Pending"}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[#96aab6]">
                  {mintDetail?.bondingCurveStatus?.reason ??
                    "No Pump.fun bonding curve found for this mint."}
                </p>
              )}
            </GlassPanel>
          ) : null}

          {intelligenceData?.events && intelligenceData.events.length > 0 ? (
            <div
              data-testid="trenches-intelligence-feed"
              className="flex items-center gap-2 overflow-x-auto rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-1.5 text-[11px]"
            >
              <span className="shrink-0 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#19e6a2]">
                Live Feed
              </span>
              <div className="flex items-center gap-2">
                {intelligenceData.events.slice(0, 8).map((ev) => {
                  const label =
                    ev.kind === "launch"
                      ? "NEW"
                      : ev.kind === "buy"
                        ? "BUY"
                        : ev.kind === "sell"
                          ? "SELL"
                          : ev.kind === "milestone_50"
                            ? "50% CURVE"
                            : ev.kind === "milestone_80"
                              ? "80% CURVE"
                              : "GRADUATED";
                  const tone =
                    ev.kind === "sell"
                      ? "text-[#f25f6b]"
                      : ev.kind === "graduation" || ev.kind === "milestone_80"
                        ? "text-[#84fbe0]"
                        : "text-[#19e6a2]";
                  return (
                    <span
                      key={ev.id}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-white/[0.06] bg-black/30 px-2 py-0.5 font-mono text-[10px]"
                    >
                      <span className={`font-semibold ${tone}`}>{label}</span>
                      <span className="text-[#f4f8fa]">
                        {ev.symbol ?? ev.mint?.slice(0, 6) ?? "SOL"}
                      </span>
                      <LiveAgeLabel
                        timestampMs={ev.timestampMs}
                        className="text-[#5e727e]"
                      />
                    </span>
                  );
                })}
              </div>
            </div>
          ) : null}

          {isMobileViewport ? (
            <div className="flex w-full flex-col gap-2.5" data-testid="mobile-trenches-terminal">
              {/* Compact horizontal navigation row directly above the mobile token board */}
              <div
                role="tablist"
                aria-label="Trenches stage tabs"
                className="flex w-full items-center gap-1 border-b border-white/[0.08]"
              >
                {(
                  [
                    {
                      id: "bonding" as const,
                      label: "Bonding",
                      count: bondingView.totalCount,
                      countTestId: "mobile-trenches-count-bonding",
                    },
                    {
                      id: "graduated" as const,
                      label: "Graduated",
                      count: graduatedView.totalCount,
                      countTestId: "mobile-trenches-count-graduated",
                    },
                  ] as const
                ).map((tab) => {
                  const isSelected = activeStage === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      data-testid={`trenches-tab-${tab.id}`}
                      onClick={() => setActiveStage(tab.id)}
                      className={`inline-flex flex-1 items-center justify-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                        isSelected
                          ? "border-[#19e6a2] bg-[#19e6a2]/[0.07] text-[#f4f8fa]"
                          : "border-transparent text-[#8fa3ae] hover:text-[#d2e2eb]"
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        data-testid={tab.countTestId}
                        className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums ${
                          isSelected
                            ? "bg-[#19e6a2]/16 text-[#84fbe0]"
                            : "bg-white/[0.05] text-[#8fa3ae]"
                        }`}
                      >
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {(
                [
                  {
                    id: "bonding" as const,
                    title: "Bonding",
                    boardView: bondingView,
                    setPage: setBondingPage,
                    loadingText: "Loading Bonding markets...",
                  },
                  {
                    id: "graduated" as const,
                    title: "Graduated",
                    boardView: graduatedView,
                    setPage: setGraduatedPage,
                    loadingText: "Loading Graduated markets...",
                  },
                ] as const
              )
                .filter((board) => board.id === activeStage)
                .map((board) => (
                <GlassPanel
                  key={board.id}
                  padding="sm"
                  data-testid={`mobile-trenches-board-${board.id}`}
                  aria-label={`${board.title} board`}
                  className="flex w-full flex-col gap-2.5 border border-white/[0.08]"
                >
                  <div className="flex shrink-0 items-center justify-between border-b border-white/[0.06] pb-2">
                    <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#f4f8fa]">
                      {board.title}
                    </h2>
                    <Badge
                      variant={board.id === "graduated" ? "positive" : "emerald"}
                    >
                      {board.boardView.totalCount}
                    </Badge>
                  </div>

                  {board.boardView.isLoading ? (
                    <div className="flex items-center justify-center py-8">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#19e6a2]" />
                      <span className="text-xs text-[#96aab6]">{board.loadingText}</span>
                    </div>
                  ) : board.boardView.pageItems.length === 0 ? (
                    <p className="py-6 text-center text-xs text-[#96aab6]">
                      {board.boardView.emptyMessage}
                    </p>
                  ) : (
                    <div
                      data-testid={`mobile-trenches-scroll-${board.id}`}
                      className="max-h-[58dvh] min-h-[240px] space-y-2.5 overflow-y-auto overscroll-contain touch-pan-y pr-1"
                    >
                      {board.boardView.pageItems.map((asset) => {
                        const lifecycle = getTrenchesLifecycleInfo(asset);
                        const saved = watchlistByCanonical.has(asset.canonicalId);
                        const selected =
                          inspectedAsset?.canonicalId === asset.canonicalId;
                        const routeEnabled =
                          lifecycle.executionSupported &&
                          clientTradingFlagEnabled &&
                          Boolean(mobileTradeStatus?.enabled);
                        const tokenBal =
                          connected && !isLoadingMobileBalances
                            ? (mobileBalances?.tokenBalances.get(
                                asset.address,
                              ) ?? null)
                            : null;
                        const parsedBuyAmount = Number(buyAmountSol);
                        const requiredFeeSol =
                          PRIORITY_FEE_SOL_NUM[priority] + 0.001;
                        const actionState = resolveContextualTradeAction({
                          connected,
                          balancesLoading: isLoadingMobileBalances,
                          solBalance: mobileBalances?.solBalance ?? null,
                          tokenBalance: tokenBal,
                          buyAmountSol: parsedBuyAmount,
                          requiredFeeSol,
                          executionSupported: routeEnabled,
                          unsupportedReason: !lifecycle.executionSupported
                            ? "Pre-graduation bonding-curve execution is unsupported."
                            : (mobileTradeStatus?.reason ??
                              "Solana live trading is currently disabled."),
                        });

                        return (
                          <MobileTrenchesCard
                            key={`m-${board.id}-${asset.canonicalId}`}
                            asset={asset}
                            category={board.id}
                            lifecycle={lifecycle}
                            actionState={actionState}
                            selected={selected}
                            isAuthenticated={isAuthenticated}
                            isWatchlisted={saved}
                            discoveredAtMs={
                              asset.createdAt ??
                              catalogDiscoveredAtByCanonical.get(
                                asset.canonicalId,
                              ) ??
                              asset.updatedAt
                            }
                            onInspect={(target) => openTokenInspector(target)}
                            onAction={(target, dir) =>
                              openTokenInspector(target, dir)
                            }
                            onToggleWatchlist={onToggleWatchlist}
                          />
                        );
                      })}
                    </div>
                  )}

                  {board.boardView.totalPages > 1 ||
                  (board.id === "bonding" && hasMoreOlderBonding) ||
                  (board.id === "graduated" && hasMoreOlderGraduated) ? (
                    <div
                      className="flex shrink-0 items-center justify-between gap-2 border-t border-white/[0.06] pt-2"
                      data-testid={`mobile-trenches-pagination-${board.id}`}
                    >
                      <span className="font-mono text-[10px] text-[#8fa3ae]">
                        Page {board.boardView.page} of {board.boardView.totalPages}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {board.id === "bonding" && hasMoreOlderBonding ? (
                          <button
                            type="button"
                            disabled={isLoadingOlderBonding}
                            onClick={() => void loadMoreOlderBonding()}
                            className="rounded-lg border border-[#19e6a2]/35 bg-[#19e6a2]/10 px-2 py-1 text-[11px] font-medium text-[#84fbe0] disabled:opacity-40 cursor-pointer"
                          >
                            {isLoadingOlderBonding ? "Loading..." : "Load older"}
                          </button>
                        ) : null}
                        {board.id === "graduated" && hasMoreOlderGraduated ? (
                          <button
                            type="button"
                            disabled={isLoadingOlderGraduated}
                            onClick={() => void loadMoreOlderGraduated()}
                            className="rounded-lg border border-[#19e6a2]/35 bg-[#19e6a2]/10 px-2 py-1 text-[11px] font-medium text-[#84fbe0] disabled:opacity-40 cursor-pointer"
                          >
                            {isLoadingOlderGraduated ? "Loading..." : "Load older"}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={board.boardView.page <= 1}
                          onClick={() =>
                            board.setPage((p) => Math.max(1, p - 1))
                          }
                          className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-[#d2e2eb] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          disabled={
                            board.boardView.page >= board.boardView.totalPages
                          }
                          onClick={() =>
                            board.setPage((p) =>
                              Math.min(board.boardView.totalPages, p + 1),
                            )
                          }
                          className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-[#d2e2eb] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  ) : null}
                </GlassPanel>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {(
                [
                  {
                    id: "bonding" as const,
                    title: "Bonding",
                    boardView: bondingView,
                    setPage: setBondingPage,
                    loadingText: "Loading Bonding markets...",
                  },
                  {
                    id: "graduated" as const,
                    title: "Graduated",
                    boardView: graduatedView,
                    setPage: setGraduatedPage,
                    loadingText: "Loading Graduated markets...",
                  },
                ] as const
              ).map((board) => (
                <GlassPanel
                  key={board.id}
                  padding="md"
                  data-testid={`trenches-board-${board.id}`}
                  className="flex flex-col gap-3 border border-white/[0.08] lg:h-[calc(100dvh-16.5rem)] lg:min-h-[420px] lg:max-h-[760px]"
                >
                  <div className="flex shrink-0 items-center justify-between border-b border-white/[0.06] pb-2.5">
                    <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#f4f8fa]">
                      {board.title}
                    </h2>
                    <Badge
                      variant={board.id === "graduated" ? "positive" : "emerald"}
                      data-testid={`trenches-count-${board.id}`}
                    >
                      {board.boardView.totalCount}
                    </Badge>
                  </div>

                  {board.boardView.isLoading ? (
                    <div className="flex flex-1 items-center justify-center py-10">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#19e6a2]" />
                      <span className="text-xs text-[#96aab6]">{board.loadingText}</span>
                    </div>
                  ) : board.boardView.pageItems.length === 0 ? (
                    <div className="flex flex-1 items-center justify-center py-8">
                      <p className="text-center text-xs text-[#96aab6]">
                        {board.boardView.emptyMessage}
                      </p>
                    </div>
                  ) : (
                    <div
                      data-testid={`trenches-scroll-${board.id}`}
                      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain pr-1"
                    >
                      {board.boardView.pageItems.map((asset) => {
                const lifecycle = getTrenchesLifecycleInfo(asset);
                const saved = watchlistByCanonical.has(asset.canonicalId);
                const selected = activeAsset?.canonicalId === asset.canonicalId;
                const discoveredAtMs =
                  asset.createdAt ??
                  catalogDiscoveredAtByCanonical.get(asset.canonicalId) ??
                  asset.updatedAt;
                const freshness = formatMarketDataFreshness(asset.updatedAt);
                const curveProgress =
                  board.id === "bonding" &&
                  asset.bondingCurve?.progressPct !== null &&
                  asset.bondingCurve?.progressPct !== undefined &&
                  Number.isFinite(asset.bondingCurve.progressPct)
                    ? Math.max(0, Math.min(100, asset.bondingCurve.progressPct))
                    : null;

                return (
                  <GlassPanel
                    key={asset.canonicalId}
                    data-testid={`trenches-card-${asset.symbol}`}
                    variant="nested"
                    padding="sm"
                    className={`flex flex-col justify-between gap-3 p-3.5 transition-colors cursor-pointer ${
                      selected
                        ? "border-[#19e6a2]/45 bg-[#19e6a2]/[0.06]"
                        : "hover:border-white/[0.18]"
                    }`}
                    onClick={() => openTokenInspector(asset)}
                  >
                    {/* Header: Large Logo, Name + Ticker, Abbreviated CA + Age, Watchlist */}
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex min-w-0 items-center gap-3">
                        <TokenImage
                          src={asset.metadata?.logoUrl}
                          alt={asset.symbol}
                          size="lg"
                          className="rounded-xl border border-white/[0.08] bg-[#0b1216]"
                        />
                        <div className="min-w-0">
                          {(() => {
                            const identity = formatTrenchesTokenIdentity(asset);
                            return (
                              <div className="flex items-baseline gap-1.5">
                                <span className="truncate text-[15px] font-semibold leading-tight text-[#f4f8fa]">
                                  {identity.displayName}
                                </span>
                                {identity.displaySymbol ? (
                                  <span
                                    className={`shrink-0 font-mono text-xs font-semibold ${
                                      identity.isPendingMetadata
                                        ? "text-[#8fa3ae]"
                                        : "text-[#84fbe0]"
                                    }`}
                                  >
                                    {identity.displaySymbol}
                                  </span>
                                ) : null}
                              </div>
                            );
                          })()}
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[10px] text-[#5e727e]">
                            <span>{abbreviateContractAddress(asset.address)} · SOL</span>
                            {board.id === "graduated" && lifecycle.venueLabel ? (
                              <span
                                data-testid={`trenches-venue-${asset.symbol}`}
                                className="rounded bg-white/[0.05] px-1.5 py-0.5 text-[9px] text-[#96aab6]"
                              >
                                {lifecycle.venueLabel}
                              </span>
                            ) : null}
                            <span
                              data-testid={`trenches-updated-${asset.symbol}`}
                              className={
                                freshness.isStale
                                  ? "text-[#f6cb78]"
                                  : "text-[#8fa3ae]"
                              }
                            >
                              {freshness.label}
                            </span>
                          </div>
                        </div>
                      </div>

                      {isAuthenticated ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleWatchlist(asset);
                          }}
                          aria-label={`Toggle watchlist for ${asset.symbol}`}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.03] text-[#96aab6] hover:text-[#19e6a2] cursor-pointer"
                        >
                          {saved ? (
                            <BookmarkCheck className="h-3.5 w-3.5 text-[#19e6a2]" />
                          ) : (
                            <Bookmark className="h-3.5 w-3.5" />
                          )}
                        </button>
                      ) : null}
                    </div>

                    {/* Dense Terminal Metrics Grid (Row 1: Price, MCap, 24h Vol, Liquidity; Row 2: 24h, Buys, Sells, Age) */}
                    <div className="flex flex-col gap-2 border-y border-white/[0.06] py-2.5 font-mono tabular-nums">
                      <div className="grid grid-cols-4 gap-2">
                        <div className="min-w-0">
                          <p className="text-[9px] uppercase tracking-wider text-[#5e727e]">
                            PRICE
                          </p>
                          <p className="truncate text-xs font-semibold text-[#f4f8fa]">
                            {formatCompactUsd(asset.priceUsd)}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[9px] uppercase tracking-wider text-[#5e727e]">
                            MCAP
                          </p>
                          <p className="truncate text-xs font-medium text-[#d2e2eb]">
                            {formatCompactUsd(asset.marketCapUsd)}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[9px] uppercase tracking-wider text-[#5e727e]">
                            24H VOL
                          </p>
                          <p className="truncate text-xs font-medium text-[#d2e2eb]">
                            {formatCompactUsd(asset.volume24hUsd)}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[9px] uppercase tracking-wider text-[#5e727e]">
                            LIQUIDITY
                          </p>
                          <p className="truncate text-xs font-medium text-[#d2e2eb]">
                            {formatCompactUsd(asset.liquidityUsd)}
                          </p>
                        </div>
                      </div>
                      <div className="grid grid-cols-4 gap-2 border-t border-white/[0.04] pt-2">
                        <div className="min-w-0">
                          <p className="text-[9px] uppercase tracking-wider text-[#5e727e]">
                            24H
                          </p>
                          <p
                            className={`truncate text-xs font-medium ${
                              asset.change24hPct === null ||
                              !Number.isFinite(asset.change24hPct)
                                ? "text-[#5e727e]"
                                : asset.change24hPct >= 0
                                  ? "text-[#19e6a2]"
                                  : "text-[#f25f6b]"
                            }`}
                          >
                            {formatSignedPct(asset.change24hPct)}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[9px] uppercase tracking-wider text-[#5e727e]">
                            BUYS
                          </p>
                          <p className="truncate text-xs font-medium text-[#8fa3ae]">
                            {formatCount(asset.buys24h)}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[9px] uppercase tracking-wider text-[#5e727e]">
                            SELLS
                          </p>
                          <p className="truncate text-xs font-medium text-[#8fa3ae]">
                            {formatCount(asset.sells24h)}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[9px] uppercase tracking-wider text-[#5e727e]">
                            AGE
                          </p>
                          <p className="truncate text-xs font-medium text-[#d2e2eb]">
                            <LiveAgeLabel timestampMs={discoveredAtMs} />
                          </p>
                        </div>
                      </div>
                    </div>

                    {curveProgress !== null ? (
                      <div className="flex items-center gap-2">
                        <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                          <div
                            className="h-full rounded-full bg-[#19e6a2]"
                            style={{ width: `${curveProgress}%` }}
                          />
                        </div>
                        <span className="font-mono text-[10px] font-medium text-[#84fbe0] tabular-nums">
                          {curveProgress.toFixed(0)}%
                        </span>
                      </div>
                    ) : null}

                    {/* Prominent SNIPE / DUMP Actions + Details */}
                    <div
                      className="flex items-center justify-between gap-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex flex-1 items-center gap-2">
                        <button
                          type="button"
                          disabled={!lifecycle.executionSupported}
                          title={
                            lifecycle.executionSupported
                              ? undefined
                              : "Pre-graduation bonding-curve execution is unsupported."
                          }
                          onClick={() => openTokenInspector(asset, "buy")}
                          className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 font-mono text-xs font-semibold uppercase tracking-wider transition-colors ${
                            lifecycle.executionSupported
                              ? "border-[#19e6a2]/45 bg-[#19e6a2]/16 text-[#84fbe0] hover:bg-[#19e6a2]/25 cursor-pointer"
                              : "border-white/[0.08] bg-white/[0.03] text-[#5e727e] cursor-not-allowed opacity-60"
                          }`}
                        >
                          <Zap className="h-3.5 w-3.5" />
                          <span>Snipe</span>
                        </button>
                        <button
                          type="button"
                          disabled={!lifecycle.executionSupported}
                          title={
                            lifecycle.executionSupported
                              ? undefined
                              : "Pre-graduation bonding-curve execution is unsupported."
                          }
                          onClick={() => openTokenInspector(asset, "sell")}
                          className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 font-mono text-xs font-semibold uppercase tracking-wider transition-colors ${
                            lifecycle.executionSupported
                              ? "border-rose-500/45 bg-rose-500/16 text-rose-200 hover:bg-rose-500/25 cursor-pointer"
                              : "border-white/[0.08] bg-white/[0.03] text-[#5e727e] cursor-not-allowed opacity-60"
                          }`}
                        >
                          <TrendingDown className="h-3.5 w-3.5" />
                          <span>Dump</span>
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => openTokenInspector(asset)}
                        className="rounded-xl border border-white/[0.1] bg-white/[0.03] px-3 py-1.5 font-mono text-[11px] font-medium text-[#c8d6de] hover:text-[#f4f8fa] cursor-pointer"
                      >
                        Details
                      </button>
                    </div>
                  </GlassPanel>
                );
              })}
            </div>
                  )}
                  {board.boardView.totalPages > 1 ||
                  (board.id === "bonding" && hasMoreOlderBonding) ||
                  (board.id === "graduated" && hasMoreOlderGraduated) ? (
                    <div
                      className="flex shrink-0 items-center justify-between gap-3 border-t border-white/[0.06] pt-2"
                      data-testid={`trenches-pagination-${board.id}`}
                    >
                      <span className="font-mono text-[11px] text-[#8fa3ae]">
                        Page {board.boardView.page} of {board.boardView.totalPages} ({board.boardView.totalCount} total)
                      </span>
                      <div className="flex items-center gap-1.5">
                        {board.id === "bonding" && hasMoreOlderBonding ? (
                          <button
                            type="button"
                            disabled={isLoadingOlderBonding}
                            onClick={() => void loadMoreOlderBonding()}
                            className="rounded-lg border border-[#19e6a2]/35 bg-[#19e6a2]/10 px-2.5 py-1 text-xs font-medium text-[#84fbe0] disabled:opacity-40 cursor-pointer"
                          >
                            {isLoadingOlderBonding ? "Loading..." : "Load older"}
                          </button>
                        ) : null}
                        {board.id === "graduated" && hasMoreOlderGraduated ? (
                          <button
                            type="button"
                            disabled={isLoadingOlderGraduated}
                            onClick={() => void loadMoreOlderGraduated()}
                            className="rounded-lg border border-[#19e6a2]/35 bg-[#19e6a2]/10 px-2.5 py-1 text-xs font-medium text-[#84fbe0] disabled:opacity-40 cursor-pointer"
                          >
                            {isLoadingOlderGraduated ? "Loading..." : "Load older"}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={board.boardView.page <= 1}
                          onClick={() =>
                            board.setPage((p) => Math.max(1, p - 1))
                          }
                          className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-xs text-[#d2e2eb] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          disabled={
                            board.boardView.page >= board.boardView.totalPages
                          }
                          onClick={() =>
                            board.setPage((p) =>
                              Math.min(board.boardView.totalPages, p + 1),
                            )
                          }
                          className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-xs text-[#d2e2eb] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  ) : null}
                </GlassPanel>
              ))}
            </div>
          )}
        </div>

        {/* In-Place Token Inspector & Lifecycle-Aware Trading Panel (Desktop) */}
        {!isMobileViewport && (() => {
          const activeLifecycle = activeAsset
            ? getTrenchesLifecycleInfo(activeAsset)
            : null;
          const activeCurve = mintDetail?.bondingCurve ?? activeAsset?.bondingCurve ?? null;
          const panelVisibilityClass = inspectorOpen && activeAsset
            ? "block xl:col-span-4"
            : showSideInspector
              ? "hidden xl:block xl:col-span-4"
              : "hidden";

          return (
            <div className={panelVisibilityClass} data-testid="trenches-trading-panel">
              <GlassPanel padding="md" className="sticky top-20 flex flex-col gap-3">
                <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
                  <div className="flex items-center gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#96aab6]">
                      Token Inspector &amp; Trade
                    </h3>
                    {activeLifecycle ? (
                      <Badge variant={activeLifecycle.badgeVariant}>
                        {activeLifecycle.label}
                      </Badge>
                    ) : null}
                  </div>
                  {inspectorOpen ? (
                    <button
                      type="button"
                      onClick={() => setInspectorOpen(false)}
                      aria-label="Close token inspector"
                      className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-white/[0.08] text-[#96aab6] hover:text-[#f4f8fa] cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>

                {activeAsset && activeLifecycle ? (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <TokenImage
                          src={activeAsset.metadata?.logoUrl}
                          alt={activeAsset.symbol}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-base font-semibold text-[#f4f8fa]">
                              {activeAsset.symbol}
                            </span>
                            <Badge variant="neutral">
                              {activeLifecycle.venueLabel}
                            </Badge>
                          </div>
                          <p className="truncate text-xs text-[#8fa3ae]">
                            {activeAsset.name}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
                        {formatUsd(activeAsset.priceUsd)}
                      </span>
                    </div>

                    <p className="font-mono text-[10px] break-all text-[#5e727e]">
                      {activeAsset.address}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5 text-[11px]">
                      <span className="text-[#8fa3ae]">Execution Route</span>
                      <span
                        className={
                          activeLifecycle.executionSupported
                            ? "font-medium text-[#84fbe0]"
                            : "font-medium text-[#f6cb78]"
                        }
                      >
                        {activeLifecycle.routeLabel}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 font-mono text-xs">
                      <GlassPanel variant="nested" padding="sm">
                        <p className="text-[10px] uppercase text-[#5e727e]">
                          {activeLifecycle.liquidityLabel}
                        </p>
                        <p className="mt-0.5 text-[#f4f8fa]">
                          {formatUsd(activeAsset.liquidityUsd)}
                        </p>
                      </GlassPanel>
                      <GlassPanel variant="nested" padding="sm">
                        <p className="text-[10px] uppercase text-[#5e727e]">
                          24h Volume
                        </p>
                        <p className="mt-0.5 text-[#f4f8fa]">
                          {formatUsd(activeAsset.volume24hUsd)}
                        </p>
                      </GlassPanel>
                    </div>

                    {activeCurve && !activeLifecycle.executionSupported ? (
                      <div className="space-y-1.5 rounded-xl border border-white/[0.06] bg-white/[0.02] p-2.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-[#8fa3ae]">Bonding Curve Progress</span>
                          <span className="font-mono text-[#84fbe0]">
                            {activeCurve.progressPct}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                          <div
                            className="h-full rounded-full bg-[#19e6a2]"
                            style={{
                              width: `${Math.min(100, Math.max(0, activeCurve.progressPct))}%`,
                            }}
                          />
                        </div>
                      </div>
                    ) : activeAsset.primaryPoolAddress ? (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5 font-mono text-[10px]">
                        <span className="text-[#5e727e]">Migrated Pool</span>
                        <span className="truncate text-[#d2e2eb]">
                          {activeAsset.primaryPoolAddress}
                        </span>
                      </div>
                    ) : null}

                    {activeLifecycle.executionSupported ? (
                      <JupiterSwapPanel
                        key={`${activeAsset.canonicalId}-${tradeDirection}`}
                        asset={activeAsset}
                        isAuthenticated={isAuthenticated}
                        defaultPriority={priority}
                        defaultSlippagePct={slippagePct}
                        initialDirection={tradeDirection}
                        initialAmount={tradeDirection === "buy" ? buyAmountSol : "0.1"}
                      />
                    ) : (
                      <GlassPanel
                        variant="nested"
                        padding="md"
                        className="flex flex-col gap-2 border border-amber-400/20 bg-amber-500/[0.05]"
                      >
                        <div className="flex items-start gap-2">
                          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#f6cb78]" />
                          <div className="space-y-1 text-xs">
                            <p className="font-semibold text-[#f4f8fa]">
                              Bonding-Curve Execution Unavailable
                            </p>
                            <p className="text-[#96aab6]">
                              This token is still in the pre-graduation{" "}
                              <strong className="text-[#d2e2eb]">New</strong>{" "}
                              bonding-curve stage ({activeLifecycle.venueLabel}).
                              Direct bonding-curve swaps are not yet supported;
                              live Jupiter execution unlocks once the token
                              migrates to a Post-Graduated or Graduated pool.
                            </p>
                          </div>
                        </div>
                      </GlassPanel>
                    )}

                    <button
                      type="button"
                      onClick={() => onSelectInstrument(activeAsset)}
                      className="w-full rounded-xl border border-white/[0.1] bg-white/[0.03] px-3 py-2 text-xs text-[#d2e2eb] hover:text-[#f4f8fa] cursor-pointer"
                    >
                      Open Full OHLCV Chart &amp; Pools
                    </button>
                  </>
                ) : (
                  <p className="py-6 text-xs text-[#5e727e]">
                    Select a token from the list to inspect metrics and trade
                    eligible pools in-place.
                  </p>
                )}
              </GlassPanel>
            </div>
          );
        })()}
      </div>

      {/* Dedicated Mobile Token Detail & Launchpad Trading Sheet */}
      {isMobileViewport && mobileDetailOpen && inspectedAsset ? (
        <MobileTokenDetailSheet
          key={`mobile-sheet-${inspectedAsset.canonicalId}-${tradeDirection}`}
          asset={inspectedAsset}
          initialDirection={tradeDirection}
          defaultPriority={priority}
          defaultSlippagePct={slippagePct}
          defaultBuyAmountSol={buyAmountSol}
          isAuthenticated={isAuthenticated}
          isWatchlisted={watchlistByCanonical.has(inspectedAsset.canonicalId)}
          onToggleWatchlist={(asset) => onToggleWatchlist(asset)}
          onClose={() => setMobileDetailOpen(false)}
        />
      ) : null}
    </div>
  );
}
