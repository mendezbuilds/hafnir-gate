import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { ArchitecturalBackdrop, StatusTag } from "../components/Backdrop";
import { HafnirGateSymbol } from "../components/BrandMark";
import { GlassTransitionVeil, LiquidGlassPanel } from "../components/LiquidGlass";
import {
  COLORS,
  FONTS,
  Orientation,
  clamp01,
  easeOutCubic,
  easeOutQuint,
  fadeWindow,
  prog,
} from "../lib/tokens";

const ALL_PILLARS = [
  { id: "trading", label: "Trading", lx: 15, ly: 28, px: 24, py: 28 },
  { id: "trenches", label: "Trenches", lx: 12, ly: 48, px: 76, py: 28 },
  { id: "launchpad", label: "Launchpad", lx: 16, ly: 68, px: 24, py: 40 },
  { id: "arena", label: "Arena", lx: 36, ly: 20, px: 76, py: 40 },
  { id: "campaigns", label: "Campaigns", lx: 64, ly: 20, px: 24, py: 59 },
  { id: "identity", label: "Identity", lx: 85, ly: 28, px: 76, py: 59 },
  { id: "progression", label: "Progression", lx: 88, ly: 48, px: 24, py: 68 },
  { id: "rewards", label: "Trader Rewards", lx: 84, ly: 68, px: 76, py: 68 },
  { id: "referrals", label: "Referrals", lx: 36, ly: 80, px: 24, py: 77 },
  { id: "multichain", label: "Multi-Chain", lx: 64, ly: 80, px: 76, py: 77 },
];

export const Scene8EcosystemV2: React.FC<{ orientation: Orientation; durationFrames?: number }> = ({ orientation, durationFrames = 150 }) => {
  const frame = useCurrentFrame(); // 0..durationFrames
  const isPort = orientation === "portrait";
  const win = fadeWindow(frame, durationFrames, 14, 14);
  const w = isPort ? 1080 : 1920;
  const h = isPort ? 1920 : 1080;
  const cx = w * 0.5;
  const cy = isPort ? h * 0.51 : h * 0.50;
  const pullback = 1.08 - prog(frame, 0, Math.max(80, durationFrames - 16), easeOutCubic) * 0.1;

  return (
    <AbsoluteFill style={{ opacity: win }}>
      <ArchitecturalBackdrop
        plate="corridor"
        orientation={orientation}
        plateOpacity={0.46}
        plateZoomFrom={1.12}
        plateZoomTo={1.0}
        gridOpacity={0.22}
        hazeStrength={0.65}
        durationFrames={durationFrames}
      />

      <AbsoluteFill style={{ transform: `scale(${pullback})` }}>
        <div style={{ position: "absolute", top: isPort ? 128 : 50, left: 0, right: 0, textAlign: "center" }}>
          <div style={{ fontFamily: FONTS.mono, fontSize: 13, letterSpacing: "0.22em", color: COLORS.emerald, marginBottom: 6 }}>
            ONE CONNECTED ECOSYSTEM
          </div>
          <div style={{ fontFamily: FONTS.display, fontSize: isPort ? 44 : 46, fontWeight: 600, color: COLORS.silver }}>
            Every pillar. One architecture.
          </div>
        </div>

        <svg width={w} height={h} style={{ position: "absolute", inset: 0 }}>
          {ALL_PILLARS.map((p, i) => {
            const nx = ((isPort ? p.px : p.lx) / 100) * w;
            const ny = ((isPort ? p.py : p.ly) / 100) * h;
            const draw = prog(frame, 6 + i * 5, 36 + i * 5, easeOutCubic);
            const pulse = ((frame * 0.04 + i * 0.1) % 1);
            return (
              <g key={p.id}>
                <line
                  x1={cx}
                  y1={cy}
                  x2={cx + (nx - cx) * draw}
                  y2={cy + (ny - cy) * draw}
                  stroke="rgba(0,184,121,0.52)"
                  strokeWidth="1.6"
                />
                {draw > 0.85 && (
                  <circle cx={nx + (cx - nx) * pulse} cy={ny + (cy - ny) * pulse} r="4" fill={COLORS.iceMint} />
                )}
              </g>
            );
          })}
        </svg>

        <LiquidGlassPanel
          tintEmerald={0.18}
          style={{
            position: "absolute",
            left: cx - (isPort ? 86 : 96),
            top: cy - (isPort ? 86 : 96),
            width: isPort ? 172 : 192,
            height: isPort ? 172 : 192,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 10,
          }}
        >
          <HafnirGateSymbol size={isPort ? 52 : 62} emeraldGlow={0.5} />
          <span style={{ fontFamily: FONTS.mono, fontSize: 12, letterSpacing: "0.2em", color: COLORS.iceMint }}>HAFNIR</span>
        </LiquidGlassPanel>

        {ALL_PILLARS.map((p, i) => {
          const nx = ((isPort ? p.px : p.lx) / 100) * w;
          const ny = ((isPort ? p.py : p.ly) / 100) * h;
          const ap = prog(frame, 10 + i * 5, 38 + i * 5, easeOutQuint);
          const nw = isPort ? 220 : 192;
          return (
            <LiquidGlassPanel
              key={p.id}
              accentEdge={false}
              elevation="mid"
              style={{
                position: "absolute",
                left: nx - nw / 2,
                top: ny - 28,
                width: nw,
                padding: "13px 12px",
                textAlign: "center",
                opacity: clamp01(ap),
                transform: `scale(${0.86 + 0.14 * ap})`,
              }}
            >
              <div style={{ fontFamily: FONTS.display, fontSize: isPort ? 17 : 17, fontWeight: 600, color: COLORS.silver }}>
                {p.label}
              </div>
            </LiquidGlassPanel>
          );
        })}

        <div style={{ position: "absolute", bottom: isPort ? 168 : 32, left: 0, right: 0, display: "flex", justifyContent: "center", gap: 12, flexWrap: "wrap", padding: "0 40px" }}>
          <StatusTag label="SOLANA" tone="emerald" dot />
          <StatusTag label="ROBINHOOD CHAIN" tone="ice" dot />
          <StatusTag label="HAFNIR CHAIN · COMING SOON" tone="amber" />
        </div>
      </AbsoluteFill>

      <GlassTransitionVeil progress={clamp01(frame / 20)} direction="in" />
    </AbsoluteFill>
  );
};
