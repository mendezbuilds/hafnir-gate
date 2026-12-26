import React from "react";
import { spring } from "remotion";
import { COLORS, clamp01 } from "../lib/tokens";

export type CursorKindV4 = "arrow" | "hand" | "ibeam";

export interface CursorAction {
  /** Frame when cursor arrives & optionally clicks. It stays STILL until (frame - snapFrames). */
  frame: number;
  x: number;
  y: number;
  kind?: CursorKindV4;
  click?: boolean;
  /** Number of frames before arrival to begin the snappy spring flick (default 22f = 0.36s @ 60fps) */
  snapFrames?: number;
  arc?: number;
  /** Hide cursor smoothly after this action (e.g. while reading/typing) */
  hideAfter?: number;
}

export interface CamStep {
  frame: number;
  zoom: number;
  fx: number;
  fy: number;
}

/**
 * Industry-standard Hold -> Fast-Snap -> Click -> Rest cursor solver (60fps native).
 * Zero slow drifting across dead time!
 */
export function evalHoldSnapCursor(frame: number, fps: number, actions: CursorAction[]) {
  if (actions.length === 0) {
    return { x: -200, y: -200, kind: "arrow" as CursorKindV4, pressing: 0, rippleP: 0, rx: 0, ry: 0, opacity: 0 };
  }

  let curX = actions[0].x;
  let curY = actions[0].y;
  let curKind: CursorKindV4 = actions[0].kind ?? "arrow";
  let opacity = 0;

  // Appear smoothly just before the first action
  const firstStart = actions[0].frame - (actions[0].snapFrames ?? 22);
  if (frame < firstStart - 8) {
    opacity = 0;
  } else if (frame < firstStart + 10) {
    opacity = clamp01((frame - (firstStart - 8)) / 14);
  } else {
    opacity = 1;
  }

  for (let i = 1; i < actions.length; i++) {
    const prev = actions[i - 1];
    const next = actions[i];
    const snap = next.snapFrames ?? 22;
    const startF = next.frame - snap;

    if (frame < startF) {
      // HOLD completely still on previous target (optional hideAfter fade)
      if (prev.hideAfter !== undefined && frame > prev.frame + prev.hideAfter) {
        opacity = Math.max(0, 1 - (frame - (prev.frame + prev.hideAfter)) / 14);
      }
      break;
    }

    // Re-appear smoothly if previously hidden
    if (prev.hideAfter !== undefined) {
      opacity = Math.min(1, opacity + clamp01((frame - startF) / 8));
    } else {
      opacity = 1;
    }

    // Fast high-damping spring snap from prev -> next!
    const s = spring({
      frame: Math.max(0, frame - startF),
      fps,
      config: { stiffness: 320, damping: 28, mass: 0.72 },
      durationInFrames: snap + 6,
    });
    const t = clamp01(s);
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    const bend = next.arc ?? Math.min(54, len * 0.12);
    const cx = (prev.x + next.x) * 0.5 + (-dy / len) * bend;
    const cy = (prev.y + next.y) * 0.5 + (dx / len) * bend;
    const u = 1 - t;
    curX = u * u * prev.x + 2 * u * t * cx + t * t * next.x;
    curY = u * u * prev.y + 2 * u * t * cy + t * t * next.y;
    curKind = t > 0.55 ? (next.kind ?? "arrow") : (prev.kind ?? "arrow");

    if (frame <= next.frame + (next.hideAfter ?? 99999)) {
      if (next.hideAfter !== undefined && frame > next.frame + next.hideAfter) {
        opacity = Math.max(0, 1 - (frame - (next.frame + next.hideAfter)) / 14);
      }
      if (frame < next.frame) break;
    }
  }

  // Last action hideAfter
  const last = actions[actions.length - 1];
  if (frame > last.frame && last.hideAfter !== undefined && frame > last.frame + last.hideAfter) {
    opacity = Math.max(0, 1 - (frame - (last.frame + last.hideAfter)) / 14);
  }

  // Crisp tactile click dip (5 frames) + emerald ripple (18 frames = 0.30s @ 60fps)
  let pressing = 0;
  let rippleP = 0;
  let rx = curX;
  let ry = curY;
  for (const a of actions) {
    if (!a.click) continue;
    const df = frame - a.frame;
    if (df >= -2 && df <= 8) {
      pressing = Math.max(pressing, Math.sin(clamp01((df + 2) / 10) * Math.PI));
    }
    if (df >= 0 && df <= 20) {
      rippleP = df / 20;
      rx = a.x;
      ry = a.y;
    }
  }

  return { x: curX, y: curY, kind: curKind, pressing, rippleP, rx, ry, opacity };
}

