import React from "react";
import { Composition } from "remotion";
import { HafnirReveal } from "./HafnirReveal";
import { HafnirRevealV2 } from "./HafnirRevealV2";
import { HafnirPresenterV3, V3_TOTAL_FRAMES } from "./HafnirPresenterV3";
import { HafnirFastV4, V4_FPS, V4_TOTAL_FRAMES } from "./HafnirFastV4";
import { HafnirInteractiveV5, V5_FPS, V5_TOTAL_FRAMES } from "./HafnirInteractiveV5";
import { HafnirFlagshipV6, V6_FPS, V6_TOTAL_FRAMES } from "./HafnirFlagshipV6";
import { HafnirMasterV7, V7_FPS, V7_TOTAL_FRAMES } from "./HafnirMasterV7";
import { FPS, TOTAL_FRAMES } from "./lib/tokens";

const Hafnir16x9: React.FC = () => <HafnirReveal orientation="landscape" />;
const Hafnir9x16: React.FC = () => <HafnirReveal orientation="portrait" />;
const HafnirV2_16x9: React.FC = () => <HafnirRevealV2 orientation="landscape" />;
const HafnirV2_9x16: React.FC = () => <HafnirRevealV2 orientation="portrait" />;
const HafnirV3_16x9: React.FC = () => <HafnirPresenterV3 orientation="landscape" />;
const HafnirV3_9x16: React.FC = () => <HafnirPresenterV3 orientation="portrait" />;

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition id="HafnirReveal16x9" component={Hafnir16x9} durationInFrames={TOTAL_FRAMES} fps={FPS} width={1920} height={1080} />
      <Composition id="HafnirReveal9x16" component={Hafnir9x16} durationInFrames={TOTAL_FRAMES} fps={FPS} width={1080} height={1920} />
      <Composition id="HafnirRevealV2-16x9" component={HafnirV2_16x9} durationInFrames={TOTAL_FRAMES} fps={FPS} width={1920} height={1080} />
      <Composition id="HafnirRevealV2-9x16" component={HafnirV2_9x16} durationInFrames={TOTAL_FRAMES} fps={FPS} width={1080} height={1920} />
      <Composition id="HafnirPresenterV3-16x9" component={HafnirV3_16x9} durationInFrames={V3_TOTAL_FRAMES} fps={FPS} width={1920} height={1080} />
      <Composition id="HafnirPresenterV3-9x16" component={HafnirV3_9x16} durationInFrames={V3_TOTAL_FRAMES} fps={FPS} width={1080} height={1920} />
      <Composition id="HafnirFastV4-16x9" component={HafnirFastV4} durationInFrames={V4_TOTAL_FRAMES} fps={V4_FPS} width={1920} height={1080} />
      <Composition id="HafnirInteractiveV5-16x9" component={HafnirInteractiveV5} durationInFrames={V5_TOTAL_FRAMES} fps={V5_FPS} width={1920} height={1080} />
      <Composition id="HafnirFlagshipV6-16x9" component={HafnirFlagshipV6} durationInFrames={V6_TOTAL_FRAMES} fps={V6_FPS} width={1920} height={1080} />
      <Composition id="HafnirMasterV7-16x9" component={HafnirMasterV7} durationInFrames={V7_TOTAL_FRAMES} fps={V7_FPS} width={1920} height={1080} />
    </>
  );
};
