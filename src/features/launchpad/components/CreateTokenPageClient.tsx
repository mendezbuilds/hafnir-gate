"use client";

import { useRouter } from "next/navigation";
import { NetworkUnavailableNotice } from "@/components/layout/NetworkUnavailableNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge } from "@/components/ui";
import { useGlobalNetwork } from "@/features/network/NetworkContext";
import { LaunchpadNavBar } from "./LaunchpadNavBar";
import { CreateTokenPanel } from "./CreateTokenPanel";

export function CreateTokenPageClient() {
  const router = useRouter();
  const { activeNetwork, supports, unavailableReason } =
    useGlobalNetwork("solana");

  const canCreate = supports("token_creation");

  return (
    <PageContainer>
      <PageHeader
        title="Create Token"
        description="Launch an immutable fixed-supply meme token on Robinhood Chain (4663) or Solana"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="emerald" dot>
              Non-Custodial · $1 Fee
            </Badge>
            <LaunchpadNavBar activeOverride="create" />
          </div>
        }
      />

      {!canCreate ? (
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
