import React from "react";
import { AbsoluteFill, Audio, Sequence, staticFile } from "remotion";
import { ensureBrandFontsLoaded } from "./lib/fonts";
import { COLORS, Orientation, SCENES } from "./lib/tokens";
import { Scene1Arrival } from "./scenes/Scene1Arrival";
import { Scene2Trading } from "./scenes/Scene2Trading";
import { Scene3Launchpad } from "./scenes/Scene3Launchpad";
import { Scene4Arena } from "./scenes/Scene4Arena";
import { Scene5Identity } from "./scenes/Scene5Identity";
import { Scene6Rewards } from "./scenes/Scene6Rewards";
import { Scene7Ecosystem } from "./scenes/Scene7Ecosystem";
import { Scene8Finale } from "./scenes/Scene8Finale";

export interface HafnirRevealProps {
  orientation: Orientation;
}

export const HafnirReveal: React.FC<HafnirRevealProps> = ({ orientation }) => {
  ensureBrandFontsLoaded();

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.obsidianDeep }}>
      {/* Original procedural obsidian soundtrack + frame-synced SFX */}
      <Audio src={staticFile("audio/hafnir_mix.wav")} volume={1} />

      <Sequence from={SCENES.arrival.from} durationInFrames={SCENES.arrival.duration}>
        <Scene1Arrival orientation={orientation} />
      </Sequence>

      <Sequence from={SCENES.trading.from} durationInFrames={SCENES.trading.duration}>
        <Scene2Trading orientation={orientation} />
      </Sequence>

      <Sequence from={SCENES.launchpad.from} durationInFrames={SCENES.launchpad.duration}>
        <Scene3Launchpad orientation={orientation} />
      </Sequence>

      <Sequence from={SCENES.arena.from} durationInFrames={SCENES.arena.duration}>
        <Scene4Arena orientation={orientation} />
      </Sequence>

      <Sequence from={SCENES.identity.from} durationInFrames={SCENES.identity.duration}>
        <Scene5Identity orientation={orientation} />
      </Sequence>

      <Sequence from={SCENES.rewards.from} durationInFrames={SCENES.rewards.duration}>
        <Scene6Rewards orientation={orientation} />
      </Sequence>

      <Sequence from={SCENES.ecosystem.from} durationInFrames={SCENES.ecosystem.duration}>
        <Scene7Ecosystem orientation={orientation} />
      </Sequence>

      <Sequence from={SCENES.finale.from} durationInFrames={SCENES.finale.duration}>
        <Scene8Finale orientation={orientation} />
      </Sequence>
    </AbsoluteFill>
  );
};
