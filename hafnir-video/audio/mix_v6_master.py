"""
HAFNIR V6 — Browser Intro + Upgraded Interactive Audio Engine
Reads exact timestamps from audio/vo_v6/v6_timeline.json.
Adds typing SFX for hafnir.systems + app.hafnir.systems + Payout Certificate stamp & shimmer!
"""

import json
import os
import subprocess
import wave
import numpy as np
from scipy.signal import butter, sosfilt

SR = 48000
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
VIDEO_ROOT = os.path.dirname(SCRIPT_DIR)
VO_DIR = os.path.join(SCRIPT_DIR, "vo_v6")
PUB_AUDIO = os.path.join(VIDEO_ROOT, "public", "audio")
os.makedirs(PUB_AUDIO, exist_ok=True)


def find_ffmpeg():
    wg = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Microsoft", "WinGet", "Packages")
    if os.path.isdir(wg):
        for root, _, files in os.walk(wg):
            if "ffmpeg.exe" in files:
                return os.path.join(root, "ffmpeg.exe")
    return "ffmpeg"


def decode_mp3(path, ff):
    tmp = path + ".tmp48.wav"
    subprocess.run([ff, "-y", "-v", "error", "-i", path, "-ar", str(SR), "-ac", "1", "-sample_fmt", "s16", tmp], check=True)
    with wave.open(tmp, "rb") as wf:
        raw = wf.readframes(wf.getnframes())
    os.remove(tmp)
    return np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0


