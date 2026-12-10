"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { NetworkUnavailableNotice } from "@/components/layout/NetworkUnavailableNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge } from "@/components/ui";
import { useGlobalNetwork } from "@/features/network/NetworkContext";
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
        description="Launch an immutable fixed-supply token on Solana or Robinhood Chain"
        actions={
          <div className="flex items-center gap-2">
            <Badge variant="emerald" dot>
              Non-Custodial
            </Badge>
            <Link
              href="/launchpad"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.03] px-3 py-2 text-xs font-medium text-[#cfdce3] hover:border-white/[0.2] hover:text-[#f4f8fa]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Launchpad
            </Link>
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
