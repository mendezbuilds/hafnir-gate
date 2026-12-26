import React from "react";
import { AbsoluteFill, Img, spring, staticFile, useCurrentFrame } from "remotion";
import { ArchitecturalBackdrop, StatusTag } from "../components/Backdrop";
import { HafnirGateSymbol, HafnirWordmark } from "../components/BrandMark";
import {
  AppShellV5,
  Box,
  CHAIN_RH_BOX,
  CHAIN_SOL_BOX,
  CamStep,
  CameraStageV5,
  CursorWaypoint,
  MAIN,
  PanelV5,
  boxCenter,
  boxStyle,
  evalTrackingCursor,
  hitTest,
  navBox,
} from "../components/AppShellV5";
import { GlassTransitionVeil } from "../components/LiquidGlass";
import { COLORS, FONTS, clamp01, easeInOutCubic, easeOutCubic, prog } from "../lib/tokens";

const FPS = 60;

// -------------------- 1. ARRIVAL --------------------
export const V5Arrival: React.FC<{ dur: number }> = ({ dur }) => {
  const f = useCurrentFrame();
  const lockF = Math.round(dur * 0.56);
  const sGate = spring({ frame: Math.max(0, f - lockF), fps: FPS, config: { stiffness: 260, damping: 24, mass: 0.7 } });
  const sWord = spring({ frame: Math.max(0, f - (lockF + 14)), fps: FPS, config: { stiffness: 240, damping: 26 } });
  const fadeOut = 1 - prog(f, dur - 22, dur, easeInOutCubic);

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.obsidianDeep, opacity: fadeOut, overflow: "hidden" }}>
      <AbsoluteFill style={{ opacity: prog(f, lockF - 14, lockF + 28) * 0.44 }}>
        <Img
          src={staticFile("plates/threshold_hero_16x9.png")}
          style={{ width: "100%", height: "100%", objectFit: "cover", filter: "blur(5px) brightness(0.45) contrast(1.06)" }}
        />
      </AbsoluteFill>
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at 50% 45%, rgba(0,184,121,${0.18 * prog(f, 8, lockF)}) 0%, transparent 48%)`,
        }}
      />
      {f < lockF + 18 && (
        <svg width={1920} height={1080} style={{ position: "absolute", inset: 0, opacity: 1 - prog(f, lockF, lockF + 18) }}>
          {Array.from({ length: 110 }, (_, i) => {
            const conv = easeInOutCubic(clamp01((f - (i % 14) * 1.4) / (lockF - 12)));
            const ang = i * 2.3999 + conv * 0.9;
            const rad = 520 * (1 - conv);
            const tx = 960 + (i % 2 === 0 ? -62 : 62);
            const ty = 468 + ((i % 7) - 3) * 24;
            const x = (960 + Math.cos(ang) * rad) * (1 - conv) + tx * conv;
            const y = (468 + Math.sin(ang) * rad * 0.58) * (1 - conv) + ty * conv;
            return (
              <rect
                key={i}
                x={x - 2.2}
                y={y - 2.2}
                width={4.4}
                height={4.4}
                transform={`rotate(45 ${x} ${y})`}
                fill={i % 4 === 0 ? COLORS.emerald : COLORS.iceMint}
                opacity={0.35 + 0.65 * conv}
              />
            );
          })}
        </svg>
      )}
      <div
        style={{
          position: "absolute",
          inset: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 22,
        }}
      >
        <div style={{ opacity: clamp01(sGate), transform: `scale(${0.86 + 0.14 * sGate})` }}>
          <HafnirGateSymbol size={172} pillarOffset={(1 - clamp01(sGate)) * 22} emeraldGlow={0.36} />
        </div>
        <div style={{ opacity: clamp01(sWord), transform: `translateY(${(1 - sWord) * 18}px)` }}>
          <HafnirWordmark width={330} />
        </div>
        <div style={{ width: clamp01(sWord) * 140, height: 2, background: COLORS.emerald }} />
        <div
          style={{
            opacity: clamp01(sWord),
            fontFamily: FONTS.mono,
            fontSize: 17,
            letterSpacing: "0.34em",
            color: COLORS.iceMint,
            paddingLeft: "0.34em",
          }}
        >
          SOVEREIGN BY DESIGN.
        </div>
      </div>
    </AbsoluteFill>
  );
};

// -------------------- 2. TRADE DESK -> TRENCHES (REAL SIDEBAR NAV!) --------------------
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

// Exact pixel-locked boxes for Trade & Trenches inside MAIN (324, 136, 1508, 874)
const CHART_BOX: Box = { x: MAIN.x, y: MAIN.y, w: 1004, h: 556 };
const TICKET_BOX: Box = { x: MAIN.x + 1024, y: MAIN.y, w: 484, h: 556 };
const SIZE_INPUT_BOX: Box = { x: TICKET_BOX.x + 24, y: TICKET_BOX.y + 138, w: TICKET_BOX.w - 48, h: 62 };
const BUY_BTN_BOX: Box = { x: TICKET_BOX.x + 24, y: TICKET_BOX.y + 286, w: 288, h: 56 };
const SELL_BTN_BOX: Box = { x: TICKET_BOX.x + 324, y: TICKET_BOX.y + 286, w: 136, h: 56 };
const PORTFOLIO_BOX: Box = { x: MAIN.x, y: MAIN.y + 576, w: 1004, h: 298 };
const TAPE_BOX: Box = { x: MAIN.x + 1024, y: MAIN.y + 576, w: 484, h: 298 };

// Trenches boxes
const TRENCH_FILTER_ALL: Box = { x: MAIN.x, y: MAIN.y, w: 104, h: 42 };
const TRENCH_FILTER_EMERG: Box = { x: MAIN.x + 116, y: MAIN.y, w: 140, h: 42 };
const TRENCH_FILTER_GRAD: Box = { x: MAIN.x + 268, y: MAIN.y, w: 148, h: 42 };
const TRENCH_LIST_BOX: Box = { x: MAIN.x, y: MAIN.y + 62, w: 940, h: 812 };
const TRENCH_PREVIEW_BOX: Box = { x: MAIN.x + 962, y: MAIN.y + 62, w: 546, h: 812 };
const trenchRowBox = (i: number): Box => ({ x: TRENCH_LIST_BOX.x + 22, y: TRENCH_LIST_BOX.y + 72 + i * 116, w: TRENCH_LIST_BOX.w - 44, h: 98 });

export const V5Trading: React.FC<{
  dur: number;
  chainRhF: number;
  chainSolF: number;
  sizeClickF: number;
  typeStartF: number;
  buyClickF: number;
  trenchesClickF: number;
  emergingClickF: number;
  hoverRowF: number;
}> = ({ dur, chainRhF, chainSolF, sizeClickF, typeStartF, buyClickF, trenchesClickF, emergingClickF, hoverRowF }) => {
  const f = useCurrentFrame();
  const exit = 1 - prog(f, dur - 18, dur, easeInOutCubic);

  const onTrenches = f >= trenchesClickF;
  const activeChain: "solana" | "rh" = f >= chainRhF && f < chainSolF ? "rh" : "solana";

  // Exact pixel-locked cursor waypoints — EVERY click hits the exact box center!
  const waypoints: CursorWaypoint[] = [
    { frame: 18, ...boxCenter(CHAIN_SOL_BOX), kind: "arrow", snapFrames: 18 },
    { frame: chainRhF, ...boxCenter(CHAIN_RH_BOX), kind: "hand", click: true, snapFrames: 18 },
    { frame: chainSolF, ...boxCenter(CHAIN_SOL_BOX), kind: "hand", click: true, snapFrames: 16 },
    { frame: sizeClickF, ...boxCenter(SIZE_INPUT_BOX, 40, 0), kind: "ibeam", click: true, snapFrames: 22 },
    { frame: buyClickF, ...boxCenter(BUY_BTN_BOX), kind: "hand", click: true, snapFrames: 18 },
    { frame: trenchesClickF, ...boxCenter(navBox("trenches")), kind: "hand", click: true, snapFrames: 26, arc: 40 },
    { frame: emergingClickF, ...boxCenter(TRENCH_FILTER_EMERG), kind: "hand", click: true, snapFrames: 20 },
    { frame: hoverRowF, ...boxCenter(trenchRowBox(0), 60, 0), kind: "hand", snapFrames: 20 },
    { frame: dur - 12, ...boxCenter(navBox("create-token")), kind: "hand", click: true, snapFrames: 24 },
  ];
  const cur = evalTrackingCursor(f, FPS, waypoints);

  const camSteps: CamStep[] = [
    { frame: 0, zoom: 1.0, fx: 960, fy: 540 },
    { frame: Math.max(10, chainRhF - 18), zoom: 1.18, fx: 1380, fy: 190 },
    { frame: Math.max(chainSolF + 8, sizeClickF - 22), zoom: 1.42, fx: 1520, fy: 390 },
    { frame: buyClickF + 34, zoom: 1.0, fx: 960, fy: 540 },
    { frame: Math.max(buyClickF + 56, trenchesClickF - 24), zoom: 1.14, fx: 420, fy: 360 },
    { frame: emergingClickF - 16, zoom: 1.08, fx: 980, fy: 500 },
    { frame: dur - 36, zoom: 1.0, fx: 960, fy: 540 },
  ];

  // Live trade state
  const str = "10.00";
  const chars = Math.min(str.length, Math.max(0, Math.floor((f - typeStartF) / 6) + 1));
  const sizeVal = f < typeStartF ? "2.50" : str.slice(0, chars);
  const sizeNum = parseFloat(sizeVal) || 0;
  const sizeFocused = f >= sizeClickF && f < buyClickF;
  const orderSubmitting = f >= buyClickF && f < buyClickF + 24;
  const orderFilled = f >= buyClickF + 24;
  const buyDip = f >= buyClickF && f <= buyClickF + 10 ? Math.sin(((f - buyClickF) / 10) * Math.PI) : 0;
  const candlesShown = 5 + prog(f, 0, Math.max(90, buyClickF + 30), easeOutCubic) * (CANDLES.length - 5);
  const activePrice = 145.4 + 17.4 * prog(f, 0, Math.max(90, buyClickF + 30), easeOutCubic);
  const filledToast = orderFilled ? clamp01(spring({ frame: f - (buyClickF + 24), fps: FPS, config: { stiffness: 300, damping: 25 } })) * (1 - prog(f, trenchesClickF - 18, trenchesClickF, easeInOutCubic)) : 0;

  // Trenches state
  const filterEmerg = f >= emergingClickF;
  const allTokens = [
    { name: "VECTRA", ticker: "VCT", stage: "EMERGING", ch: "SOL", chg: "+18.4%", curve: 74, vol: "$412K", holders: "1,284" },
    { name: "NORDR", ticker: "NDR", stage: "EMERGING", ch: "RH", chg: "+11.6%", curve: 58, vol: "$289K", holders: "842" },
    { name: "KILN", ticker: "KLN", stage: "GRADUATED", ch: "SOL", chg: "+9.2%", curve: 100, vol: "$1.18M", holders: "3,410" },
    { name: "SABLE", ticker: "SBL", stage: "GRADUATED", ch: "SOL", chg: "+4.7%", curve: 100, vol: "$860K", holders: "2,190" },
  ];
  const visibleTokens = filterEmerg ? allTokens.filter((t) => t.stage === "EMERGING") : allTokens;
  const selectedToken = f >= hoverRowF ? visibleTokens[0] : visibleTokens[0];
  const previewOp = f >= hoverRowF ? clamp01(spring({ frame: f - hoverRowF, fps: FPS, config: { stiffness: 280, damping: 26 } })) : 0.72;

  return (
    <AbsoluteFill style={{ opacity: exit }}>
      <ArchitecturalBackdrop plate="corridor" orientation="landscape" plateOpacity={0.32} gridOpacity={0.14} durationFrames={dur} />
      <CameraStageV5 frame={f} fps={FPS} steps={camSteps} cursor={cur}>
        <AppShellV5
          activeNav={onTrenches ? "trenches" : "trade"}
          pageTitle={onTrenches ? "Trenches" : "Trade"}
          pageSubtitle={onTrenches ? "DISCOVERY · EMERGING & GRADUATED · ILLUSTRATIVE" : "NON-CUSTODIAL SPOT EXECUTION · ILLUSTRATIVE"}
          activeChain={activeChain}
          cursor={cur}
        >
          {!onTrenches ? (
            <>
              {/* Live Candlestick Chart */}
              <PanelV5 box={CHART_BOX} style={{ padding: 24, display: "flex", flexDirection: "column" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 14 }}>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 13, color: COLORS.mutedSlate }}>SOL / USDC</span>
                      <StatusTag label={activeChain === "rh" ? "ROBINHOOD" : "SOLANA"} tone={activeChain === "rh" ? "ice" : "emerald"} dot style={{ fontSize: 10 }} />
                      <StatusTag label="ILLUSTRATIVE" tone="muted" style={{ fontSize: 10 }} />
                    </div>
                    <div style={{ display: "flex", alignItems: "baseline", gap: 12, marginTop: 4 }}>
                      <span style={{ fontFamily: FONTS.display, fontSize: 42, fontWeight: 700, color: COLORS.silver }}>
                        ${activePrice.toFixed(2)}
                      </span>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 15, color: COLORS.emerald }}>+3.42%</span>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, fontFamily: FONTS.mono, fontSize: 11 }}>
                    {["1m", "5m", "15m", "1h", "4h"].map((tf, i) => (
                      <div key={tf} style={{ padding: "5px 10px", borderRadius: 6, background: i === 2 ? "rgba(0,184,121,0.18)" : "rgba(255,255,255,0.03)", color: i === 2 ? COLORS.iceMint : COLORS.mutedSlate, border: `1px solid ${i === 2 ? "rgba(0,184,121,0.45)" : COLORS.lineSoft}` }}>
                        {tf}
                      </div>
                    ))}
                  </div>
                </div>
                <div style={{ flex: 1, minHeight: 0, position: "relative" }}>
                  <svg width="100%" height="100%" viewBox="0 0 920 390" preserveAspectRatio="none">
                    {[60, 150, 240, 330].map((y) => (
                      <line key={y} x1="0" y1={y} x2="920" y2={y} stroke="rgba(221,231,226,0.06)" strokeWidth="1" />
                    ))}
                    {CANDLES.map((c, idx) => {
                      const ap = clamp01(candlesShown - idx);
                      if (ap <= 0) return null;
                      const yOf = (p: number) => 360 - ((p - 140) / 25) * 320;
                      const x = 36 + idx * 48;
                      const col = c.c >= c.o ? COLORS.emerald : COLORS.signalRed;
                      const top = yOf(Math.max(c.o, c.c));
                      const bh = Math.max(4, yOf(Math.min(c.o, c.c)) - top) * easeOutCubic(ap);
                      return (
                        <g key={idx} opacity={ap}>
                          <line x1={x} y1={yOf(c.h)} x2={x} y2={yOf(c.l)} stroke={col} strokeWidth="2.2" />
                          <rect x={x - 12} y={top} width="24" height={bh} rx="2" fill={col} />
                        </g>
                      );
                    })}
                    {/* Live execution price marker when filled */}
                    {orderFilled && (
                      <g>
                        <line x1="0" y1={360 - ((activePrice - 140) / 25) * 320} x2="920" y2={360 - ((activePrice - 140) / 25) * 320} stroke={COLORS.iceMint} strokeWidth="1.5" strokeDasharray="6 6" opacity="0.7" />
                      </g>
                    )}
                  </svg>
                </div>
              </PanelV5>

              {/* Order Ticket with exact hit-tested inputs & buttons */}
              <PanelV5 box={TICKET_BOX} accent={orderFilled} style={{ padding: 24 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate }}>
                  <span>SPOT ORDER</span>
                  <span style={{ color: COLORS.emerald }}>MARKET</span>
                </div>
                <div style={{ marginTop: 18, display: "flex", gap: 8 }}>
                  <div style={{ flex: 1, padding: "10px 0", textAlign: "center", borderRadius: 8, background: "rgba(0,184,121,0.18)", border: `1px solid ${COLORS.emerald}`, color: COLORS.iceMint, fontFamily: FONTS.sans, fontSize: 14, fontWeight: 600 }}>Buy</div>
                  <div style={{ flex: 1, padding: "10px 0", textAlign: "center", borderRadius: 8, background: "rgba(255,255,255,0.03)", border: `1px solid ${COLORS.lineSoft}`, color: COLORS.mutedSlate, fontFamily: FONTS.sans, fontSize: 14 }}>Sell</div>
                </div>
                <div style={{ marginTop: 16, fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate, letterSpacing: "0.08em" }}>
                  SIZE (SOL)
                </div>
                <div style={{ marginTop: 100, fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate, display: "flex", justifyContent: "space-between" }}>
                  <span>EST. TOTAL</span>
                  <span style={{ color: COLORS.silver }}>${(sizeNum * activePrice).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
                <div style={{ marginTop: 10, fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate, display: "flex", justifyContent: "space-between" }}>
                  <span>SLIPPAGE</span>
                  <span style={{ color: COLORS.iceMint }}>0.50%</span>
                </div>
                <div style={{ marginTop: 130, padding: "12px 14px", borderRadius: 8, background: "rgba(255,255,255,0.03)", border: `1px solid ${COLORS.lineSoft}`, fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate }}>
                  Balance: {orderFilled ? "12,822.00" : "14,450.00"} USDC · Non-custodial
                </div>
                <div style={{ marginTop: 14, padding: "12px 14px", borderRadius: 8, background: orderFilled ? "rgba(0,184,121,0.12)" : "rgba(255,255,255,0.02)", border: `1px solid ${orderFilled ? "rgba(0,184,121,0.45)" : COLORS.lineSoft}`, fontFamily: FONTS.mono, fontSize: 11, color: orderFilled ? COLORS.iceMint : COLORS.mutedSlate }}>
                  {orderSubmitting ? "Submitting spot swap…" : orderFilled ? "✓ Filled 10.00 SOL @ $" + activePrice.toFixed(2) : "Ready · Sign with connected wallet"}
                </div>
              </PanelV5>

              {/* Size Input Box (EXACT shared coordinate box!) */}
              <div
                style={{
                  ...boxStyle(SIZE_INPUT_BOX),
                  borderRadius: 10,
                  padding: "0 16px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  background: COLORS.obsidian,
                  border: `1.5px solid ${sizeFocused ? COLORS.emerald : hitTest(cur.x, cur.y, SIZE_INPUT_BOX, 0) ? "rgba(185,245,222,0.5)" : COLORS.line}`,
                  boxShadow: sizeFocused ? "0 0 0 3px rgba(0,184,121,0.2)" : "none",
                  fontFamily: FONTS.mono,
                }}
              >
                <span style={{ fontSize: 22, fontWeight: 600, color: COLORS.silver }}>
                  {sizeVal}
                  {sizeFocused && f % 28 < 14 && <span style={{ color: COLORS.emerald, marginLeft: 1 }}>|</span>}
                </span>
                <span style={{ fontSize: 13, color: COLORS.iceMint }}>SOL</span>
              </div>

              {/* Buy SOL Button (EXACT shared coordinate box!) */}
              <div
                style={{
                  ...boxStyle(BUY_BTN_BOX),
                  borderRadius: 10,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: orderSubmitting ? "#009E66" : hitTest(cur.x, cur.y, BUY_BTN_BOX, 0) ? "#0FD18E" : COLORS.emerald,
                  color: COLORS.obsidianDeep,
                  fontFamily: FONTS.sans,
                  fontSize: 16,
                  fontWeight: 700,
                  transform: `scale(${1 - buyDip * 0.06})`,
                  boxShadow: hitTest(cur.x, cur.y, BUY_BTN_BOX, 0) ? "0 8px 24px rgba(0,184,121,0.38)" : "none",
                }}
              >
                {orderSubmitting ? "Submitting…" : orderFilled ? "✓ Order Filled" : "Buy SOL"}
              </div>
              <div
                style={{
                  ...boxStyle(SELL_BTN_BOX),
                  borderRadius: 10,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  border: "1px solid rgba(229,72,77,0.48)",
                  color: COLORS.signalRed,
                  fontFamily: FONTS.sans,
                  fontSize: 15,
                  fontWeight: 500,
                }}
              >
                Sell
              </div>

              {/* Portfolio live updating table */}
              <PanelV5 box={PORTFOLIO_BOX} style={{ padding: 22 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 14 }}>
                  <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate, letterSpacing: "0.12em" }}>PORTFOLIO POSITIONS</span>
                  <span style={{ fontFamily: FONTS.display, fontSize: 28, fontWeight: 700, color: COLORS.silver }}>
                    ${(54210 + prog(f, buyClickF + 20, buyClickF + 48) * 1628).toLocaleString("en-US", { maximumFractionDigits: 0 })}
                  </span>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", paddingBottom: 8, fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate, borderBottom: `1px solid ${COLORS.lineSoft}` }}>
                  <span>ASSET</span><span>CHAIN</span><span style={{ textAlign: "right" }}>BALANCE</span><span style={{ textAlign: "right" }}>24H</span>
                </div>
                {[
                  { a: "SOL", ch: "Solana", b: orderFilled ? "194.20" : "184.20", c: "+3.42%", flash: orderFilled && f < buyClickF + 75 },
                  { a: "ETH", ch: "Robinhood", b: "4.15", c: "+1.18%", flash: false },
                  { a: "USDC", ch: "Multi-Chain", b: orderFilled ? "12,822.00" : "14,450.00", c: "0.00%", flash: orderFilled && f < buyClickF + 75 },
                ].map((r) => (
                  <div key={r.a} style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", padding: "14px 8px", borderBottom: `1px solid ${COLORS.lineSoft}`, background: r.flash ? "rgba(0,184,121,0.12)" : "transparent", fontFamily: FONTS.mono, fontSize: 14, borderRadius: 6 }}>
                    <span style={{ color: COLORS.silver, fontWeight: 600 }}>{r.a}</span>
                    <span style={{ color: COLORS.mutedSlate }}>{r.ch}</span>
                    <span style={{ color: r.flash ? COLORS.iceMint : COLORS.silver, textAlign: "right" }}>{r.b}</span>
                    <span style={{ color: COLORS.emerald, textAlign: "right" }}>{r.c}</span>
                  </div>
                ))}
              </PanelV5>

              {/* Live Trade Tape */}
              <PanelV5 box={TAPE_BOX} style={{ padding: 22 }}>
                <div style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate, letterSpacing: "0.12em", marginBottom: 14 }}>RECENT EXECUTION</div>
                {[
                  ...(orderFilled ? [{ side: "BUY", amt: "10.00 SOL", px: activePrice.toFixed(2), t: "just now", highlight: true }] : []),
                  { side: "BUY", amt: "4.20 SOL", px: "160.15", t: "12s ago", highlight: false },
                  { side: "SELL", amt: "1.80 SOL", px: "159.40", t: "34s ago", highlight: false },
                  { side: "BUY", amt: "25.00 SOL", px: "158.90", t: "1m ago", highlight: false },
                ].slice(0, 4).map((t, i) => (
                  <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "11px 12px", marginBottom: 6, borderRadius: 8, background: t.highlight ? "rgba(0,184,121,0.14)" : "rgba(255,255,255,0.02)", border: `1px solid ${t.highlight ? "rgba(0,184,121,0.45)" : COLORS.lineSoft}`, fontFamily: FONTS.mono, fontSize: 12 }}>
                    <span style={{ color: t.side === "BUY" ? COLORS.emerald : COLORS.signalRed, fontWeight: 600 }}>{t.side} {t.amt}</span>
                    <span style={{ color: COLORS.silver }}>${t.px}</span>
                    <span style={{ color: COLORS.mutedSlate }}>{t.t}</span>
                  </div>
                ))}
              </PanelV5>

              {/* Order Filled Toast */}
              {filledToast > 0.01 && (
                <div style={{ position: "absolute", right: 86, bottom: 72, opacity: filledToast, transform: `translateY(${(1 - filledToast) * 18}px)`, padding: "14px 20px", borderRadius: 10, background: "rgba(9,24,18,0.96)", border: `1px solid ${COLORS.emerald}`, boxShadow: "0 16px 36px rgba(0,0,0,0.6)", fontFamily: FONTS.mono, fontSize: 13, color: COLORS.iceMint }}>
                  ✓ SPOT ORDER FILLED · 10.00 SOL · ILLUSTRATIVE
                </div>
              )}
            </>
          ) : (
            <>
              {/* TRENCHES VIEW — live filter tabs + hover preview panel */}
              {[
                { b: TRENCH_FILTER_ALL, lbl: "All", active: !filterEmerg },
                { b: TRENCH_FILTER_EMERG, lbl: "Emerging", active: filterEmerg },
                { b: TRENCH_FILTER_GRAD, lbl: "Graduated", active: false },
              ].map((t) => (
                <div key={t.lbl} style={{ ...boxStyle(t.b), borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: FONTS.sans, fontSize: 14, fontWeight: t.active ? 600 : 400, background: t.active ? "rgba(0,184,121,0.18)" : hitTest(cur.x, cur.y, t.b, 0) ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.03)", border: `1px solid ${t.active ? COLORS.emerald : COLORS.lineSoft}`, color: t.active ? COLORS.iceMint : COLORS.mutedSlate }}>
                  {t.lbl}
                </div>
              ))}

              <PanelV5 box={TRENCH_LIST_BOX} style={{ padding: 22 }}>
                <div style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.iceMint, letterSpacing: "0.14em" }}>
                  {filterEmerg ? "FILTERED · EMERGING STAGE" : "ALL LAUNCH STAGES"}
                </div>
              </PanelV5>

              {visibleTokens.map((tk, i) => {
                const rb = trenchRowBox(i);
                const hov = hitTest(cur.x, cur.y, rb, 0);
                return (
                  <div key={tk.name} style={{ ...boxStyle(rb), borderRadius: 12, padding: "0 22px", display: "flex", alignItems: "center", justifyContent: "space-between", background: hov ? "rgba(0,184,121,0.13)" : "rgba(17,26,23,0.78)", border: `1px solid ${hov ? COLORS.emerald : COLORS.lineSoft}` }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                      <div style={{ width: 12, height: 12, transform: "rotate(45deg)", background: tk.stage === "GRADUATED" ? COLORS.emerald : COLORS.iceMint }} />
                      <div>
                        <div style={{ fontFamily: FONTS.display, fontSize: 20, fontWeight: 600, color: COLORS.silver }}>
                          {tk.name} <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate }}>${tk.ticker}</span>
                        </div>
                        <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: tk.stage === "GRADUATED" ? COLORS.emerald : COLORS.iceMint, marginTop: 2 }}>
                          {tk.ch} · {tk.stage}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
                      <div style={{ width: 140 }}>
                        <div style={{ height: 6, borderRadius: 3, background: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
                          <div style={{ width: `${tk.curve}%`, height: "100%", background: tk.stage === "GRADUATED" ? COLORS.emerald : COLORS.iceMint }} />
                        </div>
                        <div style={{ fontFamily: FONTS.mono, fontSize: 10, color: COLORS.mutedSlate, marginTop: 4 }}>{tk.curve}% curve</div>
                      </div>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 16, fontWeight: 600, color: COLORS.emerald }}>{tk.chg}</span>
                    </div>
                  </div>
                );
              })}

              {/* Live Preview Panel updates on hover */}
              <PanelV5 box={TRENCH_PREVIEW_BOX} accent={f >= hoverRowF} style={{ padding: 28, opacity: previewOp }}>
                <StatusTag label={selectedToken.stage} tone={selectedToken.stage === "GRADUATED" ? "emerald" : "ice"} dot />
                <div style={{ fontFamily: FONTS.display, fontSize: 40, fontWeight: 700, color: COLORS.silver, marginTop: 18 }}>
                  {selectedToken.name}
                </div>
                <div style={{ fontFamily: FONTS.mono, fontSize: 14, color: COLORS.iceMint, marginTop: 4 }}>
                  ${selectedToken.ticker} · {selectedToken.ch} · ILLUSTRATIVE
                </div>
                <div style={{ marginTop: 32, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                  {[["24H VOLUME", selectedToken.vol], ["HOLDERS", selectedToken.holders], ["CURVE", `${selectedToken.curve}%`], ["CHANGE", selectedToken.chg]].map(([k, v]) => (
                    <div key={k} style={{ padding: "16px 18px", borderRadius: 10, background: "rgba(6,11,9,0.7)", border: `1px solid ${COLORS.lineSoft}` }}>
                      <div style={{ fontFamily: FONTS.mono, fontSize: 10, color: COLORS.mutedSlate }}>{k}</div>
                      <div style={{ fontFamily: FONTS.display, fontSize: 24, fontWeight: 600, color: COLORS.silver, marginTop: 6 }}>{v}</div>
                    </div>
                  ))}
                </div>
                <div style={{ marginTop: 28, fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate, marginBottom: 8 }}>BONDING PROGRESS</div>
                <div style={{ width: "100%", height: 12, borderRadius: 6, background: "rgba(255,255,255,0.06)", overflow: "hidden" }}>
                  <div style={{ width: `${selectedToken.curve}%`, height: "100%", background: `linear-gradient(90deg, ${COLORS.emerald}, ${COLORS.iceMint})` }} />
                </div>
                <div style={{ marginTop: 32, padding: "14px 18px", borderRadius: 10, background: "rgba(0,184,121,0.14)", border: `1px solid rgba(0,184,121,0.45)`, textAlign: "center", fontFamily: FONTS.sans, fontSize: 15, fontWeight: 600, color: COLORS.iceMint }}>
                  Open Live Chart
                </div>
              </PanelV5>
            </>
          )}
        </AppShellV5>
      </CameraStageV5>
      <GlassTransitionVeil progress={clamp01(f / 20)} direction="in" />
    </AbsoluteFill>
  );
};

// -------------------- 3. CREATE TOKEN -> DEPLOY -> LIVE LAUNCHPAD CURVE --------------------
const FORM_PANEL: Box = { x: MAIN.x, y: MAIN.y, w: 540, h: 874 };
const NAME_INPUT: Box = { x: FORM_PANEL.x + 28, y: FORM_PANEL.y + 150, w: FORM_PANEL.w - 56, h: 60 };
const TICKER_INPUT: Box = { x: FORM_PANEL.x + 28, y: FORM_PANEL.y + 258, w: FORM_PANEL.w - 56, h: 60 };
const DEPLOY_BTN: Box = { x: FORM_PANEL.x + 28, y: FORM_PANEL.y + 470, w: FORM_PANEL.w - 56, h: 62 };
const CURVE_PANEL: Box = { x: MAIN.x + 564, y: MAIN.y, w: 944, h: 556 };
const FEED_PANEL: Box = { x: MAIN.x + 564, y: MAIN.y + 576, w: 944, h: 298 };

export const V5Launchpad: React.FC<{
  dur: number;
  nameF: number;
  tickerF: number;
  deployF: number;
  gradF: number;
}> = ({ dur, nameF, tickerF, deployF, gradF }) => {
  const f = useCurrentFrame();
  const exit = 1 - prog(f, dur - 18, dur, easeInOutCubic);

  const waypoints: CursorWaypoint[] = [
    { frame: Math.max(12, nameF - 8), ...boxCenter(NAME_INPUT), kind: "ibeam", click: true, snapFrames: 20 },
    { frame: Math.max(nameF + 26, tickerF - 8), ...boxCenter(TICKER_INPUT), kind: "ibeam", click: true, snapFrames: 18 },
    { frame: deployF, ...boxCenter(DEPLOY_BTN), kind: "hand", click: true, snapFrames: 20 },
    { frame: dur - 12, ...boxCenter(navBox("arena")), kind: "hand", click: true, snapFrames: 26, arc: 45 },
  ];
  const cur = evalTrackingCursor(f, FPS, waypoints);

  const camSteps: CamStep[] = [
    { frame: 0, zoom: 1.0, fx: 960, fy: 540 },
    { frame: Math.max(8, nameF - 18), zoom: 1.38, fx: 590, fy: 450 },
    { frame: deployF + 20, zoom: 1.15, fx: 1220, fy: 470 },
    { frame: dur - 36, zoom: 1.0, fx: 960, fy: 540 },
  ];

  const nm = "AEGIS";
  const tk = "AGS";
  const typedNm = f < nameF ? "" : nm.slice(0, Math.min(nm.length, Math.floor((f - nameF) / 6) + 1));
  const typedTk = f < tickerF ? "" : tk.slice(0, Math.min(tk.length, Math.floor((f - tickerF) / 6) + 1));
  const deployed = f >= deployF + 18;
  const deploying = f >= deployF && f < deployF + 18;
  const dip = f >= deployF && f <= deployF + 10 ? Math.sin(((f - deployF) / 10) * Math.PI) : 0;

  const curveP = deployed ? prog(f, deployF + 18, gradF, easeInOutCubic) : 0;
  const pct = Math.round(curveP * 100);
  const grad = curveP >= 0.995;

  const pts: string[] = [];
  for (let i = 0; i <= 54; i++) {
    const t = i / 54;
    if (t > curveP) break;
    pts.push(`${(40 + t * 820).toFixed(1)},${(340 - Math.pow(t, 1.48) * 268).toFixed(1)}`);
  }
  const hx = 40 + curveP * 820;
  const hy = 340 - Math.pow(curveP, 1.48) * 268;

  const liveBuys = [
    { w: "4mQx…9a", amt: "+2.40 SOL", th: 0.18 },
    { w: "8kZp…3e", amt: "+4.10 SOL", th: 0.42 },
    { w: "2vNr…7c", amt: "+6.50 SOL", th: 0.68 },
    { w: "9dLt…1b", amt: "+9.00 SOL", th: 0.90 },
  ].filter((b) => curveP >= b.th);

  return (
    <AbsoluteFill style={{ opacity: exit }}>
      <ArchitecturalBackdrop plate="corridor" orientation="landscape" plateOpacity={0.3} gridOpacity={0.16} durationFrames={dur} />
      <CameraStageV5 frame={f} fps={FPS} steps={camSteps} cursor={cur}>
        <AppShellV5
          activeNav={deployed ? "launchpad" : "create-token"}
          pageTitle={deployed ? "Launchpad · AEGIS ($AGS)" : "Create Token"}
          pageSubtitle={deployed ? "BONDING CURVE & GRADUATION · ILLUSTRATIVE" : "TOKEN CREATION & LAUNCH CONFIG · ILLUSTRATIVE"}
          cursor={cur}
        >
          <PanelV5 box={FORM_PANEL} accent={grad} style={{ padding: 28 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <Img src={staticFile("plates/token_glass.png")} style={{ width: 58, height: 58, objectFit: "contain" }} />
              <div>
                <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.emerald, letterSpacing: "0.14em" }}>TOKEN CONFIG</div>
                <div style={{ fontFamily: FONTS.display, fontSize: 22, fontWeight: 600, color: COLORS.silver }}>Launchpad Draft</div>
              </div>
            </div>
            <div style={{ marginTop: 32, fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate }}>TOKEN NAME</div>
            <div style={{ marginTop: 84, fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate }}>TICKER SYMBOL</div>
            <div style={{ marginTop: 84, fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate }}>NETWORK</div>
            <div style={{ marginTop: 10, padding: "14px 16px", borderRadius: 10, background: "rgba(6,11,9,0.75)", border: `1px solid ${COLORS.lineSoft}`, fontFamily: FONTS.mono, fontSize: 13, color: COLORS.silver }}>
              Solana · Robinhood Chain Compatible
            </div>
            <div style={{ marginTop: 204, padding: "16px 18px", borderRadius: 10, background: grad ? "rgba(0,184,121,0.16)" : "rgba(255,255,255,0.03)", border: `1px solid ${grad ? COLORS.emerald : COLORS.lineSoft}`, fontFamily: FONTS.mono, fontSize: 12, color: grad ? COLORS.iceMint : COLORS.mutedSlate }}>
              {grad ? "✓ GRADUATED TO LIQUIDITY POOL" : deployed ? "● BONDING CURVE LIVE — ACCEPTING BUYS" : "Ready to deploy token contract"}
            </div>
          </PanelV5>

          {/* Exact Input Boxes */}
          <div style={{ ...boxStyle(NAME_INPUT), borderRadius: 10, padding: "0 18px", display: "flex", alignItems: "center", background: COLORS.obsidian, border: `1.5px solid ${f >= nameF - 8 && f < tickerF - 8 ? COLORS.emerald : COLORS.line}`, fontFamily: FONTS.display, fontSize: 22, fontWeight: 600, color: COLORS.silver }}>
            {typedNm || <span style={{ color: COLORS.mutedSlate, fontWeight: 400, fontSize: 16 }}>Enter token name…</span>}
            {f >= nameF - 8 && f < tickerF - 8 && f % 28 < 14 && <span style={{ color: COLORS.emerald, marginLeft: 2 }}>|</span>}
          </div>
          <div style={{ ...boxStyle(TICKER_INPUT), borderRadius: 10, padding: "0 18px", display: "flex", alignItems: "center", background: COLORS.obsidian, border: `1.5px solid ${f >= tickerF - 8 && f < deployF ? COLORS.emerald : COLORS.line}`, fontFamily: FONTS.mono, fontSize: 19, color: COLORS.iceMint }}>
            {typedTk || <span style={{ color: COLORS.mutedSlate, fontSize: 15 }}>Ticker (e.g. AGS)</span>}
            {f >= tickerF - 8 && f < deployF && f % 28 < 14 && <span style={{ color: COLORS.emerald, marginLeft: 2 }}>|</span>}
          </div>
          <div style={{ ...boxStyle(DEPLOY_BTN), borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", background: grad ? "rgba(0,184,121,0.22)" : hitTest(cur.x, cur.y, DEPLOY_BTN, 0) ? "#0FD18E" : COLORS.emerald, border: grad ? `1px solid ${COLORS.emerald}` : "none", color: grad ? COLORS.iceMint : COLORS.obsidianDeep, fontFamily: FONTS.sans, fontSize: 16, fontWeight: 700, transform: `scale(${1 - dip * 0.06})` }}>
            {deploying ? "Deploying…" : grad ? "✓ Launched & Graduated" : deployed ? "Live on Bonding Curve" : "Deploy Token"}
          </div>

          {/* Live Bonding Curve Panel */}
          <PanelV5 box={CURVE_PANEL} accent={grad} style={{ padding: 26, display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <div>
                <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate, letterSpacing: "0.14em" }}>BONDING CURVE PROGRESSION</div>
                <div style={{ fontFamily: FONTS.display, fontSize: 58, fontWeight: 700, color: grad ? COLORS.iceMint : COLORS.silver, lineHeight: 1.05 }}>{pct}%</div>
              </div>
              <StatusTag label={grad ? "GRADUATED" : deployed ? "TRADING LIVE" : "PRE-LAUNCH"} tone={grad ? "emerald" : deployed ? "ice" : "muted"} dot />
            </div>
            <div style={{ flex: 1, minHeight: 0, marginTop: 10 }}>
              <svg width="100%" height="100%" viewBox="0 0 900 370" preserveAspectRatio="none">
                <defs>
                  <linearGradient id="v5cFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={COLORS.emerald} stopOpacity={0.38} />
                    <stop offset="100%" stopColor={COLORS.emerald} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <line x1="40" y1="72" x2="860" y2="72" stroke={COLORS.iceMint} strokeWidth="1.5" strokeDasharray="8 8" opacity={0.5} />
                <text x="860" y="60" textAnchor="end" fill={COLORS.iceMint} fontSize="13" fontFamily={FONTS.mono}>100% GRADUATION THRESHOLD</text>
                {pts.length > 1 && <path d={`M 40,340 L ${pts.join(" L ")} L ${hx.toFixed(1)},340 Z`} fill="url(#v5cFill)" />}
                {pts.length > 1 && <polyline points={pts.join(" ")} fill="none" stroke={COLORS.emerald} strokeWidth="4.5" strokeLinecap="round" />}
                {deployed && <g transform={`translate(${hx} ${hy})`}><rect x="-8" y="-8" width="16" height="16" transform="rotate(45)" fill={COLORS.iceMint} /></g>}
              </svg>
            </div>
          </PanelV5>

          {/* Live Curve Buy Feed */}
          <PanelV5 box={FEED_PANEL} style={{ padding: 22 }}>
            <div style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate, letterSpacing: "0.12em", marginBottom: 12 }}>
              LIVE BONDING CURVE ACTIVITY · ILLUSTRATIVE
            </div>
            {liveBuys.length === 0 ? (
              <div style={{ padding: "48px 0", textAlign: "center", fontFamily: FONTS.mono, fontSize: 13, color: COLORS.mutedSlate }}>
                Waiting for deployment…
              </div>
            ) : (
              liveBuys.slice().reverse().map((b) => (
                <div key={b.w} style={{ display: "flex", justifyContent: "space-between", padding: "12px 16px", marginBottom: 8, borderRadius: 8, background: "rgba(0,184,121,0.09)", border: `1px solid rgba(0,184,121,0.32)`, fontFamily: FONTS.mono, fontSize: 13 }}>
                  <span style={{ color: COLORS.silver }}>{b.w} bought $AGS</span>
                  <span style={{ color: COLORS.emerald, fontWeight: 600 }}>{b.amt}</span>
                </div>
              ))
            )}
          </PanelV5>
        </AppShellV5>
      </CameraStageV5>
      <GlassTransitionVeil progress={clamp01(f / 20)} direction="in" />
    </AbsoluteFill>
  );
};

// -------------------- 4. ARENA: CLICK EVERY MISSION + CURSOR TRACKS LEADERBOARD ROW --------------------
const MISSION_PANEL: Box = { x: MAIN.x, y: MAIN.y, w: 720, h: 874 };
const LB_PANEL: Box = { x: MAIN.x + 744, y: MAIN.y, w: 764, h: 874 };
const MISSION_CLAIM_BOX = (i: number): Box => ({ x: MISSION_PANEL.x + MISSION_PANEL.w - 154, y: MISSION_PANEL.y + 132 + i * 168, w: 124, h: 46 });
const MISSIONS = [
  { k: "DAILY", t: "Execute 3 Spot Swaps", p: 150 },
  { k: "WEEKLY", t: "Cross-Chain Discovery", p: 400 },
  { k: "SPECIAL", t: "Seasonal Qualifier", p: 750 },
  { k: "QUEST", t: "Launchpad Track", p: 500 },
];

export const V5Arena: React.FC<{
  dur: number;
  claimStartF: number;
  lbF: number;
  hop6: number;
  hop4: number;
  hop2: number;
  hop1: number;
}> = ({ dur, claimStartF, lbF, hop6, hop4, hop2, hop1 }) => {
  const f = useCurrentFrame();
  const exit = 1 - prog(f, dur - 18, dur, easeInOutCubic);

  // Claim click frames spaced cleanly so cursor physically clicks EVERY mission!
  const claimFrames = [0, 1, 2, 3].map((i) => claimStartF + i * 34);

  // Step-hop leaderboard math (shared by BOTH the row render AND the live tracking cursor!)
  const s4 = spring({ frame: Math.max(0, f - hop4), fps: FPS, config: { stiffness: 300, damping: 24, mass: 0.72 } });
  const s2 = spring({ frame: Math.max(0, f - hop2), fps: FPS, config: { stiffness: 300, damping: 24, mass: 0.72 } });
  const s1 = spring({ frame: Math.max(0, f - hop1), fps: FPS, config: { stiffness: 300, damping: 24, mass: 0.72 } });
  const getHeroSlot = (fr: number) => {
    const a4 = spring({ frame: Math.max(0, fr - hop4), fps: FPS, config: { stiffness: 300, damping: 24, mass: 0.72 } });
    const a2 = spring({ frame: Math.max(0, fr - hop2), fps: FPS, config: { stiffness: 300, damping: 24, mass: 0.72 } });
    const a1 = spring({ frame: Math.max(0, fr - hop1), fps: FPS, config: { stiffness: 300, damping: 24, mass: 0.72 } });
    return 5 - 2 * clamp01(a4) - 2 * clamp01(a2) - 1 * clamp01(a1);
  };
  const rowH = 92;
  const rowGap = 12;
  const lbListTop = LB_PANEL.y + 112;
  const heroSlot = getHeroSlot(f);
  const heroRankInt = f < hop4 ? 6 : f < hop2 ? 4 : f < hop1 ? 2 : 1;
  // Strictly monotonic, rank-consistent points (reconciles 1:1 with 2,940 + 150 + 400 + 750 + 500 = 4,740!)
  const heroPts =
    f < hop4
      ? 2940 + (f >= claimFrames[0] ? 150 : 0) // #06: 2,940 -> 3,090 (< #05 @drake_sol 3,180)
      : f < hop2
        ? 3490 // #04: 3,090 + 400 = 3,490 (> @meridian 3,420, < @talia_node 3,690)
        : f < hop1
          ? 4240 // #02: 3,490 + 750 = 4,240 (> @soren_fx 3,960, < @kora_quant 4,280)
          : 4740; // #01: 4,240 + 500 = 4,740 (> @kora_quant 4,280)
  void claimFrames;

  // Cursor clicks ALL 4 missions, then DYNAMICALLY TRACKS @vex_desk as it climbs #06 -> #01, then clicks it!
  const waypoints: CursorWaypoint[] = [
    { frame: claimFrames[0], ...boxCenter(MISSION_CLAIM_BOX(0)), kind: "hand", click: true, snapFrames: 20 },
    { frame: claimFrames[1], ...boxCenter(MISSION_CLAIM_BOX(1)), kind: "hand", click: true, snapFrames: 18 },
    { frame: claimFrames[2], ...boxCenter(MISSION_CLAIM_BOX(2)), kind: "hand", click: true, snapFrames: 18 },
    { frame: claimFrames[3], ...boxCenter(MISSION_CLAIM_BOX(3)), kind: "hand", click: true, snapFrames: 18 },
    {
      frame: Math.max(claimFrames[3] + 24, hop6),
      pos: (fr) => ({ x: LB_PANEL.x + LB_PANEL.w - 190, y: lbListTop + getHeroSlot(fr) * (rowH + rowGap) + rowH / 2 }),
      kind: "hand",
      snapFrames: 24,
    },
    {
      frame: dur - 14,
      pos: (fr) => ({ x: LB_PANEL.x + LB_PANEL.w - 190, y: lbListTop + getHeroSlot(fr) * (rowH + rowGap) + rowH / 2 }),
      kind: "hand",
      click: true,
      snapFrames: 12,
    },
  ];
  const cur = evalTrackingCursor(f, FPS, waypoints);

  const camSteps: CamStep[] = [
    { frame: 0, zoom: 1.0, fx: 960, fy: 540 },
    { frame: Math.max(10, claimStartF - 20), zoom: 1.24, fx: 720, fy: 520 },
    { frame: Math.max(claimFrames[3] + 10, lbF - 16), zoom: 1.32, fx: 1440, fy: 560 },
    { frame: hop2, zoom: 1.36, fx: 1440, fy: 360 },
    { frame: dur - 34, zoom: 1.08, fx: 1320, fy: 360 },
  ];

  const others = [
    { name: "@kora_quant", pts: 4280, base: 0 },
    { name: "@soren_fx", pts: 3960, base: 1 },
    { name: "@talia_node", pts: 3690, base: 2 },
    { name: "@meridian", pts: 3420, base: 3 },
    { name: "@drake_sol", pts: 3180, base: 4 },
  ];
  // Suppress unused variable warnings for s4/s2/s1 while keeping clarity
  void s4; void s2; void s1;

  return (
    <AbsoluteFill style={{ opacity: exit }}>
      <ArchitecturalBackdrop plate="corridor" orientation="landscape" plateOpacity={0.32} gridOpacity={0.16} durationFrames={dur} />
      <CameraStageV5 frame={f} fps={FPS} steps={camSteps} cursor={cur}>
        <AppShellV5
          activeNav="arena"
          pageTitle="Arena"
          pageSubtitle="MISSIONS, QUESTS & LIVE LEADERBOARD · SEASON 01 · ILLUSTRATIVE"
          cursor={cur}
        >
          <PanelV5 box={MISSION_PANEL} style={{ padding: 26 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.iceMint, letterSpacing: "0.14em" }}>MISSIONS &amp; QUESTS</span>
              <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.emerald }}>TOTAL: {heroPts.toLocaleString("en-US")} PTS</span>
            </div>
            {MISSIONS.map((m, i) => {
              const claimed = f >= claimFrames[i];
              const pop = spring({ frame: Math.max(0, f - claimFrames[i]), fps: FPS, config: { stiffness: 320, damping: 20 } });
              const floatDelta = claimed && f < claimFrames[i] + 55 ? (f - claimFrames[i]) / 55 : -1;
              return (
                <div
                  key={m.t}
                  style={{
                    position: "absolute",
                    left: 26,
                    right: 26,
                    top: 100 + i * 168,
                    height: 112,
                    padding: "0 22px",
                    borderRadius: 12,
                    border: `1px solid ${claimed ? "rgba(0,184,121,0.52)" : COLORS.lineSoft}`,
                    background: claimed ? "rgba(0,184,121,0.11)" : "rgba(6,11,9,0.72)",
                    display: "flex",
                    alignItems: "center",
                    transform: `scale(${claimed ? 1 + (1 - clamp01(pop)) * 0.03 : 1})`,
                  }}
                >
                  <div>
                    <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: claimed ? COLORS.emerald : COLORS.mutedSlate }}>{m.k}</div>
                    <div style={{ fontFamily: FONTS.display, fontSize: 22, fontWeight: 600, color: COLORS.silver, marginTop: 4 }}>{m.t}</div>
                    <div style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.iceMint, marginTop: 4 }}>+{m.p} PTS</div>
                  </div>
                  {floatDelta >= 0 && (
                    <div style={{ position: "absolute", right: 28, top: -10 - floatDelta * 36, opacity: 1 - floatDelta, fontFamily: FONTS.mono, fontSize: 14, fontWeight: 700, color: COLORS.iceMint }}>
                      +{m.p} PTS
                    </div>
                  )}
                </div>
              );
            })}
          </PanelV5>

          {/* Exact clickable Mission Claim buttons */}
          {MISSIONS.map((m, i) => {
            const b = MISSION_CLAIM_BOX(i);
            const claimed = f >= claimFrames[i];
            const hov = hitTest(cur.x, cur.y, b, 0);
            return (
              <div key={m.t + "btn"} style={{ ...boxStyle(b), borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: FONTS.mono, fontSize: 12, fontWeight: 700, background: claimed ? "rgba(0,184,121,0.22)" : hov ? "#0FD18E" : COLORS.emerald, border: claimed ? `1px solid ${COLORS.emerald}` : "none", color: claimed ? COLORS.iceMint : COLORS.obsidianDeep }}>
                {claimed ? "✓ CLAIMED" : "CLAIM"}
              </div>
            );
          })}

          {/* Live Leaderboard */}
          <PanelV5 box={LB_PANEL} accent style={{ padding: 26 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.emerald, letterSpacing: "0.14em" }}>LIVE LEADERBOARD</span>
              <StatusTag label={`YOU: #0${heroRankInt}`} tone="emerald" dot />
            </div>
          </PanelV5>

          {others.map((o) => {
            const pushed = o.base >= Math.round(heroSlot) ? 1 : 0;
            const y = lbListTop + (o.base + pushed) * (rowH + rowGap);
            return (
              <div
                key={o.name}
                style={{
                  position: "absolute",
                  left: LB_PANEL.x + 26,
                  top: y,
                  width: LB_PANEL.w - 52,
                  height: rowH,
                  padding: "0 22px",
                  borderRadius: 12,
                  border: `1px solid ${COLORS.lineSoft}`,
                  background: "rgba(6,11,9,0.78)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
                  <span style={{ fontFamily: FONTS.mono, fontSize: 16, color: COLORS.mutedSlate, width: 42 }}>#0{o.base + pushed + 1}</span>
                  <span style={{ fontFamily: FONTS.sans, fontSize: 19, color: COLORS.silver }}>{o.name}</span>
                </div>
                <span style={{ fontFamily: FONTS.mono, fontSize: 16, color: COLORS.silver }}>{o.pts.toLocaleString("en-US")} PTS</span>
              </div>
            );
          })}

          {/* @vex_desk row — cursor physically rides this row center all the way to #01! */}
          <div
            style={{
              position: "absolute",
              left: LB_PANEL.x + 26,
              top: lbListTop + heroSlot * (rowH + rowGap),
              width: LB_PANEL.w - 52,
              height: rowH,
              padding: "0 22px",
              borderRadius: 12,
              border: `2px solid ${COLORS.emerald}`,
              background: "linear-gradient(90deg, rgba(0,184,121,0.26) 0%, rgba(0,184,121,0.14) 100%)",
              boxShadow: "0 14px 36px rgba(0,184,121,0.28)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              zIndex: 8,
            }}
          >
            <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
              <span style={{ fontFamily: FONTS.mono, fontSize: 18, fontWeight: 700, color: COLORS.iceMint, width: 42 }}>#0{heroRankInt}</span>
              <span style={{ fontFamily: FONTS.sans, fontSize: 20, fontWeight: 700, color: COLORS.silver }}>@vex_desk</span>
              <StatusTag label="YOU" tone="emerald" style={{ fontSize: 10, padding: "2px 7px" }} />
            </div>
            <span style={{ fontFamily: FONTS.mono, fontSize: 18, fontWeight: 700, color: COLORS.iceMint }}>
              {heroPts.toLocaleString("en-US")} PTS
            </span>
          </div>
        </AppShellV5>
      </CameraStageV5>
      <GlassTransitionVeil progress={clamp01(f / 20)} direction="in" />
    </AbsoluteFill>
  );
};
