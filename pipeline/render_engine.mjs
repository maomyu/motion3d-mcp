#!/usr/bin/env node
/**
 * Motion3D Render API · Stage 1 V2
 * Production Hardened Deterministic Headless Render Engine (Playwright + CDP + FFmpeg image2pipe)
 *
 * Hard Gates (Fail-Closed):
 *   1. Strict Path-Allowlisted Local Static Server + Zero External Network Gate (throws on >0 blocked URLs or console errors)
 *   2. Gate 1 Layout Preflight (samples every z20/z40 element midpoint & settle point after rAF; throws if inspectLayout missing or any issue)
 *   3. Gate 2 Multi-Kind Determinism (samples >= 1 timestamp per scene.kind including WebGL 3D; decoded RGBA max_pixel_diff === 0)
 *   4. Broadcast H.264 BT.709 VUI + Zero ICC Profile Side-Data (strips JPEG APP2 ICC before FFmpeg + post-encode ffprobe hard assertion)
 *   5. Cloud 4-Shard Parallel Support (--start-frame, --end-frame, --video-only, GPU_BACKEND, CHROME_BIN)
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn, execFileSync } from "node:child_process";
import { chromium } from "playwright-core";
import { resolveSafeOutputPath } from "../src/video-engine.mjs";

const ALLOWED_STYLES = new Set(["billboard", "layercut", "vox-collage", "variety-collage"]);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff2": "font/woff2",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".wav": "audio/wav",
};

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k.startsWith("--")) {
      const key = k.slice(2);
      const val = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
      args[key] = val;
    }
  }
  return args;
}

/**
 * Strip JPEG APP2 ICC_PROFILE segments from CDP MJPEG buffers so macOS Display P3 / sRGB ICC
 * side_data never leaks into FFmpeg or the final BT.709 MP4!
 */
function stripJpegIcc(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return buf;
  const parts = [buf.subarray(0, 2)];
  let pos = 2;
  let stripped = false;
  while (pos + 4 <= buf.length) {
    if (buf[pos] !== 0xff) {
      parts.push(buf.subarray(pos));
      break;
    }
    const marker = buf[pos + 1];
    // Start of Scan (0xDA) or EOI (0xD9): remainder is image entropy data
    if (marker === 0xda || marker === 0xd9) {
      parts.push(buf.subarray(pos));
      break;
    }
    // Standalone markers (0xD0..0xD7, 0x01)
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      parts.push(buf.subarray(pos, pos + 2));
      pos += 2;
      continue;
    }
    const segLen = buf.readUInt16BE(pos + 2);
    const segEnd = pos + 2 + segLen;
    if (segEnd > buf.length) {
      parts.push(buf.subarray(pos));
      break;
    }
    // Drop APP2 (0xE2) segments starting with "ICC_PROFILE\0"
    const isIcc =
      marker === 0xe2 &&
      segLen >= 14 &&
      buf.subarray(pos + 4, pos + 16).toString("ascii") === "ICC_PROFILE\0";
    if (isIcc) {
      stripped = true;
    } else {
      parts.push(buf.subarray(pos, segEnd));
    }
    pos = segEnd;
  }
  return stripped ? Buffer.concat(parts) : buf;
}

