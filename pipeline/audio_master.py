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
import wave
from pathlib import Path

import numpy as np

try:
    from scipy.io import wavfile
    from scipy.signal import butter, filtfilt, sosfilt
    HAS_SCIPY = True
except ImportError:
    wavfile = None
    filtfilt = None
    HAS_SCIPY = False

    def butter(order, cutoff, btype="lowpass", fs=48000, output="sos"):
        """Pure-numpy spectral filter descriptor fallback when scipy is absent."""
        return {"order": max(1, int(order)), "cutoff": cutoff, "btype": str(btype), "fs": float(fs)}

    def sosfilt(sos, x):
        """Pure-numpy Butterworth magnitude FFT filter fallback when scipy is absent."""
        arr = np.asarray(x, dtype=np.float64)
        n = arr.size
        if n == 0:
            return arr.astype(np.float32)
        spec = np.fft.rfft(arr)
        freqs = np.fft.rfftfreq(n, d=1.0 / sos["fs"])
        order = sos["order"]
        btype = sos["btype"]
        cutoff = sos["cutoff"]
        if btype == "lowpass":
            fc = max(1.0, float(cutoff))
            ratio = np.minimum(freqs / fc, 1e6)
            gain = 1.0 / np.sqrt(1.0 + ratio ** (2 * order))
        elif btype == "highpass":
            fc = max(1.0, float(cutoff))
            ratio = np.minimum(fc / np.maximum(freqs, 1.0), 1e6)
            gain = np.where(freqs > 0.0, 1.0 / np.sqrt(1.0 + ratio ** (2 * order)), 0.0)
        elif btype == "bandpass":
            lo, hi = max(1.0, float(cutoff[0])), max(1.0, float(cutoff[1]))
            r_lo = np.minimum(lo / np.maximum(freqs, 1.0), 1e6)
            r_hi = np.minimum(freqs / hi, 1e6)
            lo_g = np.where(freqs > 0.0, 1.0 / np.sqrt(1.0 + r_lo ** (2 * order)), 0.0)
            hi_g = 1.0 / np.sqrt(1.0 + r_hi ** (2 * order))
            gain = lo_g * hi_g
        else:
            gain = np.ones_like(freqs)
        return np.fft.irfft(spec * gain, n=n)

SR = 48000


def run_cmd(cmd: list[str], capture_stderr: bool = False) -> tuple[str, str]:
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"Command failed ({proc.returncode}): {' '.join(cmd)}\n{proc.stderr}")
    return proc.stdout, proc.stderr


def save_wav(path: Path, stereo: np.ndarray, sr: int = SR):
    arr = np.asarray(stereo, dtype=np.float32)
    if arr.ndim == 1:
        arr = np.stack([arr, arr], axis=1)
    arr = np.clip(arr, -0.99, 0.99)
    pcm = (arr * 32767.0).astype("<i2")
    if HAS_SCIPY and wavfile is not None:
        wavfile.write(str(path), sr, pcm)
        return
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(pcm.shape[1])
        wf.setsampwidth(2)
        wf.setframerate(int(sr))
        wf.writeframes(pcm.tobytes())


def load_wav_pure_numpy(path: Path | str, *, return_orig_channels: bool = False):
    """Pure-stdlib + numpy WAV reader (supports 8/16/24/32-bit PCM, zero scipy requirement)."""
    with wave.open(str(path), "rb") as wf:
        sr = wf.getframerate()
        n_channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        n_frames = wf.getnframes()
        raw = wf.readframes(n_frames)

    if n_frames == 0:
        empty = np.zeros((0, 2), dtype=np.float32)
        return (sr, empty, int(n_channels)) if return_orig_channels else (sr, empty)

    if sampwidth == 1:
        arr = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    elif sampwidth == 2:
        arr = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    elif sampwidth == 3:
        b = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3)
        vals = (
            b[:, 0].astype(np.int32)
            | (b[:, 1].astype(np.int32) << 8)
            | (b[:, 2].astype(np.int32) << 16)
        )
        # Sign-extend 24-bit two's complement
        vals = np.where(vals >= 0x800000, vals - 0x1000000, vals)
        arr = vals.astype(np.float32) / 8388608.0
    elif sampwidth == 4:
        arr = np.frombuffer(raw, dtype="<i4").astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"Unsupported WAV sample width: {sampwidth} bytes")

    if n_channels == 1:
        arr = np.stack([arr, arr], axis=1)
    else:
        arr = arr.reshape(-1, n_channels)
        if n_channels > 2:
            arr = arr[:, :2]
    out = arr.astype(np.float32, copy=False)
    return (sr, out, int(n_channels)) if return_orig_channels else (sr, out)


