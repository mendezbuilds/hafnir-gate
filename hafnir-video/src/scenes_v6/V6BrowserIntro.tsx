import React from "react";
import { AbsoluteFill, Img, spring, staticFile, useCurrentFrame } from "remotion";
import { HafnirGateSymbol, HafnirWordmark } from "../components/BrandMark";
import { StatusTag } from "../components/Backdrop";
import {
  Box,
  CamStep,
  CameraStageV6,
  CursorWaypoint,
  boxCenter,
  boxStyle,
  evalTrackingCursorV6,
  hitTest,
} from "../components/AppShellV6";
import { COLORS, FONTS, clamp01, easeInOutCubic, easeOutCubic, prog } from "../lib/tokens";

const FPS = 60;

// Exact Browser Window & Address Bar boxes (1920x1080)
const BWIN: Box = { x: 64, y: 48, w: 1792, h: 984 };
const URL_BAR: Box = { x: 380, y: 66, w: 1120, h: 42 };
const LAUNCH_BTN: Box = { x: 1586, y: 152, w: 214, h: 46 };

export const V6BrowserIntro: React.FC<{
  dur: number;
  typeSiteF: number;
  siteLoadedF: number;
  explainStartF: number;
  typeAppF: number;
  appEnterF: number;
}> = ({ dur, typeSiteF, siteLoadedF, explainStartF, typeAppF, appEnterF }) => {
  const f = useCurrentFrame();

  // Typing 1: "hafnir.systems"
  const s1 = "hafnir.systems";
  const s1Chars = f < typeSiteF ? 0 : Math.min(s1.length, Math.floor((f - typeSiteF) / 4) + 1);
  const s1Done = f >= typeSiteF + s1.length * 4 + 8;

  // Typing 2: "app.hafnir.systems"
  const s2 = "app.hafnir.systems";
  const typingApp = f >= typeAppF - 10;
  const s2Chars = f < typeAppF ? 0 : Math.min(s2.length, Math.floor((f - typeAppF) / 3.8) + 1);

  const urlText = typingApp ? s2.slice(0, s2Chars) : s1.slice(0, s1Chars);
  const urlFocused = (!s1Done && f >= typeSiteF - 10) || (typingApp && f < appEnterF);
  const load1 = prog(f, siteLoadedF - 24, siteLoadedF, easeOutCubic);
  const load2 = prog(f, appEnterF, dur - 18, easeOutCubic);

  // Cursor stays accurate in the address bar -> clicks Launch App -> snaps back to address bar!
  const waypoints: CursorWaypoint[] = [
    { frame: Math.max(8, typeSiteF - 10), ...boxCenter(URL_BAR, -120, 0), kind: "ibeam", click: true, snapFrames: 18 },
    { frame: siteLoadedF + 26, x: 960, y: 460, kind: "arrow", snapFrames: 26 },
    { frame: Math.max(siteLoadedF + 90, typeAppF - 12), ...boxCenter(URL_BAR, -80, 0), kind: "ibeam", click: true, snapFrames: 24 },
    { frame: Math.min(dur - 16, appEnterF + 12), ...boxCenter(URL_BAR, 120, 0), kind: "arrow", snapFrames: 18 },
  ];
  const cur = evalTrackingCursorV6(f, FPS, waypoints);

  const camSteps: CamStep[] = [
    { frame: 0, zoom: 1.0, fx: 960, fy: 540 },
    { frame: Math.max(6, typeSiteF - 18), zoom: 1.32, fx: 900, fy: 145 },
    { frame: siteLoadedF - 6, zoom: 1.0, fx: 960, fy: 540 },
    { frame: Math.max(siteLoadedF + 80, typeAppF - 18), zoom: 1.34, fx: 900, fy: 145 },
    { frame: appEnterF + 8, zoom: 1.08, fx: 960, fy: 540 },
  ];

  const siteOp = prog(f, siteLoadedF - 6, siteLoadedF + 22, easeOutCubic) * (1 - prog(f, appEnterF, dur - 10, easeInOutCubic));
  const exitScale = 1 + prog(f, appEnterF + 4, dur, easeInOutCubic) * 0.08;
  const exitOp = 1 - prog(f, dur - 18, dur, easeInOutCubic);

  const pillars = [
    { title: "Spots & Trenches", desc: "Non-custodial execution & live token stages.", glyph: "spots", off: 0 },
    { title: "Token Launchpad", desc: "Launch, bonding curve & automated graduation.", glyph: "launchpad", off: 55 },
    { title: "Arena & Quests", desc: "Missions, seasonal campaigns & leaderboards.", glyph: "competition", off: 110 },
    { title: "Identity & Rewards", desc: "XP, levels, achievements & dedicated USDC pools.", glyph: "chain", off: 165 },
  ];

  const span = Math.max(120, typeAppF - explainStartF - 40);
  const activeIdx = f < explainStartF ? -1 : Math.min(3, Math.floor(((f - explainStartF) / span) * 4));

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.obsidianDeep, opacity: exitOp, overflow: "hidden" }}>
      {/* Soft obsidian backdrop */}
      <AbsoluteFill style={{ opacity: 0.35 }}>
        <Img
          src={staticFile("plates/threshold_hero_16x9.png")}
          style={{ width: "100%", height: "100%", objectFit: "cover", filter: "blur(6px) brightness(0.42)" }}
        />
      </AbsoluteFill>

      <CameraStageV6 frame={f} fps={FPS} steps={camSteps} cursor={cur}>
        <div
          style={{
            ...boxStyle(BWIN),
            borderRadius: 18,
            background: "linear-gradient(160deg, #0D1714 0%, #060B0A 60%, #040807 100%)",
            border: "1px solid rgba(221,231,226,0.22)",
            boxShadow: "0 44px 120px rgba(0,0,0,0.88), inset 0 1px 0 rgba(242,252,248,0.28)",
            overflow: "hidden",
            transform: `scale(${exitScale.toFixed(4)})`,
          }}
        >
          {/* Browser Chrome Header */}
          <div
            style={{
              height: 78,
              background: "linear-gradient(180deg, rgba(16,26,22,0.96) 0%, rgba(10,17,15,0.96) 100%)",
              borderBottom: `1px solid ${COLORS.lineSoft}`,
              display: "flex",
              alignItems: "center",
              paddingLeft: 26,
              paddingRight: 26,
              position: "relative",
            }}
          >
            {/* Window traffic dots */}
            <div style={{ display: "flex", gap: 9 }}>
              {["#34403C", "#2A3632", "#00B879"].map((c, i) => (
                <div key={i} style={{ width: 12, height: 12, borderRadius: "50%", background: c, opacity: 0.9 }} />
              ))}
            </div>

            {/* Active browser tab */}
            <div
              style={{
                marginLeft: 28,
                padding: "7px 18px",
                borderRadius: 8,
                background: "rgba(0,184,121,0.12)",
                border: "1px solid rgba(0,184,121,0.34)",
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontFamily: FONTS.mono,
                fontSize: 11,
                color: COLORS.iceMint,
              }}
            >
              <HafnirGateSymbol size={14} emeraldGlow={0.35} />
              <span>{typingApp ? "App · HAFNIR" : "HAFNIR"}</span>
            </div>

            {/* Sleek loading bar at bottom of Chrome */}
            {((load1 > 0 && load1 < 1) || (load2 > 0 && load2 < 1)) && (
              <div
                style={{
                  position: "absolute",
                  left: 0,
                  bottom: 0,
                  height: 3,
                  width: `${(load2 > 0 ? load2 : load1) * 100}%`,
                  background: `linear-gradient(90deg, ${COLORS.emerald}, ${COLORS.iceMint})`,
                  boxShadow: "0 0 16px rgba(0,184,121,0.7)",
                }}
              />
            )}
          </div>

          {/* Empty New-Tab state before hafnir.systems loads */}
          {siteOp < 0.99 && !typingApp && (
            <div style={{ position: "absolute", left: 0, right: 0, top: 78, bottom: 0, opacity: 1 - siteOp, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 18 }}>
              <HafnirGateSymbol size={96} emeraldGlow={0.28} />
              <div style={{ fontFamily: FONTS.mono, fontSize: 13, letterSpacing: "0.28em", color: COLORS.mutedSlate }}>
                ENTER HAFNIR.SYSTEMS
              </div>
            </div>
          )}

          {/* OFFICIAL HAFNIR.SYSTEMS LANDING PAGE */}
          {siteOp > 0.01 && (
            <div style={{ position: "absolute", left: 0, right: 0, top: 78, bottom: 0, opacity: siteOp, overflow: "hidden" }}>
              {/* Rich hero photography background (brand/citadel-hero.jpg) */}
              <Img
                src={staticFile("brand/citadel-hero.jpg")}
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  opacity: 0.28,
                  filter: "contrast(1.1) brightness(0.75)",
                  transform: `scale(${1.02 + Math.sin(f * 0.01) * 0.015})`,
                }}
              />
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  background:
                    "linear-gradient(180deg, rgba(6,11,10,0.88) 0%, rgba(6,11,10,0.58) 42%, rgba(6,11,10,0.94) 100%)",
                }}
              />

              {/* Website Header Bar */}
              <div style={{ position: "relative", padding: "26px 64px", display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid rgba(221,231,226,0.10)" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <HafnirGateSymbol size={32} emeraldGlow={0.4} />
                  <HafnirWordmark width={132} />
                </div>
                <div style={{ display: "flex", gap: 28, fontFamily: FONTS.sans, fontSize: 14, color: COLORS.mutedSlate }}>
                  <span>Ecosystem</span>
                  <span>Spots</span>
                  <span>Launchpad</span>
                  <span>Arena</span>
                  <span>Rewards</span>
                </div>
                <div style={{ width: 214, height: 46 }} />
              </div>

              {/* Hero Section */}
              <div style={{ position: "relative", padding: "58px 64px 0", textAlign: "center" }}>
                <div style={{ display: "inline-flex", gap: 10, marginBottom: 20 }}>
                  <StatusTag label="SOLANA" tone="emerald" dot />
                  <StatusTag label="ROBINHOOD CHAIN" tone="ice" dot />
                  <StatusTag label="NON-CUSTODIAL" tone="muted" />
                </div>
                <div
                  style={{
                    fontFamily: FONTS.display,
                    fontSize: 78,
                    fontWeight: 700,
                    lineHeight: 1.02,
                    color: COLORS.silver,
                    letterSpacing: "-0.03em",
                  }}
                >
                  One Ecosystem.{" "}
                  <span style={{ color: COLORS.iceMint, textShadow: "0 0 38px rgba(0,184,121,0.34)" }}>
                    Sovereign by Design.
                  </span>
                </div>
                <div style={{ fontFamily: FONTS.sans, fontSize: 21, color: COLORS.mutedSlate, maxWidth: 880, margin: "20px auto 0", lineHeight: 1.45 }}>
                  Uniting spot trading, Trenches discovery, token creation, competitive Arena campaigns, trader identity, and dedicated rewards.
                </div>
              </div>

              {/* 4 Animated Ecosystem Pillar Cards using REAL OFFICIAL BRAND KIT GLYPHS */}
              <div style={{ position: "relative", padding: "56px 64px 0", display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 22 }}>
                {pillars.map((p, i) => {
                  const sIn = spring({ frame: Math.max(0, f - (siteLoadedF + 14 + i * 10)), fps: FPS, config: { stiffness: 220, damping: 24 } });
                  const active = activeIdx === i;
                  const lift = active ? -10 : 0;
                  return (
                    <div
                      key={p.title}
                      style={{
                        borderRadius: 16,
                        padding: "30px 26px",
                        background: active
                          ? "linear-gradient(155deg, rgba(16,44,35,0.95) 0%, rgba(7,15,12,0.96) 100%)"
                          : "linear-gradient(155deg, rgba(14,24,20,0.86) 0%, rgba(7,12,11,0.92) 100%)",
                        border: `1.5px solid ${active ? COLORS.emerald : "rgba(221,231,226,0.14)"}`,
                        boxShadow: active
                          ? "0 24px 56px rgba(0,184,121,0.26), inset 0 1px 0 rgba(238,250,245,0.32)"
                          : "0 18px 40px rgba(0,0,0,0.48), inset 0 1px 0 rgba(238,250,245,0.14)",
                        transform: `translateY(${((1 - clamp01(sIn)) * 32 + lift).toFixed(2)}px)`,
                        opacity: clamp01(sIn),
                      }}
                    >
                      <Img
                        src={staticFile(`brand/glyphs/hafnir-glyph_${p.glyph}_on-dark.svg`)}
                        style={{ width: 52, height: 52, objectFit: "contain", marginBottom: 20 }}
                      />
                      <div style={{ fontFamily: FONTS.display, fontSize: 22, fontWeight: 700, color: active ? COLORS.iceMint : COLORS.silver }}>
                        {p.title}
                      </div>
                      <div style={{ fontFamily: FONTS.sans, fontSize: 14, color: COLORS.mutedSlate, marginTop: 8, lineHeight: 1.45 }}>
                        {p.desc}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Bottom subtle status strip */}
              <div style={{ position: "absolute", left: 0, right: 0, bottom: 34, textAlign: "center", fontFamily: FONTS.mono, fontSize: 12, letterSpacing: "0.22em", color: "rgba(185,245,222,0.62)" }}>
                HAFNIR.SYSTEMS · LAUNCHING LIVE PLATFORM AT APP.HAFNIR.SYSTEMS
              </div>
            </div>
          )}

          {/* Smooth transition overlay when navigating to app.hafnir.systems */}
          {f >= appEnterF && (
            <div style={{ position: "absolute", left: 0, right: 0, top: 78, bottom: 0, background: "rgba(6,11,10,0.92)", opacity: prog(f, appEnterF, dur - 8, easeInOutCubic), display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 18 }}>
              <HafnirGateSymbol size={88} emeraldGlow={0.5} />
              <div style={{ fontFamily: FONTS.mono, fontSize: 15, letterSpacing: "0.26em", color: COLORS.iceMint }}>
                OPENING APP.HAFNIR.SYSTEMS…
              </div>
            </div>
          )}
        </div>

        {/* EXACT ADDRESS BAR OVERLAY (shared box with cursor!) */}
        <div
          style={{
            ...boxStyle(URL_BAR),
            borderRadius: 10,
            padding: "0 18px",
            display: "flex",
            alignItems: "center",
            gap: 10,
            background: "#070D0B",
            border: `1.5px solid ${urlFocused ? COLORS.emerald : "rgba(221,231,226,0.18)"}`,
            boxShadow: urlFocused ? "0 0 0 3px rgba(0,184,121,0.22)" : "none",
            fontFamily: FONTS.mono,
            fontSize: 16,
            color: COLORS.silver,
          }}
        >
          <span style={{ color: COLORS.emerald, fontSize: 13 }}>https://</span>
          <span>
            {urlText}
            {urlFocused && f % 26 < 13 && <span style={{ color: COLORS.emerald, marginLeft: 1 }}>|</span>}
          </span>
        </div>

        {/* Launch App button inside website header */}
        {siteOp > 0.2 && (
          <div
            style={{
              ...boxStyle(LAUNCH_BTN),
              borderRadius: 10,
              background: hitTest(cur.x, cur.y, LAUNCH_BTN, 0) ? "#0FD18E" : COLORS.emerald,
              color: COLORS.obsidianDeep,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontFamily: FONTS.sans,
              fontSize: 14,
              fontWeight: 700,
              opacity: siteOp,
            }}
          >
            Launch App →
          </div>
        )}
      </CameraStageV6>
    </AbsoluteFill>
  );
};
