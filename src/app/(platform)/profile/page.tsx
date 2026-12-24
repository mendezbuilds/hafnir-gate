import { Suspense } from "react";
import Link from "next/link";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button, EmptyState } from "@/components/ui";
import { UserProfileClient } from "@/features/profile/components/UserProfileClient";
import { requireServerSession } from "@/lib/auth/session";
import { resolveProfileForViewer } from "@/lib/services/profile-read";
import { User } from "lucide-react";

export default async function ProfilePage() {
  const { user } = await requireServerSession("/profile");

  if (!user.username) {
    return (
      <PageContainer>
        <PageHeader
          title="Your Profile"
          description="Set your @username in Account Settings to activate your public HAFNIR profile"
        />
        <EmptyState
          icon={<User className="h-5 w-5" />}
          title="Username Required"
          description="Choose a unique @username in Settings to unlock your HAFNIR Citizen Profile, trader stats, and creator showcase."
          action={
            <Link href="/settings">
              <Button size="sm" variant="primary">
                Go to Settings
              </Button>
            </Link>
          }
        />
      </PageContainer>
    );
  }

  const resolved = await resolveProfileForViewer(user.username, user.id);

  if (!resolved.ok) {
    return (
      <PageContainer>
        <PageHeader title="Your Profile" />
        <EmptyState
          icon={<User className="h-5 w-5" />}
          title="Profile Unavailable"
          description={resolved.error}
          action={
            <Link href="/settings">
              <Button size="sm" variant="glass">
                Open Settings
              </Button>
            </Link>
          }
        />
      </PageContainer>
    );
  }

  return (
    <Suspense fallback={null}>
      <UserProfileClient profile={resolved.profile} />
    </Suspense>
  );
}