def load_wav(path: Path | str) -> tuple[int, np.ndarray]:
    if not HAS_SCIPY or wavfile is None:
        return load_wav_pure_numpy(path)
    try:
        sr, data = wavfile.read(str(path))
        if data.dtype == np.int16:
            arr = data.astype(np.float32) / 32768.0
        elif data.dtype == np.int32:
            arr = data.astype(np.float32) / 2147483648.0
        elif data.dtype == np.uint8:
            arr = (data.astype(np.float32) - 128.0) / 128.0
        else:
            arr = data.astype(np.float32)
        if arr.ndim == 1:
            arr = np.stack([arr, arr], axis=1)
        elif arr.shape[1] > 2:
            arr = arr[:, :2]
        return sr, arr
    except Exception:
        return load_wav_pure_numpy(path)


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


def _finite(val: float, default: float = 0.0, ndigits: int | None = None) -> float:
    try:
        f = float(val)
    except (TypeError, ValueError):
        f = float(default)
    if not math.isfinite(f):
        f = float(default)
    return round(f, ndigits) if ndigits is not None else f


def _rms_dbfs(x: np.ndarray) -> float:
    if x.size == 0:
        return -120.0
    r = float(np.sqrt(np.mean(np.square(x.astype(np.float64)))))
    if not math.isfinite(r) or r <= 1e-12:
        return -120.0
    return _finite(20.0 * math.log10(r), -120.0)


def _extract_speech_spans(
    aligned_json: Path | str | dict | None,
    speech_segments: list[dict] | None,
    duration_s: float,
    voice_mono: np.ndarray | None,
    sr: int,
) -> list[dict]:
    """Derive phrase/sentence-level speech spans from explicit segments, aligned.json, or voice energy."""
    spans: list[dict] = []

    if speech_segments:
        for seg in speech_segments:
            st = max(0.0, float(seg.get("start", seg.get("start_s", 0.0))))
            en = min(duration_s, float(seg.get("end", seg.get("end_s", st))))
            if en - st >= 0.08:
                spans.append({"start": st, "end": en, "text": str(seg.get("text", "")).strip()})
        if spans:
            return spans

    aligned_data = None
    if isinstance(aligned_json, dict):
        aligned_data = aligned_json
    elif aligned_json:
        ap = Path(aligned_json)
        if ap.exists():
            aligned_data = json.loads(ap.read_text(encoding="utf-8"))

    if isinstance(aligned_data, dict):
        raw_segs = aligned_data.get("segments")
        if isinstance(raw_segs, list) and raw_segs:
            for seg in raw_segs:
                st = max(0.0, float(seg.get("start", 0.0)))
                en = min(duration_s, float(seg.get("end", st)))
                if en - st >= 0.08:
                    spans.append({"start": st, "end": en, "text": str(seg.get("text", "")).strip()})
            if spans:
                return spans

        raw_words = aligned_data.get("word_timings") or aligned_data.get("words") or []
        if isinstance(raw_words, list) and raw_words:
            # Group adjacent words separated by <= 0.45s into sentence/clause spans
            cur_s = None
            cur_e = None
            cur_words: list[str] = []
            for w in raw_words:
                st = max(0.0, float(w.get("start", w.get("t0", 0.0))))
                en = min(duration_s, float(w.get("end", w.get("t1", st))))
                tok = str(w.get("word", w.get("text", ""))).strip()
                if en <= st:
                    continue
                if cur_s is None:
                    cur_s, cur_e, cur_words = st, en, ([tok] if tok else [])
                elif st - cur_e <= 0.45:
                    cur_e = max(cur_e, en)
                    if tok:
                        cur_words.append(tok)
                else:
                    if cur_e - cur_s >= 0.08:
                        spans.append({"start": cur_s, "end": cur_e, "text": " ".join(cur_words)})
                    cur_s, cur_e, cur_words = st, en, ([tok] if tok else [])
            if cur_s is not None and cur_e - cur_s >= 0.08:
                spans.append({"start": cur_s, "end": cur_e, "text": " ".join(cur_words)})
            if spans:
                return spans

    # Fallback: energy-based speech activity spans from isolated voice stem
    if voice_mono is not None and voice_mono.size > 0:
        hop = max(1, int(round(sr * 0.02)))
        n_frames = voice_mono.size // hop
        if n_frames > 0:
            frames = voice_mono[: n_frames * hop].reshape(n_frames, hop).astype(np.float64)
            rms_db = 20.0 * np.log10(np.sqrt(np.mean(frames * frames, axis=1)) + 1e-12)
            peak_db = float(np.max(rms_db))
            if peak_db > -45.0:
                thresh = max(-42.0, peak_db - 28.0)
                active = rms_db >= thresh
                raw_runs: list[tuple[float, float]] = []
                in_run = False
                r_start = 0
                for idx, flag in enumerate(active):
                    if flag and not in_run:
                        in_run = True
                        r_start = idx
                    elif not flag and in_run:
                        in_run = False
                        raw_runs.append((r_start * 0.02, idx * 0.02))
                if in_run:
                    raw_runs.append((r_start * 0.02, n_frames * 0.02))
                # Merge gaps <= 0.35s
                merged: list[list[float]] = []
                for s_t, e_t in raw_runs:
                    if merged and s_t - merged[-1][1] <= 0.35:
                        merged[-1][1] = max(merged[-1][1], e_t)
                    else:
                        merged.append([s_t, e_t])
                for s_t, e_t in merged:
                    if e_t - s_t >= 0.15:
                        spans.append({"start": s_t, "end": e_t, "text": ""})
    return spans


