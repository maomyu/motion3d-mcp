import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { OPEN_LIVE_PREVIEW_LIST, FREE_MIT_WORK_SLUGS, OPEN_PRO_PREVIEW_SLUGS, getOpenPreviewInfo } from "../src/open-previews.js";
import { validateAssetRelativePath, listAssetFiles, readAssetFile } from "../src/source-inspector.js";
import { composeMotion3DPlan, COMPOSER_FRAMEWORKS } from "../src/composer.js";
import { analyzeSourceFiles, buildVerifyChecklist } from "../src/verify-rules.js";
import { mergeCodexToml, mergeJsonMcpConfig, SUPPORTED_AGENTS } from "../src/cli-config.js";
import { Motion3DClient, maskToken, resolveConfiguredApiKey } from "../src/client.js";
import { createWorkerHandler, TOOL_DEFINITIONS } from "../worker/src/worker.js";

const PRO_SECRET_MARKER = "PRO_COMMERCIAL_SOURCE_SHOULD_NEVER_LEAK_99812";
const PRO_SKILL_SECRET_MARKER = "PRO_VIDEO_SKILL_SECRET_SCRIPT_77291";
const VALID_PRO_TOKEN = "m3d_pro_valid_secret_token_99887766";
const VALID_FREE_TOKEN = "m3d_free_tier_token_11223344";
const FORGED_TOKEN = "m3d_forged_invalid_token_00000000";