/** High-damping spring virtual cameraman (crisp ~0.35s snap, rock-steady hold). */
export function evalSpringCamera(frame: number, fps: number, steps: CamStep[], w: number, h: number) {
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
      config: { stiffness: 250, damping: 27, mass: 0.85 },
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

export const SpringCameraV4: React.FC<{
  frame: number;
  fps: number;
  steps: CamStep[];
  actions?: CursorAction[];
  w?: number;
  h?: number;
  children: React.ReactNode;
}> = ({ frame, fps, steps, actions = [], w = 1920, h = 1080, children }) => {
  const cam = evalSpringCamera(frame, fps, steps, w, h);
  const cur = evalHoldSnapCursor(frame, fps, actions);
  const cScale = 1 - cur.pressing * 0.16;

  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
      <div
        style={{
          position: "absolute",
          width: w,
          height: h,
          transformOrigin: "0 0",
          transform: `translate3d(${cam.tx}px, ${cam.ty}px, 0) scale(${cam.zoom})`,
        }}
      >
        {children}

        {cur.opacity > 0.01 && (
          <div style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 60, opacity: cur.opacity }}>
            {cur.rippleP > 0 && cur.rippleP < 1 && (
              <div
                style={{
                  position: "absolute",
                  left: cur.rx - 30,
                  top: cur.ry - 30,
                  width: 60,
                  height: 60,
                  borderRadius: "50%",
                  border: `2.5px solid ${COLORS.emerald}`,
                  background: "rgba(0,184,121,0.16)",
                  transform: `scale(${0.22 + cur.rippleP * 1.55})`,
                  opacity: (1 - cur.rippleP) * 0.92,
                }}
              />
            )}
            <div
              style={{
                position: "absolute",
                left: cur.x,
                top: cur.y,
                transform: `translate(${cur.kind === "ibeam" ? "-12px, -16px" : "-4px, -3px"}) scale(${cScale})`,
                filter: "drop-shadow(0 6px 12px rgba(0,0,0,0.72))",
              }}
            >
              {cur.kind === "ibeam" ? (
                <svg width="24" height="32" viewBox="0 0 24 32" fill="none">
                  <path d="M7 3H17M12 3V29M7 29H17" stroke={COLORS.obsidianDeep} strokeWidth="4.6" strokeLinecap="round" />
                  <path d="M7 3H17M12 3V29M7 29H17" stroke={COLORS.iceMint} strokeWidth="2.2" strokeLinecap="round" />
                </svg>
              ) : cur.kind === "hand" ? (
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
                  <path d="M4 3L25 16.8L15.4 18.8L11.2 28L4 3Z" fill={COLORS.silver} stroke={COLORS.obsidianDeep} strokeWidth="2.4" strokeLinejoin="round" />
                </svg>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

/**
 * Staggered gentle 3D floating idle animation wrapper (gives cards & artifacts living weight).
 */
export const FloatLayer: React.FC<{
  frame: number;
  phase?: number;
  ampY?: number;
  ampRot?: number;
  speed?: number;
  style?: React.CSSProperties;
  children: React.ReactNode;
}> = ({ frame, phase = 0, ampY = 7, ampRot = 1.4, speed = 0.028, style, children }) => {
  const dy = Math.sin(frame * speed + phase) * ampY;
  const rx = Math.cos(frame * speed * 0.8 + phase) * ampRot;
  const ry = Math.sin(frame * speed * 0.65 + phase + 0.9) * (ampRot * 1.15);
  return (
    <div
      style={{
        transform: `perspective(1350px) translate3d(0, ${dy.toFixed(2)}px, 0) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`,
        ...style,
      }}
    >
      {children}
    </div>
  );
};

/**
 * Ultra-crisp, fast-rendering liquid-glass card (avoids heavy nested blur lag at 60fps).
 */
export const GlassV4: React.FC<{
  frame: number;
  sheenOffset?: number;
  tintEmerald?: number;
  style?: React.CSSProperties;
  children: React.ReactNode;
}> = ({ frame, sheenOffset = 0, tintEmerald = 0.05, style, children }) => {
  const ph = ((frame + sheenOffset) % 240) / 240;
  const sx = -55 + ph * 210;
  return (
    <div
      style={{
        position: "relative",
        borderRadius: 16,
        background: `linear-gradient(155deg, rgba(22,38,32,0.88) 0%, rgba(9,16,14,0.92) 48%, rgba(5,12,10,0.95) 100%)`,
        border: "1px solid rgba(221,231,226,0.17)",
        boxShadow:
          "0 30px 75px rgba(0,0,0,0.65), 0 8px 22px rgba(0,0,0,0.42), inset 0 1px 0 rgba(238,250,245,0.24), inset 1px 0 0 rgba(185,245,222,0.10), inset 0 -1px 0 rgba(0,184,121,0.15)",
        overflow: "hidden",
        ...style,
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: `radial-gradient(ellipse 85% 65% at 18% 0%, rgba(0,184,121,${tintEmerald}) 0%, transparent 62%)`,
          pointerEvents: "none",
        }}
      />
      <div
        style={{
          position: "absolute",
          top: "-40%",
          bottom: "-40%",
          left: `${sx}%`,
          width: "24%",
          transform: "rotate(22deg)",
          background:
            "linear-gradient(90deg, rgba(185,245,222,0) 0%, rgba(185,245,222,0.06) 45%, rgba(255,255,255,0.085) 50%, rgba(0,184,121,0.04) 56%, rgba(0,184,121,0) 100%)",
          pointerEvents: "none",
        }}
      />
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: 2,
          background: `linear-gradient(90deg, transparent 0%, rgba(0,184,121,0.5) ${clamp01(ph) * 100 - 14}%, ${COLORS.iceMint} ${clamp01(ph) * 100}%, rgba(0,184,121,0.5) ${clamp01(ph) * 100 + 14}%, transparent 100%)`,
          pointerEvents: "none",
        }}
      />
      {children}
    </div>
  );
};
