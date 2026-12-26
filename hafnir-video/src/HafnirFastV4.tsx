import React from "react";
import { AbsoluteFill, Audio, Sequence, staticFile } from "remotion";
import { ensureBrandFontsLoaded } from "./lib/fonts";
import { COLORS } from "./lib/tokens";
import timelineRaw from "./lib/v4_timeline.json";
import { V4Arrival, V4Trading, V4Launchpad, V4Arena } from "./scenes_v4/V4Scenes";
import { V4Identity, V4Rewards, V4Campaigns, V4Ecosystem, V4Finale } from "./scenes_v4/V4ScenesPart2";

interface TlWord { word: string; t: number; }
interface TlSeg { id: string; from_frame: number; duration_frames: number; seg_start_s: number; words: TlWord[]; }

const TL = timelineRaw as { total_frames: number; fps: number; segments: TlSeg[] };
export const V4_FPS = TL.fps;
export const V4_TOTAL_FRAMES = TL.total_frames;

const SM = Object.fromEntries(TL.segments.map((s) => [s.id, s])) as Record<string, TlSeg>;

function cue(sid: string, needle: string, fallback: number): number {
  const s = SM[sid];
  if (!s) return 0;
  const nl = needle.toLowerCase();
  const hit = s.words.find((w) => w.word.toLowerCase().includes(nl));
  if (hit) return Math.max(8, Math.round((hit.t - s.seg_start_s) * TL.fps));
  return Math.round(s.duration_frames * fallback);
}

export const HafnirFastV4: React.FC = () => {
  ensureBrandFontsLoaded();

  const a = SM.arrival, tr = SM.trading, lc = SM.launchpad, ar = SM.arena;
  const id = SM.identity, rw = SM.rewards, cp = SM.campaigns, ec = SM.ecosystem, fn = SM.finale;

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.obsidianDeep }}>
      <Audio src={staticFile("audio/hafnir_mix_v4.wav")} volume={1} />

      <Sequence from={a.from_frame} durationInFrames={a.duration_frames}>
        <V4Arrival dur={a.duration_frames} />
      </Sequence>

      <Sequence from={tr.from_frame} durationInFrames={tr.duration_frames}>
        <V4Trading
          dur={tr.duration_frames}
          sizeClickF={cue("trading", "size", 0.34)}
          typeStartF={cue("trading", "ten", 0.42)}
          buyClickF={cue("trading", "buy", 0.52)}
          trenchesClickF={cue("trading", "trenches", 0.74)}
        />
      </Sequence>

      <Sequence from={lc.from_frame} durationInFrames={lc.duration_frames}>
        <V4Launchpad
          dur={lc.duration_frames}
          aegisF={cue("launchpad", "aegis", 0.38)}
          agsF={cue("launchpad", "ags", 0.56)}
          gradF={cue("launchpad", "graduation", 0.90)}
        />
      </Sequence>

      <Sequence from={ar.from_frame} durationInFrames={ar.duration_frames}>
        <V4Arena
          dur={ar.duration_frames}
          checkF={cue("arena", "check", 0.22)}
          lbF={cue("arena", "leaderboard", 0.50)}
          hop6={cue("arena", "sixth", 0.62)}
          hop4={cue("arena", "fourth", 0.72)}
          hop2={cue("arena", "second", 0.80)}
          hop1={cue("arena", "one", 0.90)}
        />
      </Sequence>

      <Sequence from={id.from_frame} durationInFrames={id.duration_frames}>
        <V4Identity dur={id.duration_frames} lvlF={cue("identity", "twelve", 0.55)} />
      </Sequence>

      <Sequence from={rw.from_frame} durationInFrames={rw.duration_frames}>
        <V4Rewards
          dur={rw.duration_frames}
          unlockF={cue("rewards", "twenty", 0.42)}
          withdrawF={cue("rewards", "withdraw", 0.58)}
        />
      </Sequence>

      <Sequence from={cp.from_frame} durationInFrames={cp.duration_frames}>
        <V4Campaigns dur={cp.duration_frames} />
      </Sequence>

      <Sequence from={ec.from_frame} durationInFrames={ec.duration_frames}>
        <V4Ecosystem dur={ec.duration_frames} />
      </Sequence>

      <Sequence from={fn.from_frame} durationInFrames={fn.duration_frames}>
        <V4Finale dur={fn.duration_frames} />
      </Sequence>
    </AbsoluteFill>
  );
};
