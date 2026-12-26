# HAFNIR — Sovereign by Design (90s Ecosystem Reveal)

Production package delivering both **16:9 (`1920×1080`, 30fps)** and **9:16 (`1080×1920`, 30fps)** editions of the 90-second HAFNIR ecosystem reveal.

## Directory Structure
- `out/` — Final rendered MP4 videos
  - `HAFNIR_Ecosystem_Reveal_16x9_1080p.mp4`
  - `HAFNIR_Ecosystem_Reveal_9x16_1080x1920.mp4`
- `docs/` — [STORYBOARD.md](docs/STORYBOARD.md), [SHOTLIST.md](docs/SHOTLIST.md), [AUDIO_NOTES.md](docs/AUDIO_NOTES.md), [VO_SCRIPT_OPTIONAL.md](docs/VO_SCRIPT_OPTIONAL.md)
- `blender/` — Blender 5.2 Python builder script & reusable `.blend` Gate/Corridor files
- `audio/` — Procedural music & SFX generator + separated `music_stem.wav` / `sfx_stem.wav` stems
- `public/brand/` — Official Brand Kit V2 SVGs, lockups, fonts, and design tokens
- `public/plates/` — Rendered Blender 5.2 EEVEE architectural plates (`16:9` & `9:16`)
- `src/` — Full Remotion + React/TypeScript source project
- `qa/` — Extracted verification frames for visual QA

## Re-render Commands
```bash
npm run studio       # Open interactive Remotion preview
npm run typecheck    # Verify TypeScript
npm run render:16x9  # Render 16:9 landscape MP4
npm run render:9x16  # Render 9:16 portrait MP4
```

## Notes
- Product figures shown in UI visualizations are clearly labelled `ILLUSTRATIVE`.
- Upcoming/roadmap capabilities (`Perps`, `HAFNIR Chain`, upcoming seasonal tiers) are marked `COMING SOON`.
- Audio is 100% original procedural synthesis (`48kHz` stereo) with separate stems ready for optional human/studio VO drop-in.
