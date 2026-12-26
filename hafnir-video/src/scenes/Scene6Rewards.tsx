import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import {
  ArchitecturalBackdrop,
  GlassCard,
  SceneHeader,
  StatusTag,
} from "../components/Backdrop";
import {
  COLORS,
  FONTS,
  Orientation,
  easeOutCubic,
  easeOutQuint,
  fadeWindow,
  prog,
} from "../lib/tokens";

const REWARD_TRACKS = [
  { label: "USDC Completion Rewards", detail: "Funded quest & milestone pools", status: "CAMPAIGN CONFIGURED", reveal: 46 },
  { label: "Seasonal Campaign Pools", detail: "Structured season distributions", status: "COMING SOON", reveal: 108 },
  { label: "Leaderboard Incentives", detail: "Merit-based competitive standings", status: "RULES PUBLISHED", reveal: 170 },
  { label: "Creator & Quest Rewards", detail: "Verified participation tracking", status: "COMING SOON", reveal: 224 },
];

const REFERRAL_ROWS = [
  { handle: "@atlas_cap", status: "QUALIFIED", tag: "ELIGIBLE VOLUME" },
  { handle: "@kestrel", status: "QUALIFIED", tag: "ELIGIBLE VOLUME" },
  { handle: "@north_desk", status: "IN PROGRESS", tag: "TRACKING" },
];

