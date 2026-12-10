"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowRight,
  AtSign,
  CheckCircle2,
  Image as ImageIcon,
  Loader2,
  Mail,
  User,
} from "lucide-react";
import { HafnirLogo } from "@/components/brand/HafnirLogo";
import { Badge, Button, GlassPanel, Input } from "@/components/ui";
import { authClient } from "@/lib/auth/auth-client";
import { profileUpdateSchema, usernameSchema } from "@/lib/profile/validation";

interface ProfileSetupViewProps {
  initialName?: string;
  initialEmail?: string | null;
  initialUsername?: string | null;
  emailVerified?: boolean;
}

type AvailabilityState = "idle" | "checking" | "available" | "unavailable";

export function ProfileSetupView({
  initialName = "",
  initialEmail = "",
  initialUsername = "",
  emailVerified = false,
}: ProfileSetupViewProps) {
  const router = useRouter();
  const [username, setUsername] = useState(initialUsername ?? "");
  const isDefaultName =
    initialName === "HAFNIR Trader" ||
    (Boolean(initialEmail) && initialName === initialEmail);
  const [name, setName] = useState(isDefaultName ? "" : initialName);
  const [email, setEmail] = useState(initialEmail ?? "");
  const [image, setImage] = useState("");

  const [availability, setAvailability] = useState<AvailabilityState>("idle");
  const [availabilityNote, setAvailabilityNote] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  function handleUsernameChange(nextValue: string) {
    setUsername(nextValue);
    const trimmed = nextValue.trim();
    if (!trimmed) {
      setAvailability("idle");
      setAvailabilityNote(null);
      return;
    }

    const parsed = usernameSchema.safeParse(trimmed);
    if (!parsed.success) {
      setAvailability("unavailable");
      setAvailabilityNote(parsed.error.issues[0]?.message ?? "Invalid username");
      return;
    }

    setAvailability("checking");
    setAvailabilityNote(null);
  }

  useEffect(() => {
    const trimmed = username.trim();
    if (!trimmed || !usernameSchema.safeParse(trimmed).success) {
      return;
    }

    let active = true;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/profile/username-available?username=${encodeURIComponent(trimmed)}`,
        );
        const data = (await res.json()) as {
          available?: boolean;
          error?: string | null;
        };
        if (!active) return;

        if (res.ok && data.available) {
          setAvailability("available");
          setAvailabilityNote("Username is available");
        } else {
          setAvailability("unavailable");
          setAvailabilityNote(data.error ?? "Username is unavailable");
        }
      } catch {
        if (!active) return;
        setAvailability("idle");
      }
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [username]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFieldErrors({});
    setFormError(null);

    const parsed = profileUpdateSchema.safeParse({
      username,
      name,
      email,
      image,
    });

    if (!parsed.success) {
      const nextErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "form");
        if (!nextErrors[key]) {
          nextErrors[key] = issue.message;
        }
      }
      setFieldErrors(nextErrors);
      return;
    }

    if (availability === "unavailable") {
      setFieldErrors({
        username: availabilityNote ?? "Choose an available username",
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });

      const data = (await res.json()) as {
        error?: string;
        verificationSent?: boolean;
        user?: {
          username?: string | null;
          onboardingCompleted?: boolean;
        };
      };

      if (!res.ok) {
        setFormError(data.error ?? "Unable to save profile. Please try again.");
        return;
      }

      if (!data.user?.username?.trim() || data.user.onboardingCompleted === false) {
        setFormError("Profile completion could not be confirmed. Please try again.");
        return;
      }

      // Refresh client-side Better Auth session store and browser cookie cache
      // before navigating so useSession() and server components agree.
      try {
        await authClient.getSession({ query: { disableCookieCache: true } });
      } catch {
        // Non-fatal: PATCH /api/profile already refreshed Set-Cookie and server checks DB.
      }

      if (data.verificationSent && parsed.data.email) {
        router.push(
          `/verify-email?pending=1&email=${encodeURIComponent(parsed.data.email)}`,
        );
      } else {
        router.push("/dashboard");
      }
      router.refresh();
    } catch {
      setFormError("Unable to save profile right now. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <GlassPanel
      variant="elevated"
      padding="lg"
      className="w-full max-w-[440px] rounded-3xl px-7 py-9 sm:px-8 sm:py-10"
    >
      <div className="flex flex-col items-center text-center">
        <HafnirLogo showWordmark={false} size="lg" className="mb-2.5" />
        <span className="font-mono text-[11px] font-medium uppercase tracking-[0.3em] text-[#d4e1e8]">
          HAFNIR
        </span>
        <Badge
          variant="emerald"
          dot
          className="mt-5 font-mono text-[10px] uppercase tracking-[0.14em]"
        >
          {emailVerified ? "Email Verified" : "Wallet Verified"}
        </Badge>
        <h1 className="font-editorial mt-4 text-2xl font-semibold tracking-tight text-[#f4f8fa] sm:text-[26px]">
          Complete Your{" "}
          <span className="font-editorial-serif text-[30px] font-normal italic text-[#84fbe0]">
            Profile
          </span>
        </h1>
        <p className="mt-1.5 text-sm text-[#96aab6]">
          Choose a unique HAFNIR username to enter the dashboard.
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

      <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4" noValidate>
        <div>
          <Input
            name="username"
            label="Username (Required)"
            placeholder="hafnir_trader"
            autoComplete="username"
            leftAddon={<AtSign className="h-4 w-4" />}
            rightAddon={
              availability === "checking" ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#96aab6]" />
              ) : availability === "available" ? (
                <CheckCircle2 className="h-4 w-4 text-[#19e6a2]" />
              ) : availability === "unavailable" ? (
                <AlertCircle className="h-4 w-4 text-[#ff9fa7]" />
              ) : null
            }
            value={username}
            onChange={(e) => handleUsernameChange(e.target.value)}
            error={fieldErrors.username}
            required
          />
          {availabilityNote && !fieldErrors.username ? (
            <p
              className={`mt-1 text-xs ${
                availability === "available"
                  ? "text-[#19e6a2]"
                  : "text-[#ff9fa7]"
              }`}
            >
              {availabilityNote}
            </p>
          ) : null}
        </div>

        <Input
          name="name"
          label="Full Name (Optional)"
          placeholder="Alex Mercer"
          autoComplete="name"
          leftAddon={<User className="h-4 w-4" />}
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={fieldErrors.name}
        />

        {!(initialEmail && emailVerified) ? (
          <Input
            name="email"
            type="email"
            label="Email Address (Optional)"
            placeholder="trader@hafnir.io"
            autoComplete="email"
            leftAddon={<Mail className="h-4 w-4" />}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={fieldErrors.email}
            hint="If added, we will send a verification link via Resend."
          />
        ) : null}

        <Input
          name="image"
          type="url"
          label="Profile Image URL (Optional)"
          placeholder="https://example.com/avatar.png"
          leftAddon={<ImageIcon className="h-4 w-4" />}
          value={image}
          onChange={(e) => setImage(e.target.value)}
          error={fieldErrors.image}
        />

        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="mt-2 h-11 w-full rounded-full"
          isLoading={isSubmitting}
          rightIcon={<ArrowRight className="h-4 w-4" />}
        >
          Continue to Dashboard
        </Button>
      </form>
    </GlassPanel>
  );
}
