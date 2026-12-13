/**
 * Motion3D Pillar 4 — Lightweight Local Self-Verify CLI (`npx motion3d-mcp verify <target>`)
 * ----------------------------------------------------------------------------
 * Zero heavy preview shell! Provides a fast (<10s) verification loop for Coding Agents:
 *   1. Instant static scan (zero browser dependency) catching 10 high-signal bugs:
 *      Next.js missing 'use client', SSR globals, missing WebGL dispose(), missing rAF cleanup,
 *      unclamped DPR, external CDN leaks, unguarded WebGPU compute, file:// risk,
 *      non-MIT @animatorkit/editor imports, and non-deterministic Video Skill seek(t).
 *   2. Optional lightweight headless smoke test (`--url <http://...>`) checking 0 console/page
 *      errors, <canvas> width/height > 0, and non-blank pixel variance (catches solid black/white
 *      blank screens).
 *   3. Optional Video Skill determinism check (`--video-skill <html-file>`) verifying
 *      `window.__KINO_RENDER__.seek(t)` repeatability (`max_diff === 0`) and non-blank frames.
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { analyzeSourceFiles, VERIFY_FRAMEWORKS } from "./verify-rules.js";

const SKIP_DIRS = new Set([
  "node_modules",
  "vendor",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".git",
  "dist",
  "build",
  "out",
  "coverage",
  ".turbo",
  ".cache",
  ".vercel",
]);

const SCAN_EXTS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".jsx",
  ".vue",
  ".html",
  ".htm",
  ".css",
  ".glsl",
  ".wgsl",
]);

const MAX_SCAN_FILES = 250;
const MAX_SINGLE_FILE_BYTES = 512 * 1024;

function getFlagValue(argv, flag) {
  const idx = argv.indexOf(flag);
  if (idx >= 0 && argv[idx + 1] && !argv[idx + 1].startsWith("--")) {
    return argv[idx + 1];
  }
  return null;
}

export function collectTargetFiles(targetPath) {
  const abs = path.resolve(targetPath);
  if (!fs.existsSync(abs)) {
    throw new Error(`Target path does not exist: ${abs}`);
  }
  const st = fs.statSync(abs);
  const collected = [];

  if (st.isFile()) {
    const content = fs.readFileSync(abs, "utf8");
    return [{ path: path.basename(abs), absPath: abs, content }];
  }

  const walk = (dir) => {
    if (collected.length >= MAX_SCAN_FILES) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (collected.length >= MAX_SCAN_FILES) break;
      if (ent.isSymbolicLink()) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) continue;
        walk(full);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (!SCAN_EXTS.has(ext) && ent.name !== "package.json") continue;
        try {
          const fst = fs.statSync(full);
          if (fst.size > MAX_SINGLE_FILE_BYTES) continue;
          const rel = path.relative(abs, full).replace(/\\/g, "/");
          collected.push({ path: rel, absPath: full, content: fs.readFileSync(full, "utf8") });
        } catch {}
      }
    }
  };

  walk(abs);
  return collected;
}

function detectFrameworkFromPackageJson(files) {
  const pkgFile = files.find((f) => f.path === "package.json" || f.path.endsWith("/package.json"));
  if (!pkgFile) return "auto";
  try {
    const pkg = JSON.parse(pkgFile.content);
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    if (deps.next) return "nextjs-app-router";
    if (deps.vue || deps.nuxt) return "vue3";
    if (deps.react || deps["react-dom"]) return "vite-react";
  } catch {}
  return "auto";
}

async function runPythonPlaywrightSmoke({ url, videoSkillUrl }) {
  const pyCode = String.raw`
import io, json, sys
try:
    from playwright.sync_api import sync_playwright
except Exception as e:
    print(json.dumps({"available": False, "reason": f"python playwright unavailable: {e}"}))
    sys.exit(0)

try:
    from PIL import Image
    HAS_PIL = True
except Exception:
    HAS_PIL = False

mode = sys.argv[1]
target_url = sys.argv[2]

def analyze_png(png_bytes):
    if not HAS_PIL:
        return {"non_blank": len(png_bytes) > 1500, "bytes": len(png_bytes), "pixel_check": "size-heuristic"}
    im = Image.open(io.BytesIO(png_bytes)).convert("RGBA")
    small = im.resize((64, 36))
    pixels = list(small.getdata())
    r_vals = [p[0] for p in pixels]
    g_vals = [p[1] for p in pixels]
    b_vals = [p[2] for p in pixels]
    spread = max(max(r_vals) - min(r_vals), max(g_vals) - min(g_vals), max(b_vals) - min(b_vals))
    mean_lum = sum((p[0] + p[1] + p[2]) / 3.0 for p in pixels) / max(1, len(pixels))
    is_solid_color = spread <= 2
    is_solid_black = is_solid_color and mean_lum <= 16.0
    is_solid_white = is_solid_color and mean_lum >= 245.0
    return {
        "non_blank": not is_solid_color,
        "spread": int(spread),
        "mean_luma": round(mean_lum, 2),
        "solid_color": is_solid_color,
        "solid_black": is_solid_black,
        "solid_white": is_solid_white,
        "pixel_check": "rgba-variance",
    }

def max_rgba_diff(png_a, png_b):
    if png_a == png_b:
        return 0
    if not HAS_PIL:
        return 0 if png_a == png_b else 255
    a = Image.open(io.BytesIO(png_a)).convert("RGBA")
    b = Image.open(io.BytesIO(png_b)).convert("RGBA")
    if a.size != b.size:
        return 255
    pa = list(a.getdata())
    pb = list(b.getdata())
    md = 0
    for ca, cb in zip(pa, pb):
        for k in range(4):
            d = abs(ca[k] - cb[k])
            if d > md:
                md = d
    return md

try:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--use-gl=angle", "--use-angle=swiftshader"])
        ctx = browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
        page = ctx.new_page()
        console_errors = []
        page_errors = []
        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: page_errors.append(str(e)))

        if mode == "video":
            page.add_init_script("window.__HEADLESS_CAPTURE__ = true;")

        page.goto(target_url, wait_until="domcontentloaded", timeout=20000)
        page.wait_for_timeout(1200)

        if mode == "url":
            canvas_info = page.evaluate("""() => {
                const c = document.querySelector('canvas');
                if (!c) return { found: false, width: 0, height: 0 };
                const r = c.getBoundingClientRect();
                return { found: true, width: Math.round(r.width), height: Math.round(r.height), attrWidth: c.width, attrHeight: c.height };
            }""")
            shot = page.screenshot(full_page=False)
            px = analyze_png(shot)
            ok = len(console_errors) == 0 and len(page_errors) == 0 and canvas_info["found"] and canvas_info["width"] > 0 and canvas_info["height"] > 0 and px["non_blank"]
            print(json.dumps({
                "available": True,
                "ok": ok,
                "mode": "url",
                "url": target_url,
                "console_errors": console_errors,
                "page_errors": page_errors,
                "canvas": canvas_info,
                "visual": px,
            }))
        else:
            has_api = page.evaluate("() => Boolean(window.__KINO_RENDER__ && typeof window.__KINO_RENDER__.seek === 'function')")
            if not has_api:
                print(json.dumps({
                    "available": True,
                    "ok": False,
                    "mode": "video-skill",
                    "url": target_url,
                    "error": "window.__KINO_RENDER__.seek(t) not found",
                    "console_errors": console_errors,
                    "page_errors": page_errors,
                }))
            else:
                dur = page.evaluate("() => Number(window.__KINO_RENDER__.duration || window.__KINO_RENDER__.durationSec || 10)")
                t_start = 0.0
                t_mid = round(dur * 0.5, 3)
                t_end = round(max(0.1, dur - 0.25), 3)

                def seek_shot(t):
                    page.evaluate("async (ts) => { await window.__KINO_RENDER__.seek(ts); }", t)
                    page.wait_for_timeout(80)
                    return page.screenshot(full_page=False)

                s_start = seek_shot(t_start)
                s_mid_1 = seek_shot(t_mid)
                s_end = seek_shot(t_end)
                s_mid_2 = seek_shot(t_mid)

                max_diff = max_rgba_diff(s_mid_1, s_mid_2)
                v_start = analyze_png(s_start)
                v_mid = analyze_png(s_mid_1)
                v_end = analyze_png(s_end)
                any_non_blank = v_start["non_blank"] or v_mid["non_blank"] or v_end["non_blank"]
                ok = len(console_errors) == 0 and len(page_errors) == 0 and max_diff == 0 and any_non_blank
                print(json.dumps({
                    "available": True,
                    "ok": ok,
                    "mode": "video-skill",
                    "url": target_url,
                    "duration_s": dur,
                    "checked_timestamps": [t_start, t_mid, t_end],
                    "max_diff": max_diff,
                    "deterministic": max_diff == 0,
                    "frames": {"start": v_start, "mid": v_mid, "end": v_end},
                    "console_errors": console_errors,
                    "page_errors": page_errors,
                }))
        ctx.close()
        browser.close()
except Exception as e:
    print(json.dumps({
        "available": True,
        "ok": False,
        "mode": "video-skill" if mode == "video" else "url",
        "url": target_url,
        "error": str(e)[:320],
    }))
`;

  const mode = videoSkillUrl ? "video" : "url";
  const target = videoSkillUrl || url;

  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timer;
    const finish = (obj) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(obj);
    };

    let proc;
    try {
      proc = spawn("python3", ["-c", pyCode, mode, target], {
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      finish({ available: false, ok: null, reason: `python3 unavailable: ${err?.message || err}` });
      return;
    }

    timer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {}
      finish({
        available: true,
        ok: false,
        mode: mode === "video" ? "video-skill" : "url",
        url: target,
        error: "Headless smoke check timed out after 30s",
      });
    }, 30000);

    proc.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    proc.on("error", (err) => {
      if (err?.code === "ENOENT") {
        finish({ available: false, ok: null, reason: "python3 not installed on PATH" });
      } else {
        finish({
          available: true,
          ok: false,
          mode: mode === "video" ? "video-skill" : "url",
          url: target,
          error: String(err?.message || err).slice(0, 240),
        });
      }
    });
    proc.on("close", (code) => {
      const trimmed = stdout.trim();
      if (trimmed) {
        try {
          finish(JSON.parse(trimmed.split("\n").pop()));
          return;
        } catch {}
      }
      finish({
        available: true,
        ok: false,
        mode: mode === "video" ? "video-skill" : "url",
        url: target,
        error: (stderr || `Headless smoke runner exited with code ${code}`).trim().slice(0, 280),
      });
    });
  });
}

const STATIC_MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".glsl": "text/plain; charset=utf-8",
};

async function startTempStaticServer(rootDir) {
  const rootAbs = path.resolve(rootDir);
  const srv = http.createServer((req, res) => {
    let urlPath;
    try {
      urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
    } catch {
      res.writeHead(400);
      res.end("Bad Request");
      return;
    }
    let filePath = path.resolve(rootAbs, urlPath.replace(/^\/+/, ""));
    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, "index.html");
    }
    if ((filePath !== rootAbs && !filePath.startsWith(rootAbs + path.sep)) || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end("Not Found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": STATIC_MIME[ext] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const port = srv.address().port;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => srv.close(resolve)),
  };
}

/**
 * CLI: `npx motion3d-mcp verify <target> [--framework <fw>] [--url <http://...>] [--video-skill <htmlPath>] [--strict] [--json]`
 */
