/**
 * Motion3D Video MCP · Stage 2 Wave S2-V2-B
 * Production-Hardened Local Muscle Execution Engine
 *
 * Guarantees:
 *   1. ZERO bytes of raw video/audio ever uploaded to Cloud Brain.
 *   2. Fast pre-flight entitlements & input check BEFORE burning local ASR/matting compute.
 *   3. Compatible with upstream `~/.motion3d/config.json` (OAuth access_token or legacy apiKey) + env vars.
 *   4. True cold-start execution (dev fixture cache strictly gated behind MOTION3D_DEV_ALLOW_FIXTURE_CACHE=1).
 *   5. Strict per-file SHA-256 bundle verification + automatic post-render bundle cleanup.
 *   6. Subprocess tracking + SIGTERM/SIGKILL cleanup, atomic job status writes, ESRCH crash recovery,
 *      concurrency semaphore (`MAX_CONCURRENT_RENDERS`), and async 4-frame QA sheet extraction.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";

import { fileURLToPath } from "node:url";

import { diagnoseRuntime, findPythonBinary } from "./video-runtime.mjs";

const __engineDir = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_VIDEO_RUNTIME_ROOT = path.resolve(__engineDir, "..");

const execFileAsync = promisify(execFile);

export const VALID_STYLE_IDS = new Set(["billboard", "layercut", "vox-collage", "variety-collage"]);
export const VALID_ASPECT_RATIOS = new Set(["9:16", "16:9"]);
export const IDEM_KEY_RE = /^[\w-]{16,96}$/;

const PROTECTED_SYSTEM_PREFIXES = [
  "/etc",
  "/private/etc",
  "/bin",
  "/sbin",
  "/usr",
  "/System",
  "/Library",
  "/proc",
  "/sys",
  "/dev",
  "/var/db",
  "/var/root",
  "/var/log",
  "/private/var/db",
  "/private/var/root",
  "/private/var/log",
];

const PROTECTED_PACKAGE_SUBDIRS = [
  "src",
  "pipeline",
  "schema",
  "assets",
  "node_modules",
  "worker",
  "scripts",
  "test",
  "docs",
  "dist",
  ".git",
  ".github",
];

const UNEXPANDED_USER_CONFIG_RE = /^\$\{user_config\.[^}]+\}$/;

export function sanitizeCredentialValue(raw) {
  const s = String(raw ?? "").trim();
  if (!s || UNEXPANDED_USER_CONFIG_RE.test(s)) return "";
  return s;
}

export function getRenderReportPath(mp4Path) {
  const s = String(mp4Path || "");
  return /\.mp4$/i.test(s) ? s.replace(/\.mp4$/i, "_render_report.json") : `${s}_render_report.json`;
}

function isInsideDir(targetAbs, dirAbs) {
  const normDir = path.resolve(dirAbs);
  const normTarget = path.resolve(targetAbs);
  return normTarget === normDir || normTarget.startsWith(normDir + path.sep);
}

function tryLstat(p) {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

function tryRealpath(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
}

function buildCanonicalSet(paths) {
  const out = new Set();
  for (const p of paths) {
    if (!p) continue;
    const norm = path.resolve(p);
    out.add(norm);
    const real = tryRealpath(norm);
    if (real) out.add(real);
  }
  return [...out];
}

/**
 * Resolves a target path (even if the leaf or intermediate dirs do not yet exist,
 * or if an ancestor/leaf is a live or dangling symlink) to its canonical filesystem path.
 */
function canonicalizeTargetPath(absPath, depth = 0) {
  if (depth > 16) {
    throw Object.assign(
      new Error(`Unsafe output_path '${absPath}': excessive symbolic link indirection or symlink loop.`),
      { http_status: 400, error_code: "UNSAFE_OUTPUT_PATH" },
    );
  }
  const norm = path.resolve(absPath);
  const direct = tryRealpath(norm);
  if (direct) return direct;

  const tail = [];
  let cur = norm;
  while (true) {
    const st = tryLstat(cur);
    if (st) {
      if (st.isSymbolicLink()) {
        const real = tryRealpath(cur);
        if (real) {
          return path.resolve(real, ...tail.reverse());
        }
        // Dangling symlink: resolve its link target relative to its parent and recurse
        const linkTarget = fs.readlinkSync(cur);
        const resolvedLink = path.resolve(path.dirname(cur), linkTarget);
        const combined = tail.length ? path.resolve(resolvedLink, ...tail.reverse()) : resolvedLink;
        return canonicalizeTargetPath(combined, depth + 1);
      }
      const real = tryRealpath(cur) || cur;
      return tail.length ? path.resolve(real, ...tail.reverse()) : real;
    }
    const parent = path.dirname(cur);
    if (parent === cur) {
      return tail.length ? path.resolve(cur, ...tail.reverse()) : cur;
    }
    tail.push(path.basename(cur));
    cur = parent;
  }
}

/**
 * Non-destructive output path resolver & safety validator for `video_render_short`.
 *
 * - Rejects empty/invalid paths, null bytes, filesystem root, OS system dirs (including
 *   macOS /tmp <-> /private/tmp & /etc <-> /private/etc aliases), read-only package
 *   source/root files, symbolic link targets (live or dangling), and existing directories.
 * - Normalizes extensionless paths by appending `.mp4` consistently on first and subsequent calls.
 * - When `requestedPath` already exists and `overwrite !== true`, NEVER silently
 *   overwrites prior renders — automatically increments suffix (`_2.mp4`, `_3.mp4`, ...)
 *   and aligns the sibling `_render_report.json` path.
 */
