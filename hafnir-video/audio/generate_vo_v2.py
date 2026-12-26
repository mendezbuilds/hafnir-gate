"""
HAFNIR V2 — Neural Voice-Over Generator with retry & exact scene-window fitting.
"""

import asyncio
import json
import os
import subprocess
import edge_tts

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
VO_DIR = os.path.join(SCRIPT_DIR, "vo_v2")
os.makedirs(VO_DIR, exist_ok=True)

VOICE = "en-US-AndrewMultilingualNeural"
PITCH = "-2Hz"

# (scene, start_s, max_end_s, rate, text)
LINES = [
    (1, 3.60, 7.60,  "-6%", "What if trading was only the beginning?"),
    (2, 9.00, 18.40, "-6%", "Discover markets. Trade assets. Explore opportunities across an interconnected onchain ecosystem."),
    (3, 19.90, 29.40, "-6%", "Create. Launch. Build. HAFNIR brings token creation and discovery into one connected experience."),
    (4, 31.00, 43.20, "-6%", "Enter the Arena. Complete missions, pursue quests, compete in challenges, and climb the leaderboards."),
    (5, 44.80, 54.40, "-6%", "Every journey builds an identity. Track your progress, earn experience, unlock achievements, and develop your trader profile."),
    (6, 55.20, 65.50, "+6%", "Your trading activity can unlock rewards. Accumulate eligible trader rewards, reach the twenty-five-dollar minimum withdrawal threshold, and claim your rewards."),
    (7, 66.20, 81.40, "+6%", "Take your place in the competition. Rise through the leaderboards, compete in seasonal campaigns, become a winner, and claim funded USDC rewards. And with referrals, grow your network from eligible trading activity."),
    (8, 82.10, 86.70, "+4%", "One ecosystem. Connected experiences. More ways to participate."),
    (9, 87.20, 89.60, "-2%", "HAFNIR. Sovereign by Design."),
]


def get_duration(path):
    ffprobe = "ffprobe"
    wg = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Microsoft", "WinGet", "Packages")
    if os.path.isdir(wg):
        for root, _, files in os.walk(wg):
            if "ffprobe.exe" in files:
                ffprobe = os.path.join(root, "ffprobe.exe")
                break
    res = subprocess.run(
        [ffprobe, "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", path],
        capture_output=True, text=True, check=True
    )
    return float(res.stdout.strip())


async def gen_with_retry(text, rate, out_path, tries=4):
    for attempt in range(1, tries + 1):
        try:
            comm = edge_tts.Communicate(text=text, voice=VOICE, rate=rate, pitch=PITCH)
            await comm.save(out_path)
            if os.path.exists(out_path) and os.path.getsize(out_path) > 2000:
                return
        except Exception as e:
            print(f"  Attempt {attempt} failed ({e}), retrying...")
            await asyncio.sleep(1.5 * attempt)
    raise RuntimeError(f"Failed to synthesize {out_path}")


async def main():
    manifest = []
    for idx, start_s, max_end_s, rate, text in LINES:
        out_path = os.path.join(VO_DIR, f"scene_{idx}.mp3")
        # Regenerate scenes >= 6 (timing-tuned) or any missing/empty file
        need_gen = (idx >= 6) or (not os.path.exists(out_path)) or (os.path.getsize(out_path) < 2000)
        if need_gen:
            print(f"Generating scene {idx} (rate={rate})...", flush=True)
            await gen_with_retry(text, rate, out_path)
            await asyncio.sleep(0.8)
        dur = get_duration(out_path)
        end_s = start_s + dur
        status = "OK" if end_s <= max_end_s + 0.25 else f"LONG ({end_s - max_end_s:+.2f}s)"
        manifest.append({
            "scene": idx,
            "file": out_path,
            "start_s": start_s,
            "duration_s": round(dur, 3),
            "end_s": round(end_s, 3),
            "text": text,
        })
        print(f"Scene {idx}: {start_s:5.2f}s -> {end_s:5.2f}s  ({dur:4.2f}s) [{status}]", flush=True)

    manifest_path = os.path.join(VO_DIR, "vo_manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump({"voice": VOICE, "pitch": PITCH, "lines": manifest}, f, indent=2)
    print(f"Saved manifest: {manifest_path}")


if __name__ == "__main__":
    asyncio.run(main())
