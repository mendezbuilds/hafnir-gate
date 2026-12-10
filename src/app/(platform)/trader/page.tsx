import { TraderDashboardClient } from "@/features/trader/components/TraderDashboardClient";
import { requireServerSession } from "@/lib/auth/session";

export default async function TraderPage() {
  await requireServerSession("/trader");
  return <TraderDashboardClient />;
}