function startStaticServer(rootDir, allowedPrefixes, styleOverrideDir = null, irFileAbs = null) {
  const canonicalRoot = fs.realpathSync(path.resolve(rootDir));
  const rootPrefix = canonicalRoot.endsWith(path.sep) ? canonicalRoot : canonicalRoot + path.sep;
  const canonicalBundle = styleOverrideDir ? fs.realpathSync(path.resolve(styleOverrideDir)) : null;
  const bundlePrefix = canonicalBundle
    ? (canonicalBundle.endsWith(path.sep) ? canonicalBundle : canonicalBundle + path.sep)
    : null;
  const canonicalIrFile = irFileAbs ? fs.realpathSync(path.resolve(irFileAbs)) : null;

  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      try {
        const u = new URL(req.url, "http://127.0.0.1");
        let rel;
        try {
          rel = decodeURIComponent(u.pathname);
        } catch {
          res.writeHead(400);
          res.end("Bad Request");
          return;
        }
        if (rel === "/") rel = "/index.html";

        // Serve active job IR safely even when jobsRoot sits outside package root (e.g. ~/.motion3d/jobs)
        if (rel === "/__m3d_ir.json" && canonicalIrFile && fs.existsSync(canonicalIrFile)) {
          res.writeHead(200, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
          });
          fs.createReadStream(canonicalIrFile).pipe(res);
          return;
        }

        // Strict allowlist check (blocks .venv/, pipeline/, schema/, .git/, sibling caches)
        const normRel = path.posix.normalize(rel);
        const permitted = allowedPrefixes.some((p) => normRel === p || normRel.startsWith(p));
        if (!permitted) {
          res.writeHead(403);
          res.end("Forbidden path prefix");
          return;
        }

        // Serve `/styles/` from verified Cloud Brain unpacked bundle when `--bundle-dir` is active
        const useBundle = canonicalBundle && normRel.startsWith("/styles/");
        const baseDir = useBundle ? canonicalBundle : canonicalRoot;
        const basePrefix = useBundle ? bundlePrefix : rootPrefix;

        const filePath = path.resolve(baseDir, "." + normRel);
        if (filePath !== baseDir && !filePath.startsWith(basePrefix)) {
          res.writeHead(403);
          res.end("Forbidden traversal");
          return;
        }
        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          res.writeHead(404);
          res.end("Not Found");
          return;
        }
        // Resolve symlinks via realpathSync to prevent symlink escape outside workspace/bundle root
        const realFile = fs.realpathSync(filePath);
        if (realFile !== baseDir && !realFile.startsWith(basePrefix)) {
          res.writeHead(403);
          res.end("Forbidden symlink escape");
          return;
        }
        const ext = path.extname(realFile).toLowerCase();
        res.writeHead(200, {
          "Content-Type": MIME[ext] || "application/octet-stream",
          "Cache-Control": "public, max-age=3600",
        });
        fs.createReadStream(realFile).pipe(res);
      } catch {
        res.writeHead(500);
        res.end("Internal Server Error");
      }
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function resolveBrowserLaunch() {
  const envBin = process.env.CHROME_BIN;
  const localAppData = process.env.LOCALAPPDATA || "";
  const progFiles = process.env.PROGRAMFILES || "C:\\Program Files";
  const progFiles86 = process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)";
  const winCandidates =
    process.platform === "win32"
      ? [
          path.join(progFiles, "Google", "Chrome", "Application", "chrome.exe"),
          path.join(progFiles86, "Google", "Chrome", "Application", "chrome.exe"),
          localAppData ? path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe") : "",
          path.join(progFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
          path.join(progFiles86, "Microsoft", "Edge", "Application", "msedge.exe"),
        ]
      : [];

  const candidates = [
    envBin,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    ...winCandidates,
  ].filter(Boolean);

  let executablePath;
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      executablePath = p;
      break;
    }
  }

  const defaultBackend =
    process.platform === "darwin" ? "metal" : process.platform === "win32" ? "d3d11" : "egl";
  const backend = (process.env.GPU_BACKEND || defaultBackend).toLowerCase();
  const args = [
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--autoplay-policy=no-user-gesture-required",
    "--font-render-hinting=none",
  ];
  if (process.platform === "linux") {
    args.push("--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage");
  }
  if (process.platform === "darwin" || backend === "metal") {
    args.push("--use-gl=angle", "--use-angle=metal");
  } else if (backend === "d3d11") {
    args.push("--use-gl=angle", "--use-angle=d3d11");
  } else if (backend === "vulkan") {
    args.push("--use-gl=angle", "--use-angle=vulkan", "--enable-features=Vulkan");
  } else if (backend === "swiftshader") {
    args.push("--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader");
  } else {
    args.push("--use-gl=angle", "--use-angle=opengles");
  }

  return { executablePath, args, backend };
}

