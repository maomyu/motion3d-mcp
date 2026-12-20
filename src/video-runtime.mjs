/**
 * Motion3D Video MCP · Stage 2 Wave S2-V2-B
 * Async Hardware & Runtime Diagnostics + SHA-256 Locked Lazy Model Verification & Atomic Downloader
 *
 * Inspects Chrome/Chromium/Edge, FFmpeg/FFprobe, Python venv + ONNXRuntime providers + zero-PyAV ASR deps,
 * local Whisper CTranslate2 cache, and verifies ONNX weights strictly against locked SHA-256 & byte lengths.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const MODEL_MANIFEST = {
  "birefnet-general-lite": {
    id: "birefnet-general-lite",
    file: "birefnet-general-lite.onnx",
    license: "MIT",
    required_for: "studio",
    expected_bytes: 224005088,
    sha256: "5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333",
    download_url:
      "https://github.com/danielgatis/rembg/releases/download/v0.0.0/BiRefNet-general-bb_swin_v1_tiny-epoch_232.onnx",
  },
  "modnet-portrait": {
    id: "modnet-portrait",
    file: "modnet_portrait.onnx",
    license: "Apache-2.0",
    required_for: "fast",
    expected_bytes: 25888640,
    sha256: "07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9",
    download_url:
      "https://huggingface.co/Xenova/modnet/resolve/main/onnx/model.onnx",
  },
};

const STYLE_MODEL_REQS = {
  billboard: [MODEL_MANIFEST["birefnet-general-lite"], MODEL_MANIFEST["modnet-portrait"]],
  layercut: [MODEL_MANIFEST["birefnet-general-lite"], MODEL_MANIFEST["modnet-portrait"]],
  "variety-collage": [MODEL_MANIFEST["birefnet-general-lite"], MODEL_MANIFEST["modnet-portrait"]],
  "vox-collage": [],
};

// In-memory SHA-256 memo keyed by (absPath, size, mtimeMs) so /health & repeated probes never re-hash 239MB
const shaCache = new Map();

export function findChromeBinary() {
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
    process.env.CHROME_BIN,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    ...winCandidates,
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }

  // Fallback: probe Playwright browser cache (`PLAYWRIGHT_BROWSERS_PATH` or default OS cache)
  const pwRoots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    path.join(os.homedir(), ".cache", "ms-playwright"),
    path.join(os.homedir(), "Library", "Caches", "ms-playwright"),
    localAppData ? path.join(localAppData, "ms-playwright") : "",
  ].filter(Boolean);

  for (const root of pwRoots) {
    if (!fs.existsSync(root)) continue;
    try {
      const entries = fs.readdirSync(root).filter((d) => d.startsWith("chromium"));
      for (const dir of entries) {
        const tries = [
          path.join(root, dir, "chrome-linux", "chrome"),
          path.join(root, dir, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"),
          path.join(root, dir, "chrome-win", "chrome.exe"),
        ];
        for (const t of tries) {
          if (fs.existsSync(t)) return t;
        }
      }
    } catch {
      // ignore unreadable cache dir
    }
  }
  return null;
}

export async function findBinaryOnPath(name) {
  try {
    const cmd = process.platform === "win32" ? "where" : "which";
    const { stdout } = await execFileAsync(cmd, [name], { encoding: "utf8", timeout: 2500 });
    return stdout.trim().split(/\r?\n/)[0] || null;
  } catch {
    return null;
  }
}

export async function findPythonBinary(stage1Root) {
  const envPy = process.env.MOTION3D_PYTHON_BIN;
  if (envPy && fs.existsSync(envPy)) return envPy;
  const venvPy = path.join(stage1Root, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  if (fs.existsSync(venvPy)) return venvPy;
  const homeVenvPy = path.join(
    os.homedir(),
    ".motion3d",
    "video-venv",
    process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
  );
  if (fs.existsSync(homeVenvPy)) return homeVenvPy;
  return (await findBinaryOnPath("python3")) || (await findBinaryOnPath("python"));
}

export async function streamFileSha256(filePath) {
  const st = await fsp.stat(filePath);
  const cacheKey = `${filePath}:${st.size}:${Math.floor(st.mtimeMs)}`;
  if (shaCache.has(cacheKey)) return shaCache.get(cacheKey);

  const digest = await new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const rs = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });
    rs.on("data", (chunk) => hash.update(chunk));
    rs.on("error", reject);
    rs.on("end", () => resolve(hash.digest("hex")));
  });
  if (shaCache.size > 64) shaCache.clear();
  shaCache.set(cacheKey, digest);
  return digest;
}

export async function probePythonStack(pythonBin) {
  if (!pythonBin) {
    return {
      available: false,
      providers: [],
      recommended_quality: "fast",
      accelerator: "none",
      packages: { onnxruntime: false, ctranslate2: false, tokenizers: false, cv2: false, pymatting: false },
    };
  }
  try {
    const script = [
      "import json, importlib, platform",
      "pkgs = {}",
      "for mod in ['onnxruntime', 'ctranslate2', 'tokenizers', 'cv2', 'pymatting']:",
      "    try:",
      "        importlib.import_module(mod)",
      "        pkgs[mod] = True",
      "    except Exception:",
      "        pkgs[mod] = False",
      "providers = []",
      "if pkgs['onnxruntime']:",
      "    import onnxruntime as ort",
      "    providers = list(ort.get_available_providers())",
      "print(json.dumps({'pkgs': pkgs, 'providers': providers, 'machine': platform.machine(), 'system': platform.system()}))",
    ].join("\n");

    const { stdout } = await execFileAsync(pythonBin, ["-c", script], { encoding: "utf8", timeout: 6000 });
    const parsed = JSON.parse(stdout.trim());
    const providers = Array.isArray(parsed.providers) ? parsed.providers : [];
    const hwOrder = ["CUDAExecutionProvider", "TensorrtExecutionProvider", "DmlExecutionProvider"];
    if (parsed.system === "Darwin" && parsed.machine === "arm64") {
      hwOrder.push("CoreMLExecutionProvider");
    }
    const hw = hwOrder.find((p) => providers.includes(p)) || null;
    return {
      available: Boolean(parsed.pkgs?.onnxruntime),
      providers,
      accelerator: hw || "CPUExecutionProvider",
      recommended_quality: hw ? "studio" : "fast",
      packages: parsed.pkgs || {},
    };
  } catch {
    return {
      available: false,
      providers: [],
      recommended_quality: "fast",
      accelerator: "none",
      packages: { onnxruntime: false, ctranslate2: false, tokenizers: false, cv2: false, pymatting: false },
    };
  }
}

export function detectLocalWhisperCache() {
  const roots = [];
  if (process.env.WHISPER_MODEL_DIR) {
    const p = path.resolve(process.env.WHISPER_MODEL_DIR);
    if (fs.existsSync(path.join(p, "model.bin")) && fs.existsSync(path.join(p, "tokenizer.json"))) {
      return { ok: true, models: ["custom"], path: p };
    }
  }
  if (process.env.HUGGINGFACE_HUB_CACHE) roots.push(path.resolve(process.env.HUGGINGFACE_HUB_CACHE));
  if (process.env.HF_HOME) {
    roots.push(path.join(path.resolve(process.env.HF_HOME), "hub"));
    roots.push(path.resolve(process.env.HF_HOME));
  }
  roots.push(path.join(os.homedir(), ".cache", "huggingface", "hub"));

  const found = [];
  let firstPath = null;
  for (const size of ["medium", "small", "base", "tiny", "large-v3"]) {
    const slug = `models--Systran--faster-whisper-${size}`;
    for (const root of roots) {
      const snapsDir = path.join(root, slug, "snapshots");
      if (!fs.existsSync(snapsDir)) continue;
      try {
        for (const entry of fs.readdirSync(snapsDir)) {
          const full = path.join(snapsDir, entry);
          if (fs.existsSync(path.join(full, "model.bin")) && fs.existsSync(path.join(full, "tokenizer.json"))) {
            found.push(size);
            if (!firstPath) firstPath = full;
            break;
          }
        }
      } catch {
        // ignore
      }
      if (found.includes(size)) break;
    }
  }
  return { ok: found.length > 0, models: found, path: firstPath };
}

/**
 * Controlled HTTPS download with `redirect: "manual"` (max 5 hops), atomic .tmp write, and strict SHA-256 verification.
 */
