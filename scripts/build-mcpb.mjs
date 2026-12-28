#!/usr/bin/env node
/**
 * Motion3D MCPB (Claude Desktop Extension) Pure-Node Packager
 * ----------------------------------------------------------------------------
 * Zero external zip/image binaries required. Builds an offline, double-click
 * installable `dist/motion3d-mcp-v<version>.mcpb` conforming to Anthropic's
 * MCPB manifest_version "0.3" specification:
 *   - manifest.json (strict schema, 16 tools, 5 prompts, sensitive user_config)
 *   - icon.png (256x256 deterministic brand icon)
 *   - LICENSE / NOTICE / THIRD_PARTY_LICENSES.md / THIRD_PARTY_NOTICE.txt / README.md
 *   - server/src/*, server/pipeline/*.py|*.mjs, server/schema/*, server/package.json
 *   - server/node_modules/* (strictly minimal stdio closure: @modelcontextprotocol/sdk + zod)
 *
 * Strictly excludes secrets, .git, test/, worker/, cache/, out/, dist/, __pycache__,
 * heavy optional runtime binaries (playwright-core, three, geo atlases), and temp files.
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8"));

const VERSION = String(pkg.version);
const OUT_DIR = path.join(ROOT, "dist");
const OUT_FILE = path.join(OUT_DIR, `motion3d-mcp-v${VERSION}.mcpb`);

/* -------------------- CRC32 + Pure-Node PNG Icon (256x256) -------------------- */

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(typeStr, dataBuf) {
  const typeBuf = Buffer.from(typeStr, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(dataBuf.length, 0);
  const crcInput = Buffer.concat([typeBuf, dataBuf]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, dataBuf, crcBuf]);
}

function generateMotion3dIconPng(size = 256) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.22;

  for (let y = 0; y < size; y++) {
    const rowOff = y * (1 + size * 4);
    raw[rowOff] = 0; // filter type None
    for (let x = 0; x < size; x++) {
      const px = rowOff + 1 + x * 4;
      // Rounded square mask
      const dx = Math.max(0, Math.abs(x - cx) - (size * 0.46 - radius));
      const dy = Math.max(0, Math.abs(y - cy) - (size * 0.46 - radius));
      const cornerDist = Math.hypot(dx, dy);
      if (cornerDist > radius + 1.2) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      // Deep obsidian studio backdrop with subtle radial spotlight
      const nx = (x - cx) / (size * 0.5);
      const ny = (y - cy) / (size * 0.5);
      const rad = Math.hypot(nx, ny);
      let r = 11 + Math.max(0, (1 - rad) * 18);
      let g = 14 + Math.max(0, (1 - rad) * 24);
      let b = 22 + Math.max(0, (1 - rad) * 34);

      // Isometric 3D cube centered in icon (top volt highlight, left slate, right deep indigo)
      const ux = (x - cx) / (size * 0.30);
      const uy = (y - cy) / (size * 0.30);
      const ax = Math.abs(ux);
      const inHex = ax <= 0.866 && Math.abs(uy) + ax * 0.577 <= 1.0;

      if (inHex) {
        if (uy < -ax * 0.577 + 0.0) {
          // Top face: luminous Motion3D volt-lime accent (#F5F89B -> #D4FF3F)
          const t = Math.max(0, Math.min(1, (uy + 1.0) * 0.9));
          r = 245 - t * 28;
          g = 248 - t * 8;
          b = 155 - t * 65;
        } else if (ux < 0) {
          // Left face: brushed steel slate
          const shade = Math.max(0, Math.min(1, (uy + 0.5) * 0.7));
          r = 68 - shade * 24;
          g = 86 - shade * 28;
          b = 118 - shade * 30;
        } else {
          // Right face: architectural obsidian
          const shade = Math.max(0, Math.min(1, (uy + 0.5) * 0.7));
          r = 32 - shade * 12;
          g = 42 - shade * 14;
          b = 62 - shade * 18;
        }
        // Crisp inner bevel lines along cube edges
        const edgeY = Math.abs(uy - ax * 0.577);
        const edgeSpine = uy >= 0 ? Math.abs(ux) : 1;
        if (edgeY < 0.032 || edgeSpine < 0.026) {
          r = Math.min(255, r + 42);
          g = Math.min(255, g + 44);
          b = Math.min(255, b + 36);
        }
      }

      // Outer hairline border
      if (cornerDist > radius - 2.0 && cornerDist <= radius) {
        r = 58;
        g = 72;
        b = 98;
      }

      const alpha = cornerDist > radius ? Math.max(0, Math.min(255, Math.round((1.2 - (cornerDist - radius)) / 1.2 * 255))) : 255;
      raw[px] = Math.max(0, Math.min(255, Math.round(r)));
      raw[px + 1] = Math.max(0, Math.min(255, Math.round(g)));
      raw[px + 2] = Math.max(0, Math.min(255, Math.round(b)));
      raw[px + 3] = alpha;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", idat),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/* -------------------- Pure-Node Standard ZIP Builder -------------------- */

function buildZipBuffer(entries) {
  const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const localChunks = [];
  const cdChunks = [];
  let offset = 0;

  for (const entry of sorted) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, "utf8");
    const crc = crc32(rawBuf);
    const compressed = zlib.deflateRawSync(rawBuf, { level: 9 });
    const useDeflate = compressed.length < rawBuf.length;
    const payload = useDeflate ? compressed : rawBuf;
    const method = useDeflate ? 8 : 0;
    const mode = entry.executable ? 0o100755 : 0o100644;

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x5a21, 12); // deterministic DOS date
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localChunks.push(local, payload);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE((3 << 8) | 20, 4); // Unix made-by + v2.0
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0x5a21, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(payload.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE((mode << 16) >>> 0, 38);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);
    cdChunks.push(cd);

    offset += local.length + payload.length;
  }

  const cdBuf = Buffer.concat(cdChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(sorted.length, 8);
  eocd.writeUInt16LE(sorted.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, cdBuf, eocd]);
}

