"use client";

import { Check, Star } from "lucide-react";
import { listEnabledEcosystems, type EcosystemId } from "@/lib/market-engine";

interface EcosystemSelectorProps {
  value: EcosystemId;
  preferredChain?: EcosystemId;
  isAuthenticated?: boolean;
  isSavingPreference?: boolean;
  spotOnly?: boolean;
  onChange: (ecosystem: EcosystemId) => void;
  onSaveDefault?: (ecosystem: EcosystemId) => void;
}

const ECOSYSTEM_TAG: Record<EcosystemId, string> = {
  all: "Spot + Perps",
  robinhood: "L2 Spot",
  solana: "SPL · DEX",
  hyperliquid: "Perps",
};

/**
 * Declarative ecosystem selector driven by MARKET_ECOSYSTEMS.
 * Adding new chains to the registry automatically renders here without UI redesign.
 */
export function EcosystemSelector({
  value,
  preferredChain,
  isAuthenticated = false,
  isSavingPreference = false,
  spotOnly = false,
  onChange,
  onSaveDefault,
}: EcosystemSelectorProps) {
  const ecosystems = listEnabledEcosystems().filter(
    (eco) => !spotOnly || eco.id !== "hyperliquid",
  );
  const isCurrentDefault = preferredChain === value;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div
        className="flex flex-wrap items-center gap-1.5"
        role="tablist"
        aria-label="Market ecosystems"
      >
        {ecosystems.map((eco) => {
          const active = value === eco.id;
          return (
            <button
              key={eco.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChange(eco.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-all cursor-pointer ${
                active
                  ? "border border-[#19e6a2]/40 bg-[#19e6a2]/14 text-[#84fbe0] shadow-[inset_0_1px_0_rgba(124,248,208,0.18)]"
                  : "border border-white/[0.08] bg-white/[0.03] text-[#96aab6] hover:border-white/[0.16] hover:text-[#f4f8fa]"
              }`}
            >
              <span>{eco.displayName}</span>
              <span className="font-mono text-[10px] uppercase tracking-wider opacity-70">
                {spotOnly && eco.id === "all" ? "All Spot" : ECOSYSTEM_TAG[eco.id]}
              </span>
            </button>
          );
        })}
      </div>

      {isAuthenticated && onSaveDefault ? (
        <button
          type="button"
          disabled={isCurrentDefault || isSavingPreference}
          onClick={() => onSaveDefault(value)}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-[11px] transition-colors ${
            isCurrentDefault
              ? "border-[#19e6a2]/25 bg-[#19e6a2]/8 text-[#6ff7cb]"
              : "border-white/[0.1] bg-white/[0.03] text-[#96aab6] hover:text-[#f4f8fa] cursor-pointer"
          }`}
        >
          {isCurrentDefault ? (
            <>
              <Check className="h-3 w-3" />
              <span>Default Chain</span>
            </>
          ) : (
            <>
              <Star className="h-3 w-3" />
              <span>
                {isSavingPreference ? "Saving..." : "Set as Default"}
              </span>
            </>
          )}
        </button>
      ) : null}
    </div>
  );
}