function makeStoredZipBuffer(entries) {
  // Minimal valid pure-JS STORE (method 0) ZIP builder for deterministic unit tests
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const { name, content } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const dataBuf = Buffer.from(content, "utf8");
    const crc = crc32(dataBuf);
    const local = Buffer.alloc(30 + nameBuf.length + dataBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    dataBuf.copy(local, 30 + nameBuf.length);
    localParts.push(local);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);
    offset += local.length;
  }
  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function makeFixtureApiServer() {
  const catalog = {
    schema_version: 2,
    authenticated: false,
    plan: "guest",
    items: [
      {
        slug: "stratum-echo",
        title_en: "Stratum Echo",
        title_zh: "地层回声",
        tier: "free",
        pillar: "sections",
        category: "hero-section",
        industry: "ai-tech",
        renderer: "webgl2",
        tech_stack: ["Three.js", "WebGL2", "GLSL"],
        palette: ["#06070b", "#f5f89b", "#9d7bff"],
      },
      {
        slug: "chronos-atelier-film",
        title_en: "VALMONT Calibre V-09",
        title_zh: "时计工坊",
        tier: "featured",
        pillar: "websites",
        category: "scroll-film",
        industry: "luxury-fashion",
        renderer: "webgl2",
        tech_stack: ["Three.js", "WebGL2"],
        pricing: { usd: 7.2, cny: 49.9 },
      },
      {
        slug: "locked-pro-vault",
        title_en: "Locked Pro Vault",
        title_zh: "付费加密展厅",
        tier: "standard",
        pillar: "websites",
        category: "full-website",
        industry: "saas-fintech",
        renderer: "webgl2",
        tech_stack: ["Three.js"],
        pricing: { usd: 7.2, cny: 49.9 },
      },
    ],
    skills: [
      {
        slug: "code-diff-devtool-launch",
        name_en: "Code Diff Devtool Launch",
        access_level: "free",
        tier: "free",
        category: "launch-film",
        aspect_ratio: "16:9",
      },
      {
        slug: "pro-cinema-hardware-film",
        name_en: "Pro Cinema Hardware Film",
        access_level: "pro",
        tier: "pro",
        category: "launch-film",
        aspect_ratio: "16:9",
      },
    ],
    agent_skills: [],
  };

  const agentSkillsPublic = {
    schema_version: 2,
    count: 1,
    items: [
      {
        slug: "ai-glb-to-webgpu",
        name: "AI GLB to WebGPU",
        title_en: "AI GLB to WebGPU",
        download_path: "/_pkg/free/skill-ai-glb-to-webgpu.zip",
      },
    ],
  };

  const craftSkillZip = makeStoredZipBuffer([
    { name: "ai-glb-to-webgpu/SKILL.md", content: "# AI GLB to WebGPU\nCompress GLB under 1MB." },
    { name: "ai-glb-to-webgpu/references/optimize-ai-glb.sh", content: "#!/usr/bin/env bash\necho ok\n" },
  ]);

  const fullTruncatedSkillZip = makeStoredZipBuffer([
    { name: "code-diff-devtool-launch/SKILL.md", content: "# Code Diff\nFree MIT skill" },
    {
      name: "code-diff-devtool-launch/references/starter-template.html",
      content: "<!doctype html>\n<!-- COMPLETE_UNTRUNCATED_ZIP_BODY_OK -->\n<script>window.__KINO_RENDER__={duration:10,seek(t){}};</script>",
    },
    { name: "code-diff-devtool-launch/references/design-tokens.json", content: '{"brand":"Acme","accent":"#f5f89b"}' },
  ]);

  const freeWorkFiles = [
    { path: "index.html", lang: "html", lines: 3, size_kb: 0.2, content: "<!doctype html>\n<h1>Stratum Echo</h1>\n<canvas id=\"c\"></canvas>" },
    { path: "js/main.js", lang: "javascript", lines: 6, size_kb: 0.4, content: Array.from({ length: 420 }, (_, i) => `// line ${i + 1}\nconst v${i + 1} = ${i + 1};`).join("\n") },
    { path: "shaders/echo.frag.glsl", lang: "glsl", lines: 4, size_kb: 0.1, content: "precision highp float;\nuniform vec3 uAccent;\nvoid main() { gl_FragColor = vec4(uAccent, 1.0); }" },
  ];

  const proWorkFiles = [
    { path: "index.html", lang: "html", lines: 5, size_kb: 0.3, content: `<h1>${PRO_SECRET_MARKER}</h1>` },
    { path: "main.js", lang: "javascript", lines: 10, size_kb: 1.0, content: `// ${PRO_SECRET_MARKER}\nexport function initPro() {}` },
  ];

  const proSkillFiles = [
    { path: "SKILL.md", lang: "markdown", lines: 5, size_kb: 0.4, content: `# Pro Skill\n${PRO_SKILL_SECRET_MARKER}` },
    { path: "references/starter-template.html", lang: "html", lines: 5, size_kb: 0.5, content: `<div>${PRO_SKILL_SECRET_MARKER}</div>` },
  ];

  const tslBlock = {
    name: "tsl-liquid-glass-card",
    title: "TSL Liquid Glass Card",
    description: "0-Compute WebGPU + TSL refractive glass card",
    meta: { renderer: "webgpu-tsl", license: "MIT", tier: "free", techStack: ["Three.js", "WebGPU", "TSL"] },
    dependencies: ["three"],
    files: [
      {
        path: "motion3d/tsl-liquid-glass-card.tsx",
        type: "registry:component",
        content: "'use client';\nimport * as THREE from 'three';\nexport function TslLiquidGlassCard() { return <canvas />; }\n",
      },
    ],
  };

  const authCheck = (req) => {
    const auth = req.headers.authorization || "";
    if (!auth) return { ok: true, user: null };
    if (auth === `Bearer ${VALID_PRO_TOKEN}`) return { ok: true, user: { email: "pro@motion3d.dev", plan: "pro" } };
    if (auth === `Bearer ${VALID_FREE_TOKEN}`) return { ok: true, user: { email: "free@motion3d.dev", plan: "free" } };
    return { ok: false };
  };

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://127.0.0.1");
    const auth = authCheck(req);
    if (!auth.ok) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, code: "INVALID_API_KEY", error_en: "API token invalid or revoked." }));
      return;
    }

    if (u.pathname.startsWith("/api/v2/assets/")) {
      const [, , , , type, slug]=u.pathname.split("/");
      const live=slug==="chronos-atelier-film"?"https://motion3d.dev/preview/"+slug+"/":null;
      res.end(JSON.stringify({type,slug,tier:"featured",title:{en:slug,zh:slug},version:"1.0.0",
        modules:[],slots:[],palette:[],live_preview_url:live,clean_preview_url:live?live+"?clean=1":null}));
      return;
    }
    if (u.pathname === "/api/v2/me/entitlements") {
      const type=u.searchParams.get("type"), slug=u.searchParams.get("slug"),pro=auth.user?.plan==="pro";
      res.end(JSON.stringify({policy_version:3,asset:{type,slug,policy_version:3,may_read_now:pro,may_claim_now:false,
        entitlement_basis:pro?"membership":"none",reason:pro?"MEMBER_CLAIMED":type==="work"?"UPGRADE_OR_BUY":"MEMBERSHIP_REQUIRED"}}));
      return;
    }
    if (u.pathname === "/api/auth/me") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ user: auth.user }));
      return;
    }
    if (u.pathname === "/api/catalog") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ...catalog, authenticated: Boolean(auth.user), plan: auth.user?.plan || "guest" }));
      return;
    }
    if (u.pathname === "/agent-skills-public.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(agentSkillsPublic));
      return;
    }
    if (u.pathname === "/_pkg/free/skill-ai-glb-to-webgpu.zip") {
      res.writeHead(200, { "Content-Type": "application/zip" });
      res.end(craftSkillZip);
      return;
    }
    if (u.pathname === "/_pkg/free/code-diff-devtool-launch.zip") {
      res.writeHead(200, { "Content-Type": "application/zip" });
      res.end(fullTruncatedSkillZip);
      return;
    }
    if (u.pathname === "/r/registry.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ name: "motion3d", items: [tslBlock] }));
      return;
    }
    if (u.pathname === "/r/tsl-liquid-glass-card.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(tslBlock));
      return;
    }
    if (u.pathname === "/api/works/stratum-echo") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ...catalog.items[0], prompt_unlocked: true, code_files: freeWorkFiles }));
      return;
    }
    if (u.pathname === "/api/works/chronos-atelier-film" || u.pathname === "/api/works/locked-pro-vault") {
      const item = catalog.items.find((x) => u.pathname.endsWith(x.slug));
      const isPro = auth.user?.plan === "pro";
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ...item,
          prompt_unlocked: isPro,
          // Simulate upstream returning a teaser even for guests — MCP must NEVER leak it
          english_production_prompt: isPro ? "FULL PROMPT" : `TEASER_${PRO_SECRET_MARKER}`,
          code_files: proWorkFiles.map((f) => ({ ...f, content: isPro ? f.content : null })),
          entitlement: {
            type:"work",slug:item.slug,policy_version:3,may_read_now:isPro,may_claim_now:false,entitlement_basis:isPro?"membership":"none",
            already_unlocked: isPro,
            can_unlock: isPro,
            reason: isPro ? "MEMBER_CLAIMED" : "UPGRADE_OR_BUY",
            message_en: isPro ? "Unlocked" : "Upgrade to Pro or buy single work.",
          },
          user: auth.user,
        })
      );
      return;
    }
    if (u.pathname === "/api/skills/pro-cinema-hardware-film") {
      const isPro = auth.user?.plan === "pro";
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ...catalog.skills[1],
          skill_unlocked: isPro,
          skill_md: isPro ? proSkillFiles[0].content : `TEASER_${PRO_SKILL_SECRET_MARKER}`,
          code_files: proSkillFiles.map((f) => ({ ...f, content: isPro ? f.content : null })),
          entitlement: {
            already_unlocked: isPro,
            can_unlock: isPro,
            reason: isPro ? "PRO_ACTIVE" : "MEMBERSHIP_REQUIRED",
            message_en: isPro ? "Unlocked" : "Pro membership required.",
          },
          user: auth.user,
        })
      );
      return;
    }
    if (u.pathname === "/api/skills/code-diff-devtool-launch") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ...catalog.skills[0],
          skill_unlocked: true,
          download_url: "/_pkg/free/code-diff-devtool-launch.zip",
          code_files: [
            { path: "SKILL.md", lang: "markdown", lines: 2, size_kb: 0.1, content: "# Code Diff\nFree MIT skill" },
            {
              path: "references/starter-template.html",
              lang: "html",
              lines: 2,
              size_kb: 42.0,
              content: "<!doctype html>\n/* ... truncated in inline viewer; download full Skill ZIP for complete file ... */",
            },
            { path: "references/design-tokens.json", lang: "json", lines: 3, size_kb: 0.1, content: '{"brand":"Acme","accent":"#f5f89b"}' },
          ],
        })
      );
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
  });

  return server;
}

/* ==================== 1. All 119+ Open Watermark-Free Previews SSOT ==================== */

