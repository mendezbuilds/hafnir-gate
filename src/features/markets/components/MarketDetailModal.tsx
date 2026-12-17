"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Bookmark, BookmarkCheck, Check, Copy, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { TokenImage } from "@/components/brand/TokenImage";
import { Badge, GlassPanel } from "@/components/ui";
import type {
  BondingCurveState,
  DexPool,
  MarketInstrument,
  PerpMarket,
  SpotAsset,
  SpotTokenMetadata,
} from "@/lib/market-engine";
import type { AssetVerificationAssessment } from "@/lib/services/verification";
import { formatDetailUsd as formatUsd } from "../lib/trenches-card-format";
import { OhlcCandlestickChart } from "./OhlcCandlestickChart";
import { OrderBookPanel } from "./OrderBookPanel";

interface AssetDetailApiResponse {
  canonicalId: string;
  network: "robinhood" | "solana";
  address: string;
  metadata: SpotTokenMetadata | null;
  rpcDetails: {
    name: string;
    symbol: string;
    decimals: number;
    totalSupplyFormatted: string;
  } | null;
  primaryPool: DexPool | null;
  pools: DexPool[];
  originClassification: "pumpfun" | "not_pumpfun" | "rpc_unavailable" | null;
  bondingCurve: BondingCurveState | null;
  bondingCurveStatus: { status: string; reason: string | null } | null;
  fetchedAt?: number;
}

interface MarketDetailModalProps {
  instrument: MarketInstrument | null;
  isAuthenticated: boolean;
  isWatchlisted: boolean;
  onToggleWatchlist: (instrument: MarketInstrument) => void;
  onClose: () => void;
}