export function resolveSafeOutputPath(
  requestedPath,
  { overwrite = false, packageRoot = DEFAULT_VIDEO_RUNTIME_ROOT, reservedPaths = null } = {},
) {
  if (typeof requestedPath !== "string" || !requestedPath.trim()) {
    throw Object.assign(new Error("Invalid output_path: must be a non-empty string."), {
      http_status: 400,
      error_code: "INVALID_OUTPUT_PATH",
    });
  }
  const trimmed = requestedPath.trim();
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    throw Object.assign(new Error("Invalid output_path: control characters or null bytes are forbidden."), {
      http_status: 400,
      error_code: "INVALID_OUTPUT_PATH",
    });
  }

  const expanded =
    trimmed === "~"
      ? os.homedir()
      : trimmed.startsWith("~/") || trimmed.startsWith("~\\")
        ? path.join(os.homedir(), trimmed.slice(2))
        : trimmed;

  const rawAbs = path.resolve(expanded);
  const parsedRoot = path.parse(rawAbs).root;
  if (rawAbs === parsedRoot) {
    throw Object.assign(new Error(`Invalid output_path: cannot write to filesystem root '${rawAbs}'.`), {
      http_status: 400,
      error_code: "INVALID_OUTPUT_PATH",
    });
  }

  const systemPrefixes = buildCanonicalSet(PROTECTED_SYSTEM_PREFIXES);
  const pkgRoots = buildCanonicalSet([packageRoot]);

  const assertPathSafe = (targetAbs) => {
    const leafStat = tryLstat(targetAbs);
    if (leafStat) {
      if (leafStat.isSymbolicLink()) {
        throw Object.assign(
          new Error(`Unsafe output_path '${targetAbs}': refusing to write through a symbolic link.`),
          { http_status: 400, error_code: "UNSAFE_OUTPUT_PATH" },
        );
      }
      if (leafStat.isDirectory()) {
        throw Object.assign(
          new Error(`Invalid output_path '${targetAbs}': path points to an existing directory, expected a file path such as launch.mp4.`),
          { http_status: 400, error_code: "INVALID_OUTPUT_PATH" },
        );
      }
    }

    const canonicalAbs = canonicalizeTargetPath(targetAbs);
    if (canonicalAbs === path.parse(canonicalAbs).root) {
      throw Object.assign(new Error(`Invalid output_path: cannot write to filesystem root '${canonicalAbs}'.`), {
        http_status: 400,
        error_code: "INVALID_OUTPUT_PATH",
      });
    }

    const candidates = targetAbs === canonicalAbs ? [targetAbs] : [targetAbs, canonicalAbs];
    for (const cand of candidates) {
      // Block OS system directories (POSIX + macOS canonical aliases + Windows)
      for (const sysPrefix of systemPrefixes) {
        if (isInsideDir(cand, sysPrefix)) {
          throw Object.assign(
            new Error(`Unsafe output_path '${targetAbs}': refusing to write inside system directory '${sysPrefix}'.`),
            { http_status: 400, error_code: "UNSAFE_OUTPUT_PATH" },
          );
        }
      }
      if (/^[a-z]:\\(?:windows|program files|program files \(x86\)|programdata)(?:\\|$)/i.test(cand.toLowerCase())) {
        throw Object.assign(
          new Error(`Unsafe output_path '${targetAbs}': refusing to write inside Windows system directory.`),
          { http_status: 400, error_code: "UNSAFE_OUTPUT_PATH" },
        );
      }

      // Block overwriting read-only package internals & package root files
      for (const pkgRoot of pkgRoots) {
        if (cand === pkgRoot || path.dirname(cand) === pkgRoot) {
          throw Object.assign(
            new Error(
              `Unsafe output_path '${targetAbs}': refusing to write directly inside read-only package root. Choose a dedicated output folder such as ./out/launch.mp4.`,
            ),
            { http_status: 400, error_code: "UNSAFE_OUTPUT_PATH" },
          );
        }
        for (const sub of PROTECTED_PACKAGE_SUBDIRS) {
          const blockedDir = path.join(pkgRoot, sub);
          if (isInsideDir(cand, blockedDir)) {
            throw Object.assign(
              new Error(
                `Unsafe output_path '${targetAbs}': refusing to write inside read-only package directory '${sub}/'. Choose a dedicated output folder such as ./out/launch.mp4.`,
              ),
              { http_status: 400, error_code: "UNSAFE_OUTPUT_PATH" },
            );
          }
        }
      }
    }
  };

  // Validate raw path BEFORE extension normalization (catches existing dirs, leaf symlinks, <pkgRoot>/LICENSE, etc.)
  assertPathSafe(rawAbs);

  // Normalize extensionless paths consistently to `.mp4` so first & auto-renamed outputs match FFmpeg container expectations
  const requestedAbs = path.extname(rawAbs) ? rawAbs : `${rawAbs}.mp4`;
  if (requestedAbs !== rawAbs) {
    assertPathSafe(requestedAbs);
  }

  const isTaken = (p) => {
    if (tryLstat(p)) return true;
    if (!reservedPaths) return false;
    if (reservedPaths.has(p)) return true;
    try {
      return reservedPaths.has(canonicalizeTargetPath(p));
    } catch {
      return false;
    }
  };

  if (overwrite === true) {
    return {
      requested_output_path: requestedAbs,
      actual_output_path: requestedAbs,
      report_path: getRenderReportPath(requestedAbs),
      auto_renamed: false,
      overwritten: Boolean(tryLstat(requestedAbs)),
    };
  }

  if (!isTaken(requestedAbs)) {
    return {
      requested_output_path: requestedAbs,
      actual_output_path: requestedAbs,
      report_path: getRenderReportPath(requestedAbs),
      auto_renamed: false,
      overwritten: false,
    };
  }

  const parsed = path.parse(requestedAbs);
  const ext = parsed.ext || ".mp4";
  for (let n = 2; n <= 9999; n++) {
    const candidate = path.join(parsed.dir, `${parsed.name}_${n}${ext}`);
    if (!isTaken(candidate)) {
      assertPathSafe(candidate);
      return {
        requested_output_path: requestedAbs,
        actual_output_path: candidate,
        report_path: getRenderReportPath(candidate),
        auto_renamed: true,
        overwritten: false,
      };
    }
  }

  throw Object.assign(
    new Error(`Could not allocate a free non-destructive filename near '${requestedAbs}' after 9999 attempts.`),
    { http_status: 409, error_code: "OUTPUT_PATH_EXHAUSTED" },
  );
}

const BED_BY_STYLE = {
  "vox-collage": "doc_bed",
  "variety-collage": "variety_bed",
  billboard: "subtle_bed",
  layercut: "subtle_bed",
};

function sha256Hex(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function makeIdemKey(prefix = "m3d_mcp") {
  return `${prefix}_${crypto.randomBytes(12).toString("hex")}`;
}

/**
 * Resolve Motion3D auth token matching upstream `3d-website/motion3d-mcp/src/client.js` precedence:
 *   explicit -> MOTION3D_B2B_KEY -> MOTION3D_API_KEY -> ~/.motion3d/config.json (oauth.access_token or apiKey)
 */
export function resolveMotion3dToken(explicitKey) {
  const explicit = sanitizeCredentialValue(explicitKey);
  if (explicit) {
    return { token: explicit, source: "explicit" };
  }
  const b2b = sanitizeCredentialValue(process.env.MOTION3D_B2B_KEY);
  if (b2b) return { token: b2b, source: "env:MOTION3D_B2B_KEY" };
  const api = sanitizeCredentialValue(process.env.MOTION3D_API_KEY);
  if (api) return { token: api, source: "env:MOTION3D_API_KEY" };

  const cfgPath = path.resolve(
    process.env.MOTION3D_CONFIG_PATH || path.join(os.homedir(), ".motion3d", "config.json"),
  );
  try {
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
      const oauthTok = sanitizeCredentialValue(cfg?.oauth?.access_token || cfg?.access_token);
      if (oauthTok) return { token: oauthTok, source: `config:oauth:${cfgPath}` };
      const legacyKey = sanitizeCredentialValue(cfg?.apiKey || cfg?.api_key);
      if (legacyKey) return { token: legacyKey, source: `config:apiKey:${cfgPath}` };
    }
  } catch {
    // ignore malformed user config
  }
  return { token: "", source: "none" };
}

