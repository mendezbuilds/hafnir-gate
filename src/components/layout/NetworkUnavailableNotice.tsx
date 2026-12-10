"use client";

import { AlertCircle } from "lucide-react";
import { GlassPanel } from "@/components/ui";
import { useGlobalNetwork } from "@/features/network/NetworkContext";
import type { EcosystemId } from "@/lib/market-engine";

interface NetworkUnavailableNoticeProps {
  title: string;
  reason: string;
  suggestedNetwork?: EcosystemId;
  suggestedLabel?: string;
}

/**
 * Consistent Liquid Glass unavailable state shown when the active global network
 * does not support a section's capability. Never silently falls back to another chain.
 */
export function NetworkUnavailableNotice({
  title,
  reason,
  suggestedNetwork,
  suggestedLabel,
}: NetworkUnavailableNoticeProps) {
  const { setActiveNetwork } = useGlobalNetwork();

  return (
    <GlassPanel padding="lg" className="flex flex-col items-start gap-3">
      <div className="flex items-center gap-2 text-sm font-semibold text-[#f4f8fa]">
        <AlertCircle className="h-4 w-4 text-[#f6cb78]" />
        <span>{title}</span>
      </div>
      <p className="max-w-xl text-xs leading-relaxed text-[#96aab6]">{reason}</p>
      {suggestedNetwork ? (
        <button
          type="button"
          onClick={() => setActiveNetwork(suggestedNetwork)}
          className="rounded-xl border border-[#19e6a2]/40 bg-[#19e6a2]/14 px-3.5 py-2 text-xs font-semibold text-[#84fbe0] hover:bg-[#19e6a2]/22 cursor-pointer"
        >
          {suggestedLabel ?? `Switch to ${suggestedNetwork}`}
        </button>
      ) : null}
    </GlassPanel>
  );
}
