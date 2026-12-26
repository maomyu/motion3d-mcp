import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_VIDEO_RUNTIME_ROOT,
  VideoLocalEngine,
  getRenderReportPath,
  resolveMotion3dToken,
  resolveSafeOutputPath,
} from "../src/video-engine.mjs";

const MCP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("resolveSafeOutputPath protects existing outputs (_2, _3), supports overwrite=true, and rejects unsafe/invalid paths", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-out-guard-"));
  try {
    const baseOut = path.join(tmpDir, "launch.mp4");

    // 1. First write -> original name, auto_renamed=false
    const r1 = resolveSafeOutputPath(baseOut);
    assert.equal(r1.requested_output_path, baseOut);
    assert.equal(r1.actual_output_path, baseOut);
    assert.equal(r1.auto_renamed, false);
    assert.equal(r1.report_path, path.join(tmpDir, "launch_render_report.json"));

    const originalBytes = Buffer.from("ORIGINAL_FIRST_RENDER_BYTES_V1");
    fs.writeFileSync(r1.actual_output_path, originalBytes);

    // 2. Second write (default overwrite=false) -> auto-renamed to launch_2.mp4, original bytes untouched
    const r2 = resolveSafeOutputPath(baseOut);
    assert.equal(r2.requested_output_path, baseOut);
    assert.equal(r2.actual_output_path, path.join(tmpDir, "launch_2.mp4"));
    assert.equal(r2.report_path, path.join(tmpDir, "launch_2_render_report.json"));
    assert.equal(r2.auto_renamed, true);
    assert.equal(r2.overwritten, false);
    fs.writeFileSync(r2.actual_output_path, Buffer.from("SECOND_RENDER_BYTES_V2"));
    assert.deepEqual(fs.readFileSync(baseOut), originalBytes);

    // 3. Third write -> auto-renamed to launch_3.mp4
    const r3 = resolveSafeOutputPath(baseOut);
    assert.equal(r3.requested_output_path, baseOut);
    assert.equal(r3.actual_output_path, path.join(tmpDir, "launch_3.mp4"));
    assert.equal(r3.report_path, path.join(tmpDir, "launch_3_render_report.json"));
    assert.equal(r3.auto_renamed, true);

    // 4. Explicit overwrite=true -> writes original path directly
    const rOverwrite = resolveSafeOutputPath(baseOut, { overwrite: true });
    assert.equal(rOverwrite.requested_output_path, baseOut);
    assert.equal(rOverwrite.actual_output_path, baseOut);
    assert.equal(rOverwrite.report_path, path.join(tmpDir, "launch_render_report.json"));
    assert.equal(rOverwrite.auto_renamed, false);
    assert.equal(rOverwrite.overwritten, true);

    // 5. Reject illegal / unsafe paths
    assert.throws(() => resolveSafeOutputPath(""), /INVALID_OUTPUT_PATH|non-empty/);
    assert.throws(() => resolveSafeOutputPath("   "), /non-empty/);
    assert.throws(() => resolveSafeOutputPath(path.join(tmpDir, "bad\0.mp4")), /control characters|null/);
    assert.throws(() => resolveSafeOutputPath("/"), /filesystem root/);
    assert.throws(() => resolveSafeOutputPath("/etc/passwd.mp4"), /system directory/);
    assert.throws(() => resolveSafeOutputPath("/usr/local/evil.mp4"), /system directory/);
    assert.throws(
      () => resolveSafeOutputPath(path.join(DEFAULT_VIDEO_RUNTIME_ROOT, "src", "index.js")),
      /read-only package directory/
    );
    assert.throws(
      () => resolveSafeOutputPath(path.join(DEFAULT_VIDEO_RUNTIME_ROOT, "pipeline", "evil.mp4")),
      /read-only package directory/
    );
    assert.throws(() => resolveSafeOutputPath(tmpDir), /existing directory/);

    // 6. Extensionless paths normalize consistently to .mp4 on first and subsequent calls
    const noExtBase = path.join(tmpDir, "noext");
    const ne1 = resolveSafeOutputPath(noExtBase);
    assert.equal(ne1.requested_output_path, `${noExtBase}.mp4`);
    assert.equal(ne1.actual_output_path, `${noExtBase}.mp4`);
    assert.equal(ne1.report_path, `${noExtBase}_render_report.json`);
    assert.equal(ne1.auto_renamed, false);
    fs.writeFileSync(ne1.actual_output_path, Buffer.from("NOEXT_V1"));
    const ne2 = resolveSafeOutputPath(noExtBase);
    assert.equal(ne2.requested_output_path, `${noExtBase}.mp4`);
    assert.equal(ne2.actual_output_path, `${noExtBase}_2.mp4`);
    assert.equal(ne2.report_path, `${noExtBase}_2_render_report.json`);
    assert.equal(ne2.auto_renamed, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("resolveSafeOutputPath blocks symlink escapes (dir, file, dangling), macOS /tmp vs /private/tmp aliases, and package root files", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-sym-guard-"));
  try {
    const fakePkg = path.join(tmpDir, "fake-pkg");
    fs.mkdirSync(path.join(fakePkg, "src"), { recursive: true });
    fs.writeFileSync(path.join(fakePkg, "src", "index.js"), "// protected source");
    fs.writeFileSync(path.join(fakePkg, "package.json"), '{"name":"fake"}');
    fs.writeFileSync(path.join(fakePkg, "LICENSE"), "MIT");

    const workDir = path.join(tmpDir, "work");
    fs.mkdirSync(workDir, { recursive: true });

    // Vector 1: symlink dir -> /etc
    const symEtc = path.join(workDir, "sym_etc");
    fs.symlinkSync("/etc", symEtc);
    assert.throws(
      () => resolveSafeOutputPath(path.join(symEtc, "evil.mp4"), { packageRoot: fakePkg }),
      /system directory/
    );

    // Vector 2: symlink dir -> pkgRoot/src
    const symSrc = path.join(workDir, "sym_src");
    fs.symlinkSync(path.join(fakePkg, "src"), symSrc);
    assert.throws(
      () => resolveSafeOutputPath(path.join(symSrc, "evil.mp4"), { packageRoot: fakePkg }),
      /read-only package directory/
    );

    // Vector 3: symlink leaf -> pkgRoot/src/index.js (both overwrite=true and false)
    const symIdx = path.join(workDir, "sym_idx.mp4");
    fs.symlinkSync(path.join(fakePkg, "src", "index.js"), symIdx);
    assert.throws(
      () => resolveSafeOutputPath(symIdx, { overwrite: true, packageRoot: fakePkg }),
      /symbolic link|read-only package directory/
    );
    assert.throws(
      () => resolveSafeOutputPath(symIdx, { overwrite: false, packageRoot: fakePkg }),
      /symbolic link|read-only package directory/
    );

    // Vector 4: dangling symlink -> pkgRoot/src/injected_by_dangling.mp4
    const danglingSrc = path.join(workDir, "dangling_src.mp4");
    fs.symlinkSync(path.join(fakePkg, "src", "injected_by_dangling.mp4"), danglingSrc);
    assert.throws(
      () => resolveSafeOutputPath(danglingSrc, { overwrite: false, packageRoot: fakePkg }),
      /symbolic link|read-only package directory/
    );
    assert.throws(
      () => resolveSafeOutputPath(danglingSrc, { overwrite: true, packageRoot: fakePkg }),
      /symbolic link|read-only package directory/
    );

    // Vector 4b: dangling symlink at _2.mp4 must be treated as taken (skipped to _3.mp4)
    const cleanOut = path.join(workDir, "clip.mp4");
    fs.writeFileSync(cleanOut, Buffer.from("V1"));
    fs.symlinkSync(path.join(workDir, "nonexistent_target.mp4"), path.join(workDir, "clip_2.mp4"));
    const nextSafe = resolveSafeOutputPath(cleanOut, { packageRoot: fakePkg });
    assert.equal(nextSafe.actual_output_path, path.join(workDir, "clip_3.mp4"));
    assert.equal(nextSafe.auto_renamed, true);

    // Vector 5: macOS /tmp vs /private/tmp (or symlinked packageRoot alias) bypass
    const aliasPkg = path.join(tmpDir, "alias-pkg-link");
    fs.symlinkSync(fakePkg, aliasPkg);
    const realPkg = fs.realpathSync(fakePkg);
    assert.throws(
      () => resolveSafeOutputPath(path.join(realPkg, "src", "alias_bypass.mp4"), { packageRoot: aliasPkg }),
      /read-only package directory/
    );
    assert.throws(
      () => resolveSafeOutputPath(path.join(aliasPkg, "src", "alias_bypass.mp4"), { packageRoot: realPkg }),
      /read-only package directory/
    );

    // Vector 6: package root metadata files (with overwrite=true and extensionless)
    assert.throws(
      () => resolveSafeOutputPath(path.join(fakePkg, "package.json"), { overwrite: true, packageRoot: fakePkg }),
      /read-only package root/
    );
    assert.throws(
      () => resolveSafeOutputPath(path.join(fakePkg, "LICENSE"), { overwrite: true, packageRoot: fakePkg }),
      /read-only package root/
    );

    // Dedicated output subfolder under packageRoot (e.g. ./out/launch.mp4) remains allowed
    const allowedOut = resolveSafeOutputPath(path.join(fakePkg, "out", "launch.mp4"), { packageRoot: fakePkg });
    assert.equal(allowedOut.actual_output_path, path.join(fakePkg, "out", "launch.mp4"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("resolveMotion3dToken ignores unexpanded MCPB ${user_config.*} placeholders", () => {
  const prevApi = process.env.MOTION3D_API_KEY;
  const prevB2b = process.env.MOTION3D_B2B_KEY;
  const prevCfg = process.env.MOTION3D_CONFIG_PATH;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-tok-cfg-"));
  try {
    process.env.MOTION3D_CONFIG_PATH = path.join(tmpDir, "missing-config.json");
    process.env.MOTION3D_API_KEY = "${user_config.motion3d_api_key}";
    process.env.MOTION3D_B2B_KEY = "${user_config.motion3d_b2b_key}";

    const resolved = resolveMotion3dToken();
    assert.equal(resolved.token, "");
    assert.equal(resolved.source, "none");

    const explicitPlaceholder = resolveMotion3dToken("${user_config.motion3d_api_key}");
    assert.equal(explicitPlaceholder.token, "");
    assert.equal(explicitPlaceholder.source, "none");
  } finally {
    if (prevApi !== undefined) process.env.MOTION3D_API_KEY = prevApi;
    else delete process.env.MOTION3D_API_KEY;
    if (prevB2b !== undefined) process.env.MOTION3D_B2B_KEY = prevB2b;
    else delete process.env.MOTION3D_B2B_KEY;
    if (prevCfg !== undefined) process.env.MOTION3D_CONFIG_PATH = prevCfg;
    else delete process.env.MOTION3D_CONFIG_PATH;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("VideoLocalEngine.startRenderJob enforces non-destructive output naming + synced _render_report.json and overwrite=true", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-veng-guard-"));
  const fakeBundleContent = JSON.stringify({
    files: [
      {
        path: "styles/vox-collage/index.html",
        encoding: "utf8",
        content: "<!doctype html><title>stub</title>",
        sha256: crypto.createHash("sha256").update("<!doctype html><title>stub</title>").digest("hex"),
      },
    ],
  });
  const gzBundle = zlib.gzipSync(Buffer.from(fakeBundleContent, "utf8"));
  const gzSha = crypto.createHash("sha256").update(gzBundle).digest("hex");

  const brainSrv = http.createServer((req, res) => {
    const u = new URL(req.url, "http://127.0.0.1");
    if (u.pathname === "/v1/video/entitlements") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ tier: "pro", allowed: true }));
      return;
    }
    if (u.pathname === "/v1/video/compile") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          job_id: "cjob_guard_test",
          tier: "pro",
          watermark: { enabled: false },
          bundle_endpoint: `http://127.0.0.1:${brainSrv.address().port}/v1/video/bundle`,
          timeline_ir: {
            style: "vox-collage",
            canvas: { width: 1080, height: 1920, fps: 30, duration: 2 },
            tracks: { scenes: [], sfx_events: [], audio_master: { lufs_target: -14.0 } },
          },
        })
      );
      return;
    }
    if (u.pathname === "/v1/video/bundle") {
      res.writeHead(200, {
        "Content-Type": "application/gzip",
        "x-bundle-sha256": gzSha,
      });
      res.end(gzBundle);
      return;
    }
    if (u.pathname === "/v1/video/report-complete") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => brainSrv.listen(0, "127.0.0.1", resolve));
  const prevDry = process.env.MOTION3D_TEST_DRY_RUN;
  process.env.MOTION3D_TEST_DRY_RUN = "1";

  try {
    const engine = new VideoLocalEngine({
      stage1Root: MCP_ROOT,
      brainUrl: `http://127.0.0.1:${brainSrv.address().port}`,
      apiKey: "m3d_test_pro_token_guard",
      jobsRoot: path.join(tmpDir, "jobs"),
    });

    const targetMp4 = path.join(tmpDir, "out", "launch.mp4");
    fs.mkdirSync(path.dirname(targetMp4), { recursive: true });
    const sentinelV1 = Buffer.from("EXISTING_MP4_PROTECTED_BYTES");
    fs.writeFileSync(targetMp4, sentinelV1);

    // 1. Default overwrite=false -> writes launch_2.mp4 + launch_2_render_report.json, sentinel unchanged!
    const job1 = await engine.startRenderJob({
      style_id: "vox-collage",
      script_text: "Testing non-destructive output guard.",
      duration_sec: 2,
      output_path: targetMp4,
      async: false,
      skip_render_dry_run: true,
    });
    assert.equal(job1.status, "completed", `Job1 failed: ${job1.message}`);
    assert.equal(job1.requested_output_path, targetMp4);
    assert.equal(job1.actual_output_path, path.join(tmpDir, "out", "launch_2.mp4"));
    assert.equal(job1.output_path, path.join(tmpDir, "out", "launch_2.mp4"));
    assert.equal(job1.auto_renamed, true);
    assert.equal(job1.report_path, getRenderReportPath(job1.actual_output_path));
    assert.equal(fs.existsSync(job1.actual_output_path), true);
    assert.equal(fs.existsSync(job1.report_path), true);
    assert.deepEqual(fs.readFileSync(targetMp4), sentinelV1, "Existing MP4 MUST NOT be overwritten by default");
    const rep1 = JSON.parse(fs.readFileSync(job1.report_path, "utf8"));
    assert.equal(rep1.auto_renamed, true);
    assert.equal(rep1.actual_output_path, job1.actual_output_path);
    assert.ok(rep1.audio_report, "Mastered audio_report must be embedded in _render_report.json");

    // 2. Third call -> writes launch_3.mp4 + launch_3_render_report.json
    const job2 = await engine.startRenderJob({
      style_id: "vox-collage",
      script_text: "Second render keeps launch_2 intact.",
      duration_sec: 2,
      output_path: targetMp4,
      async: false,
      skip_render_dry_run: true,
    });
    assert.equal(job2.status, "completed", `Job2 failed: ${job2.message}`);
    assert.equal(job2.actual_output_path, path.join(tmpDir, "out", "launch_3.mp4"));
    assert.equal(job2.auto_renamed, true);
    assert.deepEqual(fs.readFileSync(targetMp4), sentinelV1);

    // 3. Explicit overwrite=true -> overwrites launch.mp4 directly
    const job3 = await engine.startRenderJob({
      style_id: "vox-collage",
      script_text: "Explicit overwrite replaces launch.mp4.",
      duration_sec: 2,
      output_path: targetMp4,
      overwrite: true,
      async: false,
      skip_render_dry_run: true,
    });
    assert.equal(job3.status, "completed", `Job3 failed: ${job3.message}`);
    assert.equal(job3.requested_output_path, targetMp4);
    assert.equal(job3.actual_output_path, targetMp4);
    assert.equal(job3.auto_renamed, false);
    assert.equal(fs.readFileSync(targetMp4, "utf8"), "DRY_RUN_SKIPPED");
  } finally {
    if (prevDry !== undefined) process.env.MOTION3D_TEST_DRY_RUN = prevDry;
    else delete process.env.MOTION3D_TEST_DRY_RUN;
    brainSrv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
