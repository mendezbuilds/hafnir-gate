"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AlertCircle, ArrowLeft, Mail, Wallet } from "lucide-react";
import { GoogleIcon } from "@/components/brand/GoogleIcon";
import { HafnirCrystalPrism } from "@/components/brand/HafnirCrystalPrism";
import { HafnirLogo } from "@/components/brand/HafnirLogo";
import { Button, GlassPanel } from "@/components/ui";
import { EmailOtpFlow } from "@/features/auth/components/EmailOtpFlow";
import { useWalletModal } from "@/features/wallet/components/WalletProviders";
import { signIn } from "@/lib/auth/auth-client";

interface SignUpViewProps {
  googleEnabled: boolean;
}

export function SignUpView({ googleEnabled }: SignUpViewProps) {
  const searchParams = useSearchParams();
  const { openWalletModal } = useWalletModal();
  const [showEmailFlow, setShowEmailFlow] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

  useEffect(() => {
    const rawRef = searchParams.get("ref");
    if (!rawRef) return;
    const normalized = rawRef.trim().toUpperCase();
    if (/^HAF-[A-Z2-9]{6,12}$/.test(normalized)) {
      document.cookie = `hafnir_ref=${encodeURIComponent(normalized)}; path=/; max-age=604800; SameSite=Lax`;
    }
  }, [searchParams]);

  async function handleGoogleSignUp() {
    setFormError(null);
    setIsGoogleLoading(true);
    try {
      const result = await signIn.social({
        provider: "google",
        callbackURL: "/dashboard",
        errorCallbackURL: "/signup?error=oauth_failed",
      });
      if (result?.error) {
        setFormError(
          result.error.message ?? "Google sign-up failed. Please try again.",
        );
        setIsGoogleLoading(false);
      }
    } catch {
      setFormError("Unable to start Google sign-up. Please try again.");
      setIsGoogleLoading(false);
    }
  }

  return (
    <div className="mx-auto grid w-full max-w-6xl grid-cols-1 items-center gap-12 py-4 lg:grid-cols-12 lg:gap-16">
      {/* LEFT COLUMN — Open HAFNIR Brand Experience (first on mobile, left on desktop) */}
      <div className="flex flex-col justify-between lg:col-span-6">
        <div>
          <div className="flex items-center justify-between">
            <Link href="/login" aria-label="HAFNIR Home">
              <HafnirLogo size="md" />
            </Link>
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-[#96aab6] transition-colors hover:text-[#f4f8fa] lg:hidden"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to sign in</span>
            </Link>
          </div>

          <div className="mt-8 max-w-md lg:mt-10">
            <p className="mb-3 font-mono text-[11px] uppercase tracking-[0.22em] text-[#6ff7cb]">
              Digital Finance Ecosystem
            </p>
            <h2 className="font-editorial text-4xl font-semibold leading-[1.08] tracking-tight text-[#f4f8fa] sm:text-[44px]">
              Welcome to
              <span className="mt-1 block font-bold text-[#19e6a2]">
                HAFNIR
              </span>
            </h2>
            <p className="mt-4 text-sm leading-relaxed text-[#a8bdc9] sm:text-base">
              Your gateway to a{" "}
              <span className="font-editorial-serif text-lg italic text-[#f4f8fa]">
                connected
              </span>{" "}
              multi-chain finance and trading ecosystem.
            </p>
          </div>
        </div>

        {/* Supporting Crystal Prism Visual */}
        <div className="my-8 flex flex-col items-center lg:items-start">
          <div className="relative flex w-full max-w-sm flex-col items-center">
            <HafnirCrystalPrism className="h-56 w-full sm:h-64" />
            <div className="-mt-4 flex flex-col items-center" aria-hidden="true">
              <div className="h-4 w-56 rounded-full border border-[#84fbe0]/30 bg-gradient-to-b from-[#19e6a2]/25 to-[#061310]/70 shadow-[0_0_30px_rgba(25,230,162,0.4)] backdrop-blur-md" />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-6">
          <p className="font-mono text-[11px] uppercase tracking-[0.24em] text-[#6d828e]">
            Trade · Launch · Build
          </p>
          <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#6ff7cb]/75">
            Non-Custodial
          </span>
        </div>
      </div>

      {/* RIGHT COLUMN — Open Account Registration (second on mobile, right on desktop) */}
      <div className="flex flex-col justify-center lg:col-span-6">
        <div className="mx-auto w-full max-w-md lg:ml-auto lg:mr-0">
          <div className="mb-7 hidden items-center justify-end lg:flex">
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-[#96aab6] transition-colors hover:text-[#f4f8fa]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to sign in</span>
            </Link>
          </div>

          <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-[#6ff7cb]">
            Account Onboarding
          </p>
          <h1 className="font-editorial mt-2 text-2xl font-semibold tracking-tight text-[#f4f8fa] sm:text-3xl">
            Create{" "}
            <span className="font-editorial-serif text-[32px] font-normal italic text-[#84fbe0]">
              Account
            </span>
          </h1>
          <p className="mt-1.5 text-sm text-[#96aab6]">
            Choose your preferred onboarding method.
          </p>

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
            <div className="mt-8 flex flex-col gap-3 transition-all duration-200">
              <Button
                variant="glass"
                size="lg"
                className="h-12 w-full rounded-full text-sm"
                leftIcon={<GoogleIcon />}
                isLoading={isGoogleLoading}
                disabled={!googleEnabled}
                onClick={handleGoogleSignUp}
                title={
                  googleEnabled
                    ? "Continue with Google"
                    : "Configure GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to enable Google OAuth"
                }
              >
                Continue with Google
              </Button>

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
                className="h-12 w-full rounded-full border-[#19e6a2]/30 text-sm text-[#84fbe0]"
                leftIcon={<Wallet className="h-4 w-4 text-[#19e6a2]" />}
                onClick={() => openWalletModal({ mode: "auth" })}
              >
                Connect Wallet
              </Button>
            </div>
          ) : (
            <EmailOtpFlow
              mode="signup"
              onBack={() => {
                setShowEmailFlow(false);
                setFormError(null);
              }}
            />
          )}

          <p className="mt-6 text-center text-xs text-[#96aab6]">
            Already have an account?{" "}
            <Link
              href="/login"
              className="font-semibold text-[#19e6a2] transition-colors hover:text-[#84fbe0]"
            >
              Sign in
            </Link>
          </p>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[10px] text-[#6d828e]">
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
        </div>
      </div>
    </div>
  );
}