async function atomicDownloadVerifiedModel(spec, destPath) {
  let url = spec.download_url;
  let res = null;
  for (let hop = 0; hop <= 5; hop++) {
    const u = new URL(url);
    if (u.protocol !== "https:") {
      throw new Error(`Refusing non-HTTPS model URL: ${url}`);
    }
    res = await fetch(url, { redirect: "manual" });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) throw new Error(`Redirect (${res.status}) without Location for ${spec.id}`);
      url = new URL(loc, url).toString();
      continue;
    }
    break;
  }
  if (!res || !res.ok || !res.body) {
    throw new Error(`Failed to download model ${spec.id} (HTTP ${res?.status || 0})`);
  }

  await fsp.mkdir(path.dirname(destPath), { recursive: true });
  const tmpPath = `${destPath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  const hash = crypto.createHash("sha256");
  let written = 0;
  try {
    const ws = fs.createWriteStream(tmpPath);
    const reader = res.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const buf = Buffer.from(value);
      hash.update(buf);
      written += buf.length;
      if (!ws.write(buf)) {
        await new Promise((r) => ws.once("drain", r));
      }
    }
    await new Promise((resolve, reject) => {
      ws.on("finish", resolve);
      ws.on("error", reject);
      ws.end();
    });
    const actualSha = hash.digest("hex");
    if (written <= 0 || actualSha !== spec.sha256) {
      await fsp.rm(tmpPath, { force: true });
      throw new Error(
        `SHA-256 mismatch for ${spec.id}: expected ${spec.sha256} (${spec.expected_bytes}B), got ${actualSha} (${written}B)`,
      );
    }
    await fsp.rename(tmpPath, destPath);
    return { sha256: actualSha, size_bytes: written };
  } catch (err) {
    await fsp.rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
}

function buildOsRemediation({ chromePath, ffmpegPath, ffprobePath, pythonPath, pyStack, whisper, missingModels }) {
  const tips = [];
  const plat = process.platform;
  if (!chromePath) {
    tips.push(
      plat === "darwin"
        ? "Install Chrome: brew install --cask google-chrome"
        : plat === "win32"
          ? "Install Chrome or Edge: winget install Google.Chrome"
          : "Install Chromium: apt-get update && apt-get install -y chromium",
    );
  }
  if (!ffmpegPath || !ffprobePath) {
    tips.push(
      plat === "darwin"
        ? "Install FFmpeg: brew install ffmpeg"
        : plat === "win32"
          ? "Install FFmpeg: winget install Gyan.FFmpeg"
          : "Install FFmpeg: apt-get update && apt-get install -y ffmpeg",
    );
  }
  const missingPy = Object.entries(pyStack.packages || {})
    .filter(([, ok]) => !ok)
    .map(([k]) => k);
  if (!pythonPath || missingPy.length > 0) {
    tips.push(
      "Install zero-GPL Python runtime: pip install -r docker/requirements.txt (ctranslate2 tokenizers huggingface-hub onnxruntime opencv-python-headless numpy scipy pillow pymatting)",
    );
  }
  if (!whisper.ok) {
    tips.push(
      `Pre-download Whisper CTranslate2 weights (MIT): python3 -c "from huggingface_hub import snapshot_download; snapshot_download('Systran/faster-whisper-medium')"`,
    );
  }
  if (missingModels.length > 0) {
    tips.push(
      `Download verified ONNX matting weights (${missingModels.map((m) => m.id).join(", ")}): run video_setup_runtime with download_models=true`,
    );
  }
  return tips;
}

export async function diagnoseRuntime({
  styleId = "all",
  stage1Root,
  computeChecksums = true,
  downloadModels = false,
} = {}) {
  const [chromePath, ffmpegPath, ffprobePath, pythonPath] = await Promise.all([
    Promise.resolve(findChromeBinary()),
    findBinaryOnPath("ffmpeg"),
    findBinaryOnPath("ffprobe"),
    findPythonBinary(stage1Root),
  ]);
  const pyStack = await probePythonStack(pythonPath);
  const whisper = detectLocalWhisperCache();

  const modelsDir = path.join(stage1Root, "cache", "models");
  const targetStyle = styleId && STYLE_MODEL_REQS[styleId] ? styleId : null;
  const reqModels = targetStyle ? STYLE_MODEL_REQS[targetStyle] : STYLE_MODEL_REQS.billboard;

  const models = [];
  for (const m of reqModels) {
    const abs = path.join(modelsDir, m.file);
    let exists = fs.existsSync(abs);
    let sizeBytes = exists ? (await fsp.stat(abs)).size : 0;
    let actualSha = null;
    let verified = false;
    let downloadError = null;

    if (exists && sizeBytes > 0) {
      if (computeChecksums || sizeBytes !== m.expected_bytes) {
        actualSha = await streamFileSha256(abs);
        verified = actualSha === m.sha256 && sizeBytes === m.expected_bytes;
      } else {
        // Always verify SHA-256 against locked manifest (memoized by size+mtime so repeated calls are <0.1ms!)
        actualSha = await streamFileSha256(abs);
        verified = actualSha === m.sha256 && sizeBytes === m.expected_bytes;
      }
    }

    if (!verified && downloadModels) {
      try {
        const dl = await atomicDownloadVerifiedModel(m, abs);
        exists = true;
        sizeBytes = dl.size_bytes;
        actualSha = dl.sha256;
        verified = true;
      } catch (err) {
        downloadError = String(err?.message || err);
      }
    }

    models.push({
      id: m.id,
      file: m.file,
      license: m.license,
      required_for: m.required_for,
      present: exists && sizeBytes > 0,
      verified,
      size_bytes: sizeBytes,
      expected_bytes: m.expected_bytes,
      size_mb: sizeBytes > 0 ? Math.round((sizeBytes / 1048576) * 10) / 10 : 0,
      sha256: actualSha,
      expected_sha256: m.sha256,
      ...(downloadError ? { download_error: downloadError } : {}),
    });
  }

  const requiresMatting = targetStyle ? reqModels.length > 0 : true;
  const missingModels = models.filter(
    (m) => !m.verified && (pyStack.recommended_quality === "studio" || m.required_for === "fast"),
  );
  const pyDepsOk = Boolean(
    pythonPath &&
      pyStack.packages?.ctranslate2 &&
      pyStack.packages?.tokenizers &&
      (!requiresMatting || (pyStack.available && pyStack.packages?.cv2 && pyStack.packages?.pymatting)),
  );
  const ready = Boolean(
    chromePath && ffmpegPath && ffprobePath && pyDepsOk && whisper.ok && missingModels.length === 0,
  );
  const remediation = buildOsRemediation({
    chromePath,
    ffmpegPath,
    ffprobePath,
    pythonPath,
    pyStack,
    whisper,
    missingModels,
  });

  return {
    ready,
    platform: `${process.platform}-${os.arch()}`,
    cpu_cores: os.cpus().length,
    style_checked: targetStyle || "all",
    requires_matting: requiresMatting,
    note:
      targetStyle === "vox-collage"
        ? "vox-collage requires ZERO portrait matting models (only Chrome + FFmpeg + zero-PyAV CTranslate2 Whisper)."
        : null,
    binaries: {
      chrome: { ok: Boolean(chromePath), path: chromePath },
      ffmpeg: { ok: Boolean(ffmpegPath), path: ffmpegPath },
      ffprobe: { ok: Boolean(ffprobePath), path: ffprobePath },
      python: { ok: Boolean(pythonPath), path: pythonPath },
    },
    python_packages: pyStack.packages,
    whisper_cache: whisper,
    hardware: {
      available: pyStack.available,
      providers: pyStack.providers,
      accelerator: pyStack.accelerator,
      recommended_quality: pyStack.recommended_quality,
    },
    models,
    remediation,
  };
}
