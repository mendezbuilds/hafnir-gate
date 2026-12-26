import React from "react";
import { AbsoluteFill, Audio, Sequence, spring, staticFile, useCurrentFrame } from "remotion";
import { ensureBrandFontsLoaded } from "./lib/fonts";
import { COLORS, clamp01 } from "./lib/tokens";
import timelineRaw from "./lib/v6_timeline.json";
import { AtmosphereV7 } from "./components/AtmosphereV7";
import { PayoutCertificateV7 } from "./components/PayoutCertificateV7";
import { V6BrowserIntro } from "./scenes_v6/V6BrowserIntro";
import { V6Trading, V6Launchpad, V6Arena } from "./scenes_v6/V6ScenesPart1";
import { V6Identity, V6Rewards, V6Campaigns, V6Ecosystem, V6Finale } from "./scenes_v6/V6ScenesPart2";

interface TlWord { word: string; t: number; }
interface TlSeg { id: string; from_frame: number; duration_frames: number; seg_start_s: number; words: TlWord[]; }

const TL = timelineRaw as { total_frames: number; fps: number; segments: TlSeg[] };
export const V7_FPS = TL.fps;
export const V7_TOTAL_FRAMES = TL.total_frames;

const SM = Object.fromEntries(TL.segments.map((s) => [s.id, s])) as Record<string, TlSeg>;

function cue(sid: string, needle: string, fallback: number, exact = false): number {
  const s = SM[sid];
  if (!s) return 0;
  const nl = needle.toLowerCase();
  const hit = s.words.find((w) => {
    const ww = w.word.toLowerCase().replace(/[.,—\-!?]/g, "");
    return exact ? ww === nl : ww.includes(nl);
  });
  if (hit) return Math.max(8, Math.round((hit.t - s.seg_start_s) * TL.fps));
  return Math.round(s.duration_frames * fallback);
}

/** Smooth high-damping spring scale-in wrapper for crisp luxury scene handoffs */
const SceneMotionV7: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const f = useCurrentFrame();
  const s = spring({ frame: f, fps: V7_FPS, config: { stiffness: 260, damping: 28, mass: 0.78 } });
  const sc = 0.985 + 0.015 * clamp01(s);
  return (
    <AbsoluteFill style={{ transform: `scale(${sc.toFixed(4)})` }}>
      {children}
      <AtmosphereV7 frame={f} intensity={0.9} />
    </AbsoluteFill>
  );
};

