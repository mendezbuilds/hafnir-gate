import React from "react";
import { AbsoluteFill, Img, spring, staticFile, useCurrentFrame } from "remotion";
import { ArchitecturalBackdrop, StatusTag } from "../components/Backdrop";
import { HafnirGateSymbol, HafnirLockupHorizontal } from "../components/BrandMark";
import {
  AppShellV6,
  Box,
  CamStep,
  CameraStageV6,
  CursorWaypoint,
  MAIN,
  PanelV6,
  boxCenter,
  boxStyle,
  evalTrackingCursorV6,
  hitTest,
  navBox,
} from "../components/AppShellV6";
import { PayoutCertificateV6 } from "../components/PayoutCertificateV6";
import { GlassTransitionVeil } from "../components/LiquidGlass";
import { COLORS, FONTS, clamp01, easeInOutCubic, prog } from "../lib/tokens";

const FPS = 60;

// -------------------- 5. TRADER IDENTITY / PROFILE --------------------
const PROF_CARD: Box = { x: MAIN.x, y: MAIN.y, w: 560, h: 874 };
const BADGE_PANEL: Box = { x: MAIN.x + 584, y: MAIN.y, w: 924, h: 874 };
const TAB_OVERVIEW: Box = { x: BADGE_PANEL.x + 28, y: BADGE_PANEL.y + 28, w: 140, h: 42 };
const TAB_BADGES: Box = { x: BADGE_PANEL.x + 178, y: BADGE_PANEL.y + 28, w: 140, h: 42 };
const badgeBox = (i: number): Box => ({
  x: BADGE_PANEL.x + 28 + (i % 2) * 442,
  y: BADGE_PANEL.y + 114 + Math.floor(i / 2) * 196,
  w: 424,
  h: 174,
});

