"use client";

import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Share2,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { HafnirLogo } from "@/components/brand/HafnirLogo";
import { Badge, Button, GlassPanel } from "@/components/ui";
import { getExplorerTxUrl } from "@/lib/explorer";
import {
  buildCertificateShareText,
  resolvePayoutCertificateHeading,
} from "@/lib/services/certificates/titles";
import type { PayoutCertificateRecord } from "@/lib/services/rewards/types";

interface PayoutCertificateViewProps {
  certificate: PayoutCertificateRecord;
}

function getCertificateDisplay(certificate: PayoutCertificateRecord) {
  if (certificate.title?.trim()) {
    const title = certificate.title.trim();
    const subtitle = certificate.subtitle ?? null;
    const breakdown = certificate.breakdown ?? [];
    const shareText =
      certificate.shareText ??
      buildCertificateShareText({
        title,
        subtitle,
        amountUsd: certificate.netAmountUsd,
        referenceId: certificate.referenceId,
      });
    return { title, subtitle, breakdown, shareText };
  }
  const heading = resolvePayoutCertificateHeading({
    rewardTypesSummary: certificate.rewardTypesSummary,
    rewardCategory: certificate.rewardCategory,
  });
  return {
    title: heading.title,
    subtitle: heading.subtitle,
    breakdown: heading.breakdown,
    shareText: buildCertificateShareText({
      title: heading.title,
      subtitle: heading.subtitle,
      amountUsd: certificate.netAmountUsd,
      referenceId: certificate.referenceId,
    }),
  };
}

/**
 * Deterministic 9x9 verification matrix SVG derived from the certificate's verification code.
 */
