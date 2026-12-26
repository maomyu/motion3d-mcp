import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const MCP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AUDIO_MASTER_PY = path.join(MCP_ROOT, "pipeline", "audio_master.py");

test("audio_master.py blind acoustic audit (audio-report): pass clean speech, catch MASKED, clicks, dead_air_holes, harshness_2k_5k, tail_clip & pure-numpy fallback without scipy", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-audio-qa-"));
  const pyTestScript = `
import json, math, sys, wave
from pathlib import Path
import numpy as np

# Verify graceful degradation when scipy is completely absent
sys.modules["scipy"] = None
sys.modules["scipy.io"] = None
sys.modules["scipy.signal"] = None

sys.path.insert(0, ${JSON.stringify(path.join(MCP_ROOT, "pipeline"))})
import audio_master

assert audio_master.HAS_SCIPY is False, "Expected pure-numpy fallback when scipy is unavailable"

SR = 48000
tmp = Path(${JSON.stringify(tmpDir)})

def write_stereo_wav(path: Path, arr: np.ndarray):
    arr = np.asarray(arr, dtype=np.float32)
    if arr.ndim == 1:
        arr = np.stack([arr, arr], axis=1)
    pcm = (np.clip(arr, -1.0, 1.0) * 32767.0).astype("<i2")
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())

def make_voice_phrase(dur_s=4.5):
    n = int(SR * dur_s)
    t = np.linspace(0, dur_s, n, endpoint=False)
    # Warm fundamental + 2nd/3rd harmonics (voice-like 180Hz-720Hz, low 2-5kHz)
    sig = (
        0.18 * np.sin(2 * np.pi * 180.0 * t)
        + 0.11 * np.sin(2 * np.pi * 360.0 * t)
        + 0.06 * np.sin(2 * np.pi * 620.0 * t)
        + 0.02 * np.sin(2 * np.pi * 1200.0 * t)
    )
    # Two clear phrases: [0.3..1.9] and [2.3..4.0] with gentle cosine fades and clean ending
    env = np.zeros(n, dtype=np.float64)
    for a, b in [(0.3, 1.9), (2.3, 4.0)]:
        ia, ib = int(a * SR), int(b * SR)
        m = ib - ia
        e = np.ones(m, dtype=np.float64)
        fade = min(int(0.06 * SR), m // 4)
        e[:fade] = 0.5 * (1 - np.cos(np.pi * np.linspace(0, 1, fade)))
        e[-fade:] = 0.5 * (1 + np.cos(np.pi * np.linspace(0, 1, fade)))
        env[ia:ib] = e
    return (sig * env).astype(np.float32)

# 1. Clean broadcast speech + subtle bed -> status == "pass"
voice = make_voice_phrase(4.5)
t45 = np.linspace(0, 4.5, len(voice), endpoint=False)
quiet_bed = (0.015 * np.sin(2 * np.pi * 110.0 * t45)).astype(np.float32)
# Fade out bed cleanly over last 0.25s
fo = int(0.25 * SR)
quiet_bed[-fo:] *= np.linspace(1.0, 0.0, fo, dtype=np.float32)
clean_mix = voice + quiet_bed

aligned = {
    "segments": [
        {"start": 0.3, "end": 1.9, "text": "Build interactive 3D websites fast."},
        {"start": 2.3, "end": 4.0, "text": "Render broadcast videos locally."},
    ]
}
aligned_path = tmp / "aligned.json"
aligned_path.write_text(json.dumps(aligned), encoding="utf-8")

p_clean_v = tmp / "clean_voice.wav"
p_clean_b = tmp / "clean_bed.wav"
p_clean_m = tmp / "clean_mix.wav"
write_stereo_wav(p_clean_v, voice)
write_stereo_wav(p_clean_b, quiet_bed)
write_stereo_wav(p_clean_m, clean_mix)

r_clean = audio_master.analyze_audio_report(
    p_clean_m, voice_wav=p_clean_v, bed_wav=p_clean_b, aligned_json=aligned_path
)
assert r_clean["status"] == "pass", f"Expected clean pass, got: {json.dumps(r_clean, indent=2)}"
assert r_clean["speech_masking"]["masked_count"] == 0
assert r_clean["clicks"]["count"] == 0
assert r_clean["dead_air_holes"]["count"] == 0
assert r_clean["harshness_2k_5k"]["status"] == "pass"
assert r_clean["tail_clip"]["detected"] is False
assert len(r_clean["recommendations"]) == 0

# 2. Loud music bed masking voice -> MASKED (< 6.0 dB SNR)
loud_bed = (0.24 * np.sin(2 * np.pi * 130.0 * t45)).astype(np.float32)
loud_bed[-fo:] *= np.linspace(1.0, 0.0, fo, dtype=np.float32)
masked_mix = voice + loud_bed
p_loud_b = tmp / "loud_bed.wav"
p_masked_m = tmp / "masked_mix.wav"
write_stereo_wav(p_loud_b, loud_bed)
write_stereo_wav(p_masked_m, masked_mix)

r_masked = audio_master.analyze_audio_report(
    p_masked_m, voice_wav=p_clean_v, bed_wav=p_loud_b, aligned_json=aligned_path
)
assert r_masked["status"] == "fail"
assert r_masked["speech_masking"]["status"] == "fail"
assert r_masked["speech_masking"]["masked_count"] == 2
assert all(seg["status"] == "MASKED" and seg["suggested_bed_cut_db"] >= 3.0 for seg in r_masked["speech_masking"]["masked_segments"])
assert any("masked" in rec.lower() for rec in r_masked["recommendations"])

# 3. Injected transient click + digital hard clip -> clicks detected
click_mix = clean_mix.copy()
click_mix[int(1.0 * SR)] = 0.90  # sharp single-sample click pop
click_mix[int(2.8 * SR) : int(2.8 * SR) + 8] = 1.0  # digital clip burst
p_click = tmp / "click_mix.wav"
write_stereo_wav(p_click, click_mix)
r_click = audio_master.analyze_audio_report(p_click, voice_wav=p_clean_v, bed_wav=p_clean_b, aligned_json=aligned_path)
assert r_click["status"] == "fail"
assert r_click["clicks"]["transient_click_count"] >= 1
assert r_click["clicks"]["digital_clip_count"] >= 1
assert r_click["clicks"]["count"] >= 2

# 4. Injected 2.5s internal silence hole -> dead_air_holes detected
n_da = int(SR * 5.0)
t_da = np.linspace(0, 5.0, n_da, endpoint=False)
da_sig = np.zeros(n_da, dtype=np.float32)
for a, b in [(0.2, 1.0), (3.5, 4.4)]:
    ia, ib = int(a * SR), int(b * SR)
    m = ib - ia
    fade = int(0.05 * SR)
    e = np.ones(m)
    e[:fade] = np.linspace(0, 1, fade)
    e[-fade:] = np.linspace(1, 0, fade)
    da_sig[ia:ib] = (0.20 * np.sin(2 * np.pi * 220.0 * t_da[ia:ib]) * e).astype(np.float32)
p_da = tmp / "dead_air.wav"
write_stereo_wav(p_da, da_sig)
r_da = audio_master.analyze_audio_report(p_da)
assert r_da["status"] == "fail"
assert r_da["dead_air_holes"]["count"] == 1
assert r_da["dead_air_holes"]["holes"][0]["duration_s"] >= 2.3

# 5. Harsh 3.2 kHz resonance -> harshness_2k_5k == "warn"
harsh_sig = (
    0.04 * np.sin(2 * np.pi * 240.0 * t45)
    + 0.22 * np.sin(2 * np.pi * 3200.0 * t45)
    + 0.14 * np.sin(2 * np.pi * 4100.0 * t45)
).astype(np.float32)
harsh_sig[-fo:] *= np.linspace(1.0, 0.0, fo, dtype=np.float32)
p_harsh = tmp / "harsh.wav"
write_stereo_wav(p_harsh, harsh_sig)
r_harsh = audio_master.analyze_audio_report(p_harsh)
assert r_harsh["harshness_2k_5k"]["status"] == "warn"
assert r_harsh["harshness_2k_5k"]["ratio_2k_5k"] > 0.45
assert r_harsh["status"] == "warn"

# 6. Hard-cut unfaded ending -> tail_clip detected
tail_sig = (0.25 * np.sin(2 * np.pi * 220.0 * np.linspace(0, 2.0, int(SR * 2.0), endpoint=False))).astype(np.float32)
p_tail = tmp / "tail_clip.wav"
write_stereo_wav(p_tail, tail_sig)
r_tail = audio_master.analyze_audio_report(p_tail)
assert r_tail["status"] == "fail"
assert r_tail["tail_clip"]["detected"] is True
assert r_tail["tail_clip"]["tail_80ms_dbfs"] > -28.0

# 7. Cross-duration mix (2.0s) + shorter voice (1.0s) with out-of-range speech segment -> strict JSON (no NaN/Inf)
def write_mono_wav(path: Path, arr: np.ndarray):
    arr = np.asarray(arr, dtype=np.float32).reshape(-1)
    pcm = (np.clip(arr, -1.0, 1.0) * 32767.0).astype("<i2")
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())

t2s = np.linspace(0, 2.0, int(SR * 2.0), endpoint=False)
t1s = np.linspace(0, 1.0, int(SR * 1.0), endpoint=False)
mix2s = (0.15 * np.sin(2 * np.pi * 220.0 * t2s)).astype(np.float32)
mix2s[-int(0.1 * SR):] *= np.linspace(1.0, 0.0, int(0.1 * SR), dtype=np.float32)
voice1s = (0.15 * np.sin(2 * np.pi * 220.0 * t1s)).astype(np.float32)
p_mix2s = tmp / "mix2s.wav"
p_voice1s = tmp / "voice1s.wav"
p_mono = tmp / "mono_clean.wav"
write_stereo_wav(p_mix2s, mix2s)
write_stereo_wav(p_voice1s, voice1s)
write_mono_wav(p_mono, mix2s)

r_xlen = audio_master.analyze_audio_report(
    p_mix2s, voice_wav=p_voice1s, speech_segments=[{"start": 1.2, "end": 1.8, "text": "Out of range"}]
)
# Must serialize strictly with allow_nan=False (RFC 8259 compliant)
json.dumps(r_xlen, allow_nan=False)
assert r_xlen["speech_masking"]["segments_checked"] == 0
assert r_xlen["speech_masking"]["min_snr_db"] is None

# 8. Mono WAV accurately reports channels == 1 while stereo reports channels == 2
r_mono = audio_master.analyze_audio_report(p_mono)
json.dumps(r_mono, allow_nan=False)
assert r_mono["channels"] == 1, f"Expected mono channels=1, got {r_mono['channels']}"
assert r_clean["channels"] == 2, f"Expected stereo channels=2, got {r_clean['channels']}"

# 9. No-scipy procedural SFX synthesis fallback runs without crashing
sfx_tmp = tmp / "sfx_no_scipy"
sfx_files = audio_master.generate_sfx_library(sfx_tmp, force=True)
assert len(sfx_files) >= 10 and (sfx_tmp / "whip_whoosh.wav").exists()

print(json.dumps({
    "ok": True,
    "clean_status": r_clean["status"],
    "masked_count": r_masked["speech_masking"]["masked_count"],
    "clicks_count": r_click["clicks"]["count"],
    "dead_air_count": r_da["dead_air_holes"]["count"],
    "harsh_ratio": r_harsh["harshness_2k_5k"]["ratio_2k_5k"],
    "tail_clip": r_tail["tail_clip"]["detected"],
    "mono_channels": r_mono["channels"],
    "stereo_channels": r_clean["channels"],
    "sfx_no_scipy_count": len(sfx_files),
}, allow_nan=False))
`;

  try {
    const out = execFileSync("python3", ["-c", pyTestScript], { encoding: "utf8" }).trim();
    const parsed = JSON.parse(out.split("\n").pop());
    assert.equal(parsed.ok, true);
    assert.equal(parsed.clean_status, "pass");
    assert.equal(parsed.masked_count, 2);
    assert.ok(parsed.clicks_count >= 2);
    assert.equal(parsed.dead_air_count, 1);
    assert.ok(parsed.harsh_ratio > 0.45);
    assert.equal(parsed.tail_clip, true);

    // Also verify standalone CLI `--analyze-only` + `--audio-report-out`
    const outReportPath = path.join(tmpDir, "cli_audio_report.json");
    const cliStdout = execFileSync(
      "python3",
      [
        AUDIO_MASTER_PY,
        "--analyze-only",
        "--mix-wav",
        path.join(tmpDir, "masked_mix.wav"),
        "--voice-wav",
        path.join(tmpDir, "clean_voice.wav"),
        "--bed-wav",
        path.join(tmpDir, "loud_bed.wav"),
        "--aligned-json",
        path.join(tmpDir, "aligned.json"),
        "--audio-report-out",
        outReportPath,
      ],
      { encoding: "utf8" }
    );
    const cliReport = JSON.parse(cliStdout);
    assert.equal(cliReport.status, "fail");
    assert.equal(cliReport.speech_masking.masked_count, 2);
    assert.equal(fs.existsSync(outReportPath), true);
    const fileReport = JSON.parse(fs.readFileSync(outReportPath, "utf8"));
    assert.equal(fileReport.status, "fail");

    // Also test mix-only + aligned.json mode (no separate stems) & full FFmpeg master_audio() pipeline
    const mixOnlyOut = execFileSync(
      "python3",
      [
        AUDIO_MASTER_PY,
        "--analyze-only",
        "--mix-wav",
        path.join(tmpDir, "masked_mix.wav"),
        "--aligned-json",
        path.join(tmpDir, "aligned.json"),
      ],
      { encoding: "utf8" }
    );
    const mixOnlyReport = JSON.parse(mixOnlyOut);
    assert.equal(mixOnlyReport.speech_masking.mode, "mix_with_alignment");
    assert.equal(mixOnlyReport.speech_masking.status, "fail");
    assert.ok(mixOnlyReport.speech_masking.masked_count >= 1);

    const masteredWav = path.join(tmpDir, "mastered.wav");
    const masteredReportPath = path.join(tmpDir, "mastered_report.json");
    const masterOut = execFileSync(
      "python3",
      [
        AUDIO_MASTER_PY,
        "--voice-wav",
        path.join(tmpDir, "clean_voice.wav"),
        "--out-wav",
        masteredWav,
        "--sfx-dir",
        path.join(MCP_ROOT, "assets", "sfx"),
        "--aligned-json",
        path.join(tmpDir, "aligned.json"),
        "--audio-report-out",
        masteredReportPath,
      ],
      { encoding: "utf8" }
    );
    assert.equal(fs.existsSync(masteredWav), true);
    assert.equal(fs.existsSync(masteredReportPath), true);
    const masterReport = JSON.parse(fs.readFileSync(masteredReportPath, "utf8"));
    assert.equal(masterReport.status, "pass", `Clean mastered broadcast mix must pass audio_report: ${JSON.stringify(masterReport)}`);
    assert.equal(masterReport.speech_masking.masked_count, 0);
    assert.equal(masterReport.clicks.count, 0);
    assert.equal(masterReport.dead_air_holes.count, 0);
    assert.equal(masterReport.tail_clip.detected, false);
    assert.ok(masterOut.includes('"audio_report"'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
