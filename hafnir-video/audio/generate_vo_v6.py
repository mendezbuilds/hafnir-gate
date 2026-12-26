"""
HAFNIR V6 — Generate ONLY the new Browser/Website Intro VO segments (RATE=-4%)
and stitch seamlessly with the verified V5 MP3 segments (trading..finale) into v6_timeline.json!
Zero wasted time, zero risk of altering approved V5 pacing.
"""

import asyncio
import json
import os
import shutil
import subprocess
import edge_tts

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
V5_DIR = os.path.join(SCRIPT_DIR, "vo_v5")
V6_DIR = os.path.join(SCRIPT_DIR, "vo_v6")
os.makedirs(V6_DIR, exist_ok=True)

VOICE = "en-US-AndrewMultilingualNeural"
RATE = "-4%"
PITCH = "-1Hz"
FPS = 60

NEW_INTRO = [
    ("site_open", 0.30, 0.35,
     "Open your browser and head to hafnir dot systems."),
    ("what_is_hafnir", 0.25, 0.45,
     "This is HAFNIR — a non-custodial on-chain financial ecosystem built Sovereign by Design. It unites spot trading, Trenches discovery, token creation, competitive Arena campaigns, trader identity, and rewards — all in one architecture across Solana and Robinhood Chain."),
    ("open_app", 0.20, 0.45,
     "Now let's search app dot hafnir dot systems... and walk straight inside the live platform."),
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
    segs = []
    cur = 0.0

    # 1. Generate new browser intro segments
    for idx, (name, lead, tail, text) in enumerate(NEW_INTRO, start=1):
        mp3 = os.path.join(V6_DIR, f"{idx:02d}_{name}.mp3")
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
        print(f"  -> {name:15s}: {cur:6.2f}s .. {seg_end:6.2f}s (VO {dur:5.2f}s)", flush=True)
        cur = seg_end
        await asyncio.sleep(0.35)

    # 2. Reuse verified V5 MP3s for trading..finale (skip V5 'arrival' since V6 opens with Browser!)
    #    Extend 'rewards' tail by +2.0s so viewers can admire the Prop-Firm Payout Certificate!
    with open(os.path.join(V5_DIR, "v5_timeline.json"), "r", encoding="utf-8") as f:
        v5 = json.load(f)

    for s in v5["segments"]:
        if s["id"] == "arrival":
            continue
        dst = os.path.join(V6_DIR, os.path.basename(s["file"]))
        shutil.copy2(s["file"], dst)
        old_start = s["seg_start_s"]
        old_vo_lead = s["vo_start_s"] - old_start
        old_dur = s["vo_end_s"] - s["vo_start_s"]
        old_tail = s["seg_end_s"] - s["vo_end_s"]
        new_tail = old_tail + (1.8 if s["id"] == "rewards" else 0.0)

        vo_start = cur + old_vo_lead
        vo_end = vo_start + old_dur
        seg_end = vo_end + new_tail
        shift = cur - old_start
        segs.append({
            "id": s["id"],
            "file": dst,
            "seg_start_s": round(cur, 3),
            "vo_start_s": round(vo_start, 3),
            "vo_end_s": round(vo_end, 3),
            "seg_end_s": round(seg_end, 3),
            "from_frame": int(round(cur * FPS)),
            "duration_frames": int(round((seg_end - cur) * FPS)),
            "words": [{"word": w["word"], "t": round(w["t"] + shift, 3)} for w in s["words"]],
        })
        print(f"  -> {s['id']:15s}: {cur:6.2f}s .. {seg_end:6.2f}s (reused V5)", flush=True)
        cur = seg_end

    # Snap contiguous frame boundaries (zero 1-frame gaps/overlaps!)
    total_frames = int(round(cur * FPS))
    for i in range(len(segs)):
        next_from = segs[i + 1]["from_frame"] if i + 1 < len(segs) else total_frames
        segs[i]["duration_frames"] = max(1, next_from - segs[i]["from_frame"])
        segs[i]["seg_start_s"] = round(segs[i]["from_frame"] / FPS, 3)
        segs[i]["seg_end_s"] = round(next_from / FPS, 3)

    total_s = total_frames / FPS
    out_json = os.path.join(V6_DIR, "v6_timeline.json")
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump({"voice": VOICE, "rate": RATE, "fps": FPS, "total_s": round(total_s, 3), "total_frames": total_frames, "segments": segs}, f, indent=2)
    print(f"TOTAL V6 RUNTIME: {total_s:.2f}s ({total_frames} frames @ {FPS}fps)")


if __name__ == "__main__":
    asyncio.run(main())
