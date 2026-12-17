"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { AlertCircle, ArrowRight, CheckCircle2, KeyRound, Mail } from "lucide-react";
import { Button, GlassPanel, Input } from "@/components/ui";
import { emailOtp, signIn } from "@/lib/auth/auth-client";
import {
  emailOtpRequestSchema,
  emailOtpVerifySchema,
} from "@/lib/auth/validation";

const RESEND_COOLDOWN_SECONDS = 60;

interface EmailOtpFlowProps {
  mode: "signup" | "login";
  callbackUrl?: string;
  onBack: () => void;
}

/**
 * Passwordless 6-digit Email OTP flow (email entry -> code verification with resend cooldown).
 */
export function EmailOtpFlow({
  mode,
  callbackUrl = "/dashboard",
  onBack,
}: EmailOtpFlowProps) {
  const router = useRouter();
  const [step, setStep] = useState<"email" | "otp" | "success">("email");
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  async function sendCode(targetEmail: string, isResend = false) {
    setFormError(null);
    setStatusNote(null);
    setIsSending(true);
    try {
      const result = await emailOtp.sendVerificationOtp({
        email: targetEmail,
        type: "sign-in",
      });

      if (result.error) {
        if (result.error.status === 429) {
          setFormError("Too many requests. Please wait a minute and try again.");
        } else {
          setFormError(
            result.error.message ??
              "Unable to send verification code. Please try again.",
          );
        }
        return false;
      }

      setCooldown(RESEND_COOLDOWN_SECONDS);
      setStatusNote(
        isResend
          ? "A new 6-digit verification code has been sent. It expires in 5 minutes."
          : "A 6-digit verification code has been sent. It expires in 5 minutes.",
      );
      return true;
    } catch {
      setFormError("Unable to reach authentication service. Please try again.");
      return false;
    } finally {
      setIsSending(false);
    }
  }

  async function handleRequestOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFieldError(undefined);
    setFormError(null);

    const parsed = emailOtpRequestSchema.safeParse({ email });
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message);
      return;
    }

    const ok = await sendCode(parsed.data.email);
    if (ok) {
      setEmail(parsed.data.email);
      setStep("otp");
    }
  }

  async function handleVerifyOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFieldError(undefined);
    setFormError(null);

    const parsed = emailOtpVerifySchema.safeParse({ email, otp });
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message);
      return;
    }

    setIsVerifying(true);
    try {
      const result = await signIn.emailOtp({
        email: parsed.data.email,
        otp: parsed.data.otp,
      });

      if (result.error) {
        setFormError(
          result.error.message ??
            "Invalid or expired verification code. Please try again.",
        );
        return;
      }

      setStep("success");
      const signedInUser = result.data?.user as
        | { username?: string | null }
        | undefined;
      const target = !signedInUser?.username?.trim()
        ? "/onboarding/profile"
        : callbackUrl.startsWith("/")
          ? callbackUrl
          : "/dashboard";
      router.push(target);
      router.refresh();
    } catch {
      setFormError("Unable to verify code right now. Please try again.");
    } finally {
      setIsVerifying(false);
    }
  }

  async function handleResend() {
    if (cooldown > 0 || isSending) return;
    await sendCode(email, true);
  }

  if (step === "success") {
    return (
      <GlassPanel variant="emerald" padding="md" className="mt-6 rounded-2xl">
        <div className="flex items-center gap-3 text-sm text-[#84fbe0]">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-[#19e6a2]" />
          <div>
            <p className="font-semibold text-[#f4f8fa]">Verified</p>
            <p className="text-xs text-[#a8bdc9]">
              Signing you into your HAFNIR dashboard...
            </p>
          </div>
        </div>
      </GlassPanel>
    );
  }

  if (step === "otp") {
    return (
      <form
        onSubmit={handleVerifyOtp}
        className="mt-6 flex flex-col gap-4 transition-all duration-200"
        noValidate
      >
        {formError ? (
          <GlassPanel
            variant="subtle"
            padding="sm"
            className="rounded-2xl border-[#f25f6b]/40 bg-[#f25f6b]/12"
            role="alert"
          >
            <div className="flex items-start gap-2.5 text-xs text-[#ff9fa7]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          </GlassPanel>
        ) : statusNote ? (
          <GlassPanel
            variant="emerald"
            padding="sm"
            className="rounded-2xl text-xs text-[#84fbe0]"
          >
            {statusNote}
          </GlassPanel>
        ) : null}

        <div className="flex items-center justify-between text-xs">
          <span className="truncate text-[#96aab6]">
            Code sent to <strong className="text-[#f4f8fa]">{email}</strong>
          </span>
          <button
            type="button"
            onClick={() => {
              setStep("email");
              setOtp("");
              setFormError(null);
              setFieldError(undefined);
            }}
            className="shrink-0 font-medium text-[#19e6a2] transition-colors hover:text-[#84fbe0] cursor-pointer"
          >
            Change email
          </button>
        </div>

        <Input
          name="otp"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          label="6-Digit Verification Code"
          placeholder="000000"
          leftAddon={<KeyRound className="h-4 w-4" />}
          className="font-mono tracking-[0.28em]"
          value={otp}
          onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
          error={fieldError}
          required
        />

        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="h-11 w-full rounded-full"
          isLoading={isVerifying}
          rightIcon={<ArrowRight className="h-4 w-4" />}
        >
          Verify &amp; Continue
        </Button>

        <div className="flex items-center justify-between text-xs">
          <button
            type="button"
            disabled={cooldown > 0 || isSending}
            onClick={handleResend}
            className="font-medium text-[#19e6a2] transition-colors hover:text-[#84fbe0] disabled:text-[#5e727e] cursor-pointer disabled:cursor-default"
          >
            {isSending
              ? "Sending..."
              : cooldown > 0
                ? `Resend code in ${cooldown}s`
                : "Resend code"}
          </button>

          <button
            type="button"
            onClick={onBack}
            className="text-[#96aab6] transition-colors hover:text-[#f4f8fa] cursor-pointer"
          >
            {mode === "signup" ? "Other sign-up options" : "Other sign-in options"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <form
      onSubmit={handleRequestOtp}
      className="mt-6 flex flex-col gap-4 transition-all duration-200"
      noValidate
    >
      {formError ? (
        <GlassPanel
          variant="subtle"
          padding="sm"
          className="rounded-2xl border-[#f25f6b]/40 bg-[#f25f6b]/12"
          role="alert"
        >
          <div className="flex items-start gap-2.5 text-xs text-[#ff9fa7]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{formError}</span>
          </div>
        </GlassPanel>
      ) : null}

      <Input
        name="email"
        type="email"
        label="Email Address"
        placeholder="trader@hafnir.io"
        autoComplete="email"
        leftAddon={<Mail className="h-4 w-4" />}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        error={fieldError}
        hint="We will email you a 6-digit one-time code. No password needed."
        required
      />

      <Button
        type="submit"
        variant="primary"
        size="lg"
        className="h-11 w-full rounded-full"
        isLoading={isSending}
        rightIcon={<ArrowRight className="h-4 w-4" />}
      >
        Send 6-Digit Code
      </Button>

      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="rounded-full"
        onClick={onBack}
      >
        {mode === "signup" ? "Other sign-up options" : "Other sign-in options"}
      </Button>
    </form>
  );
}