export const V6Identity: React.FC<{ dur: number; lvlF: number; badgesF: number }> = ({ dur, lvlF, badgesF }) => {
  const f = useCurrentFrame();
  const exit = 1 - prog(f, dur - 18, dur, easeInOutCubic);
  const up = f >= lvlF;
  const pop = spring({ frame: Math.max(0, f - lvlF), fps: FPS, config: { stiffness: 300, damping: 20 } });
  const pct = up ? 0.34 * clamp01(pop) : 0.72 + 0.28 * prog(f, 0, lvlF, easeInOutCubic);
  const r = 108, circ = 2 * Math.PI * r;

  const waypoints: CursorWaypoint[] = [
    { frame: 20, x: PROF_CARD.x + PROF_CARD.w / 2, y: PROF_CARD.y + 340, kind: "arrow", snapFrames: 16 },
    { frame: badgesF, ...boxCenter(TAB_BADGES), kind: "hand", click: true, snapFrames: 22 },
    { frame: Math.min(dur - 40, badgesF + 48), ...boxCenter(badgeBox(0)), kind: "hand", snapFrames: 20 },
    { frame: dur - 14, ...boxCenter(navBox("rewards")), kind: "hand", click: true, snapFrames: 24, arc: 40 },
  ];
  const cur = evalTrackingCursorV6(f, FPS, waypoints);

  const camSteps: CamStep[] = [
    { frame: 0, zoom: 1.0, fx: 960, fy: 540 },
    { frame: 18, zoom: 1.24, fx: 640, fy: 510 },
    { frame: Math.max(lvlF + 18, badgesF - 10), zoom: 1.16, fx: 1260, fy: 460 },
    { frame: dur - 34, zoom: 1.0, fx: 960, fy: 540 },
  ];

  const badges = [
    { t: "GENESIS LAUNCH", d: "Deployed an illustrative Launchpad token" },
    { t: "ARENA CONTENDER", d: "Completed Season 01 mission track" },
    { t: "MULTI-CHAIN", d: "Active on Solana & Robinhood Chain" },
    { t: "CONSISTENCY", d: "Maintained active trader profile streak" },
  ];

  return (
    <AbsoluteFill style={{ opacity: exit }}>
      <ArchitecturalBackdrop plate="threshold" orientation="landscape" plateOpacity={0.28} gridOpacity={0.16} durationFrames={dur} />
      <CameraStageV6 frame={f} fps={FPS} steps={camSteps} cursor={cur}>
        <AppShellV6 activeNav="profile" pageTitle="Profile · @vex_desk" pageSubtitle="TRADER IDENTITY, XP & ACHIEVEMENTS · ILLUSTRATIVE" cursor={cur}>
          <PanelV6 box={PROF_CARD} frame={f} accent={up} style={{ padding: 32, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div style={{ fontFamily: FONTS.display, fontSize: 28, fontWeight: 700, color: COLORS.silver }}>@vex_desk</div>
                <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate, marginTop: 2 }}>7xK2…9mPq · RANK #01</div>
              </div>
              <StatusTag label={up ? "LEVEL UP" : "ACTIVE"} tone="emerald" dot />
            </div>
            <div style={{ position: "relative", width: 264, height: 264, display: "flex", alignItems: "center", justifyContent: "center", transform: `scale(${up ? 1 + (1 - clamp01(pop)) * 0.1 : 1})` }}>
              <svg width={264} height={264} style={{ position: "absolute", inset: 0 }}>
                <circle cx={132} cy={132} r={r} fill="none" stroke={COLORS.line} strokeWidth={12} />
                <circle cx={132} cy={132} r={r} fill="none" stroke={up ? COLORS.iceMint : COLORS.emerald} strokeWidth={12} strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - clamp01(pct))} transform="rotate(-90 132 132)" />
              </svg>
              <div style={{ textAlign: "center" }}>
                <div style={{ fontFamily: FONTS.mono, fontSize: 12, color: up ? COLORS.iceMint : COLORS.emerald, letterSpacing: "0.2em" }}>{up ? "LEVEL UP" : "LEVEL"}</div>
                <div style={{ fontFamily: FONTS.display, fontSize: 78, fontWeight: 700, color: COLORS.silver, lineHeight: 1 }}>{up ? 12 : 11}</div>
              </div>
            </div>
            <div style={{ width: "100%", padding: "18px 20px", borderRadius: 12, background: "rgba(6,11,9,0.72)", border: `1px solid ${COLORS.lineSoft}`, fontFamily: FONTS.mono, fontSize: 13, display: "flex", justifyContent: "space-between" }}>
              <span style={{ color: COLORS.mutedSlate }}>TOTAL XP</span>
              <span style={{ color: COLORS.iceMint }}>{up ? "12,880 XP" : "11,420 XP"}</span>
            </div>
          </PanelV6>

          <PanelV6 box={BADGE_PANEL} frame={f} style={{ padding: 28 }}>
            <div style={{ position: "absolute", bottom: 28, left: 28, right: 28, padding: "16px 20px", borderRadius: 10, background: "rgba(6,11,9,0.72)", border: `1px solid ${COLORS.lineSoft}`, fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate }}>
              Trading history &amp; progression stats stay tied to your sovereign identity across chains.
            </div>
          </PanelV6>

          <div style={{ ...boxStyle(TAB_OVERVIEW), borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: FONTS.sans, fontSize: 14, background: f < badgesF ? "rgba(0,184,121,0.18)" : "rgba(255,255,255,0.03)", border: `1px solid ${f < badgesF ? COLORS.emerald : COLORS.lineSoft}`, color: f < badgesF ? COLORS.iceMint : COLORS.mutedSlate }}>Overview</div>
          <div style={{ ...boxStyle(TAB_BADGES), borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: FONTS.sans, fontSize: 14, fontWeight: f >= badgesF ? 600 : 400, background: f >= badgesF ? "rgba(0,184,121,0.18)" : hitTest(cur.x, cur.y, TAB_BADGES, 0) ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.03)", border: `1px solid ${f >= badgesF ? COLORS.emerald : COLORS.lineSoft}`, color: f >= badgesF ? COLORS.iceMint : COLORS.mutedSlate }}>Badges (4)</div>

          {badges.map((b, i) => {
            const bb = badgeBox(i);
            const unlocked = f >= lvlF + i * 16;
            const hov = hitTest(cur.x, cur.y, bb, 0);
            return (
              <div key={b.t} style={{ ...boxStyle(bb), borderRadius: 12, padding: 24, background: hov ? "rgba(0,184,121,0.20)" : unlocked ? "rgba(0,184,121,0.11)" : "rgba(6,11,9,0.58)", border: `1px solid ${hov ? COLORS.iceMint : unlocked ? "rgba(0,184,121,0.48)" : COLORS.lineSoft}`, opacity: unlocked ? 1 : 0.44 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div style={{ width: 12, height: 12, transform: "rotate(45deg)", background: unlocked ? COLORS.emerald : COLORS.mutedSlate }} />
                  <span style={{ fontFamily: FONTS.mono, fontSize: 10, color: unlocked ? COLORS.iceMint : COLORS.mutedSlate }}>{unlocked ? "UNLOCKED" : "LOCKED"}</span>
                </div>
                <div style={{ fontFamily: FONTS.display, fontSize: 22, fontWeight: 700, color: COLORS.silver, marginTop: 18 }}>{b.t}</div>
                <div style={{ fontFamily: FONTS.sans, fontSize: 13, color: COLORS.mutedSlate, marginTop: 8 }}>{b.d}</div>
              </div>
            );
          })}
        </AppShellV6>
      </CameraStageV6>
      <GlassTransitionVeil progress={clamp01(f / 20)} direction="in" />
    </AbsoluteFill>
  );
};

// -------------------- 6. REWARDS + FULL PROP-FIRM PAYOUT CERTIFICATE SPOTLIGHT --------------------
const REW_TABS = ["Trader Rewards", "Referral Earnings", "Creator Rewards", "Arena Campaigns"];
const rewTabBox = (i: number): Box => ({ x: MAIN.x + i * 246, y: MAIN.y, w: 234, h: 48 });
const REW_CARD: Box = { x: MAIN.x, y: MAIN.y + 68, w: 944, h: 520 };
const WITHDRAW_BTN: Box = { x: REW_CARD.x + 42, y: REW_CARD.y + 398, w: 280, h: 62 };
const REW_FEED: Box = { x: MAIN.x, y: MAIN.y + 608, w: 944, h: 266 };
const CLAIM_DRAWER: Box = { x: MAIN.x + 968, y: MAIN.y + 68, w: 540, h: 806 };

export const V6Rewards: React.FC<{
  dur: number;
  unlockF: number;
  withdrawF: number;
  refTabF: number;
  creTabF: number;
  campTabF: number;
  hideCert?: boolean;
}> = ({ dur, unlockF, withdrawF, refTabF, creTabF, campTabF, hideCert = false }) => {
  const f = useCurrentFrame();
  const exit = 1 - prog(f, dur - 18, dur, easeInOutCubic);

  const activeTab = f >= campTabF ? 3 : f >= creTabF ? 2 : f >= refTabF ? 1 : 0;
  const bal = 18.5 + prog(f, 20, unlockF, easeInOutCubic) * 6.5;
  const unl = bal >= 24.99;
  const dip = f >= withdrawF && f <= withdrawF + 10 ? Math.sin(((f - withdrawF) / 10) * Math.PI) : 0;

  // Certificate tucks smoothly right before clicking through Referral Earnings / Creator / Arena buckets!
  const tuckP = prog(f, refTabF - 24, refTabF, easeInOutCubic);

  const waypoints: CursorWaypoint[] = [
    { frame: Math.max(24, unlockF - 8), ...boxCenter(WITHDRAW_BTN), kind: "arrow", snapFrames: 20 },
    { frame: withdrawF, ...boxCenter(WITHDRAW_BTN), kind: "hand", click: true, snapFrames: 12 },
    { frame: refTabF, ...boxCenter(rewTabBox(1)), kind: "hand", click: true, snapFrames: 20 },
    { frame: creTabF, ...boxCenter(rewTabBox(2)), kind: "hand", click: true, snapFrames: 16 },
    { frame: campTabF, ...boxCenter(rewTabBox(3)), kind: "hand", click: true, snapFrames: 16 },
    { frame: dur - 14, ...boxCenter(navBox("competition")), kind: "hand", click: true, snapFrames: 22, arc: 40 },
  ];
  const cur = evalTrackingCursorV6(f, FPS, waypoints);

  const camSteps: CamStep[] = [
    { frame: 0, zoom: 1.0, fx: 960, fy: 540 },
    { frame: 20, zoom: 1.18, fx: 860, fy: 460 },
    { frame: withdrawF - 4, zoom: 1.0, fx: 960, fy: 540 },
  ];

  const tabMeta = [
    { label: "TRADER REWARDS", amt: `$${bal.toFixed(2)}`, sub: "Minimum withdrawal threshold: $25 USDC — not a guaranteed reward." },
    { label: "REFERRAL EARNINGS", amt: "Separate Pool", sub: "Earned from eligible referred trading volume — distinct from Trader Rewards." },
    { label: "CREATOR REWARDS", amt: "Separate Pool", sub: "Launchpad creator participation bucket — distinct from Trader Rewards." },
    { label: "ARENA CAMPAIGNS", amt: "Separate Pool", sub: "Funded USDC seasonal prizes — distinct from Trader Rewards." },
  ][activeTab];

  const events = [
    { label: "Eligible Spot Activity", d: "+$2.10", th: 0.2 },
    { label: "Eligible Spot Activity", d: "+$2.40", th: 0.55 },
    { label: "Eligible Spot Activity", d: "+$2.00", th: 0.92 },
  ].filter((e) => prog(f, 20, unlockF) >= e.th);

  const drawerOpen = f >= withdrawF;

  return (
    <AbsoluteFill style={{ opacity: exit }}>
      <ArchitecturalBackdrop plate="corridor" orientation="landscape" plateOpacity={0.32} gridOpacity={0.16} durationFrames={dur} />
      <CameraStageV6 frame={f} fps={FPS} steps={camSteps} cursor={cur}>
        <AppShellV6 activeNav="rewards" pageTitle="Rewards" pageSubtitle="DEDICATED REWARD BUCKETS · ILLUSTRATIVE" cursor={cur}>
          {REW_TABS.map((t, i) => {
            const b = rewTabBox(i);
            const act = activeTab === i;
            const hov = hitTest(cur.x, cur.y, b, 0);
            return (
              <div key={t} style={{ ...boxStyle(b), borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: FONTS.sans, fontSize: 14, fontWeight: act ? 600 : 400, background: act ? "rgba(0,184,121,0.18)" : hov ? "rgba(255,255,255,0.08)" : "rgba(17,26,23,0.72)", border: `1px solid ${act ? COLORS.emerald : COLORS.lineSoft}`, color: act ? COLORS.iceMint : COLORS.mutedSlate }}>
                {t}
              </div>
            );
          })}

          <PanelV6 box={REW_CARD} frame={f} accent={unl && activeTab === 0} style={{ padding: 42 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontFamily: FONTS.mono, fontSize: 13, letterSpacing: "0.2em", color: COLORS.emerald }}>{tabMeta.label}</span>
              <StatusTag label={activeTab === 0 ? (unl ? "THRESHOLD REACHED" : "ACCUMULATING") : "SEPARATE BUCKET"} tone={activeTab === 0 && unl ? "emerald" : "ice"} dot />
            </div>
            <div style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate, marginTop: 32 }}>{activeTab === 0 ? "CLAIMABLE BALANCE" : "ACCOUNTING STATUS"}</div>
            <div style={{ fontFamily: FONTS.display, fontSize: activeTab === 0 ? 92 : 60, fontWeight: 700, color: activeTab === 0 && unl ? COLORS.iceMint : COLORS.silver, lineHeight: 1.05, marginTop: 6 }}>
              {tabMeta.amt} {activeTab === 0 && <span style={{ fontSize: 28, fontWeight: 400, color: COLORS.mutedSlate }}>USDC</span>}
            </div>
            <div style={{ fontFamily: FONTS.sans, fontSize: 14, color: COLORS.mutedSlate, marginTop: 10 }}>{tabMeta.sub}</div>
            {activeTab === 0 && (
              <div style={{ marginTop: 28, width: "100%", height: 14, borderRadius: 7, background: "rgba(255,255,255,0.06)", overflow: "hidden" }}>
                <div style={{ width: `${clamp01(bal / 25) * 100}%`, height: "100%", background: `linear-gradient(90deg, ${COLORS.emerald}, ${COLORS.iceMint})` }} />
              </div>
            )}
          </PanelV6>

          <div style={{ ...boxStyle(WITHDRAW_BTN), borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", background: activeTab === 0 && unl ? (hitTest(cur.x, cur.y, WITHDRAW_BTN, 0) ? "#0FD18E" : COLORS.emerald) : "rgba(221,231,226,0.08)", color: activeTab === 0 && unl ? COLORS.obsidianDeep : COLORS.mutedSlate, fontFamily: FONTS.mono, fontSize: 15, fontWeight: 700, letterSpacing: "0.12em", transform: `scale(${1 - dip * 0.06})`, boxShadow: activeTab === 0 && unl ? "0 12px 28px rgba(0,184,121,0.34)" : "none" }}>
            {drawerOpen && activeTab === 0 ? "CERTIFICATE ISSUED" : "WITHDRAW REWARDS"}
          </div>

          <PanelV6 box={REW_FEED} frame={f} style={{ padding: 24 }}>
            <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate, letterSpacing: "0.14em", marginBottom: 12 }}>ELIGIBLE ACTIVITY CREDITS · ILLUSTRATIVE</div>
            {events.map((e, i) => (
              <div key={i} style={{ display: "flex", justifyContent: "space-between", padding: "12px 16px", marginBottom: 8, borderRadius: 8, background: "rgba(0,184,121,0.08)", border: "1px solid rgba(0,184,121,0.3)", fontFamily: FONTS.mono, fontSize: 13 }}>
                <span style={{ color: COLORS.silver }}>{e.label}</span>
                <span style={{ color: COLORS.iceMint, fontWeight: 600 }}>{e.d} USDC</span>
              </div>
            ))}
          </PanelV6>

          {/* Compact Right Preview (shows certificate reference after hero reveal tucks away!) */}
          <PanelV6 box={CLAIM_DRAWER} frame={f} accent={drawerOpen} style={{ padding: 32, opacity: drawerOpen ? 0.96 : 0.42 }}>
            <StatusTag label={drawerOpen ? "CERTIFICATE ISSUED" : "LOCKED BELOW $25"} tone={drawerOpen ? "emerald" : "muted"} dot />
            <div style={{ fontFamily: FONTS.display, fontSize: 30, fontWeight: 700, color: COLORS.silver, marginTop: 22 }}>Trader Rewards Payout</div>
            <div style={{ marginTop: 26, display: "flex", flexDirection: "column", gap: 13 }}>
              {[
                ["BUCKET", "Trader Rewards"],
                ["AMOUNT", drawerOpen ? "$25.00 USDC" : `$${bal.toFixed(2)} USDC`],
                ["REFERENCE", "HFN-DEMO-0142"],
                ["DESTINATION", "7xK2…9mPq (Solana)"],
              ].map(([k, v]) => (
                <div key={k} style={{ display: "flex", justifyContent: "space-between", padding: "14px 16px", borderRadius: 10, background: "rgba(6,11,9,0.72)", border: `1px solid ${COLORS.lineSoft}`, fontFamily: FONTS.mono, fontSize: 13 }}>
                  <span style={{ color: COLORS.mutedSlate }}>{k}</span>
                  <span style={{ color: COLORS.silver }}>{v}</span>
                </div>
              ))}
            </div>
            <div style={{ marginTop: 28, padding: "16px 20px", borderRadius: 10, background: drawerOpen ? "rgba(0,184,121,0.14)" : "rgba(255,255,255,0.03)", border: `1px solid ${drawerOpen ? COLORS.emerald : COLORS.lineSoft}`, fontFamily: FONTS.mono, fontSize: 12, color: drawerOpen ? COLORS.iceMint : COLORS.mutedSlate, textAlign: "center" }}>
              {drawerOpen ? "✓ ILLUSTRATIVE CERTIFICATE GENERATED" : "Reach $25 minimum withdrawal to unlock"}
            </div>
          </PanelV6>
        </AppShellV6>
      </CameraStageV6>

      {/* FULL PROP-FIRM-STYLE PAYOUT CERTIFICATE HERO REVEAL */}
      {!hideCert && <PayoutCertificateV6 frame={f} fps={FPS} openF={withdrawF + 4} tuckP={tuckP} recipient="@vex_desk" amount="$25.00" />}
      <GlassTransitionVeil progress={clamp01(f / 20)} direction="in" />
    </AbsoluteFill>
  );
};

