import { RewardsClient } from "@/features/rewards/components/RewardsClient";
import { requireServerSession } from "@/lib/auth/session";
import { getRewardsOverview } from "@/lib/services/rewards";

export default async function RewardsPage({
  searchParams,
}: {
  searchParams?: Promise<{ action?: string }>;
}) {
  const session = await requireServerSession("/rewards");
  const sp = searchParams ? await searchParams : {};
  const overview = await getRewardsOverview(session.user.id);

  return (
    <RewardsClient
      initialOverview={overview}
      openPayoutInitially={sp.action === "payout"}
    />
  );
}
