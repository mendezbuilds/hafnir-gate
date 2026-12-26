# HAFNIR — Audio Architecture & Licensing Notes

## Provenance & Licensing
- **100% Original Procedural Synthesis** generated locally by `audio/generate_audio.py` (`numpy` + `scipy`).
- **License:** Original work generated for this project — zero third-party samples, zero watermarks, zero copyright restrictions. Safe for web, X, YouTube, launch campaigns, and paid promotion.

## Technical Spec
- Sample Rate: `48,000 Hz`
- Channels: Stereo (`2ch`)
- Master Format: `16-bit PCM WAV` (`public/audio/hafnir_mix.wav`), AAC-LC `192 kbps` inside final MP4s
- Key / Mode: **D minor / Dorian** (institutional, architectural, restrained)
- Tempo (felt subtly): `108 BPM`

## Stems Delivered
- `audio/music_stem.wav` — Standalone obsidian ambient score (sub-drone, pads, muted bass pulse, delicate glass arpeggio).
- `audio/sfx_stem.wav` — Frame-synced sound effects (particle shimmer, risers, sub-impacts, transition whooshes, UI ticks, graduation/quest/level-up/reward chimes).
- `public/audio/hafnir_mix.wav` — Balanced final mix used by Remotion.

## Adding a Voiceover Later
To drop in a recorded or ElevenLabs/studio voiceover without re-building the music or SFX:
1. Place the dry VO track at `48kHz` aligned to `docs/VO_SCRIPT_OPTIONAL.md`.
2. Duck `music_stem.wav` by `-5 dB` to `-7 dB` during spoken phrases (`sidechaincompress` in FFmpeg) while keeping `sfx_stem.wav` gently tucked.
3. Re-mux into the rendered MP4 without re-rendering video frames.
