import React from "react";
import { COLORS, clamp01, easeInOutCubic } from "../lib/tokens";

export type CursorKind = "arrow" | "hand" | "ibeam";

export interface CursorWaypoint {
  frame: number;
  x: number; // px in composition space (1920x1080 or 1080x1920)
  y: number;
  kind?: CursorKind;
  arc?: number; // curved Bezier bend px (+ bends right/down, - bends left/up)
  click?: boolean; // triggers press dip + emerald ripple at this exact frame
}

export interface CameraKeyframe {
  frame: number;
  zoom: number; // 1.0 = full frame, 1.55 = tight zoom on control
  fx: number; // focal X in content px (center of zoomed viewport)
  fy: number; // focal Y in content px
}

/** Smoothly evaluates curved quadratic Bezier cursor position & click state. */
export function evalCursor(frame: number, waypoints: CursorWaypoint[]) {
  if (waypoints.length === 0) {
    return { x: -100, y: -100, kind: "arrow" as CursorKind, pressing: 0, rippleP: 0, rippleX: 0, rippleY: 0, visible: false };
  }

  let prev = waypoints[0];
  let next = waypoints[waypoints.length - 1];
  for (let i = 0; i < waypoints.length; i++) {
    if (frame <= waypoints[i].frame) {
      next = waypoints[i];
      prev = waypoints[Math.max(0, i - 1)];
      break;
    }
    prev = waypoints[i];
  }

  let x = next.x;
  let y = next.y;
  let kind: CursorKind = prev.kind ?? next.kind ?? "arrow";

  if (frame < waypoints[0].frame) {
    x = waypoints[0].x;
    y = waypoints[0].y;
    kind = waypoints[0].kind ?? "arrow";
  } else if (next.frame > prev.frame) {
    const t = easeInOutCubic(clamp01((frame - prev.frame) / (next.frame - prev.frame)));
    const mx = (prev.x + next.x) * 0.5;
    const my = (prev.y + next.y) * 0.5;
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    const bend = next.arc ?? Math.min(72, len * 0.14);
    const cx = mx + (-dy / len) * bend;
    const cy = my + (dx / len) * bend;
    // Quadratic Bezier
    const u = 1 - t;
    x = u * u * prev.x + 2 * u * t * cx + t * t * next.x;
    y = u * u * prev.y + 2 * u * t * cy + t * t * next.y;
    kind = t > 0.65 ? (next.kind ?? "arrow") : (prev.kind ?? "arrow");
  }

  // Click dip & emerald ripple ring across recent clicks
  let pressing = 0;
  let rippleP = 0;
  let rippleX = x;
  let rippleY = y;
  for (const wp of waypoints) {
    if (!wp.click) continue;
    const df = frame - wp.frame;
    if (df >= -2 && df <= 10) {
      pressing = Math.max(pressing, Math.sin(clamp01((df + 2) / 12) * Math.PI));
    }
    if (df >= 0 && df <= 24) {
      rippleP = df / 24;
      rippleX = wp.x;
      rippleY = wp.y;
    }
  }

  return { x, y, kind, pressing, rippleP, rippleX, rippleY, visible: true };
}

/** Smoothly evaluates virtual cameraman zoom & pan, clamped so no empty void ever shows. */
export function evalCamera(frame: number, kfs: CameraKeyframe[], width: number, height: number) {
  if (kfs.length === 0) return { zoom: 1, tx: 0, ty: 0 };
  let a = kfs[0];
  let b = kfs[kfs.length - 1];
  for (let i = 0; i < kfs.length; i++) {
    if (frame <= kfs[i].frame) {
      b = kfs[i];
      a = kfs[Math.max(0, i - 1)];
      break;
    }
    a = kfs[i];
  }
  const t = b.frame > a.frame ? easeInOutCubic(clamp01((frame - a.frame) / (b.frame - a.frame))) : 1;
  const zoom = a.zoom + (b.zoom - a.zoom) * t;
  const fx = a.fx + (b.fx - a.fx) * t;
  const fy = a.fy + (b.fy - a.fy) * t;

  // Desired translation so (fx, fy) sits near screen center
  let tx = width / 2 - fx * zoom;
  let ty = height / 2 - fy * zoom;

  // Clamp strictly inside canvas bounds
  const minTx = width - width * zoom;
  const minTy = height - height * zoom;
  tx = Math.min(0, Math.max(minTx, tx));
  ty = Math.min(0, Math.max(minTy, ty));
  return { zoom, tx, ty };
}

