"""
HAFNIR — Sovereign by Design.
Original procedural cinematic soundtrack & frame-synced SFX generator.

Outputs (48kHz, 16-bit PCM WAV, exact 90.0s):
  - audio/music_stem.wav         (Ambient obsidian score, D minor / Dorian)
  - audio/sfx_stem.wav           (Sub impacts, particle shimmer, UI clicks, chimes, rises)
  - public/audio/hafnir_mix.wav  (Balanced master mix, peak-limited & ready for optional VO drop-in)
"""

import os
import wave
import numpy as np
from scipy.signal import butter, sosfilt

SR = 48000
DURATION = 90.0
N = int(SR * DURATION)
T = np.arange(N, dtype=np.float64) / SR

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
VIDEO_ROOT = os.path.dirname(SCRIPT_DIR)
PUB_AUDIO = os.path.join(VIDEO_ROOT, "public", "audio")
os.makedirs(PUB_AUDIO, exist_ok=True)


def save_wav(path, stereo):
    stereo = np.clip(stereo, -0.98, 0.98)
    data = (stereo * 32767.0).astype(np.int16)
    with wave.open(path, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(data.tobytes())


def lp(sig, cutoff, order=3):
    sos = butter(order, min(cutoff, SR * 0.45) / (SR * 0.5), btype="low", output="sos")
    return sosfilt(sos, sig, axis=0)


def hp(sig, cutoff, order=2):
    sos = butter(order, max(cutoff, 15.0) / (SR * 0.5), btype="high", output="sos")
    return sosfilt(sos, sig, axis=0)


def bp(sig, low, high, order=2):
    sos = butter(order, [max(20.0, low) / (SR * 0.5), min(high, SR * 0.45) / (SR * 0.5)], btype="band", output="sos")
    return sosfilt(sos, sig, axis=0)


def env_ad(n, attack_s, decay_s):
    e = np.ones(n, dtype=np.float64)
    a = max(1, int(attack_s * SR))
    d = max(1, int(decay_s * SR))
    if a < n:
        e[:a] = np.linspace(0.0, 1.0, a) ** 1.6
    rest = n - a
    if rest > 0:
        t_r = np.arange(rest, dtype=np.float64) / SR
        e[a:] = np.exp(-t_r / max(0.005, decay_s))
    return e


def env_smooth_window(t_start, t_end, fade_in=1.2, fade_out=1.5):
    w = np.zeros(N, dtype=np.float64)
    i0 = max(0, int(t_start * SR))
    i1 = min(N, int(t_end * SR))
    if i1 <= i0:
        return w
    seg = np.ones(i1 - i0, dtype=np.float64)
    fi = min(len(seg), int(fade_in * SR))
    fo = min(len(seg), int(fade_out * SR))
    if fi > 0:
        seg[:fi] = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, fi))
    if fo > 0:
        seg[-fo:] *= 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, fo))
    w[i0:i1] = seg
    return w


def add_stereo(buf, start_s, sig_mono, gain=1.0, pan=0.0):
    i0 = int(start_s * SR)
    if i0 >= N or i0 < 0:
        return
    n = min(len(sig_mono), N - i0)
    l_g = gain * math_cos_pan(pan, "L")
    r_g = gain * math_cos_pan(pan, "R")
    buf[i0:i0 + n, 0] += sig_mono[:n] * l_g
    buf[i0:i0 + n, 1] += sig_mono[:n] * r_g


def math_cos_pan(pan, ch):
    # pan in [-1, 1]
    theta = (pan + 1.0) * np.pi / 4.0
    return np.cos(theta) if ch == "L" else np.sin(theta)


def simple_reverb(stereo, mix=0.28):
    """Lightweight Schroeder-like stereo delay network for architectural space."""
    out = np.copy(stereo)
    delays_ms = [41, 67, 97, 143, 211, 293]
    decays = [0.46, 0.38, 0.32, 0.25, 0.19, 0.13]
    wet = np.zeros_like(stereo)
    for idx, (dm, dc) in enumerate(zip(delays_ms, decays)):
        d = int(SR * dm / 1000.0)
        ch_shift = idx % 2
        wet[d:, ch_shift] += stereo[:-d, 1 - ch_shift] * dc
        wet[d:, 1 - ch_shift] += stereo[:-d, ch_shift] * (dc * 0.72)
    wet = lp(wet, 4200.0, order=2)
    return (1.0 - mix) * out + mix * wet


