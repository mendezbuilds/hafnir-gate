import React from "react";
import { AbsoluteFill, Audio, Sequence, staticFile } from "remotion";
import { ensureBrandFontsLoaded } from "./lib/fonts";
import { COLORS, Orientation } from "./lib/tokens";
import timelineRaw from "./lib/v3_timeline.json";
import { SceneArrivalV3 } from "./scenes_v3/SceneArrivalV3";
import { SceneTradingTrenchesV3 } from "./scenes_v3/SceneTradingTrenchesV3";
import { SceneLaunchpadV3 } from "./scenes_v3/SceneLaunchpadV3";
import { SceneArenaLeaderboardV3 } from "./scenes_v3/SceneArenaLeaderboardV3";
import { SceneIdentityV3 } from "./scenes_v3/SceneIdentityV3";
import { SceneRewardsV3 } from "./scenes_v3/SceneRewardsV3";
import { SceneCampaignsV3 } from "./scenes_v3/SceneCampaignsV3";
import { Scene8EcosystemV2 } from "./scenes_v2/Scene8EcosystemV2";
import { Scene9FinaleV2 } from "./scenes_v2/Scene9FinaleV2";

interface TlWord {
  word: string;
  t: number;
  local_t: number;
}
interface TlSeg {
  id: string;
  from_frame: number;
  duration_frames: number;
  seg_start_s: number;
  words: TlWord[];
}
const TL = timelineRaw as { total_frames: number; fps: number; segments: TlSeg[] };
export const V3_TOTAL_FRAMES = TL.total_frames;

const SEG_MAP = Object.fromEntries(TL.segments.map((s) => [s.id, s])) as Record<string, TlSeg>;

function cueFrame(segId: string, wordNeedle: string, fallbackFrac: number): number {
  const seg = SEG_MAP[segId];
  if (!seg) return 0;
  const nl = wordNeedle.toLowerCase();
  const hit = seg.words.find((w) => w.word.toLowerCase().includes(nl));
  if (hit) return Math.max(8, Math.round((hit.t - seg.seg_start_s) * TL.fps));
  return Math.round(seg.duration_frames * fallbackFrac);
}

export const HafnirPresenterV3: React.FC<{ orientation: Orientation }> = ({ orientation }) => {
  ensureBrandFontsLoaded();

  const sArr = SEG_MAP.arrival;
  const sTrd = SEG_MAP.trading;
  const sTrn = SEG_MAP.trenches;
  const sLch = SEG_MAP.launchpad;
  const sArn = SEG_MAP.arena;
  const sId = SEG_MAP.identity;
  const sRw = SEG_MAP.rewards;
  const sCmp = SEG_MAP.campaigns;
  const sEco = SEG_MAP.ecosystem;
  const sFin = SEG_MAP.finale;

  const combinedTradingDur = sTrd.duration_frames + sTrn.duration_frames;
  const sizeClickF = cueFrame("trading", "size", 0.56);
  const typeStartF = cueFrame("trading", "ten", 0.65);
  const buyClickF = cueFrame("trading", "buy", 0.76);
  const trenchesClickF = sTrd.duration_frames + cueFrame("trenches", "trenches", 0.14);

  const nameTypeF = cueFrame("launchpad", "aegis", 0.36);
  const tickerTypeF = cueFrame("launchpad", "ags", 0.54);
  const gradF = cueFrame("launchpad", "graduation", 0.90);

  const missionsStartF = cueFrame("arena", "daily", 0.18);
  const lbFocusF = cueFrame("arena", "leaderboard", 0.50);
  const climbStartF = cueFrame("arena", "sixth", 0.66);
  const clickHeroF = sArn.duration_frames - 24;

  const levelUpF = cueFrame("identity", "twelve", 0.52);

  const rwClimbStartF = cueFrame("rewards", "eighteen", 0.36);
  const rwUnlockF = cueFrame("rewards", "twenty-five", 0.52);
  const rwWithdrawF = cueFrame("rewards", "withdraw", 0.65);

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.obsidianDeep }}>
      <Audio src={staticFile("audio/hafnir_mix_v3.wav")} volume={1} />

      <Sequence from={sArr.from_frame} durationInFrames={sArr.duration_frames}>
        <SceneArrivalV3 orientation={orientation} durationFrames={sArr.duration_frames} />
      </Sequence>

      <Sequence from={sTrd.from_frame} durationInFrames={combinedTradingDur}>
        <SceneTradingTrenchesV3
          orientation={orientation}
          durationFrames={combinedTradingDur}
          sizeClickF={sizeClickF}
          typeStartF={typeStartF}
          buyClickF={buyClickF}
          trenchesClickF={trenchesClickF}
        />
      </Sequence>

      <Sequence from={sLch.from_frame} durationInFrames={sLch.duration_frames}>
        <SceneLaunchpadV3
          orientation={orientation}
          durationFrames={sLch.duration_frames}
          nameTypeF={nameTypeF}
          tickerTypeF={tickerTypeF}
          gradF={gradF}
        />
      </Sequence>

      <Sequence from={sArn.from_frame} durationInFrames={sArn.duration_frames}>
        <SceneArenaLeaderboardV3
          orientation={orientation}
          durationFrames={sArn.duration_frames}
          missionsStartF={missionsStartF}
          lbFocusF={lbFocusF}
          climbStartF={climbStartF}
          clickHeroF={clickHeroF}
        />
      </Sequence>

      <Sequence from={sId.from_frame} durationInFrames={sId.duration_frames}>
        <SceneIdentityV3 orientation={orientation} durationFrames={sId.duration_frames} levelUpF={levelUpF} />
      </Sequence>

      <Sequence from={sRw.from_frame} durationInFrames={sRw.duration_frames}>
        <SceneRewardsV3
          orientation={orientation}
          durationFrames={sRw.duration_frames}
          climbStartF={rwClimbStartF}
          unlockF={rwUnlockF}
          withdrawClickF={rwWithdrawF}
        />
      </Sequence>

      <Sequence from={sCmp.from_frame} durationInFrames={sCmp.duration_frames}>
        <SceneCampaignsV3 orientation={orientation} durationFrames={sCmp.duration_frames} />
      </Sequence>

      <Sequence from={sEco.from_frame} durationInFrames={sEco.duration_frames}>
        <Scene8EcosystemV2 orientation={orientation} durationFrames={sEco.duration_frames} />
      </Sequence>

      <Sequence from={sFin.from_frame} durationInFrames={sFin.duration_frames}>
        <Scene9FinaleV2 orientation={orientation} durationFrames={sFin.duration_frames} />
      </Sequence>
    </AbsoluteFill>
  );
};
