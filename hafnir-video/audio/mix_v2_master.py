"""
HAFNIR V2 — Broadcast Master Audio Mixer
Combines:
  1. Dry neural VO lines from audio/vo_v2/vo_manifest.json (aligned to exact 9-scene timings)
  2. Original obsidian electronic score (audio/music_stem.wav) — smoothly ducked -7.5 dB during VO!
  3. Frame-synced V2 SFX (glass transitions, token materialize, mission snaps, $25 unlock chime,
     dramatic winner trophy reveal chord, referral network ticks, final sovereign resolve)

Outputs:
  - audio/vo_v2_stem.wav         (Clean dry VO stem for easy future human/ElevenLabs swap)
  - public/audio/hafnir_mix_v2.wav (Final 48kHz stereo broadcast mix for Remotion V2)
"""

import json
import os
import subprocess
import wave
import numpy as np
from scipy.signal import butter, sosfilt

SR = 48000
DURATION = 90.0
N = int(SR * DURATION)

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
VIDEO_ROOT = os.path.dirname(SCRIPT_DIR)
VO_DIR = os.path.join(SCRIPT_DIR, "vo_v2")
PUB_AUDIO = os.path.join(VIDEO_ROOT, "public", "audio")
os.makedirs(PUB_AUDIO, exist_ok=True)


def find_ffmpeg():
    wg = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Microsoft", "WinGet", "Packages")
    if os.path.isdir(wg):
        for root, _, files in os.walk(wg):
            if "ffmpeg.exe" in files:
                return os.path.join(root, "ffmpeg.exe")
    return "ffmpeg"


def load_wav_48k_stereo(path):
    with wave.open(path, "rb") as wf:
        ch = wf.getnchannels()
        sr = wf.getframerate()
        raw = wf.readframes(wf.getnframes())
    data = np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0
    if ch == 2:
        data = data.reshape(-1, 2)
    else:
        data = np.stack([data, data], axis=1)
    if len(data) < N:
        pad = np.zeros((N - len(data), 2), dtype=np.float64)
        data = np.vstack([data, pad])
    return data[:N]


def decode_mp3_to_array(mp3_path, ff):
    tmp_wav = mp3_path + ".tmp48.wav"
    subprocess.run(
        [ff, "-y", "-v", "error", "-i", mp3_path, "-ar", str(SR), "-ac", "1", "-sample_fmt", "s16", tmp_wav],
        check=True
    )
    with wave.open(tmp_wav, "rb") as wf:
        raw = wf.readframes(wf.getnframes())
    os.remove(tmp_wav)
    return np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0


