import React from "react";
import { spring } from "remotion";
import { HafnirGateSymbol, HafnirWordmark } from "./BrandMark";
import { COLORS, FONTS, clamp01 } from "../lib/tokens";

/**
 * Prop-Firm-Style Trader Rewards Payout Certificate (HAFNIR Sovereign Obsidian & Emerald Edition).
 * Clearly marked ILLUSTRATIVE / EXAMPLE — represents the $25 minimum withdrawal threshold flow.
 */
export const PayoutCertificateV6: React.FC<{
  frame: number;
  fps: number;
  /** Frame when certificate springs open */
  openF: number;
  /** 0 = center hero spotlight, 1 = tucked aside cleanly */
  tuckP: number;
  recipient?: string;
  amount?: string;
}> = ({ frame, fps, openF, tuckP, recipient = "@vex_desk", amount = "$25.00" }) => {
  if (frame < openF) return null;

  const localF = Math.max(0, frame - openF);
  const enter = spring({ frame: localF, fps, config: { stiffness: 210, damping: 22, mass: 0.9 } });
  const stamp = spring({ frame: Math.max(0, localF - 24), fps, config: { stiffness: 360, damping: 18, mass: 0.65 } });
  const sheenP = clamp01((localF - 14) / 48);
  const sx = -45 + sheenP * 190;

  // Smooth morph from center spotlight (scale 1) -> tucked clean preview on right
  const e = clamp01(enter);
  const scale = (0.86 + 0.14 * e) * (1 - tuckP * 0.44);
  const tx = tuckP * 472;
  const ty = tuckP * 24;
  const rotY = (1 - e) * -10 * (1 - tuckP);
  const op = clamp01(enter) * (1 - tuckP * 0.98);

  if (op <= 0.01) return null;

  // Deterministic decorative micro-QR matrix (purely illustrative visual emblem)
  const qr = [
    1,1,1,0,1,1,1,
    1,0,1,1,1,0,1,
    1,1,1,0,1,1,1,
    0,1,0,1,0,1,0,
    1,1,1,1,0,1,1,
    1,0,1,0,1,0,0,
    1,1,1,1,1,1,1,
  ];

  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 140 }}>
      {/* Soft obsidian spotlight dim behind the certificate */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: "radial-gradient(circle at 50% 50%, rgba(0,22,15,0.68) 0%, rgba(3,6,5,0.88) 72%)",
          opacity: e * (1 - tuckP),
        }}
      />

      {/* Ambient emerald aura directly behind certificate */}
      <div
        style={{
          position: "absolute",
          left: "50%",
          top: "50%",
          width: 1120,
          height: 680,
          transform: `translate(-50%, -50%) translate(${tx}px, ${ty}px) scale(${scale})`,
          background: "radial-gradient(ellipse 60% 55% at 50% 50%, rgba(0,184,121,0.28) 0%, transparent 72%)",
          opacity: e * (1 - tuckP),
        }}
      />

      {/* MAIN CERTIFICATE CARD */}
      <div
        style={{
          position: "absolute",
          left: "50%",
          top: "50%",
          width: 1020,
          height: 604,
          marginLeft: -510,
          marginTop: -302,
          borderRadius: 20,
          transform: `perspective(1600px) translate3d(${tx}px, ${ty}px, 0) rotateY(${rotY.toFixed(2)}deg) scale(${scale.toFixed(4)})`,
          opacity: op,
          background: "linear-gradient(148deg, #0D1B17 0%, #060C0A 52%, #081511 100%)",
          border: "1.5px solid rgba(185,245,222,0.42)",
          boxShadow:
            "0 50px 120px rgba(0,0,0,0.92), 0 0 0 1px rgba(0,184,121,0.28), inset 0 1px 0 rgba(240,252,248,0.42), inset 0 -1px 0 rgba(0,184,121,0.24)",
          overflow: "hidden",
        }}
      >
        {/* Subtle guilloché security diagonal lines + watermark Gate */}
        <svg width="1020" height="604" style={{ position: "absolute", inset: 0, opacity: 0.14 }}>
          <defs>
            <pattern id="hfGuil" width="28" height="28" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
              <line x1="0" y1="0" x2="0" y2="28" stroke="#00B879" strokeWidth="1" />
              <circle cx="14" cy="14" r="1.2" fill="#B9F5DE" />
            </pattern>
          </defs>
          <rect width="1020" height="604" fill="url(#hfGuil)" />
        </svg>

        {/* Subtle oversized Gate watermark */}
        <div style={{ position: "absolute", right: -30, top: 68, opacity: 0.05 }}>
          <HafnirGateSymbol size={420} />
        </div>

        {/* Inner double-hairline metallic certificate border */}
        <div
          style={{
            position: "absolute",
            inset: 18,
            borderRadius: 12,
            border: "1px solid rgba(0,184,121,0.46)",
            pointerEvents: "none",
          }}
        />
        <div
          style={{
            position: "absolute",
            inset: 24,
            borderRadius: 9,
            border: "1px solid rgba(221,231,226,0.14)",
            pointerEvents: "none",
          }}
        />

        {/* Architectural Gate Corner Brackets */}
        {[
          { left: 14, top: 14, bt: true, bl: true },
          { right: 14, top: 14, bt: true, br: true },
          { left: 14, bottom: 14, bb: true, bl: true },
          { right: 14, bottom: 14, bb: true, br: true },
        ].map((c, idx) => (
          <div
            key={idx}
            style={{
              position: "absolute",
              width: 30,
              height: 30,
              ...(c.left !== undefined ? { left: c.left } : {}),
              ...(c.right !== undefined ? { right: c.right } : {}),
              ...(c.top !== undefined ? { top: c.top } : {}),
              ...(c.bottom !== undefined ? { bottom: c.bottom } : {}),
              borderTop: c.bt ? `3px solid ${COLORS.iceMint}` : "none",
              borderBottom: c.bb ? `3px solid ${COLORS.iceMint}` : "none",
              borderLeft: c.bl ? `3px solid ${COLORS.iceMint}` : "none",
              borderRight: c.br ? `3px solid ${COLORS.iceMint}` : "none",
            }}
          />
        ))}

        {/* Diagonal metallic glass sheen sweep across certificate */}
        {sheenP > 0 && sheenP < 1 && (
          <div
            style={{
              position: "absolute",
              top: "-40%",
              bottom: "-40%",
              left: `${sx}%`,
              width: "28%",
              transform: "rotate(24deg)",
              background:
                "linear-gradient(90deg, rgba(185,245,222,0) 0%, rgba(185,245,222,0.16) 46%, rgba(255,255,255,0.22) 50%, rgba(0,184,121,0.10) 56%, rgba(0,184,121,0) 100%)",
              pointerEvents: "none",
            }}
          />
        )}

        {/* CONTENT */}
        <div style={{ position: "absolute", inset: 48, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
          {/* Top Header */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <HafnirGateSymbol size={36} emeraldGlow={0.45} />
              <HafnirWordmark width={152} />
            </div>
            <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <div style={{ padding: "6px 14px", borderRadius: 6, border: "1px solid rgba(0,184,121,0.52)", background: "rgba(0,184,121,0.14)", fontFamily: FONTS.mono, fontSize: 11, letterSpacing: "0.14em", color: COLORS.iceMint }}>
                PAYOUT CERTIFICATE
              </div>
              <div style={{ padding: "6px 12px", borderRadius: 6, border: "1px solid rgba(221,231,226,0.22)", background: "rgba(255,255,255,0.04)", fontFamily: FONTS.mono, fontSize: 10, letterSpacing: "0.12em", color: COLORS.mutedSlate }}>
                ILLUSTRATIVE
              </div>
            </div>
          </div>

          {/* Centerpiece */}
          <div style={{ textAlign: "center", marginTop: -8 }}>
            <div style={{ fontFamily: FONTS.mono, fontSize: 12, letterSpacing: "0.28em", color: COLORS.emerald }}>
              TRADER REWARDS · ELIGIBLE ACTIVITY
            </div>
            <div style={{ fontFamily: FONTS.sans, fontSize: 18, color: COLORS.mutedSlate, marginTop: 14 }}>
              Certificate proudly presented to
            </div>
            <div style={{ fontFamily: FONTS.display, fontSize: 40, fontWeight: 700, color: COLORS.silver, marginTop: 4, letterSpacing: "-0.02em" }}>
              {recipient}
            </div>
            <div style={{ width: 220, height: 1, margin: "16px auto 14px", background: `linear-gradient(90deg, transparent, ${COLORS.emerald}, transparent)` }} />
            <div style={{ fontFamily: FONTS.display, fontSize: 94, fontWeight: 700, lineHeight: 0.96, color: COLORS.iceMint, letterSpacing: "-0.03em", textShadow: "0 0 42px rgba(0,184,121,0.34)" }}>
              {amount}{" "}
              <span style={{ fontSize: 32, fontWeight: 500, color: COLORS.emerald, letterSpacing: "0.06em" }}>USDC</span>
            </div>
            <div style={{ fontFamily: FONTS.mono, fontSize: 12, color: COLORS.mutedSlate, marginTop: 12, letterSpacing: "0.08em" }}>
              MINIMUM WITHDRAWAL THRESHOLD REACHED · NON-CUSTODIAL · EXAMPLE ONLY
            </div>
          </div>

          {/* Bottom Metadata + QR + Embossed Gate Verification Seal */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", borderTop: `1px solid ${COLORS.lineSoft}`, paddingTop: 18, paddingBottom: 16 }}>
            <div style={{ display: "flex", gap: 36 }}>
              {[
                ["BUCKET", "Trader Rewards"],
                ["NETWORK", "Solana"],
                ["WALLET", "7xK2…9mPq"],
                ["REFERENCE", "HFN-DEMO-0142"],
              ].map(([k, v]) => (
                <div key={k}>
                  <div style={{ fontFamily: FONTS.mono, fontSize: 9, color: COLORS.mutedSlate, letterSpacing: "0.14em" }}>{k}</div>
                  <div style={{ fontFamily: FONTS.mono, fontSize: 13, color: COLORS.silver, marginTop: 4 }}>{v}</div>
                </div>
              ))}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
              {/* Decorative micro vector QR mark */}
              <div style={{ padding: 6, borderRadius: 6, background: "rgba(255,255,255,0.06)", border: `1px solid ${COLORS.lineSoft}`, display: "grid", gridTemplateColumns: "repeat(7, 5px)", gap: 2 }}>
                {qr.map((b, i) => (
                  <div key={i} style={{ width: 5, height: 5, background: b ? COLORS.iceMint : "transparent", opacity: b ? 0.78 : 0 }} />
                ))}
              </div>

              {/* Embossed Gate Verification Seal (stamps down with spring overshoot!) */}
              <div
                style={{
                  width: 82,
                  height: 82,
                  borderRadius: "50%",
                  border: `2px solid ${COLORS.emerald}`,
                  background: "radial-gradient(circle, rgba(0,184,121,0.28) 0%, rgba(6,16,12,0.92) 72%)",
                  boxShadow: "0 0 28px rgba(0,184,121,0.34), inset 0 0 0 4px rgba(185,245,222,0.14)",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 2,
                  transform: `scale(${localF >= 24 ? 1.38 - 0.38 * clamp01(stamp) : 0}) rotate(${localF >= 24 ? -12 + 12 * clamp01(stamp) : -24}deg)`,
                  opacity: localF >= 24 ? clamp01(stamp) : 0,
                }}
              >
                <HafnirGateSymbol size={28} emeraldGlow={0.6} />
                <span style={{ fontFamily: FONTS.mono, fontSize: 7, letterSpacing: "0.14em", color: COLORS.iceMint }}>VERIFIED</span>
              </div>
            </div>
          </div>

          <div style={{ position: "absolute", left: 0, right: 0, bottom: -12, textAlign: "center", fontFamily: FONTS.mono, fontSize: 10, letterSpacing: "0.32em", color: "rgba(185,245,222,0.58)" }}>
            HAFNIR · SOVEREIGN BY DESIGN · APP.HAFNIR.SYSTEMS
          </div>
        </div>
      </div>
    </div>
  );
};
