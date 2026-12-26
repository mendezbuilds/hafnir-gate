import React from "react";
import { COLORS } from "../lib/tokens";

interface GateProps {
  size?: number;
  pillarOffset?: number; // px offset outward for snap-in animation
  beamScale?: number;
  beamOpacity?: number;
  pillarOpacity?: number;
  emeraldGlow?: number; // 0..1 restrained core aura
  color?: string;
  beamColor?: string;
}

/**
 * Exact HAFNIR Brand Kit V2 Gate symbol vector geometry.
 * Left/Right pillars: 5m x 21m, 45° chamfer; Beam: 6m x 3m at 45°.
 */
export const HafnirGateSymbol: React.FC<GateProps> = ({
  size = 120,
  pillarOffset = 0,
  beamScale = 1,
  beamOpacity = 1,
  pillarOpacity = 1,
  emeraldGlow = 0,
  color = COLORS.silver,
  beamColor = COLORS.emerald,
}) => {
  const height = size * (84 / 80);
  return (
    <svg
      width={size}
      height={height}
      viewBox="0 0 80 84"
      fill="none"
      style={{ overflow: "visible", display: "block" }}
    >
      {emeraldGlow > 0.01 && (
        <defs>
          <radialGradient id="hafnirBeamAura" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={COLORS.emerald} stopOpacity={0.55 * emeraldGlow} />
            <stop offset="55%" stopColor={COLORS.emerald} stopOpacity={0.14 * emeraldGlow} />
            <stop offset="100%" stopColor={COLORS.emerald} stopOpacity={0} />
          </radialGradient>
        </defs>
      )}
      {emeraldGlow > 0.01 && (
        <ellipse cx="40" cy="42" rx="34" ry="26" fill="url(#hafnirBeamAura)" />
      )}
      <g transform="translate(-10 -8)">
        <path
          d="M10 20 L22 8 H30 V92 H10 Z"
          fill={color}
          opacity={pillarOpacity}
          transform={`translate(${-pillarOffset} 0)`}
        />
        <path
          d="M90 80 L78 92 H70 V8 H90 Z"
          fill={color}
          opacity={pillarOpacity}
          transform={`translate(${pillarOffset} 0)`}
        />
        <g
          opacity={beamOpacity}
          transform={`translate(50 50) scale(${beamScale}) translate(-50 -50)`}
        >
          <path d="M38 56 L50 44 H62 L50 56 Z" fill={beamColor} />
        </g>
      </g>
    </svg>
  );
};

export const HafnirWordmark: React.FC<{ width?: number; color?: string; opacity?: number }> = ({
  width = 280,
  color = COLORS.silver,
  opacity = 1,
}) => {
  const height = width * (33.6 / 203.7);
  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 203.7 33.6"
      fill="none"
      style={{ display: "block", opacity }}
    >
      <g transform="scale(0.048)">
        <path
          d="M69.0 700.0V0.0H190.0V294.0H466.0V0.0H587.0V700.0H466.0V404.0H190.0V700.0Z M1037.0 0.0 851.0 700.0H975.0L1133.0 77.0H1147.0L1306.0 700.0H1430.0L1243.0 0.0Z M1693.0 700.0V0.0H2129.0V109.0H1814.0V294.0H2104.0V404.0H1814.0V700.0Z M2403.0 700.0V0.0H2633.0L2798.0 619.0H2814.0V0.0H2933.0V700.0H2704.0L2539.0 81.0H2522.0V700.0Z M3246.0 700.0V0.0H3367.0V700.0Z M3680.0 700.0V0.0H3979.0Q4045.0 0.0 4094.0 23.0Q4143.0 46.0 4170.5 87.5Q4198.0 129.0 4198.0 187.0V198.0Q4198.0 263.0 4167.0 302.0Q4136.0 341.0 4092.0 359.0V375.0Q4131.0 377.0 4153.5 402.0Q4176.0 427.0 4176.0 469.0V700.0H4056.0V486.0Q4056.0 461.0 4042.5 445.5Q4029.0 430.0 3999.0 430.0H3801.0V700.0ZM3801.0 321.0H3967.0Q4019.0 321.0 4048.5 293.5Q4078.0 266.0 4078.0 220.0V211.0Q4078.0 164.0 4049.0 136.5Q4020.0 109.0 3967.0 109.0H3801.0Z"
          fill={color}
        />
      </g>
    </svg>
  );
};

export const HafnirLockupHorizontal: React.FC<{
  scale?: number;
  opacity?: number;
}> = ({ scale = 1, opacity = 1 }) => {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 22 * scale,
        opacity,
      }}
    >
      <HafnirGateSymbol size={54 * scale} />
      <HafnirWordmark width={212 * scale} />
    </div>
  );
};
