#!/usr/bin/env python3
"""
Motion3D Render API · Stage 2 V2-B
Commercial-Safe Zero-PyAV ASR Word-Level Alignment + Silence/Breath Trimming + Tempo Remapping.

100% MIT / Apache-2.0 / BSD in-process stack (ZERO GPLv2+ PyAV `av`, ZERO `faster-whisper` import):
  - Audio PCM decoding via isolated external `ffmpeg` subprocess
  - 80-mel / 128-mel Slaney log-Mel spectrogram via pure NumPy
  - Whisper inference & native C++ DTW word-level timestamp alignment via `ctranslate2` (MIT) + `tokenizers` (Apache-2.0)

Produces:
  - <out_dir>/paced.mp4      (trimmed & tempo-adjusted video @ target fps, 48kHz stereo audio, when input has video)
  - <out_dir>/paced_audio.wav (clean 48kHz stereo PCM voice track for audio mastering)
  - <out_dir>/aligned.json   (exact remapped word_timings, segments, language, and EDL mapping)
"""

import argparse
import glob
import json
import math
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import ctranslate2
import numpy as np
from tokenizers import Tokenizer


SAMPLE_RATE = 16000
N_FFT = 400
HOP_LENGTH = 160
CHUNK_LENGTH = 30
N_SAMPLES = CHUNK_LENGTH * SAMPLE_RATE  # 480000
N_FRAMES = N_SAMPLES // HOP_LENGTH      # 3000
FRAMES_PER_SECOND = SAMPLE_RATE / HOP_LENGTH  # 100.0 (10ms per mel frame; 20ms per encoder frame)

REPO_MAP = {
    "tiny": "Systran/faster-whisper-tiny",
    "base": "Systran/faster-whisper-base",
    "small": "Systran/faster-whisper-small",
    "medium": "Systran/faster-whisper-medium",
    "large-v2": "Systran/faster-whisper-large-v2",
    "large-v3": "Systran/faster-whisper-large-v3",
}


