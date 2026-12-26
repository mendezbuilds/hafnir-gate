import React from "react";
import { spring } from "remotion";
import { HafnirGateSymbol, HafnirWordmark } from "./BrandMark";
import { COLORS, FONTS, clamp01 } from "../lib/tokens";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const boxCenter = (b: Box, ox = 0, oy = 0) => ({
  x: b.x + b.w / 2 + ox,
  y: b.y + b.h / 2 + oy,
});

export const boxStyle = (b: Box): React.CSSProperties => ({
  position: "absolute",
  left: b.x,
  top: b.y,
  width: b.w,
  height: b.h,
});

export const hitTest = (px: number, py: number, b: Box, pad = 6) =>
  px >= b.x - pad && px <= b.x + b.w + pad && py >= b.y - pad && py <= b.y + b.h + pad;

// ---- EXACT PIXEL-LOCKED HAFNIR APP SHELL GEOMETRY (1920x1080) ----
export const WIN: Box = { x: 64, y: 48, w: 1792, h: 984 };
export const SIDEBAR: Box = { x: 64, y: 48, w: 236, h: 984 };
export const TOPBAR: Box = { x: 300, y: 48, w: 1556, h: 68 };
export const MAIN: Box = { x: 324, y: 136, w: 1508, h: 874 };

export type NavId =
  | "dashboard"
  | "trade"
  | "assets"
  | "trenches"
  | "perps"
  | "launchpad"
  | "create-token"
  | "arena"
  | "competition"
  | "portfolio"
  | "referrals"
  | "rewards"
  | "profile"
  | "activity"
  | "settings";

export const NAV_ITEMS: { id: NavId; label: string; badge?: string }[] = [
  { id: "dashboard", label: "Dashboard" },
  { id: "trade", label: "Trade" },
  { id: "assets", label: "Spots" },
  { id: "trenches", label: "Trenches" },
  { id: "perps", label: "Perps", badge: "Soon" },
  { id: "launchpad", label: "Launchpad" },
  { id: "create-token", label: "Create Token" },
  { id: "arena", label: "Arena" },
  { id: "competition", label: "Competition" },
  { id: "portfolio", label: "Portfolio" },
  { id: "referrals", label: "Referrals" },
  { id: "rewards", label: "Rewards" },
  { id: "profile", label: "Profile" },
  { id: "activity", label: "Activity" },
  { id: "settings", label: "Settings" },
];

export const navBox = (id: NavId): Box => {
  const idx = NAV_ITEMS.findIndex((n) => n.id === id);
  return { x: SIDEBAR.x + 14, y: SIDEBAR.y + 92 + idx * 50, w: SIDEBAR.w - 28, h: 44 };
};

export const CHAIN_SOL_BOX: Box = { x: 1330, y: 64, w: 108, h: 36 };
export const CHAIN_RH_BOX: Box = { x: 1446, y: 64, w: 148, h: 36 };
export const WALLET_BOX: Box = { x: 1612, y: 64, w: 220, h: 36 };

// ---- CURSOR & CAMERA TYPES ----
export type CursorKind = "arrow" | "hand" | "ibeam";

export interface CursorWaypoint {
  /** Frame when cursor arrives (and clicks if click=true). */
  frame: number;
  x?: number;
  y?: number;
  /** Optional dynamic resolver for tracking moving UI elements (e.g. climbing leaderboard row). */
  pos?: (f: number) => { x: number; y: number };
  kind?: CursorKind;
  click?: boolean;
  /** Frames before arrival to snap from previous waypoint. Default 20f (0.33s @ 60fps). */
  snapFrames?: number;
  /** Curve arc magnitude (0 = straight crisp tracking). */
  arc?: number;
}

export interface CamStep {
  frame: number;
  zoom: number;
  fx: number;
  fy: number;
}

const resolveWP = (wp: CursorWaypoint, f: number) =>
  wp.pos ? wp.pos(f) : { x: wp.x ?? 960, y: wp.y ?? 540 };

export interface CursorState {
  x: number;
  y: number;
  kind: CursorKind;
  pressing: number;
  rippleP: number;
  rx: number;
  ry: number;
  opacity: number;
}

