import { redirect } from "next/navigation";
import { Suspense } from "react";
import { requireAdminCapability } from "@/lib/auth/authorization";
import { getServerSession } from "@/lib/auth/session";
import { AdminCampaignsClient } from "./AdminCampaignsClient";

async function AdminCampaignsGate() {
  const session = await getServerSession();
  if (!session) {
    redirect("/login?next=/admin/campaigns");
  }

  const authz = await requireAdminCapability(session.user.id);
  if (!authz.ok) {
    return (
      <div className="mx-auto max-w-xl px-6 py-20 text-center">
        <h1 className="text-xl font-semibold text-[#f4f8fa]">Access Denied</h1>
        <p className="mt-2 text-sm text-[#96aab6]">
          Administrator access is required to manage Season 1 campaigns and prize payouts.
        </p>
      </div>
    );
  }

  return <AdminCampaignsClient />;
}

export default function AdminCampaignsPage() {
  return (
    <Suspense fallback={null}>
      <AdminCampaignsGate />
    </Suspense>
  );
}
