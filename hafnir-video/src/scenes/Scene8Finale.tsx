import React from "react";
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from "remotion";
import { HafnirLockupHorizontal } from "../components/BrandMark";
import {
  COLORS,
  FONTS,
  Orientation,
  easeInOutCubic,
  easeOutCubic,
  easeOutQuint,
  prog,
} from "../lib/tokens";

export const Scene8Finale: React.FC<{ orientation: Orientation }> = ({ orientation }) => {
  const frame = useCurrentFrame(); // 0..210 (83s..90s)
  const isPort = orientation === "portrait";
  const suffix = isPort ? "9x16" : "16x9";

  // Dark silence breath (0..12 frames), then monumental hero reveal synced to sub-drop at ~0.4s
  const plateIn = prog(frame, 10, 54, easeOutCubic) * 0.68;
  const flash = Math.exp(-Math.pow((frame - 14) / 11, 2));
  const logoIn = prog(frame, 14, 52, easeOutQuint);
  const lineIn = prog(frame, 36, 76, easeOutQuint);
  const copyIn = prog(frame, 52, 92, easeOutCubic);
  const urlIn = prog(frame, 72, 112, easeOutCubic);
  const endFade = 1 - prog(frame, 186, 210, easeInOutCubic);

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.obsidianDeep, opacity: endFade, overflow: "hidden" }}>
      {/* Blender 5.2 Monumental Threshold 3D Gate Plate */}
      <AbsoluteFill style={{ opacity: plateIn }}>
        <Img
          src={staticFile(`plates/threshold_hero_${suffix}.png`)}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            transform: `scale(${1.07 - prog(frame, 10, 210, easeOutCubic) * 0.05})`,
            filter: "blur(5px) contrast(1.08) brightness(0.46)",
          }}
        />
        <AbsoluteFill
          style={{
            background:
              "radial-gradient(ellipse 68% 58% at 50% 48%, rgba(0,184,121,0.10) 0%, rgba(4,8,7,0.78) 65%, rgba(4,8,7,0.96) 100%)",
          }}
        />
      </AbsoluteFill>

      {/* Restrained emerald breath synced to final chord */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at 50% 46%, rgba(0, 184, 121, ${0.18 * flash + 0.06}) 0%, rgba(0,0,0,0) 48%)`,
        }}
      />

      {/* Centered Final Lockup & Closing Statement */}
      <AbsoluteFill
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: isPort ? "0 64px 120px 64px" : "0 80px",
          gap: isPort ? 28 : 24,
        }}
      >
        <div
          style={{
            opacity: logoIn,
            transform: `scale(${0.93 + 0.07 * logoIn})`,
          }}
        >
          <HafnirLockupHorizontal scale={isPort ? 1.5 : 1.75} />
        </div>

        <div
          style={{
            width: lineIn * (isPort ? 200 : 180),
            height: 2,
            background: COLORS.emerald,
          }}
        />

        <div
          style={{
            opacity: copyIn,
            transform: `translateY(${(1 - copyIn) * 14}px)`,
            textAlign: "center",
            display: "flex",
            flexDirection: "column",
            gap: isPort ? 14 : 12,
            alignItems: "center",
          }}
        >
          <div
            style={{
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
              fontFamily: FONTS.display,
              fontSize: isPort ? 30 : 28,
              fontWeight: 500,
              color: COLORS.silver,
              letterSpacing: "-0.015em",
              maxWidth: isPort ? 780 : 900,
              lineHeight: 1.28,
            }}
          >
            A new standard for onchain financial ecosystems.
          </div>
        </div>

        <div
          style={{
            marginTop: isPort ? 16 : 12,
            opacity: urlIn,
            transform: `translateY(${(1 - urlIn) * 12}px)`,
            padding: isPort ? "14px 30px" : "12px 26px",
            borderRadius: 6,
            border: `1px solid rgba(0,184,121,0.42)`,
            background: "rgba(9,17,14,0.78)",
            fontFamily: FONTS.mono,
            fontSize: isPort ? 22 : 19,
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
