import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import {
  ArchitecturalBackdrop,
  GlassCard,
  SceneHeader,
  StatusTag,
} from "../components/Backdrop";
import { HafnirGateSymbol } from "../components/BrandMark";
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

const PORTFOLIO_ROWS = [
  { asset: "SOL", bal: "184.20", val: "$29,987", chg: "+3.42%", pos: true },
  { asset: "ETH", bal: "4.15", val: "$13,812", chg: "+1.18%", pos: true },
  { asset: "USDC", bal: "12,450.00", val: "$12,450", chg: "0.00%", pos: true },
];

export const Scene2Trading: React.FC<{ orientation: Orientation; durationFrames?: number }> = ({ orientation, durationFrames = 360 }) => {
  const frame = useCurrentFrame(); // 0..360 (or 330 in V2)
  const isPort = orientation === "portrait";
  const win = fadeWindow(frame, durationFrames, 18, 16);

  const headIn = prog(frame, 4, 34, easeOutQuint);
  const deckIn = prog(frame, 18, 56, easeOutQuint);
  // Animated tab switch from Spots -> Trenches at frame 155, back to Spots/Buy at 240
  const tabToTrenches = prog(frame, 152, 174, easeInOutCubic) - prog(frame, 224, 246, easeInOutCubic);
  const trenchesPanelIn = clamp01(tabToTrenches);
  // Interactive Buy press around frame 252 (local 252 = global 492 ~16.4s)
  const buyPress = frame >= 250 && frame <= 262 ? Math.sin(((frame - 250) / 12) * Math.PI) : 0;
  const toastIn = prog(frame, 256, 276, easeOutQuint) * (1 - prog(frame, 322, 342, easeInOutCubic));

  // Candle reveal progression
  const candlesShown = 3 + prog(frame, 26, 250, easeOutCubic) * (CANDLES.length - 3);
  const activePrice = 144.8 + (162.8 - 144.8) * prog(frame, 26, 250, easeOutCubic);

  // Subtle floating 3D parallax camera settle
  const deckRotateX = (1 - deckIn) * 6;
  const deckY = (1 - deckIn) * 32;

  return (
    <AbsoluteFill style={{ opacity: win }}>
      <ArchitecturalBackdrop
        plate="corridor"
        orientation={orientation}
        plateOpacity={0.44}
        plateZoomFrom={1.03}
        plateZoomTo={1.11}
        gridOpacity={0.14}
        durationFrames={durationFrames}
      />

      <div
        style={{
          position: "absolute",
          inset: 0,
          padding: isPort ? "132px 54px 268px 54px" : "60px 84px 56px 84px",
          display: "flex",
          flexDirection: "column",
          gap: isPort ? 26 : 24,
        }}
      >
        <SceneHeader
          index="01"
          eyebrow="The Trading Ecosystem"
          title="Disciplined execution. Multi-chain depth."
          subtitle="Spots, Trenches discovery, live analytics, and unified portfolio tracking across Solana and Robinhood Chain."
          orientation={orientation}
          opacity={headIn}
          translateY={(1 - headIn) * 20}
          rightBadge={
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <StatusTag label="SOLANA" tone="emerald" dot />
              <StatusTag label="ROBINHOOD CHAIN" tone="ice" dot />
              <StatusTag label="ILLUSTRATIVE" tone="muted" />
            </div>
          }
        />

        {/* Floating Glass Trading Terminal */}
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            perspective: 1400,
            opacity: deckIn,
            transform: `translateY(${deckY}px) rotateX(${deckRotateX}deg)`,
          }}
        >
          <GlassCard
            accentTop
            strong
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              padding: isPort ? 22 : 24,
              gap: isPort ? 18 : 18,
            }}
          >
            {/* Top App Bar with animated sliding tab pill */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                borderBottom: `1px solid ${COLORS.lineSoft}`,
                paddingBottom: 14,
                gap: 12,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                <HafnirGateSymbol size={26} />
                <div
                  style={{
                    position: "relative",
                    display: "flex",
                    background: "rgba(255,255,255,0.03)",
                    border: `1px solid ${COLORS.lineSoft}`,
                    borderRadius: 8,
                    padding: 3,
                    gap: 2,
                  }}
                >
                  {/* Sliding active pill */}
                  <div
                    style={{
                      position: "absolute",
                      top: 3,
                      bottom: 3,
                      left: 3 + trenchesPanelIn * (isPort ? 104 : 114),
                      width: isPort ? 100 : 110,
                      borderRadius: 6,
                      background: "rgba(0, 184, 121, 0.16)",
                      border: `1px solid rgba(0, 184, 121, 0.36)`,
                    }}
                  />
                  {["Spots", "Trenches"].map((tab, idx) => {
                    const active = idx === 0 ? trenchesPanelIn < 0.5 : trenchesPanelIn >= 0.5;
                    return (
                      <div
                        key={tab}
                        style={{
                          position: "relative",
                          zIndex: 1,
                          width: isPort ? 100 : 110,
                          textAlign: "center",
                          padding: "7px 0",
                          fontFamily: FONTS.sans,
                          fontSize: isPort ? 15 : 14,
                          fontWeight: 500,
                          color: active ? COLORS.iceMint : COLORS.mutedSlate,
                        }}
                      >
                        {tab}
                      </div>
                    );
                  })}
                </div>
                {!isPort && (
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginLeft: 8 }}>
                    <span style={{ fontFamily: FONTS.sans, fontSize: 13, color: COLORS.mutedSlate }}>
                      Perps
                    </span>
                    <StatusTag label="COMING SOON" tone="amber" style={{ fontSize: 10, padding: "2px 7px" }} />
                  </div>
                )}
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                <span
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: isPort ? 16 : 14,
                    color: COLORS.silver,
                  }}
                >
                  SOL / USDC
                </span>
                <span
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: isPort ? 17 : 15,
                    color: COLORS.emerald,
                    fontWeight: 500,
                  }}
                >
                  {activePrice.toFixed(2)}
                </span>
              </div>
            </div>

            {/* Body Grid */}
            <div
              style={{
                flex: 1,
                display: "grid",
                gridTemplateColumns: isPort ? "1fr" : "1.85fr 1fr",
                gridTemplateRows: isPort ? "1fr auto" : "1fr",
                gap: isPort ? 16 : 20,
                minHeight: 0,
              }}
            >
              {/* Chart / Trenches Swap Panel */}
              <div
                style={{
                  position: "relative",
                  borderRadius: 10,
                  border: `1px solid ${COLORS.lineSoft}`,
                  background: "rgba(6, 11, 9, 0.72)",
                  padding: isPort ? 18 : 22,
                  overflow: "hidden",
                }}
              >
                {/* Live Candlestick View */}
                <div
                  style={{
                    position: "absolute",
                    inset: isPort ? 18 : 22,
                    opacity: 1 - trenchesPanelIn,
                    transform: `translateY(${-trenchesPanelIn * 16}px)`,
                    display: "flex",
                    flexDirection: "column",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: 14,
                    }}
                  >
                    <div style={{ display: "flex", gap: 10, alignItems: "baseline" }}>
                      <span
                        style={{
                          fontFamily: FONTS.display,
                          fontSize: isPort ? 34 : 36,
                          fontWeight: 600,
                          color: COLORS.silver,
                          letterSpacing: "-0.02em",
                        }}
                      >
                        ${activePrice.toFixed(2)}
                      </span>
                      <span
                        style={{
                          fontFamily: FONTS.mono,
                          fontSize: isPort ? 15 : 14,
                          color: COLORS.emerald,
                        }}
                      >
                        +3.42%
                      </span>
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      {["15M", "1H", "4H", "1D"].map((tf, i) => (
                        <span
                          key={tf}
                          style={{
                            fontFamily: FONTS.mono,
                            fontSize: 12,
                            padding: "4px 8px",
                            borderRadius: 4,
                            color: i === 1 ? COLORS.obsidian : COLORS.mutedSlate,
                            background: i === 1 ? COLORS.emerald : "transparent",
                            border: `1px solid ${i === 1 ? COLORS.emerald : COLORS.lineSoft}`,
                          }}
                        >
                          {tf}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Candlestick SVG */}
                  <div style={{ flex: 1, minHeight: 0 }}>
                    <svg width="100%" height="100%" viewBox="0 0 800 320" preserveAspectRatio="none">
                      {[60, 125, 190, 255].map((gy) => (
                        <line
                          key={gy}
                          x1="0"
                          y1={gy}
                          x2="800"
                          y2={gy}
                          stroke="rgba(221,231,226,0.06)"
                          strokeWidth="1"
                        />
                      ))}
                      {CANDLES.map((c, idx) => {
                        const appear = clamp01(candlesShown - idx);
                        if (appear <= 0) return null;
                        const minP = 140;
                        const maxP = 165;
                        const yOf = (p: number) => 295 - ((p - minP) / (maxP - minP)) * 270;
                        const x = 32 + idx * 42;
                        const up = c.c >= c.o;
                        const col = up ? COLORS.emerald : COLORS.signalRed;
                        const top = yOf(Math.max(c.o, c.c));
                        const bot = yOf(Math.min(c.o, c.c));
                        const bodyH = Math.max(4, bot - top) * easeOutCubic(appear);
                        return (
                          <g key={idx} opacity={appear}>
                            <line
                              x1={x}
                              y1={yOf(c.h)}
                              x2={x}
                              y2={yOf(c.l)}
                              stroke={col}
                              strokeWidth="2"
                              opacity={0.75}
                            />
                            <rect
                              x={x - 10}
                              y={top}
                              width="20"
                              height={bodyH}
                              rx="2"
                              fill={col}
                            />
                          </g>
                        );
                      })}
                      {/* Live price horizontal reference line */}
                      <line
                        x1="0"
                        x2="800"
                        y1={295 - ((activePrice - 140) / 25) * 270}
                        y2={295 - ((activePrice - 140) / 25) * 270}
                        stroke={COLORS.iceMint}
                        strokeWidth="1"
                        strokeDasharray="6 6"
                        opacity={0.5}
                      />
                    </svg>
                  </div>
                </div>

                {/* Trenches Discovery Feed Overlay */}
                <div
                  style={{
                    position: "absolute",
                    inset: isPort ? 18 : 22,
                    opacity: trenchesPanelIn,
                    transform: `translateY(${(1 - trenchesPanelIn) * 18}px)`,
                    display: "flex",
                    flexDirection: "column",
                    gap: 12,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span
                      style={{
                        fontFamily: FONTS.mono,
                        fontSize: 13,
                        letterSpacing: "0.14em",
                        color: COLORS.iceMint,
                      }}
                    >
                      TRENCHES · TOKEN DISCOVERY
                    </span>
                    <StatusTag label="EMERGING & GRADUATED" tone="ice" style={{ fontSize: 10 }} />
                  </div>
                  {TRENCH_TOKENS.map((tok, i) => (
                    <div
                      key={tok.name}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: isPort ? "12px 14px" : "14px 16px",
                        borderRadius: 8,
                        background: "rgba(17, 26, 23, 0.72)",
                        border: `1px solid ${COLORS.lineSoft}`,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                        <div
                          style={{
                            width: 10,
                            height: 10,
                            background: tok.tag === "GRADUATED" ? COLORS.emerald : COLORS.iceMint,
                            transform: "rotate(45deg)",
                          }}
                        />
                        <div>
                          <div style={{ fontFamily: FONTS.display, fontSize: 18, fontWeight: 600, color: COLORS.silver }}>
                            {tok.name}
                          </div>
                          <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: COLORS.mutedSlate }}>
                            {tok.chain} · {tok.tag}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                        {!isPort && (
                          <div style={{ width: 120, height: 4, background: COLORS.line, borderRadius: 2, overflow: "hidden" }}>
                            <div
                              style={{
                                width: `${tok.pct}%`,
                                height: "100%",
                                background: tok.pct === 100 ? COLORS.emerald : COLORS.iceMint,
                              }}
                            />
                          </div>
                        )}
                        <span style={{ fontFamily: FONTS.mono, fontSize: 15, color: COLORS.emerald, width: 72, textAlign: "right" }}>
                          {tok.chg}
                        </span>
                      </div>
                    </div>
                  ))}
                  {iHintSpacer}
                </div>
              </div>

              {/* Right Column: Order Execution + Portfolio */}
              <div style={{ display: "flex", flexDirection: "column", gap: isPort ? 14 : 16 }}>
                {/* Buy/Sell Module */}
                <div
                  style={{
                    borderRadius: 10,
                    border: `1px solid ${COLORS.lineSoft}`,
                    background: "rgba(6, 11, 9, 0.72)",
                    padding: isPort ? 16 : 20,
                    display: "flex",
                    flexDirection: "column",
                    gap: isPort ? 12 : 14,
                  }}
                >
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
                      border: `1px solid ${COLORS.line}`,
                      background: COLORS.obsidian,
                      fontFamily: FONTS.mono,
                    }}
                  >
                    <span style={{ fontSize: 12, color: COLORS.mutedSlate }}>SIZE</span>
                    <span style={{ fontSize: 18, color: COLORS.silver }}>
                      {(2.5 + prog(frame, 185, 225) * 7.5).toFixed(2)} SOL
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
                        transform: `scale(${1 - buyPress * 0.05})`,
                        boxShadow: buyPress > 0.1 ? `0 0 24px rgba(0,184,121,0.45)` : "none",
                      }}
                    >
                      Buy SOL
                    </div>
                    <div
                      style={{
                        padding: "13px 0",
                        textAlign: "center",
                        borderRadius: 6,
                        border: `1px solid rgba(229, 72, 77, 0.55)`,
                        color: COLORS.signalRed,
                        fontFamily: FONTS.sans,
                        fontWeight: 500,
                        fontSize: 15,
                      }}
                    >
                      Sell
                    </div>
                  </div>
                </div>

                {/* Portfolio Summary */}
                <div
                  style={{
                    flex: 1,
                    borderRadius: 10,
                    border: `1px solid ${COLORS.lineSoft}`,
                    background: "rgba(6, 11, 9, 0.72)",
                    padding: isPort ? 16 : 20,
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                    <span style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate }}>
                      PORTFOLIO
                    </span>
                    <span style={{ fontFamily: FONTS.display, fontSize: isPort ? 24 : 26, fontWeight: 600, color: COLORS.silver }}>
                      ${(54210 + prog(frame, 40, 290) * 2039).toLocaleString("en-US", { maximumFractionDigits: 0 })}
                    </span>
                  </div>
                  {PORTFOLIO_ROWS.map((r) => (
                    <div
                      key={r.asset}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "8px 0",
                        borderTop: `1px solid ${COLORS.lineSoft}`,
                        fontFamily: FONTS.mono,
                        fontSize: isPort ? 14 : 13,
                      }}
                    >
                      <span style={{ color: COLORS.silver, fontWeight: 500 }}>{r.asset}</span>
                      <span style={{ color: COLORS.mutedSlate }}>{r.bal}</span>
                      <span style={{ color: COLORS.silver }}>{r.val}</span>
                      <span style={{ color: r.pos ? COLORS.emerald : COLORS.signalRed, width: 64, textAlign: "right" }}>
                        {r.chg}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </GlassCard>
        </div>
      </div>

      {/* Crisp interactive order confirmation toast */}
      {toastIn > 0.01 && (
        <div
          style={{
            position: "absolute",
            right: isPort ? 54 : 108,
            bottom: isPort ? 290 : 88,
            opacity: toastIn,
            transform: `translateY(${(1 - toastIn) * 16}px)`,
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: "14px 20px",
            borderRadius: 8,
            background: "rgba(9, 20, 16, 0.94)",
            border: `1px solid rgba(0, 184, 121, 0.45)`,
            boxShadow: "0 18px 40px rgba(0,0,0,0.5)",
          }}
        >
          <div style={{ width: 8, height: 8, background: COLORS.emerald, transform: "rotate(45deg)" }} />
          <span style={{ fontFamily: FONTS.mono, fontSize: 13, color: COLORS.silver }}>
            SPOT ORDER SIMULATED · 10.00 SOL · ILLUSTRATIVE
          </span>
        </div>
      )}
    </AbsoluteFill>
  );
};

const iHintSpacer = <div style={{ flex: 1 }} />;