export const Scene6Rewards: React.FC<{ orientation: Orientation }> = ({ orientation }) => {
  const frame = useCurrentFrame(); // 0..360 (60s..72s)
  const isPort = orientation === "portrait";
  const win = fadeWindow(frame, 360, 16, 16);

  const headIn = prog(frame, 4, 34, easeOutQuint);
  const bodyIn = prog(frame, 18, 52, easeOutQuint);
  const flipThird = frame >= 246;

  return (
    <AbsoluteFill style={{ opacity: win }}>
      <ArchitecturalBackdrop
        plate="corridor"
        orientation={orientation}
        plateOpacity={0.28}
        plateZoomFrom={1.04}
        plateZoomTo={1.09}
        gridOpacity={0.18}
        durationFrames={360}
      />

      <div
        style={{
          position: "absolute",
          inset: 0,
          padding: isPort ? "132px 54px 268px 54px" : "60px 84px 56px 84px",
          display: "flex",
          flexDirection: "column",
          gap: isPort ? 22 : 26,
        }}
      >
        <SceneHeader
          index="05"
          eyebrow="Rewards & Referrals"
          title="Aligned incentives. Transparent attribution."
          subtitle="Funded USDC completion rewards, seasonal campaign incentives, and eligible trading-volume-based referral rewards."
          orientation={orientation}
          opacity={headIn}
          translateY={(1 - headIn) * 18}
          rightBadge={
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <StatusTag label="NO GUARANTEED RETURNS" tone="muted" />
              <StatusTag label="ILLUSTRATIVE" tone="ice" />
            </div>
          }
        />

        <div
          style={{
            flex: 1,
            display: "grid",
            gridTemplateColumns: isPort ? "1fr" : "1.18fr 1fr",
            gap: isPort ? 18 : 24,
            opacity: bodyIn,
            transform: `translateY(${(1 - bodyIn) * 24}px)`,
            minHeight: 0,
          }}
        >
          {/* Left: Rewards Hub */}
          <GlassCard
            accentTop
            strong
            style={{
              padding: isPort ? 22 : 28,
              display: "flex",
              flexDirection: "column",
              gap: isPort ? 12 : 16,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontFamily: FONTS.mono, fontSize: 12, letterSpacing: "0.16em", color: COLORS.emerald }}>
                REWARDS HUB · USDC
              </span>
              <StatusTag label="TRANSPARENT LEDGER" tone="emerald" dot style={{ fontSize: 10 }} />
            </div>

            {REWARD_TRACKS.map((rt) => {
              const p = prog(frame, rt.reveal, rt.reveal + 34, easeOutCubic);
              const isSoon = rt.status === "COMING SOON";
              return (
                <div
                  key={rt.label}
                  style={{
                    opacity: 0.28 + 0.72 * p,
                    transform: `translateY(${(1 - p) * 14}px)`,
                    padding: isPort ? "14px 16px" : "18px 20px",
                    borderRadius: 10,
                    border: `1px solid ${p > 0.7 && !isSoon ? "rgba(0,184,121,0.38)" : COLORS.lineSoft}`,
                    background: "rgba(6,11,9,0.72)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 12,
                  }}
                >
                  <div>
                    <div style={{ fontFamily: FONTS.display, fontSize: isPort ? 17 : 19, fontWeight: 600, color: COLORS.silver }}>
                      {rt.label}
                    </div>
                    <div style={{ fontFamily: FONTS.sans, fontSize: isPort ? 13 : 14, color: COLORS.mutedSlate, marginTop: 3 }}>
                      {rt.detail}
                    </div>
                  </div>
                  <StatusTag
                    label={rt.status}
                    tone={isSoon ? "amber" : "ice"}
                    style={{ fontSize: 10 }}
                  />
                </div>
              );
            })}

            <div style={{ marginTop: "auto", fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate }}>
              * Reward eligibility &amp; pool amounts are configured per campaign.
            </div>
          </GlassCard>

          {/* Right: Referral Attribution Hub */}
          <GlassCard
            accentTop
            strong
            style={{
              padding: isPort ? 22 : 28,
              display: "flex",
              flexDirection: "column",
              gap: isPort ? 14 : 18,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontFamily: FONTS.mono, fontSize: 12, letterSpacing: "0.16em", color: COLORS.iceMint }}>
                REFERRAL ATTRIBUTION
              </span>
              <StatusTag label="VOLUME-BASED" tone="ice" style={{ fontSize: 10 }} />
            </div>

            {/* Link Box */}
            <div
              style={{
                padding: isPort ? "13px 14px" : "15px 18px",
                borderRadius: 8,
                border: `1px solid ${COLORS.line}`,
                background: COLORS.obsidian,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <span style={{ fontFamily: FONTS.mono, fontSize: isPort ? 13 : 14, color: COLORS.silver }}>
                app.hafnir.systems/r/vex_desk
              </span>
              <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.emerald }}>
                ACTIVE
              </span>
            </div>

            {/* Attributed Network Rows */}
            <div style={{ display: "flex", flexDirection: "column", gap: 12, flex: 1 }}>
              {REFERRAL_ROWS.map((r, i) => {
                const status = i === 2 && flipThird ? "QUALIFIED" : r.status;
                const qualified = status === "QUALIFIED";
                return (
                  <div
                    key={r.handle}
                    style={{
                      padding: isPort ? "14px 16px" : "18px 20px",
                      borderRadius: 10,
                      border: `1px solid ${qualified ? "rgba(0,184,121,0.36)" : COLORS.lineSoft}`,
                      background: qualified ? "rgba(0,184,121,0.08)" : "rgba(6,11,9,0.68)",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <div>
                      <div style={{ fontFamily: FONTS.sans, fontSize: isPort ? 16 : 17, fontWeight: 500, color: COLORS.silver }}>
                        {r.handle}
                      </div>
                      <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate, marginTop: 2 }}>
                        {r.tag}
                      </div>
                    </div>
                    <StatusTag
                      label={status}
                      tone={qualified ? "emerald" : "muted"}
                      dot={qualified}
                      style={{ fontSize: 10 }}
                    />
                  </div>
                );
              })}
            </div>

            <div
              style={{
                padding: "14px 16px",
                borderRadius: 8,
                border: `1px dashed ${COLORS.line}`,
                background: "rgba(8,13,12,0.5)",
                display: "flex",
                justifyContent: "space-between",
                fontFamily: FONTS.mono,
                fontSize: 12,
                color: COLORS.mutedSlate,
              }}
            >
              <span>PAYOUT VERIFICATION</span>
              <span style={{ color: COLORS.iceMint }}>CERTIFICATE ISSUED</span>
            </div>
          </GlassCard>
        </div>
      </div>
    </AbsoluteFill>
  );
};
