import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { ArchitecturalBackdrop, SceneHeader, StatusTag } from "../components/Backdrop";
import { GlassTransitionVeil, LiquidGlassPanel } from "../components/LiquidGlass";
import {
  COLORS,
  FONTS,
  Orientation,
  clamp01,
  easeInOutCubic,
  easeOutCubic,
  easeOutQuint,
  fadeWindow,
  prog,
} from "../lib/tokens";

const BUCKETS = [
  { label: "Trader Rewards", active: true, note: "Active view" },
  { label: "Referral Earnings", active: false, note: "Separate balance" },
  { label: "Creator Rewards", active: false, note: "Separate balance" },
  { label: "Arena Campaigns", active: false, note: "Separate pool" },
];

export const Scene6TraderRewardsV2: React.FC<{ orientation: Orientation }> = ({ orientation }) => {
  const frame = useCurrentFrame(); // 0..330 (55-66s)
  const isPort = orientation === "portrait";
  const win = fadeWindow(frame, 330, 14, 14);

  const headIn = prog(frame, 4, 34, easeOutQuint);
  const cardIn = prog(frame, 18, 56, easeOutQuint);

  // EXACT requested balance progression: $18.50 -> $25.00 reaching minimum withdrawal threshold
  const climb = prog(frame, 68, 206, easeInOutCubic);
  const balance = 18.5 + climb * 6.5; // 18.50 -> 25.00
  const unlocked = balance >= 24.99;
  const unlockFlash = Math.exp(-Math.pow((frame - 206) / 10, 2));

  // WITHDRAW REWARDS interactive press & confirm
  const btnPress = frame >= 244 && frame <= 258 ? Math.sin(((frame - 244) / 14) * Math.PI) : 0;
  const claimedToast = prog(frame, 256, 276, easeOutQuint) * (1 - prog(frame, 310, 326, easeInOutCubic));

  return (
    <AbsoluteFill style={{ opacity: win }}>
      <ArchitecturalBackdrop
        plate="corridor"
        orientation={orientation}
        plateOpacity={0.34}
        plateZoomFrom={1.03}
        plateZoomTo={1.09}
        gridOpacity={0.18}
        hazeStrength={0.58}
        durationFrames={330}
      />

      <div
        style={{
          position: "absolute",
          inset: 0,
          padding: isPort ? "128px 54px 256px 54px" : "58px 84px 54px 84px",
          display: "flex",
          flexDirection: "column",
          gap: isPort ? 22 : 24,
        }}
      >
        <SceneHeader
          index="05"
          eyebrow="Dedicated Trader Rewards"
          title="Eligible activity. Clear threshold."
          subtitle="Track eligible trader rewards accumulating toward the $25 minimum withdrawal threshold for USDC claims."
          orientation={orientation}
          opacity={headIn}
          translateY={(1 - headIn) * 18}
          rightBadge={
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <StatusTag label="USDC REWARDS" tone="emerald" dot />
              <StatusTag label="ILLUSTRATIVE" tone="muted" />
            </div>
          }
        />

        {/* Hero Floating Liquid-Glass Trader Rewards Card */}
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: isPort ? 18 : 22,
            opacity: cardIn,
            transform: `perspective(1400px) rotateX(${(1 - cardIn) * 7}deg) translateY(${(1 - cardIn) * 28}px)`,
          }}
        >
          <LiquidGlassPanel
            sheenOffset={15}
            tintEmerald={unlocked ? 0.14 : 0.06}
            style={{
              width: "100%",
              maxWidth: isPort ? 972 : 1080,
              padding: isPort ? "34px 28px" : "46px 56px",
              display: "flex",
              flexDirection: "column",
              gap: isPort ? 22 : 26,
              boxShadow: unlocked
                ? "0 36px 100px rgba(0,0,0,0.68), 0 0 65px rgba(0,184,121,0.18), inset 0 1px 0 rgba(235,248,242,0.24)"
                : undefined,
            }}
          >
            {/* Header */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
              <span style={{ fontFamily: FONTS.mono, fontSize: isPort ? 14 : 14, letterSpacing: "0.20em", color: COLORS.emerald }}>
                TRADER REWARDS
              </span>
              <StatusTag
                label={unlocked ? "THRESHOLD REACHED" : "ACCUMULATING"}
                tone={unlocked ? "emerald" : "ice"}
                dot
              />
            </div>

            {/* Balance Readout */}
            <div
              style={{
                display: "flex",
                flexDirection: isPort ? "column" : "row",
                alignItems: isPort ? "flex-start" : "flex-end",
                justifyContent: "space-between",
                gap: isPort ? 14 : 32,
              }}
            >
              <div>
                <div style={{ fontFamily: FONTS.mono, fontSize: isPort ? 13 : 13, letterSpacing: "0.18em", color: COLORS.mutedSlate, marginBottom: 8 }}>
                  CLAIMABLE BALANCE
                </div>
                <div
                  style={{
                    fontFamily: FONTS.display,
                    fontSize: isPort ? 84 : 96,
                    fontWeight: 700,
                    color: unlocked ? COLORS.iceMint : COLORS.silver,
                    letterSpacing: "-0.03em",
                    lineHeight: 0.96,
                    transform: `scale(${1 + unlockFlash * 0.045})`,
                    transformOrigin: "left center",
                  }}
                >
                  ${balance.toFixed(2)}
                  <span style={{ fontSize: isPort ? 28 : 32, fontWeight: 400, color: COLORS.mutedSlate, marginLeft: 14 }}>
                    USDC
                  </span>
                </div>
              </div>

              <div style={{ textAlign: isPort ? "left" : "right" }}>
                <div style={{ fontFamily: FONTS.mono, fontSize: isPort ? 13 : 13, letterSpacing: "0.14em", color: COLORS.silver }}>
                  MINIMUM WITHDRAWAL: $25
                </div>
                <div style={{ fontFamily: FONTS.sans, fontSize: isPort ? 14 : 14, color: COLORS.mutedSlate, marginTop: 4 }}>
                  Minimum withdrawal threshold — not a guaranteed reward or deposit.
                </div>
              </div>
            </div>

            {/* Threshold Progress Track */}
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div
                style={{
                  position: "relative",
                  width: "100%",
                  height: 14,
                  borderRadius: 7,
                  background: "rgba(255,255,255,0.06)",
                  border: `1px solid ${COLORS.lineSoft}`,
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    width: `${clamp01(balance / 25) * 100}%`,
                    height: "100%",
                    borderRadius: 7,
                    background: unlocked
                      ? `linear-gradient(90deg, ${COLORS.emerald}, ${COLORS.iceMint})`
                      : `linear-gradient(90deg, ${COLORS.emeraldDim}, ${COLORS.emerald})`,
                  }}
                />
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate }}>
                <span>$18.50 → $25.00</span>
                <span style={{ color: unlocked ? COLORS.emerald : COLORS.silver }}>
                  {Math.round(clamp01(balance / 25) * 100)}% OF $25 THRESHOLD
                </span>
              </div>
            </div>

            {/* Action CTA */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
              <div
                style={{
                  padding: isPort ? "18px 34px" : "18px 44px",
                  borderRadius: 10,
                  background: unlocked ? COLORS.emerald : "rgba(221,231,226,0.08)",
                  border: `1px solid ${unlocked ? COLORS.emerald : COLORS.lineSoft}`,
                  color: unlocked ? COLORS.obsidian : COLORS.mutedSlate,
                  fontFamily: FONTS.mono,
                  fontSize: isPort ? 16 : 16,
                  fontWeight: 600,
                  letterSpacing: "0.14em",
                  transform: `scale(${1 - btnPress * 0.05})`,
                  boxShadow: unlocked ? "0 12px 34px rgba(0,184,121,0.34)" : "none",
                }}
              >
                WITHDRAW REWARDS
              </div>

              {claimedToast > 0.01 && (
                <div
                  style={{
                    opacity: claimedToast,
                    padding: "12px 18px",
                    borderRadius: 8,
                    border: `1px solid rgba(0,184,121,0.45)`,
                    background: "rgba(0,184,121,0.14)",
                    fontFamily: FONTS.mono,
                    fontSize: 12,
                    color: COLORS.iceMint,
                    letterSpacing: "0.12em",
                  }}
                >
                  ✓ USDC CLAIM FLOW READY · ILLUSTRATIVE
                </div>
              )}
            </div>
          </LiquidGlassPanel>

          {/* Distinct Separated Incentive Buckets */}
          <div
            style={{
              width: "100%",
              maxWidth: isPort ? 972 : 1080,
              display: "grid",
              gridTemplateColumns: isPort ? "repeat(2, 1fr)" : "repeat(4, 1fr)",
              gap: isPort ? 10 : 14,
            }}
          >
            {BUCKETS.map((b) => (
              <div
                key={b.label}
                style={{
                  padding: "12px 16px",
                  borderRadius: 10,
                  border: `1px solid ${b.active ? "rgba(0,184,121,0.46)" : COLORS.lineSoft}`,
                  background: b.active ? "rgba(0,184,121,0.10)" : "rgba(8,13,12,0.62)",
                }}
              >
                <div style={{ fontFamily: FONTS.sans, fontSize: 14, fontWeight: b.active ? 600 : 400, color: b.active ? COLORS.silver : COLORS.mutedSlate }}>
                  {b.label}
                </div>
                <div style={{ fontFamily: FONTS.mono, fontSize: 10, color: b.active ? COLORS.emerald : COLORS.mutedSlate, marginTop: 2, letterSpacing: "0.1em" }}>
                  {b.note.toUpperCase()}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <GlassTransitionVeil progress={clamp01(frame / 26)} direction="in" />
      <GlassTransitionVeil progress={clamp01((frame - 306) / 24)} direction="out" />
    </AbsoluteFill>
  );
};
