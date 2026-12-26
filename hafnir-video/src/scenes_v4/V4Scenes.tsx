import React from "react";
import { AbsoluteFill, Img, spring, staticFile, useCurrentFrame } from "remotion";
import { ArchitecturalBackdrop, SceneHeader, StatusTag } from "../components/Backdrop";
import { HafnirGateSymbol, HafnirWordmark } from "../components/BrandMark";
import { CamStep, CursorAction, FloatLayer, GlassV4, SpringCameraV4 } from "../components/MotionV4";
import { GlassTransitionVeil } from "../components/LiquidGlass";
import { COLORS, FONTS, clamp01, easeInOutCubic, easeOutCubic, prog } from "../lib/tokens";

const FPS = 60;

// -------------------- 1. ARRIVAL --------------------
export const V4Arrival: React.FC<{ dur: number }> = ({ dur }) => {
  const f = useCurrentFrame();
  const lockF = Math.round(dur * 0.56);
  const sGate = spring({ frame: Math.max(0, f - lockF), fps: FPS, config: { stiffness: 290, damping: 24, mass: 0.7 } });
  const sWord = spring({ frame: Math.max(0, f - (lockF + 10)), fps: FPS, config: { stiffness: 260, damping: 26 } });
  const fadeOut = 1 - prog(f, dur - 18, dur, easeInOutCubic);

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.obsidianDeep, opacity: fadeOut, overflow: "hidden" }}>
      <AbsoluteFill style={{ opacity: prog(f, lockF - 12, lockF + 28) * 0.44 }}>
        <Img src={staticFile("plates/threshold_hero_16x9.png")} style={{ width: "100%", height: "100%", objectFit: "cover", filter: "blur(5px) brightness(0.45) contrast(1.06)" }} />
      </AbsoluteFill>
      <AbsoluteFill style={{ background: `radial-gradient(circle at 50% 45%, rgba(0,184,121,${0.18 * prog(f, 8, lockF)}) 0%, transparent 48%)` }} />

      {f < lockF + 18 && (
        <svg width={1920} height={1080} style={{ position: "absolute", inset: 0, opacity: 1 - prog(f, lockF, lockF + 18) }}>
          {Array.from({ length: 120 }, (_, i) => {
            const conv = easeInOutCubic(clamp01((f - (i % 14) * 1.4) / (lockF - 12)));
            const ang = i * 2.3999 + conv * 0.9;
            const rad = 540 * (1 - conv);
            const tx = 960 + (i % 2 === 0 ? -62 : 62);
            const ty = 468 + ((i % 7) - 3) * 24;
            const x = (960 + Math.cos(ang) * rad) * (1 - conv) + tx * conv;
            const y = (468 + Math.sin(ang) * rad * 0.58) * (1 - conv) + ty * conv;
            return <rect key={i} x={x - 2.2} y={y - 2.2} width={4.4} height={4.4} transform={`rotate(45 ${x} ${y})`} fill={i % 4 === 0 ? COLORS.emerald : COLORS.iceMint} opacity={0.35 + 0.65 * conv} />;
          })}
        </svg>
      )}

      <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 22 }}>
        <FloatLayer frame={f} ampY={6} ampRot={1.4} speed={0.03}>
          <div style={{ opacity: clamp01(sGate), transform: `scale(${0.86 + 0.14 * sGate})` }}>
            <HafnirGateSymbol size={172} pillarOffset={(1 - clamp01(sGate)) * 22} emeraldGlow={0.36} />
          </div>
        </FloatLayer>
        <div style={{ opacity: clamp01(sWord), transform: `translateY(${(1 - sWord) * 18}px)` }}>
          <HafnirWordmark width={330} />
        </div>
        <div style={{ width: clamp01(sWord) * 140, height: 2, background: COLORS.emerald }} />
        <div style={{ opacity: clamp01(sWord), fontFamily: FONTS.mono, fontSize: 17, letterSpacing: "0.34em", color: COLORS.iceMint, paddingLeft: "0.34em" }}>
          SOVEREIGN BY DESIGN.
        </div>
      </div>
    </AbsoluteFill>
  );
};

