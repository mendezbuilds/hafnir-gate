"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { AlertCircle, Mail, Wallet } from "lucide-react";
import { GoogleIcon } from "@/components/brand/GoogleIcon";
import { HafnirLogo } from "@/components/brand/HafnirLogo";
import { Button, GlassPanel } from "@/components/ui";
import { EmailOtpFlow } from "@/features/auth/components/EmailOtpFlow";
import { useWalletModal } from "@/features/wallet/components/WalletProviders";
import { signIn } from "@/lib/auth/auth-client";

interface LoginViewProps {
  googleEnabled: boolean;
}

export function LoginView({ googleEnabled }: LoginViewProps) {
  const { openWalletModal } = useWalletModal();
  const searchParams = useSearchParams();
  const callbackUrl = searchParams.get("callbackUrl") || "/dashboard";
  const oauthErrorParam = searchParams.get("error");

  const [showEmailFlow, setShowEmailFlow] = useState(false);
  const [formError, setFormError] = useState<string | null>(
    oauthErrorParam
      ? "Google sign-in was cancelled or could not be verified. Please try again."
      : null,
  );
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

  async function handleGoogleSignIn() {
    setFormError(null);
    setIsGoogleLoading(true);
    try {
      const result = await signIn.social({
        provider: "google",
        callbackURL: callbackUrl.startsWith("/") ? callbackUrl : "/dashboard",
        errorCallbackURL: "/login?error=oauth_failed",
      });
      if (result?.error) {
        setFormError(
          result.error.message ?? "Google sign-in failed. Please try again.",
        );
        setIsGoogleLoading(false);
      }
    } catch {
      setFormError("Unable to start Google sign-in. Please try again.");
      setIsGoogleLoading(false);
    }
  }

  return (
    <GlassPanel
      variant="elevated"
      padding="lg"
      className="w-full max-w-[400px] rounded-3xl px-7 py-9 sm:px-8 sm:py-10"
    >
      {/* Stacked HAFNIR Brand Header matching Screen 2 */}
      <div className="flex flex-col items-center text-center">
        <HafnirLogo showWordmark={false} size="lg" className="mb-2.5" />
        <span className="font-mono text-[11px] font-medium uppercase tracking-[0.3em] text-[#d4e1e8]">
          HAFNIR
        </span>

        <h1 className="font-editorial mt-7 text-2xl font-semibold tracking-tight text-[#f4f8fa] sm:text-[26px]">
          Welcome{" "}
          <span className="font-editorial-serif text-[30px] font-normal italic text-[#84fbe0]">
            Back
          </span>
        </h1>
        <p className="mt-1.5 text-sm text-[#96aab6]">
          Sign in to continue your journey
        </p>
      </div>

      {formError ? (
        <GlassPanel
          variant="subtle"
          padding="sm"
          className="mt-5 rounded-2xl border-[#f25f6b]/40 bg-[#f25f6b]/12"
          role="alert"
        >
          <div className="flex items-start gap-2.5 text-xs text-[#ff9fa7]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{formError}</span>
          </div>
        </GlassPanel>
      ) : null}

      {!showEmailFlow ? (
        <div className="mt-8 flex flex-col gap-3">
          <Button
            variant="light"
            size="lg"
            className="h-12 w-full rounded-full text-sm"
            leftIcon={<Mail className="h-4 w-4" />}
            onClick={() => {
              setFormError(null);
              setShowEmailFlow(true);
            }}
          >
            Continue with Email
          </Button>

          <Button
            variant="glass"
            size="lg"
            className="h-12 w-full rounded-full text-sm"
            leftIcon={<GoogleIcon />}
            isLoading={isGoogleLoading}
            disabled={!googleEnabled}
            onClick={handleGoogleSignIn}
            title={
              googleEnabled
                ? "Continue with Google"
                : "Configure GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to enable Google OAuth"
            }
          >
            Continue with Google
          </Button>

          <Button
            variant="glass"
            size="lg"
            className="h-12 w-full rounded-full border-[#19e6a2]/30 text-sm text-[#84fbe0]"
            leftIcon={<Wallet className="h-4 w-4 text-[#19e6a2]" />}
            onClick={() => openWalletModal({ mode: "auth" })}
          >
            Connect Wallet
          </Button>
        </div>
      ) : (
        <EmailOtpFlow
          mode="login"
          callbackUrl={callbackUrl}
          onBack={() => {
            setShowEmailFlow(false);
            setFormError(null);
          }}
        />
      )}

      <div className="my-7 flex items-center gap-3">
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-white/[0.14] to-transparent" />
        <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#6d828e]">
          or
        </span>
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-white/[0.14] to-transparent" />
      </div>

      <p className="text-center text-xs text-[#96aab6]">
        Don&apos;t have an account?{" "}
        <Link
          href="/signup"
          className="font-semibold text-[#19e6a2] transition-colors hover:text-[#84fbe0]"
        >
          Sign up
        </Link>
      </p>

      <div className="mt-5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[10px] text-[#6d828e]">
        <Link href="/terms" className="hover:text-[#84fbe0] hover:underline">
          Terms
        </Link>
        <Link href="/privacy" className="hover:text-[#84fbe0] hover:underline">
          Privacy
        </Link>
        <Link href="/risk" className="hover:text-[#84fbe0] hover:underline">
          Risk Disclosure
        </Link>
      </div>
    </GlassPanel>
  );
}
