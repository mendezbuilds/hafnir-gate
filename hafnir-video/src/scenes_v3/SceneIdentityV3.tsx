import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { ArchitecturalBackdrop, SceneHeader, StatusTag } from "../components/Backdrop";
import { HafnirGateSymbol } from "../components/BrandMark";
import { GlassTransitionVeil, LiquidGlassPanel } from "../components/LiquidGlass";
import { CameraKeyframe, CursorWaypoint, VirtualCamera } from "../components/PresenterRig";
import { COLORS, FONTS, Orientation, clamp01, easeInOutCubic, easeOutCubic, easeOutQuint, fadeWindow, prog } from "../lib/tokens";

const BADGES = [
  { name: "GENESIS LAUNCH", rarity: "EPIC" },
  { name: "ARENA CONTENDER", rarity: "RARE" },
  { name: "MULTI-CHAIN", rarity: "RARE" },
  { name: "CONSISTENCY", rarity: "LEGENDARY" },
];

export const SceneIdentityV3: React.FC<{ orientation: Orientation; durationFrames: number; levelUpF: number }> = ({
  orientation,
  durationFrames,
  levelUpF,
}) => {
  const frame = useCurrentFrame();
  const isPort = orientation === "portrait";
  const w = isPort ? 1080 : 1920;
  const h = isPort ? 1920 : 1080;
  const win = fadeWindow(frame, durationFrames, 14, 14);
  const bodyIn = prog(frame, 14, 46, easeOutQuint);

  const totalXp = 11420 + Math.round(prog(frame, 20, durationFrames - 40, easeInOutCubic) * 1460);
  const leveledUp = frame >= levelUpF;
  const ringPct = leveledUp
    ? prog(frame, levelUpF + 4, durationFrames - 40, easeOutCubic) * 0.36
    : 0.72 + prog(frame, 20, levelUpF, easeInOutCubic) * 0.28;
  const lvlFlash = Math.exp(-Math.pow((frame - levelUpF) / 10, 2));
  const ringR = isPort ? 82 : 94;
  const circ = 2 * Math.PI * ringR;

  const pos = isPort
    ? { ring: { x: 540, y: 690 }, badge: { x: 540, y: 1180 } }
    : { ring: { x: 480, y: 550 }, badge: { x: 1260, y: 420 } };

  const cursor: CursorWaypoint[] = [
    { frame: 20, x: pos.ring.x, y: pos.ring.y, kind: "arrow" },
    { frame: levelUpF + 35, x: pos.badge.x - 120, y: pos.badge.y, kind: "arrow", arc: -36 },
    { frame: durationFrames - 40, x: pos.badge.x + 120, y: pos.badge.y + 70, kind: "arrow", arc: 24 },
  ];

  const camKfs: CameraKeyframe[] = isPort
    ? [
        { frame: 0, zoom: 1.0, fx: 540, fy: 960 },
        { frame: levelUpF - 10, zoom: 1.07, fx: 540, fy: 760 },
        { frame: levelUpF + 50, zoom: 1.06, fx: 540, fy: 1140 },
        { frame: durationFrames - 18, zoom: 1.0, fx: 540, fy: 960 },
      ]
    : [
        { frame: 0, zoom: 1.0, fx: 960, fy: 540 },
        { frame: levelUpF - 12, zoom: 1.38, fx: 490, fy: 560 },
        { frame: levelUpF + 48, zoom: 1.28, fx: 1260, fy: 470 },
        { frame: durationFrames - 18, zoom: 1.0, fx: 960, fy: 540 },
      ];

  return (
    <AbsoluteFill style={{ opacity: win }}>
      <ArchitecturalBackdrop plate="threshold" orientation={orientation} plateOpacity={0.28} gridOpacity={0.18} durationFrames={durationFrames} />
      <VirtualCamera frame={frame} keyframes={camKfs} width={w} height={h} cursorWaypoints={cursor}>
        <div style={{ position: "absolute", inset: 0, padding: isPort ? "128px 54px 256px 54px" : "58px 84px 54px 84px", display: "flex", flexDirection: "column", gap: 22 }}>
          <SceneHeader index="05" eyebrow="Trader Identity & Progression" title="Every action builds your record." subtitle="XP accumulation, levels, achievements, badges, and reconciled multi-chain history." orientation={orientation} opacity={prog(frame, 4, 28, easeOutQuint)} rightBadge={<StatusTag label="ILLUSTRATIVE PROFILE" tone="muted" />} />

          <div style={{ flex: 1, display: "grid", gridTemplateColumns: isPort ? "1fr" : "1.05fr 1.45fr", gap: 22, opacity: bodyIn, minHeight: 0 }}>
            <LiquidGlassPanel sheenOffset={18} tintEmerald={leveledUp ? 0.10 : 0.04} style={{ padding: isPort ? 20 : 28, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "space-between", gap: 14 }}>
              <div style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <div style={{ width: 44, height: 44, borderRadius: 10, border: `1px solid rgba(0,184,121,0.44)`, background: "rgba(0,184,121,0.12)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <HafnirGateSymbol size={24} />
                  </div>
                  <div>
                    <div style={{ fontFamily: FONTS.display, fontSize: 22, fontWeight: 600, color: COLORS.silver }}>@vex_desk</div>
                    <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate }}>VERIFIED TRADER PROFILE</div>
                  </div>
                </div>
                <StatusTag label="ACTIVE" tone="emerald" dot />
              </div>

              <div style={{ position: "relative", width: (ringR + 24) * 2, height: (ringR + 24) * 2, display: "flex", alignItems: "center", justifyContent: "center", transform: `scale(${1 + lvlFlash * 0.07})` }}>
                <svg width={(ringR + 24) * 2} height={(ringR + 24) * 2} style={{ position: "absolute", inset: 0 }}>
                  <circle cx={ringR + 24} cy={ringR + 24} r={ringR} fill="none" stroke={COLORS.line} strokeWidth={10} />
                  <circle cx={ringR + 24} cy={ringR + 24} r={ringR} fill="none" stroke={leveledUp ? COLORS.iceMint : COLORS.emerald} strokeWidth={10} strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - clamp01(ringPct))} transform={`rotate(-90 ${ringR + 24} ${ringR + 24})`} />
                </svg>
                <div style={{ textAlign: "center" }}>
                  <div style={{ fontFamily: FONTS.mono, fontSize: 12, color: leveledUp ? COLORS.iceMint : COLORS.emerald, letterSpacing: "0.18em" }}>{leveledUp ? "LEVEL UP" : "LEVEL"}</div>
                  <div style={{ fontFamily: FONTS.display, fontSize: isPort ? 58 : 68, fontWeight: 700, color: COLORS.silver, lineHeight: 1 }}>{leveledUp ? 12 : 11}</div>
                  <div style={{ fontFamily: FONTS.mono, fontSize: 13, color: COLORS.mutedSlate, marginTop: 4 }}>{totalXp.toLocaleString("en-US")} XP</div>
                </div>
              </div>

              <div style={{ width: "100%", display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
                {[{ k: "TRADES", v: "148" }, { k: "CHAINS", v: "2" }, { k: "RANK", v: "#01" }].map((s) => (
                  <div key={s.k} style={{ padding: "11px 8px", borderRadius: 8, border: `1px solid ${COLORS.lineSoft}`, background: "rgba(6,11,9,0.7)", textAlign: "center" }}>
                    <div style={{ fontFamily: FONTS.mono, fontSize: 10, color: COLORS.mutedSlate }}>{s.k}</div>
                    <div style={{ fontFamily: FONTS.display, fontSize: 21, fontWeight: 600, color: COLORS.silver }}>{s.v}</div>
                  </div>
                ))}
              </div>
            </LiquidGlassPanel>

            <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
              <LiquidGlassPanel sheenOffset={60} style={{ padding: 24, display: "flex", flexDirection: "column", gap: 14 }}>
                <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.iceMint, letterSpacing: "0.14em" }}>ACHIEVEMENTS &amp; BADGES</span>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 12 }}>
                  {BADGES.map((b, i) => {
                    const unlockAt = levelUpF + 22 + i * 26;
                    const unlocked = frame >= unlockAt;
                    const pop = Math.exp(-Math.pow((frame - unlockAt) / 8, 2));
                    return (
                      <div key={b.name} style={{ padding: "16px 18px", borderRadius: 10, border: `1px solid ${unlocked ? "rgba(0,184,121,0.5)" : COLORS.lineSoft}`, background: unlocked ? "rgba(0,184,121,0.11)" : "rgba(6,11,9,0.56)", opacity: unlocked ? 1 : 0.45, transform: `scale(${1 + pop * 0.04})`, display: "flex", alignItems: "center", gap: 12 }}>
                        <div style={{ width: 10, height: 10, background: unlocked ? COLORS.iceMint : COLORS.mutedSlate, transform: "rotate(45deg)" }} />
                        <div>
                          <div style={{ fontFamily: FONTS.display, fontSize: 15, fontWeight: 600, color: COLORS.silver }}>{b.name}</div>
                          <div style={{ fontFamily: FONTS.mono, fontSize: 10, color: unlocked ? COLORS.emerald : COLORS.mutedSlate }}>{unlocked ? `UNLOCKED · ${b.rarity}` : "LOCKED"}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </LiquidGlassPanel>

              <LiquidGlassPanel accentEdge={false} elevation="mid" style={{ flex: 1, padding: 24, display: "flex", flexDirection: "column", gap: 10 }}>
                <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate, letterSpacing: "0.14em" }}>RECONCILED ACTIVITY &amp; XP HISTORY</span>
                {[
                  { a: "SPOT · SOL/USDC", c: "SOLANA", x: "+45 XP" },
                  { a: "ARENA · DAILY MISSION", c: "ECOSYSTEM", x: "+150 XP" },
                  { a: "LAUNCH · CURVE TRADE", c: "ROBINHOOD", x: "+80 XP" },
                ].map((h) => (
                  <div key={h.a} style={{ display: "flex", justifyContent: "space-between", padding: "13px 16px", borderRadius: 8, background: "rgba(6,11,9,0.72)", border: `1px solid ${COLORS.lineSoft}`, fontFamily: FONTS.mono, fontSize: 13 }}>
                    <span style={{ color: COLORS.silver }}>{h.a}</span>
                    {!isPort && <span style={{ color: COLORS.mutedSlate }}>{h.c}</span>}
                    <span style={{ color: COLORS.emerald }}>{h.x}</span>
                  </div>
                ))}
              </LiquidGlassPanel>
            </div>
          </div>
        </div>
      </VirtualCamera>

      <GlassTransitionVeil progress={clamp01(frame / 22)} direction="in" />
      <GlassTransitionVeil progress={clamp01((frame - (durationFrames - 22)) / 22)} direction="out" />
    </AbsoluteFill>
  );
};
