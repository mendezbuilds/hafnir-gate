import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { ArchitecturalBackdrop, SceneHeader, StatusTag } from "../components/Backdrop";
import { GlassTransitionVeil, LiquidGlassPanel } from "../components/LiquidGlass";
import { CameraKeyframe, CursorWaypoint, VirtualCamera } from "../components/PresenterRig";
import { COLORS, FONTS, Orientation, clamp01, easeInOutCubic, easeOutQuint, fadeWindow, prog } from "../lib/tokens";

const BUCKETS = [
  { label: "Trader Rewards", active: true, note: "Active view" },
  { label: "Referral Earnings", active: false, note: "Separate balance" },
  { label: "Creator Rewards", active: false, note: "Separate balance" },
  { label: "Arena Campaigns", active: false, note: "Separate pool" },
];

interface Props {
  orientation: Orientation;
  durationFrames: number;
  climbStartF: number;
  unlockF: number;
  withdrawClickF: number;
}

export const SceneRewardsV3: React.FC<Props> = ({
  orientation,
  durationFrames,
  climbStartF,
  unlockF,
  withdrawClickF,
}) => {
  const frame = useCurrentFrame();
  const isPort = orientation === "portrait";
  const w = isPort ? 1080 : 1920;
  const h = isPort ? 1920 : 1080;
  const win = fadeWindow(frame, durationFrames, 14, 14);
  const cardIn = prog(frame, 14, 48, easeOutQuint);

  const climb = prog(frame, climbStartF, unlockF, easeInOutCubic);
  const balance = 18.5 + climb * 6.5;
  const unlocked = balance >= 24.99;
  const flash = Math.exp(-Math.pow((frame - unlockF) / 10, 2));
  const btnPress = frame >= withdrawClickF && frame <= withdrawClickF + 12 ? Math.sin(((frame - withdrawClickF) / 12) * Math.PI) : 0;
  const toastIn = prog(frame, withdrawClickF + 6, withdrawClickF + 22, easeOutQuint);

  const pos = isPort
    ? { bal: { x: 340, y: 880 }, btn: { x: 260, y: 1090 }, b0: { x: 260, y: 1210 }, b3: { x: 780, y: 1290 } }
    : { bal: { x: 640, y: 515 }, btn: { x: 600, y: 695 }, b0: { x: 560, y: 830 }, b3: { x: 1360, y: 830 } };

  const cursor: CursorWaypoint[] = [
    { frame: 18, x: pos.bal.x, y: pos.bal.y, kind: "arrow" },
    { frame: withdrawClickF - 12, x: pos.btn.x, y: pos.btn.y, kind: "hand", arc: -30 },
    { frame: withdrawClickF, x: pos.btn.x, y: pos.btn.y, kind: "hand", click: true },
    { frame: withdrawClickF + 55, x: pos.b0.x, y: pos.b0.y, kind: "arrow", arc: 28 },
    { frame: durationFrames - 28, x: pos.b3.x, y: pos.b3.y, kind: "arrow", arc: -18 },
  ];

  const camKfs: CameraKeyframe[] = isPort
    ? [
        { frame: 0, zoom: 1.0, fx: 540, fy: 960 },
        { frame: climbStartF + 8, zoom: 1.07, fx: 540, fy: 960 },
        { frame: withdrawClickF + 18, zoom: 1.08, fx: 540, fy: 1020 },
        { frame: withdrawClickF + 62, zoom: 1.0, fx: 540, fy: 960 },
        { frame: durationFrames - 10, zoom: 1.0, fx: 540, fy: 960 },
      ]
    : [
        { frame: 0, zoom: 1.0, fx: 960, fy: 540 },
        { frame: climbStartF + 8, zoom: 1.44, fx: 720, fy: 560 },
        { frame: withdrawClickF + 18, zoom: 1.46, fx: 700, fy: 645 },
        { frame: withdrawClickF + 65, zoom: 1.04, fx: 960, fy: 640 },
        { frame: durationFrames - 10, zoom: 1.0, fx: 960, fy: 540 },
      ];

  return (
    <AbsoluteFill style={{ opacity: win }}>
      <ArchitecturalBackdrop plate="corridor" orientation={orientation} plateOpacity={0.34} gridOpacity={0.18} durationFrames={durationFrames} />
      <VirtualCamera frame={frame} keyframes={camKfs} width={w} height={h} cursorWaypoints={cursor}>
        <div style={{ position: "absolute", inset: 0, padding: isPort ? "128px 54px 256px 54px" : "58px 84px 54px 84px", display: "flex", flexDirection: "column", gap: 22 }}>
          <SceneHeader index="06" eyebrow="Dedicated Trader Rewards" title="Eligible activity. Clear threshold." subtitle="Claimable trader rewards accumulate separately toward the $25 minimum withdrawal threshold." orientation={orientation} opacity={prog(frame, 4, 28, easeOutQuint)} rightBadge={<StatusTag label="USDC REWARDS · ILLUSTRATIVE" tone="emerald" dot />} />

          <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 20, opacity: cardIn }}>
            <LiquidGlassPanel sheenOffset={15} tintEmerald={unlocked ? 0.14 : 0.06} style={{ width: "100%", maxWidth: isPort ? 972 : 1080, padding: isPort ? "32px 26px" : "46px 56px", display: "flex", flexDirection: "column", gap: 24 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontFamily: FONTS.mono, fontSize: 14, letterSpacing: "0.20em", color: COLORS.emerald }}>TRADER REWARDS</span>
                <StatusTag label={unlocked ? "THRESHOLD REACHED" : "ACCUMULATING"} tone={unlocked ? "emerald" : "ice"} dot />
              </div>

              <div style={{ display: "flex", flexDirection: isPort ? "column" : "row", justifyContent: "space-between", alignItems: isPort ? "flex-start" : "flex-end", gap: 20 }}>
                <div>
                  <div style={{ fontFamily: FONTS.mono, fontSize: 13, letterSpacing: "0.18em", color: COLORS.mutedSlate, marginBottom: 8 }}>CLAIMABLE BALANCE</div>
                  <div style={{ fontFamily: FONTS.display, fontSize: isPort ? 82 : 96, fontWeight: 700, color: unlocked ? COLORS.iceMint : COLORS.silver, lineHeight: 0.96, transform: `scale(${1 + flash * 0.05})`, transformOrigin: "left center" }}>
                    ${balance.toFixed(2)}
                    <span style={{ fontSize: 30, fontWeight: 400, color: COLORS.mutedSlate, marginLeft: 12 }}>USDC</span>
                  </div>
                </div>
                <div style={{ textAlign: isPort ? "left" : "right" }}>
                  <div style={{ fontFamily: FONTS.mono, fontSize: 13, color: COLORS.silver }}>MINIMUM WITHDRAWAL: $25</div>
                  <div style={{ fontFamily: FONTS.sans, fontSize: 13, color: COLORS.mutedSlate, marginTop: 4 }}>Minimum withdrawal threshold — not a guaranteed reward or deposit.</div>
                </div>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ width: "100%", height: 14, borderRadius: 7, background: "rgba(255,255,255,0.06)", border: `1px solid ${COLORS.lineSoft}`, overflow: "hidden" }}>
                  <div style={{ width: `${clamp01(balance / 25) * 100}%`, height: "100%", background: unlocked ? `linear-gradient(90deg, ${COLORS.emerald}, ${COLORS.iceMint})` : `linear-gradient(90deg, ${COLORS.emeraldDim}, ${COLORS.emerald})` }} />
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate }}>
                  <span>$18.50 → $25.00</span>
                  <span style={{ color: unlocked ? COLORS.emerald : COLORS.silver }}>{Math.round(clamp01(balance / 25) * 100)}% OF $25 THRESHOLD</span>
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
                <div style={{ padding: "18px 42px", borderRadius: 10, background: unlocked ? COLORS.emerald : "rgba(221,231,226,0.08)", border: `1px solid ${unlocked ? COLORS.emerald : COLORS.lineSoft}`, color: unlocked ? COLORS.obsidian : COLORS.mutedSlate, fontFamily: FONTS.mono, fontSize: 16, fontWeight: 600, letterSpacing: "0.14em", transform: `scale(${1 - btnPress * 0.06})`, boxShadow: unlocked ? "0 12px 34px rgba(0,184,121,0.34)" : "none" }}>
                  WITHDRAW REWARDS
                </div>
                {toastIn > 0.01 && (
                  <div style={{ opacity: toastIn, padding: "12px 18px", borderRadius: 8, border: `1px solid rgba(0,184,121,0.48)`, background: "rgba(0,184,121,0.14)", fontFamily: FONTS.mono, fontSize: 12, color: COLORS.iceMint }}>
                    ✓ USDC CLAIM FLOW READY · ILLUSTRATIVE
                  </div>
                )}
              </div>
            </LiquidGlassPanel>

            <div style={{ width: "100%", maxWidth: isPort ? 972 : 1080, display: "grid", gridTemplateColumns: isPort ? "repeat(2, 1fr)" : "repeat(4, 1fr)", gap: 12 }}>
              {BUCKETS.map((b) => (
                <div key={b.label} style={{ padding: "12px 16px", borderRadius: 10, border: `1px solid ${b.active ? "rgba(0,184,121,0.48)" : COLORS.lineSoft}`, background: b.active ? "rgba(0,184,121,0.10)" : "rgba(8,13,12,0.62)" }}>
                  <div style={{ fontFamily: FONTS.sans, fontSize: 14, fontWeight: b.active ? 600 : 400, color: b.active ? COLORS.silver : COLORS.mutedSlate }}>{b.label}</div>
                  <div style={{ fontFamily: FONTS.mono, fontSize: 10, color: b.active ? COLORS.emerald : COLORS.mutedSlate, marginTop: 2 }}>{b.note.toUpperCase()}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </VirtualCamera>

      <GlassTransitionVeil progress={clamp01(frame / 22)} direction="in" />
      <GlassTransitionVeil progress={clamp01((frame - (durationFrames - 22)) / 22)} direction="out" />
    </AbsoluteFill>
  );
};