/**
 * Pixel-locked tracking cursor solver (60fps native).
 * - Holds accurately on target (or dynamically tracks moving pos(f))
 * - Fast high-damping spring flicks between real UI boxes
 * - Subtle motion trail/ripple on every click
 */
export function evalTrackingCursor(
  frame: number,
  fps: number,
  waypoints: CursorWaypoint[],
): CursorState {
  if (waypoints.length === 0) {
    return { x: -200, y: -200, kind: "arrow", pressing: 0, rippleP: 0, rx: 0, ry: 0, opacity: 0 };
  }

  let { x: curX, y: curY } = resolveWP(waypoints[0], frame);
  let curKind: CursorKind = waypoints[0].kind ?? "arrow";
  const firstStart = waypoints[0].frame - (waypoints[0].snapFrames ?? 20);
  const opacity = frame < firstStart - 6 ? 0 : clamp01((frame - (firstStart - 6)) / 10);

  for (let i = 1; i < waypoints.length; i++) {
    const prev = waypoints[i - 1];
    const next = waypoints[i];
    const snap = next.snapFrames ?? 20;
    const startF = next.frame - snap;

    if (frame < startF) {
      // Continuously track previous waypoint (handles dynamic moving rows!)
      const pPos = resolveWP(prev, frame);
      curX = pPos.x;
      curY = pPos.y;
      curKind = prev.kind ?? "arrow";
      break;
    }

    const p0 = resolveWP(prev, frame);
    const p1 = resolveWP(next, frame);

    if (frame >= next.frame) {
      curX = p1.x;
      curY = p1.y;
      curKind = next.kind ?? "arrow";
      continue;
    }

    const s = spring({
      frame: Math.max(0, frame - startF),
      fps,
      config: { stiffness: 360, damping: 30, mass: 0.68 },
      durationInFrames: snap + 6,
    });
    const t = clamp01(s);
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy) || 1;
    const bend = next.arc ?? Math.min(34, len * 0.08);
    const cx = (p0.x + p1.x) * 0.5 + (-dy / len) * bend;
    const cy = (p0.y + p1.y) * 0.5 + (dx / len) * bend;
    const u = 1 - t;
    curX = u * u * p0.x + 2 * u * t * cx + t * t * p1.x;
    curY = u * u * p0.y + 2 * u * t * cy + t * t * p1.y;
    curKind = t > 0.6 ? (next.kind ?? "arrow") : (prev.kind ?? "arrow");
    break;
  }

  let pressing = 0;
  let rippleP = 0;
  let rx = curX;
  let ry = curY;
  for (const w of waypoints) {
    if (!w.click) continue;
    const df = frame - w.frame;
    if (df >= -2 && df <= 9) {
      pressing = Math.max(pressing, Math.sin(clamp01((df + 2) / 11) * Math.PI));
    }
    if (df >= 0 && df <= 22) {
      const wp = resolveWP(w, w.frame);
      rippleP = df / 22;
      rx = wp.x;
      ry = wp.y;
    }
  }

  return { x: curX, y: curY, kind: curKind, pressing, rippleP, rx, ry, opacity };
}

export function evalCameraV5(frame: number, fps: number, steps: CamStep[], w = 1920, h = 1080) {
  if (steps.length === 0) return { zoom: 1, tx: 0, ty: 0 };
  let zoom = steps[0].zoom;
  let fx = steps[0].fx;
  let fy = steps[0].fy;
  for (let i = 1; i < steps.length; i++) {
    const prev = steps[i - 1];
    const next = steps[i];
    if (frame < next.frame) break;
    const s = spring({
      frame: frame - next.frame,
      fps,
      config: { stiffness: 230, damping: 28, mass: 0.9 },
    });
    zoom = prev.zoom + (next.zoom - prev.zoom) * s;
    fx = prev.fx + (next.fx - prev.fx) * s;
    fy = prev.fy + (next.fy - prev.fy) * s;
  }
  let tx = w / 2 - fx * zoom;
  let ty = h / 2 - fy * zoom;
  tx = Math.min(0, Math.max(w - w * zoom, tx));
  ty = Math.min(0, Math.max(h - h * zoom, ty));
  return { zoom, tx, ty };
}

