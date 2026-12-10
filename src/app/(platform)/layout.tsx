import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { ReferralCookieConsumer } from "@/features/referrals/components/ReferralCookieConsumer";
import { needsProfileOnboarding, requireServerSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { walletIdentity } from "@/lib/db/schema";

async function PlatformGate({ children }: { children: ReactNode }) {
  const session = await requireServerSession("/dashboard");

  if (needsProfileOnboarding(session.user)) {
    redirect("/onboarding/profile");
  }

  const cookieStore = await cookies();
  const hasRefCookie = Boolean(cookieStore.get("hafnir_ref")?.value);

  const wallets = process.env.DATABASE_URL
    ? await getDb().query.walletIdentity.findMany({
        where: eq(walletIdentity.userId, session.user.id),
      })
    : [];

  return (
    <AppShell
      user={session.user}
      wallets={wallets.map((w) => ({
        id: w.id,
        chainFamily: w.chainFamily,
        address: w.address,
        walletProvider: w.walletProvider,
      }))}
    >
      {hasRefCookie ? <ReferralCookieConsumer /> : null}
      {children}
    </AppShell>
  );
}

export default function PlatformLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <PlatformGate>{children}</PlatformGate>
    </Suspense>
  );
}
