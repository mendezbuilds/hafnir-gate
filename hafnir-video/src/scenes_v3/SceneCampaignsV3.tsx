import React from "react";
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from "remotion";
import { ArchitecturalBackdrop, StatusTag } from "../components/Backdrop";
import { GlassTransitionVeil, LiquidGlassPanel } from "../components/LiquidGlass";
import { AnimatedCursor, CursorWaypoint } from "../components/PresenterRig";
import { COLORS, FONTS, Orientation, clamp01, easeInOutCubic, easeOutCubic, easeOutQuint, fadeWindow, prog } from "../lib/tokens";

const CONTENDERS = [
  { id: "c1", name: "@demo_alpha", base: 4920 },
  { id: "c2", name: "@demo_kestrel", base: 4680 },
  { id: "c3", name: "@demo_meridian", base: 4410 },
  { id: "c4", name: "@demo_sable", base: 4160 },
];

const REF_NODES = [
  { label: "@invite_01", lx: 22, ly: 39, px: 24, py: 39, delay: 8 },
  { label: "@invite_02", lx: 78, ly: 39, px: 76, py: 39, delay: 14 },
  { label: "@invite_03", lx: 18, ly: 69, px: 24, py: 67, delay: 20 },
  { label: "@invite_04", lx: 82, ly: 69, px: 76, py: 67, delay: 26 },
  { label: "@invite_05", lx: 50, ly: 31, px: 50, py: 30, delay: 32 },
];

