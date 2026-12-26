import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import {
  ArchitecturalBackdrop,
  GlassCard,
  SceneHeader,
  StatusTag,
} from "../components/Backdrop";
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

const MISSIONS = [
  { kind: "DAILY", title: "Execute 3 Spot Swaps", pts: "+150 PTS", start: 40, completeAt: 96 },
  { kind: "WEEKLY", title: "Cross-Chain Discovery Session", pts: "+400 PTS", start: 92, completeAt: 192 },
  { kind: "SPECIAL", title: "Seasonal Arena Qualifier", pts: "+750 PTS", start: 168, completeAt: 294 },
  { kind: "QUEST", title: "Launchpad Lifecycle Track", pts: "+500 PTS", start: 230, completeAt: 375 },
];

// Leaderboard rows: @vex_desk climbs smoothly from index 5 -> 3 -> 1 -> 0
const OTHERS = [
  { id: "kora", name: "@kora_quant", basePts: 4280 },
  { id: "soren", name: "@soren_fx", basePts: 3960 },
  { id: "talia", name: "@talia_node", basePts: 3690 },
  { id: "meridian", name: "@meridian", basePts: 3420 },
  { id: "drake", name: "@drake_sol", basePts: 3180 },
];

export const Scene4Arena: React.FC<{ orientation: Orientation; durationFrames?: number }> = ({ orientation, durationFrames = 480 }) => {
  const frame = useCurrentFrame(); // 0..480 (or 420 in V2)
  const isPort = orientation === "portrait";
  const win = fadeWindow(frame, durationFrames, 16, 16);

  const headIn = prog(frame, 4, 34, easeOutQuint);
  const gridIn = prog(frame, 18, 56, easeOutQuint);

  // @vex_desk points climb monotonically as missions complete
  const vexPts =
    2940 +
    Math.round(prog(frame, 90, 118, easeOutCubic) * 420) +
    Math.round(prog(frame, 186, 218, easeOutCubic) * 510) +
    Math.round(prog(frame, 288, 322, easeOutCubic) * 480) +
    Math.round(prog(frame, 368, 404, easeOutCubic) * 290);

  const board = [
    ...OTHERS.map((o) => ({ ...o, pts: o.basePts, isHero: false })),
    { id: "vex", name: "@vex_desk", pts: vexPts, isHero: true },
  ].sort((a, b) => b.pts - a.pts);

  // Compute smooth visual rank Y position via interpolatable rank estimate
  const heroRankTarget = board.findIndex((r) => r.isHero);
  const streakDays = 1 + Math.floor(prog(frame, 60, 340, easeOutCubic) * 11);
  const rowH = isPort ? 50 : 66;

  return (
    <AbsoluteFill style={{ opacity: win }}>
      <ArchitecturalBackdrop
        plate="corridor"
        orientation={orientation}
        plateOpacity={0.38}
        plateZoomFrom={1.0}
        plateZoomTo={1.12}
        gridOpacity={0.16}
        hazeStrength={0.55}
        durationFrames={durationFrames}
      />

      <div
        style={{
          position: "absolute",
          inset: 0,
          padding: isPort ? "122px 54px 252px 54px" : "58px 84px 54px 84px",
          display: "flex",
          flexDirection: "column",
          gap: isPort ? 14 : 22,
        }}
      >
        <SceneHeader
          index="03"
          eyebrow="The Arena · Focal Pillar"
          title="Compete. Progress. Ascend."
          subtitle="Daily missions, weekly challenges, special quests, seasonal campaigns, and live competitive leaderboards."
          orientation={orientation}
          opacity={headIn}
          translateY={(1 - headIn) * 18}
          rightBadge={
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <StatusTag label="SEASON 01" tone="emerald" dot />
              <StatusTag label="UPCOMING TIERS · COMING SOON" tone="amber" />
              <StatusTag label="ILLUSTRATIVE" tone="muted" />
            </div>
          }
        />

        {/* KPI Strip */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(3, 1fr)",
            gap: isPort ? 12 : 18,
            opacity: gridIn,
          }}
        >
          {[
            { label: "ARENA POINTS", val: vexPts.toLocaleString("en-US"), accent: true },
            { label: "CURRENT RANK", val: `#0${heroRankTarget + 1}`, accent: heroRankTarget === 0 },
            { label: "ACTIVE STREAK", val: `${streakDays} DAYS`, accent: false },
          ].map((k) => (
            <GlassCard
              key={k.label}
              style={{
                padding: isPort ? "14px 16px" : "16px 24px",
                display: "flex",
                justifyContent: "space-between",
                alignItems: isPort ? "flex-start" : "center",
                flexDirection: isPort ? "column" : "row",
                gap: 4,
              }}
            >
              <span style={{ fontFamily: FONTS.mono, fontSize: isPort ? 11 : 12, letterSpacing: "0.14em", color: COLORS.mutedSlate }}>
                {k.label}
              </span>
              <span
                style={{
                  fontFamily: FONTS.display,
                  fontSize: isPort ? 28 : 32,
                  fontWeight: 600,
                  color: k.accent ? COLORS.emerald : COLORS.silver,
                }}
              >
                {k.val}
              </span>
            </GlassCard>
          ))}
        </div>

        {/* Main Workspace: Missions + Leaderboard */}
        <div
          style={{
            flex: 1,
            display: "grid",
            gridTemplateColumns: isPort ? "1fr" : "1.12fr 1fr",
            gap: isPort ? 18 : 24,
            opacity: gridIn,
            transform: `translateY(${(1 - gridIn) * 24}px)`,
            minHeight: 0,
          }}
        >
          {/* Missions & Quests */}
          <GlassCard
            accentTop
            strong
            style={{
              padding: isPort ? 16 : 26,
              display: "flex",
              flexDirection: "column",
              gap: isPort ? 9 : 14,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontFamily: FONTS.mono, fontSize: 12, letterSpacing: "0.16em", color: COLORS.iceMint }}>
                MISSIONS &amp; SPECIAL QUESTS
              </span>
              <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate }}>
                {MISSIONS.filter((m) => frame >= m.completeAt).length} / 4 COMPLETE
              </span>
            </div>

            {MISSIONS.map((m) => {
              const p = prog(frame, m.start, m.completeAt, easeInOutCubic);
              const done = p >= 0.995;
              const snap = Math.exp(-Math.pow((frame - m.completeAt) / 8, 2));
              return (
                <div
                  key={m.title}
                  style={{
                    padding: isPort ? "10px 14px" : "16px 18px",
                    borderRadius: 10,
                    border: `1px solid ${done ? "rgba(0,184,121,0.44)" : COLORS.lineSoft}`,
                    background: done ? "rgba(0,184,121,0.09)" : "rgba(6,11,9,0.72)",
                    display: "flex",
                    flexDirection: "column",
                    gap: isPort ? 7 : 10,
                    transform: `scale(${1 + snap * 0.018})`,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                      <div
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: 4,
                          border: `1.5px solid ${done ? COLORS.emerald : COLORS.mutedSlate}`,
                          background: done ? COLORS.emerald : "transparent",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          color: COLORS.obsidian,
                          fontFamily: FONTS.mono,
                          fontWeight: 700,
                          fontSize: 13,
                        }}
                      >
                        {done ? "✓" : ""}
                      </div>
                      <div>
                        <div style={{ fontFamily: FONTS.mono, fontSize: 10, letterSpacing: "0.14em", color: done ? COLORS.emerald : COLORS.mutedSlate }}>
                          {m.kind}
                        </div>
                        <div style={{ fontFamily: FONTS.sans, fontSize: isPort ? 16 : 17, fontWeight: 500, color: COLORS.silver }}>
                          {m.title}
                        </div>
                      </div>
                    </div>
                    <span
                      style={{
                        fontFamily: FONTS.mono,
                        fontSize: isPort ? 13 : 14,
                        color: done ? COLORS.iceMint : COLORS.emerald,
                        fontWeight: 500,
                      }}
                    >
                      {m.pts}
                    </span>
                  </div>

                  <div style={{ width: "100%", height: 4, background: COLORS.line, borderRadius: 2, overflow: "hidden" }}>
                    <div
                      style={{
                        width: `${clamp01(p) * 100}%`,
                        height: "100%",
                        background: done ? COLORS.emerald : COLORS.iceMint,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </GlassCard>

          {/* Live Leaderboard */}
          <GlassCard
            accentTop
            strong
            style={{
              padding: isPort ? 16 : 26,
              display: "flex",
              flexDirection: "column",
              gap: isPort ? 10 : 14,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontFamily: FONTS.mono, fontSize: 12, letterSpacing: "0.16em", color: COLORS.emerald }}>
                SEASONAL LEADERBOARD
              </span>
              <StatusTag label="LIVE STANDING" tone="emerald" dot style={{ fontSize: 10 }} />
            </div>

            <div style={{ position: "relative", height: (rowH + 6) * 6, flex: isPort ? "none" : 1 }}>
              {board.map((row, rankIdx) => {
                const barW = clamp01(row.pts / 4850) * 100;
                const yPos = rankIdx * (rowH + 6);
                return (
                  <div
                    key={row.id}
                    style={{
                      position: "absolute",
                      left: 0,
                      right: 0,
                      top: yPos,
                      height: rowH - 2,
                      padding: "0 16px",
                      borderRadius: 8,
                      border: `1px solid ${row.isHero ? "rgba(0,184,121,0.58)" : COLORS.lineSoft}`,
                      background: row.isHero
                        ? "rgba(0, 184, 121, 0.14)"
                        : "rgba(6, 11, 9, 0.72)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      overflow: "hidden",
                    }}
                  >
                    {/* subtle ranked progress bar behind row */}
                    <div
                      style={{
                        position: "absolute",
                        left: 0,
                        top: 0,
                        bottom: 0,
                        width: `${barW}%`,
                        background: row.isHero
                          ? "linear-gradient(90deg, rgba(0,184,121,0.22), rgba(185,245,222,0.08))"
                          : "rgba(221,231,226,0.03)",
                      }}
                    />
                    <div style={{ position: "relative", display: "flex", alignItems: "center", gap: 14 }}>
                      <span
                        style={{
                          fontFamily: FONTS.mono,
                          fontSize: 14,
                          fontWeight: 600,
                          color: rankIdx === 0 ? COLORS.iceMint : row.isHero ? COLORS.emerald : COLORS.mutedSlate,
                          width: 28,
                        }}
                      >
                        #0{rankIdx + 1}
                      </span>
                      <span
                        style={{
                          fontFamily: FONTS.sans,
                          fontSize: isPort ? 16 : 17,
                          fontWeight: row.isHero ? 600 : 400,
                          color: row.isHero ? COLORS.silver : "rgba(221,231,226,0.82)",
                        }}
                      >
                        {row.name}
                      </span>
                      {row.isHero && (
                        <StatusTag label="YOU" tone="emerald" style={{ fontSize: 10, padding: "2px 6px" }} />
                      )}
                    </div>
                    <span
                      style={{
                        position: "relative",
                        fontFamily: FONTS.mono,
                        fontSize: isPort ? 15 : 16,
                        fontWeight: 500,
                        color: row.isHero ? COLORS.iceMint : COLORS.silver,
                      }}
                    >
                      {row.pts.toLocaleString("en-US")} PTS
                    </span>
                  </div>
                );
              })}
            </div>
          </GlassCard>
        </div>
      </div>
    </AbsoluteFill>
  );
};
