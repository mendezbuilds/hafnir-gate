"use client";

import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { NetworkUnavailableNotice } from "@/components/layout/NetworkUnavailableNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge, GlassPanel } from "@/components/ui";
import { useGlobalNetwork } from "@/features/network/NetworkContext";
import { LaunchpadNavBar } from "./LaunchpadNavBar";
import { CreateTokenPanel } from "./CreateTokenPanel";

export function CreateTokenPageClient({
  launchpadEnabled = false,
}: {
  launchpadEnabled?: boolean;
}) {
  const router = useRouter();
  const { activeNetwork, supports, unavailableReason } =
    useGlobalNetwork("solana");

  const canCreate = supports("token_creation");

  return (
    <PageContainer>
      <PageHeader
        title="Launch Studio"
        description="Deploy an immutable fixed-supply 1B token on Solana (Meteora DBC) or Robinhood Chain (4663) for $1.00."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={launchpadEnabled ? "emerald" : "neutral"} dot>
              {launchpadEnabled ? "Non-Custodial · $1 Fee" : "Launches Paused"}
            </Badge>
            <LaunchpadNavBar activeOverride="create" />
          </div>
        }
      />

      {!launchpadEnabled ? (
        <GlassPanel padding="lg" className="space-y-2 border border-amber-500/30 bg-amber-500/5">
          <div className="flex items-center gap-2 text-sm font-semibold text-amber-200">
            <Lock className="h-4 w-4" />
            <span>New Token Launches Are Currently Paused</span>
          </div>
          <p className="text-xs leading-relaxed text-[#96aab6]">
            The Launchpad is disabled for new token creation right now. Existing
            launches that have already been signed can still be confirmed and
            viewed in My Launches.
          </p>
        </GlassPanel>
      ) : !canCreate ? (
        <NetworkUnavailableNotice
          title={`Token Creation Unavailable on ${
            activeNetwork === "hyperliquid" ? "Hyperliquid" : "Selected Network"
          }`}
          reason={unavailableReason("token_creation")}
          suggestedNetwork="solana"
          suggestedLabel="Switch Browsing Network to Solana"
        />
      ) : (
        <CreateTokenPanel
          onLaunchConfirmed={() => {
            router.push("/launchpad?tab=my_launches");
          }}
        />
      )}
    </PageContainer>
  );
}
