"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import {
  AlertCircle,
  AtSign,
  CheckCircle2,
  Image as ImageIcon,
  Mail,
  Plus,
  ShieldCheck,
  Trash2,
  User,
  Wallet,
} from "lucide-react";
import { Badge, Button, GlassPanel, Input } from "@/components/ui";
import { useWalletModal } from "@/features/wallet/components/WalletProviders";
import { profileUpdateSchema } from "@/lib/profile/validation";

export interface LinkedWalletRecord {
  id: string;
  chainFamily: string;
  chainId: string;
  address: string;
  walletProvider: string;
  isPrimary: boolean;
}

interface SettingsProfileClientProps {
  initialUser: {
    name: string;
    username: string | null;
    email: string | null;
    emailVerified: boolean;
    image: string | null;
  };
  initialWallets: LinkedWalletRecord[];
}

function shortenAddress(address: string): string {
  if (address.length <= 14) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function SettingsProfileClient({
  initialUser,
  initialWallets,
}: SettingsProfileClientProps) {
  const router = useRouter();
  const { openWalletModal } = useWalletModal();

  const [username, setUsername] = useState(initialUser.username ?? "");
  const [name, setName] = useState(initialUser.name);
  const [email, setEmail] = useState(initialUser.email ?? "");
  const [image, setImage] = useState(initialUser.image ?? "");
  const [wallets, setWallets] = useState<LinkedWalletRecord[]>(initialWallets);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [unlinkingId, setUnlinkingId] = useState<string | null>(null);

  async function refreshWallets() {
    try {
      const res = await fetch("/api/profile/wallets");
      if (res.ok) {
        const data = (await res.json()) as { wallets: LinkedWalletRecord[] };
        setWallets(data.wallets);
      }
    } catch {
      // ignore transient error
    }
  }

  async function handleSaveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFieldErrors({});
    setStatusMessage(null);
    setErrorMessage(null);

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

    setIsSaving(true);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });

      const data = (await res.json()) as {
        error?: string;
        verificationSent?: boolean;
      };

      if (!res.ok) {
        setErrorMessage(data.error ?? "Failed to update profile.");
        return;
      }

      setStatusMessage(
        data.verificationSent
          ? "Profile saved. A verification email has been sent to your new address."
          : "Profile updated successfully.",
      );
      router.refresh();
    } catch {
      setErrorMessage("Unable to save profile right now.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleUnlinkWallet(walletId: string) {
    setErrorMessage(null);
    setStatusMessage(null);
    setUnlinkingId(walletId);
    try {
      const res = await fetch(`/api/profile/wallets/${walletId}`, {
        method: "DELETE",
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMessage(data.error ?? "Could not unlink wallet.");
        return;
      }
      setWallets((prev) => prev.filter((w) => w.id !== walletId));
      setStatusMessage("Wallet unlinked from your HAFNIR account.");
      router.refresh();
    } catch {
      setErrorMessage("Unable to unlink wallet right now.");
    } finally {
      setUnlinkingId(null);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* HAFNIR Profile Card */}
      <GlassPanel padding="lg">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="hafnir-glass-nested flex h-9 w-9 items-center justify-center rounded-xl text-[#19e6a2]">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-[#f4f8fa]">
                HAFNIR Account &amp; Profile
              </h2>
              <p className="text-xs text-[#96aab6]">
                Manage your unique username, email verification, and profile details
              </p>
            </div>
          </div>

          {initialUser.email ? (
            initialUser.emailVerified ? (
              <Badge variant="emerald" dot>
                Email Verified
              </Badge>
            ) : (
              <Badge variant="warning" dot>
                Verification Pending
              </Badge>
            )
          ) : (
            <Badge variant="silver">Wallet Account</Badge>
          )}
        </div>

        {statusMessage ? (
          <GlassPanel
            variant="emerald"
            padding="sm"
            className="mt-4 rounded-2xl text-xs text-[#84fbe0]"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{statusMessage}</span>
            </div>
          </GlassPanel>
        ) : null}

        {errorMessage ? (
          <GlassPanel
            variant="subtle"
            padding="sm"
            className="mt-4 rounded-2xl border-[#f25f6b]/40 bg-[#f25f6b]/12 text-xs text-[#ff9fa7]"
            role="alert"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          </GlassPanel>
        ) : null}

        <form onSubmit={handleSaveProfile} className="mt-5 flex flex-col gap-4" noValidate>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              name="username"
              label="Username"
              placeholder="hafnir_trader"
              leftAddon={<AtSign className="h-4 w-4" />}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              error={fieldErrors.username}
              required
            />

            <Input
              name="name"
              label="Full Name"
              placeholder="Alex Mercer"
              leftAddon={<User className="h-4 w-4" />}
              value={name}
              onChange={(e) => setName(e.target.value)}
              error={fieldErrors.name}
            />

            <Input
              name="email"
              type="email"
              label="Email Address"
              placeholder="trader@hafnir.io"
              leftAddon={<Mail className="h-4 w-4" />}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              error={fieldErrors.email}
            />

            <Input
              name="image"
              type="url"
              label="Profile Image URL"
              placeholder="https://example.com/avatar.png"
              leftAddon={<ImageIcon className="h-4 w-4" />}
              value={image}
              onChange={(e) => setImage(e.target.value)}
              error={fieldErrors.image}
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="submit"
              variant="primary"
              size="md"
              className="rounded-full px-6"
              isLoading={isSaving}
            >
              Save Profile
            </Button>

            {initialUser.username ? (
              <Link href="/profile">
                <Button variant="glass" size="md" className="rounded-full">
                  View Public Profile
                </Button>
              </Link>
            ) : null}

            {initialUser.email && !initialUser.emailVerified ? (
              <Link
                href={`/verify-email?pending=1&email=${encodeURIComponent(initialUser.email)}`}
              >
                <Button variant="glass" size="md" className="rounded-full">
                  Verify Email
                </Button>
              </Link>
            ) : null}
          </div>
        </form>
      </GlassPanel>

      {/* Verified External Wallets */}
      <GlassPanel padding="lg">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="hafnir-glass-nested flex h-9 w-9 items-center justify-center rounded-xl text-[#84fbe0]">
              <Wallet className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-[#f4f8fa]">
                Verified Wallets
              </h2>
              <p className="text-xs text-[#96aab6]">
                Cryptographically verified EVM &amp; Solana identities linked to your account
              </p>
            </div>
          </div>

          <Button
            variant="glass"
            size="sm"
            className="rounded-full"
            leftIcon={<Plus className="h-3.5 w-3.5 text-[#19e6a2]" />}
            onClick={() =>
              openWalletModal({
                mode: "link",
                onSuccess: () => {
                  void refreshWallets();
                },
              })
            }
          >
            Link Wallet
          </Button>
        </div>

        <div className="mt-4 flex flex-col gap-2.5">
          {wallets.length === 0 ? (
            <GlassPanel variant="nested" padding="sm" className="rounded-2xl">
              <p className="text-xs text-[#96aab6]">
                No external wallets linked yet. Wallet connection is optional and
                can be added anytime.
              </p>
            </GlassPanel>
          ) : (
            wallets.map((w) => (
              <GlassPanel
                key={w.id}
                variant="nested"
                padding="sm"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl"
              >
                <div className="flex items-center gap-3">
                  <Badge variant="emerald" dot className="font-mono text-[10px] uppercase">
                    {w.chainFamily}
                  </Badge>
                  <div>
                    <p className="font-mono text-xs font-medium text-[#f4f8fa]">
                      {shortenAddress(w.address)}
                    </p>
                    <p className="text-[11px] capitalize text-[#6d828e]">
                      {w.walletProvider} · Chain {w.chainId}
                    </p>
                  </div>
                </div>

                <Button
                  variant="ghost"
                  size="sm"
                  isLoading={unlinkingId === w.id}
                  leftIcon={<Trash2 className="h-3.5 w-3.5 text-[#ff9fa7]" />}
                  onClick={() => handleUnlinkWallet(w.id)}
                >
                  Unlink
                </Button>
              </GlassPanel>
            ))
          )}
        </div>
      </GlassPanel>
    </div>
  );
}