test("all 119+ public 3D works (12 Free MIT + 107 Pro + future works) expose real ?clean=1 URLs while commercial source stays protected", () => {
  assert.equal(FREE_MIT_WORK_SLUGS.length, 12);
  assert.equal(OPEN_PRO_PREVIEW_SLUGS.length, 108);
  assert.equal(OPEN_LIVE_PREVIEW_LIST.length, 120);

  const openPro = getOpenPreviewInfo("chronos-atelier-film", "https://motion3d.dev");
  assert.equal(openPro.has_open_live_preview, true);
  assert.equal(openPro.watermark_free, true);
  assert.equal(openPro.commercial_source_protected, true);
  assert.equal(openPro.clean_preview_url, "https://motion3d.dev/preview/chronos-atelier-film/?clean=1");

  // Previously locked Pro works (beyond old 32-slug allowlist) now expose open live previews
  for (const slug of ["vesper-bistro-lane", "terravault-isle", "headland-breakers", "vorn-helmet", "sorrel", "future-3d-work-120"]) {
    const info = getOpenPreviewInfo(slug, "https://motion3d.dev");
    assert.equal(info.has_open_live_preview, true, `Expected ${slug} to have open live preview`);
    assert.equal(info.watermark_free, true);
    assert.equal(info.preview_access, "pro-open-preview");
    assert.equal(info.commercial_source_protected, true);
    assert.equal(info.clean_preview_url, `https://motion3d.dev/preview/${slug}/?clean=1`);
  }

  const openFree = getOpenPreviewInfo("stratum-echo", "https://motion3d.dev");
  assert.equal(openFree.has_open_live_preview, true);
  assert.equal(openFree.preview_access, "free-mit");
  assert.equal(openFree.commercial_source_protected, false);
  assert.equal(openFree.clean_preview_url, "https://motion3d.dev/preview/stratum-echo/?clean=1");

  // Explicitly disabled preview or invalid slug falls back cleanly without ever interpolating malformed slugs
  const disabled = getOpenPreviewInfo("private-draft-work", "https://motion3d.dev", (u) => u, "browse", { previewAvailable: false });
  assert.equal(disabled.has_open_live_preview, false);
  assert.equal(disabled.clean_preview_url, null);
  assert.equal(disabled.live_preview_url, "https://motion3d.dev/works/private-draft-work/");

  const malformedSlugs = ["../secret", "../etc/passwd", "foo?bar", "foo#bar", "foo/bar", "@evil.com", "a\\b", ""];
  for (const bad of malformedSlugs) {
    const info = getOpenPreviewInfo(bad, "https://motion3d.dev");
    assert.equal(info.has_open_live_preview, false, `Malformed slug must not open preview: ${bad}`);
    assert.equal(info.clean_preview_url, null);
    assert.equal(info.live_preview_url, "https://motion3d.dev/works/");
    if (bad) {
      assert.equal(info.live_preview_url.includes(bad), false, `Malformed slug leaked into URL: ${info.live_preview_url}`);
    }
  }
});

test("resolveConfiguredApiKey and Motion3DClient ignore unexpanded MCPB ${user_config.*} placeholders and stay anonymous (no 401)", async () => {
  const prevEnv = process.env.MOTION3D_API_KEY;
  const srv = makeFixtureApiServer();
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;
  try {
    process.env.MOTION3D_API_KEY = "${user_config.motion3d_api_key}";
    const resolved = resolveConfiguredApiKey(undefined, null);
    assert.equal(resolved.apiKey, "");
    assert.equal(resolved.source, "none");

    const explicitRes = resolveConfiguredApiKey("${user_config.motion3d_api_key}", null);
    assert.equal(explicitRes.apiKey, "");
    assert.equal(explicitRes.source, "none");

    const client = new Motion3DClient({ baseUrl });
    assert.equal(client.hasApiKey, false);
    assert.equal(client.buildHeaders().Authorization, undefined);
    const cat = await client.getCatalog();
    assert.equal(cat.authenticated, false);
    assert.ok(Array.isArray(cat.items) && cat.items.length >= 3);

    // Also verify preview_available: false propagates cleanly through listAssetFiles
    const fakeNoPreviewClient = {
      baseUrl,
      hasApiKey: false,
      async getCatalog() {
        return {
          items: [{ slug: "no-preview-free-work", title_en: "No Preview", tier: "free", preview_available: false }],
          skills: [],
        };
      },
      async getWorkDetail() {
        return {
          slug: "no-preview-free-work",
          title_en: "No Preview",
          tier: "free",
          preview_available: false,
          code_files: [{ path: "index.html", content: "<h1>Hi</h1>" }],
        };
      },
    };
    const listedNoPrev = await listAssetFiles({ client: fakeNoPreviewClient, slug: "no-preview-free-work", type: "work", origin: baseUrl });
    assert.equal(listedNoPrev.isError, false);
    assert.equal(listedNoPrev.payload.has_open_live_preview, undefined);
    assert.equal(listedNoPrev.payload.clean_preview_url, undefined);
  } finally {
    if (prevEnv !== undefined) process.env.MOTION3D_API_KEY = prevEnv;
    else delete process.env.MOTION3D_API_KEY;
    srv.close();
  }
});

/* ==================== 2. Path Traversal & Secret File Defense ==================== */

test("validateAssetRelativePath blocks all traversal, double-encoding, backslash, absolute, null-byte, secret, and binary vectors", () => {
  const blocked = [
    "../secret.js",
    "js/../../etc/passwd",
    "%2e%2e/secret.js",
    "%252e%252e%252fsecret.js",
    "js\\..\\main.js",
    "/etc/passwd",
    "C:\\Windows\\win.ini",
    "~/secret.txt",
    "file:///etc/passwd",
    "js/main.js\0.txt",
    ".env",
    ".env.local",
    "sub/.git/config",
    "node_modules/three/index.js",
    "models/hero.glb",
    "assets/cover.png",
    "video/demo.mp4",
    "bundle.zip",
  ];
  for (const p of blocked) {
    const res = validateAssetRelativePath(p);
    assert.equal(res.ok, false, `Expected path to be blocked: ${p}`);
  }

  const allowed = [
    "index.html",
    "js/main.js",
    "shaders/dither-tide.frag.glsl",
    "motion3d/tsl-liquid-glass-card.tsx",
    "SKILL.md",
    "references/design-tokens.json",
    "references/optimize-ai-glb.sh",
    "scripts/render_video.mjs",
    "LICENSE",
  ];
  for (const p of allowed) {
    const res = validateAssetRelativePath(p);
    assert.equal(res.ok, true, `Expected path to be allowed: ${p}`);
  }
  assert.equal(validateAssetRelativePath("%25252525252e%25252525252e/x.js").ok, false);
  assert.equal(maskToken("m3d_short"), "****");
  assert.ok(maskToken(VALID_PRO_TOKEN).startsWith("m3d_pr"));
});

/* ==================== 3. Pillar 1 Granular Inspect + 0-Byte Pro Auth Enforcement ==================== */

