import { TrenchesPageClient } from "@/features/markets/components/TrenchesPageClient";
import { getServerSession } from "@/lib/auth/session";
import type { EcosystemId } from "@/lib/market-engine";
import {
  getUserMarketPreference,
  listUserWatchlist,
  type WatchlistEntryRecord,
} from "@/lib/services/market-persistence";

export default async function TrenchesPage() {
  const session = await getServerSession();
  let initialEcosystem: EcosystemId = "all";
  let initialWatchlist: WatchlistEntryRecord[] = [];

  if (session) {
    const [prefRes, wlRes] = await Promise.all([
      getUserMarketPreference(session.user.id),
      listUserWatchlist(session.user.id),
    ]);
    if (prefRes.ok) {
      initialEcosystem = prefRes.data.preferredMarketChain;
    }
    if (wlRes.ok) {
      initialWatchlist = wlRes.data;
    }
  }

  return (
    <TrenchesPageClient
      initialEcosystem={initialEcosystem}
      isAuthenticated={Boolean(session)}
      initialWatchlist={initialWatchlist}
    />
  );
}
