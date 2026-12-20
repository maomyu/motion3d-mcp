#!/usr/bin/env python3
"""
Motion3D Render API · Stage 1A
Procedural Royalty-Free Broadcast SFX Library + Voice Mastering + Sidechain Bed Ducking + 2-Pass -14 LUFS Loudnorm.
"""

import argparse
import json
import math
import os
import re
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, filtfilt, sosfilt

SR = 48000


def run_cmd(cmd: list[str], capture_stderr: bool = False) -> tuple[str, str]:
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"Command failed ({proc.returncode}): {' '.join(cmd)}\n{proc.stderr}")
    return proc.stdout, proc.stderr


def save_wav(path: Path, stereo: np.ndarray, sr: int = SR):
    stereo = np.clip(stereo, -0.99, 0.99)
    pcm = (stereo * 32767.0).astype(np.int16)
    wavfile.write(str(path), sr, pcm)


def load_wav(path: Path) -> tuple[int, np.ndarray]:
    sr, data = wavfile.read(str(path))
    if data.dtype == np.int16:
        arr = data.astype(np.float32) / 32768.0
    elif data.dtype == np.int32:
        arr = data.astype(np.float32) / 2147483648.0
    else:
        arr = data.astype(np.float32)
    if arr.ndim == 1:
        arr = np.stack([arr, arr], axis=1)
    return sr, arr


def pink_noise(n: int, rng: np.random.Generator) -> np.ndarray:
    white = rng.standard_normal(n)
    # Voss-McCartney / spectral 1/f shaping
    fft = np.fft.rfft(white)
    freqs = np.fft.rfftfreq(n, d=1.0 / SR)
    scale = 1.0 / np.maximum(freqs, 20.0) ** 0.55
    scale[0] = 0.0
    pink = np.fft.irfft(fft * scale, n=n)
    pink /= np.max(np.abs(pink)) + 1e-8
    return pink.astype(np.float32)


