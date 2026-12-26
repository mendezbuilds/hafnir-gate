import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import {
  ArchitecturalBackdrop,
  GlassCard,
  SceneHeader,
  StatusTag,
} from "../components/Backdrop";
import { HafnirGateSymbol } from "../components/BrandMark";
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

const BADGES = [
  { name: "GENESIS LAUNCH", rarity: "EPIC", unlockAt: 72 },
  { name: "ARENA CONTENDER", rarity: "RARE", unlockAt: 132 },
  { name: "MULTI-CHAIN", rarity: "RARE", unlockAt: 196 },
  { name: "CONSISTENCY", rarity: "LEGENDARY", unlockAt: 254 },
];

const HISTORY = [
  { action: "SPOT · SOL/USDC", chain: "SOLANA", status: "CONFIRMED", xp: "+45 XP" },
  { action: "ARENA · DAILY MISSION", chain: "ECOSYSTEM", status: "COMPLETED", xp: "+150 XP" },
  { action: "LAUNCH · CURVE TRADE", chain: "ROBINHOOD", status: "CONFIRMED", xp: "+80 XP" },
];

export const Scene5Identity: React.FC<{ orientation: Orientation; durationFrames?: number }> = ({ orientation, durationFrames = 360 }) => {
  const frame = useCurrentFrame(); // 0..360 (or 330 in V2)
  const isPort = orientation === "portrait";
  const win = fadeWindow(frame, durationFrames, 16, 16);

  const headIn = prog(frame, 4, 34, easeOutQuint);
  const bodyIn = prog(frame, 18, 52, easeOutQuint);

  // XP & Level-Up choreography (levels up right at local frame 192 = global 1632 ~ 54.4s)
  const totalXp = 11420 + Math.round(prog(frame, 32, 260, easeInOutCubic) * 1460);
  const rawRing = prog(frame, 32, 192, easeInOutCubic) * 0.28 + 0.72; // fills 72% -> 100%
  const afterLevel = prog(frame, 198, 290, easeOutCubic) * 0.34;
  const leveledUp = frame >= 192;
  const ringPct = leveledUp ? afterLevel : rawRing;
  const levelNum = leveledUp ? 12 : 11;
  const lvlFlash = Math.exp(-Math.pow((frame - 192) / 10, 2));

  const ringR = isPort ? 86 : 94;
  const ringCirc = 2 * Math.PI * ringR;
  const ringDash = ringCirc * (1 - clamp01(ringPct));

  return (
    <AbsoluteFill style={{ opacity: win }}>
      <ArchitecturalBackdrop
        plate="threshold"
        orientation={orientation}
        plateOpacity={0.28}
        plateZoomFrom={1.08}
        plateZoomTo={1.02}
        gridOpacity={0.18}
        durationFrames={durationFrames}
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
          index="04"
          eyebrow="Trader Identity & Progression"
          title="Every action builds your record."
          subtitle="Unified trader profiles, XP accumulation, levels, achievements, badges, and reconciled multi-chain history."
          orientation={orientation}
          opacity={headIn}
          translateY={(1 - headIn) * 18}
          rightBadge={<StatusTag label="ILLUSTRATIVE PROFILE" tone="muted" />}
        />

        <div
          style={{
            flex: 1,
            display: "grid",
            gridTemplateColumns: isPort ? "1fr" : "1.05fr 1.45fr",
            gap: isPort ? 18 : 24,
            opacity: bodyIn,
            transform: `translateY(${(1 - bodyIn) * 24}px)`,
            minHeight: 0,
          }}
        >
          {/* Left: Profile + XP Ring */}
          <GlassCard
            accentTop
            strong
            style={{
              padding: isPort ? 20 : 30,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "space-between",
              gap: isPort ? 12 : 20,
            }}
          >
            <div style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <div
                  style={{
                    width: 46,
                    height: 46,
                    borderRadius: 10,
                    border: `1px solid rgba(0,184,121,0.42)`,
                    background: "rgba(0,184,121,0.1)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <HafnirGateSymbol size={24} />
                </div>
                <div>
                  <div style={{ fontFamily: FONTS.display, fontSize: 22, fontWeight: 600, color: COLORS.silver }}>
                    @vex_desk
                  </div>
                  <div style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate }}>
                    VERIFIED TRADER PROFILE
                  </div>
                </div>
              </div>
              <StatusTag label="ACTIVE" tone="emerald" dot />
            </div>

            {/* XP Radial Gauge */}
            <div
              style={{
                position: "relative",
                width: (ringR + 24) * 2,
                height: (ringR + 24) * 2,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                transform: `scale(${1 + lvlFlash * 0.06})`,
              }}
            >
              <svg width={(ringR + 24) * 2} height={(ringR + 24) * 2} style={{ position: "absolute", inset: 0 }}>
                <circle
                  cx={ringR + 24}
                  cy={ringR + 24}
                  r={ringR}
                  fill="none"
                  stroke={COLORS.line}
                  strokeWidth={10}
                />
                <circle
                  cx={ringR + 24}
                  cy={ringR + 24}
                  r={ringR}
                  fill="none"
                  stroke={leveledUp ? COLORS.iceMint : COLORS.emerald}
                  strokeWidth={10}
                  strokeLinecap="round"
                  strokeDasharray={ringCirc}
                  strokeDashoffset={ringDash}
                  transform={`rotate(-90 ${ringR + 24} ${ringR + 24})`}
                />
              </svg>
              <div style={{ textAlign: "center" }}>
                <div style={{ fontFamily: FONTS.mono, fontSize: 12, letterSpacing: "0.18em", color: leveledUp ? COLORS.iceMint : COLORS.emerald }}>
                  {leveledUp ? "LEVEL UP" : "LEVEL"}
                </div>
                <div
                  style={{
                    fontFamily: FONTS.display,
                    fontSize: isPort ? 62 : 70,
                    fontWeight: 700,
                    color: COLORS.silver,
                    lineHeight: 1.0,
                  }}
                >
                  {levelNum}
                </div>
                <div style={{ fontFamily: FONTS.mono, fontSize: 13, color: COLORS.mutedSlate, marginTop: 4 }}>
                  {totalXp.toLocaleString("en-US")} XP
                </div>
              </div>
            </div>

            <div style={{ width: "100%", display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
              {[
                { label: "TRADES", val: "148" },
                { label: "CHAINS", val: "2" },
                { label: "BADGES", val: `${BADGES.filter((b) => frame >= b.unlockAt).length} / 4` },
              ].map((s) => (
                <div
                  key={s.label}
                  style={{
                    padding: "12px 10px",
                    borderRadius: 8,
                    border: `1px solid ${COLORS.lineSoft}`,
                    background: "rgba(6,11,9,0.7)",
                    textAlign: "center",
                  }}
                >
                  <div style={{ fontFamily: FONTS.mono, fontSize: 10, color: COLORS.mutedSlate, letterSpacing: "0.14em" }}>
                    {s.label}
                  </div>
                  <div style={{ fontFamily: FONTS.display, fontSize: 22, fontWeight: 600, color: COLORS.silver, marginTop: 2 }}>
                    {s.val}
                  </div>
                </div>
              ))}
            </div>
          </GlassCard>

          {/* Right: Achievements + Trading History */}
          <div style={{ display: "flex", flexDirection: "column", gap: isPort ? 16 : 20 }}>
            <GlassCard style={{ padding: isPort ? 20 : 26, display: "flex", flexDirection: "column", gap: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontFamily: FONTS.mono, fontSize: 12, letterSpacing: "0.16em", color: COLORS.iceMint }}>
                  ACHIEVEMENTS &amp; BADGES
                </span>
                <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate }}>
                  EARNED PROGRESSION
                </span>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: isPort ? 10 : 14 }}>
                {BADGES.map((b) => {
                  const unlocked = frame >= b.unlockAt;
                  const pop = Math.exp(-Math.pow((frame - b.unlockAt) / 9, 2));
                  return (
                    <div
                      key={b.name}
                      style={{
                        padding: isPort ? "14px 14px" : "18px 20px",
                        borderRadius: 10,
                        border: `1px solid ${unlocked ? "rgba(0,184,121,0.48)" : COLORS.lineSoft}`,
                        background: unlocked ? "rgba(0,184,121,0.10)" : "rgba(6,11,9,0.56)",
                        display: "flex",
                        alignItems: "center",
                        gap: 14,
                        opacity: unlocked ? 1 : 0.45,
                        transform: `scale(${1 + pop * 0.035})`,
                      }}
                    >
                      <div
                        style={{
                          width: 34,
                          height: 34,
                          borderRadius: 6,
                          border: `1px solid ${unlocked ? COLORS.emerald : COLORS.line}`,
                          background: unlocked ? "rgba(0,184,121,0.18)" : "transparent",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        <div
                          style={{
                            width: 11,
                            height: 11,
                            background: unlocked ? COLORS.iceMint : COLORS.mutedSlate,
                            transform: "rotate(45deg)",
                          }}
                        />
                      </div>
                      <div>
                        <div style={{ fontFamily: FONTS.display, fontSize: isPort ? 14 : 16, fontWeight: 600, color: COLORS.silver }}>
                          {b.name}
                        </div>
                        <div style={{ fontFamily: FONTS.mono, fontSize: 10, color: unlocked ? COLORS.emerald : COLORS.mutedSlate, letterSpacing: "0.12em" }}>
                          {unlocked ? `UNLOCKED · ${b.rarity}` : "LOCKED"}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </GlassCard>

            <GlassCard style={{ flex: 1, padding: isPort ? 20 : 26, display: "flex", flexDirection: "column", gap: 12 }}>
              <span style={{ fontFamily: FONTS.mono, fontSize: 12, letterSpacing: "0.16em", color: COLORS.mutedSlate }}>
                RECONCILED ACTIVITY &amp; XP HISTORY
              </span>
              {HISTORY.map((h, i) => {
                const hi = prog(frame, 60 + i * 38, 92 + i * 38, easeOutCubic);
                return (
                  <div
                    key={h.action}
                    style={{
                      opacity: hi,
                      transform: `translateX(${(1 - hi) * 18}px)`,
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      padding: isPort ? "11px 14px" : "14px 16px",
                      borderRadius: 8,
                      background: "rgba(6,11,9,0.72)",
                      border: `1px solid ${COLORS.lineSoft}`,
                      fontFamily: FONTS.mono,
                      fontSize: isPort ? 12 : 13,
                    }}
                  >
                    <span style={{ color: COLORS.silver }}>{h.action}</span>
                    {!isPort && <span style={{ color: COLORS.mutedSlate }}>{h.chain}</span>}
                    <span style={{ color: COLORS.emerald }}>{h.xp}</span>
                  </div>
                );
              })}
            </GlassCard>
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
