import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { ArchitecturalBackdrop, SceneHeader, StatusTag } from "../components/Backdrop";
import { GlassTransitionVeil, LiquidGlassPanel } from "../components/LiquidGlass";
import { CameraKeyframe, CursorWaypoint, VirtualCamera } from "../components/PresenterRig";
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
  { kind: "DAILY", title: "Execute 3 Spot Swaps", pts: "+150 PTS" },
  { kind: "WEEKLY", title: "Cross-Chain Discovery Session", pts: "+400 PTS" },
  { kind: "SPECIAL", title: "Seasonal Arena Qualifier", pts: "+750 PTS" },
  { kind: "QUEST", title: "Launchpad Lifecycle Track", pts: "+500 PTS" },
];

const OTHERS = [
  { id: "kora", name: "@kora_quant", pts: 4280 },
  { id: "soren", name: "@soren_fx", pts: 3960 },
  { id: "talia", name: "@talia_node", pts: 3690 },
  { id: "meridian", name: "@meridian", pts: 3420 },
  { id: "drake", name: "@drake_sol", pts: 3180 },
];

interface Props {
  orientation: Orientation;
  durationFrames: number;
  missionsStartF: number;
  lbFocusF: number;
  climbStartF: number;
  clickHeroF: number;
}

export const SceneArenaLeaderboardV3: React.FC<Props> = ({
  orientation,
  durationFrames,
  missionsStartF,
  lbFocusF,
  climbStartF,
  clickHeroF,
}) => {
  const frame = useCurrentFrame();
  const isPort = orientation === "portrait";
  const w = isPort ? 1080 : 1920;
  const h = isPort ? 1920 : 1080;
  const win = fadeWindow(frame, durationFrames, 14, 14);
  const gridIn = prog(frame, 14, 48, easeOutQuint);

  // Missions check off sequentially ahead of Leaderboard spotlight
  const mDone = MISSIONS.map((_, idx) => {
    const start = missionsStartF + idx * 32;
    const end = start + 34;
    return prog(frame, start, end, easeInOutCubic);
  });

  // Hero @vex_desk climbs smoothly from #06 -> #04 -> #02 -> #01 on exact cue!
  const climbP = prog(frame, climbStartF, clickHeroF - 45, easeInOutCubic);
  const vexPts = Math.round(2940 + climbP * 1680); // 2940 -> 4620 (#01!)
  const board = [
    ...OTHERS.map((o) => ({ ...o, isHero: false })),
    { id: "vex", name: "@vex_desk", pts: vexPts, isHero: true },
  ].sort((a, b) => b.pts - a.pts);

  const heroRank = board.findIndex((r) => r.isHero);
  const streak = 1 + Math.floor(prog(frame, missionsStartF, clickHeroF - 20, easeOutCubic) * 11);
  const rowH = isPort ? 50 : 66;

  // Cursor glides across missions -> pans to Leaderboard -> clicks @vex_desk at #01
  const pos = isPort
    ? { m0: { x: 400, y: 580 }, m2: { x: 400, y: 745 }, lbHeroStart: { x: 520, y: 1470 }, lbHeroTop: { x: 480, y: 1210 } }
    : { m0: { x: 450, y: 465 }, m2: { x: 450, y: 625 }, lbHeroStart: { x: 1360, y: 760 }, lbHeroTop: { x: 1360, y: 448 } };

  const cursor: CursorWaypoint[] = [
    { frame: 18, x: w * 0.5, y: h * 0.5, kind: "arrow" },
    { frame: missionsStartF + 20, x: pos.m0.x, y: pos.m0.y, kind: "arrow", arc: -32 },
    { frame: missionsStartF + 95, x: pos.m2.x, y: pos.m2.y, kind: "arrow", arc: 18 },
    { frame: lbFocusF + 14, x: pos.lbHeroStart.x, y: pos.lbHeroStart.y, kind: "arrow", arc: 55 },
    { frame: clickHeroF - 14, x: pos.lbHeroTop.x, y: pos.lbHeroTop.y, kind: "hand", arc: -24 },
    { frame: clickHeroF, x: pos.lbHeroTop.x, y: pos.lbHeroTop.y, kind: "hand", click: true },
  ];

  // Dramatic Virtual Camera zoom right onto the LIVE Leaderboard!
  const camKfs: CameraKeyframe[] = isPort
    ? [
        { frame: 0, zoom: 1.0, fx: 540, fy: 960 },
        { frame: lbFocusF - 18, zoom: 1.0, fx: 540, fy: 960 },
        { frame: lbFocusF + 22, zoom: 1.08, fx: 540, fy: 1260 },
        { frame: clickHeroF - 20, zoom: 1.08, fx: 540, fy: 1220 },
        { frame: durationFrames - 10, zoom: 1.0, fx: 540, fy: 960 },
      ]
    : [
        { frame: 0, zoom: 1.0, fx: 960, fy: 540 },
        { frame: missionsStartF + 12, zoom: 1.16, fx: 560, fy: 580 },
        { frame: lbFocusF - 20, zoom: 1.0, fx: 960, fy: 540 },
        { frame: lbFocusF + 22, zoom: 1.48, fx: 1410, fy: 585 },
        { frame: clickHeroF - 16, zoom: 1.52, fx: 1410, fy: 540 },
        { frame: durationFrames - 10, zoom: 1.18, fx: 1260, fy: 520 },
      ];

  return (
    <AbsoluteFill style={{ opacity: win }}>
      <ArchitecturalBackdrop plate="corridor" orientation={orientation} plateOpacity={0.36} gridOpacity={0.16} durationFrames={durationFrames} />

      <VirtualCamera frame={frame} keyframes={camKfs} width={w} height={h} cursorWaypoints={cursor}>
        <div
          style={{
            position: "absolute",
            inset: 0,
            padding: isPort ? "122px 54px 252px 54px" : "58px 84px 54px 84px",
            display: "flex",
            flexDirection: "column",
            gap: isPort ? 14 : 20,
          }}
        >
          <SceneHeader
            index="04"
            eyebrow="The Arena & Live Leaderboard"
            title="Complete missions. Watch rank move."
            subtitle="Every completed mission pushes live points and reorders your standing in real time."
            orientation={orientation}
            opacity={prog(frame, 4, 28, easeOutQuint)}
            rightBadge={
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <StatusTag label="SEASON 01" tone="emerald" dot />
                <StatusTag label="ILLUSTRATIVE" tone="muted" />
              </div>
            }
          />

          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: isPort ? 10 : 18, opacity: gridIn }}>
            {[
              { label: "ARENA POINTS", val: vexPts.toLocaleString("en-US"), accent: true },
              { label: "LIVE RANK", val: `#0${heroRank + 1}`, accent: heroRank === 0 },
              { label: "ACTIVE STREAK", val: `${streak} DAYS`, accent: false },
            ].map((k) => (
              <LiquidGlassPanel key={k.label} accentEdge={false} elevation="mid" style={{ padding: isPort ? "12px 14px" : "14px 22px", display: "flex", justifyContent: "space-between", alignItems: isPort ? "flex-start" : "center", flexDirection: isPort ? "column" : "row" }}>
                <span style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate, letterSpacing: "0.14em" }}>{k.label}</span>
                <span style={{ fontFamily: FONTS.display, fontSize: isPort ? 26 : 30, fontWeight: 600, color: k.accent ? COLORS.emerald : COLORS.silver }}>{k.val}</span>
              </LiquidGlassPanel>
            ))}
          </div>

          <div style={{ flex: 1, display: "grid", gridTemplateColumns: isPort ? "1fr" : "1.1fr 1fr", gap: isPort ? 14 : 24, opacity: gridIn, minHeight: 0 }}>
            {/* Missions */}
            <LiquidGlassPanel sheenOffset={10} style={{ padding: isPort ? 16 : 24, display: "flex", flexDirection: "column", gap: isPort ? 9 : 13 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontFamily: FONTS.mono, fontSize: 12, color: COLORS.iceMint }}>
                <span>MISSIONS &amp; QUESTS</span>
                <span style={{ color: COLORS.mutedSlate }}>{mDone.filter((p) => p >= 0.99).length} / 4 COMPLETE</span>
              </div>
              {MISSIONS.map((m, i) => {
                const p = mDone[i];
                const done = p >= 0.99;
                return (
                  <div key={m.title} style={{ padding: isPort ? "10px 14px" : "15px 18px", borderRadius: 10, border: `1px solid ${done ? "rgba(0,184,121,0.46)" : COLORS.lineSoft}`, background: done ? "rgba(0,184,121,0.09)" : "rgba(6,11,9,0.72)", display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                        <div style={{ width: 22, height: 22, borderRadius: 4, border: `1.5px solid ${done ? COLORS.emerald : COLORS.mutedSlate}`, background: done ? COLORS.emerald : "transparent", color: COLORS.obsidian, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: 13 }}>
                          {done ? "✓" : ""}
                        </div>
                        <div>
                          <div style={{ fontFamily: FONTS.mono, fontSize: 10, color: done ? COLORS.emerald : COLORS.mutedSlate }}>{m.kind}</div>
                          <div style={{ fontFamily: FONTS.sans, fontSize: isPort ? 15 : 17, fontWeight: 500, color: COLORS.silver }}>{m.title}</div>
                        </div>
                      </div>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 13, color: done ? COLORS.iceMint : COLORS.emerald }}>{m.pts}</span>
                    </div>
                    <div style={{ width: "100%", height: 4, background: COLORS.line, borderRadius: 2, overflow: "hidden" }}>
                      <div style={{ width: `${clamp01(p) * 100}%`, height: "100%", background: done ? COLORS.emerald : COLORS.iceMint }} />
                    </div>
                  </div>
                );
              })}
            </LiquidGlassPanel>

            {/* Spotlight Live Leaderboard */}
            <LiquidGlassPanel sheenOffset={50} tintEmerald={0.07} style={{ padding: isPort ? 16 : 24, display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.emerald, letterSpacing: "0.14em" }}>SEASONAL LEADERBOARD</span>
                <StatusTag label="LIVE STANDING" tone="emerald" dot style={{ fontSize: 10 }} />
              </div>
              <div style={{ position: "relative", height: (rowH + 6) * 6 }}>
                {board.map((row, idx) => (
                  <div
                    key={row.id}
                    style={{
                      position: "absolute",
                      left: 0,
                      right: 0,
                      top: idx * (rowH + 6),
                      height: rowH - 2,
                      padding: "0 16px",
                      borderRadius: 8,
                      border: `1px solid ${row.isHero ? "rgba(0,184,121,0.65)" : COLORS.lineSoft}`,
                      background: row.isHero ? "rgba(0,184,121,0.16)" : "rgba(6,11,9,0.72)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      overflow: "hidden",
                    }}
                  >
                    <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${clamp01(row.pts / 4900) * 100}%`, background: row.isHero ? "linear-gradient(90deg, rgba(0,184,121,0.22), rgba(185,245,222,0.08))" : "rgba(221,231,226,0.03)" }} />
                    <div style={{ position: "relative", display: "flex", alignItems: "center", gap: 12 }}>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 14, fontWeight: 600, color: idx === 0 ? COLORS.iceMint : row.isHero ? COLORS.emerald : COLORS.mutedSlate, width: 30 }}>#0{idx + 1}</span>
                      <span style={{ fontFamily: FONTS.sans, fontSize: isPort ? 16 : 17, fontWeight: row.isHero ? 600 : 400, color: COLORS.silver }}>{row.name}</span>
                      {row.isHero && <StatusTag label="YOU" tone="emerald" style={{ fontSize: 10, padding: "2px 6px" }} />}
                    </div>
                    <span style={{ position: "relative", fontFamily: FONTS.mono, fontSize: isPort ? 15 : 16, color: row.isHero ? COLORS.iceMint : COLORS.silver }}>
                      {row.pts.toLocaleString("en-US")} PTS
                    </span>
                  </div>
                ))}
              </div>
            </LiquidGlassPanel>
          </div>
        </div>
      </VirtualCamera>

      <GlassTransitionVeil progress={clamp01(frame / 22)} direction="in" />
      <GlassTransitionVeil progress={clamp01((frame - (durationFrames - 22)) / 22)} direction="out" />
    </AbsoluteFill>
  );
};