export const HafnirMasterV7: React.FC = () => {
  ensureBrandFontsLoaded();

  const so = SM.site_open, wi = SM.what_is_hafnir, oa = SM.open_app;
  const introDur = so.duration_frames + wi.duration_frames + oa.duration_frames;
  const tr = SM.trading, lc = SM.launchpad, ar = SM.arena;
  const id = SM.identity, rw = SM.rewards, cp = SM.campaigns, ec = SM.ecosystem, fn = SM.finale;

  const rwWithdraw = cue("rewards", "click", 0.58, true);
  const rwRefTab = cue("rewards", "referrals", 0.78);

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.obsidianDeep }}>
      <Audio src={staticFile("audio/hafnir_mix_v7.wav")} volume={1} />

      <Sequence from={0} durationInFrames={introDur}>
        <SceneMotionV7>
          <V6BrowserIntro
            dur={introDur}
            typeSiteF={Math.max(24, cue("site_open", "hafnir", 0.45) - 10)}
            siteLoadedF={wi.from_frame}
            explainStartF={wi.from_frame + 30}
            typeAppF={oa.from_frame + Math.max(20, cue("open_app", "app", 0.25, true) - 8)}
            appEnterF={oa.from_frame + oa.duration_frames - 95}
          />
        </SceneMotionV7>
      </Sequence>

      <Sequence from={tr.from_frame} durationInFrames={tr.duration_frames}>
        <SceneMotionV7>
          <V6Trading
            dur={tr.duration_frames}
            chainRhF={cue("trading", "robinhood", 0.19)}
            chainSolF={cue("trading", "watch", 0.28)}
            sizeClickF={cue("trading", "size", 0.34, true)}
            typeStartF={cue("trading", "ten", 0.40, true)}
            buyClickF={cue("trading", "buy", 0.47, true)}
            trenchesClickF={cue("trading", "trenches", 0.72, true)}
            emergingClickF={cue("trading", "emerging", 0.84, true)}
            hoverRowF={cue("trading", "hover", 0.90, true)}
          />
        </SceneMotionV7>
      </Sequence>

      <Sequence from={lc.from_frame} durationInFrames={lc.duration_frames}>
        <SceneMotionV7>
          <V6Launchpad
            dur={lc.duration_frames}
            nameF={cue("launchpad", "aegis", 0.24, true)}
            tickerF={cue("launchpad", "ags", 0.39, true)}
            deployF={cue("launchpad", "deploy", 0.50, true)}
            gradF={cue("launchpad", "graduates", 0.90)}
          />
        </SceneMotionV7>
      </Sequence>

      <Sequence from={ar.from_frame} durationInFrames={ar.duration_frames}>
        <SceneMotionV7>
          <V6Arena
            dur={ar.duration_frames}
            claimStartF={cue("arena", "claim", 0.16, true)}
            lbF={cue("arena", "leaderboard", 0.50)}
            hop6={cue("arena", "sixth", 0.64, true)}
            hop4={cue("arena", "fourth", 0.73, true)}
            hop2={cue("arena", "second", 0.81, true)}
            hop1={cue("arena", "one", 0.91, true)}
          />
        </SceneMotionV7>
      </Sequence>

      <Sequence from={id.from_frame} durationInFrames={id.duration_frames}>
        <SceneMotionV7>
          <V6Identity
            dur={id.duration_frames}
            lvlF={cue("identity", "twelve", 0.52, true)}
            badgesF={cue("identity", "badges", 0.72, true)}
          />
        </SceneMotionV7>
      </Sequence>

      <Sequence from={rw.from_frame} durationInFrames={rw.duration_frames}>
        <SceneMotionV7>
          <V6Rewards
            dur={rw.duration_frames}
            unlockF={cue("rewards", "twenty", 0.36)}
            withdrawF={rwWithdraw}
            refTabF={rwRefTab}
            creTabF={cue("rewards", "creator", 0.84)}
            campTabF={cue("rewards", "arena", 0.90)}
            hideCert
          />
        </SceneMotionV7>
        {/* Upgrade Payout Certificate to V7 holographic foil + diamond burst! */}
        <V7CertOverlay openF={rwWithdraw + 4} tuckStartF={rwRefTab - 24} tuckEndF={rwRefTab} />
      </Sequence>

      <Sequence from={cp.from_frame} durationInFrames={cp.duration_frames}>
        <SceneMotionV7>
          <V6Campaigns
            dur={cp.duration_frames}
            referralsClickF={cue("campaigns", "referrals", 0.60)}
          />
        </SceneMotionV7>
      </Sequence>

      <Sequence from={ec.from_frame} durationInFrames={ec.duration_frames}>
        <SceneMotionV7>
          <V6Ecosystem dur={ec.duration_frames} />
        </SceneMotionV7>
      </Sequence>

      <Sequence from={fn.from_frame} durationInFrames={fn.duration_frames}>
        <SceneMotionV7>
          <V6Finale dur={fn.duration_frames} />
        </SceneMotionV7>
      </Sequence>
    </AbsoluteFill>
  );
};

const V7CertOverlay: React.FC<{ openF: number; tuckStartF: number; tuckEndF: number }> = ({ openF, tuckStartF, tuckEndF }) => {
  const f = useCurrentFrame();
  const tuckP = clamp01((f - tuckStartF) / Math.max(1, tuckEndF - tuckStartF));
  return <PayoutCertificateV7 frame={f} fps={V7_FPS} openF={openF} tuckP={tuckP} recipient="@vex_desk" amount="$25.00" />;
};
