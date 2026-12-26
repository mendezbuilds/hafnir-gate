import React from "react";
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from "remotion";
import { ArchitecturalBackdrop, StatusTag } from "../components/Backdrop";
import { GlassTransitionVeil, LiquidGlassPanel } from "../components/LiquidGlass";
import {
  COLORS,
  FONTS,
  Orientation,
  clamp01,
  easeInOutCubic,
  easeOutCubic,
  easeOutQuint,
  fadeWindow,
  prog,
} from "../lib/tokens";

const CONTENDERS = [
  { id: "c1", name: "@demo_alpha", base: 4920 },
  { id: "c2", name: "@demo_kestrel", base: 4680 },
  { id: "c3", name: "@demo_meridian", base: 4410 },
  { id: "c4", name: "@demo_sable", base: 4160 },
];

const REF_NODES = [
  { label: "@invite_01", lx: 22, ly: 39, px: 24, py: 39, delay: 8 },
  { label: "@invite_02", lx: 78, ly: 39, px: 76, py: 39, delay: 14 },
  { label: "@invite_03", lx: 18, ly: 69, px: 24, py: 67, delay: 20 },
  { label: "@invite_04", lx: 82, ly: 69, px: 76, py: 67, delay: 26 },
  { label: "@invite_05", lx: 50, ly: 31, px: 50, py: 30, delay: 32 },
];

