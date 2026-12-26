import React from "react";
import { AbsoluteFill } from "remotion";
import { COLORS } from "../lib/tokens";

/**
 * Restrained luxury cinema atmosphere layer (fast pure CSS/SVG, zero heavy blur!).
 * - Subtle drifting obsidian/emerald depth motes
 * - Gentle anamorphic emerald horizon flare
 * - Clean anti-banding radial vignette
 */
export const AtmosphereV7: React.FC<{ frame: number; intensity?: number }> = ({ frame, intensity = 1 }) => {
  const flareX = 50 + Math.sin(frame * 0.008) * 18;
  return (
    <AbsoluteFill style={{ pointerEvents: "none", overflow: "hidden" }}>
      {/* Soft anamorphic emerald light streak */}
      <div
        style={{
          position: "absolute",
          left: `${flareX}%`,
          top: "18%",
          width: 980,
          height: 180,
          marginLeft: -490,
          background: "radial-gradient(ellipse 50% 50% at 50% 50%, rgba(0,184,121,0.085) 0%, transparent 72%)",
          opacity: intensity,
        }}
      />

      {/* Subtle floating depth dust motes (deterministic parallax) */}
      <svg width={1920} height={1080} style={{ position: "absolute", inset: 0, opacity: 0.42 * intensity }}>
        {Array.from({ length: 28 }, (_, i) => {
          const baseX = (i * 173) % 1920;
          const baseY = (i * 257) % 1080;
          const sp = 0.25 + (i % 5) * 0.09;
          const x = (baseX + frame * sp * 0.45) % 1920;
          const y = (baseY - frame * sp * 0.35 + 1080) % 1080;
          const r = 1.2 + (i % 3) * 0.7;
          const op = 0.22 + 0.36 * (0.5 + 0.5 * Math.sin(frame * 0.04 + i));
          return (
            <circle
              key={i}
              cx={x}
              cy={y}
              r={r}
              fill={i % 3 === 0 ? COLORS.emerald : COLORS.iceMint}
              opacity={op}
            />
          );
        })}
      </svg>

      {/* Subtle anti-banding obsidian cinema vignette */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: "radial-gradient(ellipse 84% 78% at 50% 50%, transparent 56%, rgba(2,5,4,0.58) 100%)",
        }}
      />
    </AbsoluteFill>
  );
};

/** Smooth pulsing live radar dot for real-time status accents */
export const LivePulseDot: React.FC<{ frame: number; color?: string; size?: number }> = ({
  frame,
  color = COLORS.emerald,
  size = 8,
}) => {
  const p = (frame % 75) / 75;
  return (
    <span style={{ position: "relative", display: "inline-flex", width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <span
        style={{
          position: "absolute",
          width: size,
          height: size,
          borderRadius: "50%",
          border: `1.5px solid ${color}`,
          transform: `scale(${1 + p * 2.1})`,
          opacity: (1 - p) * 0.75,
        }}
      />
      <span style={{ width: size, height: size, borderRadius: "50%", background: color }} />
    </span>
  );
};
