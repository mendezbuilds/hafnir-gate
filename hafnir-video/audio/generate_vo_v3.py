"""
HAFNIR V3 — Continuous Live Presenter Narration Generator (edge-tts)
Captures exact WordBoundary timestamps for every spoken word so cursor moves,
keystrokes, clicks, zooms, and leaderboard climbs lock frame-accurately to speech.

Outputs:
  - audio/vo_v3/seg_1.mp3 ... seg_9.mp3
  - audio/vo_v3/v3_timeline.json  (exact start/end seconds & frames @ 30fps + word timings)
"""

import asyncio
import json
import os
import subprocess
import edge_tts

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
VO_DIR = os.path.join(SCRIPT_DIR, "vo_v3")
os.makedirs(VO_DIR, exist_ok=True)

VOICE = "en-US-AndrewMultilingualNeural"
RATE = "-3%"
PITCH = "-2Hz"
FPS = 30

# Continuous "watch this happen" live presenter walkthrough script
SEGMENTS = [
    ("arrival", 0.50, 0.55,
     "Most platforms give you a chart, a swap button, and send you on your way. Watch what we built at HAFNIR instead — where trading is just the front door."),
    ("trading", 0.00, 0.55,
     "We'll start right here on the trading desk. See the chart building live on the left, your portfolio updating on the right, and both Solana and Robinhood Chain sitting together up top. Watch — I click into Size, type ten SOL, and hit Buy. Order confirmed right in place, no extra tabs."),
    ("trenches", 0.00, 0.55,
     "Now watch as I click over to Trenches. Everything here is labeled clearly by stage — emerging tokens in ice mint, graduated tokens in emerald — across chains, so you can actually read what you're looking at in a second."),
    ("launchpad", 0.00, 0.60,
     "And see that token forming right in the center? That's the Launchpad. Watch it morph straight into creation — I'll type a name, AEGIS PROTOCOL, add the ticker, AGS — and as activity builds on the right, follow the bonding curve climb past every stage all the way to automated liquidity graduation."),
    ("arena", 0.00, 0.60,
     "Now watch this transition — this is the Arena, and it's where HAFNIR really comes alive. On the left, you've got daily missions, weekly challenges, and special quests. Watch as each bar hits a hundred percent and checks off green — points roll straight in, and your streak climbs. Now keep your eye on the Leaderboard on the right. Notice it's not a static table — every completed mission physically moves your standing in real time. Watch vex desk climb from sixth, past fourth, past second, straight into number one — with exact points, bar depth, and live seasonal rank visible to everyone competing."),
    ("identity", 0.00, 0.55,
     "When I click your handle right there, look how it opens straight into your Trader Identity. See the ring filling? Experience rolls you from level eleven into level twelve, badges unlock one by one on the right, and your reconciled multi-chain history sits right underneath."),
    ("rewards", 0.00, 0.60,
     "Watch that progress bar turn into Trader Rewards. Eligible trading activity accumulates right here toward a twenty-five-dollar minimum withdrawal threshold. See it move from eighteen fifty up to twenty-five? The second it hits one hundred percent, Withdraw Rewards unlocks in emerald. And right below, referral earnings, creator rewards, and Arena campaigns each sit in their own separate buckets — nothing mixed together."),
    ("campaigns", 0.00, 0.65,
     "Now click into Seasonal Campaigns — this is the bigger Leaderboard stage. Top traders battle through the full season, and as standings lock, look at the reveal — verified winners step into funded USDC campaign pools, showcased right beside the HAFNIR trophy. Then watch the trophy dissolve outward into a referral network — every connected node represents a trader you brought in, with earnings tracked separately from eligible volume."),
    ("ecosystem", 0.00, 0.50,
     "Now pull all the way back. Trading, Trenches, Launchpad, Arena, Leaderboard, Identity, Progression, Trader Rewards, Referrals, Multi-Chain — all ten pillars running as one architecture across Solana and Robinhood Chain, with HAFNIR Chain on the roadmap ahead."),
    ("finale", 0.00, 1.80,
     "This is HAFNIR. Sovereign by Design."),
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
            audio_chunks = bytearray()
            async for chunk in comm.stream():
                if chunk["type"] == "audio":
                    audio_chunks.extend(chunk["data"])
                elif chunk["type"] == "WordBoundary":
                    words.append({
                        "word": chunk["text"],
                        "t": round(chunk["offset"] / 10_000_000.0, 3),
                        "dur": round(chunk["duration"] / 10_000_000.0, 3),
                    })
            if len(audio_chunks) > 2000:
                with open(out_mp3, "wb") as f:
                    f.write(audio_chunks)
                return words
        except Exception as e:
            print(f"  [{name}] attempt {attempt} failed: {e}", flush=True)
            await asyncio.sleep(1.5 * attempt)
    raise RuntimeError(f"Failed generating {name}")


async def main():
    ffprobe = find_ffprobe()
    cursor_s = 0.0
    segs_out = []

    for idx, (name, lead_s, tail_s, text) in enumerate(SEGMENTS, start=1):
        out_mp3 = os.path.join(VO_DIR, f"{idx:02d}_{name}.mp3")
        print(f"Generating {idx:02d}_{name}...", flush=True)
        words = await gen_segment(name, text, out_mp3)
        dur = get_duration(out_mp3, ffprobe)
        vo_start = cursor_s + lead_s
        vo_end = vo_start + dur
        seg_start = cursor_s
        seg_end = vo_end + tail_s

        # Adjust word times to absolute film seconds
        abs_words = [
            {"word": w["word"], "t": round(vo_start + w["t"], 3), "local_t": w["t"]}
            for w in words
        ]
        segs_out.append({
            "id": name,
            "index": idx,
            "file": out_mp3,
            "seg_start_s": round(seg_start, 3),
            "vo_start_s": round(vo_start, 3),
            "vo_end_s": round(vo_end, 3),
            "seg_end_s": round(seg_end, 3),
            "from_frame": int(round(seg_start * FPS)),
            "duration_frames": int(round((seg_end - seg_start) * FPS)),
            "text": text,
            "words": abs_words,
        })
        print(f"  -> {name:10s}: {seg_start:6.2f}s .. {seg_end:6.2f}s  (VO {dur:5.2f}s, {len(words)} words)", flush=True)
        cursor_s = seg_end
        await asyncio.sleep(0.5)

    # Round total film length cleanly to whole frame
    total_frames = int(round(cursor_s * FPS))
    total_s = total_frames / FPS
    # Align last segment end to exact total_frames
    if segs_out:
        last = segs_out[-1]
        last["duration_frames"] = total_frames - last["from_frame"]
        last["seg_end_s"] = round(total_s, 3)

    manifest = {
        "voice": VOICE,
        "rate": RATE,
        "pitch": PITCH,
        "fps": FPS,
        "total_s": round(total_s, 3),
        "total_frames": total_frames,
        "segments": segs_out,
    }
    out_json = os.path.join(VO_DIR, "v3_timeline.json")
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    print(f"TOTAL RUNTIME: {total_s:.2f}s ({total_frames} frames @ {FPS}fps)")
    print(f"Saved: {out_json}")


if __name__ == "__main__":
    asyncio.run(main())