export const Scene7CampaignsV2: React.FC<{ orientation: Orientation }> = ({ orientation }) => {
  const frame = useCurrentFrame(); // 0..480 (66-82s)
  const isPort = orientation === "portrait";
  const w = isPort ? 1080 : 1920;
  const h = isPort ? 1920 : 1080;
  const win = fadeWindow(frame, 480, 14, 14);

  // Three cinematic acts inside Scene 7
  // Act A: Campaign Leaderboard (0..186 = 66-72.2s)
  const actAOut = prog(frame, 166, 196, easeInOutCubic);
  // Act B: Dramatic Winner Reveal + 3D Glass Trophy (176..350 = 71.9-77.7s)
  const actBIn = prog(frame, 174, 212, easeOutQuint);
  const actBOut = prog(frame, 330, 360, easeInOutCubic);
  const actBOpacity = actBIn * (1 - actBOut);
  const winnerFlash = Math.exp(-Math.pow((frame - 184) / 14, 2));
  // Act C: Referral Network Constellation (344..480 = 77.5-82s)
  const actCIn = prog(frame, 342, 376, easeOutQuint);

  // Hero climbs to #1 in Act A
  const heroPts = Math.round(3980 + prog(frame, 34, 152, easeInOutCubic) * 1240);
  const board = [
    ...CONTENDERS.map((c) => ({ ...c, pts: c.base, hero: false })),
    { id: "hero", name: "@demo_champion", pts: heroPts, hero: true },
  ].sort((a, b) => b.pts - a.pts);

  return (
    <AbsoluteFill style={{ opacity: win }}>
      <ArchitecturalBackdrop
        plate="threshold"
        orientation={orientation}
        plateOpacity={0.28}
        plateZoomFrom={1.02}
        plateZoomTo={1.15}
        gridOpacity={0.18}
        hazeStrength={0.62}
        durationFrames={480}
      />

      {/* Emerald winner celebration aura */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at 50% 48%, rgba(0,184,121,${0.26 * winnerFlash + 0.08 * actBOpacity}) 0%, transparent 56%)`,
          pointerEvents: "none",
        }}
      />

      {/* ============ ACT A: SEASONAL CAMPAIGN LEADERBOARD ============ */}
      {actAOut < 0.99 && (
        <AbsoluteFill
          style={{
            opacity: 1 - actAOut,
            transform: `scale(${1 + actAOut * 0.08})`,
            padding: isPort ? "132px 54px 256px 54px" : "60px 84px 58px 84px",
            display: "flex",
            flexDirection: "column",
            gap: isPort ? 22 : 24,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: isPort ? "flex-start" : "flex-end", flexDirection: isPort ? "column" : "row", gap: 12 }}>
            <div>
              <div style={{ fontFamily: FONTS.mono, fontSize: 13, letterSpacing: "0.20em", color: COLORS.emerald, marginBottom: 8 }}>
                06 · SEASONAL CAMPAIGNS
              </div>
              <div style={{ fontFamily: FONTS.display, fontSize: isPort ? 50 : 54, fontWeight: 600, color: COLORS.silver, letterSpacing: "-0.025em" }}>
                Compete. Climb. Win.
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <StatusTag label="LEADERBOARD" tone="emerald" dot />
              <StatusTag label="ILLUSTRATIVE DEMO DATA" tone="muted" />
            </div>
          </div>

          <LiquidGlassPanel
            sheenOffset={10}
            style={{
              flex: 1,
              padding: isPort ? 22 : 34,
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              gap: 14,
            }}
          >
            {board.map((row, idx) => (
              <div
                key={row.id}
                style={{
                  position: "relative",
                  padding: isPort ? "18px 20px" : "20px 26px",
                  borderRadius: 12,
                  border: `1px solid ${row.hero ? "rgba(0,184,121,0.62)" : COLORS.lineSoft}`,
                  background: row.hero ? "rgba(0,184,121,0.16)" : "rgba(6,11,9,0.72)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    position: "absolute",
                    left: 0,
                    top: 0,
                    bottom: 0,
                    width: `${clamp01(row.pts / 5400) * 100}%`,
                    background: row.hero
                      ? "linear-gradient(90deg, rgba(0,184,121,0.22), rgba(185,245,222,0.08))"
                      : "rgba(221,231,226,0.03)",
                  }}
                />
                <div style={{ position: "relative", display: "flex", alignItems: "center", gap: 18 }}>
                  <span style={{ fontFamily: FONTS.mono, fontSize: isPort ? 18 : 19, fontWeight: 600, color: idx === 0 ? COLORS.iceMint : COLORS.mutedSlate, width: 38 }}>
                    #0{idx + 1}
                  </span>
                  <span style={{ fontFamily: FONTS.display, fontSize: isPort ? 21 : 22, fontWeight: row.hero ? 600 : 400, color: COLORS.silver }}>
                    {row.name}
                  </span>
                  {row.hero && idx === 0 && (
                    <StatusTag label="LEADING" tone="emerald" dot style={{ fontSize: 10 }} />
                  )}
                </div>
                <span style={{ position: "relative", fontFamily: FONTS.mono, fontSize: isPort ? 18 : 19, color: row.hero ? COLORS.iceMint : COLORS.silver }}>
                  {row.pts.toLocaleString("en-US")} PTS
                </span>
              </div>
            ))}
          </LiquidGlassPanel>
        </AbsoluteFill>
      )}

      {/* ============ ACT B: CINEMATIC CAMPAIGN WINNER REVEAL + 3D GLASS TROPHY ============ */}
      {actBOpacity > 0.01 && (
        <AbsoluteFill
          style={{
            opacity: actBOpacity,
            display: "flex",
            flexDirection: isPort ? "column" : "row",
            alignItems: "center",
            justifyContent: "center",
            padding: isPort ? "132px 54px 256px 54px" : "60px 104px",
            gap: isPort ? 26 : 64,
          }}
        >
          {/* Blender 5.2 Monumental 3D Glass Trophy */}
          <div
            style={{
              width: isPort ? 380 : 460,
              height: isPort ? 440 : 540,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transform: `scale(${0.86 + 0.14 * actBIn + (frame - 180) * 0.0005}) rotateY(${Math.sin((frame - 180) * 0.03) * 8}deg)`,
            }}
          >
            <Img
              src={staticFile("plates/trophy_glass.png")}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "contain",
                filter: "drop-shadow(0 0 70px rgba(0,184,121,0.40))",
              }}
            />
          </div>

          {/* Expanded Champion Profile & Funded USDC Rewards Card */}
          <LiquidGlassPanel
            sheenOffset={40}
            tintEmerald={0.14}
            style={{
              width: isPort ? "100%" : 640,
              padding: isPort ? "28px 26px" : "42px 44px",
              display: "flex",
              flexDirection: "column",
              gap: isPort ? 16 : 20,
            }}
          >
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <StatusTag label="CAMPAIGN WINNERS" tone="emerald" dot />
              <StatusTag label="ILLUSTRATIVE" tone="muted" />
            </div>

            <div style={{ fontFamily: FONTS.display, fontSize: isPort ? 44 : 52, fontWeight: 700, color: COLORS.silver, lineHeight: 1.02 }}>
              @demo_champion
            </div>

            <div style={{ fontFamily: FONTS.sans, fontSize: isPort ? 18 : 19, color: COLORS.mutedSlate }}>
              Funded seasonal campaign prize pool allocated to verified top standings.
            </div>

            <div
              style={{
                padding: "20px 22px",
                borderRadius: 12,
                border: `1px solid rgba(0,184,121,0.48)`,
                background: "rgba(0,184,121,0.12)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <div>
                <div style={{ fontFamily: FONTS.mono, fontSize: 11, letterSpacing: "0.16em", color: COLORS.emerald }}>
                  USDC REWARDS
                </div>
                <div style={{ fontFamily: FONTS.display, fontSize: isPort ? 30 : 34, fontWeight: 600, color: COLORS.iceMint }}>
                  Campaign Pool Allocated
                </div>
              </div>
              <div style={{ width: 14, height: 14, background: COLORS.emerald, transform: "rotate(45deg)" }} />
            </div>

            <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate }}>
              * Demo showcase only. Actual winners and pools are published per live campaign.
            </div>
          </LiquidGlassPanel>
        </AbsoluteFill>
      )}

      {/* ============ ACT C: CONNECTED REFERRAL NETWORK ============ */}
      {actCIn > 0.01 && (
        <AbsoluteFill style={{ opacity: actCIn }}>
          <div
            style={{
              position: "absolute",
              top: isPort ? 132 : 62,
              left: 0,
              right: 0,
              textAlign: "center",
              padding: "0 48px",
            }}
          >
            <div style={{ fontFamily: FONTS.mono, fontSize: 13, letterSpacing: "0.20em", color: COLORS.emerald, marginBottom: 8 }}>
              REFERRAL EARNINGS
            </div>
            <div style={{ fontFamily: FONTS.display, fontSize: isPort ? 48 : 54, fontWeight: 600, color: COLORS.silver }}>
              Grow your network.
            </div>
            <div style={{ fontFamily: FONTS.sans, fontSize: isPort ? 18 : 19, color: COLORS.mutedSlate, marginTop: 8 }}>
              Earn from eligible trading activity across your referred network.
            </div>
          </div>

          <svg width={w} height={h} style={{ position: "absolute", inset: 0 }}>
            {REF_NODES.map((n, i) => {
              const cx = w * 0.5;
              const cy = isPort ? h * 0.50 : h * 0.54;
              const nx = ((isPort ? n.px : n.lx) / 100) * w;
              const ny = ((isPort ? n.py : n.ly) / 100) * h;
              const draw = prog(frame - 342, n.delay, n.delay + 34, easeOutCubic);
              const tP = ((frame * 0.03 + i * 0.2) % 1);
              return (
                <g key={n.label}>
                  <line
                    x1={cx}
                    y1={cy}
                    x2={cx + (nx - cx) * draw}
                    y2={cy + (ny - cy) * draw}
                    stroke="rgba(0,184,121,0.55)"
                    strokeWidth="2"
                  />
                  {draw > 0.9 && (
                    <circle cx={nx + (cx - nx) * tP} cy={ny + (cy - ny) * tP} r="4.5" fill={COLORS.iceMint} />
                  )}
                </g>
              );
            })}
          </svg>

          {/* Center Referrer Hub */}
          <LiquidGlassPanel
            tintEmerald={0.14}
            style={{
              position: "absolute",
              left: w * 0.5 - (isPort ? 120 : 130),
              top: (isPort ? h * 0.50 : h * 0.54) - 52,
              width: isPort ? 240 : 260,
              padding: "20px 18px",
              textAlign: "center",
            }}
          >
            <div style={{ fontFamily: FONTS.mono, fontSize: 10, letterSpacing: "0.16em", color: COLORS.emerald }}>
              YOUR NETWORK
            </div>
            <div style={{ fontFamily: FONTS.display, fontSize: 22, fontWeight: 600, color: COLORS.silver, marginTop: 4 }}>
              @demo_champion
            </div>
          </LiquidGlassPanel>

          {/* Referred Profile Nodes */}
          {REF_NODES.map((n) => {
            const nx = ((isPort ? n.px : n.lx) / 100) * w;
            const ny = ((isPort ? n.py : n.ly) / 100) * h;
            const pop = prog(frame - 342, n.delay + 12, n.delay + 40, easeOutQuint);
            return (
              <LiquidGlassPanel
                key={n.label}
                accentEdge={false}
                elevation="mid"
                style={{
                  position: "absolute",
                  left: nx - 92,
                  top: ny - 34,
                  width: 184,
                  padding: "14px 12px",
                  textAlign: "center",
                  opacity: pop,
                  transform: `scale(${0.84 + 0.16 * pop})`,
                }}
              >
                <div style={{ fontFamily: FONTS.mono, fontSize: 13, color: COLORS.silver }}>{n.label}</div>
                <div style={{ fontFamily: FONTS.mono, fontSize: 10, color: COLORS.emerald, marginTop: 3 }}>ELIGIBLE VOLUME</div>
              </LiquidGlassPanel>
            );
          })}

          <div style={{ position: "absolute", bottom: isPort ? 250 : 48, left: 0, right: 0, display: "flex", justifyContent: "center" }}>
            <StatusTag label="SEPARATE FROM TRADER & CAMPAIGN REWARDS · ILLUSTRATIVE" tone="muted" />
          </div>
        </AbsoluteFill>
      )}

      <GlassTransitionVeil progress={clamp01(frame / 26)} direction="in" />
      <GlassTransitionVeil progress={clamp01((frame - 456) / 24)} direction="out" />
    </AbsoluteFill>
  );
};
