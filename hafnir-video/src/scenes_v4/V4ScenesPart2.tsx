import React from "react";
import { AbsoluteFill, Img, spring, staticFile, useCurrentFrame } from "remotion";
import { ArchitecturalBackdrop, SceneHeader, StatusTag } from "../components/Backdrop";
import { HafnirGateSymbol, HafnirLockupHorizontal } from "../components/BrandMark";
import { CamStep, CursorAction, FloatLayer, GlassV4, SpringCameraV4 } from "../components/MotionV4";
import { GlassTransitionVeil } from "../components/LiquidGlass";
import { COLORS, FONTS, clamp01, easeInOutCubic, prog } from "../lib/tokens";

const FPS = 60;

// -------------------- 5. TRADER IDENTITY --------------------
export const V4Identity: React.FC<{ dur: number; lvlF: number }> = ({ dur, lvlF }) => {
  const f = useCurrentFrame();
  const enter = spring({ frame: f, fps: FPS, config: { stiffness: 260, damping: 26 } });
  const exit = 1 - prog(f, dur - 18, dur, easeInOutCubic);
  const up = f >= lvlF;
  const pop = spring({ frame: Math.max(0, f - lvlF), fps: FPS, config: { stiffness: 320, damping: 20 } });
  const pct = up ? 0.34 * clamp01(pop) : 0.72 + 0.28 * prog(f, 0, lvlF, easeInOutCubic);
  const r = 92;
  const circ = 2 * Math.PI * r;

  const camSteps: CamStep[] = [
    { frame: 0, zoom: 1.0, fx: 960, fy: 540 },
    { frame: 18, zoom: 1.38, fx: 490, fy: 550 },
    { frame: lvlF + 38, zoom: 1.24, fx: 1260, fy: 470 },
    { frame: dur - 24, zoom: 1.0, fx: 960, fy: 540 },
  ];

  return (
    <AbsoluteFill style={{ opacity: exit }}>
      <ArchitecturalBackdrop plate="threshold" orientation="landscape" plateOpacity={0.28} gridOpacity={0.18} durationFrames={dur} />
      <SpringCameraV4 frame={f} fps={FPS} steps={camSteps}>
        <div style={{ position: "absolute", inset: 0, padding: "56px 84px 52px 84px", display: "flex", flexDirection: "column", gap: 22 }}>
          <SceneHeader index="05" eyebrow="Trader Identity" title="Every action builds your record." orientation="landscape" rightBadge={<StatusTag label="ILLUSTRATIVE" tone="muted" />} />
          <div style={{ flex: 1, display: "grid", gridTemplateColumns: "1.05fr 1.45fr", gap: 24, opacity: clamp01(enter), minHeight: 0 }}>
            <FloatLayer frame={f} phase={0.4} ampY={7} ampRot={1.2} style={{ display: "flex" }}>
              <GlassV4 frame={f} tintEmerald={up ? 0.14 : 0.05} style={{ flex: 1, padding: 28, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "space-between" }}>
                <div style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div style={{ fontFamily: FONTS.display, fontSize: 24, fontWeight: 600, color: COLORS.silver }}>@vex_desk</div>
                  <StatusTag label="ACTIVE" tone="emerald" dot />
                </div>
                <div style={{ position: "relative", width: 228, height: 228, display: "flex", alignItems: "center", justifyContent: "center", transform: `scale(${up ? 1 + (1 - clamp01(pop)) * 0.12 : 1})` }}>
                  <svg width={228} height={228} style={{ position: "absolute", inset: 0 }}>
                    <circle cx={114} cy={114} r={r} fill="none" stroke={COLORS.line} strokeWidth={10} />
                    <circle cx={114} cy={114} r={r} fill="none" stroke={up ? COLORS.iceMint : COLORS.emerald} strokeWidth={10} strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - clamp01(pct))} transform="rotate(-90 114 114)" />
                  </svg>
                  <div style={{ textAlign: "center" }}>
                    <div style={{ fontFamily: FONTS.mono, fontSize: 12, color: up ? COLORS.iceMint : COLORS.emerald, letterSpacing: "0.18em" }}>{up ? "LEVEL UP" : "LEVEL"}</div>
                    <div style={{ fontFamily: FONTS.display, fontSize: 70, fontWeight: 700, color: COLORS.silver, lineHeight: 1 }}>{up ? 12 : 11}</div>
                  </div>
                </div>
                <div style={{ fontFamily: FONTS.mono, fontSize: 14, color: COLORS.mutedSlate }}>12,880 XP · MULTI-CHAIN</div>
              </GlassV4>
            </FloatLayer>

            <FloatLayer frame={f} phase={1.6} ampY={6} ampRot={1.0} style={{ display: "flex" }}>
              <GlassV4 frame={f} sheenOffset={60} style={{ flex: 1, padding: 26, display: "flex", flexDirection: "column", justifyContent: "center", gap: 16 }}>
                <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.iceMint }}>ACHIEVEMENTS &amp; BADGES</span>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 14 }}>
                  {["GENESIS LAUNCH", "ARENA CONTENDER", "MULTI-CHAIN", "CONSISTENCY"].map((b, i) => {
                    const u = f >= lvlF + i * 16;
                    return (
                      <div key={b} style={{ padding: "18px 20px", borderRadius: 10, border: `1px solid ${u ? "rgba(0,184,121,0.5)" : COLORS.lineSoft}`, background: u ? "rgba(0,184,121,0.12)" : "rgba(6,11,9,0.55)", opacity: u ? 1 : 0.4 }}>
                        <div style={{ fontFamily: FONTS.display, fontSize: 16, fontWeight: 600, color: COLORS.silver }}>{b}</div>
                        <div style={{ fontFamily: FONTS.mono, fontSize: 10, color: u ? COLORS.emerald : COLORS.mutedSlate, marginTop: 3 }}>{u ? "UNLOCKED" : "LOCKED"}</div>
                      </div>
                    );
                  })}
                </div>
              </GlassV4>
            </FloatLayer>
          </div>
        </div>
      </SpringCameraV4>
      <GlassTransitionVeil progress={clamp01(f / 22)} direction="in" />
    </AbsoluteFill>
  );
};