// ---- CURSOR GLYPH ----
export const CursorOverlayV5: React.FC<{ cur: CursorState }> = ({ cur }) => {
  if (cur.opacity <= 0.01) return null;
  const cScale = 1 - cur.pressing * 0.16;
  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 120, opacity: cur.opacity }}>
      {cur.rippleP > 0 && cur.rippleP < 1 && (
        <>
          <div
            style={{
              position: "absolute",
              left: cur.rx - 28,
              top: cur.ry - 28,
              width: 56,
              height: 56,
              borderRadius: "50%",
              border: `2.5px solid ${COLORS.emerald}`,
              background: "rgba(0,184,121,0.16)",
              transform: `scale(${0.2 + cur.rippleP * 1.45})`,
              opacity: (1 - cur.rippleP) * 0.95,
            }}
          />
          <div
            style={{
              position: "absolute",
              left: cur.rx - 12,
              top: cur.ry - 12,
              width: 24,
              height: 24,
              borderRadius: "50%",
              border: `1.5px solid ${COLORS.iceMint}`,
              transform: `scale(${0.3 + cur.rippleP * 1.1})`,
              opacity: (1 - cur.rippleP) * 0.7,
            }}
          />
        </>
      )}
      <div
        style={{
          position: "absolute",
          left: cur.x,
          top: cur.y,
          transform: `translate(${cur.kind === "ibeam" ? "-12px, -16px" : cur.kind === "hand" ? "-13px, -3px" : "-4px, -3px"}) scale(${cScale})`,
          filter: "drop-shadow(0 6px 12px rgba(0,0,0,0.82))",
        }}
      >
        {cur.kind === "ibeam" ? (
          <svg width="24" height="32" viewBox="0 0 24 32" fill="none">
            <path d="M7 3H17M12 3V29M7 29H17" stroke={COLORS.obsidianDeep} strokeWidth="4.8" strokeLinecap="round" />
            <path d="M7 3H17M12 3V29M7 29H17" stroke={COLORS.iceMint} strokeWidth="2.3" strokeLinecap="round" />
          </svg>
        ) : cur.kind === "hand" ? (
          <svg width="34" height="36" viewBox="0 0 34 36" fill="none">
            <path
              d="M12.5 14V4.8C12.5 3.3 13.7 2.2 15.1 2.2C16.5 2.2 17.7 3.3 17.7 4.8V13.4H19.4C21.2 13.4 22.3 14.3 22.7 15.3H24.2C25.9 15.3 27 16.4 27 17.9V18.8H27.8C29.4 18.8 30.5 19.9 30.5 21.6V26.2C30.5 30.8 26.8 34 21.7 34H15.8C11.9 34 9.5 31.8 7.6 28.4L3.8 21.4C3 19.9 3.6 18.1 5 17.3C6.3 16.6 8 17 8.9 18.3L12.5 23.2V14Z"
              fill={COLORS.silver}
              stroke={COLORS.obsidianDeep}
              strokeWidth="2.3"
              strokeLinejoin="round"
            />
          </svg>
        ) : (
          <svg width="30" height="34" viewBox="0 0 30 34" fill="none">
            <path d="M4 3L25 16.8L15.4 18.8L11.2 28L4 3Z" fill={COLORS.silver} stroke={COLORS.obsidianDeep} strokeWidth="2.5" strokeLinejoin="round" />
          </svg>
        )}
      </div>
    </div>
  );
};

// ---- REAL HAFNIR APP SHELL FRAME ----
const NAV_DOT_GLYPH = (active: boolean, soon?: boolean) => (
  <span
    style={{
      width: 7,
      height: 7,
      borderRadius: 2,
      transform: "rotate(45deg)",
      background: active ? COLORS.emerald : soon ? COLORS.signalAmber : "rgba(221,231,226,0.28)",
      flexShrink: 0,
    }}
  />
);