function resolveVenvPython(rootDir) {
  const candidates = [
    process.env.MOTION3D_PYTHON_BIN,
    path.join(rootDir, ".venv", "bin", "python"),
    path.join(rootDir, ".venv", "Scripts", "python.exe"),
    process.platform === "win32" ? "python" : "python3",
  ].filter(Boolean);
  for (const p of candidates) {
    if (p === "python" || p === "python3" || fs.existsSync(p)) return p;
  }
  return "python3";
}

function computeDecodedPngDiff(buf1, buf2, rootDir) {
  if (buf1.equals(buf2)) return { maxPixelDiff: 0, diffPixels: 0 };
  const pyBin = resolveVenvPython(rootDir);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-det-"));
  const tmp1 = path.join(tmpDir, "frame_a.png");
  const tmp2 = path.join(tmpDir, "frame_b.png");
  try {
    fs.writeFileSync(tmp1, buf1);
    fs.writeFileSync(tmp2, buf2);
    const out = execFileSync(
      pyBin,
      [
        "-c",
        "import sys, cv2, numpy as np, json; a=cv2.imread(sys.argv[1]); b=cv2.imread(sys.argv[2]); d=np.abs(a.astype(int)-b.astype(int)); print(json.dumps({'maxPixelDiff': int(d.max()), 'diffPixels': int((d.max(axis=2)>0).sum())}))",
        tmp1,
        tmp2,
      ],
      { encoding: "utf-8" }
    ).trim();
    return JSON.parse(out);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

function assertBroadcastMp4Spec(mp4Path) {
  const raw = execFileSync(
    "ffprobe",
    [
      "-v", "error",
      "-show_streams",
      "-show_format",
      "-of", "json",
      mp4Path,
    ],
    { encoding: "utf-8" }
  );
  const info = JSON.parse(raw);
  const v = info.streams.find((s) => s.codec_type === "video");
  if (!v) throw new Error("ffprobe assertion failed: missing video stream");

  const sideData = (v.side_data_list || []).map((sd) => sd.side_data_type || "");
  const hasIcc = sideData.some((t) => /icc/i.test(t));

  const spec = {
    codec_name: v.codec_name,
    width: v.width,
    height: v.height,
    pix_fmt: v.pix_fmt,
    color_range: v.color_range,
    color_space: v.color_space,
    color_primaries: v.color_primaries,
    color_transfer: v.color_transfer,
    has_icc_profile: hasIcc,
    side_data_types: sideData,
  };

  const failures = [];
  if (v.pix_fmt !== "yuv420p") failures.push(`pix_fmt=${v.pix_fmt} !== yuv420p`);
  if (v.color_range !== "tv") failures.push(`color_range=${v.color_range} !== tv`);
  if (v.color_space !== "bt709") failures.push(`color_space=${v.color_space} !== bt709`);
  if (v.color_primaries !== "bt709") failures.push(`color_primaries=${v.color_primaries} !== bt709`);
  if (v.color_transfer !== "bt709") failures.push(`color_transfer=${v.color_transfer} !== bt709`);
  if (hasIcc) failures.push(`ICC Profile side_data still present: ${sideData.join(", ")}`);

  if (failures.length > 0) {
    throw new Error(`Broadcast BT.709 / Zero-ICC ffprobe gate FAILED: ${failures.join("; ")}`);
  }
  return spec;
}

async function run() {
  const args = parseArgs(process.argv);
  const irPath = path.resolve(args.ir || "");
  const rootDir = path.resolve(args.root || process.cwd());
  const overwrite = Boolean(args.overwrite);
  const safeOut = resolveSafeOutputPath(args.out || "", { overwrite, packageRoot: rootDir });
  const outMp4 = safeOut.actual_output_path;
  const styleOverride = args.style;
  const audioOverride = args.audio ? path.resolve(args.audio) : null;
  const audioReportPath = args["audio-report"] ? path.resolve(args["audio-report"]) : null;
  const videoOnly = Boolean(args["video-only"]);

  if (!fs.existsSync(irPath)) {
    throw new Error(`Timeline IR not found: ${irPath}`);
  }
  const ir = JSON.parse(fs.readFileSync(irPath, "utf-8"));
  const style = styleOverride || ir.style;
  if (!ALLOWED_STYLES.has(style)) {
    throw new Error(`Unsupported or unsafe style '${style}'. Allowed: ${Array.from(ALLOWED_STYLES).join(", ")}`);
  }
  const width = args.width ? Number(args.width) : ir.canvas.width;
  const height = args.height ? Number(args.height) : ir.canvas.height;
  const { fps, duration } = ir.canvas;
  const totalFrames = Math.max(1, Math.round(duration * fps));

  // Cloud shard frame range support
  const startFrame = args["start-frame"] != null ? Math.max(0, Number(args["start-frame"])) : 0;
  const endFrame = args["end-frame"] != null ? Math.min(totalFrames, Number(args["end-frame"])) : totalFrames;
  if (endFrame <= startFrame) {
    throw new Error(`Invalid shard frame range: [${startFrame}, ${endFrame})`);
  }

  const canonicalRoot = fs.realpathSync(rootDir);
  const rootPrefix = canonicalRoot.endsWith(path.sep) ? canonicalRoot : canonicalRoot + path.sep;
  let audioPath;
  if (audioOverride) {
    audioPath = audioOverride;
  } else {
    const rawAudioSrc = String(ir.tracks?.audio_master?.src || "");
    const candidateAudio = path.resolve(canonicalRoot, rawAudioSrc.replace(/^\/+/, ""));
    if (!videoOnly) {
      if (!fs.existsSync(candidateAudio)) {
        throw new Error(`Mastered audio wav not found: ${candidateAudio}`);
      }
      const realAudio = fs.realpathSync(candidateAudio);
      if (realAudio !== canonicalRoot && !realAudio.startsWith(rootPrefix)) {
        throw new Error(`Audio path escapes workspace root: ${rawAudioSrc}`);
      }
      audioPath = realAudio;
    } else {
      audioPath = candidateAudio;
    }
  }
  if (!videoOnly && !fs.existsSync(audioPath)) {
    throw new Error(`Mastered audio wav not found: ${audioPath}`);
  }

  fs.mkdirSync(path.dirname(outMp4), { recursive: true });
  const tStartAll = performance.now();

  // Build strict per-job HTTP allowlist (blocks .venv/, pipeline/, schema/, .git/, unrelated caches)
  const realIrAbs = fs.realpathSync(irPath);
  const relFromRoot = path.relative(canonicalRoot, realIrAbs).split(path.sep).join("/");
  const isIrInsideRoot = !relFromRoot.startsWith("..") && !path.isAbsolute(relFromRoot);
  const relIrUrl = isIrInsideRoot ? "/" + relFromRoot : "/__m3d_ir.json";
  const jobCacheDir = isIrInsideRoot ? path.posix.normalize(path.posix.dirname(relIrUrl) + "/") : null;
  const allowedPrefixes = ["/styles/", "/assets/", "/node_modules/"];
  // Never allow "/" root prefix if an IR file happens to sit at workspace root; expose only the exact IR file path
  if (jobCacheDir) {
    allowedPrefixes.push(jobCacheDir === "/" ? relIrUrl : jobCacheDir);
  }
  for (const key of ["bg_frames_dir", "fg_frames_dir"]) {
    const dirUrl = ir.tracks?.subject_layer?.[key];
    if (typeof dirUrl === "string" && dirUrl.trim()) {
      // Normalize FIRST so `/cache/../../etc` can NEVER bypass the `/cache/` prefix check!
      const normDir = path.posix.normalize(dirUrl.trim()).replace(/\/?$/, "/");
      if (/^\/cache\/[A-Za-z0-9._/-]+\/$/.test(normDir) && !normDir.includes("..")) {
        if (!allowedPrefixes.includes(normDir)) allowedPrefixes.push(normDir);
      } else {
        throw new Error(`Unsafe subject_layer.${key} path rejected: ${dirUrl}`);
      }
    }
  }

  const bundleDir = args["bundle-dir"] ? path.resolve(args["bundle-dir"]) : null;
  const { server, port } = await startStaticServer(rootDir, allowedPrefixes, bundleDir, realIrAbs);
  const baseUrl = `http://127.0.0.1:${port}`;
  const pageUrl = `${baseUrl}/styles/${style}/index.html?ir=${encodeURIComponent(relIrUrl)}&w=${width}&h=${height}`;

  const blockedUrls = [];
  const consoleErrors = [];

  const { executablePath, args: launchArgs, backend } = resolveBrowserLaunch();
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: launchArgs,
  });

  try {
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();

    // Strict Zero-External-CDN Gate (compare exact parsed origin to prevent port-prefix match!)
    await page.route("**/*", (route) => {
      const url = route.request().url();
      let isAllowed = url.startsWith("data:") || url.startsWith("blob:");
      if (!isAllowed) {
        try {
          isAllowed = new URL(url).origin === baseUrl;
        } catch {
          isAllowed = false;
        }
      }
      if (isAllowed) {
        route.continue();
      } else {
        blockedUrls.push(url);
        route.abort("blockedbyclient");
      }
    });

    page.on("pageerror", (err) => consoleErrors.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`console.error: ${msg.text()}`);
    });

    console.log(`[render_engine] Loading ${pageUrl} (${width}x${height} @ ${fps}fps, frames [${startFrame}..${endFrame})/${totalFrames}, gpu=${backend})`);
    await page.goto(pageUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForFunction(() => Boolean(window.__KINO_RENDER__ && window.__KINO_RENDER__.isReady), {
      timeout: 30000,
    });
    await page.evaluate(() => document.fonts.ready);

    // =========================================================================
    // HARD GATE 1: Comprehensive Element-Level Layout Preflight (Fail-Closed)
    // =========================================================================
    const hasInspect = await page.evaluate(() => typeof window.__KINO_RENDER__?.inspectLayout === "function");
    if (!hasInspect) {
      throw new Error("Gate 1 FAIL-CLOSED: window.__KINO_RENDER__.inspectLayout() is missing!");
    }

    const sampleSet = new Set();
    for (const sc of ir.tracks.scenes) {
      sampleSet.add(Number(((sc.start + sc.end) * 0.5).toFixed(4)));
      const allEls = [
        ...(sc.layers?.z20_mid_behind_subject || []),
        ...(sc.layers?.z40_front_overlay || []),
      ];
      for (const el of allEls) {
        const mid = (el.start + el.end) * 0.5;
        const settle = Math.min(el.end - 0.04, el.start + 0.36);
        sampleSet.add(Number(Math.max(0, Math.min(duration - 0.02, mid)).toFixed(4)));
        if (settle > el.start + 0.05) {
          sampleSet.add(Number(Math.max(0, Math.min(duration - 0.02, settle)).toFixed(4)));
        }
      }
    }
    const sampleTimes = Array.from(sampleSet).sort((a, b) => a - b);
    console.log(`[render_engine] Running Gate 1: Element-level Layout Preflight (${sampleTimes.length} keyframes)...`);

    const layoutIssues = [];
    let max3DBounds = null;
    for (const st of sampleTimes) {
      await page.evaluate(async (t) => {
        await window.__KINO_RENDER__.seek(t);
        await new Promise((r) => requestAnimationFrame(r));
      }, st);
      const report = await page.evaluate(() => window.__KINO_RENDER__.inspectLayout());
      if (report?.bounds3d) {
        max3DBounds = report.bounds3d;
      }
      if (!report || !report.ok) {
        for (const iss of report?.issues || [{ type: "unknown_layout_error" }]) {
          layoutIssues.push({ t: st, ...iss });
        }
      }
    }
    if (layoutIssues.length > 0) {
      console.error("[render_engine] GATE 1 FAILED (Layout Preflight):", JSON.stringify(layoutIssues.slice(0, 12), null, 2));
      throw new Error(`Layout Preflight failed with ${layoutIssues.length} issue(s)`);
    }
    console.log(`[render_engine] Gate 1 PASSED (${sampleTimes.length} element keyframes checked, 0 clipping, 0 safe-zone violation, 0 overlap, 0 face occlusion)`);

    // =========================================================================
    // HARD GATE 2: Multi-Kind Determinism Check (covers EVERY scene.kind incl. WebGL 3D)
    // =========================================================================
    const cdp = await context.newCDPSession(page);
    const kindTargets = [];
    const seenKinds = new Set();
    for (const sc of ir.tracks.scenes) {
      if (!seenKinds.has(sc.kind)) {
        seenKinds.add(sc.kind);
        // Sample at ~60% into the scene so all 3D / animated elements are visible
        const ts = Number((sc.start + (sc.end - sc.start) * 0.62).toFixed(4));
        kindTargets.push({ kind: sc.kind, t: ts });
      }
    }
    // Always add a distractor timestamp for out-of-order jumping
    const distractorT = Number(Math.min(duration * 0.14, duration - 0.1).toFixed(4));

    async function capturePngBytes(t) {
      await page.evaluate(async (ts) => {
        await window.__KINO_RENDER__.seek(ts);
        await new Promise((r) => requestAnimationFrame(r));
      }, t);
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
      return Buffer.from(data, "base64");
    }

    let worstMaxDiff = 0;
    const detDetails = [];
    for (const kt of kindTargets) {
      const b1 = await capturePngBytes(kt.t);
      await capturePngBytes(distractorT);
      const b2 = await capturePngBytes(kt.t);
      const { maxPixelDiff, diffPixels } = computeDecodedPngDiff(b1, b2, rootDir);
      detDetails.push({ kind: kt.kind, t: kt.t, max_pixel_diff: maxPixelDiff, diff_pixels: diffPixels, png_bytes_identical: b1.equals(b2) });
      if (maxPixelDiff > worstMaxDiff) worstMaxDiff = maxPixelDiff;
    }
    console.log(`[render_engine] Gate 2 Multi-Kind Determinism:`, JSON.stringify(detDetails));
    if (worstMaxDiff !== 0) {
      throw new Error(`Determinism Gate FAILED: max_pixel_diff=${worstMaxDiff} !== 0`);
    }

    // Fail-closed external URL & console error check before burning render compute
    if (blockedUrls.length > 0) {
      throw new Error(`Zero-External-CDN Gate FAILED: blocked ${blockedUrls.length} external URL(s): ${blockedUrls.join(", ")}`);
    }
    if (consoleErrors.length > 0) {
      throw new Error(`Zero-Console-Error Gate FAILED: ${consoleErrors.join(" | ")}`);
    }

    // =========================================================================
    // HIGH-SPEED STREAMING FRAME RENDER -> ICC-STRIPPED MJPEG -> FFMPEG BT.709
    // =========================================================================
    const tRenderStart = performance.now();
    const vfChain = [
      "scale=in_range=full:out_range=tv:out_color_matrix=bt709",
      "format=yuv420p",
      "setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709",
    ].join(",");

    const ffmpegArgs = [
      "-y",
      "-f", "image2pipe",
      "-vcodec", "mjpeg",
      "-framerate", String(fps),
      "-i", "pipe:0",
    ];
    if (!videoOnly) {
      ffmpegArgs.push("-i", audioPath, "-map", "0:v:0", "-map", "1:a:0");
    } else {
      ffmpegArgs.push("-map", "0:v:0", "-an");
    }
    ffmpegArgs.push(
      "-vf", vfChain,
      "-c:v", "libx264",
      "-crf", "18",
      "-preset", "medium",
      "-pix_fmt", "yuv420p",
      "-color_range", "tv",
      "-colorspace", "bt709",
      "-color_primaries", "bt709",
      "-color_trc", "bt709",
      "-x264-params", "colorprim=bt709:transfer=bt709:colormatrix=bt709",
    );
    if (!videoOnly) {
      ffmpegArgs.push("-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-shortest");
    }
    ffmpegArgs.push("-movflags", "+faststart", outMp4);

    const ff = spawn("ffmpeg", ffmpegArgs, { stdio: ["pipe", "ignore", "pipe"] });
    let ffStderr = "";
    ff.stderr.on("data", (d) => { ffStderr += d.toString(); });

    const ffDone = new Promise((resolve, reject) => {
      ff.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`ffmpeg exited with code ${code}:\n${ffStderr.slice(-1500)}`));
      });
    });

    const shardLen = endFrame - startFrame;
    for (let f = startFrame; f < endFrame; f++) {
      const t = f / fps;
      await page.evaluate(async (ts) => {
        await window.__KINO_RENDER__.seek(ts);
        await new Promise((r) => requestAnimationFrame(r));
      }, t);

      const { data } = await cdp.send("Page.captureScreenshot", {
        format: "jpeg",
        quality: 96,
      });
      const jpgBuf = stripJpegIcc(Buffer.from(data, "base64"));
      if (!ff.stdin.write(jpgBuf)) {
        await new Promise((r) => ff.stdin.once("drain", r));
      }

      const done = f - startFrame + 1;
      if (done % 60 === 0 || f === endFrame - 1) {
        const el = (performance.now() - tRenderStart) / 1000;
        console.log(`[render_engine] Frame ${done}/${shardLen} (${el.toFixed(1)}s, ${(done / el).toFixed(1)} fps)`);
      }
    }
    ff.stdin.end();
    await ffDone;

    // Final fail-closed checks (external URLs, console errors, strict BT.709 VUI & zero ICC)
    if (blockedUrls.length > 0) {
      throw new Error(`Zero-External-CDN Gate FAILED during render: ${blockedUrls.join(", ")}`);
    }
    if (consoleErrors.length > 0) {
      throw new Error(`Zero-Console-Error Gate FAILED during render: ${consoleErrors.join(" | ")}`);
    }
    const ffprobeSpec = assertBroadcastMp4Spec(outMp4);

    const renderSec = (performance.now() - tRenderStart) / 1000;
    const totalSec = (performance.now() - tStartAll) / 1000;

    let audioReport = null;
    if (audioReportPath && fs.existsSync(audioReportPath)) {
      try {
        audioReport = JSON.parse(fs.readFileSync(audioReportPath, "utf8"));
      } catch {
        audioReport = null;
      }
    }

    const telemetry = {
      style,
      requested_output_path: safeOut.requested_output_path,
      actual_output_path: outMp4,
      auto_renamed: safeOut.auto_renamed,
      out_mp4: outMp4,
      width,
      height,
      fps,
      duration,
      frame_range: [startFrame, endFrame],
      total_frames: shardLen,
      render_sec: Number(renderSec.toFixed(2)),
      total_sec: Number(totalSec.toFixed(2)),
      render_fps: Number((shardLen / renderSec).toFixed(2)),
      layout_preflight_passed: true,
      layout_keyframes_checked: sampleTimes.length,
      bounds_3d_screen: max3DBounds,
      determinism_max_diff: worstMaxDiff,
      determinism_checks: detDetails,
      ffprobe_vui_verified: ffprobeSpec,
      ...(audioReport ? { audio_report: audioReport } : {}),
      blocked_external_urls: blockedUrls,
      console_errors: consoleErrors,
    };

    const reportPath = safeOut.report_path;
    fs.writeFileSync(reportPath, JSON.stringify(telemetry, null, 2));
    console.log(`[render_engine] SUCCESS -> ${outMp4} (${renderSec.toFixed(2)}s, det_max_diff=${worstMaxDiff}, VUI=${ffprobeSpec.color_range}/${ffprobeSpec.color_primaries}/${ffprobeSpec.color_transfer}/${ffprobeSpec.color_space}, icc=${ffprobeSpec.has_icc_profile})`);
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error("[render_engine] FATAL:", err);
  process.exit(1);
});