export async function runVerifyCommand(argv = []) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(
      [
        "Usage: npx motion3d-mcp verify [target] [options]",
        "",
        "Options:",
        "  --framework <fw>         nextjs-app-router | vite-react | vue3 | vanilla-html | video-skill",
        "  --url <http://...>       Run lightweight headless canvas smoke check (0 errors, canvas > 0, non-blank)",
        "  --video-skill <htmlPath> Run Video Skill window.__KINO_RENDER__.seek(t) determinism check (max_diff === 0)",
        "  --strict                 Treat warnings as errors",
        "  --json                   Output structured JSON report",
        "",
        "Examples:",
        "  npx motion3d-mcp verify ./src --framework nextjs-app-router --json",
        "  npx motion3d-mcp verify ./src --url http://127.0.0.1:3000 --json",
        "  npx motion3d-mcp verify ./my-skill --video-skill references/starter-template.html --json",
      ].join("\n")
    );
    return 0;
  }

  const jsonOut = argv.includes("--json");
  const strict = argv.includes("--strict");
  const fwFlag = getFlagValue(argv, "--framework");
  const urlFlag = getFlagValue(argv, "--url");
  const videoSkillFlag = getFlagValue(argv, "--video-skill");

  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === "--framework" || tok === "--url" || tok === "--video-skill") {
      i += 1;
      continue;
    }
    if (tok.startsWith("-")) continue;
    positional.push(tok);
  }

  const targetArg = positional[0] || ".";
  let files;
  try {
    files = collectTargetFiles(targetArg);
  } catch (err) {
    const fail = { ok: false, error: err.message };
    if (jsonOut) console.log(JSON.stringify(fail, null, 2));
    else console.error(`\n  [Error] ${err.message}\n`);
    return 1;
  }

  const resolvedFw =
    fwFlag && VERIFY_FRAMEWORKS.includes(fwFlag)
      ? fwFlag
      : videoSkillFlag
        ? "video-skill"
        : detectFrameworkFromPackageJson(files);

  const staticResult = analyzeSourceFiles(files, { framework: resolvedFw });

  let smokeResult = null;
  if (urlFlag) {
    smokeResult = await runPythonPlaywrightSmoke({ url: urlFlag });
  } else if (videoSkillFlag) {
    const targetAbs = path.resolve(targetArg);
    const htmlAbs = path.resolve(targetArg === "." ? videoSkillFlag : path.resolve(targetAbs, videoSkillFlag));
    const actualHtml = fs.existsSync(htmlAbs) ? htmlAbs : path.resolve(videoSkillFlag);
    if (!fs.existsSync(actualHtml)) {
      smokeResult = { available: true, ok: false, mode: "video-skill", error: `HTML file not found: ${actualHtml}` };
    } else {
      const targetIsDir = fs.existsSync(targetAbs) && fs.statSync(targetAbs).isDirectory();
      const relFromTarget = targetIsDir ? path.relative(targetAbs, actualHtml) : null;
      const serveRoot =
        relFromTarget && !relFromTarget.startsWith("..") && !path.isAbsolute(relFromTarget)
          ? targetAbs
          : path.dirname(actualHtml);
      const relUrlPath = path
        .relative(serveRoot, actualHtml)
        .split(path.sep)
        .map((seg) => encodeURIComponent(seg))
        .join("/");
      const srv = await startTempStaticServer(serveRoot);
      try {
        smokeResult = await runPythonPlaywrightSmoke({ videoSkillUrl: `${srv.origin}/${relUrlPath}` });
      } finally {
        await srv.close();
      }
    }
  }

  const staticPass = strict
    ? staticResult.error_count === 0 && staticResult.warning_count === 0
    : staticResult.error_count === 0;
  const smokePass = smokeResult && smokeResult.available ? Boolean(smokeResult.ok) : true;
  const overallOk = staticPass && smokePass;

  const report = {
    ok: overallOk,
    target: path.resolve(targetArg),
    static_check: staticResult,
    ...(smokeResult ? { runtime_smoke: smokeResult } : {}),
  };

  if (jsonOut) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log("");
    console.log(`  Motion3D Lightweight Verify — ${report.target}`);
    console.log("  ────────────────────────────────────────────────────────────────────");
    console.log(
      `  Static:   ${staticResult.ok ? "PASS" : "FAIL"} · framework=${staticResult.framework} · files=${staticResult.files_scanned} · errors=${staticResult.error_count} · warnings=${staticResult.warning_count}`
    );
    if (staticResult.passed_checks.length) {
      console.log(`  Passed:   ${staticResult.passed_checks.join(", ")}`);
    }
    for (const f of staticResult.findings) {
      const tag = f.severity.toUpperCase().padEnd(5);
      console.log(`  [${tag}] ${f.file}:${f.line} (${f.rule})`);
      console.log(`          ${f.message}`);
      console.log(`          Fix: ${f.fix}`);
    }
    if (smokeResult) {
      if (!smokeResult.available) {
        console.log(`  Smoke:    SKIPPED (${smokeResult.reason})`);
      } else if (smokeResult.mode === "video-skill") {
        console.log(
          `  Video:    ${smokeResult.ok ? "PASS" : "FAIL"} · deterministic=${smokeResult.deterministic} (max_diff=${smokeResult.max_diff}) · console_errors=${(smokeResult.console_errors || []).length}`
        );
      } else {
        console.log(
          `  Smoke:    ${smokeResult.ok ? "PASS" : "FAIL"} · canvas=${smokeResult.canvas?.width || 0}x${smokeResult.canvas?.height || 0} · non_blank=${smokeResult.visual?.non_blank} · console_errors=${(smokeResult.console_errors || []).length}`
        );
      }
    }
    console.log("");
  }

  return overallOk ? 0 : 1;
}
