import { redirect } from "next/navigation";
import { requireAdminCapability } from "@/lib/auth/authorization";
import { getServerSession } from "@/lib/auth/session";
import { AdminPayoutsClient } from "./AdminPayoutsClient";

export default async function AdminPayoutsPage() {
  const session = await getServerSession();
  if (!session) {
    redirect("/login?next=/admin/payouts");
  }

  const authz = await requireAdminCapability(session.user.id);
  if (!authz.ok) {
    redirect("/dashboard");
  }

  return <AdminPayoutsClient />;
}