// -------------------- 6. DEDICATED TRADER REWARDS --------------------
export const V4Rewards: React.FC<{ dur: number; unlockF: number; withdrawF: number }> = ({ dur, unlockF, withdrawF }) => {
  const f = useCurrentFrame();
  const enter = spring({ frame: f, fps: FPS, config: { stiffness: 260, damping: 26 } });
  const exit = 1 - prog(f, dur - 18, dur, easeInOutCubic);
  const bal = 18.5 + prog(f, 18, unlockF, easeInOutCubic) * 6.5;
  const unl = bal >= 24.99;
  const dip = f >= withdrawF && f <= withdrawF + 10 ? Math.sin(((f - withdrawF) / 10) * Math.PI) : 0;
  const toast = f >= withdrawF + 4 ? clamp01(spring({ frame: f - (withdrawF + 4), fps: FPS, config: { stiffness: 300, damping: 25 } })) : 0;

  const actions: CursorAction[] = [
    { frame: withdrawF, x: 590, y: 695, kind: "hand", click: true, snapFrames: 20, hideAfter: 45 },
  ];
  const camSteps: CamStep[] = [
    { frame: 0, zoom: 1.0, fx: 960, fy: 540 },
    { frame: 18, zoom: 1.44, fx: 720, fy: 560 },
    { frame: withdrawF + 38, zoom: 1.0, fx: 960, fy: 540 },
  ];

  return (
    <AbsoluteFill style={{ opacity: exit }}>
      <ArchitecturalBackdrop plate="corridor" orientation="landscape" plateOpacity={0.34} gridOpacity={0.18} durationFrames={dur} />
      <SpringCameraV4 frame={f} fps={FPS} steps={camSteps} actions={actions}>
        <div style={{ position: "absolute", inset: 0, padding: "56px 84px 52px 84px", display: "flex", flexDirection: "column", gap: 22 }}>
          <SceneHeader index="06" eyebrow="Dedicated Trader Rewards" title="Eligible activity. Clear threshold." orientation="landscape" rightBadge={<StatusTag label="USDC · ILLUSTRATIVE" tone="emerald" dot />} />
          <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 20, opacity: clamp01(enter) }}>
            <FloatLayer frame={f} ampY={7} ampRot={1.0} style={{ width: "100%", maxWidth: 1080 }}>
              <GlassV4 frame={f} tintEmerald={unl ? 0.16 : 0.06} style={{ padding: "46px 56px", display: "flex", flexDirection: "column", gap: 24 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontFamily: FONTS.mono, fontSize: 14, letterSpacing: "0.20em", color: COLORS.emerald }}>TRADER REWARDS</span>
                  <StatusTag label={unl ? "THRESHOLD REACHED" : "ACCUMULATING"} tone={unl ? "emerald" : "ice"} dot />
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
                  <div>
                    <div style={{ fontFamily: FONTS.mono, fontSize: 13, color: COLORS.mutedSlate, marginBottom: 6 }}>CLAIMABLE BALANCE</div>
                    <div style={{ fontFamily: FONTS.display, fontSize: 96, fontWeight: 700, color: unl ? COLORS.iceMint : COLORS.silver, lineHeight: 0.96 }}>
                      ${bal.toFixed(2)} <span style={{ fontSize: 30, fontWeight: 400, color: COLORS.mutedSlate }}>USDC</span>
                    </div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontFamily: FONTS.mono, fontSize: 13, color: COLORS.silver }}>MINIMUM WITHDRAWAL: $25</div>
                    <div style={{ fontFamily: FONTS.sans, fontSize: 13, color: COLORS.mutedSlate, marginTop: 4 }}>Minimum withdrawal threshold — not a guaranteed reward.</div>
                  </div>
                </div>
                <div style={{ width: "100%", height: 14, borderRadius: 7, background: "rgba(255,255,255,0.06)", overflow: "hidden" }}>
                  <div style={{ width: `${clamp01(bal / 25) * 100}%`, height: "100%", background: `linear-gradient(90deg, ${COLORS.emerald}, ${COLORS.iceMint})` }} />
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div style={{ padding: "18px 42px", borderRadius: 10, background: unl ? COLORS.emerald : "rgba(221,231,226,0.08)", color: unl ? COLORS.obsidian : COLORS.mutedSlate, fontFamily: FONTS.mono, fontSize: 16, fontWeight: 600, letterSpacing: "0.14em", transform: `scale(${1 - dip * 0.08})` }}>WITHDRAW REWARDS</div>
                  {toast > 0.01 && <div style={{ opacity: toast, padding: "12px 18px", borderRadius: 8, border: `1px solid rgba(0,184,121,0.5)`, background: "rgba(0,184,121,0.14)", fontFamily: FONTS.mono, fontSize: 12, color: COLORS.iceMint }}>✓ USDC CLAIM FLOW READY · ILLUSTRATIVE</div>}
                </div>
              </GlassV4>
            </FloatLayer>

            <div style={{ width: "100%", maxWidth: 1080, display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 14 }}>
              {["Trader Rewards", "Referral Earnings", "Creator Rewards", "Arena Campaigns"].map((b, i) => (
                <div key={b} style={{ padding: "12px 16px", borderRadius: 10, border: `1px solid ${i === 0 ? "rgba(0,184,121,0.5)" : COLORS.lineSoft}`, background: i === 0 ? "rgba(0,184,121,0.10)" : "rgba(8,13,12,0.7)", transform: `translateY(${Math.sin(f * 0.03 + i * 1.1) * 3}px)` }}>
                  <div style={{ fontFamily: FONTS.sans, fontSize: 14, fontWeight: i === 0 ? 600 : 400, color: i === 0 ? COLORS.silver : COLORS.mutedSlate }}>{b}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </SpringCameraV4>
      <GlassTransitionVeil progress={clamp01(f / 22)} direction="in" />
    </AbsoluteFill>
  );
};

// -------------------- 7. CAMPAIGNS + 3D TROPHY + REFERRALS --------------------
export const V4Campaigns: React.FC<{ dur: number }> = ({ dur }) => {
  const f = useCurrentFrame();
  const exit = 1 - prog(f, dur - 18, dur, easeInOutCubic);
  const split = Math.round(dur * 0.56);
  const trophyOp = 1 - prog(f, split - 18, split + 10, easeInOutCubic);
  const refOp = prog(f, split - 6, split + 20, easeInOutCubic);
  const trS = spring({ frame: f, fps: FPS, config: { stiffness: 220, damping: 22 } });

  return (
    <AbsoluteFill style={{ opacity: exit }}>
      <ArchitecturalBackdrop plate="threshold" orientation="landscape" plateOpacity={0.28} gridOpacity={0.18} durationFrames={dur} />
      {trophyOp > 0.01 && (
        <AbsoluteFill style={{ opacity: trophyOp, display: "flex", flexDirection: "row", alignItems: "center", justifyContent: "center", padding: "60px 104px", gap: 64 }}>
          <FloatLayer frame={f} ampY={10} ampRot={1.8} speed={0.035} style={{ width: 460, height: 540, transform: `scale(${0.86 + 0.14 * clamp01(trS)})` }}>
            <Img src={staticFile("plates/trophy_glass.png")} style={{ width: "100%", height: "100%", objectFit: "contain", filter: "drop-shadow(0 0 70px rgba(0,184,121,0.42))" }} />
          </FloatLayer>
          <FloatLayer frame={f} phase={1.2} ampY={7} ampRot={1.1}>
            <GlassV4 frame={f} tintEmerald={0.14} style={{ width: 640, padding: "42px 44px", display: "flex", flexDirection: "column", gap: 18 }}>
              <div style={{ display: "flex", gap: 10 }}>
                <StatusTag label="CAMPAIGN WINNERS" tone="emerald" dot />
                <StatusTag label="ILLUSTRATIVE" tone="muted" />
              </div>
              <div style={{ fontFamily: FONTS.display, fontSize: 52, fontWeight: 700, color: COLORS.silver }}>@demo_champion</div>
              <div style={{ padding: "20px 22px", borderRadius: 12, border: `1px solid rgba(0,184,121,0.48)`, background: "rgba(0,184,121,0.12)" }}>
                <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.emerald }}>USDC REWARDS</div>
                <div style={{ fontFamily: FONTS.display, fontSize: 32, fontWeight: 600, color: COLORS.iceMint }}>Campaign Pool Allocated</div>
              </div>
            </GlassV4>
          </FloatLayer>
        </AbsoluteFill>
      )}

      {refOp > 0.01 && (
        <AbsoluteFill style={{ opacity: refOp }}>
          <div style={{ position: "absolute", top: 62, left: 0, right: 0, textAlign: "center" }}>
            <div style={{ fontFamily: FONTS.mono, fontSize: 13, letterSpacing: "0.20em", color: COLORS.emerald }}>REFERRAL EARNINGS</div>
            <div style={{ fontFamily: FONTS.display, fontSize: 54, fontWeight: 600, color: COLORS.silver }}>Grow your network.</div>
          </div>
          <svg width={1920} height={1080} style={{ position: "absolute", inset: 0 }}>
            {[[22, 39], [78, 39], [18, 69], [82, 69], [50, 31]].map(([lx, ly], i) => {
              const nx = (lx / 100) * 1920;
              const ny = (ly / 100) * 1080;
              const tP = ((f * 0.02 + i * 0.2) % 1);
              return (
                <g key={i}>
                  <line x1={960} y1={580} x2={nx} y2={ny} stroke="rgba(0,184,121,0.55)" strokeWidth="2" />
                  <circle cx={nx + (960 - nx) * tP} cy={ny + (580 - ny) * tP} r="4.5" fill={COLORS.iceMint} />
                </g>
              );
            })}
          </svg>
          <FloatLayer frame={f} phase={0.4} ampY={5} ampRot={1.0} style={{ position: "absolute", left: 830, top: 530, width: 260 }}>
            <GlassV4 frame={f} tintEmerald={0.14} style={{ padding: "20px 18px", textAlign: "center" }}>
              <div style={{ fontFamily: FONTS.display, fontSize: 22, fontWeight: 600, color: COLORS.silver }}>@demo_champion</div>
            </GlassV4>
          </FloatLayer>
          {[[22, 39, "@invite_01"], [78, 39, "@invite_02"], [18, 69, "@invite_03"], [82, 69, "@invite_04"], [50, 31, "@invite_05"]].map(([lx, ly, lbl], i) => (
            <FloatLayer key={String(lbl)} frame={f} phase={i * 0.9} ampY={6} ampRot={1.0} style={{ position: "absolute", left: (Number(lx) / 100) * 1920 - 92, top: (Number(ly) / 100) * 1080 - 34, width: 184 }}>
              <GlassV4 frame={f} style={{ padding: "14px 12px", textAlign: "center" }}>
                <div style={{ fontFamily: FONTS.mono, fontSize: 13, color: COLORS.silver }}>{lbl}</div>
              </GlassV4>
            </FloatLayer>
          ))}
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};

// -------------------- 8. FLOATING 10-PILLAR ECOSYSTEM --------------------
const PILLARS = [
  ["Trading", 15, 28], ["Trenches", 12, 48], ["Launchpad", 16, 68], ["Arena", 36, 20], ["Campaigns", 64, 20],
  ["Identity", 85, 28], ["Progression", 88, 48], ["Trader Rewards", 84, 68], ["Referrals", 36, 80], ["Multi-Chain", 64, 80],
] as const;

export const V4Ecosystem: React.FC<{ dur: number }> = ({ dur }) => {
  const f = useCurrentFrame();
  const exit = 1 - prog(f, dur - 18, dur, easeInOutCubic);
  const s = spring({ frame: f, fps: FPS, config: { stiffness: 200, damping: 24 } });

  return (
    <AbsoluteFill style={{ opacity: exit }}>
      <ArchitecturalBackdrop plate="corridor" orientation="landscape" plateOpacity={0.44} gridOpacity={0.22} durationFrames={dur} />
      <AbsoluteFill style={{ transform: `scale(${1.08 - clamp01(s) * 0.08})` }}>
        <div style={{ position: "absolute", top: 48, left: 0, right: 0, textAlign: "center", fontFamily: FONTS.display, fontSize: 48, fontWeight: 600, color: COLORS.silver }}>
          Ten pillars. One architecture.
        </div>
        <svg width={1920} height={1080} style={{ position: "absolute", inset: 0 }}>
          {PILLARS.map(([name, lx, ly], i) => {
            const nx = (lx / 100) * 1920;
            const ny = (ly / 100) * 1080;
            const pulse = (f * 0.02 + i * 0.1) % 1;
            return (
              <g key={name}>
                <line x1={960} y1={540} x2={nx} y2={ny} stroke="rgba(0,184,121,0.52)" strokeWidth="1.6" />
                <circle cx={nx + (960 - nx) * pulse} cy={ny + (540 - ny) * pulse} r="4" fill={COLORS.iceMint} />
              </g>
            );
          })}
        </svg>
        <FloatLayer frame={f} ampY={8} ampRot={1.6} speed={0.03} style={{ position: "absolute", left: 864, top: 444, width: 192, height: 192 }}>
          <GlassV4 frame={f} tintEmerald={0.18} style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 10 }}>
            <HafnirGateSymbol size={62} emeraldGlow={0.5} />
            <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.iceMint, letterSpacing: "0.2em" }}>HAFNIR</span>
          </GlassV4>
        </FloatLayer>
        {PILLARS.map(([name, lx, ly], i) => (
          <FloatLayer key={name} frame={f} phase={i * 0.7} ampY={7} ampRot={1.2} speed={0.028} style={{ position: "absolute", left: (lx / 100) * 1920 - 96, top: (ly / 100) * 1080 - 28, width: 192 }}>
            <GlassV4 frame={f} sheenOffset={i * 22} style={{ padding: "13px 12px", textAlign: "center" }}>
              <div style={{ fontFamily: FONTS.display, fontSize: 17, fontWeight: 600, color: COLORS.silver }}>{name}</div>
            </GlassV4>
          </FloatLayer>
        ))}
        <div style={{ position: "absolute", bottom: 32, left: 0, right: 0, display: "flex", justifyContent: "center", gap: 14 }}>
          <StatusTag label="SOLANA" tone="emerald" dot />
          <StatusTag label="ROBINHOOD CHAIN" tone="ice" dot />
          <StatusTag label="HAFNIR CHAIN · COMING SOON" tone="amber" />
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