test("Pillar 1: free assets inspect/paginate cleanly, while Pro works & Pro skills leak ZERO bytes without valid Pro auth", async () => {
  const srv = makeFixtureApiServer();
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;

  try {
    const anonClient = new Motion3DClient({ baseUrl, apiKey: "" });
    const forgedClient = new Motion3DClient({ baseUrl, apiKey: FORGED_TOKEN });
    const freeUserClient = new Motion3DClient({ baseUrl, apiKey: VALID_FREE_TOKEN });
    const proClient = new Motion3DClient({ baseUrl, apiKey: VALID_PRO_TOKEN });

    // Free work: list + bounded read
    const listFree = await listAssetFiles({ client: anonClient, slug: "stratum-echo", type: "work", origin: baseUrl });
    assert.equal(listFree.isError, false);
    assert.equal(listFree.payload.file_count, 3);
    assert.ok(listFree.payload.files.some((f) => f.path === "shaders/echo.frag.glsl" && f.module_tag === "shader"));
    assert.ok(listFree.payload.editable_slots.length >= 2);
    assert.equal(listFree.payload.clean_preview_url, `${baseUrl}/preview/stratum-echo/?clean=1`);

    const readFree = await readAssetFile({
      client: anonClient,
      slug: "stratum-echo",
      type: "work",
      path: "js/main.js",
      start_line: 1,
      end_line: 999,
      origin: baseUrl,
    });
    assert.equal(readFree.isError, false);
    assert.equal(readFree.payload.returned_lines, 300); // hard line cap enforced
    assert.equal(readFree.payload.truncated, true);
    assert.equal(readFree.payload.next_start_line, 301);

    // Free Shadcn/TSL block
    const blockRead = await readAssetFile({
      client: anonClient,
      slug: "tsl-liquid-glass-card",
      type: "block",
      path: "motion3d/tsl-liquid-glass-card.tsx",
      origin: baseUrl,
    });
    assert.equal(blockRead.isError, false);
    assert.ok(blockRead.payload.content.includes("TslLiquidGlassCard"));

    // Pro Security Penetration Matrix: anonymous, forged token, and free-tier user MUST leak 0 bytes!
    for (const [label, c] of [
      ["anonymous", anonClient],
      ["forged_token", forgedClient],
      ["free_tier_user", freeUserClient],
    ]) {
      for (const [slug, type] of [
        ["chronos-atelier-film", "work"],
        ["chronos-atelier-film", "block"], // masquerade attempt!
        ["locked-pro-vault", "work"],
        ["pro-cinema-hardware-film", "skill"],
      ]) {
        const listRes = await listAssetFiles({ client: c, slug, type, origin: baseUrl });
        assert.equal(listRes.isError, label==="forged_token", `${label} listAssetFiles(${slug}, ${type}) must fail closed`);
        assert.equal(listRes.text.includes(PRO_SECRET_MARKER), false, `PRO work leaked under ${label}`);
        assert.equal(listRes.text.includes(PRO_SKILL_SECRET_MARKER), false, `PRO skill leaked under ${label}`);
        if (label!=="forged_token") assert.equal(listRes.payload.source_bytes,0);

        const readRes = await readAssetFile({
          client: c,
          slug,
          type,
          path: type === "skill" ? "SKILL.md" : "main.js",
          origin: baseUrl,
        });
        assert.equal(readRes.isError, label==="forged_token", `${label} readAssetFile(${slug}, ${type}) must fail closed`);
        assert.equal(readRes.text.includes(PRO_SECRET_MARKER), false);
        assert.equal(readRes.text.includes(PRO_SKILL_SECRET_MARKER), false);
      }
    }

    // Open-preview Pro work error includes helpful clean_preview_url, while locked Pro work does NOT
    const openProErr = await listAssetFiles({ client: anonClient, slug: "chronos-atelier-film", type: "work", origin: baseUrl });
    const openErrObj = openProErr.payload;
    assert.equal(openErrObj.entitlement.reason, "LOGIN_REQUIRED");
    assert.equal(openErrObj.asset.clean_preview_url, "https://motion3d.dev/preview/chronos-atelier-film/?clean=1");

    const lockedProErr = await listAssetFiles({ client: anonClient, slug: "locked-pro-vault", type: "work", origin: baseUrl });
    const lockedErrObj = lockedProErr.payload;
    assert.equal(lockedErrObj.asset.clean_preview_url, null);

    // Valid Pro token succeeds!
    const proRead = await readAssetFile({
      client: proClient,
      slug: "chronos-atelier-film",
      type: "work",
      path: "main.js",
      origin: baseUrl,
    });
    assert.equal(proRead.isError, false);
    assert.ok(proRead.payload.content.includes(PRO_SECRET_MARKER));
  } finally {
    srv.close();
  }
});

/* ==================== 4. Pillar 2 Cross-Framework Composer & Pure-MIT animejs@5 ==================== */

test("Pillar 2: compose_motion3d_plan supports all 4 frameworks, WebGPU fallback, dispose() & MIT animejs@5", async () => {
  const srv = makeFixtureApiServer();
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;
  try {
    const client = new Motion3DClient({ baseUrl, apiKey: "" });
    for (const fw of COMPOSER_FRAMEWORKS) {
      const res = await composeMotion3DPlan({
        client,
        slugs: ["stratum-echo", "tsl-liquid-glass-card"],
        framework: fw,
        brand_name: "NebulaGrid",
        accent_color: "#f5f89b",
        include_animejs: true,
        camera_preset: "product-360-macro",
        origin: baseUrl,
      });
      assert.equal(res.isError, false);
      const p = res.payload;
      assert.equal(p.framework, fw);
      assert.ok(p.dependencies_and_budget.install_command.includes("three@0.187.0"));
      assert.ok(p.dependencies_and_budget.install_command.includes("animejs@^5.0.1"));
      assert.ok(p.disposal_contract.helper_code.includes("renderer?.dispose?.()"));
      assert.ok(p.webgpu_fallback_contract.boot_snippet.includes("isWebGPUBackend"));
      assert.ok(p.animejs_v5_recipe.code.includes("animejs/adapters/three"));
      assert.ok(p.animejs_v5_recipe.code.includes("engine.useDefaultMainLoop = false"));
      assert.ok(p.animejs_v5_recipe.code.includes("getInstances"));
      assert.ok(p.animejs_v5_recipe.compliance_warning.includes("NEVER install"));
      if (fw === "nextjs-app-router") {
        // Next.js 15/16 App Router: app/page.tsx (RSC) -> Motion3DStageClient.tsx ('use client' + ssr:false) -> Motion3DStage.tsx
        assert.equal(p.framework_contract.files.length, 3);
        assert.ok(!p.framework_contract.files[0].code.includes("ssr: false"), "app/page.tsx Server Component must NOT use dynamic ssr:false");
        assert.ok(p.framework_contract.files[1].code.startsWith("'use client';"));
        assert.ok(p.framework_contract.files[1].code.includes("ssr: false"));
        assert.ok(p.framework_contract.files[2].code.startsWith("'use client';"));
      }
      if (fw === "vue3") {
        assert.ok(p.framework_contract.files[0].code.includes("onBeforeUnmount"));
      }
    }

    // Video-Skill-only plan emits brand.json + render-commands.sh instead of 3D stage boilerplate
    const dna={ok:true,brand_name:"Forest",tagline:"Listen to trees",highlights:["Sound"],colors:["#008899"],
      brand_dna:{palette:{canvas_bg:"#FEFEDD",ink_primary:"#202020",accent_primary:"#115599",theme_tone:"light"},
        typography:{heading_font:"Inter",body_font:"Lato"},radius_style:"pill",has_screenshot:true,_screenshot_inline:{data_base64:"secret-image"}}};
    const args={client,slugs:["stratum-echo"],origin:baseUrl,brand_dna:dna};
    const plan=(await composeMotion3DPlan(args)).payload;
    assert.equal(plan.brand_name,"Forest");
    assert.equal(plan.accent_color,"#115599");
    assert.equal(plan.editable_slots[0].safe_values.headline,"Listen to trees");
    assert.equal(plan.editable_slots[1].safe_values.typography.body_font,"Lato");
    assert.ok(JSON.stringify(plan.framework_contract).includes("#FEFEDD"));
    assert.ok(!JSON.stringify(plan).includes("secret-image"));
    const over=(await composeMotion3DPlan({...args,brand_name:"Birch",accent_color:"#888888",brand_dna:dna.brand_dna})).payload;
    assert.equal(over.brand_dna.brand_name,"Birch");
    assert.equal(over.brand_dna.palette.accent_primary,"#888888");
    assert.equal(over.brand_dna.radius_style,"pill");

    const vidPlan = await composeMotion3DPlan({
      client,
      slugs: ["code-diff-devtool-launch"],
      framework: "vanilla-html",
      brand_name: "LightYear",
      camera_preset: "nonexistent-camera-id",
      origin: baseUrl,
    });
    assert.equal(vidPlan.isError, false);
    assert.ok(vidPlan.payload.framework_contract.files.some((f) => f.path === "brand.json"));
    assert.ok(vidPlan.payload.camera_preset_warning);
  } finally {
    srv.close();
  }
});

