"""
HAFNIR V3 — Tactile Live Presenter Audio Engine & Broadcast Mixer
Reads exact timestamps from audio/vo_v3/v3_timeline.json and synthesizes:
  1. Single seamless presenter voiceover (warm broadcast EQ + gentle presence + compression)
  2. Realistic low-profile mechanical keyboard keystrokes synced to EXACT typed letters:
     - "10.00" in Trading Desk
     - "AEGIS PROTOCOL" + "AGS" in Launchpad
  3. Crisp mouse click down/up ticks on every button/tab/handle click
  4. Metallic rank-overtake ticks during the live Leaderboard climb
  5. Mission checkmarks, bonding-curve graduation chime, XP level-up triad,
     $18.50 -> $25.00 unlock chime, 3D Glass Trophy reveal sub+chord,
     referral network pings, and final sovereign resolve
  6. Smoothly looped & sidechain-ducked D minor/Dorian electronic score

Outputs:
  - audio/vo_v3_stem.wav
  - public/audio/hafnir_mix_v3.wav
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
VO_DIR = os.path.join(SCRIPT_DIR, "vo_v3")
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


def mech_keystroke(rng):
    """Subtle premium low-profile tactile keyboard key press + soft bottom-out."""
    n = int(0.052 * SR)
    t = np.arange(n, dtype=np.float64) / SR
    noise = rng.standard_normal(n)
    # Crisp upper click + warm lower thock (varied slightly each hit)
    fc_hi = rng.uniform(2400, 3800)
    fc_lo = rng.uniform(260, 440)
    click = bp(noise, fc_hi * 0.7, fc_hi * 1.25) * np.exp(-t / 0.0045)
    thock = bp(noise, fc_lo * 0.7, fc_lo * 1.35) * np.exp(-t / 0.014) * 1.35
    body = np.sin(2 * np.pi * rng.uniform(155, 215) * t) * np.exp(-t / 0.011) * 0.4
    vel = rng.uniform(0.76, 1.15)
    return (click * 0.55 + thock * 0.8 + body) * vel


def mouse_click(rng, bright=1.0):
    """Clean, crisp mouse switch click (down transient + tiny lighter release)."""
    n = int(0.075 * SR)
    t = np.arange(n, dtype=np.float64) / SR
    noise = rng.standard_normal(n)
    down = bp(noise, 1800, 5200) * np.exp(-t / 0.0032) * 0.9
    thump = np.sin(2 * np.pi * rng.uniform(240, 310) * t) * np.exp(-t / 0.008) * 0.45
    rel_idx = int(0.042 * SR)
    up = np.zeros(n)
    tr = np.arange(n - rel_idx, dtype=np.float64) / SR
    up[rel_idx:] = bp(rng.standard_normal(n - rel_idx), 2200, 6000) * np.exp(-tr / 0.0028) * 0.35
    return (down * bright + thump + up)


def glass_chime(freq, dur=1.2, bright=0.3):
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    return (
        np.sin(2 * np.pi * freq * t) * np.exp(-t / (dur * 0.42))
        + bright * np.sin(2 * np.pi * freq * 2.0 * t) * np.exp(-t / (dur * 0.22))
    ) * np.minimum(1.0, t / 0.004)


def sub_hit(dur=2.4, f0=92.0, f1=32.0):
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    f = f1 + (f0 - f1) * np.exp(-t / 0.14)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return (np.sin(ph) * np.exp(-t / 0.72) + 0.18 * np.sin(2 * ph) * np.exp(-t / 0.24)) * np.minimum(1.0, t / 0.005)


def soft_whoosh(dur=0.65, seed=1):
    rng = np.random.default_rng(seed)
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    return bp(rng.standard_normal(n), 380, 3600) * (np.sin(np.pi * t / dur) ** 2.2)


def build_score(total_s):
    """Restrained architectural D minor / Dorian electronic underscore across any runtime."""
    N = int(round(total_s * SR))
    T = np.arange(N, dtype=np.float64) / SR
    score = np.zeros((N, 2), dtype=np.float64)

    D1, D2, A2, D3, E3, F3, A3, C4, D4 = 36.71, 73.42, 110.0, 146.83, 164.81, 174.61, 220.0, 261.63, 293.66
    # Deep foundation sub drone
    env_all = np.minimum(1.0, T / 2.2) * np.minimum(1.0, (total_s - T) / 2.5)
    sub = (0.14 * np.sin(2 * np.pi * D1 * T) + 0.09 * np.sin(2 * np.pi * D2 * T)) * env_all
    score[:, 0] += sub
    score[:, 1] += sub

    # Slow evolving stereo pad chords cycling calmly every 16s
    chords = [
        [D2, A2, E3],
        [D2, A2, F3, C4],
        [A2, E3, C4, D4],
        [D2, A2, F3, A3],
    ]
    c_len = 16.0
    t0 = 0.0
    ci = 0
    while t0 < total_s:
        t1 = min(total_s, t0 + c_len + 2.5)
        i0, i1 = int(t0 * SR), int(t1 * SR)
        seg_t = T[i0:i1]
        win = np.sin(np.pi * np.clip((seg_t - t0) / max(0.5, t1 - t0), 0, 1)) ** 0.85
        l_s = np.zeros(i1 - i0)
        r_s = np.zeros(i1 - i0)
        for f in chords[ci % len(chords)]:
            l_s += np.sin(2 * np.pi * (f - 0.35) * seg_t) + 0.22 * np.sin(4 * np.pi * (f - 0.35) * seg_t)
            r_s += np.sin(2 * np.pi * (f + 0.35) * seg_t + 0.5) + 0.22 * np.sin(4 * np.pi * (f + 0.35) * seg_t + 0.4)
        gain = 0.11 / len(chords[ci % len(chords)])
        score[i0:i1, 0] += l_s * win * gain
        score[i0:i1, 1] += r_s * win * gain
        t0 += c_len
        ci += 1

    # Gentle 104 BPM muted pulse + airy glass arpeggio
    beat = 60.0 / 104.0
    tb = 4.0
    arp = [D4, A3, F3, A3, E3 * 2, A3, D4, C4]
    step = 0
    while tb < total_s - 4.0:
        pn = int(0.28 * SR)
        pt = np.arange(pn, dtype=np.float64) / SR
        p = np.sin(2 * np.pi * (D2 if step % 8 < 6 else A2 * 0.5) * pt) * np.exp(-pt / 0.12) * np.minimum(1.0, pt / 0.008)
        add_st(score, tb, p, gain=0.10, pan=0.0)
        if step % 2 == 1:
            add_st(score, tb + beat * 0.5, glass_chime(arp[step % len(arp)], 0.5, 0.15), gain=0.032, pan=-0.35 if step % 4 == 1 else 0.35)
        tb += beat
        step += 1

    return lp(score, 3200.0)


def duck_envelope(vo_mono):
    hop = 480
    nb = (len(vo_mono) + hop - 1) // hop
    pad = np.pad(np.abs(vo_mono), (0, nb * hop - len(vo_mono)))
    blk = pad.reshape(nb, hop).mean(axis=1)
    env = np.zeros(nb)
    cur = 0.0
    for i, v in enumerate(blk):
        tgt = min(1.0, v * 14.0)
        cur += (tgt - cur) * (0.55 if tgt > cur else 0.055)
        env[i] = cur
    sp = np.interp(np.linspace(0, 1, len(vo_mono)), np.linspace(0, 1, nb), env)
    return 1.0 - 0.62 * sp


def main():
    ff = find_ffmpeg()
    with open(os.path.join(VO_DIR, "v3_timeline.json"), "r", encoding="utf-8") as f:
        tl = json.load(f)

    total_s = tl["total_s"]
    N = int(round(total_s * SR))
    vo = np.zeros(N, dtype=np.float64)
    sfx = np.zeros((N, 2), dtype=np.float64)
    rng = np.random.default_rng(2026)

    seg_map = {s["id"]: s for s in tl["segments"]}

    # Place narration seamlessly
    for s in tl["segments"]:
        arr = decode_mp3(s["file"], ff)
        i0 = int(round(s["vo_start_s"] * SR))
        take = min(len(arr), N - i0)
        vo[i0:i0 + take] += arr[:take]

    # Warm broadcast VO chain
    vo = hp(vo, 76.0)
    vo = vo + 0.24 * bp(vo, 2000.0, 4800.0)
    vo = np.tanh(vo * 1.6) / np.tanh(1.6)
    vo = vo / (np.max(np.abs(vo)) + 1e-9) * 0.86
    vo_st = np.stack([vo, vo], axis=1)
    save_wav(os.path.join(SCRIPT_DIR, "vo_v3_stem.wav"), vo_st)

    # Helper to find approximate spoken word offset inside a segment
    def seg_word_t(seg_id, needle, fallback_frac=0.5):
        seg = seg_map[seg_id]
        nl = needle.lower()
        for w in seg["words"]:
            if nl in w["word"].lower():
                return w["t"]
        return seg["seg_start_s"] + (seg["seg_end_s"] - seg["seg_start_s"]) * fallback_frac

    # Scene transitions whoosh + soft sub
    for sid in ["trading", "trenches", "launchpad", "arena", "identity", "rewards", "campaigns", "ecosystem", "finale"]:
        ts = seg_map[sid]["seg_start_s"]
        add_st(sfx, ts - 0.30, soft_whoosh(0.62, seed=len(sid) * 7), gain=0.11, pan=0.0)
        add_st(sfx, ts, sub_hit(1.1, 78, 34), gain=0.18)

    # Arrival lock
    t_arr = seg_word_t("arrival", "front", 0.78)
    add_st(sfx, t_arr, sub_hit(2.2, 92, 32), gain=0.34)
    add_st(sfx, t_arr + 0.04, glass_chime(293.66, 1.9, 0.25), gain=0.10, pan=-0.2)

    # Trading Desk: Click Size -> type "10.00" -> Click Buy SOL -> confirmation toast
    t_size = seg_word_t("trading", "Size", 0.56)
    add_st(sfx, t_size - 0.10, mouse_click(rng), gain=0.34, pan=0.22)
    t_type_sol = seg_word_t("trading", "ten", 0.65)
    for k in range(5):
        add_st(sfx, t_type_sol + k * 0.115 + rng.uniform(-0.01, 0.012), mech_keystroke(rng), gain=0.26, pan=0.22)
    t_buy = seg_word_t("trading", "Buy", 0.76)
    add_st(sfx, t_buy, mouse_click(rng, 1.15), gain=0.38, pan=0.18)
    add_st(sfx, t_buy + 0.25, glass_chime(587.33, 0.9, 0.25), gain=0.08, pan=0.2)

    # Trenches: click tab snap
    t_tr = seg_word_t("trenches", "Trenches", 0.20)
    add_st(sfx, t_tr, mouse_click(rng, 1.1), gain=0.36, pan=-0.3)

    # Launchpad: click name -> type "AEGIS PROTOCOL" -> tab -> type "AGS" -> curve graduate
    t_nm = seg_word_t("launchpad", "AEGIS", 0.36) - 0.22
    add_st(sfx, t_nm - 0.10, mouse_click(rng), gain=0.34, pan=-0.25)
    for k in range(14):
        add_st(sfx, t_nm + k * 0.088 + rng.uniform(-0.012, 0.014), mech_keystroke(rng), gain=0.25, pan=-0.25)
    t_tk = seg_word_t("launchpad", "AGS", 0.54) - 0.10
    add_st(sfx, t_tk - 0.08, mouse_click(rng, 0.95), gain=0.28, pan=-0.22)
    for k in range(3):
        add_st(sfx, t_tk + k * 0.11, mech_keystroke(rng), gain=0.26, pan=-0.22)
    t_grad = seg_word_t("launchpad", "graduation", 0.90)
    add_st(sfx, t_grad, glass_chime(587.33, 1.5, 0.3), gain=0.11, pan=-0.12)
    add_st(sfx, t_grad + 0.07, glass_chime(880.0, 1.5, 0.26), gain=0.10, pan=0.12)

    # Arena: 4 mission checkmarks + metallic leaderboard overtake ticks!
    t_ar0 = seg_map["arena"]["seg_start_s"]
    t_ar_m = seg_word_t("arena", "checks", 0.34)
    for k in range(4):
        add_st(sfx, t_ar_m - 0.7 + k * 0.85, glass_chime(523.25 + k * 110, 0.75, 0.28), gain=0.075, pan=-0.22)
    t_lb = seg_word_t("arena", "sixth", 0.70)
    for k in range(6):
        add_st(sfx, t_lb + k * 0.42, mouse_click(rng, 1.25), gain=0.22, pan=0.25)

    # Identity: click handle -> XP level up triad
    t_id0 = seg_map["identity"]["seg_start_s"]
    add_st(sfx, t_id0 + 0.18, mouse_click(rng), gain=0.34, pan=0.15)
    t_lvl = seg_word_t("identity", "twelve", 0.56)
    add_st(sfx, t_lvl - 0.05, glass_chime(440.0, 1.2, 0.26), gain=0.09, pan=-0.18)
    add_st(sfx, t_lvl + 0.05, glass_chime(587.33, 1.3, 0.28), gain=0.09, pan=0.0)
    add_st(sfx, t_lvl + 0.15, glass_chime(880.0, 1.5, 0.30), gain=0.11, pan=0.18)

    # Rewards: $25 unlock + click WITHDRAW REWARDS
    t_rw25 = seg_word_t("rewards", "twenty-five", 0.52)
    add_st(sfx, t_rw25, glass_chime(523.25, 1.3, 0.28), gain=0.10, pan=-0.15)
    add_st(sfx, t_rw25 + 0.08, glass_chime(783.99, 1.5, 0.28), gain=0.11, pan=0.15)
    t_wd = seg_word_t("rewards", "Withdraw", 0.65)
    add_st(sfx, t_wd, mouse_click(rng, 1.2), gain=0.38, pan=-0.1)
    add_st(sfx, t_wd + 0.22, glass_chime(1046.5, 1.1, 0.24), gain=0.08, pan=0.0)

    # Campaigns: Trophy Winner Reveal hit + referral pings
    t_win = seg_word_t("campaigns", "trophy", 0.52) - 0.45
    add_st(sfx, t_win, sub_hit(2.6, 98, 32), gain=0.40)
    add_st(sfx, t_win + 0.05, glass_chime(293.66, 2.2, 0.28), gain=0.12, pan=-0.25)
    add_st(sfx, t_win + 0.12, glass_chime(587.33, 2.2, 0.25), gain=0.11, pan=0.25)
    t_ref = seg_word_t("campaigns", "network", 0.78)
    for k in range(5):
        add_st(sfx, t_ref + k * 0.48, glass_chime(880 + k * 85, 0.65, 0.2), gain=0.048, pan=-0.38 + k * 0.19)

    # Finale sovereign resolve
    t_fin = seg_word_t("finale", "Sovereign", 0.45)
    add_st(sfx, t_fin, sub_hit(3.0, 92, 31), gain=0.44)
    add_st(sfx, t_fin + 0.05, glass_chime(293.66, 2.6, 0.22), gain=0.12, pan=-0.25)
    add_st(sfx, t_fin + 0.12, glass_chime(440.0, 2.4, 0.2), gain=0.10, pan=0.25)

    music = build_score(total_s)
    duck = duck_envelope(vo)[:, None]
    mix = vo_st * 0.96 + music * 0.56 * duck + sfx * 0.72

    pk = np.max(np.abs(mix))
    if pk > 0:
        mix = mix / pk * 0.90
    mix = np.tanh(mix * 1.12) / np.tanh(1.12)
    tail = int(1.0 * SR)
    mix[-tail:] *= np.linspace(1.0, 0.0, tail)[:, None]

    out_mix = os.path.join(PUB_AUDIO, "hafnir_mix_v3.wav")
    save_wav(out_mix, mix)
    print(f"Saved V3 tactile presenter mix: {out_mix} ({total_s:.2f}s)")


if __name__ == "__main__":
    main()
