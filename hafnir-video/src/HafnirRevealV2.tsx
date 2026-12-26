import React from "react";
import { AbsoluteFill, Audio, Sequence, staticFile } from "remotion";
import { GlassTransitionVeil } from "./components/LiquidGlass";
import { ensureBrandFontsLoaded } from "./lib/fonts";
import { COLORS, Orientation, clamp01 } from "./lib/tokens";
import { SCENES_V2 } from "./lib/tokens_v2";
import { Scene1Arrival } from "./scenes/Scene1Arrival";
import { Scene2Trading } from "./scenes/Scene2Trading";
import { Scene4Arena } from "./scenes/Scene4Arena";
import { Scene5Identity } from "./scenes/Scene5Identity";
import { Scene3LaunchpadV2 } from "./scenes_v2/Scene3LaunchpadV2";
import { Scene6TraderRewardsV2 } from "./scenes_v2/Scene6TraderRewardsV2";
import { Scene7CampaignsV2 } from "./scenes_v2/Scene7CampaignsV2";
import { Scene8EcosystemV2 } from "./scenes_v2/Scene8EcosystemV2";
import { Scene9FinaleV2 } from "./scenes_v2/Scene9FinaleV2";
import { useCurrentFrame } from "remotion";

const GlassWrap: React.FC<{ children: React.ReactNode; duration: number; veilIn?: boolean; veilOut?: boolean }> = ({
  children,
  duration,
  veilIn = true,
  veilOut = true,
}) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill>
      {children}
      {veilIn && <GlassTransitionVeil progress={clamp01(frame / 24)} direction="in" />}
      {veilOut && <GlassTransitionVeil progress={clamp01((frame - (duration - 24)) / 24)} direction="out" />}
    </AbsoluteFill>
  );
};

export const HafnirRevealV2: React.FC<{ orientation: Orientation }> = ({ orientation }) => {
  ensureBrandFontsLoaded();

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.obsidianDeep }}>
      {/* Broadcast master mix: Deep neural VO + sidechain-ducked electronic score + V2 SFX */}
      <Audio src={staticFile("audio/hafnir_mix_v2.wav")} volume={1} />

      <Sequence from={SCENES_V2.arrival.from} durationInFrames={SCENES_V2.arrival.duration}>
        <Scene1Arrival orientation={orientation} />
      </Sequence>

      <Sequence from={SCENES_V2.trading.from} durationInFrames={SCENES_V2.trading.duration}>
        <GlassWrap duration={SCENES_V2.trading.duration}>
          <Scene2Trading orientation={orientation} durationFrames={SCENES_V2.trading.duration} />
        </GlassWrap>
      </Sequence>

      <Sequence from={SCENES_V2.launchpad.from} durationInFrames={SCENES_V2.launchpad.duration}>
        <Scene3LaunchpadV2 orientation={orientation} />
      </Sequence>

      <Sequence from={SCENES_V2.arena.from} durationInFrames={SCENES_V2.arena.duration}>
        <GlassWrap duration={SCENES_V2.arena.duration}>
          <Scene4Arena orientation={orientation} durationFrames={SCENES_V2.arena.duration} />
        </GlassWrap>
      </Sequence>

      <Sequence from={SCENES_V2.identity.from} durationInFrames={SCENES_V2.identity.duration}>
        <GlassWrap duration={SCENES_V2.identity.duration}>
          <Scene5Identity orientation={orientation} durationFrames={SCENES_V2.identity.duration} />
        </GlassWrap>
      </Sequence>

      <Sequence from={SCENES_V2.rewards.from} durationInFrames={SCENES_V2.rewards.duration}>
        <Scene6TraderRewardsV2 orientation={orientation} />
      </Sequence>

      <Sequence from={SCENES_V2.campaigns.from} durationInFrames={SCENES_V2.campaigns.duration}>
        <Scene7CampaignsV2 orientation={orientation} />
      </Sequence>

      <Sequence from={SCENES_V2.ecosystem.from} durationInFrames={SCENES_V2.ecosystem.duration}>
        <Scene8EcosystemV2 orientation={orientation} />
      </Sequence>

      <Sequence from={SCENES_V2.finale.from} durationInFrames={SCENES_V2.finale.duration}>
        <Scene9FinaleV2 orientation={orientation} />
      </Sequence>
    </AbsoluteFill>
  );
};
