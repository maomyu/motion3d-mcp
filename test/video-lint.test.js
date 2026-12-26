import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  analyzeSourceFiles,
  analyzeVideoCompositionStatic,
  buildVerifyChecklist,
  wcagContrastRatio,
} from "../src/verify-rules.js";

const ENTRY_PATH = fileURLToPath(new URL("../src/index.js", import.meta.url));

function runCli(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ENTRY_PATH, ...args], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d) => (stderr += d.toString("utf8")));
    child.once("error", reject);
    child.once("exit", (code) => resolve({ code, stdout, stderr }));
  });
}

test("9:16 composition static lint: 0 false positives on clean vertical template, 100% detection on all 4 bad patterns", () => {
  // WCAG math sanity check
  assert.equal(wcagContrastRatio({ r: 255, g: 255, b: 255 }, { r: 0, g: 0, b: 0 }), 21);
  assert.ok(wcagContrastRatio({ r: 235, g: 235, b: 235 }, { r: 255, g: 255, b: 255 }) < 1.5);

  // Clean 9:16 1080x1920 vertical video-skill template -> 0 errors, 0 warnings
  const cleanHtml = `<!doctype html>
<html>
<head>
<style>
  body { margin: 0; background: #0b0e14; width: 1080px; height: 1920px; position: relative; }
  .headline { position: absolute; top: 14%; left: 8%; width: 70%; height: 14%; font-size: 64px; font-weight: 700; color: #f8fafc; background: rgba(11, 14, 20, 0.85); }
  .subtitle { position: absolute; bottom: 16%; left: 8%; width: 68%; height: 10%; font-size: 32px; color: #e2e8f0; background: #0b0e14; }
  .cta { position: absolute; bottom: 11%; left: 8%; font-size: 28px; color: #090b10; background: #f5f89b; }
</style>
</head>
<body>
  <canvas id="c" width="1080" height="1920"></canvas>
  <h1 class="headline">Motion3D Launch</h1>
  <p class="subtitle">60fps WebGPU 3D hero</p>
  <a class="cta">Try Free</a>
  <script>
    window.__KINO_RENDER__ = { width: 1080, height: 1920, fps: 30, duration: 6, seek(t) {} };
  </script>
</body>
</html>`;

  const cleanRes = analyzeSourceFiles([{ path: "references/starter-template.html", content: cleanHtml }], {
    framework: "video-skill",
  });
  assert.equal(cleanRes.ok, true, `Clean 9:16 template must pass: ${JSON.stringify(cleanRes.findings)}`);
  assert.equal(cleanRes.error_count, 0);
  assert.equal(cleanRes.warning_count, 0);
  assert.equal(cleanRes.video_lint.status, "pass");

  // Bad 9:16 template violating ALL 4 rules:
  // 1) top 2%, bottom 4%, right 4% interaction rail -> VIDEO_SAFE_ZONE_VIOLATION
  // 2) font-size: 14px (< 20.52px on 1080w) -> VIDEO_MIN_FONT_SIZE
  // 3) text overlay 90% x 55% (= 49.5% > 35%) -> VIDEO_TEXT_COVERAGE_OVERFLOW
  // 4) light gray #d8dce3 text on bright #f4f6fa background (contrast ~1.25:1) -> VIDEO_TEXT_CONTRAST_LOW
  const badHtml = `<!doctype html>
<html>
<head>
<style>
  body { margin: 0; background: #f4f6fa; width: 1080px; height: 1920px; position: relative; }
  .top-banner { position: absolute; top: 2%; left: 5%; font-size: 14px; color: #d8dce3; background: #f4f6fa; }
  .bottom-cta { position: absolute; bottom: 4%; left: 8%; font-size: 24px; color: #111111; }
  .right-pill { position: absolute; right: 4%; bottom: 25%; font-size: 24px; color: #111111; }
  .wall-of-text { position: absolute; top: 20%; left: 5%; width: 90%; height: 55%; font-size: 28px; color: #111111; }
</style>
</head>
<body>
  <canvas id="c" width="1080" height="1920"></canvas>
  <div class="top-banner">Washed out tiny top header</div>
  <div class="wall-of-text">Huge blocking wall of foreground text covering the subject.</div>
  <div class="right-pill">Share</div>
  <div class="bottom-cta">Hidden behind caption bar</div>
  <script>
    window.__KINO_RENDER__ = { width: 1080, height: 1920, fps: 30, duration: 6, seek(t) {} };
  </script>
</body>
</html>`;

  const badRes = analyzeSourceFiles([{ path: "references/bad-vertical.html", content: badHtml }], {
    framework: "video-skill",
  });
  assert.equal(badRes.ok, false);
  const rules = new Set(badRes.findings.map((f) => f.rule));
  assert.ok(rules.has("VIDEO_SAFE_ZONE_VIOLATION"), "Must catch 9:16 safe zone violation");
  assert.ok(rules.has("VIDEO_MIN_FONT_SIZE"), "Must catch font size < 1.9% short edge");
  assert.ok(rules.has("VIDEO_TEXT_COVERAGE_OVERFLOW"), "Must catch foreground text coverage > 35%");
  assert.ok(rules.has("VIDEO_TEXT_CONTRAST_LOW"), "Must catch low WCAG text contrast");

  const safeZones = new Set(badRes.findings.filter((f) => f.rule === "VIDEO_SAFE_ZONE_VIOLATION").map((f) => f.zone));
  assert.ok(safeZones.has("top_8pct"));
  assert.ok(safeZones.has("bottom_10pct"));
  assert.ok(safeZones.has("right_interaction_rail"));

  // Checklist exposes all 4 rules for video-skill
  const checklist = buildVerifyChecklist({ framework: "video-skill", code_snippet: badHtml });
  const checkIds = new Set(checklist.static_checklist.map((c) => c.id));
  assert.ok(checkIds.has("VIDEO_SAFE_ZONE_VIOLATION"));
  assert.ok(checkIds.has("VIDEO_MIN_FONT_SIZE"));
  assert.ok(checkIds.has("VIDEO_TEXT_COVERAGE_OVERFLOW"));
  assert.ok(checkIds.has("VIDEO_TEXT_CONTRAST_LOW"));
  assert.equal(checklist.snippet_audit.video_lint.status, "fail");
});

