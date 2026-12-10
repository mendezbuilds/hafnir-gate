import { DashboardClient } from "@/features/dashboard/components/DashboardClient";
import { requireServerSession } from "@/lib/auth/session";
import { getDashboardOverview } from "@/lib/services/dashboard";

export default async function DashboardPage() {
  const session = await requireServerSession("/dashboard");
  const initialData = await getDashboardOverview(session.user);

  return <DashboardClient initialData={initialData} />;
}
