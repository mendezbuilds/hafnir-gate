import { Suspense } from "react";
import { AuthBackdrop } from "@/features/auth/components/AuthBackdrop";
import { VerifyEmailView } from "@/features/auth/components/VerifyEmailView";

export default function VerifyEmailPage() {
  return (
    <AuthBackdrop>
      <Suspense fallback={null}>
        <VerifyEmailView />
      </Suspense>
    </AuthBackdrop>
  );
}