test("9:16 composition CLI + Playwright runtime DOM/pixel lint: clean passes and bad fails with structured video_lint", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-vl-cli-"));
  const goodDir = path.join(tmpDir, "good");
  const badDir = path.join(tmpDir, "bad");
  fs.mkdirSync(goodDir, { recursive: true });
  fs.mkdirSync(badDir, { recursive: true });

  const goodRuntimeHtml = `<!doctype html>
<html>
<body style="margin:0;background:#090b10;width:1080px;height:1920px;position:relative;overflow:hidden;font-family:sans-serif">
  <canvas id="c" width="1080" height="1920" style="position:absolute;inset:0"></canvas>
  <h1 id="title" style="position:absolute;top:240px;left:80px;width:720px;margin:0;font-size:64px;font-weight:700;color:#ffffff;background:rgba(9,11,16,0.9);padding:16px">Motion3D</h1>
  <p id="sub" style="position:absolute;top:400px;left:80px;width:680px;margin:0;font-size:32px;color:#e2e8f0;background:rgba(9,11,16,0.9);padding:12px">Crisp readable subtitle</p>
  <script>
    const ctx = document.getElementById('c').getContext('2d');
    window.__KINO_RENDER__ = {
      width: 1080, height: 1920, fps: 30, duration: 4,
      seek(t) {
        ctx.fillStyle = '#090b10'; ctx.fillRect(0, 0, 1080, 1920);
        ctx.fillStyle = '#38bdf8'; ctx.fillRect(140, 800 + Math.round(t * 40), 760, 420);
      }
    };
    window.__KINO_RENDER__.seek(0);
  </script>
</body>
</html>`;

  const badRuntimeHtml = `<!doctype html>
<html>
<body style="margin:0;background:#f8fafc;width:1080px;height:1920px;position:relative;overflow:hidden;font-family:sans-serif">
  <canvas id="c" width="1080" height="1920" style="position:absolute;inset:0"></canvas>
  <div id="top-bad" style="position:absolute;top:20px;left:40px;font-size:14px;color:#dce2ea">Tiny washed-out header in top 8%</div>
  <div id="huge-block" style="position:absolute;top:260px;left:40px;width:980px;height:960px;font-size:42px;color:#0f172a">Giant foreground text wall occluding over 35% of the vertical video stage.</div>
  <div id="right-bad" style="position:absolute;top:1100px;left:940px;width:120px;font-size:28px;color:#0f172a">Like</div>
  <div id="bot-bad" style="position:absolute;top:1800px;left:60px;font-size:28px;color:#0f172a">Clipped bottom CTA</div>
  <script>
    const ctx = document.getElementById('c').getContext('2d');
    window.__KINO_RENDER__ = {
      width: 1080, height: 1920, fps: 30, duration: 4,
      seek(t) {
        ctx.fillStyle = '#f8fafc'; ctx.fillRect(0, 0, 1080, 1920);
        ctx.fillStyle = '#e2e8f0'; ctx.fillRect(0, 0, 1080, 200);
        ctx.fillStyle = '#0ea5e9'; ctx.fillRect(100, 1400 + Math.round(t * 10), 400, 200);
      }
    };
    window.__KINO_RENDER__.seek(0);
  </script>
</body>
</html>`;

  fs.writeFileSync(path.join(goodDir, "index.html"), goodRuntimeHtml);
  fs.writeFileSync(path.join(badDir, "index.html"), badRuntimeHtml);

  try {
    const goodRes = await runCli(["verify", goodDir, "--video-skill", "index.html", "--json"]);
    const goodJson = JSON.parse(goodRes.stdout);
    assert.equal(goodRes.code, 0, `Clean 9:16 runtime check must pass: ${goodRes.stdout}`);
    assert.equal(goodJson.ok, true);
    assert.equal(goodJson.video_lint.status, "pass");
    assert.equal(goodJson.video_lint.error_count, 0);
    if (goodJson.runtime_smoke?.available) {
      assert.equal(goodJson.runtime_smoke.viewport.width, 1080);
      assert.equal(goodJson.runtime_smoke.viewport.height, 1920);
      assert.equal(goodJson.runtime_smoke.video_lint.status, "pass");
    }

    const badRes = await runCli(["verify", badDir, "--video-skill", "index.html", "--json"]);
    const badJson = JSON.parse(badRes.stdout);
    assert.equal(badRes.code, 1, "Bad 9:16 vertical template must fail verification");
    assert.equal(badJson.ok, false);
    assert.equal(badJson.video_lint.status, "fail");

    const detectedRules = new Set(badJson.video_lint.issues.map((i) => i.rule));
    assert.ok(detectedRules.has("VIDEO_SAFE_ZONE_VIOLATION"));
    assert.ok(detectedRules.has("VIDEO_MIN_FONT_SIZE"));
    assert.ok(detectedRules.has("VIDEO_TEXT_COVERAGE_OVERFLOW"));
    assert.ok(detectedRules.has("VIDEO_TEXT_CONTRAST_LOW"));

    // Runtime-only bright canvas patch washout (body is dark, but canvas draws bright white behind white subtitle!)
    const washDir = path.join(tmpDir, "washout");
    fs.mkdirSync(washDir, { recursive: true });
    fs.writeFileSync(
      path.join(washDir, "index.html"),
      `<!doctype html>
<html>
<body style="margin:0;background:#090b10;width:1080px;height:1920px;position:relative;overflow:hidden;font-family:sans-serif">
  <canvas id="c" width="1080" height="1920" style="position:absolute;inset:0"></canvas>
  <p id="washed" style="position:absolute;top:400px;left:120px;width:600px;font-size:32px;color:#f1f5f9">Bright patch washes out this subtitle</p>
  <script>
    const ctx = document.getElementById('c').getContext('2d');
    window.__KINO_RENDER__ = {
      width: 1080, height: 1920, fps: 30, duration: 2,
      seek(t) {
        ctx.fillStyle = '#090b10'; ctx.fillRect(0, 0, 1080, 1920);
        ctx.fillStyle = '#ffffff'; ctx.fillRect(80, 360, 720, 180);
      }
    };
    window.__KINO_RENDER__.seek(0);
  </script>
</body>
</html>`
    );
    const washRes = await runCli(["verify", washDir, "--video-skill", "index.html", "--json"]);
    const washJson = JSON.parse(washRes.stdout);
    if (washJson.runtime_smoke?.available) {
      assert.ok(
        washJson.runtime_smoke.video_lint.issues.some((i) => i.rule === "VIDEO_TEXT_CONTRAST_LOW"),
        `Runtime pixel sampling must catch canvas bright-patch washout: ${washRes.stdout}`
      );
      assert.equal(washJson.runtime_smoke.video_lint.status, "warn");
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
