import React, { useMemo } from "react";
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from "remotion";
import { HafnirGateSymbol, HafnirWordmark } from "../components/BrandMark";
import {
  COLORS,
  FONTS,
  Orientation,
  clamp01,
  easeInOutCubic,
  easeOutCubic,
  easeOutQuint,
  prog,
} from "../lib/tokens";

interface ParticleSeed {
  angle: number;
  radius: number;
  zDepth: number;
  speed: number;
  size: number;
  targetX: number;
  targetY: number;
  isIce: boolean;
  delay: number;
}

// Deterministic pseudo-random helper
function hash(i: number, salt: number): number {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

// Sample target points strictly inside the exact V2 HAFNIR Gate geometry
function sampleGateTarget(i: number, gateSize: number): { x: number; y: number; beam: boolean } {
  const scale = gateSize / 80;
  const bucket = i % 10;
  const u = hash(i, 1);
  const v = hash(i, 2);

  if (bucket < 4) {
    // Left pillar: x in [0, 20], y in [0, 84] (chamfer top-left)
    const x = u * 20;
    const minY = x < 12 ? 12 - x : 0;
    const y = minY + v * (84 - minY);
    return { x: (x - 40) * scale, y: (y - 42) * scale, beam: false };
  }
  if (bucket < 8) {
    // Right pillar: x in [60, 80], y in [0, 84] (chamfer bottom-right)
    const x = 60 + u * 20;
    const maxY = x > 68 ? 84 - (x - 68) : 84;
    const y = v * maxY;
    return { x: (x - 40) * scale, y: (y - 42) * scale, beam: false };
  }
  // Center floating 45° emerald beam
  const t = u;
  const s = v;
  const x = 28 + t * 12 + s * 12;
  const y = 48 - t * 12;
  return { x: (x - 40) * scale, y: (y - 42) * scale, beam: true };
}

export const Scene1Arrival: React.FC<{ orientation: Orientation }> = ({ orientation }) => {
  const frame = useCurrentFrame();
  const isPort = orientation === "portrait";
  const w = isPort ? 1080 : 1920;
  const h = isPort ? 1920 : 1080;
  const cx = w / 2;
  const cy = isPort ? h * 0.44 : h * 0.44;
  const gateSize = isPort ? 210 : 184;

  const particles = useMemo<ParticleSeed[]>(() => {
    const count = 170;
    return Array.from({ length: count }, (_, i) => {
      const target = sampleGateTarget(i, gateSize);
      return {
        angle: hash(i, 3) * Math.PI * 2,
        radius: (isPort ? 240 : 320) + hash(i, 4) * (isPort ? 340 : 520),
        zDepth: 0.4 + hash(i, 5) * 0.85,
        speed: 0.6 + hash(i, 6) * 0.8,
        size: target.beam ? 2.4 + hash(i, 7) * 2.2 : 1.8 + hash(i, 7) * 2.1,
        targetX: target.x,
        targetY: target.y,
        isIce: !target.beam && hash(i, 8) > 0.62,
        delay: hash(i, 9) * 26,
      };
    });
  }, [gateSize, isPort]);

  // Phase timings (0..240 = 0..8s)
  const bgPlateOpacity = prog(frame, 130, 220, easeOutCubic) * 0.42;
  const solidGateIn = prog(frame, 136, 168, easeOutQuint);
  const particleOut = 1 - prog(frame, 146, 178, easeInOutCubic);
  const lockFlash = Math.exp(-Math.pow((frame - 149) / 7, 2)); // crisp impact at ~4.97s
  const wordmarkIn = prog(frame, 158, 194, easeOutQuint);
  const taglineIn = prog(frame, 174, 210, easeOutCubic);
  const sceneFadeOut = 1 - prog(frame, 222, 240, easeInOutCubic);

  // Subtle architectural lift after convergence
  const liftY = prog(frame, 148, 220, easeOutCubic) * (isPort ? -46 : -36);
  const suffix = isPort ? "9x16" : "16x9";

  return (
    <AbsoluteFill
      style={{
        backgroundColor: COLORS.obsidianDeep,
        opacity: sceneFadeOut,
        overflow: "hidden",
      }}
    >
      {/* Distant Blender 3D Gate Corridor emerging quietly after convergence */}
      <AbsoluteFill style={{ opacity: bgPlateOpacity }}>
        <Img
          src={staticFile(`plates/threshold_hero_${suffix}.png`)}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            transform: `scale(${1.08 - prog(frame, 130, 240, easeOutCubic) * 0.06})`,
            filter: "blur(5px) contrast(1.06) brightness(0.42)",
          }}
        />
        <AbsoluteFill
          style={{
            background:
              "radial-gradient(ellipse 68% 60% at 50% 45%, rgba(0, 184, 121, 0.08) 0%, rgba(4,8,7,0.88) 70%)",
          }}
        />
      </AbsoluteFill>

      {/* Subtle emerald horizon breath */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at 50% ${isPort ? "44%" : "44%"}, rgba(0, 184, 121, ${0.14 * prog(frame, 55, 155) + 0.16 * lockFlash}) 0%, rgba(0,0,0,0) 46%)`,
        }}
      />

      {/* Restrained converging emerald & ice particles (Scene 1 brief) */}
      {particleOut > 0.01 && (
        <svg
          width={w}
          height={h}
          style={{ position: "absolute", inset: 0, opacity: particleOut }}
        >
          {particles.map((p, i) => {
            const rawT = clamp01((frame - p.delay) / (122 - p.delay * 0.55));
            const conv = easeInOutCubic(rawT);
            const swirlAngle = p.angle + (1 - conv) * 1.15 * p.speed + frame * 0.004;
            const currentR = p.radius * (1 - conv);
            const ox = cx + Math.cos(swirlAngle) * currentR;
            const oy = cy + Math.sin(swirlAngle) * currentR * 0.62;
            const tx = cx + p.targetX;
            const ty = cy + p.targetY + liftY;
            const x = ox * (1 - conv) + tx * conv;
            const y = oy * (1 - conv) + ty * conv;
            const alpha = prog(frame, 6 + p.delay * 0.5, 42 + p.delay * 0.6) * (0.42 + 0.58 * conv);
            const color = p.isIce ? COLORS.iceMint : COLORS.emerald;
            const sz = p.size * (0.7 + 0.45 * p.zDepth) * (1 - conv * 0.18);

            return (
              <g key={i}>
                {conv > 0.35 && conv < 0.96 && (
                  <line
                    x1={x}
                    y1={y}
                    x2={x + (tx - x) * 0.22}
                    y2={y + (ty - y) * 0.22}
                    stroke={color}
                    strokeWidth={0.9}
                    strokeOpacity={alpha * 0.35}
                  />
                )}
                <rect
                  x={x - sz / 2}
                  y={y - sz / 2}
                  width={sz}
                  height={sz}
                  transform={`rotate(45 ${x} ${y})`}
                  fill={color}
                  opacity={alpha}
                />
              </g>
            );
          })}
        </svg>
      )}

      {/* Official crisp V2 HAFNIR Gate Symbol locking in */}
      <div
        style={{
          position: "absolute",
          left: cx - gateSize / 2,
          top: cy - (gateSize * 84) / 80 / 2 + liftY,
          opacity: solidGateIn,
          transform: `scale(${0.92 + 0.08 * solidGateIn})`,
        }}
      >
        <HafnirGateSymbol
          size={gateSize}
          pillarOffset={(1 - solidGateIn) * 16}
          beamScale={0.4 + 0.6 * solidGateIn}
          emeraldGlow={0.28 + 0.65 * lockFlash}
        />
      </div>

      {/* Crisp wordmark + hairline rule + tagline */}
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: cy + (gateSize * 0.58) + liftY + (isPort ? 34 : 26),
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: isPort ? 22 : 18,
        }}
      >
        <div
          style={{
            opacity: wordmarkIn,
            transform: `translateY(${(1 - wordmarkIn) * 18}px)`,
          }}
        >
          <HafnirWordmark width={isPort ? 380 : 340} />
        </div>

        <div
          style={{
            width: prog(frame, 166, 206, easeOutQuint) * (isPort ? 160 : 140),
            height: 2,
            background: COLORS.emerald,
            opacity: 0.9,
          }}
        />

        <div
          style={{
            opacity: taglineIn,
            transform: `translateY(${(1 - taglineIn) * 12}px)`,
            fontFamily: FONTS.mono,
            fontSize: isPort ? 21 : 17,
            letterSpacing: "0.34em",
            color: COLORS.iceMint,
            textTransform: "uppercase",
            paddingLeft: "0.34em",
          }}
        >
          SOVEREIGN BY DESIGN.
        </div>
      </div>

      {/* Minimal architectural registration ticks */}
      <div
        style={{
          position: "absolute",
          bottom: isPort ? 260 : 48,
          left: 0,
          right: 0,
          display: "flex",
          justifyContent: "center",
          opacity: prog(frame, 180, 215) * 0.72,
          fontFamily: FONTS.mono,
          fontSize: isPort ? 14 : 12,
          letterSpacing: "0.22em",
          color: COLORS.mutedSlate,
        }}
      >
        ECOSYSTEM REVEAL · 00:00
      </div>
    </AbsoluteFill>
  );
};
