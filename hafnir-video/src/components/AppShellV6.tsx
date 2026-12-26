import React from "react";
import { Img, spring, staticFile } from "remotion";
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

// Official Brand Kit V2 SVG icon filenames mapped to every route!
export const NAV_ITEMS: { id: NavId; label: string; icon: string; badge?: string }[] = [
  { id: "dashboard", label: "Dashboard", icon: "layers" },
  { id: "trade", label: "Trade", icon: "swap" },
  { id: "assets", label: "Spots", icon: "spot" },
  { id: "trenches", label: "Trenches", icon: "search" },
  { id: "perps", label: "Perps", icon: "sliders", badge: "Soon" },
  { id: "launchpad", label: "Launchpad", icon: "launch" },
  { id: "create-token", label: "Create Token", icon: "arrow" },
  { id: "arena", label: "Arena", icon: "podium" },
  { id: "competition", label: "Competition", icon: "podium" },
  { id: "portfolio", label: "Portfolio", icon: "wallet" },
  { id: "referrals", label: "Referrals", icon: "network" },
  { id: "rewards", label: "Rewards", icon: "check" },
  { id: "profile", label: "Profile", icon: "key" },
  { id: "activity", label: "Activity", icon: "chain" },
  { id: "settings", label: "Settings", icon: "sliders" },
];

export const navBox = (id: NavId): Box => {
  const idx = NAV_ITEMS.findIndex((n) => n.id === id);
  return { x: SIDEBAR.x + 14, y: SIDEBAR.y + 92 + idx * 50, w: SIDEBAR.w - 28, h: 44 };
};

export const CHAIN_SOL_BOX: Box = { x: 1330, y: 64, w: 108, h: 36 };
export const CHAIN_RH_BOX: Box = { x: 1446, y: 64, w: 148, h: 36 };
export const WALLET_BOX: Box = { x: 1612, y: 64, w: 220, h: 36 };

// ---- CURSOR & CAMERA ----
export type CursorKind = "arrow" | "hand" | "ibeam";

export interface CursorWaypoint {
  frame: number;
  x?: number;
  y?: number;
  pos?: (f: number) => { x: number; y: number };
  kind?: CursorKind;
  click?: boolean;
  snapFrames?: number;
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
  /** Recent trail dots for crisp fast-flick emerald comet effect */
  trail: { x: number; y: number }[];
}

function evalRawPos(frame: number, fps: number, waypoints: CursorWaypoint[]) {
  if (waypoints.length === 0) return { x: -200, y: -200, kind: "arrow" as CursorKind, opacity: 0 };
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
  return { x: curX, y: curY, kind: curKind, opacity };
}

export function evalTrackingCursorV6(
  frame: number,
  fps: number,
  waypoints: CursorWaypoint[],
): CursorState {
  const cur = evalRawPos(frame, fps, waypoints);
  const trail: { x: number; y: number }[] = [];
  for (let k = 1; k <= 5; k++) {
    const prev = evalRawPos(Math.max(0, frame - k * 1.4), fps, waypoints);
    if (Math.hypot(prev.x - cur.x, prev.y - cur.y) > 8) {
      trail.push({ x: prev.x, y: prev.y });
    }
  }

  let pressing = 0;
  let rippleP = 0;
  let rx = cur.x;
  let ry = cur.y;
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
  return { ...cur, pressing, rippleP, rx, ry, trail };
}

