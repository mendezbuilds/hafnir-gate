import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageContainer } from "@/components/layout/PageContainer";
import { GlassPanel } from "@/components/ui";
import { requireAdminSession } from "@/lib/auth/session";
import { DbcDevnetConfigClient } from "./DbcDevnetConfigClient";

export async function DbcDevnetConfigAdminGate() {
  const adminAuth = await requireAdminSession();

  if (!adminAuth.ok) {
    if (adminAuth.status === 401) {
      redirect("/login?callbackUrl=%2Fadmin%2Fdbc-devnet-config");
    }

    return (
      <PageContainer className="py-12 max-w-xl">
        <GlassPanel padding="lg" className="space-y-2">
          <h1 className="text-base font-bold text-[#f4f8fa]">
            403 — Forbidden
          </h1>
          <p className="text-xs text-[#96aab6]">{adminAuth.error}</p>
        </GlassPanel>
      </PageContainer>
    );
  }

  return <DbcDevnetConfigClient />;
}

export default function DbcDevnetConfigAdminPage() {
  return (
    <Suspense fallback={null}>
      <DbcDevnetConfigAdminGate />
    </Suspense>
  );
}