def save_wav(path, stereo):
    stereo = np.clip(stereo, -0.98, 0.98)
    data = (stereo * 32767.0).astype(np.int16)
    with wave.open(path, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(data.tobytes())


def hp(sig, cutoff, order=2):
    sos = butter(order, cutoff / (SR * 0.5), btype="high", output="sos")
    return sosfilt(sos, sig, axis=0)


def lp(sig, cutoff, order=2):
    sos = butter(order, min(cutoff, SR * 0.45) / (SR * 0.5), btype="low", output="sos")
    return sosfilt(sos, sig, axis=0)


def bp(sig, lo, hi, order=2):
    sos = butter(order, [lo / (SR * 0.5), min(hi, SR * 0.45) / (SR * 0.5)], btype="band", output="sos")
    return sosfilt(sos, sig, axis=0)


def glass_chime(freq, dur=1.4, bright=0.35):
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    s = (
        np.sin(2 * np.pi * freq * t) * np.exp(-t / (dur * 0.44))
        + bright * np.sin(2 * np.pi * freq * 2.0 * t) * np.exp(-t / (dur * 0.22))
        + bright * 0.3 * np.sin(2 * np.pi * freq * 3.004 * t) * np.exp(-t / (dur * 0.14))
    )
    return s * np.minimum(1.0, t / 0.004)


def sub_hit(dur=2.4, f0=94.0, f1=33.0):
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    f = f1 + (f0 - f1) * np.exp(-t / 0.14)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return (np.sin(ph) * np.exp(-t / 0.72) + 0.18 * np.sin(2 * ph) * np.exp(-t / 0.24)) * np.minimum(1.0, t / 0.005)


def glass_whoosh(dur=0.72, seed=1):
    rng = np.random.default_rng(seed)
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    raw = rng.standard_normal(n)
    env = np.sin(np.pi * t / dur) ** 2.2
    return bp(raw, 420, 4200, order=2) * env


def add_stereo(buf, start_s, mono, gain=1.0, pan=0.0):
    i0 = int(start_s * SR)
    if i0 < 0 or i0 >= N:
        return
    n = min(len(mono), N - i0)
    theta = (pan + 1.0) * np.pi / 4.0
    buf[i0:i0 + n, 0] += mono[:n] * gain * np.cos(theta)
    buf[i0:i0 + n, 1] += mono[:n] * gain * np.sin(theta)


def warm_voice_chain(mono):
    """Subtle broadcast polish: clean rumble HP, gentle warmth & presence, soft compression."""
    x = hp(mono, 78.0, order=2)
    # Gentle presence lift around 3.2 kHz
    pres = bp(x, 2100.0, 4800.0, order=2)
    x = x + 0.22 * pres
    # Soft compression / leveling
    x = np.tanh(x * 1.65) / np.tanh(1.65)
    # Peak normalize voice stem cleanly
    pk = np.max(np.abs(x))
    if pk > 0:
        x = x / pk * 0.85
    return x


def build_duck_envelope(vo_mono):
    """Fast O(N) sidechain ducking envelope: 1.0 when silent, ~0.42 (-7.5dB) during narration."""
    hop = 480  # 10ms blocks at 48kHz
    n_blocks = (len(vo_mono) + hop - 1) // hop
    padded = np.pad(np.abs(vo_mono), (0, n_blocks * hop - len(vo_mono)))
    blocks = padded.reshape(n_blocks, hop).mean(axis=1)
    # Fast attack, smooth 380ms release
    env_b = np.zeros(n_blocks, dtype=np.float64)
    atk = 0.55
    rel = 0.065
    cur = 0.0
    for i, val in enumerate(blocks):
        target = min(1.0, val * 14.0)
        cur += (target - cur) * (atk if target > cur else rel)
        env_b[i] = cur
    # Upsample smoothly back to sample rate
    x_b = np.linspace(0, 1, n_blocks)
    x_n = np.linspace(0, 1, len(vo_mono))
    speaking = np.interp(x_n, x_b, env_b)
    return 1.0 - 0.58 * speaking


def build_v2_sfx():
    sfx = np.zeros((N, 2), dtype=np.float64)
    # Scene transition glass whooshes (8, 19, 30, 44, 55, 66, 82, 87s)
    for i, t in enumerate([8.0, 19.0, 30.0, 44.0, 55.0, 66.0, 82.0, 87.0]):
        add_stereo(sfx, t - 0.35, glass_whoosh(0.68, seed=20 + i), gain=0.14, pan=-0.12 if i % 2 == 0 else 0.12)
        add_stereo(sfx, t, sub_hit(1.3, 82, 34), gain=0.22, pan=0.0)

    # Arrival lock
    add_stereo(sfx, 2.75, sub_hit(2.4, 96, 32), gain=0.38)
    add_stereo(sfx, 2.78, glass_chime(293.66, 2.0, 0.28), gain=0.12, pan=-0.2)
    add_stereo(sfx, 2.82, glass_chime(440.00, 1.9, 0.24), gain=0.10, pan=0.2)

    # Launchpad graduation chime (~27.4s)
    add_stereo(sfx, 27.4, glass_chime(587.33, 1.5, 0.32), gain=0.12, pan=-0.15)
    add_stereo(sfx, 27.46, glass_chime(880.00, 1.5, 0.26), gain=0.10, pan=0.15)

    # Arena mission snaps
    for mt in [34.2, 37.8, 41.2]:
        add_stereo(sfx, mt, glass_chime(659.25, 0.85, 0.28), gain=0.09, pan=0.15)

    # Identity level up (~51.2s)
    add_stereo(sfx, 51.2, glass_chime(440.0, 1.2, 0.28), gain=0.10, pan=-0.2)
    add_stereo(sfx, 51.3, glass_chime(587.33, 1.3, 0.3), gain=0.10, pan=0.0)
    add_stereo(sfx, 51.4, glass_chime(880.0, 1.5, 0.32), gain=0.12, pan=0.2)

    # Trader Rewards $18.50 -> $25.00 unlock chime (~61.8s)
    add_stereo(sfx, 61.8, glass_chime(523.25, 1.4, 0.26), gain=0.11, pan=-0.15)
    add_stereo(sfx, 61.9, glass_chime(783.99, 1.5, 0.28), gain=0.12, pan=0.15)
    add_stereo(sfx, 63.4, glass_chime(1046.5, 1.2, 0.25), gain=0.10, pan=0.0)  # Withdraw button click confirm

    # Scene 7 Campaign Trophy Winner Reveal hit (~72.0s) — Major cinematic highlight!
    add_stereo(sfx, 71.95, sub_hit(2.8, 98, 32), gain=0.44)
    add_stereo(sfx, 72.0, glass_chime(293.66, 2.5, 0.3), gain=0.14, pan=-0.3)
    add_stereo(sfx, 72.06, glass_chime(440.00, 2.4, 0.28), gain=0.13, pan=0.0)
    add_stereo(sfx, 72.12, glass_chime(587.33, 2.4, 0.26), gain=0.13, pan=0.3)

    # Referral network nodes (~77.6s -> 81.2s)
    for k in range(5):
        add_stereo(sfx, 77.8 + k * 0.55, glass_chime(880 + k * 90, 0.65, 0.22), gain=0.055, pan=-0.4 + k * 0.2)

    # Final sovereign resolve (87.0s)
    add_stereo(sfx, 87.05, sub_hit(3.0, 92, 31), gain=0.46)
    add_stereo(sfx, 87.08, glass_chime(293.66, 2.8, 0.24), gain=0.13, pan=-0.25)
    add_stereo(sfx, 87.14, glass_chime(440.00, 2.6, 0.22), gain=0.11, pan=0.25)

    return sfx


def main():
    ff = find_ffmpeg()
    manifest_path = os.path.join(VO_DIR, "vo_manifest.json")
    with open(manifest_path, "r", encoding="utf-8") as f:
        manifest = json.load(f)

    vo_mono = np.zeros(N, dtype=np.float64)
    for item in manifest["lines"]:
        seg = decode_mp3_to_array(item["file"], ff)
        i0 = int(item["start_s"] * SR)
        if i0 < N:
            take = min(len(seg), N - i0)
            vo_mono[i0:i0 + take] += seg[:take]
            end_s = (i0 + take) / SR
            print(f"Placed Scene {item['scene']} VO: {item['start_s']:.2f}s -> {end_s:.2f}s")

    vo_proc = warm_voice_chain(vo_mono)
    vo_stereo = np.stack([vo_proc, vo_proc], axis=1)
    save_wav(os.path.join(SCRIPT_DIR, "vo_v2_stem.wav"), vo_stereo)

    music = load_wav_48k_stereo(os.path.join(SCRIPT_DIR, "music_stem.wav"))
    old_sfx = load_wav_48k_stereo(os.path.join(SCRIPT_DIR, "sfx_stem.wav"))
    v2_sfx = build_v2_sfx()

    duck = build_duck_envelope(vo_proc)[:, None]
    mix = (
        vo_stereo * 0.96
        + music * 0.62 * duck
        + (old_sfx * 0.22 + v2_sfx * 0.78) * (0.65 + 0.35 * duck)
    )

    # Gentle master ceiling + smooth fade-out at 89.2 -> 90.0s
    pk = np.max(np.abs(mix))
    if pk > 0:
        mix = mix / pk * 0.90
    mix = np.tanh(mix * 1.12) / np.tanh(1.12)
    tail = int(0.8 * SR)
    mix[-tail:] *= np.linspace(1.0, 0.0, tail)[:, None]

    out_mix = os.path.join(PUB_AUDIO, "hafnir_mix_v2.wav")
    save_wav(out_mix, mix)
    print(f"Saved V2 broadcast master mix: {out_mix}")


if __name__ == "__main__":
    main()