# --- Instrument primitives ---
def pad_voice(freqs, start_s, end_s, gain=0.14, fade_in=2.0, fade_out=2.4, cutoff=950.0, detune_hz=0.45):
    w = env_smooth_window(start_s, end_s, fade_in, fade_out)
    l_sig = np.zeros(N, dtype=np.float64)
    r_sig = np.zeros(N, dtype=np.float64)
    for idx, f in enumerate(freqs):
        ph = idx * 1.13
        # Warm triangle-ish blend (fundamental + soft 2nd & 3rd)
        s_l = (
            np.sin(2 * np.pi * (f - detune_hz) * T + ph)
            + 0.28 * np.sin(2 * np.pi * 2 * (f - detune_hz) * T + ph)
            + 0.12 * np.sin(2 * np.pi * 3 * (f - detune_hz * 0.5) * T)
        )
        s_r = (
            np.sin(2 * np.pi * (f + detune_hz) * T + ph + 0.5)
            + 0.28 * np.sin(2 * np.pi * 2 * (f + detune_hz) * T + ph + 0.3)
            + 0.12 * np.sin(2 * np.pi * 3 * (f + detune_hz * 0.5) * T + 0.4)
        )
        l_sig += s_l
        r_sig += s_r
    norm = max(1.0, len(freqs))
    stereo = np.stack([l_sig / norm, r_sig / norm], axis=1)
    # Slow breathing filter movement via amplitude shimmer
    breath = 0.86 + 0.14 * np.sin(2 * np.pi * 0.09 * T)
    stereo *= (w * breath * gain)[:, None]
    return lp(stereo, cutoff, order=2)


def sub_impact(dur=2.6, f_start=92.0, f_end=34.0, click_gain=0.14):
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    f = f_end + (f_start - f_end) * np.exp(-t / 0.14)
    phase = 2 * np.pi * np.cumsum(f) / SR
    body = np.sin(phase) * np.exp(-t / 0.78)
    harm = 0.22 * np.sin(2 * phase) * np.exp(-t / 0.25)
    rng = np.random.default_rng(7)
    noise = bp(rng.standard_normal(n), 180, 1400) * np.exp(-t / 0.08) * click_gain
    return (body + harm + noise) * np.minimum(1.0, t / 0.006)


def glass_chime(freq, dur=1.4, bright=0.35):
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    s = (
        np.sin(2 * np.pi * freq * t) * np.exp(-t / (dur * 0.45))
        + bright * np.sin(2 * np.pi * freq * 2.0 * t) * np.exp(-t / (dur * 0.22))
        + bright * 0.35 * np.sin(2 * np.pi * freq * 3.003 * t) * np.exp(-t / (dur * 0.14))
    )
    return s * np.minimum(1.0, t / 0.004)


def ui_tick(freq=1760.0, dur=0.055):
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    s = np.sin(2 * np.pi * freq * t) * np.exp(-t / 0.012)
    return s * np.minimum(1.0, t / 0.0015)


def soft_whoosh(dur=0.85, low=220, high=2200, seed=42):
    rng = np.random.default_rng(seed)
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    raw = rng.standard_normal(n)
    w = np.sin(np.pi * (t / dur)) ** 2.2
    return bp(raw, low, high, order=2) * w


def riser_sweep(dur=3.2, f0=110.0, f1=660.0, seed=99):
    rng = np.random.default_rng(seed)
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    p = (t / dur) ** 2.1
    f = f0 * ((f1 / f0) ** (t / dur))
    ph = 2 * np.pi * np.cumsum(f) / SR
    tone = 0.45 * np.sin(ph) + 0.2 * np.sin(1.5 * ph)
    air = bp(rng.standard_normal(n), 350, 3200, order=2) * 0.32
    return (tone + air) * p * (1.0 - np.exp(-(dur - t) / 0.08))