/* ==================== 5. Pillar 4 Lightweight Static Verifier ==================== */

test("Pillar 4: static verifier catches all high-frequency 3D/SSR/WebGPU/CDN/MIT/Video bugs and passes clean code", () => {
  const buggyNext = `
import * as THREE from 'three';
import '@animatorkit/editor';
const w = window.innerWidth;
const cdn = 'https://cdn.jsdelivr.net/npm/three';
export default function BadHero() {
  const r = new THREE.WebGLRenderer();
  r.setPixelRatio(window.devicePixelRatio);
  r.compute(node);
  requestAnimationFrame(() => r.render(scene, cam));
  return <canvas />;
}`;
  const badRes = analyzeSourceFiles([{ path: "components/BadHero.tsx", content: buggyNext }], {
    framework: "nextjs-app-router",
  });
  assert.equal(badRes.ok, false);
  const rules = new Set(badRes.findings.map((f) => f.rule));
  assert.ok(rules.has("NEXT_MISSING_USE_CLIENT"));
  assert.ok(rules.has("SSR_UNSAFE_GLOBAL_ACCESS"));
  assert.ok(rules.has("MISSING_WEBGL_DISPOSE"));
  assert.ok(rules.has("MISSING_RAF_CLEANUP"));
  assert.ok(rules.has("MISSING_DPR_CLAMP"));
  assert.ok(rules.has("EXTERNAL_CDN_LEAK"));
  assert.ok(rules.has("COMPUTE_WITHOUT_WEBGPU_GUARD"));
  assert.ok(rules.has("NON_MIT_ANIMATORKIT_IMPORT"));

  const cleanNext = `'use client';
import { useEffect } from 'react';
import * as THREE from 'three';
export default function GoodHero() {
  useEffect(() => {
    const r = new THREE.WebGLRenderer();
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    let id = requestAnimationFrame(() => {});
    return () => { cancelAnimationFrame(id); r.dispose(); };
  }, []);
  return <canvas />;
}`;
  const goodRes = analyzeSourceFiles([{ path: "components/GoodHero.tsx", content: cleanNext }], {
    framework: "nextjs-app-router",
  });
  assert.equal(goodRes.ok, true);
  assert.equal(goodRes.error_count, 0);

  const checklist = buildVerifyChecklist({
    framework: "video-skill",
    code_snippet: "window.__KINO_RENDER__ = { seek(t) { return Math.random() + Date.now(); } };",
  });
  assert.equal(checklist.snippet_audit.ok, false);
  assert.ok(checklist.snippet_audit.findings.some((f) => f.rule === "VIDEO_NONDETERMINISTIC_SEEK"));
});

/* ==================== 6. Pillar 3 CLI setup / activate / status / logout / verify ==================== */

