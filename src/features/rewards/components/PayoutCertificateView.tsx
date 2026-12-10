"use client";

import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Printer,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { HafnirLogo } from "@/components/brand/HafnirLogo";
import { Badge, Button, GlassPanel } from "@/components/ui";
import type { PayoutCertificateRecord } from "@/lib/services/rewards/types";

interface PayoutCertificateViewProps {
  certificate: PayoutCertificateRecord;
}

/**
 * Deterministic 9x9 verification matrix SVG derived from the certificate's verification code.
 */
function VerificationMatrix({ code }: { code: string }) {
  const cells: boolean[] = [];
  for (let i = 0; i < 81; i += 1) {
    const ch = code.charCodeAt(i % code.length) || 72;
    const bit = ((ch * (i + 7)) % 11) < 5;
    cells.push(bit);
  }
  return (
    <svg
      viewBox="0 0 90 90"
      className="h-20 w-20 rounded-xl border border-[#19e6a2]/30 bg-[#04070a] p-1.5"
      aria-label={`Verification matrix for ${code}`}
    >
      {cells.map((filled, idx) => {
        const x = (idx % 9) * 10;
        const y = Math.floor(idx / 9) * 10;
        return filled ? (
          <rect
            key={idx}
            x={x + 1}
            y={y + 1}
            width={8}
            height={8}
            rx={1.5}
            fill={idx % 5 === 0 ? "#84fbe0" : "#19e6a2"}
          />
        ) : null;
      })}
    </svg>
  );
}

export function PayoutCertificateView({
  certificate,
}: PayoutCertificateViewProps) {
  const [copied, setCopied] = useState(false);

  const verificationPath = `/rewards/certificates/${encodeURIComponent(certificate.referenceId)}`;
  const verificationUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}${verificationPath}`
      : verificationPath;

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(verificationUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable
    }
  };

  const handleDownloadJson = () => {
    const payload = {
      issuer: "HAFNIR",
      ...certificate,
      verificationUrl,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${certificate.referenceId}-certificate.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const networkLabel =
    certificate.network === "solana" ? "Solana" : "Robinhood Chain (4663)";

  const explorerUrl =
    certificate.network === "solana"
      ? `https://explorer.solana.com/tx/${certificate.txSignature}`
      : `https://robinhoodchain.blockscout.com/tx/${certificate.txSignature}`;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link
          href="/rewards"
          className="font-mono text-xs text-[#84fbe0] hover:underline"
        >
          ← Back to Rewards &amp; Payouts
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="glass"
            size="sm"
            leftIcon={
              copied ? (
                <Check className="h-3.5 w-3.5 text-[#19e6a2]" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )
            }
            onClick={() => void handleCopyLink()}
          >
            {copied ? "Copied Link" : "Share Verification Link"}
          </Button>
          <Button
            type="button"
            variant="glass"
            size="sm"
            leftIcon={<Download className="h-3.5 w-3.5" />}
            onClick={handleDownloadJson}
          >
            Download JSON
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            leftIcon={<Printer className="h-3.5 w-3.5" />}
            onClick={() => window.print()}
          >
            Print / Save PDF
          </Button>
        </div>
      </div>

      <GlassPanel
        variant="emerald"
        padding="lg"
        className="relative overflow-hidden rounded-3xl border border-[#19e6a2]/35 bg-gradient-to-b from-[#0b151a] via-[#060b0f] to-[#04070a] p-6 sm:p-8"
      >
        {/* Top Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.08] pb-6">
          <div className="flex flex-col gap-2">
            <HafnirLogo size="md" />
            <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-[#84fbe0]">
              OFFICIAL SETTLEMENT CERTIFICATE
            </p>
          </div>
          <Badge variant="positive" dot>
            <CheckCircle2 className="mr-1 h-3 w-3" />
            Verified On-Chain Settlement
          </Badge>
        </div>

        {/* Hero Amount */}
        <div className="my-6 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#6d828e]">
              Recipient
            </p>
            <h1 className="hafnir-display mt-1 text-2xl font-bold text-[#f4f8fa] sm:text-3xl">
              {certificate.recipientDisplayName}
            </h1>
            <p className="mt-1 text-xs text-[#96aab6]">
              {certificate.rewardCategory}
            </p>
          </div>
          <div className="sm:text-right">
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#6d828e]">
              Net Amount Paid (0% HAFNIR Fee)
            </p>
            <p className="mt-1 font-mono text-3xl font-bold text-[#19e6a2] tabular-nums">
              ${certificate.netAmountUsd}
            </p>
          </div>
        </div>

        {/* Details Grid */}
        <div className="grid grid-cols-1 gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4 sm:grid-cols-2">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              Payout Reference ID
            </p>
            <p className="mt-1 font-mono text-xs font-semibold text-[#f4f8fa]">
              {certificate.referenceId}
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              Settlement Date
            </p>
            <p className="mt-1 font-mono text-xs text-[#d2e2eb]">
              {new Date(certificate.paidAt).toUTCString()}
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              Payout Network
            </p>
            <p className="mt-1 font-mono text-xs text-[#84fbe0]">
              {networkLabel}
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              Destination Address
            </p>
            <p className="mt-1 break-all font-mono text-xs text-[#d2e2eb]">
              {certificate.destinationAddress}
            </p>
          </div>
          <div className="sm:col-span-2">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              Transaction Reference
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <p className="break-all font-mono text-xs text-[#f4f8fa]">
                {certificate.txSignature}
              </p>
              <a
                href={explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[11px] text-[#19e6a2] hover:underline print:hidden"
              >
                Explorer <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        </div>

        {/* Footer Verification */}
        <div className="mt-6 flex flex-col items-start justify-between gap-4 border-t border-white/[0.08] pt-5 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3.5">
            <VerificationMatrix code={certificate.verificationCode} />
            <div>
              <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-[#84fbe0]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#19e6a2]" />
                Verification Code
              </p>
              <p className="mt-1 font-mono text-sm font-bold text-[#f4f8fa]">
                {certificate.verificationCode}
              </p>
              <p className="mt-1 break-all font-mono text-[10px] text-[#6d828e]">
                {verificationUrl}
              </p>
            </div>
          </div>
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#5e727e]">
            HAFNIR · 0% PLATFORM FEE
          </p>
        </div>
      </GlassPanel>
    </div>
  );
}
