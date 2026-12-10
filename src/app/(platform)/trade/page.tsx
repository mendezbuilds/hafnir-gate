import { PageContainer } from "@/components/layout/PageContainer";
import { HistoricalMarketChart } from "@/features/trading/components/HistoricalMarketChart";
import { MultiChainTradeTerminal } from "@/features/trading/components/MultiChainTradeTerminal";
import { getServerSession } from "@/lib/auth/session";
import type { EcosystemId } from "@/lib/market-engine";
import { getAssetMarketHistory } from "@/lib/services/market-data";
import { getUserMarketPreference } from "@/lib/services/market-persistence";

export default async function TradePage() {
  const session = await getServerSession();
  let initialEcosystem: EcosystemId = "all";

  if (session) {
    const prefRes = await getUserMarketPreference(session.user.id);
    if (prefRes.ok) {
      initialEcosystem = prefRes.data.preferredMarketChain;
    }
  }

  const initialHistory = await getAssetMarketHistory("SOL", "24H");

  return (
    <PageContainer className="gap-4">
      <MultiChainTradeTerminal
        initialEcosystem={initialEcosystem}
        isAuthenticated={Boolean(session)}
      />

      <HistoricalMarketChart initialData={initialHistory} />
    </PageContainer>
  );
}
