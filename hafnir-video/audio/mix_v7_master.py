"""
HAFNIR V7 MASTER — Rich Cinematic Electronic Soundtrack + Upgraded Tactile SFX Engine
Reuses verified v6_timeline.json & V6 VO MP3s so pacing & cursor sync stay 100% locked.

Key upgrades vs V6:
- REAL lush wide-stereo evolving synth pads (detuned saw stacks + lowpass filter sweep)
  playing a cinematic Dm -> Bb -> F -> C progression across the whole film.
- Warm bassline with 2nd/3rd harmonics so it actually punches on laptop & phone speakers!
- Crisp modern 112 BPM electronic groove (soft punchy kick, tight rim/clap, airy stereo shaker/hats).
- Stereo ping-pong arpeggio shimmer + energy arc (calm intro -> sleek groove -> Arena lift ->
  Certificate dramatic swell -> triumphant Finale chord!).
- Balanced broadcast pocket ducking (only -30% dip + gentle 1.2-3.2kHz carve during speech)
  so the background music is UNMISTAKABLY audible and emotional without masking the VO!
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
    return sosfilt(butter(2, max(20.0, fc) / (SR * 0.5), btype="high", output="sos"), x, axis=0)


def lp(x, fc):
    return sosfilt(butter(2, min(fc, SR * 0.46) / (SR * 0.5), btype="low", output="sos"), x, axis=0)


def bp(x, lo, hi):
    return sosfilt(butter(2, [max(20.0, lo) / (SR * 0.5), min(hi, SR * 0.46) / (SR * 0.5)], btype="band", output="sos"), x, axis=0)


def add_st(buf, start_s, mono, gain=1.0, pan=0.0):
    i0 = int(start_s * SR)
    N = len(buf)
    if i0 < 0 or i0 >= N:
        return
    n = min(len(mono), N - i0)
    th = (pan + 1.0) * np.pi / 4.0
    buf[i0:i0 + n, 0] += mono[:n] * gain * np.cos(th)
    buf[i0:i0 + n, 1] += mono[:n] * gain * np.sin(th)


def add_st2(buf, start_s, stereo, gain=1.0):
    i0 = int(start_s * SR)
    N = len(buf)
    if i0 < 0 or i0 >= N:
        return
    n = min(len(stereo), N - i0)
    buf[i0:i0 + n] += stereo[:n] * gain


def soft_saw(freq, t):
    # Band-limited warm 5-harmonic sawtooth (smooth, zero harsh aliasing!)
    y = np.zeros_like(t)
    for k in range(1, 6):
        y += ((-1.0) ** (k + 1)) * (np.sin(2.0 * np.pi * freq * k * t) / k)
    return y * 0.62


def lush_pad_chord(freqs, dur, fc=1150.0):
    n = int(dur * SR)
    t = np.arange(n) / SR
    att = np.minimum(1.0, t / min(0.85, dur * 0.25))
    rel = np.minimum(1.0, (dur - t) / min(1.1, dur * 0.28))
    env = att * rel
    L = np.zeros(n)
    R = np.zeros(n)
    for idx, f in enumerate(freqs):
        # Stereo detuned pair per chord tone (wide lush chorus feel!)
        v1 = soft_saw(f * 0.9965, t) + 0.35 * np.sin(2 * np.pi * f * 0.5 * t)
        v2 = soft_saw(f * 1.0038, t) + 0.35 * np.sin(2 * np.pi * f * 0.5 * t)
        if idx % 2 == 0:
            L += v1 * 0.65 + v2 * 0.35
            R += v1 * 0.35 + v2 * 0.65
        else:
            L += v1 * 0.35 + v2 * 0.65
            R += v1 * 0.65 + v2 * 0.35
    st = np.stack([L, R], axis=1) / max(1, len(freqs))
    st = lp(st, fc) * env[:, None]
    return st


def synth_kick(dur=0.28):
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = 42.0 + 98.0 * np.exp(-t / 0.032)
    body = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.115)
    click_t = bp(np.sin(2 * np.pi * 1600 * t) * np.exp(-t / 0.004), 800, 3000) * 0.22
    return np.tanh((body + click_t) * 1.4) / np.tanh(1.4)


def synth_rim(rng, dur=0.14):
    n = int(dur * SR)
    t = np.arange(n) / SR
    noise = bp(rng.standard_normal(n), 1100, 4200) * np.exp(-t / 0.028) * 0.8
    tone = np.sin(2 * np.pi * 420 * t) * np.exp(-t / 0.016) * 0.35
    return noise + tone


def synth_hat(rng, open_hat=False):
    dur = 0.16 if open_hat else 0.055
    n = int(dur * SR)
    t = np.arange(n) / SR
    decay = 0.055 if open_hat else 0.014
    return hp(rng.standard_normal(n), 5800) * np.exp(-t / decay)


def synth_pluck(freq, dur=0.45):
    n = int(dur * SR)
    t = np.arange(n) / SR
    sig = (
        np.sin(2 * np.pi * freq * t) * np.exp(-t / 0.19)
        + 0.45 * np.sin(2 * np.pi * freq * 2.0 * t) * np.exp(-t / 0.09)
        + 0.15 * np.sin(2 * np.pi * freq * 3.0 * t) * np.exp(-t / 0.045)
    ) * np.minimum(1.0, t / 0.0025)
    return sig


def mech_key(rng):
    n = int(0.052 * SR)
    t = np.arange(n) / SR
    noise = rng.standard_normal(n)
    fc = rng.uniform(2400, 4100)
    down = (
        bp(noise, fc * 0.7, fc * 1.25) * np.exp(-t / 0.004) * 0.62
        + bp(noise, 260, 520) * np.exp(-t / 0.012) * 1.35
        + np.sin(2 * np.pi * rng.uniform(165, 225) * t) * np.exp(-t / 0.01) * 0.38
    )
    return down * rng.uniform(0.82, 1.16)


def click(rng, bright=1.0):
    n = int(0.072 * SR)
    t = np.arange(n) / SR
    down = bp(rng.standard_normal(n), 1800, 5600) * np.exp(-t / 0.003) * 1.05
    thump = np.sin(2 * np.pi * rng.uniform(240, 320) * t) * np.exp(-t / 0.008) * 0.50
    return down * bright + thump


def hover_tick(rng):
    n = int(0.025 * SR)
    t = np.arange(n) / SR
    return bp(rng.standard_normal(n), 2800, 6200) * np.exp(-t / 0.003) * 0.35


def chime(freq, dur=1.1, bright=0.30):
    n = int(dur * SR)
    t = np.arange(n) / SR
    return (
        np.sin(2 * np.pi * freq * t) * np.exp(-t / (dur * 0.42))
        + bright * np.sin(4 * np.pi * freq * t) * np.exp(-t / (dur * 0.22))
        + 0.12 * np.sin(6 * np.pi * freq * t) * np.exp(-t / (dur * 0.12))
    ) * np.minimum(1.0, t / 0.003)


def sub_hit(dur=2.0, f0=98.0, f1=32.0):
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = f1 + (f0 - f1) * np.exp(-t / 0.13)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return (np.sin(ph) * np.exp(-t / 0.65) + 0.24 * np.sin(2 * ph) * np.exp(-t / 0.24)) * np.minimum(1.0, t / 0.004)


def whoosh(dur=0.48, seed=1):
    rng = np.random.default_rng(seed)
    n = int(dur * SR)
    t = np.arange(n) / SR
    return bp(rng.standard_normal(n), 380, 4800) * (np.sin(np.pi * t / dur) ** 2.0)


def build_score_v7(total_s, segs):
    rng = np.random.default_rng(777)
    N = int(round(total_s * SR))
    music = np.zeros((N, 2))

    # 112 BPM cinematic electronic grid
    BPM = 112.0
    beat = 60.0 / BPM
    bar = beat * 4.0

    # Rich D-minor prestige fintech progression: Dm -> Bb -> F -> C
    chords = [
        ([146.83, 220.00, 261.63, 349.23], 73.42, [293.66, 349.23, 440.00, 523.25]),  # Dm7
        ([116.54, 174.61, 220.00, 293.66], 58.27, [233.08, 293.66, 349.23, 440.00]),  # Bbmaj7
        ([174.61, 220.00, 261.63, 329.63], 87.31, [349.23, 440.00, 523.25, 659.25]),  # Fmaj7
        ([130.81, 196.00, 246.94, 293.66], 65.41, [261.63, 329.63, 392.00, 587.33]),  # Cadd9
    ]

    t_trade = segs["trading"]["seg_start_s"]
    t_arena = segs["arena"]["seg_start_s"]
    t_rew = segs["rewards"]["seg_start_s"]
    t_camp = segs["campaigns"]["seg_start_s"]
    t_fin = segs["finale"]["seg_start_s"]

    kick_w = synth_kick()
    rim_w = synth_rim(rng)
    hat_c = synth_hat(rng, False)
    hat_o = synth_hat(rng, True)

    bar_idx = 0
    tb = 0.0
    while tb < total_s - 0.5:
        cf, bass_f, arp_notes = chords[bar_idx % len(chords)]

        # Energy curve matches the story arc!
        is_intro = tb < t_trade
        is_high = (t_arena <= tb < t_rew) or (t_camp <= tb < t_fin)
        is_finale = tb >= t_fin

        pad_fc = 950.0 if is_intro else (1750.0 if is_high else 1350.0)
        pad_gain = 0.34 if is_intro else (0.42 if is_high else 0.38)
        if is_finale:
            # Resolve onto majestic wide Dm7 chord swell!
            add_st2(music, tb, lush_pad_chord(chords[0][0], max(2.2, total_s - tb), fc=1550.0), gain=0.46)
            break

        # 1. Lush wide stereo pad bed spanning 2 full bars with gentle crossfade
        chord_dur = bar * 2.0 + 0.8
        if bar_idx % 2 == 0:
            add_st2(music, tb, lush_pad_chord(cf, chord_dur, fc=pad_fc), gain=pad_gain)
        else:
            add_st2(music, tb, lush_pad_chord(cf, bar + 0.7, fc=pad_fc * 1.08), gain=pad_gain * 0.92)

        # 2. Warm analog bassline (with harmonics so laptops & phones feel the groove!)
        b_gain = 0.20 if is_intro else (0.28 if is_high else 0.25)
        for bi in range(4):
            bt = tb + bi * beat
            if bt >= total_s - 0.6:
                break
            bn = int(beat * 0.88 * SR)
            btt = np.arange(bn) / SR
            bass_env = np.minimum(1.0, btt / 0.025) * np.exp(-btt / 0.36)
            bw = (np.sin(2 * np.pi * bass_f * btt) + 0.45 * np.sin(2 * np.pi * bass_f * 2 * btt) + 0.18 * np.sin(2 * np.pi * bass_f * 3 * btt)) * bass_env
            add_st(music, bt, bw, gain=b_gain * (1.0 if bi % 2 == 0 else 0.78), pan=0.0)

        # 3. Crisp modern percussion groove (starts subtly after 3.5s, lifts in Arena/Campaigns!)
        if tb > 3.5:
            for bi in range(4):
                bt = tb + bi * beat
                if bt >= total_s - 1.2:
                    break
                # Soft deep kick on 1 & 3 (or 4-on-the-floor in high-energy Arena/Campaigns)
                if is_high or bi % 2 == 0:
                    add_st(music, bt, kick_w, gain=0.19 if is_intro else (0.30 if is_high else 0.24), pan=0.0)
                # Tight rim/clap on 2 & 4
                if not is_intro and bi in (1, 3):
                    add_st(music, bt, rim_w, gain=0.17 if is_high else 0.12, pan=0.06)
                # Airy 8th-note stereo hi-hats / shaker
                add_st(music, bt + beat * 0.5, hat_o if (is_high and bi == 3) else hat_c, gain=0.065 if is_high else 0.042, pan=-0.38 if bi % 2 == 0 else 0.38)
                if is_high:
                    add_st(music, bt + beat * 0.25, hat_c, gain=0.028, pan=0.44)

        # 4. Stereo ping-pong synth pluck arpeggio (sophisticated futuristic shimmer!)
        arp_gain = 0.075 if is_intro else (0.115 if is_high else 0.095)
        for s_idx in range(8):
            at = tb + s_idx * (beat * 0.5)
            if at >= total_s - 1.0:
                break
            freq = arp_notes[s_idx % len(arp_notes)]
            pw = synth_pluck(freq, 0.42)
            pan = -0.48 if s_idx % 2 == 0 else 0.48
            add_st(music, at, pw, gain=arp_gain, pan=pan)
            # Soft dotted-8th ping-pong echo tail
            add_st(music, at + beat * 0.75, pw, gain=arp_gain * 0.34, pan=-pan)

        tb += bar
        bar_idx += 1

    # Soft global master polish on music bus
    music = hp(music, 30.0)
    music = lp(music, 11500.0)
    env_all = np.minimum(1.0, (np.arange(N) / SR) / 1.4) * np.minimum(1.0, (total_s - (np.arange(N) / SR)) / 2.2)
    return music * env_all[:, None]


def pocket_duck_env(vo):
    # Gentle broadcast ducking: NEVER kills the music! Drops smoothly by ~28% during speech.
    hop = 480
    nb = (len(vo) + hop - 1) // hop
    blk = np.pad(np.abs(vo), (0, nb * hop - len(vo))).reshape(nb, hop).mean(axis=1)
    env = np.zeros(nb)
    cur = 0.0
    for i, v in enumerate(blk):
        tgt = min(1.0, v * 12.0)
        cur += (tgt - cur) * (0.45 if tgt > cur else 0.045)
        env[i] = cur
    return 1.0 - 0.30 * np.interp(np.linspace(0, 1, len(vo)), np.linspace(0, 1, nb), env)


def main():
    ff = find_ffmpeg()
    with open(os.path.join(VO_DIR, "v6_timeline.json"), "r", encoding="utf-8") as f:
        tl = json.load(f)
    total_s = tl["total_s"]
    N = int(round(total_s * SR))
    vo = np.zeros(N)
    sfx = np.zeros((N, 2))
    rng = np.random.default_rng(7070)
    segs = {s["id"]: s for s in tl["segments"]}

    for s in tl["segments"]:
        arr = decode_mp3(s["file"], ff)
        i0 = int(round(s["vo_start_s"] * SR))
        take = min(len(arr), N - i0)
        vo[i0:i0 + take] += arr[:take]

    # Warm crisp presenter voice treatment
    vo = hp(vo, 80.0)
    vo = vo + 0.28 * bp(vo, 2000.0, 4800.0)
    vo = np.tanh(vo * 1.55) / np.tanh(1.55)
    vo = vo / (np.max(np.abs(vo)) + 1e-9) * 0.88
    vo_st = np.stack([vo, vo], axis=1)

    def wt(sid, word, frac=0.5, exact=False):
        s = segs[sid]
        wl = word.lower()
        for w in s["words"]:
            ww = w["word"].lower().strip(".,—-!?")
            if (ww == wl) if exact else (wl in ww):
                return w["t"]
        return s["seg_start_s"] + (s["seg_end_s"] - s["seg_start_s"]) * frac

    # Browser intro typing 1: hafnir.systems
    t_s1 = wt("site_open", "hafnir", 0.45) - 0.12
    add_st(sfx, t_s1 - 0.14, click(rng), gain=0.36, pan=0.0)
    for k in range(14):
        add_st(sfx, t_s1 + k * (4.0 / 60.0), mech_key(rng), gain=0.24, pan=-0.08 + (k % 3) * 0.08)
    t_load = segs["what_is_hafnir"]["seg_start_s"]
    add_st(sfx, t_load - 0.25, whoosh(0.55, seed=11), gain=0.20)
    add_st(sfx, t_load - 0.06, sub_hit(1.4, 92, 34), gain=0.28)
    add_st(sfx, t_load + 0.05, chime(587.33, 1.3, 0.25), gain=0.11, pan=-0.2)
    add_st(sfx, t_load + 0.12, chime(880.00, 1.3, 0.22), gain=0.09, pan=0.2)

    # Browser typing 2: app.hafnir.systems
    t_s2 = wt("open_app", "app", 0.30, exact=True) - 0.1
    add_st(sfx, t_s2 - 0.14, click(rng), gain=0.36, pan=0.0)
    for k in range(18):
        add_st(sfx, t_s2 + k * (3.8 / 60.0), mech_key(rng), gain=0.24, pan=-0.08 + (k % 3) * 0.08)
    add_st(sfx, segs["trading"]["seg_start_s"] - 0.35, whoosh(0.6, seed=22), gain=0.22)

    # Scene transitions
    for sid in ["trading", "launchpad", "arena", "identity", "rewards", "campaigns", "ecosystem", "finale"]:
        ts = segs[sid]["seg_start_s"]
        add_st(sfx, ts - 0.22, whoosh(0.45, seed=len(sid) * 9), gain=0.16)
        add_st(sfx, ts, sub_hit(1.05, 86, 35), gain=0.20)

    # Trading
    for w, p in [("robinhood", 0.22), ("solana", 0.18), ("size", 0.25)]:
        add_st(sfx, wt("trading", w, 0.25, exact=True) - 0.08, hover_tick(rng), gain=0.22, pan=p)
        add_st(sfx, wt("trading", w, 0.25, exact=True), click(rng), gain=0.34, pan=p)
    t_ten = wt("trading", "ten", 0.40, exact=True)
    for k in range(5):
        add_st(sfx, t_ten + k * 0.088, mech_key(rng), gain=0.27, pan=0.25)
    t_buy = wt("trading", "buy", 0.48, exact=True)
    add_st(sfx, t_buy, click(rng, 1.25), gain=0.40, pan=0.22)
    add_st(sfx, t_buy + 0.42, chime(587.33, 0.9), gain=0.12, pan=0.22)
    add_st(sfx, t_buy + 0.49, chime(880.00, 0.9), gain=0.09, pan=0.25)
    add_st(sfx, wt("trading", "trenches", 0.72, exact=True), click(rng, 1.15), gain=0.36, pan=-0.35)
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
    add_st(sfx, wt("launchpad", "deploy", 0.50, exact=True), click(rng, 1.28), gain=0.40, pan=-0.25)
    t_grad = wt("launchpad", "graduates", 0.90)
    add_st(sfx, t_grad, sub_hit(1.1, 90, 38), gain=0.22)
    add_st(sfx, t_grad, chime(587.33, 1.3, 0.3), gain=0.13, pan=-0.15)
    add_st(sfx, t_grad + 0.07, chime(880.0, 1.3, 0.25), gain=0.12, pan=0.15)
    add_st(sfx, t_grad + 0.14, chime(1174.66, 1.3, 0.2), gain=0.09, pan=0.0)

    # Arena claims + rank overtake swish/chime!
    t_cl = wt("arena", "claim", 0.16, exact=True)
    for k in range(4):
        tk = t_cl + k * (34.0 / 60.0)
        add_st(sfx, tk, click(rng, 1.18), gain=0.34, pan=-0.18)
        add_st(sfx, tk + 0.03, chime(523.25 + k * 105, 0.6), gain=0.10, pan=-0.18)
    for idx, w in enumerate(["sixth", "fourth", "second", "one"]):
        th = wt("arena", w, 0.72, exact=True)
        add_st(sfx, th - 0.10, whoosh(0.24, seed=40 + idx), gain=0.11, pan=0.24)
        add_st(sfx, th, click(rng, 1.25), gain=0.32, pan=0.26)
        add_st(sfx, th + 0.03, chime([587.33, 659.25, 783.99, 1046.5][idx], 0.65), gain=0.11, pan=0.26)

    # Identity
    add_st(sfx, wt("identity", "badges", 0.72, exact=True), click(rng), gain=0.34, pan=0.12)
    t_12 = wt("identity", "twelve", 0.52, exact=True)
    add_st(sfx, t_12, chime(440.0, 1.1), gain=0.11, pan=-0.15)
    add_st(sfx, t_12 + 0.07, chime(659.25, 1.1), gain=0.11, pan=0.0)
    add_st(sfx, t_12 + 0.14, chime(880.0, 1.3), gain=0.13, pan=0.15)

    # Rewards + Rising credit chimes + PRESTIGE PAYOUT CERTIFICATE STAMP!
    t_25 = wt("rewards", "twenty", 0.36)
    add_st(sfx, t_25 - 0.6, chime(587.33, 0.5), gain=0.08, pan=-0.15)
    add_st(sfx, t_25 - 0.3, chime(659.25, 0.5), gain=0.08, pan=0.0)
    add_st(sfx, t_25, chime(880.00, 1.2), gain=0.13, pan=0.12)

    t_wd = wt("rewards", "click", 0.58, exact=True)
    add_st(sfx, t_wd, click(rng, 1.3), gain=0.42, pan=-0.15)
    add_st(sfx, t_wd + 0.08, whoosh(0.50, seed=99), gain=0.22)
    # Embossed Gate seal stamp impact + luxury chord!
    add_st(sfx, t_wd + 0.45, sub_hit(1.8, 108, 32), gain=0.42)
    add_st(sfx, t_wd + 0.47, chime(293.66, 1.8, 0.28), gain=0.12, pan=-0.28)
    add_st(sfx, t_wd + 0.52, chime(440.00, 1.8, 0.28), gain=0.12, pan=-0.10)
    add_st(sfx, t_wd + 0.57, chime(587.33, 1.8, 0.28), gain=0.12, pan=0.10)
    add_st(sfx, t_wd + 0.62, chime(880.00, 1.9, 0.28), gain=0.13, pan=0.28)

    for w in ["referrals", "creator", "arena"]:
        add_st(sfx, wt("rewards", w, 0.8), click(rng), gain=0.28, pan=0.05)

    # Campaigns + Referrals
    add_st(sfx, segs["campaigns"]["seg_start_s"] + 0.2, sub_hit(2.0, 98, 32), gain=0.38)
    add_st(sfx, wt("campaigns", "referrals", 0.62), click(rng), gain=0.36, pan=-0.35)

    # Finale
    t_fin = wt("finale", "sovereign", 0.4)
    add_st(sfx, t_fin, sub_hit(2.6, 94, 30), gain=0.48)
    add_st(sfx, t_fin + 0.05, chime(293.66, 2.5), gain=0.13, pan=-0.22)
    add_st(sfx, t_fin + 0.12, chime(440.00, 2.4), gain=0.11, pan=0.22)
    add_st(sfx, t_fin + 0.18, chime(587.33, 2.3), gain=0.10, pan=0.0)

    # BUILD LUSH CINEMATIC SCORE & MIX WITH BROADCAST POCKET DUCKING!
    music = build_score_v7(total_s, segs)
    duck = pocket_duck_env(vo)[:, None]
    # Gentle vocal-clarity dip in music (carve 1.4-3.2kHz slightly ONLY when VO speaks!)
    music_mid = bp(music, 1400.0, 3200.0)
    music_carved = music - 0.34 * music_mid * (1.0 - (duck - 0.70) / 0.30)

    mix = vo_st * 0.96 + music_carved * 0.36 * duck + sfx * 0.78

    pk = np.max(np.abs(mix))
    if pk > 0:
        mix = mix / pk * 0.92
    # Warm broadcast loudness glue
    mix = np.tanh(mix * 1.18) / np.tanh(1.18)
    tail = int(1.0 * SR)
    mix[-tail:] *= np.linspace(1.0, 0.0, tail)[:, None]

    out_mix = os.path.join(PUB_AUDIO, "hafnir_mix_v7.wav")
    save_wav(out_mix, mix)

    # Report RMS balance so we verify music is genuinely rich & audible!
    vo_rms = np.sqrt(np.mean((vo_st * 0.96) ** 2))
    mus_rms = np.sqrt(np.mean((music_carved * 0.36 * duck) ** 2))
    print(f"Saved V7 MASTER mix: {out_mix} ({total_s:.2f}s)")
    print(f"VO RMS: {20*np.log10(vo_rms+1e-9):.1f} dB | Music RMS: {20*np.log10(mus_rms+1e-9):.1f} dB | Delta: {20*np.log10((vo_rms+1e-9)/(mus_rms+1e-9)):.1f} dB")


if __name__ == "__main__":
    main()