def build_music():
    music = np.zeros((N, 2), dtype=np.float64)

    # D minor / Dorian harmonic architecture (Hz)
    D1, D2, F2, A2, C3, D3, E3, F3, G3, A3, C4, D4, E4, F4, A4 = (
        36.71, 73.42, 87.31, 110.00, 130.81, 146.83, 164.81,
        174.61, 196.00, 220.00, 261.63, 293.66, 329.63, 349.23, 440.00
    )

    # Deep obsidian sub-drone foundation across the film (drops out briefly at 82.8s before final reveal)
    drone_env = (
        env_smooth_window(0.0, 82.8, fade_in=2.2, fade_out=0.6)
        + 1.05 * env_smooth_window(83.35, 90.0, fade_in=0.25, fade_out=3.2)
    )
    sub = 0.19 * np.sin(2 * np.pi * D1 * T) + 0.11 * np.sin(2 * np.pi * D2 * T)
    music[:, 0] += sub * drone_env
    music[:, 1] += sub * drone_env

    # Scene 1 (0-8s): Dark atmospheric arrival pad
    music += pad_voice([D2, A2, E3], 0.0, 8.8, gain=0.14, fade_in=2.2, fade_out=1.6, cutoff=680.0)

    # Scene 2 (8-20s): Trading — Dm9 understated institutional atmosphere
    music += pad_voice([D2, A2, F3, C4], 7.6, 20.8, gain=0.15, fade_in=1.6, fade_out=1.6, cutoff=860.0)

    # Scene 3 (20-32s): Launchpad — Bbmaj7-ish suspended lift -> Fmaj7 feel
    music += pad_voice([A2, E3, C4, D4], 19.6, 26.2, gain=0.16, fade_in=1.4, fade_out=1.4, cutoff=1050.0)
    music += pad_voice([G3 * 0.5, D3, A3, F4], 25.5, 32.8, gain=0.17, fade_in=1.4, fade_out=1.6, cutoff=1180.0)

    # Scene 4 (32-48s): Arena — heightened competitive harmonic tension (Dm -> C -> Bb -> A)
    music += pad_voice([D2, A2, F3, A3, E4], 31.6, 40.2, gain=0.20, fade_in=1.2, fade_out=1.4, cutoff=1320.0)
    music += pad_voice([A2, E3, G3, C4, E4], 39.6, 48.6, gain=0.21, fade_in=1.2, fade_out=1.6, cutoff=1420.0)

    # Scene 5 (48-60s): Trader Identity — wide luminous Dorian fifths
    music += pad_voice([F2, C3, G3, A3, D4], 47.6, 54.4, gain=0.19, fade_in=1.4, fade_out=1.6, cutoff=1380.0)
    music += pad_voice([G3 * 0.5, D3, A3, D4, F4], 53.6, 60.8, gain=0.20, fade_in=1.4, fade_out=1.6, cutoff=1460.0)

    # Scene 6 (60-72s): Rewards & Referrals — confident warm resolution chords
    music += pad_voice([D2, A2, E3, F3, C4], 59.6, 66.4, gain=0.18, fade_in=1.4, fade_out=1.4, cutoff=1240.0)
    music += pad_voice([A2, E3, A3, C4, E4], 65.6, 72.8, gain=0.19, fade_in=1.4, fade_out=1.4, cutoff=1340.0)

    # Scene 7 (72-83s): One Connected Ecosystem — panoramic architectural swell
    music += pad_voice([D2, A2, D3, F3, A3, E4], 71.6, 82.9, gain=0.24, fade_in=1.6, fade_out=0.65, cutoff=1750.0)

    # Scene 8 (83-90s): Final Resolve — pure D5/Dadd9 sovereign chord fading cleanly
    music += pad_voice([D2, A2, D3, A3, E4, A4 * 0.5], 83.4, 90.0, gain=0.21, fade_in=0.25, fade_out=3.6, cutoff=1350.0)

    # Subtle pulsing architectural bass & restrained glass arpeggio (108 BPM -> 0.5556s per beat)
    beat = 60.0 / 108.0
    t_b = 8.0
    step = 0
    arp_notes = [D4, A3, F3, A3, E4, A3, D4, C4]
    while t_b < 82.4:
        in_arena = 32.0 <= t_b < 48.0
        in_finale = 72.0 <= t_b < 82.4
        in_trading = 8.0 <= t_b < 32.0
        in_mid = 48.0 <= t_b < 72.0

        # Muted low pulse on beats
        pulse_amp = 0.21 if (in_arena or in_finale) else (0.14 if in_mid else 0.11)
        pn = int(0.32 * SR)
        pt = np.arange(pn, dtype=np.float64) / SR
        p_sig = np.sin(2 * np.pi * (D2 if step % 8 < 6 else A2 * 0.5) * pt) * np.exp(-pt / 0.13)
        p_sig *= np.minimum(1.0, pt / 0.008)
        add_stereo(music, t_b, p_sig, gain=pulse_amp, pan=0.0)

        # Restrained muted kick thump inside Arena & Connected Ecosystem
        if (in_arena or in_finale) and step % 2 == 0:
            kn = int(0.24 * SR)
            kt = np.arange(kn, dtype=np.float64) / SR
            kf = 42.0 + 78.0 * np.exp(-kt / 0.045)
            kph = 2 * np.pi * np.cumsum(kf) / SR
            k_sig = np.sin(kph) * np.exp(-kt / 0.095) * np.minimum(1.0, kt / 0.004)
            add_stereo(music, t_b, k_sig, gain=0.22 if in_finale else 0.18, pan=0.0)

        # Delicate glass pulse on 8th offsets
        if (in_trading or in_arena or in_mid or in_finale):
            note = arp_notes[step % len(arp_notes)]
            pan = -0.35 if step % 2 == 0 else 0.35
            arp_amp = 0.045 if in_trading else (0.062 if (in_arena or in_finale) else 0.05)
            add_stereo(music, t_b + beat * 0.5, glass_chime(note, dur=0.55, bright=0.18), gain=arp_amp, pan=pan)

        t_b += beat
        step += 1

    return simple_reverb(music, mix=0.32)


