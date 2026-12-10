import { PortfolioClient } from "@/features/portfolio/components/PortfolioClient";
import { requireServerSession } from "@/lib/auth/session";
import { getDashboardOverview } from "@/lib/services/dashboard";

export default async function PortfolioPage() {
  const session = await requireServerSession("/portfolio");
  const { portfolio, marketData } = await getDashboardOverview(session.user);

  return <PortfolioClient portfolio={portfolio} marketData={marketData} />;
}
