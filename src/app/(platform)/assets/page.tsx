import { redirect } from "next/navigation";
import { MarketsDiscoveryClient } from "@/features/markets/components/MarketsDiscoveryClient";
import { getServerSession } from "@/lib/auth/session";
import type { EcosystemId } from "@/lib/market-engine";
import {
  getUserMarketPreference,
  listUserWatchlist,
  type WatchlistEntryRecord,
} from "@/lib/services/market-persistence";

export default async function AssetsPage({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string; q?: string }>;
}) {
  const sp = searchParams ? await searchParams : {};
  if (sp.tab === "trenches") {
    redirect("/trenches");
  }
  if (sp.tab === "perps") {
    redirect("/perps");
  }

  const initialQuery = sp.q?.trim() ?? "";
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
    <MarketsDiscoveryClient
      initialEcosystem={initialEcosystem}
      initialQuery={initialQuery}
      isAuthenticated={Boolean(session)}
      initialWatchlist={initialWatchlist}
    />
  );
}