def build_sfx():
    sfx = np.zeros((N, 2), dtype=np.float64)
    rng = np.random.default_rng(2026)

    # Scene 1 (0-8s): Particle shimmer converging + riser + Arrival sub-impact
    for k in range(18):
        ts = 0.6 + k * 0.22 + rng.uniform(-0.04, 0.04)
        freq = 880.0 + k * 42.0
        add_stereo(sfx, ts, glass_chime(freq, dur=0.55, bright=0.45), gain=0.022 + k * 0.002, pan=rng.uniform(-0.7, 0.7))
    add_stereo(sfx, 1.8, riser_sweep(dur=3.1, f0=120, f1=540), gain=0.14, pan=0.0)
    add_stereo(sfx, 4.95, sub_impact(dur=2.9, f_start=96, f_end=33, click_gain=0.18), gain=0.46, pan=0.0)
    add_stereo(sfx, 4.98, glass_chime(293.66, dur=2.2, bright=0.25), gain=0.14, pan=-0.2)
    add_stereo(sfx, 5.02, glass_chime(440.00, dur=2.0, bright=0.22), gain=0.12, pan=0.2)

    # Scene transitions (clean architectural whooshes + soft sub thuds)
    transitions = [8.0, 20.0, 32.0, 48.0, 60.0, 72.0]
    for i, tt in enumerate(transitions):
        add_stereo(sfx, tt - 0.42, soft_whoosh(dur=0.78, low=220, high=2400, seed=10 + i), gain=0.13, pan=-0.12 if i % 2 == 0 else 0.12)
        add_stereo(sfx, tt, sub_impact(dur=1.4, f_start=76, f_end=36, click_gain=0.09), gain=0.26, pan=0.0)

    # Scene 2 (8-20s): Subtle UI ticks for chart & order execution
    for i in range(9):
        add_stereo(sfx, 9.2 + i * 0.72, ui_tick(1420 + (i % 4) * 140), gain=0.055, pan=-0.25 + (i % 3) * 0.25)
    add_stereo(sfx, 16.4, glass_chime(587.33, dur=0.9, bright=0.28), gain=0.09, pan=0.15)  # Buy confirm

    # Scene 3 (20-32s): Launchpad bonding curve sweep + graduation lock chime
    add_stereo(sfx, 25.0, riser_sweep(dur=3.8, f0=180, f1=690, seed=31), gain=0.11, pan=0.0)
    add_stereo(sfx, 28.85, glass_chime(587.33, dur=1.6, bright=0.35), gain=0.14, pan=-0.15)
    add_stereo(sfx, 28.92, glass_chime(880.00, dur=1.6, bright=0.28), gain=0.12, pan=0.15)

    # Scene 4 (32-48s): Arena missions completing + leaderboard rank snaps
    for mt in [35.2, 38.4, 41.8, 44.5]:
        add_stereo(sfx, mt, glass_chime(523.25, dur=0.75, bright=0.3), gain=0.08, pan=-0.2)
        add_stereo(sfx, mt + 0.08, glass_chime(659.25, dur=0.95, bright=0.35), gain=0.10, pan=0.2)
    for rt in [42.6, 43.3, 44.1, 45.2, 46.1]:
        add_stereo(sfx, rt, ui_tick(1980), gain=0.075, pan=0.18)

    # Scene 5 (48-60s): XP ticks, Level-Up triad, Badge unlock
    for i in range(6):
        add_stereo(sfx, 50.0 + i * 0.55, ui_tick(1180 + i * 160), gain=0.048, pan=-0.15 + i * 0.06)
    add_stereo(sfx, 54.4, glass_chime(440.00, dur=1.4, bright=0.3), gain=0.11, pan=-0.25)
    add_stereo(sfx, 54.52, glass_chime(587.33, dur=1.5, bright=0.32), gain=0.11, pan=0.0)
    add_stereo(sfx, 54.64, glass_chime(880.00, dur=1.8, bright=0.35), gain=0.13, pan=0.25)

    # Scene 6 (60-72s): USDC rewards & referral confirmations
    for rwt in [62.2, 64.8, 67.4, 69.6]:
        add_stereo(sfx, rwt, glass_chime(659.25, dur=1.0, bright=0.26), gain=0.09, pan=-0.12)
        add_stereo(sfx, rwt + 0.06, glass_chime(987.77, dur=1.1, bright=0.22), gain=0.07, pan=0.18)

    # Scene 7 (72-83s): Ecosystem links locking in + pre-finale riser
    for i in range(7):
        add_stereo(sfx, 73.2 + i * 0.78, ui_tick(1320 + i * 110), gain=0.055, pan=-0.45 + i * 0.15)
    add_stereo(sfx, 79.4, riser_sweep(dur=3.35, f0=140, f1=720, seed=77), gain=0.15, pan=0.0)

    # Scene 8 (83-90s): Silence breath at 83.0 -> massive restrained sovereign final resolve
    add_stereo(sfx, 83.40, sub_impact(dur=4.4, f_start=92, f_end=31, click_gain=0.16), gain=0.54, pan=0.0)
    add_stereo(sfx, 83.42, glass_chime(293.66, dur=3.8, bright=0.22), gain=0.15, pan=-0.28)
    add_stereo(sfx, 83.46, glass_chime(440.00, dur=3.6, bright=0.20), gain=0.13, pan=0.28)
    add_stereo(sfx, 83.52, glass_chime(587.33, dur=3.4, bright=0.18), gain=0.10, pan=0.0)

    return simple_reverb(sfx, mix=0.24)


