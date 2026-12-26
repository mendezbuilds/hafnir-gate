"""
HAFNIR V4 — Punchy 75-90s Live Presenter Narration Generator (60fps WordBoundary timeline)
Fast, confident, modern keynote energy (Linear / Stripe / Apple demo pace).
"""

import asyncio
import json
import os
import subprocess
import edge_tts

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
VO_DIR = os.path.join(SCRIPT_DIR, "vo_v4")
os.makedirs(VO_DIR, exist_ok=True)

VOICE = "en-US-AndrewMultilingualNeural"
RATE = "+8%"
PITCH = "-1Hz"
FPS = 60

# Tight, punchy, "watch this happen" continuous presenter script (~185 words -> ~78-84s)
SEGMENTS = [
    ("arrival", 0.25, 0.28,
     "Watch what happens when trading is only the beginning. This is HAFNIR."),
    ("trading", 0.00, 0.30,
     "Start on Spots across Solana and Robinhood Chain. Watch — click Size, type ten SOL, hit Buy. Confirmed right in place. Then flip over to Trenches — emerging in ice mint, graduated in emerald."),
    ("launchpad", 0.00, 0.30,
     "See that token? It morphs straight into Launchpad. Type AEGIS, ticker AGS, and watch the bonding curve climb to automated liquidity graduation."),
    ("arena", 0.00, 0.32,
     "Inside the Arena, missions check off green and points hit live. Now keep your eye on the Leaderboard — watch vex desk hop from sixth, to fourth, to second, straight into number one."),
    ("identity", 0.00, 0.28,
     "Click your handle — straight into Trader Identity. XP fills, level eleven rolls to twelve, and badges unlock right alongside your history."),
    ("rewards", 0.00, 0.30,
     "In Trader Rewards, eligible balance crosses eighteen fifty to twenty-five dollars — the minimum withdrawal threshold. Withdraw unlocks in emerald, completely separate from referrals, creator, and campaign pools."),
    ("campaigns", 0.00, 0.32,
     "Seasonal Campaigns bring the trophy reveal for verified USDC winners — then dissolve right into your Referral Network."),
    ("ecosystem", 0.00, 0.25,
     "Ten pillars. One architecture across Solana and Robinhood Chain — with HAFNIR Chain coming soon."),
    ("finale", 0.00, 1.40,
     "HAFNIR. Sovereign by Design."),
]


def find_ffprobe():
    wg = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Microsoft", "WinGet", "Packages")
    if os.path.isdir(wg):
        for root, _, files in os.walk(wg):
            if "ffprobe.exe" in files:
                return os.path.join(root, "ffprobe.exe")
    return "ffprobe"


def get_duration(path, ffprobe):
    res = subprocess.run(
        [ffprobe, "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", path],
        capture_output=True, text=True, check=True
    )
    return float(res.stdout.strip())


async def gen_segment(name, text, out_mp3, tries=4):
    for attempt in range(1, tries + 1):
        try:
            words = []
            comm = edge_tts.Communicate(text=text, voice=VOICE, rate=RATE, pitch=PITCH, boundary="WordBoundary")
            buf = bytearray()
            async for chunk in comm.stream():
                if chunk["type"] == "audio":
                    buf.extend(chunk["data"])
                elif chunk["type"] == "WordBoundary":
                    words.append({
                        "word": chunk["text"],
                        "t": round(chunk["offset"] / 10_000_000.0, 3),
                    })
            if len(buf) > 1500:
                with open(out_mp3, "wb") as f:
                    f.write(buf)
                return words
        except Exception as e:
            print(f"  [{name}] attempt {attempt} failed: {e}", flush=True)
            await asyncio.sleep(1.5 * attempt)
    raise RuntimeError(f"Failed {name}")


async def main():
    ffprobe = find_ffprobe()
    cur = 0.0
    segs = []
    for idx, (name, lead, tail, text) in enumerate(SEGMENTS, start=1):
        mp3 = os.path.join(VO_DIR, f"{idx:02d}_{name}.mp3")
        print(f"Generating {idx:02d}_{name}...", flush=True)
        words = await gen_segment(name, text, mp3)
        dur = get_duration(mp3, ffprobe)
        vo_start = cur + lead
        vo_end = vo_start + dur
        seg_end = vo_end + tail
        segs.append({
            "id": name,
            "file": mp3,
            "seg_start_s": round(cur, 3),
            "vo_start_s": round(vo_start, 3),
            "vo_end_s": round(vo_end, 3),
            "seg_end_s": round(seg_end, 3),
            "from_frame": int(round(cur * FPS)),
            "duration_frames": int(round((seg_end - cur) * FPS)),
            "words": [{"word": w["word"], "t": round(vo_start + w["t"], 3)} for w in words],
        })
        print(f"  -> {name:10s}: {cur:5.2f}s .. {seg_end:5.2f}s (VO {dur:4.2f}s)", flush=True)
        cur = seg_end
        await asyncio.sleep(0.35)

    total_frames = int(round(cur * FPS))
    total_s = total_frames / FPS
    segs[-1]["duration_frames"] = total_frames - segs[-1]["from_frame"]
    segs[-1]["seg_end_s"] = round(total_s, 3)

    out_json = os.path.join(VO_DIR, "v4_timeline.json")
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump({"voice": VOICE, "fps": FPS, "total_s": round(total_s, 3), "total_frames": total_frames, "segments": segs}, f, indent=2)
    print(f"TOTAL V4 RUNTIME: {total_s:.2f}s ({total_frames} frames @ {FPS}fps)")


if __name__ == "__main__":
    asyncio.run(main())