export const AppShellV5: React.FC<{
  activeNav: NavId;
  pageTitle: string;
  pageSubtitle: string;
  activeChain?: "solana" | "rh";
  cursor: CursorState;
  children: React.ReactNode;
}> = ({ activeNav, pageTitle, pageSubtitle, activeChain = "solana", cursor, children }) => {
  return (
    <>
      {/* Outer App Shell Window */}
      <div
        style={{
          ...boxStyle(WIN),
          borderRadius: 18,
          background: "linear-gradient(160deg, rgba(14,24,20,0.94) 0%, rgba(7,12,11,0.96) 100%)",
          border: "1px solid rgba(221,231,226,0.16)",
          boxShadow: "0 40px 100px rgba(0,0,0,0.78), inset 0 1px 0 rgba(238,250,245,0.2)",
          pointerEvents: "none",
        }}
      />

      {/* Sidebar background */}
      <div
        style={{
          ...boxStyle(SIDEBAR),
          borderTopLeftRadius: 18,
          borderBottomLeftRadius: 18,
          background: "rgba(6,11,10,0.88)",
          borderRight: `1px solid ${COLORS.lineSoft}`,
        }}
      />

      {/* Brand lockup inside Sidebar */}
      <div
        style={{
          position: "absolute",
          left: SIDEBAR.x + 22,
          top: SIDEBAR.y + 24,
          display: "flex",
          alignItems: "center",
          gap: 10,
        }}
      >
        <HafnirGateSymbol size={28} emeraldGlow={0.3} />
        <HafnirWordmark width={116} />
      </div>

      {/* Exact Sidebar Nav Items (hover + active respond to cursor!) */}
      {NAV_ITEMS.map((item) => {
        const b = navBox(item.id);
        const isActive = item.id === activeNav;
        const hovered = hitTest(cursor.x, cursor.y, b, 0);
        return (
          <div
            key={item.id}
            style={{
              ...boxStyle(b),
              borderRadius: 9,
              padding: "0 14px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              background: isActive
                ? "rgba(0,184,121,0.16)"
                : hovered
                  ? "rgba(221,231,226,0.08)"
                  : "transparent",
              border: `1px solid ${isActive ? "rgba(0,184,121,0.48)" : hovered ? "rgba(221,231,226,0.18)" : "transparent"}`,
              boxShadow: isActive ? "inset 3px 0 0 #00B879" : "none",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 11 }}>
              {NAV_DOT_GLYPH(isActive, Boolean(item.badge))}
              <span
                style={{
                  fontFamily: FONTS.sans,
                  fontSize: 14,
                  fontWeight: isActive ? 600 : 400,
                  color: isActive ? COLORS.iceMint : hovered ? COLORS.silver : COLORS.mutedSlate,
                }}
              >
                {item.label}
              </span>
            </div>
            {item.badge && (
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 9,
                  letterSpacing: "0.08em",
                  color: COLORS.signalAmber,
                  border: `1px solid rgba(224,166,58,0.42)`,
                  borderRadius: 4,
                  padding: "1px 5px",
                }}
              >
                {item.badge.toUpperCase()}
              </span>
            )}
          </div>
        );
      })}

      {/* Wallet status footer in Sidebar */}
      <div
        style={{
          position: "absolute",
          left: SIDEBAR.x + 14,
          top: SIDEBAR.y + SIDEBAR.h - 68,
          width: SIDEBAR.w - 28,
          height: 52,
          borderRadius: 10,
          background: "rgba(17,26,23,0.72)",
          border: `1px solid ${COLORS.lineSoft}`,
          padding: "8px 12px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          gap: 2,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 6, height: 6, borderRadius: "50%", background: COLORS.emerald }} />
          <span style={{ fontFamily: FONTS.mono, fontSize: 10, color: COLORS.emerald, letterSpacing: "0.1em" }}>
            NON-CUSTODIAL
          </span>
        </div>
        <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.silver }}>
          7xK2…9mPq · Phantom
        </span>
      </div>

      {/* Topbar */}
      <div
        style={{
          ...boxStyle(TOPBAR),
          borderBottom: `1px solid ${COLORS.lineSoft}`,
          background: "rgba(8,14,12,0.72)",
          borderTopRightRadius: 18,
        }}
      />
      <div style={{ position: "absolute", left: TOPBAR.x + 26, top: TOPBAR.y + 12 }}>
        <div style={{ fontFamily: FONTS.display, fontSize: 20, fontWeight: 600, color: COLORS.silver, lineHeight: 1.15 }}>
          {pageTitle}
        </div>
        <div style={{ fontFamily: FONTS.mono, fontSize: 10, color: COLORS.mutedSlate, letterSpacing: "0.1em", marginTop: 2 }}>
          {pageSubtitle}
        </div>
      </div>

      {/* Chain switcher pills (exact hit-tested boxes) */}
      <div
        style={{
          ...boxStyle(CHAIN_SOL_BOX),
          borderRadius: 8,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 7,
          background: activeChain === "solana" ? "rgba(0,184,121,0.18)" : hitTest(cursor.x, cursor.y, CHAIN_SOL_BOX, 0) ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.03)",
          border: `1px solid ${activeChain === "solana" ? COLORS.emerald : COLORS.lineSoft}`,
          fontFamily: FONTS.mono,
          fontSize: 11,
          color: activeChain === "solana" ? COLORS.iceMint : COLORS.mutedSlate,
        }}
      >
        <span style={{ width: 6, height: 6, borderRadius: "50%", background: COLORS.emerald }} />
        SOLANA
      </div>

      <div
        style={{
          ...boxStyle(CHAIN_RH_BOX),
          borderRadius: 8,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 7,
          background: activeChain === "rh" ? "rgba(185,245,222,0.16)" : hitTest(cursor.x, cursor.y, CHAIN_RH_BOX, 0) ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.03)",
          border: `1px solid ${activeChain === "rh" ? COLORS.iceMint : COLORS.lineSoft}`,
          fontFamily: FONTS.mono,
          fontSize: 11,
          color: activeChain === "rh" ? COLORS.iceMint : COLORS.mutedSlate,
        }}
      >
        <span style={{ width: 6, height: 6, borderRadius: "50%", background: COLORS.iceMint }} />
        ROBINHOOD
      </div>

      {/* Connected Wallet pill */}
      <div
        style={{
          ...boxStyle(WALLET_BOX),
          borderRadius: 8,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 14px",
          background: "rgba(17,26,23,0.85)",
          border: `1px solid ${COLORS.line}`,
          fontFamily: FONTS.mono,
          fontSize: 11,
          color: COLORS.silver,
        }}
      >
        <span>7xK2…9mPq</span>
        <span style={{ color: COLORS.mutedSlate, fontSize: 10 }}>DEMO</span>
      </div>

      {/* Workspace Content */}
      {children}
    </>
  );
};

