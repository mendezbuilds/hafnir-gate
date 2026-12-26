import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { ArchitecturalBackdrop, StatusTag } from "../components/Backdrop";
import { HafnirGateSymbol } from "../components/BrandMark";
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

interface EcoNode {
  id: string;
  label: string;
  sub: string;
  lx: number; // % in 16:9 canvas
  ly: number;
  px: number; // % in 9:16 canvas
  py: number;
  soon?: boolean;
  delay: number;
}

const NODES: EcoNode[] = [
  { id: "spots", label: "Spots", sub: "Spot Markets", lx: 18, ly: 32, px: 24, py: 32, delay: 24 },
  { id: "trenches", label: "Trenches", sub: "Discovery", lx: 16, ly: 52, px: 76, py: 32, delay: 40 },
  { id: "launchpad", label: "Launchpad", sub: "Token Lifecycle", lx: 22, ly: 72, px: 24, py: 44, delay: 56 },
  { id: "arena", label: "Arena", sub: "Missions & Ranks", lx: 50, ly: 24, px: 76, py: 44, delay: 72 },
  { id: "campaigns", label: "Campaigns", sub: "Seasonal", lx: 82, ly: 32, px: 24, py: 66, delay: 88, soon: true },
  { id: "identity", label: "Identity", sub: "XP & Badges", lx: 84, ly: 52, px: 76, py: 66, delay: 104 },
  { id: "rewards", label: "Rewards", sub: "USDC Pools", lx: 78, ly: 72, px: 24, py: 78, delay: 120 },
  { id: "referrals", label: "Referrals", sub: "Attribution", lx: 50, ly: 80, px: 76, py: 78, delay: 136 },
];

