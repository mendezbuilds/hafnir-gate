import { PageContainer } from "@/components/layout/PageContainer";
import { HistoricalMarketChart } from "@/features/trading/components/HistoricalMarketChart";
import { MultiChainTradeTerminal } from "@/features/trading/components/MultiChainTradeTerminal";
import { getServerSession } from "@/lib/auth/session";
import type { EcosystemId } from "@/lib/market-engine";
import { getAssetMarketHistory } from "@/lib/services/market-data";
import { getUserMarketPreference } from "@/lib/services/market-persistence";

const VALID_ECOSYSTEMS = new Set<EcosystemId>([
  "all",
  "solana",
  "robinhood",
  "hyperliquid",
]);

export default async function TradePage({
  searchParams,
}: {
  searchParams?: Promise<{ ecosystem?: string; token?: string }>;
}) {
  const sp = searchParams ? await searchParams : {};
  const session = await getServerSession();
  let initialEcosystem: EcosystemId = "all";

  if (session) {
    const prefRes = await getUserMarketPreference(session.user.id);
    if (prefRes.ok) {
      initialEcosystem = prefRes.data.preferredMarketChain;
    }
  }

  const requestedEcosystem = sp.ecosystem?.trim().toLowerCase() as
    | EcosystemId
    | undefined;
  if (requestedEcosystem && VALID_ECOSYSTEMS.has(requestedEcosystem)) {
    initialEcosystem = requestedEcosystem;
  }

  const initialTokenAddress = sp.token?.trim() || null;
  const initialHistory = await getAssetMarketHistory("SOL", "24H");

  return (
    <PageContainer className="gap-4">
      <MultiChainTradeTerminal
        initialEcosystem={initialEcosystem}
        initialTokenAddress={initialTokenAddress}
        isAuthenticated={Boolean(session)}
      />

      <HistoricalMarketChart initialData={initialHistory} />
    </PageContainer>
  );
}