test("Pillar 3 CLI: setup preserves existing servers + creates backup, activate enforces 0600 & masks token, verify runs cleanly", async () => {
  const srv = makeFixtureApiServer();
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;
  const entryPath = fileURLToPath(new URL("../src/index.js", import.meta.url));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-cli-v22-"));

  const runCli = (args, extraEnv = {}) =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [entryPath, ...args], {
        env: { ...process.env, MOTION3D_API_KEY: "", MOTION3D_CONFIG_PATH: path.join(tmpDir, "config.json"), ...extraEnv },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d.toString("utf8")));
      child.stderr.on("data", (d) => (stderr += d.toString("utf8")));
      child.once("error", reject);
      child.once("exit", (code) => resolve({ code, stdout, stderr }));
    });

  try {
    // 1) setup --dry-run across all 6 agents
    assert.equal(SUPPORTED_AGENTS.length, 6);
    for (const agent of SUPPORTED_AGENTS) {
      const res = await runCli(["setup", agent, "--dry-run", "--json"]);
      assert.equal(res.code, 0, `setup ${agent} --dry-run failed: ${res.stderr}`);
      const parsed = JSON.parse(res.stdout);
      assert.equal(parsed.ok, true);
      assert.equal(parsed.dry_run, true);
      assert.equal(parsed.written, false);
    }

    // 2) setup safe merge + backup on existing Cursor JSON and Codex TOML
    const cursorCfg = path.join(tmpDir, "cursor-mcp.json");
    fs.writeFileSync(cursorCfg, JSON.stringify({ mcpServers: { existingServer: { command: "echo" } } }, null, 2));
    const cursorWrite = await runCli(["setup", "cursor", "--config-path", cursorCfg, "--json"]);
    assert.equal(cursorWrite.code, 0);
    const cursorRes = JSON.parse(cursorWrite.stdout);
    assert.ok(cursorRes.backup_path && fs.existsSync(cursorRes.backup_path));
    const mergedCursor = JSON.parse(fs.readFileSync(cursorCfg, "utf8"));
    assert.ok(mergedCursor.mcpServers.existingServer);
    assert.equal(mergedCursor.mcpServers.motion3d.command, "npx");

    const codexCfg = path.join(tmpDir, "codex-config.toml");
    fs.writeFileSync(codexCfg, '[mcp_servers.other]\ncommand = "foo"\n');
    const codexWrite = await runCli(["setup", "codex", "--config-path", codexCfg, "--json"]);
    assert.equal(codexWrite.code, 0);
    const mergedToml = fs.readFileSync(codexCfg, "utf8");
    assert.ok(mergedToml.includes("[mcp_servers.other]"));
    assert.ok(mergedToml.includes("[mcp_servers.motion3d]"));

    // 3) activate validates live token, sets 0600, and NEVER prints raw token anywhere!
    const actBad = await runCli(["activate", FORGED_TOKEN, "--base-url", baseUrl, "--json"]);
    assert.equal(actBad.code, 1);
    assert.equal(actBad.stdout.includes(FORGED_TOKEN), false);
    assert.equal(actBad.stderr.includes(FORGED_TOKEN), false);

    const actOk = await runCli(["activate", VALID_PRO_TOKEN, "--base-url", baseUrl, "--json"]);
    assert.equal(actOk.code, 0);
    assert.equal(actOk.stdout.includes(VALID_PRO_TOKEN), false, "Plaintext token MUST NEVER be printed");
    assert.equal(actOk.stderr.includes(VALID_PRO_TOKEN), false);
    const actJson = JSON.parse(actOk.stdout);
    assert.equal(actJson.file_mode, "0600");
    assert.equal(actJson.token_masked, maskToken(VALID_PRO_TOKEN));

    // Verify chmod 0600 on disk
    const cfgMode = (fs.statSync(path.join(tmpDir, "config.json")).mode & 0o777).toString(8).padStart(4, "0");
    assert.equal(cfgMode, "0600");

    // 4) status shows masked token only, and env overrides config
    const stCfg = await runCli(["status", "--offline", "--json"]);
    assert.equal(stCfg.code, 0);
    assert.equal(stCfg.stdout.includes(VALID_PRO_TOKEN), false);
    const stCfgJson = JSON.parse(stCfg.stdout);
    assert.equal(stCfgJson.authenticated, true);
    assert.ok(stCfgJson.auth_source.startsWith("config:"));

    const stEnv = await runCli(["status", "--offline", "--json"], { MOTION3D_API_KEY: "m3d_env_override_token_5566" });
    assert.equal(stEnv.stdout.includes("m3d_env_override_token_5566"), false);
    assert.equal(JSON.parse(stEnv.stdout).auth_source, "env:MOTION3D_API_KEY");

    // 5) logout clears saved credentials
    const outRes = await runCli(["logout", "--json"]);
    assert.equal(outRes.code, 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(tmpDir, "config.json"))).apiKey, undefined);

    // 6) verify CLI static check
    const projDir = path.join(tmpDir, "sample-next");
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(
      path.join(projDir, "Hero.tsx"),
      `'use client';\nimport { useEffect } from 'react';\nimport * as THREE from 'three';\nexport default function Hero(){ useEffect(()=>{ const r = new THREE.WebGLRenderer(); r.setPixelRatio(Math.min(window.devicePixelRatio||1,2)); return ()=>r.dispose(); },[]); return <canvas/>; }\n`
    );
    const verifyRes = await runCli(["verify", projDir, "--framework", "nextjs-app-router", "--json"]);
    assert.equal(verifyRes.code, 0);
    assert.equal(JSON.parse(verifyRes.stdout).ok, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    srv.close();
  }
});

/* ==================== 7. Worker Schema Flatness & Dual-Runtime Parity ==================== */

test("Worker tools use strictly flat JSON schemas (zero oneOf/anyOf/$ref) and enforce Pro zero-leak", async () => {
  for (const tool of TOOL_DEFINITIONS) {
    const raw = JSON.stringify(tool.inputSchema);
    assert.equal(raw.includes('"$ref"'), false, `Tool ${tool.name} must not use $ref`);
    assert.equal(raw.includes('"oneOf"'), false, `Tool ${tool.name} must not use oneOf`);
    assert.equal(raw.includes('"anyOf"'), false, `Tool ${tool.name} must not use anyOf`);
  }

  const srv = makeFixtureApiServer();
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;
  try {
    const worker = createWorkerHandler({ upstreamOrigin: baseUrl });
    const call = async (name, args, authHeader) => {
      const headers = { "Content-Type": "application/json" };
      if (authHeader) headers.Authorization = authHeader;
      const t0 = performance.now();
      const res = await worker.fetch(
        new Request("https://mcp.motion3d.dev/mcp", {
          method: "POST",
          headers,
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
        })
      );
      const elapsedMs = performance.now() - t0;
      assert.ok(elapsedMs < 5000, `Tool ${name} exceeded 5s latency cap (${elapsedMs.toFixed(1)}ms)`);
      return res.json();
    };

    // Anonymous Pro work read -> 0 leak
    const blocked = await call("read_asset_file", { slug: "chronos-atelier-film", path: "main.js", type: "work" });
    assert.equal(blocked.result.isError, false);
    assert.equal(blocked.result.structuredContent.source_bytes,0);
    assert.equal(blocked.result.content[0].text.includes(PRO_SECRET_MARKER), false);

    // Authenticated HTTP reads use the v3 service assertion, exercised in worker/test/auth.test.js.
    const invalid=await call("read_asset_file",{slug:"chronos-atelier-film",path:"main.js"}, "Bearer invalid");
    assert.equal(invalid.error,"invalid_token");

    // Free compose + verify over Worker
    const plan = await call("compose_motion3d_plan", {
      slugs: ["stratum-echo", "tsl-liquid-glass-card"],
      framework: "vue3",
      include_animejs: true,
    });
    assert.ok(!plan.result.isError);
    assert.equal(plan.result.structuredContent.framework, "vue3");

    const ver = await call("get_verify_checklist", {
      framework: "nextjs-app-router",
      code_snippet: "import * as THREE from 'three'; export default function X(){ new THREE.WebGLRenderer(); return <canvas/>; }",
    });
    assert.equal(ver.result.structuredContent.snippet_audit.ok, false);

    // V2: MIT Craft Skill resolves via /agent-skills-public.json over Worker & allows .sh script read
    const craftList = await call("list_asset_files", { slug: "ai-glb-to-webgpu", type: "skill" });
    assert.ok(!craftList.result.isError);
    assert.ok(craftList.result.structuredContent.files.some((f) => f.path === "references/optimize-ai-glb.sh"));

    const craftSh = await call("read_asset_file", {
      slug: "ai-glb-to-webgpu",
      type: "skill",
      path: "references/optimize-ai-glb.sh",
    });
    assert.ok(!craftSh.result.isError);
    assert.ok(craftSh.result.structuredContent.content.includes("echo ok"));

    // V2: Upstream 42KB inline-viewer truncation falls through cleanly to complete ZIP body
    const fullHtml = await call("read_asset_file", {
      slug: "code-diff-devtool-launch",
      type: "skill",
      path: "references/starter-template.html",
    });
    assert.ok(!fullHtml.result.isError);
    assert.ok(fullHtml.result.structuredContent.content.includes("COMPLETE_UNTRUNCATED_ZIP_BODY_OK"));

    // V3: Worker get_motion3d_install_package rejects traversal slug immediately
    const badPkg = await call("get_motion3d_install_package", { slug: "../../etc/passwd", type: "work" });
    assert.equal(badPkg.result.isError, true);
    assert.ok(badPkg.result.content[0].text.includes("Invalid asset slug"));

    // V3: TS scaffolds cast navigator.gpu cleanly (no TS2339), Vanilla HTML mountMotion3DStage is synchronous, craft-skill-only includes three@0.187.0
    for (const fw of ["nextjs-app-router", "vite-react", "vue3"]) {
      const tsPlan = await call("compose_motion3d_plan", {
        slugs: ["tsl-liquid-glass-card"],
        framework: fw,
      });
      const filesJoined = tsPlan.result.structuredContent.framework_contract.files.map((f) => f.code).join("\n");
      assert.ok(filesJoined.includes("(navigator as { gpu?: unknown }).gpu"), `${fw} must cast navigator.gpu for strict TypeScript`);
      assert.equal(filesJoined.includes("Boolean(navigator.gpu)"), false, `${fw} must not emit uncast Boolean(navigator.gpu)`);
    }
    const vanPlan = await call("compose_motion3d_plan", {
      slugs: ["tsl-liquid-glass-card"],
      framework: "vanilla-html",
    });
    const vanCode = vanPlan.result.structuredContent.framework_contract.files[0].code;
    assert.ok(vanCode.includes("export function mountMotion3DStage("), "Vanilla mountMotion3DStage should return { destroy } synchronously");
    assert.equal(vanCode.includes("export async function mountMotion3DStage"), false);

    const craftPlan = await call("compose_motion3d_plan", {
      slugs: ["ai-glb-to-webgpu"],
      framework: "nextjs-app-router",
    });
    assert.ok(craftPlan.result.structuredContent.dependencies_and_budget.install_command.includes("three@0.187.0"));
  } finally {
    srv.close();
  }
});

