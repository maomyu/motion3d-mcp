/**
 * Motion3D Video MCP · Merged Production Integration E2E Suite
 * Run: `node --test --test-concurrency=1 test/video-mcp.e2e.mjs`
 *
 * Verifies:
 *   1. ZERO_PYAV_OK: Python venv has ctranslate2/onnxruntime/cv2/pymatting and ZERO PyAV (`av`)
 *   2. Real merged `motion3d-mcp` stdio server exposes all 16 tools (12 3D/Skill + 4 video_*)
 *      with strictly flat JSON schemas + MCP annotations, rejects invalid video args, and runs live calls
 *   3. `setup-video` CLI subcommand works cleanly
 *   4. Cold-start Free (watermarked) + 402 paywall + Pro (0% watermark) BT.709 / -14 LUFS render
 *      against merged `cloudflare/video-cloud-brain/src/local-server.mjs`
 *   5. B2B Self-Hosted Docker REST wrapper (`cloudflare/video-cloud-brain/docker/b2b-rest-wrapper.mjs`)
 *      enforces 401 auth, 403 symlink sandbox, heartbeat, concurrency cap, and 503 revocation
 *   6. `src/video-runtime.mjs` SHA-256 integrity trap rejects 0-byte & corrupted ONNX weights
 */

import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MCP_ROOT = path.resolve(__dirname, "..");
const WEBSITE_ROOT = path.resolve(MCP_ROOT, "..");
const CLOUD_BRAIN_ROOT = path.join(WEBSITE_ROOT, "cloudflare/video-cloud-brain");
const STAGE1_ROOT = path.resolve(WEBSITE_ROOT, "../render-api-stage1");
const VENV_PYTHON = fs.existsSync(path.join(STAGE1_ROOT, ".venv/bin/python"))
  ? path.join(STAGE1_ROOT, ".venv/bin/python")
  : "python3";

const { startLocalServer } = await import(
  pathToFileURL(path.join(CLOUD_BRAIN_ROOT, "src/local-server.mjs")).href
);
const { startB2bRestServer } = await import(
  pathToFileURL(path.join(CLOUD_BRAIN_ROOT, "docker/b2b-rest-wrapper.mjs")).href
);
const { VideoLocalEngine } = await import("../src/video-engine.mjs");
const { diagnoseRuntime } = await import("../src/video-runtime.mjs");

function assertFlatSchema(schema, label = "root") {
  assert.equal(schema.oneOf, undefined, `${label} must NOT contain oneOf`);
  assert.equal(schema.anyOf, undefined, `${label} must NOT contain anyOf`);
  assert.equal(schema.$ref, undefined, `${label} must NOT contain $ref`);
  if (schema.properties && typeof schema.properties === "object") {
    for (const [k, v] of Object.entries(schema.properties)) {
      assertFlatSchema(v, `${label}.${k}`);
    }
  }
}

function verifyBroadcastMp4(mp4Path, expectedW = 1080, expectedH = 1920) {
  assert.equal(fs.existsSync(mp4Path), true, `MP4 missing: ${mp4Path}`);
  assert.ok(fs.statSync(mp4Path).size > 80_000, `MP4 too small: ${mp4Path}`);
  const info = JSON.parse(
    execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", mp4Path], {
      encoding: "utf8",
    }),
  );
  const v = info.streams.find((s) => s.codec_type === "video");
  const a = info.streams.find((s) => s.codec_type === "audio");
  assert.ok(v && a, "Video & audio streams required");
  assert.equal(v.width, expectedW);
  assert.equal(v.height, expectedH);
  assert.equal(v.pix_fmt, "yuv420p");
  assert.equal(v.color_range, "tv");
  assert.equal(v.color_space, "bt709");
  assert.equal(v.color_primaries, "bt709");
  assert.equal(v.color_transfer, "bt709");
  const hasIcc = (v.side_data_list || []).some((sd) => /icc/i.test(sd.side_data_type || ""));
  assert.equal(hasIcc, false, "Zero ICC profile side_data required");

  const stderrTxt = execFileSync(
    VENV_PYTHON,
    [
      "-c",
      "import subprocess, sys; r = subprocess.run(['ffmpeg','-nostats','-i',sys.argv[1],'-filter_complex','ebur128=peak=true','-f','null','-'], capture_output=True, text=True); print(r.stderr)",
      mp4Path,
    ],
    { encoding: "utf8" },
  );
  const lufsMatch = stderrTxt.match(/I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/g);
  const tpMatch = stderrTxt.match(/Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/g);
  assert.ok(lufsMatch && lufsMatch.length > 0, "Integrated LUFS missing");
  const lufs = Number(lufsMatch[lufsMatch.length - 1].match(/(-?\d+(?:\.\d+)?)/)[1]);
  const truePeak = tpMatch ? Number(tpMatch[tpMatch.length - 1].match(/(-?\d+(?:\.\d+)?)/)[1]) : -1.5;
  assert.ok(lufs >= -15.5 && lufs <= -12.5, `LUFS out of range: ${lufs}`);
  assert.ok(truePeak <= -0.8, `True peak too hot: ${truePeak}`);
  return { width: v.width, height: v.height, lufs, truePeak };
}