/**
 * Redirect-safe fetch helper: uses `{ redirect: "manual" }` and explicitly rejects 3xx/opaqueredirect.
 */
async function safeBrainFetch(url, init = {}) {
  const res = await fetch(url, { ...init, redirect: "manual" });
  if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
    throw new Error(`Blocked unexpected redirect (${res.status}) from Cloud Brain`);
  }
  return res;
}

/**
 * Safely read HTTP response body as JSON (immune to Cloudflare 502/503 HTML pages causing SyntaxError).
 */
async function readJsonSafe(res) {
  const raw = await res.text();
  try {
    return { ok: true, data: JSON.parse(raw), raw };
  } catch {
    return { ok: false, data: { error: `HTTP_${res.status}`, message: raw.slice(0, 240) }, raw };
  }
}

async function probeMediaDuration(filePath) {
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", filePath],
      { encoding: "utf8", timeout: 5000 },
    );
    const n = Number(stdout.trim());
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function atomicWriteJson(filePath, obj) {
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf8");
  fs.renameSync(tmp, filePath);
}

export class VideoLocalEngine {
  constructor({
    stage1Root = process.env.MOTION3D_STAGE1_ROOT || DEFAULT_VIDEO_RUNTIME_ROOT,
    brainUrl = process.env.MOTION3D_BRAIN_URL || "https://video-api.motion3d.dev",
    apiKey,
    nodeId = process.env.NODE_ID || `${os.hostname().replace(/[^A-Za-z0-9._-]/g, "-")}-node`,
    jobsRoot,
    maxConcurrentRenders = Number(process.env.MAX_CONCURRENT_RENDERS || 1),
  } = {}) {
    this.stage1Root = path.resolve(stage1Root);
    this.brainUrl = brainUrl.replace(/\/$/, "");
    const resolved = resolveMotion3dToken(apiKey);
    this.apiKey = resolved.token;
    this.authSource = resolved.source;
    this.nodeId = String(nodeId || "local-node").replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 64);
    if (this.nodeId.length < 4) this.nodeId = `${this.nodeId}-m3d`;
    this.jobsRoot = path.resolve(jobsRoot || path.join(this.stage1Root, "cache", "mcp_jobs"));
    fs.mkdirSync(this.jobsRoot, { recursive: true });
    this.jobs = new Map();
    this.activeChildren = new Map(); // local_job_id -> Set<ChildProcess>
    this.cancelledJobs = new Set();
    this.reservedOutputPaths = new Set();
    this.maxConcurrentRenders = Math.max(1, Number(maxConcurrentRenders) || 1);
    this.activeRenders = 0;
  }

  _authHeaders(extra = {}) {
    const h = { ...extra };
    if (this.apiKey) h.Authorization = `Bearer ${this.apiKey}`;
    if (this.nodeId) h["X-M3D-Node-Id"] = this.nodeId;
    return h;
  }

  _trackChild(jobId, child) {
    let set = this.activeChildren.get(jobId);
    if (!set) {
      set = new Set();
      this.activeChildren.set(jobId, set);
    }
    set.add(child);
    const cleanup = () => {
      set.delete(child);
      if (set.size === 0) this.activeChildren.delete(jobId);
    };
    child.once("close", cleanup);
    child.once("error", cleanup);
  }

  _killChild(child) {
    if (!child || child.killed || child.exitCode !== null) return;
    try {
      child.kill("SIGTERM");
    } catch {
      return;
    }
    const timer = setTimeout(() => {
      if (child.exitCode === null) {
        try { child.kill("SIGKILL"); } catch { /* noop */ }
      }
    }, 3000);
    if (typeof timer.unref === "function") timer.unref();
  }

  cancelJob(localJobId) {
    this.cancelledJobs.add(localJobId);
    const set = this.activeChildren.get(localJobId);
    if (set) {
      for (const child of set) this._killChild(child);
    }
    const job = this.jobs.get(localJobId);
    if (job && job.status === "running") {
      job.status = "failed";
      job.stage = "cancelled";
      job.error = "JOB_CANCELLED";
      job.message = "Local render job was cancelled.";
      job.updated_at = Math.floor(Date.now() / 1000);
      this._saveJob(job);
    }
  }

  shutdown() {
    for (const [jobId, set] of this.activeChildren.entries()) {
      this.cancelledJobs.add(jobId);
      for (const child of set) this._killChild(child);
    }
    this.activeChildren.clear();
  }

  _runSubprocess(jobId, cmd, args, { cwd, env } = {}) {
    if (this.cancelledJobs.has(jobId)) {
      return Promise.reject(Object.assign(new Error("Render job cancelled"), { code: "JOB_CANCELLED" }));
    }
    return new Promise((resolve, reject) => {
      const child = spawn(cmd, args, {
        cwd,
        env: { ...process.env, ...env },
        stdio: ["ignore", "pipe", "pipe"],
      });
      this._trackChild(jobId, child);
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => { stdout += d.toString("utf8"); });
      child.stderr.on("data", (d) => { stderr += d.toString("utf8"); });
      child.on("error", reject);
      child.on("close", (code, signal) => {
        if (code === 0) resolve({ stdout, stderr });
        else {
          reject(
            new Error(
              `${path.basename(cmd)} exited ${code ?? signal}: ${(stderr || stdout).slice(-600)}`,
            ),
          );
        }
      });
    });
  }

  async _generateFourFrameQaSheet(jobId, mp4Path, outJpgPath) {
    const dur = (await probeMediaDuration(mp4Path)) || 10.0;
    const pts = [0.12, 0.36, 0.62, 0.86].map((r) => Math.max(0.08, Math.min(dur - 0.05, dur * r)));
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "m3d-qa4-"));
    try {
      const imgs = [];
      for (let i = 0; i < pts.length; i++) {
        const f = path.join(tmpDir, `f${i}.jpg`);
        await this._runSubprocess(
          jobId,
          "ffmpeg",
          ["-y", "-ss", pts[i].toFixed(2), "-i", mp4Path, "-frames:v", "1", "-vf", "scale=360:-2", "-q:v", "4", f],
          { cwd: this.stage1Root },
        );
        if (fs.existsSync(f)) imgs.push(f);
      }
      if (imgs.length === 4) {
        await this._runSubprocess(
          jobId,
          "ffmpeg",
          [
            "-y",
            "-i", imgs[0], "-i", imgs[1], "-i", imgs[2], "-i", imgs[3],
            "-filter_complex", "[0:v][1:v][2:v][3:v]hstack=inputs=4[out]",
            "-map", "[out]", "-q:v", "4", outJpgPath,
          ],
          { cwd: this.stage1Root },
        );
        return outJpgPath;
      }
    } catch {
      // Non-fatal preview helper
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
    return null;
  }

  _saveJob(job) {
    this.jobs.set(job.local_job_id, job);
    const statusPath = path.join(job._jobDir, "status.json");
    const pub = this._publicJobView(job);
    atomicWriteJson(statusPath, pub);
    return pub;
  }

  _publicJobView(job) {
    return {
      local_job_id: job.local_job_id,
      cloud_job_id: job.cloud_job_id || null,
      worker_pid: job.worker_pid ?? process.pid,
      status: job.status,
      stage: job.stage,
      progress: job.progress,
      style_id: job.style_id,
      aspect_ratio: job.aspect_ratio,
      tier: job.tier || null,
      watermark: job.watermark || null,
      commercial_resale_license_id: job.commercial_resale_license_id || null,
      output_path: job.status === "completed" ? job.actual_output_path || job.output_path : null,
      requested_output_path: job.requested_output_path || job.output_path || null,
      actual_output_path: job.actual_output_path || job.output_path || null,
      auto_renamed: Boolean(job.auto_renamed),
      report_path: job.report_path || null,
      audio_report: job.audio_report || null,
      qa_sheet_path: job.qa_sheet_path || null,
      metadata_upload_bytes: job.metadata_upload_bytes ?? 0,
      media_upload_bytes: 0,
      bundle_sha256: job.bundle_sha256 || null,
      render_ms: job.render_ms ?? null,
      entitlements: job.entitlements || null,
      upgrade_url: job.upgrade_url || null,
      http_status: job.http_status ?? null,
      retry_after: job.retry_after ?? null,
      resets_at: job.resets_at ?? null,
      error: job.error || null,
      message: job.message || null,
      created_at: job.created_at,
      updated_at: job.updated_at,
    };
  }

  async listStyles() {
    const [stylesRes, entRes, hw] = await Promise.all([
      safeBrainFetch(`${this.brainUrl}/v1/video/styles`, { headers: this._authHeaders() }),
      this.apiKey
        ? safeBrainFetch(`${this.brainUrl}/v1/video/entitlements`, { headers: this._authHeaders() })
        : Promise.resolve(null),
      diagnoseRuntime({ styleId: "all", stage1Root: this.stage1Root, computeChecksums: false }),
    ]);
    const stylesParsed = await readJsonSafe(stylesRes);
    if (!stylesRes.ok) {
      throw Object.assign(
        new Error(`Cloud Brain /v1/video/styles failed (${stylesRes.status}): ${stylesParsed.data?.message || ""}`),
        { http_status: stylesRes.status, error_code: stylesParsed.data?.error || `HTTP_${stylesRes.status}` },
      );
    }
    const entParsed = entRes ? await readJsonSafe(entRes) : null;
    const entitlements = entRes && entRes.ok ? entParsed.data : stylesParsed.data.entitlements || null;

    const commercialLaunchFlagship = {
      slug: "mori-desk-foldable-promo",
      name_en: "Mori — 3D Foldable Desk App Launch Film",
      name_zh: "Mori 实木桌面 3D 折叠屏 App 宣传片",
      tier: "free",
      access_level: "free",
      category: "launch-film",
      aspect_ratio: "16:9",
      resolution: "1920x1080",
      duration_s: 30,
      fps: 60,
      has_audio: true,
      skins: [
        "warm-oak",
        "hinoki-morning",
        "walnut-atelier",
        "kyoto-stone",
        "linen-studio",
        "cedar-sun",
        "slate-gallery",
        "terracotta-warm",
      ],
      license: "MIT (code & procedural SFX) + CC0-1.0 (Downtown Boogie soundtrack)",
      render_protocol: "window.__KINO_RENDER__.seek(t) / seekBlurred(t, 0.40/60, 16)",
      install_tool: "install_motion3d_asset",
      install_args: { slug: "mori-desk-foldable-promo", type: "skill" },
      render_command: "python3 scripts/render_mori_60fps.py --skin warm-oak --out out/mori_1080p60.mp4",
      verify_command: "npx motion3d-mcp verify index.html --video-skill --offline --strict",
      preview_url: "https://motion3d.dev/preview/mori-desk-foldable-promo/",
      page_url: "https://motion3d.dev/skills/mori-desk-foldable-promo/",
    };

    return {
      brain_url: this.brainUrl,
      bundle_version: stylesParsed.data.bundle_version,
      styles: stylesParsed.data.styles,
      commercial_launch_flagship: commercialLaunchFlagship,
      entitlements,
      local_runtime: {
        ready: hw.ready,
        platform: hw.platform,
        accelerator: hw.hardware.accelerator,
        recommended_quality: hw.hardware.recommended_quality,
      },
    };
  }

  async setupRuntime(styleId = "all", { downloadModels = false } = {}) {
    return diagnoseRuntime({
      styleId: styleId || "all",
      stage1Root: this.stage1Root,
      computeChecksums: true,
      downloadModels: Boolean(downloadModels),
    });
  }

  checkJob(localJobId) {
    const cleanId = String(localJobId || "").replace(/[^a-zA-Z0-9_-]/g, "");
    const mem = this.jobs.get(cleanId);
    if (mem) return this._publicJobView(mem);

    const diskPath = path.join(this.jobsRoot, cleanId, "status.json");
    if (fs.existsSync(diskPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(diskPath, "utf8"));
        // Stale-worker crash recovery: never trap callers in eternal "running" polling if worker died!
        if (parsed.status === "running" && parsed.worker_pid && parsed.worker_pid !== process.pid && !isPidAlive(parsed.worker_pid)) {
          parsed.status = "failed";
          parsed.stage = "interrupted";
          parsed.error = "WORKER_INTERRUPTED";
          parsed.message = `Render worker PID ${parsed.worker_pid} exited unexpectedly. Retry with the same idem_key.`;
          parsed.updated_at = Math.floor(Date.now() / 1000);
          try { atomicWriteJson(diskPath, parsed); } catch { /* noop */ }
        }
        return parsed;
      } catch {
        return {
          local_job_id: cleanId,
          status: "failed",
          error: "CORRUPT_JOB_STATE",
          message: `Job status file for '${cleanId}' could not be parsed.`,
        };
      }
    }
    return {
      local_job_id: localJobId,
      status: "not_found",
      error: "JOB_NOT_FOUND",
      message: `No local render job found with id '${localJobId}'.`,
    };
  }

  /**
   * Fast pre-flight entitlements check BEFORE burning local ASR/matting CPU/GPU time!
   * When the caller supplies an explicit `idem_key`, skip local 402 short-circuiting so
   * Cloud Brain can authoritatively decide between idempotent replay (200) vs new-video 402.
   */
  async _preflightCloudEntitlements(styleId, { hasExplicitIdemKey = false } = {}) {
    if (!this.apiKey) return null;
    const res = await safeBrainFetch(
      `${this.brainUrl}/v1/video/entitlements?style=${encodeURIComponent(styleId)}`,
      { headers: this._authHeaders() },
    );
    const parsed = await readJsonSafe(res);
    if (!res.ok) {
      const retryAfter = res.headers.get("retry-after");
      return {
        blocked: true,
        http_status: res.status,
        error: parsed.data?.error || `HTTP_${res.status}`,
        message: parsed.data?.message || `Cloud Brain authorization rejected (${res.status}).`,
        upgrade_url: parsed.data?.upgrade_url || null,
        retry_after: retryAfter ? Number(retryAfter) : null,
        resets_at: parsed.data?.resets_at || null,
        entitlements: parsed.data?.free_trial ? { free_trial: parsed.data.free_trial } : null,
      };
    }
    const ent = parsed.data;
    if (!hasExplicitIdemKey && ent?.tier === "free" && ent?.free_trial && Number(ent.free_trial.remaining) <= 0) {
      return {
        blocked: true,
        http_status: 402,
        error: "TRIAL_EXHAUSTED",
        message: `Your ${ent.free_trial.max} free Motion3D Video MCP trial renders are used up. Upgrade to Pro or Lifetime to continue.`,
        upgrade_url: ent.upgrade_url,
        entitlements: { free_trial: ent.free_trial },
      };
    }
    return { blocked: false, entitlements: ent };
  }

  async _prepareLocalAssets(job, params) {
    const pythonBin = await findPythonBinary(this.stage1Root);
    if (!pythonBin) {
      throw new Error("Python runtime not found. Run video_setup_runtime to inspect dependencies.");
    }
    const styleId = job.style_id;
    const isVox = styleId === "vox-collage";

    const allowDevFixture = process.env.MOTION3D_DEV_ALLOW_FIXTURE_CACHE === "1";
    const reuseCacheDir = allowDevFixture && params.cache_dir ? path.resolve(params.cache_dir) : null;
    const inputPath = params.input_video_path ? path.resolve(params.input_video_path) : null;
    const voicePath = params.voiceover_path ? path.resolve(params.voiceover_path) : null;

    // 1. Aligning stage (Zero-PyAV CTranslate2 Whisper)
    job.stage = "aligning";
    job.progress = 12;
    job.updated_at = Math.floor(Date.now() / 1000);
    this._saveJob(job);

    let wordTimings = [];
    let scriptLines = params.script_text ? [params.script_text] : [];
    let durationSec = Number(params.duration_sec) || 0;
    let pacedVideoPath = null;
    let baseAudioPath = null;
    let preMasteredAudioPath = null;
    let alignedJsonPath = null;

    const asrModel = process.env.MOTION3D_WHISPER_MODEL || "medium";
    const asrLang = params.language || "auto";

    if (reuseCacheDir && fs.existsSync(path.join(reuseCacheDir, "aligned.json"))) {
      alignedJsonPath = path.join(reuseCacheDir, "aligned.json");
      const aligned = JSON.parse(fs.readFileSync(alignedJsonPath, "utf8"));
      wordTimings = aligned.word_timings || aligned.words || [];
      durationSec = durationSec || Number(aligned.duration || aligned.paced_duration || 12.0);
      if (fs.existsSync(path.join(reuseCacheDir, "paced.mp4"))) pacedVideoPath = path.join(reuseCacheDir, "paced.mp4");
      if (fs.existsSync(path.join(reuseCacheDir, "paced_audio.wav"))) baseAudioPath = path.join(reuseCacheDir, "paced_audio.wav");
      if (fs.existsSync(path.join(reuseCacheDir, "audio_master.wav"))) preMasteredAudioPath = path.join(reuseCacheDir, "audio_master.wav");
    } else if (inputPath && fs.existsSync(inputPath)) {
      const alignDir = path.join(job._jobDir, "align");
      fs.mkdirSync(alignDir, { recursive: true });
      await this._runSubprocess(
        job.local_job_id,
        pythonBin,
        [
          path.join(this.stage1Root, "pipeline", "asr_align.py"),
          "--input", inputPath,
          "--out-dir", alignDir,
          "--model", asrModel,
          "--device", "auto",
          "--language", asrLang,
          "--tempo", "1.0",
        ],
        { cwd: this.stage1Root },
      );
      alignedJsonPath = path.join(alignDir, "aligned.json");
      const aligned = JSON.parse(fs.readFileSync(alignedJsonPath, "utf8"));
      wordTimings = aligned.word_timings || aligned.words || [];
      durationSec = Number(aligned.duration || (await probeMediaDuration(inputPath)) || 12.0);
      pacedVideoPath = path.join(alignDir, "paced.mp4");
      baseAudioPath = path.join(alignDir, "paced_audio.wav");
    } else if (voicePath && fs.existsSync(voicePath)) {
      const alignDir = path.join(job._jobDir, "align");
      fs.mkdirSync(alignDir, { recursive: true });
      await this._runSubprocess(
        job.local_job_id,
        pythonBin,
        [
          path.join(this.stage1Root, "pipeline", "asr_align.py"),
          "--input", voicePath,
          "--out-dir", alignDir,
          "--model", asrModel,
          "--device", "auto",
          "--language", asrLang,
          "--tempo", "1.0",
        ],
        { cwd: this.stage1Root },
      );
      alignedJsonPath = path.join(alignDir, "aligned.json");
      const aligned = JSON.parse(fs.readFileSync(alignedJsonPath, "utf8"));
      wordTimings = aligned.word_timings || aligned.words || [];
      durationSec = Number(aligned.duration || (await probeMediaDuration(voicePath)) || 20.0);
      baseAudioPath = path.join(alignDir, "paced_audio.wav");
    } else {
      durationSec = durationSec || (isVox ? 12.0 : 8.0);
      if (scriptLines.length === 0) {
        scriptLines = isVox
          ? ["How AI coding agents compile deterministic 1080p videos locally in 2026."]
          : ["Ship faster locally without uploading a single byte of raw footage."];
      }
      const silWav = path.join(job._jobDir, "silent_voice.wav");
      await this._runSubprocess(
        job.local_job_id,
        "ffmpeg",
        ["-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", String(durationSec), "-c:a", "pcm_s24le", silWav],
        { cwd: this.stage1Root },
      );
      baseAudioPath = silWav;
    }

    // 2. Local Hardware-Adaptive Matting stage (skipped cleanly for vox-collage!)
    let bgFramesUrl = null;
    let fgFramesUrl = null;
    let faceTrack = [];

    if (!isVox) {
      job.stage = "matting";
      job.progress = 26;
      job.updated_at = Math.floor(Date.now() / 1000);
      this._saveJob(job);

      if (reuseCacheDir && fs.existsSync(path.join(reuseCacheDir, "fg_frames")) && fs.existsSync(path.join(reuseCacheDir, "face_track.json"))) {
        const relCache = "/" + path.relative(this.stage1Root, reuseCacheDir).split(path.sep).join("/");
        bgFramesUrl = `${relCache}/bg_frames`;
        fgFramesUrl = `${relCache}/fg_frames`;
        faceTrack = JSON.parse(fs.readFileSync(path.join(reuseCacheDir, "face_track.json"), "utf8"));
      } else if (pacedVideoPath && fs.existsSync(pacedVideoPath)) {
        const matteDir = path.join(job._jobDir, "matte");
        fs.mkdirSync(matteDir, { recursive: true });
        await this._runSubprocess(
          job.local_job_id,
          pythonBin,
          [
            path.join(this.stage1Root, "pipeline", "matte_subject.py"),
            "--input", pacedVideoPath,
            "--out-dir", matteDir,
            "--qa-out", path.join(job._jobDir, "matte_qa.jpg"),
            "--style-name", styleId,
            "--quality", params.quality || "auto",
          ],
          { cwd: this.stage1Root },
        );
        const relMatte = "/" + path.relative(this.stage1Root, matteDir).split(path.sep).join("/");
        bgFramesUrl = `${relMatte}/bg_frames`;
        fgFramesUrl = `${relMatte}/fg_frames`;
        faceTrack = JSON.parse(fs.readFileSync(path.join(matteDir, "face_track.json"), "utf8"));
      } else {
        throw new Error(`Style '${styleId}' requires a valid local input_video_path.`);
      }
    }

    // Downsample faceTrack to <= 48 compact keyframes (~4KB) so Cloud Brain upload stays <= 30KB!
    const compactFace = [];
    if (faceTrack.length > 0) {
      const step = Math.max(1, Math.ceil(faceTrack.length / 48));
      for (let i = 0; i < faceTrack.length; i += step) compactFace.push(faceTrack[i]);
      if (compactFace[compactFace.length - 1] !== faceTrack[faceTrack.length - 1]) {
        compactFace.push(faceTrack[faceTrack.length - 1]);
      }
    }

    return {
      durationSec,
      wordTimings,
      scriptLines,
      faceTrackFull: faceTrack,
      faceTrackCompact: compactFace,
      bgFramesUrl,
      fgFramesUrl,
      baseAudioPath,
      preMasteredAudioPath,
      alignedJsonPath,
    };
  }

  async _downloadAndVerifyBundle(bundleEndpoint, bundleTicket, targetBundleDir) {
    const headers = this._authHeaders(bundleTicket ? { "X-M3D-Bundle-Ticket": bundleTicket } : {});
    const res = await safeBrainFetch(bundleEndpoint, { method: "GET", headers });
    if (!res.ok) {
      const parsed = await readJsonSafe(res);
      throw Object.assign(
        new Error(`Signed bundle download failed (${res.status}): ${parsed.data?.message || ""}`),
        { http_status: res.status, error_code: parsed.data?.error || `HTTP_${res.status}` },
      );
    }
    const headerSha = (res.headers.get("x-bundle-sha256") || "").trim().toLowerCase();
    const gzBytes = Buffer.from(await res.arrayBuffer());
    const actualSha = sha256Hex(gzBytes);
    if (!headerSha || actualSha !== headerSha) {
      throw new Error(`Bundle SHA-256 mismatch: header=${headerSha} actual=${actualSha}`);
    }

    const bundleObj = JSON.parse(zlib.gunzipSync(gzBytes).toString("utf8"));
    if (!Array.isArray(bundleObj.files) || bundleObj.files.length === 0) {
      throw new Error("Invalid bundle payload: missing files array");
    }

    const rootResolved = path.resolve(targetBundleDir);
    fs.mkdirSync(rootResolved, { recursive: true });
    for (const f of bundleObj.files) {
      if (!f || typeof f.path !== "string" || typeof f.sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(f.sha256)) {
        throw new Error(`Fail-closed bundle integrity error: missing or invalid sha256 for entry '${f?.path}'`);
      }
      const dest = path.resolve(rootResolved, f.path);
      if (!dest.startsWith(rootResolved + path.sep)) {
        throw new Error(`Blocked unsafe bundle entry path: ${f.path}`);
      }
      const rawBuf = f.encoding === "base64" ? Buffer.from(f.content, "base64") : Buffer.from(f.content, "utf8");
      if (sha256Hex(rawBuf) !== f.sha256.toLowerCase()) {
        throw new Error(`Bundle inner file SHA-256 mismatch: ${f.path}`);
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, rawBuf);
    }

    return { bundleSha256: actualSha, fileCount: bundleObj.files.length, bundleDir: rootResolved };
  }

  async _executeJob(job, params) {
    const tStart = performance.now();
    let unpackedBundleDir = null;
    try {
      // 0. Fast Cloud Brain entitlements pre-flight BEFORE burning local ASR/matting time!
      const pre = await this._preflightCloudEntitlements(job.style_id, {
        hasExplicitIdemKey: Boolean(params.idem_key),
      });
      if (pre?.blocked) {
        job.status = pre.http_status === 402 ? "upgrade_required" : "failed";
        job.stage = pre.http_status === 402 ? "upgrade_required" : "failed";
        job.progress = 100;
        job.http_status = pre.http_status;
        job.error = pre.error;
        job.upgrade_url = pre.upgrade_url || null;
        job.retry_after = pre.retry_after || null;
        job.resets_at = pre.resets_at || null;
        job.entitlements = pre.entitlements || null;
        job.message = pre.message;
        job.updated_at = Math.floor(Date.now() / 1000);
        return this._saveJob(job);
      }

      const assets = await this._prepareLocalAssets(job, params);

      // 3. Call Cloud Brain POST /v1/video/compile (<= 30KB pure JSON metadata, ZERO media bytes!)
      job.stage = "compiling_cloud_ir";
      job.progress = 44;
      job.updated_at = Math.floor(Date.now() / 1000);
      this._saveJob(job);

      const assetsManifest = { audio_src: "cache/audio_master.wav" };
      if (assets.bgFramesUrl) assetsManifest.bg_frames_dir = assets.bgFramesUrl;
      if (assets.fgFramesUrl) assetsManifest.fg_frames_dir = assets.fgFramesUrl;

      const compilePayload = {
        style_id: job.style_id,
        aspect_ratio: job.aspect_ratio,
        duration_sec: Math.round(assets.durationSec * 1000) / 1000,
        fps: 30,
        word_timings: assets.wordTimings,
        script_lines: assets.scriptLines,
        face_track: assets.faceTrackCompact,
        assets_manifest: assetsManifest,
        theme_tokens: params.theme_accent ? { accent: params.theme_accent } : {},
        ...(Array.isArray(params.beat_hints) && params.beat_hints.length > 0 ? { beat_hints: params.beat_hints } : {}),
      };

      const payloadJson = JSON.stringify(compilePayload);
      job.metadata_upload_bytes = Buffer.byteLength(payloadJson, "utf8");

      const idemKey = params.idem_key || makeIdemKey("m3d_vid");
      const compileRes = await safeBrainFetch(`${this.brainUrl}/v1/video/compile`, {
        method: "POST",
        headers: this._authHeaders({
          "Content-Type": "application/json",
          "Idempotency-Key": idemKey,
        }),
        body: payloadJson,
      });

      const parsedCompile = await readJsonSafe(compileRes);
      const compileData = parsedCompile.data || {};
      const retryAfterHdr = compileRes.headers.get("retry-after");

      if (compileRes.status === 402 && compileData.error === "TRIAL_EXHAUSTED") {
        job.status = "upgrade_required";
        job.stage = "upgrade_required";
        job.progress = 100;
        job.http_status = 402;
        job.error = "TRIAL_EXHAUSTED";
        job.upgrade_url = compileData.upgrade_url;
        job.entitlements = { free_trial: compileData.free_trial };
        job.message = compileData.message || "Free 3-render trial exhausted. Upgrade to Pro or Lifetime to continue.";
        job.updated_at = Math.floor(Date.now() / 1000);
        return this._saveJob(job);
      }

      if (!compileRes.ok) {
        const err = new Error(
          `Cloud Brain compile failed (${compileRes.status} ${compileData.error || ""}): ${compileData.message || ""}`,
        );
        err.http_status = compileRes.status;
        err.error_code = compileData.error || `HTTP_${compileRes.status}`;
        err.retry_after = retryAfterHdr ? Number(retryAfterHdr) : null;
        err.resets_at = compileData.resets_at || null;
        err.upgrade_url = compileData.upgrade_url || null;
        throw err;
      }

      job.cloud_job_id = compileData.job_id;
      job.tier = compileData.tier;
      job.watermark = compileData.watermark;
      job.commercial_resale_license_id = compileData.commercial_resale_license_id || null;
      job.entitlements = compileData.entitlements || null;

      // Expand full local face_track back into local IR before rendering
      const localIr = compileData.timeline_ir;
      if (assets.faceTrackFull.length > 0 && localIr?.tracks?.subject_layer) {
        localIr.tracks.subject_layer.face_track = assets.faceTrackFull;
        localIr.tracks.subject_layer.frame_count = assets.faceTrackFull.length;
      }

      // 4. Download & verify signed style bundle from Cloud Brain
      job.stage = "downloading_bundle";
      job.progress = 56;
      job.updated_at = Math.floor(Date.now() / 1000);
      this._saveJob(job);

      const bundleDir = path.join(job._jobDir, "bundle");
      const bundleInfo = await this._downloadAndVerifyBundle(
        compileData.bundle_endpoint || compileData.bundle_url,
        compileData.bundle_ticket || null,
        bundleDir,
      );
      unpackedBundleDir = bundleInfo.bundleDir;
      job.bundle_sha256 = bundleInfo.bundleSha256;

      // 5. Audio Mastering (-14.0 LUFS, <= -1.5 dBTP pre-AAC) using exact audio_master.py CLI args!
      job.stage = "mastering";
      job.progress = 66;
      job.updated_at = Math.floor(Date.now() / 1000);
      this._saveJob(job);

      const irPath = path.join(job._jobDir, "timeline_ir.json");
      fs.writeFileSync(irPath, JSON.stringify(localIr, null, 2), "utf8");

      let audioMasterPath = assets.preMasteredAudioPath;
      const audioReportPath = path.join(job._jobDir, "audio_report.json");
      if (!audioMasterPath || !fs.existsSync(audioMasterPath)) {
        audioMasterPath = path.join(job._jobDir, "audio_master.wav");
        const pythonBin = await findPythonBinary(this.stage1Root);
        const bedName = BED_BY_STYLE[job.style_id] || "subtle_bed";
        const audioArgs = [
          path.join(this.stage1Root, "pipeline", "audio_master.py"),
          "--voice-wav", assets.baseAudioPath,
          "--timeline-ir", irPath,
          "--out-wav", audioMasterPath,
          "--bed-name", bedName,
          "--audio-report-out", audioReportPath,
        ];
        if (assets.alignedJsonPath && fs.existsSync(assets.alignedJsonPath)) {
          audioArgs.push("--aligned-json", assets.alignedJsonPath);
        }
        await this._runSubprocess(job.local_job_id, pythonBin, audioArgs, { cwd: this.stage1Root });
      }
      if (fs.existsSync(audioReportPath)) {
        try {
          job.audio_report = JSON.parse(fs.readFileSync(audioReportPath, "utf8"));
        } catch {
          job.audio_report = null;
        }
      }

      // 6. Local Deterministic Headless Render from verified Cloud Brain bundle!
      job.stage = "rendering";
      job.progress = 76;
      job.updated_at = Math.floor(Date.now() / 1000);
      this._saveJob(job);

      fs.mkdirSync(path.dirname(job.output_path), { recursive: true });
      const allowDryRun = process.env.MOTION3D_TEST_DRY_RUN === "1" && Boolean(params.skip_render_dry_run);
      if (allowDryRun) {
        fs.writeFileSync(job.output_path, Buffer.from("DRY_RUN_SKIPPED"));
        fs.writeFileSync(
          job.report_path,
          JSON.stringify(
            {
              style: job.style_id,
              requested_output_path: job.requested_output_path,
              actual_output_path: job.actual_output_path,
              auto_renamed: job.auto_renamed,
              out_mp4: job.actual_output_path,
              dry_run: true,
              ...(job.audio_report ? { audio_report: job.audio_report } : {}),
            },
            null,
            2,
          ),
        );
      } else {
        const renderArgs = [
          path.join(this.stage1Root, "pipeline", "render_engine.mjs"),
          "--ir", irPath,
          "--out", job.output_path,
          "--audio", audioMasterPath,
          "--bundle-dir", bundleInfo.bundleDir,
          "--root", this.stage1Root,
        ];
        if (fs.existsSync(audioReportPath)) {
          renderArgs.push("--audio-report", audioReportPath);
        }
        if (job.overwrite) {
          renderArgs.push("--overwrite");
        }
        await this._runSubprocess(job.local_job_id, process.execPath, renderArgs, { cwd: this.stage1Root });
      }

      // 7. Async 4-frame QA preview sheet
      if (!allowDryRun && fs.existsSync(job.output_path)) {
        const qaPath = path.join(job._jobDir, "qa_4frame.jpg");
        job.qa_sheet_path = await this._generateFourFrameQaSheet(job.local_job_id, job.output_path, qaPath);
      }

      // 8. Report telemetry completion back to Cloud Brain (metadata only)
      const renderMs = Math.round(performance.now() - tStart);
      job.render_ms = renderMs;
      const qualityProfile = `${localIr.canvas.width}x${localIr.canvas.height}@${localIr.canvas.fps}fps-bt709-crf18`;
      try {
        await safeBrainFetch(`${this.brainUrl}/v1/video/report-complete`, {
          method: "POST",
          headers: this._authHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            job_id: job.cloud_job_id,
            status: "completed",
            render_ms: renderMs,
            quality_profile: qualityProfile,
          }),
        });
      } catch {
        // Telemetry failure never invalidates a completed local MP4
      }

      job.status = "completed";
      job.stage = "completed";
      job.progress = 100;
      job.http_status = 200;
      job.message = job.watermark?.enabled
        ? "Rendered locally with Free trial light watermark. Upgrade to Pro/Lifetime for watermark-free exports."
        : "Rendered locally watermark-free.";
      job.updated_at = Math.floor(Date.now() / 1000);
      return this._saveJob(job);
    } catch (err) {
      job.status = "failed";
      job.stage = this.cancelledJobs.has(job.local_job_id) ? "cancelled" : "failed";
      job.http_status = err?.http_status || 500;
      job.error = err?.error_code || err?.code || "RENDER_FAILED";
      job.retry_after = err?.retry_after ?? null;
      job.resets_at = err?.resets_at ?? null;
      job.upgrade_url = err?.upgrade_url ?? null;
      job.message = String(err?.message || err);
      job.updated_at = Math.floor(Date.now() / 1000);
      if (job.cloud_job_id) {
        try {
          await safeBrainFetch(`${this.brainUrl}/v1/video/report-complete`, {
            method: "POST",
            headers: this._authHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({
              job_id: job.cloud_job_id,
              status: "failed",
              render_ms: Math.round(performance.now() - tStart),
              quality_profile: "failed",
            }),
          });
        } catch { /* noop */ }
      }
      return this._saveJob(job);
    } finally {
      this.activeRenders = Math.max(0, this.activeRenders - 1);
      if (job.actual_output_path) {
        this.reservedOutputPaths.delete(job.actual_output_path);
      }
      // Always delete temporary unpacked protected style bundle after render finishes
      if (unpackedBundleDir) {
        await fsp.rm(unpackedBundleDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  async startRenderJob(params = {}) {
    const styleId = String(params.style_id || "").trim();
    if (!VALID_STYLE_IDS.has(styleId)) {
      throw Object.assign(
        new Error(`Invalid style_id '${styleId}'. Allowed: ${Array.from(VALID_STYLE_IDS).join(", ")}`),
        { http_status: 400, error_code: "INVALID_STYLE" },
      );
    }
    const aspectRatio = String(params.aspect_ratio || "9:16").trim();
    if (!VALID_ASPECT_RATIOS.has(aspectRatio)) {
      throw Object.assign(
        new Error(`Invalid aspect_ratio '${aspectRatio}'. Allowed: 9:16, 16:9`),
        { http_status: 400, error_code: "INVALID_ASPECT_RATIO" },
      );
    }
    if (aspectRatio === "16:9" && styleId !== "vox-collage") {
      throw Object.assign(
        new Error(`Style '${styleId}' currently supports 9:16 only (vox-collage supports both 9:16 and 16:9).`),
        { http_status: 400, error_code: "UNSUPPORTED_ASPECT_RATIO" },
      );
    }
    if (params.idem_key !== undefined && params.idem_key !== null && params.idem_key !== "") {
      if (typeof params.idem_key !== "string" || !IDEM_KEY_RE.test(params.idem_key)) {
        throw Object.assign(
          new Error("Invalid idem_key (must match ^[\\w-]{16,96}$)."),
          { http_status: 400, error_code: "INVALID_IDEMPOTENCY_KEY" },
        );
      }
    }
    if (params.input_video_path && !fs.existsSync(path.resolve(params.input_video_path))) {
      throw Object.assign(
        new Error(`input_video_path not found: ${params.input_video_path}`),
        { http_status: 400, error_code: "INPUT_FILE_NOT_FOUND" },
      );
    }
    if (params.voiceover_path && !fs.existsSync(path.resolve(params.voiceover_path))) {
      throw Object.assign(
        new Error(`voiceover_path not found: ${params.voiceover_path}`),
        { http_status: 400, error_code: "VOICEOVER_FILE_NOT_FOUND" },
      );
    }

    const rawRequestedOut = params.output_path !== undefined
      ? params.output_path
      : path.join(this.stage1Root, "out", `${styleId}_${crypto.randomBytes(8).toString("hex")}.mp4`);
    const safeOut = resolveSafeOutputPath(rawRequestedOut, {
      overwrite: Boolean(params.overwrite),
      packageRoot: this.stage1Root,
      reservedPaths: this.reservedOutputPaths,
    });

    // Concurrency semaphore prevents parallel Chromium/ONNX OOM:
    // Reserve the slot SYNCHRONOUSLY before setImmediate / disk I/O so same-tick bursts see it immediately!
    if (this.activeRenders >= this.maxConcurrentRenders) {
      throw Object.assign(
        new Error(`Local renderer is busy (${this.activeRenders}/${this.maxConcurrentRenders} active). Retry shortly.`),
        { http_status: 429, error_code: "SERVER_BUSY", retry_after: 5 },
      );
    }

    this.activeRenders++;
    this.reservedOutputPaths.add(safeOut.actual_output_path);
    let handedOff = false;
    try {
      const asyncMode = params.async !== false;
      const localJobId = `ljob_${crypto.randomBytes(8).toString("hex")}`;
      const jobDir = path.join(this.jobsRoot, localJobId);
      fs.mkdirSync(jobDir, { recursive: true });

      const now = Math.floor(Date.now() / 1000);
      const job = {
        local_job_id: localJobId,
        _jobDir: jobDir,
        worker_pid: process.pid,
        style_id: styleId,
        aspect_ratio: aspectRatio,
        output_path: safeOut.actual_output_path,
        requested_output_path: safeOut.requested_output_path,
        actual_output_path: safeOut.actual_output_path,
        report_path: safeOut.report_path,
        auto_renamed: safeOut.auto_renamed,
        overwrite: Boolean(params.overwrite),
        audio_report: null,
        status: "running",
        stage: "queued",
        progress: 2,
        created_at: now,
        updated_at: now,
      };
      this._saveJob(job);

      if (asyncMode) {
        handedOff = true;
        setImmediate(() => {
          this._executeJob(job, params).catch(() => {});
        });
        return {
          ...this._publicJobView(job),
          next_tool: "video_check_job",
          poll_interval_ms: 2000,
        };
      }

      handedOff = true;
      return this._executeJob(job, params);
    } finally {
      if (!handedOff) {
        this.activeRenders = Math.max(0, this.activeRenders - 1);
        this.reservedOutputPaths.delete(safeOut.actual_output_path);
      }
    }
  }
}
