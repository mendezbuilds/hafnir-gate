import { CreateTokenPageClient } from "@/features/launchpad/components/CreateTokenPageClient";
import { isLaunchpadEnabled } from "@/lib/services/launchpad/feature-flag";

export default function CreateTokenPage() {
  return <CreateTokenPageClient launchpadEnabled={isLaunchpadEnabled()} />;
}
