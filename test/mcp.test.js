import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import zlib from "node:zlib";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { extractZipToDir, parseZipEntries } from "../src/zip.js";
import { Motion3DClient, PKG_VERSION, isSameOrigin } from "../src/client.js";
import { tokenizeQuery, scoreSearch, rankSearchCandidates } from "../src/search.js";
import {
  WEB_PILLARS,
  WEB_CATEGORIES,
  INDUSTRIES,
  CAPABILITIES,
  RENDERERS,
  ASSETS_TOOLS_SUBCATEGORIES,
  BROWSER_TOOLS,
  DESIGN_AGENT_SKILLS,
  deriveWorkV2Fields,
  deriveSkillV2Fields,
  filterWorks,
  filterSkills,
  formatWorkDetail,
  formatSkillDetail,
  computeWorkPillarCounts,
} from "../src/taxonomy.js";
import {
  MOTION3D_TOOLS,
  listMotion3DTools,
  normalizeRegistryBlockName,
  isTslRegistryBlock,
  fetchShadcnTslBlock,
} from "../src/tools-registry.js";
import { PREVIS_CAMERA_PRESETS, getCameraPrevisScript } from "../src/previs-scripts.js";
import { SERVER_VERSION } from "../worker/src/worker.js";

/** Builds a minimal valid ZIP buffer (supports method 0=store, 8=deflate, and custom externalAttrs). */
function buildTestZip(entries) {
  const localChunks = [];
  const cdChunks = [];
  let offset = 0;

  for (const { name, content, deflate = false, externalAttrs = 0, versionMadeBy = 20 } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const rawData = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const compData = deflate ? zlib.deflateRawSync(rawData) : rawData;
    const method = deflate ? 8 : 0;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(compData.length, 18);
    lfh.writeUInt32LE(rawData.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localChunks.push(lfh, nameBuf, compData);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(versionMadeBy, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt32LE(compData.length, 20);
    cdh.writeUInt32LE(rawData.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(externalAttrs >>> 0, 38);
    cdh.writeUInt32LE(offset, 42);

    cdChunks.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compData.length;
  }

  const cdBuf = Buffer.concat(cdChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localChunks, cdBuf, eocd]);
}

/* ==================== 1. Manifest & Version Parity ==================== */

test("manifest parity: package.json, package-lock.json, worker/package.json, server.json, glama.json, PKG_VERSION & SERVER_VERSION stay in sync (2.6.0) and lock three@0.187.0", () => {
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const lock = JSON.parse(fs.readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"));
  const workerPkg = JSON.parse(fs.readFileSync(new URL("../worker/package.json", import.meta.url), "utf8"));
  const workerLock = JSON.parse(fs.readFileSync(new URL("../worker/package-lock.json", import.meta.url), "utf8"));
  const srv = JSON.parse(fs.readFileSync(new URL("../server.json", import.meta.url), "utf8"));
  const glama = JSON.parse(fs.readFileSync(new URL("../glama.json", import.meta.url), "utf8"));

  assert.equal(pkg.version, "2.6.0");
  assert.equal(pkg.dependencies.three, "0.187.0");
  assert.equal(glama.version, pkg.version);
  assert.ok(pkg.description.length > 0 && pkg.description.length <= 220, `package.json description must be <= 220 chars (got ${pkg.description.length})`);
  assert.equal(PKG_VERSION, pkg.version);
  assert.equal(SERVER_VERSION, pkg.version);
  assert.equal(workerPkg.version, pkg.version);
  assert.equal(workerLock.version, pkg.version);
  assert.equal(workerLock.packages[""].version, pkg.version);
  assert.equal(srv.version, pkg.version);
  assert.equal(srv.packages[0].version, pkg.version);
  assert.equal(srv.remotes?.[0]?.type, "streamable-http");
  assert.equal(srv.remotes?.[0]?.url, "https://mcp.motion3d.dev/mcp");
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[""].version, pkg.version);
  assert.ok(srv.description.length > 0 && srv.description.length <= 100, `server.json description must be <= 100 chars (got ${srv.description.length})`);
});

/* ==================== 2. zip.js Security Hardening ==================== */

test("zip extractor unpacks store + deflate archives and strips single top folder", () => {
  const zipBuf = buildTestZip([
    { name: "dither-tide/index.html", content: "<h1>Dither Tide</h1>", deflate: true },
    { name: "dither-tide/shaders/main.glsl", content: "void main() {}", deflate: false },
  ]);
  const parsed = parseZipEntries(zipBuf);
  assert.equal(parsed.length, 2);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-zip-ok-"));
  try {
    const out = extractZipToDir(zipBuf, tmpDir, { stripTopFolder: true });
    assert.equal(out.files.length, 2);
    assert.equal(fs.readFileSync(path.join(tmpDir, "index.html"), "utf8"), "<h1>Dither Tide</h1>");
    assert.equal(fs.readFileSync(path.join(tmpDir, "shaders/main.glsl"), "utf8"), "void main() {}");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("zip extractor blocks zip-slip traversal including single-entry ../ bypass", () => {
  const cases = [
    [{ name: "../../outside.txt", content: "pwned" }],
    [{ name: "../single-level-escape.txt", content: "pwned" }],
    [{ name: "bundle/../../escape.txt", content: "pwned" }],
  ];

  for (const entries of cases) {
    const evilZip = buildTestZip(entries);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-zip-evil-"));
    try {
      assert.throws(() => extractZipToDir(evilZip, tmpDir), /Unsafe archive path rejected/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
});

test("zip extractor blocks POSIX and Windows absolute archive paths", () => {
  const cases = [
    [{ name: "/etc/passwd", content: "root:x:0:0" }],
    [{ name: "\\etc\\shadow", content: "nope" }],
    [{ name: "C:\\Windows\\System32\\evil.dll", content: "nope" }],
    [{ name: "D:/evil.txt", content: "nope" }],
  ];

  for (const entries of cases) {
    const absZip = buildTestZip(entries);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-zip-abs-"));
    try {
      assert.throws(() => extractZipToDir(absZip, tmpDir), /Unsafe archive path rejected/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
});

test("zip extractor blocks Unix symlink entries and pre-existing symlink targets", () => {
  const symlinkZip = buildTestZip([
    {
      name: "pkg/link",
      content: "/etc/passwd",
      versionMadeBy: (3 << 8) | 20, // Unix host OS
      externalAttrs: (0o120777 << 16) >>> 0, // S_IFLNK
    },
  ]);

  assert.throws(() => parseZipEntries(symlinkZip), /Unsafe symlink entry rejected/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-zip-sym-"));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-zip-out-"));
  try {
    fs.symlinkSync(outsideDir, path.join(tmpDir, "linked"));
    const normalZip = buildTestZip([{ name: "pkg/linked/escape.txt", content: "no" }]);
    assert.throws(() => extractZipToDir(normalZip, tmpDir), /Unsafe symlink target rejected/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

/* ==================== 3. Cross-Origin Auth Leak Prevention ==================== */

test("isSameOrigin accurately distinguishes same-origin vs cross-origin URLs", () => {
  assert.equal(isSameOrigin("https://motion3d.dev", "/api/download/work/dither-tide"), true);
  assert.equal(isSameOrigin("https://motion3d.dev", "https://motion3d.dev/_pkg/x.zip"), true);
  assert.equal(isSameOrigin("https://motion3d.dev", "https://cdn.example.com/x.zip"), false);
  assert.equal(isSameOrigin("https://motion3d.dev", "http://motion3d.dev/_pkg/x.zip"), false);
  assert.equal(isSameOrigin("https://motion3d.dev", "//evil.example/leak"), false);
});

test("Motion3DClient sends Authorization same-origin and rejects untrusted direct URLs or redirects on both downloadBuffer and requestJson", async () => {
  const seen = { originAuth: null, externalAuth: null };

  const externalServer = http.createServer((req, res) => {
    seen.externalAuth = req.headers.authorization || null;
    if (req.url === "/catalog.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, items: [] }));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/octet-stream" });
    res.end(Buffer.from("zip-bytes"));
  });

  await new Promise((resolve) => externalServer.listen(0, "127.0.0.1", resolve));
  const externalPort = externalServer.address().port;

  const originServer = http.createServer((req, res) => {
    seen.originAuth = req.headers.authorization || null;
    if (req.url === "/redirect-external") {
      res.writeHead(302, { Location: `http://127.0.0.1:${externalPort}/presigned.zip` });
      res.end();
      return;
    }
    if (req.url === "/api/redirect-json") {
      res.writeHead(302, { Location: `http://127.0.0.1:${externalPort}/catalog.json` });
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": "application/octet-stream" });
    res.end(Buffer.from("same-origin-bytes"));
  });

  await new Promise((resolve) => originServer.listen(0, "127.0.0.1", resolve));
  const originPort = originServer.address().port;

  try {
    const client = new Motion3DClient({
      baseUrl: `http://127.0.0.1:${originPort}`,
      apiKey: "m3d_test_secret_token",
    });

    const sameBuf = await client.downloadBuffer("/same-origin.zip");
    assert.equal(sameBuf.toString("utf8"), "same-origin-bytes");
    assert.equal(seen.originAuth, "Bearer m3d_test_secret_token");

    seen.originAuth = null;
    seen.externalAuth = null;
    await assert.rejects(client.downloadBuffer("/redirect-external"),{code:"UNSAFE_URL"});
    assert.equal(seen.originAuth, "Bearer m3d_test_secret_token");
    assert.equal(seen.externalAuth, null, "Bearer token must NEVER leak on download cross-origin redirect");

    seen.originAuth = null;
    seen.externalAuth = null;
    await assert.rejects(client.downloadBuffer(`http://127.0.0.1:${externalPort}/direct.zip`),{code:"UNSAFE_URL"});
    assert.equal(seen.externalAuth, null, "Bearer token must NEVER be sent to direct cross-origin URL");

    seen.originAuth = null;
    seen.externalAuth = null;
    await assert.rejects(client.requestJson("/api/redirect-json"),{code:"UNSAFE_URL"});
    assert.equal(seen.originAuth, "Bearer m3d_test_secret_token");
    assert.equal(seen.externalAuth, null, "Bearer token must NEVER leak on requestJson cross-origin redirect");
  } finally {
    originServer.close();
    externalServer.close();
  }
});

test("Motion3DClient supports MOTION3D_API_URL env fallback when MOTION3D_BASE_URL is unset", () => {
  const prevBase = process.env.MOTION3D_BASE_URL;
  const prevApi = process.env.MOTION3D_API_URL;
  try {
    delete process.env.MOTION3D_BASE_URL;
    process.env.MOTION3D_API_URL = "http://127.0.0.1:9999/";
    const client = new Motion3DClient();
    assert.equal(client.baseUrl, "http://127.0.0.1:9999");
  } finally {
    if (prevBase !== undefined) process.env.MOTION3D_BASE_URL = prevBase;
    else delete process.env.MOTION3D_BASE_URL;
    if (prevApi !== undefined) process.env.MOTION3D_API_URL = prevApi;
    else delete process.env.MOTION3D_API_URL;
  }
});

/* ==================== 4. Ranked Search Scoring ==================== */

test("search ranking handles stop-words, synonyms, and strict exact matches across works & skills", () => {
  assert.deepEqual(tokenizeQuery("build a 3D shader website for me"), ["3d", "shader"]);

  const items = [
    { slug: "rainwear-drop", title: "Rainwear Flagship Drop", tags: ["threejs", "lookbook"] },
    { slug: "dither-tide", title: "Dither Tide WebGL2 Shader", tags: ["webgl2", "glsl", "fluid"] },
    { slug: "vertical-velocity-sting", title: "Vertical Velocity Sting", tags: ["9:16", "short"] },
    { slug: "fintech-treasury", title: "Swiss Treasury Cockpit", tags: ["data-hud", "analytics"] },
  ];

  const shaderHit = rankSearchCandidates(
    items,
    "webgl2 fluid shader",
    (x) => [x.slug, x.title],
    (x) => x.tags
  );
  assert.equal(shaderHit.mode, "exact_all_tokens");
  assert.equal(shaderHit.items[0].slug, "dither-tide");

  const synonymHit = rankSearchCandidates(
    items,
    "streetwear",
    (x) => [x.slug, x.title],
    (x) => x.tags
  );
  assert.equal(synonymHit.items[0].slug, "rainwear-drop");

  const dashboardHit = rankSearchCandidates(
    items,
    "dashboard",
    (x) => [x.slug, x.title],
    (x) => x.tags
  );
  assert.equal(dashboardHit.items[0].slug, "fintech-treasury");

  const score = scoreSearch(["dither-tide"], ["glsl"], "dither-tide");
  assert.equal(score.strict, true);
  assert.ok(score.score >= 100);
});

test("search engine handles continuous Chinese queries without spaces, framework stop-words, and CJK synonyms", () => {
  assert.deepEqual(tokenizeQuery("暗黑风3D首屏"), ["暗黑", "3d", "首屏"]);
  assert.deepEqual(tokenizeQuery("Next.js hero background"), ["hero", "background"]);
  assert.deepEqual(tokenizeQuery("抖音竖屏短视频"), ["抖音", "竖屏", "短视频"]);

  const items = [
    { slug: "stratum-echo", title: "Stratum — Abyssal 3D Crystal Hero 深海声呐 3D 首屏", tags: ["sections", "hero-section", "dark", "ai-tech"] },
    { slug: "dither-tide", title: "Dither Tide 四色有序抖动流体着色器", tags: ["scenes-shaders", "webgl-shader", "fluid", "dark"] },
    { slug: "vertical-velocity-sting", title: "Vertical Velocity Sting 竖屏微交互快闪", tags: ["social-short", "9:16", "vertical", "saas"] },
  ];

  const zhHero = rankSearchCandidates(items, "暗黑风3D首屏", (x) => [x.slug, x.title], (x) => x.tags);
  assert.equal(zhHero.items[0].slug, "stratum-echo");

  const zhShader = rankSearchCandidates(items, "流体着色器背景", (x) => [x.slug, x.title], (x) => x.tags);
  assert.equal(zhShader.items[0].slug, "dither-tide");

  const zhShort = rankSearchCandidates(items, "抖音竖屏短视频", (x) => [x.slug, x.title], (x) => x.tags);
  assert.equal(zhShort.items[0].slug, "vertical-velocity-sting");

  const nextjsHero = rankSearchCandidates(items, "Next.js hero background", (x) => [x.slug, x.title], (x) => x.tags);
  assert.ok(nextjsHero.items.length >= 2);
});

/* ==================== 5. Taxonomy v2 & Legacy Alias Mapping ==================== */

const SAMPLE_V2_WORKS = [
  {
    slug: "obsidian-ai-flagship",
    tier: "featured",
    pillar: "websites",
    category: "full-website",
    legacy_category: "full-website",
    industry: "ai-tech",
    industry_key: "ai-tech",
    theme: "dark",
    capabilities: ["3d-object", "scroll-choreography"],
    interactions: ["3d-scene", "scroll-story"],
    delivery: ["single-buy", "pro", "mcp"],
    difficulty: "advanced",
    has_controller: false,
    title_en: "Obsidian AI Flagship",
  },
  {
    slug: "maison-ceramics-store",
    tier: "featured",
    pillar: "websites",
    category: "ecommerce-store",
    legacy_category: "full-website",
    industry: "ecommerce-dtc",
    industry_key: "ecommerce-dtc",
    theme: "light",
    capabilities: ["3d-object", "configurator-cart", "cursor-physics"],
    interactions: ["3d-scene", "shop-cart", "cursor-physics"],
    delivery: ["single-buy", "pro", "mcp"],
    difficulty: "intermediate",
    has_controller: false,
    title_en: "Maison Ceramics Store",
  },
  {
    slug: "atelier-monograph",
    tier: "standard",
    pillar: "websites",
    category: "portfolio-studio",
    legacy_category: "full-website",
    industry: "studio-portfolio",
    industry_key: "studio-portfolio",
    theme: "editorial-color",
    capabilities: ["cursor-physics"],
    interactions: ["cursor-physics"],
    delivery: ["single-buy", "pro", "mcp"],
    difficulty: "intermediate",
    has_controller: false,
    title_en: "Atelier Monograph",
  },
  {
    slug: "alpine-scroll-film",
    tier: "featured",
    pillar: "websites",
    category: "scroll-film",
    legacy_category: "full-website",
    industry: "architecture-travel",
    industry_key: "architecture-travel",
    theme: "light",
    capabilities: ["3d-object", "scroll-choreography"],
    interactions: ["3d-scene", "scroll-story"],
    delivery: ["single-buy", "pro", "mcp"],
    difficulty: "advanced",
    has_controller: false,
    title_en: "Alpine Scroll Film",
  },
  {
    slug: "stratum-echo",
    tier: "free",
    pillar: "sections",
    category: "hero-section",
    legacy_category: "hero-landing",
    industry: "ai-tech",
    industry_key: "ai-tech",
    theme: "dark",
    capabilities: ["3d-object", "cursor-physics"],
    interactions: ["3d-scene", "cursor-physics"],
    delivery: ["free-mit", "shadcn", "mcp"],
    difficulty: "beginner",
    has_controller: false,
    title_en: "Stratum Echo 3D Hero",
  },
  {
    slug: "portal-scroll-act",
    tier: "standard",
    pillar: "sections",
    category: "scroll-section",
    legacy_category: "hero-landing",
    industry: "culture-food-media",
    industry_key: "culture-food-media",
    theme: "dark",
    capabilities: ["scroll-choreography"],
    interactions: ["scroll-story"],
    delivery: ["single-buy", "pro", "mcp"],
    difficulty: "intermediate",
    has_controller: false,
    title_en: "Portal Scroll Section",
  },
  {
    slug: "horology-stage",
    tier: "featured",
    pillar: "sections",
    category: "product-stage",
    legacy_category: "hero-landing",
    industry: "luxury-fashion",
    industry_key: "luxury-fashion",
    theme: "dark",
    capabilities: ["3d-object", "configurator-cart"],
    interactions: ["3d-scene", "shop-cart"],
    delivery: ["single-buy", "pro", "mcp"],
    difficulty: "advanced",
    has_controller: false,
    title_en: "Horology 3D Product Stage",
  },
  {
    slug: "living-footer",
    tier: "standard",
    pillar: "sections",
    category: "interactive-footer",
    legacy_category: "interactive-ui",
    industry: "studio-portfolio",
    industry_key: "studio-portfolio",
    theme: "light",
    capabilities: ["cursor-physics"],
    interactions: ["cursor-physics"],
    delivery: ["single-buy", "pro", "mcp"],
    difficulty: "beginner",
    has_controller: false,
    title_en: "Living Engraving Footer",
  },
  {
    slug: "holo-card-ui",
    tier: "free",
    pillar: "components",
    category: "3d-ui",
    legacy_category: "interactive-ui",
    industry: "automotive-hardware",
    industry_key: "automotive-hardware",
    theme: "dark",
    capabilities: ["3d-object", "cursor-physics", "audio-reactive"],
    interactions: ["3d-scene", "cursor-physics"],
    delivery: ["free-mit", "shadcn", "mcp"],
    difficulty: "beginner",
    has_controller: false,
    title_en: "Holographic 3D UI Card",
  },
  {
    slug: "ceramic-toggle",
    tier: "standard",
    pillar: "components",
    category: "micro-interaction",
    legacy_category: "interactive-ui",
    industry: "ecommerce-dtc",
    industry_key: "ecommerce-dtc",
    theme: "light",
    capabilities: ["cursor-physics", "audio-reactive"],
    interactions: ["cursor-physics"],
    delivery: ["single-buy", "pro", "mcp"],
    difficulty: "beginner",
    has_controller: false,
    title_en: "Ceramic Micro Toggle",
  },
  {
    slug: "vinyl-bento",
    tier: "standard",
    pillar: "components",
    category: "navigation-layout",
    legacy_category: "interactive-ui",
    industry: "culture-food-media",
    industry_key: "culture-food-media",
    theme: "editorial-color",
    capabilities: ["cursor-physics", "audio-reactive"],
    interactions: ["cursor-physics"],
    delivery: ["single-buy", "pro", "mcp"],
    difficulty: "intermediate",
    has_controller: false,
    title_en: "Spatial Vinyl Bento",
  },
  {
    slug: "treasury-hud",
    tier: "featured",
    pillar: "components",
    category: "data-hud",
    legacy_category: "interactive-ui",
    industry: "saas-fintech",
    industry_key: "saas-fintech",
    theme: "dark",
    capabilities: ["cursor-physics"],
    interactions: ["cursor-physics"],
    delivery: ["single-buy", "pro", "mcp"],
    difficulty: "intermediate",
    has_controller: false,
    title_en: "Fintech Treasury HUD",
  },
  {
    slug: "spiral-galaxy-scene",
    tier: "featured",
    pillar: "scenes-shaders",
    category: "3d-scene",
    legacy_category: "webgl-shader",
    industry: "ai-tech",
    industry_key: "ai-tech",
    theme: "dark",
    capabilities: ["3d-object", "live-controller"],
    interactions: ["3d-scene", "glsl-shader"],
    delivery: ["single-buy", "pro", "mcp"],
    difficulty: "advanced",
    has_controller: true,
    title_en: "Spiral Galaxy 3D Scene",
  },
  {
    slug: "dither-tide",
    tier: "free",
    pillar: "scenes-shaders",
    category: "webgl-shader",
    legacy_category: "webgl-shader",
    industry: "ai-tech",
    industry_key: "ai-tech",
    theme: "dark",
    renderer: "webgl2",
    tech_stack: ["WebGL2", "GLSL"],
    capabilities: ["cursor-physics", "live-controller"],
    interactions: ["cursor-physics", "glsl-shader"],
    delivery: ["free-mit", "shadcn", "mcp"],
    difficulty: "intermediate",
    has_controller: true,
    title_en: "Dither Tide WebGL2 Shader",
  },
  {
    slug: "aurora-silk-bg",
    tier: "standard",
    pillar: "scenes-shaders",
    category: "ambient-background",
    legacy_category: "webgl-shader",
    industry: "luxury-fashion",
    industry_key: "luxury-fashion",
    theme: "editorial-color",
    renderer: "webgpu-tsl",
    tech_stack: ["Three.js", "WebGPU", "TSL"],
    capabilities: ["live-controller", "webgpu-tsl", "soft-body-cloth"],
    interactions: ["glsl-shader"],
    delivery: ["single-buy", "pro", "mcp"],
    difficulty: "beginner",
    has_controller: true,
    title_en: "Aurora Silk Ambient Loop",
  },
];

const SAMPLE_V21_WEBGPU_WORKS = [
  ...SAMPLE_V2_WORKS,
  {
    slug: "neural-silk-drape",
    tier: "free",
    pillar: "sections",
    category: "hero-section",
    industry: "luxury-fashion",
    theme: "dark",
    tech_stack: ["Three.js", "WebGPU", "TSL", "WebGL2 Fallback"],
    capabilities: ["webgpu-tsl", "soft-body-cloth", "cursor-physics"],
    delivery: ["free-mit", "shadcn", "mcp"],
    difficulty: "intermediate",
    title_en: "Neural Silk Drape Hero",
  },
  {
    slug: "bubble-portal-splat",
    tier: "featured",
    pillar: "scenes-shaders",
    category: "3d-scene",
    industry: "ai-tech",
    theme: "dark",
    renderer: "webgpu-tsl",
    tech_stack: ["Three.js", "WebGPU", "3DGS"],
    capabilities: ["webgpu-tsl", "gaussian-splatting", "3d-object"],
    delivery: ["single-buy", "pro", "mcp"],
    difficulty: "advanced",
    title_en: "3DGS Bubble Portal Stage",
  },
];

const SAMPLE_REGISTRY = {
  $schema: "https://ui.shadcn.com/schema/registry.json",
  name: "motion3d",
  homepage: "https://motion3d.dev",
  description: "Motion3D v3.2 open Shadcn Registry featuring 26 free MIT 3D & WebGPU/TSL studio blocks.",
  items: [
    {
      name: "tsl-liquid-glass-card",
      type: "registry:block",
      title: "TSL Liquid Glass Card — Chromatic Refractive Optical Surface",
      description: "Free MIT Three.js WebGPU + TSL refractive liquid glass card with automatic WebGL2 fallback.",
      categories: ["scenes-shaders", "webgpu-tsl", "webgl-shader"],
      meta: {
        url: "https://motion3d.dev/tech/webgpu-tsl/#tsl-liquid-glass-card",
        reactComponent: "TslLiquidGlassCard",
        nativeReactCanvas: true,
        renderer: "webgpu-tsl",
        techStack: ["Three.js r187+", "WebGPU / TSL", "WebGL2 Fallback", "React / TSX"],
        license: "MIT",
        tier: "free",
      },
      files: [
        { path: "motion3d/tsl-liquid-glass-card.tsx", type: "registry:component" },
      ],
    },
    {
      name: "dither-tide",
      type: "registry:block",
      title: "Dither Tide — 4-Color Ordered Dither Fluid Shader",
      description: "Zero-dependency 60fps WebGL2 4x4 Bayer ordered-dither fluid shader.",
      categories: ["scenes-shaders", "webgl-shader", "cursor-physics"],
      meta: {
        url: "https://motion3d.dev/works/dither-tide/",
        livePreview: "https://motion3d.dev/preview/dither-tide/?clean=1",
        reactComponent: "DitherTide",
        nativeReactCanvas: true,
        techStack: ["WebGL / GLSL", "HTML5"],
        license: "MIT",
        tier: "free",
      },
      files: [
        { path: "motion3d/dither-tide.tsx", type: "registry:component" },
      ],
    },
  ],
};

const SAMPLE_REGISTRY_BLOCKS = {
  "tsl-liquid-glass-card": {
    ...SAMPLE_REGISTRY.items[0],
    dependencies: ["three"],
    docs: "Install with npx shadcn@latest add @motion3d/tsl-liquid-glass-card.",
    files: [
      {
        path: "motion3d/tsl-liquid-glass-card.tsx",
        target: "components/motion3d/tsl-liquid-glass-card.tsx",
        type: "registry:component",
        content: "'use client';\nexport function TslLiquidGlassCard() { return <canvas data-renderer=\"webgpu-tsl\" />; }\n",
      },
    ],
  },
  "dither-tide": {
    ...SAMPLE_REGISTRY.items[1],
    dependencies: [],
    docs: "Install with npx shadcn@latest add @motion3d/dither-tide.",
    files: [
      {
        path: "motion3d/dither-tide.tsx",
        target: "components/motion3d/dither-tide.tsx",
        type: "registry:component",
        content: "'use client';\nexport function DitherTide() { return <canvas data-renderer=\"webgl2\" />; }\n",
      },
      {
        path: "public/motion3d/dither-tide/index.html",
        target: "public/motion3d/dither-tide/index.html",
        type: "registry:file",
        content: "<!doctype html><html></html>",
      },
    ],
  },
};

const SAMPLE_V2_SKILLS = [
  {
    slug: "code-diff-devtool-launch",
    tier: "free",
    access_level: "free",
    pillar: "video-skills",
    skill_domain: "video",
    skill_group: "commercial",
    category: "launch-film",
    difficulty: "beginner",
    delivery: ["free-mit", "mcp", "npx-skills"],
    aspect_ratio: "16:9",
    name_en: "Code Diff Devtool Launch",
  },
  {
    slug: "optic-cinema-launch-film",
    tier: "featured",
    access_level: "pro",
    pillar: "video-skills",
    skill_domain: "video",
    skill_group: "commercial",
    category: "launch-film",
    difficulty: "advanced",
    delivery: ["pro", "mcp", "npx-skills"],
    aspect_ratio: "16:9",
    name_en: "Optic Cinema Launch Film",
  },
  {
    slug: "architecture-flow-explainer",
    tier: "standard",
    access_level: "pro",
    pillar: "video-skills",
    skill_domain: "video",
    skill_group: "editorial-craft",
    category: "explainer",
    difficulty: "intermediate",
    delivery: ["pro", "mcp", "npx-skills"],
    aspect_ratio: "16:9",
    name_en: "Architecture Flow Explainer",
  },
  {
    slug: "vertical-velocity-sting",
    tier: "free",
    access_level: "free",
    pillar: "video-skills",
    skill_domain: "video",
    skill_group: "commercial",
    category: "social-short",
    difficulty: "beginner",
    delivery: ["free-mit", "mcp", "npx-skills"],
    aspect_ratio: "9:16",
    name_en: "Vertical Velocity Sting",
  },
];

test("Taxonomy v2.1 constants cover all 4 web pillars, 15 categories, 8 industries, 9 capabilities, 2 renderers & 11 browser tools", () => {
  assert.equal(WEB_PILLARS.length, 4);
  assert.equal(WEB_CATEGORIES.length, 15);
  assert.equal(INDUSTRIES.length, 8);
  assert.equal(CAPABILITIES.length, 9);
  assert.ok(CAPABILITIES.includes("webgpu-tsl"));
  assert.ok(CAPABILITIES.includes("soft-body-cloth"));
  assert.ok(CAPABILITIES.includes("gaussian-splatting"));
  assert.deepEqual(RENDERERS, ["webgpu-tsl", "webgl2"]);
  assert.deepEqual(ASSETS_TOOLS_SUBCATEGORIES, ["browser-tools", "agent-skills-other"]);
  assert.equal(BROWSER_TOOLS.length, 11);
  assert.ok(BROWSER_TOOLS.includes("neural-cloth-hero-lab"));
  assert.ok(BROWSER_TOOLS.includes("3dgs-portal-hero-builder"));
  assert.ok(BROWSER_TOOLS.includes("glb-viewer-and-compressor"));
  assert.ok(BROWSER_TOOLS.includes("vfx-flipbook-generator"));
  assert.ok(BROWSER_TOOLS.includes("4k-cinema-recorder"));
  assert.ok(BROWSER_TOOLS.includes("3d-camera-previs"));
  assert.deepEqual(DESIGN_AGENT_SKILLS, [
    "extract-design-md",
    "threejs-60fps-craft",
    "web-taste-100-audit",
    "image-to-3d-hero",
    "threejs-dual-cinema",
    "webgpu-tsl-blocks",
    "ai-glb-to-webgpu",
    "neural-cloth-physics",
  ]);

  // Every pillar, category, industry, and capability filters cleanly
  for (const pillar of WEB_PILLARS) {
    const res = filterWorks(SAMPLE_V2_WORKS, { pillar });
    assert.ok(res.items.length >= 3, `pillar=${pillar} should match works`);
    assert.ok(res.items.every((x) => x.pillar === pillar));
  }
  for (const category of WEB_CATEGORIES) {
    const res = filterWorks(SAMPLE_V2_WORKS, { category });
    assert.equal(res.items.length, 1, `category=${category} should match exactly 1 sample work`);
    assert.equal(res.items[0].category, category);
  }
  for (const industry of INDUSTRIES) {
    const res = filterWorks(SAMPLE_V2_WORKS, { industry });
    assert.ok(res.items.length >= 1, `industry=${industry} should match works`);
    assert.ok(res.items.every((x) => x.industry === industry));
  }
  for (const capability of CAPABILITIES) {
    const res = filterWorks(SAMPLE_V21_WEBGPU_WORKS, { capability });
    assert.ok(res.items.length >= 1, `capability=${capability} should match works`);
    assert.ok(res.items.every((x) => x.capabilities.includes(capability)));
  }

  assert.deepEqual(computeWorkPillarCounts(SAMPLE_V2_WORKS), {
    websites: 4,
    sections: 4,
    components: 4,
    "scenes-shaders": 3,
  });
});

test("Taxonomy v2.1 supports WebGPU/TSL, soft-body-cloth, gaussian-splatting capabilities & renderer filtering", () => {
  // New v2.1 capabilities + aliases
  const clothRes = filterWorks(SAMPLE_V21_WEBGPU_WORKS, { capability: "soft-body-cloth" });
  assert.equal(clothRes.appliedFilters.capability, "soft-body-cloth");
  assert.equal(clothRes.items.length, 2);
  assert.ok(clothRes.items.some((x) => x.slug === "neural-silk-drape"));

  const clothAlias = filterWorks(SAMPLE_V21_WEBGPU_WORKS, { capability: "xpbd" });
  assert.equal(clothAlias.appliedFilters.capability, "soft-body-cloth");
  assert.equal(clothAlias.aliasMappings.capability.to, "soft-body-cloth");
  assert.equal(clothAlias.items.length, 2);

  const splatRes = filterWorks(SAMPLE_V21_WEBGPU_WORKS, { capability: "3dgs" });
  assert.equal(splatRes.appliedFilters.capability, "gaussian-splatting");
  assert.equal(splatRes.items.length, 1);
  assert.equal(splatRes.items[0].slug, "bubble-portal-splat");

  const tslAlias = filterWorks(SAMPLE_V21_WEBGPU_WORKS, { capability: "tsl" });
  assert.equal(tslAlias.appliedFilters.capability, "webgpu-tsl");
  assert.equal(tslAlias.items.length, 3);

  // Renderer filtering derives from renderer, tech_stack, and capabilities
  const webgpuWorks = filterWorks(SAMPLE_V21_WEBGPU_WORKS, { renderer: "webgpu-tsl" });
  assert.equal(webgpuWorks.appliedFilters.renderer, "webgpu-tsl");
  assert.deepEqual(
    webgpuWorks.items.map((x) => x.slug).sort(),
    ["aurora-silk-bg", "bubble-portal-splat", "neural-silk-drape"]
  );

  const webgl2Works = filterWorks(SAMPLE_V21_WEBGPU_WORKS, { renderer: "webgl2" });
  assert.equal(webgl2Works.appliedFilters.renderer, "webgl2");
  assert.ok(webgl2Works.items.some((x) => x.slug === "dither-tide"));
  assert.ok(webgl2Works.items.every((x) => deriveWorkV2Fields(x).renderer === "webgl2"));
  assert.ok(!webgl2Works.items.some((x) => x.slug === "neural-silk-drape"));
});

test("listMotion3DTools returns all 11 zero-login tools and filters cleanly by suite", () => {
  assert.equal(MOTION3D_TOOLS.length, 11);
  const all = listMotion3DTools({
    suite: "all",
    origin: "https://motion3d.dev",
    withUtm: (u, c) => `${u}?utm_campaign=${c}`,
  });
  assert.equal(all.total_tools, 11);
  assert.equal(all.returned_count, 11);
  assert.equal(all.auth_required, false);
  assert.equal(all.suite_counts.ecommerce, 4);
  assert.equal(all.suite_counts["webgpu-vfx"], 7);
  assert.ok(all.tools.every((t) => t.url.includes("utm_campaign=list_tools") && t.is_free && !t.requires_login));
  assert.equal(all.tools[0].slug, "neural-cloth-hero-lab");
  assert.equal(all.tools[1].slug, "3dgs-portal-hero-builder");
  assert.equal(all.tools[2].slug, "glb-viewer-and-compressor");

  const ecom = listMotion3DTools({ suite: "ecommerce" });
  assert.equal(ecom.returned_count, 4);
  assert.deepEqual(
    ecom.tools.map((t) => t.slug),
    [
      "glb-viewer-and-compressor",
      "3d-product-configurator-builder",
      "shopify-3d-embed-generator",
      "3d-ecommerce-tco-calculator",
    ]
  );

  const vfx = listMotion3DTools({ suite: "webgpu-vfx" });
  assert.equal(vfx.returned_count, 7);
  assert.deepEqual(
    vfx.tools.map((t) => t.slug),
    [
      "neural-cloth-hero-lab",
      "3dgs-portal-hero-builder",
      "webgl-hero-generator",
      "3d-showcase-mockup",
      "vfx-flipbook-generator",
      "4k-cinema-recorder",
      "3d-camera-previs",
    ]
  );
});

test("getCameraPrevisScript lists all 18 cinema presets, searches EN/ZH, and emits valid ComfyUI r180+ Three.js scripts", () => {
  assert.equal(PREVIS_CAMERA_PRESETS.length, 18);
  const listed = getCameraPrevisScript({});
  assert.equal(listed.isError, false);
  assert.equal(listed.payload.mode, "list");
  assert.equal(listed.payload.total_presets, 18);
  assert.equal(listed.payload.returned_count, 18);

  const droneSearch = getCameraPrevisScript({ query: "hitchcock" });
  assert.equal(droneSearch.payload.presets[0].id, "hitchcock-dolly-zoom");

  const zhSearch = getCameraPrevisScript({ query: "穿楼" });
  assert.equal(zhSearch.payload.presets[0].id, "low-drone-flythrough");

  const generated = getCameraPrevisScript({
    preset: "low-drone-flythrough",
    scene: "shibuya-crossing",
    pass: "depth",
    duration: 11,
    fps: 24,
  });
  assert.equal(generated.isError, false);
  assert.equal(generated.payload.mode, "script");
  assert.equal(generated.payload.config.pass, "depth");
  assert.equal(generated.payload.config.duration_s, 11);
  assert.ok(generated.payload.comfyui_threejs_script.includes("createMotion3DPrevis"));
  assert.ok(generated.payload.comfyui_threejs_script.includes("scene.overrideMaterial"));
  // Syntax-verify the generated ComfyUI Three.js module body cleanly
  const fnBody = generated.payload.comfyui_threejs_script.replace(/export\s+function\s+createMotion3DPrevis/, "function createMotion3DPrevis") + "\nreturn createMotion3DPrevis;";
  const factory = new Function(fnBody)();
  assert.equal(typeof factory, "function");

  const missing = getCameraPrevisScript({ preset: "non-existent-move" });
  assert.equal(missing.isError, true);
  assert.match(missing.text, /low-drone-flythrough/);
});

test("fetchShadcnTslBlock lists live blocks, filters tsl vs works, and fetches full React TSX source", async () => {
  assert.equal(isTslRegistryBlock(SAMPLE_REGISTRY.items[0]), true);
  assert.equal(isTslRegistryBlock(SAMPLE_REGISTRY.items[1]), false);
  assert.equal(normalizeRegistryBlockName("@motion3d/tsl-liquid-glass"), "tsl-liquid-glass-card");
  assert.equal(normalizeRegistryBlockName("tsl-liquid-glass.json"), "tsl-liquid-glass-card");
  assert.equal(normalizeRegistryBlockName("@motion3d/tsl-fast-gtao"), "tsl-fast-gtao-stage");
  assert.equal(normalizeRegistryBlockName("tsl-selective-bloom.json"), "tsl-chromatic-bloom-hero");
  assert.equal(normalizeRegistryBlockName("tsl-curl-particles"), "tsl-curl-fluid-compute");
  assert.equal(normalizeRegistryBlockName("@motion3d/tsl-holo-foil"), "tsl-holographic-foil");
  assert.equal(normalizeRegistryBlockName("@motion3d/tsl-softbox-shadow"), "tsl-softbox-shadow");

  const mockClient = {
    baseUrl: "https://motion3d.dev",
    async getShadcnRegistry() {
      return SAMPLE_REGISTRY;
    },
    async getShadcnBlock(slug) {
      if (SAMPLE_REGISTRY_BLOCKS[slug]) return SAMPLE_REGISTRY_BLOCKS[slug];
      const err = new Error("Not found");
      err.status = 404;
      throw err;
    },
  };

  // List all (include_code defaults to false)
  const listAll = await fetchShadcnTslBlock({ client: mockClient });
  assert.equal(listAll.isError, false);
  assert.equal(listAll.payload.mode, "list");
  assert.equal(listAll.payload.include_code, false);
  assert.equal(listAll.payload.total_blocks, 2);
  assert.equal(listAll.payload.counts.tsl, 1);
  assert.equal(listAll.payload.counts.works, 1);
  assert.equal(listAll.payload.blocks[0].cli_command, "npx shadcn@latest add @motion3d/tsl-liquid-glass-card");
  assert.equal(listAll.payload.blocks[0].tsx_component, undefined);

  // List TSL only with explicit include_code: true
  const listTsl = await fetchShadcnTslBlock({ client: mockClient, filter: "tsl", include_code: true });
  assert.equal(listTsl.isError, false);
  assert.equal(listTsl.payload.returned_count, 1);
  assert.equal(listTsl.payload.blocks[0].name, "tsl-liquid-glass-card");
  assert.ok(listTsl.payload.blocks[0].tsx_component.content.includes("TslLiquidGlassCard"));

  // List works only
  const listWorks = await fetchShadcnTslBlock({ client: mockClient, filter: "works" });
  assert.equal(listWorks.payload.returned_count, 1);
  assert.equal(listWorks.payload.blocks[0].name, "dither-tide");

  // Fetch specific block by legacy alias @motion3d/tsl-liquid-glass -> tsl-liquid-glass-card (include_code defaults to true)
  const detail = await fetchShadcnTslBlock({ client: mockClient, name: "@motion3d/tsl-liquid-glass" });
  assert.equal(detail.isError, false);
  assert.equal(detail.payload.mode, "detail");
  assert.equal(detail.payload.name, "tsl-liquid-glass-card");
  assert.equal(detail.payload.include_code, true);
  assert.equal(detail.payload.cli_command, "npx shadcn@latest add @motion3d/tsl-liquid-glass-card");
  assert.equal(detail.payload.renderer, "webgpu-tsl");
  assert.match(detail.payload.fallback_notes, /WebGL2/i);
  assert.ok(detail.payload.tsx_component.content.includes("export function TslLiquidGlassCard"));

  // Fetch specific block with include_code: false
  const noCode = await fetchShadcnTslBlock({ client: mockClient, name: "dither-tide", include_code: false });
  assert.equal(noCode.isError, false);
  assert.equal(noCode.payload.include_code, false);
  assert.equal(noCode.payload.tsx_component, undefined);

  // Unknown block returns helpful error listing available blocks
  const missing = await fetchShadcnTslBlock({ client: mockClient, name: "non-existent-block" });
  assert.equal(missing.isError, true);
  assert.match(missing.text, /tsl-liquid-glass-card/);

  // Unsafe block name rejected
  const unsafe = await fetchShadcnTslBlock({ client: mockClient, name: "../etc/passwd" });
  assert.equal(unsafe.isError, true);
  assert.match(unsafe.text, /Invalid Shadcn block name/);
});

test("Taxonomy v2 transparently auto-maps ALL legacy category, industry, capability, theme & difficulty aliases", () => {
  // Legacy categories -> pillars or subcategories
  const heroLegacy = filterWorks(SAMPLE_V2_WORKS, { category: "hero-landing" });
  assert.equal(heroLegacy.appliedFilters.pillar, "sections");
  assert.equal(heroLegacy.items.length, 4);
  assert.equal(heroLegacy.aliasMappings.category.from, "hero-landing");

  const heroNarrow = filterWorks(SAMPLE_V2_WORKS, { pillar: "sections", category: "hero-landing" });
  assert.equal(heroNarrow.appliedFilters.category, "hero-section");
  assert.ok(heroNarrow.items.some((x) => x.slug === "stratum-echo"));

  const uiLegacy = filterWorks(SAMPLE_V2_WORKS, { category: "interactive-ui" });
  assert.equal(uiLegacy.appliedFilters.pillar, "components");
  assert.equal(uiLegacy.items.length, 4);

  // Legacy industries -> canonical v2 industries + creative-ui -> pillar: components
  assert.equal(filterWorks(SAMPLE_V2_WORKS, { industry: "tech-ai" }).appliedFilters.industry, "ai-tech");
  assert.equal(filterWorks(SAMPLE_V2_WORKS, { industry: "fintech-saas" }).appliedFilters.industry, "saas-fintech");
  assert.equal(filterWorks(SAMPLE_V2_WORKS, { industry: "ecommerce" }).appliedFilters.industry, "ecommerce-dtc");
  assert.equal(filterWorks(SAMPLE_V2_WORKS, { industry: "architecture" }).appliedFilters.industry, "architecture-travel");
  assert.equal(filterWorks(SAMPLE_V2_WORKS, { industry: "editorial" }).appliedFilters.industry, "studio-portfolio");

  const creativeUi = filterWorks(SAMPLE_V2_WORKS, { industry: "creative-ui" });
  assert.equal(creativeUi.appliedFilters.pillar, "components");
  assert.equal(creativeUi.appliedFilters.industry, undefined);
  assert.equal(creativeUi.items.length, 4);
  assert.equal(creativeUi.aliasMappings.industry.to_pillar, "components");

  // Legacy capability / interaction aliases
  const cap3d = filterWorks(SAMPLE_V2_WORKS, { capability: "3d-scene" });
  assert.equal(cap3d.appliedFilters.capability, "3d-object");
  assert.ok(cap3d.items.every((x) => x.capabilities.includes("3d-object")));

  const ixCart = filterWorks(SAMPLE_V2_WORKS, { interaction: "shop-cart" });
  assert.equal(ixCart.appliedFilters.capability, "configurator-cart");
  assert.equal(ixCart.items.length, 2);

  // Legacy theme: color -> editorial-color
  const colorTheme = filterWorks(SAMPLE_V2_WORKS, { theme: "color" });
  assert.equal(colorTheme.appliedFilters.theme, "editorial-color");
  assert.equal(colorTheme.items.length, 3);

  // Delivery filter (shadcn / free-mit)
  const shadcnWorks = filterWorks(SAMPLE_V2_WORKS, { delivery: "shadcn" });
  assert.equal(shadcnWorks.items.length, 3);
  assert.ok(shadcnWorks.items.every((x) => x.delivery.includes("shadcn")));

  // Difficulty + legacy aliases pro / standard / starter on BOTH works and skills
  assert.equal(filterWorks(SAMPLE_V2_WORKS, { difficulty: "pro" }).appliedFilters.difficulty, "advanced");
  assert.equal(filterWorks(SAMPLE_V2_WORKS, { difficulty: "standard" }).appliedFilters.difficulty, "intermediate");
  assert.equal(filterWorks(SAMPLE_V2_WORKS, { difficulty: "starter" }).appliedFilters.difficulty, "beginner");

  const proSkills = filterSkills(SAMPLE_V2_SKILLS, { skill_group: "commercial", difficulty: "pro" });
  assert.equal(proSkills.appliedFilters.skill_group, "commercial");
  assert.equal(proSkills.appliedFilters.difficulty, "advanced");
  assert.equal(proSkills.skills.length, 1);
  assert.equal(proSkills.skills[0].slug, "optic-cinema-launch-film");

  const editorialSkills = filterSkills(SAMPLE_V2_SKILLS, { skill_group: "editorial-craft", difficulty: "standard" });
  assert.equal(editorialSkills.skills.length, 1);
  assert.equal(editorialSkills.skills[0].slug, "architecture-flow-explainer");

  const starterSkills = filterSkills(SAMPLE_V2_SKILLS, { difficulty: "starter" });
  assert.equal(starterSkills.skills.length, 2);
});

test("graceful v1 catalog fallback derives v2 pillar, capabilities, theme, and skill_group cleanly", () => {
  const v1Work = {
    slug: "legacy-hero",
    tier: "free",
    category: "hero-landing",
    industry_key: "tech-ai",
    theme: "color",
    interactions: ["3d-scene", "cursor-physics"],
  };
  const derivedWork = deriveWorkV2Fields(v1Work);
  assert.equal(derivedWork.pillar, "sections");
  assert.equal(derivedWork.category, "hero-section");
  assert.equal(derivedWork.industry, "ai-tech");
  assert.equal(derivedWork.theme, "editorial-color");
  assert.deepEqual(derivedWork.capabilities, ["3d-object", "cursor-physics"]);
  assert.deepEqual(derivedWork.delivery, ["free-mit", "mcp"]);

  const filteredV1 = filterWorks([v1Work], { pillar: "sections", industry: "ai-tech", capability: "3d-object" });
  assert.equal(filteredV1.items.length, 1);

  const v1Skill = {
    slug: "legacy-explainer",
    tier: "standard",
    access_level: "pro",
    category: "explainer",
    difficulty: "standard",
  };
  const derivedSkill = deriveSkillV2Fields(v1Skill);
  assert.equal(derivedSkill.pillar, "video-skills");
  assert.equal(derivedSkill.skill_domain, "video");
  assert.equal(derivedSkill.skill_group, "editorial-craft");
  assert.equal(derivedSkill.difficulty, "intermediate");
});

test("formatWorkDetail & formatSkillDetail expose v2 fields, canonical URLs, and NEVER leak private video URLs", () => {
  const withUtm = (u) => u;
  const workOut = formatWorkDetail(
    {
      ...SAMPLE_V2_WORKS[13], // dither-tide
      video_url: "https://private-r2.internal/secret.mp4",
      preview_video: "/_private/dither.mp4",
      preview_video_url: "https://cdn.private/dither.mp4",
    },
    "https://motion3d.dev",
    withUtm
  );

  assert.equal(workOut.pillar, "scenes-shaders");
  assert.equal(workOut.pillar_url, "https://motion3d.dev/scenes-shaders/");
  assert.equal(workOut.page_url, "https://motion3d.dev/works/dither-tide/");
  assert.equal(workOut.has_controller, true);
  assert.deepEqual(workOut.capabilities, ["cursor-physics", "live-controller"]);
  assert.equal("video_url" in workOut, false);
  assert.equal("preview_video" in workOut, false);
  assert.equal("preview_video_url" in workOut, false);
  assert.equal(JSON.stringify(workOut).includes("secret.mp4"), false);

  const skillOut = formatSkillDetail(
    {
      ...SAMPLE_V2_SKILLS[0],
      video_url: "https://private-r2.internal/skill-secret.mp4",
      preview_video: "/_private/skill.mp4",
    },
    "https://motion3d.dev",
    withUtm
  );

  assert.equal(skillOut.pillar, "video-skills");
  assert.equal(skillOut.pillar_url, "https://motion3d.dev/skills/");
  assert.equal(skillOut.skill_domain, "video");
  assert.equal(skillOut.skill_group, "commercial");
  assert.equal(skillOut.difficulty, "beginner");
  assert.equal(skillOut.page_url, "https://motion3d.dev/skills/code-diff-devtool-launch/");
  assert.equal("video_url" in skillOut, false);
  assert.equal("preview_video" in skillOut, false);
  assert.equal(JSON.stringify(skillOut).includes("skill-secret.mp4"), false);
});

/* ==================== 6. Real stdio JSON-RPC End-to-End Test ==================== */

test("stdio JSON-RPC end-to-end: initialize, tools/list, and Taxonomy v2 tools/call against fixture server", async () => {
  const fixtureServer = http.createServer((req, res) => {
    const urlPath = new URL(req.url, "http://127.0.0.1").pathname;
    if (urlPath === "/api/catalog") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          schema_version: 2,
          items: SAMPLE_V21_WEBGPU_WORKS,
          skills: SAMPLE_V2_SKILLS,
          authenticated: false,
          plan: "guest",
        })
      );
      return;
    }
    if (urlPath === "/api/skills") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          schema_version: 2,
          skills: SAMPLE_V2_SKILLS,
          authenticated: false,
          plan: "guest",
        })
      );
      return;
    }
    if (urlPath.startsWith("/api/v2/assets/")) {
      const [, , , , type, slug]=urlPath.split("/");
      res.end(JSON.stringify({type,slug,title:{en:slug,zh:slug},tier:"standard",version:"1.0.0"}));
      return;
    }
    if (urlPath.startsWith("/api/works/")) {
      const slug = decodeURIComponent(urlPath.slice("/api/works/".length));
      const found = SAMPLE_V2_WORKS.find((w) => w.slug === slug);
      if (!found) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Work not found" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ...found, video_url: "https://private.r2/never-leak.mp4" }));
      return;
    }
    if (urlPath.startsWith("/api/skills/")) {
      const slug = decodeURIComponent(urlPath.slice("/api/skills/".length));
      const found = SAMPLE_V2_SKILLS.find((s) => s.slug === slug);
      if (!found) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Skill not found" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ...found, preview_video: "https://private.r2/never-leak-skill.mp4" }));
      return;
    }
    if (urlPath === "/api/download/skill/code-diff-devtool-launch") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          type: "skill",
          slug: "code-diff-devtool-launch",
          name_en: "Code Diff Devtool Launch",
          is_free: true,
          access_reason: "FREE_ANONYMOUS",
          download_url: "/_fixture/skill.zip",
        })
      );
      return;
    }
    if (urlPath === "/_fixture/skill.zip") {
      const zip = buildTestZip([
        { name: "code-diff-devtool-launch/SKILL.md", content: "# Code Diff" },
        { name: "code-diff-devtool-launch/references/shot-grammar.md", content: "# Shots" },
        { name: "code-diff-devtool-launch/references/design-tokens.json", content: "{}" },
        { name: "code-diff-devtool-launch/references/starter-template.html", content: "<html></html>" },
        { name: "code-diff-devtool-launch/scripts/render_video.py", content: "#!/usr/bin/env python3" },
        { name: "code-diff-devtool-launch/scripts/render_video.mjs", content: "#!/usr/bin/env node" },
      ]);
      res.writeHead(200, { "Content-Type": "application/zip" });
      res.end(zip);
      return;
    }
    if (urlPath === "/api/download/work/dither-tide") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          type: "work",
          slug: "dither-tide",
          name_en: "Dither Tide WebGL2 Shader",
          is_free: true,
          access_reason: "FREE_ANONYMOUS",
          download_url: "/_fixture/work.zip",
        })
      );
      return;
    }
    if (urlPath === "/_fixture/work.zip") {
      const zip = buildTestZip([
        { name: "dither-tide/index.html", content: "<html></html>" },
        { name: "dither-tide/PROMPT-EN.txt", content: "Prompt" },
        { name: "dither-tide/GUIDE-ZH.md", content: "指南" },
      ]);
      res.writeHead(200, { "Content-Type": "application/zip" });
      res.end(zip);
      return;
    }
    if (urlPath === "/r/registry.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(SAMPLE_REGISTRY));
      return;
    }
    if (urlPath.startsWith("/r/") && urlPath.endsWith(".json")) {
      const slug = decodeURIComponent(urlPath.slice("/r/".length, -".json".length));
      const found = SAMPLE_REGISTRY_BLOCKS[slug];
      if (!found) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Registry block not found" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(found));
      return;
    }
    if (urlPath === "/stats.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          all_total: 428,
          works_total: 119,
          skills_total: 309,
          free_total: 53,
          works_free: 12,
          skills_free: 41,
          shadcn_blocks_total: 26,
          tools_total: 11,
          agent_skills_total: 8,
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => fixtureServer.listen(0, "127.0.0.1", resolve));
  const port = fixtureServer.address().port;

  const env = { ...process.env };
  delete env.MOTION3D_BASE_URL;
  env.MOTION3D_API_URL = `http://127.0.0.1:${port}`;

  const entryPath = fileURLToPath(new URL("../src/index.js", import.meta.url));
  const child = spawn(process.execPath, [entryPath], {
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });

  const pending = new Map();
  let buf = "";
  child.stdout.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });

  const rpc = (id, method, params = {}) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${method}`)), 5000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });

  try {
    const init = await rpc(1, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "test-harness", version: "1.0.0" },
    });
    assert.equal(init.result.serverInfo.name, "motion3d-mcp");
    assert.equal(init.result.serverInfo.version, PKG_VERSION);
    assert.equal(typeof init.result.instructions, "string");
    assert.ok(init.result.instructions.length > 100, "stdio initialize must include non-empty instructions");

    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);

    const list = await rpc(2, "tools/list");
    const toolNames = list.result.tools.map((t) => t.name).sort();
    assert.deepEqual(toolNames, [
      "compose_motion3d_plan",
      "extract_brand_dna",
      "get_account_entitlements",
      "get_camera_previs_script",
      "get_motion3d_asset_detail",
      "get_shadcn_tsl_block",
      "get_verify_checklist",
      "install_motion3d_asset",
      "list_asset_files",
      "list_motion3d_tools",
      "read_asset_file",
      "search_motion3d_skills",
      "search_motion3d_works",
      "video_check_job",
      "video_list_styles",
      "video_render_short",
      "video_setup_runtime",
    ]);

    for (const vName of ["video_list_styles", "video_setup_runtime", "video_render_short", "video_check_job"]) {
      const vt = list.result.tools.find((t) => t.name === vName);
      assert.ok(vt, `Missing video tool ${vName}`);
      const schemaStr = JSON.stringify(vt.inputSchema || {});
      assert.equal(/\"(oneOf|anyOf|\$ref)\"/.test(schemaStr), false, `${vName} schema must be strictly flat`);
      assert.ok(vt.annotations && typeof vt.annotations.readOnlyHint === "boolean", `${vName} must include MCP annotations`);
    }

    const entitlementsTool = list.result.tools.find((t) => t.name === "get_account_entitlements");
    const entitlementsWords = entitlementsTool.description.trim().split(/\s+/).length;
    assert.ok(
      entitlementsWords >= 45 && entitlementsWords <= 80,
      `stdio get_account_entitlements description should be 45-80 words (got ${entitlementsWords})`
    );
    for (const key of ["type", "slug", "intent"]) {
      const propDesc = entitlementsTool.inputSchema?.properties?.[key]?.description;
      assert.equal(typeof propDesc, "string", `stdio get_account_entitlements.${key} must have description`);
      assert.ok(propDesc.trim().length >= 20, `stdio get_account_entitlements.${key} description too short`);
    }
    assert.match(entitlementsTool.inputSchema.properties.type.description, /together with 'slug'/i);
    assert.match(entitlementsTool.inputSchema.properties.slug.description, /together with 'type'/i);
    assert.match(entitlementsTool.inputSchema.properties.intent.description, /inspect.*link/i);

    const worksTool = list.result.tools.find((t) => t.name === "search_motion3d_works");
    assert.deepEqual(worksTool.inputSchema.properties.pillar.enum, WEB_PILLARS);
    assert.deepEqual(worksTool.inputSchema.properties.renderer.enum, RENDERERS);

    // 1) New v2 pillar="sections" (4 base + neural-silk-drape = 5)
    const sectionsRes = await rpc(3, "tools/call", {
      name: "search_motion3d_works",
      arguments: { pillar: "sections" },
    });
    const sectionsBody = JSON.parse(sectionsRes.result.content[0].text);
    assert.equal(sectionsBody.matched_count, 5);
    assert.ok(sectionsBody.works.every((w) => w.pillar === "sections"));

    // 2) Legacy category="hero-landing"
    const heroLegacyRes = await rpc(4, "tools/call", {
      name: "search_motion3d_works",
      arguments: { category: "hero-landing" },
    });
    const heroLegacyBody = JSON.parse(heroLegacyRes.result.content[0].text);
    assert.equal(heroLegacyBody.applied_filters.pillar, "sections");
    assert.equal(heroLegacyBody.matched_count, 5);

    // 3) Legacy industry="creative-ui" -> pillar="components"
    const creativeUiRes = await rpc(5, "tools/call", {
      name: "search_motion3d_works",
      arguments: { industry: "creative-ui" },
    });
    const creativeUiBody = JSON.parse(creativeUiRes.result.content[0].text);
    assert.equal(creativeUiBody.applied_filters.pillar, "components");
    assert.equal(creativeUiBody.matched_count, 4);

    // 4) Skills with skill_group="commercial"
    const skillsRes = await rpc(6, "tools/call", {
      name: "search_motion3d_skills",
      arguments: { skill_group: "commercial" },
    });
    const skillsBody = JSON.parse(skillsRes.result.content[0].text);
    assert.equal(skillsBody.pillar, "video-skills");
    assert.equal(skillsBody.skill_domain, "video");
    assert.equal(skillsBody.matched_count, 3);
    assert.ok(skillsBody.skills.every((s) => s.skill_group === "commercial"));

    // 5) Asset detail returns v2 fields & NEVER leaks video URL
    const detailRes = await rpc(7, "tools/call", {
      name: "get_motion3d_asset_detail",
      arguments: { slug: "dither-tide", type: "work" },
    });
    const detailBody = JSON.parse(detailRes.result.content[0].text);
    assert.equal(detailBody.pillar, "scenes-shaders");
    assert.equal(detailBody.has_controller, true);
    assert.equal(JSON.stringify(detailBody).includes("never-leak"), false);

    // 6) Install video skill & 3D work return actionable guidance (--config, --qa-sheet, --check-env, React/Next.js hint)
    const tmpInstallRoot = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-mcp-inst-"));
    try {
      const skillInstallDir = path.join(tmpInstallRoot, "skill-out");
      const skillInstallRes = await rpc(8, "tools/call", {
        name: "install_motion3d_asset",
        arguments: { slug: "code-diff-devtool-launch", type: "skill", target_dir: skillInstallDir },
      });
      const skillInstallBody = JSON.parse(skillInstallRes.result.content[0].text);
      assert.equal(skillInstallBody.ok, true);
      assert.equal(skillInstallBody.installed, true);
      assert.ok(skillInstallBody.quick_commands.qa_sheet.includes("--qa-sheet"));
      assert.ok(skillInstallBody.quick_commands.qa_sheet.includes("--config brand.json"));
      assert.ok(skillInstallBody.quick_commands.check_env.includes("--check-env"));
      assert.ok(skillInstallBody.quick_commands.render_mp4.includes("render_video.mjs"));
      assert.ok(skillInstallBody.quick_commands.python_fallback.includes("render_video.py"));
      assert.ok(skillInstallBody.next_steps.some((s) => s.includes("brand.json")));
      assert.ok(skillInstallBody.next_steps.some((s) => s.includes("--qa-sheet")));

      const workInstallDir = path.join(tmpInstallRoot, "work-out");
      const workInstallRes = await rpc(9, "tools/call", {
        name: "install_motion3d_asset",
        arguments: { slug: "dither-tide", type: "work", target_dir: workInstallDir },
      });
      const workInstallBody = JSON.parse(workInstallRes.result.content[0].text);
      assert.equal(workInstallBody.ok, true);
      assert.equal(workInstallBody.installed, true);
      assert.ok(workInstallBody.quick_commands.serve_local.includes("npx serve"));
      assert.ok(workInstallBody.next_steps.some((s) => s.includes("Next.js")));

      // 7) Conflicting filter (pillar="websites", tier="free") returns helpful zero-result hint
      const emptyWebsitesRes = await rpc(10, "tools/call", {
        name: "search_motion3d_works",
        arguments: { pillar: "websites", tier: "free" },
      });
      const emptyWebsitesBody = JSON.parse(emptyWebsitesRes.result.content[0].text);
      assert.equal(emptyWebsitesBody.matched_count, 0);
      assert.ok(typeof emptyWebsitesBody.hint === "string" && emptyWebsitesBody.hint.includes("stratum-echo"));

      // 8) All 5 shared MCP prompts are discoverable via prompts/list & executable via prompts/get
      const promptsList = await rpc(11, "prompts/list");
      const promptNames = (promptsList.result.prompts || []).map((p) => p.name).sort();
      assert.deepEqual(promptNames, [
        "build_3d_hero",
        "find_3d_website_blueprint",
        "find_launch_video_skill",
        "make_launch_video",
        "quickstart_demo",
      ]);

      const quickPrompt = await rpc(12, "prompts/get", {
        name: "quickstart_demo",
        arguments: { language: "zh" },
      });
      assert.ok(quickPrompt.result.messages[0].content.text.includes("Simplified Chinese"));
      assert.ok(quickPrompt.result.messages[0].content.text.includes("stratum-echo"));
      assert.ok(quickPrompt.result.messages[0].content.text.includes("tsl-liquid-glass-card"));
      assert.ok(quickPrompt.result.messages[0].content.text.includes("code-diff-devtool-launch"));

      const heroPrompt = await rpc(13, "prompts/get", {
        name: "build_3d_hero",
        arguments: { product_name: "星穹算力", framework: "nextjs-app-router" },
      });
      assert.ok(heroPrompt.result.messages[0].content.text.includes("星穹算力"));
      assert.ok(heroPrompt.result.messages[0].content.text.includes("compose_motion3d_plan"));

      const videoPrompt = await rpc(14, "prompts/get", {
        name: "make_launch_video",
        arguments: { product_name: "光年笔记", aspect_ratio: "9:16" },
      });
      assert.ok(videoPrompt.result.messages[0].content.text.includes("vertical-velocity-sting"));
      assert.ok(videoPrompt.result.messages[0].content.text.includes("./out/qa.png"));

      // 9) v2.0 New Tools over stdio JSON-RPC: renderer filter, list_motion3d_tools, get_shadcn_tsl_block
      const webgpuRes = await rpc(15, "tools/call", {
        name: "search_motion3d_works",
        arguments: { renderer: "webgpu-tsl", capability: "soft-body-cloth" },
      });
      const webgpuBody = JSON.parse(webgpuRes.result.content[0].text);
      assert.equal(webgpuBody.applied_filters.renderer, "webgpu-tsl");
      assert.equal(webgpuBody.applied_filters.capability, "soft-body-cloth");
      assert.equal(webgpuBody.matched_count, 2);
      assert.ok(webgpuBody.works.every((w) => w.renderer === "webgpu-tsl"));

      const toolsAllRes = await rpc(16, "tools/call", {
        name: "list_motion3d_tools",
        arguments: { suite: "all" },
      });
      const toolsAllBody = JSON.parse(toolsAllRes.result.content[0].text);
      assert.equal(toolsAllBody.total_tools, 11);
      assert.equal(toolsAllBody.returned_count, 11);
      assert.equal(toolsAllBody.tools[0].slug, "neural-cloth-hero-lab");
      assert.ok(toolsAllBody.tools[0].url.includes("/tools/neural-cloth-hero-lab/"));
      assert.ok(toolsAllBody.tools[0].formats.some((f) => /H\.264 MP4/i.test(f)));
      const cinemaTool = toolsAllBody.tools.find((t) => t.slug === "4k-cinema-recorder");
      assert.ok(cinemaTool && cinemaTool.formats.some((f) => /4K H\.264 MP4/i.test(f)));

      const toolsVfxRes = await rpc(17, "tools/call", {
        name: "list_motion3d_tools",
        arguments: { suite: "webgpu-vfx" },
      });
      const toolsVfxBody = JSON.parse(toolsVfxRes.result.content[0].text);
      assert.equal(toolsVfxBody.returned_count, 7);
      assert.ok(toolsVfxBody.tools.some((t) => t.slug === "3dgs-portal-hero-builder"));
      assert.ok(toolsVfxBody.tools.some((t) => t.slug === "4k-cinema-recorder"));
      assert.ok(toolsVfxBody.tools.some((t) => t.slug === "3d-camera-previs"));

      const previsRes = await rpc(20, "tools/call", {
        name: "get_camera_previs_script",
        arguments: { preset: "product-360-macro", scene: "ecommerce-plinth", pass: "clay", duration: 11, fps: 24 },
      });
      const previsBody = JSON.parse(previsRes.result.content[0].text);
      assert.equal(previsBody.mode, "script");
      assert.equal(previsBody.format, "comfyui-node");
      assert.equal(previsBody.preset.id, "product-360-macro");
      assert.equal(previsBody.config.focal_mm, 50);
      assert.ok(previsBody.comfyui_threejs_script.includes("createMotion3DPrevis"));
      assert.ok(!previsBody.comfyui_threejs_script.includes("export function"));
      assert.ok(previsBody.comfyui_threejs_script.includes("Product Studio Pedestal"));
      // Verify paste-ready ComfyUI node script compiles inside new Function() sandbox!
      assert.doesNotThrow(() => new Function("THREE", "renderer", "scene", "camera", previsBody.comfyui_threejs_script));

      const previsEsmRes = await rpc(21, "tools/call", {
        name: "get_camera_previs_script",
        arguments: { preset: "fpv-dive-pullup", scene: "canyon-monolith", pass: "depth", format: "esm" },
      });
      const previsEsmBody = JSON.parse(previsEsmRes.result.content[0].text);
      assert.equal(previsEsmBody.format, "esm");
      assert.equal(previsEsmBody.config.focal_mm, 24);
      assert.ok(previsEsmBody.comfyui_threejs_script.includes("export function createMotion3DPrevis"));
      assert.ok(previsEsmBody.comfyui_threejs_script.includes("Basalt Canyon"));

      const shadcnListRes = await rpc(18, "tools/call", {
        name: "get_shadcn_tsl_block",
        arguments: { filter: "tsl" },
      });
      const shadcnListBody = JSON.parse(shadcnListRes.result.content[0].text);
      assert.equal(shadcnListBody.mode, "list");
      assert.equal(shadcnListBody.include_code, false);
      assert.equal(shadcnListBody.total_blocks, 26);
      assert.equal(shadcnListBody.returned_count, shadcnListBody.counts.tsl);
      assert.ok(shadcnListBody.blocks.some(b => b.cli_command === "npx shadcn@latest add @motion3d/tsl-liquid-glass-card"));

      const shadcnDetailRes = await rpc(19, "tools/call", {
        name: "get_shadcn_tsl_block",
        arguments: { name: "tsl-liquid-glass" },
      });
      const shadcnDetailBody = JSON.parse(shadcnDetailRes.result.content[0].text);
      assert.equal(shadcnDetailBody.mode, "detail");
      assert.equal(shadcnDetailBody.name, "tsl-liquid-glass-card");
      assert.equal(shadcnDetailBody.include_code, true);
      assert.equal(shadcnDetailBody.cli_command, "npx shadcn@latest add @motion3d/tsl-liquid-glass-card");
      assert.ok(shadcnDetailBody.tsx_component.content.includes("TslLiquidGlassCard"));
      assert.match(shadcnDetailBody.fallback_notes, /WebGL2/i);

      // 10) CLI --check prints friendly onboarding banner & exits 0 without hanging
      const checkOut = await new Promise((resolve, reject) => {
        const proc = spawn(process.execPath, [entryPath, "--check"], { env, stdio: ["ignore", "pipe", "pipe"] });
        let out = "";
        proc.stdout.on("data", (d) => (out += d.toString("utf8")));
        proc.once("error", reject);
        proc.once("exit", (code) => resolve({ code, out }));
      });
      assert.equal(checkOut.code, 0);
      assert.ok(checkOut.out.includes("[OK] Connected"));
      assert.ok(checkOut.out.includes("17 Local / 13 Remote MCP Tools"));
      assert.ok(checkOut.out.includes("53 Free MIT"));
      assert.ok(checkOut.out.includes("26 Shadcn/TSL Blocks"));
      assert.ok(checkOut.out.includes("119 Open Previews"));
      assert.ok(checkOut.out.includes("11 Browser Tools"));
      assert.ok(checkOut.out.includes("8 MIT Craft Skills"));
    } finally {
      fs.rmSync(tmpInstallRoot, { recursive: true, force: true });
    }
  } finally {
    child.kill("SIGTERM");
    fixtureServer.close();
  }
});

test("ZIP budgets apply to actual reads and a failed staged install keeps the previous directory intact",async t=>{
  const {parseZipEntriesAsync}=await import("../src/zip-portable.js");
  const data=buildTestZip([{name:"pkg/a.txt",content:"sample".repeat(40),deflate:true},{name:"pkg/b.txt",content:"ok"}]);
  await assert.rejects(parseZipEntriesAsync(data,{maxEntries:1}),/entry limit/);
  const entries=await parseZipEntriesAsync(data,{maxUncompressedBytes:30});
  await assert.rejects(entries[0].readBytes(),/limit/);
  const mismatch=Buffer.from(data);
  // A damaged size field must not exempt a valid stream from runtime byte accounting.
  const cd=mismatch.readUInt32LE(mismatch.length-6);
  mismatch.writeUInt32LE(20,cd+24);
  const bounded=await parseZipEntriesAsync(mismatch,{maxUncompressedBytes:30});
  await assert.rejects(bounded[0].readBytes(),/limit|mismatch/);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"motion3d-staged-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.writeFileSync(path.join(dir,"keep.txt"),"original");
  fs.mkdirSync(path.join(dir,"b.txt"));
  assert.throws(()=>extractZipToDir(data,dir));
  assert.deepEqual(fs.readdirSync(dir).sort(),["b.txt","keep.txt"]);
  assert.equal(fs.readFileSync(path.join(dir,"keep.txt"),"utf8"),"original");
});

test("Overwrite keeps the original directory inode visible throughout commit and rollback", t => {
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),"m3d-overlay-"));
  t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));
  const root=path.join(parent,"target");
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root,"a.txt"),"previous");
  fs.writeFileSync(path.join(root,"keep"),"unrelated");
  const ino=fs.statSync(root).ino;
  const original=fs.renameSync;
  let replacements=0, fail=true;
  t.mock.method(fs,"renameSync",(from,to)=>{
    assert.equal(fs.statSync(root).ino,ino);
    if (fail && to===path.join(root,"nested","b.txt")) throw Error("simulated write failure");
    original(from,to);
    assert.equal(fs.statSync(root).ino,ino);
    if (to===path.join(root,"a.txt")) replacements++;
  });
  const zip=buildTestZip([{name:"pkg/a.txt",content:"new"},{name:"pkg/nested/b.txt",content:"added"}]);
  assert.throws(()=>extractZipToDir(zip,root),/simulated write failure/);
  assert.deepEqual(fs.readdirSync(root).sort(),["a.txt","keep"]);
  assert.equal(fs.readFileSync(path.join(root,"a.txt"),"utf8"),"previous");
  fail=false;
  extractZipToDir(zip,root);
  assert.ok(replacements>=3);
  assert.equal(fs.readFileSync(path.join(root,"a.txt"),"utf8"),"new");
  assert.equal(fs.readFileSync(path.join(root,"nested/b.txt"),"utf8"),"added");
  assert.equal(fs.readFileSync(path.join(root,"keep"),"utf8"),"unrelated");
  assert.deepEqual(fs.readdirSync(parent),["target"]);
});

test("A killed installer leaves the target present; the next install recovers its published journal", async t => {
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),"m3d-interrupted-"));
  t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));
  const root=path.join(parent,"target");
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root,"existing.txt"),"original");
  const zip=buildTestZip([{name:"pkg/added.txt",content:"new"},{name:"pkg/existing.txt",content:"replacement"}]);
  const child=spawn(process.execPath,["--input-type=module","-e",`
    import fs from "node:fs";
    import {extractZipToDir} from ${JSON.stringify(new URL("../src/zip.js",import.meta.url).href)};
    const rename=fs.renameSync;
    fs.renameSync=(a,b)=>{rename(a,b); if(b===process.argv[1]+"/existing.txt")process.kill(process.pid,"SIGKILL");};
    extractZipToDir(Buffer.from(process.argv[2],"base64"),process.argv[1]);
  `,root,zip.toString("base64")],{stdio:"ignore"});
  const [code,signal]=await (await import("node:events")).once(child,"exit");
  assert.equal(code,null);
  assert.equal(signal,"SIGKILL");
  assert.equal(fs.readFileSync(path.join(root,"existing.txt"),"utf8"),"replacement");
  assert.throws(()=>extractZipToDir(zip,root,{overwrite:false}),/already contains/);
  assert.equal(fs.readFileSync(path.join(root,"existing.txt"),"utf8"),"original");
  assert.deepEqual(fs.readdirSync(root),["existing.txt"]);
  assert.deepEqual(fs.readdirSync(parent),["target"]);
});

test("ZIP downloads cancel immediately on declared or streamed overflow in both runtimes", async () => {
  const {createWorkerHandler}=await import("../worker/src/worker.js");
  const {readZipResponse,MAX_ZIP_BYTES}=await import("../src/zip-download.js");
  assert.deepEqual([...await readZipResponse(new Response(new Uint8Array([1,2,3])),3)],[1,2,3]);
  for (const runtime of ["stdio","worker"]) for (const declared of [true,false]) {
    let reads=0,cancelled=false;
    const chunk=new Uint8Array(1024*1024);
    const fetchImpl=async url=>{
      switch(new URL(url).pathname) {
        case "/sample.zip": return new Response(new ReadableStream({
          pull(controller){reads++; if(reads>66)throw Error("consumer failed to stop"); controller.enqueue(chunk);},
          cancel(){cancelled=true;},
        },{highWaterMark:0}),{headers:declared?{"Content-Length":String(MAX_ZIP_BYTES+1)}:{}});
        case "/api/catalog":return Response.json({items:[{slug:"sample",tier:"free"}]});
        case "/api/works/sample":return Response.json({slug:"sample",tier:"free",code_files:[],download_url:"/sample.zip"});
        default:throw Error("Unexpected URL");
      }
    };
    if(runtime==="stdio"){
      const c=new Motion3DClient({baseUrl:"https://motion3d.dev",apiKey:"",fetchImpl});
      await assert.rejects(c.downloadBuffer("/sample.zip"),/ZIP download size limit/);
    } else {
      const res=await createWorkerHandler({fetchImpl}).fetch(new Request("https://mcp.motion3d.dev/mcp",{method:"POST",
        body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"read_asset_file",arguments:{type:"work",slug:"sample",path:"scene.js"}}})
      }));
      const {result} = await res.json();
      assert.ok(result.isError);
      assert.match(result.content[0].text,/ZIP download size limit/);
    }
    assert.equal(reads,declared?0:65);
    assert.equal(cancelled,true);
  }
});
