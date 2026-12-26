import React, { useMemo } from "react";
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from "remotion";
import { HafnirLockupHorizontal } from "../components/BrandMark";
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

function hsh(i: number, s: number) {
  const x = Math.sin(i * 127.1 + s * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export const Scene9FinaleV2: React.FC<{ orientation: Orientation; durationFrames?: number }> = ({ orientation, durationFrames = 90 }) => {
  const frame = useCurrentFrame(); // 0..durationFrames
  const isPort = orientation === "portrait";
  const w = isPort ? 1080 : 1920;
  const h = isPort ? 1920 : 1080;
  const suffix = isPort ? "9x16" : "16x9";

  const pts = useMemo(
    () =>
      Array.from({ length: 120 }, (_, i) => ({
        ang: hsh(i, 1) * Math.PI * 2,
        rad: 180 + hsh(i, 2) * (isPort ? 360 : 540),
        sz: 2 + hsh(i, 3) * 2.5,
        ice: hsh(i, 4) > 0.65,
      })),
    [isPort]
  );

  const conv = prog(frame, 0, 32, easeInOutCubic);
  const logoIn = prog(frame, 18, 42, easeOutQuint);
  const copyIn = prog(frame, 28, 52, easeOutCubic);
  const flash = Math.exp(-Math.pow((frame - 24) / 7, 2));
  const endFade = 1 - prog(frame, durationFrames - 22, durationFrames, easeInOutCubic);

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.obsidianDeep, opacity: endFade, overflow: "hidden" }}>
      <AbsoluteFill style={{ opacity: prog(frame, 8, 38) * 0.56 }}>
        <Img
          src={staticFile(`plates/threshold_hero_${suffix}.png`)}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            filter: "blur(5px) brightness(0.45) contrast(1.06)",
          }}
        />
      </AbsoluteFill>

      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at 50% 48%, rgba(0,184,121,${0.26 * flash + 0.06}) 0%, transparent 48%)`,
        }}
      />

      {/* Converging particles from dissolving ecosystem */}
      {conv < 0.98 && (
        <svg width={w} height={h} style={{ position: "absolute", inset: 0, opacity: 1 - conv }}>
          {pts.map((p, i) => {
            const r = p.rad * (1 - conv);
            const x = w / 2 + Math.cos(p.ang + conv * 1.4) * r;
            const y = h / 2 + Math.sin(p.ang + conv * 1.4) * r * 0.58;
            return (
              <rect
                key={i}
                x={x - p.sz / 2}
                y={y - p.sz / 2}
                width={p.sz}
                height={p.sz}
                transform={`rotate(45 ${x} ${y})`}
                fill={p.ice ? COLORS.iceMint : COLORS.emerald}
              />
            );
          })}
        </svg>
      )}

      <AbsoluteFill
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: isPort ? 26 : 22,
          padding: isPort ? "0 60px 100px 60px" : "0 80px",
        }}
      >
        <div style={{ opacity: logoIn, transform: `scale(${0.92 + 0.08 * logoIn})` }}>
          <HafnirLockupHorizontal scale={isPort ? 1.55 : 1.85} />
        </div>
        <div style={{ width: clamp01(copyIn) * 180, height: 2, background: COLORS.emerald }} />
        <div
          style={{
            opacity: copyIn,
            fontFamily: FONTS.mono,
            fontSize: isPort ? 22 : 18,
            letterSpacing: "0.34em",
            color: COLORS.iceMint,
            paddingLeft: "0.34em",
          }}
        >
          SOVEREIGN BY DESIGN.
        </div>
        <div
          style={{
            opacity: copyIn,
            marginTop: 8,
            padding: "12px 26px",
            borderRadius: 6,
            border: `1px solid rgba(0,184,121,0.44)`,
            background: "rgba(9,17,14,0.8)",
            fontFamily: FONTS.mono,
            fontSize: isPort ? 21 : 19,
            letterSpacing: "0.14em",
            color: COLORS.silver,
          }}
        >
          app.hafnir.systems
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
