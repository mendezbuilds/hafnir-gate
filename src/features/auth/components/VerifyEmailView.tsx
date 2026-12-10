"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AlertCircle, ArrowRight, CheckCircle2, Mail } from "lucide-react";
import { HafnirLogo } from "@/components/brand/HafnirLogo";
import { Badge, Button, GlassPanel, Input } from "@/components/ui";
import { sendVerificationEmail, verifyEmail } from "@/lib/auth/auth-client";

type VerifyStatus = "pending" | "verifying" | "verified" | "error";

export function VerifyEmailView() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token");
  const initialEmail = searchParams.get("email") ?? "";

  const [status, setStatus] = useState<VerifyStatus>(
    token ? "verifying" : "pending",
  );
  const [resendEmail, setResendEmail] = useState(initialEmail);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [resendMessage, setResendMessage] = useState<string | null>(null);
  const [isResending, setIsResending] = useState(false);

  useEffect(() => {
    if (!token) return;

    let active = true;
    async function runVerification(verificationToken: string) {
      setStatus("verifying");
      setErrorMessage(null);
      try {
        const result = await verifyEmail({
          query: { token: verificationToken },
        });

        if (!active) return;
        if (result.error) {
          setStatus("error");
          setErrorMessage(
            result.error.message ??
              "This verification link is invalid or has expired.",
          );
          return;
        }
        setStatus("verified");
      } catch {
        if (!active) return;
        setStatus("error");
        setErrorMessage("Unable to verify email. Please request a new link.");
      }
    }

    void runVerification(token);
    return () => {
      active = false;
    };
  }, [token]);

  async function handleResend() {
    if (!resendEmail.trim()) {
      setErrorMessage("Enter your email address to resend verification.");
      return;
    }

    setErrorMessage(null);
    setResendMessage(null);
    setIsResending(true);
    try {
      const result = await sendVerificationEmail({
        email: resendEmail.trim(),
        callbackURL: "/verify-email",
      });
      if (result.error) {
        setErrorMessage(
          result.error.message ?? "Could not resend verification email.",
        );
        return;
      }
      setResendMessage(
        "A new verification link has been sent if the account is eligible.",
      );
    } catch {
      setErrorMessage("Unable to send verification email right now.");
    } finally {
      setIsResending(false);
    }
  }

  return (
    <GlassPanel
      variant="elevated"
      padding="lg"
      className="w-full max-w-[400px] rounded-3xl px-7 py-9 sm:px-8 sm:py-10"
    >
      <div className="flex flex-col items-center text-center">
        <HafnirLogo showWordmark={false} size="lg" className="mb-2.5" />
        <span className="font-mono text-[11px] font-medium uppercase tracking-[0.3em] text-[#d4e1e8]">
          HAFNIR
        </span>

        {status === "verifying" ? (
          <>
            <Badge variant="emerald" dot className="mt-6 mb-3 font-mono text-[10px] uppercase tracking-[0.14em]">
              Verifying
            </Badge>
            <h1 className="font-editorial text-2xl font-semibold tracking-tight text-[#f4f8fa]">
              Confirming Your{" "}
              <span className="font-editorial-serif text-[28px] font-normal italic text-[#84fbe0]">
                Email
              </span>
            </h1>
            <p className="mt-2 text-sm text-[#96aab6]">
              Please wait while we validate your verification token.
            </p>
          </>
        ) : status === "verified" ? (
          <>
            <div className="mt-6 mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#19e6a2]/35 bg-[#19e6a2]/15 text-[#19e6a2]">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <h1 className="font-editorial text-2xl font-semibold tracking-tight text-[#f4f8fa]">
              Email{" "}
              <span className="font-editorial-serif text-[28px] font-normal italic text-[#84fbe0]">
                Verified
              </span>
            </h1>
            <p className="mt-2 text-sm text-[#96aab6]">
              Your HAFNIR account email is confirmed. You can now access the
              full platform.
            </p>
            <Link href="/dashboard" className="mt-7 w-full">
              <Button
                variant="primary"
                size="lg"
                className="h-11 w-full rounded-full"
                rightIcon={<ArrowRight className="h-4 w-4" />}
              >
                Continue to Dashboard
              </Button>
            </Link>
          </>
        ) : (
          <>
            <div className="mt-6 mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-white/15 bg-white/[0.06] text-[#84fbe0]">
              {status === "error" ? (
                <AlertCircle className="h-6 w-6 text-[#ff9fa7]" />
              ) : (
                <Mail className="h-6 w-6" />
              )}
            </div>
            <h1 className="font-editorial text-2xl font-semibold tracking-tight text-[#f4f8fa]">
              {status === "error" ? (
                "Verification Link Expired"
              ) : (
                <>
                  Verify Your{" "}
                  <span className="font-editorial-serif text-[28px] font-normal italic text-[#84fbe0]">
                    Email
                  </span>
                </>
              )}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-[#96aab6]">
              {status === "error"
                ? errorMessage ?? "Your verification link is invalid or expired."
                : "We sent a secure verification link to your inbox. Your dashboard is already accessible while verification is pending."}
            </p>

            {resendMessage ? (
              <GlassPanel
                variant="emerald"
                padding="sm"
                className="mt-4 w-full rounded-2xl text-left text-xs text-[#84fbe0]"
              >
                {resendMessage}
              </GlassPanel>
            ) : null}

            {errorMessage && status !== "error" ? (
              <GlassPanel
                variant="subtle"
                padding="sm"
                className="mt-4 w-full rounded-2xl border-[#f25f6b]/35 bg-[#f25f6b]/10 text-left text-xs text-[#ff9fa7]"
              >
                {errorMessage}
              </GlassPanel>
            ) : null}

            <div className="mt-6 flex w-full flex-col gap-3 text-left">
              <Input
                name="email"
                type="email"
                label="Email Address"
                placeholder="trader@hafnir.io"
                value={resendEmail}
                onChange={(e) => setResendEmail(e.target.value)}
              />
              <Button
                variant="glass"
                size="md"
                className="h-11 w-full rounded-full"
                isLoading={isResending}
                onClick={handleResend}
              >
                Resend Verification Email
              </Button>
              <Link href="/dashboard" className="w-full">
                <Button
                  variant="primary"
                  size="md"
                  className="h-11 w-full rounded-full"
                  rightIcon={<ArrowRight className="h-4 w-4" />}
                >
                  Continue to Dashboard
                </Button>
              </Link>
            </div>
          </>
        )}
      </div>
    </GlassPanel>
  );
}
