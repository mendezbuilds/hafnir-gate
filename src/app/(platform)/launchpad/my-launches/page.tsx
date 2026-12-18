import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { LaunchpadNavBar } from "@/features/launchpad/components/LaunchpadNavBar";
import { MyLaunchesPanel } from "@/features/launchpad/components/MyLaunchesPanel";

export default function MyLaunchesPage() {
  return (
    <PageContainer className="space-y-6">
      <PageHeader
        title="My Launches"
        description="Track tokens created by your wallet on HAFNIR Native Launchpad"
        actions={<LaunchpadNavBar activeOverride="my_launches" />}
      />
      <MyLaunchesPanel />
    </PageContainer>
  );
}