// -------------------- 7. COMPETITION (REAL TROPHY PHOTO VIGNETTE) + REFERRALS (HALO RINGS) --------------------
export const V6Campaigns: React.FC<{ dur: number; referralsClickF: number }> = ({ dur, referralsClickF }) => {
  const f = useCurrentFrame();
  const exit = 1 - prog(f, dur - 18, dur, easeInOutCubic);
  const onRef = f >= referralsClickF;

  const waypoints: CursorWaypoint[] = [
    { frame: referralsClickF, ...boxCenter(navBox("referrals")), kind: "hand", click: true, snapFrames: 24, arc: 40 },
    { frame: Math.min(dur - 20, referralsClickF + 56), x: 1080, y: 540, kind: "arrow", snapFrames: 22 },
  ];
  const cur = evalTrackingCursorV6(f, FPS, waypoints);

  return (
    <AbsoluteFill style={{ opacity: exit }}>
      <ArchitecturalBackdrop plate="threshold" orientation="landscape" plateOpacity={0.28} gridOpacity={0.16} durationFrames={dur} />
      <CameraStageV6 frame={f} fps={FPS} steps={[{ frame: 0, zoom: 1.0, fx: 960, fy: 540 }]} cursor={cur}>
        <AppShellV6 activeNav={onRef ? "referrals" : "competition"} pageTitle={onRef ? "Referrals" : "Competition · Seasonal Winners"} pageSubtitle={onRef ? "ELIGIBLE VOLUME NETWORK · ILLUSTRATIVE" : "FUNDED USDC CAMPAIGN POOLS · ILLUSTRATIVE"} cursor={cur}>
          {!onRef ? (
            <>
              <PanelV6 box={{ x: MAIN.x, y: MAIN.y, w: 600, h: 874 }} frame={f} accent style={{ padding: 36, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
                <Img src={staticFile("brand/competition-trophy.jpg")} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", opacity: 0.22 }} />
                <div style={{ position: "absolute", inset: 0, background: "radial-gradient(circle at 50% 50%, rgba(0,184,121,0.12) 0%, rgba(6,11,9,0.88) 76%)" }} />
                <Img src={staticFile("plates/trophy_glass.png")} style={{ position: "relative", width: 390, height: 460, objectFit: "contain", filter: "drop-shadow(0 0 65px rgba(0,184,121,0.46))" }} />
                <div style={{ position: "relative", marginTop: 18, fontFamily: FONTS.mono, fontSize: 12, letterSpacing: "0.2em", color: COLORS.emerald }}>SEASON 01 · WINNER SPOTLIGHT</div>
              </PanelV6>
              <PanelV6 box={{ x: MAIN.x + 624, y: MAIN.y, w: 884, h: 874 }} frame={f} style={{ padding: 36 }}>
                <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                  <Img src={staticFile("brand/glyphs/hafnir-glyph_competition_on-dark.svg")} style={{ width: 28, height: 28, objectFit: "contain" }} />
                  <StatusTag label="CAMPAIGN WINNERS" tone="emerald" dot />
                  <StatusTag label="ILLUSTRATIVE" tone="muted" />
                </div>
                <div style={{ fontFamily: FONTS.display, fontSize: 54, fontWeight: 700, color: COLORS.silver, marginTop: 22 }}>@demo_champion</div>
                <div style={{ marginTop: 24, padding: "22px 24px", borderRadius: 12, background: "rgba(0,184,121,0.12)", border: `1px solid ${COLORS.emerald}` }}>
                  <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.emerald }}>USDC REWARDS</div>
                  <div style={{ fontFamily: FONTS.display, fontSize: 32, fontWeight: 600, color: COLORS.iceMint, marginTop: 4 }}>Campaign Pool Allocated</div>
                </div>
                <div style={{ marginTop: 28, display: "flex", flexDirection: "column", gap: 12 }}>
                  {[["#01", "@demo_champion", "1st Place Pool"], ["#02", "@kora_quant", "2nd Place Pool"], ["#03", "@soren_fx", "3rd Place Pool"]].map(([rk, nm, pool], i) => (
                    <div key={nm} style={{ display: "flex", justifyContent: "space-between", padding: "18px 22px", borderRadius: 10, background: i === 0 ? "rgba(0,184,121,0.1)" : "rgba(6,11,9,0.7)", border: `1px solid ${i === 0 ? COLORS.emerald : COLORS.lineSoft}`, fontFamily: FONTS.mono, fontSize: 15 }}>
                      <span style={{ color: i === 0 ? COLORS.iceMint : COLORS.mutedSlate }}>{rk} <strong style={{ color: COLORS.silver, marginLeft: 12 }}>{nm}</strong></span>
                      <span style={{ color: COLORS.emerald }}>{pool}</span>
                    </div>
                  ))}
                </div>
              </PanelV6>
            </>
          ) : (
            <PanelV6 box={MAIN} frame={f} accent style={{ padding: 28 }}>
              <Img src={staticFile("brand/portfolio-vault.jpg")} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", opacity: 0.14 }} />
              <div style={{ position: "relative", fontFamily: FONTS.mono, fontSize: 12, color: COLORS.emerald, letterSpacing: "0.16em" }}>REFERRAL NETWORK · ELIGIBLE TRADING VOLUME · ILLUSTRATIVE</div>
              <svg width={MAIN.w} height={MAIN.h} style={{ position: "absolute", left: 0, top: 0 }}>
                {/* Animated concentric halo rings */}
                {[180, 320, 460].map((rad, i) => (
                  <circle key={rad} cx={754} cy={460} r={rad} fill="none" stroke="rgba(0,184,121,0.12)" strokeWidth="1.2" strokeDasharray="6 8" opacity={0.6 + 0.3 * Math.sin(f * 0.03 + i)} />
                ))}
                {[[240, 260], [1260, 260], [220, 620], [1280, 620], [754, 190]].map(([nx, ny], i) => {
                  const p = (f * 0.02 + i * 0.2) % 1;
                  return (
                    <g key={i}>
                      <line x1={754} y1={460} x2={nx} y2={ny} stroke="rgba(0,184,121,0.58)" strokeWidth="2" />
                      <circle cx={nx + (754 - nx) * p} cy={ny + (460 - ny) * p} r="5.5" fill={COLORS.iceMint} />
                    </g>
                  );
                })}
              </svg>
              <div style={{ position: "absolute", left: 754 - 125, top: 460 - 38, width: 250, height: 76, borderRadius: 12, background: "rgba(0,184,121,0.24)", border: `2px solid ${COLORS.emerald}`, boxShadow: "0 0 36px rgba(0,184,121,0.28)", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: FONTS.display, fontSize: 22, fontWeight: 700, color: COLORS.silver }}>
                @demo_champion
              </div>
              {[[240, 260, "@invite_01"], [1260, 260, "@invite_02"], [220, 620, "@invite_03"], [1280, 620, "@invite_04"], [754, 190, "@invite_05"]].map(([nx, ny, lbl]) => (
                <div key={String(lbl)} style={{ position: "absolute", left: Number(nx) - 96, top: Number(ny) - 28, width: 192, height: 56, borderRadius: 10, background: "rgba(8,14,12,0.92)", border: `1px solid ${COLORS.line}`, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: FONTS.mono, fontSize: 13, color: COLORS.iceMint }}>
                  {lbl}
                </div>
              ))}
            </PanelV6>
          )}
        </AppShellV6>
      </CameraStageV6>
      <GlassTransitionVeil progress={clamp01(f / 20)} direction="in" />
    </AbsoluteFill>
  );
};