export function evalCameraV6(frame: number, fps: number, steps: CamStep[], w = 1920, h = 1080) {
  if (steps.length === 0) return { zoom: 1, tx: 0, ty: 0 };
  let zoom = steps[0].zoom;
  let fx = steps[0].fx;
  let fy = steps[0].fy;
  for (let i = 1; i < steps.length; i++) {
    const prev = steps[i - 1];
    const next = steps[i];
    if (frame < next.frame) break;
    const s = spring({ frame: frame - next.frame, fps, config: { stiffness: 230, damping: 28, mass: 0.9 } });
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

export const CursorOverlayV6: React.FC<{ cur: CursorState }> = ({ cur }) => {
  if (cur.opacity <= 0.01) return null;
  const cScale = 1 - cur.pressing * 0.16;
  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 180, opacity: cur.opacity }}>
      {/* Faint emerald motion-comet trail ONLY during fast flicks */}
      {cur.trail.map((pt, i) => (
        <div
          key={i}
          style={{
            position: "absolute",
            left: pt.x - (6 - i * 0.8),
            top: pt.y - (6 - i * 0.8),
            width: (6 - i * 0.8) * 2,
            height: (6 - i * 0.8) * 2,
            borderRadius: "50%",
            background: i % 2 === 0 ? COLORS.emerald : COLORS.iceMint,
            opacity: (0.28 - i * 0.05) * cur.opacity,
          }}
        />
      ))}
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
              background: "rgba(0,184,121,0.18)",
              transform: `scale(${0.2 + cur.rippleP * 1.5})`,
              opacity: (1 - cur.rippleP) * 0.95,
            }}
          />
          <div
            style={{
              position: "absolute",
              left: cur.rx - 14,
              top: cur.ry - 14,
              width: 28,
              height: 28,
              borderRadius: "50%",
              border: `1.5px solid ${COLORS.iceMint}`,
              transform: `scale(${0.25 + cur.rippleP * 1.15})`,
              opacity: (1 - cur.rippleP) * 0.72,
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
          filter: "drop-shadow(0 6px 14px rgba(0,0,0,0.88))",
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

// ---- BRAND KIT V2 ICON HELPER ----
export const BrandIcon: React.FC<{ name: string; active?: boolean; size?: number }> = ({ name, active = false, size = 16 }) => (
  <Img
    src={staticFile(`brand/icons/${active ? "emerald" : "silver"}/hafnir-icon_${name}.svg`)}
    style={{ width: size, height: size, objectFit: "contain", opacity: active ? 1 : 0.56, flexShrink: 0 }}
  />
);

// ---- UPGRADED HAFNIR APP SHELL V6 (REAL BRAND KIT ICONS + SPECULAR BEVEL + AMBIENT FLOOR GLOW) ----
export const AppShellV6: React.FC<{
  activeNav: NavId;
  pageTitle: string;
  pageSubtitle: string;
  activeChain?: "solana" | "rh";
  cursor: CursorState;
  children: React.ReactNode;
}> = ({ activeNav, pageTitle, pageSubtitle, activeChain = "solana", cursor, children }) => {
  return (
    <>
      {/* Ambient emerald under-glow behind the window */}
      <div
        style={{
          position: "absolute",
          left: 160,
          right: 160,
          top: 90,
          bottom: 40,
          borderRadius: 48,
          background: "radial-gradient(ellipse 68% 58% at 50% 42%, rgba(0,184,121,0.14) 0%, transparent 72%)",
          pointerEvents: "none",
        }}
      />

      {/* Outer App Shell Window with crisp double specular rim */}
      <div
        style={{
          ...boxStyle(WIN),
          borderRadius: 18,
          background: "linear-gradient(158deg, rgba(16,28,24,0.95) 0%, rgba(7,12,11,0.97) 58%, rgba(4,9,8,0.98) 100%)",
          border: "1px solid rgba(221,231,226,0.20)",
          boxShadow:
            "0 44px 110px rgba(0,0,0,0.84), 0 0 0 1px rgba(0,184,121,0.08), inset 0 1px 0 rgba(242,252,248,0.28), inset 0 -1px 0 rgba(0,184,121,0.14)",
          pointerEvents: "none",
        }}
      />

      {/* Sidebar */}
      <div
        style={{
          ...boxStyle(SIDEBAR),
          borderTopLeftRadius: 18,
          borderBottomLeftRadius: 18,
          background: "linear-gradient(180deg, rgba(7,13,11,0.94) 0%, rgba(5,9,8,0.96) 100%)",
          borderRight: `1px solid ${COLORS.lineSoft}`,
        }}
      />

      <div style={{ position: "absolute", left: SIDEBAR.x + 22, top: SIDEBAR.y + 24, display: "flex", alignItems: "center", gap: 10 }}>
        <HafnirGateSymbol size={28} emeraldGlow={0.34} />
        <HafnirWordmark width={116} />
      </div>

      {/* Exact Sidebar Nav with REAL official Brand Kit V2 SVG icons */}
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
              padding: "0 13px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              background: isActive
                ? "linear-gradient(90deg, rgba(0,184,121,0.20) 0%, rgba(0,184,121,0.08) 100%)"
                : hovered
                  ? "rgba(221,231,226,0.08)"
                  : "transparent",
              border: `1px solid ${isActive ? "rgba(0,184,121,0.5)" : hovered ? "rgba(185,245,222,0.22)" : "transparent"}`,
              boxShadow: isActive ? "inset 3px 0 0 #00B879, 0 4px 16px rgba(0,184,121,0.12)" : "none",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <BrandIcon name={item.icon} active={isActive || hovered} size={15} />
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
              <span style={{ fontFamily: FONTS.mono, fontSize: 9, letterSpacing: "0.08em", color: COLORS.signalAmber, border: "1px solid rgba(224,166,58,0.44)", borderRadius: 4, padding: "1px 5px" }}>
                {item.badge.toUpperCase()}
              </span>
            )}
          </div>
        );
      })}

      {/* Wallet footer */}
      <div style={{ position: "absolute", left: SIDEBAR.x + 14, top: SIDEBAR.y + SIDEBAR.h - 68, width: SIDEBAR.w - 28, height: 52, borderRadius: 10, background: "linear-gradient(135deg, rgba(16,28,24,0.85), rgba(8,14,12,0.9))", border: `1px solid ${COLORS.lineSoft}`, padding: "8px 12px", display: "flex", alignItems: "center", gap: 10 }}>
        <BrandIcon name="wallet" active size={16} />
        <div>
          <div style={{ fontFamily: FONTS.mono, fontSize: 9, color: COLORS.emerald, letterSpacing: "0.12em" }}>NON-CUSTODIAL</div>
          <div style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.silver }}>7xK2…9mPq</div>
        </div>
      </div>

      {/* Topbar with subtle highlight hairline */}
      <div
        style={{
          ...boxStyle(TOPBAR),
          borderBottom: `1px solid ${COLORS.lineSoft}`,
          background: "linear-gradient(90deg, rgba(9,16,14,0.88) 0%, rgba(12,24,20,0.78) 50%, rgba(9,16,14,0.88) 100%)",
          borderTopRightRadius: 18,
        }}
      />
      <div style={{ position: "absolute", left: TOPBAR.x + 26, top: TOPBAR.y + 12 }}>
        <div style={{ fontFamily: FONTS.display, fontSize: 20, fontWeight: 600, color: COLORS.silver, lineHeight: 1.15 }}>{pageTitle}</div>
        <div style={{ fontFamily: FONTS.mono, fontSize: 10, color: COLORS.mutedSlate, letterSpacing: "0.1em", marginTop: 2 }}>{pageSubtitle}</div>
      </div>

      <div style={{ ...boxStyle(CHAIN_SOL_BOX), borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", gap: 7, background: activeChain === "solana" ? "rgba(0,184,121,0.18)" : hitTest(cursor.x, cursor.y, CHAIN_SOL_BOX, 0) ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.03)", border: `1px solid ${activeChain === "solana" ? COLORS.emerald : COLORS.lineSoft}`, fontFamily: FONTS.mono, fontSize: 11, color: activeChain === "solana" ? COLORS.iceMint : COLORS.mutedSlate }}>
        <span style={{ width: 6, height: 6, borderRadius: "50%", background: COLORS.emerald }} />
        SOLANA
      </div>

      <div style={{ ...boxStyle(CHAIN_RH_BOX), borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", gap: 7, background: activeChain === "rh" ? "rgba(185,245,222,0.16)" : hitTest(cursor.x, cursor.y, CHAIN_RH_BOX, 0) ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.03)", border: `1px solid ${activeChain === "rh" ? COLORS.iceMint : COLORS.lineSoft}`, fontFamily: FONTS.mono, fontSize: 11, color: activeChain === "rh" ? COLORS.iceMint : COLORS.mutedSlate }}>
        <span style={{ width: 6, height: 6, borderRadius: "50%", background: COLORS.iceMint }} />
        ROBINHOOD
      </div>

      <div style={{ ...boxStyle(WALLET_BOX), borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 14px", background: "rgba(17,26,23,0.88)", border: `1px solid ${COLORS.line}`, fontFamily: FONTS.mono, fontSize: 11, color: COLORS.silver }}>
        <span>7xK2…9mPq</span>
        <span style={{ color: COLORS.emerald, fontSize: 9 }}>DEMO</span>
      </div>

      {children}
    </>
  );
};