/* -------------------- Strict Security & Allowlist Collection -------------------- */

const FORBIDDEN_ARCHIVE_RE =
  /(?:^|\/)(?:\.git|\.env(?:\..+)?|__pycache__|\.DS_Store|Thumbs\.db|credentials|secrets?|\.npmrc|\.ssh|id_rsa|id_ed25519)(?:\/|$)|\.pyc$|\.bak(?:\.|$)|\.key$|\.pem$/i;

const NODE_MODULE_SKIP_DIRS = new Set([
  "test",
  "tests",
  "__tests__",
  "example",
  "examples",
  "docs",
  "doc",
  ".github",
  ".nyc_output",
  "coverage",
  "benchmark",
  "benchmarks",
]);

function isAllowedNodeModuleFile(relPath) {
  const lower = relPath.toLowerCase();
  if (lower.endsWith(".d.ts") || lower.endsWith(".d.mts") || lower.endsWith(".d.cts") || lower.endsWith(".map")) {
    return false;
  }
  const base = path.basename(lower);
  if (base.startsWith("license") || base.startsWith("notice") || base === "copying") return true;
  if (base === "package.json") return true;
  return /\.(?:js|mjs|cjs|json)$/.test(lower);
}

function resolveDepKey(pkgs, parentKey, depName) {
  let scope = parentKey;
  while (scope) {
    const candidate = `${scope}/node_modules/${depName}`;
    if (pkgs[candidate]) return candidate;
    const idx = scope.lastIndexOf("/node_modules/");
    if (idx === -1) break;
    scope = scope.slice(0, idx);
  }
  const rootKey = `node_modules/${depName}`;
  return pkgs[rootKey] ? rootKey : null;
}

function resolveStdioRuntimeDeps() {
  const pkgs = lock.packages || {};
  const visited = new Set();
  const queue = ["node_modules/@modelcontextprotocol/sdk", "node_modules/zod"];
  while (queue.length > 0) {
    const key = queue.shift();
    if (visited.has(key) || !pkgs[key]) continue;
    visited.add(key);
    const entry = pkgs[key];
    for (const dep of Object.keys(entry.dependencies || {})) {
      const depKey = resolveDepKey(pkgs, key, dep);
      if (depKey && !visited.has(depKey)) {
        queue.push(depKey);
      }
    }
  }
  return [...visited].sort();
}

