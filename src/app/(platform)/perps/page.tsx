import Link from "next/link";
import { ArrowLeftRight, Clock, Coins, Flame, ShieldCheck, TrendingUp } from "lucide-react";
import { PageContainer } from "@/components/layout/PageContainer";
import { Badge, Button, GlassPanel } from "@/components/ui";

export default function PerpsPage() {
  return (
    <PageContainer className="gap-4">
      <GlassPanel
        variant="emerald"
        padding="lg"
        className="flex flex-col gap-5 border border-[#19e6a2]/25"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#19e6a2]/35 bg-[#19e6a2]/14 text-[#84fbe0]">
              <TrendingUp className="h-5 w-5" />
            </span>
            <div>
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-[#3ef58a]">
                PERPETUAL FUTURES
              </p>
              <h2 className="hafnir-display text-xl font-bold tracking-tight text-[#f4f8fa] sm:text-2xl">
                PERPS{" "}
                <span className="font-editorial-serif font-normal italic text-[#84fbe0]">
                  Coming Soon.
                </span>
              </h2>
            </div>
          </div>

          <Badge variant="silver" dot>
            <Clock className="mr-1 h-3 w-3" />
            Unavailable · Coming Soon
          </Badge>
        </div>

        <p className="max-w-2xl text-sm leading-relaxed text-[#a8bdc9]">
          Perpetual futures trading is not yet active on HAFNIR. Order
          execution, margin accounts, and leveraged perpetuals are currently
          unavailable while we finalize non-custodial risk and settlement
          infrastructure.
        </p>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <GlassPanel variant="nested" padding="md" className="flex flex-col gap-1.5">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              Execution Status
            </span>
            <span className="text-sm font-semibold text-[#f4f8fa]">
              Not Activated
            </span>
            <span className="text-xs text-[#96aab6]">
              Live order placement and margin positions are disabled.
            </span>
          </GlassPanel>

          <GlassPanel variant="nested" padding="md" className="flex flex-col gap-1.5">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              Custody Model
            </span>
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#84fbe0]">
              <ShieldCheck className="h-4 w-4 text-[#19e6a2]" />
              Non-Custodial
            </span>
            <span className="text-xs text-[#96aab6]">
              All future perpetuals will settle directly from connected wallets.
            </span>
          </GlassPanel>

          <GlassPanel variant="nested" padding="md" className="flex flex-col gap-1.5">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              Available Now
            </span>
            <span className="text-sm font-semibold text-[#f4f8fa]">
              Spots &amp; Trenches
            </span>
            <span className="text-xs text-[#96aab6]">
              Explore live spot markets and Solana Trenches discovery today.
            </span>
          </GlassPanel>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 border-t border-white/[0.08] pt-4">
          <Link href="/assets">
            <Button variant="primary" size="sm" leftIcon={<Coins className="h-4 w-4" />}>
              Explore Spots
            </Button>
          </Link>
          <Link href="/assets?tab=trenches">
            <Button variant="glass" size="sm" leftIcon={<Flame className="h-4 w-4" />}>
              Open Trenches
            </Button>
          </Link>
          <Link href="/trade">
            <Button
              variant="glass"
              size="sm"
              leftIcon={<ArrowLeftRight className="h-4 w-4" />}
            >
              Spot Trade Terminal
            </Button>
          </Link>
        </div>
      </GlassPanel>
    </PageContainer>
  );
}