// Reusable panel card with crisp hairline bevel
export const PanelV5: React.FC<{
  box: Box;
  accent?: boolean;
  hovered?: boolean;
  focused?: boolean;
  style?: React.CSSProperties;
  children: React.ReactNode;
}> = ({ box, accent = false, hovered = false, focused = false, style, children }) => (
  <div
    style={{
      ...boxStyle(box),
      borderRadius: 14,
      background: accent
        ? "linear-gradient(155deg, rgba(16,38,30,0.92) 0%, rgba(8,16,13,0.94) 100%)"
        : "linear-gradient(155deg, rgba(16,26,23,0.88) 0%, rgba(8,14,12,0.92) 100%)",
      border: `1px solid ${
        focused
          ? COLORS.emerald
          : hovered
            ? "rgba(185,245,222,0.42)"
            : accent
              ? "rgba(0,184,121,0.45)"
              : "rgba(221,231,226,0.13)"
      }`,
      boxShadow: focused
        ? "0 0 0 2px rgba(0,184,121,0.22), 0 18px 40px rgba(0,0,0,0.48)"
        : "0 18px 44px rgba(0,0,0,0.48), inset 0 1px 0 rgba(238,250,245,0.12)",
      overflow: "hidden",
      ...style,
    }}
  >
    {children}
  </div>
);

export const CameraStageV5: React.FC<{
  frame: number;
  fps: number;
  steps: CamStep[];
  cursor: CursorState;
  children: React.ReactNode;
}> = ({ frame, fps, steps, cursor, children }) => {
  const cam = evalCameraV5(frame, fps, steps);
  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
      <div
        style={{
          position: "absolute",
          width: 1920,
          height: 1080,
          transformOrigin: "0 0",
          transform: `translate3d(${cam.tx.toFixed(2)}px, ${cam.ty.toFixed(2)}px, 0) scale(${cam.zoom.toFixed(4)})`,
        }}
      >
        {children}
        <CursorOverlayV5 cur={cursor} />
      </div>
    </div>
  );
};