function collectFilesRecursive(absDir, archivePrefix, { filterFile = () => true, skipDirs = new Set() } = {}) {
  const out = [];
  if (!fs.existsSync(absDir)) return out;
  const walk = (curAbs, curRel) => {
    const ents = fs.readdirSync(curAbs, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const ent of ents) {
      if (ent.isSymbolicLink()) continue;
      if (ent.name === ".DS_Store" || ent.name === "__pycache__" || ent.name === ".git") continue;
      const nextAbs = path.join(curAbs, ent.name);
      const nextRel = curRel ? `${curRel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        if (skipDirs.has(ent.name)) continue;
        walk(nextAbs, nextRel);
      } else if (ent.isFile()) {
        if (!filterFile(nextRel, nextAbs)) continue;
        const archivePath = `${archivePrefix}/${nextRel}`.replace(/\/+/g, "/");
        if (FORBIDDEN_ARCHIVE_RE.test(archivePath)) {
          throw new Error(`Security guard blocked forbidden archive entry: ${archivePath}`);
        }
        const st = fs.statSync(nextAbs);
        out.push({
          name: archivePath,
          data: fs.readFileSync(nextAbs),
          executable: Boolean(st.mode & 0o111),
        });
      }
    }
  };
  walk(absDir, "");
  return out;
}

/* -------------------- Anthropic MCPB v0.3 Manifest -------------------- */

function buildMcpbManifest() {
  return {
    manifest_version: "0.3",
    name: "motion3d-mcp",
    display_name: "Motion3D — 3D Websites & 60fps Launch Videos",
    version: VERSION,
    description:
      "Build interactive 3D websites, render 60fps launch videos with mastered audio, and preview all 120+ live 3D scenes.",
    long_description:
      "Motion3D lets Claude Desktop build interactive 3D product websites, preview all 120+ live watermark-free 3D scenes before writing code, pull 26 free MIT Shadcn blocks, verify 3D & 9:16 video quality in 10 seconds, and render local 1080p launch videos with mastered audio (led by Mori 30s 60fps 3D foldable desk flagship). Works immediately with zero API key across 54 free MIT assets, all 120+ open previews, 26 Shadcn blocks, 18 cinema camera scripts, and 13 free browser tools.",
    author: {
      name: "Motion3D",
      email: "support@motion3d.dev",
      url: "https://motion3d.dev",
    },
    repository: {
      type: "git",
      url: "https://github.com/maomyu/motion3d-mcp",
    },
    homepage: "https://motion3d.dev",
    documentation: "https://motion3d.dev/mcp/",
    support: "https://github.com/maomyu/motion3d-mcp/issues",
    icon: "icon.png",
    license: "MIT",
    keywords: [
      "3d-website",
      "launch-video",
      "threejs",
      "webgpu",
      "tsl",
      "shadcn",
      "motion3d",
    ],
    server: {
      type: "node",
      entry_point: "server/src/index.js",
      mcp_config: {
        command: "node",
        args: ["${__dirname}/server/src/index.js", "--stdio"],
        env: {
          MOTION3D_API_KEY: "${user_config.motion3d_api_key}",
        },
      },
    },
    user_config: {
      motion3d_api_key: {
        type: "string",
        title: "Motion3D API Token (Optional)",
        description:
          "Leave blank for zero-key access to 54 free MIT works & Video Skills, all 120+ open 3D previews, 26 Shadcn blocks, 18 camera scripts, and 13 browser tools. Paste your personal m3d_... token to unlock commercial Pro source archives.",
        sensitive: true,
        required: false,
      },
    },
    tools: [
      {
        name: "search_motion3d_works",
        description: "Search and preview all 120+ live interactive 3D websites, hero sections, components, and shaders.",
      },
      {
        name: "search_motion3d_skills",
        description: "Find ready-to-customize 1080p/4K MP4 product launch videos and social shorts (310 Video Skills, 42 free MIT, led by Mori).",
      },
      {
        name: "get_motion3d_asset_detail",
        description: "Inspect a 3D website or Video Skill's live preview link, color palette, editable slots, and stack.",
      },
      {
        name: "list_asset_files",
        description: "Browse an asset's file tree, module tags, and editable brand slots before downloading anything.",
      },
      {
        name: "read_asset_file",
        description: "Read exact source lines on demand for free MIT or authorized Pro assets.",
      },
      {
        name: "compose_motion3d_plan",
        description: "Combine 1-6 Motion3D assets into a ready-to-ship Next.js, Vite React, Vue 3, or HTML integration plan.",
      },
      {
        name: "get_verify_checklist",
        description: "Catch broken 3D pages and unreadable 9:16 videos in 10 seconds with static & visual lint checks.",
      },
      {
        name: "install_motion3d_asset",
        description: "Download and extract a standalone free MIT or authorized Pro ZIP package into a local folder.",
      },
      {
        name: "list_motion3d_tools",
        description: "Open Motion3D /studio/ workflows and all 11 free zero-login browser 3D tools.",
      },
      {
        name: "get_shadcn_tsl_block",
        description: "List or fetch all 26 free MIT @motion3d Shadcn & WebGPU/TSL React blocks.",
      },
      {
        name: "get_camera_previs_script",
        description: "Search 18 cinema camera trajectories or generate Three.js / ComfyUI camera previs scripts.",
      },
      {
        name: "get_account_entitlements",
        description: "Read current Motion3D plan, owned works, monthly Pro trial balance, and recent releases.",
      },
      {
        name: "extract_brand_dna",
        description: "Extract verified public color palette, open-source font mapping, theme tone, and highlights from any public URL (0 credits).",
      },
      {
        name: "video_list_styles",
        description: "List all 4 local short-video styles, remaining free trials, and local hardware readiness.",
      },
      {
        name: "video_setup_runtime",
        description: "Check local Chrome/FFmpeg/Python/ONNXRuntime readiness and verify SHA-256 matting weights.",
      },
      {
        name: "video_render_short",
        description: "Render a local 1080p short video with mastered audio, blind audio QA, and non-destructive output naming.",
      },
      {
        name: "video_check_job",
        description: "Check local render progress, final MP4 path, 4-frame QA sheet, and audio report.",
      },
    ],
    prompts: [
      {
        name: "quickstart_demo",
        description: "60-second visual tour picking 1 of 3 flagship free MIT experiences with zero API key.",
        text: "Run Motion3D quickstart_demo to show 3 flagship free MIT experiences (3D crystal hero, WebGPU/TSL block, or HD launch video) with zero API key.",
      },
      {
        name: "build_3d_hero",
        description: "Extract or install a free MIT 3D website hero into Next.js, Vite React, Vue 3, or HTML.",
        arguments: ["product_name"],
        text: "Build a free MIT 3D website hero for ${arguments.product_name} using Motion3D MCP and verify zero errors.",
      },
      {
        name: "make_launch_video",
        description: "Generate a fast 6-frame storyboard and local 1080p MP4 launch video.",
        arguments: ["product_name"],
        text: "Create a free MIT launch video for ${arguments.product_name} using Motion3D Video Skills.",
      },
      {
        name: "find_3d_website_blueprint",
        description: "Find and compare the best Motion3D 3D websites or sections for a target industry and style.",
        arguments: ["industry"],
        text: "Search Motion3D 3D websites for ${arguments.industry} and share open watermark-free live preview links.",
      },
      {
        name: "find_launch_video_skill",
        description: "Select a deterministic HTML-to-MP4 Video Skill for a product launch, UI demo, or social short.",
        arguments: ["product_type"],
        text: "Search Motion3D Video Skills for ${arguments.product_type} and inspect SKILL.md.",
      },
    ],
    compatibility: {
      claude_desktop: ">=0.10.0",
      platforms: ["darwin", "win32", "linux"],
      runtimes: {
        node: ">=18.0.0",
      },
    },
  };
}

function main() {
  const entries = [];
  const manifest = buildMcpbManifest();
  const iconPng = generateMotion3dIconPng(256);

  entries.push({ name: "manifest.json", data: Buffer.from(JSON.stringify(manifest, null, 2) + "\n", "utf8"), executable: false });
  entries.push({ name: "icon.png", data: iconPng, executable: false });

  for (const rootFile of ["LICENSE", "NOTICE", "THIRD_PARTY_LICENSES.md", "THIRD_PARTY_NOTICE.txt", "README.md"]) {
    const abs = path.join(ROOT, rootFile);
    if (fs.existsSync(abs)) {
      entries.push({ name: rootFile, data: fs.readFileSync(abs), executable: false });
    }
  }

  // Minimal server/package.json preserving ESM + exact version
  const serverPkg = {
    name: pkg.name,
    version: pkg.version,
    type: "module",
    main: "./src/index.js",
    license: pkg.license,
    engines: pkg.engines,
    dependencies: {
      "@modelcontextprotocol/sdk": pkg.dependencies["@modelcontextprotocol/sdk"],
      zod: pkg.dependencies.zod,
    },
  };
  entries.push({
    name: "server/package.json",
    data: Buffer.from(JSON.stringify(serverPkg, null, 2) + "\n", "utf8"),
    executable: false,
  });

  // Server runtime code (src/, pipeline/ scripts, schema/, requirements.txt)
  entries.push(
    ...collectFilesRecursive(path.join(ROOT, "src"), "server/src", {
      filterFile: (rel) => /\.(?:js|mjs|json)$/.test(rel),
    })
  );
  entries.push(
    ...collectFilesRecursive(path.join(ROOT, "pipeline"), "server/pipeline", {
      filterFile: (rel) => /\.(?:py|mjs|js)$/.test(rel),
    })
  );
  entries.push(
    ...collectFilesRecursive(path.join(ROOT, "schema"), "server/schema", {
      filterFile: (rel) => /\.json$/.test(rel),
    })
  );
  const reqTxt = path.join(ROOT, "requirements.txt");
  if (fs.existsSync(reqTxt)) {
    entries.push({ name: "server/requirements.txt", data: fs.readFileSync(reqTxt), executable: false });
  }

  // Minimal stdio runtime node_modules closure (@modelcontextprotocol/sdk + zod)
  const runtimeDeps = resolveStdioRuntimeDeps();
  const seenPaths = new Set(entries.map((e) => e.name));
  for (const depRel of runtimeDeps) {
    const depAbs = path.join(ROOT, depRel);
    if (!fs.existsSync(depAbs)) {
      throw new Error(`Missing runtime dependency on disk: ${depRel}. Run 'npm ci' before building .mcpb.`);
    }
    const collected = collectFilesRecursive(depAbs, `server/${depRel}`, {
      filterFile: (rel) => isAllowedNodeModuleFile(rel),
      skipDirs: NODE_MODULE_SKIP_DIRS,
    });
    for (const item of collected) {
      if (!seenPaths.has(item.name)) {
        seenPaths.add(item.name);
        entries.push(item);
      }
    }
  }

  // Final fail-closed security sweep across every entry
  for (const e of entries) {
    if (FORBIDDEN_ARCHIVE_RE.test(e.name)) {
      throw new Error(`Refusing to emit .mcpb containing forbidden entry: ${e.name}`);
    }
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const zipBuf = buildZipBuffer(entries);
  fs.writeFileSync(OUT_FILE, zipBuf);

  console.log(
    JSON.stringify(
      {
        ok: true,
        output: OUT_FILE,
        version: VERSION,
        manifest_version: manifest.manifest_version,
        entries_count: entries.length,
        runtime_dep_packages: runtimeDeps.length,
        bytes: zipBuf.length,
        mb: Number((zipBuf.length / (1024 * 1024)).toFixed(2)),
      },
      null,
      2
    )
  );
}

main();