export const Scene7Ecosystem: React.FC<{ orientation: Orientation }> = ({ orientation }) => {
  const frame = useCurrentFrame(); // 0..330 (72s..83s)
  const isPort = orientation === "portrait";
  const win = fadeWindow(frame, 330, 16, 18);

  const w = isPort ? 1080 : 1920;
  const h = isPort ? 1920 : 1080;
  const cx = w * 0.5;
  const cy = isPort ? h * 0.55 : h * 0.52;

  const headIn = prog(frame, 4, 34, easeOutQuint);
  const pulse = (frame * 0.022) % 1;

  return (
    <AbsoluteFill style={{ opacity: win }}>
      <ArchitecturalBackdrop
        plate="corridor"
        orientation={orientation}
        plateOpacity={0.48}
        plateZoomFrom={1.08}
        plateZoomTo={1.0}
        gridOpacity={0.2}
        hazeStrength={0.62}
        durationFrames={330}
      />

      {/* Top Title */}
      <div
        style={{
          position: "absolute",
          top: isPort ? 132 : 58,
          left: 0,
          right: 0,
          textAlign: "center",
          opacity: headIn,
          transform: `translateY(${(1 - headIn) * 18}px)`,
          padding: "0 48px",
        }}
      >
        <div
          style={{
            fontFamily: FONTS.mono,
            fontSize: isPort ? 15 : 13,
            letterSpacing: "0.22em",
            color: COLORS.emerald,
            marginBottom: 10,
          }}
        >
          06 · ONE CONNECTED ECOSYSTEM
        </div>
        <div
          style={{
            fontFamily: FONTS.display,
            fontSize: isPort ? 50 : 52,
            fontWeight: 600,
            color: COLORS.silver,
            letterSpacing: "-0.028em",
            lineHeight: 1.06,
          }}
        >
          Built as one architecture.
        </div>
      </div>

      {/* SVG Connection Lines & Traveling Pulses */}
      <svg width={w} height={h} style={{ position: "absolute", inset: 0 }}>
        {/* Architectural concentric rings */}
        <circle
          cx={cx}
          cy={cy}
          r={isPort ? 190 : 250}
          fill="none"
          stroke="rgba(185,245,222,0.09)"
          strokeWidth="1"
          strokeDasharray="6 10"
        />
        <circle
          cx={cx}
          cy={cy}
          r={isPort ? 340 : 410}
          fill="none"
          stroke="rgba(0,184,121,0.07)"
          strokeWidth="1"
        />

        {NODES.map((n, i) => {
          const nx = ((isPort ? n.px : n.lx) / 100) * w;
          const ny = ((isPort ? n.py : n.ly) / 100) * h;
          const p = prog(frame, n.delay, n.delay + 38, easeOutCubic);
          const x2 = cx + (nx - cx) * p;
          const y2 = cy + (ny - cy) * p;
          const tPulse = (pulse + i * 0.13) % 1;
          const px = nx + (cx - nx) * tPulse;
          const py = ny + (cy - ny) * tPulse;
          return (
            <g key={n.id}>
              <line
                x1={cx}
                y1={cy}
                x2={x2}
                y2={y2}
                stroke={n.soon ? "rgba(224,166,58,0.45)" : "rgba(0,184,121,0.48)"}
                strokeWidth="1.5"
                strokeDasharray={n.soon ? "6 6" : undefined}
              />
              {p > 0.92 && (
                <circle
                  cx={px}
                  cy={py}
                  r="4"
                  fill={n.soon ? COLORS.signalAmber : COLORS.iceMint}
                  opacity={Math.sin(tPulse * Math.PI)}
                />
              )}
            </g>
          );
        })}
      </svg>

      {/* Center Core Gate */}
      <div
        style={{
          position: "absolute",
          left: cx - (isPort ? 88 : 96),
          top: cy - (isPort ? 88 : 96),
          width: isPort ? 176 : 192,
          height: isPort ? 176 : 192,
          borderRadius: 20,
          background: "rgba(9, 17, 14, 0.92)",
          border: `1.5px solid rgba(0,184,121,0.55)`,
          boxShadow: "0 0 60px rgba(0,184,121,0.22), 0 24px 60px rgba(0,0,0,0.65)",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 12,
        }}
      >
        <HafnirGateSymbol size={isPort ? 56 : 64} emeraldGlow={0.4} />
        <span style={{ fontFamily: FONTS.mono, fontSize: 12, letterSpacing: "0.2em", color: COLORS.iceMint }}>
          HAFNIR
        </span>
      </div>

      {/* Satellite Ecosystem Pillar Nodes */}
      {NODES.map((n) => {
        const nx = ((isPort ? n.px : n.lx) / 100) * w;
        const ny = ((isPort ? n.py : n.ly) / 100) * h;
        const p = prog(frame, n.delay + 12, n.delay + 44, easeOutQuint);
        const nw = isPort ? 228 : 210;
        return (
          <div
            key={n.id}
            style={{
              position: "absolute",
              left: nx - nw / 2,
              top: ny - 40,
              width: nw,
              padding: isPort ? "12px 14px" : "14px 18px",
              borderRadius: 10,
              background: "rgba(10, 17, 15, 0.88)",
              border: `1px ${n.soon ? "dashed" : "solid"} ${n.soon ? "rgba(224,166,58,0.45)" : "rgba(221,231,226,0.16)"}`,
              opacity: clamp01(p),
              transform: `scale(${0.86 + 0.14 * p})`,
              textAlign: "center",
              boxShadow: "0 18px 40px rgba(0,0,0,0.5)",
            }}
          >
            <div style={{ fontFamily: FONTS.display, fontSize: isPort ? 18 : 19, fontWeight: 600, color: COLORS.silver }}>
              {n.label}
            </div>
            <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: n.soon ? COLORS.signalAmber : COLORS.emerald, letterSpacing: "0.1em", marginTop: 2 }}>
              {n.soon ? "COMING SOON" : n.sub.toUpperCase()}
            </div>
          </div>
        );
      })}

      {/* Bottom Foundation Rails: Solana, Robinhood Chain, HAFNIR Chain (Roadmap) */}
      <div
        style={{
          position: "absolute",
          bottom: isPort ? 250 : 42,
          left: 0,
          right: 0,
          display: "flex",
          justifyContent: "center",
          gap: isPort ? 10 : 16,
          flexWrap: "wrap",
          padding: "0 40px",
          opacity: prog(frame, 140, 185, easeOutCubic),
        }}
      >
        <StatusTag label="SOLANA" tone="emerald" dot />
        <StatusTag label="ROBINHOOD CHAIN" tone="ice" dot />
        <StatusTag label="HAFNIR CHAIN · COMING SOON" tone="amber" />
      </div>
    </AbsoluteFill>
  );
};