function VerificationMatrix({ code }: { code: string }) {
  const cells: boolean[] = [];
  for (let i = 0; i < 81; i += 1) {
    const ch = code.charCodeAt(i % code.length) || 72;
    const bit = (ch * (i + 7)) % 11 < 5;
    cells.push(bit);
  }
  return (
    <svg
      viewBox="0 0 90 90"
      className="h-20 w-20 rounded-xl border border-[#19e6a2]/30 bg-[#04070a] p-1.5"
      aria-label={`Verification code matrix for ${code}`}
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

/**
 * Renders a shareable 1200x675 PNG card designed for X posts and phones.
 * Contains ONLY public fields: HAFNIR branding, username, payout USD amount,
 * reward types, date, reference ID, verification code, and QR matrix.
 * Never includes full wallet addresses, emails, or "trading profit".
 */
function renderCertificateCanvas(
  certificate: PayoutCertificateRecord,
  verificationUrl: string,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 675;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  // Deep obsidian gradient backdrop
  const bg = ctx.createLinearGradient(0, 0, 1200, 675);
  bg.addColorStop(0, "#0b1a1e");
  bg.addColorStop(0.5, "#050b0f");
  bg.addColorStop(1, "#020507");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1200, 675);

  // Subtle emerald corner glow
  const glow = ctx.createRadialGradient(200, 120, 40, 200, 120, 520);
  glow.addColorStop(0, "rgba(25, 230, 162, 0.20)");
  glow.addColorStop(1, "rgba(25, 230, 162, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1200, 675);

  // Outer card frame
  ctx.strokeStyle = "rgba(25, 230, 162, 0.45)";
  ctx.lineWidth = 3;
  ctx.strokeRect(36, 36, 1128, 603);

  const display = getCertificateDisplay(certificate);

  // Top brand header
  ctx.fillStyle = "#19e6a2";
  ctx.font = "bold 34px system-ui, -apple-system, sans-serif";
  ctx.fillText("HAFNIR", 80, 108);

  ctx.fillStyle = "#84fbe0";
  ctx.font = "600 20px monospace";
  ctx.fillText(display.title.toUpperCase(), 80, 144);

  // Verified pill
  ctx.fillStyle = "rgba(25, 230, 162, 0.14)";
  ctx.fillRect(880, 76, 240, 44);
  ctx.strokeStyle = "rgba(25, 230, 162, 0.5)";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(880, 76, 240, 44);
  ctx.fillStyle = "#84fbe0";
  ctx.font = "bold 16px monospace";
  ctx.fillText("VERIFIED ON-CHAIN", 912, 104);

  // Recipient & Amount
  ctx.fillStyle = "#8fa3ae";
  ctx.font = "600 18px monospace";
  ctx.fillText("RECIPIENT", 80, 230);

  ctx.fillStyle = "#f4f8fa";
  ctx.font = "bold 46px system-ui, -apple-system, sans-serif";
  ctx.fillText(certificate.recipientDisplayName, 80, 282);

  if (display.subtitle) {
    ctx.fillStyle = "#84fbe0";
    ctx.font = "500 20px system-ui, -apple-system, sans-serif";
    ctx.fillText(display.subtitle.slice(0, 82), 80, 322);
  }

  ctx.fillStyle = "#8fa3ae";
  ctx.font = "600 18px monospace";
  ctx.fillText(`${display.title.toUpperCase()} (USDC · SOLANA)`, 80, 404);

  ctx.fillStyle = "#19e6a2";
  ctx.font = "bold 88px monospace";
  ctx.fillText(`$${certificate.netAmountUsd}`, 80, 496);

  // Metadata strip
  ctx.fillStyle = "#6d828e";
  ctx.font = "600 15px monospace";
  ctx.fillText("REFERENCE ID", 80, 560);
  ctx.fillText("DATE", 430, 560);
  ctx.fillText("VERIFICATION CODE", 720, 560);

  ctx.fillStyle = "#f4f8fa";
  ctx.font = "600 20px monospace";
  ctx.fillText(certificate.referenceId, 80, 592);
  ctx.fillText(
    new Date(certificate.paidAt).toISOString().slice(0, 10),
    430,
    592,
  );
  ctx.fillText(certificate.verificationCode, 720, 592);

  // QR-style verification matrix on bottom right
  const mx = 1000;
  const my = 380;
  const cell = 13;
  ctx.fillStyle = "#04070a";
  ctx.fillRect(mx - 10, my - 10, cell * 9 + 20, cell * 9 + 20);
  ctx.strokeStyle = "rgba(25, 230, 162, 0.45)";
  ctx.lineWidth = 2;
  ctx.strokeRect(mx - 10, my - 10, cell * 9 + 20, cell * 9 + 20);

  const code = certificate.verificationCode;
  for (let i = 0; i < 81; i += 1) {
    const ch = code.charCodeAt(i % code.length) || 72;
    if ((ch * (i + 7)) % 11 < 5) {
      const col = i % 9;
      const row = Math.floor(i / 9);
      ctx.fillStyle = i % 5 === 0 ? "#84fbe0" : "#19e6a2";
      ctx.fillRect(mx + col * cell + 1, my + row * cell + 1, cell - 2, cell - 2);
    }
  }

  // Subtle verification URL hint
  ctx.fillStyle = "#5e727e";
  ctx.font = "13px monospace";
  ctx.fillText(verificationUrl.slice(0, 72), 80, 622);

  return canvas;
}

export function PayoutCertificateView({
  certificate,
}: PayoutCertificateViewProps) {
  const [copied, setCopied] = useState(false);
  const display = getCertificateDisplay(certificate);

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

  const handleDownloadImage = () => {
    const canvas = renderCertificateCanvas(certificate, verificationUrl);
    const dataUrl = canvas.toDataURL("image/png");
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = `${certificate.referenceId}-hafnir-certificate.png`;
    a.click();
  };

  const handleShareOnX = () => {
    const intentUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(display.shareText)}&url=${encodeURIComponent(verificationUrl)}`;
    window.open(intentUrl, "_blank", "noopener,noreferrer");
  };

  const shortTx =
    certificate.txSignature.length > 16
      ? `${certificate.txSignature.slice(0, 6)}…${certificate.txSignature.slice(-6)}`
      : certificate.txSignature;

  const explorerUrl = getExplorerTxUrl(
    certificate.network,
    certificate.txSignature,
  );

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
            {copied ? "Copied Link" : "Copy Link"}
          </Button>
          <Button
            type="button"
            variant="glass"
            size="sm"
            leftIcon={<Download className="h-3.5 w-3.5" />}
            onClick={handleDownloadImage}
          >
            Download image
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            leftIcon={<Share2 className="h-3.5 w-3.5" />}
            onClick={handleShareOnX}
          >
            Share on X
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
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-[#84fbe0]">
              {display.title}
            </p>
          </div>
          <Badge variant="positive" dot>
            <CheckCircle2 className="mr-1 h-3 w-3" />
            Verified On-Chain
          </Badge>
        </div>

        {/* Recipient & Amount */}
        <div className="my-6 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#6d828e]">
              Recipient
            </p>
            <h1 className="hafnir-display mt-1 text-2xl font-bold text-[#f4f8fa] sm:text-3xl">
              {certificate.recipientDisplayName}
            </h1>
            {display.subtitle ? (
              <p className="mt-1 text-xs font-medium text-[#84fbe0]">
                {display.subtitle}
              </p>
            ) : null}
          </div>
          <div className="sm:text-right">
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#6d828e]">
              {display.title} (0% Fee)
            </p>
            <p className="mt-1 font-mono text-4xl font-bold text-[#19e6a2] tabular-nums">
              ${certificate.netAmountUsd}
            </p>
          </div>
        </div>

        {display.breakdown.length > 1 ? (
          <div className="mb-4 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-4">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#6d828e]">
              Included Reward Types
            </p>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
              {display.breakdown.map((item) => (
                <div
                  key={item.type}
                  className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2 text-xs"
                >
                  <span className="text-[#d2e2eb]">{item.label}</span>
                  {item.amountUsd ? (
                    <span className="font-mono font-semibold text-[#19e6a2]">
                      ${item.amountUsd}
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Public Masked Details */}
        <div className="grid grid-cols-1 gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4 sm:grid-cols-2">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              Reference ID
            </p>
            <p className="mt-1 font-mono text-xs font-semibold text-[#f4f8fa]">
              {certificate.referenceId}
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              Payout Date
            </p>
            <p className="mt-1 font-mono text-xs text-[#d2e2eb]">
              {new Date(certificate.paidAt).toUTCString()}
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              Network &amp; Asset
            </p>
            <p className="mt-1 font-mono text-xs text-[#84fbe0]">
              Solana · USDC
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              Recipient Wallet
            </p>
            <p className="mt-1 font-mono text-xs text-[#d2e2eb]">
              {certificate.maskedDestinationAddress}
            </p>
          </div>
          <div className="sm:col-span-2">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#5e727e]">
              Settlement Confirmation
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <p className="font-mono text-xs text-[#f4f8fa]">{shortTx}</p>
              <a
                href={explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[11px] text-[#19e6a2] hover:underline print:hidden"
              >
                Verify on Explorer <ExternalLink className="h-3 w-3" />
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
