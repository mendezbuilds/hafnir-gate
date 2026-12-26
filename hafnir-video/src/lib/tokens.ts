// HAFNIR Brand Kit V2 — Exact Design Tokens & Film Timing
export const COLORS = {
  obsidian: "#080D0C",
  obsidianDeep: "#040807",
  deepForest: "#07110D",
  graphite: "#111A17",
  line: "#1E2B26",
  lineSoft: "rgba(221, 231, 226, 0.10)",
  emerald: "#00B879",
  emeraldBright: "#18D393",
  emeraldDeep: "#00805A",
  emeraldDim: "#0B6B4A",
  emeraldGlass: "rgba(0, 184, 121, 0.12)",
  iceMint: "#B9F5DE",
  silver: "#DDE7E2",
  mutedSlate: "#87958E",
  signalRed: "#E5484D",
  signalAmber: "#E0A63A",
  glassBg: "rgba(11, 18, 16, 0.72)",
  glassBgStrong: "rgba(10, 16, 14, 0.86)",
  glassBorder: "rgba(221, 231, 226, 0.13)",
} as const;

export const FONTS = {
  display: '"Space Grotesk", system-ui, sans-serif',
  sans: '"Inter", system-ui, sans-serif',
  mono: '"Geist Mono", ui-monospace, monospace',
} as const;

export const FPS = 30;
export const TOTAL_SECONDS = 90;
export const TOTAL_FRAMES = FPS * TOTAL_SECONDS; // 2700

// Exact storyboard timeline (frames @ 30fps)
export const SCENES = {
  arrival: { from: 0, duration: 240 },     // 0-8s
  trading: { from: 240, duration: 360 },   // 8-20s
  launchpad: { from: 600, duration: 360 }, // 20-32s
  arena: { from: 960, duration: 480 },     // 32-48s (Focal Centerpiece)
  identity: { from: 1440, duration: 360 }, // 48-60s
  rewards: { from: 1800, duration: 360 },  // 60-72s
  ecosystem: { from: 2160, duration: 330 },// 72-83s
  finale: { from: 2490, duration: 210 },   // 83-90s
} as const;

// Brand cubic-bezier(.2, .8, .2, 1)
export const EASE_HAFNIR: [number, number, number, number] = [0.2, 0.8, 0.2, 1];

export function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

export function easeOutQuint(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 5);
}

export function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function prog(frame: number, start: number, end: number, ease = easeOutCubic): number {
  if (end <= start) return frame >= end ? 1 : 0;
  return ease(clamp01((frame - start) / (end - start)));
}

export function fadeWindow(frame: number, total: number, fadeIn = 14, fadeOut = 14): number {
  const fi = fadeIn > 0 ? clamp01(frame / fadeIn) : 1;
  const fo = fadeOut > 0 ? clamp01((total - frame) / fadeOut) : 1;
  return easeOutCubic(Math.min(fi, fo));
}

export type Orientation = "landscape" | "portrait";