/* ==================== 9. V3 ReDoS & Vue Nested Reactive Regression ==================== */

test("V3 Regressions: verify-rules has zero ReDoS on large multiline-comment TSL files (<50ms) and catches nested Vue reactive({ scene: new THREE.Scene() })", () => {
  const bigComment = `/*\n${" * ".repeat(1500)}\n*/\n`;
  const bigTslFile = `'use client';\n${bigComment}import { useEffect } from 'react';\nexport function HugeTsl() {\n  useEffect(() => {\n    let renderer: any = null;\n    renderer = new THREE.WebGPURenderer({ forceWebGL: !((navigator as any).gpu) });\n    return () => renderer?.dispose?.();\n  }, []);\n  return <canvas />;\n}\n`;
  const t0 = performance.now();
  const res = analyzeSourceFiles([{ path: "src/TslHuge.tsx", content: bigTslFile }], { framework: "vite-react" });
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 50, `Expected linear <50ms scan, took ${elapsed.toFixed(1)}ms`);
  assert.equal(res.ok, true);

  // V4 64KB pathological ReDoS stress: spaces after `=` + thousands of unclosed `/*` / `<!--`
  const pad64k = `const a = ${" ".repeat(60000)}new THREE.WebGLRenderer();`;
  const t1 = performance.now();
  analyzeSourceFiles([{ path: "src/Pad64k.tsx", content: pad64k }], { framework: "nextjs-app-router" });
  const e1 = performance.now() - t1;
  assert.ok(e1 < 20, `topWindowRe exceeded 20ms on 64KB space padding (${e1.toFixed(2)}ms)`);

  const unclosed64k = `${"/* ".repeat(12000)}${"<!-- ".repeat(4000)}export default function X(){}`;
  const t2 = performance.now();
  analyzeSourceFiles([{ path: "src/Unclosed64k.tsx", content: unclosed64k }], { framework: "nextjs-app-router" });
  const e2 = performance.now() - t2;
  assert.ok(e2 < 20, `stripCommentsShallow exceeded 20ms on 64KB unclosed comments (${e2.toFixed(2)}ms)`);

  const nestedVue = analyzeSourceFiles(
    [
      {
        path: "Stage.vue",
        content: `<script setup lang="ts">\nimport { reactive } from 'vue';\nimport * as THREE from 'three';\nconst state = reactive({ scene: new THREE.Scene() });\n</script>`,
      },
    ],
    { framework: "vue3" }
  );
  assert.ok(nestedVue.findings.some((f) => f.rule === "VUE_REACTIVE_THREE_OBJECT"));
});

/* ==================== 8. V2 Regression Suite (Rules, Async Verify, CLI Edge Cases) ==================== */