// -------------------- 9. FINALE --------------------
export const V4Finale: React.FC<{ dur: number }> = ({ dur }) => {
  const f = useCurrentFrame();
  const s = spring({ frame: f, fps: FPS, config: { stiffness: 260, damping: 24 } });
  const endFade = 1 - prog(f, dur - 28, dur, easeInOutCubic);

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.obsidianDeep, opacity: endFade }}>
      <AbsoluteFill style={{ opacity: 0.54 }}>
        <Img src={staticFile("plates/threshold_hero_16x9.png")} style={{ width: "100%", height: "100%", objectFit: "cover", filter: "blur(5px) brightness(0.45) contrast(1.06)" }} />
      </AbsoluteFill>
      <AbsoluteFill style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 22 }}>
        <FloatLayer frame={f} ampY={5} ampRot={1.0}>
          <div style={{ opacity: clamp01(s), transform: `scale(${0.90 + 0.10 * s})` }}>
            <HafnirLockupHorizontal scale={1.85} />
          </div>
        </FloatLayer>
        <div style={{ width: clamp01(s) * 180, height: 2, background: COLORS.emerald }} />
        <div style={{ opacity: clamp01(s), fontFamily: FONTS.mono, fontSize: 18, letterSpacing: "0.34em", color: COLORS.iceMint, paddingLeft: "0.34em" }}>SOVEREIGN BY DESIGN.</div>
        <div style={{ opacity: clamp01(s), marginTop: 6, padding: "12px 26px", borderRadius: 6, border: `1px solid rgba(0,184,121,0.46)`, background: "rgba(9,17,14,0.8)", fontFamily: FONTS.mono, fontSize: 19, letterSpacing: "0.14em", color: COLORS.silver }}>app.hafnir.systems</div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

// Re-export helper to keep imports tidy
export { HafnirGateSymbol };
