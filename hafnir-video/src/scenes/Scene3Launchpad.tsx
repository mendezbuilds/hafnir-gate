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
  clamp01,
  easeInOutCubic,
  easeOutCubic,
  easeOutQuint,
  fadeWindow,
  prog,
} from "../lib/tokens";

const STAGES = [
  { num: "01", title: "Creation", desc: "Metadata, supply & chain configured" },
  { num: "02", title: "Bonding Curve", desc: "Transparent price discovery & trading" },
  { num: "03", title: "Liquidity Graduation", desc: "Automated transition to deep liquidity" },
];

export const Scene3Launchpad: React.FC<{ orientation: Orientation }> = ({ orientation }) => {
  const frame = useCurrentFrame(); // 0..360 (20s..32s)
  const isPort = orientation === "portrait";
  const win = fadeWindow(frame, 360, 16, 16);

  const headIn = prog(frame, 4, 34, easeOutQuint);
  const cardsIn = prog(frame, 18, 52, easeOutQuint);

  // Typing animation for launch setup
  const nameText = "AEGIS PROTOCOL";
  const typedLen = Math.floor(prog(frame, 28, 92, easeOutCubic) * nameText.length);
  const displayedName = nameText.slice(0, typedLen);

  // Bonding curve sweep (local 95..272 -> graduation lock at 266 ~ 28.85s global)
  const curveP = prog(frame, 95, 266, easeInOutCubic);
  const pct = Math.round(curveP * 100);
  const graduated = curveP >= 0.995;
  const gradLock = prog(frame, 264, 294, easeOutQuint);

  // Active lifecycle stage
  const stageIdx = curveP < 0.12 ? 0 : curveP < 0.98 ? 1 : 2;

  // Build smooth SVG bonding curve points
  const pts: string[] = [];
  const totalPts = 64;
  for (let i = 0; i <= totalPts; i++) {
    const t = i / totalPts;
    if (t > curveP) break;
    const x = 40 + t * 720;
    const y = 268 - Math.pow(t, 1.55) * 212;
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  const headX = 40 + curveP * 720;
  const headY = 268 - Math.pow(curveP, 1.55) * 212;
  const areaD =
    pts.length > 1
      ? `M 40,268 L ${pts.join(" L ")} L ${headX.toFixed(1)},268 Z`
      : "";

  return (
    <AbsoluteFill style={{ opacity: win }}>
      <ArchitecturalBackdrop
        plate="corridor"
        orientation={orientation}
        plateOpacity={0.28}
        plateZoomFrom={1.06}
        plateZoomTo={1.0}
        gridOpacity={0.2}
        durationFrames={360}
      />

      <div
        style={{
          position: "absolute",
          inset: 0,
          padding: isPort ? "132px 54px 268px 54px" : "60px 84px 56px 84px",
          display: "flex",
          flexDirection: "column",
          gap: isPort ? 24 : 26,
        }}
      >
        <SceneHeader
          index="02"
          eyebrow="The Launchpad"
          title="Structured launches. Transparent lifecycle."
          subtitle="From token configuration and bonding curve discovery through automated liquidity graduation."
          orientation={orientation}
          opacity={headIn}
          translateY={(1 - headIn) * 18}
          rightBadge={
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <StatusTag label="CREATOR ECOSYSTEM" tone="ice" />
              <StatusTag label="ILLUSTRATIVE" tone="muted" />
            </div>
          }
        />

        {/* Two-column desktop / stacked mobile */}
        <div
          style={{
            flex: 1,
            display: "grid",
            gridTemplateColumns: isPort ? "1fr" : "0.95fr 1.6fr",
            gap: isPort ? 18 : 24,
            opacity: cardsIn,
            transform: `translateY(${(1 - cardsIn) * 26}px)`,
            minHeight: 0,
          }}
        >
          {/* Token Setup Card */}
          <GlassCard
            style={{
              padding: isPort ? 22 : 28,
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              gap: isPort ? 14 : 18,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: isPort ? 14 : 18 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontFamily: FONTS.mono, fontSize: 12, letterSpacing: "0.14em", color: COLORS.emerald }}>
                  LAUNCH CONFIGURATION
                </span>
                <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate }}>
                  STEP 01/03
                </span>
              </div>

              {[
                { label: "TOKEN NAME", value: displayedName || "—", highlight: true },
                { label: "SYMBOL", value: typedLen > 5 ? "AGS" : "—" },
                { label: "NETWORK", value: "Solana · Robinhood Chain" },
                { label: "CURVE MODEL", value: "Dynamic Bonding Curve" },
              ].map((f) => (
                <div key={f.label} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <span style={{ fontFamily: FONTS.mono, fontSize: 11, letterSpacing: "0.12em", color: COLORS.mutedSlate }}>
                    {f.label}
                  </span>
                  <div
                    style={{
                      padding: isPort ? "12px 14px" : "13px 16px",
                      borderRadius: 6,
                      border: `1px solid ${f.highlight && typedLen > 0 ? "rgba(0,184,121,0.4)" : COLORS.line}`,
                      background: COLORS.obsidian,
                      fontFamily: f.highlight ? FONTS.display : FONTS.mono,
                      fontSize: isPort ? 18 : 16,
                      fontWeight: f.highlight ? 600 : 400,
                      color: COLORS.silver,
                    }}
                  >
                    {f.value}
                    {f.highlight && typedLen < nameText.length && frame % 16 < 8 && (
                      <span style={{ color: COLORS.emerald }}>|</span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "13px 16px",
                borderRadius: 6,
                background: graduated ? "rgba(0,184,121,0.16)" : "rgba(221,231,226,0.06)",
                border: `1px solid ${graduated ? COLORS.emerald : COLORS.lineSoft}`,
              }}
            >
              <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: graduated ? COLORS.emerald : COLORS.silver }}>
                {graduated ? "LIQUIDITY GRADUATED" : "LAUNCH LIFECYCLE ACTIVE"}
              </span>
              <div
                style={{
                  width: 9,
                  height: 9,
                  background: graduated ? COLORS.emerald : COLORS.iceMint,
                  transform: "rotate(45deg)",
                }}
              />
            </div>
          </GlassCard>

          {/* Bonding Curve Visualization */}
          <GlassCard
            accentTop
            strong
            style={{
              padding: isPort ? 22 : 28,
              display: "flex",
              flexDirection: "column",
              gap: isPort ? 14 : 18,
              minHeight: 0,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <div>
                <div style={{ fontFamily: FONTS.mono, fontSize: 12, letterSpacing: "0.14em", color: COLORS.mutedSlate }}>
                  BONDING CURVE PROGRESSION
                </div>
                <div style={{ fontFamily: FONTS.display, fontSize: isPort ? 44 : 52, fontWeight: 600, color: COLORS.silver, marginTop: 4 }}>
                  {pct}%
                </div>
              </div>
              <StatusTag
                label={graduated ? "GRADUATED" : curveP > 0.1 ? "TRADING LIVE" : "INITIALIZING"}
                tone={graduated ? "emerald" : "ice"}
                dot
              />
            </div>

            {/* Curve SVG */}
            <div style={{ flex: 1, minHeight: isPort ? 240 : 0, position: "relative" }}>
              <svg width="100%" height="100%" viewBox="0 0 800 300" preserveAspectRatio="none">
                <defs>
                  <linearGradient id="curveFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={COLORS.emerald} stopOpacity={0.34} />
                    <stop offset="100%" stopColor={COLORS.emerald} stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                {/* Gridlines */}
                {[56, 126, 196, 268].map((gy) => (
                  <line key={gy} x1="40" y1={gy} x2="760" y2={gy} stroke="rgba(221,231,226,0.08)" strokeWidth="1" />
                ))}
                {/* Graduation threshold line */}
                <line x1="40" y1="56" x2="760" y2="56" stroke={COLORS.iceMint} strokeWidth="1.5" strokeDasharray="8 8" opacity={0.5} />
                <text x="48" y="46" fill={COLORS.iceMint} fontSize="13" fontFamily={FONTS.mono} opacity={0.8}>
                  GRADUATION THRESHOLD
                </text>

                {/* Faint planned track */}
                <path
                  d={`M 40,268 ${Array.from({ length: 40 }, (_, i) => {
                    const t = (i + 1) / 40;
                    return `L ${(40 + t * 720).toFixed(1)},${(268 - Math.pow(t, 1.55) * 212).toFixed(1)}`;
                  }).join(" ")}`}
                  fill="none"
                  stroke="rgba(221,231,226,0.12)"
                  strokeWidth="2"
                  strokeDasharray="6 6"
                />

                {/* Animated fill & stroke */}
                {areaD && <path d={areaD} fill="url(#curveFill)" />}
                {pts.length > 1 && (
                  <polyline
                    points={pts.join(" ")}
                    fill="none"
                    stroke={COLORS.emerald}
                    strokeWidth="4"
                    strokeLinecap="round"
                  />
                )}

                {/* Leading diamond node */}
                <g transform={`translate(${headX} ${headY})`}>
                  <circle r={12 + gradLock * 14} fill={COLORS.emerald} opacity={0.18 * (1 - gradLock * 0.4)} />
                  <rect x="-7" y="-7" width="14" height="14" transform="rotate(45)" fill={COLORS.iceMint} />
                </g>
              </svg>
            </div>

            {/* Linear Progress Bar */}
            <div style={{ width: "100%", height: 6, background: COLORS.line, borderRadius: 3, overflow: "hidden" }}>
              <div
                style={{
                  width: `${clamp01(curveP) * 100}%`,
                  height: "100%",
                  background: `linear-gradient(90deg, ${COLORS.emeraldDim}, ${COLORS.emerald}, ${COLORS.iceMint})`,
                }}
              />
            </div>

            {/* Stage pills */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(3, 1fr)",
                gap: isPort ? 10 : 14,
              }}
            >
              {STAGES.map((st, idx) => {
                const done = idx < stageIdx || (idx === 2 && graduated);
                const active = idx === stageIdx;
                return (
                  <div
                    key={st.num}
                    style={{
                      padding: isPort ? "12px 12px" : "14px 16px",
                      borderRadius: 8,
                      border: `1px solid ${active || done ? "rgba(0,184,121,0.42)" : COLORS.lineSoft}`,
                      background: done
                        ? "rgba(0,184,121,0.12)"
                        : active
                        ? "rgba(185,245,222,0.06)"
                        : "rgba(8,13,12,0.5)",
                    }}
                  >
                    <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: active || done ? COLORS.emerald : COLORS.mutedSlate }}>
                      {st.num}
                    </div>
                    <div style={{ fontFamily: FONTS.display, fontSize: isPort ? 15 : 16, fontWeight: 600, color: COLORS.silver, marginTop: 4 }}>
                      {st.title}
                    </div>
                    {!isPort && (
                      <div style={{ fontFamily: FONTS.sans, fontSize: 12, color: COLORS.mutedSlate, marginTop: 4 }}>
                        {st.desc}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </GlassCard>
        </div>
      </div>
    </AbsoluteFill>
  );
};
