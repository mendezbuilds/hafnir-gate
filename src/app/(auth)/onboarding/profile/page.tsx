import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AuthBackdrop } from "@/features/auth/components/AuthBackdrop";
import { ProfileSetupView } from "@/features/auth/components/ProfileSetupView";
import { needsProfileOnboarding, requireServerSession } from "@/lib/auth/session";

async function OnboardingContent() {
  const session = await requireServerSession("/onboarding/profile");

  if (!needsProfileOnboarding(session.user)) {
    redirect("/dashboard");
  }

  return (
    <ProfileSetupView
      initialName={session.user.name}
      initialEmail={session.user.email}
      initialUsername={session.user.username}
      emailVerified={session.user.emailVerified}
    />
  );
}

export default function OnboardingProfilePage() {
  return (
    <AuthBackdrop>
      <Suspense fallback={null}>
        <OnboardingContent />
      </Suspense>
    </AuthBackdrop>
  );
}