def analyze_audio_report(
    mix_wav: Path | str,
    *,
    voice_wav: Path | str | None = None,
    bed_wav: Path | str | None = None,
    aligned_json: Path | str | dict | None = None,
    speech_segments: list[dict] | None = None,
    snr_threshold_db: float = 6.0,
    dead_air_threshold_s: float = 1.8,
    tail_window_ms: float = 80.0,
    harshness_ratio_threshold: float = 0.45,
) -> dict:
    """
    Pure-MIT blind acoustic QA audit (100% numpy + Python stdlib; zero scipy/heavy deps required).

    Detects 5 broadcast production failure modes:
      1. Speech-vs-Bed Masking (`MASKED` when any speech span SNR < snr_threshold_db, default 6.0 dB)
      2. Clicks / Pops / Digital Hard Clipping (`clicks`)
      3. Abnormal Internal Silence / Dead Air Holes (`dead_air_holes`, > 1.8s)
      4. 2-5 kHz Harshness / Sibilance Energy Warning (`harshness_2k_5k`)
      5. Tail Clip / Abrupt Unfaded Ending (`tail_clip` within last 80ms)
    """
    sr, mix, orig_channels = load_wav_pure_numpy(mix_wav, return_orig_channels=True)
    n_samples = int(mix.shape[0])
    channels = int(orig_channels)
    duration_s = float(n_samples / sr) if sr > 0 else 0.0
    mix_mono = np.mean(mix, axis=1).astype(np.float64) if mix.ndim == 2 else mix.astype(np.float64)

    voice_mono = None
    if voice_wav is not None and Path(voice_wav).exists():
        v_sr, v_arr = load_wav_pure_numpy(voice_wav)
        if v_sr == sr and v_arr.shape[0] > 0:
            voice_mono = np.mean(v_arr, axis=1).astype(np.float64)

    bed_mono = None
    if bed_wav is not None and Path(bed_wav).exists():
        b_sr, b_arr = load_wav_pure_numpy(bed_wav)
        if b_sr == sr and b_arr.shape[0] > 0:
            bed_mono = np.mean(b_arr, axis=1).astype(np.float64)

    recommendations: list[str] = []

    # ------------------------------------------------------------------
    # 1. Speech-vs-Bed SNR / Voice Masking Detection (MASKED < 6.0 dB)
    # ------------------------------------------------------------------
    spans = _extract_speech_spans(aligned_json, speech_segments, duration_s, voice_mono, sr)
    snr_segments: list[dict] = []
    masked_segments: list[dict] = []
    snr_mode = "mix_only"

    if voice_mono is not None and bed_mono is not None and spans:
        snr_mode = "pre_mix_stems"
        n_common = min(voice_mono.size, bed_mono.size)
        v_c = voice_mono[:n_common]
        b_c = bed_mono[:n_common]
        hop_s = max(1, int(round(sr * 0.02)))
        for sp in spans:
            i0 = max(0, min(n_common, int(round(sp["start"] * sr))))
            i1 = min(n_common, int(round(sp["end"] * sr)))
            if i1 <= i0:
                continue
            v_seg = v_c[i0:i1]
            b_seg = b_c[i0:i1]
            if v_seg.size == 0 or b_seg.size == 0:
                continue
            # Use active voice frames inside span if span is long enough so micro-pauses don't skew speech RMS
            nf = v_seg.size // hop_s
            if nf >= 3:
                vf = v_seg[: nf * hop_s].reshape(nf, hop_s)
                bf = b_seg[: nf * hop_s].reshape(nf, hop_s)
                v_f_rms = np.sqrt(np.mean(vf * vf, axis=1))
                b_f_rms = np.sqrt(np.mean(bf * bf, axis=1))
                active_mask = v_f_rms > max(1e-4, float(np.max(v_f_rms)) * 0.15)
                v_rms = float(np.sqrt(np.mean(v_f_rms[active_mask] ** 2))) if np.any(active_mask) else float(np.sqrt(np.mean(v_seg ** 2)))
                b_rms = float(np.sqrt(np.mean(b_f_rms[active_mask] ** 2))) if np.any(active_mask) else float(np.sqrt(np.mean(b_seg ** 2)))
            else:
                v_rms = float(np.sqrt(np.mean(v_seg ** 2)))
                b_rms = float(np.sqrt(np.mean(b_seg ** 2)))

            if not math.isfinite(v_rms) or not math.isfinite(b_rms):
                continue
            if b_rms <= 1e-6:
                snr_db = 60.0
            else:
                snr_db = _finite(np.clip(20.0 * math.log10((v_rms + 1e-9) / (b_rms + 1e-9)), -60.0, 60.0), 0.0)
            is_masked = snr_db < snr_threshold_db
            cut_db = _finite(max(1.0, (snr_threshold_db + 3.0) - snr_db), 1.0, 1) if is_masked else 0.0
            entry = {
                "start_s": _finite(sp["start"], 0.0, 3),
                "end_s": _finite(sp["end"], 0.0, 3),
                "snr_db": _finite(snr_db, 0.0, 2),
                "voice_dbfs": _finite(20.0 * math.log10(v_rms + 1e-12), -120.0, 2),
                "bed_dbfs": _finite(20.0 * math.log10(b_rms + 1e-12), -120.0, 2),
                "status": "MASKED" if is_masked else "OK",
                **({"suggested_bed_cut_db": cut_db} if is_masked else {}),
                **({"text": sp["text"]} if sp.get("text") else {}),
            }
            snr_segments.append(entry)
            if is_masked:
                masked_segments.append(entry)
    elif voice_mono is not None and spans:
        # Estimate bed residual from mix - gain * voice
        snr_mode = "mix_minus_voice"
        n_common = min(mix_mono.size, voice_mono.size)
        m_c = mix_mono[:n_common]
        v_c = voice_mono[:n_common]
        denom = float(np.dot(v_c, v_c))
        gain = float(np.dot(m_c, v_c) / denom) if denom > 1e-10 else 1.0
        gain = max(0.0, gain) if math.isfinite(gain) else 1.0
        v_scaled = v_c * gain
        b_est = m_c - v_scaled
        for sp in spans:
            i0 = max(0, min(n_common, int(round(sp["start"] * sr))))
            i1 = min(n_common, int(round(sp["end"] * sr)))
            if i1 <= i0:
                continue
            v_slice = v_scaled[i0:i1]
            b_slice = b_est[i0:i1]
            if v_slice.size == 0 or b_slice.size == 0:
                continue
            v_rms = float(np.sqrt(np.mean(v_slice ** 2)))
            b_rms = float(np.sqrt(np.mean(b_slice ** 2)))
            if not math.isfinite(v_rms) or not math.isfinite(b_rms):
                continue
            snr_db = 60.0 if b_rms <= 1e-6 else _finite(np.clip(20.0 * math.log10((v_rms + 1e-9) / (b_rms + 1e-9)), -60.0, 60.0), 0.0)
            is_masked = snr_db < snr_threshold_db
            cut_db = _finite(max(1.0, (snr_threshold_db + 3.0) - snr_db), 1.0, 1) if is_masked else 0.0
            entry = {
                "start_s": _finite(sp["start"], 0.0, 3),
                "end_s": _finite(sp["end"], 0.0, 3),
                "snr_db": _finite(snr_db, 0.0, 2),
                "status": "MASKED" if is_masked else "OK",
                **({"suggested_bed_cut_db": cut_db} if is_masked else {}),
                **({"text": sp["text"]} if sp.get("text") else {}),
            }
            snr_segments.append(entry)
            if is_masked:
                masked_segments.append(entry)
    elif spans:
        # Single mix + alignment timestamps: estimate bed energy from non-speech frames
        snr_mode = "mix_with_alignment"
        hop_s = max(1, int(round(sr * 0.02)))
        nf = mix_mono.size // hop_s
        bed_rms_est = 0.0
        if nf > 0:
            speech_mask = np.zeros(nf, dtype=bool)
            for sp in spans:
                f0 = max(0, min(nf, int(sp["start"] / 0.02)))
                f1 = max(f0, min(nf, int(math.ceil(sp["end"] / 0.02))))
                speech_mask[f0:f1] = True
            frames = mix_mono[: nf * hop_s].reshape(nf, hop_s)
            f_rms = np.sqrt(np.mean(frames * frames, axis=1))
            non_speech_active = f_rms[(~speech_mask) & (f_rms > 1e-4)]
            bed_rms_est = float(np.median(non_speech_active)) if non_speech_active.size >= 3 else 0.0
        for sp in spans:
            i0 = max(0, min(mix_mono.size, int(round(sp["start"] * sr))))
            i1 = min(mix_mono.size, int(round(sp["end"] * sr)))
            if i1 <= i0:
                continue
            m_slice = mix_mono[i0:i1]
            if m_slice.size == 0:
                continue
            m_rms = float(np.sqrt(np.mean(m_slice ** 2)))
            if not math.isfinite(m_rms):
                continue
            if bed_rms_est <= 1e-5:
                snr_db = 60.0
            else:
                speech_pow = max(m_rms * m_rms - bed_rms_est * bed_rms_est, 1e-12)
                snr_db = _finite(np.clip(10.0 * math.log10(speech_pow / (bed_rms_est * bed_rms_est + 1e-12)), -40.0, 60.0), 0.0)
            is_masked = snr_db < snr_threshold_db
            cut_db = _finite(max(1.0, (snr_threshold_db + 3.0) - snr_db), 1.0, 1) if is_masked else 0.0
            entry = {
                "start_s": _finite(sp["start"], 0.0, 3),
                "end_s": _finite(sp["end"], 0.0, 3),
                "snr_db": _finite(snr_db, 0.0, 2),
                "status": "MASKED" if is_masked else "OK",
                **({"suggested_bed_cut_db": cut_db} if is_masked else {}),
                **({"text": sp["text"]} if sp.get("text") else {}),
            }
            snr_segments.append(entry)
            if is_masked:
                masked_segments.append(entry)

    finite_snrs = [s["snr_db"] for s in snr_segments if math.isfinite(s["snr_db"])]
    min_snr_db = _finite(min(finite_snrs), 0.0, 2) if finite_snrs else None
    masking_status = "fail" if masked_segments else "pass"
    if masked_segments:
        worst = min(masked_segments, key=lambda x: x["snr_db"])
        recommendations.append(
            f"Voice masked by background bed in {len(masked_segments)} segment(s) "
            f"(worst {worst['start_s']}s-{worst['end_s']}s: SNR={worst['snr_db']} dB < {snr_threshold_db} dB). "
            f"Reduce bed gain or deepen sidechain ducking by at least {worst['suggested_bed_cut_db']} dB."
        )

    # ------------------------------------------------------------------
    # 2. Clicks / Pops / Digital Hard Clipping Detection
    # ------------------------------------------------------------------
    click_events: list[dict] = []
    digital_clip_count = 0
    transient_click_count = 0

    if n_samples >= 4:
        arr2 = mix if mix.ndim == 2 else mix[:, None]
        # 2a. Digital hard clipping: >= 3 consecutive samples with |x| >= 0.995
        clipped_any = np.any(np.abs(arr2) >= 0.995, axis=1)
        if np.any(clipped_any):
            padded = np.concatenate(([False], clipped_any, [False]))
            edges = np.diff(padded.astype(np.int8))
            starts = np.where(edges == 1)[0]
            ends = np.where(edges == -1)[0]
            last_clip_t = -1.0
            for s_i, e_i in zip(starts, ends):
                run_len = int(e_i - s_i)
                if run_len >= 3:
                    t_s = float(s_i / sr)
                    if t_s - last_clip_t >= 0.05:
                        digital_clip_count += 1
                        last_clip_t = t_s
                        click_events.append({
                            "t_s": round(t_s, 4),
                            "kind": "digital_clip",
                            "peak_abs": round(float(np.max(np.abs(arr2[s_i:e_i]))), 4),
                            "sample_count": run_len,
                        })

        # 2b. Transient click / pop spikes via 1st & 2nd difference vs local 20ms baseline
        d1 = np.max(np.abs(np.diff(arr2.astype(np.float64), axis=0)), axis=1)
        d2 = np.max(np.abs(arr2[2:].astype(np.float64) - 2.0 * arr2[1:-1].astype(np.float64) + arr2[:-2].astype(np.float64)), axis=1)
        blk = max(64, int(round(sr * 0.02)))
        n_blk = max(1, d2.size // blk)
        blk_medians = np.empty(n_blk, dtype=np.float64)
        for bi in range(n_blk):
            seg = d2[bi * blk : (bi + 1) * blk]
            blk_medians[bi] = float(np.median(seg)) if seg.size else 0.0
        # Map each sample to its block median (robust to the impulse itself!)
        blk_idx = np.minimum(np.arange(d2.size) // blk, n_blk - 1)
        local_floor = np.maximum(blk_medians[blk_idx], 0.002)
        d1_aligned = np.maximum(d1[:-1], d1[1:])
        ratios = d2 / local_floor
        spike_indices = np.where((d1_aligned > 0.22) & (d2 > 0.30) & (ratios > 12.0))[0]
        if spike_indices.size > 0:
            last_t = -1.0
            for idx in spike_indices:
                t_s = float((idx + 1) / sr)
                if t_s - last_t >= 0.05:
                    # Pick the strongest peak within this 50ms cluster
                    win_end = min(d2.size, int(idx + sr * 0.05))
                    rel = int(np.argmax(d2[idx:win_end]))
                    peak_i = int(idx + rel)
                    peak_t = float((peak_i + 1) / sr)
                    transient_click_count += 1
                    last_t = peak_t
                    click_events.append({
                        "t_s": round(peak_t, 4),
                        "kind": "transient_click",
                        "delta_1": round(float(d1_aligned[peak_i]), 4),
                        "delta_2": round(float(d2[peak_i]), 4),
                        "crest_ratio": round(float(ratios[peak_i]), 2),
                    })

    click_events.sort(key=lambda e: e["t_s"])
    total_clicks = digital_clip_count + transient_click_count
    clicks_status = "fail" if total_clicks > 0 else "pass"
    if total_clicks > 0:
        sample_ts = ", ".join(f"{ev['t_s']}s" for ev in click_events[:5])
        recommendations.append(
            f"Detected {total_clicks} click/clip artifact(s) ({transient_click_count} transient click, "
            f"{digital_clip_count} digital clip) near {sample_ts}. Apply short crossfades on edits or lower peak limiter ceiling."
        )

    # ------------------------------------------------------------------
    # 3. Abnormal Internal Silence / Dead Air Holes (> 1.8s)
    # ------------------------------------------------------------------
    dead_holes: list[dict] = []
    hop_da = max(1, int(round(sr * 0.02)))
    nf_da = mix_mono.size // hop_da
    if nf_da > 0:
        frames_da = mix_mono[: nf_da * hop_da].reshape(nf_da, hop_da)
        rms_da_db = 20.0 * np.log10(np.sqrt(np.mean(frames_da * frames_da, axis=1)) + 1e-12)
        active_idx = np.where(rms_da_db >= -48.0)[0]
        if active_idx.size >= 2:
            first_act = int(active_idx[0])
            last_act = int(active_idx[-1])
            silent_inner = rms_da_db[first_act : last_act + 1] < -50.0
            padded_s = np.concatenate(([False], silent_inner, [False]))
            edges_s = np.diff(padded_s.astype(np.int8))
            s_starts = np.where(edges_s == 1)[0]
            s_ends = np.where(edges_s == -1)[0]
            for st_rel, en_rel in zip(s_starts, s_ends):
                dur_hole = float((en_rel - st_rel) * 0.02)
                if dur_hole > dead_air_threshold_s:
                    dead_holes.append({
                        "start_s": round((first_act + int(st_rel)) * 0.02, 3),
                        "end_s": round((first_act + int(en_rel)) * 0.02, 3),
                        "duration_s": round(dur_hole, 3),
                    })

    dead_air_status = "fail" if dead_holes else "pass"
    if dead_holes:
        h0 = dead_holes[0]
        recommendations.append(
            f"Detected {len(dead_holes)} dead-air silence hole(s) > {dead_air_threshold_s}s "
            f"(e.g., {h0['start_s']}s-{h0['end_s']}s, {h0['duration_s']}s). Tighten pacing or bridge with subtle room tone / bed."
        )

    # ------------------------------------------------------------------
    # 4. 2-5 kHz Harshness Energy Warning (FFT on active voice, or full stereo mix in mix_only mode)
    # ------------------------------------------------------------------
    voice_has_signal = (
        voice_mono is not None
        and voice_mono.size >= 2048
        and snr_mode != "mix_only"
        and _rms_dbfs(voice_mono) > -50.0
    )
    fft_src = voice_mono if voice_has_signal else mix_mono
    n_fft = 2048
    hop_fft = 1024
    ratio_2k_5k = 0.0
    rel_mid_db = -12.0
    analyzed_fft_frames = 0
    if fft_src.size >= n_fft and sr > 0:
        win = np.hanning(n_fft)
        freqs = np.fft.rfftfreq(n_fft, d=1.0 / sr)
        mask_total = (freqs >= 80.0) & (freqs <= min(12000.0, sr * 0.48))
        mask_harsh = (freqs >= 2000.0) & (freqs <= 5000.0)
        mask_mid = (freqs >= 200.0) & (freqs <= 1000.0)
        e_total = 0.0
        e_harsh = 0.0
        e_mid = 0.0
        for pos in range(0, fft_src.size - n_fft + 1, hop_fft):
            seg = fft_src[pos : pos + n_fft]
            if _rms_dbfs(seg) < -42.0:
                continue
            spec = np.fft.rfft(seg * win)
            pwr = (spec.real * spec.real + spec.imag * spec.imag)
            e_total += float(np.sum(pwr[mask_total]))
            e_harsh += float(np.sum(pwr[mask_harsh]))
            e_mid += float(np.sum(pwr[mask_mid]))
            analyzed_fft_frames += 1
        if e_total > 1e-12:
            ratio_2k_5k = float(e_harsh / e_total)
            rel_mid_db = float(10.0 * math.log10((e_harsh + 1e-12) / (e_mid + 1e-12)))

    harsh_warn = analyzed_fft_frames > 0 and ratio_2k_5k > harshness_ratio_threshold
    harsh_status = "warn" if harsh_warn else "pass"
    if harsh_warn:
        recommendations.append(
            f"2-5 kHz harshness energy is elevated ({ratio_2k_5k * 100:.1f}% of audible spectrum > {harshness_ratio_threshold * 100:.0f}%). "
            "Apply a gentle -2.5 to -4.0 dB bell cut around 3.2 kHz or a de-esser."
        )

    # ------------------------------------------------------------------
    # 5. Tail Clip / Hard Cutoff Detection (final 80ms)
    # ------------------------------------------------------------------
    tail_n = max(1, min(mix_mono.size, int(round(sr * (tail_window_ms / 1000.0)))))
    fin15_n = max(1, min(mix_mono.size, int(round(sr * 0.015))))
    fin2_n = max(1, min(mix_mono.size, int(round(sr * 0.002))))
    tail_80ms_db = _rms_dbfs(mix_mono[-tail_n:]) if mix_mono.size else -120.0
    fin_15ms_db = _rms_dbfs(mix_mono[-fin15_n:]) if mix_mono.size else -120.0
    end_2ms_peak = float(np.max(np.abs(mix[-fin2_n:]))) if mix.size else 0.0

    tail_detected = bool(
        tail_80ms_db > -28.0
        and ((fin_15ms_db > -32.0 and fin_15ms_db >= tail_80ms_db - 6.0) or end_2ms_peak > 0.04)
    )
    tail_status = "fail" if tail_detected else "pass"
    if tail_detected:
        recommendations.append(
            f"Abrupt tail cutoff detected in final {tail_window_ms:.0f}ms "
            f"(tail_80ms={tail_80ms_db:.1f} dBFS, final_15ms={fin_15ms_db:.1f} dBFS, edge_peak={end_2ms_peak:.3f}). "
            "Apply a 60-120ms fade-out at the end of the mix."
        )

    # Overall status rollup
    if masking_status == "fail" or clicks_status == "fail" or dead_air_status == "fail" or tail_status == "fail":
        overall_status = "fail"
    elif harsh_status == "warn":
        overall_status = "warn"
    else:
        overall_status = "pass"

    return {
        "schema_version": 1,
        "engine": "numpy-pure-mit",
        "scipy_available": HAS_SCIPY,
        "status": overall_status,
        "duration_s": _finite(duration_s, 0.0, 3),
        "sample_rate": int(sr),
        "channels": channels,
        "speech_masking": {
            "status": masking_status,
            "mode": snr_mode,
            "threshold_db": _finite(snr_threshold_db, 6.0),
            "segments_checked": len(snr_segments),
            "masked_count": len(masked_segments),
            "min_snr_db": min_snr_db,
            "masked_segments": masked_segments,
            "segments": snr_segments,
        },
        "clicks": {
            "status": clicks_status,
            "count": total_clicks,
            "digital_clip_count": digital_clip_count,
            "transient_click_count": transient_click_count,
            "events": click_events[:50],
        },
        "dead_air_holes": {
            "status": dead_air_status,
            "threshold_s": _finite(dead_air_threshold_s, 1.8),
            "count": len(dead_holes),
            "holes": dead_holes,
        },
        "harshness_2k_5k": {
            "status": harsh_status,
            "ratio_2k_5k": _finite(ratio_2k_5k, 0.0, 4),
            "threshold_ratio": _finite(harshness_ratio_threshold, 0.45),
            "relative_to_mid_db": _finite(rel_mid_db, -12.0, 2),
            "frames_analyzed": analyzed_fft_frames,
        },
        "tail_clip": {
            "status": tail_status,
            "detected": tail_detected,
            "tail_window_ms": _finite(tail_window_ms, 80.0),
            "tail_80ms_dbfs": _finite(tail_80ms_db, -120.0, 2),
            "final_15ms_dbfs": _finite(fin_15ms_db, -120.0, 2),
            "end_2ms_peak": _finite(end_2ms_peak, 0.0, 4),
        },
        "recommendations": recommendations,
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
    aligned_json: Path | None = None,
    audio_report_out: Path | None = None,
) -> dict:
    sfx_files = generate_sfx_library(sfx_dir)

    with tempfile.TemporaryDirectory(prefix="m3d_audio_") as tmp_dir_str:
        tmp_dir = Path(tmp_dir_str)
        tmp_voice = tmp_dir / "voice_proc.wav"
        tmp_bed = tmp_dir / "bed_ducked.wav"
        tmp_mix = tmp_dir / "pre_norm.wav"
        process_voice_broadcast(voice_wav, tmp_voice)

        sr, voice = load_wav(tmp_voice)
        assert sr == SR, f"Expected {SR}Hz voice wav, got {sr}"
        n_samples = len(voice)

        mix = voice.astype(np.float64).copy()
        bed_mixed = np.zeros((n_samples, 2), dtype=np.float64)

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
            bed_mixed = bed_tiled * bed_lin * duck_env[:, None]
            mix += bed_mixed

        save_wav(tmp_bed, bed_mixed.astype(np.float32))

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

        audio_report = analyze_audio_report(
            out_wav,
            voice_wav=tmp_voice,
            bed_wav=tmp_bed,
            aligned_json=aligned_json,
        )

    ebur = measure_ebur128(out_wav)
    result = {
        "out_wav": str(out_wav.resolve()),
        "sfx_placed": placed_count,
        "bed_gain_db": bed_gain_db,
        "target_lufs": target_lufs,
        "target_tp": target_tp,
        **ebur,
        "audio_report": audio_report,
    }
    if audio_report_out is not None:
        out_rp = Path(audio_report_out)
        out_rp.parent.mkdir(parents=True, exist_ok=True)
        out_rp.write_text(json.dumps(audio_report, indent=2, allow_nan=False), encoding="utf-8")
    print(
        f"[audio_master] Mastered {out_wav.name}: I={ebur['integrated_lufs']:.2f} LUFS, "
        f"TP={ebur['true_peak_dbtp']:.2f} dBTP, LRA={ebur['lra_lu']:.2f} LU, SFX={placed_count}, "
        f"audio_report={audio_report['status']}"
    )
    return result


def main():
    parser = argparse.ArgumentParser(description="Broadcast audio mastering + procedural SFX + blind acoustic QA pipeline")
    parser.add_argument("--gen-sfx-only", action="store_true")
    parser.add_argument("--force-sfx", action="store_true")
    parser.add_argument("--analyze-only", action="store_true", help="Run standalone blind acoustic audit (audio-report) without FFmpeg mastering")
    parser.add_argument("--mix-wav", help="Mastered or mixed WAV file to audit in --analyze-only mode")
    parser.add_argument("--bed-wav", help="Optional pre-mix music/bed WAV stem for exact Speech-vs-Bed SNR audit")
    parser.add_argument("--aligned-json", help="Optional aligned.json with word/segment timestamps for SNR audit")
    parser.add_argument("--audio-report-out", help="Optional output path to write audio_report JSON")
    parser.add_argument("--snr-threshold-db", type=float, default=6.0)
    parser.add_argument("--dead-air-threshold-s", type=float, default=1.8)
    parser.add_argument("--sfx-dir", default="assets/sfx")
    parser.add_argument("--voice-wav", help="Input paced voice wav (or pre-mix voice stem for --analyze-only)")
    parser.add_argument("--timeline-ir", help="Timeline IR JSON containing tracks.sfx_events")
    parser.add_argument("--out-wav", help="Mastered output wav")
    parser.add_argument("--bed-name", default="subtle_bed", choices=["subtle_bed", "doc_bed", "variety_bed"])
    parser.add_argument("--bed-gain-db", type=float, default=-24.0)
    args = parser.parse_args()

    if args.analyze_only:
        if not args.mix_wav:
            raise SystemExit("--mix-wav is required when --analyze-only is set")
        report = analyze_audio_report(
            Path(args.mix_wav),
            voice_wav=Path(args.voice_wav) if args.voice_wav else None,
            bed_wav=Path(args.bed_wav) if args.bed_wav else None,
            aligned_json=Path(args.aligned_json) if args.aligned_json else None,
            snr_threshold_db=args.snr_threshold_db,
            dead_air_threshold_s=args.dead_air_threshold_s,
        )
        if args.audio_report_out:
            rp = Path(args.audio_report_out)
            rp.parent.mkdir(parents=True, exist_ok=True)
            rp.write_text(json.dumps(report, indent=2, allow_nan=False), encoding="utf-8")
        print(json.dumps(report, indent=2, allow_nan=False))
        return

    sfx_dir = Path(args.sfx_dir)
    if args.gen_sfx_only:
        files = generate_sfx_library(sfx_dir, force=args.force_sfx)
        print(f"[audio_master] Generated {len(files)} procedural SFX files in {sfx_dir}")
        return

    if not args.voice_wav or not args.out_wav:
        raise SystemExit("--voice-wav and --out-wav are required unless --gen-sfx-only or --analyze-only is set")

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
        aligned_json=Path(args.aligned_json) if args.aligned_json else None,
        audio_report_out=Path(args.audio_report_out) if args.audio_report_out else None,
    )
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
