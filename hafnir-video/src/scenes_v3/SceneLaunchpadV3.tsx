import React from "react";
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from "remotion";
import { ArchitecturalBackdrop, SceneHeader, StatusTag } from "../components/Backdrop";
import { GlassTransitionVeil, LiquidGlassPanel } from "../components/LiquidGlass";
import { CameraKeyframe, CursorWaypoint, VirtualCamera } from "../components/PresenterRig";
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

const STAGES = [
  { num: "01", title: "Creation" },
  { num: "02", title: "Bonding Curve" },
  { num: "03", title: "Graduation" },
];

interface Props {
  orientation: Orientation;
  durationFrames: number;
  nameTypeF: number;
  tickerTypeF: number;
  gradF: number;
}

export const SceneLaunchpadV3: React.FC<Props> = ({
  orientation,
  durationFrames,
  nameTypeF,
  tickerTypeF,
  gradF,
}) => {
  const frame = useCurrentFrame();
  const isPort = orientation === "portrait";
  const w = isPort ? 1080 : 1920;
  const h = isPort ? 1920 : 1080;
  const win = fadeWindow(frame, durationFrames, 14, 14);

  const tokenIn = prog(frame, 4, 34, easeOutQuint);
  const morphP = prog(frame, Math.max(40, nameTypeF - 56), Math.max(78, nameTypeF - 18), easeInOutCubic);
  const uiIn = prog(frame, Math.max(48, nameTypeF - 46), Math.max(88, nameTypeF - 10), easeOutQuint);

  const fullName = "AEGIS PROTOCOL";
  const nameChars = Math.floor(prog(frame, nameTypeF, nameTypeF + 40, easeOutCubic) * fullName.length);
  const typedName = fullName.slice(0, nameChars);
  const nameFocused = frame >= nameTypeF - 6 && frame < tickerTypeF - 4;

  const fullTicker = "AGS";
  const tickChars = Math.floor(prog(frame, tickerTypeF, tickerTypeF + 14, easeOutCubic) * fullTicker.length);
  const typedTicker = fullTicker.slice(0, tickChars);
  const tickFocused = frame >= tickerTypeF - 4 && frame < tickerTypeF + 26;

  const curveP = prog(frame, tickerTypeF + 18, gradF, easeInOutCubic);
  const pct = Math.round(curveP * 100);
  const graduated = curveP >= 0.995;
  const stageIdx = curveP < 0.14 ? 0 : curveP < 0.98 ? 1 : 2;
  const gradPulse = Math.exp(-Math.pow((frame - gradF) / 11, 2));

  const pts: string[] = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    if (t > curveP) break;
    pts.push(`${(40 + t * 720).toFixed(1)},${(255 - Math.pow(t, 1.55) * 198).toFixed(1)}`);
  }
  const hx = 40 + curveP * 720;
  const hy = 255 - Math.pow(curveP, 1.55) * 198;
  const areaD = pts.length > 1 ? `M 40,255 L ${pts.join(" L ")} L ${hx.toFixed(1)},255 Z` : "";

  const pos = isPort
    ? { name: { x: 420, y: 455 }, ticker: { x: 420, y: 550 }, curve: { x: 540, y: 1200 } }
    : { name: { x: 400, y: 392 }, ticker: { x: 400, y: 472 }, curve: { x: 1260, y: 520 } };

  const cursor: CursorWaypoint[] = [
    { frame: nameTypeF - 24, x: w * 0.5, y: h * 0.5, kind: "arrow" },
    { frame: nameTypeF - 8, x: pos.name.x, y: pos.name.y, kind: "ibeam", arc: -40 },
    { frame: nameTypeF - 2, x: pos.name.x, y: pos.name.y, kind: "ibeam", click: true },
    { frame: tickerTypeF - 8, x: pos.ticker.x, y: pos.ticker.y, kind: "ibeam", arc: 18 },
    { frame: tickerTypeF - 2, x: pos.ticker.x, y: pos.ticker.y, kind: "ibeam", click: true },
    { frame: gradF - 40, x: pos.curve.x, y: pos.curve.y, kind: "arrow", arc: -50 },
  ];

  const camKfs: CameraKeyframe[] = isPort
    ? [
        { frame: 0, zoom: 1.0, fx: 540, fy: 960 },
        { frame: nameTypeF - 14, zoom: 1.0, fx: 540, fy: 960 },
        { frame: nameTypeF + 4, zoom: 1.08, fx: 540, fy: 620 },
        { frame: tickerTypeF + 18, zoom: 1.07, fx: 540, fy: 660 },
        { frame: gradF - 35, zoom: 1.05, fx: 540, fy: 1120 },
        { frame: durationFrames - 18, zoom: 1.0, fx: 540, fy: 960 },
      ]
    : [
        { frame: 0, zoom: 1.0, fx: 960, fy: 540 },
        { frame: nameTypeF - 14, zoom: 1.0, fx: 960, fy: 540 },
        { frame: nameTypeF + 6, zoom: 1.54, fx: 430, fy: 425 },
        { frame: tickerTypeF + 18, zoom: 1.48, fx: 430, fy: 468 },
        { frame: gradF - 28, zoom: 1.18, fx: 1260, fy: 520 },
        { frame: durationFrames - 16, zoom: 1.0, fx: 960, fy: 540 },
      ];

  return (
    <AbsoluteFill style={{ opacity: win }}>
      <ArchitecturalBackdrop plate="corridor" orientation={orientation} plateOpacity={0.30} gridOpacity={0.2} durationFrames={durationFrames} />

      <VirtualCamera frame={frame} keyframes={camKfs} width={w} height={h} cursorWaypoints={cursor} cursorOpacity={uiIn}>
        {/* Floating 3D Glass Token Morphing into Panel */}
        <div
          style={{
            position: "absolute",
            left: "50%",
            top: isPort ? "45%" : "50%",
            width: 520,
            height: 520,
            marginLeft: -260,
            marginTop: -260,
            opacity: tokenIn * (1 - morphP * 0.94),
            transform: `scale(${(0.76 + 0.24 * tokenIn) * (1 - morphP * 0.56)}) rotateY(${Math.sin(frame * 0.04) * 14}deg)`,
            pointerEvents: "none",
          }}
        >
          <Img src={staticFile("plates/token_glass.png")} style={{ width: "100%", height: "100%", objectFit: "contain", filter: "drop-shadow(0 0 60px rgba(0,184,121,0.34))" }} />
        </div>

        <div
          style={{
            position: "absolute",
            inset: 0,
            padding: isPort ? "128px 54px 256px 54px" : "58px 84px 54px 84px",
            display: "flex",
            flexDirection: "column",
            gap: 22,
          }}
        >
          <SceneHeader
            index="03"
            eyebrow="Token Launchpad"
            title="Create. Launch. Graduate."
            subtitle="Structured token creation onto a dynamic bonding curve through automated liquidity graduation."
            orientation={orientation}
            opacity={prog(frame, 4, 30, easeOutQuint)}
            rightBadge={<StatusTag label="CREATOR ECOSYSTEM · ILLUSTRATIVE" tone="ice" />}
          />

          <div
            style={{
              flex: 1,
              display: "grid",
              gridTemplateColumns: isPort ? "1fr" : "0.95fr 1.6fr",
              gap: isPort ? 16 : 24,
              opacity: uiIn,
              transform: `translateY(${(1 - uiIn) * 30}px)`,
              minHeight: 0,
            }}
          >
            <LiquidGlassPanel sheenOffset={20} style={{ padding: 24, display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 14 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <Img src={staticFile("plates/token_glass.png")} style={{ width: 54, height: 54, objectFit: "contain" }} />
                  <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.emerald, letterSpacing: "0.14em" }}>TOKEN CREATION</span>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate }}>TOKEN NAME</span>
                  <div style={{ padding: "13px 16px", borderRadius: 8, border: `1px solid ${nameFocused ? COLORS.emerald : COLORS.lineSoft}`, background: COLORS.obsidian, fontFamily: FONTS.display, fontSize: 20, fontWeight: 600, color: COLORS.silver, boxShadow: nameFocused ? "0 0 0 2px rgba(0,184,121,0.18)" : "none" }}>
                    {typedName || "Enter name…"}
                    {nameFocused && frame % 16 < 8 && <span style={{ color: COLORS.emerald }}>|</span>}
                  </div>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate }}>SYMBOL / TICKER</span>
                  <div style={{ padding: "13px 16px", borderRadius: 8, border: `1px solid ${tickFocused ? COLORS.emerald : COLORS.lineSoft}`, background: COLORS.obsidian, fontFamily: FONTS.mono, fontSize: 18, color: COLORS.silver, boxShadow: tickFocused ? "0 0 0 2px rgba(0,184,121,0.18)" : "none" }}>
                    {typedTicker || "—"}
                    {tickFocused && frame % 16 < 8 && <span style={{ color: COLORS.emerald }}>|</span>}
                  </div>
                </div>

                {[
                  { k: "NETWORK", v: "Solana · Robinhood Chain" },
                  { k: "CURVE MODEL", v: "Dynamic Bonding Curve" },
                ].map((r) => (
                  <div key={r.k} style={{ display: "flex", justifyContent: "space-between", padding: "12px 14px", borderRadius: 8, border: `1px solid ${COLORS.lineSoft}`, background: "rgba(5,10,8,0.68)", fontFamily: FONTS.mono, fontSize: 12 }}>
                    <span style={{ color: COLORS.mutedSlate }}>{r.k}</span>
                    <span style={{ color: COLORS.silver }}>{r.v}</span>
                  </div>
                ))}
              </div>

              <div style={{ padding: "12px 16px", borderRadius: 8, border: `1px solid ${graduated ? COLORS.emerald : COLORS.lineSoft}`, background: graduated ? "rgba(0,184,121,0.16)" : "rgba(221,231,226,0.05)", fontFamily: FONTS.mono, fontSize: 12, color: graduated ? COLORS.iceMint : COLORS.silver }}>
                {graduated ? "✓ LIQUIDITY GRADUATED" : "LAUNCH LIFECYCLE ACTIVE"}
              </div>
            </LiquidGlassPanel>

            <LiquidGlassPanel sheenOffset={75} style={{ padding: 26, display: "flex", flexDirection: "column", gap: 16, minHeight: 0 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                <div>
                  <div style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate }}>BONDING CURVE PROGRESSION</div>
                  <div style={{ fontFamily: FONTS.display, fontSize: 50, fontWeight: 600, color: COLORS.silver }}>{pct}%</div>
                </div>
                <StatusTag label={graduated ? "GRADUATED" : "TRADING LIVE"} tone={graduated ? "emerald" : "ice"} dot />
              </div>

              <div style={{ flex: 1, minHeight: isPort ? 220 : 0 }}>
                <svg width="100%" height="100%" viewBox="0 0 800 280" preserveAspectRatio="none">
                  <defs>
                    <linearGradient id="v3CurveFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={COLORS.emerald} stopOpacity={0.36} />
                      <stop offset="100%" stopColor={COLORS.emerald} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <line x1="40" y1="57" x2="760" y2="57" stroke={COLORS.iceMint} strokeWidth="1.5" strokeDasharray="8 8" opacity={0.5} />
                  {areaD && <path d={areaD} fill="url(#v3CurveFill)" />}
                  {pts.length > 1 && <polyline points={pts.join(" ")} fill="none" stroke={COLORS.emerald} strokeWidth="4" strokeLinecap="round" />}
                  <g transform={`translate(${hx} ${hy})`}>
                    <circle r={12 + gradPulse * 22} fill={COLORS.emerald} opacity={0.22} />
                    <rect x="-7" y="-7" width="14" height="14" transform="rotate(45)" fill={COLORS.iceMint} />
                  </g>
                </svg>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
                {STAGES.map((st, idx) => (
                  <div key={st.num} style={{ padding: "12px 14px", borderRadius: 8, border: `1px solid ${idx <= stageIdx ? "rgba(0,184,121,0.44)" : COLORS.lineSoft}`, background: idx <= stageIdx ? "rgba(0,184,121,0.10)" : "rgba(6,11,9,0.5)" }}>
                    <div style={{ fontFamily: FONTS.mono, fontSize: 10, color: idx <= stageIdx ? COLORS.emerald : COLORS.mutedSlate }}>{st.num}</div>
                    <div style={{ fontFamily: FONTS.display, fontSize: 15, fontWeight: 600, color: COLORS.silver }}>{st.title}</div>
                  </div>
                ))}
              </div>
            </LiquidGlassPanel>
          </div>
        </div>
      </VirtualCamera>

      <GlassTransitionVeil progress={clamp01(frame / 22)} direction="in" />
      <GlassTransitionVeil progress={clamp01((frame - (durationFrames - 22)) / 22)} direction="out" />
    </AbsoluteFill>
  );
};
