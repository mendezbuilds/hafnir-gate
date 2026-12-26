import React from "react";
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from "remotion";
import { COLORS, FONTS, Orientation } from "../lib/tokens";

export const ArchitecturalBackdrop: React.FC<{
  plate?: "corridor" | "threshold" | "none";
  orientation: Orientation;
  plateOpacity?: number;
  plateZoomFrom?: number;
  plateZoomTo?: number;
  gridOpacity?: number;
  hazeStrength?: number;
  durationFrames?: number;
}> = ({
  plate = "corridor",
  orientation,
  plateOpacity = 0.55,
  plateZoomFrom = 1.02,
  plateZoomTo = 1.1,
  gridOpacity = 0.14,
  hazeStrength = 0.42,
  durationFrames = 360,
}) => {
  const frame = useCurrentFrame();
  const t = Math.min(1, Math.max(0, frame / Math.max(1, durationFrames)));
  const zoom = plateZoomFrom + (plateZoomTo - plateZoomFrom) * t;
  const suffix = orientation === "landscape" ? "16x9" : "9x16";
  const src =
    plate === "corridor"
      ? staticFile(`plates/corridor_hero_${suffix}.png`)
      : plate === "threshold"
      ? staticFile(`plates/threshold_hero_${suffix}.png`)
      : null;

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.obsidianDeep, overflow: "hidden" }}>
      {/* Subtle forest architectural gradient */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(ellipse 75% 60% at 50% 42%, rgba(0, 128, 90, ${0.18 * hazeStrength}) 0%, rgba(7, 17, 13, 0.85) 55%, ${COLORS.obsidianDeep} 100%)`,
        }}
      />

      {/* Blender 5.2 EEVEE 3D Plate */}
      {src && plateOpacity > 0 && (
        <AbsoluteFill style={{ opacity: plateOpacity }}>
          <Img
            src={src}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: `scale(${zoom})`,
              transformOrigin: "50% 48%",
              filter: "contrast(1.06) saturate(0.95)",
            }}
          />
          <AbsoluteFill
            style={{
              background:
                "linear-gradient(180deg, rgba(4,8,7,0.72) 0%, rgba(4,8,7,0.28) 45%, rgba(4,8,7,0.82) 100%)",
            }}
          />
        </AbsoluteFill>
      )}

      {/* Brand blueprint hairline grid */}
      {gridOpacity > 0 && (
        <AbsoluteFill
          style={{
            opacity: gridOpacity,
            backgroundImage:
              "linear-gradient(rgba(185,245,222,0.12) 1px, transparent 1px), linear-gradient(90deg, rgba(185,245,222,0.12) 1px, transparent 1px)",
            backgroundSize: orientation === "landscape" ? "80px 80px" : "72px 72px",
            maskImage:
              "radial-gradient(ellipse 80% 72% at 50% 50%, black 20%, transparent 92%)",
            WebkitMaskImage:
              "radial-gradient(ellipse 80% 72% at 50% 50%, black 20%, transparent 92%)",
          }}
        />
      )}

      {/* Subtle architectural corner vignette */}
      <AbsoluteFill
        style={{
          background:
            "radial-gradient(ellipse 92% 88% at 50% 50%, transparent 48%, rgba(2,5,4,0.82) 100%)",
          pointerEvents: "none",
        }}
      />
    </AbsoluteFill>
  );
};

export const GlassCard: React.FC<{
  children: React.ReactNode;
  style?: React.CSSProperties;
  accentTop?: boolean;
  strong?: boolean;
}> = ({ children, style, accentTop = false, strong = false }) => {
  return (
    <div
      style={{
        position: "relative",
        background: strong ? COLORS.glassBgStrong : COLORS.glassBg,
        border: `1px solid ${COLORS.glassBorder}`,
        borderRadius: 14,
        backdropFilter: "blur(18px)",
        WebkitBackdropFilter: "blur(18px)",
        boxShadow:
          "0 28px 70px rgba(0, 0, 0, 0.58), inset 0 1px 0 rgba(221, 231, 226, 0.08)",
        overflow: "hidden",
        ...style,
      }}
    >
      {accentTop && (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: 2,
            background: `linear-gradient(90deg, transparent 0%, ${COLORS.emerald} 30%, ${COLORS.iceMint} 50%, ${COLORS.emerald} 70%, transparent 100%)`,
          }}
        />
      )}
      {children}
    </div>
  );
};

export const StatusTag: React.FC<{
  label: string;
  tone?: "emerald" | "ice" | "amber" | "muted";
  dot?: boolean;
  style?: React.CSSProperties;
}> = ({ label, tone = "emerald", dot = false, style }) => {
  const map = {
    emerald: {
      fg: COLORS.emerald,
      bg: "rgba(0, 184, 121, 0.12)",
      bd: "rgba(0, 184, 121, 0.34)",
    },
    ice: {
      fg: COLORS.iceMint,
      bg: "rgba(185, 245, 222, 0.09)",
      bd: "rgba(185, 245, 222, 0.28)",
    },
    amber: {
      fg: COLORS.signalAmber,
      bg: "rgba(224, 166, 58, 0.10)",
      bd: "rgba(224, 166, 58, 0.32)",
    },
    muted: {
      fg: COLORS.mutedSlate,
      bg: "rgba(135, 149, 142, 0.10)",
      bd: "rgba(135, 149, 142, 0.24)",
    },
  }[tone];

  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "5px 10px",
        borderRadius: 4,
        border: `1px solid ${map.bd}`,
        background: map.bg,
        color: map.fg,
        fontFamily: FONTS.mono,
        fontSize: 12,
        fontWeight: 500,
        letterSpacing: "0.12em",
        textTransform: "uppercase",
        whiteSpace: "nowrap",
        ...style,
      }}
    >
      {dot && (
        <span
          style={{
            width: 6,
            height: 6,
            borderRadius: "50%",
            background: map.fg,
            display: "inline-block",
          }}
        />
      )}
      {label}
    </span>
  );
};

export const SceneHeader: React.FC<{
  index: string;
  eyebrow: string;
  title: string;
  subtitle?: string;
  orientation: Orientation;
  opacity?: number;
  translateY?: number;
  rightBadge?: React.ReactNode;
}> = ({ index, eyebrow, title, subtitle, orientation, opacity = 1, translateY = 0, rightBadge }) => {
  const isPort = orientation === "portrait";
  return (
    <div
      style={{
        opacity,
        transform: `translateY(${translateY}px)`,
        display: "flex",
        flexDirection: isPort ? "column" : "row",
        alignItems: isPort ? "flex-start" : "flex-end",
        justifyContent: "space-between",
        gap: isPort ? 12 : 24,
        width: "100%",
      }}
    >
      <div>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10 }}>
          <span
            style={{
              fontFamily: FONTS.mono,
              fontSize: isPort ? 16 : 13,
              color: COLORS.emerald,
              letterSpacing: "0.16em",
              fontWeight: 500,
            }}
          >
            {index}
          </span>
          <span
            style={{
              width: 28,
              height: 1.5,
              background: COLORS.emerald,
              display: "inline-block",
            }}
          />
          <span
            style={{
              fontFamily: FONTS.mono,
              fontSize: isPort ? 15 : 13,
              color: COLORS.mutedSlate,
              letterSpacing: "0.16em",
              textTransform: "uppercase",
            }}
          >
            {eyebrow}
          </span>
        </div>
        <div
          style={{
            fontFamily: FONTS.display,
            fontSize: isPort ? 52 : 48,
            fontWeight: 600,
            color: COLORS.silver,
            letterSpacing: "-0.028em",
            lineHeight: 1.04,
          }}
        >
          {title}
        </div>
        {subtitle && (
          <div
            style={{
              fontFamily: FONTS.sans,
              fontSize: isPort ? 22 : 18,
              fontWeight: 300,
              color: COLORS.mutedSlate,
              marginTop: 8,
              maxWidth: isPort ? 860 : 680,
              lineHeight: 1.38,
            }}
          >
            {subtitle}
          </div>
        )}
      </div>
      {rightBadge && <div>{rightBadge}</div>}
    </div>
  );
};