export const SceneCampaignsV3: React.FC<{ orientation: Orientation; durationFrames: number }> = ({
  orientation,
  durationFrames,
}) => {
  const frame = useCurrentFrame();
  const isPort = orientation === "portrait";
  const w = isPort ? 1080 : 1920;
  const h = isPort ? 1920 : 1080;
  const win = fadeWindow(frame, durationFrames, 14, 14);

  const actAEnd = Math.round(durationFrames * 0.34);
  const actBEnd = Math.round(durationFrames * 0.68);

  const actAOut = prog(frame, actAEnd - 22, actAEnd + 10, easeInOutCubic);
  const actBIn = prog(frame, actAEnd - 12, actAEnd + 24, easeOutQuint);
  const actBOut = prog(frame, actBEnd - 22, actBEnd + 10, easeInOutCubic);
  const actBOp = actBIn * (1 - actBOut);
  const winnerFlash = Math.exp(-Math.pow((frame - actAEnd) / 14, 2));
  const actCIn = prog(frame, actBEnd - 12, actBEnd + 24, easeOutQuint);

  const heroPts = Math.round(3980 + prog(frame, 20, actAEnd - 30, easeInOutCubic) * 1240);
  const board = [
    ...CONTENDERS.map((c) => ({ ...c, pts: c.base, hero: false })),
    { id: "hero", name: "@demo_champion", pts: heroPts, hero: true },
  ].sort((a, b) => b.pts - a.pts);

  const refStart = actBEnd - 12;
  const cursor: CursorWaypoint[] = [
    { frame: refStart + 35, x: w * 0.5, y: h * 0.52, kind: "arrow" },
    { frame: refStart + 85, x: ((isPort ? 24 : 22) / 100) * w, y: ((isPort ? 39 : 39) / 100) * h, kind: "arrow", arc: -30 },
    { frame: durationFrames - 40, x: ((isPort ? 76 : 78) / 100) * w, y: ((isPort ? 39 : 39) / 100) * h, kind: "arrow", arc: 40 },
  ];

  return (
    <AbsoluteFill style={{ opacity: win }}>
      <ArchitecturalBackdrop plate="threshold" orientation={orientation} plateOpacity={0.28} gridOpacity={0.18} durationFrames={durationFrames} />
      <AbsoluteFill style={{ background: `radial-gradient(circle at 50% 48%, rgba(0,184,121,${0.26 * winnerFlash + 0.08 * actBOp}) 0%, transparent 56%)`, pointerEvents: "none" }} />

      {actAOut < 0.99 && (
        <AbsoluteFill style={{ opacity: 1 - actAOut, padding: isPort ? "130px 54px 256px 54px" : "60px 84px 58px 84px", display: "flex", flexDirection: "column", gap: 22 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: isPort ? "flex-start" : "flex-end", flexDirection: isPort ? "column" : "row", gap: 12 }}>
            <div>
              <div style={{ fontFamily: FONTS.mono, fontSize: 13, letterSpacing: "0.20em", color: COLORS.emerald, marginBottom: 8 }}>07 · SEASONAL CAMPAIGNS</div>
              <div style={{ fontFamily: FONTS.display, fontSize: isPort ? 48 : 54, fontWeight: 600, color: COLORS.silver }}>Compete. Climb. Win.</div>
            </div>
            <StatusTag label="LEADERBOARD · ILLUSTRATIVE DEMO" tone="emerald" dot />
          </div>

          <LiquidGlassPanel sheenOffset={10} style={{ flex: 1, padding: isPort ? 22 : 34, display: "flex", flexDirection: "column", justifyContent: "center", gap: 14 }}>
            {board.map((row, idx) => (
              <div key={row.id} style={{ position: "relative", padding: isPort ? "18px 20px" : "20px 26px", borderRadius: 12, border: `1px solid ${row.hero ? "rgba(0,184,121,0.62)" : COLORS.lineSoft}`, background: row.hero ? "rgba(0,184,121,0.16)" : "rgba(6,11,9,0.72)", display: "flex", alignItems: "center", justifyContent: "space-between", overflow: "hidden" }}>
                <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${clamp01(row.pts / 5400) * 100}%`, background: row.hero ? "linear-gradient(90deg, rgba(0,184,121,0.22), rgba(185,245,222,0.08))" : "rgba(221,231,226,0.03)" }} />
                <div style={{ position: "relative", display: "flex", alignItems: "center", gap: 18 }}>
                  <span style={{ fontFamily: FONTS.mono, fontSize: 18, fontWeight: 600, color: idx === 0 ? COLORS.iceMint : COLORS.mutedSlate, width: 38 }}>#0{idx + 1}</span>
                  <span style={{ fontFamily: FONTS.display, fontSize: 21, fontWeight: row.hero ? 600 : 400, color: COLORS.silver }}>{row.name}</span>
                  {row.hero && idx === 0 && <StatusTag label="LEADING" tone="emerald" dot style={{ fontSize: 10 }} />}
                </div>
                <span style={{ position: "relative", fontFamily: FONTS.mono, fontSize: 18, color: row.hero ? COLORS.iceMint : COLORS.silver }}>{row.pts.toLocaleString("en-US")} PTS</span>
              </div>
            ))}
          </LiquidGlassPanel>
        </AbsoluteFill>
      )}

      {actBOp > 0.01 && (
        <AbsoluteFill style={{ opacity: actBOp, display: "flex", flexDirection: isPort ? "column" : "row", alignItems: "center", justifyContent: "center", padding: isPort ? "132px 54px 256px 54px" : "60px 104px", gap: isPort ? 26 : 64 }}>
          <div style={{ width: isPort ? 380 : 470, height: isPort ? 440 : 540, display: "flex", alignItems: "center", justifyContent: "center", transform: `scale(${0.86 + 0.14 * actBIn}) rotateY(${Math.sin((frame - actAEnd) * 0.03) * 8}deg)` }}>
            <Img src={staticFile("plates/trophy_glass.png")} style={{ width: "100%", height: "100%", objectFit: "contain", filter: "drop-shadow(0 0 70px rgba(0,184,121,0.40))" }} />
          </div>
          <LiquidGlassPanel sheenOffset={40} tintEmerald={0.14} style={{ width: isPort ? "100%" : 640, padding: isPort ? "28px 26px" : "42px 44px", display: "flex", flexDirection: "column", gap: 18 }}>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <StatusTag label="CAMPAIGN WINNERS" tone="emerald" dot />
              <StatusTag label="ILLUSTRATIVE" tone="muted" />
            </div>
            <div style={{ fontFamily: FONTS.display, fontSize: isPort ? 44 : 52, fontWeight: 700, color: COLORS.silver }}>@demo_champion</div>
            <div style={{ fontFamily: FONTS.sans, fontSize: 18, color: COLORS.mutedSlate }}>Funded seasonal campaign prize pool allocated to verified top standings.</div>
            <div style={{ padding: "20px 22px", borderRadius: 12, border: `1px solid rgba(0,184,121,0.48)`, background: "rgba(0,184,121,0.12)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.emerald }}>USDC REWARDS</div>
                <div style={{ fontFamily: FONTS.display, fontSize: 32, fontWeight: 600, color: COLORS.iceMint }}>Campaign Pool Allocated</div>
              </div>
              <div style={{ width: 14, height: 14, background: COLORS.emerald, transform: "rotate(45deg)" }} />
            </div>
          </LiquidGlassPanel>
        </AbsoluteFill>
      )}

      {actCIn > 0.01 && (
        <AbsoluteFill style={{ opacity: actCIn }}>
          <div style={{ position: "absolute", top: isPort ? 132 : 62, left: 0, right: 0, textAlign: "center", padding: "0 48px" }}>
            <div style={{ fontFamily: FONTS.mono, fontSize: 13, letterSpacing: "0.20em", color: COLORS.emerald, marginBottom: 8 }}>REFERRAL EARNINGS</div>
            <div style={{ fontFamily: FONTS.display, fontSize: isPort ? 48 : 54, fontWeight: 600, color: COLORS.silver }}>Grow your network.</div>
          </div>

          <svg width={w} height={h} style={{ position: "absolute", inset: 0 }}>
            {REF_NODES.map((n, i) => {
              const cx = w * 0.5;
              const cy = isPort ? h * 0.50 : h * 0.54;
              const nx = ((isPort ? n.px : n.lx) / 100) * w;
              const ny = ((isPort ? n.py : n.ly) / 100) * h;
              const draw = prog(frame - refStart, n.delay, n.delay + 30, easeOutCubic);
              const tP = (frame * 0.03 + i * 0.2) % 1;
              return (
                <g key={n.label}>
                  <line x1={cx} y1={cy} x2={cx + (nx - cx) * draw} y2={cy + (ny - cy) * draw} stroke="rgba(0,184,121,0.55)" strokeWidth="2" />
                  {draw > 0.9 && <circle cx={nx + (cx - nx) * tP} cy={ny + (cy - ny) * tP} r="4.5" fill={COLORS.iceMint} />}
                </g>
              );
            })}
          </svg>

          <LiquidGlassPanel tintEmerald={0.14} style={{ position: "absolute", left: w * 0.5 - 130, top: (isPort ? h * 0.50 : h * 0.54) - 52, width: 260, padding: "20px 18px", textAlign: "center" }}>
            <div style={{ fontFamily: FONTS.mono, fontSize: 10, color: COLORS.emerald }}>YOUR NETWORK</div>
            <div style={{ fontFamily: FONTS.display, fontSize: 22, fontWeight: 600, color: COLORS.silver, marginTop: 4 }}>@demo_champion</div>
          </LiquidGlassPanel>

          {REF_NODES.map((n) => {
            const nx = ((isPort ? n.px : n.lx) / 100) * w;
            const ny = ((isPort ? n.py : n.ly) / 100) * h;
            const pop = prog(frame - refStart, n.delay + 10, n.delay + 36, easeOutQuint);
            return (
              <LiquidGlassPanel key={n.label} accentEdge={false} elevation="mid" style={{ position: "absolute", left: nx - 92, top: ny - 34, width: 184, padding: "14px 12px", textAlign: "center", opacity: pop, transform: `scale(${0.84 + 0.16 * pop})` }}>
                <div style={{ fontFamily: FONTS.mono, fontSize: 13, color: COLORS.silver }}>{n.label}</div>
                <div style={{ fontFamily: FONTS.mono, fontSize: 10, color: COLORS.emerald, marginTop: 3 }}>ELIGIBLE VOLUME</div>
              </LiquidGlassPanel>
            );
          })}

          <AnimatedCursor frame={frame} waypoints={cursor} opacity={prog(frame, refStart + 24, refStart + 44)} />
        </AbsoluteFill>
      )}

      <GlassTransitionVeil progress={clamp01(frame / 22)} direction="in" />
      <GlassTransitionVeil progress={clamp01((frame - (durationFrames - 22)) / 22)} direction="out" />
    </AbsoluteFill>
  );
};
