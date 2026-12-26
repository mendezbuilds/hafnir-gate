import React from "react";
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from "remotion";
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

const STAGES = [
  { num: "01", title: "Creation", desc: "Token metadata & supply" },
  { num: "02", title: "Bonding Curve", desc: "Transparent discovery" },
  { num: "03", title: "Liquidity Graduation", desc: "Automated migration" },
];

export const Scene3LaunchpadV2: React.FC<{ orientation: Orientation }> = ({ orientation }) => {
  const frame = useCurrentFrame(); // 0..330 (19-30s)
  const isPort = orientation === "portrait";
  const win = fadeWindow(frame, 330, 14, 14);

  // Phase 1: Floating 3D Glass Token center artifact (0..82) morphs smoothly into side/top card
  const tokenIn = prog(frame, 4, 38, easeOutQuint);
  const morphP = prog(frame, 68, 124, easeInOutCubic); // 0 = centered hero token, 1 = docked inside UI
  const uiIn = prog(frame, 78, 128, easeOutQuint);
  const curveP = prog(frame, 108, 252, easeInOutCubic);
  const pct = Math.round(curveP * 100);
  const graduated = curveP >= 0.995;
  const stageIdx = curveP < 0.14 ? 0 : curveP < 0.98 ? 1 : 2;
  const gradPulse = Math.exp(-Math.pow((frame - 252) / 10, 2));

  const nameText = "AEGIS PROTOCOL";
  const typed = nameText.slice(0, Math.floor(prog(frame, 92, 148, easeOutCubic) * nameText.length));

  const pts: string[] = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    if (t > curveP) break;
    pts.push(`${(40 + t * 720).toFixed(1)},${(255 - Math.pow(t, 1.55) * 198).toFixed(1)}`);
  }
  const hx = 40 + curveP * 720;
  const hy = 255 - Math.pow(curveP, 1.55) * 198;
  const areaD = pts.length > 1 ? `M 40,255 L ${pts.join(" L ")} L ${hx.toFixed(1)},255 Z` : "";

  return (
    <AbsoluteFill style={{ opacity: win }}>
      <ArchitecturalBackdrop
        plate="corridor"
        orientation={orientation}
        plateOpacity={0.32}
        plateZoomFrom={1.08}
        plateZoomTo={1.01}
        gridOpacity={0.2}
        durationFrames={330}
      />

      {/* Hero Translucent Blender 3D Glass Token Morphing into UI */}
      <div
        style={{
          position: "absolute",
          left: "50%",
          top: isPort ? "42%" : "49%",
          width: isPort ? 520 : 540,
          height: isPort ? 520 : 540,
          marginLeft: isPort ? -260 : -270,
          marginTop: isPort ? -260 : -270,
          opacity: tokenIn * (1 - morphP * 0.94),
          transform: `scale(${(0.76 + 0.24 * tokenIn) * (1 - morphP * 0.56)}) rotateY(${(1 - tokenIn) * -32 + Math.sin(frame * 0.04) * 10}deg) rotateZ(${morphP * 18}deg)`,
          pointerEvents: "none",
          zIndex: 4,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Img
          src={staticFile("plates/token_glass.png")}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "contain",
            filter: "drop-shadow(0 0 60px rgba(0,184,121,0.34))",
          }}
        />
      </div>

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
          index="02"
          eyebrow="Token Launchpad"
          title="Create. Launch. Graduate."
          subtitle="Structured token creation, dynamic bonding curve progression, discovery, and automated liquidity graduation."
          orientation={orientation}
          opacity={prog(frame, 4, 34, easeOutQuint)}
          translateY={(1 - prog(frame, 4, 34, easeOutQuint)) * 18}
          rightBadge={
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <StatusTag label="CREATOR ECOSYSTEM" tone="ice" />
              <StatusTag label="ILLUSTRATIVE" tone="muted" />
            </div>
          }
        />

        {/* Unfolding Liquid-Glass Launchpad Workspace */}
        <div
          style={{
            flex: 1,
            display: "grid",
            gridTemplateColumns: isPort ? "1fr" : "0.95fr 1.6fr",
            gap: isPort ? 16 : 24,
            opacity: uiIn,
            transform: `perspective(1400px) rotateX(${(1 - uiIn) * 8}deg) translateY(${(1 - uiIn) * 34}px) scale(${0.94 + 0.06 * uiIn})`,
            minHeight: 0,
          }}
        >
          {/* Left: Config Card with Mini 3D Token */}
          <LiquidGlassPanel
            sheenOffset={20}
            tintEmerald={0.07}
            style={{
              padding: isPort ? 20 : 26,
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              gap: isPort ? 12 : 16,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: isPort ? 10 : 14 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                <Img
                  src={staticFile("plates/token_glass.png")}
                  style={{
                    width: isPort ? 56 : 64,
                    height: isPort ? 56 : 64,
                    objectFit: "contain",
                    transform: `rotate(${Math.sin(frame * 0.035) * 6}deg)`,
                  }}
                />
                <div>
                  <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.emerald, letterSpacing: "0.14em" }}>
                    TOKEN CREATION
                  </div>
                  <div style={{ fontFamily: FONTS.display, fontSize: isPort ? 20 : 22, fontWeight: 600, color: COLORS.silver }}>
                    {typed || "—"}
                  </div>
                </div>
              </div>

              {[
                { k: "SYMBOL", v: typed.length > 5 ? "AGS" : "—" },
                { k: "NETWORK", v: "Solana · Robinhood Chain" },
                { k: "CURVE MODEL", v: "Dynamic Bonding Curve" },
                { k: "CREATOR TRACK", v: "Verified Participation" },
              ].map((row) => (
                <div
                  key={row.k}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: isPort ? "11px 14px" : "12px 16px",
                    borderRadius: 8,
                    border: `1px solid ${COLORS.lineSoft}`,
                    background: "rgba(5,10,8,0.68)",
                    fontFamily: FONTS.mono,
                    fontSize: isPort ? 12 : 13,
                  }}
                >
                  <span style={{ color: COLORS.mutedSlate }}>{row.k}</span>
                  <span style={{ color: COLORS.silver }}>{row.v}</span>
                </div>
              ))}
            </div>

            <div
              style={{
                padding: "12px 16px",
                borderRadius: 8,
                border: `1px solid ${graduated ? COLORS.emerald : COLORS.lineSoft}`,
                background: graduated ? "rgba(0,184,121,0.16)" : "rgba(221,231,226,0.05)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontFamily: FONTS.mono,
                fontSize: 12,
                color: graduated ? COLORS.iceMint : COLORS.silver,
              }}
            >
              <span>{graduated ? "GRADUATED TO LIQUIDITY" : "LIFECYCLE ACTIVE"}</span>
              <span style={{ width: 8, height: 8, background: graduated ? COLORS.emerald : COLORS.iceMint, transform: "rotate(45deg)" }} />
            </div>
          </LiquidGlassPanel>

          {/* Right: Live Fluid Bonding Curve */}
          <LiquidGlassPanel
            sheenOffset={75}
            tintEmerald={0.05}
            style={{
              padding: isPort ? 20 : 28,
              display: "flex",
              flexDirection: "column",
              gap: isPort ? 12 : 16,
              minHeight: 0,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <div>
                <div style={{ fontFamily: FONTS.mono, fontSize: 12, letterSpacing: "0.14em", color: COLORS.mutedSlate }}>
                  BONDING CURVE PROGRESSION
                </div>
                <div style={{ fontFamily: FONTS.display, fontSize: isPort ? 44 : 52, fontWeight: 600, color: COLORS.silver }}>
                  {pct}%
                </div>
              </div>
              <StatusTag label={graduated ? "GRADUATED" : "TRADING LIVE"} tone={graduated ? "emerald" : "ice"} dot />
            </div>

            <div style={{ flex: 1, minHeight: isPort ? 220 : 0 }}>
              <svg width="100%" height="100%" viewBox="0 0 800 280" preserveAspectRatio="none">
                <defs>
                  <linearGradient id="v2CurveFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={COLORS.emerald} stopOpacity={0.36} />
                    <stop offset="100%" stopColor={COLORS.emerald} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <line x1="40" y1="57" x2="760" y2="57" stroke={COLORS.iceMint} strokeWidth="1.5" strokeDasharray="8 8" opacity={0.5} />
                <text x="48" y="46" fill={COLORS.iceMint} fontSize="13" fontFamily={FONTS.mono} opacity={0.85}>
                  LIQUIDITY GRADUATION THRESHOLD
                </text>
                {areaD && <path d={areaD} fill="url(#v2CurveFill)" />}
                {pts.length > 1 && (
                  <polyline points={pts.join(" ")} fill="none" stroke={COLORS.emerald} strokeWidth="4" strokeLinecap="round" />
                )}
                <g transform={`translate(${hx} ${hy})`}>
                  <circle r={11 + gradPulse * 20} fill={COLORS.emerald} opacity={0.22} />
                  <rect x="-7" y="-7" width="14" height="14" transform="rotate(45)" fill={COLORS.iceMint} />
                </g>
              </svg>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: isPort ? 8 : 14 }}>
              {STAGES.map((st, idx) => {
                const on = idx <= stageIdx;
                return (
                  <div
                    key={st.num}
                    style={{
                      padding: isPort ? "11px 10px" : "13px 16px",
                      borderRadius: 8,
                      border: `1px solid ${on ? "rgba(0,184,121,0.44)" : COLORS.lineSoft}`,
                      background: on ? "rgba(0,184,121,0.10)" : "rgba(6,11,9,0.5)",
                    }}
                  >
                    <div style={{ fontFamily: FONTS.mono, fontSize: 10, color: on ? COLORS.emerald : COLORS.mutedSlate }}>{st.num}</div>
                    <div style={{ fontFamily: FONTS.display, fontSize: isPort ? 14 : 15, fontWeight: 600, color: COLORS.silver, marginTop: 2 }}>{st.title}</div>
                    {!isPort && <div style={{ fontFamily: FONTS.sans, fontSize: 12, color: COLORS.mutedSlate, marginTop: 2 }}>{st.desc}</div>}
                  </div>
                );
              })}
            </div>
          </LiquidGlassPanel>
        </div>
      </div>

      <GlassTransitionVeil progress={clamp01(frame / 26)} direction="in" />
      <GlassTransitionVeil progress={clamp01((frame - 306) / 24)} direction="out" />
    </AbsoluteFill>
  );
};