// -------------------- 2. TRADING DESK + TRENCHES --------------------
const CANDLES = [
  { o: 142.2, c: 144.8, h: 145.6, l: 141.6 },
  { o: 144.8, c: 143.5, h: 145.4, l: 142.9 },
  { o: 143.5, c: 146.1, h: 146.8, l: 143.1 },
  { o: 146.1, c: 145.2, h: 147.0, l: 144.6 },
  { o: 145.2, c: 148.4, h: 149.2, l: 144.9 },
  { o: 148.4, c: 147.6, h: 149.5, l: 146.8 },
  { o: 147.6, c: 150.2, h: 151.0, l: 147.2 },
  { o: 150.2, c: 151.8, h: 152.6, l: 149.6 },
  { o: 151.8, c: 150.4, h: 152.5, l: 149.8 },
  { o: 150.4, c: 153.6, h: 154.2, l: 150.0 },
  { o: 153.6, c: 152.8, h: 154.9, l: 152.0 },
  { o: 152.8, c: 155.4, h: 156.2, l: 152.4 },
  { o: 155.4, c: 157.1, h: 157.9, l: 154.8 },
  { o: 157.1, c: 156.0, h: 158.0, l: 155.2 },
  { o: 156.0, c: 158.9, h: 159.5, l: 155.7 },
  { o: 158.9, c: 160.2, h: 161.0, l: 158.1 },
  { o: 160.2, c: 159.4, h: 161.2, l: 158.6 },
  { o: 159.4, c: 162.8, h: 163.5, l: 159.1 },
];

