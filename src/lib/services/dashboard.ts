import type { AuthenticatedUser } from "@/lib/auth/session";
import { getUserPlatformActivity, type PlatformActivityRecord } from "./activity";
import { getMarketDataSnapshot, type MarketDataSnapshot } from "./market-data";
import { getUserPortfolioSnapshot, type PortfolioSnapshot } from "./portfolio";

export interface DashboardOverviewData {
  user: {
    id: string;
    name: string;
    username: string | null;
    email: string | null;
    emailVerified: boolean;
    image: string | null;
  };
  portfolio: PortfolioSnapshot;
  marketData: MarketDataSnapshot;
  activities: PlatformActivityRecord[];
}

/**
 * Aggregates authenticated user info, read-only wallet portfolio, modular market data,
 * and real recorded platform activity.
 */
export async function getDashboardOverview(
  user: AuthenticatedUser,
): Promise<DashboardOverviewData> {
  const marketData = await getMarketDataSnapshot();
  const [portfolio, activities] = await Promise.all([
    getUserPortfolioSnapshot(user.id, marketData),
    getUserPlatformActivity(user.id, 8),
  ]);

  return {
    user: {
      id: user.id,
      name: user.name,
      username: user.username ?? null,
      email: user.email ?? null,
      emailVerified: user.emailVerified,
      image: user.image ?? null,
    },
    portfolio,
    marketData,
    activities,
  };
}
