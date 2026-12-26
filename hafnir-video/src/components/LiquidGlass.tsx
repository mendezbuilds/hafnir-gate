import React from "react";
import { useCurrentFrame } from "remotion";
import { COLORS, clamp01 } from "../lib/tokens";

interface LiquidGlassPanelProps {
  children: React.ReactNode;
  style?: React.CSSProperties;
  accentEdge?: boolean;
  sheenPeriod?: number;
  sheenOffset?: number;
  tintEmerald?: number; // 0..1
  elevation?: "mid" | "high";
}

/**
 * Premium translucent liquid-glass panel with:
 * - Layered optical specular rim highlights
 * - Traveling diagonal emerald/ice refraction light sheen
 * - Realistic multi-stage shadow depth
 */
export const LiquidGlassPanel: React.FC<LiquidGlassPanelProps> = ({
  children,
  style,
  accentEdge = true,
  sheenPeriod = 150,
  sheenOffset = 0,
  tintEmerald = 0.04,
  elevation = "high",
}) => {
  const frame = useCurrentFrame();
  const phase = ((frame + sheenOffset) % sheenPeriod) / sheenPeriod;
  const sheenX = -65 + phase * 230;

  return (
    <div
      style={{
        position: "relative",
        borderRadius: 16,
        background: `linear-gradient(155deg, rgba(22, 36, 31, 0.72) 0%, rgba(8, 15, 13, 0.80) 48%, rgba(4, 12, 9, 0.86) 100%)`,
        border: "1px solid rgba(221, 231, 226, 0.16)",
        backdropFilter: "blur(22px) saturate(135%)",
        WebkitBackdropFilter: "blur(22px) saturate(135%)",
        boxShadow:
          elevation === "high"
            ? "0 36px 90px rgba(0,0,0,0.66), 0 8px 24px rgba(0,0,0,0.45), inset 0 1px 0 rgba(235,248,242,0.22), inset 1px 0 0 rgba(185,245,222,0.10), inset 0 -1px 0 rgba(0,184,121,0.14)"
            : "0 20px 52px rgba(0,0,0,0.52), inset 0 1px 0 rgba(235,248,242,0.16), inset 0 -1px 0 rgba(0,184,121,0.10)",
        overflow: "hidden",
        ...style,
      }}
    >
      {/* Subtle internal emerald tint wash */}
      {tintEmerald > 0 && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: `radial-gradient(ellipse 85% 65% at 20% 0%, rgba(0,184,121,${tintEmerald}) 0%, transparent 62%)`,
            pointerEvents: "none",
          }}
        />
      )}

      {/* Traveling diagonal glass refraction sheen */}
      <div
        style={{
          position: "absolute",
          top: "-40%",
          bottom: "-40%",
          left: `${sheenX}%`,
          width: "26%",
          transform: "rotate(22deg)",
          background:
            "linear-gradient(90deg, rgba(185,245,222,0) 0%, rgba(185,245,222,0.065) 45%, rgba(255,255,255,0.09) 50%, rgba(0,184,121,0.045) 56%, rgba(0,184,121,0) 100%)",
          pointerEvents: "none",
        }}
      />

      {/* Emerald top traveling specular accent edge */}
      {accentEdge && (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: 2,
            background: `linear-gradient(90deg, transparent 0%, rgba(0,184,121,0.45) ${clamp01(phase) * 100 - 14}%, ${COLORS.iceMint} ${clamp01(phase) * 100}%, rgba(0,184,121,0.45) ${clamp01(phase) * 100 + 14}%, transparent 100%)`,
            opacity: 0.9,
            pointerEvents: "none",
          }}
        />
      )}

      {children}
    </div>
  );
};

/**
 * Connected sliding liquid-glass wipe for seamless scene transitions.
 */
export const GlassTransitionVeil: React.FC<{ progress: number; direction?: "in" | "out" }> = ({
  progress,
  direction = "in",
}) => {
  const p = clamp01(progress);
  if (p <= 0.005 || p >= 0.995) return null;
  const opacity = direction === "in" ? Math.sin(p * Math.PI) * 0.42 : Math.sin(p * Math.PI) * 0.45;
  const xShift = direction === "in" ? (p - 0.5) * 140 : (0.5 - p) * 140;
  return (
    <div
      style={{
        position: "absolute",
        inset: -80,
        pointerEvents: "none",
        opacity,
        transform: `translateX(${xShift}%) skewX(-16deg)`,
        background:
          "linear-gradient(90deg, transparent 0%, rgba(0,184,121,0.22) 38%, rgba(185,245,222,0.34) 50%, rgba(0,184,121,0.18) 62%, transparent 100%)",
        filter: "blur(18px)",
      }}
    />
  );
};