test("V2 Regressions: comment-safe rules, Next RSC ssr:false, Vue Proxy, Fn().compute(), lone geometry.dispose, cline --project servers, Codex inline comment", () => {
  // 1) Comments referencing CDN or @animatorkit/editor must NOT false-positive
  const commentOnly = `'use client';
// Never use https://fonts.googleapis.com or @animatorkit/editor
import { useEffect } from 'react';
import * as THREE from 'three';
export default function Clean() {
  useEffect(() => {
    const renderer = new THREE.WebGLRenderer();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    return () => { disposeMotion3DResources(null, renderer); };
  }, []);
  return <canvas />;
}`;
  const cleanRes = analyzeSourceFiles([{ path: "components/Clean.tsx", content: commentOnly }], {
    framework: "nextjs-app-router",
  });
  assert.equal(cleanRes.ok, true, `Unexpected findings: ${JSON.stringify(cleanRes.findings)}`);

  // 2) Pure non-DOM helper lib/color.ts must NOT trigger NEXT_MISSING_USE_CLIENT
  const helperRes = analyzeSourceFiles(
    [{ path: "lib/color.ts", content: "import * as THREE from 'three';\nexport const toHex = (c: string) => new THREE.Color(c).getHexString();" }],
    { framework: "nextjs-app-router" }
  );
  assert.equal(helperRes.ok, true);

  // 3) Next.js Server Component using dynamic(..., { ssr: false }) MUST error
  const rscBad = analyzeSourceFiles(
    [{ path: "app/page.tsx", content: "import dynamic from 'next/dynamic';\nconst Stage = dynamic(() => import('./Stage'), { ssr: false });\nexport default function Page(){ return <Stage />; }" }],
    { framework: "nextjs-app-router" }
  );
  assert.ok(rscBad.findings.some((f) => f.rule === "NEXT_DYNAMIC_SSR_FALSE_IN_RSC"));

  // 4) Vue 3 ref(new THREE.Scene()) + Fn()().compute() + lone geometry.dispose() + bare window.addEventListener
  const vueBad = analyzeSourceFiles(
    [
      {
        path: "Stage.vue",
        content: `<script setup>
import { ref } from 'vue';
import * as THREE from 'three';
window.addEventListener('resize', () => {});
const scene = ref(new THREE.Scene());
const r = new THREE.WebGLRenderer();
const pass = Fn(() => {})().compute(64);
geometry.dispose();
</script>`,
      },
    ],
    { framework: "vue3" }
  );
  const vRules = new Set(vueBad.findings.map((f) => f.rule));
  assert.ok(vRules.has("VUE_REACTIVE_THREE_OBJECT"));
  assert.ok(vRules.has("COMPUTE_WITHOUT_WEBGPU_GUARD"));
  assert.ok(vRules.has("MISSING_WEBGL_DISPOSE"));

  // 5) Standalone video-skill HTML skips MISSING_WEBGL_DISPOSE
  const vidHtmlRes = analyzeSourceFiles(
    [
      {
        path: "references/starter-template.html",
        content: `<!doctype html><script type="module">const r = new THREE.WebGLRenderer(); window.__KINO_RENDER__ = { seek(t) { r.render(s, c); } };</script>`,
      },
    ],
    { framework: "video-skill" }
  );
  assert.equal(vidHtmlRes.error_count, 0);

  // 6) cline --project writes "servers" with type: "stdio"
  const vsJson = JSON.parse(mergeJsonMcpConfig("", { remote: false, rootKey: "servers", includeStdioType: true }));
  assert.ok(vsJson.servers?.motion3d);
  assert.equal(vsJson.servers.motion3d.type, "stdio");
  assert.equal(vsJson.mcpServers, undefined);

  // 7) Codex TOML header with inline # comment is cleanly replaced without duplication
  const tomlMerged = mergeCodexToml('[mcp_servers.motion3d] # old comment\ncommand = "old"\n\n[mcp_servers.other]\ncommand = "keep"\n');
  assert.equal((tomlMerged.match(/\[mcp_servers\.motion3d\]/g) || []).length, 1);
  assert.ok(tomlMerged.includes("[mcp_servers.other]"));
});

test("V2 CLI Regressions: subcommand --help exits 0, status env override isolates stored plan, async --video-skill & unreachable --url fail closed", async () => {
  const entryPath = fileURLToPath(new URL("../src/index.js", import.meta.url));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-cli-v22-reg-"));

  const runCli = (args, extraEnv = {}) =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [entryPath, ...args], {
        env: { ...process.env, MOTION3D_API_KEY: "", MOTION3D_CONFIG_PATH: path.join(tmpDir, "config.json"), ...extraEnv },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d.toString("utf8")));
      child.stderr.on("data", (d) => (stderr += d.toString("utf8")));
      child.once("error", reject);
      child.once("exit", (code) => resolve({ code, stdout, stderr }));
    });

  try {
    // 1) All subcommands support --help -> exit 0
    for (const sub of ["setup", "activate", "status", "logout", "verify"]) {
      const h = await runCli([sub, "--help"]);
      assert.equal(h.code, 0, `${sub} --help must exit 0`);
    }

    // 2) setup --remote mentions Authorization: Bearer, not activate
    const rem = await runCli(["setup", "cursor", "--remote", "--dry-run", "--json"]);
    assert.equal(rem.code, 0);
    assert.ok(JSON.parse(rem.stdout).pro_note.includes("Authorization: Bearer"));

    // 3) status env override does NOT bleed stored plan/account
    fs.writeFileSync(
      path.join(tmpDir, "config.json"),
      JSON.stringify({ apiKey: VALID_PRO_TOKEN, plan: "pro", emailMasked: "pr***@motion3d.dev" }),
      { mode: 0o600 }
    );
    const stEnv = await runCli(["status", "--offline", "--json"], { MOTION3D_API_KEY: "m3d_other_env_key_12345678" });
    const stObj = JSON.parse(stEnv.stdout);
    assert.equal(stObj.auth_source, "env:MOTION3D_API_KEY");
    assert.equal(stObj.plan, "env-configured");
    assert.equal(stObj.account, null);

    // 4) Async --video-skill real determinism check (ZERO event-loop deadlock!) + fail-closed on unreachable URL
    const skillDir = path.join(tmpDir, "det-skill");
    fs.mkdirSync(path.join(skillDir, "references"), { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, "references", "starter-template.html"),
      `<!doctype html><html><body style="margin:0;background:#06070b"><canvas id="c" width="640" height="360"></canvas><script>
const ctx = document.getElementById('c').getContext('2d');
window.__KINO_RENDER__ = {
  duration: 4,
  seek(t) {
    ctx.fillStyle = '#06070b'; ctx.fillRect(0,0,640,360);
    ctx.fillStyle = '#f5f89b'; ctx.fillRect(40 + Math.round(t * 80), 80, 140, 140);
  }
};
window.__KINO_RENDER__.seek(0);
</script></body></html>`
    );
    const t0 = performance.now();
    const vidOk = await runCli(["verify", skillDir, "--video-skill", "references/starter-template.html", "--json"]);
    const elapsed = performance.now() - t0;
    assert.ok(vidOk.stdout, "Verifier returned no report: "+vidOk.stderr);
    const vidJson = JSON.parse(vidOk.stdout);
    if (vidJson.runtime_smoke?.available) {
      assert.equal(vidOk.code, 0, `Deterministic video skill should pass: ${vidOk.stdout}`);
      assert.equal(vidJson.runtime_smoke.deterministic, true);
      assert.equal(vidJson.runtime_smoke.max_diff, 0);
      assert.ok(elapsed < 15000, `Video skill verify deadlocked (${elapsed}ms)`);

      // Unreachable URL MUST fail closed (exit 1)
      const deadUrl = await runCli(["verify", skillDir, "--url", "http://127.0.0.1:1", "--json"]);
      assert.equal(deadUrl.code, 1, "Unreachable --url must fail closed with exit 1");
      assert.equal(JSON.parse(deadUrl.stdout).ok, false);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