def master(stereo):
    # Subtle soft-knee limiter + clean peak normalization to -1.2 dBFS
    x = hp(stereo, 24.0, order=2)
    peak = np.max(np.abs(x))
    if peak > 0:
        x = x / peak * 0.88
    # Gentle saturation safety
    x = np.tanh(x * 1.08) / np.tanh(1.08)
    # Final 0.8s tail fade
    tail = int(0.8 * SR)
    x[-tail:] *= np.linspace(1.0, 0.0, tail)[:, None]
    return x


def main():
    print("Generating HAFNIR ambient score...")
    music = build_music()
    print("Generating HAFNIR frame-synced SFX...")
    sfx = build_sfx()
    mix = master(music * 0.86 + sfx * 0.92)

    music_path = os.path.join(SCRIPT_DIR, "music_stem.wav")
    sfx_path = os.path.join(SCRIPT_DIR, "sfx_stem.wav")
    mix_path = os.path.join(PUB_AUDIO, "hafnir_mix.wav")

    save_wav(music_path, master(music))
    save_wav(sfx_path, master(sfx))
    save_wav(mix_path, mix)
    print(f"Saved: {music_path}")
    print(f"Saved: {sfx_path}")
    print(f"Saved: {mix_path}")


if __name__ == "__main__":
    main()
