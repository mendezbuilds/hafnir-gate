import { Clock, ShieldCheck, TrendingUp } from "lucide-react";
import { PageContainer } from "@/components/layout/PageContainer";
import { Badge, GlassPanel } from "@/components/ui";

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
          Perpetual futures trading is not yet active on HAFNIR. Long/short
          derivatives execution, margin accounts, funding telemetry, and
          liquidation controls remain unavailable until the underlying
          perpetuals infrastructure is activated.
        </p>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <GlassPanel variant="nested" padding="md" className="flex flex-col gap-1.5">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              Long / Short Interface
            </span>
            <span className="text-sm font-semibold text-[#f4f8fa]">
              Coming Soon
            </span>
            <span className="text-xs text-[#96aab6]">
              Order entry and position sizing are disabled until launch.
            </span>
          </GlassPanel>

          <GlassPanel variant="nested" padding="md" className="flex flex-col gap-1.5">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              Margin, Leverage &amp; Funding
            </span>
            <span className="text-sm font-semibold text-[#f4f8fa]">
              Unavailable
            </span>
            <span className="text-xs text-[#96aab6]">
              Leverage tiers, funding rates, and liquidation thresholds are not active.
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
              Perpetual settlement will remain wallet-signed when enabled.
            </span>
          </GlassPanel>
        </div>
      </GlassPanel>
    </PageContainer>
  );
}