// -------------------- 8. 10-PILLAR ECOSYSTEM --------------------
const PILLARS = [
  ["Trading", 15, 28], ["Trenches", 12, 48], ["Launchpad", 16, 68], ["Arena", 36, 20], ["Campaigns", 64, 20],
  ["Identity", 85, 28], ["Progression", 88, 48], ["Trader Rewards", 84, 68], ["Referrals", 36, 80], ["Multi-Chain", 64, 80],
] as const;

export const V6Ecosystem: React.FC<{ dur: number }> = ({ dur }) => {
  const f = useCurrentFrame();
  const exit = 1 - prog(f, dur - 20, dur, easeInOutCubic);
  const s = spring({ frame: f, fps: FPS, config: { stiffness: 200, damping: 26 } });

  return (
    <AbsoluteFill style={{ opacity: exit }}>
      <ArchitecturalBackdrop plate="corridor" orientation="landscape" plateOpacity={0.44} gridOpacity={0.22} durationFrames={dur} />
      <AbsoluteFill style={{ transform: `scale(${1.06 - clamp01(s) * 0.06})` }}>
        <div style={{ position: "absolute", top: 48, left: 0, right: 0, textAlign: "center", fontFamily: FONTS.display, fontSize: 48, fontWeight: 600, color: COLORS.silver }}>
          Ten pillars. One architecture.
        </div>
        <svg width={1920} height={1080} style={{ position: "absolute", inset: 0 }}>
          {PILLARS.map(([name, lx, ly], i) => {
            const nx = (lx / 100) * 1920, ny = (ly / 100) * 1080;
            const pulse = (f * 0.018 + i * 0.1) % 1;
            return (
              <g key={name}>
                <line x1={960} y1={540} x2={nx} y2={ny} stroke="rgba(0,184,121,0.52)" strokeWidth="1.6" />
                <circle cx={nx + (960 - nx) * pulse} cy={ny + (540 - ny) * pulse} r="4.5" fill={COLORS.iceMint} />
              </g>
            );
          })}
        </svg>
        <div style={{ position: "absolute", left: 864, top: 444, width: 192, height: 192, borderRadius: 20, background: "linear-gradient(155deg, rgba(16,38,30,0.95), rgba(8,16,13,0.95))", border: `1px solid ${COLORS.emerald}`, boxShadow: "0 0 42px rgba(0,184,121,0.22)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 10 }}>
          <HafnirGateSymbol size={62} emeraldGlow={0.5} />
          <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.iceMint, letterSpacing: "0.2em" }}>HAFNIR</span>
        </div>
        {PILLARS.map(([name, lx, ly]) => (
          <div key={name} style={{ position: "absolute", left: (lx / 100) * 1920 - 96, top: (ly / 100) * 1080 - 28, width: 192, padding: "14px 12px", borderRadius: 12, background: "rgba(10,18,15,0.92)", border: "1px solid rgba(221,231,226,0.2)", textAlign: "center", fontFamily: FONTS.display, fontSize: 17, fontWeight: 600, color: COLORS.silver }}>
            {name}
          </div>
        ))}
        <div style={{ position: "absolute", bottom: 32, left: 0, right: 0, display: "flex", justifyContent: "center", gap: 14 }}>
          <StatusTag label="SOLANA" tone="emerald" dot />
          <StatusTag label="ROBINHOOD CHAIN" tone="ice" dot />
          <StatusTag label="HAFNIR CHAIN · COMING SOON" tone="amber" />
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

// -------------------- 9. FINALE --------------------
export const V6Finale: React.FC<{ dur: number }> = ({ dur }) => {
  const f = useCurrentFrame();
  const s = spring({ frame: f, fps: FPS, config: { stiffness: 240, damping: 26 } });
  const endFade = 1 - prog(f, dur - 28, dur, easeInOutCubic);

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.obsidianDeep, opacity: endFade }}>
      <AbsoluteFill style={{ opacity: 0.56 }}>
        <Img src={staticFile("plates/threshold_hero_16x9.png")} style={{ width: "100%", height: "100%", objectFit: "cover", filter: "blur(5px) brightness(0.45) contrast(1.06)" }} />
      </AbsoluteFill>
      <AbsoluteFill style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 22 }}>
        <div style={{ opacity: clamp01(s), transform: `scale(${0.92 + 0.08 * s})` }}>
          <HafnirLockupHorizontal scale={1.85} />
        </div>
        <div style={{ width: clamp01(s) * 180, height: 2, background: COLORS.emerald }} />
        <div style={{ opacity: clamp01(s), fontFamily: FONTS.mono, fontSize: 18, letterSpacing: "0.34em", color: COLORS.iceMint, paddingLeft: "0.34em" }}>SOVEREIGN BY DESIGN.</div>
        <div style={{ opacity: clamp01(s), marginTop: 6, padding: "12px 26px", borderRadius: 6, border: "1px solid rgba(0,184,121,0.46)", background: "rgba(9,17,14,0.8)", fontFamily: FONTS.mono, fontSize: 19, letterSpacing: "0.14em", color: COLORS.silver }}>app.hafnir.systems</div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
