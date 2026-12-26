// HAFNIR V2 — Exact 9-Scene Liquid-Glass Morphing Timeline (90.0s @ 30fps)
export const FPS_V2 = 30;
export const TOTAL_FRAMES_V2 = 2700; // 90.0s

export const SCENES_V2 = {
  arrival:   { from: 0,    duration: 240 }, // 00-08s
  trading:   { from: 240,  duration: 330 }, // 08-19s
  launchpad: { from: 570,  duration: 330 }, // 19-30s
  arena:     { from: 900,  duration: 420 }, // 30-44s
  identity:  { from: 1320, duration: 330 }, // 44-55s
  rewards:   { from: 1650, duration: 330 }, // 55-66s  (Dedicated Trader Rewards $18.50 -> $25.00)
  campaigns: { from: 1980, duration: 480 }, // 66-82s  (Seasonal Campaigns + Winner Trophy + Referrals)
  ecosystem: { from: 2460, duration: 150 }, // 82-87s  (10 connected pillars pull-back)
  finale:    { from: 2610, duration: 90  }, // 87-90s  (Particle dissolve -> Gate reveal)
} as const;
