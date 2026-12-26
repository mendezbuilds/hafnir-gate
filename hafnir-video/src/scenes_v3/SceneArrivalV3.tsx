import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { HafnirGateSymbol, HafnirWordmark } from "../components/BrandMark";
import { COLORS, FONTS, Orientation, clamp01, easeInOutCubic, easeOutCubic, easeOutQuint, prog } from "../lib/tokens";
import { Img, staticFile } from "remotion";

export const SceneArrivalV3: React.FC<{ orientation: Orientation; durationFrames: number }> = ({ orientation, durationFrames }) => {
  const frame = useCurrentFrame();
  const isPort = orientation === "portrait";
  const w = isPort ? 1080 : 1920;
  const h = isPort ? 1920 : 1080;
  const cx = w / 2;
  const cy = h * 0.44;
  const gateSize = isPort ? 210 : 188;

  const lockF = Math.round(durationFrames * 0.68);
  const bgPlateOpacity = prog(frame, lockF - 20, durationFrames - 18, easeOutCubic) * 0.42;
  const solidGateIn = prog(frame, lockF - 14, lockF + 16, easeOutQuint);
  const pOut = 1 - prog(frame, lockF - 4, lockF + 26, easeInOutCubic);
  const wordIn = prog(frame, lockF + 6, lockF + 38, easeOutQuint);
  const fadeOut = 1 - prog(frame, durationFrames - 18, durationFrames, easeInOutCubic);
  const liftY = prog(frame, lockF - 4, durationFrames - 24, easeOutCubic) * -36;
  const suffix = isPort ? "9x16" : "16x9";

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.obsidianDeep, opacity: fadeOut, overflow: "hidden" }}>
      <AbsoluteFill style={{ opacity: bgPlateOpacity }}>
        <Img src={staticFile(`plates/threshold_hero_${suffix}.png`)} style={{ width: "100%", height: "100%", objectFit: "cover", filter: "blur(5px) brightness(0.42) contrast(1.06)" }} />
      </AbsoluteFill>
      <AbsoluteFill style={{ background: `radial-gradient(circle at 50% 44%, rgba(0,184,121,${0.16 * prog(frame, 30, lockF)}) 0%, transparent 48%)` }} />

      {pOut > 0.01 && (
        <svg width={w} height={h} style={{ position: "absolute", inset: 0, opacity: pOut }}>
          {Array.from({ length: 140 }, (_, i) => {
            const ang = (i * 2.3999) + frame * 0.005;
            const conv = easeInOutCubic(clamp01((frame - (i % 20)) / (lockF - 16)));
            const rad = (isPort ? 380 : 540) * (1 - conv);
            const tx = cx + ((i % 2 === 0 ? -1 : 1) * (gateSize * 0.34));
            const ty = cy + ((i % 7) - 3) * (gateSize * 0.13) + liftY;
            const x = (cx + Math.cos(ang) * rad) * (1 - conv) + tx * conv;
            const y = (cy + Math.sin(ang) * rad * 0.6) * (1 - conv) + ty * conv;
            const col = i % 5 === 0 ? COLORS.emerald : COLORS.iceMint;
            return <rect key={i} x={x - 2} y={y - 2} width={4} height={4} transform={`rotate(45 ${x} ${y})`} fill={col} opacity={0.35 + 0.6 * conv} />;
          })}
        </svg>
      )}

      <div style={{ position: "absolute", left: cx - gateSize / 2, top: cy - (gateSize * 84) / 80 / 2 + liftY, opacity: solidGateIn, transform: `scale(${0.92 + 0.08 * solidGateIn})` }}>
        <HafnirGateSymbol size={gateSize} pillarOffset={(1 - solidGateIn) * 16} emeraldGlow={0.32} />
      </div>

      <div style={{ position: "absolute", left: 0, right: 0, top: cy + gateSize * 0.58 + liftY + 28, display: "flex", flexDirection: "column", alignItems: "center", gap: 18 }}>
        <div style={{ opacity: wordIn, transform: `translateY(${(1 - wordIn) * 16}px)` }}>
          <HafnirWordmark width={isPort ? 380 : 340} />
        </div>
        <div style={{ width: wordIn * 140, height: 2, background: COLORS.emerald }} />
        <div style={{ opacity: wordIn, fontFamily: FONTS.mono, fontSize: isPort ? 21 : 17, letterSpacing: "0.34em", color: COLORS.iceMint, paddingLeft: "0.34em" }}>
          SOVEREIGN BY DESIGN.
        </div>
      </div>
    </AbsoluteFill>
  );
};