export const V4Trading: React.FC<{
  dur: number;
  sizeClickF: number;
  typeStartF: number;
  buyClickF: number;
  trenchesClickF: number;
}> = ({ dur, sizeClickF, typeStartF, buyClickF, trenchesClickF }) => {
  const f = useCurrentFrame();
  const enter = spring({ frame: f, fps: FPS, config: { stiffness: 250, damping: 26, mass: 0.8 } });
  const exit = 1 - prog(f, dur - 18, dur, easeInOutCubic);

  const tabS = spring({ frame: Math.max(0, f - trenchesClickF), fps: FPS, config: { stiffness: 320, damping: 28 } });
  const tP = clamp01(tabS);

  const str = "10.00";
  const chars = Math.min(str.length, Math.max(0, Math.floor((f - typeStartF) / 5) + 1));
  const sizeVal = f < typeStartF ? "2.50" : str.slice(0, chars);
  const sizeFocused = f >= sizeClickF && f < buyClickF;

  const buyDip = f >= buyClickF && f <= buyClickF + 10 ? Math.sin(((f - buyClickF) / 10) * Math.PI) : 0;
  const toastS = spring({ frame: Math.max(0, f - (buyClickF + 4)), fps: FPS, config: { stiffness: 300, damping: 26 } });
  const toastOp = f >= buyClickF + 4 ? clamp01(toastS) * (1 - prog(f, trenchesClickF - 16, trenchesClickF, easeInOutCubic)) : 0;

  const candlesShown = 4 + prog(f, 0, Math.max(80, buyClickF), easeOutCubic) * (CANDLES.length - 4);
  const activePrice = 145 + 17.8 * prog(f, 0, Math.max(80, buyClickF), easeOutCubic);

  const actions: CursorAction[] = [
    { frame: sizeClickF, x: 1580, y: 405, kind: "ibeam", click: true, snapFrames: 22, hideAfter: 20 },
    { frame: buyClickF, x: 1388, y: 486, kind: "hand", click: true, snapFrames: 20, hideAfter: 40 },
    { frame: trenchesClickF, x: 338, y: 274, kind: "hand", click: true, snapFrames: 24, hideAfter: 55 },
  ];

  const camSteps: CamStep[] = [
    { frame: 0, zoom: 1.0, fx: 960, fy: 540 },
    { frame: Math.max(10, sizeClickF - 18), zoom: 1.48, fx: 1470, fy: 455 },
    { frame: buyClickF + 38, zoom: 1.0, fx: 960, fy: 540 },
    { frame: Math.max(buyClickF + 50, trenchesClickF + 8), zoom: 1.28, fx: 620, fy: 520 },
    { frame: dur - 38, zoom: 1.0, fx: 960, fy: 540 },
  ];

  return (
    <AbsoluteFill style={{ opacity: exit }}>
      <ArchitecturalBackdrop plate="corridor" orientation="landscape" plateOpacity={0.38} gridOpacity={0.14} durationFrames={dur} />
      <SpringCameraV4 frame={f} fps={FPS} steps={camSteps} actions={actions}>
        <div style={{ position: "absolute", inset: 0, padding: "56px 84px 52px 84px", display: "flex", flexDirection: "column", gap: 20 }}>
          <SceneHeader
            index={tP < 0.5 ? "01" : "02"}
            eyebrow={tP < 0.5 ? "Trading Desk · Spots" : "Trenches · Discovery"}
            title={tP < 0.5 ? "Execute in place. Multi-chain depth." : "Every stage, clear at a glance."}
            orientation="landscape"
            opacity={clamp01(enter)}
            rightBadge={
              <div style={{ display: "flex", gap: 8 }}>
                <StatusTag label="SOLANA" tone="emerald" dot />
                <StatusTag label="ROBINHOOD CHAIN" tone="ice" dot />
                <StatusTag label="ILLUSTRATIVE" tone="muted" />
              </div>
            }
          />

          <FloatLayer frame={f} ampY={6} ampRot={0.9} speed={0.022} style={{ flex: 1, display: "flex", minHeight: 0 }}>
            <GlassV4 frame={f} sheenOffset={10} style={{ flex: 1, display: "flex", flexDirection: "column", padding: 24, gap: 18, opacity: clamp01(enter), transform: `translateY(${(1 - enter) * 28}px) scale(${0.96 + 0.04 * enter})` }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: `1px solid ${COLORS.lineSoft}`, paddingBottom: 14 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                  <HafnirGateSymbol size={26} />
                  <div style={{ position: "relative", display: "flex", background: "rgba(255,255,255,0.03)", border: `1px solid ${COLORS.lineSoft}`, borderRadius: 8, padding: 3 }}>
                    <div style={{ position: "absolute", top: 3, bottom: 3, left: 3 + tP * 114, width: 110, borderRadius: 6, background: "rgba(0,184,121,0.18)", border: `1px solid rgba(0,184,121,0.44)` }} />
                    {["Spots", "Trenches"].map((t, i) => (
                      <div key={t} style={{ position: "relative", zIndex: 1, width: 110, textAlign: "center", padding: "7px 0", fontFamily: FONTS.sans, fontSize: 14, fontWeight: 500, color: (i === 0 ? tP < 0.5 : tP >= 0.5) ? COLORS.iceMint : COLORS.mutedSlate }}>
                        {t}
                      </div>
                    ))}
                  </div>
                  <StatusTag label="PERPS · COMING SOON" tone="amber" style={{ fontSize: 10 }} />
                </div>
                <div style={{ display: "flex", gap: 14, fontFamily: FONTS.mono }}>
                  <span style={{ fontSize: 14, color: COLORS.silver }}>SOL / USDC</span>
                  <span style={{ fontSize: 15, color: COLORS.emerald }}>{activePrice.toFixed(2)}</span>
                </div>
              </div>

              <div style={{ flex: 1, display: "grid", gridTemplateColumns: "1.85fr 1fr", gap: 18, minHeight: 0 }}>
                <div style={{ position: "relative", borderRadius: 10, border: `1px solid ${COLORS.lineSoft}`, background: "rgba(6,11,9,0.74)", padding: 20, overflow: "hidden" }}>
                  <div style={{ position: "absolute", inset: 20, opacity: 1 - tP, display: "flex", flexDirection: "column" }}>
                    <div style={{ marginBottom: 10 }}>
                      <span style={{ fontFamily: FONTS.display, fontSize: 38, fontWeight: 600, color: COLORS.silver }}>${activePrice.toFixed(2)}</span>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 14, color: COLORS.emerald, marginLeft: 10 }}>+3.42%</span>
                    </div>
                    <div style={{ flex: 1, minHeight: 0 }}>
                      <svg width="100%" height="100%" viewBox="0 0 800 320" preserveAspectRatio="none">
                        {CANDLES.map((c, idx) => {
                          const ap = clamp01(candlesShown - idx);
                          if (ap <= 0) return null;
                          const yOf = (p: number) => 295 - ((p - 140) / 25) * 270;
                          const x = 32 + idx * 42;
                          const col = c.c >= c.o ? COLORS.emerald : COLORS.signalRed;
                          const top = yOf(Math.max(c.o, c.c));
                          const bh = Math.max(4, yOf(Math.min(c.o, c.c)) - top) * easeOutCubic(ap);
                          return (
                            <g key={idx} opacity={ap}>
                              <line x1={x} y1={yOf(c.h)} x2={x} y2={yOf(c.l)} stroke={col} strokeWidth="2" />
                              <rect x={x - 10} y={top} width="20" height={bh} rx="2" fill={col} />
                            </g>
                          );
                        })}
                      </svg>
                    </div>
                  </div>

                  <div style={{ position: "absolute", inset: 20, opacity: tP, transform: `translateY(${(1 - tP) * 18}px)`, display: "flex", flexDirection: "column", gap: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 13, color: COLORS.iceMint, letterSpacing: "0.14em" }}>TRENCHES · DISCOVERY</span>
                      <StatusTag label="EMERGING & GRADUATED" tone="ice" style={{ fontSize: 10 }} />
                    </div>
                    {[
                      { name: "VECTRA", tag: "EMERGING", ch: "SOL", chg: "+18.4%" },
                      { name: "KILN", tag: "GRADUATED", ch: "SOL", chg: "+9.2%" },
                      { name: "NORDR", tag: "EMERGING", ch: "RH", chg: "+11.6%" },
                      { name: "SABLE", tag: "GRADUATED", ch: "SOL", chg: "+4.7%" },
                    ].map((r, i) => (
                      <div key={r.name} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "14px 18px", borderRadius: 10, border: `1px solid ${COLORS.lineSoft}`, background: "rgba(17,26,23,0.72)", transform: `translateY(${Math.sin(f * 0.03 + i * 0.9) * 2.5}px)` }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                          <div style={{ width: 10, height: 10, background: r.tag === "GRADUATED" ? COLORS.emerald : COLORS.iceMint, transform: "rotate(45deg)" }} />
                          <div>
                            <div style={{ fontFamily: FONTS.display, fontSize: 18, fontWeight: 600, color: COLORS.silver }}>{r.name}</div>
                            <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: r.tag === "GRADUATED" ? COLORS.emerald : COLORS.iceMint }}>{r.ch} · {r.tag}</div>
                          </div>
                        </div>
                        <span style={{ fontFamily: FONTS.mono, fontSize: 15, color: COLORS.emerald }}>{r.chg}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  <div style={{ borderRadius: 10, border: `1px solid ${COLORS.lineSoft}`, background: "rgba(6,11,9,0.74)", padding: 18, display: "flex", flexDirection: "column", gap: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate }}>
                      <span>EXECUTION · SPOT</span>
                      <span style={{ color: COLORS.emerald }}>NON-CUSTODIAL</span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", padding: "11px 14px", borderRadius: 6, border: `1px solid ${sizeFocused ? COLORS.emerald : COLORS.line}`, background: COLORS.obsidian, fontFamily: FONTS.mono, boxShadow: sizeFocused ? "0 0 0 2px rgba(0,184,121,0.2)" : "none" }}>
                      <span style={{ fontSize: 12, color: COLORS.mutedSlate }}>SIZE</span>
                      <span style={{ fontSize: 18, color: COLORS.silver }}>{sizeVal}{sizeFocused && f % 26 < 13 && <span style={{ color: COLORS.emerald }}>|</span>} SOL</span>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                      <div style={{ padding: "13px 0", textAlign: "center", borderRadius: 6, background: COLORS.emerald, color: COLORS.obsidian, fontFamily: FONTS.sans, fontWeight: 600, fontSize: 15, transform: `scale(${1 - buyDip * 0.08})` }}>Buy SOL</div>
                      <div style={{ padding: "13px 0", textAlign: "center", borderRadius: 6, border: `1px solid rgba(229,72,77,0.52)`, color: COLORS.signalRed, fontFamily: FONTS.sans, fontSize: 15 }}>Sell</div>
                    </div>
                  </div>
                  <div style={{ flex: 1, borderRadius: 10, border: `1px solid ${COLORS.lineSoft}`, background: "rgba(6,11,9,0.74)", padding: 18, display: "flex", flexDirection: "column", gap: 10 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate }}>PORTFOLIO</span>
                      <span style={{ fontFamily: FONTS.display, fontSize: 25, fontWeight: 600, color: COLORS.silver }}>
                        ${(54210 + prog(f, buyClickF, buyClickF + 26) * 1628).toLocaleString("en-US", { maximumFractionDigits: 0 })}
                      </span>
                    </div>
                    {[{ a: "SOL", b: f >= buyClickF + 4 ? "194.20" : "184.20", c: "+3.42%" }, { a: "ETH", b: "4.15", c: "+1.18%" }, { a: "USDC", b: "12,450", c: "0.00%" }].map((r) => (
                      <div key={r.a} style={{ display: "flex", justifyContent: "space-between", paddingTop: 8, borderTop: `1px solid ${COLORS.lineSoft}`, fontFamily: FONTS.mono, fontSize: 13 }}>
                        <span style={{ color: COLORS.silver }}>{r.a}</span>
                        <span style={{ color: COLORS.mutedSlate }}>{r.b}</span>
                        <span style={{ color: COLORS.emerald }}>{r.c}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </GlassV4>
          </FloatLayer>
        </div>

        {toastOp > 0.01 && (
          <div style={{ position: "absolute", right: 104, bottom: 78, opacity: toastOp, transform: `translateY(${(1 - toastS) * 18}px)`, padding: "13px 20px", borderRadius: 8, background: "rgba(9,20,16,0.96)", border: `1px solid rgba(0,184,121,0.52)`, fontFamily: FONTS.mono, fontSize: 13, color: COLORS.iceMint }}>
            ✓ SPOT ORDER SIMULATED · 10.00 SOL · ILLUSTRATIVE
          </div>
        )}
      </SpringCameraV4>
      <GlassTransitionVeil progress={clamp01(f / 22)} direction="in" />
    </AbsoluteFill>
  );
};

// -------------------- 3. LAUNCHPAD --------------------
export const V4Launchpad: React.FC<{ dur: number; aegisF: number; agsF: number; gradF: number }> = ({ dur, aegisF, agsF, gradF }) => {
  const f = useCurrentFrame();
  const exit = 1 - prog(f, dur - 18, dur, easeInOutCubic);
  const tokIn = spring({ frame: f, fps: FPS, config: { stiffness: 220, damping: 22 } });
  const morph = spring({ frame: Math.max(0, f - (aegisF - 46)), fps: FPS, config: { stiffness: 240, damping: 26 } });
  const mP = clamp01(morph);

  const nm = "AEGIS";
  const tk = "AGS";
  const typedNm = nm.slice(0, Math.min(nm.length, Math.max(0, Math.floor((f - aegisF) / 5) + 1)));
  const typedTk = tk.slice(0, Math.min(tk.length, Math.max(0, Math.floor((f - agsF) / 5) + 1)));

  const curveP = prog(f, agsF + 14, gradF, easeInOutCubic);
  const pct = Math.round(curveP * 100);
  const grad = curveP >= 0.995;

  const pts: string[] = [];
  for (let i = 0; i <= 54; i++) {
    const t = i / 54;
    if (t > curveP) break;
    pts.push(`${(40 + t * 720).toFixed(1)},${(255 - Math.pow(t, 1.55) * 198).toFixed(1)}`);
  }
  const hx = 40 + curveP * 720;
  const hy = 255 - Math.pow(curveP, 1.55) * 198;

  const actions: CursorAction[] = [
    { frame: aegisF - 4, x: 390, y: 392, kind: "ibeam", click: true, snapFrames: 20, hideAfter: 26 },
    { frame: agsF - 4, x: 390, y: 472, kind: "ibeam", click: true, snapFrames: 16, hideAfter: 22 },
  ];

  const camSteps: CamStep[] = [
    { frame: 0, zoom: 1.0, fx: 960, fy: 540 },
    { frame: Math.max(10, aegisF - 18), zoom: 1.52, fx: 440, fy: 425 },
    { frame: agsF + 22, zoom: 1.18, fx: 1260, fy: 520 },
    { frame: dur - 30, zoom: 1.0, fx: 960, fy: 540 },
  ];

  return (
    <AbsoluteFill style={{ opacity: exit }}>
      <ArchitecturalBackdrop plate="corridor" orientation="landscape" plateOpacity={0.30} gridOpacity={0.2} durationFrames={dur} />
      <SpringCameraV4 frame={f} fps={FPS} steps={camSteps} actions={actions}>
        <div style={{ position: "absolute", left: 700, top: 280, width: 520, height: 520, opacity: clamp01(tokIn) * (1 - mP * 0.94), transform: `translateY(${Math.sin(f * 0.04) * 12}px) scale(${(0.76 + 0.24 * tokIn) * (1 - mP * 0.56)}) rotateY(${Math.sin(f * 0.03) * 14}deg)`, pointerEvents: "none" }}>
          <Img src={staticFile("plates/token_glass.png")} style={{ width: "100%", height: "100%", objectFit: "contain", filter: "drop-shadow(0 0 60px rgba(0,184,121,0.36))" }} />
        </div>

        <div style={{ position: "absolute", inset: 0, padding: "56px 84px 52px 84px", display: "flex", flexDirection: "column", gap: 22 }}>
          <SceneHeader index="03" eyebrow="Token Launchpad" title="Create. Launch. Graduate." orientation="landscape" rightBadge={<StatusTag label="CREATOR ECOSYSTEM · ILLUSTRATIVE" tone="ice" />} />

          <div style={{ flex: 1, display: "grid", gridTemplateColumns: "0.95fr 1.6fr", gap: 24, opacity: mP, transform: `translateY(${(1 - mP) * 28}px)`, minHeight: 0 }}>
            <FloatLayer frame={f} phase={0.2} ampY={6} ampRot={1.1} style={{ display: "flex" }}>
              <GlassV4 frame={f} sheenOffset={20} style={{ flex: 1, padding: 26, display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 14 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <Img src={staticFile("plates/token_glass.png")} style={{ width: 56, height: 56, objectFit: "contain", transform: `rotate(${Math.sin(f * 0.04) * 8}deg)` }} />
                    <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.emerald }}>TOKEN CREATION</span>
                  </div>
                  <div style={{ padding: "13px 16px", borderRadius: 8, border: `1px solid ${f >= aegisF - 6 && f < agsF - 4 ? COLORS.emerald : COLORS.lineSoft}`, background: COLORS.obsidian, fontFamily: FONTS.display, fontSize: 22, fontWeight: 600, color: COLORS.silver }}>
                    {f >= aegisF ? typedNm : "—"}
                  </div>
                  <div style={{ padding: "13px 16px", borderRadius: 8, border: `1px solid ${f >= agsF - 4 && f < agsF + 26 ? COLORS.emerald : COLORS.lineSoft}`, background: COLORS.obsidian, fontFamily: FONTS.mono, fontSize: 18, color: COLORS.silver }}>
                    {f >= agsF ? typedTk : "—"}
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", padding: "12px 14px", borderRadius: 8, border: `1px solid ${COLORS.lineSoft}`, background: "rgba(5,10,8,0.68)", fontFamily: FONTS.mono, fontSize: 12 }}>
                    <span style={{ color: COLORS.mutedSlate }}>NETWORK</span>
                    <span style={{ color: COLORS.silver }}>Solana · Robinhood Chain</span>
                  </div>
                </div>
                <div style={{ padding: "12px 16px", borderRadius: 8, border: `1px solid ${grad ? COLORS.emerald : COLORS.lineSoft}`, background: grad ? "rgba(0,184,121,0.16)" : "rgba(221,231,226,0.05)", fontFamily: FONTS.mono, fontSize: 12, color: grad ? COLORS.iceMint : COLORS.silver }}>
                  {grad ? "✓ LIQUIDITY GRADUATED" : "BONDING CURVE ACTIVE"}
                </div>
              </GlassV4>
            </FloatLayer>

            <FloatLayer frame={f} phase={1.7} ampY={7} ampRot={1.0} style={{ display: "flex", minHeight: 0 }}>
              <GlassV4 frame={f} sheenOffset={90} style={{ flex: 1, padding: 26, display: "flex", flexDirection: "column", gap: 16, minHeight: 0 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                  <div style={{ fontFamily: FONTS.display, fontSize: 54, fontWeight: 600, color: COLORS.silver }}>{pct}%</div>
                  <StatusTag label={grad ? "GRADUATED" : "TRADING LIVE"} tone={grad ? "emerald" : "ice"} dot />
                </div>
                <div style={{ flex: 1, minHeight: 0 }}>
                  <svg width="100%" height="100%" viewBox="0 0 800 280" preserveAspectRatio="none">
                    <defs>
                      <linearGradient id="v4cFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={COLORS.emerald} stopOpacity={0.38} />
                        <stop offset="100%" stopColor={COLORS.emerald} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <line x1="40" y1="57" x2="760" y2="57" stroke={COLORS.iceMint} strokeWidth="1.5" strokeDasharray="8 8" opacity={0.5} />
                    {pts.length > 1 && <path d={`M 40,255 L ${pts.join(" L ")} L ${hx.toFixed(1)},255 Z`} fill="url(#v4cFill)" />}
                    {pts.length > 1 && <polyline points={pts.join(" ")} fill="none" stroke={COLORS.emerald} strokeWidth="4" strokeLinecap="round" />}
                    <g transform={`translate(${hx} ${hy})`}><rect x="-7" y="-7" width="14" height="14" transform="rotate(45)" fill={COLORS.iceMint} /></g>
                  </svg>
                </div>
              </GlassV4>
            </FloatLayer>
          </div>
        </div>
      </SpringCameraV4>
      <GlassTransitionVeil progress={clamp01(f / 22)} direction="in" />
    </AbsoluteFill>
  );
};

// -------------------- 4. ARENA + STEP-HOP LEADERBOARD --------------------
const MISSIONS = [
  { k: "DAILY", t: "Execute 3 Spot Swaps", p: "+150 PTS" },
  { k: "WEEKLY", t: "Cross-Chain Discovery", p: "+400 PTS" },
  { k: "SPECIAL", t: "Seasonal Qualifier", p: "+750 PTS" },
  { k: "QUEST", t: "Launchpad Track", p: "+500 PTS" },
];

export const V4Arena: React.FC<{ dur: number; checkF: number; lbF: number; hop6: number; hop4: number; hop2: number; hop1: number }> = ({
  dur, checkF, lbF, hop6, hop4, hop2, hop1,
}) => {
  const f = useCurrentFrame();
  const enter = spring({ frame: f, fps: FPS, config: { stiffness: 250, damping: 26 } });
  const exit = 1 - prog(f, dur - 18, dur, easeInOutCubic);

  const s4 = spring({ frame: Math.max(0, f - hop4), fps: FPS, config: { stiffness: 320, damping: 22, mass: 0.7 } });
  const s2 = spring({ frame: Math.max(0, f - hop2), fps: FPS, config: { stiffness: 320, damping: 22, mass: 0.7 } });
  const s1 = spring({ frame: Math.max(0, f - hop1), fps: FPS, config: { stiffness: 320, damping: 22, mass: 0.7 } });

  const heroRankFloat = 5 - 2 * clamp01(s4) - 2 * clamp01(s2) - 1 * clamp01(s1);
  const heroPts = f < hop4 ? 2940 : f < hop2 ? 3460 : f < hop1 ? 4080 : 4620;
  const heroRankInt = f < hop4 ? 6 : f < hop2 ? 4 : f < hop1 ? 2 : 1;

  const others = [
    { name: "@kora_quant", pts: 4280, base: 0 },
    { name: "@soren_fx", pts: 3960, base: 1 },
    { name: "@talia_node", pts: 3690, base: 2 },
    { name: "@meridian", pts: 3420, base: 3 },
    { name: "@drake_sol", pts: 3180, base: 4 },
  ];

  const rowH = 66;
  const actions: CursorAction[] = [
    { frame: dur - 28, x: 1360, y: 416, kind: "hand", click: true, snapFrames: 22 },
  ];
  const camSteps: CamStep[] = [
    { frame: 0, zoom: 1.0, fx: 960, fy: 540 },
    { frame: Math.max(12, lbF - 14), zoom: 1.48, fx: 1410, fy: 545 },
    { frame: hop6, zoom: 1.52, fx: 1410, fy: 530 },
    { frame: dur - 34, zoom: 1.08, fx: 1120, fy: 520 },
  ];

  return (
    <AbsoluteFill style={{ opacity: exit }}>
      <ArchitecturalBackdrop plate="corridor" orientation="landscape" plateOpacity={0.36} gridOpacity={0.16} durationFrames={dur} />
      <SpringCameraV4 frame={f} fps={FPS} steps={camSteps} actions={actions}>
        <div style={{ position: "absolute", inset: 0, padding: "56px 84px 52px 84px", display: "flex", flexDirection: "column", gap: 20 }}>
          <SceneHeader index="04" eyebrow="The Arena & Live Leaderboard" title="Complete missions. Watch rank hop." orientation="landscape" rightBadge={<StatusTag label="SEASON 01 · ILLUSTRATIVE" tone="emerald" dot />} />

          <div style={{ flex: 1, display: "grid", gridTemplateColumns: "1.1fr 1fr", gap: 24, opacity: clamp01(enter), minHeight: 0 }}>
            <FloatLayer frame={f} phase={0.3} ampY={5} ampRot={0.9} style={{ display: "flex" }}>
              <GlassV4 frame={f} sheenOffset={12} style={{ flex: 1, padding: 24, display: "flex", flexDirection: "column", gap: 13 }}>
                <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.iceMint }}>MISSIONS &amp; QUESTS</span>
                {MISSIONS.map((m, i) => {
                  const mDone = f >= checkF + i * 18;
                  const pop = spring({ frame: Math.max(0, f - (checkF + i * 18)), fps: FPS, config: { stiffness: 360, damping: 20 } });
                  return (
                    <div key={m.t} style={{ padding: "16px 18px", borderRadius: 10, border: `1px solid ${mDone ? "rgba(0,184,121,0.52)" : COLORS.lineSoft}`, background: mDone ? "rgba(0,184,121,0.11)" : "rgba(6,11,9,0.72)", display: "flex", justifyContent: "space-between", alignItems: "center", transform: `scale(${mDone ? 1 + (1 - clamp01(pop)) * 0.04 : 1})` }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                        <div style={{ width: 22, height: 22, borderRadius: 4, background: mDone ? COLORS.emerald : "transparent", border: `1.5px solid ${mDone ? COLORS.emerald : COLORS.mutedSlate}`, color: COLORS.obsidian, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: 13 }}>{mDone ? "✓" : ""}</div>
                        <div>
                          <div style={{ fontFamily: FONTS.mono, fontSize: 10, color: mDone ? COLORS.emerald : COLORS.mutedSlate }}>{m.k}</div>
                          <div style={{ fontFamily: FONTS.sans, fontSize: 17, fontWeight: 500, color: COLORS.silver }}>{m.t}</div>
                        </div>
                      </div>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 13, color: mDone ? COLORS.iceMint : COLORS.emerald }}>{m.p}</span>
                    </div>
                  );
                })}
              </GlassV4>
            </FloatLayer>

            <FloatLayer frame={f} phase={1.4} ampY={6} ampRot={1.1} style={{ display: "flex" }}>
              <GlassV4 frame={f} sheenOffset={65} tintEmerald={0.08} style={{ flex: 1, padding: 24, display: "flex", flexDirection: "column", gap: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.emerald, letterSpacing: "0.14em" }}>LIVE LEADERBOARD</span>
                  <StatusTag label={`YOU: #0${heroRankInt}`} tone="emerald" dot style={{ fontSize: 10 }} />
                </div>
                <div style={{ position: "relative", height: (rowH + 6) * 6 }}>
                  {others.map((o) => {
                    const pushed = o.base >= Math.round(heroRankFloat) ? 1 : 0;
                    const y = (o.base + pushed) * (rowH + 6);
                    return (
                      <div key={o.name} style={{ position: "absolute", left: 0, right: 0, top: y, height: rowH - 2, padding: "0 16px", borderRadius: 8, border: `1px solid ${COLORS.lineSoft}`, background: "rgba(6,11,9,0.74)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                          <span style={{ fontFamily: FONTS.mono, fontSize: 14, color: COLORS.mutedSlate, width: 30 }}>#0{o.base + pushed + 1}</span>
                          <span style={{ fontFamily: FONTS.sans, fontSize: 17, color: COLORS.silver }}>{o.name}</span>
                        </div>
                        <span style={{ fontFamily: FONTS.mono, fontSize: 15, color: COLORS.silver }}>{o.pts.toLocaleString("en-US")} PTS</span>
                      </div>
                    );
                  })}

                  <div
                    style={{
                      position: "absolute",
                      left: 0,
                      right: 0,
                      top: heroRankFloat * (rowH + 6),
                      height: rowH - 2,
                      padding: "0 16px",
                      borderRadius: 8,
                      border: `1.5px solid ${COLORS.emerald}`,
                      background: "rgba(0,184,121,0.20)",
                      boxShadow: "0 10px 28px rgba(0,184,121,0.22)",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      zIndex: 5,
                    }}
                  >
                    <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 15, fontWeight: 700, color: COLORS.iceMint, width: 30 }}>#0{heroRankInt}</span>
                      <span style={{ fontFamily: FONTS.sans, fontSize: 17, fontWeight: 700, color: COLORS.silver }}>@vex_desk</span>
                      <StatusTag label="YOU" tone="emerald" style={{ fontSize: 10, padding: "2px 6px" }} />
                    </div>
                    <span style={{ fontFamily: FONTS.mono, fontSize: 16, fontWeight: 600, color: COLORS.iceMint }}>{heroPts.toLocaleString("en-US")} PTS</span>
                  </div>
                </div>
              </GlassV4>
            </FloatLayer>
          </div>
        </div>
      </SpringCameraV4>
      <GlassTransitionVeil progress={clamp01(f / 22)} direction="in" />
    </AbsoluteFill>
  );
};
