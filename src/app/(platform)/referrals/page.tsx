import { ReferralsClient } from "@/features/referrals/components/ReferralsClient";
import { requireServerSession } from "@/lib/auth/session";

export default async function ReferralsPage() {
  await requireServerSession("/referrals");
  return <ReferralsClient />;
}