def generate_sfx_library(sfx_dir: Path, force: bool = False) -> dict[str, Path]:
    sfx_dir.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(20260417)
    files: dict[str, Path] = {}

    # 1. whip_whoosh.wav (0.34s): silky directional air whip
    p = sfx_dir / "whip_whoosh.wav"
    files["whip_whoosh"] = p
    if force or not p.exists():
        dur = 0.34
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        noise = pink_noise(n, rng)
        # Dynamic dual-band filtered whoosh
        sos_low = butter(4, [180, 950], btype="bandpass", fs=SR, output="sos")
        sos_hi = butter(4, [900, 3400], btype="bandpass", fs=SR, output="sos")
        low_b = sosfilt(sos_low, noise)
        hi_b = sosfilt(sos_hi, noise)
        env = np.sin(np.pi * np.clip(t / dur, 0, 1)) ** 1.6
        hi_env = np.exp(-((t - 0.145) / 0.065) ** 2)
        sub_freq = 160.0 * np.exp(-3.5 * t) + 55.0
        sub = np.sin(2 * np.pi * np.cumsum(sub_freq) / SR) * np.exp(-((t - 0.14) / 0.09) ** 2) * 0.35
        mono = (low_b * env * 0.85 + hi_b * hi_env * 0.55 + sub)
        mono /= np.max(np.abs(mono)) + 1e-8
        # Pan sweep L -> R
        pan = np.linspace(-0.55, 0.55, n)
        l_ch = mono * np.cos((pan + 1) * np.pi / 4)
        r_ch = mono * np.sin((pan + 1) * np.pi / 4)
        save_wav(p, np.stack([l_ch, r_ch], axis=1) * 0.88)

    # 2. sub_slam.wav (0.48s): cinematic tight low-end impact
    p = sfx_dir / "sub_slam.wav"
    files["sub_slam"] = p
    if force or not p.exists():
        dur = 0.48
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        freq = 38.0 + 95.0 * np.exp(-t / 0.042)
        body = np.sin(2 * np.pi * np.cumsum(freq) / SR) * np.exp(-t / 0.16)
        # Soft attack ramp to prevent click
        atk = np.clip(t / 0.004, 0.0, 1.0)
        punch = np.tanh(body * 1.45) * atk
        noise = pink_noise(n, rng)
        sos_thump = butter(3, [80, 620], btype="bandpass", fs=SR, output="sos")
        thump = sosfilt(sos_thump, noise) * np.exp(-t / 0.045) * 0.35
        mono = punch * 0.85 + thump
        mono /= np.max(np.abs(mono)) + 1e-8
        save_wav(p, np.stack([mono, mono], axis=1) * 0.90)

    # 3. ui_pop.wav (0.14s): clean Apple-like organic tactile pop
    p = sfx_dir / "ui_pop.wav"
    files["ui_pop"] = p
    if force or not p.exists():
        dur = 0.14
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        f = 420.0 + 520.0 * np.exp(-((t - 0.014) / 0.016) ** 2) - 140.0 * (t / dur)
        tone = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.026) * np.clip(t / 0.0025, 0, 1)
        harm = np.sin(2 * np.pi * np.cumsum(f * 2.0) / SR) * np.exp(-t / 0.012) * 0.22
        mono = tone + harm
        mono /= np.max(np.abs(mono)) + 1e-8
        save_wav(p, np.stack([mono, mono], axis=1) * 0.80)

    # 4. glass_chime.wav (0.78s): refined dark-glass harmonic shimmer
    p = sfx_dir / "glass_chime.wav"
    files["glass_chime"] = p
    if force or not p.exists():
        dur = 0.78
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        atk = np.clip(t / 0.008, 0, 1)
        # Warm Cmaj9 glassy partials (muted high end so it's luxury, not harsh)
        l_sig = np.zeros(n, dtype=np.float64)
        r_sig = np.zeros(n, dtype=np.float64)
        partials = [
            (523.25, 0.50, 0.28, -0.15),
            (659.25, 0.35, 0.24, 0.18),
            (783.99, 0.28, 0.22, -0.25),
            (987.77, 0.22, 0.19, 0.28),
            (1174.66, 0.14, 0.16, 0.0),
        ]
        for freq, amp, decay, pan in partials:
            w_l = np.sin(2 * np.pi * (freq - 0.4) * t) * np.exp(-t / decay) * atk * amp
            w_r = np.sin(2 * np.pi * (freq + 0.4) * t) * np.exp(-t / decay) * atk * amp
            l_sig += w_l * (0.5 - 0.4 * pan)
            r_sig += w_r * (0.5 + 0.4 * pan)
        st = np.stack([l_sig, r_sig], axis=1)
        st /= np.max(np.abs(st)) + 1e-8
        save_wav(p, st.astype(np.float32) * 0.75)

    # 5. tick_click.wav (0.06s): crisp precision watch/dial tick
    p = sfx_dir / "tick_click.wav"
    files["tick_click"] = p
    if force or not p.exists():
        dur = 0.06
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        imp = pink_noise(n, rng)
        sos = butter(4, [1500, 4800], btype="bandpass", fs=SR, output="sos")
        click = sosfilt(sos, imp) * np.exp(-t / 0.006)
        wood = np.sin(2 * np.pi * 1650.0 * t) * np.exp(-t / 0.008) * 0.45
        mono = click + wood
        mono /= np.max(np.abs(mono)) + 1e-8
        save_wav(p, np.stack([mono, mono], axis=1) * 0.78)

    # 6. riser_swoosh.wav (0.65s): airy tension build into cutaway
    p = sfx_dir / "riser_swoosh.wav"
    files["riser_swoosh"] = p
    if force or not p.exists():
        dur = 0.65
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        prog = t / dur
        noise = pink_noise(n, rng)
        sos_a = butter(4, [240, 1200], btype="bandpass", fs=SR, output="sos")
        sos_b = butter(4, [1100, 3800], btype="bandpass", fs=SR, output="sos")
        n_a = sosfilt(sos_a, noise)
        n_b = sosfilt(sos_b, noise)
        env = (prog ** 2.1) * np.clip((1.0 - prog) / 0.08, 0.0, 1.0)
        freq = 160.0 + 380.0 * (prog ** 2.0)
        tonal = np.sin(2 * np.pi * np.cumsum(freq) / SR) * 0.25
        mono = (n_a * (1.0 - prog * 0.4) + n_b * prog + tonal) * env
        mono /= np.max(np.abs(mono)) + 1e-8
        save_wav(p, np.stack([mono, mono], axis=1) * 0.78)

    # 7. subtle_bed.wav (32.0s): ultra-clean understated modern tech/podcast underscore
    p = sfx_dir / "subtle_bed.wav"
    files["subtle_bed"] = p
    if force or not p.exists():
        dur = 32.0
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        # 4-bar minor-9 warm ambient progression (Dm9 -> Bbmaj7 -> Gm9 -> Asus4), 8s each
        chords = [
            [73.42, 146.83, 220.00, 261.63, 329.63],  # Dm9
            [58.27, 116.54, 174.61, 220.00, 293.66],  # Bbmaj7
            [49.00, 146.83, 196.00, 233.08, 293.66],  # Gm9
            [55.00, 110.00, 164.81, 220.00, 293.66],  # Asus4
        ]
        l_bed = np.zeros(n, dtype=np.float64)
        r_bed = np.zeros(n, dtype=np.float64)
        bar_sec = 8.0
        for b_idx, freqs in enumerate(chords):
            bs = int(b_idx * bar_sec * SR)
            be = int((b_idx + 1) * bar_sec * SR)
            lt = np.linspace(0, bar_sec, be - bs, endpoint=False)
            # Smooth crossfade envelope per bar
            fade = np.minimum(np.clip(lt / 0.8, 0, 1), np.clip((bar_sec - lt) / 0.8, 0, 1))
            for k, f in enumerate(freqs):
                w = 0.35 if k == 0 else (0.22 / (k ** 0.5))
                # Gentle stereo detune + slow breathing LFO
                lfo = 0.82 + 0.18 * np.sin(2 * np.pi * (0.25 + 0.05 * k) * lt)
                l_bed[bs:be] += np.sin(2 * np.pi * (f * 0.9992) * lt) * w * fade * lfo
                r_bed[bs:be] += np.sin(2 * np.pi * (f * 1.0008) * lt) * w * fade * lfo

        # Subtle muted pulse at 112 BPM (filtered deep heartbeat pulse, zero harshness)
        beat_sec = 60.0 / 112.0
        beat_phase = (t % beat_sec) / beat_sec
        pulse_env = np.exp(-beat_phase / 0.18) * (0.35 + 0.65 * (np.floor(t / beat_sec) % 2 == 0))
        pulse = np.sin(2 * np.pi * 64.0 * t) * pulse_env * 0.20
        l_bed += pulse
        r_bed += pulse

        # Warm lowpass at 780Hz so bed sits gracefully behind dialogue
        sos_lp = butter(4, 780, btype="lowpass", fs=SR, output="sos")
        l_bed = sosfilt(sos_lp, l_bed)
        r_bed = sosfilt(sos_lp, r_bed)
        st = np.stack([l_bed, r_bed], axis=1)
        st /= np.max(np.abs(st)) + 1e-8
        save_wav(p, st.astype(np.float32) * 0.65)

    # =========================================================================
    # Stage 1B Documentary / Collage SFX (Vox Collage)
    # =========================================================================

    # 8. paper_tear.wav (0.28s): crisp archival paper rip
    p = sfx_dir / "paper_tear.wav"
    files["paper_tear"] = p
    if force or not p.exists():
        dur = 0.28
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        nz = pink_noise(n, rng)
        sos = butter(4, [1400, 6800], btype="bandpass", fs=SR, output="sos")
        crisp = sosfilt(sos, nz)
        # Rapid irregular micro-fiber tear flutter
        flutter = 0.55 + 0.45 * np.sin(2 * np.pi * 42.0 * t + 1.8 * np.sin(2 * np.pi * 11 * t))
        env = np.clip(t / 0.015, 0, 1) * np.exp(-t / 0.11)
        mono = crisp * flutter * env
        mono /= np.max(np.abs(mono)) + 1e-8
        save_wav(p, np.stack([mono * 0.95, np.roll(mono, 32) * 0.92], axis=1) * 0.80)

    # 9. page_flip.wav (0.18s): quick vintage calendar / magazine page flick
    p = sfx_dir / "page_flip.wav"
    files["page_flip"] = p
    if force or not p.exists():
        dur = 0.18
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        nz = pink_noise(n, rng)
        sos = butter(4, [850, 4200], btype="bandpass", fs=SR, output="sos")
        sw = sosfilt(sos, nz) * np.sin(np.pi * t / dur) ** 1.4
        snap = np.sin(2 * np.pi * 480 * t) * np.exp(-((t - 0.07) / 0.014) ** 2) * 0.25
        mono = sw + snap
        mono /= np.max(np.abs(mono)) + 1e-8
        save_wav(p, np.stack([mono, mono], axis=1) * 0.78)

    # 10. camera_shutter.wav (0.24s): 1930s press camera mechanical shutter + flashbulb pop
    p = sfx_dir / "camera_shutter.wav"
    files["camera_shutter"] = p
    if force or not p.exists():
        dur = 0.24
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        nz = pink_noise(n, rng)
        sos_c = butter(4, [1800, 7500], btype="bandpass", fs=SR, output="sos")
        c = sosfilt(sos_c, nz)
        click1 = c * np.exp(-((t - 0.015) / 0.006) ** 2)
        click2 = c * np.exp(-((t - 0.068) / 0.008) ** 2) * 0.75
        bulb = np.sin(2 * np.pi * 3200 * t) * np.exp(-t / 0.05) * 0.20
        mono = click1 + click2 + bulb
        mono /= np.max(np.abs(mono)) + 1e-8
        save_wav(p, np.stack([mono, mono], axis=1) * 0.86)

    # 11. stamp_thud.wav (0.30s): heavy ink rubber stamp thud onto desk paper
    p = sfx_dir / "stamp_thud.wav"
    files["stamp_thud"] = p
    if force or not p.exists():
        dur = 0.30
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        f = 58.0 + 140.0 * np.exp(-t / 0.018)
        thud = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.055)
        nz = pink_noise(n, rng)
        sos_s = butter(3, [400, 2600], btype="bandpass", fs=SR, output="sos")
        slap = sosfilt(sos_s, nz) * np.exp(-t / 0.016) * 0.65
        mono = np.tanh((thud * 0.9 + slap) * 1.4)
        mono /= np.max(np.abs(mono)) + 1e-8
        save_wav(p, np.stack([mono, mono], axis=1) * 0.90)

    # 12. train_chug.wav (0.90s): rhythmic vintage steam freight locomotive chug + soft distant horn
    p = sfx_dir / "train_chug.wav"
    files["train_chug"] = p
    if force or not p.exists():
        dur = 0.90
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        nz = pink_noise(n, rng)
        sos = butter(4, [320, 2200], btype="bandpass", fs=SR, output="sos")
        steam = sosfilt(sos, nz)
        chug_env = (0.5 + 0.5 * np.sin(2 * np.pi * 6.5 * t)) ** 2.4
        horn_env = np.exp(-((t - 0.38) / 0.24) ** 2) * 0.32
        horn = (np.sin(2 * np.pi * 311.13 * t) + 0.7 * np.sin(2 * np.pi * 392.0 * t) + 0.5 * np.sin(2 * np.pi * 466.16 * t)) * horn_env
        fade = np.minimum(np.clip(t / 0.08, 0, 1), np.clip((dur - t) / 0.14, 0, 1))
        mono = (steam * chug_env * 0.7 + horn) * fade
        mono /= np.max(np.abs(mono)) + 1e-8
        save_wav(p, np.stack([mono, mono], axis=1) * 0.72)

    # 13. typewriter_tick.wav (0.08s): crisp vintage typewriter key strike
    p = sfx_dir / "typewriter_tick.wav"
    files["typewriter_tick"] = p
    if force or not p.exists():
        dur = 0.08
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        nz = pink_noise(n, rng)
        sos = butter(4, [2000, 7200], btype="bandpass", fs=SR, output="sos")
        hit = sosfilt(sos, nz) * np.exp(-t / 0.007)
        metal = np.sin(2 * np.pi * 2450 * t) * np.exp(-t / 0.010) * 0.40
        mono = hit + metal
        mono /= np.max(np.abs(mono)) + 1e-8
        save_wav(p, np.stack([mono, mono], axis=1) * 0.78)

    # =========================================================================
    # Stage 1B Variety Show SFX (Variety Collage)
    # =========================================================================

    # 14. boing.wav (0.28s): playful Q-elastic spring pop-boing
    p = sfx_dir / "boing.wav"
    files["boing"] = p
    if force or not p.exists():
        dur = 0.28
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        freq = 260.0 + 340.0 * (1.0 - np.exp(-t / 0.045)) + 68.0 * np.sin(2 * np.pi * 19.0 * t) * np.exp(-t / 0.11)
        sig = np.sin(2 * np.pi * np.cumsum(freq) / SR) * np.clip(t / 0.004, 0, 1) * np.exp(-t / 0.095)
        sig += 0.25 * np.sin(2 * np.pi * np.cumsum(freq * 2.0) / SR) * np.exp(-t / 0.04)
        sig /= np.max(np.abs(sig)) + 1e-8
        save_wav(p, np.stack([sig, sig], axis=1) * 0.80)

    # 15. ding_sparkle.wav (0.45s): bright cheerful variety sparkle bell
    p = sfx_dir / "ding_sparkle.wav"
    files["ding_sparkle"] = p
    if force or not p.exists():
        dur = 0.45
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        atk = np.clip(t / 0.003, 0, 1)
        bell = (
            0.55 * np.sin(2 * np.pi * 1046.5 * t) * np.exp(-t / 0.16)
            + 0.35 * np.sin(2 * np.pi * 1567.98 * t) * np.exp(-t / 0.12)
            + 0.25 * np.sin(2 * np.pi * 2093.0 * t) * np.exp(-t / 0.09)
        ) * atk
        bell /= np.max(np.abs(bell)) + 1e-8
        save_wav(p, np.stack([bell, bell], axis=1) * 0.78)

    # 16. comic_pop.wav (0.16s): punchy manga/variety sticker pop
    p = sfx_dir / "comic_pop.wav"
    files["comic_pop"] = p
    if force or not p.exists():
        dur = 0.16
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        freq = 220.0 + 720.0 * np.exp(-((t - 0.010) / 0.012) ** 2)
        pop = np.sin(2 * np.pi * np.cumsum(freq) / SR) * np.exp(-t / 0.022) * np.clip(t / 0.002, 0, 1)
        nz = pink_noise(n, rng)
        sos = butter(3, [1200, 4600], btype="bandpass", fs=SR, output="sos")
        snap = sosfilt(sos, nz) * np.exp(-t / 0.010) * 0.35
        mono = pop + snap
        mono /= np.max(np.abs(mono)) + 1e-8
        save_wav(p, np.stack([mono, mono], axis=1) * 0.84)

    # 17. tape_rip.wav (0.22s): washi tape crisp peel/stick sound
    p = sfx_dir / "tape_rip.wav"
    files["tape_rip"] = p
    if force or not p.exists():
        dur = 0.22
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        nz = pink_noise(n, rng)
        sos = butter(4, [2400, 8200], btype="bandpass", fs=SR, output="sos")
        rip = sosfilt(sos, nz) * np.clip(t / 0.012, 0, 1) * np.exp(-t / 0.075)
        rip *= (0.7 + 0.3 * np.sin(2 * np.pi * 55 * t))
        rip /= np.max(np.abs(rip)) + 1e-8
        save_wav(p, np.stack([rip, np.roll(rip, 24)], axis=1) * 0.78)

    # 18. drum_hit.wav (0.26s): crisp variety punch snare/tom accent
    p = sfx_dir / "drum_hit.wav"
    files["drum_hit"] = p
    if force or not p.exists():
        dur = 0.26
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        f = 95.0 + 180.0 * np.exp(-t / 0.015)
        body = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.075)
        nz = pink_noise(n, rng)
        sos = butter(3, [1100, 5800], btype="bandpass", fs=SR, output="sos")
        snare = sosfilt(sos, nz) * np.exp(-t / 0.055) * 0.55
        mono = np.tanh((body * 0.85 + snare) * 1.3)
        mono /= np.max(np.abs(mono)) + 1e-8
        save_wav(p, np.stack([mono, mono], axis=1) * 0.86)

    # 19. doc_bed.wav (44.0s): warm minimalist Vox documentary pizzicato-marimba & soft Rhodes underscore
    p = sfx_dir / "doc_bed.wav"
    files["doc_bed"] = p
    if force or not p.exists():
        dur = 44.0
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        # Warm Cmaj7 -> Am7 -> Fmaj7 -> G6 documentary progression (4s per chord)
        chords = [
            [130.81, 196.00, 246.94, 329.63],
            [110.00, 164.81, 220.00, 261.63],
            [87.31,  174.61, 220.00, 261.63],
            [98.00,  196.00, 246.94, 329.63],
        ]
        l_bed = np.zeros(n, dtype=np.float64)
        r_bed = np.zeros(n, dtype=np.float64)
        bar_sec = 4.0
        n_bars = int(dur / bar_sec)
        for b in range(n_bars):
            freqs = chords[b % len(chords)]
            bs = int(b * bar_sec * SR)
            be = min(n, int((b + 1) * bar_sec * SR))
            lt = np.linspace(0, (be - bs) / SR, be - bs, endpoint=False)
            fade = np.minimum(np.clip(lt / 0.35, 0, 1), np.clip((bar_sec - lt) / 0.35, 0, 1))
            for k, f in enumerate(freqs):
                w = 0.30 if k == 0 else 0.16
                l_bed[bs:be] += np.sin(2 * np.pi * f * 0.9995 * lt) * w * fade
                r_bed[bs:be] += np.sin(2 * np.pi * f * 1.0005 * lt) * w * fade
            # Gentle documentary pizzicato / marimba arpeggio (eighth notes @ 100 BPM = 0.30s)
            step = 0.30
            for st_i in range(int(bar_sec / step)):
                s_off = int(st_i * step * SR)
                if bs + s_off >= be:
                    break
                pl_len = min(int(0.28 * SR), be - (bs + s_off))
                pt = np.linspace(0, pl_len / SR, pl_len, endpoint=False)
                note = freqs[(st_i + b) % len(freqs)] * (2.0 if st_i % 2 == 1 else 1.0)
                pluck = np.sin(2 * np.pi * note * pt) * np.exp(-pt / 0.085) * np.clip(pt / 0.004, 0, 1) * 0.22
                pan = -0.25 if st_i % 2 == 0 else 0.25
                l_bed[bs + s_off:bs + s_off + pl_len] += pluck * (0.5 - pan * 0.5)
                r_bed[bs + s_off:bs + s_off + pl_len] += pluck * (0.5 + pan * 0.5)

        sos_lp = butter(4, 1450, btype="lowpass", fs=SR, output="sos")
        l_bed = sosfilt(sos_lp, l_bed)
        r_bed = sosfilt(sos_lp, r_bed)
        st = np.stack([l_bed, r_bed], axis=1)
        st /= np.max(np.abs(st)) + 1e-8
        save_wav(p, st.astype(np.float32) * 0.65)

    # 20. variety_bed.wav (20.0s): upbeat playful variety marimba/funk bass groove @ 122 BPM
    p = sfx_dir / "variety_bed.wav"
    files["variety_bed"] = p
    if force or not p.exists():
        dur = 20.0
        n = int(SR * dur)
        t = np.linspace(0, dur, n, endpoint=False)
        l_bed = np.zeros(n, dtype=np.float64)
        r_bed = np.zeros(n, dtype=np.float64)
        beat = 60.0 / 122.0
        bass_notes = [130.81, 130.81, 146.83, 164.81, 174.61, 174.61, 196.00, 146.83]
        arp_notes = [523.25, 659.25, 783.99, 659.25, 587.33, 698.46, 880.00, 783.99]
        total_eighths = int(dur / (beat * 0.5))
        for ei in range(total_eighths):
            s_idx = int(ei * beat * 0.5 * SR)
            elen = min(int(beat * 0.48 * SR), n - s_idx)
            if elen <= 0:
                break
            et = np.linspace(0, elen / SR, elen, endpoint=False)
            # Bouncy plucked bass on downbeats & syncopated offbeats
            if ei % 2 == 0 or ei % 8 == 5:
                bf = bass_notes[(ei // 2) % len(bass_notes)]
                b_sig = np.sin(2 * np.pi * bf * et) * np.exp(-et / 0.14) * np.clip(et / 0.004, 0, 1) * 0.36
                l_bed[s_idx:s_idx + elen] += b_sig
                r_bed[s_idx:s_idx + elen] += b_sig
            # Bright marimba chordal tick
            af = arp_notes[ei % len(arp_notes)]
            m_sig = np.sin(2 * np.pi * af * et) * np.exp(-et / 0.075) * np.clip(et / 0.003, 0, 1) * 0.18
            pan = -0.35 if ei % 2 == 0 else 0.35
            l_bed[s_idx:s_idx + elen] += m_sig * (0.5 - pan * 0.5)
            r_bed[s_idx:s_idx + elen] += m_sig * (0.5 + pan * 0.5)
        sos_lp = butter(4, 1700, btype="lowpass", fs=SR, output="sos")
        l_bed = sosfilt(sos_lp, l_bed)
        r_bed = sosfilt(sos_lp, r_bed)
        st = np.stack([l_bed, r_bed], axis=1)
        st /= np.max(np.abs(st)) + 1e-8
        save_wav(p, st.astype(np.float32) * 0.65)

    return files


def process_voice_broadcast(in_wav: Path, out_wav: Path):
    # Clean podcast broadcast chain: HPF 75Hz, smooth leveling comp, subtle 3.2k presence
    af = (
        "highpass=f=75,"
        "equalizer=f=220:t=q:w=1.2:g=-1.2,"
        "equalizer=f=3200:t=q:w=1.4:g=1.6,"
        "acompressor=threshold=-20dB:ratio=2.8:attack=10:release=120:makeup=2.0"
    )
    run_cmd([
        "ffmpeg", "-y", "-i", str(in_wav),
        "-af", af,
        "-c:a", "pcm_s24le", "-ar", str(SR), "-ac", "2",
        str(out_wav),
    ])


def compute_ducking_envelope(voice_stereo: np.ndarray, sr: int = SR, duck_db: float = -7.0) -> np.ndarray:
    mono = np.mean(np.abs(voice_stereo), axis=1)
    # Smooth RMS-like detector in 10ms blocks then interpolate
    hop = int(sr * 0.01)
    n_blocks = max(1, len(mono) // hop)
    env = np.zeros(n_blocks, dtype=np.float32)
    cur = 0.0
    atk = 0.35   # ~30ms fast attack
    rel = 0.045  # ~250ms smooth release
    for i in range(n_blocks):
        lvl = float(np.sqrt(np.mean(mono[i * hop:(i + 1) * hop] ** 2)))
        if lvl > cur:
            cur = cur + atk * (lvl - cur)
        else:
            cur = cur + rel * (lvl - cur)
        env[i] = cur
    # Normalize detector against active speech threshold
    thresh = 0.025
    active = np.clip((env - thresh) / 0.055, 0.0, 1.0)
    duck_lin = 10.0 ** (duck_db / 20.0)
    gain_blocks = 1.0 - active * (1.0 - duck_lin)
    x_old = np.linspace(0, len(mono), n_blocks, endpoint=False)
    x_new = np.arange(len(mono))
    return np.interp(x_new, x_old, gain_blocks).astype(np.float32)


def tile_bed_crossfade(bed: np.ndarray, n_samples: int, sr: int = SR, xfade_sec: float = 0.15) -> np.ndarray:
    """Tile stereo ambient bed with 150ms equal-power crossfade across loop seams (zero click)."""
    if len(bed) >= n_samples:
        return bed[:n_samples].astype(np.float64)
    xf = min(int(round(xfade_sec * sr)), len(bed) // 4)
    step = len(bed) - xf
    out = np.zeros((n_samples, 2), dtype=np.float64)
    # Quarter-wave equal-power crossfade curves
    theta = np.linspace(0.0, np.pi * 0.5, xf, endpoint=False)[:, None]
    fade_in = np.sin(theta)
    fade_out = np.cos(theta)
    pos = 0
    chunk_idx = 0
    while pos < n_samples:
        chunk = bed.astype(np.float64).copy()
        avail = min(len(chunk), n_samples - pos)
        if chunk_idx > 0 and avail >= xf:
            chunk[:xf] *= fade_in
            out[pos:pos + xf] *= fade_out
            out[pos:pos + avail] += chunk[:avail]
        else:
            out[pos:pos + avail] = chunk[:avail]
        pos += step
        chunk_idx += 1
    return out


def measure_loudnorm(wav_path: Path, target_lufs: float = -14.0, target_tp: float = -1.5) -> dict[str, float]:
    _, stderr = run_cmd([
        "ffmpeg", "-hide_banner", "-i", str(wav_path),
        "-af", f"loudnorm=I={target_lufs:.1f}:TP={target_tp:.1f}:LRA=9.0:print_format=json",
        "-f", "null", "-"
    ], capture_stderr=True)
    m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", stderr, re.S)
    if not m:
        raise RuntimeError(f"Could not parse loudnorm JSON from ffmpeg stderr:\n{stderr[-1000:]}")
    data = json.loads(m.group(0))
    return {k: float(v) if k != "target_offset" and v not in ("-inf", "inf") else float(v) for k, v in data.items() if k != "normalization_type"}


def measure_ebur128(wav_path: Path) -> dict[str, float]:
    _, stderr = run_cmd([
        "ffmpeg", "-hide_banner", "-i", str(wav_path),
        "-af", "ebur128=peak=true",
        "-f", "null", "-"
    ], capture_stderr=True)
    i_m = re.search(r"Integrated loudness:\s*\n\s*I:\s*([-\d.]+)\s*LUFS", stderr)
    lra_m = re.search(r"LRA:\s*([-\d.]+)\s*LU", stderr)
    tp_m = re.search(r"True peak:\s*\n\s*Peak:\s*([-\d.]+)\s*dBFS", stderr)
    return {
        "integrated_lufs": float(i_m.group(1)) if i_m else float("nan"),
        "lra_lu": float(lra_m.group(1)) if lra_m else float("nan"),
        "true_peak_dbtp": float(tp_m.group(1)) if tp_m else float("nan"),
    }


def master_audio(
    voice_wav: Path,
    sfx_dir: Path,
    sfx_events: list[dict],
    out_wav: Path,
    bed_name: str = "subtle_bed",
    bed_gain_db: float = -24.0,
    target_lufs: float = -14.0,
    target_tp: float = -1.5,
) -> dict:
    sfx_files = generate_sfx_library(sfx_dir)

    with tempfile.TemporaryDirectory(prefix="m3d_audio_") as tmp_dir_str:
        tmp_dir = Path(tmp_dir_str)
        tmp_voice = tmp_dir / "voice_proc.wav"
        tmp_mix = tmp_dir / "pre_norm.wav"
        process_voice_broadcast(voice_wav, tmp_voice)

        sr, voice = load_wav(tmp_voice)
        assert sr == SR, f"Expected {SR}Hz voice wav, got {sr}"
        n_samples = len(voice)

        mix = voice.astype(np.float64).copy()

        # Mix ducked subtle ambient bed with 150ms equal-power loop crossfade
        if bed_gain_db > -60.0 and bed_name in sfx_files:
            _, bed = load_wav(sfx_files[bed_name])
            bed_tiled = tile_bed_crossfade(bed, n_samples, sr=SR, xfade_sec=0.15)
            fi = min(int(0.4 * SR), n_samples)
            fo = min(int(0.6 * SR), n_samples)
            bed_tiled[:fi] *= np.linspace(0, 1, fi)[:, None]
            bed_tiled[-fo:] *= np.linspace(1, 0, fo)[:, None]
            duck_env = compute_ducking_envelope(voice, sr=SR, duck_db=-6.5)
            bed_lin = 10.0 ** (bed_gain_db / 20.0)
            mix += bed_tiled * bed_lin * duck_env[:, None]

        # Overlay millisecond-accurate SFX events
        sfx_cache: dict[str, np.ndarray] = {}
        placed_count = 0
        for ev in sfx_events:
            name = ev["sfx"]
            if name not in sfx_files:
                continue
            if name not in sfx_cache:
                _, s_arr = load_wav(sfx_files[name])
                sfx_cache[name] = s_arr.astype(np.float64)
            sample = sfx_cache[name]
            start_idx = int(round(float(ev["t"]) * SR))
            if start_idx >= n_samples or start_idx < -len(sample):
                continue
            gain = 10.0 ** (float(ev.get("gain_db", -6.0)) / 20.0)
            pan = float(ev.get("pan", 0.0))
            l_g = gain * math.cos((pan + 1.0) * math.pi / 4.0) * math.sqrt(2.0)
            r_g = gain * math.sin((pan + 1.0) * math.pi / 4.0) * math.sqrt(2.0)

            src_s = max(0, -start_idx)
            dst_s = max(0, start_idx)
            avail = min(len(sample) - src_s, n_samples - dst_s)
            if avail > 0:
                mix[dst_s:dst_s + avail, 0] += sample[src_s:src_s + avail, 0] * l_g
                mix[dst_s:dst_s + avail, 1] += sample[src_s:src_s + avail, 1] * r_g
                placed_count += 1

        peak = np.max(np.abs(mix))
        if peak > 0.92:
            mix = mix * (0.92 / peak)
        save_wav(tmp_mix, mix.astype(np.float32))

        # 2-pass FFmpeg loudnorm (target_tp = -1.5 dBTP keeps post-AAC peak <= -1.2 dBTP!)
        stats = measure_loudnorm(tmp_mix, target_lufs=target_lufs, target_tp=target_tp)
        ln_filter = (
            f"loudnorm=I={target_lufs:.1f}:TP={target_tp:.1f}:LRA=9.0:"
            f"measured_I={stats['input_i']:.2f}:measured_TP={stats['input_tp']:.2f}:"
            f"measured_LRA={stats['input_lra']:.2f}:measured_thresh={stats['input_thresh']:.2f}:"
            f"offset={stats['target_offset']:.2f}:linear=true"
        )
        run_cmd([
            "ffmpeg", "-y", "-i", str(tmp_mix),
            "-af", ln_filter,
            "-c:a", "pcm_s24le", "-ar", str(SR), "-ac", "2",
            str(out_wav),
        ])

    ebur = measure_ebur128(out_wav)
    result = {
        "out_wav": str(out_wav.resolve()),
        "sfx_placed": placed_count,
        "bed_gain_db": bed_gain_db,
        "target_lufs": target_lufs,
        "target_tp": target_tp,
        **ebur,
    }
    print(f"[audio_master] Mastered {out_wav.name}: I={ebur['integrated_lufs']:.2f} LUFS, TP={ebur['true_peak_dbtp']:.2f} dBTP, LRA={ebur['lra_lu']:.2f} LU, SFX={placed_count}")
    return result


def main():
    parser = argparse.ArgumentParser(description="Broadcast audio mastering + procedural SFX pipeline")
    parser.add_argument("--gen-sfx-only", action="store_true")
    parser.add_argument("--force-sfx", action="store_true")
    parser.add_argument("--sfx-dir", default="assets/sfx")
    parser.add_argument("--voice-wav", help="Input paced voice wav")
    parser.add_argument("--timeline-ir", help="Timeline IR JSON containing tracks.sfx_events")
    parser.add_argument("--out-wav", help="Mastered output wav")
    parser.add_argument("--bed-name", default="subtle_bed", choices=["subtle_bed", "doc_bed", "variety_bed"])
    parser.add_argument("--bed-gain-db", type=float, default=-24.0)
    args = parser.parse_args()

    sfx_dir = Path(args.sfx_dir)
    if args.gen_sfx_only:
        files = generate_sfx_library(sfx_dir, force=args.force_sfx)
        print(f"[audio_master] Generated {len(files)} procedural SFX files in {sfx_dir}")
        return

    if not args.voice_wav or not args.out_wav:
        raise SystemExit("--voice-wav and --out-wav are required unless --gen-sfx-only is set")

    sfx_events = []
    target_lufs = -14.0
    if args.timeline_ir:
        ir = json.loads(Path(args.timeline_ir).read_text(encoding="utf-8"))
        sfx_events = ir.get("tracks", {}).get("sfx_events", [])
        target_lufs = float(ir.get("tracks", {}).get("audio_master", {}).get("lufs_target", -14.0))

    res = master_audio(
        voice_wav=Path(args.voice_wav),
        sfx_dir=sfx_dir,
        sfx_events=sfx_events,
        out_wav=Path(args.out_wav),
        bed_name=args.bed_name,
        bed_gain_db=args.bed_gain_db,
        target_lufs=target_lufs,
        target_tp=-1.5,
    )
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
