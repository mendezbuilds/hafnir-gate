"use client";

import { Check, ChevronDown, Globe } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { GlassPanel } from "@/components/ui";
import {
  useGlobalNetwork,
  type NetworkHealthStatus,
} from "@/features/network/NetworkContext";
import type { EcosystemId } from "@/lib/market-engine";

const ECOSYSTEM_CAPTION: Record<EcosystemId, string> = {
  all: "Spot + Perps",
  solana: "Spot · Trenches · Launchpad",
  robinhood: "L2 Spot",
  hyperliquid: "Perps · Order Book",
};

function healthDotClass(status: NetworkHealthStatus): string {
  if (status === "live") return "bg-[#19e6a2]";
  if (status === "degraded") return "bg-[#f0b44c]";
  if (status === "unavailable") return "bg-[#f25f6b]";
  return "bg-[#8fa3ae]";
}

/**
 * Compact Liquid Glass global network selector mounted in the application header.
 * Controls the active browsing ecosystem across all HAFNIR views without touching wallet state.
 */
export function GlobalChainSwitcher() {
  const {
    activeNetwork,
    definition,
    networks,
    healthByNetwork,
    setActiveNetwork,
  } = useGlobalNetwork();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const activeHealth = healthByNetwork[activeNetwork]?.status ?? "unknown";

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label="Global network selector"
        aria-expanded={open}
        aria-haspopup="listbox"
        className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-[rgba(132,251,224,0.2)] bg-gradient-to-b from-[#19e6a2]/[0.08] to-white/[0.02] px-2.5 text-xs font-medium text-[#e6f0f5] shadow-[inset_0_1px_0_rgba(168,255,232,0.16)] transition-all hover:border-[#19e6a2]/45 cursor-pointer sm:px-3"
      >
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${healthDotClass(activeHealth)}`}
        />
        <Globe className="hidden h-3.5 w-3.5 text-[#93a7b3] sm:block" />
        <span className="max-w-[72px] truncate sm:max-w-none">
          {definition.shortLabel}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 text-[#8fa3ae] transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open ? (
        <div className="fixed inset-x-3 top-20 z-50 sm:absolute sm:inset-x-auto sm:right-0 sm:top-10 sm:w-64">
          <GlassPanel
            variant="elevated"
            padding="sm"
            role="listbox"
            aria-label="Select active ecosystem"
          >
          <div className="border-b border-white/[0.08] px-2 pb-2 mb-1.5">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#6f838f]">
              Browsing Network
            </p>
          </div>
          <div className="flex flex-col gap-1">
            {networks.map((eco) => {
              const selected = eco.id === activeNetwork;
              const health = healthByNetwork[eco.id]?.status ?? "unknown";
              return (
                <button
                  key={eco.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    setActiveNetwork(eco.id);
                    setOpen(false);
                  }}
                  className={`flex items-center justify-between rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer ${
                    selected
                      ? "border border-[#19e6a2]/35 bg-[#19e6a2]/14 text-[#84fbe0]"
                      : "border border-transparent text-[#d7e2e8] hover:bg-white/[0.05]"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${healthDotClass(health)}`}
                      />
                      <span className="text-xs font-semibold">
                        {eco.displayName}
                      </span>
                    </div>
                    <p className="mt-0.5 pl-3.5 font-mono text-[10px] text-[#7f94a0]">
                      {ECOSYSTEM_CAPTION[eco.id]}
                    </p>
                  </div>
                  {selected ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-[#19e6a2]" />
                  ) : null}
                </button>
              );
            })}
          </div>
        </GlassPanel>
        </div>
      ) : null}
    </div>
  );
}