def save_wav(path, stereo):
    stereo = np.clip(stereo, -0.98, 0.98)
    data = (stereo * 32767.0).astype(np.int16)
    with wave.open(path, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(data.tobytes())


def hp(x, fc):
    return sosfilt(butter(2, fc / (SR * 0.5), btype="high", output="sos"), x, axis=0)


def lp(x, fc):
    return sosfilt(butter(2, min(fc, SR * 0.45) / (SR * 0.5), btype="low", output="sos"), x, axis=0)


def bp(x, lo, hi):
    return sosfilt(butter(2, [lo / (SR * 0.5), min(hi, SR * 0.45) / (SR * 0.5)], btype="band", output="sos"), x, axis=0)


def add_st(buf, start_s, mono, gain=1.0, pan=0.0):
    i0 = int(start_s * SR)
    N = len(buf)
    if i0 < 0 or i0 >= N:
        return
    n = min(len(mono), N - i0)
    th = (pan + 1.0) * np.pi / 4.0
    buf[i0:i0 + n, 0] += mono[:n] * gain * np.cos(th)
    buf[i0:i0 + n, 1] += mono[:n] * gain * np.sin(th)


def mech_key(rng):
    n = int(0.046 * SR)
    t = np.arange(n) / SR
    noise = rng.standard_normal(n)
    fc = rng.uniform(2500, 3900)
    return (
        bp(noise, fc * 0.7, fc * 1.25) * np.exp(-t / 0.004) * 0.55
        + bp(noise, 260, 480) * np.exp(-t / 0.012) * 1.25
        + np.sin(2 * np.pi * rng.uniform(165, 225) * t) * np.exp(-t / 0.01) * 0.35
    ) * rng.uniform(0.8, 1.15)


def click(rng, bright=1.0):
    n = int(0.068 * SR)
    t = np.arange(n) / SR
    down = bp(rng.standard_normal(n), 1900, 5400) * np.exp(-t / 0.003) * 0.95
    thump = np.sin(2 * np.pi * rng.uniform(250, 320) * t) * np.exp(-t / 0.007) * 0.45
    return down * bright + thump


def chime(freq, dur=0.95, bright=0.28):
    n = int(dur * SR)
    t = np.arange(n) / SR
    return (np.sin(2 * np.pi * freq * t) * np.exp(-t / (dur * 0.4)) + bright * np.sin(4 * np.pi * freq * t) * np.exp(-t / (dur * 0.2))) * np.minimum(1.0, t / 0.003)


def sub_hit(dur=1.9, f0=96.0, f1=33.0):
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = f1 + (f0 - f1) * np.exp(-t / 0.12)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return (np.sin(ph) * np.exp(-t / 0.6) + 0.18 * np.sin(2 * ph) * np.exp(-t / 0.2)) * np.minimum(1.0, t / 0.004)


def whoosh(dur=0.45, seed=1):
    rng = np.random.default_rng(seed)
    n = int(dur * SR)
    t = np.arange(n) / SR
    return bp(rng.standard_normal(n), 420, 4200) * (np.sin(np.pi * t / dur) ** 2.2)


def build_score(total_s):
    N = int(round(total_s * SR))
    T = np.arange(N) / SR
    score = np.zeros((N, 2))
    D1, D2, A2, E3, F3, A3, C4, D4 = 36.71, 73.42, 110.0, 164.81, 174.61, 220.0, 261.63, 293.66
    env_all = np.minimum(1.0, T / 1.8) * np.minimum(1.0, (total_s - T) / 1.8)
    sub = (0.13 * np.sin(2 * np.pi * D1 * T) + 0.08 * np.sin(2 * np.pi * D2 * T)) * env_all
    score[:, 0] += sub
    score[:, 1] += sub

    beat = 60.0 / 108.0
    tb = 2.6
    arp = [D4, A3, F3, A3, E3 * 2, A3, D4, C4]
    step = 0
    while tb < total_s - 2.6:
        pn = int(0.24 * SR)
        pt = np.arange(pn) / SR
        p = np.sin(2 * np.pi * (D2 if step % 8 < 6 else A2 * 0.5) * pt) * np.exp(-pt / 0.12) * np.minimum(1.0, pt / 0.008)
        add_st(score, tb, p, gain=0.11, pan=0.0)
        if step % 2 == 0 and tb > 6.5:
            kn = int(0.18 * SR)
            kt = np.arange(kn) / SR
            kf = 44.0 + 72.0 * np.exp(-kt / 0.04)
            add_st(score, tb, np.sin(2 * np.pi * np.cumsum(kf) / SR) * np.exp(-kt / 0.08), gain=0.10, pan=0.0)
        add_st(score, tb + beat * 0.5, chime(arp[step % len(arp)], 0.48, 0.14), gain=0.032, pan=-0.35 if step % 2 == 0 else 0.35)
        tb += beat
        step += 1

    return lp(score, 3400.0)


def duck_env(vo):
    hop = 480
    nb = (len(vo) + hop - 1) // hop
    blk = np.pad(np.abs(vo), (0, nb * hop - len(vo))).reshape(nb, hop).mean(axis=1)
    env = np.zeros(nb)
    cur = 0.0
    for i, v in enumerate(blk):
        tgt = min(1.0, v * 14.0)
        cur += (tgt - cur) * (0.55 if tgt > cur else 0.055)
        env[i] = cur
    return 1.0 - 0.62 * np.interp(np.linspace(0, 1, len(vo)), np.linspace(0, 1, nb), env)


def main():
    ff = find_ffmpeg()
    with open(os.path.join(VO_DIR, "v6_timeline.json"), "r", encoding="utf-8") as f:
        tl = json.load(f)
    total_s = tl["total_s"]
    N = int(round(total_s * SR))
    vo = np.zeros(N)
    sfx = np.zeros((N, 2))
    rng = np.random.default_rng(6262)
    segs = {s["id"]: s for s in tl["segments"]}

    for s in tl["segments"]:
        arr = decode_mp3(s["file"], ff)
        i0 = int(round(s["vo_start_s"] * SR))
        take = min(len(arr), N - i0)
        vo[i0:i0 + take] += arr[:take]

    vo = hp(vo, 78.0)
    vo = vo + 0.24 * bp(vo, 2000.0, 4600.0)
    vo = np.tanh(vo * 1.6) / np.tanh(1.6)
    vo = vo / (np.max(np.abs(vo)) + 1e-9) * 0.88
    vo_st = np.stack([vo, vo], axis=1)
    save_wav(os.path.join(SCRIPT_DIR, "vo_v6_stem.wav"), vo_st)

    def wt(sid, word, frac=0.5, exact=False):
        s = segs[sid]
        wl = word.lower()
        for w in s["words"]:
            ww = w["word"].lower().strip(".,—-!?")
            if (ww == wl) if exact else (wl in ww):
                return w["t"]
        return s["seg_start_s"] + (s["seg_end_s"] - s["seg_start_s"]) * frac

    # Browser typing 1: hafnir.systems
    t_s1 = wt("site_open", "hafnir", 0.45) - 0.12
    add_st(sfx, t_s1 - 0.14, click(rng), gain=0.34, pan=0.0)
    for k in range(14):
        add_st(sfx, t_s1 + k * (4.0 / 60.0), mech_key(rng), gain=0.22, pan=-0.06 + (k % 3) * 0.06)
    t_load = segs["what_is_hafnir"]["seg_start_s"]
    add_st(sfx, t_load - 0.12, sub_hit(1.1, 88, 36), gain=0.22)
    add_st(sfx, t_load + 0.04, chime(587.33, 1.0, 0.2), gain=0.09)

    # Browser typing 2: app.hafnir.systems
    t_s2 = wt("open_app", "app", 0.30, exact=True) - 0.1
    add_st(sfx, t_s2 - 0.14, click(rng), gain=0.34, pan=0.0)
    for k in range(18):
        add_st(sfx, t_s2 + k * (3.8 / 60.0), mech_key(rng), gain=0.22, pan=-0.06 + (k % 3) * 0.06)

    for sid in ["trading", "launchpad", "arena", "identity", "rewards", "campaigns", "ecosystem", "finale"]:
        ts = segs[sid]["seg_start_s"]
        add_st(sfx, ts - 0.22, whoosh(0.42, seed=len(sid) * 7), gain=0.12)
        add_st(sfx, ts, sub_hit(0.95, 84, 35), gain=0.18)

    # Trading
    add_st(sfx, wt("trading", "robinhood", 0.2), click(rng), gain=0.34, pan=0.22)
    add_st(sfx, wt("trading", "solana", 0.14), click(rng), gain=0.30, pan=0.18)
    add_st(sfx, wt("trading", "size", 0.34, exact=True), click(rng), gain=0.36, pan=0.25)
    t_ten = wt("trading", "ten", 0.40, exact=True)
    for k in range(5):
        add_st(sfx, t_ten + k * 0.088, mech_key(rng), gain=0.26, pan=0.25)
    t_buy = wt("trading", "buy", 0.48, exact=True)
    add_st(sfx, t_buy, click(rng, 1.2), gain=0.40, pan=0.22)
    add_st(sfx, t_buy + 0.42, chime(587.33, 0.7), gain=0.09, pan=0.22)
    add_st(sfx, wt("trading", "trenches", 0.72, exact=True), click(rng, 1.1), gain=0.36, pan=-0.35)
    add_st(sfx, wt("trading", "emerging", 0.84, exact=True), click(rng), gain=0.32, pan=-0.18)

    # Launchpad
    t_ae = wt("launchpad", "aegis", 0.25, exact=True)
    add_st(sfx, t_ae - 0.12, click(rng), gain=0.34, pan=-0.28)
    for k in range(5):
        add_st(sfx, t_ae + k * 0.09, mech_key(rng), gain=0.26, pan=-0.28)
    t_ags = wt("launchpad", "ags", 0.40, exact=True)
    add_st(sfx, t_ags - 0.12, click(rng), gain=0.32, pan=-0.28)
    for k in range(3):
        add_st(sfx, t_ags + k * 0.09, mech_key(rng), gain=0.26, pan=-0.28)
    add_st(sfx, wt("launchpad", "deploy", 0.50, exact=True), click(rng, 1.25), gain=0.40, pan=-0.25)
    t_grad = wt("launchpad", "graduates", 0.90)
    add_st(sfx, t_grad, chime(587.33, 1.2, 0.3), gain=0.12)
    add_st(sfx, t_grad + 0.07, chime(880.0, 1.2, 0.25), gain=0.10)

    # Arena
    t_cl = wt("arena", "claim", 0.16, exact=True)
    for k in range(4):
        tk = t_cl + k * (34.0 / 60.0)
        add_st(sfx, tk, click(rng, 1.15), gain=0.34, pan=-0.18)
        add_st(sfx, tk + 0.03, chime(523.25 + k * 90, 0.52), gain=0.08, pan=-0.18)
    for w in ["sixth", "fourth", "second", "one"]:
        th = wt("arena", w, 0.72, exact=True)
        add_st(sfx, th, click(rng, 1.25), gain=0.30, pan=0.26)
        add_st(sfx, th + 0.03, chime(659.25 if w != "one" else 880.0, 0.5), gain=0.08, pan=0.26)

    # Identity
    add_st(sfx, wt("identity", "badges", 0.72, exact=True), click(rng), gain=0.34, pan=0.12)
    t_12 = wt("identity", "twelve", 0.52, exact=True)
    add_st(sfx, t_12, chime(440.0, 1.0), gain=0.10)
    add_st(sfx, t_12 + 0.07, chime(659.25, 1.0), gain=0.10)
    add_st(sfx, t_12 + 0.14, chime(880.0, 1.2), gain=0.12)

    # Rewards + PRESTIGE PAYOUT CERTIFICATE STAMP & HARMONIC CHORD!
    add_st(sfx, wt("rewards", "twenty", 0.36), chime(783.99, 1.1), gain=0.12)
    t_wd = wt("rewards", "click", 0.58, exact=True)
    add_st(sfx, t_wd, click(rng, 1.25), gain=0.40, pan=-0.18)
    # Certificate lands + embossed seal stamps ~0.46s after click!
    add_st(sfx, t_wd + 0.08, whoosh(0.45, seed=99), gain=0.16)
    add_st(sfx, t_wd + 0.46, sub_hit(1.3, 102, 34), gain=0.34)
    add_st(sfx, t_wd + 0.48, chime(440.0, 1.5, 0.25), gain=0.11, pan=-0.15)
    add_st(sfx, t_wd + 0.54, chime(659.25, 1.5, 0.25), gain=0.10, pan=0.0)
    add_st(sfx, t_wd + 0.60, chime(880.0, 1.6, 0.25), gain=0.11, pan=0.15)

    for w in ["referrals", "creator", "arena"]:
        add_st(sfx, wt("rewards", w, 0.8), click(rng), gain=0.28, pan=0.05)

    # Campaigns + Referrals
    add_st(sfx, segs["campaigns"]["seg_start_s"] + 0.2, sub_hit(1.9, 96, 33), gain=0.34)
    add_st(sfx, wt("campaigns", "referrals", 0.62), click(rng), gain=0.36, pan=-0.35)

    # Finale
    t_fin = wt("finale", "sovereign", 0.4)
    add_st(sfx, t_fin, sub_hit(2.4, 92, 31), gain=0.44)
    add_st(sfx, t_fin + 0.05, chime(293.66, 2.2), gain=0.12, pan=-0.2)
    add_st(sfx, t_fin + 0.10, chime(440.0, 2.0), gain=0.10, pan=0.2)

    music = build_score(total_s)
    duck = duck_env(vo)[:, None]
    mix = vo_st * 0.98 + music * 0.52 * duck + sfx * 0.78

    pk = np.max(np.abs(mix))
    if pk > 0:
        mix = mix / pk * 0.90
    mix = np.tanh(mix * 1.12) / np.tanh(1.12)
    tail = int(0.8 * SR)
    mix[-tail:] *= np.linspace(1.0, 0.0, tail)[:, None]

    out_mix = os.path.join(PUB_AUDIO, "hafnir_mix_v6.wav")
    save_wav(out_mix, mix)
    print(f"Saved V6 master mix: {out_mix} ({total_s:.2f}s)")


if __name__ == "__main__":
    main()