export function MarketDetailModal({
  instrument,
  isAuthenticated,
  isWatchlisted,
  onToggleWatchlist,
  onClose,
}: MarketDetailModalProps) {
  const [copied, setCopied] = useState(false);
  const [selectedPoolOverride, setSelectedPoolOverride] = useState<string | null>(
    null,
  );

  const spot: SpotAsset | null =
    instrument?.kind === "spot" ? instrument : null;
  const perp: PerpMarket | null =
    instrument?.kind === "perp" ? instrument : null;

  const { data: spotDetail } = useQuery<AssetDetailApiResponse>({
    queryKey: ["asset-detail", spot?.network, spot?.address],
    queryFn: async () => {
      const res = await fetch(
        `/api/markets/assets/${encodeURIComponent(spot!.network)}/${encodeURIComponent(spot!.address)}`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as AssetDetailApiResponse;
    },
    enabled: Boolean(spot),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const { data: verification, isLoading: loadingVerification } =
    useQuery<AssetVerificationAssessment>({
      queryKey: ["asset-verification", spot?.network, spot?.address],
      queryFn: async () => {
        const res = await fetch(
          `/api/markets/verification/${encodeURIComponent(spot!.network)}/${encodeURIComponent(spot!.address)}`,
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as AssetVerificationAssessment;
      },
      enabled:
        Boolean(spot) &&
        (spot?.network === "solana" || spot?.network === "robinhood"),
      staleTime: 120_000,
      refetchOnWindowFocus: false,
    });

  if (!instrument) return null;

  const availablePools = spotDetail?.pools ?? [];
  const activePool =
    availablePools.find((p) => p.poolAddress === selectedPoolOverride) ??
    spotDetail?.primaryPool ??
    availablePools[0] ??
    null;
  const activePoolAddress =
    activePool?.poolAddress ?? spot?.primaryPoolAddress ?? null;

  // Reconcile displayed spot metrics from the live selected pool when available
  const displayPriceUsd = activePool?.priceUsd ?? spot?.priceUsd ?? null;
  const displayLiquidityUsd =
    activePool?.liquidityUsd ?? spot?.liquidityUsd ?? null;
  const displayVolume24hUsd =
    activePool?.volume24hUsd ?? spot?.volume24hUsd ?? null;
  const displayUpdatedAt = spotDetail?.fetchedAt ?? spot?.updatedAt ?? null;

  const handleCopyAddress = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-2 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Market instrument details"
    >
      <div className="max-h-[92dvh] w-full max-w-4xl overflow-x-hidden overflow-y-auto rounded-2xl border border-white/[0.12] bg-[#081014]/95 p-4 shadow-2xl sm:max-h-[90dvh] sm:p-5">
        {/* Header */}
        <div className="flex flex-col gap-3 border-b border-white/[0.08] pb-4 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="flex items-start justify-between gap-2 sm:justify-start">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {spot ? (
                  <TokenImage
                    src={spot.metadata?.logoUrl}
                    alt={spot.symbol}
                    size="sm"
                  />
                ) : null}
                <h2 className="break-words text-lg font-semibold text-[#f4f8fa] sm:text-xl">
                  {spot
                    ? `${spot.name} (${spot.symbol})`
                    : `${perp!.symbol}-PERP`}
                </h2>
                <Badge variant={spot ? "emerald" : "silver"}>
                  {spot
                    ? spot.network === "robinhood"
                      ? "Robinhood Chain"
                      : "Solana Spot"
                    : "Hyperliquid Perp"}
                </Badge>
                {spot?.dexId ? (
                  <Badge variant="neutral">{spot.dexId}</Badge>
                ) : null}
                {perp ? (
                  <Badge variant={perp.isActive ? "positive" : "warning"}>
                    {perp.isActive ? `${perp.maxLeverage}x Max` : "Delisted"}
                  </Badge>
                ) : null}
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close detail view mobile"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/[0.12] bg-white/[0.04] text-[#96aab6] hover:text-[#f4f8fa] sm:hidden cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {spot ? (
              <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-[#8fa3ae]">
                <span className="min-w-0 break-all sm:break-normal">
                  {spot.address}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyAddress(spot.address)}
                  aria-label="Copy contract address"
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 text-[11px] text-[#c8d6de] hover:text-[#f4f8fa] cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="h-3 w-3 text-[#19e6a2]" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            ) : (
              <p className="break-words font-mono text-xs text-[#8fa3ae]">
                Canonical ID: {perp!.canonicalId} · Size Decimals:{" "}
                {perp!.szDecimals}
              </p>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {spot ? (
              <Link
                href={`/trade?ecosystem=${encodeURIComponent(spot.network)}&token=${encodeURIComponent(spot.address)}`}
                onClick={onClose}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#19e6a2]/45 bg-[#19e6a2]/16 px-3 py-1.5 text-xs font-semibold text-[#84fbe0] transition-colors hover:bg-[#19e6a2]/25"
              >
                <span>Trade in Spots</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            ) : null}
            {isAuthenticated ? (
              <button
                type="button"
                onClick={() => onToggleWatchlist(instrument)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  isWatchlisted
                    ? "border-[#19e6a2]/40 bg-[#19e6a2]/14 text-[#84fbe0]"
                    : "border-white/[0.12] bg-white/[0.04] text-[#c8d6de] hover:text-[#f4f8fa]"
                }`}
              >
                {isWatchlisted ? (
                  <>
                    <BookmarkCheck className="h-3.5 w-3.5" />
                    <span>Watchlisted</span>
                  </>
                ) : (
                  <>
                    <Bookmark className="h-3.5 w-3.5" />
                    <span>Add to Watchlist</span>
                  </>
                )}
              </button>
            ) : (
              <Badge variant="neutral">Sign in to save watchlist</Badge>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close detail view"
              className="hidden h-8 w-8 items-center justify-center rounded-full border border-white/[0.12] bg-white/[0.04] text-[#96aab6] hover:text-[#f4f8fa] sm:inline-flex cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Key Metrics */}
        {spot ? (
          <div className="mt-4 flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8fa3ae]">
              <span>
                Source:{" "}
                <strong className="text-[#d2e2eb]">
                  {activePool
                    ? `${activePool.baseAsset.symbol}/${activePool.quoteAsset.symbol} (${activePool.dexId}) · ${activePool.provider}`
                    : spot.provider}
                </strong>
              </span>
              {displayUpdatedAt ? (
                <span className="font-mono text-[10px] text-[#5e727e]">
                  Updated {new Date(displayUpdatedAt).toLocaleTimeString()}
                </span>
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <GlassPanel variant="nested" padding="sm">
                <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
                  Price USD
                </p>
                <p className="mt-1 font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
                  {formatUsd(displayPriceUsd)}
                </p>
              </GlassPanel>
              <GlassPanel variant="nested" padding="sm">
                <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
                  24h Change
                </p>
                <p
                  className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                    spot.change24hPct === null || !Number.isFinite(spot.change24hPct)
                      ? "text-[#96aab6]"
                      : spot.change24hPct >= 0
                        ? "text-[#19e6a2]"
                        : "text-[#f25f6b]"
                  }`}
                >
                  {(() => {
                    const safeChange =
                      spot.change24hPct !== null &&
                      Number.isFinite(spot.change24hPct)
                        ? spot.change24hPct
                        : 0;
                    return `${safeChange >= 0 ? "+" : ""}${safeChange.toFixed(2)}%`;
                  })()}
                </p>
              </GlassPanel>
              <GlassPanel variant="nested" padding="sm">
                <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
                  Liquidity
                </p>
                <p className="mt-1 font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
                  {formatUsd(displayLiquidityUsd)}
                </p>
              </GlassPanel>
              <GlassPanel variant="nested" padding="sm">
                <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
                  24h Volume
                </p>
                <p className="mt-1 font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
                  {formatUsd(displayVolume24hUsd)}
                </p>
              </GlassPanel>
            </div>
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
            <GlassPanel variant="nested" padding="sm">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
                Mark Price
              </p>
              <p className="mt-1 font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
                {formatUsd(perp!.markPrice)}
              </p>
            </GlassPanel>
            <GlassPanel variant="nested" padding="sm">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
                Oracle / Mid
              </p>
              <p className="mt-1 font-mono text-xs font-medium text-[#d2e2eb] tabular-nums">
                {formatUsd(perp!.oraclePrice)} / {formatUsd(perp!.midPrice)}
              </p>
            </GlassPanel>
            <GlassPanel variant="nested" padding="sm">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
                Funding (1h)
              </p>
              <p
                className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                  perp!.fundingRate === null
                    ? "text-[#96aab6]"
                    : perp!.fundingRate >= 0
                      ? "text-[#19e6a2]"
                      : "text-[#f25f6b]"
                }`}
              >
                {perp!.fundingRate !== null
                  ? `${(perp!.fundingRate * 100).toFixed(4)}%`
                  : "—"}
              </p>
            </GlassPanel>
            <GlassPanel variant="nested" padding="sm">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
                Open Interest
              </p>
              <p className="mt-1 font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
                {formatUsd(perp!.openInterestUsd)}
              </p>
            </GlassPanel>
            <GlassPanel variant="nested" padding="sm" className="col-span-2 sm:col-span-1">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
                24h Volume
              </p>
              <p className="mt-1 font-mono text-sm font-semibold text-[#f4f8fa] tabular-nums">
                {formatUsd(perp!.volume24hUsd)}
              </p>
            </GlassPanel>
          </div>
        )}

        {/* OHLCV Candlestick Chart */}
        <div className="mt-5">
          {spot ? (
            activePoolAddress ? (
              <OhlcCandlestickChart
                kind="spot"
                networkOrVenue={spot.network}
                assetOrPool={activePoolAddress}
                pools={availablePools}
                onSelectPool={(poolAddr) => setSelectedPoolOverride(poolAddr)}
                label={spot.symbol}
              />
            ) : (
              <GlassPanel variant="nested" padding="md">
                <p className="text-xs text-[#96aab6]">
                  No primary liquidity pool address available for OHLCV charting.
                </p>
              </GlassPanel>
            )
          ) : (
            <OhlcCandlestickChart
              kind="perp"
              networkOrVenue="hyperliquid"
              assetOrPool={perp!.symbol}
              label={`${perp!.symbol}-PERP`}
            />
          )}
        </div>

        {/* Spot Pool Breakdown + Bonding Curve OR Perp Order Book */}
        {spot ? (
          <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <GlassPanel variant="nested" padding="md" className="min-w-0">
              <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#96aab6]">
                Liquidity Pools ({spotDetail?.pools.length ?? 0})
              </h3>
              {spotDetail?.rpcDetails ? (
                <p className="mt-1 break-words font-mono text-[11px] text-[#8fa3ae]">
                  RPC Supply: {spotDetail.rpcDetails.totalSupplyFormatted}{" "}
                  {spotDetail.rpcDetails.symbol} ({spotDetail.rpcDetails.decimals}{" "}
                  decimals)
                </p>
              ) : null}
              <div className="mt-3 space-y-2">
                {(spotDetail?.pools ?? []).slice(0, 4).map((p) => (
                  <div
                    key={p.poolAddress}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-[#f4f8fa]">
                        {p.baseAsset.symbol}/{p.quoteAsset.symbol}
                      </p>
                      <p className="truncate font-mono text-[10px] text-[#5e727e]">
                        {p.dexId} · {p.poolAddress.slice(0, 8)}...
                      </p>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <p className="text-[#f4f8fa]">{formatUsd(p.liquidityUsd)}</p>
                      <p className="text-[10px] text-[#8fa3ae]">
                        Vol {formatUsd(p.volume24hUsd)}
                      </p>
                    </div>
                  </div>
                ))}
                {(spotDetail?.pools ?? []).length === 0 ? (
                  <p className="break-all text-xs text-[#5e727e]">
                    {spot.primaryPoolAddress
                      ? `Primary Pool: ${spot.primaryPoolAddress}`
                      : "No pools indexed yet."}
                  </p>
                ) : null}
              </div>
            </GlassPanel>

            {spot.network === "solana" ? (
              <GlassPanel variant="nested" padding="md">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#96aab6]">
                    Token Launch Origin
                  </h3>
                  {spotDetail?.originClassification === "not_pumpfun" ? (
                    <Badge variant="silver">Standard SPL / DEX</Badge>
                  ) : spotDetail?.originClassification === "rpc_unavailable" ? (
                    <Badge variant="warning">RPC Unavailable</Badge>
                  ) : null}
                </div>
                {spotDetail?.bondingCurve ? (
                  <div className="mt-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[#96aab6]">Pump.fun Status</span>
                      <Badge
                        variant={
                          spotDetail.bondingCurve.graduated
                            ? "emerald"
                            : "warning"
                        }
                      >
                        {spotDetail.bondingCurve.graduated
                          ? "Graduated"
                          : `Bonding · ${spotDetail.bondingCurve.progressPct}%`}
                      </Badge>
                    </div>
                    <div className="flex justify-between font-mono text-[11px]">
                      <span className="text-[#5e727e]">Virtual SOL Reserves</span>
                      <span className="text-[#d2e2eb]">
                        {spotDetail.bondingCurve.virtualSolReserves}
                      </span>
                    </div>
                    {spotDetail.bondingCurve.pumpSwapPoolAddress ? (
                      <div className="flex justify-between font-mono text-[11px]">
                        <span className="text-[#5e727e]">PumpSwap Pool</span>
                        <span className="text-[#6ff7cb]">
                          {spotDetail.bondingCurve.pumpSwapPoolAddress.slice(0, 12)}...
                        </span>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-[#96aab6]">
                    {spotDetail?.bondingCurveStatus?.reason ??
                      "Checking Solana token origin..."}
                  </p>
                )}
              </GlassPanel>
            ) : null}

            {/* Phase B: Authority, Route Quote & Risk Intelligence */}
            <GlassPanel variant="nested" padding="md" className="lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#96aab6]">
                  Verification &amp; Risk Intelligence
                </h3>
                {loadingVerification ? (
                  <Badge variant="silver">Verifying...</Badge>
                ) : verification ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge
                      variant={
                        verification.tradabilityStatus === "tradable"
                          ? "emerald"
                          : verification.tradabilityStatus === "not_tradable"
                            ? "negative"
                            : "silver"
                      }
                    >
                      {verification.tradabilityStatus === "tradable"
                        ? "Tradable"
                        : verification.tradabilityStatus === "not_tradable"
                          ? "Not Tradable"
                          : "Route Unverified"}
                    </Badge>
                    <Badge
                      variant={
                        verification.riskStatus === "low"
                          ? "positive"
                          : verification.riskStatus === "medium"
                            ? "warning"
                            : verification.riskStatus === "high"
                              ? "negative"
                              : "silver"
                      }
                    >
                      Risk: {verification.riskStatus}
                    </Badge>
                    <span className="font-mono text-[10px] text-[#5e727e]">
                      Verified{" "}
                      {new Date(verification.verifiedAt).toLocaleTimeString()}
                    </span>
                  </div>
                ) : null}
              </div>

              {verification ? (
                <div className="mt-3 grid grid-cols-1 gap-3 text-xs md:grid-cols-2">
                  <div className="space-y-1.5 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
                      Authority &amp; Program (
                      {verification.authority.isToken2022
                        ? "Token-2022"
                        : verification.authority.tokenProgram ?? "On-Chain"}
                      )
                    </p>
                    <div className="flex justify-between">
                      <span className="text-[#8fa3ae]">Mint / Owner</span>
                      <span className="font-mono text-[#d2e2eb]">
                        {verification.authority.mintAuthorityStatus}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8fa3ae]">Freeze / Pause</span>
                      <span className="font-mono text-[#d2e2eb]">
                        {verification.authority.freezeAuthorityStatus}
                      </span>
                    </div>
                    {verification.authority.extensions.length > 0 ? (
                      <div className="pt-1 text-[11px] text-[#f6cb78]">
                        Extensions:{" "}
                        {verification.authority.extensions
                          .map((e) => e.name)
                          .join(", ")}
                      </div>
                    ) : null}
                  </div>

                  <div className="space-y-1.5 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
                      Swap Route ({verification.quote.provider})
                    </p>
                    <div className="flex justify-between">
                      <span className="text-[#8fa3ae]">Route Status</span>
                      <span className="font-mono text-[#d2e2eb]">
                        {verification.quote.status}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8fa3ae]">Best Price Impact</span>
                      <span className="font-mono text-[#d2e2eb]">
                        {verification.quote.bestPriceImpactPct !== null
                          ? `${verification.quote.bestPriceImpactPct.toFixed(2)}%`
                          : "—"}
                      </span>
                    </div>
                    {verification.quote.routeLabels.length > 0 ? (
                      <div className="break-words text-[11px] text-[#84fbe0]">
                        DEXs: {verification.quote.routeLabels.join(" → ")}
                      </div>
                    ) : verification.quote.reason ? (
                      <div className="text-[11px] text-[#96aab6]">
                        {verification.quote.reason}
                      </div>
                    ) : null}
                  </div>

                  {verification.riskIndicators.length > 0 ? (
                    <div className="space-y-1.5 md:col-span-2">
                      {verification.riskIndicators.slice(0, 5).map((ind) => (
                        <div
                          key={ind.code}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-1.5 text-[11px]"
                        >
                          <div className="flex items-center gap-2">
                            <Badge
                              variant={
                                ind.severity === "critical" ||
                                ind.severity === "high"
                                  ? "negative"
                                  : ind.severity === "medium"
                                    ? "warning"
                                    : "neutral"
                              }
                            >
                              {ind.severity}
                            </Badge>
                            <span className="text-[#d2e2eb]">
                              {ind.description}
                            </span>
                          </div>
                          <span className="font-mono text-[10px] text-[#5e727e]">
                            {ind.source}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </GlassPanel>
          </div>
        ) : (
          <div className="mt-5">
            <OrderBookPanel symbol={perp!.symbol} />
          </div>
        )}
      </div>
    </div>
  );
}
