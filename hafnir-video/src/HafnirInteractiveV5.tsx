import React from "react";
import { AbsoluteFill, Audio, Sequence, staticFile } from "remotion";
import { ensureBrandFontsLoaded } from "./lib/fonts";
import { COLORS } from "./lib/tokens";
import timelineRaw from "./lib/v5_timeline.json";
import { V5Arrival, V5Trading, V5Launchpad, V5Arena } from "./scenes_v5/V5ScenesPart1";
import { V5Identity, V5Rewards, V5Campaigns, V5Ecosystem, V5Finale } from "./scenes_v5/V5ScenesPart2";

interface TlWord { word: string; t: number; }
interface TlSeg { id: string; from_frame: number; duration_frames: number; seg_start_s: number; words: TlWord[]; }

const TL = timelineRaw as { total_frames: number; fps: number; segments: TlSeg[] };
export const V5_FPS = TL.fps;
export const V5_TOTAL_FRAMES = TL.total_frames;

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

export const HafnirInteractiveV5: React.FC = () => {
  ensureBrandFontsLoaded();

  const a = SM.arrival, tr = SM.trading, lc = SM.launchpad, ar = SM.arena;
  const id = SM.identity, rw = SM.rewards, cp = SM.campaigns, ec = SM.ecosystem, fn = SM.finale;

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.obsidianDeep }}>
      <Audio src={staticFile("audio/hafnir_mix_v5.wav")} volume={1} />

      <Sequence from={a.from_frame} durationInFrames={a.duration_frames}>
        <V5Arrival dur={a.duration_frames} />
      </Sequence>

      <Sequence from={tr.from_frame} durationInFrames={tr.duration_frames}>
        <V5Trading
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
      </Sequence>

      <Sequence from={lc.from_frame} durationInFrames={lc.duration_frames}>
        <V5Launchpad
          dur={lc.duration_frames}
          nameF={cue("launchpad", "aegis", 0.24, true)}
          tickerF={cue("launchpad", "ags", 0.39, true)}
          deployF={cue("launchpad", "deploy", 0.50, true)}
          gradF={cue("launchpad", "graduates", 0.90)}
        />
      </Sequence>

      <Sequence from={ar.from_frame} durationInFrames={ar.duration_frames}>
        <V5Arena
          dur={ar.duration_frames}
          claimStartF={cue("arena", "claim", 0.16, true)}
          lbF={cue("arena", "leaderboard", 0.50)}
          hop6={cue("arena", "sixth", 0.64, true)}
          hop4={cue("arena", "fourth", 0.73, true)}
          hop2={cue("arena", "second", 0.81, true)}
          hop1={cue("arena", "one", 0.91, true)}
        />
      </Sequence>

      <Sequence from={id.from_frame} durationInFrames={id.duration_frames}>
        <V5Identity
          dur={id.duration_frames}
          lvlF={cue("identity", "twelve", 0.52, true)}
          badgesF={cue("identity", "badges", 0.72, true)}
        />
      </Sequence>

      <Sequence from={rw.from_frame} durationInFrames={rw.duration_frames}>
        <V5Rewards
          dur={rw.duration_frames}
          unlockF={cue("rewards", "twenty", 0.36)}
          withdrawF={cue("rewards", "click", 0.58, true)}
          refTabF={cue("rewards", "referrals", 0.78)}
          creTabF={cue("rewards", "creator", 0.84)}
          campTabF={cue("rewards", "arena", 0.90)}
        />
      </Sequence>

      <Sequence from={cp.from_frame} durationInFrames={cp.duration_frames}>
        <V5Campaigns
          dur={cp.duration_frames}
          referralsClickF={cue("campaigns", "referrals", 0.60)}
        />
      </Sequence>

      <Sequence from={ec.from_frame} durationInFrames={ec.duration_frames}>
        <V5Ecosystem dur={ec.duration_frames} />
      </Sequence>

      <Sequence from={fn.from_frame} durationInFrames={fn.duration_frames}>
        <V5Finale dur={fn.duration_frames} />
      </Sequence>
    </AbsoluteFill>
  );
};
