import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AuthBackdrop } from "@/features/auth/components/AuthBackdrop";
import { SignUpView } from "@/features/auth/components/SignUpView";
import { getServerSession, needsProfileOnboarding } from "@/lib/auth/session";
import { isGoogleOAuthConfigured } from "@/lib/env";

async function SignUpContent() {
  const session = await getServerSession();
  if (session) {
    redirect(
      needsProfileOnboarding(session.user)
        ? "/onboarding/profile"
        : "/dashboard",
    );
  }

  return <SignUpView googleEnabled={isGoogleOAuthConfigured()} />;
}

export default function SignUpPage() {
  return (
    <AuthBackdrop showHeader={false}>
      <Suspense fallback={null}>
        <SignUpContent />
      </Suspense>
    </AuthBackdrop>
  );
}