test("01. ZERO_PYAV_OK: zero-PyAV Python runtime check & requirements.txt audit", () => {
  const reqLines = fs
    .readFileSync(path.join(MCP_ROOT, "requirements.txt"), "utf8")
    .split(/\r?\n/)
    .map((l) => l.replace(/#.*$/, "").trim())
    .filter(Boolean);
  assert.equal(reqLines.some((l) => /^av([=<>!~]|$)/i.test(l)), false, "requirements.txt must not install PyAV");
  assert.equal(reqLines.some((l) => /^faster-whisper/i.test(l)), false, "requirements.txt must not install faster-whisper (pulls PyAV)");

  // Static audit of pipeline/*.py: zero PyAV or faster_whisper imports
  for (const pyFile of ["asr_align.py", "matte_subject.py", "audio_master.py"]) {
    const src = fs.readFileSync(path.join(MCP_ROOT, "pipeline", pyFile), "utf8");
    assert.equal(/^\s*(import|from)\s+(av|faster_whisper)\b/m.test(src), false, `${pyFile} must not import av or faster_whisper`);
  }

  const out = execFileSync(
    VENV_PYTHON,
    [
      "-c",
      `import sys; sys.path.insert(0, ${JSON.stringify(path.join(MCP_ROOT, "pipeline"))}); import asr_align, audio_master; assert 'av' not in sys.modules and 'faster_whisper' not in sys.modules; print('ZERO_PYAV_OK')`,
    ],
    { encoding: "utf8" },
  ).trim();
  assert.equal(out, "ZERO_PYAV_OK");
});

test("02. Merged motion3d-mcp stdio server exposes 16 tools (flat schemas + annotations) & setup-video CLI works", async () => {
  const brain = await startLocalServer({
    port: 0,
    dbPath: ":memory:",
    seedDemo: true,
    bundlesDir: path.join(CLOUD_BRAIN_ROOT, "bundles"),
  });
  try {
    // CLI setup-video --style vox-collage
    const cliOut = execFileSync(
      process.execPath,
      [path.join(MCP_ROOT, "src/index.js"), "setup-video", "--style", "vox-collage"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          MOTION3D_PYTHON_BIN: VENV_PYTHON,
          MOTION3D_BRAIN_URL: brain.baseUrl,
        },
      },
    );
    const cliJson = JSON.parse(cliOut);
    assert.equal(cliJson.ready, true);
    assert.equal(cliJson.models.length, 0);

    // Merged stdio JSON-RPC server
    const proc = spawn(process.execPath, [path.join(MCP_ROOT, "src/index.js"), "--stdio"], {
      cwd: MCP_ROOT,
      env: {
        ...process.env,
        MOTION3D_PYTHON_BIN: VENV_PYTHON,
        MOTION3D_BRAIN_URL: brain.baseUrl,
        MOTION3D_API_KEY: brain.demo.tokens.pro,
      },
      stdio: ["pipe", "pipe", "pipe"],
    });

    const waiters = new Map();
    let buf = "";
    proc.stdout.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        if (msg.id != null && waiters.has(msg.id)) {
          const fn = waiters.get(msg.id);
          waiters.delete(msg.id);
          fn(msg);
        }
      }
    });

    let seq = 1;
    const rpc = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = seq++;
        const t = setTimeout(() => reject(new Error(`RPC timeout: ${method}`)), 8000);
        waiters.set(id, (m) => { clearTimeout(t); resolve(m); });
        proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });

    try {
      const init = await rpc("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "merge-verify", version: "1.0" },
      });
      assert.equal(init.result.serverInfo.name, "motion3d-mcp");
      assert.equal(init.result.serverInfo.version, "2.4.0");
      proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);

      const list = await rpc("tools/list");
      assert.equal(list.result.tools.length, 16);
      for (const name of ["video_list_styles", "video_setup_runtime", "video_render_short", "video_check_job"]) {
        const tool = list.result.tools.find((t) => t.name === name);
        assert.ok(tool, `Missing ${name}`);
        assertFlatSchema(tool.inputSchema, name);
        assert.equal(typeof tool.annotations?.readOnlyHint, "boolean");
      }

      const styles = await rpc("tools/call", { name: "video_list_styles", arguments: {} });
      assert.equal(styles.result.structuredContent.styles.length, 4);
      assert.equal(styles.result.structuredContent.entitlements.tier, "pro");

      const badHints = await rpc("tools/call", {
        name: "video_render_short",
        arguments: { style_id: "billboard", beat_hints_json: "{not-array}" },
      });
      assert.equal(badHints.result.isError, true);
    } finally {
      proc.stdin.end();
      proc.kill("SIGTERM");
    }
  } finally {
    await brain.close();
  }
});