// Upgraded Panel with specular inner highlight, sheen sweep, & optional focus dim!
export const PanelV6: React.FC<{
  box: Box;
  frame?: number;
  sheenOffset?: number;
  accent?: boolean;
  hovered?: boolean;
  focused?: boolean;
  dim?: number;
  style?: React.CSSProperties;
  children: React.ReactNode;
}> = ({ box, frame = 0, sheenOffset = 0, accent = false, hovered = false, focused = false, dim = 0, style, children }) => {
  const ph = ((frame + sheenOffset) % 300) / 300;
  const sx = -55 + ph * 210;
  return (
    <div
      style={{
        ...boxStyle(box),
        borderRadius: 14,
        background: accent
          ? "linear-gradient(155deg, rgba(18,44,35,0.94) 0%, rgba(8,16,13,0.96) 56%, rgba(5,11,9,0.97) 100%)"
          : "linear-gradient(155deg, rgba(17,28,24,0.90) 0%, rgba(8,14,12,0.94) 56%, rgba(5,10,9,0.96) 100%)",
        border: `1px solid ${
          focused
            ? COLORS.emerald
            : hovered
              ? "rgba(185,245,222,0.46)"
              : accent
                ? "rgba(0,184,121,0.50)"
                : "rgba(221,231,226,0.15)"
        }`,
        boxShadow: focused
          ? "0 0 0 2px rgba(0,184,121,0.24), 0 24px 52px rgba(0,0,0,0.58), inset 0 1px 0 rgba(235,250,244,0.24)"
          : "0 20px 46px rgba(0,0,0,0.52), inset 0 1px 0 rgba(238,250,245,0.16), inset 0 -1px 0 rgba(0,184,121,0.08)",
        overflow: "hidden",
        opacity: 1 - dim,
        ...style,
      }}
    >
      {/* Subtle diagonal glass sheen sweep */}
      <div
        style={{
          position: "absolute",
          top: "-45%",
          bottom: "-45%",
          left: `${sx}%`,
          width: "22%",
          transform: "rotate(22deg)",
          background: "linear-gradient(90deg, rgba(185,245,222,0) 0%, rgba(255,255,255,0.045) 50%, rgba(0,184,121,0) 100%)",
          pointerEvents: "none",
        }}
      />
      {accent && (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: 2,
            background: `linear-gradient(90deg, transparent 0%, rgba(0,184,121,0.55) 35%, ${COLORS.iceMint} 50%, rgba(0,184,121,0.55) 65%, transparent 100%)`,
            pointerEvents: "none",
          }}
        />
      )}
      {children}
    </div>
  );
};

export const CameraStageV6: React.FC<{
  frame: number;
  fps: number;
  steps: CamStep[];
  cursor: CursorState;
  children: React.ReactNode;
}> = ({ frame, fps, steps, cursor, children }) => {
  const cam = evalCameraV6(frame, fps, steps);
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
        <CursorOverlayV6 cur={cursor} />
      </div>
    </div>
  );
};