export const AnimatedCursor: React.FC<{
  frame: number;
  waypoints: CursorWaypoint[];
  opacity?: number;
}> = ({ frame, waypoints, opacity = 1 }) => {
  const c = evalCursor(frame, waypoints);
  if (!c.visible || opacity <= 0.01) return null;
  const scale = 1 - c.pressing * 0.16;

  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 50, opacity }}>
      {/* Expanding Emerald Click Ripple */}
      {c.rippleP > 0 && c.rippleP < 1 && (
        <div
          style={{
            position: "absolute",
            left: c.rippleX - 28,
            top: c.rippleY - 28,
            width: 56,
            height: 56,
            borderRadius: "50%",
            border: `2.5px solid ${COLORS.emerald}`,
            background: "rgba(0,184,121,0.14)",
            transform: `scale(${0.25 + c.rippleP * 1.45})`,
            opacity: (1 - c.rippleP) * 0.9,
          }}
        />
      )}

      {/* Cursor Glyph */}
      <div
        style={{
          position: "absolute",
          left: c.x,
          top: c.y,
          transform: `translate(${c.kind === "ibeam" ? "-12px, -16px" : "-4px, -3px"}) scale(${scale})`,
          filter: "drop-shadow(0 6px 12px rgba(0,0,0,0.68))",
        }}
      >
        {c.kind === "ibeam" ? (
          <svg width="24" height="32" viewBox="0 0 24 32" fill="none">
            <path
              d="M7 3H17M12 3V29M7 29H17"
              stroke={COLORS.obsidianDeep}
              strokeWidth="4.5"
              strokeLinecap="round"
            />
            <path
              d="M7 3H17M12 3V29M7 29H17"
              stroke={COLORS.iceMint}
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          </svg>
        ) : c.kind === "hand" ? (
          <svg width="34" height="36" viewBox="0 0 34 36" fill="none">
            <path
              d="M12.5 14V4.8C12.5 3.3 13.7 2.2 15.1 2.2C16.5 2.2 17.7 3.3 17.7 4.8V13.4H19.4C21.2 13.4 22.3 14.3 22.7 15.3H24.2C25.9 15.3 27 16.4 27 17.9V18.8H27.8C29.4 18.8 30.5 19.9 30.5 21.6V26.2C30.5 30.8 26.8 34 21.7 34H15.8C11.9 34 9.5 31.8 7.6 28.4L3.8 21.4C3 19.9 3.6 18.1 5 17.3C6.3 16.6 8 17 8.9 18.3L12.5 23.2V14Z"
              fill={COLORS.silver}
              stroke={COLORS.obsidianDeep}
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
          </svg>
        ) : (
          <svg width="30" height="34" viewBox="0 0 30 34" fill="none">
            <path
              d="M4 3L25 16.8L15.4 18.8L11.2 28L4 3Z"
              fill={COLORS.silver}
              stroke={COLORS.obsidianDeep}
              strokeWidth="2.4"
              strokeLinejoin="round"
            />
            <path
              d="M6.8 7.2L19.6 15.6L13.8 16.8L11.1 22.8L6.8 7.2Z"
              fill={COLORS.obsidian}
              opacity="0.16"
            />
          </svg>
        )}
      </div>
    </div>
  );
};

export const VirtualCamera: React.FC<{
  frame: number;
  keyframes: CameraKeyframe[];
  width: number;
  height: number;
  cursorWaypoints?: CursorWaypoint[];
  cursorOpacity?: number;
  children: React.ReactNode;
}> = ({ frame, keyframes, width, height, cursorWaypoints = [], cursorOpacity = 1, children }) => {
  const cam = evalCamera(frame, keyframes, width, height);
  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
      <div
        style={{
          position: "absolute",
          width,
          height,
          transformOrigin: "0 0",
          transform: `translate3d(${cam.tx}px, ${cam.ty}px, 0) scale(${cam.zoom})`,
        }}
      >
        {children}
        {cursorWaypoints.length > 0 && (
          <AnimatedCursor frame={frame} waypoints={cursorWaypoints} opacity={cursorOpacity} />
        )}
      </div>
    </div>
  );
};
