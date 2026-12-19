"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertCircle, Loader2 } from "lucide-react";
import { Badge, GlassPanel } from "@/components/ui";
import type { OrderBook } from "@/lib/market-engine";

interface OrderBookApiResponse {
  status: "live" | "unavailable";
  providerName: string | null;
  unavailableReason: string | null;
  orderBook: OrderBook | null;
  fetchedAt: number;
}

interface OrderBookPanelProps {
  symbol: string;
  depth?: number;
}

function formatNum(v: number, decimals = 2): string {
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(v);
}

/**
 * Displays Hyperliquid L2 order book bids and asks with spread and freshness metadata.
 */
export function OrderBookPanel({ symbol, depth = 12 }: OrderBookPanelProps) {
  const { data, isLoading } = useQuery<OrderBookApiResponse>({
    queryKey: ["hyperliquid-orderbook", symbol, depth],
    queryFn: async () => {
      const res = await fetch(
        `/api/markets/orderbook?venue=hyperliquid&symbol=${encodeURIComponent(symbol)}&depth=${depth}`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as OrderBookApiResponse;
    },
    enabled: Boolean(symbol),
    staleTime: 5_000,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });

  const book = data?.orderBook ?? null;
  const bestBid = book?.bids[0]?.price ?? null;
  const bestAsk = book?.asks[0]?.price ?? null;
  const spread =
    bestBid !== null && bestAsk !== null ? bestAsk - bestBid : null;

  return (
    <GlassPanel variant="nested" padding="md" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#96aab6]">
            {symbol}-PERP Order Book
          </h3>
          {book ? (
            <p className="mt-0.5 font-mono text-[10px] text-[#5e727e]">
              Updated {new Date(book.timestamp).toLocaleTimeString()}
              {spread !== null ? ` · Spread $${formatNum(spread, 2)}` : ""}
            </p>
          ) : null}
        </div>
        <Badge variant={data?.status === "live" ? "emerald" : "silver"} dot>
          {data?.status === "live" ? "Hyperliquid L2" : "Unavailable"}
        </Badge>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-8 text-xs text-[#96aab6]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#19e6a2]" />
          Loading order book...
        </div>
      ) : data?.status !== "live" || !book ? (
        <div className="flex items-center gap-2 py-6 text-xs text-[#96aab6]">
          <AlertCircle className="h-4 w-4 shrink-0 text-[#f6cb78]" />
          <span>
            {data?.unavailableReason ?? "Order book is currently unavailable."}
          </span>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <div className="mb-1.5 flex justify-between font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              <span>Bid Price</span>
              <span>Size</span>
            </div>
            <div className="space-y-1 font-mono text-xs tabular-nums">
              {book.bids.map((lvl, idx) => (
                <div
                  key={`bid-${idx}`}
                  className="flex items-center justify-between rounded bg-[#19e6a2]/[0.06] px-2 py-0.5"
                >
                  <span className="text-[#19e6a2]">
                    ${formatNum(lvl.price, lvl.price < 10 ? 4 : 2)}
                  </span>
                  <span className="text-[#d2e2eb]">{formatNum(lvl.quantity, 4)}</span>
                </div>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex justify-between font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              <span>Ask Price</span>
              <span>Size</span>
            </div>
            <div className="space-y-1 font-mono text-xs tabular-nums">
              {book.asks.map((lvl, idx) => (
                <div
                  key={`ask-${idx}`}
                  className="flex items-center justify-between rounded bg-[#f25f6b]/[0.06] px-2 py-0.5"
                >
                  <span className="text-[#f25f6b]">
                    ${formatNum(lvl.price, lvl.price < 10 ? 4 : 2)}
                  </span>
                  <span className="text-[#d2e2eb]">{formatNum(lvl.quantity, 4)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </GlassPanel>
  );
}