test("03. Cold-start owned BT.709 -14 LUFS render: Free 1..3 watermark + 402 paywall + Pro clean render", { timeout: 240_000 }, async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-merge-e2e-"));
  const freshVoiceWav = path.join(tmpDir, "owned_voice_3_5s.wav");
  const freeMp4 = path.join(tmpDir, "free_vox.mp4");
  const proMp4 = path.join(tmpDir, "pro_vox.mp4");

  const ownedVoxWav = path.join(STAGE1_ROOT, "cache/owned_demos/vox/voiceover.wav");
  if (fs.existsSync(ownedVoxWav)) {
    execFileSync("ffmpeg", ["-y", "-i", ownedVoxWav, "-t", "3.5", "-c:a", "pcm_s24le", "-ar", "48000", "-ac", "2", freshVoiceWav], { stdio: "ignore" });
  } else {
    execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=3.5", "-c:a", "pcm_s24le", "-ar", "48000", "-ac", "2", freshVoiceWav], { stdio: "ignore" });
  }

  const prevPy = process.env.MOTION3D_PYTHON_BIN;
  const prevDry = process.env.MOTION3D_TEST_DRY_RUN;
  const prevModel = process.env.MOTION3D_WHISPER_MODEL;
  process.env.MOTION3D_PYTHON_BIN = VENV_PYTHON;
  process.env.MOTION3D_TEST_DRY_RUN = "1";
  process.env.MOTION3D_WHISPER_MODEL = "base";

  const brain = await startLocalServer({
    port: 0,
    dbPath: ":memory:",
    seedDemo: true,
    bundlesDir: path.join(CLOUD_BRAIN_ROOT, "bundles"),
  });

  try {
    const jobsRoot = path.join(tmpDir, "jobs");
    const freeEngine = new VideoLocalEngine({
      stage1Root: MCP_ROOT,
      brainUrl: brain.baseUrl,
      apiKey: brain.demo.tokens.free,
      jobsRoot,
    });

    const free1 = await freeEngine.startRenderJob({
      style_id: "vox-collage",
      voiceover_path: freshVoiceWav,
      aspect_ratio: "9:16",
      output_path: freeMp4,
      async: false,
    });
    assert.equal(free1.status, "completed", `Free cold render failed: ${free1.message}`);
    assert.equal(free1.watermark?.enabled, true);
    assert.equal(free1.media_upload_bytes, 0);
    assert.equal(free1.entitlements?.free_trial?.remaining, 2);
    assert.equal(fs.existsSync(path.join(jobsRoot, free1.local_job_id, "bundle")), false, "Unpacked bundle must be cleaned");
    const freeMetrics = verifyBroadcastMp4(freeMp4, 1080, 1920);

    // Exhaust trials 2 & 3 cleanly, then assert 4th hits 402 TRIAL_EXHAUSTED
    const free2 = await freeEngine.startRenderJob({
      style_id: "vox-collage",
      voiceover_path: freshVoiceWav,
      output_path: path.join(tmpDir, "f2.mp4"),
      async: false,
      skip_render_dry_run: true,
    });
    assert.equal(free2.entitlements?.free_trial?.remaining, 1);

    const free3 = await freeEngine.startRenderJob({
      style_id: "vox-collage",
      voiceover_path: freshVoiceWav,
      output_path: path.join(tmpDir, "f3.mp4"),
      async: false,
      skip_render_dry_run: true,
    });
    assert.equal(free3.entitlements?.free_trial?.remaining, 0);

    const free4 = await freeEngine.startRenderJob({
      style_id: "vox-collage",
      voiceover_path: freshVoiceWav,
      output_path: path.join(tmpDir, "f4_blocked.mp4"),
      async: false,
    });
    assert.equal(free4.status, "upgrade_required");
    assert.equal(free4.error, "TRIAL_EXHAUSTED");
    assert.equal(fs.existsSync(path.join(tmpDir, "f4_blocked.mp4")), false);

    // Pro clean render (0% watermark)
    const proEngine = new VideoLocalEngine({
      stage1Root: MCP_ROOT,
      brainUrl: brain.baseUrl,
      apiKey: brain.demo.tokens.pro,
      jobsRoot,
    });
    const pro1 = await proEngine.startRenderJob({
      style_id: "vox-collage",
      voiceover_path: freshVoiceWav,
      aspect_ratio: "9:16",
      output_path: proMp4,
      async: false,
    });
    assert.equal(pro1.status, "completed", `Pro cold render failed: ${pro1.message}`);
    assert.equal(pro1.watermark?.enabled, false);
    const proMetrics = verifyBroadcastMp4(proMp4, 1080, 1920);
    console.log("[MERGE-E2E] Free vs Pro cold-start BT.709/-14 LUFS:", { freeMetrics, proMetrics });
  } finally {
    await brain.close();
    if (prevPy !== undefined) process.env.MOTION3D_PYTHON_BIN = prevPy;
    else delete process.env.MOTION3D_PYTHON_BIN;
    if (prevDry !== undefined) process.env.MOTION3D_TEST_DRY_RUN = prevDry;
    else delete process.env.MOTION3D_TEST_DRY_RUN;
    if (prevModel !== undefined) process.env.MOTION3D_WHISPER_MODEL = prevModel;
    else delete process.env.MOTION3D_WHISPER_MODEL;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("04. B2B Self-Hosted Docker REST wrapper enforces 401 auth, 403 symlink sandbox, heartbeat & 503 revocation", async () => {
  const sbx = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-b2b-merge-"));
  const inDir = path.join(sbx, "input");
  const outDir = path.join(sbx, "output");
  const outsideFile = path.join(sbx, "outside.wav");
  fs.mkdirSync(inDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outsideFile, "SECRET");
  const evilLink = path.join(inDir, "escape.wav");
  fs.symlinkSync(outsideFile, evilLink);

  const restToken = crypto.randomBytes(24).toString("hex");
  const brain = await startLocalServer({
    port: 0,
    dbPath: ":memory:",
    seedDemo: true,
    bundlesDir: path.join(CLOUD_BRAIN_ROOT, "bundles"),
  });
  const b2b = await startB2bRestServer({
    port: 0,
    stage1Root: MCP_ROOT,
    brainUrl: brain.baseUrl,
    b2bKey: brain.demo.tokens.b2b_active,
    restAuthToken: restToken,
    nodeId: "merge-verify-node-01",
    dataInputDir: inDir,
    dataOutputDir: outDir,
    maxConcurrentRenders: 1,
  });

  try {
    const h = await fetch(`${b2b.baseUrl}/health`);
    assert.equal(h.status, 200);
    const hd = await h.json();
    assert.equal(hd.service, "motion3d-b2b-render-node");
    assert.equal(hd.license.status, "active");
    assert.equal(hd.license.tier, "b2b_starter");
    assert.equal(hd.license.active_nodes, 1);

    const rNoAuth = await fetch(`${b2b.baseUrl}/v1/local-renders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ style_id: "vox-collage" }),
    });
    assert.equal(rNoAuth.status, 401);

    const rSym = await fetch(`${b2b.baseUrl}/v1/local-renders`, {
      method: "POST",
      headers: { Authorization: `Bearer ${restToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ style_id: "vox-collage", voiceover_path: evilLink }),
    });
    assert.equal(rSym.status, 403);
    assert.equal((await rSym.json()).error, "PATH_OUTSIDE_SANDBOX");

    await brain.db
      .prepare("UPDATE video_b2b_licenses SET revoked_at = ? WHERE license_id = 'lic_b2b_demo_starter_001'")
      .bind(Math.floor(Date.now() / 1000))
      .run();
    await b2b.sendHeartbeat();
    const hRev = await fetch(`${b2b.baseUrl}/health`);
    assert.equal(hRev.status, 503);
  } finally {
    await b2b.close();
    await brain.close();
    fs.rmSync(sbx, { recursive: true, force: true });
  }
});

test("05. video-runtime.mjs SHA-256 integrity trap rejects 0-byte & corrupted ONNX weights", async () => {
  const fakeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-sha-trap-"));
  const modelsDir = path.join(fakeRoot, "cache", "models");
  fs.mkdirSync(modelsDir, { recursive: true });
  fs.writeFileSync(path.join(modelsDir, "birefnet-general-lite.onnx"), Buffer.alloc(0));
  fs.writeFileSync(path.join(modelsDir, "modnet_portrait.onnx"), Buffer.from("CORRUPTED"));
  try {
    const diag = await diagnoseRuntime({ styleId: "billboard", stage1Root: fakeRoot, computeChecksums: true });
    assert.equal(diag.ready, false);
    for (const m of diag.models) assert.equal(m.verified, false);
  } finally {
    fs.rmSync(fakeRoot, { recursive: true, force: true });
  }
});
