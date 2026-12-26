import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { ArchitecturalBackdrop, SceneHeader, StatusTag } from "../components/Backdrop";
import { HafnirGateSymbol } from "../components/BrandMark";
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

const TRENCH_TOKENS = [
  { name: "VECTRA", tag: "EMERGING", chain: "SOL", chg: "+18.4%", pct: 68 },
  { name: "KILN", tag: "GRADUATED", chain: "SOL", chg: "+9.2%", pct: 100 },
  { name: "NORDR", tag: "EMERGING", chain: "RH", chg: "+11.6%", pct: 54 },
  { name: "SABLE", tag: "GRADUATED", chain: "SOL", chg: "+4.7%", pct: 100 },
];

interface Props {
  orientation: Orientation;
  durationFrames: number;
  sizeClickF: number;
  typeStartF: number;
  buyClickF: number;
  trenchesClickF: number;
}

export const SceneTradingTrenchesV3: React.FC<Props> = ({
  orientation,
  durationFrames,
  sizeClickF,
  typeStartF,
  buyClickF,
  trenchesClickF,
}) => {
  const frame = useCurrentFrame();
  const isPort = orientation === "portrait";
  const w = isPort ? 1080 : 1920;
  const h = isPort ? 1920 : 1080;
  const win = fadeWindow(frame, durationFrames, 14, 14);

  const deckIn = prog(frame, 8, 42, easeOutQuint);
  const trenchesP = prog(frame, trenchesClickF, trenchesClickF + 20, easeInOutCubic);

  // Typing "10.00" inside Size input
  const targetStr = "10.00";
  const typedLen = Math.floor(prog(frame, typeStartF, typeStartF + 20, easeOutCubic) * targetStr.length);
  const sizeFocused = frame >= sizeClickF && frame < buyClickF;
  const sizeText = frame < sizeClickF ? "2.50" : frame < typeStartF ? "2.50" : targetStr.slice(0, Math.max(1, typedLen));

  // Buy button click press & confirmation toast
  const buyPress = frame >= buyClickF && frame <= buyClickF + 12 ? Math.sin(((frame - buyClickF) / 12) * Math.PI) : 0;
  const toastIn = prog(frame, buyClickF + 6, buyClickF + 22, easeOutQuint) * (1 - prog(frame, trenchesClickF - 14, trenchesClickF, easeInOutCubic));

  // Candles draw across trading portion
  const candlesShown = 3 + prog(frame, 18, Math.max(60, buyClickF), easeOutCubic) * (CANDLES.length - 3);
  const activePrice = 144.8 + (162.8 - 144.8) * prog(frame, 18, Math.max(60, buyClickF), easeOutCubic);

  // Active row hover inside Trenches
  const tHover = Math.floor(prog(frame, trenchesClickF + 40, durationFrames - 40, easeInOutCubic) * 3.2);

  // Cursor & Camera coordinates tailored natively for 16:9 AND 9:16
  const pos = isPort
    ? {
        spotsTab: { x: 205, y: 468 },
        trenchesTab: { x: 315, y: 468 },
        sizeBox: { x: 760, y: 1205 },
        buyBtn: { x: 300, y: 1295 },
        row0: { x: 430, y: 630 },
        row1: { x: 430, y: 725 },
        row2: { x: 430, y: 820 },
      }
    : {
        spotsTab: { x: 225, y: 274 },
        trenchesTab: { x: 338, y: 274 },
        sizeBox: { x: 1580, y: 410 },
        buyBtn: { x: 1388, y: 486 },
        row0: { x: 520, y: 455 },
        row1: { x: 520, y: 550 },
        row2: { x: 520, y: 645 },
      };

  const cursor: CursorWaypoint[] = [
    { frame: 20, x: isPort ? 520 : 900, y: isPort ? 900 : 540, kind: "arrow" },
    { frame: sizeClickF - 12, x: pos.sizeBox.x, y: pos.sizeBox.y, kind: "ibeam", arc: -48 },
    { frame: sizeClickF, x: pos.sizeBox.x, y: pos.sizeBox.y, kind: "ibeam", click: true },
    { frame: typeStartF + 26, x: pos.sizeBox.x + 22, y: pos.sizeBox.y, kind: "ibeam", arc: 0 },
    { frame: buyClickF - 8, x: pos.buyBtn.x, y: pos.buyBtn.y, kind: "hand", arc: 42 },
    { frame: buyClickF, x: pos.buyBtn.x, y: pos.buyBtn.y, kind: "hand", click: true },
    { frame: buyClickF + 40, x: pos.buyBtn.x + 12, y: pos.buyBtn.y + 4, kind: "arrow", arc: 0 },
    { frame: trenchesClickF - 10, x: pos.trenchesTab.x, y: pos.trenchesTab.y, kind: "hand", arc: -64 },
    { frame: trenchesClickF, x: pos.trenchesTab.x, y: pos.trenchesTab.y, kind: "hand", click: true },
    { frame: trenchesClickF + 55, x: pos.row0.x, y: pos.row0.y, kind: "arrow", arc: 28 },
    { frame: trenchesClickF + 130, x: pos.row1.x, y: pos.row1.y, kind: "arrow", arc: -18 },
    { frame: Math.max(trenchesClickF + 190, durationFrames - 40), x: pos.row2.x, y: pos.row2.y, kind: "arrow", arc: 18 },
  ];

  const camKfs: CameraKeyframe[] = isPort
    ? [
        { frame: 0, zoom: 1.0, fx: 540, fy: 960 },
        { frame: sizeClickF - 18, zoom: 1.0, fx: 540, fy: 960 },
        { frame: sizeClickF + 6, zoom: 1.08, fx: 540, fy: 1180 },
        { frame: buyClickF + 16, zoom: 1.10, fx: 540, fy: 1210 },
        { frame: trenchesClickF - 24, zoom: 1.0, fx: 540, fy: 960 },
        { frame: trenchesClickF + 38, zoom: 1.06, fx: 540, fy: 780 },
        { frame: durationFrames - 20, zoom: 1.0, fx: 540, fy: 960 },
      ]
    : [
        { frame: 0, zoom: 1.0, fx: 960, fy: 540 },
        { frame: sizeClickF - 20, zoom: 1.0, fx: 960, fy: 540 },
        { frame: sizeClickF + 4, zoom: 1.46, fx: 1470, fy: 455 },
        { frame: buyClickF + 18, zoom: 1.50, fx: 1455, fy: 495 },
        { frame: trenchesClickF - 24, zoom: 1.0, fx: 960, fy: 540 },
        { frame: trenchesClickF + 46, zoom: 1.28, fx: 650, fy: 520 },
        { frame: durationFrames - 18, zoom: 1.0, fx: 960, fy: 540 },
      ];

  return (
    <AbsoluteFill style={{ opacity: win }}>
      <ArchitecturalBackdrop
        plate="corridor"
        orientation={orientation}
        plateOpacity={0.38}
        plateZoomFrom={1.02}
        plateZoomTo={1.1}
        gridOpacity={0.14}
        durationFrames={durationFrames}
      />

      <VirtualCamera frame={frame} keyframes={camKfs} width={w} height={h} cursorWaypoints={cursor}>
        <div
          style={{
            position: "absolute",
            inset: 0,
            padding: isPort ? "128px 54px 256px 54px" : "58px 84px 54px 84px",
            display: "flex",
            flexDirection: "column",
            gap: isPort ? 22 : 22,
          }}
        >
          <SceneHeader
            index={trenchesP < 0.5 ? "01" : "02"}
            eyebrow={trenchesP < 0.5 ? "Trading Desk · Spots" : "Trenches · Discovery"}
            title={trenchesP < 0.5 ? "Execute in place. Multi-chain depth." : "Every stage, clear at a glance."}
            subtitle={
              trenchesP < 0.5
                ? "Spots, live market depth, and portfolio side by side across Solana and Robinhood Chain."
                : "Emerging assets in ice mint, graduated assets in emerald — across Solana and Robinhood Chain."
            }
            orientation={orientation}
            opacity={prog(frame, 4, 30, easeOutQuint)}
            translateY={(1 - prog(frame, 4, 30, easeOutQuint)) * 16}
            rightBadge={
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <StatusTag label="SOLANA" tone="emerald" dot />
                <StatusTag label="ROBINHOOD CHAIN" tone="ice" dot />
                <StatusTag label="ILLUSTRATIVE" tone="muted" />
              </div>
            }
          />

          <LiquidGlassPanel
            sheenOffset={12}
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              padding: isPort ? 20 : 24,
              gap: 18,
              opacity: deckIn,
              transform: `translateY(${(1 - deckIn) * 28}px)`,
            }}
          >
            {/* App Bar */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: `1px solid ${COLORS.lineSoft}`, paddingBottom: 14 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                <HafnirGateSymbol size={26} />
                <div style={{ position: "relative", display: "flex", background: "rgba(255,255,255,0.03)", border: `1px solid ${COLORS.lineSoft}`, borderRadius: 8, padding: 3 }}>
                  <div
                    style={{
                      position: "absolute",
                      top: 3,
                      bottom: 3,
                      left: 3 + trenchesP * (isPort ? 104 : 114),
                      width: isPort ? 100 : 110,
                      borderRadius: 6,
                      background: "rgba(0,184,121,0.16)",
                      border: `1px solid rgba(0,184,121,0.40)`,
                    }}
                  />
                  {["Spots", "Trenches"].map((t, i) => (
                    <div
                      key={t}
                      style={{
                        position: "relative",
                        zIndex: 1,
                        width: isPort ? 100 : 110,
                        textAlign: "center",
                        padding: "7px 0",
                        fontFamily: FONTS.sans,
                        fontSize: 14,
                        fontWeight: 500,
                        color: (i === 0 ? trenchesP < 0.5 : trenchesP >= 0.5) ? COLORS.iceMint : COLORS.mutedSlate,
                      }}
                    >
                      {t}
                    </div>
                  ))}
                </div>
                {!isPort && (
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginLeft: 8 }}>
                    <span style={{ fontFamily: FONTS.sans, fontSize: 13, color: COLORS.mutedSlate }}>Perps</span>
                    <StatusTag label="COMING SOON" tone="amber" style={{ fontSize: 10, padding: "2px 7px" }} />
                  </div>
                )}
              </div>
              <div style={{ display: "flex", gap: 14, alignItems: "center", fontFamily: FONTS.mono }}>
                <span style={{ fontSize: 14, color: COLORS.silver }}>SOL / USDC</span>
                <span style={{ fontSize: 15, color: COLORS.emerald }}>{activePrice.toFixed(2)}</span>
              </div>
            </div>

            {/* Body */}
            <div style={{ flex: 1, display: "grid", gridTemplateColumns: isPort ? "1fr" : "1.85fr 1fr", gridTemplateRows: isPort ? "1fr auto" : "1fr", gap: 18, minHeight: 0 }}>
              {/* Chart / Trenches Panel */}
              <div style={{ position: "relative", borderRadius: 10, border: `1px solid ${COLORS.lineSoft}`, background: "rgba(6,11,9,0.74)", padding: 20, overflow: "hidden" }}>
                {/* Spots Chart */}
                <div style={{ position: "absolute", inset: 20, opacity: 1 - trenchesP, display: "flex", flexDirection: "column" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 12 }}>
                    <div>
                      <span style={{ fontFamily: FONTS.display, fontSize: 36, fontWeight: 600, color: COLORS.silver }}>${activePrice.toFixed(2)}</span>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 14, color: COLORS.emerald, marginLeft: 10 }}>+3.42%</span>
                    </div>
                  </div>
                  <div style={{ flex: 1, minHeight: 0 }}>
                    <svg width="100%" height="100%" viewBox="0 0 800 320" preserveAspectRatio="none">
                      {[60, 125, 190, 255].map((gy) => (
                        <line key={gy} x1="0" y1={gy} x2="800" y2={gy} stroke="rgba(221,231,226,0.06)" strokeWidth="1" />
                      ))}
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
                            <line x1={x} y1={yOf(c.h)} x2={x} y2={yOf(c.l)} stroke={col} strokeWidth="2" opacity={0.75} />
                            <rect x={x - 10} y={top} width="20" height={bh} rx="2" fill={col} />
                          </g>
                        );
                      })}
                    </svg>
                  </div>
                </div>

                {/* Trenches Discovery */}
                <div style={{ position: "absolute", inset: 20, opacity: trenchesP, display: "flex", flexDirection: "column", gap: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontFamily: FONTS.mono, fontSize: 13, letterSpacing: "0.14em", color: COLORS.iceMint }}>TRENCHES · DISCOVERY</span>
                    <StatusTag label="EMERGING & GRADUATED" tone="ice" style={{ fontSize: 10 }} />
                  </div>
                  {TRENCH_TOKENS.map((tok, i) => {
                    const hovered = trenchesP > 0.8 && i === Math.min(2, tHover);
                    return (
                      <div
                        key={tok.name}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          padding: "14px 18px",
                          borderRadius: 10,
                          border: `1px solid ${hovered ? "rgba(0,184,121,0.55)" : COLORS.lineSoft}`,
                          background: hovered ? "rgba(0,184,121,0.12)" : "rgba(17,26,23,0.72)",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                          <div style={{ width: 10, height: 10, background: tok.tag === "GRADUATED" ? COLORS.emerald : COLORS.iceMint, transform: "rotate(45deg)" }} />
                          <div>
                            <div style={{ fontFamily: FONTS.display, fontSize: 18, fontWeight: 600, color: COLORS.silver }}>{tok.name}</div>
                            <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: tok.tag === "GRADUATED" ? COLORS.emerald : COLORS.iceMint }}>
                              {tok.chain} · {tok.tag}
                            </div>
                          </div>
                        </div>
                        <span style={{ fontFamily: FONTS.mono, fontSize: 15, color: COLORS.emerald }}>{tok.chg}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Execution & Portfolio */}
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <div style={{ borderRadius: 10, border: `1px solid ${COLORS.lineSoft}`, background: "rgba(6,11,9,0.74)", padding: 18, display: "flex", flexDirection: "column", gap: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate }}>
                    <span>EXECUTION · SPOT</span>
                    <span style={{ color: COLORS.emerald }}>NON-CUSTODIAL</span>
                  </div>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      padding: "11px 14px",
                      borderRadius: 6,
                      border: `1px solid ${sizeFocused ? COLORS.emerald : COLORS.line}`,
                      background: COLORS.obsidian,
                      fontFamily: FONTS.mono,
                      boxShadow: sizeFocused ? "0 0 0 2px rgba(0,184,121,0.18)" : "none",
                    }}
                  >
                    <span style={{ fontSize: 12, color: COLORS.mutedSlate }}>SIZE</span>
                    <span style={{ fontSize: 18, color: COLORS.silver }}>
                      {sizeText}
                      {sizeFocused && frame % 16 < 8 && <span style={{ color: COLORS.emerald }}>|</span>}
                      {" "}SOL
                    </span>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <div
                      style={{
                        padding: "13px 0",
                        textAlign: "center",
                        borderRadius: 6,
                        background: COLORS.emerald,
                        color: COLORS.obsidian,
                        fontFamily: FONTS.sans,
                        fontWeight: 600,
                        fontSize: 15,
                        transform: `scale(${1 - buyPress * 0.06})`,
                      }}
                    >
                      Buy SOL
                    </div>
                    <div style={{ padding: "13px 0", textAlign: "center", borderRadius: 6, border: `1px solid rgba(229,72,77,0.52)`, color: COLORS.signalRed, fontFamily: FONTS.sans, fontWeight: 500, fontSize: 15 }}>
                      Sell
                    </div>
                  </div>
                </div>

                <div style={{ flex: 1, borderRadius: 10, border: `1px solid ${COLORS.lineSoft}`, background: "rgba(6,11,9,0.74)", padding: 18, display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                    <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate }}>PORTFOLIO</span>
                    <span style={{ fontFamily: FONTS.display, fontSize: 25, fontWeight: 600, color: COLORS.silver }}>
                      ${(54210 + prog(frame, buyClickF, buyClickF + 30) * 1628).toLocaleString("en-US", { maximumFractionDigits: 0 })}
                    </span>
                  </div>
                  {[
                    { a: "SOL", b: frame >= buyClickF + 6 ? "194.20" : "184.20", v: frame >= buyClickF + 6 ? "$31,615" : "$29,987", c: "+3.42%" },
                    { a: "ETH", b: "4.15", v: "$13,812", c: "+1.18%" },
                    { a: "USDC", b: "12,450.00", v: "$12,450", c: "0.00%" },
                  ].map((r) => (
                    <div key={r.a} style={{ display: "flex", justifyContent: "space-between", paddingTop: 8, borderTop: `1px solid ${COLORS.lineSoft}`, fontFamily: FONTS.mono, fontSize: 13 }}>
                      <span style={{ color: COLORS.silver }}>{r.a}</span>
                      <span style={{ color: COLORS.mutedSlate }}>{r.b}</span>
                      <span style={{ color: COLORS.silver }}>{r.v}</span>
                      <span style={{ color: COLORS.emerald }}>{r.c}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </LiquidGlassPanel>
        </div>

        {/* Order confirmation toast */}
        {toastIn > 0.01 && (
          <div
            style={{
              position: "absolute",
              right: isPort ? 54 : 108,
              bottom: isPort ? 280 : 84,
              opacity: toastIn,
              padding: "13px 20px",
              borderRadius: 8,
              background: "rgba(9,20,16,0.95)",
              border: `1px solid rgba(0,184,121,0.48)`,
              fontFamily: FONTS.mono,
              fontSize: 13,
              color: COLORS.iceMint,
            }}
          >
            ✓ SPOT ORDER SIMULATED · 10.00 SOL · ILLUSTRATIVE
          </div>
        )}
      </VirtualCamera>

      <GlassTransitionVeil progress={clamp01(frame / 22)} direction="in" />
      <GlassTransitionVeil progress={clamp01((frame - (durationFrames - 22)) / 22)} direction="out" />
    </AbsoluteFill>
  );
};
