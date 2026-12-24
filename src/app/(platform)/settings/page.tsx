import { eq } from "drizzle-orm";
import { SettingsProfileClient } from "@/features/profile/components/SettingsProfileClient";
import { requireServerSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { walletIdentity } from "@/lib/db/schema";

export default async function SettingsPage() {
  const { user } = await requireServerSession("/settings");

  const db = getDb();
  const wallets = await db.query.walletIdentity.findMany({
    where: eq(walletIdentity.userId, user.id),
  });

  return (
    <SettingsProfileClient
      initialUser={{
        name: user.name,
        username: user.username ?? null,
        email: user.email ?? null,
        emailVerified: user.emailVerified,
        image: user.image ?? null,
        bio: user.bio ?? null,
        websiteUrl: user.websiteUrl ?? null,
        xHandle: user.xHandle ?? null,
        isPublicProfile: user.isPublicProfile ?? false,
      }}
      initialWallets={wallets.map((w) => ({
        id: w.id,
        chainFamily: w.chainFamily,
        chainId: w.chainId,
        address: w.address,
        walletProvider: w.walletProvider,
        isPrimary: w.isPrimary,
      }))}
    />
  );
}