def load_audio_16k(path: str) -> np.ndarray:
    proc = subprocess.run(
        [
            "ffmpeg", "-nostdin", "-v", "error", "-i", path,
            "-f", "f32le", "-ac", "1", "-ar", str(SAMPLE_RATE), "-"
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg audio decode failed: {proc.stderr.decode('utf-8', 'ignore')}")
    return np.frombuffer(proc.stdout, dtype=np.float32).copy()


def run_cmd(cmd: list[str]) -> str:
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"Command failed ({proc.returncode}): {' '.join(cmd)}\n{proc.stderr}")
    return proc.stdout


def probe_media(path: str) -> dict[str, Any]:
    out = run_cmd([
        "ffprobe", "-v", "error",
        "-show_entries", "format=duration:stream=codec_type,width,height,r_frame_rate,sample_rate",
        "-of", "json", path
    ])
    data = json.loads(out)
    duration = float(data["format"]["duration"])
    vstream = next((s for s in data["streams"] if s["codec_type"] == "video"), {})
    return {
        "duration": duration,
        "width": int(vstream.get("width", 0)),
        "height": int(vstream.get("height", 0)),
    }


def _slaney_mel_filters(n_mels: int = 80, n_fft: int = N_FFT, sr: int = SAMPLE_RATE) -> np.ndarray:
    """Exact Slaney-scale triangular Mel filterbank matching OpenAI Whisper."""
    f_min = 0.0
    f_max = sr / 2.0
    f_sp = 200.0 / 3.0
    min_log_hz = 1000.0
    min_log_mel = (min_log_hz - f_min) / f_sp
    logstep = math.log(6.4) / 27.0

    def hz_to_mel(hz: np.ndarray) -> np.ndarray:
        mel = (hz - f_min) / f_sp
        log_mask = hz >= min_log_hz
        mel = np.where(log_mask, min_log_mel + np.log(np.maximum(hz, min_log_hz) / min_log_hz) / logstep, mel)
        return mel

    def mel_to_hz(mel: np.ndarray) -> np.ndarray:
        hz = f_min + f_sp * mel
        log_mask = mel >= min_log_mel
        hz = np.where(log_mask, min_log_hz * np.exp(logstep * (mel - min_log_mel)), hz)
        return hz

    m_min = float(hz_to_mel(np.array([f_min]))[0])
    m_max = float(hz_to_mel(np.array([f_max]))[0])
    m_pts = np.linspace(m_min, m_max, n_mels + 2)
    f_pts = mel_to_hz(m_pts)

    n_freqs = n_fft // 2 + 1
    fft_freqs = np.linspace(0.0, f_max, n_freqs)
    f_diff = np.diff(f_pts)
    ramps = f_pts[:, None] - fft_freqs[None, :]

    weights = np.zeros((n_mels, n_freqs), dtype=np.float32)
    for i in range(n_mels):
        lower = -ramps[i] / f_diff[i]
        upper = ramps[i + 2] / f_diff[i + 1]
        weights[i] = np.maximum(0.0, np.minimum(lower, upper))
    # Slaney area normalization
    enorm = 2.0 / (f_pts[2 : n_mels + 2] - f_pts[:n_mels])
    weights *= enorm[:, None].astype(np.float32)
    return weights


def log_mel_spectrogram(audio: np.ndarray, n_mels: int = 80) -> np.ndarray:
    """Compute Whisper-compatible (n_mels, T) float32 log-Mel spectrogram in pure NumPy."""
    if audio.size == 0:
        return np.zeros((n_mels, N_FRAMES), dtype=np.float32)
    # Reflect pad by N_FFT // 2 on both sides (matches torch.stft center=True)
    pad = N_FFT // 2
    if audio.size <= pad:
        padded = np.pad(audio, (pad, pad), mode="constant")
    else:
        padded = np.pad(audio, (pad, pad), mode="reflect")
    # Frame using zero-copy strided view
    n_frames = 1 + (padded.shape[0] - N_FFT) // HOP_LENGTH
    shape = (n_frames, N_FFT)
    strides = (padded.strides[0] * HOP_LENGTH, padded.strides[0])
    frames = np.lib.stride_tricks.as_strided(padded, shape=shape, strides=strides)
    window = np.hanning(N_FFT + 1)[:-1].astype(np.float32)  # periodic Hann window
    stft = np.fft.rfft(frames * window[None, :], axis=-1)
    # Drop final frame to align exactly with Whisper's magnitudes[:, :-1]
    magnitudes = (np.abs(stft[:-1]) ** 2).T.astype(np.float32)
    mel_filters = _slaney_mel_filters(n_mels=n_mels)
    mel_spec = mel_filters @ magnitudes
    log_spec = np.log10(np.maximum(mel_spec, 1e-10))
    log_spec = np.maximum(log_spec, log_spec.max() - 8.0)
    log_spec = (log_spec + 4.0) / 4.0
    return log_spec.astype(np.float32)


def resolve_whisper_model_dir(model_size_or_path: str, allow_download: bool = False) -> Path:
    """Locate a local CTranslate2 Whisper model directory (HF_HOME / WHISPER_MODEL_DIR / explicit path)."""
    # 1. Explicit directory passed via --model or WHISPER_MODEL_DIR
    for candidate in [model_size_or_path, os.environ.get("WHISPER_MODEL_DIR", "")]:
        if candidate:
            p = Path(candidate).expanduser()
            if p.is_dir() and (p / "model.bin").exists() and (p / "tokenizer.json").exists():
                return p

    repo_id = REPO_MAP.get(model_size_or_path, model_size_or_path)
    hf_hub_slug = f"models--{repo_id.replace('/', '--')}"

    # 2. Search local HuggingFace hub caches (HF_HOME, HUGGINGFACE_HUB_CACHE, ~/.cache/huggingface)
    cache_roots = []
    if os.environ.get("HUGGINGFACE_HUB_CACHE"):
        cache_roots.append(Path(os.environ["HUGGINGFACE_HUB_CACHE"]).expanduser())
    if os.environ.get("HF_HOME"):
        hf_home = Path(os.environ["HF_HOME"]).expanduser()
        cache_roots.append(hf_home / "hub")
        cache_roots.append(hf_home)
    cache_roots.append(Path.home() / ".cache" / "huggingface" / "hub")

    for root in cache_roots:
        snap_dir = root / hf_hub_slug / "snapshots"
        if snap_dir.is_dir():
            snaps = sorted(
                [d for d in snap_dir.iterdir() if d.is_dir() and (d / "model.bin").exists() and (d / "tokenizer.json").exists()],
                key=lambda d: d.stat().st_mtime,
                reverse=True,
            )
            if snaps:
                return snaps[0]

    # 3. Optional download via Apache-2.0 huggingface_hub when explicitly enabled
    if allow_download:
        from huggingface_hub import snapshot_download
        local_dir = snapshot_download(
            repo_id=repo_id,
            allow_patterns=["config.json", "model.bin", "tokenizer.json", "vocabulary.*", "preprocessor_config.json"],
        )
        return Path(local_dir)

    raise FileNotFoundError(
        f"Local CTranslate2 Whisper model '{model_size_or_path}' ({repo_id}) not found in cache "
        f"(searched WHISPER_MODEL_DIR, HF_HOME, ~/.cache/huggingface/hub). "
        f"Pass --allow-download or pre-download with: "
        f"python3 -c \"from huggingface_hub import snapshot_download; snapshot_download('{repo_id}')\""
    )


def resolve_ct2_device(requested: str) -> tuple[str, str]:
    req = (requested or "auto").lower()
    if req == "auto":
        try:
            if ctranslate2.get_cuda_device_count() > 0:
                return "cuda", "float16"
        except Exception:
            pass
        return "cpu", "int8"
    if req == "cuda":
        return "cuda", "float16"
    return "cpu", "int8"


def _is_cjk_char(ch: str) -> bool:
    return "\u4e00" <= ch <= "\u9fff"


def _group_aligned_tokens_to_words(
    tokenizer: Tokenizer,
    token_ids: list[int],
    token_times: list[tuple[float, float]],
    token_probs: list[float],
    chunk_offset: float,
    chunk_end: float,
    segment_id: int,
) -> list[dict[str, Any]]:
    """Group Whisper BPE subword tokens into clean word spans (supporting Latin & CJK)."""
    if not token_ids:
        return []

    raw_pieces: list[tuple[str, float, float, float]] = []
    pending_ids: list[int] = []
    pending_s: float = 0.0
    pending_e: float = 0.0
    pending_probs: list[float] = []

    def flush_pending():
        if not pending_ids:
            return
        text = tokenizer.decode(pending_ids)
        if text:
            raw_pieces.append((text, pending_s, pending_e, float(np.mean(pending_probs)) if pending_probs else 0.9))
        pending_ids.clear()
        pending_probs.clear()

    # Decode UTF-8 multi-byte sequences safely (e.g. CJK characters split across 2-3 BPE bytes)
    for tid, (ts, te), prob in zip(token_ids, token_times, token_probs):
        if not pending_ids:
            pending_s = ts
        pending_ids.append(tid)
        pending_e = max(pending_e if len(pending_ids) > 1 else te, te)
        pending_probs.append(prob)
        decoded = tokenizer.decode(pending_ids)
        if "\ufffd" not in decoded:
            flush_pending()
    flush_pending()

    words: list[dict[str, Any]] = []
    cur_text = ""
    cur_start = 0.0
    cur_end = 0.0
    cur_probs: list[float] = []

    def push_word():
        nonlocal cur_text, cur_start, cur_end, cur_probs
        txt = cur_text.strip()
        if txt:
            s = max(chunk_offset, min(chunk_end, round(cur_start, 4)))
            e = max(s + 0.04, min(chunk_end, round(cur_end, 4)))
            words.append({
                "word": txt,
                "start": round(s, 4),
                "end": round(e, 4),
                "confidence": round(float(np.mean(cur_probs)) if cur_probs else 0.9, 4),
                "segment_id": segment_id,
            })
        cur_text = ""
        cur_probs = []

    for piece, ps, pe, prob in raw_pieces:
        if not piece:
            continue
        has_leading_space = piece[0].isspace()
        stripped = piece.strip()
        if not stripped:
            continue
        is_cjk = any(_is_cjk_char(ch) for ch in stripped)
        if is_cjk:
            # Flush any Latin word before CJK, then keep CJK phrases/chars cleanly timed
            if cur_text and not any(_is_cjk_char(ch) for ch in cur_text):
                push_word()
            if cur_text and len(cur_text) >= 2:
                push_word()
            if not cur_text:
                cur_start = ps
            cur_text += stripped
            cur_end = max(cur_end, pe) if cur_text else pe
            cur_probs.append(prob)
        else:
            # Latin/numeric word: start new word on leading space or after CJK
            if cur_text and (has_leading_space or any(_is_cjk_char(ch) for ch in cur_text)):
                push_word()
            if not cur_text:
                cur_start = ps
                cur_text = stripped
                cur_end = pe
            else:
                cur_text += stripped
                cur_end = max(cur_end, pe)
            cur_probs.append(prob)
    push_word()
    return words


def transcribe_words(
    input_media: str,
    model_size: str = "medium",
    language: str = "auto",
    device: str = "auto",
    allow_download: bool = False,
) -> tuple[list[dict], list[dict], str]:
    model_dir = resolve_whisper_model_dir(model_size, allow_download=allow_download)
    ct2_device, compute_type = resolve_ct2_device(device)

    intra_threads = max(2, min(8, os.cpu_count() or 4))
    model = ctranslate2.models.Whisper(
        str(model_dir),
        device=ct2_device,
        compute_type=compute_type,
        intra_threads=intra_threads,
    )
    tokenizer = Tokenizer.from_file(str(model_dir / "tokenizer.json"))

    # Inspect model config for n_mels (80 for v1/v2/medium, 128 for large-v3)
    n_mels = 80
    cfg_path = model_dir / "preprocessor_config.json"
    if cfg_path.exists():
        try:
            n_mels = int(json.loads(cfg_path.read_text(encoding="utf-8")).get("feature_size", 80))
        except Exception:
            n_mels = 80

    sot_id = tokenizer.token_to_id("<|startoftranscript|>")
    transcribe_id = tokenizer.token_to_id("<|transcribe|>")
    eot_id = tokenizer.token_to_id("<|endoftext|>")
    no_ts_id = tokenizer.token_to_id("<|notimestamps|>")
    ts_begin_id = tokenizer.token_to_id("<|0.00|>")
    if ts_begin_id is None:
        ts_begin_id = (no_ts_id + 1) if no_ts_id is not None else 50364

    audio = load_audio_16k(input_media)
    total_samples = len(audio)
    total_dur = total_samples / SAMPLE_RATE

    words: list[dict] = []
    segments: list[dict] = []
    detected_lang = language if language and language != "auto" else "en"
    seg_idx = 0

    pos = 0
    while pos < total_samples:
        chunk_offset = pos / SAMPLE_RATE
        chunk_audio = audio[pos : pos + N_SAMPLES]
        actual_samples = len(chunk_audio)
        actual_dur = actual_samples / SAMPLE_RATE
        actual_frames = min(N_FRAMES, max(1, int(math.ceil(actual_samples / HOP_LENGTH))))

        if actual_samples < N_SAMPLES:
            padded_chunk = np.zeros(N_SAMPLES, dtype=np.float32)
            padded_chunk[:actual_samples] = chunk_audio
        else:
            padded_chunk = chunk_audio

        mel = log_mel_spectrogram(padded_chunk, n_mels=n_mels)
        if mel.shape[1] < N_FRAMES:
            mel = np.pad(mel, ((0, 0), (0, N_FRAMES - mel.shape[1])), mode="constant")
        elif mel.shape[1] > N_FRAMES:
            mel = mel[:, :N_FRAMES]

        features = ctranslate2.StorageView.from_array(np.ascontiguousarray(mel[None, :, :]))
        encoder_out = model.encode(features)

        if pos == 0 and (not language or language == "auto"):
            lang_res = model.detect_language(encoder_out)[0]
            top_lang_tok = lang_res[0][0]  # e.g. "<|en|>" or "<|zh|>"
            detected_lang = top_lang_tok.replace("<|", "").replace("|>", "") or "en"

        lang_id = tokenizer.token_to_id(f"<|{detected_lang}|>")
        if lang_id is None:
            detected_lang = "en"
            lang_id = tokenizer.token_to_id("<|en|>")

        prompt = [sot_id, lang_id, transcribe_id]
        gen = model.generate(
            encoder_out,
            prompts=[prompt],
            beam_size=5,
            max_length=448,
            return_scores=True,
            suppress_blank=True,
        )[0]
        seq_ids = [int(t) for t in gen.sequences_ids[0] if int(t) != eot_id]

        # Split sequence into timestamped sub-segments using Whisper timestamp tokens (>= ts_begin_id)
        sub_segs: list[tuple[float, float, list[int]]] = []
        cur_start = 0.0
        cur_toks: list[int] = []
        for tid in seq_ids:
            if tid >= ts_begin_id:
                t_val = (tid - ts_begin_id) * 0.02
                if cur_toks:
                    sub_segs.append((cur_start, min(actual_dur, max(cur_start + 0.04, t_val)), cur_toks))
                    cur_toks = []
                cur_start = min(actual_dur, t_val)
            else:
                cur_toks.append(tid)
        if cur_toks:
            sub_segs.append((cur_start, actual_dur, cur_toks))

        # Collect all text tokens across this chunk for native CTranslate2 DTW alignment
        all_text_tokens = [tid for _, _, toks in sub_segs for tid in toks]
        aligned_pairs: list[tuple[int, int]] = []
        aligned_probs: list[float] = []
        if all_text_tokens:
            try:
                align_res = model.align(
                    encoder_out,
                    start_sequence=prompt,
                    text_tokens=[all_text_tokens],
                    num_frames=actual_frames,
                    median_filter_width=7,
                )[0]
                aligned_pairs = list(align_res.alignments)
                aligned_probs = [float(p) for p in align_res.text_token_probs]
            except Exception:
                aligned_pairs = []
                aligned_probs = []

        # Map each text token index -> (start_sec, end_sec) via DTW alignments (with monotonic fallback)
        tok_time_map: dict[int, list[float]] = {}
        for tok_i, frame_i in aligned_pairs:
            t_sec = chunk_offset + (frame_i * 0.02)
            tok_time_map.setdefault(int(tok_i), []).append(t_sec)

        cursor = 0
        for s_rel, e_rel, toks in sub_segs:
            seg_start = round(chunk_offset + s_rel, 4)
            seg_end = round(min(total_dur, chunk_offset + e_rel), 4)
            seg_text = tokenizer.decode(toks).strip()
            if not seg_text:
                cursor += len(toks)
                continue

            segments.append({
                "id": seg_idx,
                "start": seg_start,
                "end": max(seg_start + 0.04, seg_end),
                "text": seg_text,
            })

            seg_tok_times: list[tuple[float, float]] = []
            seg_tok_probs: list[float] = []
            seg_span = max(0.06, seg_end - seg_start)
            for k in range(len(toks)):
                g_idx = cursor + k
                pts = tok_time_map.get(g_idx)
                if pts:
                    ts = max(seg_start, min(seg_end, min(pts)))
                    te = max(ts + 0.04, min(seg_end, max(pts) + 0.04))
                else:
                    frac0 = k / max(1, len(toks))
                    frac1 = (k + 1) / max(1, len(toks))
                    ts = seg_start + frac0 * seg_span
                    te = seg_start + frac1 * seg_span
                seg_tok_times.append((ts, te))
                seg_tok_probs.append(aligned_probs[g_idx] if g_idx < len(aligned_probs) else 0.92)

            seg_words = _group_aligned_tokens_to_words(
                tokenizer,
                toks,
                seg_tok_times,
                seg_tok_probs,
                chunk_offset=seg_start,
                chunk_end=max(seg_start + 0.06, seg_end),
                segment_id=seg_idx,
            )
            words.extend(seg_words)
            cursor += len(toks)
            seg_idx += 1

        pos += N_SAMPLES

    # Enforce strict monotonicity across all words
    prev_end = 0.0
    for w in words:
        if w["start"] < prev_end:
            w["start"] = round(prev_end, 4)
        if w["end"] <= w["start"]:
            w["end"] = round(min(total_dur, w["start"] + 0.05), 4)
        prev_end = w["end"]

    return words, segments, detected_lang


def build_edl(
    words: list[dict],
    total_duration: float,
    trim_silences: bool = True,
    max_pause: float = 0.26,
    pad_pre: float = 0.08,
    pad_post: float = 0.12,
    lead_pad: float = 0.12,
    tail_pad: float = 0.25,
) -> list[tuple[float, float]]:
    if not trim_silences or not words:
        return [(0.0, total_duration)]

    intervals: list[list[float]] = []
    for i, w in enumerate(words):
        s = max(0.0, w["start"] - (lead_pad if i == 0 else pad_pre))
        e = min(total_duration, w["end"] + (tail_pad if i == len(words) - 1 else pad_post))
        if not intervals:
            intervals.append([s, e])
        else:
            prev_s, prev_e = intervals[-1]
            if s - prev_e <= max_pause:
                intervals[-1][1] = max(prev_e, e)
            else:
                intervals.append([s, e])

    return [(round(s, 4), round(e, 4)) for s, e in intervals if e - s > 0.05]


def remap_time(raw_t: float, edl: list[tuple[float, float]], tempo: float) -> float:
    acc = 0.0
    for s, e in edl:
        if raw_t <= s:
            return acc / tempo
        if s <= raw_t <= e:
            return (acc + (raw_t - s)) / tempo
        acc += (e - s)
    return acc / tempo


def render_paced_media(
    input_media: str,
    has_video: bool,
    edl: list[tuple[float, float]],
    tempo: float,
    target_fps: int,
    out_mp4: str,
    out_wav: str,
) -> float:
    a_filters = []
    for i, (s, e) in enumerate(edl):
        a_filters.append(f"[0:a]atrim=start={s:.4f}:end={e:.4f},asetpts=PTS-STARTPTS,atempo={tempo:.6f}[a{i}]")
    n = len(edl)

    if not has_video:
        fc_parts = list(a_filters)
        if n > 1:
            prev = "[a0]"
            for i in range(1, n):
                out_lbl = f"[ax{i}]" if i < n - 1 else "[acat]"
                fc_parts.append(f"{prev}[a{i}]acrossfade=d=0.010:c1=tri:c2=tri{out_lbl}")
                prev = out_lbl
            fc_parts.append("[acat]aresample=48000[aout]")
        else:
            fc_parts.append("[a0]aresample=48000[aout]")
        run_cmd([
            "ffmpeg", "-y", "-i", input_media,
            "-filter_complex", ";".join(fc_parts),
            "-map", "[aout]",
            "-c:a", "pcm_s24le", "-ar", "48000", "-ac", "2",
            out_wav
        ])
        return probe_media(out_wav)["duration"]

    v_filters = []
    v_labels = []
    for i, (s, e) in enumerate(edl):
        v_filters.append(f"[0:v]trim=start={s:.4f}:end={e:.4f},setpts=(PTS-STARTPTS)/{tempo:.6f}[v{i}]")
        v_labels.append(f"[v{i}]")

    fc_parts = v_filters + a_filters
    if n > 1:
        fc_parts.append(f"{''.join(v_labels)}concat=n={n}:v=1:a=0[vcat]")
        prev = "[a0]"
        for i in range(1, n):
            out_lbl = f"[ax{i}]" if i < n - 1 else "[acat]"
            fc_parts.append(f"{prev}[a{i}]acrossfade=d=0.010:c1=tri:c2=tri{out_lbl}")
            prev = out_lbl
        fc_parts.append(f"[vcat]fps={target_fps},format=yuv420p[vout]")
        fc_parts.append("[acat]aresample=48000,asplit=2[a_mp4][a_wav]")
    else:
        fc_parts.append(f"[v0]fps={target_fps},format=yuv420p[vout]")
        fc_parts.append("[a0]aresample=48000,asplit=2[a_mp4][a_wav]")

    run_cmd([
        "ffmpeg", "-y", "-i", input_media,
        "-filter_complex", ";".join(fc_parts),
        "-map", "[vout]", "-map", "[a_mp4]",
        "-c:v", "libx264", "-crf", "14", "-preset", "veryfast",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
        out_mp4,
        "-map", "[a_wav]",
        "-c:a", "pcm_s24le", "-ar", "48000", "-ac", "2",
        out_wav
    ])

    return probe_media(out_mp4)["duration"]


def main():
    parser = argparse.ArgumentParser(description="Zero-PyAV CTranslate2 ASR word-level alignment + pacing pipeline")
    parser.add_argument("--input", required=True, help="Input raw mp4 or wav/mp3 audio path")
    parser.add_argument("--out-dir", required=True, help="Output directory for aligned artifacts")
    parser.add_argument("--model", default="medium", help="Whisper CTranslate2 model size (base/small/medium) or local dir")
    parser.add_argument("--device", default="auto", choices=["auto", "cpu", "cuda"], help="CTranslate2 device (auto/cpu/cuda)")
    parser.add_argument("--language", default="auto", help="Language code (auto/en/zh/...)")
    parser.add_argument("--allow-download", action="store_true", help="Allow downloading model via huggingface_hub if missing locally")
    parser.add_argument("--fps", type=int, default=30)
    parser.add_argument("--trim-silences", action="store_true", help="Trim dead pauses > max-pause")
    parser.add_argument("--max-pause", type=float, default=0.26)
    parser.add_argument("--pad-pre", type=float, default=0.07)
    parser.add_argument("--pad-post", type=float, default=0.10)
    parser.add_argument("--lead-pad", type=float, default=0.10)
    parser.add_argument("--tail-pad", type=float, default=0.22)
    parser.add_argument("--tempo", type=float, default=1.0, help="Pitch-preserving tempo multiplier (e.g. 1.05)")
    args = parser.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    meta = probe_media(args.input)
    print(f"[asr_align] Input: {args.input} ({meta['width']}x{meta['height']}, {meta['duration']:.3f}s)")

    raw_words, raw_segments, detected_lang = transcribe_words(
        args.input,
        model_size=args.model,
        language=args.language,
        device=args.device,
        allow_download=args.allow_download,
    )
    print(f"[asr_align] Transcribed {len(raw_words)} words across {len(raw_segments)} segments (lang={detected_lang})")

    edl = build_edl(
        raw_words,
        total_duration=meta["duration"],
        trim_silences=args.trim_silences,
        max_pause=args.max_pause,
        pad_pre=args.pad_pre,
        pad_post=args.pad_post,
        lead_pad=args.lead_pad,
        tail_pad=args.tail_pad,
    )
    kept_raw_dur = sum(e - s for s, e in edl)
    print(f"[asr_align] EDL has {len(edl)} segment(s), raw kept={kept_raw_dur:.3f}s, tempo={args.tempo:.3f}x -> est={kept_raw_dur/args.tempo:.3f}s")

    paced_mp4 = str(out_dir / "paced.mp4")
    paced_wav = str(out_dir / "paced_audio.wav")
    has_video = meta["width"] > 0 and meta["height"] > 0
    paced_duration = render_paced_media(
        args.input, has_video, edl, args.tempo, args.fps, paced_mp4, paced_wav
    )

    remapped_words = []
    for w in raw_words:
        ns = round(remap_time(w["start"], edl, args.tempo), 4)
        ne = round(remap_time(w["end"], edl, args.tempo), 4)
        if ne <= ns:
            ne = round(ns + 0.05, 4)
        remapped_words.append({
            "word": w["word"],
            "start": ns,
            "end": min(ne, round(paced_duration, 4)),
            "confidence": w["confidence"],
            "segment_id": w["segment_id"],
            "raw_start": w["start"],
            "raw_end": w["end"],
        })

    remapped_segments = []
    for seg in raw_segments:
        remapped_segments.append({
            "id": seg["id"],
            "start": round(remap_time(seg["start"], edl, args.tempo), 4),
            "end": min(round(remap_time(seg["end"], edl, args.tempo), 4), round(paced_duration, 4)),
            "text": seg["text"],
        })

    payload = {
        "source_raw": os.path.abspath(args.input),
        "paced_video": os.path.abspath(paced_mp4) if has_video else None,
        "paced_audio": os.path.abspath(paced_wav),
        "language": detected_lang,
        "raw_duration": round(meta["duration"], 4),
        "duration": round(paced_duration, 4),
        "fps": args.fps,
        "tempo_factor": args.tempo,
        "trim_silences": args.trim_silences,
        "edl": [{"src_start": s, "src_end": e} for s, e in edl],
        "words": remapped_words,
        "word_timings": remapped_words,
        "segments": remapped_segments,
    }

    aligned_path = out_dir / "aligned.json"
    aligned_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"[asr_align] Wrote {aligned_path} (final duration={paced_duration:.3f}s, lang={detected_lang})")
    print("[asr_align] Transcript:", " ".join(w["word"] for w in remapped_words))


if __name__ == "__main__":
    main()
